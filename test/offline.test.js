// Working without WiFi: what the tablet shows from its saved copy, and what the server accepts later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { applyLog, applyNotes, todayFrom, choicesFrom, calendarFrom, medsFrom } from '../public/app/overlay.js';
import { openMemoryDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { hashSecret, sha256 } from '../server/security.js';

const NOON = Date.parse('2026-12-26T17:00:00Z'); // noon in New York
const med = (id, extra = {}) => ({ id, name: `Med ${id}`, dose: '1 mg', limits: {}, lastTaken: null, recentTaken: [], takenToday: [], ...extra });
const dose = (id, at, cid = `b-${id}-${at}`) => ({ id: 1, clientId: `${cid}:${id}`, type: 'med', at, refId: id, details: { slot: 'morning' } });
const tap = (path, body, method = 'POST') => ({ path, method, body: { at: '2026-12-26T16:00:00.000Z', tappedAt: '2026-12-26T16:00:00.000Z', ...body } });

test("an old copy never shows yesterday's dose as today's", () => {
  const log = [dose(1, '2026-12-25T13:00:00.000Z')];
  const saved = { windows: {}, items: [med(1, { takenToday: [{ id: 1, at: '2026-12-25T13:00:00.000Z', slot: 'morning' }] })] };
  const t = todayFrom(saved, log, NOON);
  assert.equal(t.dayStart, '2026-12-26T08:00:00.000Z');
  assert.deepEqual(t.items[0].takenToday, []);
  assert.equal(t.items[0].lastTaken, '2026-12-25T13:00:00.000Z');
});

test('an offline dose shows as taken, once, and undo takes it off', () => {
  const taps = [tap('/api/log/meds', { batchId: 'b-abcdefgh', medIds: [1], slot: 'morning' })];
  const meds = [med(1), med(2, { shares_with: 1 })];
  let log = applyLog([], taps, { meds });
  assert.equal(todayFrom({ items: meds }, log, NOON).items[0].takenToday[0].clientId, 'b-abcdefgh:1');
  assert.equal(medsFrom(meds, log, NOON)[1].recentTaken.length, 1); // same bottle
  log = applyLog([dose(1, '2026-12-26T16:00:00.000Z', 'b-abcdefgh')], taps, { meds });
  assert.equal(log.length, 1); // the server already had it
  log = applyLog(log, [tap('/api/log/undo-batch', { batchId: 'b-abcdefgh:1' })], { meds });
  assert.equal(log.length, 0);
});

test('an offline dose sooner than the plan is marked early', () => {
  const meds = [med(1, { limits: { minHours: 6 } })];
  const log = applyLog([dose(1, '2026-12-26T13:00:00.000Z')], [tap('/api/log/meds', { batchId: 'b-abcdefgh', medIds: [1] })], { meds });
  assert.equal(log[0].details.early.hours.minHours, 6);
});

test('check-in: steps merge, red flags stay, and answers reset the next day', () => {
  const log = applyLog([], [
    tap('/api/log/checkin', { clientId: 'c-abcdefgh', level: 6, sleepHours: 5, redFlags: ['fall'] }),
    tap('/api/log/checkin', { clientId: 'c-abcdefgh', level: 6, sleepHours: 5, water: 2, redFlags: [] }),
  ]);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].details.redFlags, ['fall']);
  assert.deepEqual(choicesFrom({}, log, NOON).today, { sleepHours: 5, water: 2, level: 6 });
  assert.deepEqual(choicesFrom({}, log, NOON + 26 * 3_600_000).today, { sleepHours: null, water: null, level: null });
});

test('a note written, edited and asked offline', () => {
  const notes = applyNotes([{ id: 4, kind: 'question', text: 'Old' }], [
    tap('/api/notes', { clientId: 'n-abcdefgh', kind: 'question', text: 'New' }),
    tap('/api/notes/n-abcdefgh', { text: 'Newer' }, 'PUT'),
    tap('/api/notes/4/asked', { asked: true }),
  ]);
  assert.equal(notes[0].text, 'Newer');
  assert.ok(notes[1].askedAt);
});

test('past appointments drop off a saved calendar', () => {
  const ev = (d) => ({ title: d, start: `${d}T15:00:00.000Z`, end: `${d}T16:00:00.000Z` });
  assert.deepEqual(calendarFrom({ events: [ev('2026-12-24'), ev('2026-12-28')] }, NOON).events.map((e) => e.title), ['2026-12-28']);
});

// ---------------- the server, when the taps arrive ----------------
async function setup() {
  const db = openMemoryDb();
  const alerts = [];
  const config = { buildId: 't', cookieSecure: false, origin: '', userSessionDays: 90, caregiverPinMinutes: 15, notify: (m) => alerts.push(m) };
  const server = http.createServer(createApp({ db, config }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  db.prepare("INSERT INTO users (username, display_name, role, password_hash) VALUES ('t','Tony','admin','x')").run();
  db.prepare("INSERT INTO pairing_codes (code_hash, device_name, created_by, expires_at) VALUES (?, 'Tablet', 1, ?)").run(sha256('111111'), new Date(Date.now() + 9e5).toISOString());
  db.prepare("INSERT INTO settings (key, value) VALUES ('caregiver_pin_hash', ?)").run(hashSecret('4821'));
  db.prepare("INSERT INTO medications (name, dose, slots, care_note) VALUES ('Testamine', '1 mg', 'morning', 'secret')").run();
  const jar = {};
  const req = async (path, body, { method = body ? 'POST' : 'GET', headers = {} } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map((x) => x.join('=')).join('; ') },
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    return { status: res.status, json: await res.json() };
  };
  await req('/api/pair', { code: '111111' });
  return { db, alerts, req, close: () => server.close() };
}
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

test('a dose from days ago keeps its real time, logs once, and its undo still counts', async () => {
  const { req, close } = await setup();
  const at = ago(24 * 6);
  const body = { batchId: 'b-abcdefgh', medIds: [1], at, tappedAt: at };
  await req('/api/log/meds', body);
  await req('/api/log/meds', body);
  let { items } = (await req('/api/log?days=30')).json;
  assert.equal(items.length, 1);
  assert.equal(items[0].at, at);
  const r = await req('/api/log/undo-batch', { batchId: items[0].clientId, tappedAt: new Date(Date.parse(at) + 60_000).toISOString() });
  assert.equal(r.status, 200);
  ({ items } = (await req('/api/log?days=30')).json);
  assert.equal(items.length, 0);
  close();
});

test('a check-in that lost WiFi halfway still finishes, and a late red flag says so', async () => {
  const { db, alerts, req, close } = await setup();
  const start = ago(5);
  await req('/api/log/checkin', { clientId: 'c-abcdefgh', level: 7, at: start, tappedAt: start });
  db.prepare('UPDATE log_entries SET created_at = ?').run(start); // the first step got through at the time
  const step2 = new Date(Date.parse(start) + 60_000).toISOString();
  const r = await req('/api/log/checkin', { clientId: 'c-abcdefgh', level: 7, redFlags: ['fall'], at: start, tappedAt: step2 });
  assert.equal(r.status, 200);
  assert.match(alerts[0], /^LATE.*on \w+, .*had a fall/);
  await req('/api/log/checkin', { clientId: 'c-ijklmnop', level: 7, redFlags: ['fall'] });
  assert.match(alerts[1], /^Mom's check-in at/);
  close();
});

test("yesterday's hours slept arrive after today's without being dropped", async () => {
  const { req, close } = await setup();
  await req('/api/log/checkin', { clientId: 'c-today000', sleepHours: 7 });
  const r = await req('/api/log/checkin', { clientId: 'c-yesterday', sleepHours: 5, at: ago(24), tappedAt: ago(24) });
  assert.equal(r.json.item.details.sleepHours, 5);
  close();
});

test('an offline note saves once and can be changed by its own id', async () => {
  const { req, close } = await setup();
  const note = { clientId: 'n-abcdefgh', kind: 'question', text: 'Hi' };
  const a = await req('/api/notes', note);
  const b = await req('/api/notes', note);
  assert.equal(a.json.id, b.json.id);
  assert.equal((await req('/api/notes/n-abcdefgh', { text: 'Hello' }, { method: 'PUT' })).status, 200);
  assert.equal((await req('/api/notes/n-nosuchnote', { text: 'x' }, { method: 'PUT' })).status, 404);
  const { items } = (await req('/api/notes')).json;
  assert.deepEqual(items.map((n) => n.text), ['Hello']);
  close();
});

test("Mom's view leaves out caregiver notes even while a PIN is open", async () => {
  const { req, close } = await setup();
  await req('/api/caregiver/pin', { pin: '4821' });
  assert.equal((await req('/api/meds')).json.items[0].care_note, 'secret');
  assert.equal((await req('/api/meds', null, { headers: { 'X-AC-Tablet': 'mom' } })).json.items[0].care_note, undefined);
  close();
});
