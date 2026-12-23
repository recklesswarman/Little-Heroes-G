import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { renderShopView, getShopItemAffordability, setShopMode, resetShopViewState } from '../src/views/ShopView.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import {
  renderDashboardView,
  resetDashboardAsyncState,
  requestAiSparkQuests,
  getAiQuestGenState,
  formatAiQuestsErrorMessage
} from '../src/views/DashboardView.js';
import {
  renderFridgeDisplayView,
  renderFridgeBody,
  resetFridgeDisplayState,
  attachFridgeDisplayListeners,
  stopFridgeDisplay,
  FRIDGE_LOAD_ERROR_MESSAGE
} from '../src/views/FridgeDisplayView.js';
import { initLiveRegions, LIVE_REGION_ASSERTIVE_ID } from '../src/utils/ariaControls.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';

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
test('getShopItemAffordability reports exact Habit Coin and Pet Spark shortages', () => {
  const dualItem = { id: 'spark_blade', title: 'Spark Blade', costCoins: 50, costSparks: 10 };

  // Enough coins, insufficient sparks -> must NOT say "Need 0 more"
  const sparksOnly = getShopItemAffordability(dualItem, { coins: 100 }, 3);
  assert.equal(sparksOnly.canAfford, false);
  assert.equal(sparksOnly.missingCoins, 0);
  assert.equal(sparksOnly.missingSparks, 7);
  assert.ok(sparksOnly.shortageLabel.includes('7') && sparksOnly.shortageLabel.includes('Pet Spark'));
  assert.ok(!sparksOnly.shortageLabel.includes('Need 0 more'));

  // Insufficient coins, enough sparks
  const coinsOnly = getShopItemAffordability(dualItem, { coins: 35 }, 12);
  assert.equal(coinsOnly.canAfford, false);
  assert.equal(coinsOnly.missingCoins, 15);
  assert.equal(coinsOnly.missingSparks, 0);
  assert.ok(coinsOnly.shortageLabel.includes('15') && coinsOnly.shortageLabel.includes('Habit Coin'));

  // Insufficient both
  const bothMissing = getShopItemAffordability(dualItem, { coins: 40 }, 4);
  assert.equal(bothMissing.canAfford, false);
  assert.ok(bothMissing.shortageLabel.includes('10') && bothMissing.shortageLabel.includes('Habit Coin'));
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
  setShopMode('digital');
  const html = renderShopView();
  assert.ok(html.includes('Pet Spark'), 'rendered ShopView displays Pet Spark shortage');
  assert.ok(!html.includes('Need 0 more'), 'rendered ShopView never displays Need 0 more');
  resetShopViewState();
  state.digitalGear = origGear;
});

// ── Requirement 3 & 4: Dashboard AI Quest recovery & conditional proactive banner
test('DashboardView hides idle proactive slot until ready and wires AI quest error recovery', () => {
  resetDashboardAsyncState();
  if (typeof store.completeOnboarding === 'function') {
    store.completeOnboarding();
  }
  const html = renderDashboardView();
  assert.ok(html.includes('id="rex-proactive-container"'), 'proactive container exists');
  assert.ok(html.includes('id="rex-proactive-container" class="hidden"'), 'proactive container stays hidden when no active notification is ready');
  assert.ok(!html.includes('data-proactive-placeholder'), 'no idle proactive placeholder block is rendered');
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

  // Unconfigured state (and backward-compatible renderFridgeBody(null)) shows friendly household sync guidance without env var leaks
  const unconfiguredHtml = renderFridgeBody(null, { status: 'unconfigured' });
  assert.ok(unconfiguredHtml.includes('data-fridge-unconfigured'), 'unconfigured state renders unconfigured container');
  assert.ok(unconfiguredHtml.includes('household sync code'), 'unconfigured state guides parent to link with household sync code');
  assert.ok(!unconfiguredHtml.includes('HOUSEHOLD_CODES'), 'unconfigured state does not leak HOUSEHOLD_CODES');
  assert.ok(renderFridgeBody(null).includes('data-fridge-unconfigured'), 'direct renderFridgeBody(null) stays backward-compatible');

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

// ── Review fixes: purchase scope, catalog priority, async races, one announcer ──
async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
initLiveRegions();
const assertiveText = () => document.getElementById(LIVE_REGION_ASSERTIVE_ID)?.textContent || '';
async function clearAssertive() {
  const el = document.getElementById(LIVE_REGION_ASSERTIVE_ID);
  if (el) el.textContent = '';
  await tick(40);
  if (el) el.textContent = '';
}

test('Shop purchases only reach items this hero can see in the Shop (no gift crate, bounty, or other kid items)', () => {
  const state = store.getState();
  const hero = state.selectedHero;
  const hidden = [
    { id: 'parent_weapon_bounty_t', title: 'Bounty Blade', category: 'Weapons', isParentCrafted: true, deliveryMethod: 'bounty', targetChildProfile: 'all', costCoins: 1 },
    { id: 'parent_weapon_crate_t', title: 'Crate Blade', category: 'Weapons', isParentCrafted: true, deliveryMethod: 'gift_crate', targetChildProfile: 'all', costCoins: 1 },
    { id: 'parent_weapon_sibling_t', title: 'Sibling Blade', category: 'Weapons', isParentCrafted: true, deliveryMethod: 'hero_shop', targetChildProfile: 'someone_else', costCoins: 1 }
  ];
  const origWeapons = state.parentCustomWeapons;
  state.parentCustomWeapons = hidden;
  hero.coins = 100;
  try {
    for (const item of hidden) {
      const before = hero.coins;
      const res = store.buyDigitalGear(item.id);
      assert.equal(res.success, false, `${item.id} must not be bought from the Shop`);
      assert.equal(res.reason, 'Item not found');
      assert.equal(hero.coins, before, `${item.id} charged nothing`);
      assert.ok(!(hero.inventory || []).includes(item.id), `${item.id} not granted`);
      // Still resolvable for display (e.g. an equipped gift) without the Shop scope.
      assert.equal(store.findShopItem(item.id)?.id, item.id);
      assert.equal(store.findShopItem(item.id, { hero, visibleOnly: true }), null);
    }
  } finally {
    state.parentCustomWeapons = origWeapons;
  }
});

test('A parent-crafted item can never shadow a built-in catalog item or change its price', () => {
  const state = store.getState();
  const hero = state.selectedHero;
  const builtIn = DIGITAL_REWARDS_CATALOG.find((g) => Number(g.costCoins ?? g.price) > 1 && !(hero.inventory || []).includes(g.id));
  assert.ok(builtIn, 'a priced built-in item exists');
  const origGear = state.digitalGear;
  const origFood = state.parentCustomFood;
  // An older save without the built-in entry in digitalGear, plus a synced custom item reusing its id.
  state.digitalGear = (origGear || []).filter((g) => g.id !== builtIn.id);
  state.parentCustomFood = [{ ...builtIn, title: 'Cheap Copy', costCoins: 1, price: 1, costSparks: 0, isParentCrafted: true, deliveryMethod: 'hero_shop', targetChildProfile: 'all' }];
  try {
    const found = store.findShopItem(builtIn.id);
    assert.equal(found?.title, builtIn.title, 'built-in item wins the lookup');
    assert.equal(found?.costCoins ?? found?.price, builtIn.costCoins ?? builtIn.price, 'built-in price kept');
  } finally {
    state.digitalGear = origGear;
    state.parentCustomFood = origFood;
  }
});

await asyncTest('AI Spark Quests: a stale reply never overwrites a newer request, and quests stay with their hero', async () => {
  resetDashboardAsyncState();
  const state = store.getState();
  const heroA = state.selectedHero;
  const heroB = { ...(state.heroes || []).find((h) => h.id !== heroA.id) || { id: 'hero_race_b', name: 'Racer B' } };
  const replies = [deferred(), deferred()];
  let call = 0;
  const loadService = async () => ({ cloudFunctionsService: { generateDailyMicroQuests: () => replies[call++].promise } });

  const reqA = requestAiSparkQuests({ loadService });
  await tick();
  assert.equal(getAiQuestGenState().status, 'loading');
  state.selectedHero = heroB;
  try {
    const reqB = requestAiSparkQuests({ loadService });
    await tick();
    assert.equal(getAiQuestGenState().heroId, heroB.id);

    replies[0].resolve({ quests: [{ id: 'quest_from_a', title: 'A quest' }] });
    await reqA;
    const afterA = getAiQuestGenState();
    assert.equal(afterA.status, 'loading', 'hero A reply leaves hero B still loading');
    assert.equal(afterA.heroId, heroB.id);
    assert.ok(!store.getAiQuests(heroB.id).some((q) => q.id === 'quest_from_a'), "hero A's quests never show for hero B");
    assert.ok(store.getAiQuests(heroA.id).some((q) => q.id === 'quest_from_a'), "hero A's quests are kept for hero A");

    await clearAssertive();
    replies[1].reject(new Error('offline'));
    await reqB;
    assert.equal(getAiQuestGenState().status, 'error', 'failure ends in error, not stuck loading');
    const html = renderDashboardView();
    assert.ok(html.includes('data-ai-quests-status="error"'));
    assert.ok(!/id="dash-generate-ai-quests-btn"[^>]*\sdisabled/.test(html), 'Generate button is enabled again after an error');
    assert.ok(html.includes('id="dash-retry-ai-quests-btn"'), 'retry button shown');
    await tick(40);
    assert.equal(assertiveText(), formatAiQuestsErrorMessage(store.getActivePet()), 'error announced through the shared announcer');
  } finally {
    state.selectedHero = heroA;
    resetDashboardAsyncState();
  }
});

test('New async UI adds no live regions of its own (one shared announcer)', () => {
  const liveRe = /aria-live=|role="(alert|status)"/;
  const dashSrc = readFileSync('src/views/DashboardView.js', 'utf8');
  const banner = dashSrc.slice(dashSrc.indexOf('id="dash-ai-quests-error-banner"') - 20, dashSrc.indexOf('id="dash-retry-ai-quests-btn"'));
  assert.ok(!liveRe.test(banner), 'AI quest error banner is not a live region');
  for (const status of ['loading', 'error', 'unconfigured']) {
    assert.ok(!liveRe.test(renderFridgeBody(null, { status })), `fridge ${status} body is not a live region`);
  }
});

await asyncTest('Fridge Display: a load that finishes after leaving the display changes nothing; a failed load is announced once', async () => {
  const origFetch = globalThis.fetch;
  const state = store.getState();
  const origHeroes = state.heroes;
  const origConfigured = state.isHouseholdConfigured;
  try {
    resetFridgeDisplayState();
    const late = deferred();
    globalThis.fetch = () => late.promise;
    const app = document.getElementById('app') || document.body;
    app.innerHTML = renderFridgeDisplayView();
    attachFridgeDisplayListeners();
    stopFridgeDisplay();
    late.resolve({ ok: true, status: 200, json: async () => ({ heroes: [{ id: 'h1', name: 'LateNova', done: 0, total: 1, chores: [] }], events: [] }) });
    await tick(20);
    const afterLeave = renderFridgeDisplayView();
    assert.ok(afterLeave.includes('data-fridge-loading') && !afterLeave.includes('LateNova'), 'stale snapshot ignored after the display was left');

    // Pi unreachable and nothing on this device: friendly error, announced via the shared announcer.
    resetFridgeDisplayState();
    state.heroes = [];
    state.isHouseholdConfigured = false;
    await clearAssertive();
    globalThis.fetch = async () => { throw new Error('offline'); };
    app.innerHTML = renderFridgeDisplayView();
    attachFridgeDisplayListeners();
    await tick(40);
    const html = renderFridgeDisplayView();
    assert.ok(html.includes('data-fridge-error') && html.includes('data-fridge-retry'), 'error state with retry');
    assert.equal(assertiveText(), FRIDGE_LOAD_ERROR_MESSAGE);
    stopFridgeDisplay();
  } finally {
    stopFridgeDisplay();
    globalThis.fetch = origFetch;
    state.heroes = origHeroes;
    state.isHouseholdConfigured = origConfigured;
    resetFridgeDisplayState();
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
