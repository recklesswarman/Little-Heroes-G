// Self-destructing Service Worker for retired origins (GitHub Pages & Classic Firebase Hosting).
// Replaces any previously installed PWA worker, clears stale caches, unregisters itself,
// and navigates open tabs to the canonical Firebase App Hosting URL.
const CANONICAL_ORIGIN = 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';

function ignoreExpectedError(reason, err) {
  void reason;
  void err;
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch (err) {
      ignoreExpectedError('cache storage may be unavailable during retired worker cleanup', err);
    }
    try {
      await self.registration.unregister();
    } catch (err) {
      ignoreExpectedError('retired service worker may already be unregistered', err);
    }
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.navigate) {
          client.navigate(CANONICAL_ORIGIN + '/').catch((err) => {
            ignoreExpectedError('client tab may close or reject cross-origin navigation', err);
          });
        }
      }
    } catch (err) {
      ignoreExpectedError('client enumeration may fail during retired worker shutdown', err);
    }
  })());
});
