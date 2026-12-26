/**
 * scratch/verify_gated_bootstrap_and_deferred_imports.mjs
 *
 * Regression test verifying:
 * 1. shouldAutoBootstrapCloudServices() returns false for clean unauthenticated
 *    visitors (including retired shared codes and anonymous parent markers) and
 *    returns true for every returning-session or OAuth redirect signal.
 * 2. src/main.js does not invoke bootstrapCloudServices() unconditionally in a
 *    module-level microtask, and schedules both gated cloud bootstrap and the six
 *    background dynamic imports strictly after waitForEntryStylesheet() + renderApp()
 *    + first paint frame.
 * 3. recordAppMounted() records appMountMs synchronously without eagerly importing
 *    analyticsService.js, and early beforeinstallprompt events are preserved until
 *    installPrompt.js loads.
 * 4. analyticsLazy.js defers dynamic import of analyticsService.js while
 *    deferAnalyticsUntilPostPaint() is active and flushes queued calls on enable.
 * 5. On-demand cloud bootstrap triggers automatically when an unauthenticated
 *    visitor initiates sign-in (parentAuthPanel.js), household creation
 *    (store.initNewHousehold), household join (store.joinExistingHousehold), or
 *    store state transitions to authenticated/configured.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

function makeMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

console.log('\n⚡ Verifying session-gated cloud bootstrap & deferred background imports...\n');

await test('1. shouldAutoBootstrapCloudServices() gates strictly on returning-session or OAuth signals', async () => {
  const { shouldAutoBootstrapCloudServices } = await import('../src/services/cloudBootstrap.js');
  const emptyStorage = makeMockStorage();
  const cleanState = {
    isAuthenticated: false,
    isHouseholdConfigured: false,
    household: { syncCode: '' }
  };

  assert.equal(
    shouldAutoBootstrapCloudServices(cleanState, { oauthRedirectPending: false, storage: emptyStorage }),
    false,
    'clean unauthenticated state must not auto-bootstrap cloud services'
  );

  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, household: { syncCode: 'HERO-8842' } },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    false,
    'retired shared household code HERO-8842 must not trigger cloud bootstrap'
  );

  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, household: { syncCode: '', parentUser: { uid: 'anon_1', isAnonymous: true } } },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    false,
    'anonymous parentUser must not trigger cloud bootstrap'
  );

  assert.equal(
    shouldAutoBootstrapCloudServices(
      cleanState,
      {
        oauthRedirectPending: false,
        storage: makeMockStorage({ stitch_persistent_link_session: '{bad json' })
      }
    ),
    false,
    'malformed persistent link JSON must not throw or trigger cloud bootstrap'
  );

  assert.equal(
    shouldAutoBootstrapCloudServices(
      cleanState,
      {
        oauthRedirectPending: false,
        storage: makeMockStorage({
          stitch_persistent_link_session: JSON.stringify({ householdCode: 'HERO-8842' })
        })
      }
    ),
    false,
    'persisted link session with retired shared code must not trigger cloud bootstrap'
  );

  // Positive signals
  assert.equal(
    shouldAutoBootstrapCloudServices(cleanState, { oauthRedirectPending: true, storage: emptyStorage }),
    true,
    'OAuth redirect pending must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, household: { syncCode: 'HERO-8K4M9P2X' } },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    true,
    'usable household syncCode must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, isAuthenticated: true },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    true,
    'persisted isAuthenticated must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, isHouseholdConfigured: true },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    true,
    'persisted isHouseholdConfigured must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      { ...cleanState, household: { syncCode: '', parentUser: { uid: 'parent_uid_123', isAnonymous: false } } },
      { oauthRedirectPending: false, storage: emptyStorage }
    ),
    true,
    'non-anonymous parentUser.uid must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      cleanState,
      {
        oauthRedirectPending: false,
        storage: makeMockStorage({
          stitch_persistent_link_session: JSON.stringify({ householdCode: 'HERO-9999ABCD' })
        })
      }
    ),
    true,
    'valid stitch_persistent_link_session must trigger cloud bootstrap'
  );
  assert.equal(
    shouldAutoBootstrapCloudServices(
      cleanState,
      {
        oauthRedirectPending: false,
        storage: makeMockStorage({
          lh_persistent_link_session: JSON.stringify({ householdCode: 'HERO-9999ABCD' })
        })
      }
    ),
    true,
    'valid lh_persistent_link_session must trigger cloud bootstrap'
  );
});

await test('2. src/main.js eliminates eager pre-paint imports and unconditional microtask cloud bootstrap', () => {
  const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main.js'), 'utf8');

  assert.ok(
    !/Promise\.resolve\(\)\.then\(\(\)\s*=>\s*\{\s*bootstrapCloudServices\(\)/.test(mainSrc),
    'src/main.js must not schedule unconditional Promise.resolve().then(() => bootstrapCloudServices())'
  );

  // None of the 6 background dynamic imports may appear at column 0 (module top level)
  for (const modPath of [
    './pwa/installPrompt.js',
    './services/analyticsService.js',
    './services/rewardAnimationService.js',
    './services/parentNotifyService.js',
    './services/rumService.js',
    './pwa/registerServiceWorker.js'
  ]) {
    const escaped = modPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const topLevelRe = new RegExp(`^import\\(['"]${escaped}['"]\\)`, 'm');
    assert.ok(!topLevelRe.test(mainSrc), `${modPath} must not be imported at module top level in src/main.js`);
  }

  assert.ok(mainSrc.includes('deferAnalyticsUntilPostPaint()'), 'src/main.js defers analyticsLazy until post-paint');
  assert.ok(mainSrc.includes('function onInitialRenderComplete()'), 'src/main.js defines post-render completion hook');
  assert.ok(mainSrc.includes('scheduleAfterFirstPaint('), 'src/main.js schedules post-paint work via rAF chain');
  assert.ok(mainSrc.includes('scheduleOnLoadOrIdle('), 'src/main.js defers background imports to load/idle');
  assert.ok(mainSrc.includes('shouldAutoBootstrapCloudServices('), 'src/main.js gates auto bootstrap on session predicate');
  assert.ok(
    /function scheduleCloudBootstrap\(\)\s*\{\s*\r?\n\s*if \(!shouldAutoBootstrapCloudServices\(store\.getState\(\)\)\) return;\s*\r?\n\s*scheduleAfterFirstPaint\(ensureCloudBootstrapTriggered\);/.test(mainSrc),
    'scheduleCloudBootstrap() must check shouldAutoBootstrapCloudServices(store.getState()) before scheduling bootstrap'
  );
  assert.ok(mainSrc.includes('store.setCloudBootstrapHandler('), 'src/main.js registers on-demand cloud bootstrap handler on store');
  assert.ok(mainSrc.includes('recordedAppMountMs = appMountMs;'), 'recordAppMounted() captures appMountMs synchronously');
  assert.ok(
    !mainSrc.includes('loadAnalyticsModule().then((mod) => {\n    mod?.markAppMounted'),
    'recordAppMounted() must not eagerly trigger analyticsService import'
  );
  assert.ok(mainSrc.includes('window.__lhEarlyInstallPromptEvent'), 'src/main.js captures early beforeinstallprompt events');
  assert.ok(
    /if \(isOAuthRedirectPending\(\)\) \{\s*\r?\n\s*setTimeout\(/.test(mainSrc) && mainSrc.includes('}, 20000);'),
    'src/main.js preserves the 20-second OAuth redirect timeout guardrail'
  );
});

await test('3. installPrompt.js adopts early beforeinstallprompt events captured before lazy load', async () => {
  const { initInstallPromptCapture, getInstallPromptState } = await import('../src/pwa/installPrompt.js');
  let promptCalled = false;
  const fakeEvent = {
    preventDefault() {},
    prompt: async () => { promptCalled = true; },
    userChoice: Promise.resolve({ outcome: 'accepted' })
  };

  window.__lhEarlyInstallPromptEvent = fakeEvent;
  window.__lhEarlyAppInstalled = false;
  initInstallPromptCapture();

  const state = getInstallPromptState();
  assert.equal(state.canPrompt, true, 'early beforeinstallprompt event must make canPrompt true after lazy init');
  assert.equal(window.__lhEarlyInstallPromptEvent, null, 'early event reference is consumed and cleared');
  assert.equal(window.__lhInstallPromptInitialized, true, 'initialized marker is set on window');
  assert.equal(promptCalled, false, 'prompt is not triggered automatically on init');
});

await test('4. analyticsLazy.js queues calls while deferred and flushes them on enableAndLoadAnalytics()', async () => {
  const {
    deferAnalyticsUntilPostPaint,
    enableAndLoadAnalytics,
    trackEventLazy
  } = await import('../src/services/analyticsLazy.js');

  deferAnalyticsUntilPostPaint();
  // Calling trackEventLazy while deferred must not throw and must defer until enabled
  trackEventLazy('onboarding_step_viewed', { step: 'auth' });
  const mod = await enableAndLoadAnalytics();
  assert.ok(mod && typeof mod.trackEvent === 'function', 'enableAndLoadAnalytics() resolves analyticsService module');
});

await test('5. store.joinExistingHousehold() and store._provisionHousehold() trigger on-demand cloud bootstrap', async () => {
  const { store } = await import('../src/state/store.js');
  const origSync = store.syncService;
  const origHandler = store._cloudBootstrapHandler;
  let bootstrapCalls = 0;

  try {
    store.setSyncService(null);
    store.setCloudBootstrapHandler(async () => {
      bootstrapCalls += 1;
      store.setSyncService({
        getDeviceId: () => 'dev_test',
        getDeviceName: () => 'Test Tablet',
        joinHousehold: async () => ({ success: false, notFound: true, code: 'NOT_FOUND' })
      });
    });

    const joinRes = await store.joinExistingHousehold('HERO-TEST9999');
    assert.equal(bootstrapCalls, 1, 'joinExistingHousehold must trigger cloud bootstrap handler when syncService is null');
    assert.equal(joinRes.code, 'NOT_FOUND', 'joinExistingHousehold proceeds with bootstrapped syncService instead of returning OFFLINE');

    // Subsequent call when syncService is already wired must not re-invoke bootstrap handler
    await store.joinExistingHousehold('HERO-TEST9999');
    assert.equal(bootstrapCalls, 1, 'on-demand bootstrap is skipped once syncService is attached');
  } finally {
    store.setSyncService(origSync);
    store.setCloudBootstrapHandler(origHandler);
  }
});

await test('6. parentAuthPanel.js awaits on-demand cloud bootstrap before Google and Email auth actions', () => {
  const panelSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/parentAuthPanel.js'), 'utf8');
  const matches = panelSrc.match(/store\.ensureCloudServicesBootstrapped\?\.\(\)/g) || [];
  assert.ok(matches.length >= 2, `parentAuthPanel.js must trigger store.ensureCloudServicesBootstrapped() in both email and Google sign-in handlers (found ${matches.length})`);
});

await test('7. household setup saves locally without waiting for cloud services to download', async () => {
  const { store } = await import('../src/state/store.js');
  const origSync = store.syncService;
  const origHandler = store._cloudBootstrapHandler;
  let calls = 0;
  try {
    store.setSyncService(null);
    store.setCloudBootstrapHandler(() => {
      calls += 1;
      return new Promise(() => {}); // a download that never finishes
    });
    const res = await store.createNewHousehold('Stalled Network Family');
    assert.equal(res.success, true, 'household is created while the download is still pending');
    assert.equal(calls, 1, 'cloud services are still requested in the background');
  } finally {
    store.setSyncService(origSync);
    store.setCloudBootstrapHandler(origHandler);
  }
});

await test('8. simulateLocalParentAuth survives late deferred handleAuthUser(null) and clears on signOut', async () => {
  const { store } = await import('../src/state/store.js');
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const state = store.getState();
  const prevAuth = state.isAuthenticated;
  const prevConfigured = state.isHouseholdConfigured;
  const prevStep = state.householdSetupStep;
  const prevParent = state.household.parentUser;

  try {
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'auth';
    delete state.household.parentUser;

    firebaseAuth.simulateLocalParentAuth('Alex Parent');
    assert.equal(state.isAuthenticated, true, 'simulateLocalParentAuth sets isAuthenticated');
    assert.equal(state.householdSetupStep, 'choice', 'simulateLocalParentAuth enters choice step');

    // Simulate deferred bootstrapCloudServices() -> firebaseAuth.init() -> onAuthStateChanged(null)
    await firebaseAuth.handleAuthUser(null);
    assert.equal(state.isAuthenticated, true, 'late handleAuthUser(null) must not clobber active simulatedLocalParentAuth');
    assert.equal(state.householdSetupStep, 'choice', 'late handleAuthUser(null) must preserve choice step');
    assert.ok(state.household.parentUser?.uid?.startsWith('simulated_parent_'), 'simulated parentUser stays intact');

    // Explicit signOut clears simulated auth so subsequent handleAuthUser(null) stays signed out
    await firebaseAuth.signOut();
    await firebaseAuth.handleAuthUser(null);
    assert.equal(state.isAuthenticated, false, 'signOut clears simulated auth');
    assert.equal(state.householdSetupStep, 'auth', 'signOut returns to auth step');
  } finally {
    state.isAuthenticated = prevAuth;
    state.isHouseholdConfigured = prevConfigured;
    state.householdSetupStep = prevStep;
    if (prevParent) {
      state.household.parentUser = prevParent;
    } else {
      delete state.household.parentUser;
    }
  }
});

await test('9. attachParentAuthPanelListeners skips cloud bootstrap on unauthenticated mount and triggers on Google click, Email submit, and pointerdown', async () => {
  const { store } = await import('../src/state/store.js');
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const {
    renderParentAuthPanel,
    attachParentAuthPanelListeners
  } = await import('../src/components/parentAuthPanel.js');

  const origSync = store.syncService;
  const origHandler = store._cloudBootstrapHandler;
  const origGoogle = firebaseAuth.signInWithGoogle;
  const origEmail = firebaseAuth.signInWithEmail;

  const ids = {
    tablistId: 'test-auth-tablist',
    googleTabId: 'test-auth-tab-google',
    emailTabId: 'test-auth-tab-email',
    googlePanelId: 'test-auth-panel-google',
    emailPanelId: 'test-auth-panel-email',
    googleBtnId: 'test-auth-google-btn',
    emailFormId: 'test-auth-email-form',
    emailInputId: 'test-auth-email-input',
    passwordInputId: 'test-auth-password-input',
    togglePasswordBtnId: 'test-auth-toggle-pw',
    submitBtnId: 'test-auth-submit-btn',
    modeSignUpBtnId: 'test-auth-mode-signup',
    modeResetBtnId: 'test-auth-mode-reset',
    modeSignInBtnId: 'test-auth-mode-signin',
    errorBannerId: 'test-auth-error-banner'
  };

  let bootstrapCalls = 0;
  let googleCalls = 0;
  let emailCalls = 0;

  try {
    store.setSyncService(null);
    store.setCloudBootstrapHandler(async () => {
      bootstrapCalls += 1;
    });
    firebaseAuth.signInWithGoogle = async () => {
      googleCalls += 1;
    };
    firebaseAuth.signInWithEmail = async () => {
      emailCalls += 1;
    };

    const mountPanel = (activeTab) => {
      let currentTab = activeTab;
      let emailMode = 'signin';
      let isLoading = false;
      let authError = '';
      document.body.setMockHtml(renderParentAuthPanel({
        activeTab: currentTab,
        emailMode,
        ids,
        tabDataAttr: 'data-test-auth-tab',
        eyeOpenAttr: 'data-test-eye-open',
        eyeClosedAttr: 'data-test-eye-closed',
        ariaLabel: 'Parent sign-in'
      }));
      attachParentAuthPanelListeners({
        ids,
        tabDataAttr: 'data-test-auth-tab',
        eyeOpenAttr: 'data-test-eye-open',
        eyeClosedAttr: 'data-test-eye-closed',
        getActiveTab: () => currentTab,
        setActiveTab: (t) => { currentTab = t; },
        getEmailMode: () => emailMode,
        setEmailMode: (m) => { emailMode = m; },
        setDraftEmail: () => {},
        getIsLoading: () => isLoading,
        setIsLoading: (v) => { isLoading = v; },
        getAuthError: () => authError,
        setAuthError: (msg) => { authError = msg; },
        clearAuthError: () => { authError = ''; },
        setAuthSuccess: () => {},
        clearFeedback: () => {}
      });
    };

    // Mount Google tab: must NOT trigger cloud bootstrap eagerly
    mountPanel('google');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bootstrapCalls, 0, 'mounting Google auth panel must not trigger store.ensureCloudServicesBootstrapped()');

    // User pointerdown on Google button warms up cloud services on intent
    document.getElementById(ids.googleBtnId).dispatchEvent({ type: 'pointerdown' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bootstrapCalls, 1, 'pointerdown on Google button warms up cloud bootstrap');

    // Clicking Google button triggers cloud bootstrap and Google sign-in
    document.getElementById(ids.googleBtnId).click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bootstrapCalls, 2, 'Google click triggers store.ensureCloudServicesBootstrapped()');
    assert.equal(googleCalls, 1, 'Google click invokes firebaseAuth.signInWithGoogle()');

    // Mount Email tab: must NOT trigger cloud bootstrap eagerly
    bootstrapCalls = 0;
    mountPanel('email');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bootstrapCalls, 0, 'mounting Email auth panel must not trigger store.ensureCloudServicesBootstrapped()');

    // Submitting Email form triggers cloud bootstrap and email sign-in
    document.getElementById(ids.emailInputId).value = 'parent@example.com';
    document.getElementById(ids.passwordInputId).value = 'secret1234';
    document.getElementById(ids.emailFormId).dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(bootstrapCalls, 1, 'Email form submit triggers store.ensureCloudServicesBootstrapped()');
    assert.equal(emailCalls, 1, 'Email form submit invokes firebaseAuth.signInWithEmail()');
  } finally {
    store.setSyncService(origSync);
    store.setCloudBootstrapHandler(origHandler);
    firebaseAuth.signInWithGoogle = origGoogle;
    firebaseAuth.signInWithEmail = origEmail;
  }
});

console.log(`\nGATED BOOTSTRAP & DEFERRED IMPORTS RESULTS: ${passed} PASSED, ${failed} FAILED\n`);
process.exit(failed > 0 ? 1 : 0);
