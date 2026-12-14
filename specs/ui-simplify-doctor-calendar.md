# Simpler tablet screens, Doctor's mode, and the calendar

Requested by Tony, 12-13. Readings chosen where the ask was open are marked *(reading)*.

## Every screen
- A top bar on every screen: **Home** (house icon) top left, **Panic** top right (was "Get help"). Home is hidden only on the home screens themselves. The quiet Caregiver button moved into the bar.
- The big **?** at the top is gone. The **?** beside each pill stays.
- "How I'm feeling" is now **Check In**.
- Every Mom screen fits the 11-inch tablet without scrolling, in landscape (checked at 1280×752 CSS px, the Tab A11+ with the nav bar showing) and portrait (800×1232). Landscape uses a slightly smaller base size (22 px instead of 24 px). Long lists (My log, many notes) scroll inside their own box instead of the page. Caregiver forms (Settings, editors) still scroll; they are for Dad and Tony. "Back to home" buttons were dropped where Home in the bar does the same thing.

## Today's pills
- Each box is a toggle: tap to check (dose logged), tap again to uncheck (dose taken off the log). No in-between screen.
- The old "Just so you know" screen is gone. The plan line (for example "at least 6 hours apart, so 3:00 PM") still shows under as-needed pills, and the server still marks early or off-schedule doses for Dad and Tony.
- Mom can uncheck any of her own doses from today (the pill day starts 3 AM). Other taps keep the 2-minute undo.
- As-needed pills show checked while the last dose is within the plan's hours apart (4 hours if none is set).
- "See all my medicines" (the pick-several screen) is removed; every medicine is on Today's pills.

## Check In
- The first page now has three rows: anxiety 0 to 10, **hours slept last night** (one tap: 2 or less, 3 to 9, 10+), and **cups of water today** (− and +).
- *(reading)* Sleep is entered once a day. After it is saved, later check-ins show it as "saved earlier today" and the server ignores a new value. Anxiety and water start from her last answers (anxiety from the last 24 hours, water from today) and can change every time.
- Water nudge: until she changes it, the row is tinted and says "How about a cup of water now? Tap + for each cup."
- The separate sleep page is gone. Old sleep answers still show in the log and in Anxiety scale and sleep.
- Tapping a number no longer jumps ahead; she taps **Next**.

## Questionnaire bottom bar
- *(reading)* All check-in pages, including the weekly questions, share one bar: big **‹ Back** on the left, **Next ›** on the right, **Done for now** in the middle. Skip merged into Next. Back keeps her answers.

## Doctor's mode (Tony: top level)
- A **Doctor's mode** button on Mom's home screen, no PIN. One page, read only: current medicines (dose, what for, when, plan limits, doses in the last 7 days, last taken), open questions for the doctor, her recent notes, the last 7 days of check-ins (anxiety range, sleep, water), her doctors' phone numbers, and the next two appointments.
- Caregiver-only medicine notes never show. Medical history from Records is not included (Records stays off the tablet).

## Calendar under My medical plan (Tony chose: show the Google calendar)
- Tony pastes the calendar's **Secret address in iCal format** once, in Caregiver > Settings and history > Calendar for My medical plan (Tony's sign-in only). The app checks it loads before saving, never shows it again, and keeps it out of the change history.
- My medical plan shows the next two weeks, up to six appointments, with day, time, title, and place. The server re-reads the calendar at most every 15 minutes and keeps the last good copy if Google is slow.
- Repeating events (for example a weekday program), cancelled days, and moved single days are handled.

### Getting the secret address (on a computer, signed in to that Google account)
1. Open calendar.google.com, then the gear, then **Settings**.
2. Under **Settings for my calendars** on the left, click the calendar.
3. Scroll to **Integrate calendar** and copy **Secret address in iCal format**.
4. Paste it into the app as above. Anyone with that address can read the calendar, so don't send it in chat or email; if it leaks, use **Reset** next to it in Google and paste the new one.

## Round 2 (Tony, 12-13)
- **Pages that log something** (a lifeline's steps, breathing, writing a note): the log button ("I did this", "Save") is a large white button with a dark border and a shadow; Back or Cancel is about half the size. *(reading)* The check-in pages keep their bottom bar from round 1.
- **Doctor's mode date range**: From and To dates (default the last 7 days) plus quick "7 days" and "30 days". The range filters Current medicines and the check-ins.
- **On plan?** column at the far right of Current medicines:
  - Scheduled medicines: share of scheduled doses taken in the range. **Yes** at 95% or more, otherwise **No** with the percent. A time counts only once its window has closed, and days before the app's first logged dose aren't counted.
  - As-needed medicines: **Yes** unless a dose came sooner than the plan allows ("No, 1 early").
  - Always a link ("2 missed", "Details", "When taken") to a page for that medicine: each day in the range, the time each scheduled dose was taken or **Missed**, and any extra doses. As-needed medicines list each dose and whether it was sooner than the plan.
- The "For" column moved under the medicine name and "Last taken" was dropped (the detail page shows every time) so the page still fits.

## Round 3 (Tony, 12-13): simpler caregiver forms
- Boxes that usually take one of a few answers show a row of **tap-to-fill choices** under the label ("Tap one, or type your own"). Typing still works. Chips were chosen over dropdown suggestions because they're visible and work the same on Dad's phone and in the tablet's kiosk browser.
  - Add a medicine: Name (stopped medicines, to start one again), Dose, What it is for (in use plus common), When to take it, Prescribed by (her doctors from Phone numbers plus prescribers in use), Counted in.
  - To-do (new item), insurance and record upload labels, medical history entries (new), phone number notes.
- Add a medicine no longer asks "At most this many times a day" or "At least this many hours apart", or shows the "If Mom picks it sooner…" note. Plans already saved (alprazolam's 6 hours) stay in force; the form simply doesn't send them, and the server keeps fields it isn't sent.

## Round 4 (Tony, 12-13)
- **Medicines list**: each medicine has an **Order** box (type 1 to put it first, like Jira's admin lists) and an **On hand** count with ▼ and ▲ (or type the number). The count saves by itself a moment after the last tap, as one hand count (kept in the change history, undoable there). Medicines that share a bottle, or aren't counted, show no count. Lifelines and phone numbers get the same Order box.
- **Edit medicine**: the same On hand control replaces "Counted by hand"; "Add a refill" stays.
- **Her name**: the home banner reads "Good morning, Andrea" (evening, afternoon; "Hello, Andrea" before 5 AM). Elsewhere only where it reads naturally: the check-in thank-you and the Doctor's mode heading. The name is a caregiver setting (Settings and history > Welcome message), defaulting to Andrea.

## Round 5 (Tony, 12-14): rotating quotes under the greeting
- Under "Good evening, Andrea", Mom sees a short calming quote with who said it ("— Emily Dickinson, poet"). It changes each time she comes back to the home screen, in a shuffled order that doesn't repeat until all have shown (kept on the tablet).
- 13 quotes in public/app/quotes.js, about peace, calm, breath and patience. Only accurately attributed lines; doubtful internet attributions (many "Rumi" / "Lao Tzu" lines) are left out.
- The caregiver Welcome message is now optional: if the family writes one, it joins the rotation (no attribution line). The built-in default message is not shown.

## Round 7 (Tony, 12-14): Log page timeframe and export
- Caregiver Log page: From/To dates plus 7, 30 and 90 day buttons (default the last 30 days). The range is kept while fixing entries.
- "Download or email these days" (folded away so the log stays on screen): **Download** saves a CSV (Date, Time, Type, What, Anxiety 0-10, Noted by; removed entries left out). **Email it** sends the same file to up to 5 addresses, default drossiter333@gmail.com; the last addresses used become the default. Only on a signed-in phone or computer (Dad, Tony), never the tablet.
- Email goes through Resend (DigitalOcean blocks SMTP). Key in /etc/anxietycoach/mail.env; steps in deploy/SETUP.md section 11. Each send is recorded in the change history (who, to whom, which days).
