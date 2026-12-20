import assert from 'node:assert/strict';
import fs from 'node:fs';
import './setup_mock_env.js';

import {
  getUmamiConfig,
  initAnalytics,
  trackEvent,
  trackPageView,
  flushAnalyticsQueue,
  sanitizeAnalyticsPayload,
  isDoNotTrackEnabled,
  getOnboardingRoute,
  getCanonicalViewRoute,
  syncVirtualRoute,
  getAnalyticsQueueLength,
  resetAnalyticsStateForTests
} from '../src/services/analyticsService.js';
import { store } from '../src/state/store.js';
import {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  resetOnboardingStepTracking
} from '../src/components/LandingAuthModal.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ❌ ${name}\n     ${e.stack || e.message}`);
  }
}

function createMockHistoryWindow(initialPathname = '/Little-Heroes-G/', initialSearch = '?ref=home', initialHash = '') {
  const calls = [];
  const win = {
    location: {
      pathname: initialPathname,
      search: initialSearch,
      hash: initialHash
    },
    history: {
      pushState(state, title, url) {
        calls.push({ method: 'pushState', state, url });
        const hashIdx = url.indexOf('#');
        win.location.hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
      },
      replaceState(state, title, url) {
        calls.push({ method: 'replaceState', state, url });
        const hashIdx = url.indexOf('#');
        win.location.hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
      }
    }
  };
  return { win, calls };
}

function installUmamiSpy() {
  const tracked = [];
  globalThis.window.umami = {
    track(arg1, arg2) {
      if (typeof arg1 === 'function') {
        const result = arg1({ website: 'test-site', hostname: 'example.com' });
        tracked.push({ kind: 'pageview', props: result });
      } else {
        tracked.push({ kind: 'event', name: arg1, payload: arg2 });
      }
    }
  };
  return tracked;
}

function clearUmami() {
  delete globalThis.window.umami;
}

function setDnt(value) {
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  }
  try {
    Object.defineProperty(globalThis.navigator, 'doNotTrack', {
      value,
      configurable: true,
      writable: true
    });
  } catch {
    globalThis.window.doNotTrack = value;
  }
  globalThis.window.doNotTrack = value;
}

console.log('🧪 Privacy-safe Umami event and virtual route tracking');

await test('payload allowlist sanitization strips PII and disallowed fields', () => {
  const clean = sanitizeAnalyticsPayload({
    step: 'create',
    previous_step: 'choice',
    method: 'create_household',
    outcome: 'success',
    error_code: 'none',
    view: 'dashboard',
    is_revoked: false,
    // Disallowed PII fields:
    childName: 'Leo',
    familyName: 'The Smith Family',
    email: 'parent@example.com',
    syncCode: 'HERO-8842',
    uid: 'uid_12345',
    nested: { a: 1 },
    list: ['x']
  });

  assert.deepEqual(clean, {
    step: 'create',
    previous_step: 'choice',
    method: 'create_household',
    outcome: 'success',
    error_code: 'none',
    view: 'dashboard',
    is_revoked: false
  });

  // Defense-in-depth: even inside allowed keys, emails and sync codes are stripped
  const piiInAllowed = sanitizeAnalyticsPayload({
    error_code: 'parent@example.com',
    method: 'HERO-8842',
    step: 'join',
    is_revoked: true
  });
  assert.deepEqual(piiInAllowed, { step: 'join', is_revoked: true });
});

await test('pre-load queue buffers startup calls, caps at 25, and flushes FIFO on lh-umami load', () => {
  setDnt(undefined);
  clearUmami();
  resetAnalyticsStateForTests();

  assert.equal(trackPageView('/onboarding/auth', 'Sign In'), true);
  for (let i = 0; i < 30; i++) {
    trackEvent(`startup_event_${i}`, { step: 'auth', method: 'test' });
  }
  assert.equal(getAnalyticsQueueLength(), 25, 'Queue must cap at 25 entries');

  // Inject script via initAnalytics with a mock document that exposes load callback
  const appended = [];
  const listeners = {};
  const doc = {
    head: { appendChild: (el) => appended.push(el) },
    getElementById: () => (appended.length ? appended[0] : null),
    createElement: () => ({
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(ev, fn) { listeners[ev] = fn; }
    })
  };
  const cfg = getUmamiConfig({
    VITE_UMAMI_HOST: 'https://analytics.example.com/umami',
    VITE_UMAMI_WEBSITE_ID: '0f8a7c2e-1b2c-4d5e-8f90-123456789abc'
  });
  assert.equal(initAnalytics(cfg, doc), true);
  assert.equal(appended[0].attrs['data-do-not-track'], 'true');
  assert.equal(getAnalyticsQueueLength(), 25, 'Queue remains buffered until umami loads');

  // Simulate script finishing load
  const tracked = installUmamiSpy();
  assert.equal(typeof listeners.load, 'function');
  listeners.load();

  assert.equal(getAnalyticsQueueLength(), 0, 'Queue flushes completely on load');
  assert.equal(tracked.length, 25);
  assert.equal(tracked[0].kind, 'pageview');
  assert.equal(tracked[0].props.url, '/onboarding/auth');
  assert.equal(tracked[1].kind, 'event');
  assert.equal(tracked[1].name, 'startup_event_0');
  assert.equal(tracked[24].name, 'startup_event_23');
});

await test('Do Not Track causes complete no-op for initAnalytics, trackEvent, and trackPageView', () => {
  clearUmami();
  resetAnalyticsStateForTests();
  const tracked = installUmamiSpy();

  setDnt('1');
  assert.equal(isDoNotTrackEnabled(), true);
  assert.equal(trackEvent('onboarding_step_viewed', { step: 'auth' }), false);
  assert.equal(trackPageView('/onboarding/auth'), false);
  assert.equal(getAnalyticsQueueLength(), 0);
  assert.equal(tracked.length, 0);

  const appended = [];
  const doc = {
    head: { appendChild: (el) => appended.push(el) },
    getElementById: () => null,
    createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } })
  };
  const cfg = getUmamiConfig({
    VITE_UMAMI_HOST: 'https://analytics.example.com/umami',
    VITE_UMAMI_WEBSITE_ID: '0f8a7c2e-1b2c-4d5e-8f90-123456789abc'
  });
  assert.equal(initAnalytics(cfg, doc), false);
  assert.equal(appended.length, 0);

  setDnt('yes');
  assert.equal(isDoNotTrackEnabled(), true);
  assert.equal(trackEvent('onboarding_step_viewed', { step: 'auth' }), false);

  setDnt(undefined);
  assert.equal(isDoNotTrackEnabled(), false);
});

await test('duplicate consecutive virtual route suppression works and allows re-visiting', () => {
  setDnt(undefined);
  resetAnalyticsStateForTests();
  const tracked = installUmamiSpy();

  assert.equal(trackPageView('/onboarding/auth'), true);
  assert.equal(trackPageView('/onboarding/auth'), false);
  assert.equal(trackPageView('/onboarding/auth/'), false);
  assert.equal(trackPageView('/onboarding/choice'), true);
  assert.equal(trackPageView('/onboarding/auth'), true);

  assert.deepEqual(
    tracked.map((t) => t.props.url),
    ['/onboarding/auth', '/onboarding/choice', '/onboarding/auth']
  );
});

await test('throwing or missing window.umami.track never throws uncaught errors', () => {
  setDnt(undefined);
  resetAnalyticsStateForTests();
  globalThis.window.umami = {
    track() {
      throw new Error('Blocked by extension');
    }
  };

  assert.doesNotThrow(() => trackEvent('test_event', { step: 'auth' }));
  assert.doesNotThrow(() => trackPageView('/dashboard'));
  clearUmami();
  assert.doesNotThrow(() => flushAnalyticsQueue());
});

await test('hash-safe syncVirtualRoute preserves base path and query string without 404-prone pathname mutations', () => {
  setDnt(undefined);
  resetAnalyticsStateForTests();
  const tracked = installUmamiSpy();
  const { win, calls } = createMockHistoryWindow('/Little-Heroes-G/', '?ref=parent');

  syncVirtualRoute(getOnboardingRoute('auth'), { win });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'replaceState');
  assert.equal(calls[0].url, '/Little-Heroes-G/?ref=parent#/onboarding/auth');
  assert.equal(win.location.pathname, '/Little-Heroes-G/');

  syncVirtualRoute(getOnboardingRoute('choice'), { win });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'pushState');
  assert.equal(calls[1].url, '/Little-Heroes-G/?ref=parent#/onboarding/choice');

  syncVirtualRoute(getCanonicalViewRoute('adventures_map'), { win });
  assert.equal(calls[2].url, '/Little-Heroes-G/?ref=parent#/learn');

  syncVirtualRoute(getCanonicalViewRoute('battle'), { win });
  assert.equal(calls[3].url, '/Little-Heroes-G/?ref=parent#/boost');

  syncVirtualRoute(getCanonicalViewRoute('parent_portal'), { win });
  assert.equal(calls[4].url, '/Little-Heroes-G/?ref=parent#/parent-portal');

  assert.deepEqual(
    tracked.map((t) => t.props.url),
    ['/onboarding/auth', '/onboarding/choice', '/learn', '/boost', '/parent-portal']
  );
});

await test('store onboarding funnel emits step changes, completion, and /dashboard without PII', async () => {
  setDnt(undefined);
  resetAnalyticsStateForTests();
  const tracked = installUmamiSpy();

  const origSync = store.syncService;
  const origEstablishLink = store.persistentLinkService?.establishPersistentLink;
  if (store.persistentLinkService) {
    store.persistentLinkService.establishPersistentLink = async () => ({ success: true });
  }
  store.syncService = {
    startSync: () => {},
    pushStateToCloud: () => {},
    joinHousehold: async (code) => {
      if (code === 'HERO-4040') return { success: false, errorCode: 'household_not_found', error: 'Not found' };
      return { success: true };
    }
  };

  try {
    const state = store.getState();
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'auth';

    store.setHouseholdSetupStep('choice');
    store.setHouseholdSetupStep('create');
    const createRes = await store.initNewHousehold({
      familyName: 'The Secret Family',
      childName: 'SecretKid',
      parentUser: { uid: 'uid_secret', email: 'secret@family.test', displayName: 'Parent Secret' }
    });
    assert.equal(createRes.success, true);

    const stepChanges = tracked.filter((t) => t.kind === 'event' && t.name === 'onboarding_step_changed');
    assert.equal(stepChanges.length, 2);
    assert.deepEqual(stepChanges[0].payload, { step: 'choice', previous_step: 'auth' });
    assert.deepEqual(stepChanges[1].payload, { step: 'create', previous_step: 'choice' });

    const completions = tracked.filter((t) => t.kind === 'event' && t.name === 'onboarding_completed');
    assert.equal(completions.length, 1);
    assert.deepEqual(completions[0].payload, {
      step: 'ready',
      previous_step: 'create',
      method: 'create_household',
      outcome: 'success',
      view: 'dashboard'
    });

    const pageViews = tracked.filter((t) => t.kind === 'pageview').map((t) => t.props.url);
    assert.deepEqual(pageViews, ['/onboarding/choice', '/onboarding/create', '/dashboard']);

    // Ensure ZERO PII leaked into any tracked event or page view
    const serialized = JSON.stringify(tracked);
    assert.ok(!serialized.includes('Secret Family'), 'Family name must never leak');
    assert.ok(!serialized.includes('SecretKid'), 'Child name must never leak');
    assert.ok(!serialized.includes('secret@family.test'), 'Email must never leak');
    assert.ok(!serialized.includes(createRes.syncCode), 'Sync code must never leak');

    // Invalid sync code emits categorized error without leaking code
    tracked.length = 0;
    const badRes = await store.joinExistingHousehold('AB');
    assert.equal(badRes.success, false);
    const badFail = tracked.find((t) => t.kind === 'event' && t.name === 'onboarding_join_failed');
    assert.ok(badFail);
    assert.equal(badFail.payload.error_code, 'invalid_sync_code');
    assert.ok(!JSON.stringify(tracked).includes('AB'));

    // Non-existent sync code emits failure without leaking code
    tracked.length = 0;
    const missingRes = await store.joinExistingHousehold('HERO-4040');
    assert.equal(missingRes.success, false);
    const missingFail = tracked.find((t) => t.kind === 'event' && t.name === 'onboarding_join_failed');
    assert.ok(missingFail);
    assert.equal(missingFail.payload.error_code, 'household_not_found');
    assert.ok(!JSON.stringify(tracked).includes('HERO-4040'));

    // Valid join emits single onboarding_completed with method sync_code
    tracked.length = 0;
    resetAnalyticsStateForTests();
    const joinRes = await store.joinExistingHousehold('HERO-7777');
    assert.equal(joinRes.success, true);
    const joinCompletions = tracked.filter((t) => t.kind === 'event' && t.name === 'onboarding_completed');
    assert.equal(joinCompletions.length, 1);
    assert.equal(joinCompletions[0].payload.method, 'sync_code');
    assert.ok(!JSON.stringify(tracked).includes('HERO-7777'));
  } finally {
    store.syncService = origSync;
    if (store.persistentLinkService && origEstablishLink) {
      store.persistentLinkService.establishPersistentLink = origEstablishLink;
    }
  }
});

await test('LandingAuthModal emits step views, resume clicks, and direct sync code entry without creating household', () => {
  setDnt(undefined);
  resetAnalyticsStateForTests();
  resetOnboardingStepTracking();
  const tracked = installUmamiSpy();

  const state = store.getState();
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.householdSetupStep = 'auth';
  state.isDeviceRevoked = false;
  state.household = { ...state.household, syncCode: 'HERO-8842', name: 'Returning Family' };

  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();

  const stepViews = tracked.filter((t) => t.kind === 'event' && t.name === 'onboarding_step_viewed');
  assert.equal(stepViews.length, 1);
  assert.deepEqual(stepViews[0].payload, { step: 'auth', is_revoked: false });

  // Clicking resume emits onboarding_resume_clicked and NOT onboarding_completed (create_household)
  const resumeBtn = document.getElementById('auth-resume-household-btn');
  assert.ok(resumeBtn, 'Resume button should render for returning household');
  resumeBtn.click();

  const resumeEvent = tracked.find((t) => t.kind === 'event' && t.name === 'onboarding_resume_clicked');
  assert.ok(resumeEvent);
  assert.equal(resumeEvent.payload.method, 'resume_local');
  assert.equal(
    tracked.filter((t) => t.kind === 'event' && t.name === 'onboarding_completed').length,
    0,
    'Resume must not count as a brand-new household creation'
  );
  assert.ok(!JSON.stringify(tracked).includes('HERO-8842'));
  assert.ok(!JSON.stringify(tracked).includes('Returning Family'));
});

await test('firebaseAuthService wires popup fallback, closure, unauthorized domain, revoked device, and auth outcomes', () => {
  const authSrc = fs.readFileSync('src/services/firebaseAuthService.js', 'utf8');
  for (const eventName of [
    'auth_google_redirect_completed',
    'auth_google_redirect_error',
    'auth_device_revoked_blocked',
    'auth_outcome',
    'auth_google_popup_fallback',
    'auth_google_popup_closed',
    'auth_google_unauthorized_domain',
    'auth_google_signin_outcome'
  ]) {
    assert.ok(authSrc.includes(eventName), `firebaseAuthService.js should emit ${eventName}`);
  }
});

if (failures) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All privacy-safe Umami analytics and virtual route checks passed');
process.exit(0);
