// Comprehensive verification for unified delivery channels and per-child targeting
// across custom pet snacks (food), custom pet toys (toy), custom AR bosses (boss),
// and custom 3D World Map stashes/landmarks (world_stash).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderGiftCrateModal } from '../src/components/GiftCrateModal.js';
import { renderParentStudioContent, setStudioCategoryForTest } from '../src/views/ParentStudioView.js';
import { abandonBattleIfRunning, attachBattleListeners, getBattleBoss, renderBattleView } from '../src/views/BattleView.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('🎯 --- Unified Delivery Channels & Per-Child Targeting Verification --- 🎯');

// Setup two distinct sibling heroes: Child A and Child B
const state = store.getState();
const baseHero = state.heroes[0];
const childA = {
  ...JSON.parse(JSON.stringify(baseHero)),
  id: 'hero_child_a',
  name: 'Child A',
  coins: 500,
  tokens: 500,
  streak: 5,
  inventory: ['laser_toothbrush'],
  consumables: {}
};
const childB = {
  ...JSON.parse(JSON.stringify(baseHero)),
  id: 'hero_child_b',
  name: 'Child B',
  coins: 500,
  tokens: 500,
  streak: 5,
  inventory: ['laser_toothbrush'],
  consumables: {}
};
state.heroes = [childA, childB];
store.switchHero(childA.id);

function selectHero(heroId) {
  store.switchHero(heroId);
}

// ---------------------------------------------------------------------------
// 1. Custom Food: instant_gift targeted to Child A
// ---------------------------------------------------------------------------
check('Food instant_gift for Child A creates crate, unboxes servings for Child A, hides from Child B', () => {
  selectHero(childA.id);
  const food = store.publishCustomAIFood({
    id: 'test_food_gift_a',
    name: 'Starlight Berries',
    desc: 'Sparkling pet treat',
    costCoins: 25,
    quantityPerPurchase: 4,
    deliveryMethod: 'instant_gift',
    targetChildProfile: childA.id,
    voiceLine: 'Yum! Starlight Berries!'
  });
  assert.ok(food, 'food published');
  assert.equal(food.deliveryMethod, 'instant_gift');
  assert.equal(food.targetChildProfile, childA.id);

  // Crate created for Child A only
  const cratesA = store.getGiftCratesForHero(childA.id);
  const cratesB = store.getGiftCratesForHero(childB.id);
  const foodCrate = cratesA.find((c) => c.item?.id === food.id);
  assert.ok(foodCrate, 'Child A receives a gift crate for the snack');
  assert.equal(foodCrate.category, 'food', 'crate category is food');
  assert.ok(cratesB.every((c) => c.item?.id !== food.id), 'Child B does not receive Child A food crate');

  // Before unboxing: hidden from Hero Shop and Pet Sanctuary for both children
  assert.ok(!store.getShopCatalog({ hero: childA, visibleOnly: true }).some((i) => i.id === food.id), 'instant_gift food hidden from Hero Shop for Child A');
  assert.ok(!store.getAllFeedableTreats(childA).some((t) => t.id === food.id), 'instant_gift food hidden from Pet Sanctuary for Child A before unboxing');
  selectHero(childB.id);
  assert.ok(!store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === food.id), 'instant_gift food hidden from Hero Shop for Child B');
  assert.ok(!store.getAllFeedableTreats().some((t) => t.id === food.id), 'instant_gift food hidden from Pet Sanctuary for Child B');
  assert.equal(store.buyTreatPack(food.id), false, 'Child B cannot buy Child A gift snack via buyTreatPack');

  // Child A unboxes the crate -> receives 4 servings and sees snack in Pet Sanctuary
  selectHero(childA.id);
  store.state.activeUnboxingCrateId = foodCrate.id;
  store.openGiftCrate(foodCrate.id, childA.id);
  const modalHtml = renderGiftCrateModal();
  assert.ok(modalHtml.includes('Pet Snack Treat'), 'GiftCrateModal shows Pet Snack Treat badge');
  assert.ok(modalHtml.includes('4x Servings Added'), 'GiftCrateModal shows servings added');
  assert.ok(modalHtml.includes('Use My New Pet Snack!'), 'GiftCrateModal claim button uses Pet Snack label');
  store.state.activeUnboxingCrateId = null;

  assert.equal(store.getTreatStock(food.id), 4, 'Child A receives quantityPerPurchase (4) servings on unboxing');
  assert.ok(store.getAllFeedableTreats().some((t) => t.id === food.id), 'Child A sees unboxed snack in Pet Sanctuary');

  // Child B still never sees it in Hero Shop or Pet Sanctuary
  selectHero(childB.id);
  assert.equal(store.getTreatStock(food.id), 0, 'Child B has 0 servings');
  assert.ok(!store.getAllFeedableTreats().some((t) => t.id === food.id), 'Child B still cannot see Child A snack in Pet Sanctuary');
  assert.ok(!store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === food.id), 'Child B still cannot see Child A snack in Hero Shop');
});

// ---------------------------------------------------------------------------
// 2. Custom Food: hero_shop targeted to Child A
// ---------------------------------------------------------------------------
check('Food hero_shop for Child A is visible and purchasable only for Child A in Hero Shop and Pet Sanctuary', () => {
  selectHero(childA.id);
  const shopFood = store.publishCustomAIFood({
    id: 'test_food_shop_a',
    name: 'Galaxy Apples',
    costCoins: 30,
    quantityPerPurchase: 3,
    deliveryMethod: 'hero_shop',
    targetChildProfile: childA.id
  });
  assert.ok(store.getGiftCratesForHero(childA.id).every((c) => c.item?.id !== shopFood.id), 'hero_shop food does not create a gift crate');

  // Child A sees it in Hero Shop and Pet Sanctuary and can buy a pack
  assert.ok(store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === shopFood.id), 'Child A sees hero_shop snack in Hero Shop');
  assert.ok(store.getAllFeedableTreats().some((t) => t.id === shopFood.id), 'Child A sees hero_shop snack in Pet Sanctuary');
  const coinsBefore = store.getSelectedHero().coins;
  assert.equal(store.buyTreatPack(shopFood.id), true, 'Child A can buy treat pack in Pet Sanctuary');
  assert.equal(store.getSelectedHero().coins, coinsBefore - 30, 'Child A coins deducted');
  assert.equal(store.getTreatStock(shopFood.id), 3, 'Child A gets 3 servings');

  // Child B cannot see or buy it in Hero Shop or Pet Sanctuary
  selectHero(childB.id);
  assert.ok(!store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === shopFood.id), 'Child B cannot see Child A hero_shop snack in Hero Shop');
  assert.ok(!store.getAllFeedableTreats().some((t) => t.id === shopFood.id), 'Child B cannot see Child A hero_shop snack in Pet Sanctuary');
  assert.equal(store.buyTreatPack(shopFood.id), false, 'Child B cannot buy Child A hero_shop snack');
  assert.equal(store.buyDigitalGear(shopFood.id).success, false, 'Child B cannot buy Child A hero_shop snack via buyDigitalGear');
});

// ---------------------------------------------------------------------------
// 3. Custom Toy: instant_gift, hero_shop, habit_bounty + play access restriction
// ---------------------------------------------------------------------------
check('Toy instant_gift delivers via crate and restricts view/play to targeted child', () => {
  selectHero(childA.id);
  const giftToy = store.publishCustomAIToy({
    id: 'test_toy_gift_a',
    name: 'Rocket Trampoline',
    toyType: 'trampoline',
    costCoins: 80,
    deliveryMethod: 'instant_gift',
    targetChildProfile: childA.id
  });

  // Not accessible before unboxing
  assert.ok(!store.getParentCustomToys().some((t) => t.id === giftToy.id), 'Child A cannot view toy before unboxing');
  assert.equal(store.isCustomToyAccessibleToHero(giftToy, store.getSelectedHero()), false, 'Child A cannot access toy before unboxing');
  assert.ok(!store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === giftToy.id), 'instant_gift toy not shown in Hero Shop');

  const toyCrate = store.getGiftCratesForHero(childA.id).find((c) => c.item?.id === giftToy.id);
  assert.ok(toyCrate, 'Child A receives gift crate for toy');
  assert.ok(store.getGiftCratesForHero(childB.id).every((c) => c.item?.id !== giftToy.id), 'Child B does not receive toy crate');

  store.openGiftCrate(toyCrate.id, childA.id);
  assert.ok(store.getParentCustomToys().some((t) => t.id === giftToy.id), 'Child A sees toy after unboxing');
  assert.equal(store.isCustomToyAccessibleToHero(giftToy, store.getSelectedHero()), true, 'Child A can access unboxed toy');

  selectHero(childB.id);
  assert.ok(!store.getParentCustomToys().some((t) => t.id === giftToy.id), 'Child B cannot view Child A toy');
  assert.equal(store.isCustomToyAccessibleToHero(giftToy, store.getSelectedHero()), false, 'Child B cannot access Child A toy');
});

check('Toy hero_shop appears in Hero Shop only for targeted child and unlocks only for buyer', () => {
  selectHero(childA.id);
  const shopToy = store.publishCustomAIToy({
    id: 'test_toy_shop_a',
    name: 'Laser Hover Ball',
    toyType: 'ball',
    costCoins: 45,
    deliveryMethod: 'hero_shop',
    targetChildProfile: childA.id
  });

  assert.ok(store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === shopToy.id), 'Child A sees hero_shop toy in Hero Shop');
  assert.ok(store.findShopItem(shopToy.id, { hero: store.getSelectedHero(), visibleOnly: true }), 'findShopItem finds hero_shop toy for Child A');
  assert.ok(!store.getParentCustomToys().some((t) => t.id === shopToy.id), 'Child A cannot play before buying');

  // Child B cannot see or buy
  selectHero(childB.id);
  assert.ok(!store.getShopCatalog({ hero: store.getSelectedHero(), visibleOnly: true }).some((i) => i.id === shopToy.id), 'Child B cannot see Child A hero_shop toy');
  assert.equal(store.findShopItem(shopToy.id, { hero: store.getSelectedHero(), visibleOnly: true }), null, 'findShopItem hides toy from Child B');
  assert.equal(store.buyDigitalGear(shopToy.id).success, false, 'Child B cannot buy Child A toy');

  // Child A buys the toy
  selectHero(childA.id);
  const res = store.buyDigitalGear(shopToy.id);
  assert.equal(res.success, true, 'Child A buys hero_shop toy');
  assert.ok(store.getParentCustomToys().some((t) => t.id === shopToy.id), 'Child A unlocks toy after purchase');
  assert.equal(store.isCustomToyAccessibleToHero(shopToy, store.getSelectedHero()), true, 'Child A can access purchased toy');

  // Child B still cannot access it
  selectHero(childB.id);
  assert.ok(!store.getParentCustomToys().some((t) => t.id === shopToy.id), 'Child B still cannot see purchased toy');
  assert.equal(store.isCustomToyAccessibleToHero(shopToy, store.getSelectedHero()), false, 'Child B still cannot access purchased toy');
});

check('Toy habit_bounty stays hidden until target child completes streak and unlocks via bounty crate', () => {
  selectHero(childA.id);
  const bountyToy = store.publishCustomAIToy({
    id: 'test_toy_bounty_a',
    name: 'Comet Puzzle Cube',
    toyType: 'puzzle',
    costCoins: 90,
    deliveryMethod: 'habit_bounty',
    targetChildProfile: childA.id,
    bountyRequirement: { habitId: 'brush_teeth', targetStreakDays: 1 }
  });

  const pending = (store.getState().pendingBounties || []).find((b) => b.item?.id === bountyToy.id);
  assert.ok(pending, 'habit_bounty creates pendingBounties entry');
  assert.equal(pending.category, 'toy');
  assert.equal(pending.targetChildProfile, childA.id);
  assert.ok(!store.getParentCustomToys().some((t) => t.id === bountyToy.id), 'Toy hidden before completing streak');

  // Child B completing the habit does NOT unlock Child A bounty
  selectHero(childB.id);
  store.checkAndAwardHabitBounties('brush_teeth', store.getSelectedHero());
  assert.ok(!store.getParentCustomToys().some((t) => t.id === bountyToy.id), 'Child B cannot unlock Child A bounty toy');

  // Child A completes the habit -> unlocks bounty crate and toy for Child A only
  selectHero(childA.id);
  store.checkAndAwardHabitBounties('brush_teeth', store.getSelectedHero());
  assert.ok(store.getGiftCratesForHero(childA.id).some((c) => c.item?.id === bountyToy.id), 'Child A gets bounty crate');
  assert.ok(store.getParentCustomToys().some((t) => t.id === bountyToy.id), 'Child A unlocks bounty toy');
  assert.equal(store.isCustomToyAccessibleToHero(bountyToy, store.getSelectedHero()), true, 'Child A can access bounty toy');

  selectHero(childB.id);
  assert.ok(!store.getParentCustomToys().some((t) => t.id === bountyToy.id), 'Child B still cannot see Child A bounty toy');
  assert.equal(store.isCustomToyAccessibleToHero(bountyToy, store.getSelectedHero()), false, 'Child B still cannot access Child A bounty toy');
});

// ---------------------------------------------------------------------------
// 4. Custom Boss targeted to Child A
// ---------------------------------------------------------------------------
// What the "Pick another villain" list shows to the kid on this tablet.
function villainPickerHtml() {
  abandonBattleIfRunning();
  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  document.getElementById('battle-pick-villain-btn').click();
  const html = document.getElementById('battle-hud').innerHTML;
  abandonBattleIfRunning();
  return html;
}

check('Boss targeted to Child A appears only for Child A in Battle Arena and is hidden from Child B', () => {
  selectHero(childA.id);
  const boss = store.publishCustomAIBoss({
    id: 'test_boss_child_a',
    name: 'Captain Bedtime Goblin',
    domain: 'bedtime',
    maxHp: 220,
    rewardCoins: 75,
    targetChildProfile: childA.id
  });
  assert.equal(boss.targetChildProfile, childA.id);

  // Child A sees the boss in store, getBattleBoss, and BattleView
  assert.ok(store.getParentCustomBosses().some((b) => b.id === boss.id), 'Child A sees custom boss from store');
  assert.equal(getBattleBoss(boss.id).id, boss.id, 'Child A can load custom boss in getBattleBoss');
  const battleHtmlA = villainPickerHtml();
  assert.ok(battleHtmlA.includes('Captain Bedtime Goblin'), 'BattleView renders Child A boss for Child A');

  // Child B does NOT see the boss
  selectHero(childB.id);
  assert.ok(!store.getParentCustomBosses().some((b) => b.id === boss.id), 'Child B does not see Child A boss from store');
  assert.notEqual(getBattleBoss(boss.id).id, boss.id, 'Child B cannot load Child A boss in getBattleBoss');
  const battleHtmlB = villainPickerHtml();
  assert.ok(!battleHtmlB.includes('Captain Bedtime Goblin'), 'BattleView hides Child A boss from Child B');
});

// ---------------------------------------------------------------------------
// 5. World Map Chest & Landmark targeted to Child A
// ---------------------------------------------------------------------------
check('World Map chest and landmark targeted to Child A render and allow interaction only for Child A', () => {
  selectHero(childA.id);
  const chest = store.placeParentWorldChest({
    id: 'test_chest_child_a',
    title: 'Child A Secret Chest',
    rewardCoins: 60,
    rewardSparks: 20,
    requiredStreak: 2,
    biomeId: 'whispering_meadows',
    coordinates: { x: 5, y: 2, z: 5 },
    targetChildProfile: childA.id
  });
  const landmark = store.addCustomWorldLandmark({
    id: 'test_landmark_child_a',
    name: 'Child A Star Fort',
    type: 'fort',
    biomeId: 'whispering_meadows',
    coordinates: { x: -10, y: 2, z: -10 },
    rewardCoins: 35,
    rewardSparks: 10,
    targetChildProfile: childA.id
  });
  assert.equal(chest.targetChildProfile, childA.id);
  assert.equal(landmark.targetChildProfile, childA.id);

  // Mock canvas context for WorldAdventureMapCanvas drawParentStashes / drawCustomLandmarks
  const noop = () => {};
  const mockCtx = {
    save: noop, restore: noop, translate: noop, scale: noop,
    fillRect: noop, strokeRect: noop, fillText: noop,
    beginPath: noop, ellipse: noop, fill: noop, moveTo: noop, lineTo: noop, closePath: noop, stroke: noop
  };
  const canvasHelper = Object.create(WorldAdventureMapCanvas.prototype);
  canvasHelper.ctx = mockCtx;
  canvasHelper.time = 0;
  canvasHelper.project3D = () => ({ screenX: 100, screenY: 100, scale: 1, depth: 1 });

  // Child A sees both in renderedHitTargets and can interact/unlock
  canvasHelper.renderedHitTargets = [];
  canvasHelper.drawParentStashes();
  canvasHelper.drawCustomLandmarks();
  assert.ok(canvasHelper.renderedHitTargets.some((t) => t.id === chest.id), 'WorldAdventureMapCanvas draws Child A chest for Child A');
  assert.ok(canvasHelper.renderedHitTargets.some((t) => t.id === landmark.id), 'WorldAdventureMapCanvas draws Child A landmark for Child A');

  // Child B sees neither and cannot unlock/interact
  selectHero(childB.id);
  canvasHelper.renderedHitTargets = [];
  canvasHelper.drawParentStashes();
  canvasHelper.drawCustomLandmarks();
  assert.ok(!canvasHelper.renderedHitTargets.some((t) => t.id === chest.id), 'WorldAdventureMapCanvas hides Child A chest from Child B');
  assert.ok(!canvasHelper.renderedHitTargets.some((t) => t.id === landmark.id), 'WorldAdventureMapCanvas hides Child A landmark from Child B');
  assert.equal(store.unlockParentWorldChest(chest.id).success, false, 'Child B cannot unlock Child A chest');
  assert.equal(store.interactWithCustomLandmark(landmark.id).success, false, 'Child B cannot interact with Child A landmark');

  // Child A can unlock/interact
  selectHero(childA.id);
  assert.equal(store.unlockParentWorldChest(chest.id).success, true, 'Child A can unlock Child A chest');
  assert.equal(store.interactWithCustomLandmark(landmark.id).success, true, 'Child A can interact with Child A landmark');
});

// ---------------------------------------------------------------------------
// 6. Legacy save backward compatibility (no targetChildProfile / no deliveryMethod -> 'all')
// ---------------------------------------------------------------------------
check('Legacy custom snacks, toys, bosses, chests, and landmarks without targetChildProfile default to all', () => {
  const s = store.getState();
  s.parentCustomFood.push({ id: 'legacy_food_1', name: 'Legacy Apple', costCoins: 15, hungerFill: 20 });
  s.parentCustomToys.push({ id: 'legacy_toy_1', name: 'Legacy Ball', statRefillType: 'joy', statRefillAmount: 20 });
  s.parentCustomBosses.push({ id: 'legacy_boss_1', name: 'Legacy Plaque Bot', maxHp: 150 });
  s.worldAdventureMap.parentHiddenChests.push({ id: 'legacy_chest_1', title: 'Legacy Chest', requiredStreak: 1, rewardCoins: 20, coordinates: { x: 1, y: 2, z: 1 } });
  s.worldAdventureMap.customLandmarks.push({ id: 'legacy_landmark_1', name: 'Legacy Fort', rewardCoins: 20, coordinates: { x: 2, y: 2, z: 2 } });

  for (const h of [childA, childB]) {
    selectHero(h.id);
    assert.ok(store.getAllFeedableTreats().some((t) => t.id === 'legacy_food_1'), `Legacy food visible to ${h.name}`);
    const legacyToy = s.parentCustomToys.find((t) => t.id === 'legacy_toy_1');
    assert.ok(store.getParentCustomToys().some((t) => t.id === 'legacy_toy_1'), `Legacy toy visible to ${h.name}`);
    assert.equal(store.isCustomToyAccessibleToHero(legacyToy, store.getSelectedHero()), true, `Legacy toy accessible by ${h.name}`);
    assert.ok(store.getParentCustomBosses().some((b) => b.id === 'legacy_boss_1'), `Legacy boss visible to ${h.name}`);
    assert.ok(store.getVisibleParentWorldChests().some((c) => c.id === 'legacy_chest_1'), `Legacy chest visible to ${h.name}`);
    assert.ok(store.getVisibleCustomLandmarks().some((l) => l.id === 'legacy_landmark_1'), `Legacy landmark visible to ${h.name}`);
  }
});

// ---------------------------------------------------------------------------
// 7. Deletion cleanup removes pendingGiftCrates, pendingBounties, and hero inventories
// ---------------------------------------------------------------------------
check('Deleting custom snack or toy cleans up pendingGiftCrates, pendingBounties, and hero inventories', () => {
  selectHero(childA.id);
  store.publishCustomAIFood({
    id: 'del_food_crate',
    name: 'Temp Snack Crate',
    deliveryMethod: 'instant_gift',
    targetChildProfile: childA.id
  });
  store.publishCustomAIFood({
    id: 'del_food_bounty',
    name: 'Temp Snack Bounty',
    deliveryMethod: 'habit_bounty',
    targetChildProfile: childA.id,
    bountyRequirement: { habitId: 'any', targetStreakDays: 3 }
  });
  store.publishCustomAIToy({
    id: 'del_toy_crate',
    name: 'Temp Toy Crate',
    deliveryMethod: 'instant_gift',
    targetChildProfile: childA.id
  });
  store.publishCustomAIToy({
    id: 'del_toy_bounty',
    name: 'Temp Toy Bounty',
    deliveryMethod: 'habit_bounty',
    targetChildProfile: childA.id,
    bountyRequirement: { habitId: 'any', targetStreakDays: 3 }
  });

  // Grant del_toy_crate to Child A first so it's in inventory too
  const c = store.getGiftCratesForHero(childA.id).find((x) => x.item?.id === 'del_toy_crate');
  store.openGiftCrate(c.id, childA.id);
  assert.ok(store.getSelectedHero().inventory.includes('del_toy_crate'));

  store.deleteCustomAIFood('del_food_crate');
  store.deleteCustomAIFood('del_food_bounty');
  store.deleteCustomAIToy('del_toy_crate');
  store.deleteCustomAIToy('del_toy_bounty');

  const st = store.getState();
  assert.ok(!st.pendingGiftCrates.some((x) => ['del_food_crate', 'del_toy_crate'].includes(x.item?.id)), 'pendingGiftCrates purged on delete');
  assert.ok(!st.pendingBounties.some((x) => ['del_food_bounty', 'del_toy_bounty'].includes(x.item?.id)), 'pendingBounties purged on delete');
  assert.ok(st.selectedHero.inventory.includes('del_toy_crate'), 'the kid keeps the toy they unwrapped');
  assert.ok(st.deletedCustomItemIds.includes('del_toy_bounty') && !st.deletedCustomItemIds.includes('del_toy_crate'), 'only what nobody has is deleted');
});

// ---------------------------------------------------------------------------
// 8. ParentStudioView UI for boss and world_stash
// ---------------------------------------------------------------------------
check('ParentStudioView hides delivery radios for boss and world_stash while keeping Target Hero and accurate placement copy', () => {
  setStudioCategoryForTest('food');
  const foodHtml = renderParentStudioContent();
  assert.ok(foodHtml.includes('studio-delivery-radio'), 'food category renders delivery radio controls');
  assert.ok(foodHtml.includes('studio-target-child-select'), 'food category renders Target Hero selector');

  setStudioCategoryForTest('boss');
  const bossHtml = renderParentStudioContent();
  assert.ok(!bossHtml.includes('studio-delivery-radio'), 'boss category hides unsupported delivery radios');
  assert.ok(bossHtml.includes('studio-target-child-select'), 'boss category keeps Target Hero selector');
  assert.ok(bossHtml.includes('Appears in Battle Arena for'), 'boss category shows Battle Arena placement preview');

  setStudioCategoryForTest('world_stash');
  const stashHtml = renderParentStudioContent();
  assert.ok(!stashHtml.includes('studio-delivery-radio'), 'world_stash category hides unsupported delivery radios');
  assert.ok(stashHtml.includes('studio-target-child-select'), 'world_stash category keeps Target Hero selector');
  assert.ok(stashHtml.includes('World Map'), 'world_stash category shows World Map placement preview');

  setStudioCategoryForTest('gear');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
