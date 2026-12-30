// Regression test: deep-cloning per-hero petSanctuary state and unifying
// Hero Shop snack feeding and Dino Workout joy boosts into per-hero sanctuary
// state without aliasing nested maps/eggs across siblings or global state.
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { feedPetConsumableSnack, snackGives } from '../src/state/workflows/shopWorkflow.js';
import { recordWorkoutCompletion } from '../src/state/workflows/workoutWorkflow.js';

store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${name} ${detail}`);
    failed++;
  }
}

console.log('\n🧪 --- Verifying Sanctuary Deep-Clone Isolation & Per-Hero Care Mutations --- 🧪');

const PET_ID = '2';

// 1. Setup Hero A and Hero B sharing the same pet ID
const heroAId = store.state.selectedHero.id;
store.state.selectedHero.activePetId = PET_ID;
store.state.selectedHero.unlockedPetIds = [PET_ID];
delete store.state.selectedHero.petSanctuary;
if (Array.isArray(store.state.heroes)) {
  const heroAEntry = store.state.heroes.find((h) => h.id === heroAId);
  if (heroAEntry) delete heroAEntry.petSanctuary;
}

const globalSanctSnapshotBefore = JSON.parse(JSON.stringify(store.state.petSanctuary));

// Initialize Hero A sanctuary from global template
const sanctA = store.getPetSanctuaryState();
check(
  'Hero A sanctuary nested maps are not aliased to global store.state.petSanctuary',
  sanctA !== store.state.petSanctuary
    && sanctA.petBondMap !== store.state.petSanctuary.petBondMap
    && sanctA.petBondMap[PET_ID] !== store.state.petSanctuary.petBondMap[PET_ID]
    && sanctA.petNeedsMap !== store.state.petSanctuary.petNeedsMap
    && sanctA.petNeedsMap[PET_ID] !== store.state.petSanctuary.petNeedsMap[PET_ID]
    && sanctA.unhatchedEggs !== store.state.petSanctuary.unhatchedEggs
);

// Mutate Hero A bond XP, needs, decay timestamp, eggs, and transient UI
sanctA.petBondMap[PET_ID].level = 8;
sanctA.petBondMap[PET_ID].xp = 420;
sanctA.petNeedsMap[PET_ID].hunger = 41;
sanctA.petNeedsMap[PET_ID].joy = 42;
sanctA.needsLastTendedAt[PET_ID] = 1700000000000;
sanctA.unhatchedEggs.push({ id: 'egg_a_1', petId: 'ai_pet_a', petName: 'Ember', tapsRemaining: 3 });
sanctA.activeDrawer = 'feed';
sanctA.hatchingEggModal = { eggId: 'egg_a_1' };
sanctA.activeBathLather = 75;
sanctA.activePicnicSnack = { id: 'berry_bowl', name: 'Berry Bowl' };

store.syncSelectedHeroWithHeroes();
const heroAInArrayAfterSync = store.state.heroes.find((h) => h.id === heroAId);
check(
  'syncSelectedHeroWithHeroes() deep-clones nested sanctuary maps and eggs',
  heroAInArrayAfterSync?.petSanctuary !== store.state.selectedHero.petSanctuary
    && heroAInArrayAfterSync?.petSanctuary?.petBondMap !== sanctA.petBondMap
    && heroAInArrayAfterSync?.petSanctuary?.petBondMap?.[PET_ID] !== sanctA.petBondMap[PET_ID]
    && heroAInArrayAfterSync?.petSanctuary?.petNeedsMap !== sanctA.petNeedsMap
    && heroAInArrayAfterSync?.petSanctuary?.petNeedsMap?.[PET_ID] !== sanctA.petNeedsMap[PET_ID]
    && heroAInArrayAfterSync?.petSanctuary?.needsLastTendedAt !== sanctA.needsLastTendedAt
    && heroAInArrayAfterSync?.petSanctuary?.unhatchedEggs !== sanctA.unhatchedEggs
    && heroAInArrayAfterSync?.petSanctuary?.unhatchedEggs?.[0] !== sanctA.unhatchedEggs[0]
);

check(
  'Mutating Hero A sanctuary never mutates global store.state.petSanctuary',
  JSON.stringify(store.state.petSanctuary) === JSON.stringify(globalSanctSnapshotBefore)
);

// Add Hero B and switch to Hero B
const heroB = store.addHero({ name: 'Sibling B' });
store.state.selectedHero.activePetId = PET_ID;
store.state.selectedHero.unlockedPetIds = [PET_ID];
const sanctB = store.getPetSanctuaryState();

check(
  'Hero B starts with independent petBondMap, petNeedsMap, and unhatchedEggs',
  sanctB.petBondMap[PET_ID].level === globalSanctSnapshotBefore.petBondMap[PET_ID].level
    && sanctB.petNeedsMap[PET_ID].hunger === globalSanctSnapshotBefore.petNeedsMap[PET_ID].hunger
    && sanctB.unhatchedEggs.length === 0,
  `(B bond=${sanctB.petBondMap[PET_ID].level}, hunger=${sanctB.petNeedsMap[PET_ID].hunger}, eggs=${sanctB.unhatchedEggs.length})`
);
check(
  'Hero B does not inherit Hero A transient UI fields',
  sanctB.activeDrawer === null
    && sanctB.hatchingEggModal === null
    && sanctB.activeBathLather === 0
    && sanctB.activePicnicSnack === null
);

// Mutate Hero B sanctuary
sanctB.petBondMap[PET_ID].level = 2;
sanctB.petBondMap[PET_ID].xp = 15;
sanctB.petNeedsMap[PET_ID].hunger = 50;
sanctB.petNeedsMap[PET_ID].joy = 55;
sanctB.petNeedsMap[PET_ID].energy = 60;
sanctB.unhatchedEggs.push({ id: 'egg_b_1', petId: 'ai_pet_b', petName: 'Splash', tapsRemaining: 2 });

// Switch back to Hero A and verify isolation + transient UI reset + no reference aliasing
store.switchHero(heroAId);
const sanctAAfterSwitch = store.getPetSanctuaryState();
const heroAInArray = store.state.heroes.find((h) => h.id === heroAId);
const heroBInArray = store.state.heroes.find((h) => h.id === heroB.id);

check(
  'switchHero() preserves Hero A bond, needs, timestamp, and eggs untouched by Hero B',
  sanctAAfterSwitch.petBondMap[PET_ID].level === 8
    && sanctAAfterSwitch.petBondMap[PET_ID].xp === 420
    && sanctAAfterSwitch.petNeedsMap[PET_ID].hunger === 41
    && sanctAAfterSwitch.petNeedsMap[PET_ID].joy === 42
    && sanctAAfterSwitch.needsLastTendedAt[PET_ID] === 1700000000000
    && sanctAAfterSwitch.unhatchedEggs.length === 1
    && sanctAAfterSwitch.unhatchedEggs[0].id === 'egg_a_1'
);
check(
  'switchHero() resets transient UI fields so open drawers/modals do not linger across switches',
  sanctAAfterSwitch.activeDrawer === null
    && sanctAAfterSwitch.hatchingEggModal === null
    && sanctAAfterSwitch.activeBathLather === 0
    && sanctAAfterSwitch.activePicnicSnack === null
);
check(
  'switchHero() deep-clones sanctuary so selectedHero and heroes[] never share nested references',
  sanctAAfterSwitch !== heroAInArray.petSanctuary
    && sanctAAfterSwitch.petBondMap !== heroAInArray.petSanctuary.petBondMap
    && sanctAAfterSwitch.petBondMap[PET_ID] !== heroAInArray.petSanctuary.petBondMap[PET_ID]
    && sanctAAfterSwitch.petNeedsMap !== heroAInArray.petSanctuary.petNeedsMap
    && sanctAAfterSwitch.petNeedsMap[PET_ID] !== heroAInArray.petSanctuary.petNeedsMap[PET_ID]
    && sanctAAfterSwitch.needsLastTendedAt !== heroAInArray.petSanctuary.needsLastTendedAt
    && sanctAAfterSwitch.unhatchedEggs !== heroAInArray.petSanctuary.unhatchedEggs
    && sanctAAfterSwitch.unhatchedEggs[0] !== heroAInArray.petSanctuary.unhatchedEggs[0]
);
check(
  'Hero B entry in heroes[] retains its own isolated sanctuary state',
  heroBInArray.petSanctuary.petBondMap[PET_ID].level === 2
    && heroBInArray.petSanctuary.unhatchedEggs.length === 1
    && heroBInArray.petSanctuary.unhatchedEggs[0].id === 'egg_b_1'
);

// 2. feedPetConsumableSnack() updates only active hero's petNeedsMap[pId] + needsLastTendedAt[pId]
console.log('\n--- 2. Hero Shop snack feeding updates active hero sanctuary & decay timer ---');
const sanctForSnack = store.getPetSanctuaryState();
sanctForSnack.petNeedsMap[PET_ID] = { hunger: 40, hygiene: 80, joy: 50, energy: 60 };
sanctForSnack.needsLastTendedAt[PET_ID] = Date.now() - (12 * 60 * 60 * 1000); // 12h ago
store.state.selectedHero.consumables = [{ id: 'test_snack_apple', servingsRemaining: 2 }];
const globalBeforeSnack = JSON.parse(JSON.stringify(store.state.petSanctuary));
const heroBNeedsBeforeSnack = JSON.parse(JSON.stringify(heroBInArray.petSanctuary.petNeedsMap[PET_ID]));

const snackRes = feedPetConsumableSnack(store, 'test_snack_apple');
const decayedAfterSnack = store.getPetNeedsWithDecay(PET_ID);
const sanctAfterSnack = store.getPetSanctuaryState();
check('feedPetConsumableSnack() succeeds', snackRes.success === true);
check(
  'feedPetConsumableSnack() increases active hero sanctuary hunger (+35), joy (+20), energy (+15)',
  sanctAfterSnack.petNeedsMap[PET_ID].hunger === 75
    && sanctAfterSnack.petNeedsMap[PET_ID].joy === 70
    && sanctAfterSnack.petNeedsMap[PET_ID].energy === 75,
  `(got ${JSON.stringify(sanctAfterSnack.petNeedsMap[PET_ID])})`
);
check(
  'feedPetConsumableSnack() resets needsLastTendedAt so getPetNeedsWithDecay() returns updated values immediately',
  (Date.now() - sanctAfterSnack.needsLastTendedAt[PET_ID]) < 2000
    && decayedAfterSnack.hunger === 75
    && decayedAfterSnack.joy === 70
    && decayedAfterSnack.energy === 75,
  `(decayed=${JSON.stringify(decayedAfterSnack)})`
);
check(
  'feedPetConsumableSnack() leaves global store.state.petSanctuary and Hero B untouched',
  JSON.stringify(store.state.petSanctuary) === JSON.stringify(globalBeforeSnack)
    && JSON.stringify(store.state.heroes.find((h) => h.id === heroB.id).petSanctuary.petNeedsMap[PET_ID])
      === JSON.stringify(heroBNeedsBeforeSnack)
);

// The bonus on a snack's card comes on top of what every snack gives.
const gives = (type, percent) => JSON.stringify(snackGives({ statBonusType: type, statBonusPercent: percent }));
check('A plain snack gives the same as ever', JSON.stringify(snackGives(undefined)) === JSON.stringify({ hunger: 35, hygiene: 0, joy: 20, energy: 15 }));
check('A joy snack gives its joy on top', gives('joy_boost', 30) === JSON.stringify({ hunger: 35, hygiene: 0, joy: 50, energy: 15 }));
check('An energy snack gives its energy on top', gives('energy_boost', '50') === JSON.stringify({ hunger: 35, hygiene: 0, joy: 20, energy: 65 }));
check('A tummy snack fills more', gives('hunger_boost', 25) === JSON.stringify({ hunger: 60, hygiene: 0, joy: 20, energy: 15 }));
check('A cleaning snack cleans', gives('hygiene_boost', 45) === JSON.stringify({ hunger: 35, hygiene: 45, joy: 20, energy: 15 }));
check('A broken number adds nothing', gives('joy_boost', 'lots') === gives('', 0) && gives('joy_boost', -5) === gives('', 0));
sanctAfterSnack.petNeedsMap[PET_ID] = { hunger: 40, hygiene: 80, joy: 30, energy: 60 };
store.state.selectedHero.consumables = [{ id: 'seed26_snacks_banana', servingsRemaining: 1 }];
feedPetConsumableSnack(store, 'seed26_snacks_banana');
check(
  'The Banana Bunch really gives its +30 joy',
  store.getPetSanctuaryState().petNeedsMap[PET_ID].joy === 80 && store.getPetSanctuaryState().petNeedsMap[PET_ID].hygiene === 80,
  `(got ${JSON.stringify(store.getPetSanctuaryState().petNeedsMap[PET_ID])})`
);

// 3. boostPetJoy() and recordWorkoutCompletion() update active hero sanctuary & decay timer
console.log('\n--- 3. Dino Workout boostPetJoy() updates active hero sanctuary & decay timer ---');
sanctAfterSnack.petNeedsMap[PET_ID] = { hunger: 70, hygiene: 80, joy: 45, energy: 80 };
sanctAfterSnack.needsLastTendedAt[PET_ID] = Date.now() - (16 * 60 * 60 * 1000); // 16h ago
const decayedBeforeWorkout = store.getPetNeedsWithDecay(PET_ID);
check(
  'Sanity: joy is decayed below 45 before workout',
  decayedBeforeWorkout.joy < 45,
  `(got ${decayedBeforeWorkout.joy})`
);

recordWorkoutCompletion(store, 'dino_stomp', 25, 25, 10, { durationSeconds: 60 });
const decayedAfterWorkout = store.getPetNeedsWithDecay(PET_ID);
const sanctAfterWorkout = store.getPetSanctuaryState();
check(
  'recordWorkoutCompletion() -> boostPetJoy() sets active hero petSanctuary joy to 100 and resets decay timer',
  sanctAfterWorkout.petNeedsMap[PET_ID].joy === 100
    && (Date.now() - sanctAfterWorkout.needsLastTendedAt[PET_ID]) < 2000
    && decayedAfterWorkout.joy === 100,
  `(raw=${JSON.stringify(sanctAfterWorkout.petNeedsMap[PET_ID])}, decayed=${JSON.stringify(decayedAfterWorkout)})`
);
check(
  'boostPetJoy() does not write to legacy hero.petNeedsMap or mutate Hero B',
  store.state.selectedHero.petNeedsMap === undefined
    && store.state.heroes.find((h) => h.id === heroB.id).petSanctuary.petNeedsMap[PET_ID].joy === heroBNeedsBeforeSnack.joy
);

// 4. Legacy top-level cloudData.petSanctuary hydration seeds heroes without aliasing
console.log('\n--- 4. Legacy cloudData.petSanctuary hydration seeds without aliasing ---');
const legacyCloudSnapshot = {
  heroes: [
    { id: 'legacy_hero_1', name: 'Kid One', activePetId: PET_ID, unlockedPetIds: [PET_ID] },
    { id: 'legacy_hero_2', name: 'Kid Two', activePetId: PET_ID, unlockedPetIds: [PET_ID] }
  ],
  petSanctuary: {
    petBondMap: {
      [PET_ID]: { level: 6, xp: 310, pearlyGleamUntil: 0 }
    },
    petNeedsMap: {
      [PET_ID]: { hunger: 62, hygiene: 77, joy: 68, energy: 74 }
    },
    needsLastTendedAt: {
      [PET_ID]: 1710000000000
    },
    unhatchedEggs: [
      { id: 'legacy_egg_1', petId: 'legacy_pet', petName: 'Comet', tapsRemaining: 3 }
    ],
    activeDrawer: 'feed'
  }
};

store.state.heroes = [];
store.state.selectedHero = { id: 'legacy_hero_1', name: 'Kid One', activePetId: PET_ID, unlockedPetIds: [PET_ID] };
store.hydrateFromCloud(legacyCloudSnapshot);

// First hero migrates from legacy global template
const legacySanct1 = store.getPetSanctuaryState();
check(
  'Legacy hero 1 inherits legacy cloudData.petSanctuary values with transient UI reset',
  legacySanct1.petBondMap[PET_ID].level === 6
    && legacySanct1.petNeedsMap[PET_ID].hunger === 62
    && legacySanct1.needsLastTendedAt[PET_ID] === 1710000000000
    && legacySanct1.unhatchedEggs.length === 1
    && legacySanct1.unhatchedEggs[0].id === 'legacy_egg_1'
    && legacySanct1.activeDrawer === null
);

// Mutate legacy hero 1's sanctuary
legacySanct1.petBondMap[PET_ID].level = 9;
legacySanct1.petNeedsMap[PET_ID].hunger = 99;
legacySanct1.unhatchedEggs[0].tapsRemaining = 1;

// Switch to legacy hero 2 and ensure it gets an unmutated deep clone of the legacy template
store.switchHero('legacy_hero_2');
const legacySanct2 = store.getPetSanctuaryState();
check(
  'Legacy hero 2 receives original legacy values unaffected by legacy hero 1 mutations',
  legacySanct2.petBondMap[PET_ID].level === 6
    && legacySanct2.petNeedsMap[PET_ID].hunger === 62
    && legacySanct2.unhatchedEggs[0].tapsRemaining === 3
    && store.state.petSanctuary.petBondMap[PET_ID].level === 6
    && store.state.petSanctuary.petNeedsMap[PET_ID].hunger === 62
    && store.state.petSanctuary.unhatchedEggs[0].tapsRemaining === 3
);

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
