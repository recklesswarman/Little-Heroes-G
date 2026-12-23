import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { store } from '../src/state/store.js';
import {
  renderLiveRexWidget,
  attachLiveRexWidgetListeners,
  cleanupLiveRexWidget
} from '../src/components/LiveRexWidget.js';
import {
  renderPetSkeletalFaceViewer,
  initPetSkeletalFaceViewer,
  getActivePetSkeletalInstance,
  cleanupPetSkeletalInstances
} from '../src/components/PetSkeletalFaceViewer.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Track active requestAnimationFrame callbacks deterministically
let nextRafId = 1;
const activeRafs = new Map();
const origRaf = globalThis.requestAnimationFrame;
const origCancelRaf = globalThis.cancelAnimationFrame;

globalThis.requestAnimationFrame = (cb) => {
  const id = nextRafId++;
  activeRafs.set(id, cb);
  return id;
};
globalThis.cancelAnimationFrame = (id) => {
  activeRafs.delete(id);
};

// Track active window listeners by event type
const windowListeners = new Map();
const origWinAdd = window.addEventListener?.bind(window);
const origWinRemove = window.removeEventListener?.bind(window);

window.addEventListener = (type, fn, opts) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add(fn);
  if (origWinAdd) origWinAdd(type, fn, opts);
};
window.removeEventListener = (type, fn, opts) => {
  windowListeners.get(type)?.delete(fn);
  if (origWinRemove) origWinRemove(type, fn, opts);
};

const SPEECH_EVENTS = [
  'companion-speech-start',
  'companion-speech-syllable',
  'companion-speech-end'
];
const POINTER_EVENTS = ['pointermove', 'pointerup', 'pointercancel'];

function getWindowListenerCount(types) {
  return types.reduce((sum, type) => sum + (windowListeners.get(type)?.size || 0), 0);
}

function resetTracking() {
  cleanupLiveRexWidget();
  activeRafs.clear();
  for (const set of windowListeners.values()) set.clear();
}

// Seed minimal authenticated hero & pet state
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.heroes = [
  {
    id: 'hero_companion_teardown',
    name: 'Atlas',
    coins: 50,
    points: 100,
    xp: 25,
    level: 2,
    activePetId: 'rex'
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.pets = [{ id: 'rex', name: 'Rex the Dino', species: 'dino' }];

console.log('\n--- 1. LiveRexWidget teardown when #live-rex-floating-btn is absent ---');

check('attachLiveRexWidgetListeners() destroys cached rig, cancels rAF, clears speechTimer, and removes all 5 window speech listeners when dock button is absent', () => {
  resetTracking();
  store.state.activeView = 'dashboard';
  document.body.setMockHtml(renderLiveRexWidget());
  attachLiveRexWidgetListeners();

  const rig = getActivePetSkeletalInstance('floating-mascot-skeletal-canvas');
  assert.ok(rig, 'expected PetSkeletalFaceCanvas instance to be mounted on kid view');
  assert.equal(activeRafs.size, 1, `expected 1 active rAF on dashboard, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(SPEECH_EVENTS),
    5,
    `expected 5 window speech listeners (3 canvas + 2 widget), got ${getWindowListenerCount(SPEECH_EVENTS)}`
  );

  // Start speech so the 115ms speechTimer interval is active
  rig.handleSpeechStart();
  assert.ok(rig.speechTimer !== null, 'expected active speechTimer interval during speech');

  // Simulate navigating to parent_portal (no #live-rex-floating-btn in DOM)
  store.state.activeView = 'parent_portal';
  document.body.setMockHtml('<main id="parent-portal-root"><h1>Parent Portal</h1></main>');
  attachLiveRexWidgetListeners();

  assert.equal(activeRafs.size, 0, `expected 0 active rAFs after unmount, got ${activeRafs.size}`);
  assert.equal(
    getActivePetSkeletalInstance('floating-mascot-skeletal-canvas'),
    null,
    'expected activeInstances to be cleared for floating-mascot-skeletal-canvas'
  );
  assert.equal(rig.speechTimer, null, 'expected speechTimer interval to be cleared on destroy');
  assert.equal(
    getWindowListenerCount(SPEECH_EVENTS),
    0,
    `expected 0 window speech listeners after unmount, got ${getWindowListenerCount(SPEECH_EVENTS)}`
  );
  assert.equal(window._liveRexCompanionSpeechStart, null, '_liveRexCompanionSpeechStart should be cleared');
  assert.equal(window._liveRexCompanionSpeechEnd, null, '_liveRexCompanionSpeechEnd should be cleared');
});

console.log('\n--- 2. cleanupLiveRexWidget() idempotency and clean re-mount ---');

check('cleanupLiveRexWidget() is idempotent and re-mounting on a kid view restores animation and 5 speech listeners with no duplicates', () => {
  resetTracking();
  store.state.activeView = 'dashboard';
  document.body.setMockHtml(renderLiveRexWidget());
  attachLiveRexWidgetListeners();

  assert.equal(activeRafs.size, 1, 'expected 1 active rAF after initial mount');
  assert.equal(getWindowListenerCount(SPEECH_EVENTS), 5, 'expected 5 speech listeners after initial mount');

  // Call cleanup repeatedly
  cleanupLiveRexWidget();
  cleanupLiveRexWidget();
  cleanupLiveRexWidget();

  assert.equal(activeRafs.size, 0, 'rAF count should remain 0 after repeated cleanup');
  assert.equal(getWindowListenerCount(SPEECH_EVENTS), 0, 'speech listener count should remain 0 after repeated cleanup');
  assert.equal(getActivePetSkeletalInstance('floating-mascot-skeletal-canvas'), null, 'activeInstances should remain empty');

  // Re-mount on a kid view (e.g. returning from battle or parent_portal)
  store.state.activeView = 'dashboard';
  document.body.setMockHtml(renderLiveRexWidget());
  attachLiveRexWidgetListeners();

  const remountedRig = getActivePetSkeletalInstance('floating-mascot-skeletal-canvas');
  assert.ok(remountedRig, 'expected fresh PetSkeletalFaceCanvas instance after re-mount');
  assert.equal(activeRafs.size, 1, `expected exactly 1 active rAF after re-mount, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(SPEECH_EVENTS),
    5,
    `expected exactly 5 speech listeners after re-mount (no duplicates), got ${getWindowListenerCount(SPEECH_EVENTS)}`
  );

  // Verify animation frame reschedules on tick when mounted
  const [[rafId, rafCb]] = activeRafs.entries();
  activeRafs.delete(rafId);
  rafCb(16);
  assert.equal(activeRafs.size, 1, 'expected mounted rig to reschedule rAF on tick');

  cleanupLiveRexWidget();
  assert.equal(activeRafs.size, 0, 'expected 0 rAFs after final cleanup');
});

console.log('\n--- 3. Interactive PetSkeletalFaceViewer tactile pointer listener cleanup ---');

check('initPetSkeletalFaceViewer() replacement and cleanupPetSkeletalInstances() remove window pointer listeners', () => {
  resetTracking();
  document.body.setMockHtml(
    renderPetSkeletalFaceViewer({
      canvasId: 'interactive-test-face-canvas',
      petId: 'rex',
      isInteractive: true
    })
  );
  const firstInstance = initPetSkeletalFaceViewer('interactive-test-face-canvas', {
    petId: 'rex',
    isInteractive: true
  });
  assert.ok(firstInstance, 'expected first interactive instance');
  assert.equal(activeRafs.size, 1, 'expected 1 active rAF for interactive viewer');
  assert.equal(
    getWindowListenerCount(POINTER_EVENTS),
    3,
    `expected 3 window pointer listeners (pointermove, pointerup, pointercancel), got ${getWindowListenerCount(POINTER_EVENTS)}`
  );

  // Replace DOM with a brand new canvas element sharing the same ID and re-init
  document.body.setMockHtml(
    renderPetSkeletalFaceViewer({
      canvasId: 'interactive-test-face-canvas',
      petId: 'rex',
      isInteractive: true
    })
  );
  const secondInstance = initPetSkeletalFaceViewer('interactive-test-face-canvas', {
    petId: 'rex',
    isInteractive: true
  });
  assert.ok(secondInstance && secondInstance !== firstInstance, 'expected replacement interactive instance');
  assert.equal(activeRafs.size, 1, `expected 1 active rAF after replacement, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(POINTER_EVENTS),
    3,
    `expected 3 window pointer listeners after replacement (no leaked listeners from old canvas), got ${getWindowListenerCount(POINTER_EVENTS)}`
  );

  // Clean up all instances
  cleanupPetSkeletalInstances();
  assert.equal(activeRafs.size, 0, 'expected 0 active rAFs after cleanupPetSkeletalInstances()');
  assert.equal(
    getWindowListenerCount(POINTER_EVENTS),
    0,
    `expected 0 window pointer listeners after cleanupPetSkeletalInstances(), got ${getWindowListenerCount(POINTER_EVENTS)}`
  );
  assert.equal(getActivePetSkeletalInstance('interactive-test-face-canvas'), null, 'expected instance removed from activeInstances');
});

console.log('\n--- 4. Headless safety when window/document are undefined ---');

check('cleanupLiveRexWidget() and cleanupPetSkeletalInstances() are safe when window and document are undefined', () => {
  resetTracking();
  const savedWindow = globalThis.window;
  const savedDocument = globalThis.document;
  try {
    globalThis.window = undefined;
    globalThis.document = undefined;
    cleanupPetSkeletalInstances();
    cleanupLiveRexWidget();
    attachLiveRexWidgetListeners();
  } finally {
    globalThis.window = savedWindow;
    globalThis.document = savedDocument;
  }
});

console.log('\n--- 5. Source verification of renderApp() teardown and lazy-loading boundary in src/main.js ---');

check('src/main.js invokes loadedModal(\'live_rex\')?.cleanupLiveRexWidget?.() before #fridge and auth early returns without static import', () => {
  const mainSrc = fs.readFileSync(path.resolve('src/main.js'), 'utf8');

  // Verify no static import of LiveRexWidget.js or PetSkeletalFaceViewer.js
  assert.equal(
    /^\s*import\b[^;]*LiveRexWidget\.js/m.test(mainSrc),
    false,
    'src/main.js must not statically import LiveRexWidget.js'
  );
  assert.equal(
    /^\s*import\b[^;]*PetSkeletalFaceViewer\.js/m.test(mainSrc),
    false,
    'src/main.js must not statically import PetSkeletalFaceViewer.js'
  );

  // Verify teardown hook is called beside destroyActiveCanvas() and before #fridge and OAuth/auth early returns
  const destroyIdx = mainSrc.indexOf('destroyActiveCanvas();');
  const cleanupIdx = mainSrc.indexOf("loadedModal('live_rex')?.cleanupLiveRexWidget?.();");
  const fridgeIdx = mainSrc.indexOf('FRIDGE_VIEW_NAMES.includes(activeView)');
  const oauthIdx = mainSrc.indexOf('isOAuthRedirectPending()');

  assert.ok(destroyIdx !== -1, 'expected destroyActiveCanvas() in src/main.js');
  assert.ok(cleanupIdx !== -1, "expected loadedModal('live_rex')?.cleanupLiveRexWidget?.() in src/main.js");
  assert.ok(fridgeIdx !== -1, 'expected FRIDGE_VIEW_NAMES check in src/main.js');
  assert.ok(oauthIdx !== -1, 'expected isOAuthRedirectPending() check in src/main.js');
  assert.ok(
    cleanupIdx > destroyIdx && cleanupIdx < fridgeIdx && cleanupIdx < oauthIdx,
    'expected companion teardown to run right after destroyActiveCanvas() and before #fridge and auth early returns'
  );
});

// Restore globals
resetTracking();
globalThis.requestAnimationFrame = origRaf;
globalThis.cancelAnimationFrame = origCancelRaf;
if (origWinAdd) window.addEventListener = origWinAdd;
if (origWinRemove) window.removeEventListener = origWinRemove;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
