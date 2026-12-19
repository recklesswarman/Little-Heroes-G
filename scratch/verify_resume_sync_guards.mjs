/**
 * scratch/verify_resume_sync_guards.mjs
 *
 * Automated unit tests for:
 * 1. Coalesced resume sync (visibilitychange + focus within 100ms):
 *    - 0 updateDoc writes and 0 store.notify() calls within 5-minute presence window.
 *    - At most 1 updateDoc write after 5-minute presence window expires.
 *    - pingDevicePresence includes lastWriterSessionId: firestoreSync.sessionId.
 * 2. Online event while household listener is already attached does not run duplicate
 *    pingDevicePresence writes.
 * 3. Manual syncNow({ force: true }) bypasses the 5-minute presence freshness guard,
 *    preserves return shapes (connected, quota read-only, missing code), and updates UI state.
 * 4. walletService.refreshFromServer() while 'live' with healthy handles produces
 *    0 getDocsFromServer calls and 0 subscriber / store.notify() calls on tab resume.
 * 5. walletService.refreshFromServer() while 'stale' or 'reconnecting' deduplicates
 *    concurrent resume events into 1 getDocsFromServer call, restores 'live' status,
 *    and skips _notify() when wallet signatures and status are unchanged.
 * 6. Source wiring checks for src/main.js, ParentPortalView.js, and HouseholdLinkModal.js.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { store } from '../src/state/store.js';
import {
  firestoreSync,
  markQuotaExhaustedGlobal
} from '../src/services/firestoreSyncService.js';
import { createResumeSyncHandler } from '../src/services/resumeSyncCoordinator.js';
import { walletService } from '../src/services/walletService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

console.log('🧪 Running Resume Sync Coalescing, Presence & Wallet Guard Tests...\n');

// Helper: deterministic virtual clock
let fakeNow = 1_700_000_000_000;
const advanceTime = (ms) => {
  fakeNow += ms;
};

// Save originals to restore cleanly
const origUpdateDoc = firestoreSync._updateDoc;
const origDoc = firestoreSync._doc;
const origEnsureAuth = firestoreSync._ensureAuthReady;
const origNow = firestoreSync._now;
const origSlideWindow = persistentLink.slideWindow.bind(persistentLink);
const origWindowAdd = window.addEventListener;
const origWindowRemove = window.removeEventListener;
const origDocAdd = document.addEventListener;
const origDocRemove = document.removeEventListener;

try {
  // Stub slideWindow so it never hits network
  persistentLink.slideWindow = async () => {};

  // Prepare store state for a configured household
  const state = store.getState();
  state.isHouseholdConfigured = true;
  state.isDeviceRevoked = false;
  state.household.syncCode = 'HERO-7777';
  state.household.name = 'Guard Family';
  state.household.linkedDevices = 2;
  state.household.lastSync = 'Synced Just Now';

  // Ensure quota is not exhausted
  localStorage.removeItem('firestore_quota_exhausted_until');

  let updateDocCalls = [];
  let updateDocDelayMs = 0;

  firestoreSync._now = () => fakeNow;
  firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_test' });
  firestoreSync._doc = (_db, col, id) => ({ col, id });
  firestoreSync._updateDoc = async (docRef, payload) => {
    if (updateDocDelayMs > 0) {
      await new Promise((r) => setTimeout(r, updateDocDelayMs));
    }
    updateDocCalls.push({ docRef, payload });
  };

  // Simulate an already-attached healthy household listener
  firestoreSync.currentCode = 'HERO-7777';
  firestoreSync.unsubscribe = () => {};
  firestoreSync._householdStreamHandle = {
    getState: () => ({ status: 'active' }),
    reconnectNow: async () => {}
  };

  // ---------------------------------------------------------------------------
  // 1. Initial presence ping sets freshness & includes lastWriterSessionId
  // ---------------------------------------------------------------------------
  firestoreSync.lastPresencePingAt = 0;
  firestoreSync.lastPresencePingCode = null;
  updateDocCalls = [];

  const initialPinged = await firestoreSync.pingDevicePresence('HERO-7777');
  assert.equal(initialPinged, true, 'First presence ping should execute');
  assert.equal(updateDocCalls.length, 1, 'Expected exactly 1 updateDoc call on initial presence ping');
  assert.equal(
    updateDocCalls[0].payload.lastWriterSessionId,
    firestoreSync.sessionId,
    'pingDevicePresence must include lastWriterSessionId: this.sessionId'
  );
  console.log('  ✅ Initial pingDevicePresence writes once with lastWriterSessionId');

  // ---------------------------------------------------------------------------
  // 2. visibilitychange (visible) + focus within 100ms inside 5-min window
  // ---------------------------------------------------------------------------
  let storeNotifyCount = 0;
  const unsubStore = store.subscribe(() => {
    storeNotifyCount += 1;
  });

  const handleResume = createResumeSyncHandler({
    getState: () => store.getState(),
    syncNow: (opts) => firestoreSync.syncNow(opts),
    now: () => fakeNow
  });

  updateDocCalls = [];
  storeNotifyCount = 0;

  // Advance 60 seconds (still inside 5-minute window)
  advanceTime(60 * 1000);
  const p1 = handleResume('visibilitychange');
  advanceTime(50); // focus arrives 50ms later
  const p2 = handleResume('focus');
  await Promise.all([p1, p2]);

  assert.equal(updateDocCalls.length, 0, 'Tab resume within 5-min window must produce 0 updateDoc writes');
  assert.equal(storeNotifyCount, 0, 'Tab resume with unchanged state must produce 0 store.notify() calls');
  console.log('  ✅ visibilitychange + focus within 100ms (inside 5-min window) -> 0 writes, 0 store.notify()');

  // ---------------------------------------------------------------------------
  // 3. visibilitychange + focus within 100ms AFTER 5-minute window expires
  // ---------------------------------------------------------------------------
  advanceTime(5 * 60 * 1000); // > 5 minutes elapsed
  updateDocCalls = [];
  updateDocDelayMs = 15;

  const p3 = handleResume('visibilitychange');
  advanceTime(50); // focus arrives 50ms later
  const p4 = handleResume('focus');
  await Promise.all([p3, p4]);
  updateDocDelayMs = 0;

  assert.equal(updateDocCalls.length, 1, 'Expired 5-min window with visibilitychange + focus must produce at most 1 updateDoc write');
  assert.equal(updateDocCalls[0].payload.lastWriterSessionId, firestoreSync.sessionId);
  console.log('  ✅ visibilitychange + focus after 5-min window -> 1 coalesced presence write');

  // ---------------------------------------------------------------------------
  // 4. online event while household listener is already attached
  // ---------------------------------------------------------------------------
  advanceTime(2000); // outside 1s resume coalesce window, still inside 5-min presence window
  updateDocCalls = [];
  storeNotifyCount = 0;

  await handleResume('online');
  assert.equal(updateDocCalls.length, 0, 'online while listener attached & presence fresh -> 0 presence writes');
  assert.equal(storeNotifyCount, 0, 'online with unchanged lastSync -> 0 store.notify() calls');

  // Also test concurrent direct syncNow({ reason: 'resume' }) after 5-min window expires
  advanceTime(5 * 60 * 1000 + 1000);
  updateDocCalls = [];
  updateDocDelayMs = 15;
  await Promise.all([
    firestoreSync.syncNow({ reason: 'resume', trigger: 'online' }),
    firestoreSync.syncNow({ reason: 'resume', trigger: 'visibilitychange' })
  ]);
  updateDocDelayMs = 0;
  assert.equal(updateDocCalls.length, 1, 'Concurrent syncNow resume calls must deduplicate to 1 updateDoc write');
  console.log('  ✅ online & concurrent resume syncNow deduplicate presence writes');

  // ---------------------------------------------------------------------------
  // 5. Manual syncNow({ force: true }) bypasses 5-min window & preserves shapes
  // ---------------------------------------------------------------------------
  advanceTime(1000); // well within 5-min window
  updateDocCalls = [];
  storeNotifyCount = 0;

  const manualRes = await firestoreSync.syncNow({ force: true });
  assert.equal(updateDocCalls.length, 1, 'Manual syncNow({ force: true }) must bypass 5-min presence freshness guard');
  assert.equal(manualRes.success, true);
  assert.equal(manualRes.verified, true);
  assert.equal(manualRes.code, 'HERO-7777');
  assert.equal(manualRes.householdName, 'Guard Family');
  assert.equal(typeof manualRes.message, 'string');
  assert.equal(storeNotifyCount, 1, 'Manual syncNow({ force: true }) notifies subscribers');

  // Quota-exhausted read-only mode return shape preserved
  markQuotaExhaustedGlobal(60_000);
  updateDocCalls = [];
  const quotaRes = await firestoreSync.syncNow({ force: true });
  assert.equal(quotaRes.success, true);
  assert.equal(quotaRes.verified, true);
  assert.equal(quotaRes.mode, 'read-only');
  assert.equal(updateDocCalls.length, 0, 'Quota-exhausted syncNow must not write to Firestore');

  // Resume during quota-exhausted when lastSync already set -> 0 store.notify()
  storeNotifyCount = 0;
  await firestoreSync.syncNow({ reason: 'resume' });
  assert.equal(storeNotifyCount, 0, 'Resume during quota read-only with unchanged lastSync must not call store.notify()');
  localStorage.removeItem('firestore_quota_exhausted_until');
  unsubStore();
  console.log('  ✅ Manual syncNow({ force: true }) & quota read-only mode verified');

  // ---------------------------------------------------------------------------
  // 6 & 7. walletService.refreshFromServer() guards & lifecycle events
  // ---------------------------------------------------------------------------
  const windowListeners = new Map();
  const docListeners = new Map();
  window.addEventListener = (type, fn) => {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(fn);
  };
  window.removeEventListener = (type, fn) => {
    windowListeners.get(type)?.delete(fn);
  };
  document.addEventListener = (type, fn) => {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type).add(fn);
  };
  document.removeEventListener = (type, fn) => {
    docListeners.get(type)?.delete(fn);
  };

  walletService._resetForTest();
  walletService.setLedgerMode('authoritative');

  let getDocsFromServerCalls = 0;
  let getDocsDelayMs = 0;
  let serverWalletDocs = [
    {
      id: 'hero_1',
      data: () => ({
        version: 5,
        balances: { HABIT_TOKENS: 120, GOLD_POINTS: 45, HERO_XP: 300 },
        held: { GOLD_POINTS: 0 }
      })
    }
  ];

  // Capture onSnapshot callbacks for all 5 walletService listeners
  const snapshotCallbacks = new Map();
  const mockFirestoreApi = {
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    query: (ref) => ({ path: ref.path, isQuery: true }),
    where: () => ({}),
    onSnapshot: (ref, optsOrCb, maybeCb, maybeErr) => {
      const onData = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
      const onErr = typeof optsOrCb === 'function' ? maybeCb : maybeErr;
      snapshotCallbacks.set(ref.path, { onData, onErr });
      return () => {};
    },
    getDocsFromServer: async () => {
      getDocsFromServerCalls += 1;
      if (getDocsDelayMs > 0) {
        await new Promise((r) => setTimeout(r, getDocsDelayMs));
      }
      return {
        forEach: (fn) => serverWalletDocs.forEach(fn)
      };
    }
  };

  walletService._setTestHooks({
    firestore: { mock: true },
    firestoreApi: mockFirestoreApi,
    now: () => fakeNow
  });

  walletService.start('HERO-7777');

  // Deliver initial server snapshots to all 5 listeners so every stream handle becomes 'active'
  for (const [colPath, { onData }] of snapshotCallbacks.entries()) {
    if (colPath.endsWith('/wallets')) {
      onData({
        metadata: { fromCache: false },
        forEach: (fn) => serverWalletDocs.forEach(fn)
      });
    } else {
      onData({
        metadata: { fromCache: false },
        forEach: () => {}
      });
    }
  }

  assert.equal(walletService.getStatus(), 'live', 'walletService must be live after server snapshots');

  let walletNotifyCount = 0;
  const unsubWallet = walletService.subscribe(() => {
    walletNotifyCount += 1;
  });

  // 6. Tab resume while 'live' and all stream handles are healthy -> 0 reads, 0 notifies, 0 store.notify()
  getDocsFromServerCalls = 0;
  walletNotifyCount = 0;
  let bridgeStoreNotifyCount = 0;
  const unsubBridgeStore = store.subscribe(() => {
    bridgeStoreNotifyCount += 1;
  });
  document.visibilityState = 'visible';
  for (const fn of docListeners.get('visibilitychange') || []) fn();
  for (const fn of windowListeners.get('online') || []) fn();
  await new Promise((r) => setTimeout(r, 20));
  unsubBridgeStore();

  assert.equal(getDocsFromServerCalls, 0, 'Tab resume while walletService is live with healthy handles must produce 0 getDocsFromServer calls');
  assert.equal(walletNotifyCount, 0, 'Tab resume while walletService is live must produce 0 subscriber notifications');
  assert.equal(bridgeStoreNotifyCount, 0, 'Tab resume while walletService is live must produce 0 store.notify() calls');
  console.log('  ✅ Live walletService with healthy handles -> 0 getDocsFromServer calls, 0 _notify() calls, 0 store.notify() calls');

  // 7a. Forced refresh with unchanged wallet data -> 1 read, 0 notifies (signature comparison)
  await walletService.refreshFromServer({ force: true });
  assert.equal(getDocsFromServerCalls, 1, 'Forced refreshFromServer should query server');
  assert.equal(walletNotifyCount, 0, 'Unchanged wallet data on live refresh must produce 0 subscriber notifications');
  console.log('  ✅ walletService signature comparison skips _notify() when data and status are unchanged');

  // 7b. Tab resume while 'stale' -> 1 deduplicated getDocsFromServer call, restores 'live'
  advanceTime(20_000); // past 15s cooldown
  const walletsCb = snapshotCallbacks.get('households/HERO-7777/wallets');
  walletsCb.onData({
    metadata: { fromCache: true },
    forEach: (fn) => serverWalletDocs.forEach(fn)
  });
  assert.equal(walletService.getStatus(), 'stale', 'fromCache snapshot marks walletService stale');

  getDocsFromServerCalls = 0;
  walletNotifyCount = 0;
  getDocsDelayMs = 20;

  const r1 = walletService.refreshFromServer();
  const r2 = walletService.refreshFromServer();
  await Promise.all([r1, r2]);
  getDocsDelayMs = 0;

  assert.equal(getDocsFromServerCalls, 1, 'Concurrent refreshFromServer while stale must deduplicate to 1 getDocsFromServer call');
  assert.equal(walletService.getStatus(), 'live', 'refreshFromServer must restore live status');
  assert.equal(walletNotifyCount, 1, 'Status transition stale -> live notifies subscribers once');

  // 7c. Tab resume while 'reconnecting' -> 1 deduplicated getDocsFromServer call, restores 'live'
  advanceTime(20_000); // past 15s cooldown
  walletsCb.onErr({ code: 'unavailable', message: 'transient drop' });
  assert.equal(walletService.getStatus(), 'reconnecting', 'Listener error marks walletService reconnecting');

  getDocsFromServerCalls = 0;
  walletNotifyCount = 0;
  getDocsDelayMs = 20;

  for (const fn of docListeners.get('visibilitychange') || []) fn();
  for (const fn of windowListeners.get('online') || []) fn();
  await new Promise((r) => setTimeout(r, 40));
  getDocsDelayMs = 0;

  assert.equal(getDocsFromServerCalls, 1, 'Concurrent visibilitychange + online while reconnecting must deduplicate to 1 getDocsFromServer call');
  assert.equal(walletService.getStatus(), 'live', 'refreshFromServer from reconnecting must restore live status');
  assert.equal(walletNotifyCount, 1, 'Status transition reconnecting -> live notifies subscribers once');

  unsubWallet();
  walletService._resetForTest();
  console.log('  ✅ Stale and reconnecting walletService deduplicate to 1 read and restore live status');

  // ---------------------------------------------------------------------------
  // 8. Static wiring verification
  // ---------------------------------------------------------------------------
  const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main.js'), 'utf8');
  assert.ok(mainSrc.includes('bootstrapCloudServices'), 'src/main.js must invoke bootstrapCloudServices');

  const cloudBootstrapSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/services/cloudBootstrap.js'), 'utf8');
  assert.ok(cloudBootstrapSrc.includes('createResumeSyncHandler'), 'src/services/cloudBootstrap.js must use createResumeSyncHandler');
  assert.ok(cloudBootstrapSrc.includes("handleCoalescedResumeSync('visibilitychange')"), 'src/services/cloudBootstrap.js visibilitychange must use coalesced handler');
  assert.ok(cloudBootstrapSrc.includes("handleCoalescedResumeSync('focus')"), 'src/services/cloudBootstrap.js focus must use coalesced handler');
  assert.ok(cloudBootstrapSrc.includes("handleCoalescedResumeSync('online')"), 'src/services/cloudBootstrap.js online must use coalesced handler');
  assert.ok(cloudBootstrapSrc.includes('firestoreSync.flushPendingPush()'), 'src/services/cloudBootstrap.js must preserve flushPendingPush on hidden/pagehide');

  const portalSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/views/ParentPortalView.js'), 'utf8');
  assert.ok(portalSrc.includes('firestoreSync.syncNow({ force: true })'), 'ParentPortalView Sync Now must pass { force: true }');

  const modalSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/HouseholdLinkModal.js'), 'utf8');
  assert.ok(modalSrc.includes('firestoreSync.syncNow({ force: true })'), 'HouseholdLinkModal Sync Now must pass { force: true }');
  console.log('  ✅ Source wiring checks passed for main.js, cloudBootstrap.js, ParentPortalView.js, and HouseholdLinkModal.js');

  console.log('\n🎉 All resume sync coalescing, presence, and wallet guard tests passed!');
} finally {
  firestoreSync._updateDoc = origUpdateDoc;
  firestoreSync._doc = origDoc;
  firestoreSync._ensureAuthReady = origEnsureAuth;
  firestoreSync._now = origNow;
  persistentLink.slideWindow = origSlideWindow;
  window.addEventListener = origWindowAdd;
  window.removeEventListener = origWindowRemove;
  document.addEventListener = origDocAdd;
  document.removeEventListener = origDocRemove;
  firestoreSync.stopSync();
}

process.exit(0);
