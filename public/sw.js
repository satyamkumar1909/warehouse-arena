// Service worker for Battle Arena: Warehouse Wars.
// - Game files come from the phone's cache first (fast start, works offline).
//   The "Checking for update" screen in index.html downloads new files into the cache
//   whenever the server has a new version, and clears the old ones.
// - The page itself (index.html) is always fetched fresh when online.
const RUNTIME = 'wa-runtime';
const SKIP = /^\/(api\/|admin|version\.json|health|ws)/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || SKIP.test(url.pathname) || url.searchParams.has('v')) return; // ?v= : update downloads go straight to the network
  const isPage = req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html');
  if (isPage) {
    // Network first, cached copy when offline
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(RUNTIME).then(c => c.put('/', copy)); }
      return res;
    }).catch(() => caches.match('/').then(r => r || Response.error())));
    return;
  }
  // Cache first for game files
  e.respondWith(caches.match(url.pathname, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (res.status === 200) { const copy = res.clone(); caches.open(RUNTIME).then(c => c.put(url.pathname, copy)); }
    return res;
  })));
});
