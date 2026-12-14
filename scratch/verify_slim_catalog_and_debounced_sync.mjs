import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { store, STORAGE_KEY, VIEW_STATE_STORAGE_KEY } from '../src/state/store.js';
import {
  firestoreSync,
  buildSlimDigitalGear,
  buildCloudStateSnapshot,
  REDUNDANT_SNAPSHOT_KEYS
} from '../src/services/firestoreSyncService.js';
import {
  buildSlimProfileThemes,
  buildSlimRealLifeRewards,
  DEFAULT_REAL_LIFE_REWARDS,
  DEFAULT_REAL_LIFE_REWARD_IMAGES
} from '../src/state/catalogSerialization.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { PROFILE_THEMES } from '../src/data/profileThemesData.js';
import { PETS_DATABASE } from '../src/data/petsData.js';

function resetStorage() {
  localStorage.clear();
  store.init();
}

async function run() {
  console.log('🧪 Running Slim Catalog Serialization & Debounced Persistence Verification...\n');

  // -------------------------------------------------------------------------
  // 1. Default localStorage payload size (< 20 KiB) & serialization benchmark
  // -------------------------------------------------------------------------
  resetStorage();
  const serialized = store._serializeStateForLocalStorage(store.state);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  const parsed = JSON.parse(serialized);

  // Benchmark 200 iterations after warm-up
  for (let i = 0; i < 20; i++) store._serializeStateForLocalStorage(store.state);
  const t0 = performance.now();
  const iters = 200;
  for (let i = 0; i < iters; i++) {
    store._serializeStateForLocalStorage(store.state);
  }
  const avgMs = (performance.now() - t0) / iters;

  console.log(`  📊 Default localStorage payload: ${bytes} bytes (${(bytes / 1024).toFixed(2)} KiB) | avg serialize: ${avgMs.toFixed(3)} ms`);
  assert.ok(bytes < 20 * 1024, `Expected default localStorage payload < 20 KiB, got ${bytes} bytes`);
  assert.equal('pets' in parsed, false, 'Static pets catalog must be omitted from localStorage payload');
  assert.deepEqual(parsed.digitalGear, [], 'Unmodified default digitalGear must slim to []');
  assert.deepEqual(parsed.profileThemes, [], 'Unmodified default profileThemes must slim to []');
  assert.equal(parsed.realLifeRewards.length, DEFAULT_REAL_LIFE_REWARDS.length, 'All 5 default realLifeRewards entries should remain');
  assert.equal(
    parsed.realLifeRewards.some((r) => Boolean(r.image)),
    false,
    'Default realLifeRewards inline SVG image URIs must be stripped during serialization'
  );
  console.log('  ✅ 1. Default localStorage payload < 20 KiB and omits static catalogs');

  // -------------------------------------------------------------------------
  // 2. navigate() performs zero full-state localStorage serializations
  // -------------------------------------------------------------------------
  resetStorage();
  let fullSerializeCalls = 0;
  const origSerialize = store._serializeStateForLocalStorage.bind(store);
  store._serializeStateForLocalStorage = (...args) => {
    fullSerializeCalls += 1;
    return origSerialize(...args);
  };

  store.navigate('shop');
  store.navigate('pet_sanctuary', { petId: 'pet_7' });
  store.navigate('adventures_map', { gameId: 'word_wall' });
  store.navigate('shop');

  store._serializeStateForLocalStorage = origSerialize;
  assert.equal(fullSerializeCalls, 0, `Expected 0 full-state serializations during navigate(), got ${fullSerializeCalls}`);

  const rawViewState = localStorage.getItem(VIEW_STATE_STORAGE_KEY);
  assert.ok(rawViewState && rawViewState.length < 256, 'Dedicated view-state key should be tiny');
  const parsedViewState = JSON.parse(rawViewState);
  assert.equal(parsedViewState.activeView, 'shop');
  assert.equal(parsedViewState.selectedPetDetailId, 'pet_7');
  assert.equal(parsedViewState.selectedAdventureGameId, 'word_wall');

  // Reload restores last non-parent view & params
  store.init();
  assert.equal(store.getState().activeView, 'shop', 'Reload must restore last non-parent view');
  assert.equal(store.getState().selectedPetDetailId, 'pet_7', 'Reload must restore selectedPetDetailId');
  assert.equal(store.getState().selectedAdventureGameId, 'word_wall', 'Reload must restore selectedAdventureGameId');

  // Never restore parent_portal on reload
  store.isParentSessionUnlocked = true;
  store.navigate('parent_portal');
  assert.equal(JSON.parse(localStorage.getItem(VIEW_STATE_STORAGE_KEY)).activeView, 'parent_portal');
  store.isParentSessionUnlocked = false;
  store.init();
  assert.equal(store.getState().activeView, 'dashboard', 'Reload must redirect parent_portal back to dashboard');
  console.log('  ✅ 2. navigate() executes zero full-state serializations and restores last non-parent view');

  // -------------------------------------------------------------------------
  // 3. stampParentSettingsChanges() serializes each key once per save
  // -------------------------------------------------------------------------
  resetStorage();
  const ps = store.getState().parentSettings;
  const expectedStampedKeys = Object.keys(store._parentSettingsBaseline);
  ps.toothbrushBattleTokens = (Number(ps.toothbrushBattleTokens) || 25) + 10;

  let stringifyCalls = 0;
  const origStringify = JSON.stringify;
  JSON.stringify = function (...args) {
    stringifyCalls += 1;
    return origStringify.apply(this, args);
  };
  try {
    store.stampParentSettingsChanges();
  } finally {
    JSON.stringify = origStringify;
  }

  assert.equal(
    stringifyCalls,
    expectedStampedKeys.length,
    `Expected stampParentSettingsChanges() to stringify each parentSettings key once (${expectedStampedKeys.length}), got ${stringifyCalls}`
  );
  assert.ok(
    store.getState().parentSettings.fieldStamps.toothbrushBattleTokens > 0,
    'Changed parentSettings key must receive a positive timestamp'
  );
  assert.equal(
    store._parentSettingsBaseline.toothbrushBattleTokens,
    JSON.stringify(ps.toothbrushBattleTokens),
    '_parentSettingsBaseline must update inline to the new serialized value'
  );
  console.log(`  ✅ 3. stampParentSettingsChanges() stringifies each key once (${stringifyCalls} calls)`);

  // -------------------------------------------------------------------------
  // 4. Round-trip durability: save/init, BroadcastChannel, hydrateFromCloud,
  //    and backward compatibility with legacy full-catalog payloads
  // -------------------------------------------------------------------------
  resetStorage();
  // Disconnect syncService during local save test to avoid background timers
  const savedSyncService = store.syncService;
  store.setSyncService(null);

  const sampleGear = DIGITAL_REWARDS_CATALOG[0];
  const sampleTheme = PROFILE_THEMES[0];
  const customGear = {
    id: 'custom_gear_roundtrip_1',
    name: 'Starlight Cape',
    title: 'Starlight Cape',
    category: 'Avatar Gear',
    costCoins: 333,
    image: '/assets/rewards/star_trophy.svg'
  };
  const customTheme = {
    id: 'theme_custom_roundtrip_1',
    name: 'Cosmic Nebula',
    desc: 'Custom parent theme',
    costCoins: 444,
    primaryColor: '#8b5cf6',
    accentColor: '#c084fc',
    bgGradient: 'from-[#1a1033] via-[#261447] to-[#0f0821]',
    cardBorder: 'border-purple-400/50',
    badgeIcon: 'palette',
    bannerPattern: '✨'
  };
  const customRealLifeReward = {
    id: 'custom_reward_roundtrip_1',
    title: 'Backyard Campout',
    costPoints: 250,
    category: 'Outing',
    image: 'data:image/svg+xml;utf8,<svg></svg>',
    desc: 'Camp in the backyard!'
  };

  // Mutate catalogs: reprice default gear & theme & realLifeReward, add custom items, delete a default realLifeReward
  store.updateAllPricing(
    { screen_time_30: 75 },
    { [sampleGear.id]: 999 },
    { [sampleTheme.id]: 555 }
  );
  store.state.digitalGear.push(customGear);
  store.state.profileThemes.push(customTheme);
  store.state.realLifeRewards.push(customRealLifeReward);
  store.deleteRealLifeReward('late_bedtime');
  store.saveState();
  store.flushPendingLocalSave();

  // Verify slim localStorage contents before reload
  const persistedAfterMutations = JSON.parse(localStorage.getItem(STORAGE_KEY));
  assert.equal('pets' in persistedAfterMutations, false, 'pets omitted after mutations');
  assert.equal(persistedAfterMutations.digitalGear.length, 2, 'Only modified default gear + custom gear persisted');
  assert.equal(persistedAfterMutations.profileThemes.length, 2, 'Only modified default theme + custom theme persisted');
  assert.equal(
    persistedAfterMutations.realLifeRewards.some((r) => r.id === 'late_bedtime'),
    false,
    'Deleted default real-life reward must stay deleted in persisted payload'
  );
  const persistedScreenTime = persistedAfterMutations.realLifeRewards.find((r) => r.id === 'screen_time_30');
  assert.equal(persistedScreenTime?.costPoints, 75, 'Repriced default real-life reward keeps new price');
  assert.equal('image' in persistedScreenTime, false, 'Repriced default real-life reward still strips default SVG image');
  const persistedCustomReward = persistedAfterMutations.realLifeRewards.find((r) => r.id === 'custom_reward_roundtrip_1');
  assert.equal(persistedCustomReward?.image, customRealLifeReward.image, 'Custom real-life reward preserves its image');

  // 4a. Reload via store.init()
  store.init();
  const reloaded = store.getState();
  assert.equal(reloaded.pets.length, PETS_DATABASE.length, 'Reload restores full PETS_DATABASE');
  assert.equal(reloaded.digitalGear.length, DIGITAL_REWARDS_CATALOG.length + 1, 'Reload restores all default gear + custom gear');
  assert.equal(reloaded.digitalGear.find((g) => g.id === sampleGear.id)?.costCoins, 999, 'Reload preserves repriced default gear');
  assert.equal(reloaded.digitalGear.find((g) => g.id === customGear.id)?.name, 'Starlight Cape', 'Reload preserves custom gear');
  assert.equal(reloaded.profileThemes.length, PROFILE_THEMES.length + 1, 'Reload restores all default themes + custom theme');
  assert.equal(reloaded.profileThemes.find((t) => t.id === sampleTheme.id)?.costCoins, 555, 'Reload preserves repriced default theme');
  assert.equal(reloaded.profileThemes.find((t) => t.id === customTheme.id)?.name, 'Cosmic Nebula', 'Reload preserves custom theme');
  assert.equal(reloaded.realLifeRewards.some((r) => r.id === 'late_bedtime'), false, 'Reload keeps deleted default real-life reward deleted');
  const reloadedScreenTime = reloaded.realLifeRewards.find((r) => r.id === 'screen_time_30');
  assert.equal(reloadedScreenTime?.costPoints, 75, 'Reload preserves repriced default real-life reward');
  assert.equal(reloadedScreenTime?.image, DEFAULT_REAL_LIFE_REWARD_IMAGES.get('screen_time_30'), 'Reload reattaches default SVG icon');
  assert.equal(reloaded.realLifeRewards.find((r) => r.id === 'custom_reward_roundtrip_1')?.image, customRealLifeReward.image);

  // 4b. BroadcastChannel slimming & cross-tab hydration
  let postedMsg = null;
  const origChannel = firestoreSync.broadcastChannel;
  firestoreSync.broadcastChannel = { postMessage: (m) => { postedMsg = m; } };
  firestoreSync.broadcastState(reloaded);
  firestoreSync.broadcastChannel = origChannel;

  assert.ok(postedMsg && postedMsg.payload, 'broadcastState must post a message');
  assert.equal('pets' in postedMsg.payload, false, 'BroadcastChannel payload must omit pets');
  assert.equal(postedMsg.payload.digitalGear.length, 2, 'BroadcastChannel payload must slim digitalGear');
  assert.equal(postedMsg.payload.profileThemes.length, 2, 'BroadcastChannel payload must slim profileThemes');
  assert.equal(
    'image' in postedMsg.payload.realLifeRewards.find((r) => r.id === 'screen_time_30'),
    false,
    'BroadcastChannel payload must strip default realLifeRewards SVG'
  );

  // Receive broadcast on a fresh state (simulate another tab)
  resetStorage();
  store.setSyncService(null);
  firestoreSync.handleBroadcastMessage({
    ...postedMsg,
    senderSessionId: 'other_tab_session'
  });
  const afterBroadcast = store.getState();
  assert.equal(afterBroadcast.pets.length, PETS_DATABASE.length, 'Broadcast hydrate restores PETS_DATABASE');
  assert.equal(afterBroadcast.digitalGear.length, DIGITAL_REWARDS_CATALOG.length + 1, 'Broadcast hydrate restores full digitalGear + custom');
  assert.equal(afterBroadcast.digitalGear.find((g) => g.id === sampleGear.id)?.costCoins, 999);
  assert.equal(afterBroadcast.profileThemes.length, PROFILE_THEMES.length + 1, 'Broadcast hydrate restores full profileThemes + custom');
  assert.equal(afterBroadcast.profileThemes.find((t) => t.id === sampleTheme.id)?.costCoins, 555);
  assert.equal(afterBroadcast.realLifeRewards.some((r) => r.id === 'late_bedtime'), false);
  assert.equal(
    afterBroadcast.realLifeRewards.find((r) => r.id === 'screen_time_30')?.image,
    DEFAULT_REAL_LIFE_REWARD_IMAGES.get('screen_time_30')
  );

  // 4c. Edge case: >= PROFILE_THEMES.length custom themes still restores all default themes
  const manyCustomThemes = Array.from({ length: PROFILE_THEMES.length + 2 }, (_, idx) => ({
    id: `theme_many_${idx}`,
    name: `Many Theme ${idx}`,
    costCoins: 100 + idx
  }));
  store.hydrateFromCloud({
    syncCode: 'TEST-SLIM',
    profileThemes: manyCustomThemes
  });
  assert.equal(
    store.getState().profileThemes.length,
    PROFILE_THEMES.length + manyCustomThemes.length,
    'Default profileThemes must still be restored even when customThemes.length >= PROFILE_THEMES.length'
  );

  // 4d. Backward compatibility: legacy localStorage payload with full catalogs loads cleanly
  const legacyFullPayload = {
    ...JSON.parse(JSON.stringify(store.state)),
    pets: PETS_DATABASE,
    digitalGear: DIGITAL_REWARDS_CATALOG.map((g) => ({ ...g })),
    profileThemes: PROFILE_THEMES.map((t) => ({ ...t })),
    realLifeRewards: DEFAULT_REAL_LIFE_REWARDS.map((r) => ({ ...r }))
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyFullPayload));
  store.init();
  assert.equal(store.getState().pets.length, PETS_DATABASE.length);
  assert.equal(store.getState().digitalGear.length, DIGITAL_REWARDS_CATALOG.length);
  assert.equal(store.getState().profileThemes.length, PROFILE_THEMES.length);
  assert.equal(store.getState().realLifeRewards.length, DEFAULT_REAL_LIFE_REWARDS.length);
  assert.equal(
    store.getState().realLifeRewards[0].image,
    DEFAULT_REAL_LIFE_REWARD_IMAGES.get(DEFAULT_REAL_LIFE_REWARDS[0].id)
  );
  console.log('  ✅ 4. Round-trip durability & backward compatibility verified across init, BroadcastChannel, and hydrateFromCloud');

  // -------------------------------------------------------------------------
  // 5. Cloud write payload (_doPush) omits pets & slims catalogs
  // -------------------------------------------------------------------------
  store.setSyncService(savedSyncService);
  store.state.household.syncCode = 'SLIM-TEST';
  store.state.isHouseholdConfigured = true;
  store.state.isDeviceRevoked = false;

  let pushedPayload = null;
  const origSetDoc = firestoreSync._setDoc;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  firestoreSync._ensureAuthReady = async () => {};
  firestoreSync._setDoc = async (_ref, payload) => {
    pushedPayload = payload;
  };

  await firestoreSync._doPush();
  assert.ok(pushedPayload, '_doPush must produce a payload');
  assert.equal('pets' in pushedPayload, false, 'Firestore write payload must omit top-level pets');
  assert.deepEqual(pushedPayload.digitalGear, [], 'Firestore write payload must slim unmodified digitalGear');
  assert.deepEqual(pushedPayload.profileThemes, [], 'Firestore write payload must slim unmodified profileThemes');
  assert.equal(
    pushedPayload.realLifeRewards.some((r) => Boolean(r.image)),
    false,
    'Firestore write payload must strip default realLifeRewards SVGs'
  );
  assert.ok(REDUNDANT_SNAPSHOT_KEYS.includes('profileThemes'), 'profileThemes must be in REDUNDANT_SNAPSHOT_KEYS');
  assert.ok(REDUNDANT_SNAPSHOT_KEYS.includes('realLifeRewards'), 'realLifeRewards must be in REDUNDANT_SNAPSHOT_KEYS');
  const snapNoDeletes = buildCloudStateSnapshot(store.state, { includeDeletes: false });
  assert.equal('pets' in snapNoDeletes, false);
  assert.equal('profileThemes' in snapNoDeletes, false);
  assert.equal('realLifeRewards' in snapNoDeletes, false);
  assert.equal('digitalGear' in snapNoDeletes, false);
  console.log('  ✅ 5. Firestore _doPush() payload omits pets and slims digitalGear, profileThemes, and realLifeRewards');

  // -------------------------------------------------------------------------
  // 6. Debounced cloud sync & pagehide / visibilitychange(hidden) flush
  // -------------------------------------------------------------------------
  let doPushCount = 0;
  firestoreSync._setDoc = async () => {
    doPushCount += 1;
  };
  if (firestoreSync.debounceTimer) {
    clearTimeout(firestoreSync.debounceTimer);
    firestoreSync.debounceTimer = null;
  }

  // Burst of 5 routine mutations within a single tick
  store.addCoins(5);
  store.addCoins(5);
  store.addCoins(5);
  store.equipProfileTheme(PROFILE_THEMES[0].id);
  store.updateAllPricing({ screen_time_30: 55 }, {}, {});

  assert.equal(doPushCount, 0, 'Routine mutations must NOT bypass debounce to call _doPush() synchronously');
  assert.equal(
    firestoreSync.hasPendingLocalChanges(),
    true,
    'hasPendingLocalChanges() must be true during the 350 ms debounce window'
  );

  // Wait > 350 ms for debounce to fire once
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(doPushCount, 1, `Expected 5 rapid routine mutations to coalesce into 1 _doPush(), got ${doPushCount}`);
  assert.equal(
    firestoreSync.hasPendingLocalChanges(),
    false,
    'hasPendingLocalChanges() must return false once debounced push finishes'
  );

  // Queue another routine mutation and flush immediately via flushPendingPush()
  store.addCoins(10);
  assert.equal(firestoreSync.hasPendingLocalChanges(), true, 'Mutation must queue debounced push');
  assert.equal(doPushCount, 1, 'Queued push has not fired yet');
  const flushed = firestoreSync.flushPendingPush();
  assert.equal(flushed, true, 'flushPendingPush() must report true when flushing queued push');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(doPushCount, 2, 'flushPendingPush() must immediately trigger _doPush()');
  assert.equal(firestoreSync.flushPendingPush(), false, 'flushPendingPush() must be a no-op when nothing is queued');

  // Restore hooks
  firestoreSync._setDoc = origSetDoc;
  firestoreSync._ensureAuthReady = origEnsureAuth;

  // Verify bootstrap (src/main.js or Stage-2 src/services/cloudBootstrap.js) wires both pagehide and visibilitychange (hidden) flush hooks
  const mainSrc = fs.readFileSync(path.resolve('src/main.js'), 'utf8');
  const cloudBootstrapPath = path.resolve('src/services/cloudBootstrap.js');
  const bootstrapSrc = fs.existsSync(cloudBootstrapPath) ? fs.readFileSync(cloudBootstrapPath, 'utf8') : '';
  const lifecycleSrc = `${mainSrc}\n${bootstrapSrc}`;
  assert.ok(
    lifecycleSrc.includes("document.visibilityState === 'hidden'") && lifecycleSrc.includes('firestoreSync.flushPendingPush()'),
    'src/main.js or src/services/cloudBootstrap.js must flush pending pushes on visibilitychange -> hidden'
  );
  assert.ok(
    lifecycleSrc.includes("window.addEventListener('pagehide'"),
    'src/main.js or src/services/cloudBootstrap.js must register a pagehide listener to flush pending pushes'
  );
  console.log('  ✅ 6. Rapid routine mutations coalesce through 350 ms debounce and flush on pagehide/hidden');

  // -------------------------------------------------------------------------
  // 7. Static regression guard: routine saves must not bypass debounce
  // -------------------------------------------------------------------------
  const ALLOWED_IMMEDIATE_FILES = new Set([
    'src/state/store.js',
    'src/components/LandingAuthModal.js',
    'src/services/firebaseAuthService.js',
    'src/services/ledgerStoreBridge.js'
  ]);
  const ALLOWED_STORE_IMMEDIATE_METHODS = new Set([
    'createNewHousehold',
    'joinExistingHousehold',
    'addParentUser',
    'removeParentUser',
    'revokeDevice',
    'removeDevice',
    'resetAllProgress'
  ]);

  function walkSrc(dir, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkSrc(p, out);
      else if (p.endsWith('.js') || p.endsWith('.mjs')) out.push(p);
    }
    return out;
  }

  for (const file of walkSrc('src')) {
    const rel = file.replace(/\\/g, '/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let currentMethod = '';
    for (let i = 0; i < lines.length; i++) {
      if (rel === 'src/state/store.js') {
        const m = lines[i].match(/^  (?:async\s+)?([a-zA-Z0-9_$]+)\s*\([^)]*\)\s*\{/);
        if (m && !['if', 'for', 'while', 'switch', 'catch', 'try', 'else'].includes(m[1])) {
          currentMethod = m[1];
        }
      }
      if (lines[i].includes('saveState(true')) {
        assert.ok(
          ALLOWED_IMMEDIATE_FILES.has(rel),
          `Unexpected immediate saveState(true) in ${rel}:${i + 1} — routine saves must use debounced saveState()`
        );
        if (rel === 'src/state/store.js') {
          assert.ok(
            ALLOWED_STORE_IMMEDIATE_METHODS.has(currentMethod),
            `Unexpected immediate this.saveState(true) in store.${currentMethod}() at line ${i + 1}`
          );
        }
      }
    }
  }
  console.log('  ✅ 7. Static guard confirms only critical boundary operations bypass cloud debounce');

  console.log('\n🎉 All Slim Catalog Serialization & Debounced Persistence checks passed!');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
