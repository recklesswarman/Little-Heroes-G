// Verifies Rewards & Shop sub-tabs, filtered catalog counts, and per-item auto-save with rollback.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { TOY_ITEMS } from '../src/data/toyItems.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  resetRewardsPricingStateForTest
} from '../src/views/ParentPortalView.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🛍️ --- Verifying Rewards & Shop Sub-Tabs, Catalog Filters & Per-Item Auto-Save --- 🛍️');

await test('Rewards & Shop renders two sub-tabs (Real-Life Rewards and Digital Shop & Themes) and preserves studio deep link', () => {
  resetRewardsPricingStateForTest();
  setActiveAdminTab('rewards');
  const html = renderParentPortalView();
  assert.ok(html.includes('id="admin-subtab-bar"'), 'sub-tab bar renders in Rewards & Shop');
  assert.ok(html.includes('id="admin-tab-rewards"') && html.includes('Real-Life Rewards'), 'Real-Life Rewards sub-tab present');
  assert.ok(html.includes('id="admin-tab-pricing"') && html.includes('Digital Shop & Themes'), 'Digital Shop & Themes sub-tab present');
  assert.ok(html.includes('data-admin-subtab="rewards"') && html.includes('data-admin-subtab="pricing"'), 'sub-tab data attributes match LEGACY_TAB_MAP');

  setActiveAdminTab('studio');
  const studioHtml = renderParentPortalView();
  assert.ok(!studioHtml.includes('id="admin-subtab-bar"'), 'legacy studio view hides sub-tab bar');
});

await test('Real-Life Rewards renders each reward once with inline Gold Points input and two-tap delete button', () => {
  resetRewardsPricingStateForTest();
  setActiveAdminTab('rewards');
  const html = renderParentPortalView();
  const rewards = store.getState().realLifeRewards || [];
  assert.ok(rewards.length >= 1, 'at least one real-life reward exists');

  const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1;
  for (const r of rewards) {
    const priceCount = countOccurrences(html, `data-pricing-reallife-id="${r.id}"`);
    assert.equal(priceCount, 1, `reward ${r.id} renders exactly one inline price input (no duplicate grid)`);
    const deleteCount = countOccurrences(html, `data-delete-reward-id="${r.id}"`);
    assert.equal(deleteCount, 1, `reward ${r.id} renders exactly one delete button`);
  }
  assert.ok(!html.includes('id="admin-save-pricing-btn"'), 'bulk Save All Pricing button is removed');
});

await test('Digital Shop & Themes renders search bar, All + 10 gear categories + Profile Themes with accurate counts, and defaults to focused Weapons view', () => {
  resetRewardsPricingStateForTest();
  setActiveAdminTab('pricing');
  const state = store.getState();
  const gearCount = state.digitalGear.length;
  const themeCount = state.profileThemes.length;
  // 91 older items, and the new ones that each pull request adds.
  const added = (cat) => TOY_ITEMS.filter((i) => i.category === cat).length;
  assert.equal(gearCount, 91 + TOY_ITEMS.length, 'catalog has the 91 older items and the new ones');
  assert.equal(themeCount, 10, 'catalog has 10 profile themes');

  const html = renderParentPortalView();
  assert.ok(html.includes('id="pricing-catalog-search"'), 'search input rendered');
  assert.ok(html.includes(`All (${gearCount + themeCount})`), 'All pill shows the total count');
  for (const [cat, older] of [
    ['Weapons', 15],
    ['Snacks', 14],
    ['Pet Gear', 10],
    ['Accessories', 10],
    ['Avatar Gear', 9],
    ['Trophies', 9],
    ['Badges', 8],
    ['Stickers', 7],
    ['Loot', 7],
    ['Music', 2]
  ]) {
    const expectedCount = older + added(cat);
    assert.ok(html.includes(`${cat} (${expectedCount})`), `category pill shows ${cat} (${expectedCount})`);
  }
  assert.ok(html.includes(`Profile Themes (${themeCount})`), 'Profile Themes pill shows count (10)');

  // Focused default view should NOT render every gear card at once
  const renderedGearInputs = html.match(/data-pricing-digital-id="/g) || [];
  assert.equal(renderedGearInputs.length, 15 + added('Weapons'), 'default Weapons view renders only the weapons');
});

await test('targeted store single-item pricing methods persist quietly without showReward modal and enforce bounds', () => {
  let rewardModalCalls = 0;
  const origShowReward = store.showReward;
  store.showReward = () => {
    rewardModalCalls++;
  };

  try {
    const reward = store.getState().realLifeRewards[0];
    const origRewardCost = reward.costPoints;
    const badReward = store.updateRealLifeRewardPrice(reward.id, 0);
    assert.equal(badReward.ok, false, 'rejects Gold Points < 1');
    assert.equal(reward.costPoints, origRewardCost, 'unchanged on invalid Gold Points');

    const goodReward = store.updateRealLifeRewardPrice(reward.id, origRewardCost + 15);
    assert.equal(goodReward.ok, true, 'accepts valid Gold Points');
    assert.equal(reward.costPoints, origRewardCost + 15, 'updates real-life reward price');

    const gear = store.getState().digitalGear[0];
    const origGearCoins = gear.costCoins;
    const origGearBonus = gear.statBonusPercent ?? 15;
    const origGearType = gear.statBonusType || 'coin_boost';

    assert.equal(store.updateDigitalGearPricing(gear.id, { costCoins: 0 }).ok, false, 'rejects gear coins < 1');
    assert.equal(store.updateDigitalGearPricing(gear.id, { costCoins: 5001 }).ok, false, 'rejects gear coins > 5000');
    assert.equal(store.updateDigitalGearPricing(gear.id, { statBonusPercent: -5 }).ok, false, 'rejects stat bonus < 0');
    assert.equal(store.updateDigitalGearPricing(gear.id, { statBonusPercent: 205 }).ok, false, 'rejects stat bonus > 200');
    assert.equal(store.updateDigitalGearPricing(gear.id, { statBonusType: 'invalid_type' }).ok, false, 'rejects unknown bonus type');

    assert.equal(store.updateDigitalGearPricing(gear.id, { costCoins: 325 }).ok, true, 'accepts valid gear coins');
    assert.equal(store.updateDigitalGearPricing(gear.id, { statBonusPercent: 0 }).ok, true, 'accepts 0% stat bonus');
    assert.equal(store.updateDigitalGearPricing(gear.id, { statBonusPercent: 120, statBonusType: 'damage_boost' }).ok, true, 'accepts valid stat bonus and type');
    assert.equal(gear.costCoins, 325);
    assert.equal(gear.statBonusPercent, 120);
    assert.equal(gear.statBonusType, 'damage_boost');

    const theme = store.getState().profileThemes[0];
    const origThemeCoins = theme.costCoins;
    assert.equal(store.updateProfileThemePrice(theme.id, 0).ok, false, 'rejects theme coins < 1');
    assert.equal(store.updateProfileThemePrice(theme.id, 444).ok, true, 'accepts valid theme coins');
    assert.equal(theme.costCoins, 444);

    assert.equal(rewardModalCalls, 0, 'targeted auto-save methods never trigger showReward modal');

    // Restore original values
    store.updateRealLifeRewardPrice(reward.id, origRewardCost);
    store.updateDigitalGearPricing(gear.id, { costCoins: origGearCoins, statBonusPercent: origGearBonus, statBonusType: origGearType });
    store.updateProfileThemePrice(theme.id, origThemeCoins);
  } finally {
    store.showReward = origShowReward;
  }
});

await test('per-item auto-save rolls back input and state on rejected async save', async () => {
  resetRewardsPricingStateForTest();
  const reward = store.getState().realLifeRewards[0];
  const origCost = reward.costPoints;

  // Build minimal mock DOM elements matching ParentPortalView hooks
  const statusEl = {
    id: `pricing-feedback-reallife-${String(reward.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    className: 'pricing-card-status',
    innerHTML: '',
    getAttribute(attr) {
      return attr === 'data-pricing-feedback-key' ? `reallife:${reward.id}` : null;
    }
  };
  const listeners = {};
  const attrs = { 'data-pricing-reallife-id': reward.id };
  const inputEl = {
    value: String(origCost),
    classList: { add() {}, remove() {} },
    getAttribute(k) { return attrs[k] ?? null; },
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(evt, fn) { listeners[evt] = fn; }
  };

  const origGetById = document.getElementById;
  const origQueryAll = document.querySelectorAll;
  const origUpdate = store.updateRealLifeRewardPrice;

  document.getElementById = (id) => (id === statusEl.id ? statusEl : null);
  document.querySelectorAll = (sel) => {
    if (sel === '[data-pricing-reallife-id]') return [inputEl];
    if (sel === '.pricing-card-status') return [statusEl];
    return [];
  };

  store.updateRealLifeRewardPrice = () => Promise.reject(new Error('network down'));

  try {
    setActiveAdminTab('rewards');
    attachParentPortalListeners();
    assert.equal(typeof listeners.change, 'function', 'change listener attached to real-life price input');

    // Trigger valid value whose persistence rejects
    inputEl.value = String(origCost + 25);
    listeners.change({ target: inputEl });
    assert.ok(statusEl.innerHTML.includes('Saving...'), 'shows Saving... while promise is pending');

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(inputEl.value, String(origCost), 'input rolls back to prior value on rejected save');
    assert.equal(reward.costPoints, origCost, 'store state rolls back to prior value on rejected save');
    assert.equal(attrs['aria-invalid'], 'true', 'sets aria-invalid on failed input');
    assert.ok(statusEl.innerHTML.includes('Restored the previous value'), 'shows inline rollback error on card');
  } finally {
    document.getElementById = origGetById;
    document.querySelectorAll = origQueryAll;
    store.updateRealLifeRewardPrice = origUpdate;
  }
});

await test('store.updateAllPricing remains backward-compatible', () => {
  const reward = store.getState().realLifeRewards[0];
  const origCost = reward.costPoints;
  const origShowReward = store.showReward;
  store.showReward = () => {};
  try {
    store.updateAllPricing({ [reward.id]: origCost + 5 }, {}, {});
    assert.equal(reward.costPoints, origCost + 5, 'updateAllPricing still updates realLifeRewards');
    store.updateAllPricing({ [reward.id]: origCost }, {}, {});
  } finally {
    store.showReward = origShowReward;
  }
});

console.log(`\n📊 Rewards & Shop Sub-Tabs Verification: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
