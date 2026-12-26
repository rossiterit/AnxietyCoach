// AnxietyCoach tablet and phone shell.
// Principles: one thing per screen, Home and Panic always visible, and every wake starts fresh at home.

import { api as request, setTimeZone, h, Offline } from './lib.js';
import { read, flushQueue, saveCopy, expireCopy, eraseAll, isOffline, startSync, rememberKind, rememberedKind, setTablet } from './offline.js';
import { momScreens } from './mom.js';
import { careScreens } from './care.js';
import { nextQuote } from './quotes.js';
import { doctorScreens } from './doctor.js';

const screenEl = document.getElementById('screen');
const HEARTBEAT_MS = 5 * 60_000;
const COPY_MS = 15 * 60_000; // how often the offline copy refreshes while the tablet is awake

const state = {
  me: null,            // { kind: 'device' | 'user', name, role, canEdit, isAdmin, build }
  // The build of the code actually running, from the page itself. Not /api/me: that is the
  // server's current build, which is newer than this page until the swap at the next wake.
  loadedBuild: document.querySelector('meta[name="ac-build"]')?.content || null,
  idleMinutes: 10,
  current: 'home',
  idleTimer: null,
  viewAsMom: false,    // Dad's phone or the caregiver tablet looking at Mom's screens
};

// ---------------- API ----------------
async function api(path, opts) {
  try {
    return await request(path, opts);
  } catch (err) {
    if (err instanceof Offline) throw new Offline("The tablet can't reach the internet right now. Try again in a minute.");
    if (err.status === 401 && path === '/api/me') { await signedOut(); return null; }
    throw err;
  }
}

// The tablet was removed or a phone session ended: erase what's kept here and go to sign-in.
async function signedOut() {
  if (window.caches) await eraseAll(); // first: unregistering can wait a long time behind a stuck update check
  if ('serviceWorker' in navigator) {
    const unregister = navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister())));
    await Promise.race([unregister, new Promise((r) => setTimeout(r, 2000))]);
  }
  location.replace('/login');
}

// ---------------- screens ----------------
const TITLES = {
  meds: 'Take my meds',
  feeling: 'Check In',
  question: 'I have a question',
  calmer: 'Help me feel calmer',
};

function clone(id) {
  return document.getElementById(id).content.cloneNode(true);
}

function slot(root, name) {
  return root.querySelector(`[data-slot="${name}"]`);
}

// Screens are functions that return a node (or a promise of one). The newest call always wins,
// so a slow load can never pop up over a screen she has already moved to.
const ctx = { state, momName: () => homeData.name || '', show: (...a) => show(...a), leaveCaregiverHome: async () => { await leaveCaregiver(); show('home'); } };
const SCREENS = {
  ...momScreens(ctx),
  ...careScreens(ctx),
  ...doctorScreens(ctx),
  pin: renderPin,
  caregiver: renderCaregiver,
  soon: ({ title } = {}) => {
    const frag = clone('t-soon');
    slot(frag, 'title').textContent = title || '';
    return frag;
  },
};
const CAREGIVER_SCREENS = new Set(['pin', 'caregiver', 'carehome']);
let renderSeq = 0;

function isCaregiverHome() {
  return state.me?.canEdit && !state.viewAsMom;
}

async function show(name, params = {}) {
  if (name === 'home' && isCaregiverHome()) name = 'carehome';
  if (name.startsWith('care') && name !== 'caregiver' && !state.me?.canEdit) name = 'home';
  if (name.startsWith('rec-') && state.me?.kind !== 'user') name = state.me?.canEdit ? 'care-records' : 'home';
  const seq = ++renderSeq;
  state.current = name;
  state.currentParams = params;
  let node;
  // If a screen is still loading after a moment, say so, so a tap never looks ignored.
  const slow = setTimeout(() => {
    if (seq !== renderSeq) return;
    screenEl.replaceChildren(h('section.wrap.page', h('h1', TITLES[name] || ''), h('p.lead.muted', 'One moment…')));
    document.getElementById('home-btn').classList.remove('invisible');
  }, 350);
  try {
    if (name === 'home') node = renderHome();
    else if (SCREENS[name]) node = await SCREENS[name](params);
    else node = SCREENS.soon({ title: TITLES[name] });
  } catch (err) {
    node = h('section.wrap.page', h('h1', 'Sorry'), h('p.lead', err.message || 'Something went wrong.'),
      h('button.btn.btn-primary.back', { type: 'button', onclick: () => show('home') }, 'Back to home'));
  }
  clearTimeout(slow);
  if (seq !== renderSeq) return; // she has already moved on
  screenEl.replaceChildren(node);
  const caregiverish = CAREGIVER_SCREENS.has(name) || name.startsWith('care') || name.startsWith('rec-');
  document.getElementById('caregiver').classList.toggle('hidden', caregiverish || state.me?.kind === 'user');
  // Home sits top left everywhere except on the home screens themselves.
  document.getElementById('home-btn').classList.toggle('invisible', name === 'home' || name === 'carehome');
  document.body.dataset.screen = name;
  document.getElementById('view-banner').classList.toggle('hidden', !(state.viewAsMom && state.me?.canEdit));
  window.scrollTo(0, 0);
}

screenEl.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) show(go.dataset.go);
});
document.getElementById('get-help').addEventListener('click', () => show('help'));
document.getElementById('home-btn').addEventListener('click', () => show('home'));
document.getElementById('caregiver').addEventListener('click', () => {
  // Signed-in caregivers (Dad's phone, Tony) go straight in; the tablet asks for the PIN.
  if (state.me?.canEdit) { state.viewAsMom = false; show('carehome'); } else show('pin');
});
document.getElementById('view-banner-back').addEventListener('click', () => {
  state.viewAsMom = false;
  show('carehome');
});

function timeOfDay() {
  const h = new Date().getHours();
  if (h < 5) return 'Hello';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

let homeData = { greeting: '' };

function renderHome() {
  const frag = clone('t-home');
  slot(frag, 'hello').textContent = homeData.name ? `${timeOfDay()}, ${homeData.name}` : timeOfDay();
  const q = nextQuote(homeData.greetingCustom ? homeData.greeting : '');
  slot(frag, 'greeting').textContent = q.text;
  const by = slot(frag, 'quote-by');
  by.textContent = q.by ? `— ${q.by}` : '';
  by.classList.toggle('hidden', !q.by);
  if (homeData.todosShared > 0) {
    frag.querySelector('.home-extra').append(h('button.btn.btn-secondary', { type: 'button', dataset: { go: 'mytodos' } }, 'My to-do list'));
  }
  return frag;
}

async function loadHome() {
  try {
    homeData = await read('/api/home');
    state.idleMinutes = homeData.idleResetMinutes || 10;
    setTimeZone(homeData.timeZone);
  } catch {
    // Offline: keep what we had.
  }
}

// ---------------- caregiver PIN (tablet) ----------------
function renderPin() {
  const frag = clone('t-pin');
  const dots = slot(frag, 'dots');
  const pad = slot(frag, 'keypad');
  const msg = slot(frag, 'msg');
  let entered = '';
  const update = () => { dots.textContent = '•'.repeat(entered.length); };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Enter'];
  for (const k of keys) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = k;
    if (k.length > 1) b.className = 'wide';
    b.addEventListener('click', async () => {
      msg.classList.add('hidden');
      if (k === 'Clear') entered = '';
      else if (k === 'Enter') {
        try {
          await api('/api/caregiver/pin', { method: 'POST', body: { pin: entered } });
          await refreshMe();
          state.viewAsMom = false;
          show('carehome');
          return;
        } catch (err) {
          entered = '';
          msg.textContent = err.message;
          msg.classList.remove('hidden');
        }
      } else if (entered.length < 8) entered += k;
      update();
    });
    pad.append(b);
  }
  return frag;
}

// ---------------- caregiver panel ----------------
function renderCaregiver() {
  const frag = clone('t-caregiver');
  const root = frag.querySelector('.caregiver');
  slot(frag, 'who').textContent = `Signed in: ${state.me.name}`;
  slot(frag, 'version').textContent = `Version ${state.loadedBuild}`;
  frag.querySelector('#greeting-input').value = homeData.greeting || '';
  frag.querySelector('#name-input').value = homeData.name || '';
  if (state.me.isAdmin) frag.querySelectorAll('.admin-only').forEach((el) => el.classList.remove('hidden'));
  if (state.me.kind === 'user') frag.querySelectorAll('.user-only').forEach((el) => el.classList.remove('hidden'));

  const note = (name, text, warn = false) => {
    const el = root.querySelector(`[data-slot="${name}"]`);
    el.textContent = text;
    el.classList.toggle('warn', warn);
    el.classList.remove('hidden');
  };

  root.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    try {
      if (action === 'save-greeting') {
        const value = root.querySelector('#greeting-input').value;
        await api('/api/settings/greeting', { method: 'PUT', body: { value } });
        await loadHome();
        note('greeting-msg', 'Saved. Mom will see it the next time the tablet wakes.');
        loadHistory(root);
      } else if (action === 'save-name') {
        await api('/api/settings/mom-name', { method: 'PUT', body: { value: root.querySelector('#name-input').value } });
        await loadHome();
        note('greeting-msg', 'Saved.');
        loadHistory(root);
      } else if (action === 'pair-code') {
        const name = root.querySelector('#device-name').value;
        const { code, expiresAt } = await api('/api/devices/pairing-code', { method: 'POST', body: { name } });
        const el = root.querySelector('[data-slot="pair-msg"]');
        el.replaceChildren();
        const big = document.createElement('div');
        big.className = 'code';
        big.textContent = code;
        el.append(big, `Enter this on the tablet at /pair before ${new Date(expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. It works once.`);
        el.classList.remove('hidden', 'warn');
      } else if (action === 'save-pin') {
        await api('/api/settings/caregiver-pin', { method: 'PUT', body: { pin: root.querySelector('#pin-input').value } });
        root.querySelector('#pin-input').value = '';
        note('settings-msg', 'Caregiver PIN updated.');
        loadHistory(root);
      } else if (action === 'save-idle') {
        const minutes = Number(root.querySelector('#idle-input').value);
        await api('/api/settings/idle-reset', { method: 'PUT', body: { minutes } });
        await loadHome();
        note('settings-msg', 'Saved.');
        loadHistory(root);
      } else if (action === 'revoke') {
        const id = e.target.closest('[data-id]').dataset.id;
        await api(`/api/devices/${id}/revoke`, { method: 'POST', body: {} });
        loadDevices(root);
        loadHistory(root);
      } else if (action === 'done') {
        show('carehome');
      } else if (action === 'save-cal' || action === 'clear-cal') {
        const url = action === 'clear-cal' ? '' : root.querySelector('#cal-input').value;
        if (action === 'save-cal' && !url.trim()) throw Object.assign(new Error('Paste the address first.'), { slot: 'cal-msg' });
        const r = await api('/api/settings/calendar', { method: 'PUT', body: { url } });
        root.querySelector('#cal-input').value = '';
        loadCalendarState(root);
        note('cal-msg', r.configured ? `Connected. ${r.upcoming} appointment${r.upcoming === 1 ? '' : 's'} in the next two weeks.` : 'Disconnected.');
        loadHistory(root);
      } else if (action === 'redflag') {
        const on = e.target.closest('[data-on]').dataset.on === '1';
        await api('/api/settings/redflag-alerts', { method: 'PUT', body: { on } });
        note('settings-msg', on ? 'Red-flag messages are on.' : 'Red-flag messages are off.');
        loadHistory(root);
      } else if (action === 'undo') {
        const id = e.target.closest('[data-id]').dataset.id;
        await api(`/api/history/${id}/undo`, { method: 'POST', body: {} });
        loadHistory(root);
      } else if (action === 'sign-out') {
        await api('/api/logout', { method: 'POST', body: {} });
        await signedOut();
      }
    } catch (err) {
      const target = err.slot || { 'save-greeting': 'greeting-msg', 'pair-code': 'pair-msg', 'save-cal': 'cal-msg', 'clear-cal': 'cal-msg' }[action] || 'settings-msg';
      note(target, err.message, true);
    }
  });

  root.querySelector('#idle-input').value = state.idleMinutes;
  loadHistory(root);
  if (state.me.isAdmin) { loadDevices(root); loadCalendarState(root); }
  return frag;
}

const UNDOABLE = new Set(['medication', 'lifeline', 'contact', 'log', 'note']);

// A short, readable hint of what changed, e.g. "dose 50 mg → 75 mg".
function summarize(it) {
  try {
    const b = it.before_json ? JSON.parse(it.before_json) : null;
    const a = it.after_json ? JSON.parse(it.after_json) : null;
    const label = a?.name || a?.title || b?.name || b?.title;
    if (it.action === 'dose-change') return `: ${label}, dose ${b.dose || '(none)'} → ${a.dose || '(none)'}`;
    if (label && typeof label === 'string') return `: ${label}`;
  } catch { /* not JSON */ }
  return '';
}

async function loadHistory(root) {
  const list = root.querySelector('[data-slot="history"]');
  try {
    const { items } = await api('/api/history?limit=50');
    list.replaceChildren(...items.map((it) => {
      const li = document.createElement('li');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = `${new Date(it.at).toLocaleString()} · `;
      li.append(when, `${it.actor_name}: ${it.action} ${it.entity}${it.entity_id ? ` (${it.entity_id})` : ''}${summarize(it)}`);
      if (UNDOABLE.has(it.entity) && it.entity_id && !it.action.startsWith('undo') && !it.action.startsWith('log-')) {
        li.dataset.id = it.id;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-quiet';
        b.dataset.action = 'undo';
        b.textContent = 'Undo';
        li.append(' ', b);
      }
      return li;
    }));
    if (!items.length) list.textContent = 'No changes yet.';
  } catch (err) {
    list.textContent = err.message;
  }
}

async function loadCalendarState(root) {
  const el = root.querySelector('[data-slot="cal-state"]');
  try {
    const { configured } = await api('/api/settings/calendar');
    el.textContent = configured ? 'Connected. The address is hidden; paste a new one to replace it.' : 'Not connected.';
  } catch (err) { el.textContent = err.message; }
}

async function loadDevices(root) {
  const box = root.querySelector('[data-slot="devices"]');
  try {
    const { items, currentBuild } = await api('/api/devices');
    if (!items.length) { box.textContent = 'No tablets paired yet.'; return; }
    box.replaceChildren(...items.map((d) => {
      const row = document.createElement('div');
      row.className = `device${d.revoked_at ? ' revoked' : ''}`;
      row.dataset.id = d.id;
      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = d.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      const seen = d.last_seen_at ? `last seen ${new Date(d.last_seen_at).toLocaleString()}` : 'not seen yet';
      const battery = d.battery != null ? ` · battery ${d.battery}%${d.charging ? ' (charging)' : ''}` : '';
      const build = d.last_build ? ` · ${d.last_build === currentBuild ? 'up to date' : `on ${d.last_build}`}` : '';
      meta.textContent = d.revoked_at ? 'Removed' : `${seen}${battery}${build}`;
      info.append(name, meta);
      row.append(info);
      if (!d.revoked_at) {
        const b = document.createElement('button');
        b.className = 'btn btn-quiet';
        b.dataset.action = 'revoke';
        b.textContent = 'Remove';
        row.append(b);
      }
      return row;
    }));
  } catch (err) {
    box.textContent = err.message;
  }
}

async function leaveCaregiver() {
  if (state.me?.kind === 'device' && state.me.canEdit) {
    // Back to Mom's side even if the server can't hear it (the PIN then runs out on its own).
    state.me = { ...state.me, canEdit: false, isAdmin: false };
    await api('/api/caregiver/exit', { method: 'POST', body: {}, timeoutMs: 3000 }).catch(() => {});
  }
}

async function refreshMe() {
  const me = await api('/api/me').catch(() => null);
  if (me) { state.me = me; rememberKind(me.kind); }
  return me;
}

// ---------------- fresh sessions and quiet updates ----------------
// Every wake starts at the home screen. A new version, if one is waiting, is swapped in at that
// moment, before Mom sees anything, never in the middle of what she is doing.
async function freshStart() {
  clearTimeout(state.idleTimer);
  state.viewAsMom = false;
  await leaveCaregiver();
  await expireCopy();
  if (!isOffline() && await applyUpdateIfReady()) return; // the page reloads into the new version
  await loadHome();
  show('home');
  armIdle();
  keepCopy();
}

async function applyUpdateIfReady() {
  let latest;
  try { ({ build: latest } = await api('/api/version', { timeoutMs: 3000 })); } catch { return false; } // offline: keep this version
  if (!latest || latest === state.loadedBuild) return false;

  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
    location.reload();
    return true;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) { location.reload(); return true; }
  if (!reg.waiting) {
    try { await Promise.race([reg.update(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 15000))]); } catch { return false; }
    await waitForInstall(reg);
  }
  if (!reg.waiting) return false; // download not finished; try again next wake
  await new Promise((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    reg.waiting.postMessage('skip-waiting');
    setTimeout(resolve, 4000);
  });
  location.reload();
  return true;
}

function waitForInstall(reg) {
  const sw = reg.installing;
  if (!sw) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (sw.state === 'installed' || sw.state === 'redundant' || sw.state === 'activated') resolve(); };
    sw.addEventListener('statechange', done);
    setTimeout(resolve, 15000);
  });
}

function armIdle() {
  clearTimeout(state.idleTimer);
  if (state.me?.kind === 'user') return; // Dad's phone keeps his place; fresh starts are for the tablet
  state.idleTimer = setTimeout(() => {
    if (state.current !== 'home' || document.querySelector('.choices') === null) freshStart();
    else armIdle();
  }, state.idleMinutes * 60_000);
}

for (const evt of ['pointerdown', 'keydown']) {
  document.addEventListener(evt, armIdle, { passive: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (state.me?.kind !== 'user') freshStart();
  else if (state.current === 'carehome') applyUpdateIfReady().then((reloading) => { if (!reloading) show('carehome'); });
});

// Tablet check-in so Tony can see it is online, charged, and current.
// Battery comes from Fully Kiosk's JavaScript interface when it is enabled.
async function heartbeat() {
  if (state.me?.kind !== 'device') return;
  const fully = window.fully;
  const body = { build: state.loadedBuild };
  try {
    if (fully?.getBatteryLevel) body.battery = Number(fully.getBatteryLevel());
    if (fully?.isPlugged) body.charging = !!fully.isPlugged();
  } catch { /* not in Fully Kiosk */ }
  await api('/api/heartbeat', { method: 'POST', body }).catch(() => {});
  flushQueue();
}

// Refresh the offline copy. If the server says this tablet was removed, erase everything.
async function keepCopy() {
  if (state.me?.kind !== 'device') { flushQueue(); return; }
  try { await saveCopy(); } catch (err) { if (err.status === 401) await signedOut(); }
}

function paintNet() {
  document.getElementById('net-note').classList.toggle('hidden', !(isOffline() && state.me?.kind === 'device'));
}

// ---------------- boot ----------------
async function boot() {
  const known = rememberedKind();
  setTablet(known === 'device');
  await expireCopy().catch(() => {});
  const me = await api('/api/me', known ? { timeoutMs: 3000 } : {}).catch(() => null);
  if (!me) {
    // Offline at startup: open Mom's side from the saved copy; keepCopy catches up later.
    state.me = { kind: 'device', canEdit: false, isAdmin: false, name: 'This tablet' };
  } else {
    state.me = me;
    rememberKind(me.kind);
    if (!state.loadedBuild || state.loadedBuild === '__BUILD__') state.loadedBuild = me.build;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
  startSync({
    changed: paintNet,
    synced: async () => { if (!me) await refreshMe(); await loadHome(); heartbeat(); keepCopy(); },
  });
  await loadHome();
  show('home');
  paintNet();
  armIdle();
  heartbeat();
  keepCopy();
  setInterval(heartbeat, HEARTBEAT_MS);
  setInterval(() => { if (document.visibilityState === 'visible') keepCopy(); }, COPY_MS);
}

boot();
