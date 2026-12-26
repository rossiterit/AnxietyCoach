// Phase 2: Mom's daily tools. Meds, the shared log, check-ins, lifelines, her notes, and phone numbers.
// Access levels: 'any' = the tablet, Dad, or Tony; 'edit' = caregiver mode on the tablet, Dad, or Tony.
import { getSetting, setSetting, nowIso } from './db.js';

export const UNDO_MINUTES = 2;          // how long Mom can undo her own tap
const BACKDATE_HOURS = 30 * 24;              // offline taps may arrive this late
const LATE_MINUTES = 5;                 // a red flag that arrives later than this is marked late
const CHECKIN_UPDATE_MINUTES = 60;      // a check-in can keep filling in for this long

// Red flags are fixed: they can't be edited away. Each opens one Get help card.
export const RED_FLAGS = {
  chest_pain: { label: 'Chest pain', help: '911' },
  breathing: { label: 'Trouble breathing', help: '911' },
  confused: { label: 'Feeling confused', help: '911' },
  fall: { label: 'Had a fall', help: '911' },
  self_harm: { label: 'Thoughts of harming myself', help: '988' },
};

// Sleep answers (hours last night). 'skipped' records that she was asked and chose to skip.
export const SLEEP = { lt3: 'Less than 3 hours', '3to4': '3 to 4 hours', '5to6': '5 to 6 hours', '7to8': '7 to 8 hours', gt8: 'More than 8 hours', unsure: 'Not sure', skipped: '' };
const GAD7_EVERY_DAYS = 7;              // the GAD-7 asks about two weeks: offer it weekly
const GAD7_NOT_NOW_HOURS = 24;          // after "Not now", offer it again the next day

export const DEFAULT_CHOICES = {
  body: ['Racing heart', 'Tight chest', 'Shaky', "Can't sleep", 'Stomach upset', "Can't sit still", 'Other'],
  triggers: ['Woke up this way', 'A thought or worry', 'Something someone said', 'Health worry', 'Not sure'],
  tried: ['Meds', 'A lifeline', 'Talked to someone', 'Nothing yet'],
};

const SUPPLY_COLS = ['track_supply', 'unit', 'per_dose', 'warn_at', 'max_per_day', 'min_hours', 'shares_with', 'slots', 'care_note'];
export const SLOTS = ['morning', 'evening', 'bedtime', 'prn'];
// Hours in the house's time zone; past 24 means after midnight (25 = 1 AM).
export const DEFAULT_WINDOWS = { morning: [6, 11], evening: [17, 21], bedtime: [20, 25] };
const PILL_DAY_STARTS_HOUR = 3;         // a bedtime pill after midnight still counts for the night before
const LOW_SUPPLY_DAYS = 7;              // default warn point: a week at the most she can take
const CONTACT_FIELDS = ['name', 'role', 'phone', 'note'];
const CONTACT_ROLES = ['doctor', 'pharmacy', 'family', 'other'];

// Tables whose changes can be undone from the change history.
const UNDOABLE = {
  medication: { table: 'medications', cols: ['name', 'dose', 'purpose', 'schedule', 'prescriber', 'sort', 'active', ...SUPPLY_COLS] },
  supply: { table: 'supply_events', cols: ['removed_at'] },
  lifeline: { table: 'lifelines', cols: ['title', 'kind', 'summary', 'steps_json', 'app_package', 'app_label', 'favorite', 'sort', 'active'] },
  contact: { table: 'contacts', cols: ['name', 'role', 'phone', 'note', 'sort', 'active'] },
  log: { table: 'log_entries', cols: ['at', 'details_json', 'removed_at'] },
  note: { table: 'notes', cols: ['text', 'asked_at', 'removed_at', 'tag', 'answer', 'show_answer', 'merged_into'] },
  file: { table: 'files', cols: ['label', 'removed_at'] },
  entry: { table: 'history_entries', cols: ['day', 'title', 'body', 'removed_at'] },
  todo: { table: 'todos', cols: ['title', 'note', 'shared', 'done_at', 'done_by', 'sort', 'active'] },
};

// Start of the day (midnight) in a time zone, as epoch ms.
export function dayStart(ms, tz) {
  const wallAsUtc = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return { p, utc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) };
  };
  const { p } = wallAsUtc(ms);
  const midnight = Date.UTC(p.year, p.month - 1, p.day);
  let t = midnight - (wallAsUtc(ms).utc - Math.floor(ms / 1000) * 1000);
  t = midnight - (wallAsUtc(t).utc - t); // again at that moment, for daylight-saving days
  return t;
}

// When today's pill checklist began (3 AM in the house's time zone).
export function pillDayStart(ms, tz) {
  return dayStart(ms - PILL_DAY_STARTS_HOUR * 3_600_000, tz) + PILL_DAY_STARTS_HOUR * 3_600_000;
}

function num(v, { min, max, label, int = false }) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) {
    throw Object.assign(new Error(`${label} should be a ${int ? 'whole ' : ''}number from ${min} to ${max}.`), { status: 400 });
  }
  return n;
}

function text(v, max, { required = false, label = 'This' } = {}) {
  const s = String(v ?? '').trim();
  if (required && !s) throw Object.assign(new Error(`${label} can't be empty.`), { status: 400 });
  if (s.length > max) throw Object.assign(new Error(`${label} is too long (${max} characters at most).`), { status: 400 });
  return s;
}

function textList(v, maxItems, maxLen) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean).map((x) => x.slice(0, maxLen)))].slice(0, maxItems);
}

function clientId(v) {
  const s = String(v ?? '');
  if (!/^[A-Za-z0-9:_-]{8,80}$/.test(s)) throw Object.assign(new Error('Missing tap id.'), { status: 400 });
  return s;
}

// When the tap happened. Offline taps carry their own time; anything odd falls back to now.
function tapTime(v) {
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return nowIso();
  if (t > Date.now() + 5 * 60_000 || t < Date.now() - BACKDATE_HOURS * 3_600_000) return nowIso();
  return new Date(t).toISOString();
}

export function registerTools({ route, db, readJson, sendJson, HttpError, audit, notify }) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const idOf = (match) => Number(match[1]);

  function mustGet(table, id, label) {
    const row = one(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!row) throw new HttpError(404, `No such ${label}.`);
    return row;
  }

  function enteredBy(actor) {
    return { kind: actor.kind, id: actor.userId ?? actor.deviceId ?? null, name: actor.name };
  }

  function logRow(r) {
    return {
      id: r.id, clientId: r.client_id, type: r.type, at: r.at, createdAt: r.created_at, refId: r.ref_id,
      details: JSON.parse(r.details_json), enteredBy: r.entered_by_name, enteredByKind: r.entered_by_kind,
      enteredById: r.entered_by_id, removedAt: r.removed_at,
    };
  }

  function insertLog(actor, { cid, type, at, refId = null, details }) {
    const who = enteredBy(actor);
    const res = run(`INSERT OR IGNORE INTO log_entries
      (client_id, type, at, ref_id, details_json, entered_by_kind, entered_by_id, entered_by_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, cid, type, at, refId, JSON.stringify(details), who.kind, who.id, who.name);
    const row = one('SELECT * FROM log_entries WHERE client_id = ?', cid);
    if (res.changes) audit(actor, { entity: 'log', entityId: row.id, action: `log-${type}`, after: row });
    return row;
  }

  // ---------------- medications ----------------
  function lastTaken(medId) {
    return one(`SELECT at FROM log_entries WHERE type = 'med' AND ref_id = ? AND removed_at IS NULL
      ORDER BY at DESC LIMIT 1`, medId)?.at ?? null;
  }

  // A medicine that shares a bottle uses its main medicine's count, unit, warn point, and limits.
  function mainOf(m) {
    return (m.shares_with && one('SELECT * FROM medications WHERE id = ?', m.shares_with)) || m;
  }
  function groupIds(mainId) {
    return [mainId, ...all('SELECT id FROM medications WHERE shares_with = ?', mainId).map((r) => r.id)];
  }
  const marks = (ids) => ids.map(() => '?').join(', ');

  function groupTimes(mainId, sinceIso, untilIso = '9999') {
    const ids = groupIds(mainId);
    return all(`SELECT at FROM log_entries WHERE type = 'med' AND removed_at IS NULL AND at >= ? AND at <= ?
      AND ref_id IN (${marks(ids)}) ORDER BY at DESC`, sinceIso, untilIso, ...ids).map((r) => r.at);
  }

  function unitsUsed(mainId, sinceIso, untilIso = '9999') {
    const ids = groupIds(mainId);
    return one(`SELECT COALESCE(SUM(COALESCE(json_extract(details_json, '$.units'), 1)), 0) AS s FROM log_entries
      WHERE type = 'med' AND removed_at IS NULL AND at >= ? AND at <= ? AND ref_id IN (${marks(ids)})`,
    sinceIso, untilIso, ...ids).s;
  }

  const round = (n) => Math.round(n * 100) / 100;
  const warnAtOf = (main) => main.warn_at ?? LOW_SUPPLY_DAYS * (main.max_per_day || 1) * main.per_dose;

  // How many are left: the last count, plus refills since, minus doses noted since.
  function supplyOf(main) {
    if (!main.track_supply) return null;
    const out = { count: null, unit: main.unit, warnAt: round(warnAtOf(main)), daysLeft: null, low: false, countedAt: null };
    const set = one(`SELECT * FROM supply_events WHERE med_id = ? AND kind = 'set' AND removed_at IS NULL
      ORDER BY id DESC LIMIT 1`, main.id);
    if (!set) return out;
    const added = one(`SELECT COALESCE(SUM(amount), 0) AS s FROM supply_events WHERE med_id = ? AND kind = 'add'
      AND removed_at IS NULL AND id > ?`, main.id, set.id).s;
    out.count = round(set.amount + added - unitsUsed(main.id, set.at));
    out.countedAt = set.at;
    out.low = out.count <= out.warnAt;
    // Days left: from her real use over the last two weeks, or else the most she can take a day.
    const since = Math.max(Date.parse(set.at), Date.now() - 14 * 86_400_000);
    const spanDays = (Date.now() - since) / 86_400_000;
    const used = unitsUsed(main.id, new Date(since).toISOString());
    const rate = used > 0 && spanDays >= 1 ? used / spanDays : main.max_per_day ? main.max_per_day * main.per_dose : 0;
    if (rate > 0) out.daysLeft = Math.max(0, Math.floor(out.count / rate));
    return out;
  }

  // One Telegram per medicine when it reaches its warn point; again only after it's been refilled.
  function checkLowSupply() {
    for (const main of all('SELECT * FROM medications WHERE track_supply = 1 AND shares_with IS NULL AND active = 1')) {
      const s = supplyOf(main);
      if (s.count == null) continue;
      if (s.low && !main.low_alerted) {
        run('UPDATE medications SET low_alerted = 1 WHERE id = ?', main.id);
        const days = s.daysLeft != null ? `, about ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'}` : '';
        notify(`Time to refill: Mom's ${main.name}${main.dose ? ` ${main.dose}` : ''} is down to ${s.count} ${s.unit}${days}.`);
      }
    }
  }

  // Is a dose at this moment earlier than the plan Dad or Tony set? Looks only at doses before it.
  function earlyCheck(main, atMs) {
    if (!main.max_per_day && !main.min_hours) return null;
    const times = groupTimes(main.id, new Date(atMs - 3 * 86_400_000).toISOString(), new Date(atMs).toISOString());
    const out = {};
    if (main.min_hours && times[0] && atMs - Date.parse(times[0]) < main.min_hours * 3_600_000) {
      out.hours = { last: times[0], minHours: main.min_hours };
    }
    if (main.max_per_day) {
      const start = dayStart(atMs, homeTimeZone());
      const n = times.filter((t) => Date.parse(t) >= start).length;
      if (n >= main.max_per_day) out.day = { count: n, maxPerDay: main.max_per_day };
    }
    return Object.keys(out).length ? out : null;
  }

  function medOut(m, canEdit) {
    const main = mainOf(m);
    const out = {
      ...m, active: !!m.active, lastTaken: lastTaken(m.id),
      limits: { maxPerDay: main.max_per_day, minHours: main.min_hours },
      // Recent doses of this medicine (any strength), so the tablet can show the plan even offline.
      recentTaken: groupTimes(main.id, nowIso(-2 * 86_400_000)),
    };
    delete out.low_alerted;
    out.slots = m.slots ? m.slots.split(',') : [];
    if (canEdit) out.supply = supplyOf(main);
    else delete out.care_note; // caregiver-only, never on Mom's screens
    return out;
  }

  route('GET', '/api/meds', 'any', (req, res, actor, url) => {
    const includeStopped = actor.canEdit && url.searchParams.get('all') === '1';
    const rows = all(`SELECT * FROM medications ${includeStopped ? '' : 'WHERE active = 1'} ORDER BY active DESC, sort, id`);
    sendJson(res, 200, { items: rows.map((m) => medOut(m, actor.canEdit)) });
  });

  // Fields left out keep their current value (so older screens can't wipe counts or limits).
  function readMed(body, before = {}) {
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    const pick = (k, col, read) => (has(k) ? read(body[k]) : before[col] ?? read(undefined));
    return {
      name: text(body.name, 120, { required: true, label: 'The name' }),
      dose: text(body.dose, 120, { label: 'The dose' }),
      purpose: text(body.purpose, 200, { label: 'What it is for' }),
      schedule: text(body.schedule, 200, { label: 'When to take it' }),
      prescriber: text(body.prescriber, 120, { label: 'The prescriber' }),
      track_supply: pick('trackSupply', 'track_supply', (v) => (v ? 1 : 0)),
      unit: pick('unit', 'unit', (v) => text(v, 20, { label: 'The unit' }) || 'tablets'),
      per_dose: pick('perDose', 'per_dose', (v) => num(v, { min: 0.25, max: 20, label: '"Each dose uses"' }) ?? 1),
      warn_at: pick('warnAt', 'warn_at', (v) => num(v, { min: 0, max: 100000, label: 'The warn point' })),
      max_per_day: pick('maxPerDay', 'max_per_day', (v) => num(v, { min: 1, max: 24, int: true, label: '"Times a day"' })),
      min_hours: pick('minHours', 'min_hours', (v) => num(v, { min: 0.25, max: 72, label: '"Hours apart"' })),
      shares_with: pick('sharesWith', 'shares_with', (v) => (v === '' || v == null || v === 0 ? null : Number(v))),
      slots: pick('slots', 'slots', (v) => (Array.isArray(v) ? SLOTS.filter((x) => v.includes(x)) : String(v ?? '').split(',').filter((x) => SLOTS.includes(x))).join(',')),
      care_note: pick('careNote', 'care_note', (v) => text(v, 2000, { label: 'The note' })),
    };
  }

  function checkShare(m, selfId = null) {
    if (m.shares_with == null) return;
    const target = one('SELECT * FROM medications WHERE id = ?', m.shares_with);
    if (!target || target.id === selfId || target.shares_with != null) throw new HttpError(400, 'Choose a medicine that has its own bottle.');
    if (selfId && one('SELECT id FROM medications WHERE shares_with = ?', selfId)) {
      throw new HttpError(400, 'Another medicine already shares this one\'s bottle.');
    }
  }

  const MED_COLS = ['name', 'dose', 'purpose', 'schedule', 'prescriber', ...SUPPLY_COLS];

  function addSupply(actor, mainId, kind, amount) {
    const { lastInsertRowid } = run('INSERT INTO supply_events (med_id, kind, amount, entered_by_name) VALUES (?, ?, ?, ?)',
      mainId, kind, amount, actor.name);
    const after = mustGet('supply_events', Number(lastInsertRowid), 'count');
    audit(actor, { entity: 'supply', entityId: after.id, action: kind === 'set' ? 'count' : 'refill', after });
  }

  route('POST', '/api/meds', 'edit', async (req, res, actor) => {
    const body = await readJson(req);
    const m = readMed(body);
    checkShare(m);
    const countNow = num(body.countNow, { min: 0, max: 100000, label: '"How many are left"' });
    const sort = (one('SELECT MAX(sort) AS s FROM medications')?.s ?? 0) + 1;
    const { lastInsertRowid } = run(`INSERT INTO medications (${MED_COLS.join(', ')}, sort)
      VALUES (${marks(MED_COLS)}, ?)`, ...MED_COLS.map((c) => m[c]), sort);
    const after = mustGet('medications', Number(lastInsertRowid), 'medicine');
    audit(actor, { entity: 'medication', entityId: after.id, action: 'create', after });
    if (countNow != null && after.track_supply && after.shares_with == null) addSupply(actor, after.id, 'set', countNow);
    checkLowSupply();
    sendJson(res, 200, { item: after });
  });

  route('PUT', /^\/api\/meds\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('medications', idOf(match), 'medicine');
    const body = await readJson(req);
    const m = readMed(body, before);
    checkShare(m, before.id);
    // A dose change needs a second look: the app shows old and new side by side first.
    if (m.dose !== before.dose && body.confirmDose !== m.dose) {
      return sendJson(res, 409, { needDoseConfirm: true, oldDose: before.dose, newDose: m.dose, name: m.name });
    }
    run(`UPDATE medications SET ${MED_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...MED_COLS.map((c) => m[c]), before.id);
    const after = mustGet('medications', before.id, 'medicine');
    audit(actor, { entity: 'medication', entityId: before.id, action: m.dose !== before.dose ? 'dose-change' : 'update', before, after });
    checkLowSupply();
    sendJson(res, 200, { item: after });
  });

  // Count the bottle ('set', after a pill count) or add a refill ('add').
  route('POST', /^\/api\/meds\/(\d+)\/supply$/, 'edit', async (req, res, actor, url, match) => {
    let main = mainOf(mustGet('medications', idOf(match), 'medicine'));
    const { kind, amount } = await readJson(req);
    if (kind !== 'set' && kind !== 'add') throw new HttpError(400, 'Choose a count or a refill.');
    const n = num(amount, { min: kind === 'add' ? 0.25 : 0, max: 100000, label: 'The number' });
    if (n == null) throw new HttpError(400, 'Enter a number.');
    if (!main.track_supply) {
      // Typing a count on the Medicines list is how Dad starts counting a medicine.
      if (kind !== 'set') throw new HttpError(400, 'Count what is on hand first.');
      run('UPDATE medications SET track_supply = 1 WHERE id = ?', main.id);
      const after = mustGet('medications', main.id, 'medicine');
      audit(actor, { entity: 'medication', entityId: main.id, action: 'update', before: main, after });
      main = after;
    }
    addSupply(actor, main.id, kind, n);
    // A refill or a fresh count re-arms the alert (an undone dose doesn't, so no repeats).
    if (!supplyOf(main).low) run('UPDATE medications SET low_alerted = 0 WHERE id = ?', main.id);
    checkLowSupply();
    sendJson(res, 200, { supply: supplyOf(mustGet('medications', main.id, 'medicine')) });
  });

  for (const [action, active] of [['stop', 0], ['restart', 1]]) {
    route('POST', new RegExp(`^/api/meds/(\\d+)/${action}$`), 'edit', (req, res, actor, url, match) => {
      const before = mustGet('medications', idOf(match), 'medicine');
      run('UPDATE medications SET active = ? WHERE id = ?', active, before.id);
      audit(actor, { entity: 'medication', entityId: before.id, action, before, after: mustGet('medications', before.id, 'medicine') });
      sendJson(res, 200, { ok: true });
    });
  }

  // ---------------- reorder (meds, lifelines, contacts) ----------------
  for (const [path, table, entity] of [['meds', 'medications', 'medication'], ['lifelines', 'lifelines', 'lifeline'], ['contacts', 'contacts', 'contact'], ['todos', 'todos', 'todo']]) {
    route('PUT', `/api/${path}/order`, 'edit', async (req, res, actor) => {
      const { ids } = await readJson(req);
      if (!Array.isArray(ids)) throw new HttpError(400, 'Expected a list.');
      const before = all(`SELECT id, sort FROM ${table} ORDER BY sort, id`);
      ids.forEach((id, i) => run(`UPDATE ${table} SET sort = ? WHERE id = ?`, i + 1, Number(id)));
      audit(actor, { entity, action: 'reorder', before, after: all(`SELECT id, sort FROM ${table} ORDER BY sort, id`) });
      sendJson(res, 200, { ok: true });
    });
  }

  // ---------------- the log ----------------
  route('GET', '/api/log', 'any', (req, res, actor, url) => {
    const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 7, 1), 366);
    const withRemoved = actor.canEdit && url.searchParams.get('removed') === '1';
    // Caregivers can pick a range (the Log page's From/To): instants, end exclusive, up to two years.
    const iso = (k) => { const v = url.searchParams.get(k); const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null; };
    let since = nowIso(-days * 86_400_000);
    let until = null;
    if (actor.canEdit && iso('since')) {
      since = iso('since');
      until = iso('until');
      if (until && Date.parse(until) <= Date.parse(since)) throw new HttpError(400, 'The end needs to be after the start.');
      if (Date.parse(until || nowIso()) - Date.parse(since) > 731 * 86_400_000) throw new HttpError(400, 'Choose two years or less.');
    }
    const rows = all(`SELECT * FROM log_entries WHERE at >= ? ${until ? 'AND at < ?' : ''} ${withRemoved ? '' : 'AND removed_at IS NULL'}
      ORDER BY at DESC, id DESC LIMIT 5000`, ...(until ? [since, until] : [since]));
    sendJson(res, 200, { items: rows.map(logRow), undoMinutes: UNDO_MINUTES });
  });

  // ---------------- daily pill checklist ----------------
  function windows() {
    try { return { ...DEFAULT_WINDOWS, ...JSON.parse(getSetting(db, 'pill_windows', '{}')) }; } catch { return DEFAULT_WINDOWS; }
  }

  // Is this moment inside the slot's window? Windows are hours from the pill day's midnight.
  function inWindow(slot, atMs) {
    const w = windows()[slot];
    if (!w) return true;
    const tz = homeTimeZone();
    const day = pillDayStart(atMs, tz) - PILL_DAY_STARTS_HOUR * 3_600_000; // that pill day's midnight
    const h = (atMs - day) / 3_600_000;
    return h >= w[0] && h < w[1];
  }

  // A scheduled pill taken outside its usual time. As-needed medicines never count as off schedule.
  function offSchedule(med, slot, atMs) {
    const slots = (med.slots || '').split(',').filter(Boolean);
    if (!slots.length || slots.includes('prn')) return null;
    if (slot && slots.includes(slot)) return inWindow(slot, atMs) ? null : { slot, window: windows()[slot] };
    if (slots.some((s) => inWindow(s, atMs))) return null;
    return { slot: slots[0], window: windows()[slots[0]] };
  }

  route('GET', '/api/meds/today', 'any', (req, res, actor) => {
    const start = pillDayStart(Date.now(), homeTimeZone());
    const rows = all('SELECT * FROM medications WHERE active = 1 ORDER BY sort, id');
    const items = rows.map((m) => ({
      ...medOut(m, actor.canEdit),
      takenToday: all(`SELECT id, client_id, at, created_at, details_json FROM log_entries WHERE type = 'med' AND ref_id = ?
        AND removed_at IS NULL AND at >= ? ORDER BY at`, m.id, new Date(start).toISOString())
        .map((e) => ({ id: e.id, clientId: e.client_id, at: e.at, createdAt: e.created_at, slot: JSON.parse(e.details_json).slot || null })),
    }));
    sendJson(res, 200, { dayStart: new Date(start).toISOString(), windows: windows(), items });
  });

  route('PUT', '/api/settings/pill-windows', 'edit', async (req, res, actor) => {
    const body = await readJson(req);
    const next = {};
    for (const slot of ['morning', 'evening', 'bedtime']) {
      const [a, b] = Array.isArray(body[slot]) ? body[slot].map(Number) : [];
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 3 || b > 27 || b <= a) {
        throw new HttpError(400, 'Each time needs a start before its end.');
      }
      next[slot] = [a, b];
    }
    setSetting(db, actor, 'pill_windows', JSON.stringify(next));
    sendJson(res, 200, { windows: next });
  });

  route('POST', '/api/log/meds', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const batch = clientId(body.batchId);
    const at = tapTime(body.at);
    const ids = Array.isArray(body.medIds) ? [...new Set(body.medIds.map(Number))].slice(0, 30) : [];
    if (!ids.length) throw new HttpError(400, 'Choose at least one medicine.');
    const out = [];
    for (const medId of ids) {
      const med = one('SELECT * FROM medications WHERE id = ?', medId);
      if (!med) continue; // removed while the tablet was offline: skip quietly
      const early = earlyCheck(mainOf(med), Date.parse(at));
      const slot = SLOTS.includes(body.slot) && body.slot !== 'prn' ? body.slot : null;
      const off = offSchedule(med, slot, Date.parse(at));
      out.push(logRow(insertLog(actor, {
        cid: `${batch}:${medId}`, type: 'med', at, refId: medId,
        details: { name: med.name, dose: med.dose, units: med.per_dose, ...(slot ? { slot } : {}), ...(early ? { early } : {}), ...(off ? { offSchedule: off } : {}) },
      })));
    }
    checkLowSupply();
    sendJson(res, 200, { items: out });
  });

  route('POST', '/api/log/lifeline', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const cid = clientId(body.clientId);
    const ll = mustGet('lifelines', Number(body.lifelineId), 'lifeline');
    const row = insertLog(actor, {
      cid, type: 'lifeline', at: tapTime(body.at), refId: ll.id,
      details: { title: ll.title, ...(body.minutes ? { minutes: Math.min(Math.max(Number(body.minutes) || 0, 0), 120) } : {}) },
    });
    sendJson(res, 200, { item: logRow(row) });
  });

  function readCheckin(body) {
    const level = body.level == null || body.level === '' ? null : Number(body.level);
    if (level != null && !(Number.isInteger(level) && level >= 0 && level <= 10)) throw new HttpError(400, 'Level is 0 to 10.');
    return {
      level,
      body: textList(body.body, 20, 60),
      triggers: textList(body.triggers, 20, 60),
      triggerNote: text(body.triggerNote, 500, { label: 'The note' }),
      tried: textList(body.tried, 20, 60),
      redFlags: textList(body.redFlags, 10, 20).filter((f) => RED_FLAGS[f]),
      ...(Object.hasOwn(SLEEP, body.sleep ?? '') ? { sleep: body.sleep } : {}),
      ...numberField('sleepHours', body.sleepHours, 0, 24),
      ...numberField('water', body.water, 0, 40),
      ...readGad7(body.gad7),
    };
  }

  // Hours slept last night (to the half hour) and cups of water so far today.
  function numberField(key, v, min, max) {
    if (v == null || v === '') return {};
    const n = Math.round(Number(v) * 2) / 2;
    if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${key === 'water' ? 'Cups of water' : 'Hours slept'} should be ${min} to ${max}.`);
    return { [key]: key === 'water' ? Math.round(n) : n };
  }

  // Today's check-in so far: sleep (entered once a day, then locked), the latest cups of water,
  // and her last anxiety level, so the next check-in starts from them.
  // An offline check-in can arrive on a later day, so "today" is the day it was made.
  function checkinToday(exceptId = null, atMs = Date.now()) {
    const start = dayStart(atMs, homeTimeZone());
    const since = new Date(start).toISOString();
    const until = new Date(dayStart(start + 30 * 3_600_000, homeTimeZone())).toISOString();
    const rows = all(`SELECT id, at, details_json FROM log_entries WHERE type = 'checkin' AND removed_at IS NULL AND at >= ? AND at < ?
      AND id IS NOT ? ORDER BY at DESC, id DESC`, since, until, exceptId);
    const pick = (k) => { for (const r of rows) { const d = JSON.parse(r.details_json); if (d[k] != null) return d[k]; } return null; };
    const last = one(`SELECT details_json FROM log_entries WHERE type = 'checkin' AND removed_at IS NULL
      AND json_extract(details_json, '$.level') IS NOT NULL AND at >= ? ORDER BY at DESC, id DESC LIMIT 1`, nowIso(-24 * 3_600_000));
    return { sleepHours: pick('sleepHours'), water: pick('water'), level: last ? JSON.parse(last.details_json).level : null };
  }

  // GAD-7: seven answers 0-3 (or unanswered), plus the optional "how difficult" question.
  // The score is only set when all seven are answered, as the scale requires.
  function readGad7(g) {
    if (!g || typeof g !== 'object') return {};
    if (g.notNow) return { gad7: { notNow: true } };
    const pick = (v) => (Number.isInteger(v) && v >= 0 && v <= 3 ? v : null);
    const answers = Array.from({ length: 7 }, (_, i) => pick(g.answers?.[i]));
    const out = { answers, difficulty: pick(g.difficulty) };
    if (answers.every((a) => a != null)) out.score = answers.reduce((a, b) => a + b, 0);
    return { gad7: out };
  }

  // A check-in saves as she goes (so a red flag is saved even if she stops there) and is one entry.
  route('POST', '/api/log/checkin', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const cid = clientId(body.clientId);
    const details = readCheckin(body);
    const existing = one('SELECT * FROM log_entries WHERE client_id = ?', cid);
    // Sleep is entered once a day: a later check-in can't change what an earlier one saved.
    if (details.sleepHours != null && checkinToday(existing?.id ?? null, Date.parse(existing?.at ?? tapTime(body.at))).sleepHours != null) delete details.sleepHours;
    let row;
    let newFlags = details.redFlags;
    if (!existing) {
      row = insertLog(actor, { cid, type: 'checkin', at: tapTime(body.at), details });
    } else {
      const who = enteredBy(actor);
      const sameAuthor = existing.entered_by_kind === who.kind && existing.entered_by_id === who.id;
      const fresh = Date.parse(tapTime(body.tappedAt)) - Date.parse(existing.created_at) < CHECKIN_UPDATE_MINUTES * 60_000;
      if (existing.type !== 'checkin' || !sameAuthor || !fresh) throw new HttpError(409, 'That check-in is already saved.');
      const prev = JSON.parse(existing.details_json);
      // Red flags are never dropped once tapped, so the safety record stays.
      details.redFlags = [...new Set([...(prev.redFlags || []), ...details.redFlags])];
      newFlags = details.redFlags.filter((f) => !(prev.redFlags || []).includes(f));
      run('UPDATE log_entries SET details_json = ? WHERE id = ?', JSON.stringify(details), existing.id);
      row = one('SELECT * FROM log_entries WHERE id = ?', existing.id);
      audit(actor, { entity: 'log', entityId: existing.id, action: 'checkin-update', before: existing, after: row });
    }
    if (newFlags.length && getSetting(db, 'redflag_alerts', '1') === '1') {
      const when = new Date(row.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: homeTimeZone() });
      const what = newFlags.map((f) => RED_FLAGS[f].label.toLowerCase()).join(', ');
      const tapped = Date.parse(tapTime(body.tappedAt));
      const late = Date.now() - tapped > LATE_MINUTES * 60_000;
      const day = new Date(row.at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: homeTimeZone() });
      notify(`${late ? "LATE, the tablet had no WiFi until now. " : ''}Mom's check-in ${late ? `on ${day} ` : ''}at ${when}: she tapped ${what}. The app showed her the ${newFlags.some((f) => RED_FLAGS[f].help === '911') ? '911' : '988'} step.`);
    }
    sendJson(res, 200, { item: logRow(row) });
  });

  // Mom can undo her own tap for a couple of minutes.
  route('POST', /^\/api\/log\/(\d+)\/undo$/, 'any', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    const who = enteredBy(actor);
    const mine = before.entered_by_kind === who.kind && before.entered_by_id === who.id;
    const age = Date.now() - Date.parse(before.created_at);
    // Her own dose from today's pill list can be unchecked all day (the box is a toggle);
    // anything else she noted can be undone for a couple of minutes.
    const todaysDose = before.type === 'med' && Date.parse(before.at) >= pillDayStart(Date.now(), homeTimeZone());
    if (!actor.canEdit && (!mine || (!todaysDose && age > (UNDO_MINUTES + 1) * 60_000))) {
      throw new HttpError(403, 'Dad or Tony can fix this one.');
    }
    if (before.removed_at) return sendJson(res, 200, { ok: true });
    run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'undo', before, after: mustGet('log_entries', before.id, 'log entry') });
    checkLowSupply();
    sendJson(res, 200, { ok: true });
  });

  // Undo a whole med batch (all meds noted with one tap).
  route('POST', '/api/log/undo-batch', 'any', async (req, res, actor) => {
    const { batchId, tappedAt } = await readJson(req);
    const batch = clientId(batchId); // a whole batch, or one entry's own id
    const undoneAt = Date.parse(tapTime(tappedAt));
    const who = enteredBy(actor);
    const rows = all("SELECT * FROM log_entries WHERE (client_id = ? OR client_id LIKE ? ESCAPE '\\') AND removed_at IS NULL",
      batch, `${batch.replace(/[\\%_]/g, (c) => `\\${c}`)}:%`);
    for (const before of rows) {
      const mine = before.entered_by_kind === who.kind && before.entered_by_id === who.id;
      const age = undoneAt - Date.parse(before.created_at);
      const todaysDose = before.type === 'med' && Date.parse(before.at) >= pillDayStart(undoneAt, homeTimeZone());
      if (!actor.canEdit && (!mine || (!todaysDose && age > (UNDO_MINUTES + 1) * 60_000))) throw new HttpError(403, 'Dad or Tony can fix this one.');
    }
    for (const before of rows) {
      run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
      audit(actor, { entity: 'log', entityId: before.id, action: 'undo', before, after: mustGet('log_entries', before.id, 'log entry') });
    }
    checkLowSupply();
    sendJson(res, 200, { ok: true, removed: rows.length });
  });

  // Corrections by Dad and Tony.
  route('PUT', /^\/api\/log\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    const { at } = await readJson(req);
    const t = Date.parse(at);
    if (!Number.isFinite(t) || t > Date.now() + 5 * 60_000) throw new HttpError(400, 'Choose a time that has already happened.');
    run('UPDATE log_entries SET at = ? WHERE id = ?', new Date(t).toISOString(), before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'change-time', before, after: mustGet('log_entries', before.id, 'log entry') });
    checkLowSupply();
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', /^\/api\/log\/(\d+)$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'remove', before, after: mustGet('log_entries', before.id, 'log entry') });
    checkLowSupply();
    sendJson(res, 200, { ok: true });
  });

  route('POST', /^\/api\/log\/(\d+)\/restore$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    run('UPDATE log_entries SET removed_at = NULL WHERE id = ?', before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'restore', before, after: mustGet('log_entries', before.id, 'log entry') });
    checkLowSupply();
    sendJson(res, 200, { ok: true });
  });

  // ---------------- check-in choices ----------------
  function checkinChoices() {
    try {
      return { ...DEFAULT_CHOICES, ...JSON.parse(getSetting(db, 'checkin_choices', '{}')) };
    } catch {
      return DEFAULT_CHOICES;
    }
  }

  route('GET', '/api/checkin/choices', 'any', (req, res) => {
    sendJson(res, 200, {
      ...checkinChoices(),
      redFlags: Object.entries(RED_FLAGS).map(([key, v]) => ({ key, ...v })),
      redflagAlerts: getSetting(db, 'redflag_alerts', '1') === '1',
      sleepAskedToday: !!one(`SELECT 1 FROM log_entries WHERE type = 'checkin' AND removed_at IS NULL AND at >= ?
        AND (json_extract(details_json, '$.sleep') IS NOT NULL OR json_extract(details_json, '$.sleepHours') IS NOT NULL) LIMIT 1`,
      new Date(dayStart(Date.now(), homeTimeZone())).toISOString()),
      today: checkinToday(),
      gad7Due: gad7Due(),
    });
  });

  function gad7Due() {
    const recent = (since, path) => !!one(`SELECT 1 FROM log_entries WHERE type = 'checkin' AND removed_at IS NULL AND at >= ?
      AND json_extract(details_json, ?) IS NOT NULL LIMIT 1`, nowIso(-since), path);
    return !recent(GAD7_EVERY_DAYS * 86_400_000, '$.gad7.score') && !recent(GAD7_NOT_NOW_HOURS * 3_600_000, '$.gad7.notNow');
  }

  route('PUT', '/api/checkin/choices', 'edit', async (req, res, actor) => {
    const body = await readJson(req);
    const next = {};
    for (const k of ['body', 'triggers', 'tried']) {
      next[k] = textList(body[k], 15, 60);
      if (!next[k].length) throw new HttpError(400, 'Each question needs at least one choice.');
    }
    setSetting(db, actor, 'checkin_choices', JSON.stringify(next));
    sendJson(res, 200, { ok: true });
  });

  route('PUT', '/api/settings/redflag-alerts', 'admin', async (req, res, actor) => {
    const { on } = await readJson(req);
    setSetting(db, actor, 'redflag_alerts', on ? '1' : '0');
    sendJson(res, 200, { ok: true });
  });

  // ---------------- lifelines ----------------
  function lifelineOut(l) {
    return {
      id: l.id, title: l.title, kind: l.kind, summary: l.summary, steps: JSON.parse(l.steps_json),
      appPackage: l.app_package, appLabel: l.app_label, favorite: !!l.favorite, active: !!l.active, sort: l.sort,
    };
  }

  route('GET', '/api/lifelines', 'any', (req, res, actor, url) => {
    const includeStopped = actor.canEdit && url.searchParams.get('all') === '1';
    const rows = all(`SELECT * FROM lifelines ${includeStopped ? '' : 'WHERE active = 1'} ORDER BY active DESC, favorite DESC, sort, id`);
    sendJson(res, 200, { items: rows.map(lifelineOut) });
  });

  // An Android package name like com.elevatelabs.geonosis, or nothing.
  function readApp(body) {
    const pkg = String(body.appPackage ?? '').trim();
    if (pkg && !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) {
      throw new HttpError(400, 'That app name should look like com.example.app.');
    }
    return { app_package: pkg, app_label: pkg ? text(body.appLabel, 40, { label: 'The app name' }) || 'the app' : '' };
  }

  function readLifeline(body) {
    const kind = body.kind === 'breathing' ? 'breathing' : 'steps';
    const steps = textList(body.steps, 12, 300);
    if (kind === 'steps' && !steps.length) throw new HttpError(400, 'Add at least one step.');
    return {
      title: text(body.title, 80, { required: true, label: 'The title' }),
      kind, summary: text(body.summary, 200, { label: 'The short description' }),
      steps_json: JSON.stringify(steps),
      ...readApp(body),
    };
  }

  route('POST', '/api/lifelines', 'edit', async (req, res, actor) => {
    const l = readLifeline(await readJson(req));
    const sort = (one('SELECT MAX(sort) AS s FROM lifelines')?.s ?? 0) + 1;
    const { lastInsertRowid } = run(`INSERT INTO lifelines (title, kind, summary, steps_json, app_package, app_label, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, l.title, l.kind, l.summary, l.steps_json, l.app_package, l.app_label, sort);
    const after = mustGet('lifelines', Number(lastInsertRowid), 'lifeline');
    audit(actor, { entity: 'lifeline', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: lifelineOut(after) });
  });

  route('PUT', /^\/api\/lifelines\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('lifelines', idOf(match), 'lifeline');
    const l = readLifeline(await readJson(req));
    run('UPDATE lifelines SET title = ?, kind = ?, summary = ?, steps_json = ?, app_package = ?, app_label = ? WHERE id = ?',
      l.title, l.kind, l.summary, l.steps_json, l.app_package, l.app_label, before.id);
    const after = mustGet('lifelines', before.id, 'lifeline');
    audit(actor, { entity: 'lifeline', entityId: before.id, action: 'update', before, after });
    sendJson(res, 200, { item: lifelineOut(after) });
  });

  for (const [action, active] of [['stop', 0], ['restart', 1]]) {
    route('POST', new RegExp(`^/api/lifelines/(\\d+)/${action}$`), 'edit', (req, res, actor, url, match) => {
      const before = mustGet('lifelines', idOf(match), 'lifeline');
      run('UPDATE lifelines SET active = ? WHERE id = ?', active, before.id);
      audit(actor, { entity: 'lifeline', entityId: before.id, action: action === 'stop' ? 'hide' : 'show', before, after: mustGet('lifelines', before.id, 'lifeline') });
      sendJson(res, 200, { ok: true });
    });
  }

  // Favorites are Mom's to set.
  route('POST', /^\/api\/lifelines\/(\d+)\/favorite$/, 'any', async (req, res, actor, url, match) => {
    const before = mustGet('lifelines', idOf(match), 'lifeline');
    const { favorite } = await readJson(req);
    run('UPDATE lifelines SET favorite = ? WHERE id = ?', favorite ? 1 : 0, before.id);
    audit(actor, { entity: 'lifeline', entityId: before.id, action: favorite ? 'favorite' : 'unfavorite', before, after: mustGet('lifelines', before.id, 'lifeline') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- Mom's notes and questions ----------------
  route('GET', '/api/notes', 'any', (req, res) => {
    // Mom's own list: caregivers' private questions and merged duplicates stay out of it.
    const rows = all(`SELECT * FROM notes WHERE removed_at IS NULL AND merged_into IS NULL AND private = 0
      ORDER BY created_at DESC, id DESC`);
    sendJson(res, 200, { items: rows.map((n) => ({
      id: n.id, clientId: n.client_id, kind: n.kind, text: n.text, askedAt: n.asked_at, createdAt: n.created_at,
      ...(n.show_answer && n.answer ? { answer: n.answer } : {}),
    })) });
  });

  // A note is named by its number, or by its own id if it was written offline.
  const NOTE = '(\\d+|n-[a-z0-9]{8,60})';
  function noteOf(match) {
    if (/^\d+$/.test(match[1])) return mustGet('notes', idOf(match), 'note');
    const row = one('SELECT * FROM notes WHERE client_id = ?', match[1]);
    if (!row) throw new HttpError(404, 'No such note.');
    return row;
  }

  route('POST', '/api/notes', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const kind = body.kind === 'question' ? 'question' : 'note';
    const t = text(body.text, 2000, { required: true, label: 'The note' });
    const cid = body.clientId == null ? null : clientId(body.clientId);
    const already = cid && one('SELECT id FROM notes WHERE client_id = ?', cid);
    if (already) return sendJson(res, 200, { id: already.id });
    const { lastInsertRowid } = run('INSERT INTO notes (kind, text, client_id, created_at) VALUES (?, ?, ?, ?)', kind, t, cid, tapTime(body.tappedAt));
    const after = mustGet('notes', Number(lastInsertRowid), 'note');
    audit(actor, { entity: 'note', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { id: after.id });
  });

  route('PUT', new RegExp(`^/api/notes/${NOTE}$`), 'any', async (req, res, actor, url, match) => {
    const before = noteOf(match);
    const t = text((await readJson(req)).text, 2000, { required: true, label: 'The note' });
    run('UPDATE notes SET text = ? WHERE id = ?', t, before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'update', before, after: mustGet('notes', before.id, 'note') });
    sendJson(res, 200, { ok: true });
  });

  route('POST', new RegExp(`^/api/notes/${NOTE}/asked$`), 'any', async (req, res, actor, url, match) => {
    const before = noteOf(match);
    const { asked, tappedAt } = await readJson(req);
    run('UPDATE notes SET asked_at = ? WHERE id = ?', asked ? tapTime(tappedAt) : null, before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: asked ? 'asked' : 'not-asked', before, after: mustGet('notes', before.id, 'note') });
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', new RegExp(`^/api/notes/${NOTE}$`), 'any', (req, res, actor, url, match) => {
    const before = noteOf(match);
    run('UPDATE notes SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'remove', before, after: mustGet('notes', before.id, 'note') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- to-do list ----------------
  // Dad and Tony keep it. Items they share show on Mom's tablet, and she can tick those off.
  function todoOut(t) {
    return { id: t.id, title: t.title, note: t.note, shared: !!t.shared, doneAt: t.done_at, doneBy: t.done_by, active: !!t.active, sort: t.sort };
  }

  route('GET', '/api/todos', 'any', (req, res, actor) => {
    const rows = all(`SELECT * FROM todos WHERE active = 1 ${actor.canEdit ? '' : 'AND shared = 1'}
      ORDER BY (done_at IS NOT NULL), sort, id`);
    sendJson(res, 200, { items: rows.map(todoOut) });
  });

  function readTodo(body, before = {}) {
    return {
      title: text(body.title, 200, { required: true, label: 'The item' }),
      note: text(body.note, 1000, { label: 'The note' }),
      shared: Object.hasOwn(body, 'shared') ? (body.shared ? 1 : 0) : before.shared ?? 0,
    };
  }

  route('POST', '/api/todos', 'edit', async (req, res, actor) => {
    const t = readTodo(await readJson(req));
    const sort = (one('SELECT MAX(sort) AS s FROM todos')?.s ?? 0) + 1;
    const { lastInsertRowid } = run('INSERT INTO todos (title, note, shared, sort) VALUES (?, ?, ?, ?)', t.title, t.note, t.shared, sort);
    const after = mustGet('todos', Number(lastInsertRowid), 'item');
    audit(actor, { entity: 'todo', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: todoOut(after) });
  });

  route('PUT', /^\/api\/todos\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('todos', idOf(match), 'item');
    const t = readTodo(await readJson(req), before);
    run('UPDATE todos SET title = ?, note = ?, shared = ? WHERE id = ?', t.title, t.note, t.shared, before.id);
    const after = mustGet('todos', before.id, 'item');
    audit(actor, { entity: 'todo', entityId: before.id, action: 'update', before, after });
    sendJson(res, 200, { item: todoOut(after) });
  });

  route('POST', /^\/api\/todos\/(\d+)\/done$/, 'any', async (req, res, actor, url, match) => {
    const before = mustGet('todos', idOf(match), 'item');
    if (!actor.canEdit && !before.shared) throw new HttpError(404, 'No such item.');
    const { done, tappedAt } = await readJson(req);
    run('UPDATE todos SET done_at = ?, done_by = ? WHERE id = ?', done ? tapTime(tappedAt) : null, done ? actor.name : null, before.id);
    const after = mustGet('todos', before.id, 'item');
    audit(actor, { entity: 'todo', entityId: before.id, action: done ? 'done' : 'not-done', before, after });
    sendJson(res, 200, { item: todoOut(after) });
  });

  route('DELETE', /^\/api\/todos\/(\d+)$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('todos', idOf(match), 'item');
    run('UPDATE todos SET active = 0 WHERE id = ?', before.id);
    audit(actor, { entity: 'todo', entityId: before.id, action: 'remove', before, after: mustGet('todos', before.id, 'item') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- phone numbers ----------------
  route('GET', '/api/contacts', 'any', (req, res) => {
    sendJson(res, 200, { items: all('SELECT id, name, role, phone, note, sort FROM contacts WHERE active = 1 ORDER BY sort, id') });
  });

  function readContact(body) {
    const role = CONTACT_ROLES.includes(body.role) ? body.role : 'other';
    return {
      name: text(body.name, 80, { required: true, label: 'The name' }), role,
      phone: text(body.phone, 40, { required: true, label: 'The phone number' }),
      note: text(body.note, 200, { label: 'The note' }),
    };
  }

  route('POST', '/api/contacts', 'edit', async (req, res, actor) => {
    const c = readContact(await readJson(req));
    const sort = (one('SELECT MAX(sort) AS s FROM contacts')?.s ?? 0) + 1;
    const { lastInsertRowid } = run('INSERT INTO contacts (name, role, phone, note, sort) VALUES (?, ?, ?, ?, ?)', c.name, c.role, c.phone, c.note, sort);
    const after = mustGet('contacts', Number(lastInsertRowid), 'contact');
    audit(actor, { entity: 'contact', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: after });
  });

  route('PUT', /^\/api\/contacts\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('contacts', idOf(match), 'contact');
    const c = readContact(await readJson(req));
    run('UPDATE contacts SET name = ?, role = ?, phone = ?, note = ? WHERE id = ?', c.name, c.role, c.phone, c.note, before.id);
    audit(actor, { entity: 'contact', entityId: before.id, action: 'update', before, after: mustGet('contacts', before.id, 'contact') });
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', /^\/api\/contacts\/(\d+)$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('contacts', idOf(match), 'contact');
    run('UPDATE contacts SET active = 0 WHERE id = ?', before.id);
    audit(actor, { entity: 'contact', entityId: before.id, action: 'remove', before, after: mustGet('contacts', before.id, 'contact') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- undo from the change history ----------------
  route('POST', /^\/api\/history\/(\d+)\/undo$/, 'edit', (req, res, actor, url, match) => {
    const change = one('SELECT * FROM change_history WHERE id = ?', idOf(match));
    if (!change) throw new HttpError(404, 'No such change.');
    const spec = UNDOABLE[change.entity];
    if (!spec || !change.entity_id) throw new HttpError(400, "This change can't be undone here.");
    const id = Number(change.entity_id);
    const current = mustGet(spec.table, id, change.entity);
    const target = change.before_json ? JSON.parse(change.before_json) : null;
    if (!target) {
      // Undoing a create: hide it rather than delete, so nothing is lost.
      if ('active' in current) run(`UPDATE ${spec.table} SET active = 0 WHERE id = ?`, id);
      else run(`UPDATE ${spec.table} SET removed_at = ? WHERE id = ?`, nowIso(), id);
    } else {
      const sets = spec.cols.map((c) => `${c} = ?`).join(', ');
      run(`UPDATE ${spec.table} SET ${sets} WHERE id = ?`, ...spec.cols.map((c) => (c in target ? target[c] : current[c])), id);
    }
    audit(actor, { entity: change.entity, entityId: id, action: `undo ${change.action}`, before: current, after: mustGet(spec.table, id, change.entity) });
    checkLowSupply();
    sendJson(res, 200, { ok: true });
  });

  function homeTimeZone() { return getSetting(db, 'home_timezone', 'America/New_York'); }
  return { homeTimeZone };
}
