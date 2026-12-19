/**
 * scratch/verify_boot_coalesce_sync_storage.mjs
 *
 * Verifies:
 * 1. store._serializeStateForLocalStorage(defaultState) is < 25 KiB while
 *    loadState() losslessly restores pets, profileThemes, digitalGear,
 *    realLifeRewards, parent edits, custom items, and deleted default rewards.
 * 2. Object.keys(store.getState()).length === 78 is preserved.
 * 3. store.applyDomainList batches back-to-back calls into 1 localStorage write per microtask.
 * 4. ledgerStoreBridge emits 1 store.notify() per hydrateFromCloud with projected server balances.
 * 5. persistentLink.establishPersistentLink skips cloud writes when the local session
 *    already matches userId, email, and householdCode within the active sliding window,
 *    and still writes when switching households or users.
 * 6. walletService filters no-op metadata-only snapshots without calling subscribers.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';
import { PETS_DATABASE } from '../src/data/petsData.js';
import { PROFILE_THEMES } from '../src/data/profileThemesData.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';

console.log('🧪 Running boot coalesce, sync dedup, and storage trim checks...');

// ---------------------------------------------------------------------------
// 1. Storage size & lossless round-trip
// ---------------------------------------------------------------------------
{
  const initialKeys = Object.keys(store.getState());
  assert.equal(initialKeys.length, 78, 'Initial top-level key count must remain 78');
  const defaultRaw = store._serializeStateForLocalStorage(store.getState());
  const defaultBytes = Buffer.byteLength(defaultRaw, 'utf8');
  const defaultKiB = defaultBytes / 1024;
  console.log(`  📦 Default localStorage payload: ${defaultBytes} bytes (${defaultKiB.toFixed(2)} KiB)`);
  assert.ok(defaultKiB < 25, `Expected default serialized payload < 25 KiB, got ${defaultKiB.toFixed(2)} KiB`);

  const parsedRaw = JSON.parse(defaultRaw);
  assert.equal(parsedRaw.pets, undefined, 'pets must be omitted from localStorage');
  assert.deepEqual(parsedRaw.profileThemes, [], 'unmodified profileThemes must slim to []');
  assert.deepEqual(parsedRaw.digitalGear, [], 'unmodified digitalGear must slim to []');
  assert.equal(
    parsedRaw.realLifeRewards.some((r) => Boolean(r.image)),
    false,
    'default realLifeRewards inline SVG images must be stripped from localStorage'
  );

  // Round-trip default state
  localStorage.setItem(STORAGE_KEY, defaultRaw);
  const reloadedDefault = store.loadState();
  for (const k of initialKeys) {
    assert.ok(k in reloadedDefault, `Key ${k} must be present after reload`);
  }
  assert.equal(reloadedDefault.pets.length, PETS_DATABASE.length, 'All 24 pets restored');
  assert.equal(reloadedDefault.profileThemes.length, PROFILE_THEMES.length, 'All profileThemes restored');
  assert.ok(reloadedDefault.digitalGear.length >= DIGITAL_REWARDS_CATALOG.length, 'All digitalGear restored');
  assert.equal(reloadedDefault.realLifeRewards.length, 5, 'All 5 default realLifeRewards restored');

  // Round-trip with parent edits, custom items, and deleted default reward
  const modified = store.getState();
  const customReward = { id: 'reward_custom_1', title: 'Stay Up Late', costPoints: 99, category: 'Privilege', desc: 'Custom' };
  const customGear = { id: 'custom_gear_1', title: 'Parent Blaster', name: 'Parent Blaster', category: 'Weapons', costCoins: 42 };
  modified.profileThemes[0].costCoins = 777;
  modified.digitalGear[0].costCoins = 333;
  modified.digitalGear.push(customGear);
  modified.realLifeRewards[0].costPoints = 123;
  modified.realLifeRewards = modified.realLifeRewards.filter((r) => r.id !== 'late_bedtime');
  modified.realLifeRewards.push(customReward);

  const modifiedRaw = store._serializeStateForLocalStorage(modified);
  const modifiedKiB = Buffer.byteLength(modifiedRaw, 'utf8') / 1024;
  console.log(`  📦 Modified household payload: ${modifiedKiB.toFixed(2)} KiB`);
  assert.ok(modifiedKiB < 30, `Expected modified payload < 30 KiB, got ${modifiedKiB.toFixed(2)} KiB`);

  localStorage.setItem(STORAGE_KEY, modifiedRaw);
  const reloadedMod = store.loadState();
  assert.equal(reloadedMod.profileThemes.length, PROFILE_THEMES.length, 'All profileThemes restored with override');
  assert.equal(reloadedMod.profileThemes[0].costCoins, 777, 'Modified theme price preserved');
  assert.equal(reloadedMod.digitalGear.find((g) => g.id === modified.digitalGear[0].id)?.costCoins, 333, 'Modified gear price preserved');
  assert.ok(reloadedMod.digitalGear.some((g) => g.id === 'custom_gear_1'), 'Custom gear preserved');
  assert.equal(reloadedMod.realLifeRewards.find((r) => r.id === 'screen_time_30')?.costPoints, 123, 'Modified default reward preserved');
  assert.equal(reloadedMod.realLifeRewards.some((r) => r.id === 'late_bedtime'), false, 'Deleted default reward stays deleted');
  assert.ok(reloadedMod.realLifeRewards.some((r) => r.id === 'reward_custom_1'), 'Custom real-life reward preserved');
  assert.equal(reloadedMod.realLifeRewards.some((r) => r._deleted), false, 'No _deleted sentinel leaks into runtime state');
  console.log('  ✅ storage trimming & lossless round-trip passed');
}

// ---------------------------------------------------------------------------
// 2. applyDomainList debounced idle batching & immediate flush
// ---------------------------------------------------------------------------
{
  store.state.household.onboardingStage = 'completed';
  if (store.state.selectedHero) store.state.selectedHero.onboardingStage = 'completed';
  if (Array.isArray(store.state.heroes)) {
    store.state.heroes.forEach((h) => { if (h) h.onboardingStage = 'completed'; });
  }
  let setItemCalls = 0;
  const origSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (k, v) => {
    if (k === STORAGE_KEY) setItemCalls += 1;
    return origSetItem(k, v);
  };
  try {
    store.applyDomainList('taskForest', [{ id: 't1', title: 'Task 1' }]);
    store.applyDomainList('habitIslands', [{ id: 'h1', title: 'Habit 1' }]);
    store.applyDomainList('taskCompletionLogs', [{ id: 'l1' }]);
    store.applyDomainList('bedtimeStoryLibrary', [{ id: 's1', title: 'Story 1' }]);
    assert.equal(setItemCalls, 0, 'applyDomainList defers localStorage writes via debounce');
    await Promise.resolve();
    assert.equal(setItemCalls, 0, 'applyDomainList does not write synchronously in microtask');
    assert.equal(store.flushPendingPersist(), true, 'flushPendingPersist flushes coalesced write immediately');
    assert.equal(setItemCalls, 1, '4 back-to-back applyDomainList calls persist once');
    assert.equal(store.flushPendingPersist(), false, 'subsequent flushPendingPersist is a no-op when clean');
  } finally {
    localStorage.setItem = origSetItem;
  }
  console.log('  ✅ applyDomainList debounced batching & immediate flush passed');
}

// ---------------------------------------------------------------------------
// 3. ledgerStoreBridge single notify with projected server balances
// ---------------------------------------------------------------------------
{
  walletService.setLedgerMode('authoritative');
  store.state.heroes = [
    { id: 'kid_a', name: 'Kid A', coins: 100, points: 50, tokens: 100, xp: 10, level: 2, sparks: 5, activePetId: '1', unlockedPetIds: ['1'] }
  ];
  store.state.selectedHero = store.state.heroes[0];
  walletService._injectSnapshotForTest({
    wallets: {
      kid_a: { heroId: 'kid_a', version: 9, heroLevel: 5, balances: { HABIT_TOKENS: 999, GOLD_POINTS: 222, HERO_XP: 3333 }, pets: {} }
    },
    heroes: [{ id: 'kid_a', name: 'Kid A' }],
    fromCache: false
  });

  const observedCoinsOnNotify = [];
  const unsub = store.subscribe((st) => {
    observedCoinsOnNotify.push(st.selectedHero?.coins);
  });
  try {
    store.hydrateFromCloud({
      ledgerMode: 'authoritative',
      lastWriterSessionId: 'sess_remote',
      heroesMap: { kid_a: { id: 'kid_a', name: 'Kid A', coins: 1, points: 1, tokens: 1 } },
      stateSnapshot: { selectedBossId: 'plaque_monster' }
    });
  } finally {
    unsub();
    walletService.setLedgerMode('legacy');
  }
  assert.equal(observedCoinsOnNotify.length, 1, `Expected 1 notify during hydrateFromCloud, got ${observedCoinsOnNotify.length}`);
  assert.equal(observedCoinsOnNotify[0], 999, 'Subscriber must see projected server balance on the single notify');
  console.log('  ✅ ledgerStoreBridge single-notify balance projection passed');
}

// ---------------------------------------------------------------------------
// 4. persistentLink.establishPersistentLink throttling & reload ownerHash
// ---------------------------------------------------------------------------
{
  let cloudSyncCalls = 0;
  const origSync = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  persistentLink.syncPersistentLinkToCloud = async () => {
    cloudSyncCalls += 1;
  };
  try {
    persistentLink.saveLocalSession(null);
    const initialSession = await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-1111'
    });
    assert.equal(cloudSyncCalls, 1, 'First establishPersistentLink writes to cloud');

    const storedAfterEstablish = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    assert.equal(storedAfterEstablish.userId, undefined, 'localStorage must not store userId');
    assert.equal(storedAfterEstablish.email, undefined, 'localStorage must not store email');
    assert.ok(typeof storedAfterEstablish.ownerHash === 'string' && storedAfterEstablish.ownerHash.length === 64, 'localStorage must store 64-hex SHA-256 ownerHash');

    // Repeat in-memory with same user/email/household within sliding window -> skipped!
    await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'PARENT@EXAMPLE.COM',
      displayName: 'Parent',
      householdCode: 'hero-1111'
    });
    assert.equal(cloudSyncCalls, 1, 'Matching active session skips redundant cloud writes');

    // Simulate page reload (in-memory userId/email lost, only localStorage metadata loaded)
    persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    assert.equal(persistentLink.getSession().userId, undefined, 'Reloaded session starts without in-memory userId');
    assert.equal(persistentLink.getSession().email, undefined, 'Reloaded session starts without in-memory email');

    const reloadedSession = await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'PARENT@EXAMPLE.COM',
      displayName: 'Parent',
      householdCode: 'HERO-1111'
    });
    assert.equal(cloudSyncCalls, 1, 'Reloaded session for same parent triggers 0 cloud writes inside SLIDE_THROTTLE_MS');
    assert.equal(reloadedSession.refreshToken, initialSession.refreshToken, 'Reloaded session for same parent preserves refreshToken');
    assert.equal(reloadedSession.userId, 'uid_parent_1', 'Reloaded session restores userId in memory');
    assert.equal(reloadedSession.email, 'PARENT@EXAMPLE.COM', 'Reloaded session restores email in memory');
    const storedAfterReload = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    assert.equal(storedAfterReload.userId, undefined, 'localStorage still omits userId after reload restore');
    assert.equal(storedAfterReload.email, undefined, 'localStorage still omits email after reload restore');

    // Simulate reload past SLIDE_THROTTLE_MS -> preserves refreshToken while sliding window
    const expiredThrottleMeta = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    expiredThrottleMeta.lastSlidAt = Date.now() - (31 * 60 * 1000);
    persistentLink.session = expiredThrottleMeta;
    const slidSession = await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-1111'
    });
    assert.equal(cloudSyncCalls, 2, 'Reloaded session past SLIDE_THROTTLE_MS slides window to cloud');
    assert.equal(slidSession.refreshToken, initialSession.refreshToken, 'Reloaded session past SLIDE_THROTTLE_MS preserves refreshToken');

    // Older localStorage entry without ownerHash -> fails once, mints fresh token, writes ownerHash
    const legacyMeta = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    delete legacyMeta.ownerHash;
    persistentLink.session = legacyMeta;
    const upgradedSession = await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-1111'
    });
    assert.equal(cloudSyncCalls, 3, 'Legacy entry without ownerHash re-links once');
    assert.notEqual(upgradedSession.refreshToken, initialSession.refreshToken, 'Legacy entry without ownerHash mints fresh refreshToken');
    const storedAfterUpgrade = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    assert.ok(typeof storedAfterUpgrade.ownerHash === 'string' && storedAfterUpgrade.ownerHash.length === 64, 'Legacy entry writes ownerHash on re-link');

    // Switch household -> writes!
    await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-2222'
    });
    assert.equal(cloudSyncCalls, 4, 'Switching household writes updated persistent link');
  } finally {
    persistentLink.syncPersistentLinkToCloud = origSync;
  }
  console.log('  ✅ persistentLink reload ownerHash & throttling passed');
}

// ---------------------------------------------------------------------------
// 5. lookupHouseholdForUser single email read & parallel syncPersistentLinkToCloud
// ---------------------------------------------------------------------------
{
  const origApi = { ...persistentLink.firestoreApi };
  try {
    const requestedDocs = [];
    let getDocCalls = 0;
    persistentLink.firestoreApi = {
      ...origApi,
      ensureAuthReady: async () => null,
      doc: (_db, col, id) => ({ col, id }),
      getDoc: async (ref) => {
        getDocCalls += 1;
        requestedDocs.push(`${ref.col}/${ref.id}`);
        return {
          exists: () => ref.id === 'email_parent_example_com',
          data: () => ({ householdCode: 'HERO-3333' })
        };
      }
    };

    const emailLookup = await persistentLink.lookupHouseholdForUser('Parent@Example.com');
    assert.equal(getDocCalls, 1, 'lookupHouseholdForUser must issue exactly 1 getDoc for email addresses');
    assert.deepEqual(requestedDocs, ['user_households/email_parent_example_com'], 'lookupHouseholdForUser must query email_<normalized> directly without raw email read');
    assert.equal(emailLookup?.householdCode, 'HERO-3333', 'lookupHouseholdForUser returns matched householdCode');

    // Verify syncPersistentLinkToCloud dispatches user_households and households writes in parallel
    let resolveSetDoc;
    let resolveUpdateDoc;
    let setDocStarted = false;
    let updateDocStarted = false;
    let bothInFlightTogether = false;

    persistentLink.firestoreApi = {
      ...origApi,
      ensureAuthReady: async () => null,
      doc: (_db, col, id) => ({ col, id }),
      setDoc: (ref) => {
        if (ref.col === 'user_households') {
          setDocStarted = true;
          if (updateDocStarted) bothInFlightTogether = true;
          return new Promise((resolve) => { resolveSetDoc = resolve; });
        }
        return Promise.resolve();
      },
      updateDoc: (ref) => {
        if (ref.col === 'households') {
          updateDocStarted = true;
          if (setDocStarted) bothInFlightTogether = true;
          return new Promise((resolve) => { resolveUpdateDoc = resolve; });
        }
        return Promise.resolve();
      }
    };

    const syncPromise = persistentLink.syncPersistentLinkToCloud({
      userId: 'uid_parallel_1',
      email: 'parallel@example.com',
      displayName: 'Parallel Parent',
      householdCode: 'HERO-3333',
      refreshToken: 'tok_parallel',
      issuedAt: Date.now(),
      lastSlidAt: Date.now(),
      expiresAt: Date.now() + 60000
    });

    // Yield microtasks so the queued write, ensureAuthReady and both writes launch
    for (let i = 0; i < 20 && !(setDocStarted && updateDocStarted); i++) await Promise.resolve();
    assert.equal(setDocStarted, true, 'user_households setDoc must start');
    assert.equal(updateDocStarted, true, 'households updateDoc must start before user_households setDoc resolves');
    assert.equal(bothInFlightTogether, true, 'syncPersistentLinkToCloud must dispatch writes concurrently');

    resolveSetDoc();
    resolveUpdateDoc();
    await syncPromise;
  } finally {
    persistentLink.firestoreApi = origApi;
  }
  console.log('  ✅ single-read email lookup & parallel cloud writes passed');
}

// ---------------------------------------------------------------------------
// 6. Cloud link writes: newest wins, sign-out drops queued writes, unverified reloads wait,
//    and a device clock that was ahead cannot keep the reload throttle on.
// ---------------------------------------------------------------------------
{
  const origApi = { ...persistentLink.firestoreApi };
  const writes = [];
  const gates = [];
  persistentLink.firestoreApi = {
    ...origApi,
    ensureAuthReady: async () => null,
    doc: (_db, col, id) => ({ col, id }),
    setDoc: (ref, data) => {
      if (ref.col === 'user_households') {
        return new Promise((resolve) => gates.push(() => { writes.push(data.householdCode); resolve(); }));
      }
      return Promise.resolve();
    },
    updateDoc: async () => {}
  };
  const flush = async () => {
    for (let i = 0; i < 50; i++) {
      await Promise.resolve();
      while (gates.length) gates.shift()();
    }
  };
  try {
    persistentLink.clearSession();
    const now = Date.now();
    const base = { userId: 'uid_order_1', email: 'order@example.com', refreshToken: 'tok_order', issuedAt: now, lastSlidAt: now, expiresAt: now + 60000, status: 'linked' };

    // An older session's write queued before a newer session must not land last.
    const older = { ...base, householdCode: 'HERO-OLD1' };
    persistentLink.saveLocalSession(older);
    const p1 = persistentLink.syncPersistentLinkToCloud(older);
    const newer = { ...base, householdCode: 'HERO-NEW1' };
    persistentLink.saveLocalSession(newer);
    const p2 = persistentLink.syncPersistentLinkToCloud(newer);
    await flush();
    await Promise.all([p1, p2]);
    assert.deepEqual(writes, ['HERO-NEW1'], 'only the newest session is written');

    // A write still queued at sign-out is dropped.
    writes.length = 0;
    const p3 = persistentLink.syncPersistentLinkToCloud(newer);
    persistentLink.clearSession();
    await flush();
    await p3;
    assert.deepEqual(writes, [], 'sign-out drops queued link writes');

    // A parent link reloaded from localStorage (ownerHash, no uid yet) is not written under
    // whoever is signed in until handleAuthUser has verified it.
    const reloaded = { ...base, householdCode: 'HERO-NEW1', ownerHash: 'a'.repeat(64) };
    delete reloaded.userId;
    delete reloaded.email;
    persistentLink.saveLocalSession(reloaded);
    persistentLink.session = reloaded;
    await persistentLink.syncPersistentLinkToCloud(reloaded);
    await flush();
    assert.deepEqual(writes, [], 'unverified reloaded parent link is not written');

    // Clock skew: lastSlidAt in the future must not count as "recently slid".
    const future = { ...base, householdCode: 'HERO-SKEW', lastSlidAt: now + 7 * 24 * 60 * 60 * 1000, expiresAt: now + 30 * 24 * 60 * 60 * 1000 };
    persistentLink.saveLocalSession(future);
    assert.equal(
      await persistentLink.isSessionCurrent({ userId: 'uid_order_1', email: 'order@example.com', householdCode: 'HERO-SKEW' }),
      false,
      'a lastSlidAt in the future does not keep the throttle on'
    );
  } finally {
    persistentLink.firestoreApi = origApi;
    persistentLink.clearSession();
  }
  console.log('  ✅ ordered link writes, sign-out drop, unverified reload & clock-skew passed');
}

// ---------------------------------------------------------------------------
// 7. firebaseAuth.handleAuthUser: parallel lookups always run (household switches made on
//    another device are followed after a reload); the throttle only skips the link write.
// ---------------------------------------------------------------------------
{
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
  const origLookup = persistentLink.lookupHouseholdForUser;
  const origEstablish = persistentLink.establishPersistentLink;
  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud;
  const origJoin = firestoreSync.joinHousehold;
  const origCurrentCode = firestoreSync.currentCode;
  const origUnsub = firestoreSync.unsubscribe;

  try {
    // Seed a valid persistent link and simulate reload
    persistentLink.syncPersistentLinkToCloud = async () => {};
    await persistentLink.establishPersistentLink({
      userId: 'uid_fast_1',
      email: 'fast@example.com',
      displayName: 'Fast Parent',
      householdCode: 'HERO-5555'
    });
    persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));

    let lookupCalls = 0;
    let establishCalls = 0;
    let joinCalls = 0;
    let cloudCode = 'HERO-5555';
    persistentLink.lookupHouseholdForUser = async (arg) => {
      lookupCalls += 1;
      return arg === 'uid_fast_1' ? { householdCode: cloudCode } : null;
    };
    persistentLink.establishPersistentLink = async (...args) => {
      establishCalls += 1;
      return origEstablish.apply(persistentLink, args);
    };
    firestoreSync.joinHousehold = async () => {
      joinCalls += 1;
    };

    // Same household, link slid recently, already synced -> lookups run, no link write, no join
    store.state.household.syncCode = 'HERO-5555';
    firestoreSync.currentCode = 'HERO-5555';
    firestoreSync.unsubscribe = () => {};
    await firebaseAuth.handleAuthUser({ uid: 'uid_fast_1', email: 'fast@example.com', displayName: 'Fast Parent', isAnonymous: false });
    assert.equal(lookupCalls, 2, 'UID and email lookups still run after a reload');
    assert.equal(establishCalls, 0, 'reloaded link for the same parent and household is not re-written');
    assert.equal(joinCalls, 0, 'no join when already synced');
    assert.equal(persistentLink.getSession().userId, 'uid_fast_1', 'ownerHash check restored the parent in memory');

    // The parent moved to another household on another device -> this device follows it
    persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
    cloudCode = 'HERO-6666';
    await firebaseAuth.handleAuthUser({ uid: 'uid_fast_1', email: 'fast@example.com', displayName: 'Fast Parent', isAnonymous: false });
    assert.equal(store.getState().household.syncCode, 'HERO-6666', 'household switch made elsewhere is followed after reload');
    assert.equal(joinCalls, 1, 'joins the new household once');
    assert.equal(establishCalls, 1, 'link is re-written for the new household');
    assert.equal(persistentLink.getSession().householdCode, 'HERO-6666');

    // A malformed code in the cloud record is ignored rather than used in paths or the UI
    persistentLink.clearSession();
    store.state.household.syncCode = '';
    firestoreSync.currentCode = null;
    firestoreSync.unsubscribe = null;
    persistentLink.lookupHouseholdForUser = async () => ({ householdCode: '<img src=x onerror=alert(1)>' });
    await firebaseAuth.handleAuthUser({ uid: 'uid_bad_1', email: 'bad@example.com', displayName: 'Bad', isAnonymous: false });
    assert.notEqual(store.getState().household.syncCode, '<IMG SRC=X ONERROR=ALERT(1)>', 'malformed household code is ignored');
    assert.ok(!/[<>]/.test(store.getState().household.syncCode || ''), 'no markup in syncCode');

    // Cold boot (no current session) -> parallel UID + email lookups, preferring UID match
    persistentLink.clearSession();
    store.state.household.syncCode = '';
    let uidLookupStarted = false;
    let emailLookupStarted = false;
    let lookupsInParallel = false;
    let resolveUid;
    let resolveEmail;

    persistentLink.lookupHouseholdForUser = (arg) => {
      if (arg === 'uid_cold_1') {
        uidLookupStarted = true;
        if (emailLookupStarted) lookupsInParallel = true;
        return new Promise((resolve) => { resolveUid = resolve; });
      }
      emailLookupStarted = true;
      if (uidLookupStarted) lookupsInParallel = true;
      return new Promise((resolve) => { resolveEmail = resolve; });
    };

    const coldPromise = firebaseAuth.handleAuthUser({
      uid: 'uid_cold_1',
      email: 'cold@example.com',
      displayName: 'Cold Parent',
      isAnonymous: false
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(uidLookupStarted, true, 'Cold boot starts UID lookup');
    assert.equal(emailLookupStarted, true, 'Cold boot starts email lookup concurrently');
    assert.equal(lookupsInParallel, true, 'Cold boot runs UID and email lookups in parallel');

    resolveEmail({ householdCode: 'HERO-EMAIL' });
    resolveUid({ householdCode: 'HERO-UID1' });
    await coldPromise;
    assert.equal(store.getState().household.syncCode, 'HERO-UID1', 'Cold boot prefers UID match over email match');
  } finally {
    persistentLink.lookupHouseholdForUser = origLookup;
    persistentLink.establishPersistentLink = origEstablish;
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    firestoreSync.joinHousehold = origJoin;
    firestoreSync.currentCode = origCurrentCode;
    firestoreSync.unsubscribe = origUnsub;
    persistentLink.clearSession();
  }
  console.log('  ✅ handleAuthUser parallel lookups, household-switch follow & code validation passed');
}

console.log('🎉 All boot coalesce, sync dedup, and storage trim checks passed!');
process.exit(0);
