/**
 * src/components/modalRegistry.js
 *
 * On-demand loader for modals and floating widgets modeled on src/views/viewRegistry.js.
 * Closed modals stay out of the initial entry chunk and are fetched the first time they
 * open (or on post-mount idle for the floating Live Rex widget).
 */

const LOADERS = {
  reward: () => import('./RewardModal.js'),
  parent_lock: () => import('./ParentLockModal.js'),
  household_link: () => import('./HouseholdLinkModal.js'),
  pet_selection: () => import('./PetSelectionModal.js'),
  onboarding_wizard: () => import('./OnboardingWizardModal.js'),
  pet_locker: () => import('./PetLockerModal.js'),
  mystery_surprise: () => import('./MysterySurpriseModal.js'),
  hygiene_reminder: () => import('./HygieneReminderModal.js'),
  gift_crate: () => import('./GiftCrateModal.js'),
  live_rex: () => import('./LiveRexWidget.js')
};

export const LAZY_MODAL_KEYS = Object.freeze(Object.keys(LOADERS));

const loaded = new Map();
const pending = new Map();
const failed = new Map();

/** The modal's module if it has been loaded, otherwise null. */
export function loadedModal(key) {
  return loaded.get(key) || null;
}

/** True when the last attempt to load the modal failed (and no retry has started since). */
export function modalLoadFailed(key) {
  return failed.has(key);
}

/** Loads a modal's module once; repeated calls share the same request. */
export function loadModal(key) {
  if (loaded.has(key)) return Promise.resolve(loaded.get(key));
  if (pending.has(key)) return pending.get(key);
  const loader = LOADERS[key];
  if (!loader) return Promise.reject(new Error(`Unknown modal: ${key}`));
  failed.delete(key);
  const request = loader()
    .then((mod) => {
      if (!mod || typeof mod !== 'object') throw new Error(`The ${key} modal did not load`);
      loaded.set(key, mod);
      return mod;
    })
    .catch((err) => {
      failed.set(key, err);
      throw err;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, request);
  return request;
}
