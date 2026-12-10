import { swCacheable, swStrategy } from './sw-routing';

/** Every cache this worker owns starts with this; nothing else on the origin is touched. */
export const CACHE_PREFIX = 'darkbeacon-';
export const OFFLINE_PAGE = '/offline.html';
/** The offline page's script (a file: pages allow no inline script). */
export const OFFLINE_SCRIPT = '/offline.js';
/** Fetched when the worker installs, so the offline page works the first time the network goes. */
export const PRECACHE = [OFFLINE_PAGE, OFFLINE_SCRIPT, '/icons/mark.svg', '/favicon.svg'] as const;
/** What a device notification shows next to the text. */
export const PUSH_ICON = '/icons/icon-192.png';
export const PUSH_BADGE = '/icons/mark.svg';

/**
 * The service worker served at `/sw.js`. Its text changes with every build (the cache name holds
 * the build id), which is how browsers see an update. A new worker installs and then waits; it
 * takes over when every tab is gone, or at once when someone presses Reload on the update toast
 * (the page sends `SKIP_WAITING`).
 */
export function serviceWorkerScript(build: string): string {
  return `// Darkbeacon service worker (build ${JSON.stringify(build)}). See apps/web/src/pwa/.
'use strict';
const CACHE = ${JSON.stringify(`${CACHE_PREFIX}static-${build}`)};
const OFFLINE = ${JSON.stringify(OFFLINE_PAGE)};
const PRECACHE = ${JSON.stringify(PRECACHE)};
const strategy = (${String(swStrategy)});
const cacheable = (${String(swCacheable)});

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(${JSON.stringify(CACHE_PREFIX)}) && key !== CACHE) await caches.delete(key);
      // Off, and switched off where an earlier worker turned it on: with it on, the browser sends
      // its preload for every navigation, also those this worker leaves alone, and then fetches
      // them again. An SSO callback sent twice spends its one-time code on the first and fails.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.disable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// Notifications of the maps this person may see (the bell), sent by the server through Web Push.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || 'Darkbeacon', {
        body: data.body || '',
        tag: data.tag,
        icon: ${JSON.stringify(PUSH_ICON)},
        badge: ${JSON.stringify(PUSH_BADGE)},
        data: { url: data.url || '/' },
        // An attack or a structure out of fuel stays on screen until someone looks.
        requireInteraction: data.severity === 'danger',
      });
      // Open pages refresh the bell at once.
      for (const client of await self.clients.matchAll({ type: 'window' }))
        client.postMessage({ type: 'NOTIFICATION' });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
        if (!('focus' in client)) continue;
        await client.focus();
        if ('navigate' in client) await client.navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const kind = strategy(event.request, self.location.origin);
  if (kind === 'static') event.respondWith(fromCache(event));
  else if (kind === 'navigate') event.respondWith(page(event));
  // Anything else is not intercepted: the browser fetches it as if there were no worker.
});

async function fromCache(event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(event.request);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (cacheable(response)) event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
  return response;
}

async function page(event) {
  try {
    const preloaded = await event.preloadResponse;
    if (preloaded) return preloaded;
    return await fetch(event.request);
  } catch (error) {
    const offline = await caches.match(OFFLINE, { cacheName: CACHE });
    if (offline) return offline;
    throw error;
  }
}
`;
}

/**
 * Served instead while the PWA is switched off (`PWA=off`): it replaces any worker a browser
 * installed earlier, drops its caches and unregisters itself. Pages are never reloaded for it.
 */
export function killSwitchScript(): string {
  return `// Darkbeacon service worker: switched off on this instance (PWA=off). It removes itself.
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(${JSON.stringify(CACHE_PREFIX)})) await caches.delete(key);
      await self.registration.unregister();
    })(),
  );
});
`;
}

/** Headers for `/sw.js`: never cached anywhere, allowed to control the whole origin. */
export const SW_HEADERS = {
  'content-type': 'text/javascript; charset=utf-8',
  'cache-control': 'no-cache, no-store, must-revalidate',
  'service-worker-allowed': '/',
} as const;
