// The new Shop items (#1034): complete entries, their own picture, what they do, and that hero gear counts for XP only.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TOY_FURNITURE, TOY_ITEMS } from '../src/data/toyItems.js';
import { DIGITAL_REWARDS_CATALOG, getAllRewardsByCategory } from '../src/data/digitalRewardsCatalog.js';
import { getToyGear } from '../src/data/petGearStudioData.js';
import { BATTLE_TUNES } from '../src/data/battleTunes.js';
import { getFurnitureItem } from '../src/data/heroHQData.js';
import { gearBonusLabel } from '../src/data/gearBonus.js';
import { getShopCollection } from '../src/data/collectibles.js';
import { renderHeroHQView } from '../src/views/HeroHQView.js';
import { store } from '../src/state/store.js';
import { getActiveCombatWeapon } from '../src/views/BattleView.js';
import { buyDigitalGear, playWithPetToy } from '../src/state/workflows/shopWorkflow.js';

store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });

const ids = new Set();
const pictures = new Set();
const others = DIGITAL_REWARDS_CATALOG.filter((i) => !TOY_ITEMS.includes(i));
for (const item of TOY_ITEMS) {
  assert.match(item.id, /^toy3d_[a-z_]+$/);
  assert.ok(!ids.has(item.id) && !pictures.has(item.image), `${item.id} and its picture are there once`);
  ids.add(item.id);
  pictures.add(item.image);
  assert.ok(item.name && item.desc && item.price > 0 && item.price === item.costCoins, `${item.id} is complete`);
  assert.ok(!others.some((i) => (i.title || i.name) === item.title), `${item.title} is a new name: the profile saves what is worn by its title`);
  assert.ok(!/pink|purple|magenta|violet/i.test(`${item.name} ${item.desc}`), `${item.id} follows the palette rule`);
  const file = fs.readFileSync(new URL(`../public${item.image}`, import.meta.url));
  assert.equal(file.toString('latin1', 8, 12), 'WEBP', `${item.id} has a picture`);
  assert.ok(file.length < 60_000, `${item.id} has a small picture`);
  assert.equal(DIGITAL_REWARDS_CATALOG.filter((i) => i.id === item.id).length, 1);
}
console.log('  ✅ PASS: every new item is complete and has its own picture');

const heroGear = TOY_ITEMS.filter((i) => i.statBonusType === 'hero_xp');
assert.ok(heroGear.length > 0);
const approved = { common: [120, 5], rare: [200, 8], epic: [300, 10], legendary: [400, 12] };
for (const item of heroGear) {
  assert.deepEqual([item.costCoins, item.statBonusPercent], approved[item.rarity], `${item.id} has the approved price and XP`);
  assert.equal(item.statBonusLabel, gearBonusLabel(item));
  assert.ok(getAllRewardsByCategory('avatar_gear').includes(item));
}
assert.ok(others.every((i) => i.statBonusType !== 'hero_xp'), 'older hero gear gives no XP');
console.log('  ✅ PASS: hero gear has the approved prices and XP');

const weapons = TOY_ITEMS.filter((i) => i.category === 'Weapons');
const approvedWeapons = { common: [120, 10], rare: [220, 15], epic: [340, 20], legendary: [460, 25] };
assert.ok(weapons.length > 0);
for (const item of weapons) {
  assert.deepEqual([item.costCoins, item.statBonusPercent, item.statBonusType], [...approvedWeapons[item.rarity], 'damage_boost'],
    `${item.id} has the approved price and strength`);
}
console.log('  ✅ PASS: weapons have the approved prices and strength');

const byCategory = (category) => TOY_ITEMS.filter((i) => i.category === category);
const approvedPetGear = { common: [180, 5], rare: [220, 10], epic: [300, 15], legendary: [380, 20] };
for (const item of byCategory('Pet Gear')) {
  assert.deepEqual([item.costCoins, item.statBonusPercent], approvedPetGear[item.rarity], `${item.id} has the approved price and bonus`);
  assert.ok(['coin_boost', 'xp_boost'].includes(item.statBonusType));
  assert.equal(item.statBonusLabel, gearBonusLabel(item));
}
const approvedAccessories = { common: [90, 1], rare: [160, 1], epic: [260, 2], legendary: [360, 3] };
for (const item of byCategory('Accessories')) {
  assert.deepEqual([item.costCoins, item.shieldDurationBonusSec], approvedAccessories[item.rarity], `${item.id} has the approved price and seconds`);
}
assert.deepEqual([byCategory('Pet Gear').length, byCategory('Accessories').length], [10, 10]);
console.log('  ✅ PASS: pet gear and accessories have the approved prices and bonuses');

const approvedSnacks = { common: [25, 25], rare: [30, 30], epic: [40, 35], legendary: [50, 40] };
for (const item of byCategory('Snacks')) {
  assert.deepEqual([item.costCoins, item.statBonusPercent, item.maxServings], [...approvedSnacks[item.rarity], 3], `${item.id} has the approved price, bonus and bites`);
}
assert.equal(byCategory('Snacks').length, 10);
console.log('  ✅ PASS: snacks have the approved prices and bites');

const approvedMusic = { common: 80, rare: 120, epic: 160, legendary: 200 };
for (const item of byCategory('Music')) {
  assert.equal(item.costCoins, approvedMusic[item.rarity], `${item.id} has the approved price`);
  assert.ok(!item.statBonusType && BATTLE_TUNES[item.id], `${item.id} has a tune and no bonus`);
}
assert.equal(byCategory('Music').length, 10);
console.log('  ✅ PASS: music has the approved prices and its own tunes');

const approvedToys = { common: [60, 20], rare: [90, 20], epic: [120, 25], legendary: [160, 30] };
for (const item of byCategory('Pet Toys')) assert.deepEqual([item.costCoins, item.statRefillAmount], approvedToys[item.rarity], `${item.id} has the approved price and joy`);
assert.equal(byCategory('Pet Toys').length, 10);
assert.deepEqual(TOY_FURNITURE.map((i) => i.costCoins), [80, 80, 80, 80, 120, 120, 120, 120, 160, 220]);
for (const item of TOY_FURNITURE) {
  assert.match(item.id, /^toy3d_furniture_[a-z_]+$/);
  assert.equal(getFurnitureItem(item.id), item);
  assert.ok(fs.statSync(new URL(`../public${item.thumbnail}`, import.meta.url)).size < 60_000);
}
console.log('  ✅ PASS: pet toys and furniture have the approved prices and pictures');

// Buying and wearing it leaves the pet's clothes alone, and the XP counts for habits.
const helmet = heroGear.find((i) => i.id === 'toy3d_gear_firefighter_helmet');
const wings = heroGear.find((i) => i.id === 'toy3d_gear_butterfly_wings');
const hero = store.state.selectedHero;
store.state.digitalGear = [...DIGITAL_REWARDS_CATALOG];
hero.tokens = hero.coins = 9000;
const clothes = () => JSON.stringify(store.getEquippedPetStudioGear(hero.activePetId));
const before = clothes();
hero.equippedPetGear = 'Wizard Hat';
assert.equal(store.getHeroGearXp(), 0, 'an old item gives nothing');
hero.equippedPetGear = null;
assert.equal(store.getHeroGearXp(), 0);
assert.equal(buyDigitalGear(store, helmet.id).success, true);
assert.equal(store.state.selectedHero.equippedPetGear, helmet.title);
assert.equal(store.getHeroGearXp(), 5);
assert.equal(buyDigitalGear(store, wings.id).success, true);
assert.equal(store.getHeroGearXp(), 8, 'one piece at a time');
assert.equal(buyDigitalGear(store, helmet.id).equipped, true);
assert.equal(store.getHeroGearXp(), 5);
assert.equal(clothes(), before, 'the pet keeps its own clothes');
console.log('  ✅ PASS: the hero wears it, one at a time, and the pet keeps its clothes');

// A bought weapon is the one in the battle, and it hits as hard as its card says.
for (const item of weapons) {
  assert.equal(buyDigitalGear(store, item.id).success, true);
  const active = getActiveCombatWeapon();
  assert.equal(active.weapon.id, item.id);
  assert.equal(active.multiplier.toFixed(2), (1 + item.statBonusPercent / 100).toFixed(2));
}
assert.equal(store.getHeroGearXp(), 5, 'a weapon leaves the hero gear on');
console.log('  ✅ PASS: a bought weapon hits harder in the battle');

// The pet wears what was bought, the wardrobe shows it, and its bonus counts.
for (const item of byCategory('Pet Gear')) {
  assert.ok(getToyGear(item.socket).includes(item));
  assert.equal(buyDigitalGear(store, item.id).success, true);
  const worn = store.getActivePetGearBuffs(hero.activePetId).summary.find((s) => s.gearId === item.id);
  assert.deepEqual([worn?.type, worn?.percent], [item.statBonusType, item.statBonusPercent], `${item.id} counts while the pet wears it`);
  assert.ok(store.isGearOwned(item), 'the wardrobe shows it');
}
console.log('  ✅ PASS: the pet wears its new clothes and their bonus counts');

// Every accessory makes the shield last longer, all together.
let seconds = store.getMintyShieldUpgradeDurationBonusSec(hero.id);
for (const item of byCategory('Accessories')) {
  assert.equal(buyDigitalGear(store, item.id).success, true);
  seconds += item.shieldDurationBonusSec;
  assert.equal(store.getMintyShieldUpgradeDurationBonusSec(hero.id), seconds, `${item.id} counts`);
}
console.log('  ✅ PASS: accessories make the Minty Shield last longer');

for (const item of byCategory('Music')) {
  assert.equal(buyDigitalGear(store, item.id).success, true);
  assert.equal(store.state.selectedHero.equippedGear.music, item.id);
}
console.log('  ✅ PASS: bought music is the one the battle plays');

// The pet plays with a toy the kid has, for joy only.
const pet = String(store.getActivePet().id);
for (const item of byCategory('Pet Toys')) {
  assert.equal(playWithPetToy(store, item.id).success, false, 'not before it is bought');
  assert.equal(buyDigitalGear(store, item.id).success, true);
  const needs = store.ensurePetStats(pet);
  Object.assign(needs, { joy: 40, hunger: 40 });
  const xpBefore = store.state.selectedHero.xp;
  assert.equal(playWithPetToy(store, item.id).success, true);
  assert.deepEqual([store.ensurePetStats(pet).joy, store.ensurePetStats(pet).hunger], [40 + item.statRefillAmount, 40]);
  assert.equal(store.state.selectedHero.xp, xpBefore, 'playing gives no XP');
}
console.log('  ✅ PASS: the pet plays with its new toys');

// Badges, trophies, stickers and loot stand on the shelf in Hero HQ. They have no bonus, and what is worn stays on.
const approvedForShelf = {
  Badges: { common: 90, rare: 150, epic: 220, legendary: 300 }, Trophies: { common: 120, rare: 200, epic: 300, legendary: 380 },
  Stickers: { common: 35, rare: 45, epic: 55, legendary: 70 }, Loot: { common: 180, rare: 240, epic: 350, legendary: 450 }
};
assert.equal(buyDigitalGear(store, helmet.id).equipped, true);
const clothesBefore = clothes();
for (const [category, prices] of Object.entries(approvedForShelf)) {
  assert.equal(byCategory(category).length, 10);
  for (const item of byCategory(category)) {
    assert.equal(item.costCoins, prices[item.rarity], `${item.id} has the approved price`);
    assert.ok(!item.statBonusType && !item.statBonusLabel, `${item.id} has no bonus`);
    store.state.selectedHero.coins = store.state.selectedHero.tokens = 9000;
    assert.ok(!getShopCollection(store.getState()).some((t) => t.id === item.id), 'not before it is bought');
    assert.equal(buyDigitalGear(store, item.id).success, true);
    assert.equal(buyDigitalGear(store, item.id).alreadyOwned, true);
    assert.equal(getShopCollection(store.getState()).filter((t) => t.id === item.id).length, 1);
  }
}
assert.equal(store.state.selectedHero.equippedPetGear, helmet.title, 'the hero still wears the helmet');
assert.equal(clothes(), clothesBefore, 'the pet keeps its clothes');
store.setFeaturedTrophy(1, 'toy3d_trophy_rocket');
const room = renderHeroHQView();
assert.match(room, /data-inspect-trophy-id="toy3d_trophy_rocket"[^]*trophy_rocket\.webp[^]*Rocket Trophy/, 'the shelf shows its picture');
// A villain's trophy that was won stays the one on the shelf when the Shop sells one with the same id.
assert.ok(!getShopCollection({ digitalGear: [{ id: 'trophy_sugar_bandit', title: 'T', category: 'Trophies' }], selectedHero: { inventory: ['trophy_sugar_bandit'] } }, [{ id: 'trophy_sugar_bandit' }]).length);
console.log('  ✅ PASS: badges, trophies, stickers and loot stand on the shelf, and nothing that is worn comes off');

const petXp = store.getActivePetGearBuffs(hero.activePetId).xp_boost;
const earn = (worn, id) => {
  store.state.selectedHero.equippedPetGear = worn;
  const habit = { id, title: id, coins: 100, xp: 100, points: 5 };
  store.state.habitIslands = [...(store.state.habitIslands || []), habit];
  store.toggleHabitIsland(id);
  const log = store.state.taskCompletionLogs.find((l) => l.taskId === id);
  return [log.coinsAwarded, log.xpAwarded];
};
const [coins, xp] = earn(null, 'gear_test_a');
assert.equal(xp, 100 + petXp);
assert.deepEqual(earn(wings.title, 'gear_test_b'), [coins, 108 + petXp], 'only XP goes up, on top of the pet');
console.log('  ✅ PASS: a habit gives the XP of the pet and the hero together, and the same coins');
process.exit(0);
