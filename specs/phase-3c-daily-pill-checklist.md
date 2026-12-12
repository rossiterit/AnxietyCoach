# Spec: daily pill checklist and the "?" medicine guide

Asked by Tony, 2026-12-12: "a daily pills check list for morning and evening. She can simply check a box and log the pill. She can also choose to take meds off cycle but get a warning based on recommended times and dosage. Also, needs the ability from any screen to click a ? button to see what each medication is for, her recommended dosage, and any schedule she's on with it."

Builds on what's live: the medicine list and confirm screen, supply counts, the "Dad's plan says…" note, and alprazolam as two cards on one bottle.

**Done when:** "Take my meds" opens to today's checklist; one tap logs a pill and counts it down; taking something outside its time shows the plain note and still lets her log it; the "?" button on every screen shows each medicine's purpose, dose, and schedule; Dad can set each medicine's times; tests pass.

## What ships

- **Times for each medicine** (set by Dad or Tony in the medicine editor): Morning, Evening, Bedtime, As needed. A medicine can have more than one (buspirone: Morning and Evening). Each time has a window, editable in Settings. Defaults: Morning 6 to 11 AM, Evening 5 to 9 PM, Bedtime 8 PM to 1 AM.
- **Today's pills** (opens from "Take my meds"): one section per time, each medicine a big checkbox row. A checked row shows "Taken 8:10 AM". Sections in their window come first. No reminders, no "missed" labels: an unchecked row simply stays unchecked.
- **Off-cycle:** tapping a pill outside its window, or a second time, shows a plain note before it logs. For example: "This is your evening pill. Its usual time is 5 to 9 PM." Or "You took this at 8:10 AM today. Dad's plan says at most 1 a day." Then two buttons: "Yes, note it now" and "Not now". It's logged as "Early" or "Off schedule" for Dad and Tony.
- **"?" medicine guide:** a round "?" next to Get help on every screen of Mom's. It lists each medicine with what it's for, her dose, when she takes it, and the plan (for example "at least 6 hours apart"). Read-only.
- **Caregiver-only notes:** a new "Notes for Dad and Tony" field on each medicine, for example "Ask the doctor about tapering". It shows only in caregiver screens, never on the guide.

## Proposed times for her current medicines (Dad can change any)

| Medicine | Time |
| --- | --- |
| Escitalopram 10 mg | Morning |
| Buspirone 7.5 mg | Morning and Evening |
| Olmesartan 5 mg | Morning |
| Amlodipine 5 mg | Morning |
| Trazodone 100 mg | Bedtime |
| Alprazolam 0.25 mg / 0.5 mg | As needed |

## Choices for Tony (R = recommended)

1. **Times of day.** **R: Morning, Evening, and Bedtime** (trazodone gets its own Bedtime section, since it's taken right before sleep). Or: Morning and Evening only (trazodone in Evening).
2. **Checking a box.** **R: One tap logs it**, with "Undo" for 2 minutes, the same as now. Or: tick several, then tap "Note these".
3. **When the checklist starts a new day.** **R: 3 AM**, so a bedtime pill taken after midnight still counts for the night before. Or: midnight.
4. **Off-cycle warning.** **R: A plain note with "Yes, note it now" and "Not now"**, one extra tap, never a block. Or: a note under the row, logged with no extra tap. Or: blocked until its time.
5. **Alprazolam.** **R: An "As needed" section at the bottom** with both strengths and "Next: 4:20 PM, by Dad's plan" when it's too soon. Or: leave it only on the full medicine list.
6. **The "?" guide.** **R: Purpose, dose, times, and plan only.** Caregiver notes never show. Or: also show prescriber and the pill count.

## Decisions locked (Tony, 2026-12-12: "Yes, all recommended")

1. Morning, Evening, Bedtime, plus As needed. 2. One tap logs, Undo for 2 minutes. 3. The pill day starts at 3 AM. 4. Off-cycle: a plain note with "Yes, note it now" / "Not now", never a block; logged as "Off schedule" (and "Early" when the plan's limits apply). 5. Alprazolam in an "As needed" section with the next time by Dad's plan. 6. The "?" guide shows purpose, dose, times, and plan; caregiver notes never reach the tablet (the server leaves them out for Mom).

## Build notes

Migration 7 adds `slots` and `care_note` to medications. Times are not set for her current medicines by the migration; they're set after deploy (Tony's OK) or by Dad in the editor. Medicines with no times show under "Other medicines" so nothing disappears.
