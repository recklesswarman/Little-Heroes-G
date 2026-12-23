/**
 * Verification suite: Shared two-tap purchase confirmation across kid shops
 * (ShopView, PetSanctuaryView, HeroHQView) + affordability disabled states +
 * removal of redundant 24x24px .shop-inspect-item-btn.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store, PET_PRICE_COINS } from '../src/state/store.js';
import {
  renderShopView,
  attachShopListeners,
  setShopMode,
  setShopVisibleDigitalCount,
  resetShopViewState
} from '../src/views/ShopView.js';
import {
  renderPetSanctuaryView,
  attachPetSanctuaryListeners
} from '../src/views/PetSanctuaryView.js';
import {
  renderHeroHQView,
  attachHeroHQListeners
} from '../src/views/HeroHQView.js';
import {
  attachTwoTapConfirm,
  formatPurchaseConfirmLabel
} from '../src/utils/twoTapConfirm.js';
import { attachTwoTapConfirm as parentPortalReExport } from '../src/views/ParentPortalView.js';
import { initLiveRegions, LIVE_REGION_POLITE_ID } from '../src/utils/liveAnnouncer.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
  }
}

function findCancelBtn(el) {
  const parent = el.parentNode || el.parentElement;
  if (!parent || !Array.isArray(parent.children)) return null;
  return parent.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1') || null;
}

function withFakeIntervals(fn) {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const intervals = new Map();
  let nextId = 1;
  globalThis.setInterval = (cb, ms) => {
    const id = nextId++;
    intervals.set(id, { cb, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    intervals.delete(id);
  };
  try {
    fn({
      intervals,
      tickAll: (times = 1) => {
        for (let i = 0; i < times; i += 1) {
          for (const [, entry] of Array.from(intervals.entries())) {
            entry.cb();
          }
        }
      }
    });
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
}

// Seed a test hero
const hero = store.addHero({ name: 'ShopGuardKid' });
store.switchHero(hero.id);
store.updateParentSettings({ timerMode: 'standard' });
initLiveRegions();

console.log('\nVerifying shared two-tap purchase confirmation across kid shops...\n');

// 1. Shared module export & ParentPortalView backward-compat re-export
test('attachTwoTapConfirm is extracted to src/utils/twoTapConfirm.js and re-exported by ParentPortalView', () => {
  assert.equal(typeof attachTwoTapConfirm, 'function');
  assert.equal(parentPortalReExport, attachTwoTapConfirm);
  assert.equal(formatPurchaseConfirmLabel({ coins: 50 }), 'Confirm 50 Coins');
  assert.equal(formatPurchaseConfirmLabel({ coins: 50, sparks: 2 }), 'Confirm 50 Coins + 2 Sparks');
  assert.equal(formatPurchaseConfirmLabel({ sparks: 3 }), 'Confirm 3 Sparks');
  assert.equal(formatPurchaseConfirmLabel({ points: 25 }), 'Confirm 25 Points');
  assert.equal(formatPurchaseConfirmLabel({ coins: 0 }), 'Confirm Free');
});

// 2. ShopView: no .shop-inspect-item-btn, card primary button opens inspect modal,
//    arming .buy-gear-btn stops propagation and never opens inspect modal or deducts coins
test('ShopView removes .shop-inspect-item-btn and protects .buy-gear-btn with two-tap confirm', () => {
  resetShopViewState();
  setShopMode('digital');
  const h = store.getSelectedHero();
  h.coins = 500;
  h.inventory = [];

  const html = renderShopView();
  assert.equal(html.includes('shop-inspect-item-btn'), false, 'No .shop-inspect-item-btn should render');
  assert.ok(html.includes('gear-card-primary-btn'), 'Stretched-link .gear-card-primary-btn remains');

  document.body.innerHTML = html;
  attachShopListeners();

  const buyBtn = Array.from(document.querySelectorAll('.buy-gear-btn')).find(
    (b) => b.getAttribute('data-shop-action') === 'buy'
  );
  assert.ok(buyBtn, 'Expected at least one purchasable .buy-gear-btn');

  const coinsBefore = h.coins;
  const itemId = buyBtn.getAttribute('data-buy-gear-id');
  const costCoins = Number(buyBtn.getAttribute('data-cost-coins') || 0);

  // Verify stopPropagation is called on click
  let stopPropCalled = false;
  buyBtn.dispatchEvent({
    type: 'click',
    target: buyBtn,
    stopPropagation() { stopPropCalled = true; }
  });
  assert.equal(stopPropCalled, true, 'Arming card buy button must call stopPropagation()');
  assert.equal(h.coins, coinsBefore, 'First tap must not deduct coins');
  assert.equal(buyBtn.dataset.confirmArmed, '1', 'Button must be armed after first tap');
  assert.ok(buyBtn.textContent.includes('Confirm'), `Armed label should include Confirm (got: ${buyBtn.textContent})`);
  if (costCoins > 0) {
    assert.ok(buyBtn.textContent.includes(String(costCoins)), `Armed label should include cost ${costCoins}`);
  }

  const cancelBtn = findCancelBtn(buyBtn);
  assert.ok(cancelBtn, 'Inline Cancel button must be mounted');
  assert.ok(
    cancelBtn.className.includes('min-h-[44px]') && cancelBtn.className.includes('min-w-[44px]'),
    'Cancel button must meet 44x44px touch target'
  );

  // Cancel disarms with zero balance change
  cancelBtn.click();
  assert.equal(buyBtn.dataset.confirmArmed, undefined, 'Cancel must disarm button');
  assert.equal(h.coins, coinsBefore, 'Cancel must not change balance');

  // Re-arm and confirm on second tap
  buyBtn.click();
  assert.equal(h.coins, coinsBefore, 'Re-arming must not deduct coins');
  buyBtn.click();
  assert.equal(h.coins, coinsBefore - costCoins, 'Second tap must deduct exact coin cost');
  assert.ok(
    (h.inventory || []).includes(itemId) || (h.consumables && h.consumables[itemId]),
    'Second tap must grant purchased item'
  );

  // Tapping card primary button opens 3D inspect modal
  const primaryBtn = document.querySelector('.gear-card-primary-btn');
  assert.ok(primaryBtn, 'Card primary button exists');
  primaryBtn.click();
  const modalHtml = renderShopView();
  assert.ok(modalHtml.includes('shop-inspect-modal-backdrop'), 'Clicking .gear-card-primary-btn opens inspect modal');
  resetShopViewState();
});

// 3. ShopView: unowned .shop-theme-btn requires two taps; owned .shop-theme-btn stays single-tap
test('ShopView requires two taps for unowned themes and keeps owned theme equip single-tap', () => {
  resetShopViewState();
  setShopMode('digital');
  const h = store.getSelectedHero();
  h.coins = 500;
  const themes = store.getState().profileThemes || [];
  assert.ok(themes.length >= 2, 'Expected at least 2 profile themes');
  h.unlockedThemes = [themes[0].id];
  h.equippedProfileTheme = '';

  document.body.innerHTML = renderShopView();
  attachShopListeners();

  // Owned theme equips on single tap
  const ownedThemeBtn = Array.from(document.querySelectorAll('.shop-theme-btn')).find(
    (b) => b.getAttribute('data-theme-owned') === '1'
  );
  assert.ok(ownedThemeBtn, 'Owned theme Equip button exists');
  const ownedThemeId = ownedThemeBtn.getAttribute('data-theme-id');
  ownedThemeBtn.click();
  assert.equal(h.equippedProfileTheme, ownedThemeId, 'Owned theme equips on single tap');

  // Unowned theme requires two taps
  const unownedThemeBtn = Array.from(document.querySelectorAll('.shop-theme-btn')).find(
    (b) => b.getAttribute('data-theme-owned') !== '1'
  );
  assert.ok(unownedThemeBtn, 'Unowned theme Unlock button exists');
  const themeId = unownedThemeBtn.getAttribute('data-theme-id');
  const themeCost = Number(unownedThemeBtn.getAttribute('data-theme-cost') || 0);
  const coinsBefore = h.coins;

  unownedThemeBtn.click();
  assert.equal(h.coins, coinsBefore, 'First tap on unowned theme must not deduct coins');
  assert.equal(unownedThemeBtn.dataset.confirmArmed, '1');
  assert.ok(unownedThemeBtn.textContent.includes(`Confirm ${themeCost} Coins`));

  unownedThemeBtn.click();
  assert.equal(h.coins, coinsBefore - themeCost, 'Second tap deducts exact theme cost');
  assert.ok((h.unlockedThemes || []).includes(themeId), 'Second tap unlocks theme');
  resetShopViewState();
});

// 4. ShopView: owning gear keeps Equip single-tap
test('ShopView keeps equipping owned non-snack gear single-tap', () => {
  resetShopViewState();
  setShopMode('digital');
  setShopVisibleDigitalCount(200);
  const h = store.getSelectedHero();
  h.coins = 500;
  const catalog = store.getShopCatalog({ hero: h, visibleOnly: true });
  const equippable = catalog.find(
    (item) =>
      item.category !== 'Weapons' &&
      item.category !== 'Snacks' &&
      item.category !== 'Badges' &&
      item.category !== 'Trophies' &&
      item.category !== 'Stickers' &&
      item.subCategory !== 'food' &&
      item.subCategory !== 'weapon' &&
      item.usageType !== 'single_use' &&
      item.usageType !== 'multi_use'
  );
  assert.ok(equippable, 'Found an equippable digital gear item');
  h.inventory = [equippable.id];
  h.equippedGear = [];
  h.equippedPetGear = {};

  document.body.innerHTML = renderShopView();
  attachShopListeners();

  const equipBtn = Array.from(document.querySelectorAll('.buy-gear-btn')).find(
    (b) => b.getAttribute('data-buy-gear-id') === equippable.id
  );
  assert.ok(equipBtn, 'Equip button renders for owned gear');
  assert.equal(equipBtn.getAttribute('data-shop-action'), 'equip');

  let calledBuy = 0;
  const origBuy = store.buyDigitalGear;
  store.buyDigitalGear = (id) => {
    calledBuy += 1;
    return origBuy.call(store, id);
  };
  try {
    equipBtn.click();
    assert.equal(calledBuy, 1, 'Equipping owned gear executes on a single tap');
    assert.equal(equipBtn.dataset.confirmArmed, undefined, 'Equip button must not arm');
  } finally {
    store.buyDigitalGear = origBuy;
  }
  resetShopViewState();
});

// 5. PetSanctuaryView: unaffordable wardrobe & pet buttons render disabled with shortage label;
//    affordable buttons require two taps; Escape disarms cleanly
test('PetSanctuaryView disables unaffordable wardrobe/pet buttons and guards affordable ones with two-tap confirm', () => {
  const h = store.getSelectedHero();
  h.coins = 10;
  h.unlockedPetIds = ['1'];
  h.activePetId = '1';

  // Wardrobe unaffordable
  store.openSanctuaryDrawer('wardrobe');
  const wardrobeHtml = renderPetSanctuaryView();
  assert.ok(wardrobeHtml.includes('Need '), 'Wardrobe shortage label renders when unaffordable');
  document.body.innerHTML = wardrobeHtml;
  attachPetSanctuaryListeners();
  const disabledWardrobeBtn = Array.from(document.querySelectorAll('.buy-wardrobe-gear-btn')).find((b) => b.disabled);
  assert.ok(disabledWardrobeBtn, 'Unaffordable wardrobe button must render disabled');
  disabledWardrobeBtn.click();
  assert.equal(disabledWardrobeBtn.dataset.confirmArmed, undefined, 'Disabled wardrobe button must not arm');

  // Roster unaffordable
  store.openSanctuaryDrawer('roster');
  const rosterUnaffordableHtml = renderPetSanctuaryView();
  assert.ok(
    rosterUnaffordableHtml.includes(`Need ${PET_PRICE_COINS - 10} more 🪙`),
    'Pet shortage label shows exact deficit'
  );
  document.body.innerHTML = rosterUnaffordableHtml;
  attachPetSanctuaryListeners();
  const disabledPetBtn = Array.from(document.querySelectorAll('.unlock-sanctuary-pet-btn')).find((b) => b.disabled);
  assert.ok(disabledPetBtn, 'Unaffordable pet unlock button must render disabled');
  disabledPetBtn.click();
  assert.equal(disabledPetBtn.dataset.confirmArmed, undefined, 'Disabled pet button must not arm');

  // Roster affordable -> two-tap
  h.coins = 300;
  document.body.innerHTML = renderPetSanctuaryView();
  attachPetSanctuaryListeners();
  const unlockBtn = Array.from(document.querySelectorAll('.unlock-sanctuary-pet-btn')).find((b) => !b.disabled);
  assert.ok(unlockBtn, 'Affordable pet unlock button renders enabled');
  const petId = unlockBtn.getAttribute('data-pet-id');
  const coinsBefore = h.coins;

  unlockBtn.click();
  assert.equal(h.coins, coinsBefore, 'First tap on pet unlock must not spend coins');
  assert.equal(unlockBtn.dataset.confirmArmed, '1');
  assert.ok(unlockBtn.textContent.includes(`Confirm ${PET_PRICE_COINS} Coins`));

  // Escape disarms
  unlockBtn.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(unlockBtn.dataset.confirmArmed, undefined, 'Escape must disarm pet unlock');
  assert.equal(h.coins, coinsBefore, 'Escape must leave coins unchanged');

  // Re-arm and confirm on second tap
  unlockBtn.click();
  unlockBtn.click();
  assert.equal(h.coins, coinsBefore - PET_PRICE_COINS, 'Second tap deducts PET_PRICE_COINS');
  assert.equal(store.isPetUnlocked(petId), true, 'Second tap unlocks pet');

  store.closeSanctuaryDrawer();
});

// 6. HeroHQView: .hq-unlock-item-btn requires two taps; .hq-equip-item-btn stays single-tap
test('HeroHQView guards .hq-unlock-item-btn with two-tap confirm and keeps .hq-equip-item-btn single-tap', () => {
  const h = store.getSelectedHero();
  h.coins = 500;
  store.setHQRedecorateDrawer(true, 'bed');

  document.body.innerHTML = renderHeroHQView();
  attachHeroHQListeners();

  const unlockBtn = Array.from(document.querySelectorAll('.hq-unlock-item-btn')).find((b) => !b.disabled);
  assert.ok(unlockBtn, 'Affordable HQ furniture unlock button exists');
  const costCoins = Number(unlockBtn.getAttribute('data-cost-coins') || 0);
  const coinsBefore = h.coins;

  unlockBtn.click();
  assert.equal(h.coins, coinsBefore, 'First tap on HQ furniture unlock must not spend coins');
  assert.equal(unlockBtn.dataset.confirmArmed, '1');
  if (costCoins > 0) {
    assert.ok(unlockBtn.textContent.includes(`Confirm ${costCoins} Coins`));
  }

  unlockBtn.click();
  assert.equal(h.coins, coinsBefore - costCoins, 'Second tap on HQ furniture unlock deducts exact cost');
  store.setHQRedecorateDrawer(false);
});

// 7. Timer modes (standard expiry, extended 10x, off) and live region announcement
test('attachTwoTapConfirm respects standard, extended, and off timer modes and announces politely', () => {
  withFakeIntervals(({ intervals, tickAll }) => {
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Buy Now';
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    let confirmed = 0;
    attachTwoTapConfirm(btn, () => { confirmed += 1; }, {
      windowMs: 4000,
      armedLabel: 'Confirm 50 Coins'
    });

    // Standard mode expires after 4 ticks (4s)
    store.updateParentSettings({ timerMode: 'standard' });
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    tickAll(5);
    assert.equal(btn.dataset.confirmArmed, undefined, 'Standard timer expiry disarms button');
    assert.equal(confirmed, 0, 'Expiry must not run action');

    // Extended mode (10x = 40s) stays armed after 5 ticks
    store.updateParentSettings({ timerMode: 'extended' });
    btn.click();
    tickAll(5);
    assert.equal(btn.dataset.confirmArmed, '1', 'Extended timer must stay armed after 5s');
    const cancelBtn = findCancelBtn(btn);
    assert.ok(cancelBtn, 'Inline Cancel button mounted in extended mode');
    cancelBtn.click();
    assert.equal(btn.dataset.confirmArmed, undefined);

    // Off mode schedules no interval
    store.updateParentSettings({ timerMode: 'off' });
    btn.click();
    assert.equal(intervals.size, 0, 'Off timer mode must not schedule auto-disarm');
    assert.ok(document.getElementById(LIVE_REGION_POLITE_ID), 'Polite live region exists');

    btn.click();
    assert.equal(confirmed, 1, 'Second tap in off mode executes action');

    wrap.remove();
    store.updateParentSettings({ timerMode: 'standard' });
  });
});

console.log(`\n=============================================`);
console.log(`SHOP TWO-TAP CONFIRM: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);
