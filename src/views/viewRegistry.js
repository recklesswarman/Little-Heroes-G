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

// CSS that only one screen uses ships with that screen's chunk: the loader waits for the
// stylesheet too, so the first render is already styled (no unstyled flash). A stylesheet that
// fails to load never blocks the screen. Vite builds only: plain Node (scratch tests) can't
// import .css files, and there import.meta.env is undefined.
function withViewStyles(loadScreen, loadStyles) {
  if (!import.meta.env) return loadScreen();
  return Promise.all([loadScreen(), loadStyles().catch(() => {})]).then(([mod]) => mod);
}

const LOADERS = {
  world_map: () => import('./WorldAdventureMapView.js'),
  pet_sanctuary: () => import('./PetSanctuaryView.js'),
  dino_workout: () => import('./DinoWorkoutView.js'),
  pet_detail: () => import('./PetDetailView.js'),
  shop: () => import('./ShopView.js'),
  battle: () => import('./BattleView.js'),
  dance_party: () => import('./DancePartyView.js'),
  profile: () => import('./ProfileView.js'),
  hero_hq: () => import('./HeroHQView.js'),
  parent_portal: () => import('./ParentPortalView.js'),
  bedtime_story: () => withViewStyles(() => import('./BedtimeStoryView.js'), () => import('../styles/bedtimeStory.css')),
  letter_sounds: () => import('./LetterSoundsView.js'),
  math_lab: () => import('./MathLabView.js'),
  story_library: () => import('./StoryLibraryView.js'),
  fridge: () => withViewStyles(() => import('./FridgeDisplayView.js'), () => import('../styles/fridgeDisplay.css'))
};

export const LAZY_VIEW_KEYS = Object.freeze(Object.keys(LOADERS));

// Non-Dashboard catalogs registered into storeCatalogs before each lazy screen renders.
const VIEW_CATALOGS = {
  world_map: ['worldMap', 'dynamicWaypoints', 'learningGames', 'adaptiveMastery'],
  pet_sanctuary: ['petGearStudio', 'petExpeditions', 'penToys'],
  pet_locker: ['petGearStudio'],
  shop: ['threeDAssets', 'petGearStudio', 'heroHQ'],
  battle: ['hygieneBosses', 'petGearStudio'],
  dance_party: ['movementRoutines'],
  hero_hq: ['heroHQ', 'petGearStudio', 'hygieneBosses'],
  parent_portal: ['petGearStudio', 'threeDAssets', 'worldMap', 'dynamicWaypoints', 'heroHQ', 'hygieneBosses', 'storyMemory', 'storyControls', 'mealPlan', 'adaptiveMastery'],
  bedtime_story: ['bedtimeStory', 'storyMemory', 'storyControls'],
  letter_sounds: ['adaptiveMastery'],
  math_lab: ['adaptiveMastery'],
  fridge: ['mealPlan']
};

const loaded = new Map();
const pending = new Map();
const failed = new Map();

/** The screen's module if it has been loaded, otherwise null. */
export function loadedView(key) {
  return loaded.get(key) || null;
}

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
  pet_detail: 'your pet',
  shop: 'the Shop',
  battle: 'the Brushing Battle',
  dance_party: 'the Dance Party',
  profile: 'your profile',
  hero_hq: 'Hero HQ',
  parent_portal: 'the Parent Portal',
  bedtime_story: 'Story Time',
  letter_sounds: 'Letter Sounds',
  math_lab: 'the Math Lab',
  story_library: 'the Story Library',
  fridge: 'the Fridge Display'
};

export const VIEW_TITLES = Object.freeze({
  dashboard: 'Hero Dashboard',
  world_map: 'Adventure Map',
  quest_map: 'Adventure Map',
  adventures_map: 'Adventure Map',
  adventure_map: 'Adventure Map',
  learn: 'Adventure Map',
  '/learn': 'Adventure Map',
  pet_sanctuary: 'Pet Sanctuary',
  'pet-sanctuary': 'Pet Sanctuary',
  pet_pen: 'Pet Sanctuary',
  'pet-pen': 'Pet Sanctuary',
  evolution: 'Pet Sanctuary',
  dino_workout: 'Prehistoric Hero Workout',
  pet_roster: 'The 24 Pet Roster',
  pet_detail: 'Pet Details',
  pet_bath: 'Pet Bath Time',
  pet_locker: 'Pet Gear Locker',
  shop: 'The Hero Shop',
  battle: 'Brushing Battle',
  ar_battle: 'Brushing Battle',
  dental_battle: 'Brushing Battle',
  boost: 'Brushing Battle',
  '/boost': 'Brushing Battle',
  dance_party: 'Dance Party & Arcade',
  teamwork_preview: 'Dance Party & Arcade',
  'teamwork-preview': 'Dance Party & Arcade',
  '/teamwork-preview': 'Dance Party & Arcade',
  '/teamwork_preview': 'Dance Party & Arcade',
  profile: 'Hero Profile',
  hero_hq: 'Hero HQ',
  hero_forge: 'Hero HQ',
  'hero-forge': 'Hero HQ',
  parent_portal: 'Parent Admin Portal',
  bedtime_sanctuary: 'Bedtime AI Storybook',
  'bedtime-sanctuary': 'Bedtime AI Storybook',
  bedtime_story: 'Bedtime AI Storybook',
  'bedtime-story': 'Bedtime AI Storybook',
  storybook: 'Bedtime AI Storybook',
  letters: 'Letter Sounds',
  letter_sounds: 'Letter Sounds',
  math_lab: 'Math Lab',
  story_library: 'Picture Book Library',
  picture_books: 'Picture Book Library',
  fridge: 'Fridge Display',
  'fridge-display': 'Fridge Display',
  kiosk: 'Fridge Display'
});

/** Returns a human-readable screen title for any route key or alias. */
export function getViewTitle(viewKey) {
  if (viewKey && VIEW_TITLES[viewKey]) return VIEW_TITLES[viewKey];
  if (viewKey && LOADING_LABELS[viewKey]) {
    return LOADING_LABELS[viewKey].replace(/^the\s+/i, '');
  }
  return 'Little Hero Adventures';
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
