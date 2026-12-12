# Phase 3a spec: caregiver Records

Asked by Tony, 2026-12-12: a caregiver feature that shows the app log, current medications, insurance cards (photos), her full medical history from Memorial Day 2026 on (records and a written narrative), and questions for the caregivers (Mom's questions collected in one list; caregivers add, curate, and remove duplicates).

This pulls part of the build plan's Phase 3 forward (scanned paperwork, medical history). The care providers directory (Dr. Vastey, Dr. Singu, and the researched shortlist) follows as Phase 3b.

**Done when:** Dad and Tony can open Records, upload insurance-card photos and medical records from their phones, read the narrative and timeline, see the log and current and past medicines in one place, and merge duplicate questions. Nothing in Records ever shows on Mom's screens. Tests pass.

## What ships

| Section | What it holds |
| --- | --- |
| App log | The existing log (meds, check-ins, GAD-7, sleep, lifelines), with a date range and a filter by type. |
| Medicines | Current medicines with counts and plans, plus stopped ones with when they were stopped. |
| Insurance | Photos of each card (front and back), with a label such as "Medicare" or "Supplement". |
| Medical history | One narrative page that Tony writes and edits, then a dated timeline: date, title, what happened, and attached records (photos or PDFs). Starts Memorial Day 2026. |
| Questions | Every question, Mom's and the caregivers'. Each one can be tagged "for her doctor" or "for us", answered, or merged into another. A merged question shows "asked 3 times, first Dec 12". |

**Storage:** uploaded files go to the encrypted data volume on the server, next to the database. They are included in the nightly encrypted backup. They're served only to signed-in caregivers, never cached on the tablet, and limited to 15 MB each (the web server allows 15 MB per upload).

## DECISIONS LOCKED (still apply)

Passwords and PINs never go in the app (hints only); Mom edits only her own things; every change is logged and undoable; strong data protection.

## Choices for Tony (R = recommended)

1. **Where Records can be opened.**
   - **R: Only on Dad's phone and your sign-in**, not on the tablet, even in caregiver mode. The tablet stays in the living room, and a 4-digit PIN is a weaker lock than your passwords.
   - Or: on the tablet in caregiver mode too.
2. **Mom's questions.**
   - **R: Nothing changes for Mom.** She keeps asking through "I have a question". Dad and you tag each question ("for her doctor" or "for us"), answer it, and merge duplicates. An answer shows under her question only if you tick "Show Mom".
   - Or: Mom picks "For my doctor" or "For Dad or Tony" when she asks.
3. **Extra encryption for files.**
   - **R: The encrypted volume plus encrypted backups, as now.** Files are unreadable if the disk or a backup is copied.
   - Or: also encrypt each file with an app key. This adds protection if someone gets into the running server, but there's one more key to keep safe and recover.
4. **How the records and narrative get in.**
   - **R: You upload them straight into the app** from your phone (Records, then Add), over the app's secure connection. They never pass through this chat. You write or paste the narrative in the app.
   - Or: share them here so I can draft the timeline for you to review. That's faster, but her records would be stored in this project's files as well as the app.

## Decisions locked (Tony, 2026-12-12: "Yes, all recommended")

1. Records open only for a signed-in person (Dad's phone, Tony), never the tablet, even in caregiver mode (server-enforced). 2. Mom's question flow is unchanged; caregivers tag, answer, and merge; an answer shows under her question only with "Show Mom"; caregivers' own questions stay off her list. 3. Files are protected by the encrypted volume and encrypted backups (no extra per-file key). 4. Tony uploads records straight into the app.

## Build notes

Migration 6 adds `files`, `history_entries`, and question-curation columns on `notes`. Uploads are checked by their first bytes (JPEG, PNG, WebP, HEIC, PDF), stored under DATA_DIR/files with random names and 0600 permissions, and served with `Cache-Control: no-store`. Removing a file or event hides it; both can be undone from the change history.
