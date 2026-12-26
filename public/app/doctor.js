// Doctor's mode and My medical plan. Both read only, on Mom's side of the app.
// Doctor's mode is a one-page summary she can hand to a doctor: current medicines, how they've
// been taken, her open questions and notes, the last week of check-ins, and her care team.
// It never shows caregiver-only notes (the server leaves them out for the tablet, and this page
// doesn't render them even when a caregiver is signed in).
import { fmtTime, fmtDay, fmtWhen, dayKey, hoursText, toWall, h, net, Offline } from './lib.js';
import { read, copySavedAt, NoCopy, COPY_DAYS } from './offline.js';
import { SLOT_LABELS, sleepText } from './mom.js';


export function doctorScreens(ctx) {
  const { show } = ctx;
  const page = (cls, ...kids) => h(`section.wrap.page.${cls}`, ...kids);
  const loading = () => h('p.lead.muted', 'One moment…');

  // Only extras get a fallback. If the medicines or the log can't load, the page says so; it must
  // never tell a doctor "none" when the truth is "couldn't load".
  async function load(path, fallback) {
    try { return await read(path); } catch (err) {
      if (fallback !== undefined && (err instanceof Offline || err instanceof NoCopy)) return fallback;
      throw err;
    }
  }

  function whenText(m) {
    const slots = (m.slots || []).map((s) => SLOT_LABELS[s]);
    const plan = [];
    if (m.limits?.minHours) plan.push(`${hoursText(m.limits.minHours)} apart`);
    if (m.limits?.maxPerDay) plan.push(`max ${m.limits.maxPerDay}/day`);
    return [slots.join(', ') || m.schedule || '', plan.join(', ')].filter(Boolean).join(' · ');
  }

  // ---------------- adherence: which scheduled doses were taken, day by day ----------------
  // Pill days start at 3 AM (a bedtime pill after midnight counts for the night before).
  const PILL_DAY_HOURS = 3;
  const pillDay = (ms) => toWall(new Date(ms - PILL_DAY_HOURS * 3_600_000).toISOString()).slice(0, 10);
  const addDays = (key, n) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
  const dayLabel = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const hourNow = () => { const [hh, mm] = toWall(new Date().toISOString()).slice(11).split(':').map(Number); const x = hh + mm / 60; return x < PILL_DAY_HOURS ? x + 24 : x; };

  // For one medicine over [from, to]: each day's scheduled times, what filled them, and what was missed.
  // A time counts only once its window has closed (today's evening pill isn't "missed" at noon).
  function adherence(m, doses, { from, to, windows, trackingFrom }) {
    const slots = (m.slots || []).filter((s) => s !== 'prn');
    const today = pillDay(Date.now());
    const start = trackingFrom && trackingFrom > from ? trackingFrom : from;
    const byDay = new Map();
    for (const e of doses) {
      const k = pillDay(Date.parse(e.at));
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(e);
    }
    const days = [];
    let due = 0;
    let taken = 0;
    for (let k = start; k <= to && k <= today; k = addDays(k, 1)) {
      const list = (byDay.get(k) || []).slice().sort((a, b) => a.at.localeCompare(b.at));
      const untagged = list.filter((e) => !e.details.slot);
      const cells = slots.map((slot) => {
        const hit = list.find((e) => e.details.slot === slot) || untagged.shift();
        const closed = k < today || (windows[slot] && hourNow() >= windows[slot][1]);
        if (hit) { if (closed) { due += 1; taken += 1; } return { slot, at: hit.at }; }
        if (closed) { due += 1; return { slot, missed: true }; }
        return { slot, pending: true };
      });
      days.push({ key: k, cells, doses: list });
    }
    return { slots, days, due, taken, start, pct: due ? Math.round((taken / due) * 100) : null };
  }

  // Without WiFi: when this copy is from, louder once it's more than a day old.
  function savedNote(savedAt, from) {
    const old = Date.now() - Date.parse(savedAt) > 86_400_000;
    const oldest = addDays(pillDay(Date.parse(savedAt)), -COPY_DAYS);
    return h(`p.note.saved-note${old ? '.warn' : ''}`, { role: 'status' },
      `No WiFi. Saved copy from ${fmtWhen(savedAt)}, plus taps on this tablet since.`,
      old ? ' Medicines may have changed; check with the family.' : '',
      from < oldest ? ` It goes back only to ${dayLabel(oldest)}.` : '');
  }

  async function doctor(params = {}) {
    const today = pillDay(Date.now());
    const to = params.to && params.to <= today ? params.to : today;
    const from = params.from && params.from <= to ? params.from : addDays(to, -6);
    const root = page('doctor', h('h1', "Doctor's mode"), loading());
    const loadDays = Math.min(daysBetween(from, today) + 2, 366);
    const [meds, notes, log, contacts, cal, todayData] = await Promise.all([
      load('/api/meds'), load('/api/notes'), load(`/api/log?days=${loadDays}`),
      load('/api/contacts'), load('/api/calendar', null), load('/api/meds/today', null),
    ]);
    const savedAt = [meds, notes, log, contacts].map((d) => d.savedAt).filter(Boolean).sort()[0];
    const readyAt = !savedAt && net.tablet ? await copySavedAt() : null;
    const windows = todayData?.windows || {};
    const inRange = (e) => { const k = pillDay(Date.parse(e.at)); return k >= from && k <= to; };
    const week = log.items.filter(inRange);
    // The app began logging doses on its first logged dose; days before that aren't counted as missed.
    const firstDose = log.items.filter((e) => e.type === 'med').map((e) => e.at).sort()[0];
    const trackingFrom = firstDose ? pillDay(Date.parse(firstDose)) : null;
    const rangeText = from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`;

    const onPlan = (m, doses) => {
      const a = adherence(m, doses, { from, to, windows, trackingFrom });
      const link = (label) => h('button.link.dr-link', { type: 'button', onclick: () => show('doctor-med', { med: m, from, to }) }, label);
      if (!a.slots.length) {
        const early = doses.filter((e) => e.details.early).length;
        return [h('span', early ? `No, ${early} early` : 'Yes'), ' ', link(doses.length ? 'When taken' : 'Details')];
      }
      if (a.pct == null) return [h('span.muted', 'Not yet'), ' ', link('Details')];
      const missed = a.due - a.taken;
      return [h(a.pct >= 95 ? 'span.yes' : 'span.no', a.pct >= 95 ? `Yes, ${a.pct}%` : `No, ${a.pct}%`), ' ',
        link(missed ? `${missed} missed` : 'Details')];
    };

    const medTable = h('table.dr-table',
      h('thead', h('tr', h('th', 'Medicine'), h('th', 'When'), h('th.num', 'Doses'), h('th', 'On plan?'))),
      h('tbody', meds.items.map((m) => {
        const doses = week.filter((e) => e.type === 'med' && e.refId === m.id);
        return h('tr',
          h('td', h('strong', m.name), m.dose ? h('span.nowrap', ` ${m.dose}`) : '', m.purpose ? h('span.dr-for', m.purpose) : null),
          h('td', whenText(m)),
          h('td.num', String(doses.length)),
          h('td.dr-plan', onPlan(m, doses)));
      })));

    // Check-ins in the range, one line per day: anxiety range, sleep, water.
    const days = new Map();
    for (const e of week.filter((x) => x.type === 'checkin').reverse()) {
      const k = pillDay(Date.parse(e.at));
      const d = days.get(k) || { key: k, levels: [], sleep: null, water: null };
      if (e.details.level != null) d.levels.push(e.details.level);
      if (e.details.sleepHours != null) d.sleep = e.details.sleepHours;
      if (e.details.water != null) d.water = e.details.water;
      days.set(k, d);
    }
    const levels = [...days.values()].flatMap((d) => d.levels);
    const checkinRows = [...days.values()].reverse().map((d) => h('tr',
      h('td', dayLabel(d.key)),
      h('td.num', d.levels.length ? `${Math.min(...d.levels)}–${Math.max(...d.levels)}` : '—'),
      h('td', d.sleep != null ? sleepText(d.sleep) : '—'),
      h('td.num', d.water != null ? String(d.water) : '—')));

    const open = notes.items.filter((n) => n.kind === 'question' && !n.askedAt);
    const mine = notes.items.filter((n) => n.kind === 'note').slice(0, 5);
    const doctors = contacts.items.filter((c) => c.role === 'doctor');
    const upcoming = (cal?.events || []).slice(0, 1);

    const fromIn = h('input.dr-date', { type: 'date', value: from, max: today, 'aria-label': 'From' });
    const toIn = h('input.dr-date', { type: 'date', value: to, max: today, 'aria-label': 'To' });
    const apply = () => {
      let f = fromIn.value || from;
      let t = toIn.value || to;
      if (f > t) [f, t] = [t, f];
      show('doctor', { from: f, to: t });
    };
    fromIn.addEventListener('change', apply);
    toIn.addEventListener('change', apply);
    const quick = (n, label) => h('button.btn.btn-secondary.small', { type: 'button', onclick: () => show('doctor', { from: addDays(today, -(n - 1)), to: today }) }, label);

    root.replaceChildren(
      h('div.title-row.dr-head', h('h1', "Doctor's mode", ctx.momName?.() ? h('span.dr-sub', ` · ${ctx.momName()}`) : null),
        h('div.dr-range', h('span', 'From'), fromIn, h('span', 'to'), toIn, quick(7, '7 days'), quick(30, '30 days'))),
      savedAt ? savedNote(savedAt, from) : '',
      h('div.dr-grid',
        h('div.card.panel.dr-meds', { dataset: { ac: 'ac-green' } },
          h('h2', 'Current medicines', h('span.muted.dr-sub', ` · ${rangeText}`)),
          meds.items.length ? medTable : h('p', 'No medicines listed.'),
          h('p.dr-foot', 'On plan: Yes at 95% or more of scheduled doses taken; as needed, Yes unless a dose came sooner than the plan allows.',
            trackingFrom && trackingFrom > from ? ` Logging began ${dayLabel(trackingFrom)}; earlier days aren't counted.` : '',
            readyAt ? ` Ready to use without WiFi: copy saved ${fmtWhen(readyAt)}.` : '')),
        h('div.dr-side',
          h('div.card.panel', { dataset: { ac: 'ac-gold' } },
            h('h2', 'Questions for the doctor'),
            open.length ? h('ul.dr-list', open.map((n) => h('li', n.text))) : h('p.muted', 'None right now.'),
            mine.length ? [h('h3', 'Her notes'), h('ul.dr-list', mine.map((n) => h('li', n.text)))] : null),
          h('div.card.panel', { dataset: { ac: 'ac-slate' } },
            h('h2', 'Check-ins', h('span.muted.dr-sub', ` · ${rangeText}`)),
            days.size
              ? h('div.dr-scroll', h('table.dr-table.small-table',
                h('thead', h('tr', h('th', 'Day'), h('th.num', 'Anxiety'), h('th', 'Sleep'), h('th.num', 'Water'))),
                h('tbody', checkinRows)))
              : h('p.muted', 'No check-ins in these days.'),
            levels.length ? h('p.small.muted', `${levels.length} anxiety ratings, average ${(levels.reduce((a, b) => a + b, 0) / levels.length).toFixed(1)}.`) : null),
          doctors.length || upcoming.length ? h('div.card.panel', { dataset: { ac: 'ac-plum' } },
            doctors.length ? [h('h2', 'Care team'), h('ul.dr-list', doctors.map((d) => h('li', h('strong', d.name), d.note ? ` · ${d.note}` : '', ` · ${d.phone}`)))] : null,
            upcoming.length ? [h('h3', 'Coming up'), h('ul.dr-list', upcoming.map((ev) => h('li', `${apptWhen(ev)}: ${ev.title}`)))] : null) : null)),
    );
    return root;
  }

  // One medicine, day by day: when each scheduled dose was taken, and which were missed.
  async function doctorMed({ med: m, from, to }) {
    const today = pillDay(Date.now());
    const root = page('doctor', h('h1', m.name), loading());
    const [log, todayData] = await Promise.all([
      load(`/api/log?days=${Math.min(daysBetween(from, today) + 2, 366)}`), load('/api/meds/today', null),
    ]);
    const windows = todayData?.windows || {};
    const firstDose = log.items.filter((e) => e.type === 'med').map((e) => e.at).sort()[0];
    const trackingFrom = firstDose ? pillDay(Date.parse(firstDose)) : null;
    const doses = log.items.filter((e) => e.type === 'med' && e.refId === m.id && pillDay(Date.parse(e.at)) >= from && pillDay(Date.parse(e.at)) <= to);
    const a = adherence(m, doses, { from, to, windows, trackingFrom });
    const back = h('button.btn.btn-secondary', { type: 'button', onclick: () => show('doctor', { from, to }) }, "Back to Doctor's mode");
    const head = h('div.title-row', h('h1', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
      h('p.muted', `${from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`} · ${whenText(m)}`));
    let body;
    if (a.slots.length) {
      body = h('div.card.panel.dr-meds', { dataset: { ac: 'ac-green' } },
        h('p', a.pct == null ? 'Nothing due yet in these days.' : `${a.taken} of ${a.due} scheduled doses taken (${a.pct}%).`),
        h('div.dr-scroll.tall', h('table.dr-table',
          h('thead', h('tr', h('th', 'Day'), a.slots.map((s) => h('th', SLOT_LABELS[s])), h('th', 'Other doses'))),
          h('tbody', a.days.slice().reverse().map((d) => {
            const used = new Set(d.cells.map((c) => c.at).filter(Boolean));
            const extra = d.doses.filter((e) => !used.has(e.at));
            return h('tr', h('td', dayLabel(d.key)),
              d.cells.map((c) => h(c.missed ? 'td.no' : 'td', c.at ? fmtTime(c.at) : c.missed ? 'Missed' : '—')),
              h('td', extra.map((e) => fmtTime(e.at)).join(', ')));
          })))));
    } else {
      body = h('div.card.panel.dr-meds', { dataset: { ac: 'ac-plum' } },
        h('p', doses.length ? `Taken ${doses.length} ${doses.length === 1 ? 'time' : 'times'} as needed.` : 'Not taken in these days.'),
        doses.length ? h('div.dr-scroll.tall', h('table.dr-table',
          h('thead', h('tr', h('th', 'Day'), h('th', 'Time'), h('th', 'Plan'))),
          h('tbody', doses.slice().sort((x, y) => y.at.localeCompare(x.at)).map((e) => h('tr',
            h('td', dayLabel(pillDay(Date.parse(e.at)))), h('td', fmtTime(e.at)),
            h(e.details.early ? 'td.no' : 'td', e.details.early ? 'Sooner than the plan' : 'OK')))))) : null);
    }
    root.replaceChildren(head, log.savedAt ? savedNote(log.savedAt, from) : '', body, h('div.row', back));
    return root;
  }

  // ---------------- My medical plan: appointments from her Google calendar ----------------
  function apptWhen(ev) {
    const day = dayKey(ev.start) === dayKey(Date.now()) ? 'Today'
      : dayKey(ev.start) === dayKey(Date.now() + 86_400_000) ? 'Tomorrow' : fmtDay(ev.start);
    return ev.allDay ? day : `${day}, ${fmtTime(ev.start)}`;
  }

  async function plan() {
    const root = page('plan', h('h1', 'My medical plan'), loading());
    const cal = await load('/api/calendar', null);
    const body = [];
    if (!cal) {
      body.push(h('p.lead', "Your appointments couldn't load right now. Try again in a little while."));
    } else if (!cal.configured) {
      body.push(h('p.lead', 'Your calendar is not connected yet. Tony can set it up.'));
    } else if (cal.error) {
      body.push(h('p.lead', "Your appointments couldn't load right now. Try again in a little while."));
    } else if (!cal.events.length) {
      body.push(h('p.lead', 'No appointments in the next two weeks.'));
    } else {
      const shown = cal.events.slice(0, 6);
      body.push(h('div.appt-list', shown.map((ev) => h('div.card.appt', { dataset: { ac: dayKey(ev.start) === dayKey(Date.now()) ? 'ac-green' : 'ac-slate' } },
        h('p.appt-title', ev.title, h('span.appt-when', apptWhen(ev))),
        ev.location ? h('p.appt-where', ev.location) : null))));
      if (cal.events.length > shown.length) body.push(h('p.muted', `And ${cal.events.length - shown.length} more after that.`));
    }
    if (cal?.stale) body.push(h('p.small.muted', 'Showing the last copy that loaded. The calendar will refresh soon.'));
    root.replaceChildren(
      h('div.title-row', h('h1', 'My medical plan'), h('p.muted', 'Your appointments for the next two weeks.')),
      ...body,
      h('div.row.wrap-row', h('button.btn.btn-secondary.big', { type: 'button', onclick: () => show('question') }, 'Back')),
    );
    return root;
  }

  return { doctor, 'doctor-med': doctorMed, plan };
}
