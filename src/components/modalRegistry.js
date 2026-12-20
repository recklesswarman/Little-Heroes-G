/**
 * src/components/modalRegistry.js
 *
 * Lazy modal & widget registry so closed modals (LandingAuthModal, RewardModal,
 * ParentLockModal, HouseholdLinkModal, PetSelectionModal, PetLockerModal,
 * MysterySurpriseModal, LiveRexWidget, GiftCrateModal)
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
  preview_overlay: () => import('./PreviewOverlay.js'),
  update_ready_prompt: () => import('./UpdateReadyPrompt.js')
};

export const LAZY_MODAL_KEYS = Object.freeze(Object.keys(LOADERS));

const loaded = new Map();
const pending = new Map();
const initialized = new Set();

export function loadedModal(key) {
  return loaded.get(key) || null;
}

export function loadModal(key) {
  if (loaded.has(key)) return Promise.resolve(loaded.get(key));
  if (pending.has(key)) return pending.get(key);
  const loader = LOADERS[key];
  if (!loader) return Promise.reject(new Error(`Unknown modal: ${key}`));
  const req = loader()
    .then((mod) => {
      if (!mod || typeof mod !== 'object') throw new Error(`Modal ${key} failed to load`);
      loaded.set(key, mod);
      if (key === 'live_rex') setLoadedLiveRexModule(mod);
      return mod;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, req);
  return req;
}

const awaitingRender = new Set();
// Last failed load time per modal. requestModal() is called from every render, so
// without a pause a chunk that can't load (offline before it was ever cached) would
// be re-requested in a tight render -> fail -> render loop.
const failedAt = new Map();
const RETRY_AFTER_FAILURE_MS = 15000;
let onlineRetryWired = false;

/** True when the last attempt to load this modal failed. */
export function modalLoadFailed(key) {
  return failedAt.has(key);
}

/**
 * Triggers a lazy load for a modal if not already loaded, and calls onReady()
 * (typically renderApp) once it arrives.
 */
export function requestModal(key, onReady) {
  if (loaded.has(key) || awaitingRender.has(key)) return;
  const lastFailure = failedAt.get(key);
  if (lastFailure && Date.now() - lastFailure < RETRY_AFTER_FAILURE_MS) return;
  awaitingRender.add(key);
  loadModal(key)
    .then(() => {
      failedAt.delete(key);
    })
    .catch((err) => {
      failedAt.set(key, Date.now());
      console.warn(`Couldn't load modal ${key}:`, err);
      if (!onlineRetryWired && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        onlineRetryWired = true;
        window.addEventListener('online', () => {
          onlineRetryWired = false;
          failedAt.clear();
          if (typeof onReady === 'function') onReady();
        }, { once: true });
      }
    })
    .finally(() => {
      awaitingRender.delete(key);
      if (typeof onReady === 'function') onReady();
    });
}

let eventBridgeWired = false;

/**
 * Wires lightweight window event bridges for event-driven modals (ParentLockModal
 * and HouseholdLinkModal) so their modules don't load until a user actually taps
 * the Parent Portal lock or Household Sync button.
 */
export function initLazyModalEventBridges(onReady) {
  if (eventBridgeWired || typeof window === 'undefined') return;
  eventBridgeWired = true;

  window.addEventListener('open-parent-modal', (ev) => {
    if (initialized.has('parent_lock')) return;
    loadModal('parent_lock')
      .then((mod) => {
        if (!initialized.has('parent_lock')) {
          initialized.add('parent_lock');
          mod.initParentLockModal?.();
          // Re-dispatch so ParentLockModal's own listener opens the modal immediately
          window.dispatchEvent(new CustomEvent('open-parent-modal', { detail: ev?.detail }));
        }
        if (typeof onReady === 'function') onReady();
      })
      .catch((err) => console.warn('Failed to load ParentLockModal:', err));
  });

  window.addEventListener('open-household-modal', (ev) => {
    if (initialized.has('household_link')) return;
    loadModal('household_link')
      .then((mod) => {
        if (!initialized.has('household_link')) {
          initialized.add('household_link');
          mod.initHouseholdModal?.();
          window.dispatchEvent(new CustomEvent('open-household-modal', { detail: ev?.detail }));
        }
        if (typeof onReady === 'function') onReady();
      })
      .catch((err) => console.warn('Failed to load HouseholdLinkModal:', err));
  });
}

/**
 * Attaches a one-shot click handler to the placeholder Live Rex button so tapping
 * before LiveRexWidget.js finishes loading seamlessly loads it and forwards the tap.
 */
export function attachLiveRexShellListener(onReady) {
  const btn = document.getElementById('live-rex-floating-btn');
  if (!btn || btn.dataset.lazyBound === '1') return;
  btn.dataset.lazyBound = '1';
  btn.addEventListener('click', () => {
    loadModal('live_rex')
      .then(() => {
        if (typeof onReady === 'function') onReady();
        const upgraded = document.getElementById('live-rex-floating-btn');
        if (upgraded && upgraded !== btn) upgraded.click();
      })
      .catch((err) => console.warn('Failed to load LiveRexWidget:', err));
  });
}
