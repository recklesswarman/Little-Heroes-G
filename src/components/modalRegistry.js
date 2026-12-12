/**
 * src/components/modalRegistry.js
 *
 * Lazy modal & widget registry so closed modals (LandingAuthModal, RewardModal,
 * ParentLockModal, HouseholdLinkModal, PetSelectionModal, PetLockerModal,
 * MysterySurpriseModal, HygieneReminderModal, LiveRexWidget, GiftCrateModal)
 * are code-split out of the cold-start main entry bundle and loaded only when
 * their open state or trigger event fires.
 */

import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';

const LOADERS = {
  landing_auth: () => import('./LandingAuthModal.js'),
  reward: () => import('./RewardModal.js'),
  parent_lock: () => import('./ParentLockModal.js'),
  household_link: () => import('./HouseholdLinkModal.js'),
  pet_selection: () => import('./PetSelectionModal.js'),
  onboarding_wizard: () => import('./OnboardingWizardModal.js'),
  pet_locker: () => import('./PetLockerModal.js'),
  mystery_surprise: () => import('./MysterySurpriseModal.js'),
  hygiene_reminder: () => import('./HygieneReminderModal.js'),
  live_rex: () => import('./LiveRexWidget.js'),
  gift_crate: () => import('./GiftCrateModal.js')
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
      return mod;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, req);
  return req;
}

const awaitingRender = new Set();

/**
 * Triggers a lazy load for a modal if not already loaded, and calls onReady()
 * (typically renderApp) once it arrives.
 */
export function requestModal(key, onReady) {
  if (loaded.has(key) || awaitingRender.has(key)) return;
  awaitingRender.add(key);
  loadModal(key)
    .catch((err) => console.warn(`Couldn't load modal ${key}:`, err))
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
 * Lightweight placeholder for the floating Live Rex button rendered before
 * LiveRexWidget.js loads. Uses identical DOM IDs, positioning, and styling so
 * there is zero visual shift, and loads LiveRexWidget.js on first tap.
 */
export function renderLiveRexShellPlaceholder() {
  const activePet = store.getActivePet?.() || { id: 'rex', name: 'Rex the Dino', avatar: 'assets/pets/rex.webp' };
  const petName = escapeHtml(activePet.name || 'Rex the Dino');
  const petAvatar = escapeHtml(safeImageUrl(activePet.avatar || `assets/pets/${activePet.key || 'rex'}.webp`));

  return `
    <div id="live-rex-container" class="fixed bottom-20 right-3 sm:bottom-24 sm:right-5 z-50 flex items-center justify-center select-none">
      <button
        id="live-rex-floating-btn"
        type="button"
        aria-label="Tap ${petName} for a hero cheer"
        title="Tap ${petName}"
        class="relative w-12 h-12 sm:w-13 sm:h-13 rounded-full bg-[#09141e] border-3 border-[#10b981]/80 hover:border-[#00d2d3] shadow-[0_6px_16px_rgba(0,0,0,0.55)] hover:scale-105 flex items-center justify-center p-0.5 transition-all duration-200 active:scale-90 cursor-pointer group"
      >
        <span
          id="live-rex-speaking-rings"
          class="absolute -inset-1.5 rounded-full border-2 border-[#00d2d3] pointer-events-none transition-opacity duration-200 opacity-0"
        ></span>
        <div class="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[#0f2334] pointer-events-none">
          <img src="${petAvatar}" alt="${petName}" class="w-full h-full object-cover pointer-events-none" />
        </div>
        <div
          id="live-rex-status-badge"
          class="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] shadow-md border-2 border-[#09141e] pointer-events-none transition-all bg-[#10b981] text-slate-950 group-hover:bg-[#ffb961]"
        >
          <span class="material-symbols-outlined text-[12px]">pets</span>
        </div>
      </button>
    </div>
  `;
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
