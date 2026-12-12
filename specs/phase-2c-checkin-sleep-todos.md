# Phase 2c spec: anxiety scale, sleep, and a shared to-do list

Asked by Tony, 2026-12-12 (Mom started The Vine outpatient program that day, 5 days a week, 9 AM to 12:30 PM):
1. "For her daily/whenever check in, I would like an anxiety scale assessment for her to fill out."
2. "Also; how much did she sleep."
3. "Let's start a checklist for caregiver that can also be exposed to mom. She may be able to work on it when she's past current state."

**Done when:** Mom can answer the sleep question and the anxiety scale on the tablet; Dad and Tony see her answers and scores over time; caregivers keep a to-do list, and can choose which items Mom sees and can tick off; the full test suite passes.

## The anxiety scale

**GAD-7** (Generalized Anxiety Disorder 7). Seven questions, each answered "Not at all / Several days / More than half the days / Nearly every day" (0 to 3), total 0 to 21. Widely used in primary care and by psychiatrists, so her doctors at The Vine will recognize the numbers. Pfizer released it free of copyright, so no license is needed ([Patient.info](https://patient.info/doctor/mental-health/gad-7)). It has no self-harm question (that's the PHQ-9), so it doesn't need a safety step of its own; the existing red flags stay on the check-in.

Its questions ask about **the last 2 weeks**, so it's meant to be taken every week or two, not every day. Her 0 to 10 level stays the daily "how are you right now".

The app shows the standard wording, word for word, so the score means what doctors expect. The app never interprets the score to Mom.

## Sleep

"About how much did you sleep last night?" with big buttons: Less than 3 hours, 3 to 4, 5 to 6, 7 to 8, More than 8, Not sure. Skip always available.

## To-do list

Items with a title, an optional note, and done/not done. Dad and Tony add, edit, finish, and reorder them. Starting items (from Tony): find and call a neurologist; find and call a nutritionist; find a psychologist; get the psychiatrist's name and phone at The Vine.

## DECISIONS LOCKED (still apply)

Skip on every question; Mom is never pushed; no streaks, scores shown to Mom as judgments, reminders, or pop-ups; every change is logged and undoable.

## Choices for Tony (R = recommended)

1. **How often the GAD-7 is offered.**
   - **R: Once a week.** It appears as an optional extra at the end of a check-in when 7 days have passed since the last one ("A few more questions about the last two weeks? About 2 minutes."), with "Not now" always there.
   - Or: every check-in (not how the scale is meant to be used; the 2-week questions would repeat daily).
   - Or: only when Dad or Tony starts it from the caregiver screen.
2. **Does Mom see her GAD-7 score?**
   - **R: No.** She sees "Thank you, that's saved." Dad and Tony see the score and a simple list of past scores, labeled with the standard ranges (0-4 minimal, 5-9 mild, 10-14 moderate, 15-21 severe), ready to show her doctors.
   - Or: yes, she sees the number with its range.
3. **When the sleep question is asked.**
   - **R: On her first check-in of the day** (the first screen after the 0 to 10 level), once per day.
   - Or: on every check-in.
4. **Mom and the to-do list.**
   - **R: Each item has a "Mom can see this" switch, off by default.** Nothing reaches her until you turn it on. When at least one item is shared, "My to-do list" appears as a quiet button under "My log", and she can tick off shared items herself.
   - Or: one switch for the whole list.

## Decisions locked (Tony, 2026-12-12: "Yes, all recommended")

1. GAD-7 offered once a week, optional, at the end of a check-in (not on a check-in of 8 or more); "Not now" holds it off for a day. 2. Mom never sees her score; Dad and Tony see scores, ranges, and her answers under Caregiver > Anxiety scale and sleep. 3. Sleep asked on the first check-in of the day, right after the 0 to 10 level. 4. Each to-do item has a "Mom can see this" switch, off by default; "My to-do list" shows on her home only once something is shared.

## Build notes

Sleep and GAD-7 answers are saved inside the check-in's log entry (no new log type). Migration 5 adds the `todos` table with Tony's four starter items, all hidden from Mom.
