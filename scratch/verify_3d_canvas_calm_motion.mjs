// Unit tests for unified 3D <model-viewer> and canvas Calm Motion helpers (WCAG 2.2 SC 2.2.2).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CALM_MOTION_STORAGE_KEY,
  toggleCalmMotion,
  watchOsReducedMotion
} from '../src/utils/reducedMotion.js';
import {
  modelViewerMotionAttrs,
  syncModelViewerMotion
} from '../src/utils/modelViewerMotion.js';
import { renderInlineModel } from '../src/utils/inlineModel.js';
import { renderItemVisual } from '../src/utils/itemVisual.js';
import { renderGiftCrateModal } from '../src/components/GiftCrateModal.js';
import { renderParentStudioView } from '../src/views/ParentStudioView.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import { WorkoutHeroDuoCanvas } from '../src/components/WorkoutHeroDuoCanvas.js';
import { WorkoutHero3DStage } from '../src/components/WorkoutHero3DStage.js';
import { attachRewardModalListeners, dismissRewardModal } from '../src/components/RewardModal.js';
import { destroyActiveCanvas } from '../src/utils/activeViewCanvasRegistry.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Controllable OS prefers-reduced-motion media query
let osReduce = false;
const mqlListeners = new Set();
window.matchMedia = (q) => ({
  get matches() { return q === '(prefers-reduced-motion: reduce)' && osReduce; },
  addEventListener: (_type, fn) => mqlListeners.add(fn),
  removeEventListener: (_type, fn) => mqlListeners.delete(fn)
});
function setOs(value) {
  osReduce = value;
  for (const fn of [...mqlListeners]) fn({ matches: value });
}
function resetMotion() {
  localStorage.removeItem(CALM_MOTION_STORAGE_KEY);
  osReduce = false;
}

// Deterministic RAF tracker
const pendingRaf = new Map();
let nextRafId = 1;
const origRaf = globalThis.requestAnimationFrame;
const origCancelRaf = globalThis.cancelAnimationFrame;

function installRafStub() {
  pendingRaf.clear();
  nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    pendingRaf.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    pendingRaf.delete(id);
  };
}

function restoreRafStub() {
  if (origRaf === undefined) delete globalThis.requestAnimationFrame;
  else globalThis.requestAnimationFrame = origRaf;
  if (origCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
  else globalThis.cancelAnimationFrame = origCancelRaf;
}

const noop = () => {};

function createStub2DCtx() {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') {
        return () => ({ addColorStop: noop });
      }
      if (prop === 'measureText') {
        return () => ({ width: 20 });
      }
      return noop;
    }
  });
}

function createStubWebGLCtx(drawCounter) {
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    UNSIGNED_SHORT: 0x1403,
    DEPTH_TEST: 0x0b71,
    LEQUAL: 0x0203,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    TRIANGLES: 0x0004,
    TRIANGLE_STRIP: 0x0005,
    createShader: () => ({}),
    shaderSource: noop,
    compileShader: noop,
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({}),
    attachShader: noop,
    linkProgram: noop,
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    useProgram: noop,
    createBuffer: () => ({}),
    bindBuffer: noop,
    bufferData: noop,
    getAttribLocation: () => 0,
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    getUniformLocation: () => ({}),
    uniform1f: noop,
    uniform2f: noop,
    uniform3fv: noop,
    uniformMatrix4fv: noop,
    enable: noop,
    depthFunc: noop,
    blendFunc: noop,
    clearColor: noop,
    viewport: noop,
    clear: noop,
    drawArrays: () => { if (drawCounter) drawCounter.count++; },
    drawElements: () => { if (drawCounter) drawCounter.count++; }
  };
}

// ============================================================================
// 1. modelViewerMotionAttrs() and all 4 <model-viewer> renderers
// ============================================================================
console.log('\n--- 1. modelViewerMotionAttrs() and all 4 <model-viewer> renderers ---');

check('modelViewerMotionAttrs emits auto-rotate and autoplay only when motion is allowed', () => {
  resetMotion();
  assert.equal(modelViewerMotionAttrs(), 'auto-rotate');
  assert.equal(modelViewerMotionAttrs('Idle_Wave'), 'auto-rotate autoplay animation-name="Idle_Wave"');
  assert.equal(modelViewerMotionAttrs('bad<script>'), 'auto-rotate');

  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  assert.equal(modelViewerMotionAttrs(), '');
  assert.equal(modelViewerMotionAttrs('Idle_Wave'), 'animation-name="Idle_Wave"');
  assert.equal(modelViewerMotionAttrs('bad<script>'), '');

  resetMotion();
  osReduce = true;
  assert.equal(modelViewerMotionAttrs(), '');
  assert.equal(modelViewerMotionAttrs('Idle_Wave'), 'animation-name="Idle_Wave"');
  resetMotion();
});

check('renderInlineModel omits auto-rotate and autoplay under Calm Motion / OS reduced motion', () => {
  const sampleItem = {
    name: 'Dino Lamp',
    modelUrl: '/models/dino_lamp.glb',
    thumbnail: '/models/dino_lamp.png',
    animations: { idle: 'Idle' }
  };

  resetMotion();
  const activeHtml = renderInlineModel(sampleItem);
  assert.ok(activeHtml.includes('auto-rotate'), 'active motion includes auto-rotate');
  assert.ok(activeHtml.includes('autoplay'), 'active motion includes autoplay');
  assert.ok(activeHtml.includes('camera-controls'), 'active motion preserves camera-controls');

  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  const calmHtml = renderInlineModel(sampleItem);
  assert.ok(!calmHtml.includes('auto-rotate'), 'Calm Motion omits auto-rotate');
  assert.ok(!calmHtml.includes('autoplay'), 'Calm Motion omits autoplay');
  assert.ok(calmHtml.includes('animation-name="Idle"'), 'Calm Motion preserves animation-name for later resume');
  assert.ok(calmHtml.includes('camera-controls'), 'Calm Motion preserves camera-controls');

  resetMotion();
  osReduce = true;
  const osHtml = renderInlineModel(sampleItem);
  assert.ok(!osHtml.includes('auto-rotate') && !osHtml.includes('autoplay'), 'OS reduced motion omits auto-rotate and autoplay');
  resetMotion();
});

check('renderItemVisual omits auto-rotate and autoplay under Calm Motion / OS reduced motion', () => {
  const sampleItem = {
    title: 'Starlight Saber',
    modelUrl: '/models/saber.glb',
    image: '/models/saber.png',
    animations: { idle: 'Hover' }
  };

  resetMotion();
  const activeHtml = renderItemVisual(sampleItem, { size: 'detail' });
  assert.ok(activeHtml.includes('auto-rotate') && activeHtml.includes('autoplay'), 'active motion includes auto-rotate & autoplay');

  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  const calmHtml = renderItemVisual(sampleItem, { size: 'detail' });
  assert.ok(!calmHtml.includes('auto-rotate') && !calmHtml.includes('autoplay'), 'Calm Motion omits auto-rotate & autoplay');
  assert.ok(calmHtml.includes('camera-controls'), 'Calm Motion preserves camera-controls');
  resetMotion();
});

check('GiftCrateModal omits auto-rotate and autoplay under Calm Motion', () => {
  store.state.activeView = 'dashboard';
  store.state.heroes = [{ id: 'hero_1', name: 'Leo', coins: 100, xp: 10, level: 1, activePetId: '1' }];
  store.state.selectedHero = store.state.heroes[0];
  store.state.pendingGiftCrates = [{
    id: 'crate_1',
    targetChildProfile: 'hero_1',
    openedByHeroIds: ['hero_1'],
    item: {
      name: 'Rocket Boots',
      modelUrl: '/models/boots.glb',
      animations: { idle: 'Float' }
    }
  }];
  store.state.activeUnboxingCrateId = 'crate_1';

  resetMotion();
  const activeHtml = renderGiftCrateModal();
  assert.ok(activeHtml.includes('<model-viewer'), 'GiftCrateModal renders model-viewer');
  assert.ok(activeHtml.includes('auto-rotate'), 'active motion includes auto-rotate');

  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  const calmHtml = renderGiftCrateModal();
  assert.ok(calmHtml.includes('<model-viewer'), 'GiftCrateModal still renders model-viewer under Calm Motion');
  assert.ok(!calmHtml.includes('auto-rotate') && !calmHtml.includes('autoplay'), 'Calm Motion omits auto-rotate and autoplay');
  assert.ok(calmHtml.includes('camera-controls'), 'Calm Motion preserves camera-controls');

  store.state.activeUnboxingCrateId = null;
  resetMotion();
});

check('ParentStudioView omits auto-rotate and autoplay under Calm Motion', () => {
  resetMotion();
  const activeHtml = renderParentStudioView();
  const activeMatch = activeHtml.match(/<model-viewer[\s\S]*?<\/model-viewer>/);
  assert.ok(activeMatch, 'ParentStudioView renders model-viewer');
  assert.ok(activeMatch[0].includes('auto-rotate'), 'active motion includes auto-rotate');

  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  const calmHtml = renderParentStudioView();
  const calmMatch = calmHtml.match(/<model-viewer[\s\S]*?<\/model-viewer>/);
  assert.ok(calmMatch, 'ParentStudioView renders model-viewer under Calm Motion');
  assert.ok(!calmMatch[0].includes('auto-rotate') && !calmMatch[0].includes('autoplay'), 'Calm Motion omits auto-rotate and autoplay');
  assert.ok(calmMatch[0].includes('camera-controls'), 'Calm Motion preserves camera-controls');
  resetMotion();
});

// ============================================================================
// 2. syncModelViewerMotion() & main.js subscription
// ============================================================================
console.log('\n--- 2. syncModelViewerMotion() & main.js wiring ---');

check('syncModelViewerMotion pauses and resumes upgraded and pre-upgrade model-viewer elements', () => {
  function makeMockModelViewer({ hasIdle = true, upgraded = true } = {}) {
    const attrs = new Map();
    attrs.set('auto-rotate', '');
    if (hasIdle) {
      attrs.set('autoplay', '');
      attrs.set('animation-name', 'Idle');
    }
    const mv = {
      autoRotate: true,
      pauseCalls: 0,
      playCalls: 0,
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k)
    };
    if (upgraded) {
      mv.pause = () => { mv.pauseCalls++; };
      mv.play = () => { mv.playCalls++; };
    }
    return mv;
  }

  const upgradedWithIdle = makeMockModelViewer({ hasIdle: true, upgraded: true });
  const upgradedStatic = makeMockModelViewer({ hasIdle: false, upgraded: true });
  const preUpgrade = makeMockModelViewer({ hasIdle: true, upgraded: false });

  const mockRoot = {
    querySelectorAll: (sel) => (sel === 'model-viewer' ? [upgradedWithIdle, upgradedStatic, preUpgrade] : [])
  };

  // Pause
  syncModelViewerMotion(mockRoot, true);
  assert.equal(upgradedWithIdle.autoRotate, false);
  assert.equal(upgradedWithIdle.hasAttribute('auto-rotate'), false);
  assert.equal(upgradedWithIdle.hasAttribute('autoplay'), false);
  assert.equal(upgradedWithIdle.pauseCalls, 1);

  assert.equal(upgradedStatic.autoRotate, false);
  assert.equal(upgradedStatic.pauseCalls, 1);

  assert.equal(preUpgrade.autoRotate, false);
  assert.equal(preUpgrade.hasAttribute('auto-rotate'), false);
  assert.equal(preUpgrade.hasAttribute('autoplay'), false);

  // Resume
  syncModelViewerMotion(mockRoot, false);
  assert.equal(upgradedWithIdle.autoRotate, true);
  assert.equal(upgradedWithIdle.hasAttribute('auto-rotate'), true);
  assert.equal(upgradedWithIdle.hasAttribute('autoplay'), true);
  assert.equal(upgradedWithIdle.playCalls, 1);

  assert.equal(upgradedStatic.autoRotate, true);
  assert.equal(upgradedStatic.hasAttribute('auto-rotate'), true);
  assert.equal(upgradedStatic.hasAttribute('autoplay'), false, 'static model without animation-name does not gain autoplay');
  assert.equal(upgradedStatic.playCalls, 0);

  assert.equal(preUpgrade.autoRotate, true);
  assert.equal(preUpgrade.hasAttribute('auto-rotate'), true);
  assert.equal(preUpgrade.hasAttribute('autoplay'), true);
});

check('src/main.js subscribes syncModelViewerMotion to subscribeCalmMotion', () => {
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(
    /subscribeCalmMotion\(\(reduced\)\s*=>\s*syncModelViewerMotion\(app,\s*reduced\)\)/.test(mainSrc),
    'main.js wires subscribeCalmMotion to syncModelViewerMotion(app, reduced)'
  );
});

// ============================================================================
// 3. WorldAdventureMapCanvas paused loop & on-demand redraws
// ============================================================================
console.log('\n--- 3. WorldAdventureMapCanvas Calm Motion behavior ---');

installRafStub();
try {
  check('WorldAdventureMapCanvas renders static frame, stays interactive while paused, toggles cleanly, and unsubscribes on destroy()', () => {
    resetMotion();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    destroyActiveCanvas();

    const canvasEl = document.createElement('canvas');
    canvasEl.getContext = () => createStub2DCtx();
    canvasEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });

    const map = new WorldAdventureMapCanvas(canvasEl);
    assert.equal(map.isRunning, false, 'map loop is not running under Calm Motion');
    assert.equal(map.rafId, null, 'map rafId is null under Calm Motion');
    assert.equal(map.animFrameId, null, 'map animFrameId is null under Calm Motion');
    assert.equal(pendingRaf.size, 0, '0 pending RAF callbacks under Calm Motion');

    let renderCalls = 0;
    const origRender = map.render.bind(map);
    map.render = () => { renderCalls++; origRender(); };

    // Pointer drag redraws on demand without starting RAF
    map.onPointerDown({ clientX: 100, clientY: 100 });
    map.onPointerMove({ clientX: 140, clientY: 110 });
    map.onPointerUp({ clientX: 140, clientY: 110 });
    assert.equal(renderCalls, 1, 'dragging updates paused map on demand');
    assert.equal(pendingRaf.size, 0, 'dragging does not start continuous RAF');

    // Wheel zoom snaps zoom in static frame and redraws on demand
    map.onWheel({ preventDefault: noop, deltaY: -100 });
    assert.equal(renderCalls, 2, 'wheel zoom updates paused map on demand');
    assert.equal(map.camera.zoom, map.camera.targetZoom, 'zoom snaps to targetZoom on static frame');
    assert.equal(pendingRaf.size, 0, 'wheel zoom does not start continuous RAF');

    // Keyboard orbit redraws on demand
    map.onKeyDown({ key: 'ArrowRight', code: 'ArrowRight', preventDefault: noop });
    assert.equal(renderCalls, 3, 'keyboard orbit updates paused map on demand');
    assert.equal(pendingRaf.size, 0, 'keyboard orbit does not start continuous RAF');

    // Tapping a landmark redraws on demand
    map.onEntityTapped({ type: 'waypoint', data: { id: 'wp_1' }, screenX: 100, screenY: 100 });
    assert.equal(renderCalls, 4, 'selecting a waypoint updates paused map on demand');
    assert.equal(pendingRaf.size, 0, 'selecting a waypoint does not start continuous RAF');

    // Toggle Calm Motion OFF -> resumes RAF
    toggleCalmMotion();
    assert.equal(map.isRunning, true, 'map resumes RAF when Calm Motion toggled off');
    assert.equal(pendingRaf.size, 1, '1 pending RAF callback when motion allowed');

    // Toggle Calm Motion ON -> pauses immediately
    toggleCalmMotion();
    assert.equal(map.isRunning, false, 'map pauses immediately when Calm Motion toggled on');
    assert.equal(pendingRaf.size, 0, '0 pending RAF callbacks after pausing');

    // Destroy unsubscribes cleanly
    map.destroy();
    toggleCalmMotion(); // off
    assert.equal(map.isRunning, false, 'destroyed map does not resume on Calm Motion toggle');
    assert.equal(pendingRaf.size, 0, '0 pending RAF callbacks after destroy');
    resetMotion();
  });

  // ============================================================================
  // 4. WorkoutHeroDuoCanvas & WorkoutHero3DStage parity
  // ============================================================================
  console.log('\n--- 4. WorkoutHeroDuoCanvas & WorkoutHero3DStage Calm Motion behavior ---');

  check('WorkoutHeroDuoCanvas renders static frame, redraws on workout/timer updates, toggles, and cleans up', () => {
    resetMotion();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');

    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ width: 640, height: 360 });
    const origCreateEl = document.createElement.bind(document);
    document.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas') {
        el.getContext = () => createStub2DCtx();
      }
      return el;
    };

    let duo;
    try {
      duo = new WorkoutHeroDuoCanvas(container, { workoutId: 'velociraptor_run', coachId: '2' });
    } finally {
      document.createElement = origCreateEl;
    }

    assert.equal(duo.isRunning, false, 'WorkoutHeroDuoCanvas not running under Calm Motion');
    assert.equal(duo.rafId, null, 'WorkoutHeroDuoCanvas rafId is null');
    assert.equal(pendingRaf.size, 0, '0 pending RAF callbacks');

    let renders = 0;
    const origRender = duo.render.bind(duo);
    duo.render = () => { renders++; origRender(); };

    duo.setWorkout('trex_run', '1', 110);
    assert.equal(renders, 1, 'setWorkout redraws static frame while paused');
    duo.setTimeRemaining(42);
    assert.equal(renders, 2, 'setTimeRemaining redraws static frame while paused');
    assert.equal(pendingRaf.size, 0, 'updates do not start RAF');

    toggleCalmMotion(); // off
    assert.equal(duo.isRunning, true && pendingRaf.size === 1, 'resumes RAF when Calm Motion toggled off');
    toggleCalmMotion(); // on
    assert.equal(duo.isRunning, false, 'pauses immediately when Calm Motion toggled on');
    assert.equal(pendingRaf.size, 0, '0 pending RAF after pause');

    duo.destroy();
    toggleCalmMotion(); // off
    assert.equal(duo.isRunning, false, 'destroyed WorkoutHeroDuoCanvas does not resume');
    assert.equal(pendingRaf.size, 0, '0 pending RAF after destroy');
    resetMotion();
  });

  check('WorkoutHero3DStage (WebGL path) renders static frame, redraws on workout/timer updates, toggles, and cleans up', () => {
    resetMotion();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');

    const origWebGLCtor = window.WebGLRenderingContext;
    window.WebGLRenderingContext = function () {};
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ width: 640, height: 360 });
    const drawCounter = { count: 0 };
    const origCreateEl = document.createElement.bind(document);
    document.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas') {
        el.getContext = (type) => (type === 'webgl2' || type === 'webgl' ? createStubWebGLCtx(drawCounter) : createStub2DCtx());
      }
      return el;
    };

    let stage;
    try {
      stage = new WorkoutHero3DStage(container, { workoutId: 'velociraptor_run', coachId: '2' });
    } finally {
      document.createElement = origCreateEl;
      if (origWebGLCtor === undefined) delete window.WebGLRenderingContext;
      else window.WebGLRenderingContext = origWebGLCtor;
    }

    assert.equal(stage.isFallback, false, 'WorkoutHero3DStage initialized in WebGL mode');
    assert.equal(stage.isRunning, false, 'WorkoutHero3DStage not running under Calm Motion');
    assert.equal(stage.rafId, null, 'WorkoutHero3DStage rafId is null');
    assert.equal(pendingRaf.size, 0, '0 pending RAF callbacks');
    assert.ok(drawCounter.count > 0, 'static WebGL frame was drawn on startup');

    let renders = 0;
    const origRender = stage.render.bind(stage);
    stage.render = () => { renders++; origRender(); };

    stage.setWorkout('brachiosaurus_stretch', '3', 90);
    assert.equal(renders, 1, 'setWorkout redraws static 3D pose while paused');
    stage.setTimeRemaining(30);
    assert.equal(renders, 2, 'setTimeRemaining redraws static 3D pose while paused');
    assert.equal(pendingRaf.size, 0, 'updates do not start RAF');

    toggleCalmMotion(); // off
    assert.equal(stage.isRunning, true, 'WorkoutHero3DStage resumes RAF when Calm Motion toggled off');
    assert.equal(pendingRaf.size, 1, '1 pending RAF callback');
    toggleCalmMotion(); // on
    assert.equal(stage.isRunning, false, 'WorkoutHero3DStage pauses immediately when Calm Motion toggled on');
    assert.equal(pendingRaf.size, 0, '0 pending RAF after pause');

    stage.destroy();
    toggleCalmMotion(); // off
    assert.equal(stage.isRunning, false, 'destroyed WorkoutHero3DStage does not resume');
    assert.equal(pendingRaf.size, 0, '0 pending RAF after destroy');
    resetMotion();
  });

  // ============================================================================
  // 5. RewardModal celebration WebGL shader
  // ============================================================================
  console.log('\n--- 5. RewardModal celebration shader Calm Motion behavior ---');

  check('RewardModal shader renders 1 static frame under Calm Motion, toggles cleanly, and stops on dismissRewardModal()', () => {
    resetMotion();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    store.state.activeView = 'dashboard';
    store.state.rewardModal = { isOpen: true, title: 'Hero Badge', message: 'Great job!', hasSpokenCelebration: true };

    const drawCounter = { count: 0 };
    const backdrop = document.createElement('div');
    backdrop.id = 'reward-modal-backdrop';
    const canvas = document.createElement('canvas');
    canvas.id = 'reward-celebration-canvas';
    canvas.getContext = (type) => (type === 'webgl' || type === 'experimental-webgl' ? createStubWebGLCtx(drawCounter) : null);

    const origGetById = document.getElementById.bind(document);
    document.getElementById = (id) => {
      if (id === 'reward-modal-backdrop') return backdrop;
      if (id === 'reward-celebration-canvas') return canvas;
      return origGetById(id);
    };

    try {
      attachRewardModalListeners();
      assert.equal(drawCounter.count, 1, 'RewardModal draws exactly 1 static celebration frame under Calm Motion');
      assert.equal(pendingRaf.size, 0, 'RewardModal holds 0 pending RAF callbacks under Calm Motion');

      // Toggle Calm Motion OFF -> resumes shader RAF
      toggleCalmMotion();
      assert.equal(pendingRaf.size, 1, 'RewardModal resumes shader RAF when Calm Motion toggled off');

      // Toggle Calm Motion ON -> pauses immediately & draws static frame
      toggleCalmMotion();
      assert.equal(pendingRaf.size, 0, 'RewardModal cancels shader RAF when Calm Motion toggled on');
      assert.equal(drawCounter.count, 2, 'RewardModal draws static resting frame on pause');

      // Dismiss modal -> stops loop and unsubscribes from Calm Motion
      dismissRewardModal();
      toggleCalmMotion(); // off
      assert.equal(pendingRaf.size, 0, 'dismissRewardModal() unsubscribes shader loop from Calm Motion');
    } finally {
      document.getElementById = origGetById;
      dismissRewardModal();
      resetMotion();
    }
  });

  check('OS prefers-reduced-motion change via watchOsReducedMotion pauses active loops', () => {
    resetMotion();
    const unsubOs = watchOsReducedMotion();
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ width: 640, height: 360 });
    const origCreateEl = document.createElement.bind(document);
    document.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas') el.getContext = () => createStub2DCtx();
      return el;
    };
    let duo;
    try {
      duo = new WorkoutHeroDuoCanvas(container, { workoutId: 'velociraptor_run' });
    } finally {
      document.createElement = origCreateEl;
    }

    try {
      assert.equal(duo.isRunning, true, 'starts running when OS motion is allowed');
      assert.equal(pendingRaf.size, 1, '1 pending RAF');
      setOs(true);
      assert.equal(duo.isRunning, false, 'pauses when OS switches to prefers-reduced-motion: reduce');
      assert.equal(pendingRaf.size, 0, '0 pending RAF after OS switch');
      setOs(false);
      assert.equal(duo.isRunning, true, 'resumes when OS switches back to no-preference');
      assert.equal(pendingRaf.size, 1, '1 pending RAF after OS restore');
    } finally {
      duo.destroy();
      unsubOs();
      resetMotion();
    }
  });
} finally {
  restoreRafStub();
}

console.log('\n=============================================');
console.log(`3D & CANVAS CALM MOTION TESTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================\n');
if (failed > 0) process.exit(1);
process.exit(0);
