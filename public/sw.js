// Fleet Tracker service worker: makes the app installable and opens the app shell when the network is down.
// Data (/api/*) is never cached: figures always come live from the server.
const CACHE = 'fleet-v1';
const SHELL = ['/', '/app.css', '/app.js', '/manifest.webmanifest', '/img/bsc-logo.png', '/icons/icon-192.png', '/icons/favicon-64.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const put = (req, res) => { if (res && res.ok && res.type !== 'opaqueredirect') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; };

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const same = url.origin === self.location.origin;
  if (same && url.pathname.startsWith('/api/')) return;            // live data and sign-in: straight to the network
  // pages: network first, cached shell when offline
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => put('/', r)).catch(() => caches.match('/')));
    return;
  }
  // fonts, the Excel library and images rarely change: cache first
  const fixed = url.hostname.endsWith('gstatic.com') || url.hostname.endsWith('googleapis.com') ||
    (same && (/^\/(icons|img)\//.test(url.pathname) || url.pathname === '/xlsx.full.min.js'));
  if (fixed) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => put(req, r))));
    return;
  }
  // app code and styles: network first so a new deploy shows at once, cache when offline
  if (same) e.respondWith(fetch(req).then(r => put(req, r)).catch(() => caches.match(req, { ignoreSearch: true })));
});
