import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { renderShopView, getShopItemAffordability } from '../src/views/ShopView.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderDashboardView, resetDashboardAsyncState } from '../src/views/DashboardView.js';
import { renderFridgeDisplayView, renderFridgeBody, resetFridgeDisplayState } from '../src/views/FridgeDisplayView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('🧪 Unified Async State, Catalog Lookup, and Resilient Feedback\n');

// ── Requirement 1: Unified Shop catalog selector & lookup helper ─────────────
test('store.getShopCatalog and store.findShopItem merge digitalGear with parent-crafted items', () => {
  const state = store.getState();
  const hero = state.selectedHero;
  const customWeapon = {
    id: 'parent_weapon_test_1',
    name: 'Mom Solar Blade',
    title: 'Mom Solar Blade',
    category: 'Weapons',
    isParentCrafted: true,
    deliveryMethod: 'hero_shop',
    targetChildProfile: 'all',
    costCoins: 20
  };
  const customGear = {
    id: 'parent_gear_test_1',
    name: 'Dad Rocket Cape',
    title: 'Dad Rocket Cape',
    category: 'Pet Gear',
    isParentCrafted: true,
    deliveryMethod: 'hero_shop',
    targetChildProfile: hero.id,
    costCoins: 15
  };
  const customFood = {
    id: 'parent_food_test_1',
    name: 'Starberry Crunch',
    title: 'Starberry Crunch',
    category: 'Snacks',
    isParentCrafted: true,
    deliveryMethod: 'hero_shop',
    targetChildProfile: 'all',
    costCoins: 10,
    maxServings: 2
  };

  // Put them ONLY in parentCustom* arrays (not in state.digitalGear) to verify unified lookup
  state.parentCustomWeapons = [customWeapon];
  state.parentCustomGear = [customGear];
  state.parentCustomFood = [customFood];
  state.digitalGear = (state.digitalGear || []).filter(
    (g) => !['parent_weapon_test_1', 'parent_gear_test_1', 'parent_food_test_1'].includes(g.id)
  );

  const catalog = store.getShopCatalog({ hero, visibleOnly: true });
  assert.ok(catalog.some((i) => i.id === 'parent_weapon_test_1'), 'includes parent custom weapon');
  assert.ok(catalog.some((i) => i.id === 'parent_gear_test_1'), 'includes parent custom gear');
  assert.ok(catalog.some((i) => i.id === 'parent_food_test_1'), 'includes parent custom food');

  assert.equal(store.findShopItem('parent_weapon_test_1')?.id, 'parent_weapon_test_1');
  assert.equal(store.findShopItem('parent_gear_test_1')?.id, 'parent_gear_test_1');
  assert.equal(store.findShopItem('parent_food_test_1')?.id, 'parent_food_test_1');

  // Buying and equipping parent-crafted items must not return 'Item not found'
  hero.coins = 100;
  hero.tokens = 100;
  const buyWeaponRes = store.buyDigitalGear('parent_weapon_test_1');
  assert.equal(buyWeaponRes.success, true, 'buying parent-crafted weapon succeeds');
  const equipWeaponRes = store.equipHeroWeapon('parent_weapon_test_1');
  assert.equal(equipWeaponRes.success, true, 'equipping parent-crafted weapon succeeds');

  const buyFoodRes = store.buyDigitalGear('parent_food_test_1');
  assert.equal(buyFoodRes.success, true, 'buying parent-crafted snack succeeds');
  const feedRes = store.feedPetConsumableSnack('parent_food_test_1');
  assert.equal(feedRes.success, true, 'feeding parent-crafted snack succeeds');

  // Cleanup
  state.parentCustomWeapons = [];
  state.parentCustomGear = [];
  state.parentCustomFood = [];
});

// ── Requirement 2: Dual-currency affordability helper & exact shortage labels ─
test('getShopItemAffordability reports exact Habit Token and Pet Spark shortages', () => {
  const dualItem = { id: 'spark_blade', title: 'Spark Blade', costCoins: 50, costSparks: 10 };

  // Enough tokens, insufficient sparks -> must NOT say "Need 0 more"
  const sparksOnly = getShopItemAffordability(dualItem, { coins: 100 }, 3);
  assert.equal(sparksOnly.canAfford, false);
  assert.equal(sparksOnly.missingCoins, 0);
  assert.equal(sparksOnly.missingSparks, 7);
  assert.ok(sparksOnly.shortageLabel.includes('7') && sparksOnly.shortageLabel.includes('Pet Spark'));
  assert.ok(!sparksOnly.shortageLabel.includes('Need 0 more'));

  // Insufficient tokens, enough sparks
  const coinsOnly = getShopItemAffordability(dualItem, { coins: 35 }, 12);
  assert.equal(coinsOnly.canAfford, false);
  assert.equal(coinsOnly.missingCoins, 15);
  assert.equal(coinsOnly.missingSparks, 0);
  assert.ok(coinsOnly.shortageLabel.includes('15') && coinsOnly.shortageLabel.includes('Habit Token'));

  // Insufficient both
  const bothMissing = getShopItemAffordability(dualItem, { coins: 40 }, 4);
  assert.equal(bothMissing.canAfford, false);
  assert.ok(bothMissing.shortageLabel.includes('10') && bothMissing.shortageLabel.includes('Habit Token'));
  assert.ok(bothMissing.shortageLabel.includes('6') && bothMissing.shortageLabel.includes('Pet Spark'));

  // Sufficient both
  const affordable = getShopItemAffordability(dualItem, { coins: 50 }, 10);
  assert.equal(affordable.canAfford, true);
  assert.equal(affordable.shortageLabel, '');

  // Verify rendered ShopView shows Pet Spark shortage on disabled button
  const state = store.getState();
  const hero = state.selectedHero;
  hero.coins = 500;
  const origGear = state.digitalGear;
  state.digitalGear = [
    {
      id: 'dual_test_gear',
      title: 'Spark Crown',
      category: 'Pet Gear',
      costCoins: 50,
      costSparks: 999,
      desc: 'Spark test item'
    }
  ];
  const html = renderShopView();
  assert.ok(html.includes('Pet Spark'), 'rendered ShopView displays Pet Spark shortage');
  assert.ok(!html.includes('Need 0 more'), 'rendered ShopView never displays Need 0 more');
  state.digitalGear = origGear;
});

// ── Requirement 3 & 4: Dashboard AI Quest recovery & fixed-height proactive slot
test('DashboardView reserves fixed-height proactive slot and wires AI quest error recovery', () => {
  resetDashboardAsyncState();
  if (typeof store.completeOnboarding === 'function') {
    store.completeOnboarding();
  }
  const html = renderDashboardView();
  assert.ok(html.includes('id="rex-proactive-container"'), 'proactive container exists');
  assert.ok(!html.includes('id="rex-proactive-container" class="hidden"'), 'proactive container is not hidden (fixed height reserved)');
  assert.ok(html.includes('min-h-[68px]'), 'proactive container reserves fixed height');
  assert.ok(html.includes('data-ai-quests-status="idle"'), 'AI quests section tracks explicit status');

  const dashSrc = readFileSync('src/views/DashboardView.js', 'utf8');
  assert.ok(dashSrc.includes('dash-ai-quests-error-banner'), 'inline recovery banner exists');
  assert.ok(dashSrc.includes('dash-retry-ai-quests-btn'), 'retry button exists');
  assert.ok(dashSrc.includes('proactiveCheckinCache'), 'proactive check-in result is cached per hero session');
});

// ── Requirement 5: Pet Locker consolidated into PetSanctuaryView with zero duplicate IDs ─
test('PetSanctuaryView renders with zero duplicate DOM IDs (PetLockerView removed)', () => {
  assert.ok(!existsSync('src/views/PetLockerView.js'), 'legacy PetLockerView.js remains deleted');
  const html = renderPetSanctuaryView();
  assert.ok(!html.includes('id="locker-go-shop-btn"'), 'no duplicate id="locker-go-shop-btn" in PetSanctuaryView');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const duplicates = ids.filter((id, idx) => ids.indexOf(id) !== idx);
  assert.deepEqual(duplicates, [], 'no duplicate DOM IDs in PetSanctuaryView');
});

// ── Requirement 6 & 7: Fridge Display explicit load status & responsive layout ─
test('FridgeDisplayView tracks loading/error/unconfigured states without flashing HOUSEHOLD_CODES and uses responsive layout', () => {
  resetFridgeDisplayState();

  // Initial render before first paint() must show loading skeleton, NOT HOUSEHOLD_CODES
  const initialHtml = renderFridgeDisplayView();
  assert.ok(initialHtml.includes('data-fridge-loading'), 'initial render shows loading skeleton');
  assert.ok(!initialHtml.includes('HOUSEHOLD_CODES'), 'initial render never flashes HOUSEHOLD_CODES');
  assert.ok(initialHtml.includes('overflow-y-auto'), 'root allows vertical scrolling on narrow screens');
  assert.ok(initialHtml.includes('lg:overflow-hidden'), 'root keeps kiosk overflow on large screens');

  // Error state shows friendly message + Retry button
  const errorHtml = renderFridgeBody(null, { status: 'error' });
  assert.ok(errorHtml.includes('data-fridge-error'), 'error state renders error container');
  assert.ok(errorHtml.includes('data-fridge-retry'), 'error state renders Retry button');
  assert.ok(!errorHtml.includes('HOUSEHOLD_CODES'), 'error state does not show HOUSEHOLD_CODES');

  // Unconfigured state (and backward-compatible renderFridgeBody(null)) shows HOUSEHOLD_CODES
  const unconfiguredHtml = renderFridgeBody(null, { status: 'unconfigured' });
  assert.ok(unconfiguredHtml.includes('HOUSEHOLD_CODES'), 'unconfigured state shows HOUSEHOLD_CODES');
  assert.ok(renderFridgeBody(null).includes('HOUSEHOLD_CODES'), 'direct renderFridgeBody(null) stays backward-compatible');

  // Day layout uses responsive .fridge-main-grid instead of inline grid-template-columns
  const dayHtml = renderFridgeBody(
    {
      today: '2026-11-23',
      heroes: [{ id: 'h1', name: 'Nova', done: 1, total: 2, waiting: 0, streak: 3, points: 10, chores: [] }],
      events: [],
      familyDone: 1,
      familyTotal: 2
    },
    { now: new Date(2026, 10, 23, 12, 0), status: 'ready' }
  );
  assert.ok(dayHtml.includes('fridge-main-grid'), 'day layout uses responsive .fridge-main-grid class');
  assert.ok(!dayHtml.includes('grid-template-columns:'), 'no fixed inline grid-template-columns style');

  const cssSrc = readFileSync('src/styles/fridgeDisplay.css', 'utf8');
  assert.ok(cssSrc.includes('.fridge-main-grid') && cssSrc.includes('min-width: 1024px'), 'responsive 1024px breakpoint defined in fridgeDisplay.css');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
