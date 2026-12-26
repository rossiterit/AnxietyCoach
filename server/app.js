// HTTP request handling: identity, permissions, API routes, and static files.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { getSetting, setSetting, recordChange, nowIso } from './db.js';
import { registerTools } from './tools.js';
import { registerRecords } from './records.js';
import { registerCalendar } from './calendar.js';
import { telegramNotifier } from './notify.js';
import { resendMailer } from './mail.js';
import {
  hashSecret, verifySecret, newToken, sha256, newPairingCode, verifyTotp,
  isLockedOut, recordFailure, clearFailures,
} from './security.js';

const OPEN_DIR = path.join(ROOT, 'public', 'open');
const APP_DIR = path.join(ROOT, 'public', 'app');
const DEVICE_COOKIE_DAYS = 400; // browsers cap cookie lifetime at 400 days; refreshed on use
const PAIRING_MINUTES = 15;

export const DEFAULTS = {
  greeting: 'Take your time. Everything here is for you.',
  idle_reset_minutes: '10',
  home_timezone: 'America/New_York',
  log_email_to: 'drossiter333@gmail.com', // "Email the log" fills this in; the last addresses used replace it
  mom_name: 'Andrea', // used in the home greeting and a few warm spots; caregivers can change it
};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createApp({ db, config }) {
  const appAssets = listAssets(APP_DIR).map((f) => `/app/${f}`);

  // ---------- helpers ----------
  function securityHeaders(res) {
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
      "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(self)');
    if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }

  function sendJson(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function cookieHeader(name, value, maxAgeSeconds) {
    const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
    if (config.cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }

  function addCookie(res, header) {
    const prev = res.getHeader('Set-Cookie') || [];
    res.setHeader('Set-Cookie', [...prev, header]);
  }

  function parseCookies(req) {
    const out = {};
    for (const part of (req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
  }

  async function readJson(req, { max = 64 * 1024 } = {}) {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
      throw new HttpError(415, 'Expected JSON');
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > max) throw new HttpError(413, 'Too large');
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      throw new HttpError(400, 'Bad JSON');
    }
  }

  function clientIp(req) {
    // nginx sets X-Real-IP; the app only listens on localhost in production.
    return req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown';
  }

  // ---------- sessions ----------
  function createSession(res, { kind, userId = null, deviceId = null, minutes }) {
    const token = newToken();
    db.prepare(`INSERT INTO sessions (token_hash, kind, user_id, device_id, expires_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(
      sha256(token), kind, userId, deviceId, minutes ? nowIso(minutes * 60_000) : null, nowIso());
    const name = { user: 'ac_s', device: 'ac_d', pin: 'ac_p' }[kind];
    const maxAge = kind === 'device' ? DEVICE_COOKIE_DAYS * 86400 : minutes * 60;
    addCookie(res, cookieHeader(name, token, maxAge));
    return token;
  }

  function lookupSession(token, kind) {
    if (!token) return null;
    const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?').get(sha256(token), kind);
    if (!row) return null;
    if (row.expires_at && row.expires_at < nowIso()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
      return null;
    }
    return row;
  }

  // Who is making this request? Returns null when nobody is signed in.
  function identify(req, res) {
    const cookies = parseCookies(req);

    const userSession = lookupSession(cookies.ac_s, 'user');
    if (userSession) {
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(userSession.user_id);
      if (user) {
        // Sliding expiry: an active phone stays signed in.
        const last = Date.parse(userSession.last_used_at || 0);
        if (Date.now() - last > 3600_000) {
          db.prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?')
            .run(nowIso(), nowIso(config.userSessionDays * 86_400_000), userSession.token_hash);
          addCookie(res, cookieHeader('ac_s', cookies.ac_s, config.userSessionDays * 86400));
        }
        return {
          kind: 'user', userId: user.id, name: user.display_name, role: user.role,
          canEdit: true, isAdmin: user.role === 'admin', sessionHash: userSession.token_hash,
        };
      }
    }

    const deviceSession = lookupSession(cookies.ac_d, 'device');
    if (deviceSession) {
      const device = db.prepare('SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL').get(deviceSession.device_id);
      if (device) {
        const pin = lookupSession(cookies.ac_p, 'pin');
        // Mom's screens (and the copy the tablet saves for offline use) ask to be answered as Mom,
        // so caregiver-only details stay out even while a PIN is open.
        const caregiver = !!pin && pin.device_id === device.id && req.headers['x-ac-tablet'] !== 'mom';
        return {
          kind: 'device', deviceId: device.id, deviceToken: cookies.ac_d,
          name: caregiver ? `Caregiver on ${device.name}` : device.name,
          role: 'tablet', canEdit: caregiver, isAdmin: false, caregiver,
          sessionHash: deviceSession.token_hash, pinHash: pin?.token_hash,
        };
      }
    }
    return null;
  }

  function audit(actor, change) { recordChange(db, actor, change); }

  // ---------- routes ----------
  const routes = [];
  const route = (method, pattern, access, handler) => routes.push({ method, pattern, access, handler });

  route('GET', '/healthz', 'open', (req, res) => sendJson(res, 200, { ok: true, build: config.buildId }));

  route('POST', '/api/login', 'open', async (req, res) => {
    const { username = '', password = '', code = '' } = await readJson(req);
    const bucket = `login:${String(username).toLowerCase()}`;
    const ipBucket = `login-ip:${clientIp(req)}`;
    if (isLockedOut(db, bucket) || isLockedOut(db, ipBucket)) {
      return sendJson(res, 429, { error: 'Too many tries. Please wait 15 minutes and try again.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username));
    if (!user || !verifySecret(password, user.password_hash)) {
      recordFailure(db, bucket); recordFailure(db, ipBucket);
      return sendJson(res, 401, { error: 'That name and password did not match.' });
    }
    if (user.totp_secret) {
      if (!code) return sendJson(res, 401, { needCode: true, error: 'Enter the 6-digit code from your authenticator app.' });
      if (!verifyTotp(user.totp_secret, code)) {
        recordFailure(db, bucket); recordFailure(db, ipBucket);
        return sendJson(res, 401, { needCode: true, error: 'That code did not match. Codes change every 30 seconds.' });
      }
    }
    clearFailures(db, bucket);
    createSession(res, { kind: 'user', userId: user.id, minutes: config.userSessionDays * 1440 });
    audit({ kind: 'user', userId: user.id, name: user.display_name }, { entity: 'session', action: 'sign-in' });
    sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/pair', 'open', async (req, res) => {
    const { code = '' } = await readJson(req);
    const ipBucket = `pair-ip:${clientIp(req)}`;
    if (isLockedOut(db, ipBucket)) return sendJson(res, 429, { error: 'Too many tries. Please wait 15 minutes.' });
    const row = db.prepare('SELECT * FROM pairing_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?')
      .get(sha256(String(code).trim()), nowIso());
    if (!row) {
      recordFailure(db, ipBucket);
      return sendJson(res, 401, { error: 'That code did not work. Codes last 15 minutes and work once.' });
    }
    db.prepare('UPDATE pairing_codes SET used_at = ? WHERE code_hash = ?').run(nowIso(), row.code_hash);
    const { lastInsertRowid: deviceId } = db.prepare('INSERT INTO devices (name) VALUES (?)').run(row.device_name);
    createSession(res, { kind: 'device', deviceId: Number(deviceId) });
    audit({ kind: 'device', deviceId: Number(deviceId), name: row.device_name },
      { entity: 'device', entityId: deviceId, action: 'paired', after: { name: row.device_name } });
    sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/logout', 'any', async (req, res, actor) => {
    if (actor.kind === 'user') {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(actor.sessionHash);
      addCookie(res, cookieHeader('ac_s', '', 0));
    }
    // A tablet never signs itself out; Tony revokes it from the device list instead.
    sendJson(res, 200, { ok: true });
  });

  route('GET', '/api/me', 'any', (req, res, actor) => {
    if (actor.kind === 'device') {
      // Keep the tablet's cookie from ever reaching its browser expiry.
      addCookie(res, cookieHeader('ac_d', actor.deviceToken, DEVICE_COOKIE_DAYS * 86400));
    }
    sendJson(res, 200, {
      kind: actor.kind, name: actor.name, role: actor.role,
      canEdit: actor.canEdit, isAdmin: actor.isAdmin, build: config.buildId,
    });
  });

  route('GET', '/api/version', 'any', (req, res) => sendJson(res, 200, { build: config.buildId }));

  route('GET', '/api/home', 'any', (req, res) => {
    const greeting = getSetting(db, 'greeting', DEFAULTS.greeting);
    sendJson(res, 200, {
      greeting,
      // A family-written message joins the rotating quotes; the built-in default does not.
      greetingCustom: greeting !== DEFAULTS.greeting,
      name: getSetting(db, 'mom_name', DEFAULTS.mom_name),
      idleResetMinutes: Number(getSetting(db, 'idle_reset_minutes', DEFAULTS.idle_reset_minutes)),
      timeZone: getSetting(db, 'home_timezone', DEFAULTS.home_timezone),
      // Mom's "My to-do list" button shows only once something is shared with her.
      todosShared: db.prepare('SELECT COUNT(*) AS n FROM todos WHERE active = 1 AND shared = 1').get().n,
    });
  });

  route('POST', '/api/heartbeat', 'any', async (req, res, actor) => {
    if (actor.kind !== 'device') return sendJson(res, 200, { ok: true });
    const { build = null, battery = null, charging = null } = await readJson(req);
    db.prepare('UPDATE devices SET last_seen_at = ?, last_build = ?, battery = ?, charging = ? WHERE id = ?').run(
      nowIso(), build == null ? null : String(build).slice(0, 40),
      Number.isFinite(battery) ? Math.round(battery) : null,
      charging == null ? null : (charging ? 1 : 0), actor.deviceId);
    sendJson(res, 200, { ok: true, build: config.buildId });
  });

  // Caregiver PIN on the tablet: opens editing for a short time.
  route('POST', '/api/caregiver/pin', 'any', async (req, res, actor) => {
    if (actor.kind !== 'device') throw new HttpError(400, 'Only the tablet uses the PIN.');
    const { pin = '' } = await readJson(req);
    const bucket = `pin:${actor.deviceId}`;
    if (isLockedOut(db, bucket)) return sendJson(res, 429, { error: 'Too many tries. Please wait 15 minutes.' });
    const stored = getSetting(db, 'caregiver_pin_hash');
    if (!stored) return sendJson(res, 409, { error: 'No caregiver PIN is set yet. Tony can set one.' });
    if (!verifySecret(String(pin), stored)) {
      recordFailure(db, bucket);
      return sendJson(res, 401, { error: 'That PIN did not match.' });
    }
    clearFailures(db, bucket);
    createSession(res, { kind: 'pin', deviceId: actor.deviceId, minutes: config.caregiverPinMinutes });
    audit({ ...actor, name: `Caregiver on ${actor.name}` }, { entity: 'session', action: 'caregiver-pin' });
    sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/caregiver/exit', 'any', (req, res, actor) => {
    if (actor.pinHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(actor.pinHash);
    addCookie(res, cookieHeader('ac_p', '', 0));
    sendJson(res, 200, { ok: true });
  });

  route('PUT', '/api/settings/greeting', 'edit', async (req, res, actor) => {
    const { value = '' } = await readJson(req);
    const text = String(value).trim();
    if (!text || text.length > 200) throw new HttpError(400, 'Keep the greeting between 1 and 200 characters.');
    setSetting(db, actor, 'greeting', text);
    sendJson(res, 200, { ok: true });
  });

  route('PUT', '/api/settings/mom-name', 'edit', async (req, res, actor) => {
    const { value = '' } = await readJson(req);
    const text = String(value).trim();
    if (text.length > 40) throw new HttpError(400, 'Keep the name under 40 characters.');
    setSetting(db, actor, 'mom_name', text);
    sendJson(res, 200, { ok: true });
  });

  route('GET', '/api/history', 'edit', (req, res, actor, url) => {
    const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 200);
    const rows = db.prepare(`SELECT id, at, actor_kind, actor_name, entity, entity_id, action, before_json, after_json
      FROM change_history ORDER BY id DESC LIMIT ?`).all(limit);
    sendJson(res, 200, { items: rows });
  });

  // ---- Tony only ----
  route('GET', '/api/devices', 'admin', (req, res) => {
    const items = db.prepare(`SELECT id, name, created_at, revoked_at, last_seen_at, last_build, battery, charging
      FROM devices ORDER BY id DESC`).all();
    sendJson(res, 200, { items, currentBuild: config.buildId });
  });

  route('POST', '/api/devices/pairing-code', 'admin', async (req, res, actor) => {
    const { name = 'Tablet' } = await readJson(req);
    const deviceName = String(name).trim().slice(0, 60) || 'Tablet';
    const code = newPairingCode();
    const expiresAt = nowIso(PAIRING_MINUTES * 60_000);
    db.prepare('INSERT INTO pairing_codes (code_hash, device_name, created_by, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(code), deviceName, actor.userId, expiresAt);
    audit(actor, { entity: 'device', action: 'pairing-code', after: { name: deviceName, expiresAt } });
    sendJson(res, 200, { code, expiresAt });
  });

  route('POST', /^\/api\/devices\/(\d+)\/revoke$/, 'admin', (req, res, actor, url, match) => {
    const id = Number(match[1]);
    const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!device) throw new HttpError(404, 'No such device');
    db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').run(nowIso(), id);
    db.prepare('DELETE FROM sessions WHERE device_id = ?').run(id);
    audit(actor, { entity: 'device', entityId: id, action: 'revoked', before: { name: device.name } });
    sendJson(res, 200, { ok: true });
  });

  route('PUT', '/api/settings/caregiver-pin', 'admin', async (req, res, actor) => {
    const { pin = '' } = await readJson(req);
    if (!/^\d{4,8}$/.test(String(pin))) throw new HttpError(400, 'The PIN should be 4 to 8 digits.');
    setSetting(db, actor, 'caregiver_pin_hash', hashSecret(String(pin)), { secret: true });
    sendJson(res, 200, { ok: true });
  });

  route('PUT', '/api/settings/idle-reset', 'admin', async (req, res, actor) => {
    const { minutes } = await readJson(req);
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < 2 || m > 120) throw new HttpError(400, 'Choose 2 to 120 minutes.');
    setSetting(db, actor, 'idle_reset_minutes', String(m));
    sendJson(res, 200, { ok: true });
  });

  // ---- Phase 2: Mom's daily tools ----
  registerTools({ route, db, readJson, sendJson, HttpError, audit, notify: config.notify || telegramNotifier() });
  registerRecords({ route, db, readJson, sendJson, HttpError, audit, filesDir: config.filesDir || path.join(config.dataDir || '.', 'files') });
  registerCalendar({ route, db, readJson, sendJson, HttpError, ...(config.fetch ? { fetchImpl: config.fetch } : {}) });

  // ---- Email the log (caregiver Log page). Signed-in caregivers only, never the tablet. ----
  const mailer = config.mailer || resendMailer();
  const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
  route('GET', '/api/log/email', 'records', (req, res) => {
    sendJson(res, 200, { ready: mailer.ready, to: getSetting(db, 'log_email_to', DEFAULTS.log_email_to) });
  });
  route('POST', '/api/log/email', 'records', async (req, res, actor) => {
    const { to, csv, filename, range } = await readJson(req, { max: 3 * 1024 * 1024 });
    const list = [...new Set((Array.isArray(to) ? to : String(to || '').split(/[\s,;]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
    if (!list.length) throw new HttpError(400, 'Add at least one email address.');
    if (list.length > 5) throw new HttpError(400, 'Five addresses at most.');
    const bad = list.find((x) => !EMAIL_RE.test(x) || x.length > 120);
    if (bad) throw new HttpError(400, `"${bad}" doesn't look like an email address.`);
    if (typeof csv !== 'string' || !csv.length) throw new HttpError(400, 'Nothing to send.');
    if (!mailer.ready) throw new HttpError(503, 'Email is not set up on the server yet. Use Download for now.');
    const name = /^[\w .-]{1,80}\.csv$/.test(String(filename || '')) ? filename : 'log.csv';
    const rangeText = String(range || '').slice(0, 80);
    try {
      await mailer.send({
        to: list,
        subject: `Log${rangeText ? `, ${rangeText}` : ''}`,
        text: `The log${rangeText ? ` for ${rangeText}` : ''} is attached (${name}). It opens in Excel, Numbers, or Google Sheets.\n\nSent by ${actor.name} from the care app.`,
        attachments: [{ filename: name, content: csv }],
      });
    } catch (err) {
      console.error(`log email: ${err.message}`);
      throw new HttpError(502, "The email didn't go out. Try again in a minute, or use Download.");
    }
    if (list.join(', ') !== getSetting(db, 'log_email_to', DEFAULTS.log_email_to)) setSetting(db, actor, 'log_email_to', list.join(', '));
    audit(actor, { entity: 'export', action: 'email-log', after: { to: list, range: rangeText, file: name } });
    sendJson(res, 200, { ok: true, to: list });
  });

  // ---------- static files ----------
  function serveFile(res, file, { cache = 'no-cache' } = {}) {
    let body;
    try { body = fs.readFileSync(file); } catch { return false; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(body);
    return true;
  }

  function safeJoin(dir, rel) {
    const full = path.normalize(path.join(dir, rel));
    return full.startsWith(dir + path.sep) ? full : null;
  }

  // The page carries the build it belongs to, so the tablet knows which version it is really
  // running (the service worker may serve an older copy than the server's current build).
  function serveIndex(res) {
    const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8').replace('__BUILD__', config.buildId);
    res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
    res.end(html);
  }

  function serveServiceWorker(res) {
    const src = fs.readFileSync(path.join(APP_DIR, 'sw.js'), 'utf8')
      .replace('__BUILD__', JSON.stringify(config.buildId))
      .replace('__ASSETS__', JSON.stringify(['/', ...appAssets.filter((a) => a !== '/app/sw.js')]));
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
    res.end(src);
  }

  // ---------- dispatcher ----------
  return async function handle(req, res) {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      // Reject writes from other sites (cookies are also SameSite=Strict).
      if (!['GET', 'HEAD'].includes(req.method) && config.origin) {
        const origin = req.headers.origin;
        if (origin && origin !== config.origin) throw new HttpError(403, 'Cross-site request refused');
      }

      const actor = identify(req, res);

      for (const r of routes) {
        if (r.method !== req.method) continue;
        const match = typeof r.pattern === 'string' ? (r.pattern === p ? [p] : null) : p.match(r.pattern);
        if (!match) continue;
        if (r.access !== 'open') {
          if (!actor) throw new HttpError(401, 'Please sign in.');
          if (r.access === 'edit' && !actor.canEdit) throw new HttpError(403, 'Caregiver access needed.');
          if (r.access === 'admin' && !actor.isAdmin) throw new HttpError(403, 'Only Tony can do that.');
          // Records (insurance, medical history) open only for a signed-in person, never on the tablet.
          if (r.access === 'records' && actor.kind !== 'user') throw new HttpError(403, "Records open only on Dad's phone or Tony's sign-in.");
        }
        return await r.handler(req, res, actor, url, match);
      }
      if (p.startsWith('/api/')) throw new HttpError(404, 'Not found');
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');

      // Open pages: sign-in and tablet pairing.
      if (p === '/login' || p === '/pair') {
        if (actor && p === '/login') return redirect(res, '/');
        return serveFile(res, path.join(OPEN_DIR, `${p.slice(1)}.html`));
      }
      if (p.startsWith('/open/')) {
        const file = safeJoin(OPEN_DIR, p.slice('/open/'.length));
        if (file && serveFile(res, file)) return;
        throw new HttpError(404, 'Not found');
      }

      // Everything else needs a signed-in person or a paired tablet. No public pages.
      if (!actor) return redirect(res, '/login');
      if (p === '/' || p === '/index.html') return serveIndex(res);
      if (p === '/sw.js') return serveServiceWorker(res);
      if (p === '/manifest.webmanifest') return serveFile(res, path.join(APP_DIR, 'manifest.webmanifest'));
      if (p.startsWith('/app/')) {
        const file = safeJoin(APP_DIR, p.slice('/app/'.length));
        if (file && serveFile(res, file)) return;
      }
      throw new HttpError(404, 'Not found');
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something went wrong on the server.' : err.message });
    }
  };
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function listAssets(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listAssets(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}
