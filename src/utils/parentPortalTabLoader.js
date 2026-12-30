/**
 * src/utils/parentPortalTabLoader.js
 *
 * On-demand module and catalog loader for extracted Parent Portal panels and
 * single-tab services. Follows the loaded / pending / failed Map pattern in
 * src/views/viewRegistry.js so renderParentPortalView() and
 * attachParentPortalListeners() stay synchronous while secondary tabs, modals,
 * and services load asynchronously in browser builds.
 */

import { ensureCatalog, getCatalog } from '../state/storeCatalogs.js';
import { store } from '../state/store.js';
import { escapeHtml } from './escapeHtml.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';

const DEFAULT_LOADERS = {
  settings: () => import('../views/SettingsTabPanel.js'),
  analyticsCharts: () => import('../components/ParentAnalyticsCharts.js'),
  developmentalReport: () => import('../services/aiDevelopmentalReportService.js'),
  tabletInternet: () => import('../views/TabletInternetCard.js'),
  androidApp: () => import('../views/AndroidAppCard.js'),
  heroPersonalization: () => import('../components/HeroPersonalizationPanel.js'),
  dataAssistant: () => import('../services/aiDataAssistantService.js'),
  mealPlanner: () => import('../views/MealPlannerPanel.js'),
  spellingWords: () => import('../views/SpellingWordsPanel.js'),
  storyControls: () => import('../views/StoryControlsPanel.js'),
  characterSheet: () => import('../services/characterSheetService.js'),
  storySheetLook: () => import('../services/storySheetLook.js'),
  passkeyClient: () => import('../services/passkeyClient.js'),
  weeklyReportCard: () => import('../views/WeeklyReportCard.js'),
  voiceService: () => import('../services/voiceService.js'),
  storyAudio: () => import('../services/storyAudioService.js')
};

const NODE_PATHS = {
  settings: '../views/SettingsTabPanel.js',
  analyticsCharts: '../components/ParentAnalyticsCharts.js',
  developmentalReport: '../services/aiDevelopmentalReportService.js',
  tabletInternet: '../views/TabletInternetCard.js',
  androidApp: '../views/AndroidAppCard.js',
  heroPersonalization: '../components/HeroPersonalizationPanel.js',
  dataAssistant: '../services/aiDataAssistantService.js',
  mealPlanner: '../views/MealPlannerPanel.js',
  spellingWords: '../views/SpellingWordsPanel.js',
  storyControls: '../views/StoryControlsPanel.js',
  characterSheet: '../services/characterSheetService.js',
  storySheetLook: '../services/storySheetLook.js',
  passkeyClient: '../services/passkeyClient.js',
  weeklyReportCard: '../views/WeeklyReportCard.js',
  voiceService: '../services/voiceService.js',
  storyAudio: '../services/storyAudioService.js'
};

const MODULE_CATALOGS = {
  storyControls: ['storyMemory', 'storyControls'],
  mealPlanner: ['mealPlan']
};

const MODULE_LABELS = {
  settings: 'Settings',
  analyticsCharts: 'Progress Charts',
  developmentalReport: 'Weekly AI Reports',
  tabletInternet: 'Tablet Internet Controls',
  androidApp: 'Android App',
  heroPersonalization: 'Hero Personalization',
  dataAssistant: 'AI Data Assistant',
  mealPlanner: 'Meal Planner',
  spellingWords: 'Spelling Words',
  storyControls: 'Story Controls',
  characterSheet: 'AI Story Look',
  storySheetLook: 'AI Story Look',
  passkeyClient: 'Passkey Security',
  weeklyReportCard: 'Weekly Report Card',
  voiceService: 'Voice Preview',
  storyAudio: 'Voice Preview'
};

const loaders = { ...DEFAULT_LOADERS };
const loaded = new Map();
const pending = new Map();
const failed = new Map();

// Plain Node tests call renderParentPortalView() synchronously across tabs.
// Vite statically defines import.meta.env in browser builds, so the Node-only
// sync fallback is dead-code eliminated during `vite build`.
let syncNodeFallbackEnabled = true;

function tryLoadSyncInNode(key) {
  if (typeof import.meta.env !== 'undefined') return null;
  if (!syncNodeFallbackEnabled) return null;
  if (!globalThis.process?.versions?.node) return null;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return null;
  const relPath = NODE_PATHS[key];
  if (!relPath) return null;
  try {
    const modBuiltin = globalThis.process.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return null;
    const req = modBuiltin.createRequire(import.meta.url);
    const mod = req(relPath);
    if (mod && typeof mod === 'object') {
      loaded.set(key, mod);
      return mod;
    }
  } catch (err) {
    ignoreExpectedError('Node createRequire unavailable or ESM sync fallback unsupported in this runtime', err);
  }
  return null;
}

/**
 * Returns the module only if it is already cached in memory (never triggers a
 * network fetch or Node sync fallback). Use this for teardown/update guards
 * and non-blocking header badge reads.
 */
export function getLoadedTabModuleIfPresent(key) {
  return loaded.get(key) || null;
}

/**
 * Returns the module if loaded, or resolves it synchronously in plain Node
 * unit tests (dead-code eliminated in Vite browser builds).
 */
export function getLoadedTabModule(key) {
  const existing = loaded.get(key);
  if (existing) return existing;
  return tryLoadSyncInNode(key);
}

/** True when the last attempt to load the module failed (and no retry has started since). */
export function isTabModuleFailed(key) {
  return failed.has(key);
}

/**
 * Loads a Parent Portal tab panel or service module once; concurrent calls
 * share the same in-flight promise. Also ensures any tab-specific catalogs.
 */
export function loadTabModule(key, { notify = true, catalogs = [] } = {}) {
  const extraCatalogs = Array.isArray(catalogs) ? catalogs : [];
  const allCatalogs = Array.from(new Set([...(MODULE_CATALOGS[key] || []), ...extraCatalogs]));

  const existing = getLoadedTabModule(key);
  if (existing) {
    if (allCatalogs.length > 0) {
      return Promise.all(allCatalogs.map((c) => ensureCatalog(c))).then(() => existing);
    }
    return Promise.resolve(existing);
  }
  if (pending.has(key)) return pending.get(key);

  const loader = loaders[key];
  if (!loader) {
    const err = new Error(`Unknown Parent Portal module: ${key}`);
    failed.set(key, err);
    return Promise.reject(err);
  }

  failed.delete(key);
  const request = Promise.all([
    loader(),
    ...allCatalogs.map((c) => ensureCatalog(c))
  ])
    .then(([mod]) => {
      if (!mod || typeof mod !== 'object') {
        throw new Error(`The ${MODULE_LABELS[key] || key} panel did not load`);
      }
      loaded.set(key, mod);
      failed.delete(key);
      if (notify) {
        store.notify(['parent_portal']);
      }
      return mod;
    })
    .catch((err) => {
      failed.set(key, err);
      reportError(err, { service: 'parentPortalTabLoader', op: `load:${key}` });
      if (notify) {
        store.notify(['parent_portal']);
      }
      throw err;
    })
    .finally(() => {
      pending.delete(key);
    });

  pending.set(key, request);
  return request;
}

/**
 * Triggers a background load if the module is not yet loaded and has not failed,
 * returning null so the caller can render a synchronous loading placeholder.
 */
export function ensureTabModuleOrPlaceholder(key, { label, compact = false, catalogs = [] } = {}) {
  const mod = getLoadedTabModule(key);
  if (mod) {
    // A panel already in memory can still be waiting on data it renders from
    // (another tab loaded the module without it). Show the loading card until then.
    const missing = (Array.isArray(catalogs) ? catalogs : []).filter((c) => !getCatalog(c));
    if (missing.length > 0) {
      Promise.all(missing.map((c) => ensureCatalog(c)))
        .then((results) => {
          // Re-render only on success, so a failed download does not loop.
          if (results.every(Boolean)) store.notify(['parent_portal']);
        })
        .catch((err) => {
          reportError(err, { service: 'parentPortalTabLoader', op: `catalog:${key}` });
        });
      return { mod: null, html: renderTabModulePlaceholder(key, label, { compact }) };
    }
    return { mod, html: '' };
  }
  if (!isTabModuleFailed(key) && !pending.has(key)) {
    loadTabModule(key, { notify: true, catalogs }).catch((err) => {
      ignoreExpectedError('Failure already recorded and reported by loadTabModule', err);
    });
  }
  return { mod: null, html: renderTabModulePlaceholder(key, label, { compact }) };
}

/**
 * Renders an accessible loading card (aria-busy="true") while a lazy tab or
 * panel fetches, or an accessible error state (role="alert") with a retry button
 * if the fetch failed, matching src/views/viewRegistry.js.
 */
export function renderTabModulePlaceholder(key, label, { compact = false } = {}) {
  const displayLabel = escapeHtml(label || MODULE_LABELS[key] || 'this section');
  const safeKey = escapeHtml(key);
  const paddingClass = compact ? 'p-4 rounded-2xl' : 'min-h-[220px] p-6 rounded-3xl';

  if (isTabModuleFailed(key)) {
    return `
      <section class="bg-surface-container border-2 border-error/40 card-shadow flex flex-col items-center justify-center gap-2.5 text-center font-body ${paddingClass}" data-portal-module-loading="${safeKey}" role="alert">
        <div class="${compact ? 'text-2xl' : 'text-3xl'}" aria-hidden="true">🦖</div>
        <h3 class="font-headline ${compact ? 'text-sm' : 'text-base'} font-black text-on-surface">Couldn't open ${displayLabel}</h3>
        <p class="text-xs text-on-surface-variant max-w-xs">Check the internet connection, then try again.</p>
        <button type="button" data-portal-module-retry="${safeKey}" class="mt-1 min-h-[44px] bg-primary text-on-primary font-headline font-black px-4 py-2 rounded-xl text-xs cursor-pointer active:scale-95">Try again</button>
      </section>
    `;
  }

  return `
    <section class="bg-surface-container border border-surface-container-highest card-shadow flex flex-col items-center justify-center gap-2.5 text-center font-body ${paddingClass}" data-portal-module-loading="${safeKey}" aria-busy="true" aria-live="polite">
      <div class="${compact ? 'text-2xl' : 'text-3xl'} animate-bounce" aria-hidden="true">🦖</div>
      <p class="text-xs font-bold text-on-surface-variant">Opening ${displayLabel}…</p>
    </section>
  `;
}

/**
 * Wires retry buttons rendered by renderTabModulePlaceholder().
 */
export function bindTabModuleRetryButtons() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-portal-module-retry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-portal-module-retry');
      if (!key) return;
      failed.delete(key);
      store.notify(['parent_portal']);
      loadTabModule(key, { notify: true }).catch((err) => {
        ignoreExpectedError('Retry failure already recorded and reported by loadTabModule', err);
      });
    });
  });
}

export function resetTabModulesForTest() {
  loaded.clear();
  pending.clear();
  failed.clear();
  Object.assign(loaders, DEFAULT_LOADERS);
  syncNodeFallbackEnabled = true;
}

export function setTabModuleLoaderForTest(key, loader) {
  if (!key) return;
  if (typeof loader === 'function') {
    loaders[key] = loader;
  } else if (DEFAULT_LOADERS[key]) {
    loaders[key] = DEFAULT_LOADERS[key];
  }
}

export function setTabModuleSyncNodeFallbackForTest(enabled) {
  syncNodeFallbackEnabled = Boolean(enabled);
}
