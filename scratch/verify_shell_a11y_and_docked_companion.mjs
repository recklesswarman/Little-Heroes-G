import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { store } from '../src/state/store.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import {
  shouldShowDockedCompanion,
  COMPANION_DOCK_HIDDEN_VIEWS,
  setLoadedLiveRexModule,
  getLoadedLiveRexModule
} from '../src/components/liveRexShell.js';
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

// 2. Fixed bottom-right LiveRexWidget removed from main.js & docked in TopHeader,
//    with LiveRexWidget.js still lazy (a light placeholder until it loads).
const mainJs = fs.readFileSync(path.resolve('src/main.js'), 'utf-8');
const topHeaderSrc = fs.readFileSync(path.resolve('src/components/TopHeader.js'), 'utf-8');
assert.ok(!mainJs.includes('${liveRexHtml}') && !mainJs.includes('${renderLiveRexWidget()}'), 'main.js must not mount a floating companion overlay');
assert.ok(!/from\s+['"]\.\/LiveRexWidget\.js['"]/.test(topHeaderSrc), 'TopHeader must not statically import LiveRexWidget.js (keeps it out of the first-load bundle)');
assert.ok(mainJs.includes('attachLiveRexShellListener(renderApp)') && mainJs.includes('liveRexMod.attachLiveRexWidgetListeners()'),
  'main.js wires the lazy placeholder tap and the loaded widget listeners');

store.completeOnboarding?.({ save: false });
store.state.activeView = 'dashboard';
const savedLiveRexMod = getLoadedLiveRexModule();
setLoadedLiveRexModule(null);

function checkDockedHeader(label) {
  const header = renderTopHeader();
  assert.ok(header.includes('id="live-rex-floating-btn"'), `${label}: TopHeader renders the docked companion button on dashboard`);
  assert.ok(!header.includes('id="live-rex-container"'), `${label}: no fixed live-rex-container`);
  assert.ok(!/class="[^"]*\bfixed\b[^"]*"[^>]*id="live-rex|id="live-rex-floating-btn"[^>]*class="[^"]*\bfixed\b/.test(header), `${label}: docked button is not fixed-positioned`);
  const moonIdx = header.indexOf('id="header-bedtime-btn"');
  const rexIdx = header.indexOf('id="live-rex-floating-btn"');
  const coinsIdx = header.indexOf('id="header-coins"');
  assert.ok(moonIdx > 0 && rexIdx > moonIdx && coinsIdx > rexIdx, `${label}: companion sits between the Bedtime button and the coins`);
  // Small phones: the header already holds profile, HQ, Bedtime, coins, sound and parent
  // buttons, so the companion is only shown from 375px up, at the header's 44px size.
  const dock = header.match(/<div id="header-companion-dock" class="([^"]*)">/);
  assert.ok(dock, `${label}: companion wrapped in #header-companion-dock`);
  assert.ok(/(^|\s)hidden(\s|$)/.test(dock[1]) && dock[1].includes('min-[375px]:flex'), `${label}: hidden below 375px`);
  const btnClass = header.match(/id="live-rex-floating-btn"[\s\S]*?class="([^"]*)"/)[1];
  assert.ok(btnClass.includes('w-11 h-11 min-w-[44px] min-h-[44px]'), `${label}: 44x44 tap target like the other header buttons`);
  assert.ok(!/\bmin-[wh]-lg\b/.test(header), `${label}: no container-size min-w-lg/min-h-lg (32rem) classes`);
  return header;
}
const placeholderHeader = checkDockedHeader('placeholder');
assert.ok(!placeholderHeader.includes('floating-mascot-skeletal-canvas'), 'before LiveRexWidget.js loads, the header shows the light placeholder');

const liveRexModule = await import('../src/components/LiveRexWidget.js');
setLoadedLiveRexModule(liveRexModule);
const loadedHeader = checkDockedHeader('loaded');
assert.ok(loadedHeader.includes('floating-mascot-skeletal-canvas'), 'after it loads, the header shows the skeletal companion face');
console.log('  ✅ 2. Companion cheer docked in TopHeader (lazy placeholder, then loaded widget), 44px, hidden below 375px');

// 3. Hidden on battle and parent_portal views, and on the first-quest dashboard (DashboardView docks it there)
const hiddenViews = ['parent_portal', 'battle', 'ar_battle', 'dental_battle', 'boost', '/boost'];
for (const view of hiddenViews) {
  assert.strictEqual(shouldShowDockedCompanion(view), false, `shouldShowDockedCompanion(${view}) must be false`);
  assert.ok(COMPANION_DOCK_HIDDEN_VIEWS.has(view), `COMPANION_DOCK_HIDDEN_VIEWS must contain ${view}`);
  store.state.activeView = view;
  assert.strictEqual(liveRexModule.renderLiveRexWidget(), '', `renderLiveRexWidget() must return empty string on ${view}`);
  assert.ok(!renderTopHeader().includes('id="live-rex-floating-btn"'), `TopHeader must hide companion button on ${view}`);
}
store.state.activeView = 'dashboard';
const origFirstQuest = store.isOnboardingFirstQuest;
store.isOnboardingFirstQuest = () => true;
try {
  assert.ok(!renderTopHeader().includes('id="live-rex-floating-btn"'), 'first-quest dashboard: header leaves the companion to DashboardView');
} finally {
  store.isOnboardingFirstQuest = origFirstQuest;
}
setLoadedLiveRexModule(savedLiveRexMod);
console.log('  ✅ 3. Docked companion button hidden on parent_portal, all battle/boost views, and the first-quest dashboard header');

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

// 5. prefers-reduced-motion stops every infinite animation defined in the stylesheets.
//    The list is read from the CSS itself, so a new looping animation that is not
//    added to the reduced-motion block fails here; a block entry with no definition
//    (a dead selector) fails too.
const stylesDir = path.resolve('src/styles');
const css = fs.readFileSync(path.join(stylesDir, 'index.css'), 'utf-8');
const allCss = fs.readdirSync(stylesDir).filter((n) => n.endsWith('.css'))
  .map((n) => fs.readFileSync(path.join(stylesDir, n), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, ''))
  .join('\n');
const reducedMotionIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
assert.ok(reducedMotionIdx !== -1, 'src/styles/index.css must contain @media (prefers-reduced-motion: reduce)');
const reducedMotionCss = css.slice(reducedMotionIdx).replace(/\/\*[\s\S]*?\*\//g, '');
const stoppedSelectors = new Set();
for (const m of reducedMotionCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  if (/animation\s*:\s*none\s*!important/.test(m[2])) {
    m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((sel) => stoppedSelectors.add(sel));
  }
}
const outsideReduced = allCss.replace(css.slice(reducedMotionIdx).replace(/\/\*[\s\S]*?\*\//g, ''), '');
const loopingSelectors = new Set();
for (const m of outsideReduced.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
  if (/animation(-iteration-count)?\s*:[^;]*\binfinite\b/.test(m[2])) {
    m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((sel) => loopingSelectors.add(sel));
  }
}
assert.ok(loopingSelectors.size > 0, 'found the looping animations in src/styles');
for (const sel of loopingSelectors) {
  assert.ok(stoppedSelectors.has(sel), `prefers-reduced-motion block must stop the infinite animation on ${sel}`);
}
const TAILWIND_LOOPS = new Set(['.animate-spin', '.animate-ping', '.animate-pulse', '.animate-bounce']);
for (const sel of stoppedSelectors) {
  if (sel === '*' || sel.startsWith('*')) continue;
  assert.ok(loopingSelectors.has(sel) || TAILWIND_LOOPS.has(sel), `reduced-motion entry ${sel} matches no looping animation (dead selector)`);
}
console.log(`  ✅ 5. @media (prefers-reduced-motion: reduce) stops all ${loopingSelectors.size} infinite animations in src/styles plus Tailwind loops`);

// 6. No :active squish/press rule in index.css deforms a disabled control.
//    Range-slider thumbs are not buttons and are not covered by :disabled styling.
const activeSelectors = [];
for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)) {
  m[1].split(',').map((x) => x.trim()).filter((sel) => sel.includes(':active')).forEach((sel) => activeSelectors.push(sel));
}
assert.ok(activeSelectors.length > 0, 'found :active rules');
for (const sel of activeSelectors) {
  if (/::-(webkit|moz)-(slider|range)-thumb/.test(sel)) continue;
  assert.ok(sel.includes(':not(:disabled):not([aria-disabled="true"]):active'), `${sel} must exclude :disabled and [aria-disabled="true"]`);
}
console.log('  ✅ 6. Every :active press rule is guarded against :disabled and aria-disabled="true"');

console.log('\n🎉 ALL SHELL A11Y & DOCKED COMPANION CHECKS PASSED!');
process.exit(0);
