/**
 * scratch/verify_join_onboarding_auth_guard.mjs
 *
 * Regression suite verifying that active onboarding steps are guarded in
 * firebaseAuth.handleAuthUser() when deferred anonymous sign-in or delayed
 * onAuthStateChanged(auth, null) fires during household sync-code join.
 */

import './setup_mock_env.js';
import assert from 'node:assert';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { firestoreSync, markQuotaExhaustedGlobal } from '../src/services/firestoreSyncService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { isActiveOnboardingStep, isActiveUnlinkedOnboardingStep } from '../src/utils/householdHeuristics.js';

// Keep background cloud pushes local-only during deterministic unit tests
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);
store.setSyncService(firestoreSync);

console.log('\n🧪 --- Running Join Onboarding Auth Guard Regression Suite --- 🧪\n');

let passed = 0;
function pass(msg) {
  console.log(`  ✅ PASS: ${msg}`);
  passed += 1;
}

function resetToFreshUnlinkedDevice(step = 'join') {
  localStorage.clear();
  persistentLink.clearSession();
  const state = store.getState();
  state.isAuthReady = true;
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.isDeviceRevoked = false;
  state.revokedDeviceIds = [];
  state.devices = {};
  state.householdSetupStep = step;
  state.household = {
    ...state.household,
    syncCode: '',
    name: '',
    parents: [],
    parentUids: [],
    parentEmails: [],
    lastSync: 'Not connected'
  };
  delete state.household.parentUser;
  state.heroes = [
    {
      id: 'hero_1',
      name: 'Little Hero',
      points: 0,
      coins: 0,
      tokens: 0,
      xp: 0,
      level: 1,
      streak: 0
    }
  ];
  state.selectedHero = state.heroes[0];
  state.taskCompletionLogs = [];
  state.taskLedgerLogs = [];
  state.movementSessionHistory = [];
  state.dentalBattleHistory = [];
  return state;
}

// =========================================================================
// TEST 1: Shared onboarding guard helpers
// =========================================================================
{
  assert.strictEqual(isActiveOnboardingStep('choice'), true);
  assert.strictEqual(isActiveOnboardingStep('create'), true);
  assert.strictEqual(isActiveOnboardingStep('join'), true);
  assert.strictEqual(isActiveOnboardingStep('auth'), false);
  assert.strictEqual(isActiveOnboardingStep('ready'), false);
  assert.strictEqual(isActiveOnboardingStep(undefined), false);

  assert.strictEqual(isActiveUnlinkedOnboardingStep('join'), true);
  assert.strictEqual(isActiveUnlinkedOnboardingStep('choice'), false);
  assert.strictEqual(isActiveUnlinkedOnboardingStep('create'), false);
  assert.strictEqual(isActiveUnlinkedOnboardingStep('auth'), false);
  assert.strictEqual(isActiveUnlinkedOnboardingStep('ready'), false);
  assert.strictEqual(isActiveUnlinkedOnboardingStep(null), false);
  pass('Shared onboarding guard helpers distinguish all onboarding steps vs unlinked join step');
}

// =========================================================================
// TEST 2: First-attempt invalid sync code (HERO-INVALID1) on fresh device
//         survives deferred anonymous sign-in, renders #join-error-banner,
//         and retains HERO-INVALID1 in #input-join-code
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('join');
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origFetchDoc = firestoreSync._fetchHouseholdDoc;
  const origStartSync = firestoreSync.startSync;
  const origStopSync = firestoreSync.stopSync;

  let notifyCountDuringAuthHandler = 0;
  let trackingAuthNotify = false;
  const unsub = store.subscribe(() => {
    if (trackingAuthNotify) notifyCountDuringAuthHandler += 1;
  });

  try {
    firestoreSync._ensureAuthReady = async () => {
      const anonUser = { uid: 'anon_first_attempt_invalid', isAnonymous: true };
      trackingAuthNotify = true;
      await firebaseAuth.handleAuthUser(anonUser);
      trackingAuthNotify = false;
      return anonUser;
    };
    firestoreSync._fetchHouseholdDoc = async () => {
      throw new Error('_fetchHouseholdDoc must not be called during single-pass joinHousehold');
    };
    firestoreSync.stopSync = () => {};
    firestoreSync.startSync = (_code, cb) => {
      if (cb) {
        cb({ exists: () => false, data: () => null }, null);
      }
    };

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();

    const joinInput = document.getElementById('input-join-code');
    joinInput.value = 'HERO-INVALID1';
    joinInput.dispatchEvent({ type: 'input', target: joinInput });

    const joinForm = document.getElementById('join-household-form');
    await joinForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 0));

    assert.strictEqual(state.householdSetupStep, 'join', 'First-attempt invalid sync code must keep householdSetupStep on "join"');
    assert.strictEqual(notifyCountDuringAuthHandler, 0, 'handleAuthUser(anonUser) must not redundantly call store.notify() while on "join"');
    assert.strictEqual(state.isAuthenticated, false, 'Device must remain unauthenticated after failed join');
    assert.strictEqual(state.isHouseholdConfigured, false, 'Household must remain unconfigured after failed join');

    const errorHtml = renderLandingAuthModal();
    document.body.setMockHtml(errorHtml);
    attachLandingAuthModalListeners();
    assert(errorHtml.includes('id="join-error-banner"'), 'Failed first-attempt join must render #join-error-banner');
    assert(errorHtml.includes('value="HERO-INVALID1"'), '#input-join-code must retain HERO-INVALID1 after failed join');
    const bannerText = document.querySelector('[data-join-error-message]')?.textContent || '';
    assert(bannerText.includes('HERO-INVALID1'), `Expected error banner to mention HERO-INVALID1, got: "${bannerText}"`);
    pass('First-attempt invalid sync code survives deferred anonymous sign-in, renders #join-error-banner, and retains input');
  } finally {
    unsub();
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._fetchHouseholdDoc = origFetchDoc;
    firestoreSync.startSync = origStartSync;
    firestoreSync.stopSync = origStopSync;
  }
}

// =========================================================================
// TEST 3: First-attempt valid sync code on fresh device completes joinHousehold()
//         and transitions state.householdSetupStep to 'ready'
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('join');
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origFetchDoc = firestoreSync._fetchHouseholdDoc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origStartSync = firestoreSync.startSync;
  const origStopSync = firestoreSync.stopSync;

  try {
    let anonFired = false;
    firestoreSync._ensureAuthReady = async () => {
      const anonUser = { uid: 'anon_first_attempt_valid', isAnonymous: true };
      await firebaseAuth.handleAuthUser(anonUser);
      anonFired = true;
      return anonUser;
    };
    firestoreSync._fetchHouseholdDoc = async (code) => ({
      exists: () => code === 'HERO-VALID123',
      data: () => ({ householdName: 'The Starlight Family' })
    });
    firestoreSync._updateDoc = async () => {};
    firestoreSync.stopSync = () => {};
    firestoreSync.startSync = (_code, cb) => {
      if (cb) {
        cb({ exists: () => true, data: () => ({ householdName: 'The Starlight Family' }) });
      }
    };

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();

    const joinInput = document.getElementById('input-join-code');
    joinInput.value = 'HERO-VALID123';
    joinInput.dispatchEvent({ type: 'input', target: joinInput });

    const joinForm = document.getElementById('join-household-form');
    await joinForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 20));

    assert.strictEqual(anonFired, true, 'Deferred anonymous sign-in should have fired during joinHousehold()');
    assert.strictEqual(state.householdSetupStep, 'ready', 'First-attempt valid sync code must transition householdSetupStep to "ready"');
    assert.strictEqual(state.isAuthenticated, true, 'Valid join must set isAuthenticated=true');
    assert.strictEqual(state.isHouseholdConfigured, true, 'Valid join must set isHouseholdConfigured=true');
    assert.strictEqual(state.household.syncCode, 'HERO-VALID123', 'Valid join must persist normalized syncCode');
    pass('First-attempt valid sync code completes joinHousehold() and transitions to "ready"');
  } finally {
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._fetchHouseholdDoc = origFetchDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync.startSync = origStartSync;
    firestoreSync.stopSync = origStopSync;
  }
}

// =========================================================================
// TEST 4: Delayed handleAuthUser(null) while on 'join' preserves 'join'
//         without calling store.notify() redundantly
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('join');
  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount += 1; });

  try {
    await firebaseAuth.handleAuthUser(null);
    assert.strictEqual(state.householdSetupStep, 'join', 'Delayed handleAuthUser(null) must preserve "join" step');
    assert.strictEqual(notifyCount, 0, 'Delayed handleAuthUser(null) on "join" with unchanged state must not call store.notify()');
    pass('Delayed handleAuthUser(null) preserves "join" step without redundant store.notify()');
  } finally {
    unsub();
  }
}

// =========================================================================
// TEST 5: 'choice' and 'create' remain guarded against unauthenticated access
// =========================================================================
{
  for (const guardedStep of ['choice', 'create']) {
    const state = resetToFreshUnlinkedDevice(guardedStep);
    await firebaseAuth.handleAuthUser(null);
    assert.strictEqual(state.householdSetupStep, 'auth', `Unauthenticated handleAuthUser(null) must reset "${guardedStep}" to "auth"`);

    resetToFreshUnlinkedDevice(guardedStep);
    await firebaseAuth.handleAuthUser({ uid: 'anon_unlinked', isAnonymous: true });
    assert.strictEqual(store.getState().householdSetupStep, 'auth', `Anonymous handleAuthUser() must reset "${guardedStep}" to "auth"`);
  }
  pass('"choice" and "create" steps remain guarded and reset to "auth" for unauthenticated/anonymous sessions');
}

// =========================================================================
// TEST 6: Revoked device still forces householdSetupStep to 'auth'
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('join');
  state.isDeviceRevoked = true;

  await firebaseAuth.handleAuthUser({ uid: 'anon_revoked', isAnonymous: true });
  assert.strictEqual(state.householdSetupStep, 'auth', 'Revoked device must reset "join" to "auth" on anonymous auth event');
  assert.strictEqual(state.isDeviceRevoked, true, 'Revoked flag must remain true');

  state.householdSetupStep = 'join';
  await firebaseAuth.handleAuthUser(null);
  assert.strictEqual(state.householdSetupStep, 'auth', 'Revoked device must reset "join" to "auth" on null auth event');
  pass('Revocation barrier runs before onboarding guard and locks revoked devices to "auth"');
}

// =========================================================================
// TEST 7: Explicit firebaseAuth.signOut() still clears credentials and sets 'auth'
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('ready');
  state.isAuthenticated = true;
  state.isHouseholdConfigured = true;
  state.household.syncCode = 'HERO-SIGN9999';
  state.household.parentUser = { uid: 'parent_uid', email: 'parent@example.com', displayName: 'Parent', isAnonymous: false };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ household: { syncCode: 'HERO-SIGN9999' } }));

  const origAuthSignOut = firebaseAuth.authApi.signOut;
  firebaseAuth.authApi.signOut = async () => {};
  try {
    await firebaseAuth.signOut();
    assert.strictEqual(state.householdSetupStep, 'auth', 'signOut() must set householdSetupStep to "auth"');
    assert.strictEqual(state.isAuthenticated, false, 'signOut() must set isAuthenticated to false');
    assert.strictEqual(state.isHouseholdConfigured, false, 'signOut() must set isHouseholdConfigured to false');
    assert.strictEqual(state.household.syncCode, '', 'signOut() must clear syncCode');
    assert.strictEqual(state.household.parentUser, undefined, 'signOut() must clear parentUser');
    assert.strictEqual(localStorage.getItem(STORAGE_KEY), null, 'signOut() must clear persisted storage');
    pass('Explicit firebaseAuth.signOut() clears credentials and resets householdSetupStep to "auth"');
  } finally {
    firebaseAuth.authApi.signOut = origAuthSignOut;
  }
}

// =========================================================================
// TEST 8: Clicking #auth-back-to-choice-btn during an in-flight join resets
//         isJoinLoading and ignores stale resolution
// =========================================================================
{
  const state = resetToFreshUnlinkedDevice('join');
  const origJoinExisting = store.joinExistingHousehold.bind(store);
  let resolveInFlightJoin;

  try {
    store.joinExistingHousehold = () => new Promise((resolve) => {
      resolveInFlightJoin = resolve;
    });

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();

    const joinInput = document.getElementById('input-join-code');
    joinInput.value = 'HERO-SLOW1234';
    joinInput.dispatchEvent({ type: 'input', target: joinInput });

    const joinForm = document.getElementById('join-household-form');
    const submitPromise = joinForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });

    // Re-render while loading, then click Back
    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    assert(document.body.innerHTML.includes('Connecting...'), 'Join screen should show loading state while in flight');

    const backBtn = document.getElementById('auth-back-to-choice-btn');
    backBtn.click();
    assert.strictEqual(state.householdSetupStep, 'auth', 'Back button on unlinked device should return to "auth"');

    // Resolve stale in-flight request after user navigated back
    resolveInFlightJoin({ success: false, code: 'NOT_FOUND', error: 'Stale error should be ignored' });
    await submitPromise;
    await new Promise((r) => setTimeout(r, 0));

    // Re-open join screen and confirm button is enabled and no stale error banner is present
    state.householdSetupStep = 'join';
    const reopenedHtml = renderLandingAuthModal();
    assert(!reopenedHtml.includes('Connecting...'), 'isJoinLoading must be reset after clicking Back');
    assert(!reopenedHtml.includes('id="join-error-banner"'), 'Stale join failure must not populate #join-error-banner after clicking Back');
    pass('Clicking #auth-back-to-choice-btn resets isJoinLoading and ignores stale in-flight join results');
  } finally {
    store.joinExistingHousehold = origJoinExisting;
  }
}

console.log(`\n=============================================`);
console.log(`ALL ${passed} JOIN ONBOARDING AUTH GUARD TESTS PASSED!`);
console.log(`=============================================\n`);

process.exit(0);
