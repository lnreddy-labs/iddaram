/* Iddaram Service Worker — Network-First Shell Cache (Safe for Socket.IO & Render Deploys) */

const APP_VERSION = '__IDDARAM_VERSION__';
// Bump SHELL_REV whenever the precache list changes (favorite icon fix in rev 6).
const SHELL_REV = '6';
const CACHE_NAME = `iddaram-shell-${APP_VERSION}-r${SHELL_REV}`;
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/fonts.css',
  '/css/tokens.css',
  '/css/hub.css',
  '/css/home.css',
  '/css/lobby.css',
  '/css/gates.css',
  '/js/app.js',
  '/js/gameArt.js',
  '/js/qr-bundle.js',
  '/js/pwa.js',
  '/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  '/fonts/fraunces-latin-600-normal.woff2',
  '/fonts/fraunces-latin-700-normal.woff2',
  '/fonts/fraunces-latin-600-italic.woff2',
  '/fonts/fraunces-latin-700-italic.woff2',
  '/fonts/noto-sans-telugu-telugu-wght-normal.woff2',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function shouldBypassCache(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/__/')) return true;
  if (url.pathname.startsWith('/socket.io/')) return true;
  if (url.pathname.startsWith('/api/')) return true;
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept or cache Socket.IO, API calls, non-GET, or cross-origin requests.
  if (shouldBypassCache(request, url)) return;

  // Network-first (bypassing stale HTTP disk cache) so Render deploys are always fresh,
  // with an offline fallback to the cached app shell.
  event.respondWith(
    fetch(new Request(request, { cache: 'no-cache' }))
      .then((response) => {
        if (response && response.ok && response.type === 'basic' && !url.pathname.endsWith('.html') && url.pathname !== '/') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;

        if (request.mode === 'navigate') {
          const shellFallback = (await caches.match('/')) || (await caches.match('/index.html'));
          if (shellFallback) return shellFallback;
        }

        return new Response('Offline — reconnect to play Iddaram.', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});
