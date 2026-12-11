// All runtime settings come from the environment (systemd EnvironmentFile on the droplet).
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function buildId() {
  if (process.env.BUILD_ID) return process.env.BUILD_ID;
  // Written by scripts/deploy.sh so the service user never needs to run git.
  try {
    const fromFile = fs.readFileSync(path.join(ROOT, 'BUILD_ID'), 'utf8').trim();
    if (fromFile) return fromFile;
  } catch { /* not deployed yet */ }
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
  } catch {
    return 'dev';
  }
}

export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 8790),
    host: env.HOST || '127.0.0.1',
    // DATA_DIR sits on the encrypted volume in production.
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    buildId: buildId(),
    // Cookies are Secure (HTTPS only) unless explicitly turned off for local dev.
    cookieSecure: env.COOKIE_SECURE !== '0',
    // Public origin, e.g. https://care.example.com. Used to reject cross-site writes.
    origin: env.PUBLIC_ORIGIN || '',
    userSessionDays: Number(env.USER_SESSION_DAYS || 90),
    caregiverPinMinutes: Number(env.CAREGIVER_PIN_MINUTES || 15),
  };
}
