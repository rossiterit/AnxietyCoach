// Mom's screens: meds, the check-in, lifelines, her notes and questions, her log, and Get help.
// Tone: the app offers, she chooses. Skip and back are always there. No scores, no nagging.
import { api, tap, undoBatch, undoEntry, newId, fmtTime, fmtDay, fmtWhen, dayKey, hoursText, toWall, h, Offline } from './lib.js';

const UNDO_MS = 2 * 60_000;

export function momScreens(ctx) {
  const { show } = ctx;

  async function load(path, fallback) {
    try { return await api(path); } catch (err) {
      if (err instanceof Offline) return fallback;
      throw err;
    }
  }

  const page = (...kids) => h('section.wrap.page', ...kids);
  const backHome = (label = 'Back to home') => h('button.btn.btn-primary.back', { type: 'button', onclick: () => show('home') }, label);
  const loading = () => h('p.lead.muted', 'One moment…');

  function noted({ title, lines = [], onUndo, extra = [] }) {
    const undo = onUndo && h('button.btn.btn-secondary', {
      type: 'button',
      onclick: async () => {
        undo.disabled = true;
        try {
          await onUndo();
          show('undone');
        } catch (err) {
          undo.replaceWith(h('p.note.warn', err.message));
        }
      },
    }, 'Undo');
    if (undo) setTimeout(() => undo.isConnected && undo.remove(), UNDO_MS);
    return page(
      h('h1', title),
      ...lines.map((l) => h('p.lead', l)),
      h('div.row.wrap-row', undo, ...extra, backHome()),
    );
  }

  // ---------------- today's pills (the checklist) ----------------
  const justTaken = new Map(); // `${dayStart}:${medId}:${slot}` -> time, so an offline tap still shows as done

  function hourOfPillDay(ms = Date.now()) {
    const [hh, mm] = toWall(new Date(ms).toISOString()).slice(11).split(':').map(Number);
    const h0 = hh + mm / 60;
    return h0 < 3 ? h0 + 24 : h0;
  }
  const inWindow = (w, ms) => !w || (hourOfPillDay(ms) >= w[0] && hourOfPillDay(ms) < w[1]);
  const hourLabel = (x) => { const hr = x % 24; return `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`; };
  const windowText = (w) => `${hourLabel(w[0])} to ${hourLabel(w[1])}`;

  // Which of today's doses fill which time (a dose noted from the full list fills the first open time).
  function filledSlots(m) {
    const out = {};
    const untagged = m.takenToday.filter((t) => !t.slot);
    for (const slot of m.slots.filter((x) => x !== 'prn')) {
      const hit = m.takenToday.find((t) => t.slot === slot) || untagged.shift();
      if (hit) out[slot] = hit.at;
    }
    return out;
  }

  async function meds({ noted } = {}) {
    const root = page(h('h1', "Today's pills"), loading());
    const data = await load('/api/meds/today', null);
    if (!data) { root.replaceChildren(h('h1', "Today's pills"), h('p.lead', "Your medicines couldn't load right now."), backHome()); return root; }
    const { items, windows, dayStart } = data;
    root.replaceChildren(h('h1', "Today's pills"));
    if (!items.length) {
      root.append(h('p.lead', 'Your medicines will show here once Dad adds them.'), backHome());
      return root;
    }
    if (noted) {
      const bar = h('div.card.panel.noted-bar', { dataset: { ac: 'ac-green' } },
        h('span', `Noted ${noted.name} at ${fmtTime(noted.at)}.`),
        h('button.btn.btn-secondary.small', { type: 'button', onclick: async () => {
          try { await undoBatch(noted.batchId); justTaken.delete(noted.key); show('meds'); } catch (err) { bar.append(h('p.note.warn', err.message)); }
        } }, 'Undo'));
      setTimeout(() => bar.isConnected && bar.remove(), UNDO_MS);
      root.append(bar);
    }
    const order = ['morning', 'evening', 'bedtime'].sort((a, b) => Number(inWindow(windows[b])) - Number(inWindow(windows[a])));
    for (const slot of order) {
      const list = items.filter((m) => m.slots.includes(slot));
      if (!list.length) continue;
      const now = inWindow(windows[slot]);
      root.append(h(`div.card.panel.pill-section${now ? '.pill-now' : ''}`, { dataset: { ac: now ? 'ac-green' : 'ac-slate' } },
        h('h2', `${SLOT_LABELS[slot]}`, h('span.muted.pill-window', ` · ${windowText(windows[slot])}`)),
        h('div.pill-list', list.map((m) => {
          const key = `${dayStart}:${m.id}:${slot}`;
          const at = filledSlots(m)[slot] || justTaken.get(key);
          return pillRow(m, at ? `Taken ${fmtTime(at)}` : m.purpose, !!at, () => pillTap(m, slot, windows, key));
        }))));
    }
    const prn = items.filter((m) => m.slots.includes('prn'));
    if (prn.length) {
      root.append(h('div.card.panel.pill-section', { dataset: { ac: 'ac-plum' } },
        h('h2', 'As needed'),
        h('div.pill-list', prn.map((m) => {
          const notes = planNotes(m);
          const next = notes.length ? notes[0].replace(/^Last taken [^.]*\. /, '') : null;
          return pillRow(m, next || (m.lastTaken ? `Last taken ${fmtWhen(m.lastTaken)}` : m.purpose), false, () => pillTap(m, null, windows));
        }))));
    }
    const other = items.filter((m) => !m.slots.length);
    if (other.length) {
      root.append(h('div.card.panel.pill-section', { dataset: { ac: 'ac-slate' } },
        h('h2', 'Other medicines'),
        h('div.pill-list', other.map((m) => pillRow(m, m.lastTaken ? `Last taken ${fmtWhen(m.lastTaken)}` : m.purpose, false, () => pillTap(m, null, windows))))));
    }
    root.append(h('div.row.wrap-row',
      h('button.btn.btn-secondary', { type: 'button', onclick: () => show('meds-all') }, 'See all my medicines'),
      backHome()));
    return root;
  }

  function pillRow(m, sub, taken, onTap) {
    const b = h('button.card.med.pill-row', { type: 'button', 'aria-pressed': String(taken), disabled: taken, dataset: { ac: 'ac-green' } },
      h('span.check', { 'aria-hidden': 'true' }),
      h('span.med-body',
        h('span.med-name', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
        sub ? h(taken ? 'span.med-last' : 'span.med-line', sub) : null));
    if (!taken) b.addEventListener('click', onTap);
    // A ? beside each pill opens just that medicine in the guide (a sibling, since buttons can't nest).
    const q = h('button.pill-q', { type: 'button', 'aria-label': `What ${m.name} is for` }, '?');
    q.addEventListener('click', () => show('guide', { from: 'meds', params: {}, only: m.id }));
    return h('div.pill-wrap', b, q);
  }

  function pillNotes(m, slot, windows) {
    const notes = [];
    if (slot && !inWindow(windows[slot])) notes.push(`This is your ${SLOT_LABELS[slot].toLowerCase()} pill. Its usual time is ${windowText(windows[slot])}.`);
    return [...notes, ...planNotes(m)];
  }

  async function logPill(m, slot, key) {
    const batchId = newId('b');
    await tap('/api/log/meds', { batchId, medIds: [m.id], ...(slot ? { slot } : {}) });
    const at = new Date().toISOString();
    if (key) justTaken.set(key, at);
    show('meds', { noted: { batchId, name: m.name, at, key } });
  }

  async function pillTap(m, slot, windows, key) {
    const notes = pillNotes(m, slot, windows);
    if (notes.length) return show('pill-check', { m, slot, notes, key });
    try { await logPill(m, slot, key); } catch (err) { show('meds'); }
  }

  function pillCheck({ m, slot, notes, key }) {
    const yes = h('button.btn.btn-primary.big', { type: 'button', onclick: async () => {
      yes.disabled = true;
      try { await logPill(m, slot, key); } catch (err) { yes.disabled = false; yes.after(h('p.note.warn', err.message)); }
    } }, 'Yes, note it now');
    return page(
      h('h1', 'Just so you know'),
      h('div.card.confirm-item', { dataset: { ac: 'ac-green' } },
        h('p.med-name', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
        notes.map((n) => h('p.plan-note', n))),
      h('div.row.wrap-row', yes, h('button.btn.btn-secondary', { type: 'button', onclick: () => show('meds') }, 'Not now')),
    );
  }

  // ---------------- the "?" medicine guide (read-only, never caregiver notes) ----------------
  async function guide({ from, params, only } = {}) {
    const root = page(h('h1', 'My medicines'), loading());
    const all = (await load('/api/meds', { items: [] })).items;
    const one = only != null ? all.filter((m) => m.id === only) : [];
    const items = one.length ? one : all;
    const data = await load('/api/meds/today', null);
    const windows = data?.windows || {};
    const back = h('button.btn.btn-primary.back', { type: 'button', onclick: () => show(from && from !== 'guide' ? from : 'home', params || {}) }, 'Back');
    root.replaceChildren(...[h('h1', one.length ? 'About this medicine' : 'My medicines'),
      one.length ? null : h('p.lead', 'What each one is for, and when you take it.')].filter(Boolean));
    if (!items.length) root.append(h('p.lead', 'Your medicines will show here once Dad adds them.'));
    root.append(h('div.guide-list', items.map((m) => {
      const when = (m.slots || []).map((sl) => (sl === 'prn' ? 'As needed' : `${SLOT_LABELS[sl]} (${windows[sl] ? windowText(windows[sl]) : ''})`));
      const plan = [];
      if (m.limits?.minHours) plan.push(`at least ${hoursText(m.limits.minHours)} apart`);
      if (m.limits?.maxPerDay) plan.push(`at most ${m.limits.maxPerDay === 1 ? 'once' : m.limits.maxPerDay === 2 ? 'twice' : `${m.limits.maxPerDay} times`} a day`);
      return h('div.card.panel.guide-item', { dataset: { ac: 'ac-green' } },
        h('p.med-name', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
        m.purpose ? h('p', h('strong', 'For: '), m.purpose) : null,
        h('p', h('strong', 'Dose: '), m.dose || 'as on the label'),
        // Skip the schedule text when it only repeats the times ("As needed", "At bedtime").
        when.length || m.schedule ? h('p', h('strong', 'When: '), [when.join(', '),
          (m.schedule && !(m.slots || []).some((sl) => m.schedule.toLowerCase().includes(SLOT_LABELS[sl].toLowerCase()))) ? m.schedule : ''].filter(Boolean).join(' · ')) : null,
        plan.length ? h('p', h('strong', "Our plan: "), plan.join(', ')) : null);
    })), one.length && all.length > 1
      ? h('div.row.wrap-row', back, h('button.btn.btn-secondary', { type: 'button', onclick: () => show('guide', { from, params }) }, 'See all my medicines'))
      : back);
    return root;
  }

  // ---------------- all medicines (pick several, confirm once) ----------------
  async function medsAll() {
    const root = page(h('h1', 'Your medicines'), loading());
    const { items } = await load('/api/meds', { items: [] });
    root.replaceChildren(h('h1', 'Your medicines'));
    if (!items.length) {
      root.append(h('p.lead', 'Your medicines will show here once Dad adds them.'), backHome());
      return root;
    }
    root.append(h('p.lead', "Tap the ones you're about to take."));
    const chosen = new Set();
    const go = h('button.btn.btn-primary.big', { type: 'button', disabled: true, onclick: () => show('meds-confirm', { meds: items.filter((m) => chosen.has(m.id)) }) }, "I'm taking these");
    const list = h('div.med-list', items.map((m) => {
      const card = h('button.card.med', { type: 'button', 'aria-pressed': 'false', dataset: { ac: 'ac-green' } },
        h('span.check', { 'aria-hidden': 'true' }),
        h('span.med-body',
          h('span.med-name', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
          m.purpose ? h('span.med-line', `For: ${m.purpose}`) : null,
          m.schedule ? h('span.med-line', `When: ${m.schedule}`) : null,
          m.prescriber ? h('span.med-line', `From: ${m.prescriber}`) : null,
          h('span.med-last', m.lastTaken ? `Last taken ${fmtWhen(m.lastTaken)}` : 'Not noted yet'),
        ));
      card.addEventListener('click', () => {
        if (chosen.has(m.id)) chosen.delete(m.id); else chosen.add(m.id);
        card.setAttribute('aria-pressed', String(chosen.has(m.id)));
        go.disabled = !chosen.size;
        go.textContent = chosen.size ? `I'm taking these (${chosen.size})` : "I'm taking these";
      });
      return card;
    }));
    root.append(list, h('div.sticky-go', go, h('button.btn.btn-secondary', { type: 'button', onclick: () => show('meds') }, "Back to today's pills")));
    return root;
  }

  // The plan Dad or Tony set (times a day, hours apart), as plain facts. Never blocks her.
  function planNotes(m, now = Date.now()) {
    const { maxPerDay, minHours } = m.limits || {};
    if (!maxPerDay && !minHours) return [];
    const times = (m.recentTaken || []).map((t) => Date.parse(t)).filter((t) => t <= now).sort((a, b) => b - a);
    const notes = [];
    if (minHours && times[0] && now - times[0] < minHours * 3_600_000) {
      const next = times[0] + minHours * 3_600_000;
      const when = dayKey(next) === dayKey(now) ? fmtTime(next) : `tomorrow at ${fmtTime(next)}`;
      notes.push(`Last taken ${fmtTime(times[0])}. Our plan says at least ${hoursText(minHours)} apart, so ${when}.`);
    }
    if (maxPerDay) {
      const today = times.filter((t) => dayKey(t) === dayKey(now)).length;
      if (today >= maxPerDay) {
        notes.push(`Taken ${today === 1 ? 'once' : today === 2 ? 'twice' : `${today} times`} today. Our plan says at most ${maxPerDay === 1 ? 'once' : maxPerDay === 2 ? 'twice' : `${maxPerDay} times`} a day.`);
      }
    }
    return notes;
  }

  function medsConfirm({ meds: chosen }) {
    const yes = h('button.btn.btn-primary.big', {
      type: 'button',
      onclick: async () => {
        yes.disabled = true;
        const batchId = newId('b');
        try {
          await tap('/api/log/meds', { batchId, medIds: chosen.map((m) => m.id) });
          show('meds-noted', { batchId, meds: chosen, at: new Date().toISOString() });
        } catch (err) {
          yes.disabled = false;
          yes.after(h('p.note.warn', err.message));
        }
      },
    }, 'Yes, note them');
    return page(
      h('h1', "You're about to take"),
      h('div.confirm-list', chosen.map((m) => h('div.card.confirm-item', { dataset: { ac: 'ac-green' } },
        h('p.med-name', m.name, m.dose ? h('span.med-dose', ` ${m.dose}`) : null),
        ...((notes) => [
          // The plan note already says when it was last taken; don't say it twice.
          notes.some((n) => n.startsWith('Last taken')) ? null
            : h('p.med-last', m.lastTaken ? `Last taken ${fmtWhen(m.lastTaken)}` : 'Not noted yet'),
          notes.map((n) => h('p.plan-note', n)),
        ])(planNotes(m)),
      ))),
      h('div.row.wrap-row', yes, h('button.btn.btn-secondary', { type: 'button', onclick: () => show('meds-all') }, 'Go back')),
    );
  }

  function medsNoted({ batchId, meds: taken, at }) {
    return noted({
      title: `Noted at ${fmtTime(at)}`,
      lines: [taken.map((m) => m.name).join(', ')],
      onUndo: () => undoBatch(batchId),
    });
  }

  // ---------------- check-in ----------------
  // Saved after every step, as one log entry, so even a partial check-in is kept.
  function checkinState() {
    return { clientId: newId('c'), level: null, body: [], triggers: [], triggerNote: '', tried: [], redFlags: [], sleep: null, gad7: null };
  }

  async function save(ci) {
    const { clientId, level, body, triggers, triggerNote, tried, redFlags, sleep, gad7 } = ci;
    if (level == null && !body.length && !triggers.length && !tried.length && !redFlags.length && !triggerNote && !sleep && !gad7) return;
    await tap('/api/log/checkin', { clientId, level, body, triggers, triggerNote, tried, redFlags, sleep, gad7, at: ci.at });
  }

  // After the 0 to 10 level: the sleep question once a day, then "What are you noticing?".
  async function afterLevel(ci) {
    const c = await choices();
    if (!c.sleepAskedToday && !ci.sleep) show('checkin-sleep', { ci });
    else show('checkin-body', { ci });
  }

  function checkinSleep({ ci }) {
    const go = async (key) => {
      ci.sleep = key;
      if (choicesCache) choicesCache.sleepAskedToday = true;
      await save(ci).catch(() => {});
      show('checkin-body', { ci });
    };
    return page(
      h('h1', 'About how much did you sleep last night?'),
      h('div.sleep-choices', SLEEP_CHOICES.map(([key, label]) =>
        h('button.btn.btn-secondary.big.sleep-btn', { type: 'button', onclick: () => go(key) }, label))),
      h('div.row.wrap-row.step-buttons',
        h('button.btn.btn-secondary', { type: 'button', onclick: () => go('skipped') }, 'Skip'),
        h('button.btn.btn-secondary', { type: 'button', onclick: async () => { await save(ci).catch(() => {}); show('home'); } }, 'Done for now')),
    );
  }

  // ---------------- GAD-7 (weekly, optional; standard wording, word for word) ----------------
  function gad7({ ci, i = 0 }) {
    ci.gad7 ||= { answers: Array(7).fill(null), difficulty: null };
    const g = ci.gad7;
    const finish = async () => { await save(ci).catch(() => {}); show('gad7-done', { ci }); };
    if (i === 7) {
      // The scale's last question is only asked if any problem was checked.
      if (!g.answers.some((a) => a > 0)) return gad7Done({ ci });
      return page(
        h('p.muted', 'Last question'),
        h('h1.gad7-q', GAD7_DIFFICULTY),
        h('div.gad7-choices', GAD7_DIFFICULTY_CHOICES.map((label, v) => h('button.btn.btn-secondary.big.gad7-btn', {
          type: 'button', 'aria-pressed': String(g.difficulty === v),
          onclick: async () => { g.difficulty = v; await finish(); },
        }, label))),
        h('div.row.wrap-row.step-buttons', h('button.btn.btn-secondary', { type: 'button', onclick: finish }, 'Skip')),
      );
    }
    const next = async () => { await save(ci).catch(() => {}); show('gad7', { ci, i: i + 1 }); };
    return page(
      h('p.muted', `${GAD7_INTRO} (${i + 1} of 7)`),
      h('h1.gad7-q', GAD7_ITEMS[i]),
      h('div.gad7-choices', GAD7_CHOICES.map((label, v) => h('button.btn.btn-secondary.big.gad7-btn', {
        type: 'button', 'aria-pressed': String(g.answers[i] === v),
        onclick: async () => { g.answers[i] = v; await next(); },
      }, label))),
      h('div.row.wrap-row.step-buttons',
        h('button.btn.btn-secondary', { type: 'button', onclick: next }, 'Skip this one'),
        h('button.btn.btn-secondary', { type: 'button', onclick: finish }, 'Stop here')),
    );
  }

  function gad7Done({ ci }) {
    save(ci).catch(() => {});
    return page(h('h1', "Thank you, that's saved."), h('p.lead', 'You can go back to whatever you like now.'), backHome());
  }

  function stepButtons(ci, next, { skipLabel = 'Skip', showNext = true } = {}) {
    return h('div.row.wrap-row.step-buttons',
      showNext ? h('button.btn.btn-primary.big', { type: 'button', onclick: async () => { await save(ci).catch(() => {}); next(); } }, 'Next') : null,
      h('button.btn.btn-secondary', { type: 'button', onclick: async () => { await save(ci).catch(() => {}); next(); } }, skipLabel),
      h('button.btn.btn-secondary', { type: 'button', onclick: async () => { await save(ci).catch(() => {}); show('home'); } }, 'Done for now'),
    );
  }

  function chips(options, selected, { cls = '', onToggle } = {}) {
    return h('div.chips', options.map((opt) => {
      const value = typeof opt === 'string' ? opt : opt.key;
      const label = typeof opt === 'string' ? opt : opt.label;
      const b = h(`button.chip${cls}`, { type: 'button', 'aria-pressed': String(selected.includes(value)) }, label);
      b.addEventListener('click', () => {
        const i = selected.indexOf(value);
        if (i >= 0) selected.splice(i, 1); else selected.push(value);
        b.setAttribute('aria-pressed', String(selected.includes(value)));
        onToggle?.(value, selected.includes(value));
      });
      return b;
    }));
  }

  let choicesCache = null;
  async function choices() {
    const fresh = await load('/api/checkin/choices', null);
    if (fresh) choicesCache = fresh;
    return choicesCache || {
      body: ['Racing heart', 'Tight chest', 'Shaky', "Can't sleep", 'Stomach upset', "Can't sit still", 'Other'],
      triggers: ['Woke up this way', 'A thought or worry', 'Something someone said', 'Health worry', 'Not sure'],
      tried: ['Meds', 'A lifeline', 'Talked to someone', 'Nothing yet'],
      redFlags: [
        { key: 'chest_pain', label: 'Chest pain', help: '911' }, { key: 'breathing', label: 'Trouble breathing', help: '911' },
        { key: 'confused', label: 'Feeling confused', help: '911' }, { key: 'fall', label: 'Had a fall', help: '911' },
        { key: 'self_harm', label: 'Thoughts of harming myself', help: '988' },
      ],
    };
  }

  function feeling(params = {}) {
    const ci = params.ci || checkinState();
    ci.at ||= new Date().toISOString();
    const scale = h('div.scale', Array.from({ length: 11 }, (_, n) => {
      const b = h('button.scale-btn', { type: 'button', 'aria-pressed': String(ci.level === n) },
        h('span.scale-num', String(n)),
        h('span.scale-label', n === 0 ? 'Calm' : n === 5 ? 'Hard' : n === 10 ? 'Worst ever' : ''));
      b.addEventListener('click', async () => {
        ci.level = n;
        await save(ci).catch(() => {});
        await afterLevel(ci);
      });
      return b;
    }));
    return page(
      h('h1', 'How anxious do you feel right now?'),
      h('p.lead', 'Tap a number. 0 is calm, 10 is the worst ever.'),
      scale,
      h('div.row.wrap-row.step-buttons',
        h('button.btn.btn-secondary', { type: 'button', onclick: () => afterLevel(ci) }, 'Skip'),
        h('button.btn.btn-secondary', { type: 'button', onclick: () => show('home') }, 'Done for now')),
    );
  }

  async function checkinBody({ ci }) {
    const c = await choices();
    const flags = chips(c.redFlags, ci.redFlags, {
      cls: '.chip-flag',
      onToggle: async (key, on) => {
        if (!on) return;
        await save(ci).catch(() => {});
        const flag = c.redFlags.find((f) => f.key === key);
        show('safety', { help: flag?.help || '911', ci });
      },
    });
    return page(
      h('h1', 'What are you noticing?'),
      h('p.lead', 'Tap any that fit, or skip.'),
      chips(c.body, ci.body),
      h('h2.flag-head', 'Also tap if you have any of these:'),
      flags,
      stepButtons(ci, () => show('checkin-triggers', { ci })),
    );
  }

  async function checkinTriggers({ ci }) {
    const c = await choices();
    const note = h('textarea', { rows: 2, maxLength: 500, placeholder: 'Only if you want to', value: ci.triggerNote });
    note.addEventListener('input', () => { ci.triggerNote = note.value; });
    return page(
      h('h1', 'Anything set it off?'),
      h('p.lead', 'Tap any that fit, or skip.'),
      chips(c.triggers, ci.triggers),
      h('label', { htmlFor: 'trigger-note' }, 'A few words, if you like'),
      Object.assign(note, { id: 'trigger-note' }),
      stepButtons(ci, () => show('checkin-tried', { ci })),
    );
  }

  async function checkinTried({ ci }) {
    const c = await choices();
    return page(
      h('h1', 'Have you tried anything yet?'),
      h('p.lead', 'Tap any that fit, or skip.'),
      chips(c.tried, ci.tried),
      stepButtons(ci, () => show('checkin-done', { ci })),
    );
  }

  async function checkinDone({ ci }) {
    const c = await choices();
    const high = ci.level != null && ci.level >= 8;
    // Once a week, an optional offer of the GAD-7. Never on a hard moment (8 or more).
    const offerGad7 = c.gad7Due && !ci.gad7 && !high;
    const gad7Offer = offerGad7 ? h('div.card.panel.gad7-offer', { dataset: { ac: 'ac-slate' } },
      h('p.lead', 'A few more questions about the last two weeks? About 2 minutes.'),
      h('div.row.wrap-row',
        h('button.btn.btn-primary', { type: 'button', onclick: () => show('gad7', { ci, i: 0 }) }, 'Yes'),
        h('button.btn.btn-secondary', { type: 'button', onclick: async () => {
          ci.gad7 = { notNow: true };
          if (choicesCache) choicesCache.gad7Due = false;
          await save(ci).catch(() => {});
          show('checkin-done', { ci });
        } }, 'Not now'))) : null;
    const offers = high
      ? [
        h('button.choice.offer', { type: 'button', dataset: { ac: 'help' }, onclick: () => show('help') }, h('span.choice-title', 'Get help'), h('span.choice-sub', 'Who to call, and when')),
        h('button.choice.offer', { type: 'button', dataset: { ac: 'ac-plum' }, onclick: () => show('calmer') }, h('span.choice-title', 'A lifeline'), h('span.choice-sub', 'Breathing and other things that help')),
        h('button.choice.offer', { type: 'button', dataset: { ac: 'ac-green' }, onclick: () => show('meds') }, h('span.choice-title', 'My meds'), h('span.choice-sub', 'Your medicines list')),
      ]
      : [
        h('button.choice.offer', { type: 'button', dataset: { ac: 'ac-plum' }, onclick: () => show('calmer') }, h('span.choice-title', 'A lifeline'), h('span.choice-sub', 'Breathing and other things that help')),
        h('button.choice.offer', { type: 'button', dataset: { ac: 'ac-green' }, onclick: () => show('meds') }, h('span.choice-title', 'My meds'), h('span.choice-sub', 'Your medicines list')),
        h('button.choice.offer', { type: 'button', dataset: { ac: 'help' }, onclick: () => show('help') }, h('span.choice-title', 'Get help'), h('span.choice-sub', 'Who to call, and when')),
      ];
    return page(
      h('h1', 'Thank you for checking in.'),
      h('p.lead', high
        ? "That sounds really hard. You don't have to handle it alone. If you'd like, here are some things that could help."
        : 'Feelings come and go. If you like, you could try one of these.'),
      gad7Offer,
      h('div.offers', offers),
      backHome(),
    );
  }

  // ---------------- Get help ----------------
  async function contacts() {
    return (await load('/api/contacts', { items: [] })).items;
  }

  function doctorLine(list) {
    const docs = list.filter((c) => c.role === 'doctor');
    return docs.map((d) => h('span.help-phone', `${d.name}: `, h('strong', d.phone)));
  }

  const HELP = {
    911: {
      ac: 'help', when: 'Chest pain, trouble breathing, sudden confusion, a fall, numbness or weakness, slurred speech, or a drooping face',
      num: '911', txt: 'Call 911 now. Then tell Dad.',
    },
    988: {
      ac: 'ac-plum', when: 'Thinking about harming yourself, not wanting to be alive, or not feeling safe',
      num: '988', txt: 'Call or text 988, any time, day or night. If you are in danger, call 911.',
    },
    fluids: { ac: 'ac-gold', when: "You can't keep fluids down", txt: 'Call your doctor today. If you also feel faint or confused, call 911.', doctor: true },
    worse: { ac: 'ac-slate', when: 'Anxiety feels worse or different, and none of the above', txt: "Call your doctor's office.", doctor: true },
  };

  function helpCard(key, list) {
    const c = HELP[key];
    return h('div.card.help-item', { dataset: { ac: c.ac } },
      h('p.when', c.when),
      h('p.do', c.num ? h('span.num', c.num) : null, h('span.txt', c.txt)),
      c.doctor && list.some((x) => x.role === 'doctor') ? h('p.help-phones', doctorLine(list)) : null);
  }

  async function help() {
    const list = await contacts();
    return h('section.wrap.page.help',
      h('h1', 'Getting help'),
      h('p.lead', "This tablet can't make calls. Use your phone, or ask Dad."),
      h('div.help-list', ['911', '988', 'fluids', 'worse'].map((k) => helpCard(k, list))),
      list.length ? h('div.card.people', { dataset: { ac: 'ac-green' } },
        h('h2', 'People you can call'),
        h('ul.people-list', list.map((p) => h('li',
          h('span.p-name', p.name, p.note ? h('span.p-note', ` · ${p.note}`) : null),
          h('span.p-phone', p.phone))))) : null,
      backHome(),
    );
  }

  // A red flag in the check-in: the matching step, right away, calmly.
  async function safety({ help: key, ci }) {
    const list = await contacts();
    return h('section.wrap.page.help',
      h('h1', key === '988' ? 'You deserve support right now' : 'Please get help now'),
      h('div.help-list', helpCard(key, list)),
      h('div.row.wrap-row',
        h('button.btn.btn-primary', { type: 'button', onclick: () => show('help') }, 'See all help options'),
        ci ? h('button.btn.btn-secondary', { type: 'button', onclick: () => show('checkin-body', { ci }) }, 'Back to the check-in') : null,
        h('button.btn.btn-secondary', { type: 'button', onclick: () => show('home') }, 'Back to home')),
    );
  }

  // ---------------- lifelines ----------------
  async function calmer() {
    const root = page(h('h1', 'Help me feel calmer'), loading());
    const { items } = await load('/api/lifelines', { items: [] });
    root.replaceChildren(h('h1', 'Help me feel calmer'), h('p.lead', 'Pick one, if you like. Tap the star to keep a favorite at the top.'));
    root.append(h('div.lifelines', items.map((l) => {
      const star = h('button.star', { type: 'button', 'aria-pressed': String(l.favorite), 'aria-label': l.favorite ? 'Favorite' : 'Make favorite' }, l.favorite ? '★' : '☆');
      star.addEventListener('click', async (e) => {
        e.stopPropagation();
        l.favorite = !l.favorite;
        star.textContent = l.favorite ? '★' : '☆';
        star.setAttribute('aria-pressed', String(l.favorite));
        await api(`/api/lifelines/${l.id}/favorite`, { method: 'POST', body: { favorite: l.favorite } }).catch(() => {});
      });
      return h('div.card.lifeline', { dataset: { ac: 'ac-plum' } },
        h('button.lifeline-open', { type: 'button', onclick: () => show(l.kind === 'breathing' ? 'breathing' : 'lifeline', { lifeline: l }) },
          h('span.choice-title', l.title), l.summary ? h('span.choice-sub', l.summary) : null),
        star);
    })), backHome());
    if (!items.length) root.insertBefore(h('p.lead', 'Nothing here yet.'), root.lastChild);
    return root;
  }

  function didThis(lifeline, extra = {}) {
    const btn = h('button.btn.btn-primary.big', {
      type: 'button',
      onclick: async () => {
        btn.disabled = true;
        const clientId = newId('l');
        try {
          const r = await tap('/api/log/lifeline', { clientId, lifelineId: lifeline.id, ...extra });
          show('lifeline-noted', { lifeline, clientId, entryId: r.item?.id });
        } catch (err) {
          btn.disabled = false;
          btn.after(h('p.note.warn', err.message));
        }
      },
    }, 'I did this');
    return btn;
  }

  // Opens an app on the tablet (Balance) through Fully Kiosk's JavaScript interface, and logs it.
  // When she comes back, the tablet wakes the app fresh at home, like any other return.
  function openApp(l) {
    const msg = h('p.note.warn.hidden', { role: 'status' });
    const fully = window.fully;
    const btn = h('button.btn.btn-primary.big', {
      type: 'button',
      onclick: async () => {
        msg.classList.add('hidden');
        if (!fully?.startApplication) {
          msg.textContent = `${l.appLabel} opens from Mom's tablet. On this screen, follow the steps instead.`;
          msg.classList.remove('hidden');
          return;
        }
        btn.disabled = true;
        const clientId = newId('l');
        const r = await tap('/api/log/lifeline', { clientId, lifelineId: l.id }).catch(() => ({}));
        try { fully.startApplication(l.appPackage); } catch { /* handled below */ }
        // If the tablet is still showing us after a few seconds, the app didn't open.
        setTimeout(async () => {
          let stillHere = document.visibilityState === 'visible';
          try { if (fully.isInForeground) stillHere = fully.isInForeground(); } catch { /* keep the guess */ }
          if (!stillHere || !btn.isConnected) return;
          await undoEntry(r.item?.id, clientId).catch(() => {});
          btn.disabled = false;
          msg.textContent = `${l.appLabel} didn't open. It may not be set up on this tablet yet. Dad or Tony can help.`;
          msg.classList.remove('hidden');
        }, 4000);
      },
    }, `Open ${l.appLabel}`);
    return { btn, msg };
  }

  function lifeline({ lifeline: l }) {
    const app = l.appPackage ? openApp(l) : null;
    return page(
      h('h1', l.title),
      l.summary ? h('p.lead', l.summary) : null,
      h('ol.steps', l.steps.map((s) => h('li', s))),
      app ? app.msg : null,
      h('div.row.wrap-row',
        app ? app.btn : didThis(l),
        h('button.btn.btn-secondary', { type: 'button', onclick: () => show('calmer') }, 'Back')),
    );
  }

  function lifelineNoted({ lifeline: l, clientId, entryId }) {
    return noted({
      title: 'Noted',
      lines: [`${l.title}, at ${fmtTime(new Date().toISOString())}.`],
      onUndo: () => undoEntry(entryId, clientId),
      extra: [h('button.btn.btn-secondary', { type: 'button', onclick: () => show('calmer') }, 'More lifelines')],
    });
  }

  // In for 4, out for 6, for 2 minutes. No sound. She can stop any time.
  function breathing({ lifeline: l }) {
    const IN = 4000, OUT = 6000, ROUND = 120_000;
    const circle = h('div.breath-circle');
    const word = h('p.breath-word', 'Get comfortable');
    const stage = h('div.breath', circle, word);
    const controls = h('div.row.wrap-row');
    const root = page(h('h1', l.title), stage, controls);
    let timers = [];
    const clear = () => { timers.forEach(clearTimeout); timers = []; };

    function round() {
      clear();
      controls.replaceChildren(h('button.btn.btn-secondary', { type: 'button', onclick: finish }, 'Stop'));
      let t = 1500;
      while (t < ROUND) {
        timers.push(setTimeout(() => { if (!root.isConnected) return clear(); circle.className = 'breath-circle in'; word.textContent = 'Breathe in'; }, t));
        t += IN;
        timers.push(setTimeout(() => { if (!root.isConnected) return clear(); circle.className = 'breath-circle out'; word.textContent = 'Breathe out'; }, t));
        t += OUT;
      }
      timers.push(setTimeout(finish, t));
    }

    function finish() {
      clear();
      circle.className = 'breath-circle';
      word.textContent = 'Another round?';
      controls.replaceChildren(
        h('button.btn.btn-primary.big', { type: 'button', onclick: round }, 'Another round'),
        didThis(l),
        h('button.btn.btn-secondary', { type: 'button', onclick: () => show('calmer') }, 'Back'));
    }

    controls.append(h('button.btn.btn-primary.big', { type: 'button', onclick: round }, 'Start'),
      h('button.btn.btn-secondary', { type: 'button', onclick: () => show('calmer') }, 'Back'));
    return root;
  }

  // ---------------- I have a question ----------------
  function question() {
    const soon = (title, sub, ac) => h('button.choice', { type: 'button', dataset: { ac }, onclick: () => show('soon', { title }) },
      h('span.choice-title', title), h('span.choice-sub', sub));
    return page(
      h('h1', 'I have a question'),
      h('div.choices.inner',
        h('button.choice', { type: 'button', dataset: { ac: 'ac-gold' }, onclick: () => show('notes') },
          h('span.choice-title', 'My notes and questions'), h('span.choice-sub', 'Things to remember, and questions for your doctor')),
        soon('My medical plan', 'Your current plan and appointments', 'ac-slate'),
        soon('Care providers', 'Your doctors and how to reach them', 'ac-green'),
        soon('Links', 'Portals and websites, with how to get in', 'ac-plum')),
      backHome(),
    );
  }

  async function notes() {
    const root = page(h('h1', 'My notes and questions'), loading());
    const { items } = await load('/api/notes', { items: [] });
    const questions = items.filter((n) => n.kind === 'question' && !n.askedAt);
    const asked = items.filter((n) => n.kind === 'question' && n.askedAt);
    const mine = items.filter((n) => n.kind === 'note');

    const item = (n) => h('li.note-item',
      h('button.note-text', { type: 'button', onclick: () => show('note-edit', { note: n }) }, n.text,
        n.answer ? h('span.note-answer', n.answer) : null),
      n.kind === 'question' ? h('button.btn.btn-secondary.small', {
        type: 'button',
        onclick: async () => {
          await api(`/api/notes/${n.id}/asked`, { method: 'POST', body: { asked: !n.askedAt } }).catch(() => {});
          show('notes');
        },
      }, n.askedAt ? 'Not asked yet' : 'Mark as asked') : null);

    root.replaceChildren(
      h('h1', 'My notes and questions'),
      h('div.card.panel', { dataset: { ac: 'ac-gold' } },
        h('h2', 'Questions for my doctor'),
        questions.length ? h('ul.note-list', questions.map(item)) : h('p.muted', 'No questions right now.'),
        h('button.btn.btn-primary', { type: 'button', onclick: () => show('note-edit', { kind: 'question' }) }, 'Add a question'),
        asked.length ? h('details.asked', h('summary', `Already asked (${asked.length})`), h('ul.note-list', asked.map(item))) : null),
      h('div.card.panel', { dataset: { ac: 'ac-slate' } },
        h('h2', 'My notes'),
        mine.length ? h('ul.note-list', mine.map(item)) : h('p.muted', 'No notes yet.'),
        h('button.btn.btn-primary', { type: 'button', onclick: () => show('note-edit', { kind: 'note' }) }, 'Add a note')),
      h('div.row.wrap-row', h('button.btn.btn-secondary', { type: 'button', onclick: () => show('question') }, 'Back'), backHome()),
    );
    return root;
  }

  function noteEdit({ note, kind }) {
    const k = note?.kind || kind;
    const box = h('textarea.big-text', { id: 'note-text', rows: 5, maxLength: 2000, value: note?.text || '' });
    const msg = h('p.note.warn.hidden');
    const save = h('button.btn.btn-primary.big', {
      type: 'button',
      onclick: async () => {
        if (!box.value.trim()) { msg.textContent = 'Write something first, or tap Cancel.'; msg.classList.remove('hidden'); return; }
        save.disabled = true;
        try {
          if (note) await api(`/api/notes/${note.id}`, { method: 'PUT', body: { text: box.value } });
          else await api('/api/notes', { method: 'POST', body: { kind: k, text: box.value } });
          show('notes');
        } catch (err) {
          save.disabled = false;
          msg.textContent = err instanceof Offline ? "The tablet is offline, so this couldn't be saved yet. Try again in a little while." : err.message;
          msg.classList.remove('hidden');
        }
      },
    }, 'Save');
    const remove = note && h('button.btn.btn-quiet', {
      type: 'button',
      onclick: async () => {
        if (remove.dataset.sure !== '1') { remove.dataset.sure = '1'; remove.textContent = 'Tap again to remove'; return; }
        await api(`/api/notes/${note.id}`, { method: 'DELETE' }).catch(() => {});
        show('notes');
      },
    }, 'Remove');
    setTimeout(() => box.focus(), 50);
    return page(
      h('h1', note ? 'Edit' : k === 'question' ? 'A question for my doctor' : 'A note'),
      h('label', { htmlFor: 'note-text' }, k === 'question' ? 'Your question' : 'Your note'),
      box, msg,
      h('div.row.wrap-row', save, h('button.btn.btn-secondary', { type: 'button', onclick: () => show('notes') }, 'Cancel'), remove),
    );
  }

  // ---------------- her log ----------------
  function describe(e) {
    if (e.type === 'med') return `Took ${e.details.name}${e.details.dose ? ` ${e.details.dose}` : ''}`;
    if (e.type === 'lifeline') return e.details.title;
    const d = e.details;
    const parts = [d.level != null ? `Check-in: ${d.level} out of 10` : 'Check-in'];
    if (d.sleep && SLEEP_LABELS[d.sleep]) parts.push(`Slept: ${SLEEP_LABELS[d.sleep].toLowerCase()}`);
    if (d.body?.length) parts.push(d.body.join(', '));
    if (d.gad7?.answers) parts.push('Weekly questions');
    return parts.join(' · ');
  }

  // ---------------- her to-do list (only items Dad or Tony shared) ----------------
  async function myTodos() {
    const root = page(h('h1', 'My to-do list'), loading());
    const { items } = await load('/api/todos', { items: [] });
    root.replaceChildren(h('h1', 'My to-do list'));
    if (!items.length) root.append(h('p.lead', 'Nothing here right now.'));
    else root.append(h('p.lead', 'Tap one when it\'s done. Tap again to undo.'));
    root.append(h('div.todo-list', items.map((t) => {
      const b = h('button.card.todo', { type: 'button', 'aria-pressed': String(!!t.doneAt), dataset: { ac: 'ac-gold' } },
        h('span.check', { 'aria-hidden': 'true' }),
        h('span.todo-body', h('span.todo-title', t.title), t.note ? h('span.med-line', t.note) : null));
      b.addEventListener('click', async () => {
        const done = b.getAttribute('aria-pressed') !== 'true';
        try {
          await api(`/api/todos/${t.id}/done`, { method: 'POST', body: { done } });
          b.setAttribute('aria-pressed', String(done));
        } catch (err) { b.after(h('p.note.warn', err.message)); }
      });
      return b;
    })), backHome());
    return root;
  }

  async function myLog() {
    const root = page(h('h1', 'My log'), loading());
    const { items } = await load('/api/log?days=7', { items: [] });
    root.replaceChildren(h('h1', 'My log'), h('p.lead', 'The last 7 days.'));
    if (!items.length) root.append(h('p.lead', 'Nothing noted yet.'));
    let day = null;
    let list = null;
    for (const e of items) {
      const k = dayKey(e.at);
      if (k !== day) {
        day = k;
        list = h('ul.log-list');
        root.append(h('h2.log-day', fmtDay(e.at)), list);
      }
      list.append(h(`li.log-item.log-${e.type}`, h('span.log-time', fmtTime(e.at)), h('span.log-what', describe(e))));
    }
    root.append(backHome());
    return root;
  }

  function undone() {
    return page(h('h1', 'Undone'), h('p.lead', "That's taken off the log."), backHome());
  }

  return {
    meds, 'meds-all': medsAll, 'pill-check': pillCheck, guide, 'meds-confirm': medsConfirm, 'meds-noted': medsNoted,
    feeling, 'checkin-sleep': checkinSleep, gad7, 'gad7-done': gad7Done, mytodos: myTodos, 'checkin-body': checkinBody, 'checkin-triggers': checkinTriggers, 'checkin-tried': checkinTried, 'checkin-done': checkinDone,
    help, safety, calmer, lifeline, 'lifeline-noted': lifelineNoted, breathing,
    question, notes, 'note-edit': noteEdit, mylog: myLog, undone,
  };
}

// GAD-7, as published (Spitzer, Williams, Kroenke, Löwe; free to use). Do not reword.
export const GAD7_INTRO = 'Over the last 2 weeks, how often have you been bothered by the following problems?';
export const GAD7_ITEMS = [
  'Feeling nervous, anxious, or on edge',
  'Not being able to stop or control worrying',
  'Worrying too much about different things',
  'Trouble relaxing',
  'Being so restless that it is hard to sit still',
  'Becoming easily annoyed or irritable',
  'Feeling afraid, as if something awful might happen',
];
export const GAD7_CHOICES = ['Not at all', 'Several days', 'More than half the days', 'Nearly every day'];
export const GAD7_DIFFICULTY = 'How difficult have these problems made it for you to do your work, take care of things at home, or get along with other people?';
export const GAD7_DIFFICULTY_CHOICES = ['Not difficult at all', 'Somewhat difficult', 'Very difficult', 'Extremely difficult'];
export function gad7Range(score) {
  return score <= 4 ? 'minimal' : score <= 9 ? 'mild' : score <= 14 ? 'moderate' : 'severe';
}

export const SLOT_LABELS = { morning: 'Morning', evening: 'Evening', bedtime: 'Bedtime', prn: 'As needed' };

export const SLEEP_CHOICES = [['lt3', 'Less than 3 hours'], ['3to4', '3 to 4 hours'], ['5to6', '5 to 6 hours'], ['7to8', '7 to 8 hours'], ['gt8', 'More than 8 hours'], ['unsure', 'Not sure']];
export const SLEEP_LABELS = Object.fromEntries(SLEEP_CHOICES);

export function describeEntry(e) {
  if (e.type === 'med') return `Took ${e.details.name}${e.details.dose ? ` ${e.details.dose}` : ''}`;
  if (e.type === 'lifeline') return `Lifeline: ${e.details.title}`;
  const d = e.details;
  const parts = [d.level != null ? `Check-in: ${d.level} out of 10` : 'Check-in'];
  if (d.sleep && SLEEP_LABELS[d.sleep]) parts.push(`Slept: ${SLEEP_LABELS[d.sleep].toLowerCase()}`);
  if (d.gad7?.score != null) parts.push(`GAD-7: ${d.gad7.score} (${gad7Range(d.gad7.score)})`);
  else if (d.gad7?.answers) parts.push('GAD-7: not finished');
  for (const k of ['body', 'triggers', 'tried']) if (d[k]?.length) parts.push(d[k].join(', '));
  if (d.triggerNote) parts.push(`“${d.triggerNote}”`);
  return parts.join(' · ');
}
