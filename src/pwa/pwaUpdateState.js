// Lightweight state container for prompted PWA updates (separate from
// virtual:pwa-register so UI components and Node tests can import it cleanly).
import { resolveCanonicalView } from '../routing/routeManifest.js';

export const ACTIVE_SESSION_VIEWS = Object.freeze(new Set([
  'battle',
  'bedtime_story',
  'dino_workout',
  'dance_party',
  'letter_sounds',
  'math_lab',
  'story_library',
  'fridge'
]));

const OFFLINE_APPLY_ERROR = 'You are offline right now. Connect to the internet and try again.';
const GENERIC_APPLY_ERROR = 'We could not finish updating just now. Please try again.';

let updateReady = false;
let updateDismissed = false;
let isApplyingUpdate = false;
let applyError = '';
let applyUpdateHandler = null;
const listeners = new Set();

function emit() {
  const snapshot = getPwaUpdateState();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch (err) {
      console.warn('[PWA] Update prompt listener error:', err);
    }
  }
}

export function getPwaUpdateState() {
  return {
    updateReady,
    dismissed: updateDismissed,
    isApplying: isApplyingUpdate,
    error: applyError
  };
}

export function isPwaUpdatePromptVisible() {
  return updateReady && !updateDismissed;
}

export function isPwaUpdateDismissed() {
  return updateReady && updateDismissed;
}

export function isSafeUpdateIdleBoundary({
  isOnline = (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  activeView = '',
  hasActiveTimer = false,
  hasActiveRoutine = false,
  hasOpenModal = false,
  hasDirtyForm = false,
  isInOnboarding = false
} = {}) {
  if (isOnline === false) return false;
  if (hasActiveTimer || hasActiveRoutine || hasOpenModal || hasDirtyForm || isInOnboarding) {
    return false;
  }
  const normalizedView = String(activeView || '').trim();
  if (normalizedView) {
    const canonical = resolveCanonicalView(normalizedView);
    if (ACTIVE_SESSION_VIEWS.has(canonical) || ACTIVE_SESSION_VIEWS.has(normalizedView.toLowerCase())) {
      return false;
    }
  }
  return true;
}

export function subscribePwaUpdate(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setPwaUpdateHandler(handler) {
  applyUpdateHandler = typeof handler === 'function' ? handler : null;
}

export function notifyUpdateReady(handler) {
  if (typeof handler === 'function') {
    applyUpdateHandler = handler;
  }
  updateReady = true;
  updateDismissed = false;
  isApplyingUpdate = false;
  applyError = '';
  emit();
}

export function dismissPendingUpdate() {
  if (!updateReady) return;
  updateDismissed = true;
  applyError = '';
  emit();
}

export async function applyPendingUpdate() {
  if (isApplyingUpdate) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    updateDismissed = false;
    applyError = OFFLINE_APPLY_ERROR;
    emit();
    return false;
  }
  isApplyingUpdate = true;
  applyError = '';
  emit();
  try {
    if (typeof applyUpdateHandler === 'function') {
      await applyUpdateHandler(true);
      return true;
    }
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
      return true;
    }
    isApplyingUpdate = false;
    emit();
    return false;
  } catch (err) {
    isApplyingUpdate = false;
    updateDismissed = false;
    applyError = GENERIC_APPLY_ERROR;
    emit();
    console.warn('[PWA] Failed to apply waiting update:', err);
    return false;
  }
}

export async function tryApplyPendingUpdateAtSafeBoundary(context = {}) {
  if (!updateReady || isApplyingUpdate) return false;
  if (!isSafeUpdateIdleBoundary(context)) return false;
  return applyPendingUpdate();
}

export function resetPwaUpdateStateForTest() {
  updateReady = false;
  updateDismissed = false;
  isApplyingUpdate = false;
  applyError = '';
  applyUpdateHandler = null;
  listeners.clear();
}
