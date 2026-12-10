#!/usr/bin/env node
// Runs every 10 minutes (deploy/anxietycoach-health.timer). Sends Tony a Telegram message when
// something goes wrong, and once more when it recovers. Never repeats the same alert.
//   - the app does not answer
//   - the tablet has not checked in for TABLET_OFFLINE_HOURS (default 6)
//   - the last good backup is older than 36 hours
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig, ROOT } from '../server/config.js';

const config = loadConfig();
const STATE_DIR = process.env.STATE_DIR || '/var/lib/anxietycoach';
const STATE_FILE = path.join(STATE_DIR, 'alert-state.json');
const OFFLINE_HOURS = Number(process.env.TABLET_OFFLINE_HOURS || 6);
const BACKUP_MAX_HOURS = 36;

const problems = {};

try {
  const res = await fetch(`http://127.0.0.1:${config.port}/healthz`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) problems.app = `The app answered with an error (${res.status}).`;
} catch {
  problems.app = 'The app is not answering. Check: systemctl status anxietycoach';
}

try {
  const db = new DatabaseSync(path.join(config.dataDir, 'anxietycoach.db'), { readOnly: true });
  const tablets = db.prepare('SELECT name, last_seen_at, battery, charging FROM devices WHERE revoked_at IS NULL').all();
  db.close();
  for (const t of tablets) {
    const hours = t.last_seen_at ? (Date.now() - Date.parse(t.last_seen_at)) / 3_600_000 : Infinity;
    if (hours > OFFLINE_HOURS) {
      problems[`tablet:${t.name}`] = `${t.name} has not checked in for ${Number.isFinite(hours) ? Math.round(hours) + ' hours' : 'ever'}.`;
    } else if (t.battery != null && t.battery < 15 && !t.charging) {
      problems[`battery:${t.name}`] = `${t.name} battery is at ${t.battery}% and not charging.`;
    }
  }
} catch (err) {
  problems.db = `Could not read the database: ${err.message}`;
}

try {
  const last = fs.readFileSync(path.join(STATE_DIR, 'last-backup'), 'utf8').trim();
  const hours = (Date.now() - Date.parse(last)) / 3_600_000;
  if (hours > BACKUP_MAX_HOURS) problems.backup = `Last good backup was ${Math.round(hours)} hours ago.`;
} catch {
  problems.backup = 'No successful backup recorded yet.';
}

let previous = {};
try { previous = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { /* first run */ }

function send(msg) {
  try {
    execFileSync(path.join(ROOT, 'scripts', 'notify.sh'), [msg], { stdio: 'inherit' });
    return true;
  } catch {
    console.error('Could not send alert:', msg);
    return false;
  }
}

// Remember only what Tony was actually told, so a failed send is retried next run.
const told = {};
for (const [key, text] of Object.entries(problems)) {
  if (previous[key] || send(`⚠️ ${text}`)) told[key] = text;
}
for (const key of Object.keys(previous)) {
  if (!problems[key] && !send(`✅ Resolved: ${previous[key]}`)) told[key] = previous[key];
}

fs.mkdirSync(STATE_DIR, { recursive: true });
fs.writeFileSync(STATE_FILE, JSON.stringify(told, null, 2));
console.log(Object.keys(problems).length ? `Problems: ${Object.values(problems).join(' | ')}` : 'All good.');
