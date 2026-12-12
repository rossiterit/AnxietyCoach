// Caregiver screens: Dad's phone home, and editing for meds, lifelines, phone numbers, check-in
// choices, and log corrections. Large, forgiving forms: one item per screen, a clear Save and Cancel.
import { api, fmtTime, fmtDay, fmtWhen, toWall, fromWall, dayKey, hoursText, h } from './lib.js';
import { describeEntry, gad7Range, GAD7_ITEMS, GAD7_CHOICES, SLEEP_LABELS } from './mom.js';

export function careScreens(ctx) {
  const { show, state } = ctx;
  const page = (...kids) => h('section.wrap.page.care', ...kids);
  const btn = (label, onclick, cls = 'btn-secondary') => h(`button.btn.${cls}`, { type: 'button', onclick }, label);
  const toCare = () => btn('Back to caregiver home', () => show('carehome'));
  const errBox = () => h('p.note.warn.hidden', { role: 'alert' });
  const fail = (box, err) => { box.textContent = err.message; box.classList.remove('hidden'); };

  function field(label, value = '', { id, textarea = false, rows = 3, max = 200, type, placeholder } = {}) {
    const input = textarea
      ? h('textarea', { id, rows, maxLength: max, value, placeholder })
      : h('input', { id, value, maxLength: max, type: type || 'text', placeholder });
    return { el: h('div.field', h('label', { htmlFor: id }, label), input), input };
  }

  function select(label, value, options, id) {
    const s = h('select', { id }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    return { el: h('div.field', h('label', { htmlFor: id }, label), s), input: s };
  }

  // ---------------- caregiver home ----------------
  async function carehome() {
    const today = h('ul.log-list', h('li.muted', 'Loading…'));
    const low = h('div.card.panel.hidden', { dataset: { ac: 'ac-gold' } });
    const root = page(
      h('div.tag', `Signed in: ${state.me.name}`),
      h('h1', state.me.kind === 'user' ? `Hello, ${state.me.name.split(' ')[0]}` : 'Caregiver'),
      low,
      h('div.card.panel', { dataset: { ac: 'ac-green' } },
        h('h2', "Today's log"), today,
        btn('See the full log', () => show('care-log'))),
      h('div.care-menu',
        menu('To-do list', 'Appointments to make, calls to return', 'care-todos', 'ac-gold'),
        menu('Anxiety scale and sleep', 'Her weekly GAD-7 scores and nightly sleep', 'care-scale', 'ac-slate'),
        menu('Medicines', 'Add, change, or stop a medicine', 'care-meds', 'ac-green'),
        menu('Lifelines', 'Breathing, Balance steps, and others', 'care-lifelines', 'ac-plum'),
        menu('Phone numbers', 'Her doctor, pharmacy, family (for Get help)', 'care-contacts', 'help'),
        menu('Check-in choices', 'The answers she can tap', 'care-choices', 'ac-slate'),
        menu("Mom's notes and questions", 'Her questions for the doctor', 'notes', 'ac-gold'),
        menu('Settings and history', 'Welcome message, change history', 'caregiver', 'ac-clay')),
      h('div.row.wrap-row',
        btn("See Mom's screens", () => { state.viewAsMom = true; show('home'); }),
        state.me.kind === 'device' ? btn('Done', ctx.leaveCaregiverHome, 'btn-primary') : null),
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
        early ? h('strong.early', ` · Early: ${earlyText(early)}`) : null));
  }

  function earlyText(early) {
    const parts = [];
    if (early.hours) parts.push(`plan says ${hoursText(early.hours.minHours)} apart, last was ${fmtTime(early.hours.last)}`);
    if (early.day) parts.push(`number ${early.day.count + 1} today, plan says at most ${early.day.maxPerDay}`);
    return parts.join('; ');
  }

  const FLAG_LABELS = { chest_pain: 'chest pain', breathing: 'trouble breathing', confused: 'confused', fall: 'a fall', self_harm: 'thoughts of harming herself' };
  const flagLabel = (k) => FLAG_LABELS[k] || k;

  // ---------------- log corrections ----------------
  async function careLog() {
    const root = page(h('h1', 'Log'), h('p.muted', 'Loading…'));
    const { items } = await api('/api/log?days=30&removed=1');
    root.replaceChildren(h('h1', 'Log'), h('p.lead', 'The last 30 days. Tap an entry to fix its time or remove it.'));
    let day = null; let list = null;
    for (const e of items) {
      const k = dayKey(e.at);
      if (k !== day) { day = k; list = h('ul.log-list.care-log'); root.append(h('h2.log-day', fmtDay(e.at)), list); }
      const line = logLine(e);
      if (e.removedAt) line.classList.add('removed');
      line.append(h('span.log-by', `noted by ${e.enteredBy}`));
      list.append(h('li.log-row', h('button.log-open', { type: 'button', onclick: () => show('care-log-entry', { entry: e }) }, line)));
    }
    if (!items.length) root.append(h('p.lead', 'Nothing in the last 30 days.'));
    root.append(toCare());
    return root;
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
  async function listScreen({ title, lead, path, editScreen, addLabel, describe, hideLabel }) {
    const root = page(h('h1', title), h('p.muted', 'Loading…'));
    const { items } = await api(`${path}${path === '/api/contacts' ? '' : '?all=1'}`);
    const active = items.filter((i) => i.active !== false && i.active !== 0);
    const move = async (i, dir) => {
      const ids = active.map((x) => x.id);
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await api(`${path}/order`, { method: 'PUT', body: { ids } });
      show(ctx.state.current);
    };
    root.replaceChildren(h('h1', title), lead ? h('p.lead', lead) : null,
      btn(addLabel, () => show(editScreen, {}), 'btn-primary'),
      h('ul.edit-list', items.map((it) => {
        const isActive = it.active !== false && it.active !== 0;
        const i = active.indexOf(it);
        return h(`li.edit-row${isActive ? '' : '.inactive'}`,
          h('button.edit-open', { type: 'button', onclick: () => show(editScreen, { item: it }) },
            h('strong', it.name || it.title), h('span.muted', describe(it)), isActive ? null : h('span.tag', hideLabel)),
          isActive ? h('span.order',
            h('button.btn.btn-quiet', { type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '▲'),
            h('button.btn.btn-quiet', { type: 'button', 'aria-label': 'Move down', disabled: i === active.length - 1, onclick: () => move(i, 1) }, '▼')) : null);
      })),
      items.length ? null : h('p.muted', 'Nothing here yet.'),
      toCare());
    return root;
  }

  // ---------------- medicines ----------------
  const careMeds = () => listScreen({
    title: 'Medicines', lead: 'Mom sees these, in this order, under "Take my meds".',
    path: '/api/meds', editScreen: 'care-med', addLabel: 'Add a medicine', hideLabel: 'Stopped',
    describe: (m) => [m.dose, m.schedule, m.supply && !m.shares_with ? supplyText(m.supply) : null].filter(Boolean).join(' · ')
      + (m.lastTaken ? ` · last taken ${fmtWhen(m.lastTaken)}` : ''),
  });

  async function careMed({ item: m, draft }) {
    // Draft values (coming back from the dose check) win over the saved medicine.
    const val = (k, col) => (draft ? draft[k] : m?.[col]) ?? '';
    const { items: all } = await api('/api/meds?all=1');
    const fresh = m ? all.find((x) => x.id === m.id) || m : null;
    const mains = all.filter((x) => !x.shares_with && x.id !== m?.id && x.active);
    const isMain = m && all.some((x) => x.shares_with === m.id);
    const f = {
      name: field('Name', val('name', 'name'), { id: 'med-name', max: 120 }),
      dose: field('Dose', val('dose', 'dose'), { id: 'med-dose', max: 120, placeholder: 'For example, 50 mg, 1 tablet' }),
      purpose: field('What it is for', val('purpose', 'purpose'), { id: 'med-purpose' }),
      schedule: field('When to take it', val('schedule', 'schedule'), { id: 'med-schedule', placeholder: 'For example, Morning, with food' }),
      prescriber: field('Prescribed by', val('prescriber', 'prescriber'), { id: 'med-prescriber', max: 120 }),
    };
    const shared = String(val('sharesWith', 'shares_with') || '');
    const sharesWith = select('Bottle', shared,
      [['', 'Its own bottle'], ...mains.map((x) => [String(x.id), `Same bottle as ${x.name} ${x.dose}`.trim()])], 'med-shares');
    if (isMain) sharesWith.input.disabled = true;
    const perDose = field('Each dose uses', String(val('perDose', 'per_dose') || 1), { id: 'med-per-dose', type: 'number', max: 6 });
    const counted = draft ? !!draft.trackSupply : m ? !!m.track_supply : true;
    const track = select('Count this medicine?', counted ? '1' : '0',
      [['1', 'Yes, count it'], ['0', "Don't count (a spray, an oil)"]], 'med-track');
    const unit = field('Counted in', val('unit', 'unit') || 'tablets', { id: 'med-unit', max: 20, placeholder: 'tablets, packets, softgels' });
    const countNow = m ? null : field('How many are left now', val('countNow', ''), { id: 'med-count-now', type: 'number', max: 8 });
    const warnAt = field('Warn me when down to', String(val('warnAt', 'warn_at') ?? ''), { id: 'med-warn', type: 'number', max: 8, placeholder: "Empty: a week's worth" });
    const maxPerDay = field('At most this many times a day (optional)', String(val('maxPerDay', 'max_per_day') ?? ''), { id: 'med-max-day', type: 'number', max: 2 });
    const minHours = field('At least this many hours apart (optional)', String(val('minHours', 'min_hours') ?? ''), { id: 'med-min-hours', type: 'number', max: 4 });
    for (const x of [perDose, countNow, warnAt, maxPerDay, minHours]) if (x) x.input.step = 'any';

    const ownBottle = h('div.own-bottle', track.el, unit.el, countNow?.el, warnAt.el,
      h('h3', 'Plan for how often'),
      h('p.muted.small', 'If Mom picks it sooner, she sees a plain note with these numbers ("Dad\'s plan says…") and can still note it. It shows as "Early" in the log.'),
      maxPerDay.el, minHours.el);
    const sharedNote = h('p.muted.small', 'The count, warning, and plan come from the medicine it shares a bottle with. Each dose still takes "Each dose uses" from that bottle.');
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
      unit: unit.input.value, warnAt: warnAt.input.value, maxPerDay: maxPerDay.input.value, minHours: minHours.input.value,
      ...(countNow ? { countNow: countNow.input.value } : {}),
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
      h('h2', 'Supply and plan'),
      fresh?.supply && !fresh.shares_with ? supplyPanel(fresh) : null,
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
    const recount = field('Counted by hand: how many left', '', { id: 'sup-set', type: 'number', max: 8 });
    const send = (kind, input) => async () => {
      try {
        await api(`/api/meds/${m.id}/supply`, { method: 'POST', body: { kind, amount: input.value } });
        show('care-med', { item: m });
      } catch (x) { fail(err, x); }
    };
    return h(`div.card.panel.supply${s.low ? '.supply-low' : ''}`, { dataset: { ac: s.low ? 'ac-gold' : 'ac-green' } },
      h('p.supply-count', s.count == null ? 'Not counted yet' : `${s.count} ${s.unit} left`),
      h('p.muted', [
        s.daysLeft != null ? `About ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left.` : null,
        `Warns at ${s.warnAt}.`,
        s.countedAt ? `Last counted ${fmtWhen(s.countedAt)}.` : null,
      ].filter(Boolean).join(' ')),
      h('div.supply-actions',
        h('div', refill.el, btn('Add a refill', send('add', refill.input))),
        h('div', recount.el, btn(s.count == null ? 'Save the count' : 'Correct the count', send('set', recount.input)))),
      err,
      h('p.muted.small', 'Refills and counts are kept in the change history and can be undone there.'));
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
    const title = field('What needs doing', t?.title, { id: 'td-title', max: 200 });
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
    const slept = checkins.filter((e) => e.details.sleep && SLEEP_LABELS[e.details.sleep]).slice(0, 14);
    root.replaceChildren(
      h('h1', 'Anxiety scale and sleep'),
      h('div.card.panel', { dataset: { ac: 'ac-slate' } },
        h('h2', 'GAD-7 (weekly)'),
        h('p.muted.small', 'Total 0 to 21. Standard ranges: 0-4 minimal, 5-9 mild, 10-14 moderate, 15-21 severe. Mom does not see her score.'),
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
          ? h('ul.log-list', slept.map((e) => h('li.log-item', h('span.log-time', fmtDay(e.at)), h('span.log-what', SLEEP_LABELS[e.details.sleep]))))
          : h('p', 'No sleep answers yet. She is asked on her first check-in of the day.')),
      toCare());
    return root;
  }

  // ---------------- phone numbers ----------------
  const ROLES = [['doctor', 'Her doctor'], ['pharmacy', 'Pharmacy'], ['family', 'Family'], ['other', 'Other']];
  const careContacts = () => listScreen({
    title: 'Phone numbers', lead: 'Shown on the Get help screen. Her doctor\'s number also shows on the "call your doctor" steps.',
    path: '/api/contacts', editScreen: 'care-contact', addLabel: 'Add a number', hideLabel: '',
    describe: (c) => `${ROLES.find(([v]) => v === c.role)?.[1] || ''} · ${c.phone}`,
  });

  function careContact({ item: c }) {
    const name = field('Name', c?.name, { id: 'ct-name', max: 80, placeholder: 'For example, Dr. Lee, or Dad (cell)' });
    const role = select('Who this is', c?.role || 'doctor', ROLES, 'ct-role');
    const phone = field('Phone number', c?.phone, { id: 'ct-phone', max: 40, type: 'tel' });
    const note = field('Note (optional)', c?.note, { id: 'ct-note', placeholder: 'For example, after hours: press 2' });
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
        h('p', 'These open the matching Get help step right away' + (c.redflagAlerts ? ', and send Tony a Telegram message.' : '.')),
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
    'care-meds': careMeds, 'care-med': careMed, 'care-med-dose': careMedDose,
    'care-lifelines': careLifelines, 'care-lifeline': careLifeline,
    'care-contacts': careContacts, 'care-contact': careContact,
    'care-choices': careChoices,
    'care-todos': careTodos, 'care-todo': careTodo, 'care-scale': careScale,
  };
}
