import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { createCanvasAnimationLoop } from '../src/utils/canvasAnimationLoop.js';
import { CALM_MOTION_STORAGE_KEY } from '../src/utils/reducedMotion.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import { BaseArcadeGame } from '../src/arcade/BaseArcadeGame.js';
import { ArcadeModal } from '../src/arcade/ArcadeModal.js';
import { HanaBattle3DService, hanaBattle3DService } from '../src/services/hanaBattle3DService.js';
import { PetSanctuaryCanvas } from '../src/components/PetSanctuaryCanvas.js';
import {
  triggerInteractiveCelebration,
  closeInteractiveCelebration
} from '../src/components/InteractiveCelebrationOverlay.js';
import {
  renderParentStudioView,
  attachParentStudioListeners,
  unmount as unmountParentStudioView
} from '../src/views/ParentStudioView.js';
import {
  renderBattleView,
  attachBattleListeners,
  startBattle,
  abandonBattleIfRunning
} from '../src/views/BattleView.js';
import { store } from '../src/state/store.js';

// ---------------------------------------------------------------------------
// Deterministic document visibility + RAF test harness
// ---------------------------------------------------------------------------
let mockHidden = false;
const docListeners = new Map();
const origDocAdd = document.addEventListener?.bind(document);
const origDocRemove = document.removeEventListener?.bind(document);

Object.defineProperty(document, 'hidden', {
  configurable: true,
  get: () => mockHidden
});

document.addEventListener = (type, fn, opts) => {
  if (!docListeners.has(type)) docListeners.set(type, new Set());
  docListeners.get(type).add(fn);
  if (origDocAdd) origDocAdd(type, fn, opts);
};

document.removeEventListener = (type, fn, opts) => {
  docListeners.get(type)?.delete(fn);
  if (origDocRemove) origDocRemove(type, fn, opts);
};

function setDocumentHidden(hidden) {
  mockHidden = Boolean(hidden);
  const listeners = Array.from(docListeners.get('visibilitychange') || []);
  for (const fn of listeners) {
    fn({ type: 'visibilitychange' });
  }
}

function visibilityListenerCount() {
  return docListeners.get('visibilitychange')?.size || 0;
}

let nextRafId = 1;
const pendingRafs = new Map();
const cancelledRafIds = [];

globalThis.requestAnimationFrame = (cb) => {
  const id = nextRafId++;
  pendingRafs.set(id, cb);
  return id;
};

globalThis.cancelAnimationFrame = (id) => {
  cancelledRafIds.push(id);
  pendingRafs.delete(id);
};

function resetRafTracking() {
  pendingRafs.clear();
  cancelledRafIds.length = 0;
  mockHidden = false;
}

function flushNextRaf(timestamp) {
  const first = pendingRafs.entries().next();
  if (first.done) return false;
  const [id, cb] = first.value;
  pendingRafs.delete(id);
  cb(timestamp);
  return true;
}

const noop = () => {};
function createStubCtx() {
  return new Proxy(
    {
      canvas: { width: 640, height: 400 },
      measureText: () => ({ width: 20 })
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (prop === 'createRadialGradient' || prop === 'createLinearGradient') {
          return () => ({ addColorStop: noop });
        }
        return noop;
      }
    }
  );
}

function createStubCanvas(width = 640, height = 400) {
  return {
    width,
    height,
    isConnected: true,
    style: {},
    parentElement: { getBoundingClientRect: () => ({ width, height }) },
    getContext: () => createStubCtx(),
    addEventListener: noop,
    removeEventListener: noop,
    setAttribute: noop,
    getAttribute: () => null,
    focus: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height })
  };
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  resetRafTracking();
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Seed minimal store state for view tests
store.state.heroes = [
  {
    id: 'hero_vis_1',
    name: 'Nova',
    coins: 120,
    points: 200,
    xp: 40,
    level: 2,
    activePetId: '1',
    gameDifficulty: 'medium'
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.pets = [{ id: '1', name: 'Rex', species: 'dino', key: 'rex' }];

console.log('\n--- 1. createCanvasAnimationLoop visibility pausing & Calm Motion ---');

await test('pauses and cancels RAF on document.hidden=true, resumes with fresh timestamp & clamped non-negative dt', () => {
  let fakeNow = 1000;
  const frames = [];
  const visEvents = [];
  let resumeCalls = 0;
  const beforeListeners = visibilityListenerCount();

  const loop = createCanvasAnimationLoop({
    maxDt: 32,
    unit: 'ms',
    now: () => fakeNow,
    onFrame: (dt, ts) => frames.push({ dt, ts }),
    onVisibilityChange: (hidden) => visEvents.push(hidden),
    onResume: () => { resumeCalls += 1; }
  });

  loop.start();
  assert.equal(loop.isRunning, true);
  assert.equal(pendingRafs.size, 1);
  assert.equal(visibilityListenerCount(), beforeListeners + 1);

  const initialRafId = loop.rafId;
  // Hide tab
  setDocumentHidden(true);
  assert.equal(loop.isRunning, false);
  assert.equal(loop.rafId, null);
  assert.equal(pendingRafs.size, 0);
  assert.ok(cancelledRafIds.includes(initialRafId), 'pending RAF should be cancelled on hide');
  assert.deepEqual(visEvents, [true]);

  // Stray tick while hidden must not run onFrame or reschedule
  loop.tick(2000);
  assert.equal(frames.length, 0);
  assert.equal(pendingRafs.size, 0);

  // Advance clock while backgrounded, then resume
  fakeNow = 60000;
  setDocumentHidden(false);
  assert.equal(loop.isRunning, true);
  assert.equal(loop.lastTimestamp, 60000);
  assert.equal(pendingRafs.size, 1);
  assert.deepEqual(visEvents, [true, false]);
  assert.equal(resumeCalls, 1);

  // First resumed frame with stale earlier timestamp clamps dt to 0 (non-negative)
  flushNextRaf(59990);
  assert.deepEqual(frames[0], { dt: 0, ts: 59990 });

  // Next frame with large spike clamps dt to maxDt (32)
  flushNextRaf(60500);
  assert.deepEqual(frames[1], { dt: 32, ts: 60500 });

  // stop() removes visibilitychange listener and prevents resume
  loop.stop();
  assert.equal(visibilityListenerCount(), beforeListeners);
  setDocumentHidden(true);
  setDocumentHidden(false);
  assert.equal(loop.isRunning, false);
  assert.equal(pendingRafs.size, 0);
});

await test('preserves Calm Motion on tab resume without restarting continuous RAF', () => {
  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');

  try {
    let staticDraws = 0;
    let animDraws = 0;
    let resumeCalls = 0;

    const loop = createCanvasAnimationLoop({
      pauseOnReducedMotion: true,
      onFrame: () => { animDraws += 1; },
      onStaticFrame: () => { staticDraws += 1; },
      onResume: () => { resumeCalls += 1; }
    });

    loop.start();
    assert.equal(staticDraws, 1);
    assert.equal(animDraws, 0);
    assert.equal(pendingRafs.size, 0);

    setDocumentHidden(true);
    setDocumentHidden(false);
    assert.equal(loop.isRunning, false, 'Calm Motion loop must stay paused on tab resume');
    assert.equal(loop.rafId, null);
    assert.equal(pendingRafs.size, 0);
    assert.equal(animDraws, 0);
    assert.equal(resumeCalls, 1);

    loop.stop();
  } finally {
    localStorage.removeItem(CALM_MOTION_STORAGE_KEY);
  }
});

await test('starting while document.hidden=true defers RAF until visible', () => {
  mockHidden = true;
  const loop = createCanvasAnimationLoop({
    onFrame: noop
  });

  loop.start();
  assert.equal(loop.isRunning, false);
  assert.equal(pendingRafs.size, 0);

  setDocumentHidden(false);
  assert.equal(loop.isRunning, true);
  assert.equal(pendingRafs.size, 1);

  loop.stop();
});

console.log('\n--- 2. WorldAdventureMapCanvas centralized visibility & _environmentDirty ---');

await test('WorldAdventureMapCanvas pauses on hide, marks _environmentDirty on resume, and cleans up on destroy', () => {
  const beforeListeners = visibilityListenerCount();
  const canvas = createStubCanvas(800, 620);
  const map = new WorldAdventureMapCanvas(canvas, {});

  assert.equal(map.isRunning, true);
  assert.equal(pendingRafs.size, 1);
  assert.equal(visibilityListenerCount(), beforeListeners + 1);

  map._environmentDirty = false;
  setDocumentHidden(true);
  assert.equal(map.isRunning, false);
  assert.equal(pendingRafs.size, 0);

  setDocumentHidden(false);
  assert.equal(map._environmentDirty, true, '_environmentDirty should be set on resume');
  assert.equal(map.isRunning, true);
  assert.equal(pendingRafs.size, 1);

  map.destroy();
  assert.equal(map.isRunning, false);
  assert.equal(pendingRafs.size, 0);
  assert.equal(visibilityListenerCount(), beforeListeners);
});

console.log('\n--- 3. BaseArcadeGame & ArcadeModal visibility pausing ---');

await test('BaseArcadeGame pauses/cancels RAF on hide, resumes on show, and preserves manual pause', () => {
  class StubArcadeGame extends BaseArcadeGame {
    constructor(canvas) {
      super(canvas, {}, { maxDt: 0.1 });
      this.updates = [];
      this.renders = 0;
    }
    update(dt) { this.updates.push(dt); }
    render() { this.renders += 1; }
  }

  const beforeListeners = visibilityListenerCount();
  const game = new StubArcadeGame(createStubCanvas());
  game.start();
  assert.equal(game.paused, false);
  assert.equal(pendingRafs.size, 1);

  // Hide cancels pending RAF
  const firstId = game.animId;
  setDocumentHidden(true);
  assert.equal(game.paused, true);
  assert.equal(game.animId, null);
  assert.equal(pendingRafs.size, 0);
  assert.ok(cancelledRafIds.includes(firstId));

  // Show resumes active game
  setDocumentHidden(false);
  assert.equal(game.paused, false);
  assert.equal(pendingRafs.size, 1);

  // Manual user pause stays paused across hide/show cycle
  game.pause();
  assert.equal(game.paused, true);
  assert.equal(pendingRafs.size, 0);
  setDocumentHidden(true);
  setDocumentHidden(false);
  assert.equal(game.paused, true, 'manually paused game must remain paused after tab hide/show');
  assert.equal(pendingRafs.size, 0);

  game.destroy();
  assert.equal(visibilityListenerCount(), beforeListeners);
});

await test('ArcadeModal pauses gameInstance on hide and respects manual pause state on show', () => {
  const beforeListeners = visibilityListenerCount();
  const modal = new ArcadeModal('starlight_runner', store.state.selectedHero);

  let pauseCount = 0;
  let resumeCount = 0;
  modal.gameInstance = {
    pause() { pauseCount += 1; },
    resume() { resumeCount += 1; },
    destroy() {}
  };
  modal.modalEl = document.createElement('div');
  document.addEventListener('visibilitychange', modal.handleVisibilityChange);

  // Active game: hide pauses, show resumes
  modal.isPaused = false;
  setDocumentHidden(true);
  assert.equal(pauseCount, 1);
  assert.equal(resumeCount, 0);

  setDocumentHidden(false);
  assert.equal(resumeCount, 1);

  // User manually paused: hide/show must NOT resume
  modal.isPaused = true;
  setDocumentHidden(true);
  setDocumentHidden(false);
  assert.equal(resumeCount, 1, 'ArcadeModal must not resume manually paused game on visibilitychange');

  modal.close();
  assert.equal(visibilityListenerCount(), beforeListeners);
});

console.log('\n--- 4. HanaBattle3DService & BattleView visibility pausing ---');

await test('HanaBattle3DService pauseRenderLoop/resumeRenderLoop cancel and resume RAF cleanly', async () => {
  const svc = new HanaBattle3DService();
  const canvas = createStubCanvas(600, 420);
  await svc.init(canvas, {});

  assert.ok(svc.animId !== null);
  assert.equal(pendingRafs.size, 1);

  const scheduledId = svc.animId;
  svc.pauseRenderLoop();
  assert.equal(svc.animId, null);
  assert.equal(svc.isRenderLoopPaused, true);
  assert.equal(pendingRafs.size, 0);
  assert.ok(cancelledRafIds.includes(scheduledId));

  // Manual tick while paused does not reschedule
  svc.renderLoop(1000);
  assert.equal(pendingRafs.size, 0);

  // Resume reschedules RAF and resets lastTime
  svc.resumeRenderLoop();
  assert.equal(svc.isRenderLoopPaused, false);
  assert.ok(svc.animId !== null);
  assert.equal(pendingRafs.size, 1);

  svc.destroy();
  assert.equal(pendingRafs.size, 0);
});

await test('BattleView handleBattleVisibilityChange pauses and resumes hanaBattle3DService render loop', () => {
  const origPause = hanaBattle3DService.pauseRenderLoop.bind(hanaBattle3DService);
  const origResume = hanaBattle3DService.resumeRenderLoop.bind(hanaBattle3DService);
  let pauseCalls = 0;
  let resumeCalls = 0;
  hanaBattle3DService.pauseRenderLoop = () => { pauseCalls += 1; };
  hanaBattle3DService.resumeRenderLoop = () => { resumeCalls += 1; };

  try {
    document.body.innerHTML = `<div id="app">${renderBattleView()}</div>`;
    attachBattleListeners();
    startBattle({ manualMode: true });

    setDocumentHidden(true);
    assert.equal(pauseCalls, 1, 'BattleView should call pauseRenderLoop on hide');
    assert.equal(resumeCalls, 0);

    setDocumentHidden(false);
    assert.equal(resumeCalls, 1, 'BattleView should call resumeRenderLoop on show');
  } finally {
    abandonBattleIfRunning();
    hanaBattle3DService.pauseRenderLoop = origPause;
    hanaBattle3DService.resumeRenderLoop = origResume;
    document.body.innerHTML = '';
  }
});

console.log('\n--- 5. ParentStudioView isometric stage visibility & disconnect guard ---');

await test('ParentStudioView isometric stage pauses on hide, resumes on show, and stops when canvas disconnects', () => {
  const beforeListeners = visibilityListenerCount();
  document.body.innerHTML = `<div id="app">${renderParentStudioView()}</div>`;

  // Switch to a non-gear category (furniture) so drawIsometricStage runs
  attachParentStudioListeners();
  const furnitureBtn = document.querySelector('.studio-category-pill[data-category="furniture"]');
  assert.ok(furnitureBtn, 'furniture category pill should exist');
  furnitureBtn.click();
  document.body.innerHTML = `<div id="app">${renderParentStudioView()}</div>`;
  const canvasEl = document.getElementById('parent-ai-preview-canvas');
  assert.ok(canvasEl, 'studio preview canvas should exist');
  canvasEl.width = 320;
  canvasEl.height = 240;
  canvasEl.isConnected = true;
  canvasEl.getContext = () => createStubCtx();

  resetRafTracking();
  attachParentStudioListeners();
  assert.equal(pendingRafs.size, 1, 'isometric stage should schedule RAF');

  // Hide tab cancels RAF
  setDocumentHidden(true);
  assert.equal(pendingRafs.size, 0, 'isometric stage should cancel RAF when hidden');

  // Show tab resumes RAF
  setDocumentHidden(false);
  assert.equal(pendingRafs.size, 1, 'isometric stage should resume RAF when visible');

  // Disconnecting canvas stops loop on next frame
  canvasEl.isConnected = false;
  flushNextRaf(2000);
  assert.equal(pendingRafs.size, 0, 'isometric stage should stop when studioCanvasEl.isConnected is false');

  unmountParentStudioView();
  document.body.innerHTML = '';
  assert.equal(visibilityListenerCount(), beforeListeners);
});

console.log('\n--- 6. InteractiveCelebrationOverlay visibility pausing ---');

await test('InteractiveCelebrationOverlay pauses on hide, resumes on show, and stops on close', () => {
  const beforeListeners = visibilityListenerCount();
  document.body.innerHTML = '';
  const origCreateEl = document.createElement.bind(document);
  document.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (String(tag).toLowerCase() === 'canvas') {
      el.getContext = () => createStubCtx();
    }
    return el;
  };

  try {
    triggerInteractiveCelebration(10);
    // Drain any one-shot ARIA announceStatus RAF so only the celebration loop RAF remains
    for (const [id, cb] of Array.from(pendingRafs.entries())) {
      pendingRafs.delete(id);
      cb(1016);
    }
    assert.equal(pendingRafs.size, 1, 'celebration overlay should schedule 1 continuous RAF');

    setDocumentHidden(true);
    assert.equal(pendingRafs.size, 0, 'celebration overlay should pause and cancel RAF when hidden');

    setDocumentHidden(false);
    assert.equal(pendingRafs.size, 1, 'celebration overlay should resume RAF when visible');

    closeInteractiveCelebration();
    assert.equal(pendingRafs.size, 0, 'celebration overlay should stop RAF on close');
    assert.equal(visibilityListenerCount(), beforeListeners);
  } finally {
    document.createElement = origCreateEl;
    closeInteractiveCelebration();
    document.body.innerHTML = '';
  }
});

console.log('\n--- 7. PetSanctuaryCanvas belly tickle interval cleanup ---');

await test('PetSanctuaryCanvas.triggerBellyTickle clears prior interval and destroy() clears active tickle interval', () => {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let nextIntervalId = 100;
  const activeIntervals = new Map();
  const clearedIntervals = [];

  globalThis.setInterval = (fn, ms) => {
    const id = nextIntervalId++;
    activeIntervals.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    clearedIntervals.push(id);
    activeIntervals.delete(id);
  };

  try {
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ width: 600, height: 480 });
    const origCreateEl = document.createElement.bind(document);
    document.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (String(tag).toLowerCase() === 'canvas') {
        el.getContext = () => createStubCtx();
      }
      return el;
    };

    try {
      const sanctuary = new PetSanctuaryCanvas(container, { petId: '1' });
      let renderIfPausedCalls = 0;
      const origRenderIfPaused = sanctuary.renderIfPaused.bind(sanctuary);
      sanctuary.renderIfPaused = () => {
        renderIfPausedCalls += 1;
        origRenderIfPaused();
      };

      // Trigger tickle; if re-entered while a prior interval exists, prior interval must be cleared
      sanctuary.triggerBellyTickle();
      assert.equal(activeIntervals.size, 1);
      const firstId = sanctuary._tickleIntervalId;
      assert.ok(firstId !== null);

      sanctuary.isTickled = false;
      sanctuary.triggerBellyTickle();
      assert.equal(activeIntervals.size, 1, 're-entering triggerBellyTickle must not leak prior interval');
      assert.ok(clearedIntervals.includes(firstId), 'prior tickle interval must be cleared');
      const secondId = sanctuary._tickleIntervalId;
      assert.notEqual(secondId, firstId);

      // Destroying sanctuary mid-tickle must clear the active interval
      const callsBeforeDestroy = renderIfPausedCalls;
      sanctuary.destroy();
      assert.equal(sanctuary._tickleIntervalId, null);
      assert.equal(activeIntervals.size, 0, 'destroy() must clear active tickle interval');
      assert.ok(clearedIntervals.includes(secondId));
      assert.equal(renderIfPausedCalls, callsBeforeDestroy, 'no further renderIfPaused calls after destroy');
    } finally {
      document.createElement = origCreateEl;
    }
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');

if (failed > 0) {
  process.exit(1);
}
