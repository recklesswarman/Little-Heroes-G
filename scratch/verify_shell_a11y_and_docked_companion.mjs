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
  getLoadedLiveRexModule,
  renderDockedCompanionButton
} from '../src/components/liveRexShell.js';
import { renderGiftCrateModal, attachGiftCrateListeners } from '../src/components/GiftCrateModal.js';

console.log('🧪 Verifying Docked Companion Header & Shell Accessibility Guards...\n');

// 1. Viewport meta tag allows pinch-to-zoom
const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf-8');
assert.ok(
  indexHtml.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />'),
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
  // Wide viewport (>= 428px): companion docked inside <header>
  const header = renderTopHeader({ viewportWidth: 428 });
  assert.ok(header.includes('id="live-rex-floating-btn"'), `${label}: TopHeader renders the docked companion button on dashboard`);
  assert.ok(!header.includes('id="live-rex-container"'), `${label}: no fixed live-rex-container`);
  assert.ok(!/class="[^"]*\bfixed\b[^"]*"[^>]*id="live-rex|id="live-rex-floating-btn"[^>]*class="[^"]*\bfixed\b/.test(header), `${label}: docked button is not fixed-positioned`);
  const moonIdx = header.indexOf('id="header-bedtime-btn"');
  const rexIdx = header.indexOf('id="live-rex-floating-btn"');
  const coinsIdx = header.indexOf('id="header-coins"');
  assert.ok(moonIdx > 0 && rexIdx > moonIdx && coinsIdx > rexIdx, `${label}: companion sits between the Bedtime button and the coins`);
  const dock = header.match(/<div id="header-companion-dock" class="([^"]*)">/);
  assert.ok(dock, `${label}: companion wrapped in #header-companion-dock at >= 428px`);
  assert.ok(/(^|\s)hidden(\s|$)/.test(dock[1]) && dock[1].includes('min-[428px]:flex'), `${label}: header dock shown from 428px up`);
  assert.ok(!header.includes('id="narrow-companion-strip"'), `${label}: no duplicate narrow companion strip at >= 428px`);
  // The left group scrolls on its own instead of ever painting over the coins and gear.
  const leftGroup = header.match(/<div id="header-left-group" class="([^"]*)">/);
  assert.ok(leftGroup && leftGroup[1].includes('min-w-0') && leftGroup[1].includes('overflow-x-auto') && leftGroup[1].includes('no-scrollbar'),
    `${label}: header left group is a min-w-0 horizontal scroller`);
  assert.ok(leftGroup[1].includes('p-[5px]'), `${label}: left group pads 5px so focus rings are not clipped`);
  const btnClass = header.match(/id="live-rex-floating-btn"[\s\S]*?class="([^"]*)"/)[1];
  assert.ok(btnClass.includes('w-11 h-11 min-w-[44px] min-h-[44px]'), `${label}: 44x44 tap target like the other header buttons`);
  assert.ok(!/\bmin-[wh]-lg\b/.test(header), `${label}: no container-size min-w-lg/min-h-lg (32rem) classes`);

  // Narrow viewport (< 428px, e.g., 320px / 390px): companion moves to in-flow strip directly under </header>
  const narrowHeader = renderTopHeader({ viewportWidth: 320 });
  assert.ok(!narrowHeader.includes('id="header-companion-dock"'), `${label} (320px): header dock omitted below 428px to prevent duplicate IDs`);
  const stripMatch = narrowHeader.match(/<div id="narrow-companion-strip" class="([^"]*)">/);
  assert.ok(stripMatch, `${label} (320px): companion rendered in #narrow-companion-strip below <header>`);
  assert.ok(stripMatch[1].includes('min-[428px]:hidden') && !/\bfixed\b/.test(stripMatch[1]), `${label} (320px): narrow strip is in-flow and hidden at >= 428px`);
  const headerEndIdx = narrowHeader.indexOf('</header>');
  const stripIdx = narrowHeader.indexOf('id="narrow-companion-strip"');
  const narrowRexIdx = narrowHeader.indexOf('id="live-rex-floating-btn"');
  assert.ok(headerEndIdx > 0 && stripIdx > headerEndIdx && narrowRexIdx > stripIdx, `${label} (320px): narrow companion strip appears directly after </header>`);
  assert.strictEqual((narrowHeader.match(/id="live-rex-floating-btn"/g) || []).length, 1, `${label} (320px): exactly one #live-rex-floating-btn in DOM`);
  const narrowBtnClass = narrowHeader.match(/id="live-rex-floating-btn"[\s\S]*?class="([^"]*)"/)[1];
  assert.ok(narrowBtnClass.includes('w-11 h-11 min-w-[44px] min-h-[44px]'), `${label} (320px): 44x44 tap target preserved in narrow strip`);

  return { header, narrowHeader };
}
function extractDockedButtonDetails(html) {
  const btnStart = html.indexOf('id="live-rex-floating-btn"');
  assert.ok(btnStart !== -1, 'expected #live-rex-floating-btn');
  const btnEnd = html.indexOf('</button>', btnStart);
  assert.ok(btnEnd !== -1, 'expected closing </button>');
  const btnHtml = html.slice(btnStart, btnEnd);

  const btnTagEnd = btnHtml.indexOf('>');
  const btnTag = btnHtml.slice(0, btnTagEnd);
  const ringsIdx = btnHtml.indexOf('id="live-rex-speaking-rings"');
  assert.ok(ringsIdx !== -1, 'expected #live-rex-speaking-rings');
  const ringsTag = btnHtml.slice(ringsIdx, btnHtml.indexOf('>', ringsIdx));

  const badgeIdx = btnHtml.indexOf('id="live-rex-status-badge"');
  assert.ok(badgeIdx !== -1, 'expected #live-rex-status-badge');
  const badgeTagEnd = btnHtml.indexOf('>', badgeIdx);
  const badgeTag = btnHtml.slice(badgeIdx, badgeTagEnd);
  const badgeClose = btnHtml.indexOf('</div>', badgeTagEnd);
  const badgeInner = btnHtml.slice(badgeTagEnd + 1, badgeClose).trim();

  const readAttr = (tag, attr) => {
    const marker = `${attr}="`;
    const start = tag.indexOf(marker);
    assert.ok(start !== -1, `expected ${attr} attribute`);
    const valueStart = start + marker.length;
    const end = tag.indexOf('"', valueStart);
    assert.ok(end !== -1, `expected closing quote for ${attr}`);
    return tag.slice(valueStart, end);
  };

  return {
    ariaLabel: readAttr(btnTag, 'aria-label'),
    title: readAttr(btnTag, 'title'),
    btnClass: readAttr(btnTag, 'class'),
    ringsClass: readAttr(ringsTag, 'class'),
    badgeClass: readAttr(badgeTag, 'class'),
    badgeInner
  };
}

const { header: placeholderHeader, narrowHeader: placeholderNarrowHeader } = checkDockedHeader('placeholder');
assert.ok(!placeholderHeader.includes('floating-mascot-skeletal-canvas'), 'before LiveRexWidget.js loads, the header shows the light placeholder');
assert.ok(!placeholderNarrowHeader.includes('floating-mascot-skeletal-canvas'), 'before LiveRexWidget.js loads, the narrow strip shows the light placeholder');

const liveRexModule = await import('../src/components/LiveRexWidget.js');
setLoadedLiveRexModule(liveRexModule);
const { header: loadedHeader, narrowHeader: loadedNarrowHeader } = checkDockedHeader('loaded');
assert.ok(loadedHeader.includes('floating-mascot-skeletal-canvas'), 'after it loads, the header shows the skeletal companion face');
assert.ok(loadedNarrowHeader.includes('floating-mascot-skeletal-canvas'), 'after it loads, the narrow strip shows the skeletal companion face');

// Parity between placeholder and loaded idle button outputs
const placeholderBtn = extractDockedButtonDetails(placeholderHeader);
const loadedBtn = extractDockedButtonDetails(loadedHeader);
assert.strictEqual(loadedBtn.ariaLabel, placeholderBtn.ariaLabel, 'placeholder and loaded buttons must share identical aria-label');
assert.strictEqual(loadedBtn.title, placeholderBtn.title, 'placeholder and loaded buttons must share identical title');
assert.strictEqual(loadedBtn.btnClass, placeholderBtn.btnClass, 'placeholder and loaded buttons must share identical idle button classes');
assert.strictEqual(loadedBtn.ringsClass, placeholderBtn.ringsClass, 'placeholder and loaded buttons must share identical idle #live-rex-speaking-rings classes');
assert.strictEqual(loadedBtn.badgeClass, placeholderBtn.badgeClass, 'placeholder and loaded buttons must share identical idle #live-rex-status-badge classes');
assert.strictEqual(loadedBtn.badgeInner, placeholderBtn.badgeInner, 'placeholder and loaded buttons must share identical idle badge icon markup');

// Speaking-state classes and badge icon when isSpeaking is true
const speakingBtnHtml = renderDockedCompanionButton({
  petName: 'Rex the Dino',
  faceHtml: '<span>face</span>',
  isSpeaking: true
});
const speakingBtn = extractDockedButtonDetails(speakingBtnHtml);
assert.ok(
  speakingBtn.btnClass.includes('border-[#00d2d3] ring-2 ring-[#10b981]/60 shadow-[0_0_16px_rgba(0,210,211,0.65)] scale-105'),
  'speaking button must include active speaking border, ring, shadow, and scale classes'
);
assert.ok(!speakingBtn.btnClass.includes('border-[#10b981] '), 'speaking button must not include idle border class');
assert.ok(speakingBtn.ringsClass.includes('opacity-90 animate-ping'), 'speaking rings must include opacity-90 and animate-ping');
assert.ok(!speakingBtn.ringsClass.includes('opacity-0'), 'speaking rings must not include opacity-0');
assert.ok(speakingBtn.badgeClass.includes('bg-[#00d2d3] text-slate-950 animate-bounce'), 'speaking badge must include active cyan bounce classes');
assert.ok(speakingBtn.badgeInner.includes('volume_up'), 'speaking badge must render volume_up icon');

// Speaking-state parity through renderLiveRexWidget()
const prevLiveRexState = store.state.liveRex;
store.state.liveRex = { ...(prevLiveRexState || {}), isSpeaking: true };
try {
  const speakingWidget = extractDockedButtonDetails(liveRexModule.renderLiveRexWidget());
  assert.strictEqual(speakingWidget.btnClass, speakingBtn.btnClass, 'loaded widget speaking classes must match renderDockedCompanionButton');
  assert.strictEqual(speakingWidget.ringsClass, speakingBtn.ringsClass, 'loaded widget speaking rings must match renderDockedCompanionButton');
  assert.strictEqual(speakingWidget.badgeClass, speakingBtn.badgeClass, 'loaded widget speaking badge must match renderDockedCompanionButton');
  assert.strictEqual(speakingWidget.badgeInner, speakingBtn.badgeInner, 'loaded widget speaking badge icon must match renderDockedCompanionButton');
} finally {
  store.state.liveRex = prevLiveRexState;
}

// Fallback and HTML-escaping for petName
const fallbackBtn = extractDockedButtonDetails(renderDockedCompanionButton({ petName: '', faceHtml: '' }));
assert.strictEqual(fallbackBtn.ariaLabel, 'Tap Rex the Dino for a hero cheer', 'missing petName falls back to Rex the Dino in aria-label');
assert.strictEqual(fallbackBtn.title, 'Tap Rex the Dino', 'missing petName falls back to Rex the Dino in title');

const escapedBtn = extractDockedButtonDetails(renderDockedCompanionButton({ petName: 'Rex <"Dino"> & Co', faceHtml: '' }));
assert.strictEqual(
  escapedBtn.ariaLabel,
  'Tap Rex &lt;&quot;Dino&quot;&gt; &amp; Co for a hero cheer',
  'petName HTML characters must be escaped in aria-label'
);
assert.strictEqual(
  escapedBtn.title,
  'Tap Rex &lt;&quot;Dino&quot;&gt; &amp; Co',
  'petName HTML characters must be escaped in title'
);
console.log('  ✅ 2. Companion cheer docked in TopHeader (>=428px) and in-flow #narrow-companion-strip (<428px), lazy placeholder -> loaded widget, 44px');

// 3. Hidden on battle and parent_portal views, and on the first-quest dashboard (DashboardView docks it there)
const hiddenViews = ['parent_portal', 'battle', 'ar_battle', 'dental_battle', 'boost', '/boost'];
for (const view of hiddenViews) {
  assert.strictEqual(shouldShowDockedCompanion(view), false, `shouldShowDockedCompanion(${view}) must be false`);
  assert.ok(COMPANION_DOCK_HIDDEN_VIEWS.has(view), `COMPANION_DOCK_HIDDEN_VIEWS must contain ${view}`);
  store.state.activeView = view;
  assert.strictEqual(liveRexModule.renderLiveRexWidget(), '', `renderLiveRexWidget() must return empty string on ${view}`);
  assert.ok(!renderTopHeader().includes('id="live-rex-floating-btn"'), `TopHeader must hide companion button on ${view}`);
  assert.ok(!renderTopHeader({ viewportWidth: 320 }).includes('id="narrow-companion-strip"'), `Narrow companion strip must be hidden on ${view}`);
}
store.state.activeView = 'dashboard';
const origFirstQuest = store.isOnboardingFirstQuest;
store.isOnboardingFirstQuest = () => true;
try {
  assert.ok(!renderTopHeader().includes('id="live-rex-floating-btn"'), 'first-quest dashboard: header leaves the companion to DashboardView');
  assert.ok(!renderTopHeader({ viewportWidth: 320 }).includes('id="narrow-companion-strip"'), 'first-quest dashboard: narrow strip leaves the companion to DashboardView');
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

// 5. One motion policy: #259's Calm Motion. html.reduced-motion-mode (OS default or the
//    header toggle) and the first-paint @media copy (switched off by html.motion-allowed)
//    stop the same decorative loops. Every infinite animation defined in src/styles is read
//    from the CSS, so a new looping decoration missing from either list fails here; an
//    entry that matches no loop (a dead selector) fails too. Spinners and pulse (loading /
//    listening status) are essential feedback and keep running.
const stylesDir = path.resolve('src/styles');
const stripComments = (txt) => txt.replace(/\/\*[\s\S]*?\*\//g, '');
const css = fs.readFileSync(path.join(stylesDir, 'index.css'), 'utf-8');
const cssNoComments = stripComments(css);
const allCss = fs.readdirSync(stylesDir).filter((n) => n.endsWith('.css'))
  .map((n) => stripComments(fs.readFileSync(path.join(stylesDir, n), 'utf-8')))
  .join('\n');
assert.strictEqual((cssNoComments.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g) || []).length, 1,
  'exactly one prefers-reduced-motion block (no second, competing policy)');
const mediaIdx = cssNoComments.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);

function stoppedClasses(scopeRe, text) {
  const found = new Set();
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/animation\s*:\s*none\s*!important/.test(m[2])) continue;
    const sel = m[1].trim();
    if (!scopeRe.test(sel)) continue;
    const inner = sel.match(/:is\(([^)]*)\)/);
    (inner ? inner[1] : sel).split(',').map((x) => x.trim()).filter(Boolean).forEach((c) => found.add(c));
  }
  return found;
}
const calmModeStops = stoppedClasses(/^html\.reduced-motion-mode\b/, cssNoComments);
const mediaStops = stoppedClasses(/^html:not\(\.motion-allowed\)/, cssNoComments.slice(mediaIdx));
assert.ok(calmModeStops.size > 0 && mediaStops.size > 0, 'found both Calm Motion stop lists');
assert.deepStrictEqual([...calmModeStops].sort(), [...mediaStops].sort(), 'Calm Motion mode and the first-paint @media copy stop the same loops');

const loopingSelectors = new Set();
for (const m of allCss.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
  if (/animation(-iteration-count)?\s*:[^;]*\binfinite\b/.test(m[2])) {
    m[1].split(',').map((x) => x.trim()).filter(Boolean).forEach((sel) => loopingSelectors.add(sel));
  }
}
assert.ok(loopingSelectors.size > 0, 'found the looping animations in src/styles');
for (const sel of loopingSelectors) {
  assert.ok(calmModeStops.has(sel), `Calm Motion must stop the infinite decorative animation on ${sel}`);
}
const TAILWIND_DECORATIVE_LOOPS = new Set(['.animate-bounce', '.animate-ping']);
const ESSENTIAL_FEEDBACK = ['.animate-spin', '.animate-pulse'];
for (const sel of calmModeStops) {
  assert.ok(loopingSelectors.has(sel) || TAILWIND_DECORATIVE_LOOPS.has(sel), `Calm Motion entry ${sel} matches no looping animation (dead selector)`);
}
for (const sel of ESSENTIAL_FEEDBACK) {
  assert.ok(!calmModeStops.has(sel), `${sel} (progress / listening status) keeps running under Calm Motion`);
  assert.ok(!new RegExp(`${sel.replace('.', '\\.')}(?![\\w-])[^{}]*\\{[^{}]*animation\\s*:\\s*none`).test(cssNoComments), `no rule anywhere stops ${sel}`);
}
console.log(`  ✅ 5. One Calm Motion policy stops all ${loopingSelectors.size} infinite decorations in src/styles (+ Tailwind bounce/ping), keeps spin/pulse`);

// 6. No :active squish/press rule in index.css deforms a disabled control.
//    Range-slider thumbs are not buttons, and Calm Motion's own `transform: none` overrides
//    remove the press effect rather than add one.
const activeSelectors = [];
for (const m of cssNoComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  if (/^\s*transform\s*:\s*none\s*!important;?\s*$/.test(m[2])) continue;
  m[1].split(/,(?![^(]*\))/).map((x) => x.trim()).filter((sel) => sel.includes(':active')).forEach((sel) => activeSelectors.push(sel));
}
assert.ok(activeSelectors.length > 0, 'found :active rules');
for (const sel of activeSelectors) {
  if (/::-(webkit|moz)-(slider|range)-thumb/.test(sel)) continue;
  assert.ok(sel.includes(':not(:disabled):not([aria-disabled="true"]):active'), `${sel} must exclude :disabled and [aria-disabled="true"]`);
}
console.log('  ✅ 6. Every :active press rule is guarded against :disabled and aria-disabled="true"');

console.log('\n🎉 ALL SHELL A11Y & DOCKED COMPANION CHECKS PASSED!');
process.exit(0);
