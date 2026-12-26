// Pure helpers for working offline: put taps that a copy doesn't include yet on top of it, and
// work out "today" from the log, so an old copy never shows yesterday's doses as today's.
// Tested in test/offline.test.js.
import { toWall, fromWall, dayKey } from './lib.js';

const HOUR = 3_600_000;
const PILL_DAY_HOURS = 3; // like the server: a bedtime pill after midnight counts for the night before

export function pillDayStart(now = Date.now()) {
  const key = toWall(new Date(now - PILL_DAY_HOURS * HOUR).toISOString()).slice(0, 10);
  return Date.parse(fromWall(`${key}T0${PILL_DAY_HOURS}:00`));
}

const newestFirst = (a, b) => b.at.localeCompare(a.at);
const bottleOf = (m) => m.shares_with || m.id;
const sameBottle = (meds, m) => new Set(meds.filter((x) => bottleOf(x) === bottleOf(m)).map((x) => x.id).concat(m.id, bottleOf(m)));

function dosesOf(log, ids) {
  return log.filter((e) => e.type === 'med' && ids.has(e.refId)).map((e) => e.at).sort().reverse();
}

// Was this dose sooner than the plan allows? Same rule as the server's earlyCheck.
function early(m, meds, log, at) {
  const { maxPerDay, minHours } = m.limits || {};
  const times = dosesOf(log, sameBottle(meds, m)).filter((t) => t <= at);
  const out = {};
  if (minHours && times[0] && Date.parse(at) - Date.parse(times[0]) < minHours * HOUR) out.hours = { last: times[0], minHours };
  const n = times.filter((t) => dayKey(t) === dayKey(at)).length;
  if (maxPerDay && n >= maxPerDay) out.day = { count: n, maxPerDay };
  return Object.keys(out).length ? out : null;
}

export function applyLog(items, taps, { meds = [], lifelines = [] } = {}) {
  let log = [...items];
  const has = (cid) => log.some((e) => e.clientId === cid);
  for (const { path, body } of taps) {
    if (path === '/api/log/meds') {
      for (const medId of body.medIds) {
        const clientId = `${body.batchId}:${medId}`;
        const m = meds.find((x) => x.id === medId);
        if (!m || has(clientId)) continue;
        const e = early(m, meds, log, body.at);
        log.push({ id: null, clientId, type: 'med', at: body.at, refId: medId,
          details: { name: m.name, dose: m.dose, ...(body.slot ? { slot: body.slot } : {}), ...(e ? { early: e } : {}) } });
      }
    } else if (path === '/api/log/lifeline') {
      if (has(body.clientId)) continue;
      log.push({ id: null, clientId: body.clientId, type: 'lifeline', at: body.at, refId: body.lifelineId,
        details: { title: lifelines.find((l) => l.id === body.lifelineId)?.title || 'A lifeline' } });
    } else if (path === '/api/log/checkin') {
      const { clientId, at, tappedAt, ...answers } = body;
      const before = log.find((e) => e.clientId === clientId);
      const details = { ...answers, redFlags: [...new Set([...(before?.details.redFlags || []), ...(answers.redFlags || [])])] };
      log = log.filter((e) => e !== before);
      log.push(before ? { ...before, details } : { id: null, clientId, type: 'checkin', at, refId: null, details });
    } else if (path === '/api/log/undo-batch') {
      log = log.filter((e) => e.clientId !== body.batchId && !e.clientId?.startsWith(`${body.batchId}:`));
    }
  }
  return log.sort(newestFirst);
}

export function applyNotes(items, taps) {
  let notes = items.map((n) => ({ ...n }));
  for (const { path, method, body } of taps) {
    if (path === '/api/notes') {
      if (!notes.some((n) => n.clientId === body.clientId)) {
        notes.unshift({ id: body.clientId, clientId: body.clientId, kind: body.kind, text: body.text.trim(), askedAt: null, createdAt: body.tappedAt });
      }
      continue;
    }
    const [, ref, asked] = path.match(/^\/api\/notes\/([\w-]+)(\/asked)?$/) || [];
    const n = ref && notes.find((x) => String(x.id) === ref || x.clientId === ref);
    if (!n) continue;
    if (asked) n.askedAt = body.asked ? body.tappedAt : null;
    else if (method === 'PUT') n.text = body.text.trim();
    else if (method === 'DELETE') notes = notes.filter((x) => x !== n);
  }
  return notes;
}

export function applyLifelines(items, taps) {
  const out = items.map((l) => ({ ...l }));
  for (const { path, body } of taps) {
    const id = Number(path.match(/^\/api\/lifelines\/(\d+)\/favorite$/)?.[1]);
    const l = out.find((x) => x.id === id);
    if (l) l.favorite = !!body.favorite;
  }
  return out.sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.sort - b.sort || a.id - b.id);
}

export function applyTodos(items, taps) {
  const out = items.map((t) => ({ ...t }));
  for (const { path, body } of taps) {
    const id = Number(path.match(/^\/api\/todos\/(\d+)\/done$/)?.[1]);
    const t = out.find((x) => x.id === id);
    if (t) t.doneAt = body.done ? body.tappedAt : null;
  }
  return out;
}

export function medsFrom(meds, log, now = Date.now()) {
  const since = new Date(now - 48 * HOUR).toISOString();
  return meds.map((m) => ({
    ...m,
    // An older last dose than the log holds is still worth showing.
    lastTaken: dosesOf(log, new Set([m.id]))[0] ?? (m.lastTaken && Date.parse(m.lastTaken) < Date.parse(log.at(-1)?.at ?? 0) ? m.lastTaken : null),
    recentTaken: dosesOf(log, sameBottle(meds, m)).filter((t) => t >= since),
  }));
}

export function todayFrom(today, log, now = Date.now()) {
  const dayStart = new Date(pillDayStart(now)).toISOString();
  return {
    ...today, dayStart,
    items: medsFrom(today.items, log, now).map((m) => ({
      ...m,
      takenToday: log.filter((e) => e.type === 'med' && e.refId === m.id && e.at >= dayStart).reverse()
        .map((e) => ({ id: e.id, clientId: e.clientId, at: e.at, slot: e.details.slot || null })),
    })),
  };
}

export function choicesFrom(choices, log, now = Date.now()) {
  const checkins = log.filter((e) => e.type === 'checkin');
  const today = checkins.filter((e) => dayKey(e.at) === dayKey(now));
  const pick = (list, k) => list.find((e) => e.details[k] != null)?.details[k] ?? null;
  const within = (ms) => checkins.filter((e) => now - Date.parse(e.at) < ms);
  return {
    ...choices,
    today: { sleepHours: pick(today, 'sleepHours'), water: pick(today, 'water'), level: pick(within(24 * HOUR), 'level') },
    // Weekly, and not again for a day after "Not now" (as on the server).
    gad7Due: !within(7 * 24 * HOUR).some((e) => e.details.gad7?.score != null || (e.details.gad7?.answers?.every((a) => a != null)))
      && !within(24 * HOUR).some((e) => e.details.gad7?.notNow),
  };
}

export function calendarFrom(cal, now = Date.now()) {
  return { ...cal, stale: false, events: (cal.events || []).filter((ev) => Date.parse(ev.end || ev.start) > now) };
}
