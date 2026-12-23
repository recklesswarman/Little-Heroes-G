/**
 * scratch/verify_onboarding_reload_readiness.mjs
 *
 * Regression suite verifying centralized household readiness resolution and
 * decoupling bare parentUser from active household status across reloads.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  isExistingActiveHousehold,
  hasSignedInParentUser,
  isDeviceRevokedState,
  resolveHouseholdReadiness,
  RETIRED_SHARED_HOUSEHOLD_CODES
} from '../src/utils/householdHeuristics.js';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { firestoreSync, markQuotaExhaustedGlobal } from '../src/services/firestoreSyncService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';

// Keep background cloud paths local-only for deterministic offline tests
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);
persistentLink.lookupHouseholdForUser = async () => null;
persistentLink.syncPersistentLinkToCloud = async () => {};
firestoreSync.startSync = () => {};
firestoreSync.pushStateToCloud = () => {};
firestoreSync.stopSync = () => {};

let passed = 0;
function pass(msg) {
  passed += 1;
  console.log(`  ✅ PASS: ${msg}`);
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  store.flushPendingLocalSave();
};

console.log('\n🧪 --- Running Onboarding Reload & Centralized Readiness Tests --- 🧪\n');

// =========================================================================
// 1. isExistingActiveHousehold decouples bare parentUser
// =========================================================================
{
  const bareParentState = {
    isAuthenticated: true,
    isHouseholdConfigured: false,
    householdSetupStep: 'choice',
    household: {
      syncCode: '',
      name: 'The Hero Family',
      parentUser: {
        uid: 'new_parent_uid_1',
        email: 'newparent@example.com',
        displayName: 'New Parent',
        isAnonymous: false,
        emailVerified: false
      },
      parents: [],
      parentEmails: []
    },
    heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1, streak: 0 }],
    selectedHero: { id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1, streak: 0 }
  };

  assert.equal(hasSignedInParentUser(bareParentState), true);
  assert.equal(isExistingActiveHousehold(bareParentState), false, 'Bare parentUser alone must NOT count as an existing household');

  assert.equal(
    isExistingActiveHousehold({
      ...bareParentState,
      household: { ...bareParentState.household, syncCode: 'HERO-9K4M2P7X' }
    }),
    true,
    'Usable syncCode counts as an existing household'
  );

  assert.equal(
    isExistingActiveHousehold({
      ...bareParentState,
      household: { ...bareParentState.household, parents: [{ uid: 'p1', displayName: 'Mom' }] }
    }),
    true,
    'Configured household.parents counts as an existing household'
  );

  assert.equal(
    isExistingActiveHousehold({
      ...bareParentState,
      household: { ...bareParentState.household, parentEmails: ['mom@example.com'] }
    }),
    true,
    'Configured household.parentEmails counts as an existing household'
  );

  assert.equal(
    isExistingActiveHousehold({
      ...bareParentState,
      heroes: [{ id: 'hero_1', name: 'Maya', points: 50, coins: 100, level: 2 }]
    }),
    true,
    'Local household progress counts as an existing household'
  );

  assert.equal(
    isExistingActiveHousehold({
      ...bareParentState,
      household: { ...bareParentState.household, syncCode: RETIRED_SHARED_HOUSEHOLD_CODES[0] }
    }),
    false,
    'Retired shared code + bare parentUser must NOT count as an existing household'
  );

  pass('isExistingActiveHousehold excludes bare parentUser while preserving syncCode, parents, parentEmails, and local progress');
}

// =========================================================================
// 2. resolveHouseholdReadiness classifies all 4 states with strict precedence
// =========================================================================
{
  const parentUser = { uid: 'u_parent', email: 'p@example.com', displayName: 'Parent', isAnonymous: false };

  // 2a. Revoked takes precedence over syncCode, parentUser, and onboarding steps
  const revokedRes = resolveHouseholdReadiness(
    {
      isDeviceRevoked: false,
      revokedDeviceIds: ['dev_revoked_1'],
      isAuthenticated: true,
      isHouseholdConfigured: true,
      pendingHouseholdHandoff: true,
      householdSetupStep: 'choice',
      household: { syncCode: 'HERO-4321', parentUser }
    },
    { deviceId: 'dev_revoked_1', persistentCode: 'HERO-4321', hasConfirmedAuthSession: true, preserveUnlinkedOnboarding: true }
  );
  assert.equal(isDeviceRevokedState({ revokedDeviceIds: ['dev_revoked_1'] }, 'dev_revoked_1'), true);
  assert.equal(revokedRes.status, 'revoked');
  assert.equal(revokedRes.isAuthenticated, false);
  assert.equal(revokedRes.isHouseholdConfigured, false);
  assert.equal(revokedRes.pendingHouseholdHandoff, false);
  assert.equal(revokedRes.householdSetupStep, 'auth');
  assert.equal(revokedRes.syncCode, '');

  // 2b. Existing household preserves handoff when pendingHouseholdHandoff is true
  const handoffRes = resolveHouseholdReadiness(
    {
      pendingHouseholdHandoff: true,
      householdSetupStep: 'handoff',
      household: { syncCode: 'HERO-9988' }
    },
    { hasConfirmedAuthSession: true }
  );
  assert.equal(handoffRes.status, 'existing_household');
  assert.equal(handoffRes.isAuthenticated, true);
  assert.equal(handoffRes.isHouseholdConfigured, true);
  assert.equal(handoffRes.pendingHouseholdHandoff, true);
  assert.equal(handoffRes.householdSetupStep, 'handoff');
  assert.equal(handoffRes.syncCode, 'HERO-9988');

  // 2c. Active parent onboarding preserves choice and create
  for (const step of ['choice', 'create', 'join']) {
    const onboardingRes = resolveHouseholdReadiness(
      {
        isAuthenticated: true,
        isHouseholdConfigured: false,
        householdSetupStep: step,
        household: { syncCode: '', parentUser, parents: [], parentEmails: [] },
        heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }]
      },
      { hasConfirmedAuthSession: true }
    );
    assert.equal(onboardingRes.status, 'active_parent_onboarding');
    assert.equal(onboardingRes.isAuthenticated, true);
    assert.equal(onboardingRes.isHouseholdConfigured, false);
    assert.equal(onboardingRes.householdSetupStep, step);
    assert.equal(onboardingRes.syncCode, '');
    assert.equal(onboardingRes.shouldClearParentUser, false);
  }

  // 2d. Unauthenticated visitor clears parentUser and resets choice/create to auth while preserving join
  const unauthChoice = resolveHouseholdReadiness(
    {
      isAuthenticated: true,
      isHouseholdConfigured: false,
      householdSetupStep: 'choice',
      household: { syncCode: '', parentUser, parents: [], parentEmails: [] }
    },
    { hasConfirmedAuthSession: false, preserveUnlinkedOnboarding: true }
  );
  assert.equal(unauthChoice.status, 'unauthenticated_visitor');
  assert.equal(unauthChoice.isAuthenticated, false);
  assert.equal(unauthChoice.isHouseholdConfigured, false);
  assert.equal(unauthChoice.householdSetupStep, 'auth');
  assert.equal(unauthChoice.shouldClearParentUser, true);

  const unauthJoin = resolveHouseholdReadiness(
    {
      isAuthenticated: true,
      isHouseholdConfigured: false,
      householdSetupStep: 'join',
      household: { syncCode: '', parentUser, parents: [], parentEmails: [] }
    },
    { hasConfirmedAuthSession: false, preserveUnlinkedOnboarding: true }
  );
  assert.equal(unauthJoin.status, 'unauthenticated_visitor');
  assert.equal(unauthJoin.isAuthenticated, false);
  assert.equal(unauthJoin.isHouseholdConfigured, false);
  assert.equal(unauthJoin.householdSetupStep, 'join');
  assert.equal(unauthJoin.shouldClearParentUser, true);

  pass('resolveHouseholdReadiness classifies revoked, existing_household, active_parent_onboarding, and unauthenticated_visitor');
}

// =========================================================================
// 3. Reload after email/password sign-up on 'choice' stays on 'choice'
// =========================================================================
{
  localStorage.clear();
  persistentLink.clearSession();
  store.loadState();

  const emailParent = {
    uid: 'email_signup_uid_1',
    email: 'verifyme@example.com',
    displayName: 'Verify Parent',
    isAnonymous: false,
    emailVerified: false
  };
  await firebaseAuth.handleAuthUser(emailParent);
  await flushMicrotasks();

  let state = store.getState();
  assert.equal(state.isAuthenticated, true);
  assert.equal(state.isHouseholdConfigured, false);
  assert.equal(state.householdSetupStep, 'choice');
  assert.equal(state.household.syncCode, '');

  // Simulate full browser reload
  store.loadState();
  state = store.getState();
  assert.equal(state.isAuthenticated, true, 'Reload on choice must keep isAuthenticated=true');
  assert.equal(state.isHouseholdConfigured, false, 'Reload on choice must keep isHouseholdConfigured=false');
  assert.equal(state.householdSetupStep, 'choice', 'Reload on choice must keep householdSetupStep="choice"');
  assert.equal(state.household.syncCode, '', 'Reload on choice must not assign a syncCode');
  assert.equal(state.household.parentUser?.uid, emailParent.uid, 'Reload on choice must retain parentUser');

  // Firebase Auth re-emits the signed-in user after reload
  await firebaseAuth.handleAuthUser({ ...emailParent, emailVerified: true });
  state = store.getState();
  assert.equal(state.isAuthenticated, true);
  assert.equal(state.isHouseholdConfigured, false);
  assert.equal(state.householdSetupStep, 'choice');
  assert.equal(state.household.parentUser?.emailVerified, true);

  pass('Reload after email/password sign-up on choice keeps isAuthenticated=true, isHouseholdConfigured=false, step="choice"');
}

// =========================================================================
// 4. Reload after Google sign-in on 'create' resumes 'create'
// =========================================================================
{
  localStorage.clear();
  persistentLink.clearSession();
  store.loadState();

  const googleParent = {
    uid: 'google_signup_uid_2',
    email: 'googleparent@example.com',
    displayName: 'Google Parent',
    isAnonymous: false,
    emailVerified: true
  };
  await firebaseAuth.handleAuthUser(googleParent);
  await flushMicrotasks();

  // Parent clicks "Create New Household"
  store.setHouseholdSetupStep('create');
  await flushMicrotasks();

  const persistedBeforeReload = JSON.parse(localStorage.getItem(STORAGE_KEY));
  assert.equal(persistedBeforeReload.householdSetupStep, 'create', 'setHouseholdSetupStep("create") must persist to localStorage');

  // Simulate full browser reload
  store.loadState();
  let state = store.getState();
  assert.equal(state.isAuthenticated, true, 'Reload on create must keep isAuthenticated=true');
  assert.equal(state.isHouseholdConfigured, false, 'Reload on create must keep isHouseholdConfigured=false');
  assert.equal(state.householdSetupStep, 'create', 'Reload on create must resume householdSetupStep="create"');
  assert.equal(state.household.syncCode, '', 'Reload on create must keep syncCode empty');

  // Firebase Auth re-emits the same signed-in Google parent after reload
  await firebaseAuth.handleAuthUser(googleParent);
  state = store.getState();
  assert.equal(state.isAuthenticated, true);
  assert.equal(state.isHouseholdConfigured, false);
  assert.equal(state.householdSetupStep, 'create', 'handleAuthUser for same parent must preserve "create" step across reload');
  assert.equal(state.household.syncCode, '');

  pass('Reload after Google sign-in on create persists and resumes householdSetupStep="create"');
}

// =========================================================================
// 5. handleAuthUser(null) and anonymous user on persisted unconfigured parent
//    reset 'choice'/'create' to 'auth' and clear stale parentUser, while
//    preserving 'join'
// =========================================================================
{
  for (const guardedStep of ['choice', 'create']) {
    for (const authPayload of [null, { uid: 'anon_reload_1', isAnonymous: true }]) {
      localStorage.clear();
      persistentLink.clearSession();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        isAuthenticated: true,
        isHouseholdConfigured: false,
        householdSetupStep: guardedStep,
        household: {
          syncCode: '',
          name: 'The Hero Family',
          parentUser: {
            uid: 'stale_parent_uid',
            email: 'stale@example.com',
            displayName: 'Stale Parent',
            isAnonymous: false
          },
          parents: [],
          parentEmails: []
        },
        heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }]
      }));

      store.loadState();
      await firebaseAuth.handleAuthUser(authPayload);
      await flushMicrotasks();

      const state = store.getState();
      assert.equal(state.isAuthenticated, false, `Step "${guardedStep}" must reset isAuthenticated=false`);
      assert.equal(state.isHouseholdConfigured, false, `Step "${guardedStep}" must keep isHouseholdConfigured=false`);
      assert.equal(state.householdSetupStep, 'auth', `Step "${guardedStep}" must reset to "auth"`);
      assert.equal(state.household.parentUser, undefined, `Step "${guardedStep}" must clear stale parentUser`);
      assert.equal(state.household.syncCode, '', `Step "${guardedStep}" must keep syncCode empty`);
      assert.equal(state.household.lastSync, 'Not connected', `Step "${guardedStep}" must set lastSync="Not connected" (not "This device only")`);
    }
  }

  // Verify 'join' is preserved while stale parentUser is still cleared
  localStorage.clear();
  persistentLink.clearSession();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    isAuthenticated: true,
    isHouseholdConfigured: false,
    householdSetupStep: 'join',
    household: {
      syncCode: '',
      name: 'The Hero Family',
      parentUser: {
        uid: 'stale_join_parent',
        email: 'stalejoin@example.com',
        displayName: 'Stale Join Parent',
        isAnonymous: false
      },
      parents: [],
      parentEmails: []
    },
    heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }]
  }));
  store.loadState();
  await firebaseAuth.handleAuthUser(null);
  await flushMicrotasks();
  const joinState = store.getState();
  assert.equal(joinState.isAuthenticated, false);
  assert.equal(joinState.isHouseholdConfigured, false);
  assert.equal(joinState.householdSetupStep, 'join', 'Unauthenticated handleAuthUser(null) must preserve "join" step');
  assert.equal(joinState.household.parentUser, undefined, 'Stale parentUser must be cleared even when preserving "join"');

  pass('Unauthenticated/anonymous handleAuthUser clears stale parentUser, resets choice/create to auth, and preserves join');
}

// =========================================================================
// 6. Existing local-only family (without syncCode) still restores to ready
// =========================================================================
{
  localStorage.clear();
  persistentLink.clearSession();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    isAuthenticated: true,
    isHouseholdConfigured: true,
    householdSetupStep: 'ready',
    household: {
      syncCode: '',
      name: 'The Local Family',
      parents: [{ uid: 'local_p1', displayName: 'Local Mom' }],
      parentEmails: ['localmom@example.com']
    },
    heroes: [{ id: 'hero_1', name: 'Sam', points: 40, coins: 80, level: 2 }]
  }));

  store.loadState();
  let state = store.getState();
  assert.equal(state.isAuthenticated, true);
  assert.equal(state.isHouseholdConfigured, true);
  assert.equal(state.householdSetupStep, 'ready');
  assert.equal(state.household.syncCode, '');

  await firebaseAuth.handleAuthUser(null);
  state = store.getState();
  assert.equal(state.isAuthenticated, true);
  assert.equal(state.isHouseholdConfigured, true);
  assert.equal(state.householdSetupStep, 'ready');
  assert.equal(state.household.syncCode, '');
  assert.equal(state.household.lastSync, 'This device only');

  pass('Existing local-only family restores to ready with empty syncCode and stays local-only offline');
}

console.log(`\n=============================================================`);
console.log(`ALL ${passed} ONBOARDING RELOAD & READINESS TESTS PASSED!`);
console.log(`=============================================================\n`);

process.exit(0);
