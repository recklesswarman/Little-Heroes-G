// Lightweight state container for prompted PWA updates (separate from
// virtual:pwa-register so UI components and Node tests can import it cleanly).

let updateReady = false;
let updateDismissed = false;
let isApplyingUpdate = false;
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
    isApplying: isApplyingUpdate
  };
}

export function isPwaUpdatePromptVisible() {
  return updateReady && !updateDismissed;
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
  emit();
}

export function dismissPendingUpdate() {
  if (!updateReady) return;
  updateDismissed = true;
  emit();
}

export async function applyPendingUpdate() {
  if (isApplyingUpdate) return false;
  isApplyingUpdate = true;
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
    return false;
  } catch (err) {
    isApplyingUpdate = false;
    emit();
    console.warn('[PWA] Failed to apply waiting update:', err);
    return false;
  }
}

export function resetPwaUpdateStateForTest() {
  updateReady = false;
  updateDismissed = false;
  isApplyingUpdate = false;
  applyUpdateHandler = null;
  listeners.clear();
}
