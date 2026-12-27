/**
 * scratch/verify_single_pass_snapshot_join.mjs
 *
 * Verifies single-pass onSnapshot join with confirmed-member fast path and
 * background persistent link sync:
 *  1. Returning confirmed member completes handleAuthUser in 2 sequential network waves
 *     (lookupHouseholdForUser -> onSnapshot) with 1 Firestore read and background
 *     joinHouseholdOnStart / establishPersistentLink({ background: true }).
 *  2. Unconfirmed device awaits joinHouseholdOnStart BEFORE attaching onSnapshot,
 *     completing handleAuthUser in 3 sequential waves with 1 Firestore read and recording
 *     confirmed membership on success.
 *  3. Stale local membership fallback: permission-denied on first snapshot clears the
 *     cached flag, awaits joinHouseholdOnStart once, retries snapshot, and enters 'ready'
 *     without routing to the Join recovery screen.
 *  4. Existing local household branch runs startSync, pushStateToCloud, and store.saveState(false)
 *     before writePersistentLinkToCloud finishes.
 *  5. Background persistent link permission-denied still calls _handlePermissionDenied
 *     (clearing session and notifying user via store.showNotice).
 *  6. firestoreSync.joinHousehold single-pass behavior: error mapping (NOT_FOUND, TIMEOUT,
 *     permission-denied, NETWORK_ERROR), non-blocking _updateDoc revocation clear,
 *     synchronous local revocation reset, return shape preservation, and static regression guards.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const { store } = await import('../src/state/store.js');
const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');

function resetToSignedOutParent() {
  const state = store.getState();
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.householdSetupStep = 'auth';
  state.pendingHouseholdHandoff = false;
  state.isDeviceRevoked = false;
  state.household.syncCode = '';
  state.household.name = 'The Hero Family';
  delete state.household.parentUser;
  store.clearPendingJoinRecovery();
  firestoreSync.stopSync();
  persistentLink.clearSession();
  return state;
}

// =========================================================================
// 1. Returning confirmed member: 2 sequential waves, 1 Firestore read,
//    background joinHouseholdOnStart + background establishPersistentLink
// =========================================================================
{
  const state = resetToSignedOutParent();
  const code = 'HERO-FAST1111';
  const uid = 'uid_returning_fast_1';
  const origLookup = persistentLink.lookupHouseholdForUser;
  const origIsCurrent = persistentLink.isSessionCurrent;
  const origEstablish = persistentLink.establishPersistentLink;
  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origDoc = firestoreSync._doc;
  const origGetDoc = firestoreSync._getDoc;
  const origFetchDoc = firestoreSync._fetchHouseholdDoc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origOnSnapshot = firestoreSync._onSnapshot;

  let getDocCalls = 0;
  let ledgerJoinCalls = 0;
  let snapshotAttachCalls = 0;
  let establishOpts = null;
  let resolveBgCloudWrite = null;
  let cloudWriteStarted = false;
  const waves = [];

  try {
    firestoreSync.markConfirmedMembership(code, uid);
    firestoreSync._ensureAuthReady = async () => ({ uid });
    firestoreSync._doc = (_db, col, id) => ({ path: `${col}/${id}` });
    firestoreSync._getDoc = async () => {
      getDocCalls += 1;
      throw new Error('_getDoc must not be called in single-pass join');
    };
    firestoreSync._fetchHouseholdDoc = async () => {
      getDocCalls += 1;
      throw new Error('_fetchHouseholdDoc must not be called in single-pass join');
    };
    // Hanging _updateDoc must NOT block joinHousehold
    firestoreSync._updateDoc = () => new Promise(() => {});
    // Hanging joinHouseholdOnStart must NOT block confirmed member
    ledgerClient.setCallableForTest((payload) => {
      if (payload.action === 'joinHousehold') {
        ledgerJoinCalls += 1;
        return new Promise(() => {});
      }
      return Promise.resolve({});
    });

    persistentLink.lookupHouseholdForUser = async (key) => {
      if (key === uid) {
        waves.push('wave1:lookup');
        return { householdCode: code };
      }
      return null;
    };
    persistentLink.isSessionCurrent = async () => false;
    persistentLink.syncPersistentLinkToCloud = () => {
      cloudWriteStarted = true;
      return new Promise((resolve) => { resolveBgCloudWrite = resolve; });
    };
    persistentLink.establishPersistentLink = async (opts) => {
      establishOpts = opts;
      return origEstablish.call(persistentLink, opts);
    };

    firestoreSync._onSnapshot = (_docRef, onData) => {
      snapshotAttachCalls += 1;
      waves.push('wave2:onSnapshot');
      queueMicrotask(() => {
        onData({
          exists: () => true,
          data: () => ({ householdName: 'Fast Returning Family', ledgerMode: 'legacy' })
        });
      });
      return () => {};
    };

    const readsBefore = firestoreSync.getFirestoreOpCounts().reads;
    await firebaseAuth.handleAuthUser({
      uid,
      email: 'returning@example.com',
      displayName: 'Returning Parent',
      photoURL: null,
      isAnonymous: false,
      emailVerified: true
    });
    const readsAfter = firestoreSync.getFirestoreOpCounts().reads;

    assert.deepEqual(waves, ['wave1:lookup', 'wave2:onSnapshot'], 'Returning confirmed member completes in 2 sequential network waves');
    assert.equal(getDocCalls, 0, 'No _fetchHouseholdDoc / _getDoc read may occur');
    assert.equal(snapshotAttachCalls, 1, 'Exactly one onSnapshot subscription attached');
    assert.equal(readsAfter - readsBefore, 1, 'Exactly one Firestore read of households/{code}');
    assert.equal(ledgerJoinCalls, 1, 'joinHouseholdOnStart launched in background');
    assert.equal(establishOpts?.background, true, 'establishPersistentLink must be called with background: true');
    assert.equal(cloudWriteStarted, true, 'Background cloud link write started without blocking handleAuthUser');
    assert.equal(state.householdSetupStep, 'ready', 'Returning confirmed member reaches ready');
    assert.equal(state.household.syncCode, code, 'syncCode committed to target household');

    if (resolveBgCloudWrite) resolveBgCloudWrite(true);
  } finally {
    firestoreSync.clearConfirmedMembership(code, uid);
    firestoreSync.stopSync();
    ledgerClient._resetForTest();
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.isSessionCurrent = origIsCurrent;
    persistentLink.establishPersistentLink = origEstablish;
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._doc = origDoc;
    firestoreSync._getDoc = origGetDoc;
    firestoreSync._fetchHouseholdDoc = origFetchDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._onSnapshot = origOnSnapshot;
  }
  console.log('  ✅ 1. Returning confirmed member completes handleAuthUser in 2 waves with 1 Firestore read');
}

// =========================================================================
// 2. Unconfirmed device: awaits joinHouseholdOnStart BEFORE onSnapshot (3 waves),
//    1 Firestore read, marks confirmed membership on success
// =========================================================================
{
  const state = resetToSignedOutParent();
  const code = 'HERO-NEWD2222';
  const uid = 'uid_unconfirmed_new_2';
  const origLookup = persistentLink.lookupHouseholdForUser;
  const origIsCurrent = persistentLink.isSessionCurrent;
  const origEstablish = persistentLink.establishPersistentLink;
  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origDoc = firestoreSync._doc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origOnSnapshot = firestoreSync._onSnapshot;

  const waves = [];
  let establishOpts = null;

  try {
    firestoreSync.clearConfirmedMembership(code, uid);
    assert.equal(firestoreSync.hasConfirmedMembership(code, uid), false, 'Starts unconfirmed');

    firestoreSync._ensureAuthReady = async () => ({ uid });
    firestoreSync._doc = (_db, col, id) => ({ path: `${col}/${id}` });
    firestoreSync._updateDoc = () => new Promise(() => {});

    persistentLink.lookupHouseholdForUser = async (key) => {
      if (key === uid) {
        waves.push('wave1:lookup');
        return { householdCode: code };
      }
      return null;
    };
    persistentLink.isSessionCurrent = async () => false;
    persistentLink.syncPersistentLinkToCloud = () => new Promise(() => {});
    persistentLink.establishPersistentLink = async (opts) => {
      establishOpts = opts;
      return origEstablish.call(persistentLink, opts);
    };

    ledgerClient.setCallableForTest(async (payload) => {
      if (payload.action === 'joinHousehold') {
        waves.push('wave2:joinHouseholdOnStart');
        return { joined: true, role: 'parent' };
      }
      return {};
    });

    firestoreSync._onSnapshot = (_docRef, onData) => {
      waves.push('wave3:onSnapshot');
      queueMicrotask(() => {
        onData({
          exists: () => true,
          data: () => ({ householdName: 'New Device Family', ledgerMode: 'legacy' })
        });
      });
      return () => {};
    };

    const readsBefore = firestoreSync.getFirestoreOpCounts().reads;
    await firebaseAuth.handleAuthUser({
      uid,
      email: 'newdevice@example.com',
      displayName: 'New Device Parent',
      photoURL: null,
      isAnonymous: false,
      emailVerified: true
    });
    const readsAfter = firestoreSync.getFirestoreOpCounts().reads;

    assert.deepEqual(
      waves,
      ['wave1:lookup', 'wave2:joinHouseholdOnStart', 'wave3:onSnapshot'],
      'Unconfirmed device awaits joinHouseholdOnStart before attaching onSnapshot (3 waves)'
    );
    assert.equal(readsAfter - readsBefore, 1, 'Exactly one Firestore read of households/{code}');
    assert.equal(firestoreSync.hasConfirmedMembership(code, uid), true, 'Confirmed membership recorded on success');
    assert.equal(establishOpts?.background, true, 'establishPersistentLink uses background: true');
    assert.equal(state.householdSetupStep, 'ready', 'Unconfirmed device reaches ready');
  } finally {
    firestoreSync.clearConfirmedMembership(code, uid);
    firestoreSync.stopSync();
    ledgerClient._resetForTest();
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.isSessionCurrent = origIsCurrent;
    persistentLink.establishPersistentLink = origEstablish;
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._doc = origDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._onSnapshot = origOnSnapshot;
  }
  console.log('  ✅ 2. Unconfirmed device awaits joinHouseholdOnStart before onSnapshot (3 waves, 1 read)');
}

// =========================================================================
// 3. Stale local membership fallback: permission-denied on first snapshot
//    clears flag, awaits joinHouseholdOnStart once, retries snapshot, reaches ready
// =========================================================================
{
  const state = resetToSignedOutParent();
  const code = 'HERO-STAL3333';
  const uid = 'uid_stale_member_3';
  const origLookup = persistentLink.lookupHouseholdForUser;
  const origIsCurrent = persistentLink.isSessionCurrent;
  const origEstablish = persistentLink.establishPersistentLink;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origDoc = firestoreSync._doc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origOnSnapshot = firestoreSync._onSnapshot;

  const events = [];
  let memberEnrolled = false;
  let resolveLedgerJoin = null;
  let ledgerJoinCalls = 0;
  let snapshotAttempts = 0;

  try {
    // Seed stale local confirmed-membership flag
    firestoreSync.markConfirmedMembership(code, uid);
    firestoreSync._ensureAuthReady = async () => ({ uid });
    firestoreSync._doc = (_db, col, id) => ({ path: `${col}/${id}` });
    firestoreSync._updateDoc = async () => {};

    persistentLink.lookupHouseholdForUser = async (key) => (key === uid ? { householdCode: code } : null);
    persistentLink.isSessionCurrent = async () => true;
    persistentLink.establishPersistentLink = async () => ({ linked: true });

    ledgerClient.setCallableForTest((payload) => {
      if (payload.action === 'joinHousehold') {
        ledgerJoinCalls += 1;
        events.push('ledger:start');
        return new Promise((resolve) => {
          resolveLedgerJoin = () => {
            memberEnrolled = true;
            events.push('ledger:resolved');
            resolve({ joined: true, role: 'parent' });
          };
        });
      }
      return Promise.resolve({});
    });

    firestoreSync._onSnapshot = (_docRef, onData, onErr) => {
      snapshotAttempts += 1;
      events.push(`snapshot:attempt${snapshotAttempts}:enrolled=${memberEnrolled}`);
      queueMicrotask(() => {
        if (!memberEnrolled) {
          const permErr = new Error('Missing or insufficient permissions.');
          permErr.code = 'permission-denied';
          onErr(permErr);
          // Complete the in-flight joinHouseholdOnStart shortly after permission-denied
          setTimeout(() => {
            if (resolveLedgerJoin) resolveLedgerJoin();
          }, 10);
        } else {
          onData({
            exists: () => true,
            data: () => ({ householdName: 'Recovered Family', ledgerMode: 'legacy' })
          });
        }
      });
      return () => {};
    };

    await firebaseAuth.handleAuthUser({
      uid,
      email: 'stale@example.com',
      displayName: 'Stale Member',
      photoURL: null,
      isAnonymous: false,
      emailVerified: true
    });

    assert.equal(ledgerJoinCalls, 1, 'joinHouseholdOnStart must be awaited once (no duplicate call)');
    assert.equal(snapshotAttempts, 2, 'Snapshot must be retried once after joinHouseholdOnStart resolves');
    assert.deepEqual(
      events,
      [
        'ledger:start',
        'snapshot:attempt1:enrolled=false',
        'ledger:resolved',
        'snapshot:attempt2:enrolled=true'
      ],
      'Fallback must await joinHouseholdOnStart before retrying snapshot'
    );
    assert.equal(state.householdSetupStep, 'ready', 'Must enter ready without routing to Join recovery screen');
    assert.equal(state.isHouseholdConfigured, true, 'Household must be configured after stale-membership recovery');
    assert.equal(state.household.syncCode, code, 'syncCode must match recovered household');
    assert.equal(firestoreSync.hasConfirmedMembership(code, uid), true, 'Confirmed membership re-recorded after recovery');
  } finally {
    firestoreSync.clearConfirmedMembership(code, uid);
    firestoreSync.stopSync();
    ledgerClient._resetForTest();
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.isSessionCurrent = origIsCurrent;
    persistentLink.establishPersistentLink = origEstablish;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._doc = origDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._onSnapshot = origOnSnapshot;
  }
  console.log('  ✅ 3. Stale local membership permission-denied fallback clears flag, awaits join once, and reaches ready');
}

// =========================================================================
// 4. Existing local household branch: startSync, pushStateToCloud, and
//    store.saveState(false) execute BEFORE writePersistentLinkToCloud finishes
// =========================================================================
{
  const state = resetToSignedOutParent();
  const code = 'HERO-LOCL4444';
  state.household.syncCode = code;
  state.isHouseholdConfigured = true;
  state.isAuthenticated = true;
  state.householdSetupStep = 'ready';

  const origLookup = persistentLink.lookupHouseholdForUser;
  const origWriteCloud = persistentLink.writePersistentLinkToCloud;
  const origStartSync = firestoreSync.startSync;
  const origPushState = firestoreSync.pushStateToCloud;
  const origSaveState = store.saveState.bind(store);

  const timeline = [];
  let resolveCloudWrite = null;

  try {
    persistentLink.lookupHouseholdForUser = async () => null;
    persistentLink.writePersistentLinkToCloud = () => {
      timeline.push('writePersistentLinkToCloud:start');
      return new Promise((resolve) => {
        resolveCloudWrite = () => {
          timeline.push('writePersistentLinkToCloud:done');
          resolve(true);
        };
      });
    };
    firestoreSync.startSync = (syncCode) => {
      timeline.push(`startSync:${syncCode}`);
    };
    firestoreSync.pushStateToCloud = () => {
      timeline.push('pushStateToCloud');
    };
    store.saveState = (syncToCloud) => {
      timeline.push(`saveState:${syncToCloud}`);
      return origSaveState(syncToCloud);
    };

    await firebaseAuth.handleAuthUser({
      uid: 'uid_local_4',
      email: 'local@example.com',
      displayName: 'Local Parent',
      photoURL: null,
      isAnonymous: false,
      emailVerified: true
    });

    assert.ok(timeline.includes(`startSync:${code}`), 'startSync ran before cloud link write finished');
    assert.ok(timeline.includes('pushStateToCloud'), 'pushStateToCloud ran before cloud link write finished');
    assert.ok(timeline.includes('saveState:false'), 'store.saveState(false) ran before cloud link write finished');
    assert.ok(!timeline.includes('writePersistentLinkToCloud:done'), 'handleAuthUser resolved before writePersistentLinkToCloud finished');
    assert.ok(
      timeline.indexOf(`startSync:${code}`) > -1 && timeline.indexOf('saveState:false') > -1,
      'Local household branch hydrated and started sync without blocking'
    );

    if (resolveCloudWrite) resolveCloudWrite();
  } finally {
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.writePersistentLinkToCloud = origWriteCloud;
    firestoreSync.startSync = origStartSync;
    firestoreSync.pushStateToCloud = origPushState;
    store.saveState = origSaveState;
  }
  console.log('  ✅ 4. Existing local household branch starts sync and saves state before writePersistentLinkToCloud finishes');
}

// =========================================================================
// 5. Background persistent link permission-denied still calls _handlePermissionDenied
// =========================================================================
{
  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud;
  const origShowNotice = store.showNotice;

  const notices = [];
  try {
    persistentLink.clearSession();
    store.showNotice = (notice) => { notices.push(notice); };
    persistentLink.syncPersistentLinkToCloud = async () => {
      const err = new Error('Missing or insufficient permissions');
      err.code = 'permission-denied';
      throw err;
    };

    const session = await persistentLink.establishPersistentLink({
      userId: 'uid_perm_5',
      email: 'perm@example.com',
      displayName: 'Perm Parent',
      householdCode: 'HERO-PERM5555',
      background: true
    });
    assert.ok(session && session.householdCode === 'HERO-PERM5555', 'Local session created immediately in background mode');

    // Allow background promise rejection handler to settle
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(persistentLink.getSession(), null, 'Rejected background link must clear local session via _handlePermissionDenied');
    assert.equal(persistentLink.lastLinkError?.code, 'permission-denied', 'lastLinkError must record permission-denied');
    assert.equal(notices.length, 1, 'store.showNotice must notify the user on background permission-denied');
  } finally {
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    store.showNotice = origShowNotice;
    persistentLink.clearSession();
  }
  console.log('  ✅ 5. Background persistent link permission-denied clears session and notifies user');
}

// =========================================================================
// 6. firestoreSync.joinHousehold single-pass error mapping, synchronous
//    revocation reset, non-blocking _updateDoc, and return shape
// =========================================================================
{
  const state = resetToSignedOutParent();
  state.household.syncCode = 'HERO-PREV0000';
  state.isDeviceRevoked = true;
  state.revokedDeviceIds = [firestoreSync.getDeviceId()];

  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origDoc = firestoreSync._doc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origOnSnapshot = firestoreSync._onSnapshot;

  let revokedStateAtSubscribe = null;
  let rejoinTsAtSubscribe = 0;

  try {
    firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_join_6' });
    firestoreSync._doc = (_db, col, id) => ({ path: `${col}/${id}` });
    firestoreSync._updateDoc = () => new Promise(() => {});

    // 6a. NOT_FOUND
    firestoreSync._onSnapshot = (_docRef, onData) => {
      revokedStateAtSubscribe = state.isDeviceRevoked;
      rejoinTsAtSubscribe = firestoreSync.lastRejoinedTimestamp;
      queueMicrotask(() => onData({ exists: () => false, data: () => null }));
      return () => {};
    };
    const notFound = await firestoreSync.joinHousehold('HERO-MISS6666', { skipLedgerJoin: true });
    assert.equal(revokedStateAtSubscribe, false, 'Local revocation flag must reset synchronously before subscribing');
    assert.ok(rejoinTsAtSubscribe > 0, 'lastRejoinedTimestamp must be set synchronously before subscribing');
    assert.equal(notFound.success, false);
    assert.equal(notFound.code, 'NOT_FOUND');
    assert.equal(notFound.notFound, true);
    assert.equal(state.household.syncCode, 'HERO-PREV0000', 'NOT_FOUND must not overwrite syncCode');

    // 6b. TIMEOUT
    firestoreSync._onSnapshot = () => () => {};
    const timedOut = await firestoreSync.joinHousehold('HERO-SLOW6666', { skipLedgerJoin: true, timeoutMs: 40 });
    assert.equal(timedOut.success, false);
    assert.equal(timedOut.code, 'TIMEOUT');
    assert.equal(state.household.syncCode, 'HERO-PREV0000', 'TIMEOUT must not overwrite syncCode');

    // 6c. permission-denied
    firestoreSync._onSnapshot = (_docRef, _onData, onErr) => {
      queueMicrotask(() => {
        const err = new Error('Missing or insufficient permissions.');
        err.code = 'permission-denied';
        onErr(err);
      });
      return () => {};
    };
    const denied = await firestoreSync.joinHousehold('HERO-DENY6666', { skipLedgerJoin: true });
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'permission-denied');
    assert.equal(state.household.syncCode, 'HERO-PREV0000', 'permission-denied must not overwrite syncCode');

    // 6d. NETWORK_ERROR
    firestoreSync._onSnapshot = (_docRef, _onData, onErr) => {
      queueMicrotask(() => {
        const err = new Error('Client is offline');
        err.code = 'unavailable';
        onErr(err);
      });
      return () => {};
    };
    const netErr = await firestoreSync.joinHousehold('HERO-NETW6666', { skipLedgerJoin: true });
    assert.equal(netErr.success, false);
    assert.equal(netErr.code, 'unavailable');
    assert.equal(state.household.syncCode, 'HERO-PREV0000', 'Network error must not overwrite syncCode');

    // 6e. Success with hanging _updateDoc preserves return shape and does not block
    let updateDocCalled = false;
    firestoreSync._updateDoc = () => {
      updateDocCalled = true;
      return new Promise(() => {});
    };
    firestoreSync._onSnapshot = (_docRef, onData) => {
      queueMicrotask(() => {
        onData({
          exists: () => true,
          data: () => ({ householdName: 'Single Pass Family', ledgerMode: 'legacy' })
        });
      });
      return () => {};
    };
    const okRes = await firestoreSync.joinHousehold('HERO-GOOD6666', { skipLedgerJoin: true });
    assert.equal(okRes.success, true);
    assert.equal(okRes.isNew, false);
    assert.equal(okRes.ledgerJoined, false);
    assert.equal(typeof okRes.kidCount, 'number');
    assert.equal(okRes.householdName, 'Single Pass Family');
    assert.equal(updateDocCalled, true, 'Background _updateDoc revocation clear was initiated');
    assert.equal(state.household.syncCode, 'HERO-GOOD6666');
  } finally {
    firestoreSync.stopSync();
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._doc = origDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._onSnapshot = origOnSnapshot;
  }
  console.log('  ✅ 6. joinHousehold single-pass error mapping, sync revocation reset, and non-blocking _updateDoc verified');
}

// =========================================================================
// 7. Static regression guards: no blocking establishPersistentLink in handleAuthUser
//    and no _fetchHouseholdDoc inside joinHousehold
// =========================================================================
{
  const authSrc = fs.readFileSync(path.join(repoRoot, 'src/services/firebaseAuthService.js'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(repoRoot, 'src/services/firestoreSyncService.js'), 'utf8');

  const handleAuthStart = authSrc.indexOf('async handleAuthUser(');
  const handleAuthEnd = authSrc.indexOf('async signInWithGoogle(', handleAuthStart);
  assert.ok(handleAuthStart !== -1 && handleAuthEnd > handleAuthStart, 'Located handleAuthUser block');
  const handleAuthBody = authSrc.slice(handleAuthStart, handleAuthEnd);

  const establishMatches = [...handleAuthBody.matchAll(/await\s+persistentLink\.establishPersistentLink\(([\s\S]*?)\)/g)];
  assert.equal(establishMatches.length, 2, 'handleAuthUser should have 2 awaited establishPersistentLink call sites');
  for (const m of establishMatches) {
    assert.ok(
      /background\s*:\s*true/.test(m[1]),
      `handleAuthUser establishPersistentLink must pass background: true (saw: ${m[0]})`
    );
  }

  const joinStart = syncSrc.indexOf('async joinHousehold(code)');
  const joinEnd = syncSrc.indexOf('pushStateToCloud(', joinStart);
  assert.ok(joinStart !== -1 && joinEnd > joinStart, 'Located joinHousehold block');
  const joinBody = syncSrc.slice(joinStart, joinEnd);
  assert.equal(
    joinBody.includes('_fetchHouseholdDoc'),
    false,
    'joinHousehold must not call _fetchHouseholdDoc (duplicate getDoc read)'
  );
  console.log('  ✅ 7. Static regression guards passed');
}

console.log('🎉 All single-pass snapshot join & background link sync checks passed!');
process.exit(0);
