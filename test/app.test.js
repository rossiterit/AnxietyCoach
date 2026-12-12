import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openMemoryDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { hashSecret, newTotpSecret, totpCode } from '../server/security.js';

let server, base, db;
const totp = newTotpSecret();

before(async () => {
  db = openMemoryDb();
  db.prepare("INSERT INTO users (username, display_name, role, password_hash, totp_secret) VALUES ('tony','Tony','admin',?,?)")
    .run(hashSecret('correct horse battery'), totp);
  db.prepare("INSERT INTO users (username, display_name, role, password_hash) VALUES ('dad','Dad','caregiver',?)")
    .run(hashSecret('dads long password'));
  const config = { buildId: 'test1', cookieSecure: false, origin: 'http://care.test', userSessionDays: 90, caregiverPinMinutes: 15 };
  server = http.createServer(createApp({ db, config }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// Tiny cookie-keeping client, one per simulated browser.
function browser() {
  const jar = {};
  return async function req(path, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (v) jar[k] = v; else delete jar[k];
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  };
}

async function signInTony() {
  const b = browser();
  const r = await b('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery', code: totpCode(totp) } });
  assert.equal(r.status, 200);
  return b;
}

test('no public pages: signed-out visitors are sent to sign-in', async () => {
  const b = browser();
  assert.equal((await b('/')).status, 302);
  assert.equal((await b('/')).headers.get('location'), '/login');
  assert.equal((await b('/app/app.js')).status, 302);
  assert.equal((await b('/api/home')).status, 401);
  assert.equal((await b('/login')).status, 200);
  assert.equal((await b('/healthz')).json.ok, true);
});

test('security headers are set', async () => {
  const r = await browser()('/login');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('Tony needs password and two-factor code', async () => {
  const b = browser();
  let r = await b('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery' } });
  assert.equal(r.status, 401);
  assert.equal(r.json.needCode, true);
  r = await b('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery', code: '000000' === totpCode(totp) ? '111111' : '000000' } });
  assert.equal(r.status, 401);
  r = await b('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery', code: totpCode(totp) } });
  assert.equal(r.status, 200);
  const me = await b('/api/me');
  assert.equal(me.json.isAdmin, true);
});

test('Dad signs in with a password and can edit but not manage devices', async () => {
  const b = browser();
  const r = await b('/api/login', { method: 'POST', body: { username: 'dad', password: 'dads long password' } });
  assert.equal(r.status, 200);
  assert.equal((await b('/api/me')).json.canEdit, true);
  assert.equal((await b('/api/settings/greeting', { method: 'PUT', body: { value: 'Hello from Dad' } })).status, 200);
  assert.equal((await b('/api/devices')).status, 403);
});

test('repeated wrong passwords lock the account for a while', async () => {
  const b = browser();
  for (let i = 0; i < 5; i++) {
    await b('/api/login', { method: 'POST', body: { username: 'lockme', password: 'nope' } });
  }
  const r = await b('/api/login', { method: 'POST', body: { username: 'lockme', password: 'nope' } });
  assert.equal(r.status, 429);
  db.prepare('DELETE FROM attempts').run();
});

test('writes from another site are refused', async () => {
  const tony = await signInTony();
  const r = await tony('/api/settings/greeting', { method: 'PUT', body: { value: 'x' }, headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('tablet pairs once with a code, opens without a login, and can be revoked', async () => {
  const tony = await signInTony();
  const { json: { code } } = await tony('/api/devices/pairing-code', { method: 'POST', body: { name: "Mom's tablet" } });
  assert.match(code, /^\d{6}$/);

  const tablet = browser();
  assert.equal((await tablet('/api/pair', { method: 'POST', body: { code } })).status, 200);
  // Code works only once.
  assert.equal((await browser()('/api/pair', { method: 'POST', body: { code } })).status, 401);

  assert.equal((await tablet('/')).status, 200);
  const me = await tablet('/api/me');
  assert.equal(me.json.kind, 'device');
  assert.equal(me.json.canEdit, false);
  assert.equal((await tablet('/api/settings/greeting', { method: 'PUT', body: { value: 'x' } })).status, 403);

  await tablet('/api/heartbeat', { method: 'POST', body: { build: 'test1', battery: 81, charging: true } });
  const { json: { items } } = await tony('/api/devices');
  const dev = items.find((d) => d.name === "Mom's tablet");
  assert.equal(dev.battery, 81);
  assert.equal(dev.last_build, 'test1');

  await tony(`/api/devices/${dev.id}/revoke`, { method: 'POST', body: {} });
  assert.equal((await tablet('/api/me')).status, 401);
  assert.equal((await tablet('/')).status, 302);
});

test('caregiver PIN opens editing on the tablet, and exit closes it', async () => {
  const tony = await signInTony();
  assert.equal((await tony('/api/settings/caregiver-pin', { method: 'PUT', body: { pin: '12' } })).status, 400);
  assert.equal((await tony('/api/settings/caregiver-pin', { method: 'PUT', body: { pin: '4821' } })).status, 200);
  const { json: { code } } = await tony('/api/devices/pairing-code', { method: 'POST', body: { name: 'Tablet 2' } });
  const tablet = browser();
  await tablet('/api/pair', { method: 'POST', body: { code } });

  assert.equal((await tablet('/api/caregiver/pin', { method: 'POST', body: { pin: '0000' } })).status, 401);
  assert.equal((await tablet('/api/caregiver/pin', { method: 'POST', body: { pin: '4821' } })).status, 200);
  assert.equal((await tablet('/api/me')).json.canEdit, true);
  assert.equal((await tablet('/api/settings/greeting', { method: 'PUT', body: { value: 'Hello, love' } })).status, 200);
  assert.equal((await tablet('/api/home')).json.greeting, 'Hello, love');
  // Even with the PIN, the tablet cannot do Tony-only things.
  assert.equal((await tablet('/api/devices')).status, 403);

  await tablet('/api/caregiver/exit', { method: 'POST', body: {} });
  assert.equal((await tablet('/api/me')).json.canEdit, false);
});

test('every change is in the history with who made it, and secrets are hidden', async () => {
  const tony = await signInTony();
  const { json: { items } } = await tony('/api/history?limit=200');
  const greeting = items.find((i) => i.entity_id === 'greeting' && i.actor_name.startsWith('Caregiver on'));
  assert.ok(greeting, 'tablet caregiver edit recorded');
  assert.equal(JSON.parse(greeting.after_json), 'Hello, love');
  const pin = items.find((i) => i.entity_id === 'caregiver_pin_hash');
  assert.equal(JSON.parse(pin.after_json), '(hidden)');
  assert.ok(items.some((i) => i.action === 'revoked'));
});

test('service worker carries the build id so a deploy is picked up', async () => {
  const tony = await signInTony();
  const r = await tony('/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.text, /const BUILD = "test1"/);
  assert.match(r.text, /"\/app\/app\.js"/);
  assert.equal((await tony('/api/version')).json.build, 'test1');
});

test('path traversal is blocked', async () => {
  const tony = await signInTony();
  assert.equal((await tony('/app/..%2F..%2Fserver%2Fdb.js')).status, 404);
  assert.equal((await tony('/open/..%2F..%2Fpackage.json')).status, 404);
});

test('the page names the build it belongs to', async () => {
  const tony = await signInTony();
  const r = await tony('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /<meta name="ac-build" content="test1">/);
});
