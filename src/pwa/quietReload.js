// A new release needs one reload. It waits until nobody is in the middle of something: a battle, a story, a game,
// a half-filled page. A tab that meets a missing file before that is reloaded by main.js (vite:preloadError).
import { resolveCanonicalView } from '../routing/routeManifest.js';

// Only pages where nothing can be lost.
const CALM_VIEWS = new Set(['dashboard', 'world_map', 'pet_sanctuary', 'shop', 'profile', 'hero_hq', 'fridge']);
const UNTOUCHED_MS = 20_000;
const CHECK_MS = 5_000;

export function isQuiet({ view, hasDialog, isHidden, isOnline, untouchedMs }) {
  if (!isOnline || hasDialog || !CALM_VIEWS.has(resolveCanonicalView(view))) return false;
  return isHidden || untouchedMs >= UNTOUCHED_MS;
}

let isWaiting = false;

/** Reloads at the first quiet moment. Asking again while it waits changes nothing. */
export function reloadWhenQuiet({ getView, reload = () => window.location.reload() }) {
  if (isWaiting) return;
  isWaiting = true;
  let touchedAt = Date.now();
  const touched = () => { touchedAt = Date.now(); };
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, touched, { capture: true, passive: true });
  const timer = setInterval(() => {
    const quiet = isQuiet({
      view: getView(),
      hasDialog: Boolean(document.querySelector('#arcade-modal-root, [aria-modal="true"]')),
      isHidden: document.visibilityState === 'hidden',
      isOnline: navigator.onLine !== false,
      untouchedMs: Date.now() - touchedAt
    });
    if (!quiet) return;
    clearInterval(timer);
    reload();
  }, CHECK_MS);
}
