import { ignoreExpectedError } from './telemetryService.js';

let analyticsMod = null;
let analyticsPromise = null;
let analyticsDeferred = false;
const MAX_PENDING_CALLS = 25;
let pendingCalls = [];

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
