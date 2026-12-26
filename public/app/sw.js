// Service worker. The server fills in BUILD and ASSETS, so every deploy changes this file and the
// browser downloads the new version in the background. The new version waits until the app asks
// it to take over at the start of a fresh session (see freshStart in app.js).
const BUILD = __BUILD__;
const ASSETS = __ASSETS__;
const CACHE = `anxietycoach-${BUILD}`;
const API_CACHE = 'anxietycoach-api';   // phones only; the tablet keeps its own copy, below
const SAVED = 'ac-saved';               // the tablet's offline copy (offline.js)
// Read-only answers kept for offline use. Writes always go to the network.
const OFFLINE_API = ['/api/home', '/api/meds', '/api/lifelines', '/api/contacts', '/api/checkin/choices', '/api/notes', '/api/log', '/api/todos', '/api/meds/today'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/open/base.css', ...ASSETS])));
  // No skipWaiting here on purpose: never swap code under Mom mid-use.
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (![CACHE, API_CACHE, SAVED].includes(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (OFFLINE_API.includes(url.pathname) && !req.headers.has('X-AC-Tablet')) {
    // Network first, cached copy if WiFi is down.
    event.respondWith((async () => {
      // Give up on a stuck connection after a few seconds and use the saved copy.
      const timer = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000));
      try {
        const res = await Promise.race([fetch(req), timer]);
        if (res.ok) (await caches.open(API_CACHE)).put(req, res.clone());
        return res;
      } catch {
        return (await caches.match(req)) || Response.error();
      }
    })());
    return;
  }
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;

  // App files: serve this version's copy so the screen never changes under her.
  const key = req.mode === 'navigate' ? '/' : url.pathname;
  if (key === '/' || ASSETS.includes(key) || key === '/open/base.css') {
    event.respondWith((async () => {
      const cached = await caches.match(key, { cacheName: CACHE });
      if (cached) return cached;
      return fetch(req);
    })());
  }
});
