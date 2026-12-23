/**
 * src/components/modalRegistry.js
 *
 * Lazy modal & widget registry so closed modals (LandingAuthModal, RewardModal,
 * ParentLockModal, HouseholdLinkModal, PetSelectionModal, PetLockerModal,
 * MysterySurpriseModal, LiveRexWidget, GiftCrateModal, ChorePhotoProofModal)
 * are code-split out of the cold-start main entry bundle and loaded only when
 * their open state or trigger event fires.
 */

import { renderLiveRexShellPlaceholder, setLoadedLiveRexModule } from './liveRexShell.js';
import { reportError } from '../services/telemetryService.js';
export { renderLiveRexShellPlaceholder };

// CSS that only a modal/widget uses ships with its lazy chunk: the loader waits for the
// stylesheet in parallel so the first open renders fully styled, while a failed CSS fetch
// never blocks the modal. Plain Node tests have !import.meta.env and skip raw .css imports.
function withModalStyles(loadModalMod, loadStyles) {
  if (!import.meta.env) return loadModalMod();
  return Promise.all([
    loadModalMod(),
    loadStyles().catch((err) => {
      reportError(err, { service: 'modalRegistry', op: 'loadModalStyles' });
    })
  ]).then(([mod]) => mod);
}

const LOADERS = {
  landing_auth: () => withModalStyles(() => import('./LandingAuthModal.js'), () => import('../styles/landingAuthModal.css')),
  reward: () => withModalStyles(() => import('./RewardModal.js'), () => import('../styles/rewardModal.css')),
  feedback_notice: () => withModalStyles(() => import('./FeedbackNoticeModal.js'), () => import('../styles/feedbackNoticeModal.css')),
  parent_lock: () => withModalStyles(() => import('./ParentLockModal.js'), () => import('../styles/parentLockModal.css')),
  household_link: () => withModalStyles(() => import('./HouseholdLinkModal.js'), () => import('../styles/householdLinkModal.css')),
  pet_selection: () => withModalStyles(() => import('./PetSelectionModal.js'), () => import('../styles/petSelectionModal.css')),
  onboarding_wizard: () => withModalStyles(() => import('./OnboardingWizardModal.js'), () => import('../styles/onboardingWizardModal.css')),
  pet_locker: () => withModalStyles(() => import('./PetLockerModal.js'), () => import('../styles/petLockerModal.css')),
  mystery_surprise: () => withModalStyles(() => import('./MysterySurpriseModal.js'), () => import('../styles/mysterySurpriseModal.css')),
  live_rex: () => withModalStyles(() => import('./LiveRexWidget.js'), () => import('../styles/liveRexWidget.css')),
  gift_crate: () => withModalStyles(() => import('./GiftCrateModal.js'), () => import('../styles/giftCrateModal.css')),
  chore_photo_proof: () => withModalStyles(() => import('./ChorePhotoProofModal.js'), () => import('../styles/chorePhotoProofModal.css')),
  preview_overlay: () => import('./PreviewOverlay.js'),
  update_ready_prompt: () => import('./UpdateReadyPrompt.js')
};

export const LAZY_MODAL_KEYS = Object.freeze(Object.keys(LOADERS));

export const MODAL_LABELS = Object.freeze({
  landing_auth: 'sign-in',
  reward: 'your reward',
  feedback_notice: 'this message',
  parent_lock: 'the Parent Portal',
  household_link: 'Household Sync',
  pet_selection: 'pet selection',
  onboarding_wizard: 'hero setup',
  pet_locker: 'the Pet Locker',
  mystery_surprise: 'the Mystery Surprise',
  live_rex: 'Live Rex',
  gift_crate: 'your gift crate',
  chore_photo_proof: 'photo proof',
  preview_overlay: 'preview mode',
  update_ready_prompt: 'the app update'
});

export const RETRY_AFTER_FAILURE_MS = 15000;
export const LOADING_DIALOG_DELAY_MS = 250;

const loaded = new Map();
const pending = new Map();
const initialized = new Set();
const modalStates = new Map(); // key -> 'idle' | 'loading' | 'loaded' | 'failed'
const awaitingRender = new Set();
// Last failed load time per modal. requestModal() is called from every render, so
// without a pause a chunk that can't load (offline before it was ever cached) would
// be re-requested in a tight render -> fail -> render loop.
const failedAt = new Map();
const loadingTimers = new Map();
const loadingVisible = new Set();
const dismissed = new Set();
// Preserved trigger payloads for event-driven modals (parent_lock, household_link,
// live_rex, chore_photo_proof) so explicit Retry replays the original action.
const activeEventTriggers = new Map(); // key -> { payload, buttonEl, token }
const requestGeneration = new Map(); // key -> monotonically increasing counter
const loaderOverrides = new Map(); // test-only overrides

let onlineRetryWired = false;
let eventBridgeWired = false;
let registeredOnReady = null;

function notifyReady(onReady) {
  const cb = typeof onReady === 'function' ? onReady : registeredOnReady;
  if (typeof cb === 'function') cb();
}

function clearLoadingTimer(key) {
  const timer = loadingTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    loadingTimers.delete(key);
  }
}

function scheduleLoadingFallback(key, onReady) {
  clearLoadingTimer(key);
  const timer = setTimeout(() => {
    loadingTimers.delete(key);
    if (getModalState(key) === 'loading' && !dismissed.has(key)) {
      loadingVisible.add(key);
      notifyReady(onReady);
    }
  }, LOADING_DIALOG_DELAY_MS);
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }
  loadingTimers.set(key, timer);
}

function wireOnlineRetry(onReady) {
  if (onlineRetryWired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  onlineRetryWired = true;
  window.addEventListener('online', () => {
    onlineRetryWired = false;
    for (const key of failedAt.keys()) {
      if (!loaded.has(key) && modalStates.get(key) === 'failed') {
        modalStates.set(key, 'idle');
      }
    }
    failedAt.clear();
    notifyReady(onReady);
  }, { once: true });
}

export function getModalLabel(key) {
  return MODAL_LABELS[key] || 'this window';
}

/** Explicit load state for a modal key: 'idle' | 'loading' | 'loaded' | 'failed'. */
export function getModalState(key) {
  if (loaded.has(key)) return 'loaded';
  return modalStates.get(key) || 'idle';
}

export function loadedModal(key) {
  return loaded.get(key) || null;
}

/** True when the last attempt to load this modal failed. */
export function modalLoadFailed(key) {
  return failedAt.has(key) || modalStates.get(key) === 'failed';
}

export function loadModal(key, options = {}) {
  if (loaded.has(key)) {
    modalStates.set(key, 'loaded');
    return Promise.resolve(loaded.get(key));
  }
  if (pending.has(key)) return pending.get(key);
  const loader = loaderOverrides.get(key) || LOADERS[key];
  if (!loader) return Promise.reject(new Error(`Unknown modal: ${key}`));
  const opPrefix = options?.op || 'loadModal';
  const silent = options?.silent === true;
  modalStates.set(key, 'loading');
  let loaderPromise;
  try {
    loaderPromise = Promise.resolve(loader());
  } catch (syncErr) {
    loaderPromise = Promise.reject(syncErr);
  }
  const req = loaderPromise
    .then((mod) => {
      if (!mod || typeof mod !== 'object') throw new Error(`Modal ${key} failed to load`);
      loaded.set(key, mod);
      modalStates.set(key, 'loaded');
      failedAt.delete(key);
      dismissed.delete(key);
      clearLoadingTimer(key);
      loadingVisible.delete(key);
      if (key === 'live_rex') setLoadedLiveRexModule(mod);
      return mod;
    })
    .catch((err) => {
      modalStates.set(key, 'failed');
      failedAt.set(key, Date.now());
      clearLoadingTimer(key);
      loadingVisible.delete(key);
      if (!silent) {
        reportError(err, { service: 'modalRegistry', op: `${opPrefix}:${key}` });
      }
      throw err;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, req);
  return req;
}

/**
 * Triggers a lazy load for a state-driven modal if not already loaded, and calls
 * onReady() (typically renderApp) once it arrives or fails.
 */
export function requestModal(key, onReady, { force = false } = {}) {
  if (typeof onReady === 'function') registeredOnReady = onReady;
  if (loaded.has(key) || awaitingRender.has(key)) return;
  if (!force) {
    if (dismissed.has(key)) return;
    const lastFailure = failedAt.get(key);
    if (lastFailure && Date.now() - lastFailure < RETRY_AFTER_FAILURE_MS) return;
  } else {
    failedAt.delete(key);
    dismissed.delete(key);
  }
  awaitingRender.add(key);
  if (force) {
    clearLoadingTimer(key);
    loadingVisible.add(key);
  } else {
    scheduleLoadingFallback(key, onReady);
  }
  loadModal(key, { op: force ? 'retryModal' : 'loadModal' })
    .catch((err) => {
      console.warn(`Couldn't load modal ${key}:`, err);
      wireOnlineRetry(onReady);
    })
    .finally(() => {
      awaitingRender.delete(key);
      clearLoadingTimer(key);
      notifyReady(onReady);
    });
}

function replayEventModal(key, mod, payload, { onReady, buttonEl } = {}) {
  if (key === 'parent_lock') {
    if (!initialized.has('parent_lock')) {
      initialized.add('parent_lock');
      mod.initParentLockModal?.();
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('open-parent-modal', { detail: payload?.detail }));
    }
    notifyReady(onReady);
    return;
  }

  if (key === 'household_link') {
    if (!initialized.has('household_link')) {
      initialized.add('household_link');
      mod.initHouseholdModal?.();
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('open-household-modal', { detail: payload?.detail }));
    }
    notifyReady(onReady);
    return;
  }

  if (key === 'live_rex') {
    notifyReady(onReady);
    const upgraded = typeof document !== 'undefined' ? document.getElementById('live-rex-floating-btn') : null;
    if (upgraded && upgraded !== buttonEl) upgraded.click();
    return;
  }

  if (key === 'chore_photo_proof') {
    // Re-render first so any loading/retry fallback dialog unmounts cleanly before
    // ChorePhotoProofModal mounts onto document.body and captures the opener.
    notifyReady(onReady);
    mod.chorePhotoProofModal?.open(payload);
  }
}

function triggerEventModal(key, payload, { onReady, isRetry = false, buttonEl = null } = {}) {
  if (typeof onReady === 'function') registeredOnReady = onReady;
  const existing = loaded.get(key);
  if (existing) {
    activeEventTriggers.delete(key);
    dismissed.delete(key);
    clearLoadingTimer(key);
    loadingVisible.delete(key);
    replayEventModal(key, existing, payload, { onReady, buttonEl });
    return Promise.resolve(existing);
  }

  failedAt.delete(key);
  dismissed.delete(key);
  const token = (requestGeneration.get(key) || 0) + 1;
  requestGeneration.set(key, token);
  activeEventTriggers.set(key, { payload, buttonEl, token });
  if (isRetry) {
    clearLoadingTimer(key);
    loadingVisible.add(key);
  } else {
    scheduleLoadingFallback(key, onReady);
  }

  return loadModal(key, { op: isRetry ? 'retryModal' : 'loadModal' })
    .then((mod) => {
      clearLoadingTimer(key);
      if (requestGeneration.get(key) !== token) {
        return mod;
      }
      activeEventTriggers.delete(key);
      replayEventModal(key, mod, payload, { onReady, buttonEl });
      return mod;
    })
    .catch((err) => {
      clearLoadingTimer(key);
      console.warn(`Failed to load ${key}:`, err);
      wireOnlineRetry(onReady);
      notifyReady(onReady);
      return null;
    });
}

/**
 * Opens ChorePhotoProofModal through the shared modal registry so load failures
 * show the unified retry dialog and preserve the target chore/habit item.
 */
export function openChorePhotoProofModal(item, onReady) {
  return triggerEventModal('chore_photo_proof', item, { onReady });
}

/**
 * Forces an immediate retry for a failed modal, bypassing RETRY_AFTER_FAILURE_MS
 * and replaying the saved trigger payload for event-driven modals.
 */
export function retryModal(key, onReady) {
  if (!key) return;
  if (typeof onReady === 'function') registeredOnReady = onReady;
  failedAt.delete(key);
  dismissed.delete(key);
  if (!loaded.has(key)) {
    clearLoadingTimer(key);
    loadingVisible.add(key);
  }
  if (activeEventTriggers.has(key)) {
    const entry = activeEventTriggers.get(key);
    triggerEventModal(key, entry.payload, {
      onReady,
      isRetry: true,
      buttonEl: entry.buttonEl
    });
    return;
  }
  requestModal(key, onReady, { force: true });
}

/**
 * Dismisses the active fallback dialog for a modal key, clearing failure state
 * and cancelling any pending event-driven replay.
 */
export function dismissModalFallback(key) {
  if (!key) return;
  requestGeneration.set(key, (requestGeneration.get(key) || 0) + 1);
  activeEventTriggers.delete(key);
  clearLoadingTimer(key);
  loadingVisible.delete(key);
  failedAt.delete(key);
  if (!loaded.has(key)) {
    modalStates.set(key, 'idle');
  }
  dismissed.add(key);
}

/** Clears dismissal suppression once a state-driven modal is no longer requested. */
export function noteModalNotNeeded(key) {
  if (key) dismissed.delete(key);
}

/**
 * Returns the active fallback descriptor ({ key, status, label }) if any event-driven
 * or currently needed state-driven modal has failed or is loading past the short delay.
 */
export function getActiveModalFallback(neededStateKeys = []) {
  // Prefer failed modals over loading modals so errors are never hidden behind a spinner.
  for (const key of activeEventTriggers.keys()) {
    if (!loaded.has(key) && getModalState(key) === 'failed') {
      return { key, status: 'failed', label: getModalLabel(key) };
    }
  }
  for (const key of neededStateKeys) {
    if (!loaded.has(key) && !dismissed.has(key) && getModalState(key) === 'failed') {
      return { key, status: 'failed', label: getModalLabel(key) };
    }
  }
  for (const key of activeEventTriggers.keys()) {
    if (!loaded.has(key) && getModalState(key) === 'loading' && loadingVisible.has(key)) {
      return { key, status: 'loading', label: getModalLabel(key) };
    }
  }
  for (const key of neededStateKeys) {
    if (!loaded.has(key) && !dismissed.has(key) && getModalState(key) === 'loading' && loadingVisible.has(key)) {
      return { key, status: 'loading', label: getModalLabel(key) };
    }
  }
  return null;
}

/**
 * Wires lightweight window event bridges for event-driven modals (ParentLockModal
 * and HouseholdLinkModal) so their modules don't load until a user actually taps
 * the Parent Portal lock or Household Sync button.
 */
export function initLazyModalEventBridges(onReady) {
  if (typeof onReady === 'function') registeredOnReady = onReady;
  if (eventBridgeWired || typeof window === 'undefined') return;
  eventBridgeWired = true;

  window.addEventListener('open-parent-modal', (ev) => {
    if (initialized.has('parent_lock')) return;
    triggerEventModal('parent_lock', { detail: ev?.detail }, { onReady: registeredOnReady });
  });

  window.addEventListener('open-household-modal', (ev) => {
    if (initialized.has('household_link')) return;
    triggerEventModal('household_link', { detail: ev?.detail }, { onReady: registeredOnReady });
  });

  window.addEventListener('open-chore-photo-proof', (ev) => {
    const detail = ev?.detail;
    if (detail && typeof detail === 'object' && 'handled' in detail && 'item' in detail) {
      detail.handled = true;
      openChorePhotoProofModal(detail.item, registeredOnReady);
      return;
    }
    openChorePhotoProofModal(detail, registeredOnReady);
  });
}

/**
 * Attaches a one-shot click handler to the placeholder Live Rex button so tapping
 * before LiveRexWidget.js finishes loading seamlessly loads it and forwards the tap.
 */
export function attachLiveRexShellListener(onReady) {
  if (typeof onReady === 'function') registeredOnReady = onReady;
  const btn = document.getElementById('live-rex-floating-btn');
  if (!btn || btn.dataset.lazyBound === '1') return;
  btn.dataset.lazyBound = '1';
  btn.addEventListener('click', () => {
    triggerEventModal('live_rex', { source: 'shell-button' }, { onReady: registeredOnReady, buttonEl: btn });
  });
}

/** Test-only helper to override a modal loader deterministically. */
export function setModalLoaderForTests(key, loaderFn) {
  if (typeof loaderFn === 'function') {
    loaderOverrides.set(key, loaderFn);
  } else {
    loaderOverrides.delete(key);
  }
}

/** Test-only helper to reset registry state between isolated test cases. */
export function resetModalRegistryForTests() {
  for (const timer of loadingTimers.values()) {
    clearTimeout(timer);
  }
  loadingTimers.clear();
  loaded.clear();
  pending.clear();
  initialized.clear();
  modalStates.clear();
  awaitingRender.clear();
  failedAt.clear();
  loadingVisible.clear();
  dismissed.clear();
  activeEventTriggers.clear();
  requestGeneration.clear();
  loaderOverrides.clear();
  onlineRetryWired = false;
  eventBridgeWired = false;
  registeredOnReady = null;
}
