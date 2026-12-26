# Phase 1 spec: Foundation

Goal (from the build plan): a secure, empty app that the tablet boots into and Tony can update remotely.

**Done when:** Tony publishes a text change from home and the tablet shows it at its next wake.

## Scope

| Build plan item | Where |
| --- | --- |
| Droplet, encrypted volume, nginx, HTTPS, firewall | `deploy/SETUP.md` steps 1, 2, 5 |
| Node app under systemd with SQLite and the change history table | `server/`, `deploy/anxietycoach.service` |
| Logins for Tony (two-factor) and Dad; signed-in sessions on his phone | `server/app.js` `/api/login`, `scripts/user.js` |
| Tablet device key: pair once, then it opens without a login | `/api/pair`, Caregiver > Tablets |
| Web app shell: welcome, home with four big choices, Get help on every screen | `public/app/` |
| Fresh session on each open | `freshStart()` in `public/app/app.js` |
| Caregiver mode behind a PIN on the tablet | `/api/caregiver/pin`, PIN pad screen |
| Fully Kiosk Browser Plus setup | `deploy/TABLET.md` (done by hand on the tablet) |
| Nightly encrypted backups and Telegram alerts | `scripts/backup.sh`, `scripts/healthcheck.js`, timers |
| Deploy routine: live at the next fresh session, never mid-use | `scripts/deploy.sh`, `public/app/sw.js` |

## DECISIONS LOCKED

From the design doc's Decisions table (2026-12-10): web app in Fully Kiosk Browser Plus; Tony's DigitalOcean server with nightly backups; HTTPS only, logins for Tony and Dad, two-factor for Tony, tablet device key, encrypted files and backups, no public pages; Dad has the full app on his phone; Mom edits only her own things; no passwords in the app; launch first, doctors review safety wording after.

## Choices made in this build (confirmed by Tony, 2026-12-11)

1. **Welcome and home are one screen.** Time-of-day greeting ("Good evening") and an editable welcome line at the top, the four choices below. One fewer tap for Mom.
2. **Idle return to home after 10 minutes** without a touch, in addition to every wake. Tony can change it (2 to 120 minutes) in Caregiver > Tablet settings.
3. **The Caregiver button opens editing for 15 minutes** on the tablet, and closes at Done or the next wake. (It asked for a PIN until 12-26, when Tony removed it.)
4. **Get help screen ships now** with the design doc's four situations and standard 911/988 wording. Her doctor's number joins it in Phase 2, when contacts are built.
5. **The four tools say "This part is still being set up"** until Phases 2 and 3 fill them.
6. **Dad signs in with a password only** (no two-factor), and stays signed in on his phone for 90 days from last use.
7. **The encrypted volume unlocks on boot** from a key file on the droplet's own disk, so the app comes back after a reboot without Tony. Volume snapshots and detached copies stay unreadable.
8. **Alerts:** app down, tablet silent for 6 hours, tablet battery under 15% and unplugged, no backup in 36 hours. Each sent once, plus a "resolved" message.
9. **Styling:** Paper & Ink brand, with type and buttons enlarged for an 82-year-old on an 11-inch screen and text contrast raised above the brand default.

## Verification

Automated (`npm test`): sign-in with two-factor, lockouts, cross-site write refusal, pairing once-only, revoke, PIN elevation and exit, permissions per role, change history with hidden secrets, build id in the service worker, path traversal.

Checked in headless Chrome during the build: pair a tablet, PIN in, edit the welcome line, Done; and the update flow: deploy a new build while the tablet is mid-tool, confirm it stays put, then wake and confirm it reloads into the new build.

Needs Tony's eyes (tools can't judge these): text size and button reach on the real tablet; Fully Kiosk lock and remote admin; that a wake really fires the reset in Fully; the Phase 1 done-test from home.
