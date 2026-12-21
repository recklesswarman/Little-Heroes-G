/**
 * scratch/verify_handoff_auth_and_reload.mjs
 *
 * Integration test for decoupling `pendingHouseholdHandoff` from `householdSetupStep`.
 * Loads live `store.js`, `firebaseAuthService.js`, `firestoreSyncService.js`, and
 * `LandingAuthModal.js` WITHOUT stubbing `handleAuthUser` or `loadState`.
 *
 * Verifies:
 *  1. `initNewHousehold` sets `pendingHouseholdHandoff = true` and `householdSetupStep = 'handoff'`.
 *  2. Live `firebaseAuth.handleAuthUser` (anonymous user, signed-in parent user) and
 *     `firebaseAuth.simulateLocalParentAuth` preserve `pendingHouseholdHandoff === true`
 *     and keep `householdSetupStep === 'handoff'`.
 *  3. `buildCloudStateSnapshot` excludes `pendingHouseholdHandoff` (strictly local-only),
 *     and `hydrateFromCloud` ignores `pendingHouseholdHandoff` from cloud snapshots.
 *  4. `store.loadState()` preserves `pendingHouseholdHandoff === true` and `householdSetupStep === 'handoff'`
 *     across reloads for an existing household, and defaults safely to `false` / `'ready'` for
 *     older `localStorage` payloads without `pendingHouseholdHandoff`.
 *  5. `LandingAuthModal` gates handoff rendering on `pendingHouseholdHandoff === true` even if
 *     `householdSetupStep` is externally mutated to `'ready'`.
 *  6. `completeHouseholdHandoff('dashboard')`, `completeHouseholdHandoff('parent_portal')`,
 *     `signOutHousehold()`, `firebaseAuth.signOut()`, `handleDeviceRevoked()`, and
 *     `joinExistingHousehold()` all clear `pendingHouseholdHandoff` to `false`.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY, KID_AVATARS } from '../src/state/store.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { firestoreSync, buildCloudStateSnapshot } from '../src/services/firestoreSyncService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import {
  renderLandingAuthModal,
  attachLandingAuthModalListeners
} from '../src/components/LandingAuthModal.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error('    ', err?.stack || err);
    failed++;
  }
}

// Stub only network/Firestore transport endpoints so offline Node tests never hang
// on 127.0.0.1:1 while keeping store.js, firebaseAuthService.js, and snapshot builders live.
ledgerClient.setCallableForTest(async () => ({ created: false }));
persistentLink.establishPersistentLink = async () => ({ success: true });
persistentLink.lookupHouseholdForUser = async () => null;
persistentLink.isSessionCurrent = async () => true;
firestoreSync.startSync = () => {};
firestoreSync.pushStateToCloud = () => {};
firestoreSync.stopSync = () => {};
firestoreSync._ensureAuthReady = async () => {};

console.log('\n🧪 === Handoff Auth, Cloud Sync & Reload Integration Verification === 🧪\n');

// ---------------------------------------------------------------------------
// 1. Default state & initNewHousehold sets pendingHouseholdHandoff = true
// ---------------------------------------------------------------------------
await test('defaultState initializes pendingHouseholdHandoff to false', () => {
  localStorage.clear();
  const fresh = store.loadState();
  assert.equal(fresh.pendingHouseholdHandoff, false);
});

let createdSyncCode = '';

await test('initNewHousehold sets pendingHouseholdHandoff=true and householdSetupStep=handoff', async () => {
  localStorage.clear();
  store.state = store.loadState();
  const res = await store.initNewHousehold({
    familyName: 'The Rocket Family',
    children: [
      { name: 'Leo', avatar: KID_AVATARS[0].url },
      { name: 'Maya', avatar: KID_AVATARS[1].url }
    ]
  });
  assert.equal(res.success, true);
  createdSyncCode = res.syncCode;
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
  assert.equal(store.state.isAuthenticated, true);
  assert.equal(store.state.isHouseholdConfigured, true);
});

// ---------------------------------------------------------------------------
// 2. Live FirebaseAuthService.handleAuthUser & simulateLocalParentAuth preserve handoff
// ---------------------------------------------------------------------------
await test('handleAuthUser with anonymous user preserves pendingHouseholdHandoff and handoff step', async () => {
  await firebaseAuth.handleAuthUser({ uid: 'anon_device_1', isAnonymous: true });
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
});

await test('handleAuthUser with null user (offline device) preserves pendingHouseholdHandoff', async () => {
  await firebaseAuth.handleAuthUser(null);
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
});

await test('handleAuthUser with signed-in parent user (local household branch) preserves pendingHouseholdHandoff', async () => {
  persistentLink.lookupHouseholdForUser = async () => null;
  await firebaseAuth.handleAuthUser({
    uid: 'parent_uid_123',
    email: 'parent@example.com',
    displayName: 'Alex Parent',
    isAnonymous: false
  });
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
});

await test('handleAuthUser with signed-in parent user (existingLink branch, same household) preserves pendingHouseholdHandoff', async () => {
  persistentLink.lookupHouseholdForUser = async () => ({ householdCode: createdSyncCode });
  firestoreSync.currentCode = createdSyncCode;
  firestoreSync.unsubscribe = () => {};
  await firebaseAuth.handleAuthUser({
    uid: 'parent_uid_123',
    email: 'parent@example.com',
    displayName: 'Alex Parent',
    isAnonymous: false
  });
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
  firestoreSync.unsubscribe = null;
  persistentLink.lookupHouseholdForUser = async () => null;
});

await test('simulateLocalParentAuth preserves pendingHouseholdHandoff and handoff step', () => {
  firebaseAuth.simulateLocalParentAuth('Parent Explorer');
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
});

// ---------------------------------------------------------------------------
// 3. Cloud snapshot exclusion & hydrateFromCloud isolation
// ---------------------------------------------------------------------------
await test('buildCloudStateSnapshot excludes pendingHouseholdHandoff so it stays device-local', () => {
  const snapshot = buildCloudStateSnapshot(store.state, { authoritative: false });
  assert.equal('pendingHouseholdHandoff' in snapshot, false, 'pendingHouseholdHandoff must not be pushed to cloud snapshot');
  assert.equal('householdSetupStep' in snapshot, false, 'householdSetupStep must not be pushed to cloud snapshot');
});

await test('hydrateFromCloud ignores pendingHouseholdHandoff from cloud snapshot and preserves local true', () => {
  store.hydrateFromCloud({
    householdName: 'The Rocket Family',
    stateSnapshot: {
      pendingHouseholdHandoff: false,
      householdSetupStep: 'ready'
    }
  });
  assert.equal(store.state.pendingHouseholdHandoff, true);
  assert.equal(store.state.householdSetupStep, 'handoff');
});

await test('hydrateFromCloud does not turn on pendingHouseholdHandoff on a joined child tablet', () => {
  store.state.pendingHouseholdHandoff = false;
  store.state.householdSetupStep = 'ready';
  store.hydrateFromCloud({
    householdName: 'The Rocket Family',
    stateSnapshot: {
      pendingHouseholdHandoff: true,
      householdSetupStep: 'handoff'
    }
  });
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'ready');
});

// ---------------------------------------------------------------------------
// 4. Reload persistence via store.loadState() & legacy localStorage upgrade
// ---------------------------------------------------------------------------
await test('store.loadState() restores pendingHouseholdHandoff=true and householdSetupStep=handoff on reload', () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store.saveState(true);

  const reloaded = store.loadState();
  assert.equal(reloaded.isAuthenticated, true);
  assert.equal(reloaded.isHouseholdConfigured, true);
  assert.equal(reloaded.pendingHouseholdHandoff, true);
  assert.equal(reloaded.householdSetupStep, 'handoff');
  assert.equal(reloaded.household.syncCode, createdSyncCode);
});

await test('store.loadState() defaults pendingHouseholdHandoff to false for legacy localStorage payloads', () => {
  const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
  delete raw.pendingHouseholdHandoff;
  raw.householdSetupStep = 'handoff';
  localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));

  const upgraded = store.loadState();
  assert.equal(upgraded.isAuthenticated, true);
  assert.equal(upgraded.isHouseholdConfigured, true);
  assert.equal(upgraded.pendingHouseholdHandoff, false);
  assert.equal(upgraded.householdSetupStep, 'ready');
});

// ---------------------------------------------------------------------------
// 5. LandingAuthModal gates on pendingHouseholdHandoff even if householdSetupStep is mutated
// ---------------------------------------------------------------------------
await test('LandingAuthModal renders handoff screen when pendingHouseholdHandoff=true even if householdSetupStep=ready', () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'ready';
  const html = renderLandingAuthModal();
  assert.ok(html.includes('id="handoff-sync-code"'), 'Handoff sync code element must render');
  assert.ok(html.includes(createdSyncCode), 'Handoff screen must show household sync code');
});

// ---------------------------------------------------------------------------
// 6. Explicit clearing transitions: completeHouseholdHandoff, skip, join, signOut, revoke
// ---------------------------------------------------------------------------
await test('completeHouseholdHandoff clears pendingHouseholdHandoff for dashboard and parent_portal', () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store.completeHouseholdHandoff('dashboard');
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'ready');
  assert.equal(store.state.activeView, 'dashboard');

  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store.completeHouseholdHandoff('parent_portal');
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'ready');
  assert.equal(store.state.activeView, 'parent_portal');
  assert.equal(store.isParentUnlocked(), true);
});

await test('clicking #handoff-skip-btn clears pendingHouseholdHandoff and routes to dashboard', () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  const skipBtn = document.getElementById('handoff-skip-btn');
  assert.ok(skipBtn, '#handoff-skip-btn should exist');
  skipBtn.click();
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'ready');
  assert.equal(store.state.activeView, 'dashboard');
});

await test('joinExistingHousehold clears pendingHouseholdHandoff to false', async () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  const prevJoin = firestoreSync.joinHousehold;
  firestoreSync.joinHousehold = async () => ({ success: true, householdName: 'Joined Family' });
  try {
    const res = await store.joinExistingHousehold('HERO-ABCD1234');
    assert.equal(res.success, true);
    assert.equal(store.state.pendingHouseholdHandoff, false);
    assert.equal(store.state.householdSetupStep, 'ready');
  } finally {
    firestoreSync.joinHousehold = prevJoin;
  }
});

await test('signOutHousehold and firebaseAuth.signOut clear pendingHouseholdHandoff to false', async () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  await store.signOutHousehold();
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'auth');

  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  await firebaseAuth.signOut();
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'auth');
});

await test('handleDeviceRevoked and revoked handleAuthUser clear pendingHouseholdHandoff to false', async () => {
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store.handleDeviceRevoked();
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'auth');
  assert.equal(store.state.isDeviceRevoked, true);

  store.state.pendingHouseholdHandoff = true;
  store.state.isDeviceRevoked = true;
  await firebaseAuth.handleAuthUser({ uid: 'anon_revoked', isAnonymous: true });
  assert.equal(store.state.pendingHouseholdHandoff, false);
  assert.equal(store.state.householdSetupStep, 'auth');
});

console.log(`\n=============================================================`);
console.log(`HANDOFF AUTH & RELOAD RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================================\n`);

process.exit(failed > 0 ? 1 : 0);
