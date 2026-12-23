import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { PROFILE_THEMES } from '../src/data/profileThemesData.js';
import {
  DIGITAL_FILTER_GROUPS,
  DIGITAL_PAGE_SIZE,
  getDigitalFilterGroup,
  matchesDigitalFilter,
  renderShopView,
  attachShopListeners,
  setShopMode,
  setShopDigitalFilter,
  resetShopViewState
} from '../src/views/ShopView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error('    ', err?.message || err);
    failed++;
  }
}

console.log('\n🧪 Verifying Hero Shop Real-Life / Digital modes, 5 grouped filters & pagination\n');

// Initialize clean hero state
store.init();
const hero = store.getSelectedHero();
hero.points = 120;
hero.coins = 500;
store.state.recentlyUnlocked = [
  { id: 'recent_trophy_1', title: 'Golden Star Trophy', type: 'Trophy' }
];

// 1. Default Real-Life Rewards mode
test('Default shop mode is Real-Life Rewards with Gold Points only and real-life cards visible', () => {
  resetShopViewState();
  const html = renderShopView();

  // Two-option top mode switcher
  assert.match(html, /id="shop-mode-switcher" role="tablist"/);
  assert.match(html, /id="shop-mode-tab-real-life"[^>]*aria-selected="true"/);
  assert.match(html, /id="shop-mode-tab-digital"[^>]*aria-selected="false"/);
  assert.ok(html.includes('Real-Life Rewards'), 'Real-Life Rewards tab label rendered');
  assert.ok(html.includes('Digital Gear'), 'Digital Gear tab label rendered');

  // Mode-scoped currency: Gold Points only (no Habit Coins or Pet Sparks)
  assert.ok(html.includes('id="shop-currency-real-life"'), 'Real-life currency banner rendered');
  assert.ok(html.includes('Gold Points'), 'Gold Points label rendered');
  assert.ok(html.includes('Parent Sign-off Required'), 'Parent Sign-off Required note rendered');
  assert.ok(!html.includes('id="shop-currency-digital"'), 'Digital currency pills hidden in Real-Life mode');
  assert.ok(!html.includes('Habit Coins'), 'Habit Coins hidden in Real-Life mode');
  assert.ok(!html.includes('Pet Sparks'), 'Pet Sparks hidden in Real-Life mode');

  // Default 5 real-life rewards rendered with Request Parent Sign-off buttons
  assert.ok(html.includes('30 Mins Screen Time'), '30 Mins Screen Time card visible');
  assert.ok(html.includes('Friday Movie Night Choice'), 'Friday Movie Night Choice card visible');
  assert.ok(html.includes('Request Parent Sign-off'), 'Request Parent Sign-off button visible');

  // Recently Unlocked carousel & Digital filter bar hidden in Real-Life mode
  assert.ok(!html.includes('Recently Unlocked Stickers & Trophies'), 'Recently Unlocked hidden in Real-Life mode');
  assert.ok(!html.includes('id="shop-category-pill-bar"'), 'Digital filter bar hidden in Real-Life mode');

  // Sort hidden when <= 6 real-life rewards
  assert.ok(!html.includes('id="shop-sort-select"'), 'Sort control hidden when <= 6 real-life rewards');
});

// 2. Real-Life sort control appears only when > 6 rewards
test('Real-Life mode shows sort control when parent has added more than 6 real-life rewards', () => {
  resetShopViewState();
  const origRewards = store.state.realLifeRewards;
  store.state.realLifeRewards = [
    ...origRewards,
    { id: 'extra_6', title: 'Extra Book Choice', costPoints: 30, category: 'Treat' },
    { id: 'extra_7', title: 'Zoo Adventure', costPoints: 200, category: 'Outing' }
  ];
  const html = renderShopView();
  assert.ok(html.includes('id="shop-sort-select"'), 'Sort control visible when > 6 real-life rewards');
  // Cheapest default puts 30-point reward before 200-point reward
  assert.ok(
    html.indexOf('Extra Book Choice') < html.indexOf('Zoo Adventure'),
    'Real-life rewards sorted by costPoints when sort is active'
  );
  store.state.realLifeRewards = origRewards;
});

// 3. Switching to Digital Gear mode via DOM click
test('Switching to Digital Gear displays Habit Coins & Pet Sparks, Recently Unlocked, sort, and 5 filter chips', () => {
  resetShopViewState();
  document.body.innerHTML = renderShopView();
  attachShopListeners();

  const digitalTab = document.getElementById('shop-mode-tab-digital');
  assert.ok(digitalTab, 'Digital Gear tab exists');
  digitalTab.click();

  const html = renderShopView();
  assert.match(html, /id="shop-mode-tab-digital"[^>]*aria-selected="true"/);
  assert.match(html, /id="shop-mode-tab-real-life"[^>]*aria-selected="false"/);

  // Scoped currency: Habit Coins & Pet Sparks only (no Gold Points)
  assert.ok(html.includes('id="shop-currency-digital"'), 'Digital currency pills rendered');
  assert.ok(html.includes('Habit Coins'), 'Habit Coins rendered in Digital Gear mode');
  assert.ok(html.includes('Pet Sparks'), 'Pet Sparks rendered in Digital Gear mode');
  assert.ok(!html.includes('id="shop-currency-real-life"'), 'Real-life currency banner hidden in Digital Gear mode');
  assert.ok(!html.includes('Gold Points'), 'Gold Points hidden in Digital Gear mode');

  // Recently Unlocked & sort control visible in Digital Gear mode
  assert.ok(html.includes('Recently Unlocked Stickers & Trophies'), 'Recently Unlocked visible in Digital Gear mode');
  assert.ok(html.includes('id="shop-sort-select"'), 'Sort control visible in Digital Gear mode');

  // Exactly 5 grouped filter chips
  const pillMatches = html.match(/class="cat-pill-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.equal(pillMatches.length, 5, 'Exactly 5 digital filter chips rendered');
  for (const group of DIGITAL_FILTER_GROUPS) {
    assert.ok(html.includes(`data-cat="${group.id}"`), `Filter chip "${group.id}" rendered`);
  }
  assert.ok(html.includes('All'), 'All chip label rendered');
  assert.ok(html.includes('Battle Gear'), 'Battle Gear chip label rendered');
  assert.ok(html.includes('Hero & Pet'), 'Hero & Pet chip label rendered');
  assert.ok(html.includes('Snacks'), 'Snacks chip label rendered');
  assert.ok(html.includes('Style & Trophies'), 'Style & Trophies chip label rendered');
});

// 4. Zero orphaned items across all 91 digital catalog items and all visible profile themes
test('Every item in DIGITAL_REWARDS_CATALOG maps to exactly one of the 4 specific digital groups with zero orphans', () => {
  const specificGroups = ['battle_gear', 'hero_pet', 'snacks', 'style_trophies'];
  const bucketCounts = Object.fromEntries(specificGroups.map((g) => [g, 0]));
  let totalMatched = 0;

  for (const item of DIGITAL_REWARDS_CATALOG) {
    const group = getDigitalFilterGroup(item);
    assert.ok(specificGroups.includes(group), `Item ${item.id} (${item.category}) mapped to valid group ${group}`);
    const matchingGroups = specificGroups.filter((g) => matchesDigitalFilter(item, g));
    assert.equal(matchingGroups.length, 1, `Item ${item.id} matches exactly 1 specific group`);
    assert.equal(matchesDigitalFilter(item, 'all'), true, `Item ${item.id} matches 'all'`);
    bucketCounts[group]++;
    totalMatched++;
  }

  assert.equal(totalMatched, DIGITAL_REWARDS_CATALOG.length, 'All 91 catalog items accounted for with 0 orphans');
  assert.ok(bucketCounts.battle_gear >= 17, `Battle Gear includes Weapons + Music (${bucketCounts.battle_gear})`);
  assert.ok(bucketCounts.hero_pet >= 29, `Hero & Pet includes Avatar Gear + Pet Gear + Accessories (${bucketCounts.hero_pet})`);
  assert.ok(bucketCounts.snacks >= 14, `Snacks includes all snacks (${bucketCounts.snacks})`);
  assert.ok(bucketCounts.style_trophies >= 31, `Style & Trophies includes Badges + Trophies + Stickers + Loot (${bucketCounts.style_trophies})`);

  // Verify Profile Themes appear in 'all' and 'style_trophies', and NOT in other filters
  setShopMode('digital');
  setShopDigitalFilter('all');
  const allHtml = renderShopView();
  assert.ok(allHtml.includes('Kids Profile Themes'), 'Profile themes appear under All');

  setShopDigitalFilter('style_trophies');
  const styleHtml = renderShopView();
  assert.ok(styleHtml.includes('Kids Profile Themes'), 'Profile themes appear under Style & Trophies');
  const visibleThemes = PROFILE_THEMES.filter((t) => !t.seasonId || t.seasonId === store.getEffectiveSeason());
  for (const theme of visibleThemes) {
    assert.ok(styleHtml.includes(theme.name), `Visible theme "${theme.name}" rendered under Style & Trophies`);
  }

  for (const nonThemeFilter of ['battle_gear', 'hero_pet', 'snacks']) {
    setShopDigitalFilter(nonThemeFilter);
    const filterHtml = renderShopView();
    assert.ok(!filterHtml.includes('Customize your hero profile look!'), `Profile themes hidden under ${nonThemeFilter}`);
  }
});

// 5. Pagination: 12 items initially + Show More reveals 12 additional items per tap
test('All digital filter renders at most 12 item cards initially and Show More reveals 12 more per tap', () => {
  resetShopViewState();
  setShopMode('digital');
  setShopDigitalFilter('all');

  const html1 = renderShopView();
  const cards1 = html1.match(/class="gear-card-item\b/g) || [];
  assert.equal(cards1.length, DIGITAL_PAGE_SIZE, `Initial digital render shows ${DIGITAL_PAGE_SIZE} cards (got ${cards1.length})`);
  assert.ok(html1.includes('id="shop-show-more-btn"'), 'Show More button rendered when > 12 items');

  // Tap Show More
  document.body.innerHTML = html1;
  attachShopListeners();
  document.getElementById('shop-show-more-btn').click();

  const html2 = renderShopView();
  const cards2 = html2.match(/class="gear-card-item\b/g) || [];
  assert.equal(cards2.length, DIGITAL_PAGE_SIZE * 2, `After 1 Show More tap, shows ${DIGITAL_PAGE_SIZE * 2} cards (got ${cards2.length})`);

  // Switching filter resets pagination back to 12
  document.body.innerHTML = html2;
  attachShopListeners();
  const heroPetPill = Array.from(document.querySelectorAll('.cat-pill-btn')).find((b) => b.getAttribute('data-cat') === 'hero_pet');
  assert.ok(heroPetPill, 'Hero & Pet pill exists');
  heroPetPill.click();

  const html3 = renderShopView();
  const cards3 = html3.match(/class="gear-card-item\b/g) || [];
  assert.equal(cards3.length, DIGITAL_PAGE_SIZE, `Switching filter resets page size to ${DIGITAL_PAGE_SIZE} (got ${cards3.length})`);
});

// 6. Existing store actions still wired and functional
test('Real-life redemption, digital gear purchase, theme unlock, weapon equip, and snack feeding work', () => {
  resetShopViewState();
  const activeHero = store.getSelectedHero();
  activeHero.points = 200;
  activeHero.coins = 2000;

  // Redeem real-life reward via button click
  let redeemedId = null;
  const origRedeem = store.redeemRealLifeReward;
  store.redeemRealLifeReward = (id) => {
    redeemedId = id;
    return origRedeem.call(store, id);
  };
  document.body.innerHTML = renderShopView();
  attachShopListeners();
  const redeemBtn = document.querySelector('.redeem-reward-btn');
  assert.ok(redeemBtn, 'Redeem button exists in Real-Life mode');
  redeemBtn.click();
  assert.equal(redeemedId, null, 'First tap arms real-life redeem without calling store.redeemRealLifeReward');
  assert.equal(redeemBtn.dataset.confirmArmed, '1', 'First tap arms redeem button');
  redeemBtn.click();
  assert.ok(Boolean(redeemedId), 'Second tap calls store.redeemRealLifeReward with reward id');
  store.redeemRealLifeReward = origRedeem;

  // Buy digital gear, equip weapon, feed snack, unlock theme
  const buyWeapon = store.buyDigitalGear('weapon_plasma_saber');
  assert.ok(buyWeapon && buyWeapon.success !== false, 'buyDigitalGear succeeds for weapon');
  store.equipHeroWeapon('weapon_plasma_saber');
  assert.equal(store.getEquippedHeroWeapon(), 'weapon_plasma_saber', 'equipHeroWeapon equips weapon');

  const buySnack = store.buyDigitalGear('food_starberry_bites');
  assert.ok(buySnack && buySnack.success !== false, 'buyDigitalGear succeeds for snack');
  const feedSnack = store.feedPetConsumableSnack('food_starberry_bites');
  assert.ok(feedSnack && feedSnack.success !== false, 'feedPetConsumableSnack succeeds');

  store.buyProfileTheme('theme_cyber_knight');
  assert.ok((activeHero.unlockedThemes || []).includes('theme_cyber_knight'), 'buyProfileTheme unlocks theme');
});

resetShopViewState();

console.log(`\n=============================================`);
console.log(`SHOP MODES & FILTERS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);
