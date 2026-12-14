// Phase 2: Mom's daily tools.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMemoryDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { hashSecret, newTotpSecret, totpCode } from '../server/security.js';

let server, base, db;
const totp = newTotpSecret();
const alerts = [];
const sentMail = [];

before(async () => {
  db = openMemoryDb();
  db.prepare("INSERT INTO users (username, display_name, role, password_hash, totp_secret) VALUES ('tony','Tony','admin',?,?)")
    .run(hashSecret('correct horse battery'), totp);
  db.prepare("INSERT INTO users (username, display_name, role, password_hash) VALUES ('dad','Dad','caregiver',?)")
    .run(hashSecret('dads long password'));
  const config = {
    buildId: 'test1', cookieSecure: false, origin: '', userSessionDays: 90, caregiverPinMinutes: 15,
    notify: (msg) => alerts.push(msg),
    mailer: { ready: true, send: async (m) => { if (m.to.includes('fail@example.com')) throw new Error('boom'); sentMail.push(m); } },
    filesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ac-files-')),
  };
  server = http.createServer(createApp({ db, config }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await signIn();
});
after(() => server.close());

function browser() {
  const jar = {};
  return async function req(path, { method = 'GET', body, raw, type } = {}) {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(raw ? { 'Content-Type': type || 'application/octet-stream' } : {}),
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
      },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    req.lastHeaders = res.headers;
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (v) jar[k] = v; else delete jar[k];
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    req.lastBody = buf;
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json };
  };
}

let tony, dad, tablet;
const id = (p) => `${p}-${Math.random().toString(36).slice(2, 12)}`;

async function signIn() {
  tony = browser();
  await tony('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery', code: totpCode(totp) } });
  dad = browser();
  await dad('/api/login', { method: 'POST', body: { username: 'dad', password: 'dads long password' } });
  const { json: { code } } = await tony('/api/devices/pairing-code', { method: 'POST', body: { name: "Mom's tablet" } });
  tablet = browser();
  assert.equal((await tablet('/api/pair', { method: 'POST', body: { code } })).status, 200);
  await tony('/api/settings/caregiver-pin', { method: 'PUT', body: { pin: '4821' } });
}

test('Dad adds meds; Mom sees them but cannot edit them', async () => {
  let r = await dad('/api/meds', { method: 'POST', body: { name: 'Sertraline', dose: '50 mg', purpose: 'Anxiety', schedule: 'Morning', prescriber: 'Dr. Lee' } });
  assert.equal(r.status, 200);
  await dad('/api/meds', { method: 'POST', body: { name: 'Melatonin', dose: '3 mg', schedule: 'Bedtime' } });
  assert.equal((await dad('/api/meds', { method: 'POST', body: { name: '' } })).status, 400);

  const { json: { items } } = await tablet('/api/meds');
  assert.deepEqual(items.map((m) => m.name), ['Sertraline', 'Melatonin']);
  assert.equal(items[0].lastTaken, null);

  assert.equal((await tablet('/api/meds', { method: 'POST', body: { name: 'X' } })).status, 403);
  assert.equal((await tablet(`/api/meds/${items[0].id}`, { method: 'PUT', body: { name: 'X', dose: '1' } })).status, 403);
  assert.equal((await tablet(`/api/meds/${items[0].id}/stop`, { method: 'POST', body: {} })).status, 403);
});

test('a dose change needs the side-by-side confirm', async () => {
  const { json: { items } } = await dad('/api/meds');
  const med = items.find((m) => m.name === 'Sertraline');
  const edit = { name: 'Sertraline', dose: '75 mg', purpose: 'Anxiety', schedule: 'Morning', prescriber: 'Dr. Lee' };
  let r = await dad(`/api/meds/${med.id}`, { method: 'PUT', body: edit });
  assert.equal(r.status, 409);
  assert.deepEqual([r.json.oldDose, r.json.newDose], ['50 mg', '75 mg']);
  assert.equal((await dad('/api/meds')).json.items.find((m) => m.id === med.id).dose, '50 mg');

  r = await dad(`/api/meds/${med.id}`, { method: 'PUT', body: { ...edit, confirmDose: '75 mg' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.item.dose, '75 mg');
  // Non-dose edits go straight through.
  r = await dad(`/api/meds/${med.id}`, { method: 'PUT', body: { ...edit, schedule: 'Morning, with food' } });
  assert.equal(r.status, 200);

  const { json: { items: hist } } = await tony('/api/history?limit=20');
  assert.ok(hist.some((h) => h.action === 'dose-change' && h.actor_name === 'Dad'));
});

test('Mom notes her meds once; last taken shows; an offline replay does not double log', async () => {
  const { json: { items } } = await tablet('/api/meds');
  const batchId = id('b');
  const body = { batchId, medIds: items.map((m) => m.id) };
  let r = await tablet('/api/log/meds', { method: 'POST', body });
  assert.equal(r.status, 200);
  assert.equal(r.json.items.length, 2);
  r = await tablet('/api/log/meds', { method: 'POST', body }); // the same tap sent again
  assert.equal(r.status, 200);

  const { json: { items: log } } = await tablet('/api/log');
  assert.equal(log.filter((e) => e.type === 'med').length, 2);
  const meds = (await tablet('/api/meds')).json.items;
  assert.ok(meds.every((m) => m.lastTaken));
  assert.equal(log[0].enteredBy, "Mom's tablet");
});

test('Mom can undo her own tap right away, but not later and not someone else\'s', async () => {
  const { json: { items: meds } } = await tablet('/api/meds');
  const batchId = id('b');
  await tablet('/api/log/meds', { method: 'POST', body: { batchId, medIds: [meds[1].id] } });
  let r = await tablet('/api/log/undo-batch', { method: 'POST', body: { batchId } });
  assert.equal(r.json.removed, 1);
  assert.equal((await tablet('/api/log')).json.items.filter((e) => e.type === 'med').length, 2);

  // A dose from today's pills can be unchecked all day, even after the 2 minutes.
  const today = id('b');
  await tablet('/api/log/meds', { method: 'POST', body: { batchId: today, medIds: [meds[1].id] } });
  const dose = (await tablet('/api/log')).json.items.find((e) => e.type === 'med');
  db.prepare('UPDATE log_entries SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 10 * 60_000).toISOString(), dose.id);
  assert.equal((await tablet(`/api/log/${dose.id}/undo`, { method: 'POST', body: {} })).status, 200);

  // An old tap from an earlier day: only Dad or Tony can fix it.
  const old = (await tablet('/api/log')).json.items[0];
  db.prepare('UPDATE log_entries SET created_at = ?, at = ? WHERE id = ?').run(new Date(Date.now() - 10 * 60_000).toISOString(), new Date(Date.now() - 40 * 3_600_000).toISOString(), old.id);
  assert.equal((await tablet(`/api/log/${old.id}/undo`, { method: 'POST', body: {} })).status, 403);

  // Dad fixes the time, then removes it, then restores it; each is in the history and can be undone.
  const at = new Date(Date.now() - 3_600_000).toISOString();
  assert.equal((await dad(`/api/log/${old.id}`, { method: 'PUT', body: { at } })).status, 200);
  assert.equal((await dad(`/api/log/${old.id}`, { method: 'DELETE' })).status, 200);
  assert.ok(!(await tablet('/api/log')).json.items.some((e) => e.id === old.id));
  const { json: { items: hist } } = await dad('/api/history?limit=5');
  const removal = hist.find((h) => h.action === 'remove' && h.entity === 'log');
  assert.equal((await dad(`/api/history/${removal.id}/undo`, { method: 'POST', body: {} })).status, 200);
  const back = (await tablet('/api/log')).json.items.find((e) => e.id === old.id);
  assert.equal(back.at, at);
  // The tablet without the PIN can't correct the log.
  assert.equal((await tablet(`/api/log/${old.id}`, { method: 'DELETE' })).status, 403);
});

test('a check-in saves as one entry and keeps filling in', async () => {
  const clientId = id('c');
  let r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId, level: 6 } });
  assert.equal(r.status, 200);
  r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId, level: 6, body: ['Shaky', 'Shaky'], tried: ['Meds'] } });
  assert.equal(r.status, 200);
  const entries = (await tablet('/api/log')).json.items.filter((e) => e.type === 'checkin');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].details.body, ['Shaky']);
  assert.equal((await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), level: 11 } })).status, 400);
  assert.equal(alerts.length, 0, 'no alert without a red flag');
  // Someone else can't overwrite it.
  assert.equal((await dad('/api/log/checkin', { method: 'POST', body: { clientId, level: 1 } })).status, 409);
});

test('a red flag sends Tony one Telegram message and is never dropped', async () => {
  const clientId = id('c');
  await tablet('/api/log/checkin', { method: 'POST', body: { clientId, level: 9, redFlags: ['chest_pain', 'bogus'] } });
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /chest pain/);
  assert.match(alerts[0], /911/);
  // Later answers without the flag keep it, and don't alert again.
  await tablet('/api/log/checkin', { method: 'POST', body: { clientId, level: 9, body: ['Racing heart'] } });
  assert.equal(alerts.length, 1);
  const e = (await tablet('/api/log')).json.items.find((x) => x.type === 'checkin' && x.details.level === 9);
  assert.deepEqual(e.details.redFlags, ['chest_pain']);
  // A new flag on the same check-in alerts once more.
  await tablet('/api/log/checkin', { method: 'POST', body: { clientId, level: 9, redFlags: ['self_harm'] } });
  assert.equal(alerts.length, 2);
  assert.match(alerts[1], /harming/);
});

test('check-in choices are editable by caregivers; red flags are fixed', async () => {
  let r = await tablet('/api/checkin/choices');
  assert.ok(r.json.body.includes('Racing heart'));
  assert.equal(r.json.redFlags.length, 5);
  assert.equal((await tablet('/api/checkin/choices', { method: 'PUT', body: { body: ['a'], triggers: ['b'], tried: ['c'] } })).status, 403);
  assert.equal((await dad('/api/checkin/choices', { method: 'PUT', body: { body: [], triggers: ['b'], tried: ['c'] } })).status, 400);
  r = await dad('/api/checkin/choices', { method: 'PUT', body: { body: ['Racing heart', 'Dizzy'], triggers: ['Not sure'], tried: ['Nothing yet'] } });
  assert.equal(r.status, 200);
  r = await tablet('/api/checkin/choices');
  assert.deepEqual(r.json.body, ['Racing heart', 'Dizzy']);
  assert.equal(r.json.redFlags.length, 5);
});

test('lifelines: starters exist, Mom sets favorites and logs one, Dad edits', async () => {
  let { json: { items } } = await tablet('/api/lifelines');
  assert.deepEqual(items.map((l) => l.title), ['Slow breathing', 'A Balance meditation', 'Notice and name it', 'Look around: 5 things']);
  const balance = items[1];
  assert.equal((await tablet(`/api/lifelines/${balance.id}/favorite`, { method: 'POST', body: { favorite: true } })).status, 200);
  ({ json: { items } } = await tablet('/api/lifelines'));
  assert.equal(items[0].title, 'A Balance meditation', 'favorites come first');

  const r = await tablet('/api/log/lifeline', { method: 'POST', body: { clientId: id('l'), lifelineId: balance.id } });
  assert.equal(r.json.item.details.title, 'A Balance meditation');

  assert.equal((await tablet(`/api/lifelines/${balance.id}`, { method: 'PUT', body: { title: 'x', steps: ['y'] } })).status, 403);
  assert.equal((await dad(`/api/lifelines/${balance.id}`, { method: 'PUT', body: { title: 'Balance', kind: 'steps', steps: ['Open Balance', 'Tap Sleep'] } })).status, 200);
  assert.equal((await dad('/api/lifelines', { method: 'POST', body: { title: 'Empty', kind: 'steps', steps: [] } })).status, 400);
});

test("Mom's notes and questions are hers to add, edit, mark asked, and remove", async () => {
  let r = await tablet('/api/notes', { method: 'POST', body: { kind: 'question', text: 'Can I take melatonin with sertraline?' } });
  assert.equal(r.status, 200);
  const qid = r.json.id;
  assert.equal((await tablet(`/api/notes/${qid}/asked`, { method: 'POST', body: { asked: true } })).status, 200);
  let items = (await dad('/api/notes')).json.items;
  assert.ok(items.find((n) => n.id === qid).askedAt);
  assert.equal((await tablet(`/api/notes/${qid}`, { method: 'PUT', body: { text: 'Edited' } })).status, 200);
  assert.equal((await tablet(`/api/notes/${qid}`, { method: 'DELETE' })).status, 200);
  items = (await tablet('/api/notes')).json.items;
  assert.ok(!items.some((n) => n.id === qid));
});

test('phone numbers: caregivers edit, everyone sees', async () => {
  assert.equal((await tablet('/api/contacts', { method: 'POST', body: { name: 'Dr. Lee', role: 'doctor', phone: '555-0100' } })).status, 403);
  assert.equal((await tablet('/api/caregiver/pin', { method: 'POST', body: { pin: '4821' } })).status, 200);
  assert.equal((await tablet('/api/contacts', { method: 'POST', body: { name: 'Dr. Lee', role: 'doctor', phone: '555-0100' } })).status, 200);
  assert.equal((await tablet('/api/contacts', { method: 'POST', body: { name: 'Nobody', role: 'family', phone: '' } })).status, 400);
  await tablet('/api/caregiver/exit', { method: 'POST', body: {} });
  const { json: { items } } = await tablet('/api/contacts');
  assert.equal(items[0].phone, '555-0100');
});

test('a stopped med leaves the list but keeps its history, and the stop can be undone', async () => {
  const med = (await dad('/api/meds')).json.items.find((m) => m.name === 'Melatonin');
  await dad(`/api/meds/${med.id}/stop`, { method: 'POST', body: {} });
  assert.ok(!(await tablet('/api/meds')).json.items.some((m) => m.id === med.id));
  assert.ok((await dad('/api/meds?all=1')).json.items.some((m) => m.id === med.id && !m.active));
  assert.ok((await tablet('/api/log')).json.items.some((e) => e.refId === med.id));
  const stop = (await dad('/api/history?limit=5')).json.items.find((h) => h.action === 'stop');
  await dad(`/api/history/${stop.id}/undo`, { method: 'POST', body: {} });
  assert.ok((await tablet('/api/meds')).json.items.some((m) => m.id === med.id));
});

test('home tells the app which time zone to show', async () => {
  assert.equal((await tablet('/api/home')).json.timeZone, 'America/New_York');
});

test('Balance is back on her phone: the lifeline shows phone steps and opens nothing; caregivers can still set an app', async () => {
  // A fresh database (the shared one had Balance edited by an earlier test).
  const fresh = openMemoryDb().prepare("SELECT * FROM lifelines WHERE title = 'A Balance meditation'").get();
  assert.equal(fresh.app_package, '');
  assert.equal(fresh.app_label, '');
  assert.match(fresh.steps_json, /Open the Balance app/);
  assert.match(fresh.steps_json, /I did this/);
  const lead = await dad('/api/lifelines', { method: 'POST', body: { title: 'Music', kind: 'steps', steps: ['Listen'], appLabel: 'Spotify', appPackage: 'com.spotify.music' } });
  assert.equal(lead.status, 200);
  assert.equal(lead.json.item.appPackage, 'com.spotify.music');
  const bad = await dad('/api/lifelines', { method: 'POST', body: { title: 'Bad', kind: 'steps', steps: ['x'], appPackage: 'not a package; rm -rf' } });
  assert.equal(bad.status, 400);
});

test('supply: counts down as doses are noted, two strengths share one bottle, refill alert once', async () => {
  const refills = () => alerts.filter((a) => a.startsWith('Time to refill'));
  let r = await dad('/api/meds', { method: 'POST', body: {
    name: 'Alprazolam', dose: '0.25 mg', trackSupply: true, unit: 'tablets', perDose: 1,
    maxPerDay: 2, minHours: 6, warnAt: 17, countNow: 20,
  } });
  assert.equal(r.status, 200);
  const main = r.json.item;
  r = await dad('/api/meds', { method: 'POST', body: { name: 'Alprazolam', dose: '0.5 mg (2 tablets)', perDose: 2, sharesWith: main.id } });
  assert.equal(r.status, 200);
  const strong = r.json.item;
  // No chains: a medicine can't share with one that itself shares.
  assert.equal((await dad('/api/meds', { method: 'POST', body: { name: 'X', sharesWith: strong.id } })).status, 400);

  const supply = async () => (await dad('/api/meds')).json.items.find((m) => m.id === main.id).supply;
  assert.equal((await supply()).count, 20);
  // Mom's tablet never gets the counts.
  assert.equal((await tablet('/api/meds')).json.items.find((m) => m.id === main.id).supply, undefined);

  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [main.id] } });
  assert.equal(r.json.items[0].details.early, undefined);
  assert.equal((await supply()).count, 19);
  const before = refills().length;

  const b2 = id('b');
  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: b2, medIds: [strong.id] } });
  assert.ok(r.json.items[0].details.early.hours, 'too soon after the last dose');
  assert.equal(r.json.items[0].details.units, 2);
  let s = await supply();
  assert.equal(s.count, 17);
  assert.equal(s.low, true);
  assert.equal(refills().length, before + 1);
  assert.match(refills().at(-1), /Alprazolam 0\.25 mg is down to 17 tablets/);

  // Mom's undo puts the tablets back.
  await tablet('/api/log/undo-batch', { method: 'POST', body: { batchId: b2 } });
  assert.equal((await supply()).count, 19);
  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [strong.id] } });
  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [main.id] } });
  assert.ok(r.json.items[0].details.early.day, 'third time today, plan says two');
  assert.equal((await supply()).count, 16);
  assert.equal(refills().length, before + 1, 'no repeat while still low');

  // The tablet shows the plan from recent doses (both strengths count).
  const card = (await tablet('/api/meds')).json.items.find((m) => m.id === strong.id);
  assert.deepEqual(card.limits, { maxPerDay: 2, minHours: 6 });
  assert.equal(card.recentTaken.length, 3);

  assert.equal((await tablet(`/api/meds/${main.id}/supply`, { method: 'POST', body: { kind: 'add', amount: 30 } })).status, 403);
  r = await dad(`/api/meds/${strong.id}/supply`, { method: 'POST', body: { kind: 'add', amount: 30 } });
  assert.equal(r.json.supply.count, 46);
  assert.equal(r.json.supply.low, false);

  // A pill count sets the exact number; it can be undone from the change history.
  r = await dad(`/api/meds/${main.id}/supply`, { method: 'POST', body: { kind: 'set', amount: 10 } });
  assert.equal(r.json.supply.count, 10);
  assert.equal(refills().length, before + 2, 'alerts again after a refill, once low');
  const { json: { items: changes } } = await tony('/api/history');
  const countChange = changes.find((c) => c.entity === 'supply' && c.action === 'count');
  assert.equal((await tony(`/api/history/${countChange.id}/undo`, { method: 'POST', body: {} })).status, 200);
  assert.equal((await supply()).count, 46);

  // Editing the name from an older screen keeps the counts and limits.
  r = await dad(`/api/meds/${main.id}`, { method: 'PUT', body: { name: 'Alprazolam (Xanax)', dose: '0.25 mg' } });
  assert.equal(r.json.item.max_per_day, 2);
  assert.equal(r.json.item.track_supply, 1);
});

test('dayStart finds midnight in the house time zone, across daylight saving', async () => {
  const { dayStart } = await import('../server/tools.js');
  assert.equal(new Date(dayStart(Date.parse('2026-12-12T15:00:00Z'), 'America/New_York')).toISOString(), '2026-12-12T05:00:00.000Z');
  assert.equal(new Date(dayStart(Date.parse('2026-12-12T03:00:00Z'), 'America/New_York')).toISOString(), '2026-12-11T05:00:00.000Z');
  assert.equal(new Date(dayStart(Date.parse('2026-03-08T15:00:00Z'), 'America/New_York')).toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(new Date(dayStart(Date.parse('2026-07-04T15:00:00Z'), 'America/New_York')).toISOString(), '2026-07-04T04:00:00.000Z');
});

test('sleep is asked once a day; GAD-7 is scored only when all seven are answered, and is offered weekly', async () => {
  let c = (await tablet('/api/checkin/choices')).json;
  assert.equal(c.sleepAskedToday, false);
  assert.equal(c.gad7Due, true);
  const cid = id('c');
  await tablet('/api/log/checkin', { method: 'POST', body: { clientId: cid, level: 3, sleep: '5to6' } });
  c = (await tablet('/api/checkin/choices')).json;
  assert.equal(c.sleepAskedToday, true);

  // A partial GAD-7 is kept but has no score, and the scale is still due.
  let r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: cid, level: 3, sleep: '5to6', gad7: { answers: [1, 2, null] } } });
  assert.equal(r.json.item.details.gad7.score, undefined);
  assert.equal((await tablet('/api/checkin/choices')).json.gad7Due, true);
  r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: cid, level: 3, sleep: '5to6', gad7: { answers: [1, 2, 0, 3, 1, 0, 2], difficulty: 1 } } });
  assert.equal(r.json.item.details.gad7.score, 9);
  assert.equal(r.json.item.details.sleep, '5to6');
  assert.equal((await tablet('/api/checkin/choices')).json.gad7Due, false);
  // Junk answers are dropped.
  r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), sleep: 'lots', gad7: { answers: [9, -1, 'x'] } } });
  assert.equal(r.json.item.details.sleep, undefined);
  assert.deepEqual(r.json.item.details.gad7.answers, [null, null, null, null, null, null, null]);
});

test('hours slept are entered once a day and then locked; water and anxiety carry forward', async () => {
  db.prepare("UPDATE log_entries SET removed_at = 'x' WHERE type = 'checkin'").run();
  let t = (await tablet('/api/checkin/choices')).json.today;
  assert.deepEqual(t, { sleepHours: null, water: null, level: null });
  const first = id('c');
  let r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: first, level: 6, sleepHours: 5.5, water: 2 } });
  assert.equal(r.json.item.details.sleepHours, 5.5);
  // The same check-in can still change it while she's on it.
  r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: first, level: 6, sleepHours: 6, water: 2 } });
  assert.equal(r.json.item.details.sleepHours, 6);
  t = (await tablet('/api/checkin/choices')).json;
  assert.deepEqual(t.today, { sleepHours: 6, water: 2, level: 6 });
  assert.equal(t.sleepAskedToday, true);
  // A later check-in can't change it, but water and anxiety update.
  r = await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), level: 3, sleepHours: 9, water: 4 } });
  assert.equal(r.json.item.details.sleepHours, undefined);
  assert.deepEqual((await tablet('/api/checkin/choices')).json.today, { sleepHours: 6, water: 4, level: 3 });
  assert.equal((await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), water: -1 } })).status, 400);
  assert.equal((await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), sleepHours: 30 } })).status, 400);
});

test('"Not now" on the GAD-7 holds it off for a day', async () => {
  db.prepare("UPDATE log_entries SET removed_at = 'x' WHERE type = 'checkin'").run();
  assert.equal((await tablet('/api/checkin/choices')).json.gad7Due, true);
  await tablet('/api/log/checkin', { method: 'POST', body: { clientId: id('c'), level: 2, gad7: { notNow: true } } });
  assert.equal((await tablet('/api/checkin/choices')).json.gad7Due, false);
});

test('to-do list: caregivers keep it; Mom sees and ticks off only shared items', async () => {
  let r = await dad('/api/todos');
  assert.equal(r.json.items.length, 4, 'starter items from Tony');
  assert.equal((await tablet('/api/todos')).json.items.length, 0, 'nothing shared yet');
  assert.equal((await tablet('/api/home')).json.todosShared, 0);
  const [first, second] = r.json.items;
  assert.equal((await tablet('/api/todos', { method: 'POST', body: { title: 'X' } })).status, 403);
  assert.equal((await tablet(`/api/todos/${first.id}/done`, { method: 'POST', body: { done: true } })).status, 404);

  r = await dad(`/api/todos/${first.id}`, { method: 'PUT', body: { title: first.title, note: '', shared: true } });
  assert.equal(r.json.item.shared, true);
  assert.equal((await tablet('/api/home')).json.todosShared, 1);
  const mine = (await tablet('/api/todos')).json.items;
  assert.deepEqual(mine.map((t) => t.id), [first.id]);
  r = await tablet(`/api/todos/${first.id}/done`, { method: 'POST', body: { done: true } });
  assert.ok(r.json.item.doneAt);
  assert.equal((await tablet(`/api/todos/${second.id}`, { method: 'PUT', body: { title: 'Y' } })).status, 403);

  r = await dad('/api/todos', { method: 'POST', body: { title: 'Call the pharmacy', note: 'Ask about the alprazolam refill' } });
  assert.equal(r.json.item.shared, false);
  assert.equal((await dad(`/api/todos/${r.json.item.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await dad('/api/todos')).json.items.length, 4);
});


test('Records: only signed-in caregivers, never the tablet (even with the caregiver PIN)', async () => {
  assert.equal((await tablet('/api/records/files?kind=insurance')).status, 403);
  await tablet('/api/caregiver/pin', { method: 'POST', body: { pin: '4821' } });
  assert.equal((await tablet('/api/records/timeline')).status, 403, 'tablet in caregiver mode still refused');
  assert.equal((await tablet('/api/records/questions')).status, 403);
  assert.equal((await dad('/api/records/timeline')).status, 200);
});

test('Records: upload a card photo, view it, refuse other file types, remove and undo', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
  let r = await dad('/api/records/files?kind=insurance&label=Medicare%20(front)&name=card.jpg', { method: 'POST', raw: jpeg, type: 'image/jpeg' });
  assert.equal(r.status, 200);
  const f = r.json.item;
  assert.equal(f.mime, 'image/jpeg');
  r = await tony(`/api/records/files/${f.id}/raw`);
  assert.equal(r.status, 200);
  assert.equal(Buffer.compare(tony.lastBody, jpeg), 0);
  assert.match(tony.lastHeaders.get('cache-control'), /no-store/);
  assert.equal((await tablet(`/api/records/files/${f.id}/raw`)).status, 403);
  // A script pretending to be a picture is refused.
  r = await dad('/api/records/files?kind=insurance&name=x.jpg', { method: 'POST', raw: Buffer.from('<script>alert(1)</script>'), type: 'image/jpeg' });
  assert.equal(r.status, 415);
  r = await dad('/api/records/files?kind=insurance&name=big.pdf', { method: 'POST', raw: Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(16 * 1024 * 1024)]), type: 'application/pdf' });
  assert.equal(r.status, 413);

  assert.equal((await dad(`/api/records/files/${f.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await dad('/api/records/files?kind=insurance')).json.items.length, 0);
  const { json: { items: changes } } = await tony('/api/history');
  const removal = changes.find((c) => c.entity === 'file' && c.action === 'remove');
  await tony(`/api/history/${removal.id}/undo`, { method: 'POST', body: {} });
  assert.equal((await dad('/api/records/files?kind=insurance')).json.items.length, 1);
});

test('Records: narrative and a timeline event with an attached record', async () => {
  const story = 'Since Memorial Day 2026: '.padEnd(80_000, 'x');
  assert.equal((await tony('/api/records/narrative', { method: 'PUT', body: { text: story } })).status, 200);
  assert.equal((await dad('/api/records/narrative')).json.text.length, story.length);
  assert.equal((await dad('/api/records/timeline', { method: 'POST', body: { day: 'soon', title: 'X' } })).status, 400);
  let r = await dad('/api/records/timeline', { method: 'POST', body: { day: '2026-11-20', title: 'ER visit', body: 'Chest tightness; tests normal.' } });
  const e = r.json.item;
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(50, 1)]);
  r = await dad(`/api/records/files?kind=record&entryId=${e.id}&name=discharge.pdf`, { method: 'POST', raw: pdf, type: 'application/pdf' });
  assert.equal(r.status, 200);
  await dad('/api/records/timeline', { method: 'POST', body: { day: '2026-12-12', title: 'First day at The Vine' } });
  const { items } = (await dad('/api/records/timeline')).json;
  assert.deepEqual(items.map((x) => x.title), ['First day at The Vine', 'ER visit']);
  assert.equal(items[1].files[0].mime, 'application/pdf');
});

test('Records: questions are tagged, answered, merged; Mom sees one copy and only answers marked for her', async () => {
  const ask = async (t) => (await tablet('/api/notes', { method: 'POST', body: { kind: 'question', text: t } })).json.id;
  const a = await ask('When will I feel better?');
  const b = await ask('When am I going to feel better?');
  const c = await ask('Can I drive?');
  await dad('/api/records/questions', { method: 'POST', body: { text: 'Ask about the alprazolam daily maximum', tag: 'doctor' } });
  assert.equal((await dad(`/api/records/questions/${b}/merge`, { method: 'POST', body: { into: a } })).status, 200);
  await dad(`/api/records/questions/${a}`, { method: 'PUT', body: { tag: 'family', answer: 'Day by day. The Vine is helping.', showAnswer: true } });
  await dad(`/api/records/questions/${c}`, { method: 'PUT', body: { tag: 'doctor', answer: 'Not yet, ask Dr. Vastey.', showAnswer: false } });

  const cur = (await dad('/api/records/questions')).json.items;
  const kept = cur.find((q) => q.id === a);
  assert.equal(kept.timesAsked, 2);
  assert.equal(kept.duplicates[0].id, b);
  assert.ok(cur.some((q) => !q.fromMom && q.tag === 'doctor'));

  const mom = (await tablet('/api/notes')).json.items.filter((n) => n.kind === 'question');
  const ids = mom.map((n) => n.id);
  assert.ok(ids.includes(a) && ids.includes(c) && !ids.includes(b), 'merged repeat hidden');
  assert.ok(!mom.some((n) => n.text.startsWith('Ask about the alprazolam')), "caregivers' questions stay off her list");
  assert.equal(mom.find((n) => n.id === a).answer, 'Day by day. The Vine is helping.');
  assert.equal(mom.find((n) => n.id === c).answer, undefined);

  await dad(`/api/records/questions/${b}/unmerge`, { method: 'POST', body: {} });
  assert.ok((await tablet('/api/notes')).json.items.some((n) => n.id === b));
});

test("pill checklist: times per medicine, today's doses, off-schedule flag, caregiver notes stay private", async () => {
  const { pillDayStart } = await import('../server/tools.js');
  // 3 AM rule: 1:30 AM belongs to the day before, 3:30 AM to the new day.
  assert.equal(new Date(pillDayStart(Date.parse('2026-12-13T06:30:00Z'), 'America/New_York')).toISOString(), '2026-12-12T08:00:00.000Z');
  assert.equal(new Date(pillDayStart(Date.parse('2026-12-13T08:30:00Z'), 'America/New_York')).toISOString(), '2026-12-13T08:00:00.000Z');

  await tablet('/api/caregiver/exit', { method: 'POST', body: {} }); // back to Mom's view
  let r = await dad('/api/meds', { method: 'POST', body: { name: 'Buspirone test', dose: '7.5 mg', slots: ['morning', 'evening', 'bogus'], careNote: 'Ask about tapering' } });
  const bus = r.json.item;
  assert.equal(bus.slots, 'morning,evening');
  const allDay = { morning: [3, 27], evening: [3, 27], bedtime: [3, 27] };
  const never = { morning: [3, 4], evening: [4, 5], bedtime: [5, 6] };
  assert.equal((await dad('/api/settings/pill-windows', { method: 'PUT', body: { morning: [11, 6], evening: [17, 21], bedtime: [20, 25] } })).status, 400);

  // Mom's view never carries the caregiver note; Dad's does.
  const momMed = (await tablet('/api/meds')).json.items.find((m) => m.id === bus.id);
  assert.equal(momMed.care_note, undefined);
  assert.deepEqual(momMed.slots, ['morning', 'evening']);
  assert.equal((await dad('/api/meds')).json.items.find((m) => m.id === bus.id).care_note, 'Ask about tapering');

  await dad('/api/settings/pill-windows', { method: 'PUT', body: allDay });
  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [bus.id], slot: 'morning' } });
  assert.equal(r.json.items[0].details.slot, 'morning');
  assert.equal(r.json.items[0].details.offSchedule, undefined);

  await dad('/api/settings/pill-windows', { method: 'PUT', body: never });
  r = await tablet('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [bus.id], slot: 'evening' } });
  assert.equal(r.json.items[0].details.offSchedule.slot, 'evening');

  const today = (await tablet('/api/meds/today')).json;
  const row = today.items.find((m) => m.id === bus.id);
  assert.deepEqual(row.takenToday.map((t) => t.slot), ['morning', 'evening']);
  assert.deepEqual(today.windows.morning, never.morning);
  assert.equal(row.care_note, undefined);
  await dad('/api/settings/pill-windows', { method: 'PUT', body: { morning: [6, 11], evening: [17, 21], bedtime: [20, 25] } });
  await dad(`/api/meds/${bus.id}/stop`, { method: 'POST', body: {} });
});

test('the medicine form no longer sends the how-often plan; a saved plan stays as it was', async () => {
  const r = await dad('/api/meds', { method: 'POST', body: { name: 'Planned', dose: '1 mg', maxPerDay: 2, minHours: 6 } });
  const id = r.json.item.id;
  const put = await dad(`/api/meds/${id}`, { method: 'PUT', body: { name: 'Planned', dose: '1 mg', purpose: 'Test', schedule: '', prescriber: '', trackSupply: false } });
  assert.equal(put.status, 200);
  const after = (await dad('/api/meds')).json.items.find((m) => m.id === id);
  assert.deepEqual(after.limits, { maxPerDay: 2, minHours: 6 });
});

test('supply: a hand count on an uncounted medicine starts counting it; a refill alone does not', async () => {
  const r = await dad('/api/meds', { method: 'POST', body: { name: 'Uncounted', dose: '5 mg' } });
  const id = r.json.item.id;
  assert.equal((await dad('/api/meds')).json.items.find((m) => m.id === id).supply, null);
  assert.equal((await dad(`/api/meds/${id}/supply`, { method: 'POST', body: { kind: 'add', amount: 30 } })).status, 400);
  assert.equal((await tablet(`/api/meds/${id}/supply`, { method: 'POST', body: { kind: 'set', amount: 30 } })).status, 403);
  const s = await dad(`/api/meds/${id}/supply`, { method: 'POST', body: { kind: 'set', amount: 42 } });
  assert.equal(s.status, 200);
  assert.equal(s.json.supply.count, 42);
  const m = (await dad('/api/meds')).json.items.find((x) => x.id === id);
  assert.equal(m.track_supply, 1);
  assert.equal(m.supply.count, 42);
});

test('log: caregivers pick a date range; the log can be emailed from a signed-in phone, not the tablet', async () => {
  const r = await dad('/api/log/meds', { method: 'POST', body: { batchId: id('b'), medIds: [(await dad('/api/meds')).json.items[0].id] } });
  assert.equal(r.status, 200);
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const inRange = await dad(`/api/log?since=${since}&until=${until}`);
  assert.ok(inRange.json.items.some((e) => e.id === r.json.items[0].id));
  const past = await dad(`/api/log?since=${new Date(Date.now() - 9 * 86_400_000).toISOString()}&until=${new Date(Date.now() - 8 * 86_400_000).toISOString()}`);
  assert.ok(!past.json.items.some((e) => Date.parse(e.at) > Date.now() - 8 * 86_400_000));
  assert.equal((await dad(`/api/log?since=${until}&until=${since}`)).status, 400);

  assert.equal((await dad('/api/log/email')).json.to, 'drossiter333@gmail.com');
  assert.equal((await tablet('/api/log/email')).status, 403);
  const body = { to: 'drossiter333@gmail.com, Second@Example.com', csv: '"Date"\r\n', filename: 'Log 2026-12-01 to 2026-12-14.csv', range: 'Dec 1 to Dec 14' };
  assert.equal((await tablet('/api/log/email', { method: 'POST', body })).status, 403);
  assert.equal((await dad('/api/log/email', { method: 'POST', body: { ...body, to: 'not-an-address' } })).status, 400);
  assert.equal((await dad('/api/log/email', { method: 'POST', body: { ...body, to: 'a@b.co,c@d.co,e@f.co,g@h.co,i@j.co,k@l.co' } })).status, 400);
  const sent = await dad('/api/log/email', { method: 'POST', body });
  assert.equal(sent.status, 200);
  const m = sentMail.at(-1);
  assert.deepEqual(m.to, ['drossiter333@gmail.com', 'second@example.com']);
  assert.equal(m.attachments[0].filename, 'Log 2026-12-01 to 2026-12-14.csv');
  assert.match(m.subject, /Dec 1 to Dec 14/);
  // The addresses used become the new default.
  assert.equal((await dad('/api/log/email')).json.to, 'drossiter333@gmail.com, second@example.com');
  // A bad filename is replaced; a failed send says so and doesn't change the default.
  await dad('/api/log/email', { method: 'POST', body: { ...body, filename: '../../etc/passwd' } });
  assert.equal(sentMail.at(-1).attachments[0].filename, 'log.csv');
  assert.equal((await dad('/api/log/email', { method: 'POST', body: { ...body, to: 'fail@example.com' } })).status, 502);
  assert.equal((await dad('/api/log/email')).json.to, 'drossiter333@gmail.com, second@example.com');
});
