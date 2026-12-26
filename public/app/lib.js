// Shared helpers: talking to the server, times in the house's time zone, and a tiny DOM builder
// (no inline HTML, so personal data is never parsed as markup). Offline use is in offline.js.

export class Offline extends Error {}

// Set by offline.js: whether this is the tablet, and what to do when a request does or doesn't get through.
export const net = { tablet: false, onOk() {}, onDown() {} };

// Every request gives up after a while. On a WiFi that is connected but not getting through,
// a request can otherwise hang for minutes, and every button that loads something looks dead.
export const API_TIMEOUT_MS = 10_000;

export function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

export async function api(path, { method = 'GET', body, timeoutMs = API_TIMEOUT_MS, asMom = false, quiet = false } = {}) {
  let res;
  let data;
  try {
    const signal = timeoutSignal(timeoutMs);
    res = await fetch(path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        // The tablet keeps its own copy, so the service worker stays out of the way. 'mom' asks the
        // server for Mom's view even while a caregiver PIN is open.
        ...(net.tablet ? { 'X-AC-Tablet': asMom ? 'mom' : 'care' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal,
    });
    data = await res.json().catch(() => ({}));
  } catch {
    if (!quiet) net.onDown();
    throw new Offline('The tablet is offline right now.');
  }
  if (![502, 503, 504].includes(res.status)) net.onOk();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status, data });
  return data;
}

export function newId(prefix) {
  const r = crypto.getRandomValues(new Uint8Array(9));
  return `${prefix}-${Array.from(r, (b) => b.toString(36).padStart(2, '0')).join('')}`;
}

// ---------------- times, always in the house's time zone ----------------
let tz = 'America/New_York';
export function setTimeZone(zone) { if (zone) tz = zone; }

export function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
}

function dayKey(d) {
  return new Date(d).toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD
}

export function fmtDay(iso) {
  const key = dayKey(iso);
  if (key === dayKey(Date.now())) return 'Today';
  if (key === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: tz });
}

export function fmtWhen(iso) {
  const day = fmtDay(iso);
  return `${day === 'Today' ? 'today' : day === 'Yesterday' ? 'yesterday' : day} at ${fmtTime(iso)}`;
}

export { dayKey };

// 6 -> "6 hours", 1 -> "1 hour", 0.5 -> "30 minutes"
export function hoursText(hours) {
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

// For <input type="datetime-local">: the house's wall-clock time, and back again.
export function toWall(iso) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function fromWall(wall) {
  // Guess as UTC, then correct by the zone's offset at that moment (twice, for DST edges).
  let t = Date.parse(`${wall}:00Z`);
  for (let i = 0; i < 2; i++) {
    const shown = Date.parse(`${toWall(new Date(t).toISOString())}:00Z`);
    t += Date.parse(`${wall}:00Z`) - shown;
  }
  return new Date(t).toISOString();
}

// ---------------- DOM ----------------
// h('button.btn.btn-primary', { onclick, type: 'button' }, 'Save')
export function h(tag, props = {}, ...children) {
  if (typeof props === 'string' || props instanceof Node || Array.isArray(props)) {
    children.unshift(props);
    props = {};
  }
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}
