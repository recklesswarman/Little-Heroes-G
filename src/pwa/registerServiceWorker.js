// Registers the vite-plugin-pwa (Workbox) service worker that replaced the
// hand-maintained public/sw.js. `registerType: 'autoUpdate'` in vite.config.js
// means a new deploy installs in the background, takes over with skipWaiting +
// clientsClaim, and the page reloads itself once onto the new build.
import { registerSW } from 'virtual:pwa-register';
import { reportError } from '../services/telemetryService.js';
import { queueRumEvent } from '../utils/rumQueue.js';

// Caches made by the old hand-written worker were named "little-heroes-<version>".
// Workbox only cleans up its own precaches, so remove the legacy ones once.
async function deleteLegacyCaches() {
  if (typeof caches === 'undefined') return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('little-heroes-')).map(k => caches.delete(k)));
  } catch (err) {
    console.warn('[PWA] Legacy cache cleanup skipped:', err);
  }
}

let registrationScheduled = false;
let installListenersWired = false;

function wireInstallLifecycleTelemetry() {
  if (installListenersWired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  installListenersWired = true;
  window.addEventListener('beforeinstallprompt', () => {
    queueRumEvent('pwa_install_prompt');
  });
  window.addEventListener('appinstalled', () => {
    queueRumEvent('pwa_installed', { outcome: 'success' });
  });
}

function scheduleOnIdle(fn) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => fn(), { timeout: 2000 });
  } else {
    window.setTimeout(fn, 0);
  }
}

export function registerServiceWorker() {
  if (typeof window === 'undefined') return;
  wireInstallLifecycleTelemetry();
  if (!('serviceWorker' in navigator)) return;
  if (registrationScheduled) return;
  registrationScheduled = true;

  const start = () => {
    deleteLegacyCaches();
    registerSW({
      immediate: true,
      onOfflineReady() {
        console.log('[PWA] Ready to work offline.');
        queueRumEvent('sw_offline_ready', { outcome: 'success' });
      },
      onNeedRefresh() {
        queueRumEvent('sw_update_found');
      },
      onRegisteredSW(swUrl, registration) {
        // Check for a fresh build every hour while the app stays open on a tablet.
        if (registration) {
          if (typeof registration.addEventListener === 'function') {
            registration.addEventListener('updatefound', () => {
              queueRumEvent('sw_update_found');
            });
          }
          setInterval(
            () => {
              queueRumEvent('sw_update_check');
              registration.update().catch((err) => reportError(err, { service: 'pwa', op: 'serviceWorker.update' }));
            },
            60 * 60 * 1000
          );
        }
      },
      onRegisterError(err) {
        console.warn('[PWA] Service Worker registration skipped:', err);
        reportError(err, { service: 'pwa', op: 'serviceWorker.register', severity: 'warning' });
      }
    });
  };

  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    scheduleOnIdle(start);
  } else {
    window.addEventListener('load', () => scheduleOnIdle(start), { once: true });
  }
}
