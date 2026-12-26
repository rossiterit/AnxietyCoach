# AnxietyCoach

Mom's everyday home base on a kiosk tablet: her meds, a gentle check-in, answers to her questions, and calming lifelines, with a calm **Get help** button on every screen. Dad edits everything from caregiver mode or his phone; Tony maintains it remotely.

- Design doc: https://claude.ai/artifact/2ZNWXtsmc9cw26xHXxjT5A
- Build plan: https://claude.ai/artifact/FA7bwTze2gRiG7jjA6warm
- Phase 1 spec: [specs/phase-1-foundation.md](specs/phase-1-foundation.md)
- Phase 2 spec: [specs/phase-2-daily-tools.md](specs/phase-2-daily-tools.md)

## Run it locally

Needs Node 22.13+ and nothing else (no npm dependencies; SQLite is built into Node).

```bash
npm test
COOKIE_SECURE=0 DATA_DIR=./data npm run user -- add tony "Tony" admin
npm run dev            # http://localhost:8790
```

## Layout

| Path | What |
| --- | --- |
| `server/` | Node HTTP server: sign-in, tablet pairing, caregiver mode, settings, change history; `tools.js` has meds, the log, check-ins, lifelines, notes, and phone numbers |
| `public/open/` | The only pages reachable without signing in: sign-in and tablet pairing |
| `public/app/` | The app shell (tablet and phone) and its service worker; `mom.js` is Mom's screens, `care.js` the caregiver screens, `lib.js` the offline tap queue and time helpers |
| `scripts/` | User admin, deploy, backup/restore, health alerts |
| `deploy/` | systemd units, nginx config, droplet setup (`SETUP.md`), tablet setup (`TABLET.md`) |
| `test/` | `node --test` suites |

## How updates reach the tablet

Each deploy changes the build id. The tablet's service worker downloads the new version in the background but doesn't switch until the next wake, when the app starts a fresh session at home. If WiFi is down or the download isn't finished, it keeps the version it has.

## Who can do what

| | Mom (tablet) | Caregiver mode on tablet (no PIN) | Dad (phone sign-in) | Tony (sign-in + two-factor) |
| --- | --- | --- | --- | --- |
| Use the app | yes | yes | yes | yes |
| Note meds, check-ins, lifelines; undo her own tap for 2 minutes | yes | yes | yes | yes |
| Her notes, questions, and favorite lifelines | yes | yes | yes | yes |
| Edit meds, lifelines, phone numbers, check-in choices; fix the log; undo from history | | yes | yes | yes |
| Turn red-flag Telegram messages on or off | | | | yes |
| Pair or remove tablets | | | | yes |

Every change is recorded in the change history with who made it and when.
