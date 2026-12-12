// Phase 2: Mom's daily tools. Meds, the shared log, check-ins, lifelines, her notes, and phone numbers.
// Access levels: 'any' = the tablet, Dad, or Tony; 'edit' = caregiver PIN on the tablet, Dad, or Tony.
import { getSetting, setSetting, nowIso } from './db.js';

export const UNDO_MINUTES = 2;          // how long Mom can undo her own tap
const BACKDATE_HOURS = 48;              // offline taps may arrive this late
const CHECKIN_UPDATE_MINUTES = 60;      // a check-in can keep filling in for this long

// Red flags are fixed: they can't be edited away. Each opens one Get help card.
export const RED_FLAGS = {
  chest_pain: { label: 'Chest pain', help: '911' },
  breathing: { label: 'Trouble breathing', help: '911' },
  confused: { label: 'Feeling confused', help: '911' },
  fall: { label: 'Had a fall', help: '911' },
  self_harm: { label: 'Thoughts of harming myself', help: '988' },
};

export const DEFAULT_CHOICES = {
  body: ['Racing heart', 'Tight chest', 'Shaky', "Can't sleep", 'Stomach upset', "Can't sit still", 'Other'],
  triggers: ['Woke up this way', 'A thought or worry', 'Something someone said', 'Health worry', 'Not sure'],
  tried: ['Meds', 'A lifeline', 'Talked to someone', 'Nothing yet'],
};

const MED_FIELDS = ['name', 'dose', 'purpose', 'schedule', 'prescriber'];
const CONTACT_FIELDS = ['name', 'role', 'phone', 'note'];
const CONTACT_ROLES = ['doctor', 'pharmacy', 'family', 'other'];

// Tables whose changes can be undone from the change history.
const UNDOABLE = {
  medication: { table: 'medications', cols: ['name', 'dose', 'purpose', 'schedule', 'prescriber', 'sort', 'active'] },
  lifeline: { table: 'lifelines', cols: ['title', 'kind', 'summary', 'steps_json', 'app_package', 'app_label', 'favorite', 'sort', 'active'] },
  contact: { table: 'contacts', cols: ['name', 'role', 'phone', 'note', 'sort', 'active'] },
  log: { table: 'log_entries', cols: ['at', 'details_json', 'removed_at'] },
  note: { table: 'notes', cols: ['text', 'asked_at', 'removed_at'] },
};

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
      id: r.id, type: r.type, at: r.at, createdAt: r.created_at, refId: r.ref_id,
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

  route('GET', '/api/meds', 'any', (req, res, actor, url) => {
    const includeStopped = actor.canEdit && url.searchParams.get('all') === '1';
    const rows = all(`SELECT * FROM medications ${includeStopped ? '' : 'WHERE active = 1'} ORDER BY active DESC, sort, id`);
    sendJson(res, 200, { items: rows.map((m) => ({ ...m, active: !!m.active, lastTaken: lastTaken(m.id) })) });
  });

  function readMed(body) {
    return {
      name: text(body.name, 120, { required: true, label: 'The name' }),
      dose: text(body.dose, 120, { label: 'The dose' }),
      purpose: text(body.purpose, 200, { label: 'What it is for' }),
      schedule: text(body.schedule, 200, { label: 'When to take it' }),
      prescriber: text(body.prescriber, 120, { label: 'The prescriber' }),
    };
  }

  route('POST', '/api/meds', 'edit', async (req, res, actor) => {
    const m = readMed(await readJson(req));
    const sort = (one('SELECT MAX(sort) AS s FROM medications')?.s ?? 0) + 1;
    const { lastInsertRowid } = run(`INSERT INTO medications (name, dose, purpose, schedule, prescriber, sort)
      VALUES (?, ?, ?, ?, ?, ?)`, m.name, m.dose, m.purpose, m.schedule, m.prescriber, sort);
    const after = mustGet('medications', Number(lastInsertRowid), 'medicine');
    audit(actor, { entity: 'medication', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: after });
  });

  route('PUT', /^\/api\/meds\/(\d+)$/, 'edit', async (req, res, actor, url, match) => {
    const before = mustGet('medications', idOf(match), 'medicine');
    const body = await readJson(req);
    const m = readMed(body);
    // A dose change needs a second look: the app shows old and new side by side first.
    if (m.dose !== before.dose && body.confirmDose !== m.dose) {
      return sendJson(res, 409, { needDoseConfirm: true, oldDose: before.dose, newDose: m.dose, name: m.name });
    }
    run(`UPDATE medications SET name = ?, dose = ?, purpose = ?, schedule = ?, prescriber = ? WHERE id = ?`,
      m.name, m.dose, m.purpose, m.schedule, m.prescriber, before.id);
    const after = mustGet('medications', before.id, 'medicine');
    audit(actor, { entity: 'medication', entityId: before.id, action: m.dose !== before.dose ? 'dose-change' : 'update', before, after });
    sendJson(res, 200, { item: after });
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
  for (const [path, table, entity] of [['meds', 'medications', 'medication'], ['lifelines', 'lifelines', 'lifeline'], ['contacts', 'contacts', 'contact']]) {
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
    const rows = all(`SELECT * FROM log_entries WHERE at >= ? ${withRemoved ? '' : 'AND removed_at IS NULL'}
      ORDER BY at DESC, id DESC LIMIT 1000`, nowIso(-days * 86_400_000));
    sendJson(res, 200, { items: rows.map(logRow), undoMinutes: UNDO_MINUTES });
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
      out.push(logRow(insertLog(actor, {
        cid: `${batch}:${medId}`, type: 'med', at, refId: medId,
        details: { name: med.name, dose: med.dose },
      })));
    }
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
    };
  }

  // A check-in saves as she goes (so a red flag is saved even if she stops there) and is one entry.
  route('POST', '/api/log/checkin', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const cid = clientId(body.clientId);
    const details = readCheckin(body);
    const existing = one('SELECT * FROM log_entries WHERE client_id = ?', cid);
    let row;
    let newFlags = details.redFlags;
    if (!existing) {
      row = insertLog(actor, { cid, type: 'checkin', at: tapTime(body.at), details });
    } else {
      const who = enteredBy(actor);
      const sameAuthor = existing.entered_by_kind === who.kind && existing.entered_by_id === who.id;
      const fresh = Date.now() - Date.parse(existing.created_at) < CHECKIN_UPDATE_MINUTES * 60_000;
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
      notify(`Mom's check-in at ${when}: she tapped ${what}. The app showed her the ${newFlags.some((f) => RED_FLAGS[f].help === '911') ? '911' : '988'} step.`);
    }
    sendJson(res, 200, { item: logRow(row) });
  });

  // Mom can undo her own tap for a couple of minutes.
  route('POST', /^\/api\/log\/(\d+)\/undo$/, 'any', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    const who = enteredBy(actor);
    const mine = before.entered_by_kind === who.kind && before.entered_by_id === who.id;
    const age = Date.now() - Date.parse(before.created_at);
    if (!actor.canEdit && (!mine || age > (UNDO_MINUTES + 1) * 60_000)) {
      throw new HttpError(403, 'Dad or Tony can fix this one.');
    }
    if (before.removed_at) return sendJson(res, 200, { ok: true });
    run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'undo', before, after: mustGet('log_entries', before.id, 'log entry') });
    sendJson(res, 200, { ok: true });
  });

  // Undo a whole med batch (all meds noted with one tap).
  route('POST', '/api/log/undo-batch', 'any', async (req, res, actor) => {
    const { batchId } = await readJson(req);
    const batch = clientId(batchId);
    const who = enteredBy(actor);
    const rows = all("SELECT * FROM log_entries WHERE client_id LIKE ? ESCAPE '\\' AND removed_at IS NULL",
      `${batch.replace(/[\\%_]/g, (c) => `\\${c}`)}:%`);
    for (const before of rows) {
      const mine = before.entered_by_kind === who.kind && before.entered_by_id === who.id;
      const age = Date.now() - Date.parse(before.created_at);
      if (!actor.canEdit && (!mine || age > (UNDO_MINUTES + 1) * 60_000)) throw new HttpError(403, 'Dad or Tony can fix this one.');
    }
    for (const before of rows) {
      run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
      audit(actor, { entity: 'log', entityId: before.id, action: 'undo', before, after: mustGet('log_entries', before.id, 'log entry') });
    }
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
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', /^\/api\/log\/(\d+)$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    run('UPDATE log_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'remove', before, after: mustGet('log_entries', before.id, 'log entry') });
    sendJson(res, 200, { ok: true });
  });

  route('POST', /^\/api\/log\/(\d+)\/restore$/, 'edit', (req, res, actor, url, match) => {
    const before = mustGet('log_entries', idOf(match), 'log entry');
    run('UPDATE log_entries SET removed_at = NULL WHERE id = ?', before.id);
    audit(actor, { entity: 'log', entityId: before.id, action: 'restore', before, after: mustGet('log_entries', before.id, 'log entry') });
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
    });
  });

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
    const rows = all('SELECT id, kind, text, asked_at, created_at FROM notes WHERE removed_at IS NULL ORDER BY created_at DESC, id DESC');
    sendJson(res, 200, { items: rows.map((n) => ({ id: n.id, kind: n.kind, text: n.text, askedAt: n.asked_at, createdAt: n.created_at })) });
  });

  route('POST', '/api/notes', 'any', async (req, res, actor) => {
    const body = await readJson(req);
    const kind = body.kind === 'question' ? 'question' : 'note';
    const t = text(body.text, 2000, { required: true, label: 'The note' });
    const { lastInsertRowid } = run('INSERT INTO notes (kind, text) VALUES (?, ?)', kind, t);
    const after = mustGet('notes', Number(lastInsertRowid), 'note');
    audit(actor, { entity: 'note', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { id: after.id });
  });

  route('PUT', /^\/api\/notes\/(\d+)$/, 'any', async (req, res, actor, url, match) => {
    const before = mustGet('notes', idOf(match), 'note');
    const t = text((await readJson(req)).text, 2000, { required: true, label: 'The note' });
    run('UPDATE notes SET text = ? WHERE id = ?', t, before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'update', before, after: mustGet('notes', before.id, 'note') });
    sendJson(res, 200, { ok: true });
  });

  route('POST', /^\/api\/notes\/(\d+)\/asked$/, 'any', async (req, res, actor, url, match) => {
    const before = mustGet('notes', idOf(match), 'note');
    const { asked } = await readJson(req);
    run('UPDATE notes SET asked_at = ? WHERE id = ?', asked ? nowIso() : null, before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: asked ? 'asked' : 'not-asked', before, after: mustGet('notes', before.id, 'note') });
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', /^\/api\/notes\/(\d+)$/, 'any', (req, res, actor, url, match) => {
    const before = mustGet('notes', idOf(match), 'note');
    run('UPDATE notes SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'remove', before, after: mustGet('notes', before.id, 'note') });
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
      run(`UPDATE ${spec.table} SET ${sets} WHERE id = ?`, ...spec.cols.map((c) => target[c] ?? null), id);
    }
    audit(actor, { entity: change.entity, entityId: id, action: `undo ${change.action}`, before: current, after: mustGet(spec.table, id, change.entity) });
    sendJson(res, 200, { ok: true });
  });

  function homeTimeZone() { return getSetting(db, 'home_timezone', 'America/New_York'); }
  return { homeTimeZone };
}
