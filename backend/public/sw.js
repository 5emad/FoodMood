/* FoodMood service worker.
 * - Never caches API responses, payment pages or authenticated HTML.
 * - Static assets (hashed bundles, vendor fonts, icons): stale-while-revalidate.
 * - Page navigations: network first, offline page when the network is down.
 */
const VERSION = 'fm-v1.11.0';
const STATIC_CACHE = `${VERSION}-static`;
const OFFLINE_URL = '/offline.html';
const PRECACHE = [
  OFFLINE_URL,
  '/img/logo.png',
  '/img/pwa/icon-192.png',
  '/css/enterprise-theme.css',
  '/js/theme-boot.js',
  '/vendor/vazirmatn/vazirmatn.css',
  '/vendor/fontawesome/css/all.min.css',
];
const STATIC_PREFIXES = ['/assets/', '/vendor/', '/img/', '/js/', '/css/enterprise-theme.css'];
const NEVER = ['/api/', '/payment', '/logout', '/css/theme-vars.css', '/uploads/', '/sw.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isStatic(url) {
  return STATIC_PREFIXES.some((p) => url.pathname.startsWith(p));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER.some((p) => url.pathname.startsWith(p))) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL).then((r) => r || Response.error())),
    );
    return;
  }

  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((res) => {
            if (res.ok && res.type === 'basic') cache.put(request, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
  }
});
