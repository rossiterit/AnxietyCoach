// Caregiver Records (Phase 3a): insurance-card photos, the medical history (narrative, timeline,
// attached records), and curating Mom's questions. Everything here is 'records' access: a
// signed-in person only (Dad's phone, Tony), never the tablet, even in caregiver mode.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSetting, setSetting, nowIso } from './db.js';

export const MAX_FILE_BYTES = 15 * 1024 * 1024; // nginx allows 15m per request
const NARRATIVE_MAX = 100_000;

// Only these, identified by their first bytes rather than what the browser claims.
function sniff(buf) {
  const s = (a, b) => buf.subarray(a, b).toString('latin1');
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (s(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp';
  if (s(0, 5) === '%PDF-') return 'application/pdf';
  if (s(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(s(8, 12))) return 'image/heic';
  return null;
}

export function registerRecords({ route, db, readJson, sendJson, HttpError, audit, filesDir }) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const idOf = (m) => Number(m[1]);
  const mustGet = (table, id, label) => {
    const row = one(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!row) throw new HttpError(404, `No such ${label}.`);
    return row;
  };
  const text = (v, max, label, required = false) => {
    const t = String(v ?? '').trim();
    if (required && !t) throw new HttpError(400, `${label} can't be empty.`);
    if (t.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most).`);
    return t;
  };

  // ---------------- files ----------------
  const fileOut = (f) => ({
    id: f.id, kind: f.kind, label: f.label, name: f.original_name, mime: f.mime, size: f.size,
    entryId: f.entry_id, createdAt: f.created_at, createdBy: f.created_by,
  });

  route('GET', '/api/records/files', 'records', (req, res, actor, url) => {
    const kind = url.searchParams.get('kind');
    const entry = url.searchParams.get('entryId');
    const rows = all(`SELECT * FROM files WHERE removed_at IS NULL
      ${kind ? 'AND kind = ?' : ''} ${entry ? 'AND entry_id = ?' : ''} ORDER BY created_at DESC, id DESC`,
    ...[kind, entry ? Number(entry) : null].filter((x) => x != null));
    sendJson(res, 200, { items: rows.map(fileOut) });
  });

  // The body is the file itself. Details come in the query string.
  route('POST', '/api/records/files', 'records', async (req, res, actor, url) => {
    const kind = url.searchParams.get('kind');
    if (kind !== 'insurance' && kind !== 'record') throw new HttpError(400, 'Unknown kind of file.');
    const entryId = url.searchParams.get('entryId') ? Number(url.searchParams.get('entryId')) : null;
    if (entryId) mustGet('history_entries', entryId, 'history entry');
    const label = text(url.searchParams.get('label'), 120, 'The label');
    const name = text(url.searchParams.get('name'), 200, 'The file name').replace(/[^\w .()-]/g, '_');
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > MAX_FILE_BYTES) throw new HttpError(413, 'That file is over 15 MB.');
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_FILE_BYTES) throw new HttpError(413, 'That file is over 15 MB.');
      chunks.push(c);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) throw new HttpError(400, 'The file is empty.');
    const mime = sniff(buf);
    if (!mime) throw new HttpError(415, 'Please upload a photo (JPEG, PNG, HEIC, WebP) or a PDF.');
    fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
    const stored = crypto.randomBytes(16).toString('hex');
    const tmp = path.join(filesDir, `.${stored}.part`);
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, path.join(filesDir, stored));
    const { lastInsertRowid } = run(`INSERT INTO files (kind, label, original_name, mime, size, stored_name, entry_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, kind, label, name, mime, buf.length, stored, entryId, actor.name);
    const after = mustGet('files', Number(lastInsertRowid), 'file');
    audit(actor, { entity: 'file', entityId: after.id, action: 'upload', after });
    sendJson(res, 200, { item: fileOut(after) });
  });

  route('GET', /^\/api\/records\/files\/(\d+)\/raw$/, 'records', (req, res, actor, url, match) => {
    const f = mustGet('files', idOf(match), 'file');
    if (f.removed_at) throw new HttpError(404, 'No such file.');
    const full = path.join(filesDir, f.stored_name);
    if (!fs.existsSync(full)) throw new HttpError(404, 'That file is missing on the server.');
    const download = url.searchParams.get('download') === '1';
    res.writeHead(200, {
      'Content-Type': f.mime, 'Content-Length': f.size,
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${f.original_name.replace(/"/g, '') || `file-${f.id}`}"`,
    });
    fs.createReadStream(full).pipe(res);
  });

  route('PUT', /^\/api\/records\/files\/(\d+)$/, 'records', async (req, res, actor, url, match) => {
    const before = mustGet('files', idOf(match), 'file');
    const label = text((await readJson(req)).label, 120, 'The label');
    run('UPDATE files SET label = ? WHERE id = ?', label, before.id);
    audit(actor, { entity: 'file', entityId: before.id, action: 'update', before, after: mustGet('files', before.id, 'file') });
    sendJson(res, 200, { ok: true });
  });

  // Removing hides it; the stored file stays so the change can be undone from the history.
  route('DELETE', /^\/api\/records\/files\/(\d+)$/, 'records', (req, res, actor, url, match) => {
    const before = mustGet('files', idOf(match), 'file');
    run('UPDATE files SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'file', entityId: before.id, action: 'remove', before, after: mustGet('files', before.id, 'file') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- medical history ----------------
  route('GET', '/api/records/narrative', 'records', (req, res) => {
    sendJson(res, 200, { text: getSetting(db, 'history_narrative', '') });
  });

  route('PUT', '/api/records/narrative', 'records', async (req, res, actor) => {
    const t = text((await readJson(req, { max: 512 * 1024 })).text, NARRATIVE_MAX, 'The narrative');
    setSetting(db, actor, 'history_narrative', t);
    sendJson(res, 200, { ok: true });
  });

  const entryOut = (e) => ({
    id: e.id, day: e.day, title: e.title, body: e.body,
    files: all('SELECT * FROM files WHERE entry_id = ? AND removed_at IS NULL ORDER BY id', e.id).map(fileOut),
  });

  function readEntry(body) {
    const day = String(body.day ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new HttpError(400, 'Choose a date.');
    return { day, title: text(body.title, 200, 'The title', true), body: text(body.body, 20_000, 'The details') };
  }

  route('GET', '/api/records/timeline', 'records', (req, res) => {
    sendJson(res, 200, { items: all('SELECT * FROM history_entries WHERE removed_at IS NULL ORDER BY day DESC, id DESC').map(entryOut) });
  });

  route('POST', '/api/records/timeline', 'records', async (req, res, actor) => {
    const e = readEntry(await readJson(req, { max: 256 * 1024 }));
    const { lastInsertRowid } = run('INSERT INTO history_entries (day, title, body) VALUES (?, ?, ?)', e.day, e.title, e.body);
    const after = mustGet('history_entries', Number(lastInsertRowid), 'history entry');
    audit(actor, { entity: 'entry', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: entryOut(after) });
  });

  route('PUT', /^\/api\/records\/timeline\/(\d+)$/, 'records', async (req, res, actor, url, match) => {
    const before = mustGet('history_entries', idOf(match), 'history entry');
    const e = readEntry(await readJson(req, { max: 256 * 1024 }));
    run('UPDATE history_entries SET day = ?, title = ?, body = ? WHERE id = ?', e.day, e.title, e.body, before.id);
    audit(actor, { entity: 'entry', entityId: before.id, action: 'update', before, after: mustGet('history_entries', before.id, 'history entry') });
    sendJson(res, 200, { ok: true });
  });

  route('DELETE', /^\/api\/records\/timeline\/(\d+)$/, 'records', (req, res, actor, url, match) => {
    const before = mustGet('history_entries', idOf(match), 'history entry');
    run('UPDATE history_entries SET removed_at = ? WHERE id = ?', nowIso(), before.id);
    audit(actor, { entity: 'entry', entityId: before.id, action: 'remove', before, after: mustGet('history_entries', before.id, 'history entry') });
    sendJson(res, 200, { ok: true });
  });

  // ---------------- questions ----------------
  const TAGS = ['', 'doctor', 'family'];
  const questionOut = (n) => ({
    id: n.id, text: n.text, tag: n.tag, answer: n.answer, showAnswer: !!n.show_answer, askedAt: n.asked_at,
    createdAt: n.created_at, fromMom: !n.private, mergedInto: n.merged_into,
  });

  route('GET', '/api/records/questions', 'records', (req, res) => {
    const rows = all(`SELECT * FROM notes WHERE kind = 'question' AND removed_at IS NULL ORDER BY created_at DESC, id DESC`);
    const kept = rows.filter((n) => n.merged_into == null).map((n) => {
      const dupes = rows.filter((d) => d.merged_into === n.id).map(questionOut);
      const times = [n.created_at, ...dupes.map((d) => d.createdAt)].sort();
      return { ...questionOut(n), duplicates: dupes, timesAsked: 1 + dupes.length, firstAsked: times[0] };
    });
    sendJson(res, 200, { items: kept });
  });

  route('POST', '/api/records/questions', 'records', async (req, res, actor) => {
    const body = await readJson(req);
    const t = text(body.text, 2000, 'The question', true);
    const tag = TAGS.includes(body.tag) ? body.tag : '';
    const { lastInsertRowid } = run("INSERT INTO notes (kind, text, tag, private) VALUES ('question', ?, ?, 1)", t, tag);
    const after = mustGet('notes', Number(lastInsertRowid), 'question');
    audit(actor, { entity: 'note', entityId: after.id, action: 'create', after });
    sendJson(res, 200, { item: questionOut(after) });
  });

  route('PUT', /^\/api\/records\/questions\/(\d+)$/, 'records', async (req, res, actor, url, match) => {
    const before = mustGet('notes', idOf(match), 'question');
    if (before.kind !== 'question') throw new HttpError(404, 'No such question.');
    const body = await readJson(req);
    const t = Object.hasOwn(body, 'text') ? text(body.text, 2000, 'The question', true) : before.text;
    const tag = Object.hasOwn(body, 'tag') ? (TAGS.includes(body.tag) ? body.tag : '') : before.tag;
    const answer = Object.hasOwn(body, 'answer') ? text(body.answer, 4000, 'The answer') : before.answer;
    const show = Object.hasOwn(body, 'showAnswer') ? (body.showAnswer ? 1 : 0) : before.show_answer;
    run('UPDATE notes SET text = ?, tag = ?, answer = ?, show_answer = ? WHERE id = ?', t, tag, answer, show, before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'curate', before, after: mustGet('notes', before.id, 'question') });
    sendJson(res, 200, { ok: true });
  });

  // Fold a duplicate into the question that stays. Its own duplicates come along.
  route('POST', /^\/api\/records\/questions\/(\d+)\/merge$/, 'records', async (req, res, actor, url, match) => {
    const dupe = mustGet('notes', idOf(match), 'question');
    const into = mustGet('notes', Number((await readJson(req)).into), 'question');
    if (dupe.kind !== 'question' || into.kind !== 'question' || dupe.id === into.id || into.merged_into != null) {
      throw new HttpError(400, 'Choose a different question to keep.');
    }
    for (const child of all('SELECT * FROM notes WHERE merged_into = ?', dupe.id)) {
      run('UPDATE notes SET merged_into = ? WHERE id = ?', into.id, child.id);
      audit(actor, { entity: 'note', entityId: child.id, action: 'merge', before: child, after: mustGet('notes', child.id, 'question') });
    }
    run('UPDATE notes SET merged_into = ? WHERE id = ?', into.id, dupe.id);
    audit(actor, { entity: 'note', entityId: dupe.id, action: 'merge', before: dupe, after: mustGet('notes', dupe.id, 'question') });
    sendJson(res, 200, { ok: true });
  });

  route('POST', /^\/api\/records\/questions\/(\d+)\/unmerge$/, 'records', (req, res, actor, url, match) => {
    const before = mustGet('notes', idOf(match), 'question');
    run('UPDATE notes SET merged_into = NULL WHERE id = ?', before.id);
    audit(actor, { entity: 'note', entityId: before.id, action: 'unmerge', before, after: mustGet('notes', before.id, 'question') });
    sendJson(res, 200, { ok: true });
  });
}
