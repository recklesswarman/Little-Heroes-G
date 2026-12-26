/**
 * scratch/verify_wardrobe_card_sync_isolation.mjs
 *
 * Verifies retirement of flat household wardrobe and hero card mirrors:
 *  1. pushStateToCloud omits all 6 flat keys from candidateTopLevel and stateSnapshot
 *     in both legacy and authoritative modes.
 *  2. Legacy mode emits one-time deleteField() cleanup for retired flat top-level
 *     and stateSnapshot keys, and stops after baseline reflects deletion;
 *     authoritative mode never writes or deletes them on the household doc.
 *  3. Two-device sibling sync in legacy mode preserves both children's equippedPetGear,
 *     equippedPetGearMap, customGearDyesMap, and savedHeroCards even when a stale
 *     device payload carries another sibling's flat keys in top-level or stateSnapshot.
 *  4. Two-device sibling sync in authoritative ledger mode preserves both children's
 *     independent wardrobe, dyes, and saved cards, and profilePatchesFromState never
 *     emits corrupted patches to households/{code}/heroes/{heroId}.
 *  5. One-time legacy migration imports flat wardrobe/card fields (including legacy
 *     equippedGearMap / equippedPetGearSlots) onto an unmigrated hero without losing items.
 *  6. Post-hydration store.state top-level mirrors (including equippedPetGear) match
 *     store.state.selectedHero rather than another sibling's flat cloud payload.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';
import {
  firestoreSync,
  buildCloudStateSnapshot,
  AUTHORITATIVE_FORBIDDEN_KEYS,
  REDUNDANT_SNAPSHOT_KEYS,
  RETIRED_FLAT_WARDROBE_KEYS
} from '../src/services/firestoreSyncService.js';
import { walletService } from '../src/services/walletService.js';
import { profilePatchesFromState } from '../src/services/ledgerShadow.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';

const FLAT_KEYS = [
  'equippedGearMap',
  'equippedPetGear',
  'equippedPetGearSlots',
  'equippedPetGearMap',
  'customGearDyesMap',
  'savedHeroCards'
];

const isDeleteSentinel = (v) => Boolean(v && typeof v === 'object' && (v._methodName === 'deleteField' || v.__op === 'deleteField'));

function applyFirestoreMerge(target, patch) {
  const out = JSON.parse(JSON.stringify(target || {}));
  const mergeInto = (dst, src) => {
    for (const [k, v] of Object.entries(src || {})) {
      if (isDeleteSentinel(v)) {
        delete dst[k];
      } else if (v && typeof v === 'object' && !Array.isArray(v) && !(v._methodName || v.__op)) {
        if (!dst[k] || typeof dst[k] !== 'object' || Array.isArray(dst[k])) dst[k] = {};
        mergeInto(dst[k], v);
      } else {
        dst[k] = JSON.parse(JSON.stringify(v));
      }
    }
  };
  mergeInto(out, patch);
  return out;
}

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🛡️ Retire Flat Household Wardrobe & Card Mirrors Verification');

// Attach ledger bridge once (matches app boot)
attachLedgerBridge(store);

// Silence network/auth calls during offline sync tests
firestoreSync._ensureAuthReady = async () => {};
firestoreSync.currentCode = 'WARDROBE1';

function seedTwoSiblingsState() {
  const leo = {
    id: 'hero_leo',
    name: 'Leo',
    coins: 120,
    points: 50,
    xp: 200,
    level: 2,
    activePetId: '1',
    unlockedPetIds: ['1'],
    hasChosenStarterPet: true,
    hasCompletedOnboarding: true,
    onboardingStage: 'completed',
    equippedPetGear: 'cowl_hero',
    equippedPetGearMap: {
      '1': { masks: 'cowl_hero', head: 'cowl_hero', capes: 'cape_classic', back: 'cape_classic', armor: null, chest: null, boots: null, feet: null }
    },
    customGearDyesMap: {
      '1': { head: '#ff0000', back: '#00ff00', chest: null, feet: null }
    },
    savedHeroCards: [{ id: 'leo_card_1', title: 'Leo Champion' }]
  };
  const maya = {
    id: 'hero_maya',
    name: 'Maya',
    coins: 95,
    points: 40,
    xp: 150,
    level: 2,
    activePetId: '1',
    unlockedPetIds: ['1'],
    hasChosenStarterPet: true,
    hasCompletedOnboarding: true,
    onboardingStage: 'completed',
    equippedPetGear: 'crown_golden_horn',
    equippedPetGearMap: {
      '1': { masks: 'crown_golden_horn', head: 'crown_golden_horn', capes: null, back: null, armor: 'armor_knight', chest: 'armor_knight', boots: null, feet: null }
    },
    customGearDyesMap: {
      '1': { head: '#9333ea', back: null, chest: '#38bdf8', feet: null }
    },
    savedHeroCards: [{ id: 'maya_card_1', title: 'Maya Star' }]
  };

  store.state.household = {
    ...(store.state.household || {}),
    name: 'Test Family',
    syncCode: 'WARDROBE1',
    onboardingStage: 'completed'
  };
  store.state.heroes = [JSON.parse(JSON.stringify(leo)), JSON.parse(JSON.stringify(maya))];
  store.state.selectedHero = JSON.parse(JSON.stringify(maya));
  store.state.equippedGearMap = { '1': 'crown_golden_horn' };
  store.state.equippedPetGearSlots = { '1': { hat: 'Golden Crown', cape: null, aura: null } };
  store.syncActiveHeroMirrorsToState();
  return { leo, maya };
}

await test('1. Constants include all 6 flat wardrobe & card keys in retired, redundant, and authoritative forbidden sets', () => {
  for (const key of FLAT_KEYS) {
    assert.ok(RETIRED_FLAT_WARDROBE_KEYS.includes(key), `RETIRED_FLAT_WARDROBE_KEYS includes ${key}`);
    assert.ok(REDUNDANT_SNAPSHOT_KEYS.includes(key), `REDUNDANT_SNAPSHOT_KEYS includes ${key}`);
    assert.ok(AUTHORITATIVE_FORBIDDEN_KEYS.has(key), `AUTHORITATIVE_FORBIDDEN_KEYS includes ${key}`);
  }
});

await test('2. buildCloudStateSnapshot omits all 6 flat keys in both legacy and authoritative modes', () => {
  seedTwoSiblingsState();

  const legacySnap = buildCloudStateSnapshot(store.state, { includeDeletes: false, authoritative: false });
  const authSnap = buildCloudStateSnapshot(store.state, { includeDeletes: false, authoritative: true });
  const legacySnapWithDeletes = buildCloudStateSnapshot(store.state, { includeDeletes: true, authoritative: false });
  const authSnapWithDeletes = buildCloudStateSnapshot(store.state, { includeDeletes: true, authoritative: true });

  for (const key of FLAT_KEYS) {
    assert.equal(Object.hasOwn(legacySnap, key), false, `legacy snapshot omits ${key}`);
    assert.equal(Object.hasOwn(authSnap, key), false, `authoritative snapshot omits ${key}`);
    assert.equal(isDeleteSentinel(legacySnapWithDeletes[key]), true, `legacy snapshot with deletes emits deleteField() for ${key}`);
    assert.equal(Object.hasOwn(authSnapWithDeletes, key), false, `authoritative snapshot with deletes omits ${key}`);
  }
});

await test('3. pushStateToCloud omits flat keys and emits one-time deleteField() in legacy mode while preserving heroesMap per-hero data', async () => {
  walletService.setLedgerMode('legacy');
  const { leo, maya } = seedTwoSiblingsState();

  let storedDoc = {
    syncCode: 'WARDROBE1',
    householdName: 'Test Family',
    equippedGearMap: { '1': 'old_gear' },
    equippedPetGear: 'old_hat',
    equippedPetGearSlots: { '1': { hat: 'Old Hat' } },
    equippedPetGearMap: { '1': { masks: 'old_mask' } },
    customGearDyesMap: { '1': { head: '#111111' } },
    savedHeroCards: [{ id: 'stale_card' }],
    stateSnapshot: {
      equippedGearMap: { '1': 'old_gear' },
      equippedPetGear: 'old_hat',
      equippedPetGearSlots: { '1': { hat: 'Old Hat' } },
      equippedPetGearMap: { '1': { masks: 'old_mask' } },
      customGearDyesMap: { '1': { head: '#111111' } },
      savedHeroCards: [{ id: 'stale_card' }]
    }
  };

  firestoreSync.resetSyncedBaseline();
  firestoreSync._seedSyncedBaselineFromCloud('WARDROBE1', storedDoc);

  const pushedPayloads = [];
  firestoreSync._setDoc = async (_ref, payload) => {
    pushedPayloads.push(payload);
    storedDoc = applyFirestoreMerge(storedDoc, payload);
  };

  await firestoreSync._doPush();
  assert.equal(pushedPayloads.length, 1, 'first legacy push executed');
  const firstPayload = pushedPayloads[0];

  for (const key of FLAT_KEYS) {
    assert.equal(isDeleteSentinel(firstPayload[key]), true, `first legacy push emits top-level deleteField() for ${key}`);
    assert.equal(isDeleteSentinel(firstPayload.stateSnapshot?.[key]), true, `first legacy push emits stateSnapshot deleteField() for ${key}`);
    assert.equal(Object.hasOwn(storedDoc, key), false, `storedDoc no longer has top-level ${key}`);
    assert.equal(Object.hasOwn(storedDoc.stateSnapshot || {}, key), false, `storedDoc.stateSnapshot no longer has ${key}`);
  }

  // Per-hero records in heroesMap retain each sibling's independent data
  assert.equal(storedDoc.heroesMap.hero_leo.equippedPetGear, leo.equippedPetGear);
  assert.deepEqual(storedDoc.heroesMap.hero_leo.equippedPetGearMap['1'].masks, 'cowl_hero');
  assert.deepEqual(storedDoc.heroesMap.hero_leo.customGearDyesMap['1'].head, '#ff0000');
  assert.deepEqual(storedDoc.heroesMap.hero_leo.savedHeroCards[0].id, 'leo_card_1');

  assert.equal(storedDoc.heroesMap.hero_maya.equippedPetGear, maya.equippedPetGear);
  assert.deepEqual(storedDoc.heroesMap.hero_maya.equippedPetGearMap['1'].masks, 'crown_golden_horn');
  assert.deepEqual(storedDoc.heroesMap.hero_maya.customGearDyesMap['1'].head, '#9333ea');
  assert.deepEqual(storedDoc.heroesMap.hero_maya.savedHeroCards[0].id, 'maya_card_1');

  // Second push after an unrelated change must NOT re-emit deleteField() for already-deleted keys
  store.state.household.name = 'Updated Family';
  await firestoreSync._doPush();
  assert.equal(pushedPayloads.length, 2, 'second legacy push executed');
  const secondPayload = pushedPayloads[1];
  for (const key of FLAT_KEYS) {
    assert.equal(Object.hasOwn(secondPayload, key), false, `second legacy push does not re-emit top-level ${key}`);
    assert.equal(Object.hasOwn(secondPayload.stateSnapshot || {}, key), false, `second legacy push does not re-emit stateSnapshot.${key}`);
  }
});

await test('4. pushStateToCloud in authoritative mode omits all 6 flat keys and never emits deleteField() for them', async () => {
  walletService.setLedgerMode('authoritative');
  seedTwoSiblingsState();

  const existingAuthDoc = {
    syncCode: 'WARDROBE1',
    householdName: 'Test Family',
    ledgerMode: 'authoritative',
    // Simulate stale pre-migration flat keys still sitting on the doc
    equippedPetGearMap: { '1': { masks: 'stale_mask' } },
    savedHeroCards: [{ id: 'stale_card' }],
    stateSnapshot: {
      equippedPetGearMap: { '1': { masks: 'stale_mask' } },
      customGearDyesMap: { '1': { head: '#222222' } },
      savedHeroCards: [{ id: 'stale_card' }]
    }
  };

  firestoreSync.resetSyncedBaseline();
  firestoreSync._seedSyncedBaselineFromCloud('WARDROBE1', existingAuthDoc);

  const pushedPayloads = [];
  firestoreSync._setDoc = async (_ref, payload) => {
    pushedPayloads.push(payload);
  };

  store.state.household.name = 'Authoritative Family';
  await firestoreSync._doPush();
  assert.equal(pushedPayloads.length, 1, 'authoritative push executed');
  const payload = pushedPayloads[0];

  for (const key of FLAT_KEYS) {
    assert.equal(Object.hasOwn(payload, key), false, `authoritative push must not touch top-level ${key}`);
    assert.equal(Object.hasOwn(payload.stateSnapshot || {}, key), false, `authoritative push must not touch stateSnapshot.${key}`);
  }
});

await test('5. Two-device sibling sync in legacy mode preserves both siblings even with stale flat cloudData & stateSnapshot', () => {
  walletService.setLedgerMode('legacy');
  const { leo, maya } = seedTwoSiblingsState();
  // Tablet B is signed in with Maya selected
  assert.equal(store.state.selectedHero.id, 'hero_maya');

  // Incoming cloud snapshot from an older Tablet A running Leo:
  // heroesMap has both Leo & Maya, while flat top-level + stateSnapshot carry Leo's data
  const incomingCloud = {
    syncCode: 'WARDROBE1',
    householdName: 'Test Family',
    equippedGearMap: { '1': 'cowl_hero' },
    equippedPetGear: 'cowl_hero',
    equippedPetGearSlots: { '1': { hat: 'Hero Cowl' } },
    equippedPetGearMap: leo.equippedPetGearMap,
    customGearDyesMap: leo.customGearDyesMap,
    savedHeroCards: leo.savedHeroCards,
    stateSnapshot: {
      equippedGearMap: { '1': 'cowl_hero' },
      equippedPetGear: 'cowl_hero',
      equippedPetGearSlots: { '1': { hat: 'Hero Cowl' } },
      equippedPetGearMap: leo.equippedPetGearMap,
      customGearDyesMap: leo.customGearDyesMap,
      savedHeroCards: leo.savedHeroCards
    },
    heroesMap: {
      hero_leo: JSON.parse(JSON.stringify(leo)),
      hero_maya: JSON.parse(JSON.stringify(maya))
    }
  };

  store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });
  store.hydrateFromCloud(incomingCloud);

  // Maya's selectedHero and top-level mirrors must remain Maya's, never Leo's
  assert.equal(store.state.selectedHero.id, 'hero_maya');
  assert.equal(store.state.selectedHero.equippedPetGear, 'crown_golden_horn');
  assert.equal(store.state.selectedHero.equippedPetGearMap['1'].masks, 'crown_golden_horn');
  assert.equal(store.state.selectedHero.customGearDyesMap['1'].head, '#9333ea');
  assert.equal(store.state.selectedHero.savedHeroCards[0].id, 'maya_card_1');

  assert.equal(store.state.equippedPetGear, 'crown_golden_horn', 'top-level equippedPetGear matches selectedHero');
  assert.equal(store.state.equippedPetGearMap['1'].masks, 'crown_golden_horn', 'top-level equippedPetGearMap matches selectedHero');
  assert.equal(store.state.customGearDyesMap['1'].head, '#9333ea', 'top-level customGearDyesMap matches selectedHero');
  assert.equal(store.state.savedHeroCards[0].id, 'maya_card_1', 'top-level savedHeroCards matches selectedHero');

  // Flushing syncSelectedHeroWithHeroes and switching to Leo preserves both siblings
  store.syncSelectedHeroWithHeroes();
  const storedLeo = store.state.heroes.find((h) => h.id === 'hero_leo');
  const storedMaya = store.state.heroes.find((h) => h.id === 'hero_maya');
  assert.equal(storedLeo.equippedPetGearMap['1'].masks, 'cowl_hero');
  assert.equal(storedLeo.savedHeroCards[0].id, 'leo_card_1');
  assert.equal(storedMaya.equippedPetGearMap['1'].masks, 'crown_golden_horn');
  assert.equal(storedMaya.savedHeroCards[0].id, 'maya_card_1');
});

await test('6. Two-device sibling sync in authoritative ledger mode protects hero profiles and profilePatchesFromState', () => {
  walletService.setLedgerMode('authoritative');
  const { leo, maya } = seedTwoSiblingsState();

  // Stub walletService.getHeroProfile to return authoritative server docs from households/{code}/heroes/{heroId}
  const origGetHeroProfile = walletService.getHeroProfile.bind(walletService);
  const authoritativeProfiles = {
    hero_leo: JSON.parse(JSON.stringify(leo)),
    hero_maya: JSON.parse(JSON.stringify(maya))
  };
  walletService.getHeroProfile = (id) => authoritativeProfiles[id] || null;

  try {
    // Incoming household doc carries stale flat Leo fields AND stale frozen heroesMap from before Maya's edits
    const staleHouseholdDoc = {
      syncCode: 'WARDROBE1',
      householdName: 'Test Family',
      ledgerMode: 'authoritative',
      equippedPetGear: 'cowl_hero',
      equippedPetGearMap: leo.equippedPetGearMap,
      customGearDyesMap: leo.customGearDyesMap,
      savedHeroCards: leo.savedHeroCards,
      stateSnapshot: {
        equippedPetGear: 'cowl_hero',
        equippedPetGearMap: leo.equippedPetGearMap,
        customGearDyesMap: leo.customGearDyesMap,
        savedHeroCards: leo.savedHeroCards
      },
      heroesMap: {
        hero_leo: JSON.parse(JSON.stringify(leo)),
        hero_maya: {
          ...JSON.parse(JSON.stringify(maya)),
          equippedPetGear: 'frozen_old_hat',
          equippedPetGearMap: { '1': { masks: 'frozen_old_hat' } },
          customGearDyesMap: { '1': { head: '#000000' } },
          savedHeroCards: []
        }
      }
    };

    store.hydrateFromCloud(staleHouseholdDoc);

    // Authoritative Maya profile must remain intact on selectedHero, heroes[], and top-level mirrors
    assert.equal(store.state.selectedHero.id, 'hero_maya');
    assert.equal(store.state.selectedHero.equippedPetGear, 'crown_golden_horn');
    assert.equal(store.state.selectedHero.equippedPetGearMap['1'].masks, 'crown_golden_horn');
    assert.equal(store.state.selectedHero.customGearDyesMap['1'].head, '#9333ea');
    assert.equal(store.state.selectedHero.savedHeroCards[0].id, 'maya_card_1');
    assert.equal(store.state.equippedPetGear, 'crown_golden_horn');
    assert.equal(store.state.equippedPetGearMap['1'].masks, 'crown_golden_horn');
    assert.equal(store.state.customGearDyesMap['1'].head, '#9333ea');
    assert.equal(store.state.savedHeroCards[0].id, 'maya_card_1');

    // profilePatchesFromState must NOT emit corrupted wardrobe/card patches for Maya or Leo
    store.syncSelectedHeroWithHeroes();
    const patches = profilePatchesFromState(store);
    for (const heroId of ['hero_leo', 'hero_maya']) {
      const p = patches[heroId] || {};
      assert.equal('equippedPetGear' in p, false, `${heroId} must not emit spurious equippedPetGear patch`);
      assert.equal('equippedPetGearMap' in p, false, `${heroId} must not emit spurious equippedPetGearMap patch`);
      assert.equal('customGearDyesMap' in p, false, `${heroId} must not emit spurious customGearDyesMap patch`);
      assert.equal('savedHeroCards' in p, false, `${heroId} must not emit spurious savedHeroCards patch`);
    }
  } finally {
    walletService.getHeroProfile = origGetHeroProfile;
  }
});

await test('7. Legacy single-hero household with only flat wardrobe and card fields migrates cleanly on first hydration', () => {
  walletService.setLedgerMode('legacy');

  // Start with a fresh unmigrated single hero
  const unmigratedHero = {
    id: 'hero_legacy_only',
    name: 'Sam',
    coins: 30,
    points: 10,
    xp: 50,
    level: 1,
    activePetId: '1',
    unlockedPetIds: ['1'],
    hasChosenStarterPet: true,
    hasCompletedOnboarding: true,
    onboardingStage: 'completed',
    equippedPetGear: null,
    equippedPetGearMap: {},
    customGearDyesMap: {},
    savedHeroCards: []
  };
  store.state.heroes = [JSON.parse(JSON.stringify(unmigratedHero))];
  store.state.selectedHero = JSON.parse(JSON.stringify(unmigratedHero));
  store.syncActiveHeroMirrorsToState();

  let repairPushCalled = false;
  store.setSyncService({
    pushStateToCloud: () => { repairPushCalled = true; },
    broadcastState: () => {}
  });

  // Pre-migration cloud doc: hero in heroesMap lacks per-hero wardrobe/card keys; data lives only on flat keys
  const legacyCloudDoc = {
    syncCode: 'WARDROBE1',
    householdName: 'Legacy Family',
    equippedPetGear: 'cowl_hero',
    equippedPetGearMap: {
      '1': { masks: 'cowl_hero', head: 'cowl_hero', capes: null, back: null, armor: null, chest: null, boots: null, feet: null }
    },
    customGearDyesMap: {
      '1': { head: '#f59e0b', back: null, chest: null, feet: null }
    },
    savedHeroCards: [{ id: 'legacy_card_1', title: 'Sam Classic' }],
    heroesMap: {
      hero_legacy_only: {
        id: 'hero_legacy_only',
        name: 'Sam',
        coins: 30,
        points: 10,
        xp: 50,
        level: 1,
        activePetId: '1',
        unlockedPetIds: ['1']
      }
    }
  };

  store.hydrateFromCloud(legacyCloudDoc);

  assert.equal(store.state.selectedHero.equippedPetGear, 'cowl_hero', 'migrated equippedPetGear onto selectedHero');
  assert.equal(store.state.selectedHero.equippedPetGearMap['1'].masks, 'cowl_hero', 'migrated equippedPetGearMap onto selectedHero');
  assert.equal(store.state.selectedHero.customGearDyesMap['1'].head, '#f59e0b', 'migrated customGearDyesMap onto selectedHero');
  assert.equal(store.state.selectedHero.savedHeroCards[0].id, 'legacy_card_1', 'migrated savedHeroCards onto selectedHero');

  // Matching heroes[] entry and top-level mirrors are updated too
  const storedSam = store.state.heroes.find((h) => h.id === 'hero_legacy_only');
  assert.equal(storedSam.equippedPetGearMap['1'].masks, 'cowl_hero', 'migrated equippedPetGearMap onto heroes[]');
  assert.equal(storedSam.savedHeroCards[0].id, 'legacy_card_1', 'migrated savedHeroCards onto heroes[]');
  assert.equal(store.state.equippedPetGear, 'cowl_hero', 'top-level equippedPetGear derived from selectedHero');
  assert.equal(store.state.equippedPetGearMap['1'].masks, 'cowl_hero', 'top-level equippedPetGearMap derived from selectedHero');
  assert.equal(store.state.customGearDyesMap['1'].head, '#f59e0b', 'top-level customGearDyesMap derived from selectedHero');
  assert.equal(store.state.savedHeroCards[0].id, 'legacy_card_1', 'top-level savedHeroCards derived from selectedHero');
  assert.equal(repairPushCalled, true, 'one-time legacy migration triggers repair push to persist per-hero data and clear flat keys');
});

await test('8. firestore.rules blocks all 6 flat wardrobe & card keys in authoritative mode for both top-level and stateSnapshot', () => {
  const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const snapFnMatch = rulesText.match(/function stateSnapshotLedgerFieldsChanged\(\)\s*\{([\s\S]*?)\n\s*\}/);
  const authFnMatch = rulesText.match(/function isAllowedAuthoritativeHouseholdUpdate\(\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(snapFnMatch, 'stateSnapshotLedgerFieldsChanged() must exist in firestore.rules');
  assert.ok(authFnMatch, 'isAllowedAuthoritativeHouseholdUpdate() must exist in firestore.rules');

  const snapFnBody = snapFnMatch[1];
  const authFnBody = authFnMatch[1];
  for (const key of FLAT_KEYS) {
    const matchesInSnap = snapFnBody.match(new RegExp(`'${key}'`, 'g')) || [];
    assert.ok(matchesInSnap.length >= 2, `stateSnapshotLedgerFieldsChanged must block '${key}' in both create-map and diff branches`);
    assert.ok(authFnBody.includes(`'${key}'`), `isAllowedAuthoritativeHouseholdUpdate must block top-level '${key}'`);
  }
});

// Restore legacy mode before exiting
walletService.setLedgerMode('legacy');

if (failures > 0) {
  console.error(`\n❌ ${failures} wardrobe/card sync isolation test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All wardrobe & card sync isolation checks passed.');
process.exit(0);
