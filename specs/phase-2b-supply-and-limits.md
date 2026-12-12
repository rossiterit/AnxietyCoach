# Phase 2b spec: medicine supply counts and dose limits

Asked by Tony, 2026-12-12, while loading Mom's real medicines:
1. "I also want to track medication inventories." The app keeps a count for each medicine, counts down as doses are noted, and says when to refill.
2. "We should curb that so she's not taking them too much." Each item can have a limit (times per day, hours between doses), shown to Mom in the app's low-pressure style.

**Done when:** every counted medicine shows how many are left on the caregiver screens; noting a dose lowers the count; a refill warning appears at the set point; adding a refill or correcting a count works and shows in the change history; Mom sees the gentle limit note when she picks something before its time; the full test suite passes.

## What ships

| Item | What it does |
| --- | --- |
| Count per medicine | Caregiver Medicines editor gets "How many are left" and "Each dose uses" (for example 1 tablet, 2 tablets, 1 packet). Items that can't be counted (spray, oil) are marked "Don't count". |
| Counting down | Each noted dose takes "Each dose uses" off the count. Undo, removing a log entry, or restoring it puts the count right again. |
| Refill and correct | "Add a refill" (adds the number in the new bottle) and "Correct the count" (sets the exact number after a pill count). Both go in the change history and can be undone. |
| Refill warning | When a count reaches its "Warn me at" number, the caregiver home shows "Running low" for that medicine. |
| Limits per item | Optional "At most __ times a day" and "At least __ hours apart" on each medicine, set by Dad or Tony. A day runs midnight to midnight, Eastern. |
| Limit note for Mom | If she picks an item before its limit allows, the confirm screen says so plainly (see choice 4). |
| Two strengths of one medicine | For alprazolam: a usual dose and a stronger one, sharing one bottle count (see choice 3). |

## DECISIONS LOCKED (from earlier phases, still apply)

Mom never edits medicines, doses, counts, or limits; no streaks, scores, reminders, or pop-ups; every change records who and when and can be undone; Telegram goes to Tony.

One earlier rule is touched by this ask and needs Tony's word (choice 4): "the app never suggests taking more, less, or something different". A limit note says "not yet" in effect, so it bends this rule. Limits only ever show numbers Dad or Tony entered, never a number the app makes up.

## Choices for Tony

The recommended option is marked **R**.

1. **Who sees the counts.**
   - **R: Dad and Tony only** (caregiver screens and Dad's phone). Mom's medicine screen stays as it is, so supply never becomes one more thing to worry about.
   - Or: Mom also sees "About 12 left" on each card.
2. **How you hear "running low".**
   - **R: "Running low" on the caregiver home, plus one Telegram to Tony per medicine** when it crosses the warn point ("Buspirone: 10 left, about 5 days"). No repeats until it's refilled. This widens the earlier "Telegram only for red flags" rule to also cover refills.
   - Or: caregiver home only, no Telegram.
3. **Alprazolam's two strengths (0.25 mg usual, 0.5 mg when anxiety is acute).**
   - **R: Two cards on Mom's list**, "Alprazolam 0.25 mg (1 tablet)" and "Alprazolam 0.5 mg (2 tablets), when anxiety is strong". Both take from one bottle count and share one limit. One tap, no extra question.
   - Or: one card, and after she taps it she picks 1 or 2 tablets.
4. **What Mom sees when she picks something before its limit allows.**
   - **R: A plain note on the confirm screen, and she can still note it.** For example: "Last taken 9:10 AM. Dad's plan says at least 6 hours apart, so 3:10 PM." The "Yes, note them" button still works, and the entry is marked "early" in the log for Dad and Tony. Blocking would only mean doses happen without being written down.
   - Or: the card is greyed out with "Next at 3:10 PM" and she can't note it until then.
   - Or: no note for Mom; Dad and Tony just see "early" in the log.
5. **Early doses and Tony.**
   - **R: No Telegram;** "early" shows in the log and on the caregiver home for that day.
   - Or: Telegram Tony each time something is noted early.

## Numbers needed from Tony

- For each medicine: how many are left now. Prescriptions in tablets; MiraLAX in packets; chewables and softgels in pieces. The spray and lavender oil default to "Don't count".
- Alprazolam limits: the label says "up to 2 times a day". Tony reports her doctor has verbally OKed every 6 hours, and 0.5 mg when anxiety is acute. Which numbers go in the app is Tony's call; the app shows whatever is entered as "Dad's plan".
- Supplement and homeopathic limits: after Tony asks Mom what she takes.
- Warn point: default is 7 days' supply, figured from the most she can take in a day. Tony can change it per item.

## Decisions locked (Tony, 2026-12-12: "Yes, all recommended")

1. Counts are seen by Dad and Tony only. 2. "Running low" on the caregiver home plus one Telegram to Tony per medicine; it re-arms only after a refill or a fresh count. 3. Alprazolam is two cards sharing one bottle and one plan. 4. Mom sees a plain note on the confirm screen and can still note the dose; it's marked "Early" in the log. 5. No Telegram for early doses.

## Build notes

- Migration 4 adds the count and plan fields to medications, plus a `supply_events` table (counts and refills). How many are left = last count + refills since − doses noted since (each dose takes "Each dose uses", saved on the log entry).
- Undoing or removing a dose puts it back in the count. Counts and refills can be undone from the change history.
- The "Early" check runs on the server when a dose is noted (a day runs midnight to midnight, Eastern). The tablet shows the plan note from recent doses it already has, so it works offline too.
