// SQLite via Node's built-in driver (no native modules to compile on the droplet).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

// Each entry runs once, in order. Never edit a shipped migration; add a new one.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver')),
    password_hash TEXT NOT NULL,
    totp_secret TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE devices (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    revoked_at TEXT,
    last_seen_at TEXT,
    last_build TEXT,
    battery INTEGER,
    charging INTEGER
  );

  -- One row per signed-in browser. Only a SHA-256 of the cookie token is stored.
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('user', 'device', 'pin')),
    user_id INTEGER REFERENCES users(id),
    device_id INTEGER REFERENCES devices(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT,
    last_used_at TEXT
  );

  CREATE TABLE pairing_codes (
    code_hash TEXT PRIMARY KEY,
    device_name TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Every change records who made it and when, with before/after for undo.
  CREATE TABLE change_history (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    actor_kind TEXT NOT NULL,
    actor_id INTEGER,
    actor_name TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT,
    action TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT
  );
  CREATE INDEX change_history_entity ON change_history(entity, entity_id);

  -- Failed sign-in and PIN attempts, for lockouts.
  CREATE TABLE attempts (
    id INTEGER PRIMARY KEY,
    bucket TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX attempts_bucket ON attempts(bucket, at);
  `,
  // Phase 2: Mom's daily tools.
  `
  CREATE TABLE medications (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    dose TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT '',
    schedule TEXT NOT NULL DEFAULT '',
    prescriber TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  -- One shared log for meds, check-ins, and lifelines. client_id makes offline replays safe.
  CREATE TABLE log_entries (
    id INTEGER PRIMARY KEY,
    client_id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL CHECK (type IN ('med', 'checkin', 'lifeline')),
    at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ref_id INTEGER,
    details_json TEXT NOT NULL DEFAULT '{}',
    entered_by_kind TEXT NOT NULL,
    entered_by_id INTEGER,
    entered_by_name TEXT NOT NULL,
    removed_at TEXT
  );
  CREATE INDEX log_entries_at ON log_entries(at);
  CREATE INDEX log_entries_ref ON log_entries(type, ref_id, at);

  CREATE TABLE lifelines (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('breathing', 'steps')),
    summary TEXT NOT NULL DEFAULT '',
    steps_json TEXT NOT NULL DEFAULT '[]',
    favorite INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  -- Mom's own notes and questions for her doctor.
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('note', 'question')),
    text TEXT NOT NULL,
    asked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    removed_at TEXT
  );

  -- Phone numbers for Get help.
  CREATE TABLE contacts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('doctor', 'pharmacy', 'family', 'other')),
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  INSERT INTO lifelines (title, kind, summary, steps_json, sort) VALUES
    ('Slow breathing', 'breathing', 'Breathe along with a slow circle, right here on the tablet.', '[]', 1),
    ('A Balance meditation', 'steps', 'Start one of your meditations on your phone.',
      '["Pick up your phone.","Open the Balance app.","Choose a meditation you like.","Press play, and let it guide you."]', 2),
    ('Notice and name it', 'steps', 'Notice what your body is doing, and call it what it is.',
      '["Notice one thing your body is doing. Maybe your heart is fast, or your hands feel shaky.","Say it to yourself plainly: “My heart is beating fast.”","Add: “This is a feeling. It will pass.”","Do the same with the next thing you notice, if you like."]', 3),
    ('Look around: 5 things', 'steps', 'Gently bring your attention to the room around you.',
      '["Look around the room.","Find 5 things you can see, and name each one to yourself.","Take your time. There is no right answer."]', 4);
  `,
  // A lifeline can open an app on the tablet (Balance), through Fully Kiosk.
  `
  ALTER TABLE lifelines ADD COLUMN app_package TEXT NOT NULL DEFAULT '';
  ALTER TABLE lifelines ADD COLUMN app_label TEXT NOT NULL DEFAULT '';
  UPDATE lifelines SET app_package = 'com.elevatelabs.geonosis', app_label = 'Balance'
    WHERE title = 'A Balance meditation';
  -- Only rewrite the starter text if nobody has edited it yet.
  UPDATE lifelines SET
    summary = 'Start one of your meditations, right here on the tablet.',
    steps_json = '["Tap Open Balance below.","Choose a meditation you like.","Press play, and let it guide you.","When you are done, press the Home button at the bottom of the tablet to come back here."]'
    WHERE title = 'A Balance meditation'
      AND steps_json = '["Pick up your phone.","Open the Balance app.","Choose a meditation you like.","Press play, and let it guide you."]';
  `,
  // Supply counts and dose limits (Phase 2b).
  // A medicine can share a bottle with another (alprazolam 0.25 mg and 0.5 mg = 2 tablets): it then
  // uses that one's count, unit, warn point, and limits, and only its own "each dose uses".
  `
  ALTER TABLE medications ADD COLUMN track_supply INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE medications ADD COLUMN unit TEXT NOT NULL DEFAULT 'tablets';
  ALTER TABLE medications ADD COLUMN per_dose REAL NOT NULL DEFAULT 1;
  ALTER TABLE medications ADD COLUMN warn_at REAL;
  ALTER TABLE medications ADD COLUMN max_per_day INTEGER;
  ALTER TABLE medications ADD COLUMN min_hours REAL;
  ALTER TABLE medications ADD COLUMN shares_with INTEGER;
  ALTER TABLE medications ADD COLUMN low_alerted INTEGER NOT NULL DEFAULT 0;

  -- 'set' = a counted number (start, or a correction); 'add' = a refill. Uses come from the log.
  CREATE TABLE supply_events (
    id INTEGER PRIMARY KEY,
    med_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('set', 'add')),
    amount REAL NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    entered_by_name TEXT NOT NULL,
    removed_at TEXT
  );
  CREATE INDEX supply_events_med ON supply_events(med_id, id);
  `,
  // A to-do list for Dad and Tony; items can be shared with Mom one by one (Phase 2c).
  `
  CREATE TABLE todos (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    shared INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    done_by TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  INSERT INTO todos (title, note, sort) VALUES
    ('Find a neurologist and call for an appointment', '', 1),
    ('Find a nutritionist and call for an appointment', '', 2),
    ('Find a psychologist', '', 3),
    ('Get the psychiatrist''s name and phone number at The Vine', 'The psychiatrist is there once a week and is expected to meet with her about her medicines.', 4);
  `,
  // Caregiver Records (Phase 3a): uploaded files, the medical-history timeline, and question curation.
  `
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('insurance', 'record')),
    label TEXT NOT NULL DEFAULT '',
    original_name TEXT NOT NULL DEFAULT '',
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    stored_name TEXT NOT NULL UNIQUE,
    entry_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    created_by TEXT NOT NULL,
    removed_at TEXT
  );
  CREATE TABLE history_entries (
    id INTEGER PRIMARY KEY,
    day TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    removed_at TEXT
  );
  ALTER TABLE notes ADD COLUMN tag TEXT NOT NULL DEFAULT '';
  ALTER TABLE notes ADD COLUMN answer TEXT NOT NULL DEFAULT '';
  ALTER TABLE notes ADD COLUMN show_answer INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE notes ADD COLUMN merged_into INTEGER;
  ALTER TABLE notes ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
  `,
  // Daily pill checklist (Phase 3c): when each medicine is taken, and notes only caregivers see.
  `
  ALTER TABLE medications ADD COLUMN slots TEXT NOT NULL DEFAULT '';
  ALTER TABLE medications ADD COLUMN care_note TEXT NOT NULL DEFAULT '';
  `,
  // Balance moves back to her phone (Tony, 12-13): the tablet shows the steps and logs a session.
  `
  UPDATE lifelines SET app_package = '', app_label = '' WHERE app_package = 'com.elevatelabs.geonosis';
  -- Only rewrite the text if nobody has edited it since it moved to the tablet.
  UPDATE lifelines SET
    summary = 'Do one of your meditations on your phone.',
    steps_json = '["Pick up your phone.","Open the Balance app.","Choose a meditation you like.","Press play, and let it guide you.","When you are done, tap “I did this” below so it goes in your log."]'
    WHERE title = 'A Balance meditation'
      AND steps_json = '["Tap Open Balance below.","Choose a meditation you like.","Press play, and let it guide you.","When you are done, press the Home button at the bottom of the tablet to come back here."]';
  `,
  // Notes written without WiFi carry their own id, so sending one twice saves it once.
  `
  ALTER TABLE notes ADD COLUMN client_id TEXT;
  CREATE UNIQUE INDEX notes_client_id ON notes (client_id);
  `,
];

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'anxietycoach.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function openMemoryDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db) {
  const { user_version: current } = db.prepare('PRAGMA user_version').get();
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

export function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

// Record a change. `actor` is the request's identity (see auth.js).
export function recordChange(db, actor, { entity, entityId = null, action, before = null, after = null }) {
  db.prepare(`INSERT INTO change_history
    (actor_kind, actor_id, actor_name, entity, entity_id, action, before_json, after_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    actor.kind, actor.userId ?? actor.deviceId ?? null, actor.name,
    entity, entityId == null ? null : String(entityId), action,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
  );
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(db, actor, key, value, { secret = false } = {}) {
  const before = getSetting(db, key);
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  recordChange(db, actor, {
    entity: 'setting', entityId: key, action: 'update',
    before: secret ? (before == null ? null : '(hidden)') : before,
    after: secret ? '(hidden)' : value,
  });
}
