#!/usr/bin/env node
// Write a consistent copy of the live database to the given path (safe while the app runs).
//   node scripts/snapshot.js /tmp/anxietycoach-backup/anxietycoach.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.js';

const out = process.argv[2];
if (!out) { console.error('Usage: snapshot.js <output.db>'); process.exit(1); }
fs.rmSync(out, { force: true });
const db = new DatabaseSync(path.join(loadConfig().dataDir, 'anxietycoach.db'), { readOnly: true });
db.exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);
db.close();
const check = new DatabaseSync(out, { readOnly: true });
const { integrity_check: ok } = check.prepare('PRAGMA integrity_check').get();
check.close();
if (ok !== 'ok') { console.error(`Snapshot failed integrity check: ${ok}`); process.exit(1); }
console.log(`Snapshot written to ${out}`);
