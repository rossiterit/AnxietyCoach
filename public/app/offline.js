// Working without WiFi. Two things live on the tablet:
//  - a saved copy of Mom's side of the app, refreshed whenever the server can be reached;
//  - a journal of her taps, written before anything is sent, so nothing is lost and nothing she
//    did disappears from the screen. Each tap has its own id, so sending twice logs once.
// Phones use only the journal; they don't keep a copy.
import { api, net, newId, Offline } from './lib.js';
import * as overlay from './overlay.js';

const SAVED = 'ac-saved';
const QUEUE_KEY = 'ac-queue';
const CONTACT_KEY = 'ac-contact';     // when the server last answered
export const CONTACTS_KEY = 'ac-contacts'; // phone numbers for Panic
const KIND_KEY = 'ac-kind';           // tablet or phone, remembered for an offline start
export const KEEP_DAYS = 14;          // the copy erases itself after this long without the server
export const COPY_DAYS = 90;
const LOG = `/api/log?days=${COPY_DAYS}`;
const COPY_PATHS = ['/api/home', '/api/meds', '/api/meds/today', LOG, '/api/notes', '/api/contacts', '/api/lifelines', '/api/checkin/choices', '/api/todos', '/api/calendar'];
const READ_MS = 4000;                 // then fall back to the copy
const TAP_WAIT_MS = 2500;             // a tap never holds up the screen longer than this
const RETRY_MS = 30_000;

export class NoCopy extends Error {}

// ---------------- is the server reachable? ----------------
let downUntil = 0;
let lastOk = 0;
let onChange = () => {};
let wasDown = false;

export function isOffline() {
  if (Date.now() < downUntil) return true;
  return navigator.onLine === false && Date.now() - lastOk > RETRY_MS;
}
function noteChange() {
  const down = isOffline();
  if (down !== wasDown) { wasDown = down; onChange(down); }
}
net.onOk = () => {
  downUntil = 0;
  lastOk = Date.now();
  try { localStorage.setItem(CONTACT_KEY, new Date().toISOString()); } catch { /* storage full */ }
  noteChange();
};
// A little longer than the retry timer, so screens don't wait on the network between tries.
net.onDown = () => { downUntil = Date.now() + RETRY_MS * 1.5; noteChange(); };

const unreachable = (err) => err instanceof Offline || [502, 503, 504].includes(err.status);
const within = (promise, ms, otherwise) => Promise.race([promise, new Promise((r) => setTimeout(() => r(otherwise), ms))]);

// ---------------- the journal ----------------
// { id, path, method, body, sentAt? }. A sent tap stays until a copy that includes it is saved.
function readQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    // Taps left by the version before this one have no id or method.
    return q.map((i) => ({ method: 'POST', ...i, id: i.id || `old:${i.path}:${i.body.batchId || i.body.clientId}:${JSON.stringify(i.body)}` }));
  } catch { return []; }
}
function writeQueue(q) { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); }
const waiting = () => readQueue().filter((i) => !i.sentAt);

let flushing = null;
const outcomes = new Map(); // tap id -> { data } or { err }, for whoever is waiting on it

export function flushQueue() {
  flushing ||= sendAll().finally(() => { flushing = null; });
  return flushing;
}

async function sendAll() {
  const skipped = new Set();
  for (;;) {
    const item = waiting().find((i) => !skipped.has(i.id));
    if (!item) return;
    try {
      const data = await api(item.path, { method: item.method, body: item.body });
      outcomes.set(item.id, { data });
      const sentAt = new Date().toISOString();
      writeQueue(net.tablet ? readQueue().map((i) => (i.id === item.id ? { ...i, sentAt } : i)) : readQueue().filter((i) => i.id !== item.id));
    } catch (err) {
      if (unreachable(err) || [401, 408, 429].includes(err.status)) return; // later, in order
      if (err.status >= 500) { skipped.add(item.id); continue; } // keep it, but don't hold up the rest
      // The server refused it for good. Tell whoever tapped, and don't loop.
      console.warn('Refused tap:', err.message);
      outcomes.set(item.id, { err });
      writeQueue(readQueue().filter((i) => i.id !== item.id));
    }
  }
}

// Everything Mom taps goes through here. Resolves with the server's answer, or { queued: true }.
export async function send(path, body = {}, { method = 'POST' } = {}) {
  const now = new Date().toISOString();
  const item = { id: newId('q'), path, method, body: { ...body, at: body.at || now, tappedAt: now } };
  writeQueue([...readQueue(), item]);
  const sending = flushQueue().then(() => (outcomes.has(item.id) ? null : flushQueue()));
  if (isOffline()) return { queued: true };
  await within(sending, TAP_WAIT_MS);
  const done = outcomes.get(item.id);
  outcomes.delete(item.id);
  if (done?.err) throw done.err;
  return done?.data || { queued: true };
}

// Take something back off the log, by its own id. Works whether or not it was ever sent.
export const undo = (clientId) => send('/api/log/undo-batch', { batchId: clientId });

// ---------------- the saved copy ----------------
async function put(path, data, at) {
  const cache = await caches.open(SAVED);
  await cache.put(path, new Response(JSON.stringify({ at, data }), { headers: { 'Content-Type': 'application/json' } }));
}
async function get(path) {
  if (!net.tablet || !window.caches) return null;
  const hit = await caches.match(path, { cacheName: SAVED });
  return hit ? hit.json() : null;
}

// The copy doesn't outlive a tablet that has lost touch with the server.
export async function expireCopy() {
  const last = Date.parse(localStorage.getItem(CONTACT_KEY) || '');
  if (Number.isFinite(last) && Date.now() - last > KEEP_DAYS * 86_400_000) await caches.delete(SAVED);
}

// The tablet was removed, or a phone signed out: leave nothing behind.
export async function eraseAll() {
  for (const key of await caches.keys()) await caches.delete(key);
  for (const key of Object.keys(localStorage)) if (key.startsWith('ac-')) localStorage.removeItem(key);
}

export async function copySavedAt() { return (await get(LOG))?.at || null; }

let copying = null;
export function saveCopy() {
  if (!net.tablet) return Promise.resolve();
  copying ||= (async () => {
    await flushQueue();
    const at = new Date().toISOString();
    const results = await Promise.allSettled(COPY_PATHS.map(async (path) => {
      const data = await api(path, { asMom: true, timeoutMs: 15_000, quiet: path === '/api/calendar' });
      // A calendar that couldn't load must not replace one that did.
      if (path !== '/api/calendar' || !data.error) await put(path, data, at);
      // Panic's numbers are kept apart: they outlive the copy, and never depend on her having opened Panic.
      if (path === '/api/contacts') localStorage.setItem(CONTACTS_KEY, JSON.stringify(data.items));
    }));
    const denied = results.find((r) => r.reason?.status === 401);
    if (denied) throw denied.reason;
    // Taps the server had before this copy was read are in it now.
    if (results.every((r, i) => r.status === 'fulfilled' || COPY_PATHS[i] === '/api/calendar')) {
      writeQueue(readQueue().filter((i) => !i.sentAt || i.sentAt >= at));
    }
  })().finally(() => { copying = null; });
  return copying;
}

const isDaysLog = (path) => path.startsWith('/api/log?days=');

// Put the journal on top of an answer. `log` gives the full log when one is needed.
async function withTaps(path, data, taps, log) {
  const simple = { '/api/notes': overlay.applyNotes, '/api/lifelines': overlay.applyLifelines, '/api/todos': overlay.applyTodos }[path];
  if (simple) return { ...data, items: simple(data.items, taps) };
  if (path === '/api/calendar') return overlay.calendarFrom(data);
  if (path === '/api/meds') return { ...data, items: overlay.medsFrom(data.items, await log()) };
  if (path === '/api/meds/today') return overlay.todayFrom(data, await log());
  if (path === '/api/checkin/choices') return overlay.choicesFrom(data, await log());
  if (isDaysLog(path)) {
    const days = Number(path.split('=')[1]);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    return { ...data, items: (await log()).filter((e) => e.at >= since) };
  }
  return data;
}

async function fromCopy(path) {
  const saved = await get(isDaysLog(path) ? LOG : path);
  const [log, meds, lifelines] = await Promise.all([get(LOG), get('/api/meds'), get('/api/lifelines')]);
  if (!saved || !log || !meds) return null;
  const since = (copy) => readQueue().filter((i) => !i.sentAt || i.sentAt >= copy.at);
  const fullLog = async () => overlay.applyLog(log.data.items, since(log), { meds: meds.data.items, lifelines: lifelines?.data.items });
  return { ...await withTaps(path, saved.data, since(saved), fullLog), savedAt: saved.at };
}

// Read something for Mom's screens: the server if it answers soon, otherwise the saved copy
// (marked with savedAt). Throws NoCopy when there is neither, so a screen never claims "none".
export async function read(path) {
  if (!net.tablet) return api(path);
  if (!isOffline()) {
    if (waiting().length) await within(flushQueue(), TAP_WAIT_MS);
    // If taps are still waiting, the copy plus the journal is the truer picture.
    if (!isOffline() && !waiting().length) {
      try {
        const data = await api(path, { asMom: true, timeoutMs: READ_MS, quiet: path === '/api/calendar' });
        if (path !== '/api/calendar' || !data.error) return data;
      } catch (err) {
        if (!unreachable(err)) throw err;
      }
    }
  }
  const saved = await fromCopy(path);
  if (!saved) throw new NoCopy('This needs WiFi. Once the tablet is back online, it will work here too.');
  return saved;
}

// ---------------- keeping up ----------------
export function rememberKind(kind) { localStorage.setItem(KIND_KEY, kind); setTablet(kind === 'device'); }
export const rememberedKind = () => localStorage.getItem(KIND_KEY);
export function setTablet(on) {
  net.tablet = on;
  // Older versions kept answers here for the tablet too, some of them from a caregiver's session.
  if (!on || !window.caches) return;
  caches.delete('anxietycoach-api').catch(() => {});
  navigator.storage?.persist?.().catch(() => {}); // ask Android not to clear the copy to free space
}

// While offline or with taps waiting, keep trying quietly. `synced` runs when the server is back.
export function startSync({ changed, synced }) {
  onChange = changed;
  const attempt = async () => {
    const down = isOffline();
    if (!down && !waiting().length) return;
    try { await api('/api/version', { timeoutMs: READ_MS }); } catch { return; }
    await flushQueue();
    if (down) synced();
  };
  setInterval(attempt, RETRY_MS);
  window.addEventListener('online', () => { attempt(); });
  window.addEventListener('offline', noteChange);
}
