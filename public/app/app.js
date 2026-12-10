// AnxietyCoach tablet and phone shell.
// Principles: one thing per screen, Get help always visible, and every wake starts fresh at home.

const screenEl = document.getElementById('screen');
const HEARTBEAT_MS = 5 * 60_000;

const state = {
  me: null,            // { kind: 'device' | 'user', name, role, canEdit, isAdmin, build }
  loadedBuild: null,   // the build this page was loaded with
  idleMinutes: 10,
  current: 'home',
  idleTimer: null,
};

// ---------------- API ----------------
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 401 && path === '/api/me') {
    await signedOut();
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
  return data;
}

// The tablet was revoked or a phone session ended: clear the offline copy and go to sign-in.
async function signedOut() {
  if ('serviceWorker' in navigator) {
    for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
  }
  if (window.caches) for (const key of await caches.keys()) await caches.delete(key);
  location.replace('/login');
}

// ---------------- screens ----------------
const TITLES = {
  meds: 'Take my meds',
  feeling: "How I'm feeling",
  question: 'I have a question',
  calmer: 'Help me feel calmer',
};

function clone(id) {
  return document.getElementById(id).content.cloneNode(true);
}

function slot(root, name) {
  return root.querySelector(`[data-slot="${name}"]`);
}

function show(name) {
  state.current = name;
  screenEl.replaceChildren();
  let frag;
  if (name === 'home') frag = renderHome();
  else if (name === 'help') frag = clone('t-help');
  else if (name === 'pin') frag = renderPin();
  else if (name === 'caregiver') frag = renderCaregiver();
  else {
    frag = clone('t-soon');
    slot(frag, 'title').textContent = TITLES[name] || '';
  }
  screenEl.append(frag);
  document.querySelector('.foot').classList.toggle('hidden', name === 'pin' || name === 'caregiver');
  window.scrollTo(0, 0);
}

screenEl.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) show(go.dataset.go);
});
document.getElementById('get-help').addEventListener('click', () => show('help'));
document.getElementById('caregiver').addEventListener('click', () => {
  // Signed-in caregivers (Dad's phone, Tony) go straight in; the tablet asks for the PIN.
  show(state.me?.canEdit ? 'caregiver' : 'pin');
});

function timeOfDay() {
  const h = new Date().getHours();
  if (h < 5) return 'Hello';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

let homeData = { greeting: '' };

function renderHome() {
  const frag = clone('t-home');
  slot(frag, 'hello').textContent = timeOfDay();
  slot(frag, 'greeting').textContent = homeData.greeting;
  return frag;
}

async function loadHome() {
  try {
    homeData = await api('/api/home');
    state.idleMinutes = homeData.idleResetMinutes || 10;
  } catch {
    // Offline: keep what we had.
  }
}

// ---------------- caregiver PIN (tablet) ----------------
function renderPin() {
  const frag = clone('t-pin');
  const dots = slot(frag, 'dots');
  const pad = slot(frag, 'keypad');
  const msg = slot(frag, 'msg');
  let entered = '';
  const update = () => { dots.textContent = '•'.repeat(entered.length); };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Enter'];
  for (const k of keys) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = k;
    if (k.length > 1) b.className = 'wide';
    b.addEventListener('click', async () => {
      msg.classList.add('hidden');
      if (k === 'Clear') entered = '';
      else if (k === 'Enter') {
        try {
          await api('/api/caregiver/pin', { method: 'POST', body: { pin: entered } });
          await refreshMe();
          show('caregiver');
          return;
        } catch (err) {
          entered = '';
          msg.textContent = err.message;
          msg.classList.remove('hidden');
        }
      } else if (entered.length < 8) entered += k;
      update();
    });
    pad.append(b);
  }
  return frag;
}

// ---------------- caregiver panel ----------------
function renderCaregiver() {
  const frag = clone('t-caregiver');
  const root = frag.querySelector('.caregiver');
  slot(frag, 'who').textContent = `Signed in: ${state.me.name}`;
  slot(frag, 'version').textContent = `Version ${state.loadedBuild}`;
  frag.querySelector('#greeting-input').value = homeData.greeting || '';
  if (state.me.isAdmin) frag.querySelectorAll('.admin-only').forEach((el) => el.classList.remove('hidden'));
  if (state.me.kind === 'user') frag.querySelectorAll('.user-only').forEach((el) => el.classList.remove('hidden'));

  const note = (name, text, warn = false) => {
    const el = root.querySelector(`[data-slot="${name}"]`);
    el.textContent = text;
    el.classList.toggle('warn', warn);
    el.classList.remove('hidden');
  };

  root.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    try {
      if (action === 'save-greeting') {
        const value = root.querySelector('#greeting-input').value;
        await api('/api/settings/greeting', { method: 'PUT', body: { value } });
        await loadHome();
        note('greeting-msg', 'Saved. Mom will see it the next time the tablet wakes.');
        loadHistory(root);
      } else if (action === 'pair-code') {
        const name = root.querySelector('#device-name').value;
        const { code, expiresAt } = await api('/api/devices/pairing-code', { method: 'POST', body: { name } });
        const el = root.querySelector('[data-slot="pair-msg"]');
        el.replaceChildren();
        const big = document.createElement('div');
        big.className = 'code';
        big.textContent = code;
        el.append(big, `Enter this on the tablet at /pair before ${new Date(expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. It works once.`);
        el.classList.remove('hidden', 'warn');
      } else if (action === 'save-pin') {
        await api('/api/settings/caregiver-pin', { method: 'PUT', body: { pin: root.querySelector('#pin-input').value } });
        root.querySelector('#pin-input').value = '';
        note('settings-msg', 'Caregiver PIN updated.');
        loadHistory(root);
      } else if (action === 'save-idle') {
        const minutes = Number(root.querySelector('#idle-input').value);
        await api('/api/settings/idle-reset', { method: 'PUT', body: { minutes } });
        await loadHome();
        note('settings-msg', 'Saved.');
        loadHistory(root);
      } else if (action === 'revoke') {
        const id = e.target.closest('[data-id]').dataset.id;
        await api(`/api/devices/${id}/revoke`, { method: 'POST', body: {} });
        loadDevices(root);
        loadHistory(root);
      } else if (action === 'done') {
        await leaveCaregiver();
        show('home');
      } else if (action === 'sign-out') {
        await api('/api/logout', { method: 'POST', body: {} });
        await signedOut();
      }
    } catch (err) {
      const target = { 'save-greeting': 'greeting-msg', 'pair-code': 'pair-msg' }[action] || 'settings-msg';
      note(target, err.message, true);
    }
  });

  root.querySelector('#idle-input').value = state.idleMinutes;
  loadHistory(root);
  if (state.me.isAdmin) loadDevices(root);
  return frag;
}

async function loadHistory(root) {
  const list = root.querySelector('[data-slot="history"]');
  try {
    const { items } = await api('/api/history?limit=50');
    list.replaceChildren(...items.map((it) => {
      const li = document.createElement('li');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = `${new Date(it.at).toLocaleString()} · `;
      li.append(when, `${it.actor_name}: ${it.action} ${it.entity}${it.entity_id ? ` (${it.entity_id})` : ''}`);
      return li;
    }));
    if (!items.length) list.textContent = 'No changes yet.';
  } catch (err) {
    list.textContent = err.message;
  }
}

async function loadDevices(root) {
  const box = root.querySelector('[data-slot="devices"]');
  try {
    const { items, currentBuild } = await api('/api/devices');
    if (!items.length) { box.textContent = 'No tablets paired yet.'; return; }
    box.replaceChildren(...items.map((d) => {
      const row = document.createElement('div');
      row.className = `device${d.revoked_at ? ' revoked' : ''}`;
      row.dataset.id = d.id;
      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = d.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      const seen = d.last_seen_at ? `last seen ${new Date(d.last_seen_at).toLocaleString()}` : 'not seen yet';
      const battery = d.battery != null ? ` · battery ${d.battery}%${d.charging ? ' (charging)' : ''}` : '';
      const build = d.last_build ? ` · ${d.last_build === currentBuild ? 'up to date' : `on ${d.last_build}`}` : '';
      meta.textContent = d.revoked_at ? 'Removed' : `${seen}${battery}${build}`;
      info.append(name, meta);
      row.append(info);
      if (!d.revoked_at) {
        const b = document.createElement('button');
        b.className = 'btn btn-quiet';
        b.dataset.action = 'revoke';
        b.textContent = 'Remove';
        row.append(b);
      }
      return row;
    }));
  } catch (err) {
    box.textContent = err.message;
  }
}

async function leaveCaregiver() {
  if (state.me?.kind === 'device' && state.me.canEdit) {
    await api('/api/caregiver/exit', { method: 'POST', body: {} }).catch(() => {});
    await refreshMe();
  }
}

async function refreshMe() {
  const me = await api('/api/me').catch(() => null);
  if (me) state.me = me;
  return me;
}

// ---------------- fresh sessions and quiet updates ----------------
// Every wake starts at the home screen. A new version, if one is waiting, is swapped in at that
// moment, before Mom sees anything, never in the middle of what she is doing.
async function freshStart() {
  clearTimeout(state.idleTimer);
  await leaveCaregiver();
  if (await applyUpdateIfReady()) return; // the page reloads into the new version
  await loadHome();
  show('home');
  armIdle();
}

async function applyUpdateIfReady() {
  let latest;
  try { ({ build: latest } = await api('/api/version')); } catch { return false; } // offline: keep this version
  if (!latest || latest === state.loadedBuild) return false;

  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
    location.reload();
    return true;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) { location.reload(); return true; }
  if (!reg.waiting) {
    try { await reg.update(); } catch { return false; }
    await waitForInstall(reg);
  }
  if (!reg.waiting) return false; // download not finished; try again next wake
  await new Promise((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    reg.waiting.postMessage('skip-waiting');
    setTimeout(resolve, 4000);
  });
  location.reload();
  return true;
}

function waitForInstall(reg) {
  const sw = reg.installing;
  if (!sw) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (sw.state === 'installed' || sw.state === 'redundant' || sw.state === 'activated') resolve(); };
    sw.addEventListener('statechange', done);
    setTimeout(resolve, 15000);
  });
}

function armIdle() {
  clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(() => {
    if (state.current !== 'home' || document.querySelector('.choices') === null) freshStart();
    else armIdle();
  }, state.idleMinutes * 60_000);
}

for (const evt of ['pointerdown', 'keydown']) {
  document.addEventListener(evt, armIdle, { passive: true });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') freshStart();
});

// Tablet check-in so Tony can see it is online, charged, and current.
// Battery comes from Fully Kiosk's JavaScript interface when it is enabled.
async function heartbeat() {
  if (state.me?.kind !== 'device') return;
  const fully = window.fully;
  const body = { build: state.loadedBuild };
  try {
    if (fully?.getBatteryLevel) body.battery = Number(fully.getBatteryLevel());
    if (fully?.isPlugged) body.charging = !!fully.isPlugged();
  } catch { /* not in Fully Kiosk */ }
  await api('/api/heartbeat', { method: 'POST', body }).catch(() => {});
}

// ---------------- boot ----------------
async function boot() {
  const me = await api('/api/me').catch(() => null);
  if (!me) {
    // Offline at startup: show home from the cached copy and try again later.
    state.me = { kind: 'device', canEdit: false, isAdmin: false, name: 'This tablet' };
  } else {
    state.me = me;
    state.loadedBuild = me.build;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
  await loadHome();
  show('home');
  armIdle();
  heartbeat();
  setInterval(heartbeat, HEARTBEAT_MS);
}

boot();
