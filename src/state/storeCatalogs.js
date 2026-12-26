/**
 * src/state/storeCatalogs.js
 *
 * Lazy catalog registry for non-Dashboard data modules and storyEngine helpers
 * used by src/state/store.js. Keeps heavy catalogs out of the cold-start main
 * entry bundle while allowing:
 *  - Lazy views to inject their already-imported catalog synchronously via registerCatalog().
 *  - Stage-2 services (e.g. firestoreSyncService) to preload storyEngine helpers asynchronously.
 *  - Node.js unit/integration tests to resolve catalogs synchronously on demand without
 *    affecting the Vite browser bundle (dead-code eliminated when import.meta.env is defined).
 */

import { reportError, ignoreExpectedError } from '../services/telemetryService.js';

const LOADERS = {
  bedtimeStory: () => import('../data/bedtimeUiCatalog.js'),
  learningGames: () => import('../data/learningGamesData.js'),
  heroHQ: () => import('../data/heroHQData.js'),
  worldMap: () => import('../data/worldMapData.js'),
  dynamicWaypoints: () => import('../utils/dynamicWaypoints.js'),
  hygieneBosses: () => import('../data/hygieneBossesData.js'),
  petExpeditions: () => import('../data/petExpeditionsData.js'),
  petGearStudio: () => import('../data/petGearStudioData.js'),
  threeDAssets: () => import('../data/threeDAssetCatalog.js'),
  penToys: () => import('../data/penToys.js'),
  movementRoutines: () => import('../data/movementRoutinesData.js'),
  storyMemory: () => import('../../shared/storyEngine/memory.js'),
  storyControls: () => import('../../shared/storyEngine/controls.js'),
  mealPlan: () => import('../../shared/mealPlan.js'),
  adaptiveMastery: () => import('../services/adaptiveMasteryEngine.js'),
  journeyCoordinator: () => import('../services/journeyCoordinator.js'),
  petsData: () => import('../data/petsData.js'),
  digitalRewardsCatalog: () => import('../data/digitalRewardsCatalog.js'),
  cloudHydration: () => import('./workflows/cloudHydration.js'),
  battleWorkflow: () => import('./workflows/battleWorkflow.js'),
  shopWorkflow: () => import('./workflows/shopWorkflow.js'),
  petSanctuaryWorkflow: () => import('./workflows/petSanctuaryWorkflow.js'),
  bedtimeStoryWorkflow: () => import('./workflows/bedtimeStoryWorkflow.js'),
  movementWorkflow: () => import('./workflows/movementWorkflow.js'),
  adventureGameWorkflow: () => import('./workflows/adventureGameWorkflow.js'),
  workoutWorkflow: () => import('./workflows/workoutWorkflow.js')
};

const NODE_PATHS = {
  bedtimeStory: '../data/bedtimeUiCatalog.js',
  learningGames: '../data/learningGamesData.js',
  heroHQ: '../data/heroHQData.js',
  worldMap: '../data/worldMapData.js',
  dynamicWaypoints: '../utils/dynamicWaypoints.js',
  hygieneBosses: '../data/hygieneBossesData.js',
  petExpeditions: '../data/petExpeditionsData.js',
  petGearStudio: '../data/petGearStudioData.js',
  threeDAssets: '../data/threeDAssetCatalog.js',
  penToys: '../data/penToys.js',
  movementRoutines: '../data/movementRoutinesData.js',
  storyMemory: '../../shared/storyEngine/memory.js',
  storyControls: '../../shared/storyEngine/controls.js',
  mealPlan: '../../shared/mealPlan.js',
  adaptiveMastery: '../services/adaptiveMasteryEngine.js',
  journeyCoordinator: '../services/journeyCoordinator.js',
  petsData: '../data/petsData.js',
  digitalRewardsCatalog: '../data/digitalRewardsCatalog.js',
  cloudHydration: './workflows/cloudHydration.js',
  battleWorkflow: './workflows/battleWorkflow.js',
  shopWorkflow: './workflows/shopWorkflow.js',
  petSanctuaryWorkflow: './workflows/petSanctuaryWorkflow.js',
  bedtimeStoryWorkflow: './workflows/bedtimeStoryWorkflow.js',
  movementWorkflow: './workflows/movementWorkflow.js',
  adventureGameWorkflow: './workflows/adventureGameWorkflow.js',
  workoutWorkflow: './workflows/workoutWorkflow.js'
};

const registry = new Map();
const pending = new Map();
const hooks = new Map();

export function onCatalogRegistered(key, fn) {
  if (typeof fn !== 'function') return;
  if (!hooks.has(key)) hooks.set(key, new Set());
  hooks.get(key).add(fn);
  if (registry.has(key)) {
    try { fn(registry.get(key)); } catch (err) { reportError(err, { service: 'storeCatalogs', op: 'onCatalogRegisteredHook' }); }
  }
}

export function registerCatalog(key, mod) {
  if (!key || !mod) return mod;
  const isNew = !registry.has(key);
  registry.set(key, mod);
  if (isNew && hooks.has(key)) {
    for (const fn of hooks.get(key)) {
      try { fn(mod); } catch (err) { reportError(err, { service: 'storeCatalogs', op: 'registerCatalogHook' }); }
    }
  }
  return mod;
}

function tryLoadSyncInNode(key) {
  // Vite statically defines import.meta.env in browser builds, so this entire
  // Node-only fallback is dead-code eliminated during `vite build`.
  if (typeof import.meta.env !== 'undefined') return null;
  if (!globalThis.process?.versions?.node) return null;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return null;
  const relPath = NODE_PATHS[key];
  if (!relPath) return null;
  try {
    const modBuiltin = globalThis.process.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return null;
    const req = modBuiltin.createRequire(import.meta.url);
    const loaded = req(relPath);
    if (loaded) return registerCatalog(key, loaded);
  } catch (err) {
    ignoreExpectedError('Node createRequire unavailable in browser or sandboxed VM', err);
  }
  return null;
}

export function hasCatalog(key) {
  return registry.has(key);
}

export function getCatalog(key) {
  const existing = registry.get(key);
  if (existing) return existing;
  return tryLoadSyncInNode(key);
}

export function ensureCatalog(key) {
  if (registry.has(key)) return Promise.resolve(registry.get(key));
  if (pending.has(key)) return pending.get(key);
  const loader = LOADERS[key];
  if (!loader) return Promise.resolve(null);
  const req = loader()
    .then((mod) => registerCatalog(key, mod))
    .catch(() => null)
    .finally(() => pending.delete(key));
  pending.set(key, req);
  return req;
}

export function preloadStoryEngineHelpers() {
  return Promise.all([
    ensureCatalog('storyMemory'),
    ensureCatalog('storyControls'),
    ensureCatalog('mealPlan')
  ]);
}

/** True once every helper the cloud merge needs (story memory/controls, meal plan) is loaded. */
export function storyEngineHelpersReady() {
  return Boolean(getCatalog('storyMemory') && getCatalog('storyControls') && getCatalog('mealPlan'));
}

export const DEFERRED_CATALOG_KEYS = Object.freeze(Object.keys(LOADERS));

let retryOnOnlineWired = false;

/**
 * Loads every deferred catalog in the background after the first paint. The store's
 * Dashboard paths (chore rewards with gear buffs, workouts, boss rotation, learning
 * game progress) read these catalogs too, so they must not wait for the matching
 * screen to be opened. Loading them once while online also puts the chunks in the
 * service worker's runtime cache for later offline launches. A catalog that fails to
 * load (offline before it was ever cached) is retried when the device comes back online.
 */
export function preloadDeferredCatalogs() {
  if (!retryOnOnlineWired && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    retryOnOnlineWired = true;
    window.addEventListener('online', () => {
      if (DEFERRED_CATALOG_KEYS.some((key) => !registry.has(key))) preloadDeferredCatalogs();
    });
  }
  return Promise.all(DEFERRED_CATALOG_KEYS.map((key) => ensureCatalog(key)));
}

// In Node.js test environments (dead-code eliminated in Vite browser builds),
// pre-warm storyEngine helpers so hot sync paths don't pay first-require latency.
if (typeof import.meta.env === 'undefined' && globalThis.process?.versions?.node) {
  tryLoadSyncInNode('storyMemory');
  tryLoadSyncInNode('storyControls');
  tryLoadSyncInNode('petsData');
  tryLoadSyncInNode('digitalRewardsCatalog');
}
