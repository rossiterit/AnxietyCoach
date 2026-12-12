#!/usr/bin/env node
// Manage sign-ins from the droplet's terminal. There is no sign-up page on purpose.
//
//   npm run user -- add tony "Tony" admin       (prompts for a password, then sets up two-factor)
//   npm run user -- add dad "Dad" caregiver     (prompts for a password)
//   npm run user -- password dad                (reset a password)
//   npm run user -- totp tony                   (re-enroll two-factor)
//   npm run user -- disable dad | enable dad
//   npm run user -- list
import readline from 'node:readline';
import { loadConfig } from '../server/config.js';
import { openDb, recordChange } from '../server/db.js';
import { hashSecret, newTotpSecret, totpUri, verifyTotp } from '../server/security.js';

const [cmd, username, ...rest] = process.argv.slice(2);
const db = openDb(loadConfig().dataDir);
const cli = { kind: 'cli', name: 'Server terminal' };

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    }
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

async function askPassword() {
  for (;;) {
    const a = await ask('New password (12+ characters): ', { hidden: true });
    if (a.length < 12) { console.log('Too short.'); continue; }
    const b = await ask('Again: ', { hidden: true });
    if (a === b) return a;
    console.log('Those did not match.');
  }
}

// Shows a new secret and returns it only once a code from the phone checks out. Saves nothing.
async function newVerifiedTotp(username) {
  const secret = newTotpSecret();
  console.log('\nAdd this to your authenticator app (manual entry):');
  console.log(`  Account: AnxietyCoach:${username}`);
  console.log(`  Secret:  ${secret.match(/.{1,4}/g).join(' ')}`);
  console.log(`  Or paste this link into a QR generator you trust offline:\n  ${totpUri(secret, username)}\n`);
  for (;;) {
    const code = (await ask('Enter the 6-digit code it shows: ')).trim();
    if (verifyTotp(secret, code)) return secret;
    console.log('That did not match. Check the phone clock and try again.');
  }
}

async function enrollTotp(user) {
  const secret = await newVerifiedTotp(user.username);
  db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, user.id);
  recordChange(db, cli, { entity: 'user', entityId: user.id, action: 'two-factor enrolled' });
  console.log('Two-factor is on.');
}

function getUser() {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username || '');
  if (!user) { console.error(`No user named "${username}".`); process.exit(1); }
  return user;
}

switch (cmd) {
  case 'add': {
    const [displayName = username, role = 'caregiver'] = rest;
    if (!username || !['admin', 'caregiver'].includes(role)) {
      console.error('Usage: add <username> "<Display name>" <admin|caregiver>');
      process.exit(1);
    }
    const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (existing) {
      console.error(`"${existing.username}" already exists.`);
      console.error(existing.role === 'admin' && !existing.totp_secret
        ? `Its two-factor setup was never finished. Finish it with: acuser totp ${existing.username}`
        : `To change it: acuser password ${existing.username}, or acuser totp ${existing.username}`);
      process.exit(1);
    }
    const password = await askPassword();
    // Two-factor is required for Tony's admin account. Nothing is saved until the code checks out,
    // so a dropped connection leaves no half-made account behind.
    const totp = role === 'admin' ? await newVerifiedTotp(username) : null;
    const { lastInsertRowid } = db.prepare('INSERT INTO users (username, display_name, role, password_hash, totp_secret) VALUES (?, ?, ?, ?, ?)')
      .run(username, displayName, role, hashSecret(password), totp);
    recordChange(db, cli, { entity: 'user', entityId: lastInsertRowid, action: 'created', after: { username, displayName, role } });
    if (totp) recordChange(db, cli, { entity: 'user', entityId: lastInsertRowid, action: 'two-factor enrolled' });
    console.log(`Added ${displayName} (${role})${totp ? ' with two-factor on' : ''}.`);
    break;
  }
  case 'password': {
    const user = getUser();
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashSecret(await askPassword()), user.id);
    db.prepare("DELETE FROM sessions WHERE kind = 'user' AND user_id = ?").run(user.id);
    recordChange(db, cli, { entity: 'user', entityId: user.id, action: 'password reset' });
    console.log('Password changed; existing sign-ins for this user were ended.');
    break;
  }
  case 'totp':
    await enrollTotp(getUser());
    break;
  case 'disable':
  case 'enable': {
    const user = getUser();
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(cmd === 'enable' ? 1 : 0, user.id);
    if (cmd === 'disable') db.prepare("DELETE FROM sessions WHERE kind = 'user' AND user_id = ?").run(user.id);
    recordChange(db, cli, { entity: 'user', entityId: user.id, action: cmd === 'enable' ? 'enabled' : 'disabled' });
    console.log(`${user.display_name} ${cmd}d.`);
    break;
  }
  case 'list':
    for (const u of db.prepare('SELECT username, display_name, role, active, totp_secret IS NOT NULL AS tfa FROM users').all()) {
      console.log(`${u.username.padEnd(12)} ${u.display_name.padEnd(12)} ${u.role.padEnd(10)} ${u.active ? 'active' : 'disabled'}${u.tfa ? ' · two-factor' : ''}`);
    }
    break;
  default:
    console.log('Commands: add, password, totp, enable, disable, list. See the top of scripts/user.js.');
}
db.close();
