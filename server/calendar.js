// My medical plan: appointments read from Mom's Google calendar through its private iCal address.
// Tony pastes the address once (admin only; it is a secret, so it is never shown back or logged).
// The server fetches it at most every 15 minutes and keeps the last good copy if Google is slow.
import { getSetting, setSetting } from './db.js';

const REFRESH_MS = 15 * 60_000;
const WINDOW_DAYS = 14;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_EVENTS = 50;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// ---------------- time zones ----------------
function wallParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return p;
}
function offsetAt(ms, tz) {
  const p = wallParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
// A wall-clock time in a time zone, as epoch ms.
export function wallToUtc({ y, mo, d, hh = 0, mi = 0, ss = 0 }, tz) {
  const guess = Date.UTC(y, mo - 1, d, hh, mi, ss);
  if (!tz) return guess;
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz);
  return t;
}
function validTz(tz, fallback) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return fallback; }
}

// ---------------- iCal parsing ----------------
function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}
function parseLine(line) {
  const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (colon < 0) return null;
  const [name, ...params] = line.slice(0, colon).split(';');
  const p = {};
  for (const kv of params) { const [k, v = ''] = kv.split('='); p[k.toUpperCase()] = v.replace(/^"|"$/g, ''); }
  return { name: name.toUpperCase(), params: p, value: line.slice(colon + 1) };
}

// "20261215T093000Z", "20261215T093000" (with TZID), or "20261215" (all day).
function parseTime(value, params, homeTz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const parts = { y: +m[1], mo: +m[2], d: +m[3], hh: +(m[4] || 0), mi: +(m[5] || 0), ss: +(m[6] || 0) };
  const allDay = !m[4] || params.VALUE === 'DATE';
  const tz = m[7] ? null : validTz(allDay ? homeTz : (params.TZID || homeTz), homeTz);
  return { ms: wallToUtc(parts, tz), parts, tz, allDay };
}

export function parseIcs(text, homeTz) {
  const events = [];
  let cur = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: new Set() }; continue; }
    if (line === 'END:VEVENT') { if (cur?.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const l = parseLine(line);
    if (!l) continue;
    if (l.name === 'DTSTART') cur.start = parseTime(l.value, l.params, homeTz);
    else if (l.name === 'DTEND') cur.end = parseTime(l.value, l.params, homeTz);
    else if (l.name === 'DURATION') cur.duration = parseDuration(l.value);
    else if (l.name === 'SUMMARY') cur.title = unescape(l.value);
    else if (l.name === 'LOCATION') cur.location = unescape(l.value);
    else if (l.name === 'UID') cur.uid = l.value.trim();
    else if (l.name === 'STATUS') cur.status = l.value.trim().toUpperCase();
    else if (l.name === 'RRULE') cur.rrule = Object.fromEntries(l.value.split(';').map((kv) => kv.split('=')).map(([k, v]) => [k.toUpperCase(), v]));
    else if (l.name === 'RECURRENCE-ID') cur.recurrenceId = parseTime(l.value, l.params, homeTz)?.ms;
    else if (l.name === 'EXDATE') {
      for (const v of l.value.split(',')) { const t = parseTime(v, l.params, homeTz); if (t) cur.exdates.add(t.ms); }
    }
  }
  return events;
}

function parseDuration(v) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  return (((+(m[1] || 0) * 7 + +(m[2] || 0)) * 24 + +(m[3] || 0)) * 60 + +(m[4] || 0)) * 60_000 + +(m[5] || 0) * 1000;
}

// ---------------- repeating events ----------------
// Steps through the rule in wall-clock time (so a 9 AM program stays at 9 AM across DST).
// Covers what Google Calendar writes: DAILY, WEEKLY with days, MONTHLY by date or "2nd Tuesday",
// YEARLY; INTERVAL, COUNT, UNTIL, and EXDATE.
function* occurrences(ev, untilMs) {
  const r = ev.rrule;
  const { parts, tz } = ev.start;
  if (!r) { yield ev.start.ms; return; }
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  let until = untilMs;
  if (r.UNTIL) { const u = parseTime(r.UNTIL, {}, tz || 'UTC'); if (u) until = Math.min(until, u.allDay ? u.ms + DAY_MS - 1 : u.ms); }
  const at = (y, mo, d) => wallToUtc({ ...parts, y, mo, d }, tz);
  const base = new Date(Date.UTC(parts.y, parts.mo - 1, parts.d));
  const dateAt = (offsetDays) => { const x = new Date(base.getTime() + offsetDays * DAY_MS); return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()]; };
  let n = 0;
  const days = (r.BYDAY || '').split(',').filter(Boolean);
  for (let i = 0, guard = 0; guard < 20000; i += 1, guard += 1) {
    const batch = [];
    if (r.FREQ === 'DAILY') batch.push(dateAt(i * interval));
    else if (r.FREQ === 'WEEKLY') {
      const wanted = days.length ? days.map((d) => WEEKDAYS.indexOf(d.slice(-2))).filter((x) => x >= 0) : [base.getUTCDay()];
      const mondayOffset = (base.getUTCDay() + 6) % 7; // weeks start Monday
      for (const wd of [...new Set(wanted)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))) {
        batch.push(dateAt(i * interval * 7 - mondayOffset + ((wd + 6) % 7)));
      }
    } else if (r.FREQ === 'MONTHLY') {
      const mIndex = parts.mo - 1 + i * interval;
      const y = parts.y + Math.floor(mIndex / 12);
      const mo = (mIndex % 12) + 1;
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const nth = /^(-?\d)(\w\w)$/.exec(days[0] || '');
      if (nth) {
        const wd = WEEKDAYS.indexOf(nth[2]);
        const k = Number(nth[1]);
        const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
        let d = 1 + ((wd - first + 7) % 7) + (k > 0 ? (k - 1) * 7 : 0);
        if (k < 0) { while (d + 7 <= last) d += 7; d -= (-k - 1) * 7; }
        if (d >= 1 && d <= last) batch.push([y, mo, d]);
      } else {
        const d = Number(r.BYMONTHDAY) || parts.d;
        if (d <= last) batch.push([y, mo, d]);
      }
    } else if (r.FREQ === 'YEARLY') {
      const y = parts.y + i * interval;
      if (new Date(Date.UTC(y, parts.mo - 1, parts.d)).getUTCMonth() === parts.mo - 1) batch.push([y, parts.mo, parts.d]);
    } else { yield ev.start.ms; return; }
    for (const [y, mo, d] of batch) {
      const t = at(y, mo, d);
      if (t < ev.start.ms) continue;
      if (t > until || n >= count) return;
      n += 1;
      if (!ev.exdates.has(t)) yield t;
    }
  }
}

// Upcoming events (ongoing or starting within the window), soonest first.
export function upcoming(events, nowMs, days = WINDOW_DAYS) {
  const end = nowMs + days * DAY_MS;
  const moved = new Set(events.filter((e) => e.recurrenceId && e.uid).map((e) => `${e.uid}@${e.recurrenceId}`));
  const out = [];
  for (const ev of events) {
    if (ev.status === 'CANCELLED') continue;
    const length = ev.end ? ev.end.ms - ev.start.ms : ev.duration ?? (ev.start.allDay ? DAY_MS : 0);
    const gen = ev.recurrenceId ? [ev.start.ms] : occurrences(ev, end);
    for (const start of gen) {
      if (!ev.recurrenceId && moved.has(`${ev.uid}@${start}`)) continue;
      if (start > end) break;
      if (start + Math.max(length, 1) <= nowMs) continue;
      out.push({ start: new Date(start).toISOString(), end: new Date(start + length).toISOString(), allDay: ev.start.allDay, title: ev.title || 'Appointment', location: ev.location || '' });
      if (out.length > 500) break;
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start)).slice(0, MAX_EVENTS);
}

export function registerCalendar({ route, db, readJson, sendJson, HttpError, fetchImpl = globalThis.fetch }) {
  const homeTz = () => getSetting(db, 'home_timezone', 'America/New_York');
  let cache = null; // { url, at, events } from the last good fetch
  let lastTry = 0;

  async function fetchEvents(url) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000), redirect: 'follow' });
    if (!res.ok) throw new Error(`The calendar address answered ${res.status}.`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error('The calendar is too large to read.');
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error("That address didn't return a calendar.");
    return parseIcs(text, homeTz());
  }

  function readUrl(v) {
    const s = String(v ?? '').trim();
    if (!s) return '';
    let u;
    try { u = new URL(s.replace(/^webcal:/i, 'https:')); } catch { throw new HttpError(400, "That doesn't look like a web address."); }
    if (u.protocol !== 'https:') throw new HttpError(400, 'Use the https address of the calendar.');
    if (u.username || u.password) throw new HttpError(400, 'Use the calendar address without a name or password in it.');
    return u.toString();
  }

  route('GET', '/api/calendar', 'any', async (req, res) => {
    const url = getSetting(db, 'calendar_ics_url', '');
    if (!url) return sendJson(res, 200, { configured: false, events: [] });
    let error = null;
    const fresh = cache && cache.url === url && Date.now() - cache.at < REFRESH_MS;
    if (!fresh && Date.now() - lastTry > 30_000) {
      lastTry = Date.now();
      try {
        cache = { url, at: Date.now(), events: await fetchEvents(url) };
      } catch (err) {
        error = err.message;
        console.warn('Calendar fetch failed:', err.message);
      }
    }
    const usable = cache && cache.url === url ? cache : null;
    sendJson(res, 200, {
      configured: true,
      events: usable ? upcoming(usable.events, Date.now()) : [],
      fetchedAt: usable ? new Date(usable.at).toISOString() : null,
      stale: !!(usable && (error || Date.now() - usable.at > REFRESH_MS * 2)),
      ...(!usable ? { error: error || "The calendar couldn't load yet." } : {}),
    });
  });

  route('GET', '/api/settings/calendar', 'admin', (req, res) => {
    sendJson(res, 200, { configured: !!getSetting(db, 'calendar_ics_url', '') });
  });

  // Saved only after it loads, so a wrong address is caught right away.
  route('PUT', '/api/settings/calendar', 'admin', async (req, res, actor) => {
    const url = readUrl((await readJson(req)).url);
    let count = 0;
    if (url) {
      let events;
      try { events = await fetchEvents(url); } catch (err) { throw new HttpError(400, `Couldn't read that calendar: ${err.message}`); }
      cache = { url, at: Date.now(), events };
      count = upcoming(events, Date.now()).length;
    } else {
      cache = null;
    }
    setSetting(db, actor, 'calendar_ics_url', url, { secret: true });
    sendJson(res, 200, { configured: !!url, upcoming: count });
  });
}
