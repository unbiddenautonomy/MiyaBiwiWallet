// MiyaBiwi Wallet service worker: makes the app installable and lets the shell open offline.
//   /api/*     network only, so data is never stale
//   /vendor/*  cache first: the file names carry the library version and never change
//   the rest   network first with a 3 s timeout, falling back to the cache, so a deploy can
//              never pair a new page with an old shared module
const VERSION = 'mbw-v10';
const SHARED = [
  '/shared/analytics.js', '/shared/auth.js', '/shared/bundles.js', '/shared/constants.js', '/shared/csv.js', '/shared/dates.js', '/shared/demo.js', '/shared/keywords-india.js', '/shared/money.js',
  '/shared/parser.js', '/shared/resolve.js', '/shared/summary.js', '/shared/voice-commands.js',
  '/shared/voice-machine.js',
];
const VENDOR = [
  '/vendor/tailwind-browser-4.3.5.js', '/vendor/chart-4.6.2.umd.min.js',
  '/vendor/figtree-latin-wght-5.3.1.woff2', '/vendor/figtree-latin-ext-wght-5.3.1.woff2',
  '/vendor/bricolage-grotesque-latin-wght-5.3.1.woff2', '/vendor/bricolage-grotesque-latin-ext-wght-5.3.1.woff2',
];
const SHELL = ['/', '/manifest.json', '/icons/favicon-32.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/avatar-husband.png', '/icons/avatar-wife.png', ...VENDOR, ...SHARED];
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isCacheable(res) {
  // Never cache redirects (e.g. to the Cloudflare Access login page) or errors.
  return res && res.ok && res.type === 'basic' && !res.redirected;
}

function networkFirst(request, cacheKey) {
  return caches.open(VERSION).then((cache) => new Promise((resolve) => {
    let settled = false;
    const fallback = () => cache.match(cacheKey).then((cached) => cached || Response.error());
    const timer = setTimeout(() => {
      fallback().then((cached) => {
        if (!settled && cached.type !== 'error') {
          settled = true;
          resolve(cached);
        }
      });
    }, NETWORK_TIMEOUT_MS);
    fetch(request)
      .then((res) => {
        if (isCacheable(res)) cache.put(cacheKey, res.clone());
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(res);
        }
      })
      .catch(() => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(fallback());
        }
      });
  }));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // network only

  if (url.pathname.startsWith('/vendor/')) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const res = await fetch(request);
        if (isCacheable(res)) cache.put(request, res.clone());
        return res;
      }),
    );
    return;
  }

  event.respondWith(networkFirst(request, request.mode === 'navigate' ? '/' : request));
});
