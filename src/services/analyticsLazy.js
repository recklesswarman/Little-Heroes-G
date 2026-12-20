import { ignoreExpectedError } from './telemetryService.js';

let analyticsMod = null;
let analyticsPromise = null;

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

export function trackEventLazy(eventName, payload) {
  if (analyticsMod) {
    analyticsMod.trackEvent(eventName, payload);
    return;
  }
  loadAnalytics().then((mod) => {
    if (mod) mod.trackEvent(eventName, payload);
  });
}

export function trackViewPageViewLazy(activeView) {
  if (analyticsMod) {
    const route = analyticsMod.getCanonicalViewRoute(activeView);
    analyticsMod.trackPageView(route.path, route.title);
    return;
  }
  loadAnalytics().then((mod) => {
    if (!mod) return;
    const route = mod.getCanonicalViewRoute(activeView);
    mod.trackPageView(route.path, route.title);
  });
}

export function syncOnboardingRouteLazy(step, options) {
  if (analyticsMod) {
    analyticsMod.syncVirtualRoute(analyticsMod.getOnboardingRoute(step), options);
    return;
  }
  loadAnalytics().then((mod) => {
    if (mod) mod.syncVirtualRoute(mod.getOnboardingRoute(step), options);
  });
}
