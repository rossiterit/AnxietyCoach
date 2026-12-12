// Caregiver screens: Dad's phone home, and editing for meds, lifelines, phone numbers, check-in
// choices, and log corrections. Large, forgiving forms: one item per screen, a clear Save and Cancel.
import { api, fmtTime, fmtDay, fmtWhen, toWall, fromWall, dayKey, h } from './lib.js';
import { describeEntry } from './mom.js';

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
    const root = page(
      h('div.tag', `Signed in: ${state.me.name}`),
      h('h1', state.me.kind === 'user' ? `Hello, ${state.me.name.split(' ')[0]}` : 'Caregiver'),
      h('div.card.panel', { dataset: { ac: 'ac-green' } },
        h('h2', "Today's log"), today,
        btn('See the full log', () => show('care-log'))),
      h('div.care-menu',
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
    return root;
  }

  function menu(title, sub, go, ac) {
    return h('button.choice.menu', { type: 'button', dataset: { ac }, onclick: () => show(go) },
      h('span.choice-title', title), h('span.choice-sub', sub));
  }

  function logLine(e) {
    const flag = e.type === 'checkin' && e.details.redFlags?.length;
    return h(`li.log-item.log-${e.type}${flag ? '.log-flag' : ''}`,
      h('span.log-time', fmtTime(e.at)),
      h('span.log-what', describeEntry(e), flag ? h('strong.flag', ` · Red flag: ${e.details.redFlags.map(flagLabel).join(', ')}`) : null));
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
    describe: (m) => [m.dose, m.schedule].filter(Boolean).join(' · ') + (m.lastTaken ? ` · last taken ${fmtWhen(m.lastTaken)}` : ''),
  });

  function careMed({ item: m, draft }) {
    const v = draft || m || {};
    const f = {
      name: field('Name', v.name, { id: 'med-name', max: 120 }),
      dose: field('Dose', v.dose, { id: 'med-dose', max: 120, placeholder: 'For example, 50 mg, 1 tablet' }),
      purpose: field('What it is for', v.purpose, { id: 'med-purpose' }),
      schedule: field('When to take it', v.schedule, { id: 'med-schedule', placeholder: 'For example, Morning, with food' }),
      prescriber: field('Prescribed by', v.prescriber, { id: 'med-prescriber', max: 120 }),
    };
    const err = errBox();
    const values = () => Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.input.value]));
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
      Object.values(f).map((x) => x.el), err,
      h('div.row.wrap-row', btn('Save', save, 'btn-primary'), btn('Cancel', () => show('care-meds')),
        m ? btn(m.active ? 'Stop this medicine' : 'Start it again', async () => {
          try { await api(`/api/meds/${m.id}/${m.active ? 'stop' : 'restart'}`, { method: 'POST', body: {} }); show('care-meds'); } catch (x) { fail(err, x); }
        }) : null),
      m && m.active ? h('p.muted.small', 'Stopping takes it off Mom\'s list but keeps its history in the log.') : null,
    );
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
  };
}
