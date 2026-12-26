// Pet gear costs what the Shop says, and each exercise pays once a day per kid.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { PET_GEAR_CATALOG, getGearItem } from '../src/data/petGearStudioData.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { DINO_WORKOUTS } from '../src/data/petsData.js';
import { recordWorkoutCompletion, getUnpaidWorkoutShare } from '../src/state/workflows/workoutWorkflow.js';
import { buildCatalog } from '../scripts/ledger/seed_ledger.mjs';

// --- Gear prices ---
store.reconcileCatalogsAndHeroFields();
const shopGear = DIGITAL_REWARDS_CATALOG.filter((g) => g.category === 'Pet Gear');
const shared = Object.values(PET_GEAR_CATALOG).flat().filter((g) => shopGear.some((s) => s.id === g.id));
assert.ok(shared.length >= 3, 'the crown, goggles and tiara are sold in both places');
for (const g of shared) {
  assert.equal(store.getGearPrice(g), shopGear.find((s) => s.id === g.id).costCoins, `${g.name} costs the same in Pets and the Shop`);
}

const crown = getGearItem('masks', 'crown_golden_horn');
assert.equal(store.updateDigitalGearPricing(crown.id, { costCoins: 275 }).ok, true);
assert.equal(store.getGearPrice(crown), 275, 'a price the parent sets shows in Pets too');

const hero = store.state.selectedHero;
hero.coins = 274;
assert.equal(store.buyAndEquipGear('1', 'masks', crown), false, 'not enough for the new price');
hero.coins = 300;
assert.equal(store.buyAndEquipGear('1', 'masks', crown), true);
assert.equal(hero.coins, 25, 'the parent\'s price is charged');

const cowl = getGearItem('masks', 'cowl_hero');
assert.equal(store.getGearPrice(cowl), 50, 'the hero\'s own cowl in the Shop is another item');

const seeded = buildCatalog({ digitalGear: [{ ...shopGear.find((g) => g.id === crown.id), costCoins: 275 }] });
const seedPrice = (id) => seeded.find((c) => c.kind === 'pet_gear' && c.itemId === id).costCoins;
assert.equal(seedPrice(crown.id), 275, 'the server price list follows the parent');
assert.equal(seedPrice('goggles_aviator'), 180);
assert.equal(seedPrice('cowl_hero'), 50);

// --- Exercises ---
store.state.taskCompletionLogs = [];
store.state.movementSessionHistory = [];
const [a, b] = DINO_WORKOUTS.map((w) => w.id);
const finish = (id, coins = 50) => {
  const before = hero.coins;
  recordWorkoutCompletion(store, id, 60, coins, 15, {});
  return hero.coins - before;
};

assert.equal(finish(a), 50, 'the first time pays');
assert.equal(finish(a, 70), 0, 'the same exercise again, even a longer one, pays nothing');
assert.equal(finish(b), 50, 'another exercise still pays');
assert.equal(store.state.movementSessionHistory.length, 3, 'every workout is still logged for parents');
assert.equal(store.state.taskCompletionLogs[1].coinsAwarded, 0, 'the log says the repeat paid nothing');

const size = DINO_WORKOUTS.length;
assert.equal(finish('circuit_full', 50 * size), 50 * (size - 2), 'the circuit pays for the exercises left today');
assert.equal(finish('circuit_full', 50 * size), 0);
assert.equal(finish(DINO_WORKOUTS[5].id), 0, 'the circuit counts for every exercise');

assert.equal(getUnpaidWorkoutShare(store, a, 'another_kid'), 1, 'each kid has their own day');
const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
assert.equal(getUnpaidWorkoutShare(store, a, hero.id, tomorrow), 1, 'it pays again tomorrow');

console.log('✅ Gear costs the Shop price, and each exercise pays once a day');
process.exit(0);

// The server pays every exercise and quick game the app has, up to at least what the app gives.
{
  const { playRewardFor } = await import('../shared/ledger/playRewards.js');
  const { DINO_WORKOUTS } = await import('../src/data/petsData.js');
  const { DURATION_TIERS, getWorkoutRewards } = await import('../src/views/DinoWorkoutView.js');
  for (const { id } of DINO_WORKOUTS) {
    for (const tier of Object.keys(DURATION_TIERS)) {
      const r = getWorkoutRewards('practice', tier, true);
      const most = playRewardFor('dino_workout', id);
      assert.ok(most && most.tokens >= r.coins && most.sparks >= r.sparks && most.petXp >= r.xp, `${id} (${tier}) is paid in full`);
    }
  }
  const { readFileSync } = await import('node:fs');
  const view = readFileSync(new URL('../src/views/DancePartyView.js', import.meta.url), 'utf8');
  const games = [...view.matchAll(/awardDancePartyRewards\([^,]+, '(\w+)'/g)].map((m) => m[1]);
  assert.ok(games.length >= 6);
  for (const g of games) assert.ok(playRewardFor('dance_party', g), `the server knows ${g}`);
  console.log('✅ the server pays every exercise and quick game');

  // Quick games and arcade games share 50 coins a day. After that they pay none, and say so.
  store.state.selectedHero.arcadeCoinsLastDate = '';
  assert.equal(store.getGameCoinsLeft(), 50, 'a new day starts with 50');
  store._takeGameCoins(store.state.selectedHero, 45);
  assert.equal(store._takeGameCoins(store.state.selectedHero, 25), 5, 'the last coins are paid in part');
  const before = store.state.selectedHero.coins;
  assert.equal(store.awardDancePartyRewards(25, 'memory_match'), null);
  assert.equal(store.state.selectedHero.coins, before, 'no coins after 50');
  assert.match(view, /data-game-coins-done/);
  console.log('✅ all games share 50 coins a day');
}
