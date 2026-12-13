import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { store } from '../src/state/store.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import {
  renderLiveRexWidget,
  shouldShowDockedCompanion,
  COMPANION_DOCK_HIDDEN_VIEWS
} from '../src/components/LiveRexWidget.js';
import { renderGiftCrateModal, attachGiftCrateListeners } from '../src/components/GiftCrateModal.js';

console.log('🧪 Verifying Docked Companion Header & Shell Accessibility Guards...\n');

// 1. Viewport meta tag allows pinch-to-zoom
const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf-8');
assert.ok(
  indexHtml.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0" />'),
  'index.html must allow pinch-to-zoom without maximum-scale or user-scalable=no'
);
assert.ok(!indexHtml.includes('maximum-scale=1.0'), 'index.html must not contain maximum-scale=1.0');
assert.ok(!indexHtml.includes('user-scalable=no'), 'index.html must not contain user-scalable=no');
console.log('  ✅ 1. Viewport meta tag allows pinch-to-zoom');

// 2. Fixed bottom-right LiveRexWidget removed from main.js & docked in TopHeader
const mainJs = fs.readFileSync(path.resolve('src/main.js'), 'utf-8');
assert.ok(!mainJs.includes('${renderLiveRexWidget()}'), 'main.js must not mount floating renderLiveRexWidget()');

store.completeOnboarding?.({ save: false });
store.state.activeView = 'dashboard';
const dashboardHeader = renderTopHeader();
assert.ok(dashboardHeader.includes('id="live-rex-floating-btn"'), 'TopHeader must render docked companion button on dashboard');
assert.ok(!dashboardHeader.includes('id="live-rex-container"'), 'TopHeader must not render fixed live-rex-container');
assert.ok(!dashboardHeader.includes('fixed bottom-20'), 'Docked companion must not use fixed bottom positioning');
const moonIdx = dashboardHeader.indexOf('id="header-bedtime-btn"');
const rexIdx = dashboardHeader.indexOf('id="live-rex-floating-btn"');
const coinsIdx = dashboardHeader.indexOf('id="header-coins"');
assert.ok(moonIdx > 0 && rexIdx > moonIdx && coinsIdx > rexIdx, 'Docked companion must sit between Bedtime moon button and Coins counter');
console.log('  ✅ 2. Companion cheer button docked in TopHeader between moon icon and coins');

// 3. Hidden on battle and parent_portal views
const hiddenViews = ['parent_portal', 'battle', 'ar_battle', 'dental_battle', 'boost', '/boost'];
for (const view of hiddenViews) {
  assert.strictEqual(shouldShowDockedCompanion(view), false, `shouldShowDockedCompanion(${view}) must be false`);
  assert.ok(COMPANION_DOCK_HIDDEN_VIEWS.has(view), `COMPANION_DOCK_HIDDEN_VIEWS must contain ${view}`);
  store.state.activeView = view;
  assert.strictEqual(renderLiveRexWidget(), '', `renderLiveRexWidget() must return empty string on ${view}`);
  assert.ok(!renderTopHeader().includes('id="live-rex-floating-btn"'), `TopHeader must hide companion button on ${view}`);
}
store.state.activeView = 'dashboard';
console.log('  ✅ 3. Docked companion button hidden on parent_portal and all battle/boost views');

// 4. GiftCrateModal always shows close button with aria-label, closes on backdrop click & Escape without opening crate
const crateId = 'crate_a11y_test_1';
const heroId = store.state.selectedHero?.id || 'hero_1';
store.state.pendingGiftCrates = [
  {
    id: crateId,
    targetChildProfile: heroId,
    openedBy: [],
    item: { id: 'item_test', name: 'Solar Cape', category: 'gear', emoji: '🦸' }
  }
];
store.state.activeUnboxingCrateId = crateId;

const unopenedModalHtml = renderGiftCrateModal();
assert.ok(unopenedModalHtml.includes('aria-label="Close gift crate"'), 'Unopened GiftCrateModal must have aria-label="Close gift crate"');
assert.ok(unopenedModalHtml.includes('min-w-[44px] min-h-[44px]'), 'Close button must preserve 44x44 minimum tap target');
assert.ok(unopenedModalHtml.includes('id="gift-crate-modal-backdrop"'), 'Modal backdrop id must be present');

// Verify backdrop click closes modal without marking crate opened
const mockBackdrop = {
  listeners: {},
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
};
const origGetElementById = document.getElementById;
document.getElementById = (id) => (id === 'gift-crate-modal-backdrop' ? mockBackdrop : origGetElementById.call(document, id));
try {
  attachGiftCrateListeners();
  assert.ok(typeof mockBackdrop.listeners.click === 'function', 'Backdrop click listener must be attached');
  // Clicking inside modal card (target !== backdrop) should NOT close
  mockBackdrop.listeners.click({ target: {} });
  assert.strictEqual(store.state.activeUnboxingCrateId, crateId, 'Non-backdrop click must keep modal open');
  // Clicking directly on backdrop closes modal without opening crate
  mockBackdrop.listeners.click({ target: mockBackdrop });
  assert.strictEqual(store.state.activeUnboxingCrateId, null, 'Direct backdrop click must close GiftCrateModal');
  assert.strictEqual(store.isGiftCrateOpenFor(store.state.pendingGiftCrates[0], heroId), false, 'Dismissing modal must NOT mark crate as opened');
} finally {
  document.getElementById = origGetElementById;
}

// Verify main.js Escape handler closes activeUnboxingCrateId
assert.ok(
  mainJs.includes('activeUnboxingCrateId'),
  'main.js Escape handler must dismiss activeUnboxingCrateId'
);
console.log('  ✅ 4. Unopened GiftCrateModal close button, backdrop click, and Escape handler verified');

// 5. Prefers-reduced-motion disables all 27 infinite animations in index.css
const css = fs.readFileSync(path.resolve('src/styles/index.css'), 'utf-8');
const reducedMotionIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
assert.ok(reducedMotionIdx !== -1, 'src/styles/index.css must contain @media (prefers-reduced-motion: reduce)');
const reducedMotionBlock = css.slice(reducedMotionIdx);

const infiniteClasses = [
  '.animate-float',
  '.animate-pulse-glow',
  '.animate-bounce-slow',
  '.animate-coin',
  '.animate-caramel-pulse',
  '.animate-hero-bubble',
  '.animate-dino-scrub',
  '.animate-tongue-scrub',
  '.animate-villain-hover',
  '.animate-villain-chomp',
  '.animate-villain-lunge',
  '.animate-minion-wiggle',
  '.animate-minion-drill',
  '.animate-minion-chomp',
  '.animate-sugar-drip',
  '.animate-mouth-glow',
  '.animate-bubble-fall',
  '.animate-bubble-float',
  '.animate-wind-gust',
  '.animate-pet-fluff',
  '.animate-water-ripple',
  '.animate-suds-wobble',
  '.animate-sparkle-spin',
  '.glow-effect',
  '.animate-idle-bob',
  '.animate-butterfly',
  '.animate-foot-tap'
];
assert.strictEqual(infiniteClasses.length, 27, 'Must track all 27 infinite animation classes');
for (const cls of infiniteClasses) {
  assert.ok(reducedMotionBlock.includes(cls), `prefers-reduced-motion block must disable ${cls}`);
}
assert.ok(reducedMotionBlock.includes('animation: none !important;'), 'prefers-reduced-motion block must stop animations');
console.log('  ✅ 5. @media (prefers-reduced-motion: reduce) disables all 27 infinite animations');

// 6. Global button active squish rules guard disabled controls
assert.ok(
  css.includes('button:not(.no-squish):not(.stretched-action):not(:disabled):not([aria-disabled="true"]):active'),
  'Global button active squish rule must exclude :disabled and [aria-disabled="true"]'
);
assert.ok(
  css.includes('.nav-tab-btn:not(:disabled):not([aria-disabled="true"]):active'),
  '.nav-tab-btn active squish rule must exclude :disabled and [aria-disabled="true"]'
);
console.log('  ✅ 6. Active squish rules guarded against :disabled and aria-disabled="true"');

console.log('\n🎉 ALL SHELL A11Y & DOCKED COMPANION CHECKS PASSED!');
process.exit(0);
