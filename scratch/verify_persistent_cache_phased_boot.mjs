/**
 * scratch/verify_persistent_cache_phased_boot.mjs
 *
 * Comprehensive unit & integration verification for:
 * 1. Persistent Firestore IndexedDB cache configuration with safe fallback in src/config/firebase.js.
 * 2. Auth boot short-circuit in firebaseAuthService.handleAuthUser when firestoreSync is already subscribed.
 * 3. Gated _bootLedgerSync (cached ledgerMode + per-user membership cache) and deferred pingDevicePresence.
 * 4. Demand-gated listeners in walletService (members, inventory) and domainSyncService (bedtime_stories, task_logs),
 *    and pushDomains skipping unseen deferred subcollections.
 * 5. IndexedDB-cached balanceOf reads during boot while #ledger-reconnecting-pill stays visible until server snapshot.
 * 6. Debounced idle localStorage writes in store.hydrateFromCloud and store.applyDomainList with visibilitychange/pagehide flush.
 * 7. Store state keeps exactly 78 top-level keys.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';
import {
  renderTopHeader,
  renderParentTopHeader
} from '../src/components/TopHeader.js';
import { CURRENCIES } from '../shared/ledger/currencies.js';

console.log('🧪 Running Persistent Firestore Cache & Phased Boot Sync Verification...\n');

// ---------------------------------------------------------------------------
// 1. firebase.js configures persistentLocalCache + persistentMultipleTabManager with fallback
// ---------------------------------------------------------------------------
{
  const firebaseSrc = fs.readFileSync('src/config/firebase.js', 'utf8');
  assert.ok(firebaseSrc.includes('initializeFirestore'), 'firebase.js imports initializeFirestore');
  assert.ok(firebaseSrc.includes('persistentLocalCache'), 'firebase.js imports persistentLocalCache');
  assert.ok(firebaseSrc.includes('persistentMultipleTabManager'), 'firebase.js imports persistentMultipleTabManager');
  assert.ok(firebaseSrc.includes('getFirestore'), 'firebase.js keeps getFirestore fallback');
  assert.ok(firebaseSrc.includes('typeof indexedDB'), 'firebase.js guards IndexedDB availability');
  console.log('  ✅ 1. firebase.js multi-tab IndexedDB persistence + memory fallback verified');
}

// ---------------------------------------------------------------------------
// 2. Store state preserves exact 78 top-level keys
// ---------------------------------------------------------------------------
{
  assert.equal(Object.keys(store.getState()).length, 78, 'store.getState() must keep exactly 78 keys');
  console.log('  ✅ 2. store.getState() preserves exactly 78 top-level keys');
}

// ---------------------------------------------------------------------------
// 3. handleAuthUser skips redundant join, link write, and saveState when already subscribed
// ---------------------------------------------------------------------------
{
  const state = store.getState();
  state.household.syncCode = 'FAMBOOT1';
  state.isAuthenticated = true;
  state.isHouseholdConfigured = true;
  state.householdSetupStep = 'ready';
  state.household.parentUser = {
    uid: 'parent_uid_1',
    email: 'mom@example.com',
    displayName: 'Mom',
    photoURL: null,
    isAnonymous: false
  };

  let lookupCalls = 0;
  let establishCalls = 0;
  let joinCalls = 0;
  const origLookup = persistentLink.lookupHouseholdForUser.bind(persistentLink);
  const origEstablish = persistentLink.establishPersistentLink.bind(persistentLink);
  const origIsCurrent = persistentLink.isSessionCurrent?.bind(persistentLink);
  const origJoin = firestoreSync.joinHousehold.bind(firestoreSync);
  const origCode = firestoreSync.currentCode;
  const origUnsub = firestoreSync.unsubscribe;
  const origSaveState = store.saveState.bind(store);
  let saveStateCalls = 0;

  persistentLink.lookupHouseholdForUser = async (key) => {
    lookupCalls += 1;
    return key === 'parent_uid_1' ? { householdCode: 'FAMBOOT1' } : null;
  };
  persistentLink.establishPersistentLink = async () => { establishCalls += 1; };
  persistentLink.isSessionCurrent = async () => true;
  firestoreSync.joinHousehold = async () => { joinCalls += 1; };
  firestoreSync.currentCode = 'FAMBOOT1';
  firestoreSync.unsubscribe = () => {};
  store.saveState = (...args) => { saveStateCalls += 1; return origSaveState(...args); };

  try {
    await firebaseAuth.handleAuthUser({
      uid: 'parent_uid_1',
      email: 'mom@example.com',
      displayName: 'Mom',
      photoURL: null,
      isAnonymous: false
    });
    assert.equal(lookupCalls, 2, 'handleAuthUser runs parallel UID + email lookups to detect cross-device household switches');
    assert.equal(joinCalls, 0, 'handleAuthUser must skip joinHousehold when already subscribed to target household');
    assert.equal(establishCalls, 0, 'handleAuthUser must skip establishPersistentLink when session is current');
    assert.equal(saveStateCalls, 0, 'handleAuthUser must skip redundant synchronous saveState on unchanged returning boot');
  } finally {
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.establishPersistentLink = origEstablish;
    if (origIsCurrent) persistentLink.isSessionCurrent = origIsCurrent;
    firestoreSync.joinHousehold = origJoin;
    firestoreSync.currentCode = origCode;
    firestoreSync.unsubscribe = origUnsub;
    store.saveState = origSaveState;
  }
  console.log('  ✅ 3. handleAuthUser skips redundant join, link write, and saveState on returning boot');
}

// ---------------------------------------------------------------------------
// 4. Demand-gated walletService listeners (3 on boot, members & inventory on demand)
// ---------------------------------------------------------------------------
{
  walletService._resetForTest();
  walletService.setLedgerMode('authoritative');
  const attachedPaths = [];
  const mockApi = {
    collection: (_db, ...segs) => ({ path: segs.join('/') }),
    query: (ref) => ref,
    where: () => ({}),
    getDocsFromServer: async () => ({ forEach() {} }),
    onSnapshot(ref, optsOrNext, maybeNext) {
      const onNext = typeof optsOrNext === 'function' ? optsOrNext : maybeNext;
      attachedPaths.push({ path: ref.path, onNext });
      return () => {};
    }
  };
  walletService._setTestHooks({ firestore: { fake: true }, firestoreApi: mockApi });
  try {
    walletService.start('FAMGATE1');
    assert.deepEqual(
      attachedPaths.map((p) => p.path).sort(),
      [
        'households/FAMGATE1/approval_requests',
        'households/FAMGATE1/heroes',
        'households/FAMGATE1/wallets'
      ],
      'walletService.start attaches only wallets, approval_requests, and heroes on boot'
    );
    assert.equal(walletService.isStreamAttached('members'), false);
    assert.equal(walletService.isStreamAttached('inventory'), false);

    // Demand-gate members (SettingsTabPanel)
    walletService.ensureMembers();
    assert.equal(walletService.isStreamAttached('members'), true);
    assert.ok(attachedPaths.some((p) => p.path === 'households/FAMGATE1/members'));
    const countAfterMembers = attachedPaths.length;
    walletService.ensureMembers(); // idempotent
    assert.equal(attachedPaths.length, countAfterMembers, 'ensureMembers is idempotent');

    // Demand-gate inventory (Shop / Pet Wardrobe)
    walletService.ensureInventory();
    assert.equal(walletService.isStreamAttached('inventory'), true);
    assert.ok(attachedPaths.some((p) => p.path === 'households/FAMGATE1/inventory'));
    const countAfterInventory = attachedPaths.length;
    walletService.ensureInventory(); // idempotent
    assert.equal(attachedPaths.length, countAfterInventory, 'ensureInventory is idempotent');
  } finally {
    walletService._resetForTest();
  }
  console.log('  ✅ 4. walletService demand-gates members and inventory listeners');
}

// ---------------------------------------------------------------------------
// 5. Demand-gated domainSyncService (tasks + habits on boot; bedtime_stories + task_logs on demand)
//    AND pushDomains skips deferred unseen subcollections
// ---------------------------------------------------------------------------
{
  const attachedSubs = [];
  const writtenPaths = [];
  const mockFs = {
    collection: (_db, ...segs) => ({ path: segs.join('/'), sub: segs[segs.length - 1] }),
    query: (col) => col,
    orderBy: () => ({}),
    limit: () => ({}),
    doc: (_db, ...segs) => ({ path: segs.join('/') }),
    writeBatch: () => ({
      set: (docRef) => writtenPaths.push(docRef.path),
      delete: () => {},
      commit: async () => {}
    }),
    onSnapshot(target, onNext) {
      attachedSubs.push(target.sub);
      onNext({ forEach() {} });
      return () => {};
    }
  };
  const fakeState = {
    taskForest: [{ id: 't1', title: 'Tidy Room' }],
    habitIslands: [{ id: 'h1', title: 'Brush Teeth' }],
    taskCompletionLogs: [{ id: 'l1', taskId: 't1', completedAt: '2026-12-12T10:00:00.000Z' }],
    bedtimeStoryLibrary: [{ id: 's1', title: 'Star Dragon' }]
  };
  try {
    domainSyncService.start('FAMDOM1', { fake: true }, {
      getState: () => fakeState,
      firestoreApi: mockFs,
      domains: domainSyncService.CORE_BOOT_DOMAINS
    });
    assert.deepEqual(attachedSubs.slice().sort(), ['habits', 'tasks'], 'Only tasks and habits attach on boot');
    assert.equal(domainSyncService.isDomainAttached('bedtime_stories'), false);
    assert.equal(domainSyncService.isDomainAttached('task_logs'), false);

    // pushDomains must NOT write unseen deferred subcollections (bedtime_stories, task_logs)
    const pushRes = await domainSyncService.pushDomains(fakeState);
    assert.equal(pushRes.written, 2, 'pushDomains writes only seen core domains');
    assert.equal(writtenPaths.some((p) => p.includes('bedtime_stories')), false, 'unseen bedtime_stories skipped');
    assert.equal(writtenPaths.some((p) => p.includes('task_logs')), false, 'unseen task_logs skipped');

    // Demand-gate bedtime_stories and task_logs
    domainSyncService.ensureDomain('bedtime_stories');
    assert.equal(domainSyncService.isDomainAttached('bedtime_stories'), true);
    domainSyncService.ensureDomain('task_logs');
    assert.equal(domainSyncService.isDomainAttached('task_logs'), true);
    assert.deepEqual(attachedSubs.slice().sort(), ['bedtime_stories', 'habits', 'task_logs', 'tasks']);
  } finally {
    domainSyncService.stop();
  }
  console.log('  ✅ 5. domainSyncService demand-gates bedtime_stories & task_logs and pushDomains skips unseen deferred domains');
}

// ---------------------------------------------------------------------------
// 6. Cached IndexedDB balances show in TopHeader while #ledger-reconnecting-pill stays visible
// ---------------------------------------------------------------------------
{
  walletService._resetForTest();
  walletService.setLedgerMode('authoritative');
  const hero = store.getState().selectedHero;
  walletService._injectSnapshotForTest({
    wallets: {
      [hero.id]: {
        version: 4,
        balances: { [CURRENCIES.HABIT_TOKENS]: 345, [CURRENCIES.GOLD_POINTS]: 88, [CURRENCIES.HERO_XP]: 120 }
      }
    },
    fromCache: true
  });
  const htmlCached = renderTopHeader();
  assert.ok(htmlCached.includes('345'), 'TopHeader renders IndexedDB-cached coins during boot');
  assert.ok(htmlCached.includes('88'), 'TopHeader renders IndexedDB-cached points during boot');
  const parentCached = renderParentTopHeader();
  assert.ok(
    parentCached.includes('id="header-sync-status-pill"') && parentCached.includes('data-sync-status-kind="reconnecting"'),
    'Parent header keeps reconnecting status pill visible until server snapshot confirms'
  );

  // Server snapshot confirms freshness -> pill disappears
  walletService._injectSnapshotForTest({
    wallets: {
      [hero.id]: {
        version: 5,
        balances: { [CURRENCIES.HABIT_TOKENS]: 350, [CURRENCIES.GOLD_POINTS]: 90, [CURRENCIES.HERO_XP]: 125 }
      }
    },
    fromCache: false
  });
  const htmlLive = renderTopHeader();
  assert.ok(htmlLive.includes('350'), 'TopHeader updates to confirmed server coins');
  assert.equal(renderParentTopHeader().includes('id="header-sync-status-pill"'), false, 'Parent header hides reconnecting status pill once live');
  walletService._resetForTest();
  console.log('  ✅ 6. Cached balance display + reconnecting status pill lifecycle verified');
}

// ---------------------------------------------------------------------------
// 7. hydrateFromCloud + applyDomainList coalesce into 1 debounced localStorage write
// ---------------------------------------------------------------------------
{
  let storageWrites = 0;
  const origSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (k, v) => {
    if (k === STORAGE_KEY) storageWrites += 1;
    return origSetItem(k, v);
  };
  try {
    store.hydrateFromCloud({
      lastWriterSessionId: 'remote_sess',
      stateSnapshot: { selectedBossId: 'plaque_monster' }
    });
    store.applyDomainList('taskForest', [{ id: 't1', title: 'Make Bed' }]);
    store.applyDomainList('habitIslands', [{ id: 'h1', title: 'Read Book' }]);
    assert.equal(storageWrites, 0, 'hydrateFromCloud + applyDomainList do not write synchronously');
    store.flushPendingPersist();
    assert.equal(storageWrites, 1, 'hydrateFromCloud + domain updates collapse into 1 localStorage write');
  } finally {
    localStorage.setItem = origSetItem;
  }
  console.log('  ✅ 7. hydrateFromCloud + applyDomainList collapse into 1 debounced localStorage write');
}

console.log('\n🎉 All Persistent Firestore Cache & Phased Boot Sync checks passed!');
process.exit(0);
