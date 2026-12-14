// Doctor's mode and My medical plan. Both read only, on Mom's side of the app.
// Doctor's mode is a one-page summary she can hand to a doctor: current medicines, how they've
// been taken, her open questions and notes, the last week of check-ins, and her care team.
// It never shows caregiver-only notes (the server leaves them out for the tablet, and this page
// doesn't render them even when a caregiver is signed in).
import { api, fmtTime, fmtDay, dayKey, hoursText, h, Offline } from './lib.js';
import { SLOT_LABELS, sleepText } from './mom.js';

const WEEK_MS = 7 * 86_400_000;

export function doctorScreens(ctx) {
  const { show } = ctx;
  const page = (cls, ...kids) => h(`section.wrap.page.${cls}`, ...kids);
  const loading = () => h('p.lead.muted', 'One moment…');

  async function load(path, fallback) {
    try { return await api(path); } catch (err) {
      if (err instanceof Offline || err.status === 403) return fallback;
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

  async function doctor() {
    const root = page('doctor', h('h1', "Doctor's mode"), loading());
    const [meds, notes, log, contacts, cal] = await Promise.all([
      load('/api/meds', { items: [] }), load('/api/notes', { items: [] }), load('/api/log?days=7', { items: [] }),
      load('/api/contacts', { items: [] }), load('/api/calendar', null),
    ]);
    const since = Date.now() - WEEK_MS;
    const week = log.items.filter((e) => Date.parse(e.at) >= since);
    const dosesOf = (id) => week.filter((e) => e.type === 'med' && e.refId === id).length;

    const medTable = h('table.dr-table',
      h('thead', h('tr', h('th', 'Medicine'), h('th', 'For'), h('th', 'When'), h('th.num', 'Doses (7 days)'), h('th', 'Last taken'))),
      h('tbody', meds.items.map((m) => h('tr',
        h('td', h('strong', m.name), m.dose ? h('span.nowrap', ` ${m.dose}`) : ''),
        h('td', m.purpose || ''),
        h('td', whenText(m)),
        h('td.num', String(dosesOf(m.id))),
        h('td', m.lastTaken ? [h('span.nowrap', shortDay(m.lastTaken)), ' ', h('span.nowrap', fmtTime(m.lastTaken))] : 'Not noted')))));

    // The last week of check-ins, one line per day: highest anxiety, sleep, water.
    const days = new Map();
    for (const e of week.filter((x) => x.type === 'checkin').reverse()) {
      const k = dayKey(e.at);
      const d = days.get(k) || { at: e.at, levels: [], sleep: null, water: null };
      if (e.details.level != null) d.levels.push(e.details.level);
      if (e.details.sleepHours != null) d.sleep = e.details.sleepHours;
      if (e.details.water != null) d.water = e.details.water;
      days.set(k, d);
    }
    const levels = [...days.values()].flatMap((d) => d.levels);
    const checkinRows = [...days.values()].reverse().map((d) => h('tr',
      h('td', fmtDay(d.at)),
      h('td.num', d.levels.length ? `${Math.min(...d.levels)}–${Math.max(...d.levels)}` : '—'),
      h('td', d.sleep != null ? sleepText(d.sleep) : '—'),
      h('td.num', d.water != null ? String(d.water) : '—')));

    const open = notes.items.filter((n) => n.kind === 'question' && !n.askedAt);
    const mine = notes.items.filter((n) => n.kind === 'note').slice(0, 5);
    const doctors = contacts.items.filter((c) => c.role === 'doctor');
    const upcoming = (cal?.events || []).slice(0, 2);

    root.replaceChildren(
      h('div.title-row', h('h1', "Doctor's mode"), h('p.muted', 'Current medicines and notes, for her doctor. Read only.')),
      h('div.dr-grid',
        h('div.card.panel.dr-meds', { dataset: { ac: 'ac-green' } },
          h('h2', 'Current medicines'),
          meds.items.length ? medTable : h('p', 'No medicines listed.')),
        h('div.dr-side',
          h('div.card.panel', { dataset: { ac: 'ac-gold' } },
            h('h2', 'Questions for the doctor'),
            open.length ? h('ul.dr-list', open.map((n) => h('li', n.text))) : h('p.muted', 'None right now.'),
            mine.length ? [h('h3', 'Her notes'), h('ul.dr-list', mine.map((n) => h('li', n.text)))] : null),
          h('div.card.panel', { dataset: { ac: 'ac-slate' } },
            h('h2', 'Last 7 days'),
            days.size
              ? h('table.dr-table.small-table',
                h('thead', h('tr', h('th', 'Day'), h('th.num', 'Anxiety 0–10'), h('th', 'Sleep'), h('th.num', 'Water, cups'))),
                h('tbody', checkinRows))
              : h('p.muted', 'No check-ins this week.'),
            levels.length ? h('p.small.muted', `${levels.length} anxiety ratings, average ${(levels.reduce((a, b) => a + b, 0) / levels.length).toFixed(1)}.`) : null),
          doctors.length || upcoming.length ? h('div.card.panel', { dataset: { ac: 'ac-plum' } },
            doctors.length ? [h('h2', 'Care team'), h('ul.dr-list', doctors.map((d) => h('li', h('strong', d.name), d.note ? ` · ${d.note}` : '', ` · ${d.phone}`)))] : null,
            upcoming.length ? [h('h3', 'Coming up'), h('ul.dr-list', upcoming.map((ev) => h('li', `${apptWhen(ev)}: ${ev.title}`)))] : null) : null)),
    );
    return root;
  }

  function shortDay(at) {
    if (dayKey(at) === dayKey(Date.now())) return 'Today';
    if (dayKey(at) === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
    return fmtDay(at).replace(/^(\w{3})\w*/, '$1');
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

  return { doctor, plan };
}
