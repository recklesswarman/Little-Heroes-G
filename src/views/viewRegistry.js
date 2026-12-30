/**
 * src/views/viewRegistry.js
 *
 * Screen-by-screen loading. Every screen except the Dashboard (the one most launches open on)
 * is its own script file, fetched the first time the screen is opened, so the first load only
 * downloads the app shell and the Dashboard. The service worker precaches every file after the
 * first visit, so later opens (and offline opens) come from the cache.
 *
 * main.js renders synchronously: it asks loadedView(key) for the module, and when the screen
 * isn't loaded yet it shows a short loading card, calls loadView(key) and renders again once it
 * arrives.
 */

import { ensureCatalog } from '../state/storeCatalogs.js';
import { store } from '../state/store.js';
import { resolveCanonicalView, getViewTitle as resolveViewTitle } from '../routing/routeManifest.js';
import { reportError } from '../services/telemetryService.js';

// CSS that only one screen uses ships with that screen's chunk: the loader waits for the
// stylesheet too, so the first render is already styled (no unstyled flash). A stylesheet that
// fails to load never blocks the screen. Vite builds only: plain Node (scratch tests) can't
// import .css files, and there import.meta.env is undefined.
function withViewStyles(loadScreen, loadStyles) {
  if (!import.meta.env) return loadScreen();
  return Promise.all([
    loadScreen(),
    loadStyles().catch((err) => {
      reportError(err, { service: 'viewRegistry', op: 'loadViewStyles' });
    })
  ]).then(([mod]) => mod);
}

const LOADERS = {
  world_map: () => withViewStyles(() => import('./WorldAdventureMapView.js'), () => import('../styles/worldMap.css')),
  pet_sanctuary: () => withViewStyles(() => import('./PetSanctuaryView.js'), () => import('../styles/petSanctuary.css')),
  dino_workout: () => withViewStyles(() => import('./DinoWorkoutView.js'), () => import('../styles/dinoWorkout.css')),
  shop: () => withViewStyles(() => import('./ShopView.js'), () => import('../styles/shop.css')),
  battle: () => withViewStyles(() => import('./BattleView.js'), () => import('../styles/battle.css')),
  dance_party: () => withViewStyles(() => import('./DancePartyView.js'), () => import('../styles/danceParty.css')),
  profile: () => withViewStyles(() => import('./ProfileView.js'), () => import('../styles/profile.css')),
  hero_hq: () => withViewStyles(() => import('./HeroHQView.js'), () => import('../styles/heroHQ.css')),
  parent_portal: () => withViewStyles(() => import('./ParentPortalView.js'), () => import('../styles/parentPortal.css')),
  parent_studio: () => withViewStyles(() => import('./ParentStudioView.js'), () => import('../styles/parentStudio.css')),
  bedtime_story: () => withViewStyles(() => import('./BedtimeStoryView.js'), () => import('../styles/bedtimeStory.css')),
  letter_sounds: () => withViewStyles(() => import('./LetterSoundsView.js'), () => import('../styles/letterSounds.css')),
  spelling_words: () => withViewStyles(() => import('./SpellingWordsView.js'), () => import('../styles/spellingWords.css')),
  math_lab: () => withViewStyles(() => import('./MathLabView.js'), () => import('../styles/mathLab.css')),
  story_library: () => withViewStyles(() => import('./StoryLibraryView.js'), () => import('../styles/storyLibrary.css')),
  fridge: () => withViewStyles(() => import('./FridgeDisplayView.js'), () => import('../styles/fridgeDisplay.css'))
};

export const LAZY_VIEW_KEYS = Object.freeze(Object.keys(LOADERS));

// Non-Dashboard catalogs registered into storeCatalogs before each lazy screen renders.
const VIEW_CATALOGS = {
  world_map: ['worldMap', 'dynamicWaypoints', 'learningGames', 'adaptiveMastery', 'petsData', 'adventureGameWorkflow'],
  pet_sanctuary: ['petsData', 'petGearStudio', 'petExpeditions', 'penToys', 'petSanctuaryWorkflow'],
  pet_locker: ['petsData', 'petGearStudio'],
  dino_workout: ['petsData', 'workoutWorkflow'],
  shop: ['digitalRewardsCatalog', 'petsData', 'threeDAssets', 'petGearStudio', 'heroHQ', 'shopWorkflow'],
  battle: ['digitalRewardsCatalog', 'petsData', 'hygieneBosses', 'petGearStudio', 'battleWorkflow'],
  dance_party: ['petsData', 'movementRoutines', 'adaptiveMastery', 'movementWorkflow'],
  profile: ['petsData', 'digitalRewardsCatalog'],
  hero_hq: ['digitalRewardsCatalog', 'petsData', 'heroHQ', 'petGearStudio', 'hygieneBosses'],
  parent_portal: ['petsData', 'digitalRewardsCatalog', 'petGearStudio', 'threeDAssets', 'worldMap', 'dynamicWaypoints', 'heroHQ', 'hygieneBosses'],
  parent_studio: ['petsData', 'digitalRewardsCatalog', 'petGearStudio', 'threeDAssets', 'worldMap', 'dynamicWaypoints', 'heroHQ', 'hygieneBosses'],
  bedtime_story: ['petsData', 'bedtimeStory', 'storyMemory', 'storyControls', 'bedtimeStoryWorkflow'],
  letter_sounds: ['adaptiveMastery'],
  spelling_words: ['petsData'],
  math_lab: ['adaptiveMastery'],
  story_library: ['adaptiveMastery'],
  fridge: ['mealPlan']
};

const loaded = new Map();
const pending = new Map();
const failed = new Map();

const LEGACY_ABANDON_FN = Object.freeze({
  battle: 'abandonBattleIfRunning',
  dance_party: 'abandonDancePartyIfRunning',
  dino_workout: 'abandonDinoWorkoutIfRunning',
  pet_sanctuary: 'abandonPetSanctuaryExpeditionIfRunning',
  hero_hq: 'teardownHeroHQView',
  shop: 'resetShopViewState',
  profile: 'resetProfileViewState'
});

/** The screen's module if it has been loaded, otherwise null. */
export function loadedView(key) {
  return loaded.get(key) || null;
}

/**
 * True when a view module implements the optional incremental lifecycle contract:
 *   mount(root, ctx)   - initial render and listener attachment into #main-content
 *   update(state, changedSlices, root, ctx) - same-view incremental state update
 *   unmount()          - explicit teardown on route transition
 *   subscribedSlices   - optional iterable of store slice names this view cares about
 */
export function hasViewLifecycle(mod) {
  return Boolean(mod && typeof mod.mount === 'function');
}

/**
 * Tears down transient session state (timers, audio, microphones, active mini-games)
 * for a single loaded view when the user navigates away from it.
 */
export function abandonViewSession(viewKey) {
  if (!viewKey) return false;
  const canonicalKey = loaded.has(viewKey) ? viewKey : resolveCanonicalView(viewKey);
  const mod = loaded.get(canonicalKey);
  if (!mod) return false;
  try {
    if (typeof mod.abandonSession === 'function') {
      mod.abandonSession();
      return true;
    }
    const legacyFn = LEGACY_ABANDON_FN[canonicalKey];
    if (legacyFn && typeof mod[legacyFn] === 'function') {
      mod[legacyFn]();
      return true;
    }
  } catch (err) {
    console.warn(`Failed to abandon session for view "${canonicalKey}":`, err);
  }
  return false;
}

/**
 * Resets transient per-hero session state across all currently loaded views
 * (for example, immediately when switching siblings via store.switchHero).
 */
export function resetAllViewSessions(reason = 'hero_switch') {
  for (const [key, mod] of loaded.entries()) {
    if (!mod) continue;
    try {
      if (typeof mod.resetSession === 'function') {
        mod.resetSession(reason);
      } else if (typeof mod.abandonSession === 'function') {
        mod.abandonSession();
      } else {
        const legacyFn = LEGACY_ABANDON_FN[key];
        if (legacyFn && typeof mod[legacyFn] === 'function') {
          mod[legacyFn]();
        }
      }
    } catch (err) {
      console.warn(`Failed to reset session for view "${key}" (${reason}):`, err);
    }
  }
}

store.onHeroSwitch(({ reason } = {}) => {
  resetAllViewSessions(reason || 'hero_switch');
});

/** True when the last attempt to load the screen failed (and no retry has started since). */
export function viewLoadFailed(key) {
  return failed.has(key);
}

/** Loads a screen's module once; repeated calls share the same request. */
export function loadView(key) {
  if (loaded.has(key)) return Promise.resolve(loaded.get(key));
  if (pending.has(key)) return pending.get(key);
  const loader = LOADERS[key];
  if (!loader) return Promise.reject(new Error(`Unknown view: ${key}`));
  failed.delete(key);
  const catalogKeys = VIEW_CATALOGS[key] || [];
  const request = Promise.all([
    loader(),
    ...catalogKeys.map((c) => ensureCatalog(c))
  ])
    .then(([mod]) => {
      // When main.js handles Vite's vite:preloadError (to reload into a new build), the import resolves to undefined
      // instead of failing. That is a failed load, not a screen.
      if (!mod || typeof mod !== 'object') throw new Error(`The ${key} screen did not load`);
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

const LOADING_LABELS = {
  world_map: 'the Adventure Map',
  pet_sanctuary: 'the Pet Sanctuary',
  dino_workout: 'Dino Workout',
  shop: 'the Shop',
  battle: 'the Brushing Battle',
  dance_party: 'the Dance Party',
  profile: 'your profile',
  hero_hq: 'Hero HQ',
  parent_portal: 'the Parent Portal',
  parent_studio: 'the Reward Studio',
  bedtime_story: 'Story Time',
  letter_sounds: 'Letter Sounds',
  spelling_words: 'Spelling Words',
  math_lab: 'the Math Lab',
  story_library: 'the Story Library',
  fridge: 'the Fridge Display'
};

/**
 * Returns the screen title for any route key or alias. Titles come from the route manifest
 * (src/routing/routeManifest.js), the same place document.title comes from, so the page
 * heading, the screen-reader announcement and the browser tab always say the same thing.
 */
export function getViewTitle(viewKey) {
  return resolveViewTitle(viewKey);
}

/** The card shown while a screen loads, or with a retry button if it couldn't be fetched. */
export function renderViewLoading(key) {
  const label = LOADING_LABELS[key] || 'this screen';
  if (viewLoadFailed(key)) {
    return `
      <section class="min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6 text-center font-body" data-view-loading="${key}" role="alert">
        <div class="text-4xl" aria-hidden="true">🦖</div>
        <h2 class="font-headline text-lg font-black text-on-surface">Couldn't open ${label}</h2>
        <p class="text-sm text-on-surface-variant max-w-xs">Check the internet connection, then try again.</p>
        <button type="button" data-view-retry="${key}" class="mt-1 bg-primary text-on-primary font-black px-4 py-2 rounded-xl text-sm cursor-pointer">Try again</button>
      </section>
    `;
  }
  return `
    <section class="min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6 text-center font-body" data-view-loading="${key}" aria-busy="true" aria-live="polite">
      <div class="text-4xl animate-bounce" aria-hidden="true">🦖</div>
      <p class="text-sm font-bold text-on-surface-variant">Opening ${label}…</p>
    </section>
  `;
}
