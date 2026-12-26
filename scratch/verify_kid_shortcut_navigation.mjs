import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  openShopThemes,
  openShopBattleGear,
  openSanctuaryExpeditions,
  openSanctuaryForNeed,
  resolveSanctuaryDrawerForNeed
} from '../src/routing/kidShortcuts.js';
import {
  renderShopView,
  resetShopViewState
} from '../src/views/ShopView.js';
import {
  renderProfileView,
  attachProfileListeners
} from '../src/views/ProfileView.js';
import {
  renderHeroHQView,
  attachHeroHQListeners
} from '../src/views/HeroHQView.js';
import {
  renderDashboardView,
  attachDashboardListeners
} from '../src/views/DashboardView.js';
import {
  renderPetSanctuaryView
} from '../src/views/PetSanctuaryView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error('    ', err?.stack || err?.message || err);
    failed++;
  }
}

console.log('\n🧪 Verifying store.navigate shop & sanctuary target options and kidShortcuts\n');

store.init();
const hero = store.getSelectedHero();
hero.coins = 500;
hero.points = 100;
hero.hasChosenStarterPet = true;
hero.unlockedPetIds = hero.unlockedPetIds?.length ? hero.unlockedPetIds : [1];
hero.activePetId = hero.unlockedPetIds[0];
hero.onboardingStage = 'completed';
if (store.state.household) {
  store.state.household.onboardingStage = 'completed';
}

// 1. store.navigate shop target options & one-shot consumption
test('store.navigate("shop", { shopMode, digitalFilter }) stores one-shot pending target', () => {
  resetShopViewState();
  store.navigate('dashboard');
  store.navigate('shop', { shopMode: 'digital', digitalFilter: 'style_trophies' });

  assert.equal(store.state.activeView, 'shop');
  assert.deepEqual(store.consumePendingShopTarget(), {
    shopMode: 'digital',
    digitalFilter: 'style_trophies'
  });
  assert.equal(store.consumePendingShopTarget(), null, 'Second consume returns null (one-shot)');
});

test('Navigating to shop without options clears stale pending shop target', () => {
  resetShopViewState();
  store.navigate('dashboard');
  store.navigate('shop', { shopMode: 'digital', digitalFilter: 'battle_gear' });
  store.navigate('dashboard');
  store.navigate('shop');

  assert.equal(store.state.activeView, 'shop');
  assert.equal(store.consumePendingShopTarget(), null, 'Stale pending target cleared on plain navigate("shop")');

  const html = renderShopView();
  assert.match(html, /id="shop-mode-tab-real-life"[^>]*aria-selected="true"/, 'Defaults to Real-Life Rewards tab');
});

test('Invalid shopMode and digitalFilter fall back safely to view defaults without throwing', () => {
  resetShopViewState();
  store.navigate('dashboard');
  store.navigate('shop', { shopMode: 'invalid_mode', digitalFilter: 'not_a_filter' });

  assert.deepEqual(store.consumePendingShopTarget(), {
    shopMode: 'real_life',
    digitalFilter: 'all'
  });

  // Also test non-string invalid values through ShopView render
  store.navigate('dashboard');
  store.navigate('shop', { shopMode: 42, digitalFilter: {} });
  const html = renderShopView();
  assert.match(html, /id="shop-mode-tab-real-life"[^>]*aria-selected="true"/);
});

test('Navigating to shop while already on shop with target options notifies subscribers', () => {
  resetShopViewState();
  store.navigate('shop');
  let notifyCount = 0;
  const unsub = store.subscribe(() => {
    notifyCount += 1;
  });
  try {
    store.navigate('shop', { shopMode: 'digital', digitalFilter: 'battle_gear' });
    assert.ok(notifyCount >= 1, 'store.notify() called for same-view shop target update');
    const html = renderShopView();
    assert.match(html, /id="shop-mode-tab-digital"[^>]*aria-selected="true"/);
    assert.match(html, /data-cat="battle_gear"[^>]*aria-pressed="true"/);
  } finally {
    unsub();
  }
});

// 2. store.navigate pet_sanctuary drawer validation & deep-link preservation
test('store.navigate("pet_sanctuary") validates drawer and preserves wardrobeCategory deep link', () => {
  store.navigate('dashboard');
  store.navigate('pet_sanctuary', { drawer: 'wardrobe', wardrobeCategory: 'masks' });
  assert.equal(store.state.activeView, 'pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe');
  assert.equal(store.getPetSanctuaryState().wardrobeCategory, 'masks');

  store.navigate('pet_sanctuary', { drawer: 'invalid_drawer' });
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Invalid drawer falls back safely to null');

  store.navigate('pet_sanctuary', { drawer: 999 });
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Non-string drawer falls back safely to null');
});

// 3. Guest preview gating preserved
test('Guest preview blocks shop and sanctuary shortcuts without mutating pending target or drawer', () => {
  store.navigate('adventures_map');
  store.getPetSanctuaryState().activeDrawer = null;
  store.consumePendingShopTarget();

  const origIsGuest = store.isGuestPreviewActive;
  const origOpenPrompt = store.openPreviewSignUpPrompt;
  const prompted = [];
  store.isGuestPreviewActive = () => true;
  store.openPreviewSignUpPrompt = (label) => prompted.push(label);

  try {
    openShopThemes();
    assert.equal(store.consumePendingShopTarget(), null, 'Blocked guest shortcut does not set pending shop target');
    openSanctuaryExpeditions();
    assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Blocked guest shortcut does not set activeDrawer');
    assert.equal(prompted.length, 2, 'Guest sign-up prompt invoked for both blocked shortcuts');
  } finally {
    store.isGuestPreviewActive = origIsGuest;
    store.openPreviewSignUpPrompt = origOpenPrompt;
  }
});

// 4. Shared shortcut helpers in src/routing/kidShortcuts.js
test('kidShortcuts helpers call navigate with exact expected targets and fallbacks', () => {
  const calls = [];
  const mockStore = {
    navigate(view, params) {
      calls.push([view, params]);
    }
  };

  openShopThemes(mockStore);
  openShopBattleGear(mockStore);
  openSanctuaryExpeditions(mockStore);
  openSanctuaryForNeed('hunger', mockStore);
  openSanctuaryForNeed('energy', mockStore);
  openSanctuaryForNeed('hygiene', mockStore);
  openSanctuaryForNeed('joy', mockStore);
  openSanctuaryForNeed(['hygiene', 20], mockStore);
  openSanctuaryForNeed('unknown_need', mockStore);
  openSanctuaryForNeed(null, mockStore);

  assert.deepEqual(calls, [
    ['shop', { shopMode: 'digital', digitalFilter: 'style_trophies' }],
    ['shop', { shopMode: 'digital', digitalFilter: 'battle_gear' }],
    ['pet_sanctuary', { drawer: 'expedition' }],
    ['pet_sanctuary', { drawer: 'feed' }],
    ['pet_sanctuary', { drawer: 'feed' }],
    ['pet_sanctuary', { drawer: 'bath' }],
    ['pet_sanctuary', { drawer: 'workout' }],
    ['pet_sanctuary', { drawer: 'bath' }],
    ['pet_sanctuary', undefined],
    ['pet_sanctuary', undefined]
  ]);

  assert.equal(resolveSanctuaryDrawerForNeed('HUNGER'), 'feed');
  assert.equal(resolveSanctuaryDrawerForNeed('energy'), 'feed');
  assert.equal(resolveSanctuaryDrawerForNeed('hygiene'), 'bath');
  assert.equal(resolveSanctuaryDrawerForNeed('joy'), 'workout');
  assert.equal(resolveSanctuaryDrawerForNeed('mystery'), null);
});

// 5. View integration: ProfileView Shop Themes button
test('ProfileView #profile-shop-themes-btn opens ShopView in Digital Gear -> Style & Trophies with themes visible', () => {
  resetShopViewState();
  store.navigate('profile');
  document.body.innerHTML = renderProfileView();
  attachProfileListeners();

  const btn = document.getElementById('profile-shop-themes-btn');
  assert.ok(btn, '#profile-shop-themes-btn exists');
  btn.click();

  assert.equal(store.state.activeView, 'shop');
  const shopHtml = renderShopView();
  assert.match(shopHtml, /id="shop-mode-tab-digital"[^>]*aria-selected="true"/, 'Shop opens in Digital Gear mode');
  assert.match(shopHtml, /data-cat="style_trophies"[^>]*aria-pressed="true"/, 'style_trophies filter is active');
  assert.ok(shopHtml.includes('Kids Profile Themes'), 'Kids Profile Themes section renders immediately');
});

// 6. View integration: HeroHQView Weapon Arsenal Unlock button
test('HeroHQView .hq-go-shop-weapon-btn closes modal and opens ShopView in Digital Gear -> Battle Gear', () => {
  resetShopViewState();
  store.navigate('hero_hq');
  document.body.innerHTML = renderHeroHQView();
  attachHeroHQListeners();

  // Open Weapon Arsenal modal
  const pedestal = document.getElementById('hq-weapon-spotlight-pedestal');
  assert.ok(pedestal, '#hq-weapon-spotlight-pedestal exists');
  pedestal.click();

  // Re-render HeroHQ with modal open
  document.body.innerHTML = renderHeroHQView();
  attachHeroHQListeners();

  const unlockBtn = document.querySelector('.hq-go-shop-weapon-btn');
  assert.ok(unlockBtn, '.hq-go-shop-weapon-btn exists in Weapon Arsenal modal');
  unlockBtn.click();

  assert.equal(store.state.activeView, 'shop');
  const shopHtml = renderShopView();
  assert.match(shopHtml, /id="shop-mode-tab-digital"[^>]*aria-selected="true"/, 'Shop opens in Digital Gear mode');
  assert.match(shopHtml, /data-cat="battle_gear"[^>]*aria-pressed="true"/, 'battle_gear filter is active');

  // Re-rendering HeroHQ confirms weapon modal closed
  const hqHtmlAfter = renderHeroHQView();
  assert.ok(!hqHtmlAfter.includes('id="hq-weapon-modal-backdrop"'), 'Weapon modal is closed after clicking Unlock');
});

// 7. View integration: DashboardView Camp button
test('DashboardView #dash-open-expeditions-btn opens PetSanctuaryView with expedition drawer', () => {
  const origExpeditions = hero.activeExpeditions;
  hero.activeExpeditions = [
    { id: 'exp_test_1', petId: hero.activePetId, petName: 'Sparky', biomeName: 'Crystal Cavern', endsAt: Date.now() + 60000 }
  ];
  store.getPetSanctuaryState().activeDrawer = null;
  store.navigate('dashboard');

  try {
    document.body.innerHTML = renderDashboardView();
    attachDashboardListeners();

    const campBtn = document.getElementById('dash-open-expeditions-btn');
    assert.ok(campBtn, '#dash-open-expeditions-btn exists');
    campBtn.click();

    assert.equal(store.state.activeView, 'pet_sanctuary');
    assert.equal(store.getPetSanctuaryState().activeDrawer, 'expedition');
    const sanctHtml = renderPetSanctuaryView();
    assert.ok(sanctHtml.includes('Adventure Expedition'), 'Expedition drawer renders immediately');
  } finally {
    hero.activeExpeditions = origExpeditions;
  }
});

// 8. View integration: DashboardView Visit Sanctuary nudge button
test('DashboardView #dash-pet-needs-nudge-btn opens matching PetSanctuaryView drawer for each neediestStat', () => {
  const origGetNeeds = store.getPetNeedsWithDecay;
  const cases = [
    { needs: { hunger: 20, hygiene: 90, joy: 90, energy: 90 }, expectedDrawer: 'feed', expectedHeading: 'Snack Shelf' },
    { needs: { hunger: 90, hygiene: 25, joy: 90, energy: 90 }, expectedDrawer: 'bath', expectedHeading: 'Bubble Spa Lagoon' },
    { needs: { hunger: 90, hygiene: 90, joy: 15, energy: 90 }, expectedDrawer: 'workout', expectedHeading: 'Companion Hero Workout' },
    { needs: { hunger: 90, hygiene: 90, joy: 90, energy: 30 }, expectedDrawer: 'feed', expectedHeading: 'Snack Shelf' }
  ];

  try {
    for (const { needs, expectedDrawer, expectedHeading } of cases) {
      store.getPetNeedsWithDecay = () => needs;
      store.getPetSanctuaryState().activeDrawer = null;
      store.navigate('dashboard');

      document.body.innerHTML = renderDashboardView();
      attachDashboardListeners();

      const nudgeBtn = document.getElementById('dash-pet-needs-nudge-btn');
      assert.ok(nudgeBtn, '#dash-pet-needs-nudge-btn exists');
      nudgeBtn.click();

      assert.equal(store.state.activeView, 'pet_sanctuary');
      assert.equal(
        store.getPetSanctuaryState().activeDrawer,
        expectedDrawer,
        `Expected drawer ${expectedDrawer} for needs ${JSON.stringify(needs)}`
      );
      const sanctHtml = renderPetSanctuaryView();
      assert.ok(
        sanctHtml.includes(expectedHeading),
        `Expected PetSanctuaryView to render "${expectedHeading}" drawer`
      );
    }
  } finally {
    store.getPetNeedsWithDecay = origGetNeeds;
  }
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
