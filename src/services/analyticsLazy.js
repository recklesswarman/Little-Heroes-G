import { ignoreExpectedError } from './telemetryService.js';

let analyticsMod = null;
let analyticsPromise = null;
let analyticsDeferred = false;
const MAX_PENDING_CALLS = 25;
let pendingCalls = [];

function getLoadedAnalyticsSyncInNode() {
  if (analyticsMod) return analyticsMod;
  // Vite statically defines import.meta.env in browser builds, so this
  // Node-only fallback is dead-code eliminated during `vite build`.
  if (typeof import.meta.env !== 'undefined') return null;
  if (!globalThis.process?.versions?.node) return null;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return null;
  try {
    const modBuiltin = globalThis.process.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return null;
    const req = modBuiltin.createRequire(import.meta.url);
    const loaded = req('./analyticsService.js');
    if (loaded) {
      analyticsMod = loaded;
      return analyticsMod;
    }
  } catch (err) {
    ignoreExpectedError('Node createRequire unavailable for analyticsService', err);
  }
  return null;
}

function enqueueOrRun(fn) {
  if (analyticsMod) {
    fn(analyticsMod);
    return;
  }
  if (analyticsDeferred) {
    if (pendingCalls.length < MAX_PENDING_CALLS) {
      pendingCalls.push(fn);
    }
    return;
  }
  const syncMod = getLoadedAnalyticsSyncInNode();
  if (syncMod) {
    fn(syncMod);
    return;
  }
  loadAnalytics().then((mod) => {
    if (mod) fn(mod);
  });
}

function loadAnalytics() {
  if (analyticsMod) return Promise.resolve(analyticsMod);
  if (!analyticsPromise) {
    analyticsPromise = import('./analyticsService.js')
      .then((mod) => {
        analyticsMod = mod;
        return mod;
      })
      .catch((err) => {
        analyticsPromise = null;
        ignoreExpectedError('deferred analytics chunk failed to load while offline', err);
        return null;
      });
  }
  return analyticsPromise;
}

/**
 * Defers dynamic import of analyticsService.js until enableAndLoadAnalytics()
 * is called after first paint, queueing any early page-view or event calls.
 */
export function deferAnalyticsUntilPostPaint() {
  if (analyticsMod || analyticsPromise) return;
  analyticsDeferred = true;
}

/**
 * Lifts the post-paint deferral gate, loads analyticsService.js, and replays
 * any queued calls in order.
 */
export function enableAndLoadAnalytics() {
  analyticsDeferred = false;
  return loadAnalytics().then((mod) => {
    if (mod && pendingCalls.length > 0) {
      const queued = pendingCalls;
      pendingCalls = [];
      for (const fn of queued) {
        fn(mod);
      }
    }
    return mod;
  });
}

export function trackEventLazy(eventName, payload) {
  enqueueOrRun((mod) => {
    mod.trackEvent(eventName, payload);
  });
}

export function trackViewPageViewLazy(activeView) {
  enqueueOrRun((mod) => {
    const route = mod.getCanonicalViewRoute(activeView);
    mod.trackPageView(route.path, route.title);
  });
}

export function syncOnboardingRouteLazy(step, options) {
  enqueueOrRun((mod) => {
    mod.syncVirtualRoute(mod.getOnboardingRoute(step), options);
  });
}
