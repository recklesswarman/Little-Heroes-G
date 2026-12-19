// Registers the vite-plugin-pwa (Workbox) service worker that replaced the
// hand-maintained public/sw.js. `registerType: 'prompt'` in vite.config.js
// means a new deploy installs in the background and waits until the user
// confirms via the non-blocking "Update ready" prompt before activating.
import { registerSW } from 'virtual:pwa-register';
import {
  setPwaUpdateHandler,
  notifyUpdateReady,
  getPwaUpdateState,
  isPwaUpdatePromptVisible,
  subscribePwaUpdate,
  applyPendingUpdate,
  dismissPendingUpdate
} from './pwaUpdateState.js';
import { reportError } from '../services/telemetryService.js';

export {
  getPwaUpdateState,
  isPwaUpdatePromptVisible,
  subscribePwaUpdate,
  notifyUpdateReady,
  applyPendingUpdate,
  dismissPendingUpdate
};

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

function scheduleOnIdle(fn) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => fn(), { timeout: 2000 });
  } else {
    window.setTimeout(fn, 0);
  }
}

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (registrationScheduled) return;
  registrationScheduled = true;

  const start = () => {
    deleteLegacyCaches();
    let updateSW = null;
    updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        console.log('[PWA] New version ready; waiting for user confirmation.');
        notifyUpdateReady(updateSW);
      },
      onOfflineReady() {
        console.log('[PWA] Ready to work offline.');
      },
      onRegisteredSW(swUrl, registration) {
        // Check for a fresh build every hour while the app stays open on a tablet.
        if (registration) {
          setInterval(
            () => registration.update().catch((err) => reportError(err, { service: 'pwa', op: 'serviceWorker.update' })),
            60 * 60 * 1000
          );
        }
      },
      onRegisterError(err) {
        console.warn('[PWA] Service Worker registration skipped:', err);
        reportError(err, { service: 'pwa', op: 'serviceWorker.register', severity: 'warning' });
      }
    });
    setPwaUpdateHandler(updateSW);
  };

  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    scheduleOnIdle(start);
  } else {
    window.addEventListener('load', () => scheduleOnIdle(start), { once: true });
  }
}
