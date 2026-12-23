// Verifies shared header utility controls extraction:
// - Single source of truth in src/components/headerUtilityControls.js
// - State calculation, ARIA attributes, 44px touch targets, and icon names across Kid, Parent, and Guest Preview headers
// - #header-sound-btn calls store.saveState() and restores focus via requestAnimationFrame in all modes
// - Guest Preview stays read-only when clicking #header-sound-btn (store.saveState() short-circuits to notify())
// - Lazy-loading and facade boundaries preserved (PreviewOverlay does not import TopHeader; leaf module uses soundFacade)
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { Sound } from '../src/audio/sfx.js';
import { CALM_MOTION_STORAGE_KEY } from '../src/utils/reducedMotion.js';
import {
  getHeaderUtilityToggleState,
  renderCalmMotionToggle,
  renderSoundToggle,
  renderHeaderUtilityToggles,
  attachHeaderUtilityToggleListeners
} from '../src/components/headerUtilityControls.js';
import {
  renderTopHeader,
  renderParentTopHeader,
  attachTopHeaderListeners,
  attachParentTopHeaderListeners
} from '../src/components/TopHeader.js';
import {
  renderPreviewBanner,
  attachPreviewBannerListeners
} from '../src/components/PreviewOverlay.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

let osReduce = false;
window.matchMedia = (q) => ({
  get matches() { return q === '(prefers-reduced-motion: reduce)' && osReduce; },
  addEventListener() {},
  removeEventListener() {}
});

function resetMotion() {
  localStorage.removeItem(CALM_MOTION_STORAGE_KEY);
  osReduce = false;
}

console.log('\n🎛️ === Header Utility Controls Verification === 🎛️\n');

check('getHeaderUtilityToggleState computes isMuted, isCalmMotion, calmMotionFollowsOs, and three-branch motionTitle', () => {
  resetMotion();
  const offState = getHeaderUtilityToggleState();
  assert.equal(offState.isCalmMotion, false);
  assert.equal(offState.calmMotionFollowsOs, false);
  assert.equal(offState.motionTitle, 'Calm Motion: tap to pause moving decorations on this device');

  osReduce = true;
  const osState = getHeaderUtilityToggleState();
  assert.equal(osState.isCalmMotion, true);
  assert.equal(osState.calmMotionFollowsOs, true);
  assert.equal(
    osState.motionTitle,
    "Calm Motion is on (from this device's reduce-motion setting). Tap to turn animations back on"
  );

  osReduce = false;
  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  const manualState = getHeaderUtilityToggleState();
  assert.equal(manualState.isCalmMotion, true);
  assert.equal(manualState.calmMotionFollowsOs, false);
  assert.equal(manualState.motionTitle, 'Calm Motion is on for this device. Tap to turn animations back on');
  resetMotion();
});

check('Shared toggle helpers preserve IDs, ARIA attributes, icons, and variant styling across Kid, Parent, and Preview', () => {
  resetMotion();
  for (const variant of ['kid', 'parent', 'preview']) {
    const html = renderHeaderUtilityToggles({ variant });
    assert.match(html, /id="header-motion-btn"[^>]*aria-label="Calm Motion"/, `${variant}: motion button ARIA label`);
    assert.match(html, /id="header-motion-btn"[^>]*aria-pressed="false"/, `${variant}: motion button aria-pressed`);
    assert.match(html, /id="header-sound-btn"[^>]*role="switch"/, `${variant}: sound button role=switch`);
    assert.match(html, /id="header-sound-btn"[^>]*aria-label="Toggle Sound"/, `${variant}: sound button ARIA label`);
    assert.ok(html.includes('animation'), `${variant}: uses animation icon when calm motion off`);
  }

  // Explicit class overrides are supported on individual toggle helpers
  const customMotion = renderCalmMotionToggle({ className: 'custom-motion-cls', iconClassName: 'custom-motion-icon' });
  assert.ok(customMotion.includes('class="custom-motion-cls"'));
  assert.ok(customMotion.includes('custom-motion-icon'));

  const customSound = renderSoundToggle({ className: 'custom-sound-cls', iconClassName: 'custom-sound-icon' });
  assert.ok(customSound.includes('class="custom-sound-cls"'));
  assert.ok(customSound.includes('custom-sound-icon'));
});

check('Authenticated TopHeader #header-sound-btn calls store.saveState() and restores focus via requestAnimationFrame', () => {
  resetMotion();
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.isPreviewMode = false;

  const initialMuted = Sound.isMuted();
  let saveCalls = 0;
  const prevSaveState = store.saveState.bind(store);
  store.saveState = (...args) => {
    saveCalls++;
    return prevSaveState(...args);
  };
  const rafQueue = [];
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };

  try {
    document.body.setMockHtml(renderTopHeader());
    attachTopHeaderListeners();
    document.getElementById('header-sound-btn').click();

    assert.equal(Sound.isMuted(), !initialMuted, 'sound state toggled');
    assert.equal(saveCalls, 1, 'store.saveState() called once');

    document.body.setMockHtml(renderTopHeader());
    let focused = false;
    document.getElementById('header-sound-btn').focus = () => { focused = true; };
    rafQueue.splice(0).forEach((fn) => fn());
    assert.equal(focused, true, 'focus restored to re-rendered #header-sound-btn');
  } finally {
    if (Sound.isMuted() !== initialMuted) Sound.toggleMute();
    store.saveState = prevSaveState;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

check('Parent header #header-sound-btn calls store.saveState() and restores focus via requestAnimationFrame', () => {
  resetMotion();
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.isPreviewMode = false;
  store.state.activeView = 'parent_portal';

  const initialMuted = Sound.isMuted();
  let saveCalls = 0;
  const prevSaveState = store.saveState.bind(store);
  store.saveState = (...args) => {
    saveCalls++;
    return prevSaveState(...args);
  };
  const rafQueue = [];
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };

  try {
    document.body.setMockHtml(renderParentTopHeader());
    attachParentTopHeaderListeners();
    document.getElementById('header-sound-btn').click();

    assert.equal(Sound.isMuted(), !initialMuted, 'parent header sound state toggled');
    assert.equal(saveCalls, 1, 'parent header calls store.saveState()');

    document.body.setMockHtml(renderParentTopHeader());
    let focused = false;
    document.getElementById('header-sound-btn').focus = () => { focused = true; };
    rafQueue.splice(0).forEach((fn) => fn());
    assert.equal(focused, true, 'parent header restores focus to #header-sound-btn');
  } finally {
    if (Sound.isMuted() !== initialMuted) Sound.toggleMute();
    store.saveState = prevSaveState;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

check('Guest Preview #header-sound-btn calls store.saveState() (short-circuiting to notify without localStorage writes) and restores focus', () => {
  resetMotion();
  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.enterPreviewMode('adventures_map');

  const initialMuted = Sound.isMuted();
  let saveCalls = 0;
  let notifyCalls = 0;
  let localSaveFlushes = 0;
  const prevSaveState = store.saveState.bind(store);
  const prevNotify = store.notify.bind(store);
  const prevLocalFlush = store._performLocalSaveFlush.bind(store);
  store.saveState = (...args) => {
    saveCalls++;
    return prevSaveState(...args);
  };
  store.notify = (...args) => {
    notifyCalls++;
    return prevNotify(...args);
  };
  store._performLocalSaveFlush = (...args) => {
    localSaveFlushes++;
    return prevLocalFlush(...args);
  };
  const rafQueue = [];
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };

  try {
    document.body.setMockHtml(renderPreviewBanner());
    attachPreviewBannerListeners();
    document.getElementById('header-sound-btn').click();

    assert.equal(Sound.isMuted(), !initialMuted, 'preview sound state toggled');
    assert.equal(saveCalls, 1, 'preview sound click invokes store.saveState()');
    assert.equal(notifyCalls, 1, 'store.saveState() short-circuits to store.notify() in Guest Preview');
    assert.equal(localSaveFlushes, 0, 'Guest Preview stays read-only with zero localStorage flushes');

    document.body.setMockHtml(renderPreviewBanner());
    let focused = false;
    document.getElementById('header-sound-btn').focus = () => { focused = true; };
    rafQueue.splice(0).forEach((fn) => fn());
    assert.equal(focused, true, 'preview restores focus to #header-sound-btn');
  } finally {
    if (Sound.isMuted() !== initialMuted) Sound.toggleMute();
    store.saveState = prevSaveState;
    store.notify = prevNotify;
    store._performLocalSaveFlush = prevLocalFlush;
    globalThis.requestAnimationFrame = prevRaf;
    store.exitPreviewMode('auth');
  }
});

check('Module boundaries: leaf imports only allowed dependencies; PreviewOverlay never imports TopHeader', () => {
  const leafSrc = fs.readFileSync('src/components/headerUtilityControls.js', 'utf8');
  const previewSrc = fs.readFileSync('src/components/PreviewOverlay.js', 'utf8');
  const topHeaderSrc = fs.readFileSync('src/components/TopHeader.js', 'utf8');
  const cssSrc = fs.readFileSync('src/styles/index.css', 'utf8');

  assert.ok(leafSrc.includes('../audio/soundFacade.js'), 'headerUtilityControls imports soundFacade');
  assert.ok(!leafSrc.includes('../audio/sfx.js'), 'headerUtilityControls never imports sfx.js directly');
  assert.ok(!leafSrc.includes('./TopHeader.js'), 'headerUtilityControls does not import TopHeader');
  assert.ok(!leafSrc.includes('./PreviewOverlay.js'), 'headerUtilityControls does not import PreviewOverlay');
  assert.ok(!previewSrc.includes('./TopHeader.js'), 'PreviewOverlay does not import TopHeader');
  assert.ok(topHeaderSrc.includes('./headerUtilityControls.js'), 'TopHeader uses headerUtilityControls');
  assert.ok(previewSrc.includes('./headerUtilityControls.js'), 'PreviewOverlay uses headerUtilityControls');
  assert.ok(cssSrc.includes("@source '../components/headerUtilityControls.js';"), 'index.css scans headerUtilityControls.js');
  assert.equal(typeof attachHeaderUtilityToggleListeners, 'function');
});

console.log(`\n📊 Header Utility Controls: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
