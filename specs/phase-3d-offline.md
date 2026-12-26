# Working without WiFi

Requested by Tony, 12-26: the tablet should work away from WiFi, for example to show Doctor's mode at a doctor's office. Builds on PR 18 (Panic from saved numbers, time limits on requests).

## What was wrong (reproduced on PR 18's build, simulated tablet, network off)
- Doctor's mode used whatever screens had happened to be opened before, and otherwise said "No medicines listed" and "No check-ins", which reads as fact to a doctor.
- A dose checked offline was queued, but after a restart its box showed unchecked. That invites a second dose.
- Yesterday's saved pill list could show yesterday's doses as today's.
- A queued tap was thrown away if the server answered with a passing error (for example 502 during a deploy).
- Taps more than 48 hours old were logged at the time they were sent, not the time she tapped.
- Data saved while caregiver mode was open could show on Mom's screens offline.

## Decisions (Claude's recommendations, told to Tony 12-26; change any of them)
1. **Works offline:** Doctor's mode, Today's pills, Check In, lifelines, My medical plan, notes and questions, to-dos, My log, Panic. **Needs WiFi:** the Caregiver button and all editing.
2. **Freshness:** the tablet saves a copy of Mom's side of the app at each wake, every 15 minutes in use, and when WiFi returns. 90 days of log. It can't refresh while the screen is off.
3. **Showing it:** Doctor's mode offline says when the copy was saved, and warns more strongly after 24 hours. Home shows one quiet line, "No WiFi. Everything here still works." Today's pills adds that doses noted on Dad's phone since then don't show.
4. **Red flags:** the 911 or 988 step shows right away. If the check-in couldn't be sent, the screen asks her to tell someone near her. The Telegram goes out when WiFi returns, marked late, with the time she tapped.
5. **Privacy:** the copy erases itself after 14 days without reaching the server, and when the tablet is removed under Caregiver > Tablets and next connects. Panic numbers and unsent entries survive the 14-day erase; removal erases everything.
   - The copy is not separately encrypted. The key would have to sit on the same tablet, so it would add no real protection. Whoever holds the unlocked tablet can already open Mom's side of the app.
   - Caregiver-only notes and pill counts are never in the copy: the server answers these requests as Mom, even while caregiver mode is open.

## How it works
- `public/app/offline.js`: the saved copy (Cache Storage, `ac-saved`) and a journal of taps (localStorage, `ac-queue`). Every tap is written to the journal before it is sent, and stays there until a copy that includes it has been saved.
- `public/app/overlay.js`: pure functions that put the journal on top of a copy and work out "today" from the log, so a stale copy never shows yesterday's doses as today's.
- Each tap has its own id, so sending twice logs once. Taps go in order. Passing errors keep them; only a real refusal (4xx) drops one.
- `tappedAt` tells the server when she really tapped, for undo limits, check-in updates and late alerts. Offline taps can be up to 30 days old.
- Migration 9: `notes.client_id`, so a note written offline is saved once and can be edited before it is sent.
- The service worker no longer caches answers for the tablet. Dad's phone behaves as before.

## Known limits
- If Dad notes a dose on his phone and Mom checks the same box offline, both are logged. Dad can remove one in the Log.
- Medicine changes Dad makes while the tablet is offline don't show until it reconnects.
- Fully Kiosk must not wait for a network or clear storage: see deploy/TABLET.md section 7.
