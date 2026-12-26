// Caregiver screens: Dad's phone home, and editing for meds, lifelines, phone numbers, check-in
// choices, and log corrections. Large, forgiving forms: one item per screen, a clear Save and Cancel.
import { api, fmtTime, fmtDay, fmtWhen, toWall, fromWall, dayKey, hoursText, h } from './lib.js';
import { describeEntry, gad7Range, GAD7_ITEMS, GAD7_CHOICES, SLOT_LABELS, sleepPart } from './mom.js';

export function careScreens(ctx) {
  const { show, state } = ctx;
  const page = (...kids) => h('section.wrap.page.care', ...kids);
  const btn = (label, onclick, cls = 'btn-secondary') => h(`button.btn.${cls}`, { type: 'button', onclick }, label);
  const toCare = () => btn('Back to caregiver home', () => show('carehome'));
  const errBox = () => h('p.note.warn.hidden', { role: 'alert' });
  const fail = (box, err) => { box.textContent = err.message; box.classList.remove('hidden'); };

  // picks: a short row of common answers under the box. One tap fills it in; typing still works.
  function field(label, value = '', { id, textarea = false, rows = 3, max = 200, type, placeholder, picks } = {}) {
    const input = textarea
      ? h('textarea', { id, rows, maxLength: max, value, placeholder })
      : h('input', { id, value, maxLength: max, type: type || 'text', placeholder });
    const list = [...new Set((picks || []).map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 8);
    let row = null;
    if (list.length) {
      const buttons = list.map((v) => h('button.pick', { type: 'button', onclick: () => {
        input.value = v;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        mark();
      } }, v));
      const mark = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === input.value.trim())));
      input.addEventListener('input', mark);
      mark();
      row = h('div.picks', h('span.muted.small', 'Tap one, or type your own:'), buttons);
    }
    return { el: h('div.field', h('label', { htmlFor: id }, label), row, input), input };
  }

  // Common answers for the medicine form, plus whatever is already in use.
  const COMMON = {
    dose: ['1 tablet', '2 tablets', '5 mg', '10 mg', '0.25 mg', '0.5 mg'],
    purpose: ['Anxiety', 'Sleep', 'Blood pressure', 'Stomach', 'Constipation', 'Vitamin or supplement'],
    schedule: ['Morning', 'Evening', 'Bedtime', 'Morning and evening', 'As needed', 'With food'],
    unit: ['tablets', 'capsules', 'softgels', 'packets', 'sprays'],
  };
  const mix = (used, common, n = 8) => [...new Set([...used.filter(Boolean), ...common])].slice(0, n);

  function select(label, value, options, id) {
    const s = h('select', { id }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    return { el: h('div.field', h('label', { htmlFor: id }, label), s), input: s };
  }

  // ---------------- caregiver home ----------------
  async function carehome() {
    const today = h('ul.log-list', h('li.muted', 'Loading…'));
    const low = h('div.card.panel.hidden', { dataset: { ac: 'ac-gold' } });
    const root = page(
      h('div.care-head',
        h('div', h('div.tag', `Signed in: ${state.me.name}`),
          h('h1', state.me.kind === 'user' ? `Hello, ${state.me.name.split(' ')[0]}` : 'Caregiver')),
        h('div.row.wrap-row',
          btn("See Mom's screens", () => { state.viewAsMom = true; show('home'); }),
          state.me.kind === 'device' ? btn('Done', ctx.leaveCaregiverHome, 'btn-primary') : null)),
      low,
      h('div.carehome-grid', h('div.card.panel.today-panel', { dataset: { ac: 'ac-green' } },
        h('h2', "Today's log"), today,
        btn('See the full log', () => show('care-log'))),
      h('div.care-menu',
        state.me.kind === 'user' ? menu('Records', 'Log, medicines, insurance, medical history, questions', 'care-records', 'ac-clay') : null,
        menu('To-do list', 'Appointments to make, calls to return', 'care-todos', 'ac-gold'),
        menu('Anxiety scale and sleep', 'Her weekly GAD-7 scores and nightly sleep', 'care-scale', 'ac-slate'),
        menu('Medicines', 'Add, change, or stop a medicine', 'care-meds', 'ac-green'),
        menu('Lifelines', 'Breathing, Balance steps, and others', 'care-lifelines', 'ac-plum'),
        menu('Phone numbers', 'Her doctor, pharmacy, family (for Panic)', 'care-contacts', 'help'),
        menu('Check-in choices', 'The answers she can tap', 'care-choices', 'ac-slate'),
        menu("Mom's notes and questions", 'Her questions for the doctor', 'notes', 'ac-gold'),
        menu('Settings and history', 'Welcome message, calendar, change history', 'caregiver', 'ac-clay'))),
    );
    try {
      const { items } = await api('/api/log?days=2');
      const todays = items.filter((e) => dayKey(e.at) === dayKey(Date.now()));
      today.replaceChildren(...(todays.length ? todays.map(logLine) : [h('li.muted', 'Nothing noted yet today.')]));
    } catch (err) {
      today.replaceChildren(h('li.muted', err.message));
    }
    try {
      const { items } = await api('/api/meds');
      const running = items.filter((m) => m.supply?.low && !m.shares_with);
      if (running.length) {
        low.replaceChildren(h('h2', 'Running low'),
          h('ul.low-list', running.map((m) => h('li', h('button.link', { type: 'button', onclick: () => show('care-med', { item: m }) },
            h('strong', `${m.name} ${m.dose}`.trim()), ` · ${supplyText(m.supply)}`)))));
        low.classList.remove('hidden');
      }
    } catch { /* the log above already shows any connection problem */ }
    return root;
  }

  function menu(title, sub, go, ac) {
    return h('button.choice.menu', { type: 'button', dataset: { ac }, onclick: () => show(go) },
      h('span.choice-title', title), h('span.choice-sub', sub));
  }

  function logLine(e) {
    const flag = e.type === 'checkin' && e.details.redFlags?.length;
    const early = e.type === 'med' && e.details.early;
    return h(`li.log-item.log-${e.type}${flag ? '.log-flag' : ''}`,
      h('span.log-time', fmtTime(e.at)),
      h('span.log-what', describeEntry(e),
        flag ? h('strong.flag', ` · Red flag: ${e.details.redFlags.map(flagLabel).join(', ')}`) : null,
        early ? h('strong.early', ` · Early: ${earlyText(early)}`) : null,
        e.type === 'med' && e.details.offSchedule ? h('strong.early', ` · Off schedule (${SLOT_LABELS[e.details.offSchedule.slot]?.toLowerCase() || ''} pill)`) : null));
  }

  function earlyText(early) {
    const parts = [];
    if (early.hours) parts.push(`plan says ${hoursText(early.hours.minHours)} apart, last was ${fmtTime(early.hours.last)}`);
    if (early.day) parts.push(`number ${early.day.count + 1} today, plan says at most ${early.day.maxPerDay}`);
    return parts.join('; ');
  }

  const FLAG_LABELS = { chest_pain: 'chest pain', breathing: 'trouble breathing', confused: 'confused', fall: 'a fall', self_harm: 'thoughts of harming herself' };
  const flagLabel = (k) => FLAG_LABELS[k] || k;

  // ---------------- log corrections, range, export ----------------
  // Calendar days in the house's time zone. The range is kept while fixing entries.
  const todayWall = () => toWall(new Date().toISOString()).slice(0, 10);
  const plusDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const shortDate = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  let logRange = null;

  const TYPE_NAMES = { med: 'Medicine', lifeline: 'Lifeline', checkin: 'Check-in' };
  function toCsv(items) {
    // Excel-safe: quote every cell, and keep a leading = + - @ from being read as a formula.
    const cell = (v) => { let t = v == null ? '' : String(v); if (/^[=+\-@]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
    const rows = [['Date', 'Time', 'Type', 'What', 'Anxiety (0-10)', 'Noted by']];
    for (const e of [...items].reverse()) {
      if (e.removedAt) continue;
      const wall = toWall(e.at);
      rows.push([wall.slice(0, 10), fmtTime(e.at), TYPE_NAMES[e.type] || e.type, describeEntry(e), e.type === 'checkin' ? e.details.level : '', e.enteredBy]);
    }
    return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  async function careLog(params = {}) {
    const today = todayWall();
    const range = params.from ? { from: params.from, to: params.to || today } : logRange || { from: plusDays(today, -29), to: today };
    if (range.from > range.to) [range.from, range.to] = [range.to, range.from];
    logRange = range;
    const root = page(h('h1', 'Log'), h('p.muted', 'Loading…'));
    const since = fromWall(`${range.from}T00:00`);
    const until = fromWall(`${plusDays(range.to, 1)}T00:00`);
    const { items } = await api(`/api/log?removed=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`);
    const rangeText = range.from === range.to ? shortDate(range.from) : `${shortDate(range.from)} to ${shortDate(range.to)}`;

    const fromIn = h('input.dr-date', { type: 'date', value: range.from, max: today, 'aria-label': 'From' });
    const toIn = h('input.dr-date', { type: 'date', value: range.to, max: today, 'aria-label': 'To' });
    const apply = () => { if (fromIn.value && toIn.value) show('care-log', { from: fromIn.value, to: toIn.value }); };
    fromIn.addEventListener('change', apply);
    toIn.addEventListener('change', apply);
    const quick = (n, label) => h('button.btn.btn-secondary.small', { type: 'button', onclick: () => show('care-log', { from: plusDays(today, -(n - 1)), to: today }) }, label);

    root.replaceChildren(h('h1', 'Log'),
      h('div.dr-range', h('span', 'From'), fromIn, h('span', 'to'), toIn, quick(7, '7 days'), quick(30, '30 days'), quick(90, '90 days')),
      h('p.lead', 'Tap an entry to fix its time or remove it.'));
    if (state.me.kind === 'user') root.append(await exportPanel(items, range, rangeText));

    let day = null; let list = null;
    for (const e of items) {
      const k = dayKey(e.at);
      if (k !== day) { day = k; list = h('ul.log-list.care-log'); root.append(h('h2.log-day', fmtDay(e.at)), list); }
      const line = logLine(e);
      if (e.removedAt) line.classList.add('removed');
      line.append(h('span.log-by', `noted by ${e.enteredBy}`));
      list.append(h('li.log-row', h('button.log-open', { type: 'button', onclick: () => show('care-log-entry', { entry: e }) }, line)));
    }
    if (!items.length) root.append(h('p.lead', `Nothing logged ${range.from === range.to ? 'that day' : 'in those days'}.`));
    if (items.length >= 5000) root.append(h('p.muted.small', 'Showing the newest 5,000 entries. Pick fewer days to see the rest.'));
    root.append(toCare());
    return root;
  }

  // Download or email the shown days as a spreadsheet (CSV). Only on Dad's phone or Tony's sign-in.
  async function exportPanel(items, range, rangeText) {
    const kept = items.filter((e) => !e.removedAt);
    const filename = `Log ${range.from}${range.to !== range.from ? ` to ${range.to}` : ''}.csv`;
    const status = h('p.note.hidden', { role: 'status' });
    const say = (text, warn = false) => { status.textContent = text; status.classList.toggle('warn', warn); status.classList.remove('hidden'); };
    const mail = await api('/api/log/email').catch(() => ({ ready: false, to: '' }));
    const to = h('input.email-to', { id: 'log-email-to', type: 'text', inputMode: 'email', value: mail.to || '', maxLength: 400, autocomplete: 'off', 'aria-label': 'Email to' });
    const download = () => {
      const url = URL.createObjectURL(new Blob([toCsv(items)], { type: 'text/csv;charset=utf-8' }));
      const a = h('a', { href: url, download: filename });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      say(`Downloaded ${filename}.`);
    };
    const send = async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      say('Sending…');
      try {
        const r = await api('/api/log/email', { method: 'POST', body: { to: to.value, csv: toCsv(items), filename, range: rangeText } });
        to.value = r.to.join(', ');
        say(`Sent to ${r.to.join(', ')}.`);
      } catch (x) { say(x.message, true); } finally { b.disabled = false; }
    };
    return h('details.card.panel.log-export', { dataset: { ac: 'ac-slate' } },
      h('summary', 'Download or email these days'),
      h('p.muted', `${kept.length} ${kept.length === 1 ? 'entry' : 'entries'}, ${rangeText}. Opens in Excel, Numbers, or Google Sheets.`),
      h('div.row.wrap-row', btn('Download', download, 'btn-secondary')),
      h('label', { for: 'log-email-to' }, 'Email it to (separate addresses with commas)'),
      h('div.row.wrap-row.email-row', to, mail.ready ? btn('Email it', send, 'btn-primary') : null),
      mail.ready ? null : h('p.muted.small', "Email isn't set up on the server yet. Download works now."),
      status);
  }

  function careLogEntry({ entry: e }) {
    const when = field('When it happened (Eastern time)', toWall(e.at), { id: 'log-at', type: 'datetime-local' });
    const err = errBox();
    return page(
      h('h1', 'Fix a log entry'),
      h('div.card.panel', { dataset: { ac: 'ac-slate' } },
        h('p.lead', describeEntry(e)),
        h('p.muted', `Noted ${fmtWhen(e.at)} by ${e.enteredBy}${e.removedAt ? ' · removed' : ''}`)),
      e.removedAt ? null : when.el,
      err,
      h('div.row.wrap-row',
        e.removedAt
          ? btn('Put it back', async () => { try { await api(`/api/log/${e.id}/restore`, { method: 'POST', body: {} }); show('care-log'); } catch (x) { fail(err, x); } }, 'btn-primary')
          : btn('Save time', async () => { try { await api(`/api/log/${e.id}`, { method: 'PUT', body: { at: fromWall(when.input.value) } }); show('care-log'); } catch (x) { fail(err, x); } }, 'btn-primary'),
        e.removedAt ? null : btn('Remove from log', async () => { try { await api(`/api/log/${e.id}`, { method: 'DELETE' }); show('care-log'); } catch (x) { fail(err, x); } }),
        btn('Cancel', () => show('care-log'))),
      h('p.muted.small', 'Every fix is kept in the change history and can be undone there.'),
    );
  }

  // ---------------- shared list editor (meds, lifelines, phone numbers) ----------------
  // Each row has a position box, like Jira's admin lists: type 1 to put it first.
  async function listScreen({ title, lead, path, editScreen, addLabel, describe, hideLabel, extra }) {
    const root = page(h('h1', title), h('p.muted', 'Loading…'));
    const { items } = await api(`${path}${path === '/api/contacts' ? '' : '?all=1'}`);
    const active = items.filter((i) => i.active !== false && i.active !== 0);
    const err = errBox();
    const moveTo = async (i, to) => {
      const ids = active.map((x) => x.id);
      const j = Math.max(0, Math.min(ids.length - 1, to));
      if (j === i) return;
      const [id] = ids.splice(i, 1);
      ids.splice(j, 0, id);
      try {
        await api(`${path}/order`, { method: 'PUT', body: { ids } });
        show(ctx.state.current);
      } catch (x) { fail(err, x); }
    };
    root.replaceChildren(h('h1', title), ...(lead ? [h('p.lead', lead)] : []),
      btn(addLabel, () => show(editScreen, {}), 'btn-primary'),
      err,
      h('ul.edit-list', items.map((it) => {
        const isActive = it.active !== false && it.active !== 0;
        const i = active.indexOf(it);
        let order = null;
        if (isActive) {
          const pos = h('input.pos', { type: 'number', inputMode: 'numeric', min: 1, max: active.length, value: String(i + 1), 'aria-label': `Position of ${it.name || it.title}` });
          const go = () => { const n = Math.round(Number(pos.value)); if (Number.isFinite(n) && n >= 1) moveTo(i, n - 1); else pos.value = String(i + 1); };
          pos.addEventListener('change', go);
          pos.addEventListener('keydown', (e) => { if (e.key === 'Enter') pos.blur(); });
          pos.addEventListener('focus', () => pos.select());
          order = h('label.order', h('span.ctl-label', 'Order'), pos);
        }
        return h(`li.edit-row${isActive ? '' : '.inactive'}`,
          h('button.edit-open', { type: 'button', onclick: () => show(editScreen, { item: it }) },
            h('strong', it.name || it.title), h('span.muted', describe(it)), isActive ? null : h('span.tag', hideLabel)),
          isActive && extra ? extra(it) : null,
          order);
      })),
      ...(items.length ? [] : [h('p.muted', 'Nothing here yet.')]),
      toCare());
    return root;
  }

  // How many are on hand, with ▼ and ▲ (or type the number). Saves a moment after the last tap,
  // as one hand count, so a few taps make one entry in the change history. Two strengths that share
  // a bottle show the same count and stay in step. Typing a count on a medicine that isn't counted
  // yet starts counting it.
  const invBoxes = new Map(); // bottle id -> [{ box, status }]
  function inventory(m, { big = false } = {}) {
    const s = m.supply || { count: null, unit: m.unit || 'tablets' };
    const bottle = m.shares_with || m.id;
    const value = s.count == null ? null : Math.round(s.count * 4) / 4;
    const box = h('input.inv-num', { type: 'number', inputMode: 'decimal', min: 0, step: 'any', value: value == null ? '' : String(value), placeholder: '?', 'aria-label': `${m.name} on hand` });
    const status = h('span.inv-status.muted', s.count == null ? 'Not counted yet' : m.shares_with ? `${s.unit} · shared bottle` : s.unit);
    const peers = invBoxes.get(bottle) || [];
    peers.push({ box, status });
    invBoxes.set(bottle, peers);
    let timer = null;
    const save = () => {
      clearTimeout(timer);
      for (const p of invBoxes.get(bottle)) if (p.box !== box) p.box.value = box.value;
      timer = setTimeout(async () => {
        const n = Number(box.value);
        if (box.value === '' || !Number.isFinite(n) || n < 0) return;
        status.textContent = 'Saving…';
        try {
          await api(`/api/meds/${m.id}/supply`, { method: 'POST', body: { kind: 'set', amount: n } });
          for (const p of invBoxes.get(bottle)) p.status.textContent = `${s.unit} · saved`;
        } catch (x) { status.textContent = x.message; }
      }, 1200);
    };
    const step = (d) => h('button.btn.btn-secondary.inv-step', { type: 'button', 'aria-label': d > 0 ? 'One more' : 'One less', onclick: () => {
      const n = Math.max(0, (Number(box.value) || 0) + d);
      box.value = String(n);
      save();
    } }, d > 0 ? '▲' : '▼');
    box.addEventListener('input', save);
    return h(`div.inv${big ? '.inv-big' : ''}`, big ? null : h('span.ctl-label', 'On hand'), step(-1), box, step(1), status);
  }

  // ---------------- medicines ----------------
  const careMeds = () => { invBoxes.clear(); return listScreen({
    title: 'Medicines', lead: 'Mom sees these, in this order, under "Take my meds".',
    path: '/api/meds', editScreen: 'care-med', addLabel: 'Add a medicine', hideLabel: 'Stopped',
    describe: (m) => [m.dose, m.schedule, m.shares_with ? 'shares a bottle' : null, m.supply?.low && !m.shares_with ? 'running low' : null].filter(Boolean).join(' · ')
      + (m.lastTaken ? ` · last taken ${fmtWhen(m.lastTaken)}` : ''),
    // On hand, right in the list, for every current medicine.
    extra: (m) => inventory(m),
  }); };

  async function careMed({ item: m, draft }) {
    // Draft values (coming back from the dose check) win over the saved medicine.
    const val = (k, col) => (draft ? draft[k] : m?.[col]) ?? '';
    const { items: all } = await api('/api/meds?all=1');
    const fresh = m ? all.find((x) => x.id === m.id) || m : null;
    const mains = all.filter((x) => !x.shares_with && x.id !== m?.id && x.active);
    const isMain = m && all.some((x) => x.shares_with === m.id);
    const doctors = (await api('/api/contacts').catch(() => ({ items: [] }))).items.filter((c) => c.role === 'doctor').map((c) => c.name);
    const used = (k) => all.map((x) => x[k]);
    const f = {
      name: field('Name', val('name', 'name'), { id: 'med-name', max: 120,
        picks: m ? [] : all.filter((x) => !x.active).map((x) => x.name) }),
      dose: field('Dose', val('dose', 'dose'), { id: 'med-dose', max: 120, picks: COMMON.dose }),
      purpose: field('What it is for', val('purpose', 'purpose'), { id: 'med-purpose', picks: mix(used('purpose'), COMMON.purpose, 6) }),
      schedule: field('When to take it', val('schedule', 'schedule'), { id: 'med-schedule', picks: COMMON.schedule }),
      prescriber: field('Prescribed by', val('prescriber', 'prescriber'), { id: 'med-prescriber', max: 120, picks: mix([...doctors, ...used('prescriber')], [], 6) }),
    };
    const shared = String(val('sharesWith', 'shares_with') || '');
    const sharesWith = select('Bottle', shared,
      [['', 'Its own bottle'], ...mains.map((x) => [String(x.id), `Same bottle as ${x.name} ${x.dose}`.trim()])], 'med-shares');
    if (isMain) sharesWith.input.disabled = true;
    const perDose = field('Each dose uses', String(val('perDose', 'per_dose') || 1), { id: 'med-per-dose', type: 'number', max: 6 });
    const counted = draft ? !!draft.trackSupply : m ? !!m.track_supply : true;
    const track = select('Count this medicine?', counted ? '1' : '0',
      [['1', 'Yes, count it'], ['0', "Don't count (a spray, an oil)"]], 'med-track');
    const unit = field('Counted in', val('unit', 'unit') || 'tablets', { id: 'med-unit', max: 20, picks: COMMON.unit });
    const countNow = m ? null : field('How many are left now', val('countNow', ''), { id: 'med-count-now', type: 'number', max: 8 });
    const warnAt = field('Warn me when down to', String(val('warnAt', 'warn_at') ?? ''), { id: 'med-warn', type: 'number', max: 8, placeholder: "Empty: a week's worth" });
    for (const x of [perDose, countNow, warnAt]) if (x) x.input.step = 'any';
    const slotsNow = draft ? draft.slots || [] : (m?.slots || []);
    const slotBoxes = Object.entries(SLOT_LABELS).map(([k, label]) => {
      const box = h('input', { type: 'checkbox', id: `med-slot-${k}`, value: k, checked: slotsNow.includes(k) });
      return { k, box, el: h('label.check-line', box, ` ${label}`) };
    });
    const careNote = field("Notes for Dad and Tony (not on Mom's screens)", val('careNote', 'care_note'), { id: 'med-care-note', textarea: true, rows: 2, max: 2000 });

    // The "how often" plan (times a day, hours apart) is no longer on this form (Tony, 12-13);
    // limits already set, like alprazolam's 6 hours, are kept because the form doesn't send them.
    const ownBottle = h('div.own-bottle', track.el, unit.el, countNow?.el, warnAt.el);
    const sharedNote = h('p.muted.small', 'The count and warning come from the medicine it shares a bottle with. Each dose still takes "Each dose uses" from that bottle.');
    const sync = () => {
      const isShared = !!sharesWith.input.value;
      ownBottle.classList.toggle('hidden', isShared);
      sharedNote.classList.toggle('hidden', !isShared);
      const counted = track.input.value === '1';
      for (const x of [unit, countNow, warnAt]) x?.el.classList.toggle('hidden', !counted);
    };
    sharesWith.input.addEventListener('change', sync);
    track.input.addEventListener('change', sync);
    sync();

    const err = errBox();
    const values = () => ({
      ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.input.value])),
      sharesWith: sharesWith.input.value ? Number(sharesWith.input.value) : null,
      perDose: perDose.input.value,
      trackSupply: track.input.value === '1',
      unit: unit.input.value, warnAt: warnAt.input.value,
      ...(countNow ? { countNow: countNow.input.value } : {}),
      slots: slotBoxes.filter((x) => x.box.checked).map((x) => x.k),
      careNote: careNote.input.value,
    });
    const save = async () => {
      try {
        if (m) {
          const r = await api(`/api/meds/${m.id}`, { method: 'PUT', body: values() }).catch((x) => {
            if (x.status === 409 && x.data?.needDoseConfirm) return { confirm: x.data };
            throw x;
          });
          if (r.confirm) return show('care-med-dose', { item: m, draft: values(), ...r.confirm });
        } else {
          await api('/api/meds', { method: 'POST', body: values() });
        }
        show('care-meds');
      } catch (x) { fail(err, x); }
    };
    return page(
      h('h1', m ? 'Change a medicine' : 'Add a medicine'),
      Object.values(f).map((x) => x.el),
      h('h2', "Times on Mom's checklist"),
      h('div.slot-boxes', slotBoxes.map((x) => x.el)),
      h('p.muted.small', 'Morning, Evening, and Bedtime put it on "Today\'s pills". As needed lists it at the bottom. ', h('button.link', { type: 'button', onclick: () => show('care-pill-times') }, 'Change the times of day')),
      careNote.el,
      h('h2', 'Supply'),
      fresh?.supply && !fresh.shares_with ? supplyPanel(fresh) : null,
      fresh?.supply && fresh.shares_with ? h('div.card.panel.supply', { dataset: { ac: 'ac-green' } },
        h('h3', 'On hand (shared bottle)'), inventory(fresh, { big: true }),
        h('p.muted.small', 'This is the same count as the other strength that uses this bottle.')) : null,
      sharesWith.el, perDose.el, sharedNote, ownBottle,
      err,
      h('div.row.wrap-row', btn('Save', save, 'btn-primary'), btn('Cancel', () => show('care-meds')),
        m ? btn(m.active ? 'Stop this medicine' : 'Start it again', async () => {
          try { await api(`/api/meds/${m.id}/${m.active ? 'stop' : 'restart'}`, { method: 'POST', body: {} }); show('care-meds'); } catch (x) { fail(err, x); }
        }) : null),
      m && m.active ? h('p.muted.small', 'Stopping takes it off Mom\'s list but keeps its history in the log.') : null,
    );
  }

  function supplyText(s) {
    if (s.count == null) return 'not counted yet';
    return `${s.count} ${s.unit} left${s.daysLeft != null ? `, about ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'}` : ''}`;
  }

  // The bottle right now, with a refill and a recount.
  function supplyPanel(m) {
    const s = m.supply;
    const err = errBox();
    const refill = field('New bottle: how many in it', '', { id: 'sup-add', type: 'number', max: 8 });
    const send = (kind, input) => async () => {
      try {
        await api(`/api/meds/${m.id}/supply`, { method: 'POST', body: { kind, amount: input.value } });
        show('care-med', { item: m });
      } catch (x) { fail(err, x); }
    };
    return h(`div.card.panel.supply${s.low ? '.supply-low' : ''}`, { dataset: { ac: s.low ? 'ac-gold' : 'ac-green' } },
      h('h3', 'On hand'),
      inventory(m, { big: true }),
      h('p.muted', [
        s.daysLeft != null ? `About ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left.` : null,
        `Warns at ${s.warnAt}.`,
        s.countedAt ? `Last counted ${fmtWhen(s.countedAt)}.` : null,
      ].filter(Boolean).join(' ')),
      h('p.muted.small', 'Tap ▲ or ▼, or type the number you counted. It saves by itself.'),
      h('div.supply-actions',
        h('div', refill.el, btn('Add a refill', send('add', refill.input)))),
      err,
      h('p.muted.small', 'Refills and counts are kept in the change history and can be undone there.'));
  }

  // The windows for Morning, Evening, and Bedtime (hours in the house's time zone; 25 = 1 AM).
  async function carePillTimes() {
    const { windows } = await api('/api/meds/today');
    const hours = Array.from({ length: 25 }, (_, i) => i + 3).map((x) => [String(x), `${x % 24 % 12 || 12} ${x % 24 < 12 ? 'AM' : 'PM'}${x >= 24 ? ' (next day)' : ''}`]);
    const rows = ['morning', 'evening', 'bedtime'].map((slot) => ({
      slot, from: select(`${SLOT_LABELS[slot]} starts`, String(windows[slot][0]), hours, `pt-${slot}-a`),
      to: select(`${SLOT_LABELS[slot]} ends`, String(windows[slot][1]), hours, `pt-${slot}-b`),
    }));
    const err = errBox();
    return page(h('h1', 'Times of day'),
      h('p.lead', 'Outside these times, Mom sees a plain note before a pill is noted, and it shows as "Off schedule" in the log.'),
      rows.map((r) => h('div.row.wrap-row', r.from.el, r.to.el)), err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try {
            await api('/api/settings/pill-windows', { method: 'PUT', body: Object.fromEntries(rows.map((r) => [r.slot, [Number(r.from.input.value), Number(r.to.input.value)]])) });
            show('care-meds');
          } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Cancel', () => show('care-meds'))));
  }

  // A dose change needs a second look: old and new, side by side.
  function careMedDose({ item: m, draft, oldDose, newDose }) {
    const err = errBox();
    return page(
      h('h1', 'Check the dose change'),
      h('p.lead', draft.name),
      h('div.dose-compare',
        h('div.card.dose-old', { dataset: { ac: 'ac-slate' } }, h('p.tag', 'Old dose'), h('p.dose', oldDose || '(none)')),
        h('div.card.dose-new', { dataset: { ac: 'ac-gold' } }, h('p.tag', 'New dose'), h('p.dose', newDose || '(none)'))),
      h('p', 'Only change it if her doctor changed it.'),
      err,
      h('div.row.wrap-row',
        btn('Yes, change the dose', async () => {
          try { await api(`/api/meds/${m.id}`, { method: 'PUT', body: { ...draft, confirmDose: newDose } }); show('care-meds'); } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Go back', () => show('care-med', { item: m, draft }))),
    );
  }

  // ---------------- lifelines ----------------
  const careLifelines = () => listScreen({
    title: 'Lifelines', lead: "Mom sees these under \"Help me feel calmer\". Her favorites go to the top on her screen.",
    path: '/api/lifelines', editScreen: 'care-lifeline', addLabel: 'Add a lifeline', hideLabel: 'Hidden',
    describe: (l) => (l.kind === 'breathing' ? 'Breathing guide on the tablet' : `${l.steps.length} steps`) + (l.favorite ? ' · ★ her favorite' : ''),
  });

  function careLifeline({ item: l }) {
    const title = field('Title', l?.title, { id: 'll-title', max: 80 });
    const kind = select('Type', l?.kind || 'steps', [['steps', 'Steps to follow'], ['breathing', 'Breathing guide on the tablet']], 'll-kind');
    const summary = field('Short description', l?.summary, { id: 'll-summary' });
    const steps = field('Steps (one per line)', (l?.steps || []).join('\n'), { id: 'll-steps', textarea: true, rows: 6, max: 3000 });
    const appLabel = field('App to open on the tablet (optional)', l?.appLabel, { id: 'll-app-label', max: 40, placeholder: 'For example, Balance' });
    const appPackage = field('Its Android package name', l?.appPackage, { id: 'll-app-pkg', max: 120, placeholder: 'For example, com.elevatelabs.geonosis' });
    const err = errBox();
    const body = () => ({
      title: title.input.value, kind: kind.input.value, summary: summary.input.value, steps: steps.input.value.split('\n'),
      appLabel: appLabel.input.value, appPackage: appPackage.input.value,
    });
    return page(
      h('h1', l ? 'Change a lifeline' : 'Add a lifeline'),
      title.el, kind.el, summary.el, steps.el, appLabel.el, appPackage.el,
      h('p.muted.small', 'With an app set, Mom sees an "Open" button instead of "I did this", and opening it is logged. The app must also be on the tablet and in Fully\'s App Whitelist.'),
      err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try {
            if (l) await api(`/api/lifelines/${l.id}`, { method: 'PUT', body: body() });
            else await api('/api/lifelines', { method: 'POST', body: body() });
            show('care-lifelines');
          } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Cancel', () => show('care-lifelines')),
        l ? btn(l.active ? "Hide from Mom's list" : 'Show it again', async () => {
          try { await api(`/api/lifelines/${l.id}/${l.active ? 'stop' : 'restart'}`, { method: 'POST', body: {} }); show('care-lifelines'); } catch (x) { fail(err, x); }
        }) : null),
    );
  }

  // ---------------- to-do list ----------------
  const careTodos = () => listScreen({
    title: 'To-do list', lead: 'Items marked "Mom can see this" show on her tablet under "My to-do list", and she can tick them off.',
    path: '/api/todos', editScreen: 'care-todo', addLabel: 'Add an item', hideLabel: '',
    describe: (t) => [t.doneAt ? `Done ${fmtWhen(t.doneAt)}${t.doneBy ? ` by ${t.doneBy}` : ''}` : 'Not done yet', t.shared ? 'Mom can see this' : 'Only you and Dad'].join(' · '),
  });

  function careTodo({ item: t }) {
    const title = field('What needs doing', t?.title, { id: 'td-title', max: 200,
      picks: t ? [] : ['Make an appointment', 'Refill a prescription', "Call the doctor's office", 'Pick up from the pharmacy'] });
    const note = field('Note (optional)', t?.note, { id: 'td-note', textarea: true, rows: 3, max: 1000 });
    const shared = select('Mom can see this?', t?.shared ? '1' : '0', [['0', 'No, only Dad and Tony'], ['1', 'Yes, show it on her tablet']], 'td-shared');
    const err = errBox();
    const body = () => ({ title: title.input.value, note: note.input.value, shared: shared.input.value === '1' });
    const go = (fn) => async () => { try { await fn(); show('care-todos'); } catch (x) { fail(err, x); } };
    return page(
      h('h1', t ? 'Change an item' : 'Add an item'),
      title.el, note.el, shared.el,
      h('p.muted.small', 'Only share what she can do or would like to see. You can turn it off again any time.'),
      err,
      h('div.row.wrap-row',
        btn('Save', go(() => (t ? api(`/api/todos/${t.id}`, { method: 'PUT', body: body() }) : api('/api/todos', { method: 'POST', body: body() }))), 'btn-primary'),
        btn('Cancel', () => show('care-todos')),
        t ? btn(t.doneAt ? 'Mark not done' : 'Mark done', go(() => api(`/api/todos/${t.id}/done`, { method: 'POST', body: { done: !t.doneAt } }))) : null,
        t ? btn('Remove', go(() => api(`/api/todos/${t.id}`, { method: 'DELETE' }))) : null),
    );
  }

  // ---------------- GAD-7 and sleep history ----------------
  async function careScale() {
    const root = page(h('h1', 'Anxiety scale and sleep'), h('p.muted', 'Loading…'));
    const { items } = await api('/api/log?days=120');
    const checkins = items.filter((e) => e.type === 'checkin');
    const scored = checkins.filter((e) => e.details.gad7?.score != null);
    const slept = checkins.filter((e) => sleepPart(e.details)).slice(0, 14);
    root.replaceChildren(
      h('h1', 'Anxiety scale and sleep'),
      h('div.card.panel', { dataset: { ac: 'ac-slate' } },
        h('h2', 'GAD-7 (weekly)'),
        h('p.muted.small', "Total 0 to 21. Standard ranges: 0-4 minimal, 5-9 mild, 10-14 moderate, 15-21 severe. Her score isn't on Mom's screens."),
        scored.length
          ? h('ul.log-list', scored.map((e) => h('li.log-item',
            h('span.log-time', fmtDay(e.at)),
            h('span.log-what', h('strong', `${e.details.gad7.score}`), ` · ${gad7Range(e.details.gad7.score)}`,
              h('details.gad7-detail', h('summary', 'Her answers'),
                h('ul', GAD7_ITEMS.map((q, i) => h('li', `${q}: ${GAD7_CHOICES[e.details.gad7.answers[i]] ?? 'skipped'}`))))))))
          : h('p', 'No finished GAD-7 yet. It is offered once a week at the end of a check-in.')),
      h('div.card.panel', { dataset: { ac: 'ac-plum' } },
        h('h2', 'Sleep'),
        slept.length
          ? h('ul.log-list', slept.map((e) => h('li.log-item', h('span.log-time', fmtDay(e.at)), h('span.log-what', sleepPart(e.details)))))
          : h('p', 'No sleep answers yet. She enters hours slept on her first check-in of the day.')),
      toCare());
    return root;
  }

  // ---------------- Records (Dad's phone and Tony's sign-in only) ----------------
  const toRecords = () => btn('Back to Records', () => show('care-records'));

  function careRecords() {
    if (state.me.kind !== 'user') {
      return page(h('h1', 'Records'), h('p.lead', "Records open only on Dad's phone or Tony's sign-in, not on the tablet."), toCare());
    }
    return page(
      h('h1', 'Records'),
      h('p.lead', 'For Dad and Tony only. None of this shows on Mom\'s tablet.'),
      h('div.care-menu',
        menu('App log', 'Meds, check-ins, anxiety scale, sleep, lifelines', 'rec-log', 'ac-green'),
        menu('Medicines', 'Current and stopped', 'rec-meds', 'ac-green'),
        menu('Insurance', 'Card photos, front and back', 'rec-insurance', 'ac-slate'),
        menu('Medical history', 'The story so far, a timeline, and records', 'rec-history', 'ac-plum'),
        menu('Questions', 'Hers and yours: sort, answer, merge duplicates', 'rec-questions', 'ac-gold')),
      toCare());
  }

  async function recLog({ days = 30, type = '' } = {}) {
    const { items } = await api(`/api/log?days=${days}&removed=1`);
    const shown = items.filter((e) => !type || e.type === type || (type === 'scale' && e.type === 'checkin' && (e.details.gad7 || e.details.sleep || e.details.sleepHours != null)));
    const range = select('How far back', String(days), [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['366', 'A year']], 'rl-days');
    const kind = select('Show', type, [['', 'Everything'], ['med', 'Medicines'], ['checkin', 'Check-ins'], ['scale', 'Anxiety scale and sleep'], ['lifeline', 'Lifelines']], 'rl-type');
    const reload = () => show('rec-log', { days: Number(range.input.value), type: kind.input.value });
    range.input.addEventListener('change', reload);
    kind.input.addEventListener('change', reload);
    const root = page(h('h1', 'App log'), h('div.row.wrap-row', range.el, kind.el));
    let day = null; let list = null;
    for (const e of shown) {
      const k = dayKey(e.at);
      if (k !== day) { day = k; list = h('ul.log-list'); root.append(h('h2.log-day', fmtDay(e.at)), list); }
      const line = logLine(e);
      if (e.removedAt) line.classList.add('removed');
      list.append(line);
    }
    if (!shown.length) root.append(h('p', 'Nothing in this range.'));
    root.append(toRecords());
    return root;
  }

  async function recMeds() {
    const { items } = await api('/api/meds?all=1');
    const row = (m) => h('li.log-item', h('span.log-what',
      h('strong', `${m.name} ${m.dose}`.trim()),
      [m.purpose, m.schedule, m.prescriber].filter(Boolean).length ? ` · ${[m.purpose, m.schedule, m.prescriber].filter(Boolean).join(' · ')}` : '',
      m.supply && !m.shares_with ? h('span.muted', ` · ${supplyText(m.supply)}`) : null,
      m.lastTaken ? h('span.muted', ` · last taken ${fmtWhen(m.lastTaken)}`) : null));
    const current = items.filter((m) => m.active);
    const stopped = items.filter((m) => !m.active);
    return page(h('h1', 'Medicines'),
      h('div.card.panel', { dataset: { ac: 'ac-green' } }, h('h2', 'Current'), current.length ? h('ul.log-list', current.map(row)) : h('p', 'None.')),
      stopped.length ? h('div.card.panel', { dataset: { ac: 'ac-slate' } }, h('h2', 'Stopped'), h('ul.log-list', stopped.map(row))) : null,
      h('div.row.wrap-row', btn('Change medicines', () => show('care-meds')), toRecords()));
  }

  // Upload one or more files. Photos and PDFs only, up to 15 MB each.
  function uploader({ kind, entryId, labelField = true, done }) {
    const label = labelField ? field('Label', '', { id: `up-label-${kind}`, max: 120,
      picks: kind === 'insurance' ? ['Medicare (front)', 'Medicare (back)', 'Supplement plan (front)', 'Supplement plan (back)', 'Prescription card'] : ['Discharge papers', 'Lab results', 'Visit summary'] }) : null;
    const input = h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, id: `up-file-${kind}` });
    const status = h('p.muted.small');
    const err = errBox();
    const go = btn('Upload', async () => {
      if (!input.files.length) return fail(err, new Error('Choose a photo or PDF first.'));
      go.disabled = true;
      try {
        for (const [i, f] of [...input.files].entries()) {
          status.textContent = `Uploading ${i + 1} of ${input.files.length}…`;
          const q = new URLSearchParams({ kind, name: f.name, label: label?.input.value || '' });
          if (entryId) q.set('entryId', entryId);
          const res = await fetch(`/api/records/files?${q}`, { method: 'POST', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The upload failed.');
        }
        done();
      } catch (x) { go.disabled = false; status.textContent = ''; fail(err, x); }
    }, 'btn-primary');
    return h('div.card.panel.uploader', { dataset: { ac: 'ac-slate' } },
      h('h2', 'Add'), label?.el, h('div.field', h('label', { htmlFor: input.id }, 'Photo or PDF'), input), go, status, err,
      h('p.muted.small', 'Goes straight to the encrypted server. Up to 15 MB each.'));
  }

  function fileTile(f, back) {
    const url = `/api/records/files/${f.id}/raw`;
    const viewable = f.mime.startsWith('image/') && f.mime !== 'image/heic';
    return h('div.file-tile',
      viewable ? h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img.file-thumb', { src: url, alt: f.label || f.name })) : h('a.file-doc', { href: url, target: '_blank', rel: 'noopener' }, f.mime === 'application/pdf' ? 'PDF' : 'File'),
      h('p.file-label', f.label || f.name),
      h('p.muted.small', `${fmtWhen(f.createdAt)} · ${f.createdBy}`),
      h('div.row.wrap-row',
        h('a.btn.btn-quiet', { href: `${url}?download=1` }, 'Download'),
        btn('Remove', async () => { await api(`/api/records/files/${f.id}`, { method: 'DELETE' }); back(); }, 'btn-quiet')));
  }

  async function recInsurance() {
    const { items } = await api('/api/records/files?kind=insurance');
    return page(h('h1', 'Insurance'),
      items.length ? h('div.file-grid', items.map((f) => fileTile(f, () => show('rec-insurance')))) : h('p.lead', 'No cards yet. Add a photo of each side.'),
      uploader({ kind: 'insurance', done: () => show('rec-insurance') }),
      toRecords());
  }

  async function recHistory() {
    const [{ text }, { items }] = await Promise.all([api('/api/records/narrative'), api('/api/records/timeline')]);
    const story = field('The story so far', text, { id: 'rh-story', textarea: true, rows: 12, max: 100000, placeholder: 'What has happened since Memorial Day 2026, in your own words.' });
    const err = errBox();
    const saved = h('p.muted.small');
    return page(h('h1', 'Medical history'),
      h('div.card.panel', { dataset: { ac: 'ac-plum' } }, story.el, err,
        h('div.row.wrap-row', btn('Save the story', async () => {
          try { await api('/api/records/narrative', { method: 'PUT', body: { text: story.input.value } }); saved.textContent = 'Saved.'; } catch (x) { fail(err, x); }
        }, 'btn-primary'), saved)),
      h('h2', 'Timeline'),
      btn('Add an event', () => show('rec-entry', {}), 'btn-primary'),
      items.length ? h('ul.edit-list', items.map((e) => h('li.edit-row',
        h('button.edit-open', { type: 'button', onclick: () => show('rec-entry', { item: e }) },
          h('strong', `${fmtDate(e.day)} · ${e.title}`),
          h('span.muted', [e.body.slice(0, 120), e.files.length ? `${e.files.length} file${e.files.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')))))) : h('p.muted', 'No events yet.'),
      toRecords());
  }

  const fmtDate = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

  async function recEntry({ item: e }) {
    const day = field('Date', e?.day || toWall(new Date().toISOString()).slice(0, 10), { id: 're-day', type: 'date' });
    const title = field('What happened', e?.title, { id: 're-title', max: 200, picks: e ? [] : ['Doctor visit', 'ER visit', 'Hospital stay', 'Lab work', 'Medicine change'] });
    const body = field('Details', e?.body, { id: 're-body', textarea: true, rows: 8, max: 20000 });
    const err = errBox();
    const values = () => ({ day: day.input.value, title: title.input.value, body: body.input.value });
    const files = e ? (await api(`/api/records/files?entryId=${e.id}`)).items : [];
    return page(h('h1', e ? 'Change an event' : 'Add an event'),
      day.el, title.el, body.el, err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try {
            if (e) { await api(`/api/records/timeline/${e.id}`, { method: 'PUT', body: values() }); show('rec-history'); }
            else { const r = await api('/api/records/timeline', { method: 'POST', body: values() }); show('rec-entry', { item: r.item }); }
          } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Cancel', () => show('rec-history')),
        e ? btn('Remove', async () => { try { await api(`/api/records/timeline/${e.id}`, { method: 'DELETE' }); show('rec-history'); } catch (x) { fail(err, x); } }) : null),
      e ? h('div', h('h2', 'Records for this event'),
        files.length ? h('div.file-grid', files.map((f) => fileTile(f, () => show('rec-entry', { item: e })))) : h('p.muted', 'None yet.'),
        uploader({ kind: 'record', entryId: e.id, done: () => show('rec-entry', { item: e }) }))
        : h('p.muted.small', 'Save first, then you can attach photos or PDFs.'),
    );
  }

  const TAG_LABELS = [['', 'Not sorted yet'], ['doctor', 'For her doctor'], ['family', 'For us']];

  async function recQuestions() {
    const { items } = await api('/api/records/questions');
    const add = field('Add a question', '', { id: 'rq-add', textarea: true, rows: 2, max: 2000 });
    const addTag = select('For', 'doctor', TAG_LABELS.slice(1), 'rq-add-tag');
    const err = errBox();
    return page(h('h1', 'Questions'),
      h('p.lead', 'Mom\'s questions and yours. Merge a repeat into the one you keep. Answers show to Mom only if you tick "Show Mom".'),
      items.length ? h('div.q-list', items.map((q) => questionCard(q, items))) : h('p', 'No questions yet.'),
      h('div.card.panel', { dataset: { ac: 'ac-gold' } }, add.el, addTag.el, err,
        btn('Add', async () => {
          try { await api('/api/records/questions', { method: 'POST', body: { text: add.input.value, tag: addTag.input.value } }); show('rec-questions'); } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        h('p.muted.small', 'Questions you add here stay off Mom\'s list.')),
      toRecords());
  }

  function questionCard(q, all) {
    const tag = select('For', q.tag, TAG_LABELS, `rq-tag-${q.id}`);
    const answer = field('Answer', q.answer, { id: `rq-ans-${q.id}`, textarea: true, rows: 2, max: 4000 });
    const showMom = h('input', { type: 'checkbox', id: `rq-show-${q.id}`, checked: q.showAnswer, disabled: !q.fromMom });
    const merge = select('Same as another question?', '', [['', 'No'], ...all.filter((x) => x.id !== q.id).map((x) => [String(x.id), x.text.slice(0, 70)])], `rq-merge-${q.id}`);
    const err = errBox();
    const saved = h('span.muted.small');
    return h('div.card.panel.q-card', { dataset: { ac: q.tag === 'doctor' ? 'ac-green' : q.tag === 'family' ? 'ac-plum' : 'ac-slate' } },
      h('p.q-text', q.text),
      h('p.muted.small', [
        q.fromMom ? 'From Mom' : 'Added by a caregiver',
        q.timesAsked > 1 ? `asked ${q.timesAsked} times, first ${fmtWhen(q.firstAsked)}` : fmtWhen(q.createdAt),
        q.askedAt ? 'marked asked' : null,
      ].filter(Boolean).join(' · ')),
      q.duplicates.length ? h('details', h('summary', `Merged repeats (${q.duplicates.length})`),
        h('ul', q.duplicates.map((d) => h('li', `“${d.text}” · ${fmtWhen(d.createdAt)} `,
          btn('Split out', async () => { await api(`/api/records/questions/${d.id}/unmerge`, { method: 'POST', body: {} }); show('rec-questions'); }, 'btn-quiet'))))) : null,
      tag.el, answer.el,
      q.fromMom ? h('label.check-line', showMom, ' Show Mom this answer under her question') : null,
      merge.el, err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try {
            if (merge.input.value) {
              await api(`/api/records/questions/${q.id}/merge`, { method: 'POST', body: { into: Number(merge.input.value) } });
            } else {
              await api(`/api/records/questions/${q.id}`, { method: 'PUT', body: { tag: tag.input.value, answer: answer.input.value, showAnswer: showMom.checked } });
            }
            show('rec-questions');
          } catch (x) { fail(err, x); }
        }, 'btn-primary'), saved));
  }

  // ---------------- phone numbers ----------------
  const ROLES = [['doctor', 'Her doctor'], ['pharmacy', 'Pharmacy'], ['family', 'Family'], ['other', 'Other']];
  const careContacts = () => listScreen({
    title: 'Phone numbers', lead: 'Shown on the Panic screen. Her doctor\'s number also shows on the "call your doctor" steps.',
    path: '/api/contacts', editScreen: 'care-contact', addLabel: 'Add a number', hideLabel: '',
    describe: (c) => `${ROLES.find(([v]) => v === c.role)?.[1] || ''} · ${c.phone}`,
  });

  function careContact({ item: c }) {
    const name = field('Name', c?.name, { id: 'ct-name', max: 80, placeholder: 'For example, Dr. Lee, or Dad (cell)' });
    const role = select('Who this is', c?.role || 'doctor', ROLES, 'ct-role');
    const phone = field('Phone number', c?.phone, { id: 'ct-phone', max: 40, type: 'tel' });
    const note = field('Note (optional)', c?.note, { id: 'ct-note', picks: ['Primary care', 'Stomach doctor', 'Pharmacy', 'After hours: press 2'] });
    const err = errBox();
    const body = () => ({ name: name.input.value, role: role.input.value, phone: phone.input.value, note: note.input.value });
    return page(
      h('h1', c ? 'Change a number' : 'Add a number'),
      name.el, role.el, phone.el, note.el, err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try {
            if (c) await api(`/api/contacts/${c.id}`, { method: 'PUT', body: body() });
            else await api('/api/contacts', { method: 'POST', body: body() });
            show('care-contacts');
          } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Cancel', () => show('care-contacts')),
        c ? btn('Remove', async () => { try { await api(`/api/contacts/${c.id}`, { method: 'DELETE' }); show('care-contacts'); } catch (x) { fail(err, x); } }) : null),
    );
  }

  // ---------------- check-in choices ----------------
  async function careChoices() {
    const c = await api('/api/checkin/choices');
    const body = field('"What are you noticing?" (one per line)', c.body.join('\n'), { id: 'ch-body', textarea: true, rows: 7, max: 2000 });
    const triggers = field('"Anything set it off?" (one per line)', c.triggers.join('\n'), { id: 'ch-trig', textarea: true, rows: 6, max: 2000 });
    const tried = field('"Have you tried anything yet?" (one per line)', c.tried.join('\n'), { id: 'ch-tried', textarea: true, rows: 5, max: 2000 });
    const err = errBox();
    const lines = (x) => x.input.value.split('\n');
    return page(
      h('h1', 'Check-in choices'),
      h('p.lead', 'The answers Mom can tap on each check-in question.'),
      body.el, triggers.el, tried.el,
      h('div.card.panel', { dataset: { ac: 'help' } },
        h('h2', 'Red flags (always shown)'),
        h('p', 'These open the matching Panic step right away' + (c.redflagAlerts ? ', and send Tony a Telegram message.' : '.')),
        h('ul', c.redFlags.map((f) => h('li', `${f.label} → ${f.help}`)))),
      err,
      h('div.row.wrap-row',
        btn('Save', async () => {
          try { await api('/api/checkin/choices', { method: 'PUT', body: { body: lines(body), triggers: lines(triggers), tried: lines(tried) } }); show('carehome'); } catch (x) { fail(err, x); }
        }, 'btn-primary'),
        btn('Cancel', () => show('carehome'))),
    );
  }

  return {
    carehome, 'care-log': careLog, 'care-log-entry': careLogEntry,
    'care-meds': careMeds, 'care-pill-times': carePillTimes, 'care-med': careMed, 'care-med-dose': careMedDose,
    'care-lifelines': careLifelines, 'care-lifeline': careLifeline,
    'care-contacts': careContacts, 'care-contact': careContact,
    'care-choices': careChoices,
    'care-records': careRecords, 'rec-log': recLog, 'rec-meds': recMeds, 'rec-insurance': recInsurance,
    'rec-history': recHistory, 'rec-entry': recEntry, 'rec-questions': recQuestions,
    'care-todos': careTodos, 'care-todo': careTodo, 'care-scale': careScale,
  };
}
