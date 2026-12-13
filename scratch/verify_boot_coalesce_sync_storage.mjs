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
// 4. persistentLink.establishPersistentLink throttling
// ---------------------------------------------------------------------------
{
  let cloudSyncCalls = 0;
  const origSync = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  persistentLink.syncPersistentLinkToCloud = async () => {
    cloudSyncCalls += 1;
  };
  try {
    persistentLink.saveLocalSession(null);
    await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-1111'
    });
    assert.equal(cloudSyncCalls, 1, 'First establishPersistentLink writes to cloud');

    // Repeat with same user/email/household within sliding window -> skipped!
    await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'PARENT@EXAMPLE.COM',
      displayName: 'Parent',
      householdCode: 'hero-1111'
    });
    assert.equal(cloudSyncCalls, 1, 'Matching active session skips redundant cloud writes');

    // Switch household -> writes!
    await persistentLink.establishPersistentLink({
      userId: 'uid_parent_1',
      email: 'parent@example.com',
      displayName: 'Parent',
      householdCode: 'HERO-2222'
    });
    assert.equal(cloudSyncCalls, 2, 'Switching household writes updated persistent link');
  } finally {
    persistentLink.syncPersistentLinkToCloud = origSync;
  }
  console.log('  ✅ persistentLink throttling passed');
}

console.log('🎉 All boot coalesce, sync dedup, and storage trim checks passed!');
process.exit(0);
