import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  registerActiveCanvas,
  destroyActiveCanvas
} from '../src/utils/activeViewCanvasRegistry.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import {
  renderWorldAdventureMapView,
  attachWorldAdventureMapListeners,
  abandonSession
} from '../src/views/WorldAdventureMapView.js';
import { store } from '../src/state/store.js';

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

function getWindowListenerCount(types = ['pointermove', 'pointerup', 'resize']) {
  return types.reduce((sum, type) => sum + (windowListeners.get(type)?.size || 0), 0);
}

function resetTracking() {
  destroyActiveCanvas();
  abandonSession();
  activeRafs.clear();
  for (const set of windowListeners.values()) set.clear();
}

// Seed minimal hero & pet state for WorldAdventureMapView
store.state.heroes = [
  {
    id: 'hero_map_teardown',
    name: 'Atlas',
    coins: 50,
    points: 100,
    xp: 25,
    level: 2,
    activePetId: 'pet_1',
    gameDifficulty: 'medium'
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.pets = [{ id: 'pet_1', name: 'Rex', species: 'dino' }];

console.log('\n--- 1. activeViewCanvasRegistry supports { destroy() } instances and bare cleanup functions ---');

check('destroys { destroy() } instance on destroyActiveCanvas() and is idempotent', () => {
  destroyActiveCanvas();
  let calls = 0;
  const instance = { destroy() { calls += 1; } };
  registerActiveCanvas(instance);
  destroyActiveCanvas();
  assert.equal(calls, 1, 'destroy() should be called once');
  destroyActiveCanvas();
  assert.equal(calls, 1, 'repeated destroyActiveCanvas() should be idempotent');
});

check('invokes bare cleanup function on destroyActiveCanvas() and is idempotent', () => {
  destroyActiveCanvas();
  let calls = 0;
  registerActiveCanvas(() => { calls += 1; });
  destroyActiveCanvas();
  assert.equal(calls, 1, 'bare cleanup function should be called once');
  destroyActiveCanvas();
  assert.equal(calls, 1, 'repeated destroyActiveCanvas() should not re-invoke bare function');
});

check('tears down previous bare function or object when registering a new canvas', () => {
  destroyActiveCanvas();
  const order = [];
  const fnCleanup = () => order.push('fn');
  const objCleanup = { destroy() { order.push('obj'); } };

  registerActiveCanvas(fnCleanup);
  registerActiveCanvas(fnCleanup); // same reference should not tear down
  assert.deepEqual(order, [], 're-registering same cleanup should not invoke it');

  registerActiveCanvas(objCleanup);
  assert.deepEqual(order, ['fn'], 'replacing bare function with object should invoke bare function');

  destroyActiveCanvas();
  assert.deepEqual(order, ['fn', 'obj'], 'destroyActiveCanvas should destroy replacement object');
});

check('catches cleanup errors without blocking subsequent registrations or teardowns', () => {
  destroyActiveCanvas();
  const origWarn = console.warn;
  let warned = 0;
  console.warn = () => { warned += 1; };
  try {
    registerActiveCanvas(() => { throw new Error('boom'); });
    destroyActiveCanvas();
    assert.equal(warned, 1, 'cleanup error should be logged via console.warn');

    let nextDestroyed = false;
    registerActiveCanvas({ destroy() { nextDestroyed = true; } });
    destroyActiveCanvas();
    assert.equal(nextDestroyed, true, 'subsequent registrations should still tear down cleanly');
  } finally {
    console.warn = origWarn;
  }
});

console.log('\n--- 2. WorldAdventureMapCanvas registers itself and tears down via destroyActiveCanvas() ---');

check('destroyActiveCanvas() cancels RAF and removes all window listeners for WorldAdventureMapCanvas', () => {
  resetTracking();
  const canvasEl = document.createElement('canvas');
  canvasEl.id = 'world-adventure-canvas-direct';
  const instance = new WorldAdventureMapCanvas(canvasEl);

  assert.equal(activeRafs.size, 1, `expected 1 active RAF after construction, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    3,
    `expected 3 window listeners (pointermove, pointerup, resize), got ${getWindowListenerCount()}`
  );

  destroyActiveCanvas();
  assert.equal(activeRafs.size, 0, `expected 0 active RAFs after destroyActiveCanvas(), got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    0,
    `expected 0 window listeners after destroyActiveCanvas(), got ${getWindowListenerCount()}`
  );
  assert.equal(instance.animFrameId, null, 'animFrameId should be cleared to null');

  // Repeated teardown must be idempotent
  destroyActiveCanvas();
  instance.destroy();
  assert.equal(activeRafs.size, 0, 'RAF count should remain 0 after repeated teardown');
  assert.equal(getWindowListenerCount(), 0, 'window listener count should remain 0 after repeated teardown');
});

console.log('\n--- 3. WorldAdventureMapView.abandonSession() tears down activeCanvasInstance ---');

check('abandonSession() cancels RAF and removes window listeners when leaving island view', () => {
  resetTracking();
  store.setWorldMapTab('island');
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();

  assert.equal(activeRafs.size, 1, `expected 1 active RAF on island tab, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    3,
    `expected 3 window listeners on island tab, got ${getWindowListenerCount()}`
  );

  abandonSession();
  assert.equal(activeRafs.size, 0, `expected 0 active RAFs after abandonSession(), got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    0,
    `expected 0 window listeners after abandonSession(), got ${getWindowListenerCount()}`
  );

  // Idempotent when called again and combined with destroyActiveCanvas()
  abandonSession();
  destroyActiveCanvas();
  assert.equal(activeRafs.size, 0, 'RAF count should remain 0 after repeated abandonSession()');
  assert.equal(getWindowListenerCount(), 0, 'window listener count should remain 0 after repeated abandonSession()');
});

console.log('\n--- 4. Switching from island tab to path tab tears down activeCanvasInstance ---');

check('attachWorldAdventureMapListeners() destroys activeCanvasInstance when activeTab !== island', () => {
  resetTracking();
  store.setWorldMapTab('island');
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();

  assert.equal(activeRafs.size, 1, `expected 1 active RAF on island tab, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    3,
    `expected 3 window listeners on island tab, got ${getWindowListenerCount()}`
  );

  // Switch to path tab and re-attach listeners without calling destroyActiveCanvas()
  store.setWorldMapTab('path');
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();

  assert.equal(activeRafs.size, 0, `expected 0 active RAFs after switching to path tab, got ${activeRafs.size}`);
  assert.equal(
    getWindowListenerCount(),
    0,
    `expected 0 window listeners after switching to path tab, got ${getWindowListenerCount()}`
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
