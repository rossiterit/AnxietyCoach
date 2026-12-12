# Phase 2 spec: Mom's daily tools

Goal (from the build plan): the tools she will use most, working end to end, with Dad able to keep them current.

**Done when:** Tony and Dad walk through a full day (morning meds, a check-in, a lifeline, evening meds) on the tablet and phone without help.

## Scope

| Build plan item | What ships |
| --- | --- |
| Get help screens with contact numbers | The four situations from Phase 1, now with her doctor's office number on the two doctor cards, plus a "People you can call" list (Dad, Tony, pharmacy). Numbers are edited in caregiver mode. |
| Medication: list, select, confirm once, log; "last taken" | "Take my meds" lists her active meds with name, dose, what it is for, when, and prescriber. She taps the ones she's about to take, taps "I'm taking these", sees one confirm screen, and they are logged with the time. Each med shows "Last taken". |
| Medication editing with the side-by-side dose confirm | Caregiver mode and Dad's phone: add, edit, reorder, stop (keeps its history), restart. Changing a dose shows old and new side by side before it saves. |
| Anxiety check-in | 0 to 10, then Body, What led to it, What you've tried, Wrap-up. "Skip" and "Done for now" on every question. Saved as one log entry. |
| Red flags and 8 or higher | Red-flag answers open the matching safety card at once. A level of 8 or more puts Get help and a lifeline first on the wrap-up, as offers. |
| Anxiety lifelines | A slow breathing guide that runs on the tablet, phone-step lifelines (Balance app), favorites she sets with a star, "I did this" logs it. |
| Central log | One list of meds, check-ins, and lifelines, newest first. Dad and Tony can fix the time or remove an entry; every fix is in the change history and can be undone. |
| Mom's notes and questions for her doctor | Inside "I have a question". She adds, edits, and removes her own; questions can be marked "Asked". |
| Dad's phone layout | Phone-sized screens for the log, meds, and editing. |

Also in this phase (implementation, not design): meds, lifelines, and the log are cached on the tablet so they open without WiFi; taps made offline are queued and sent when WiFi returns. All times show in the house's time zone (Eastern), so Tony sees the same times as Dad while traveling. Check-in question choices are editable by Dad and Tony; the red-flag choices are fixed and can't be removed.

## DECISIONS LOCKED

From the design doc (2026-12-10) and Phase 1: Mom edits only her own notes, questions, and favorites, never meds or doses; the app never suggests taking more, less, or something different; skip on every check-in question; no streaks, scores, reminders, or pop-ups; dose changes need the side-by-side confirm; every change records who and when, and can be undone; launch with standard 911 and 988 wording, doctors review after launch; the tablet can't call, so screens show the number and who to tell.

## Choices made for this phase (confirmed by Tony, 2026-12-12: all recommended)

The recommended option (**R**) of each is locked; the alternatives are kept for the record.

1. **Where the red-flag questions go in the check-in.** The design says chest pain, trouble breathing, confusion, a fall, or thoughts of harming herself open the safety step, but none of the five check-in questions asks about them.
   - **R: A short extra group on the "What are you noticing?" screen**, under a line like "Also tap if you have any of these:", with chest pain, trouble breathing, feeling confused, had a fall, and thoughts of harming myself. One screen, no extra question.
   - Or: a separate optional screen after Body for these five.
   - Or: leave them out of the check-in; only the Get help button covers them.
2. **Who hears about a red flag.** Mom sees the safety card either way.
   - **R: A Telegram message to Tony** ("Mom's check-in at 3:12 PM: tapped chest pain"), red flags only, never for levels or normal use. Tony is remote and the tablet can't call.
   - Or: no message; the log shows it.
3. **The confirm step for meds.**
   - **R: One confirm screen** listing the chosen meds, each with its "Last taken" time, and two buttons: "Yes, note them" and "Go back". No warning words, just the facts.
   - Or: no confirm screen; the "I'm taking these" tap logs right away.
4. **Undo for Mom after logging meds or a lifeline.**
   - **R: An "Undo" button on the "Noted" screen for 2 minutes**, so a wrong tap is hers to fix. After that, Dad or Tony corrects it.
   - Or: no undo for Mom; Dad or Tony fixes mistakes.
5. **The breathing guide.**
   - **R: In for 4, out for 6, a slowly growing and shrinking circle with the words "Breathe in" / "Breathe out", no sound, runs 2 minutes then asks "Another round?"**. She can stop any time.
   - Or: box breathing (4 in, 4 hold, 4 out, 4 hold).
   - Or: 4-7-8 breathing.
6. **Starter lifelines** (Dad and Tony can edit or add later).
   - **R: Four:** Slow breathing (tablet), A Balance meditation (phone steps; Tony fills in the real steps), Notice and name it (labeling sensations as sensations, the approach that worked for Tony), and Look around: 5 things I can see.
   - Or: just Slow breathing and Balance to start.
7. **Where Mom sees her log on the tablet.** Home keeps its four big choices.
   - **R: A quiet "My log" button under the four choices**, showing the last 7 days.
   - Or: no log for Mom on the tablet; only Dad and Tony see it.
8. **What Dad's phone opens to.**
   - **R: A caregiver home**: Today's log first, then Meds, Lifelines, Phone numbers, Check-in choices, and a "See Mom's screens" button to view what she sees.
   - Or: the same home screen as the tablet, with the Caregiver button to reach editing.
9. **Questions for her doctor.**
   - **R: Mom can mark one "Asked"**, and it moves to an "Already asked" list (kept, not deleted). Dad sees them on his phone before visits.
   - Or: a plain list she adds to and deletes from.

## Verification

Automated (`npm test`): permissions per role for every new route (Mom can't edit meds, can edit her notes and favorites); med log and "last taken"; dose-change confirm required on the server; check-in saved as one entry with red flags; log corrections recorded and undoable; offline queue replays without double logging (each tap carries an id).

Checked in headless Chrome during the build, with screenshots at tablet and phone size: meds select, confirm, noted, undo; check-in with and without a red flag; 8+ wrap-up; breathing guide; favorites; log; Dad's phone editing a dose.

Needs Tony's eyes: the done-test walk-through above on the real tablet and Dad's phone; that the wording reads as calm and low-pressure; that a red-flag Telegram arrives (if choice 2 is yes).

## Build results (2026-12-12)

- `npm test`: 26 pass (12 new in `test/tools.test.js`).
- Headless Chrome walk-through at tablet size (1280x800) and iPhone size: Dad adds 4 meds and 4 numbers on his phone, changes a dose through the side-by-side confirm; the tablet pairs, notes 2 meds, sees "Last taken today", notes and undoes a third, does a 6/10 check-in to the end, a 9/10 check-in with chest pain (911 card opens at once, Telegram alert queued), favorites a lifeline, runs the breathing guide, logs Balance, adds two questions and marks one asked, opens Get help with the numbers, My log, and caregiver PIN to the caregiver home. Dad's phone shows today's log with the red flag, fixes a log entry, views Mom's screens, and sees the change history. No page errors.
- Offline: with the tablet's network cut, the meds list still opens from the offline copy, a med tap shows "Noted", waits in the queue, and reaches the server once WiFi returns.

## Ships

One PR to `main`, then `scripts/deploy.sh` on the droplet. The tablet picks it up at its next wake. Real meds and numbers are entered with Dad in Phase 4; until then the screens show a friendly empty state.
