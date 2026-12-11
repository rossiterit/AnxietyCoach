import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { totpCode } from '../server/security.js';

const SCRIPT = fileURLToPath(new URL('../scripts/user.js', import.meta.url));

// Runs scripts/user.js, answering each prompt as it appears. Resolves with { code, out }.
// hangUpAt: kill the process when this text shows, like a dropped connection.
function run(dataDir, args, { password, hangUpAt } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, ...args], { env: { ...process.env, DATA_DIR: dataDir } });
    let out = ''; let seen = 0;
    const giveUp = setTimeout(() => p.kill('SIGKILL'), 20_000);
    const on = (chunk) => {
      out += chunk;
      const fresh = out.slice(seen);
      if (hangUpAt && fresh.includes(hangUpAt)) { p.kill('SIGKILL'); return; }
      if (/New password.*: |Again: /.test(fresh)) { seen = out.length; p.stdin.write(`${password}\n`); }
      else if (fresh.includes('6-digit code it shows: ')) {
        seen = out.length;
        p.stdin.end(`${totpCode(out.match(/Secret:\s+([A-Z2-7 ]+)/)[1].replaceAll(' ', ''))}\n`);
      }
    };
    p.stdout.on('data', on); p.stderr.on('data', on);
    p.on('close', (code) => { clearTimeout(giveUp); resolve({ code, out }); });
  });
}

const users = (dir) => { const db = openDb(dir); const rows = db.prepare('SELECT * FROM users').all(); db.close(); return rows; };

test('adding an admin saves nothing until two-factor is confirmed', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const password = 'a long test password';

  await run(dir, ['add', 'tony', 'Tony', 'admin'], { password, hangUpAt: '6-digit code it shows: ' });
  assert.equal(users(dir).length, 0);

  const ok = await run(dir, ['add', 'tony', 'Tony', 'admin'], { password });
  assert.equal(ok.code, 0, ok.out);
  assert.ok(users(dir)[0].totp_secret);

  const again = await run(dir, ['add', 'tony', 'Tony', 'admin'], { password });
  assert.equal(again.code, 1);
  assert.match(again.out, /already exists/);
  assert.doesNotMatch(again.out, /New password/);
});
