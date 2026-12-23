import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import { destroyActiveCanvas } from '../src/utils/activeViewCanvasRegistry.js';
import { setCalmMotionPreference } from '../src/utils/reducedMotion.js';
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

// Deterministic RAF tracking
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

// Track window listeners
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

// Track document listeners & visibility state
const docListeners = new Map();
const origDocAdd = document.addEventListener?.bind(document);
const origDocRemove = document.removeEventListener?.bind(document);
document.hidden = false;
document.addEventListener = (type, fn, opts) => {
  if (!docListeners.has(type)) docListeners.set(type, new Set());
  docListeners.get(type).add(fn);
  if (origDocAdd) origDocAdd(type, fn, opts);
};
document.removeEventListener = (type, fn, opts) => {
  docListeners.get(type)?.delete(fn);
  if (origDocRemove) origDocRemove(type, fn, opts);
};

function dispatchVisibilityChange(hidden) {
  document.hidden = hidden;
  const listeners = docListeners.get('visibilitychange');
  if (listeners) {
    for (const fn of [...listeners]) {
      fn({ type: 'visibilitychange' });
    }
  }
}

function getWindowListenerCount(types = ['pointermove', 'pointerup', 'resize']) {
  return types.reduce((sum, type) => sum + (windowListeners.get(type)?.size || 0), 0);
}

function getDocListenerCount(type = 'visibilitychange') {
  return docListeners.get(type)?.size || 0;
}

function createTrackedCanvas() {
  const canvasEl = document.createElement('canvas');
  canvasEl.id = 'world-adventure-canvas-perf';
  let linearGradientCalls = 0;
  let clearRectCalls = 0;

  const baseCtx = canvasEl.getContext('2d');
  const trackedCtx = new Proxy(baseCtx, {
    get(target, prop) {
      if (prop === 'createLinearGradient') {
        return (...args) => {
          linearGradientCalls += 1;
          return target.createLinearGradient(...args);
        };
      }
      if (prop === 'clearRect') {
        return (...args) => {
          clearRectCalls += 1;
          return target.clearRect(...args);
        };
      }
      return target[prop];
    }
  });

  canvasEl.getContext = () => trackedCtx;
  return {
    canvasEl,
    getLinearGradientCalls: () => linearGradientCalls,
    resetLinearGradientCalls: () => { linearGradientCalls = 0; },
    getClearRectCalls: () => clearRectCalls,
    resetClearRectCalls: () => { clearRectCalls = 0; }
  };
}

function stepFrames(count, startTs = 1000, stepMs = 16.67) {
  let ts = startTs;
  for (let i = 0; i < count; i++) {
    const entries = [...activeRafs.entries()];
    assert.ok(entries.length > 0, `expected an active RAF callback on frame ${i + 1}`);
    const [id, cb] = entries[0];
    activeRafs.delete(id);
    ts += stepMs;
    cb(ts);
  }
  return ts;
}

function resetState() {
  destroyActiveCanvas();
  activeRafs.clear();
  for (const set of windowListeners.values()) set.clear();
  for (const set of docListeners.values()) set.clear();
  document.hidden = false;
  setCalmMotionPreference('off');

  store.state.heroes = [
    {
      id: 'hero_perf',
      name: 'Nova',
      coins: 50,
      points: 100,
      xp: 25,
      level: 2,
      activePetId: 'pet_1',
      gameDifficulty: 'medium',
      worldMapProgress: { season: 'spring' }
    }
  ];
  store.state.selectedHero = store.state.heroes[0];
  store.state.pets = [{ id: 'pet_1', name: 'Rex', species: 'dino', color: '#2ecc71' }];
  store.state.habitIslands = [
    { id: 'habit_1', name: 'Brush Teeth', heroIds: ['hero_perf'] },
    { id: 'habit_2', name: 'Read Book', heroIds: ['hero_perf'] }
  ];
  store.state.taskForest = [
    { id: 'task_1', name: 'Tidy Room', heroIds: ['hero_perf'] }
  ];
  store.state.worldAdventureMap = {
    ...(store.state.worldAdventureMap || {}),
    season: 'spring',
    islandTimeOverride: 'day',
    bedtimeLullabyActive: false,
    customLandmarks: [],
    discoveredSecrets: [],
    parentHiddenChests: []
  };
}

const origHouseholdDayKey = store.householdDayKey.bind(store);
const origGetEffectiveSeason = store.getEffectiveSeason.bind(store);
const origGetDynamicWaypoints = store.getDynamicWaypoints.bind(store);
const origDateNow = Date.now;

console.log('\n--- 1. 60-frame steady-state caching (waypoints, day key, season, time-of-day, gradients) ---');

check('60 frames with unchanged state call householdDayKey, getEffectiveSeason, and waypoint key rebuild at most once', () => {
  resetState();

  let dayKeyCalls = 0;
  let seasonCalls = 0;
  let dynamicWaypointCalls = 0;
  let habitMapCalls = 0;
  let taskMapCalls = 0;
  let timeOfDayCalls = 0;

  const origHabitsMap = store.state.habitIslands.map.bind(store.state.habitIslands);
  const origTasksMap = store.state.taskForest.map.bind(store.state.taskForest);
  store.state.habitIslands.map = (...args) => {
    habitMapCalls += 1;
    return origHabitsMap(...args);
  };
  store.state.taskForest.map = (...args) => {
    taskMapCalls += 1;
    return origTasksMap(...args);
  };

  store.householdDayKey = (...args) => {
    dayKeyCalls += 1;
    return origHouseholdDayKey(...args);
  };
  store.getEffectiveSeason = (...args) => {
    seasonCalls += 1;
    return origGetEffectiveSeason(...args);
  };
  store.getDynamicWaypoints = (...args) => {
    dynamicWaypointCalls += 1;
    return origGetDynamicWaypoints(...args);
  };

  try {
    const tracked = createTrackedCanvas();
    const instance = new WorldAdventureMapCanvas(tracked.canvasEl);
    const origGetTimeOfDay = instance.getTimeOfDay.bind(instance);
    instance.getTimeOfDay = () => {
      timeOfDayCalls += 1;
      return origGetTimeOfDay();
    };

    stepFrames(60);

    assert.equal(dayKeyCalls, 1, `expected householdDayKey to be called once, got ${dayKeyCalls}`);
    assert.equal(seasonCalls, 1, `expected getEffectiveSeason to be called once, got ${seasonCalls}`);
    assert.equal(timeOfDayCalls, 1, `expected getTimeOfDay to be called once, got ${timeOfDayCalls}`);
    assert.equal(habitMapCalls, 1, `expected habit key rebuild once, got ${habitMapCalls}`);
    assert.equal(taskMapCalls, 1, `expected task key rebuild once, got ${taskMapCalls}`);
    assert.equal(dynamicWaypointCalls, 1, `expected getDynamicWaypoints once, got ${dynamicWaypointCalls}`);
    assert.equal(
      tracked.getLinearGradientCalls(),
      2,
      `expected 2 linear gradients (sky + water) across 60 stationary daytime frames, got ${tracked.getLinearGradientCalls()}`
    );

    instance.destroy();
  } finally {
    store.householdDayKey = origHouseholdDayKey;
    store.getEffectiveSeason = origGetEffectiveSeason;
    store.getDynamicWaypoints = origGetDynamicWaypoints;
  }
});

check('60 winter bedtime frames cache aurora, sky, and water gradients without per-frame allocations', () => {
  resetState();
  store.state.selectedHero.worldMapProgress.season = 'winter';
  store.state.worldAdventureMap.season = 'winter';
  store.state.worldAdventureMap.islandTimeOverride = 'bedtime';

  const tracked = createTrackedCanvas();
  const instance = new WorldAdventureMapCanvas(tracked.canvasEl);

  // Frame 1 creates sky (1) + 3 aurora layers (3) + water (1) = 5 gradients
  const tsAfterFirst = stepFrames(1);
  assert.equal(
    tracked.getLinearGradientCalls(),
    5,
    `expected 5 linear gradients on first winter bedtime frame, got ${tracked.getLinearGradientCalls()}`
  );

  // Remaining 59 frames create 0 gradients
  tracked.resetLinearGradientCalls();
  stepFrames(59, tsAfterFirst);
  assert.equal(
    tracked.getLinearGradientCalls(),
    0,
    `expected 0 linear gradient allocations across 59 subsequent winter bedtime frames, got ${tracked.getLinearGradientCalls()}`
  );

  // Orbiting camera invalidates only water gradient (1), not sky or aurora
  instance.orbitBy(0.25);
  stepFrames(1, tsAfterFirst + 1000);
  assert.equal(
    tracked.getLinearGradientCalls(),
    1,
    `expected 1 linear gradient (water) after camera orbit, got ${tracked.getLinearGradientCalls()}`
  );

  // Resizing invalidates sky (1) + aurora (3) + water (1) = 5 gradients
  tracked.resetLinearGradientCalls();
  instance.resize();
  stepFrames(1, tsAfterFirst + 1050);
  assert.equal(
    tracked.getLinearGradientCalls(),
    5,
    `expected 5 linear gradients recreated after resize, got ${tracked.getLinearGradientCalls()}`
  );

  instance.destroy();
});

console.log('\n--- 2. Cache invalidation on store updates and throttled midnight rollover ---');

check('store.notify() invalidates waypoint, season, and time-of-day caches', () => {
  resetState();

  let dynamicWaypointCalls = 0;
  let seasonCalls = 0;
  store.getDynamicWaypoints = (...args) => {
    dynamicWaypointCalls += 1;
    return origGetDynamicWaypoints(...args);
  };
  store.getEffectiveSeason = (...args) => {
    seasonCalls += 1;
    return origGetEffectiveSeason(...args);
  };

  try {
    const tracked = createTrackedCanvas();
    const instance = new WorldAdventureMapCanvas(tracked.canvasEl);
    let ts = stepFrames(5);

    assert.equal(dynamicWaypointCalls, 1, 'initial build should call getDynamicWaypoints once');
    assert.equal(seasonCalls, 1, 'initial build should call getEffectiveSeason once');

    // Mutate habits and season and notify store
    store.state.habitIslands = [
      ...store.state.habitIslands,
      { id: 'habit_3', name: 'Stretch', heroIds: ['hero_perf'] }
    ];
    store.state.selectedHero.worldMapProgress.season = 'autumn';
    store.state.worldAdventureMap.season = 'autumn';
    store.state.worldAdventureMap.islandTimeOverride = 'sunset';
    store.notify();

    ts = stepFrames(5, ts);
    assert.equal(dynamicWaypointCalls, 2, `expected getDynamicWaypoints to rebuild after store.notify(), got ${dynamicWaypointCalls}`);
    assert.equal(seasonCalls, 2, `expected getEffectiveSeason to refresh after store.notify(), got ${seasonCalls}`);
    assert.equal(instance._cachedSeason, 'autumn', 'cached season should update to autumn');
    assert.equal(instance._cachedTimeOfDay, 'sunset', 'cached timeOfDay should update to sunset');

    instance.destroy();
  } finally {
    store.getDynamicWaypoints = origGetDynamicWaypoints;
    store.getEffectiveSeason = origGetEffectiveSeason;
  }
});

check('throttled 60s clock check detects midnight rollover and invalidates waypoints once', () => {
  resetState();

  let fakeNow = 1_700_000_000_000;
  let fakeDay = '2026-12-23';
  let dayKeyCalls = 0;
  let dynamicWaypointCalls = 0;

  Date.now = () => fakeNow;
  store.householdDayKey = () => {
    dayKeyCalls += 1;
    return fakeDay;
  };
  store.getDynamicWaypoints = (...args) => {
    dynamicWaypointCalls += 1;
    return origGetDynamicWaypoints(...args);
  };

  try {
    const tracked = createTrackedCanvas();
    const instance = new WorldAdventureMapCanvas(tracked.canvasEl);
    let ts = stepFrames(10);

    assert.equal(dayKeyCalls, 1, 'initial day key check should run once');
    assert.equal(dynamicWaypointCalls, 1, 'initial waypoints should build once');

    // Advance 30s (below 60s threshold): no new day check
    fakeNow += 30_000;
    ts = stepFrames(10, ts);
    assert.equal(dayKeyCalls, 1, 'clock check should stay throttled before 60s');

    // Cross midnight and advance past 60s threshold
    fakeDay = '2026-12-24';
    fakeNow += 31_000;
    stepFrames(10, ts);

    assert.equal(dayKeyCalls, 2, `expected exactly one rollover dayKey check after 60s, got ${dayKeyCalls}`);
    assert.equal(dynamicWaypointCalls, 2, `expected waypoints to rebuild on day rollover, got ${dynamicWaypointCalls}`);

    instance.destroy();
  } finally {
    Date.now = origDateNow;
    store.householdDayKey = origHouseholdDayKey;
    store.getDynamicWaypoints = origGetDynamicWaypoints;
  }
});

console.log('\n--- 3. Hidden-tab pausing & resume via visibilitychange ---');

check('visibilitychange pauses RAF when document.hidden is true and restarts when visible', () => {
  resetState();
  const tracked = createTrackedCanvas();
  const instance = new WorldAdventureMapCanvas(tracked.canvasEl);

  assert.equal(activeRafs.size, 1, 'expected 1 active RAF while tab is visible');
  assert.equal(instance.isRunning, true, 'loop should be running while visible');
  assert.equal(getDocListenerCount('visibilitychange'), 1, 'expected 1 visibilitychange listener');

  // Hide tab -> stops loop and cancels RAF
  dispatchVisibilityChange(true);
  assert.equal(activeRafs.size, 0, 'expected 0 active RAFs when tab is hidden');
  assert.equal(instance.animFrameId, null, 'animFrameId should be null when hidden');
  assert.equal(instance.isRunning, false, 'loop should be paused when hidden');

  // Store notification while hidden must not render or restart RAF
  tracked.resetClearRectCalls();
  store.notify();
  assert.equal(tracked.getClearRectCalls(), 0, 'should not render on store.notify() while tab is hidden');
  assert.equal(activeRafs.size, 0, 'RAF must remain inactive while tab is hidden');

  // Show tab -> resumes loop
  dispatchVisibilityChange(false);
  assert.equal(activeRafs.size, 1, 'expected 1 active RAF after tab becomes visible');
  assert.equal(instance.isRunning, true, 'loop should resume when visible');

  instance.destroy();
  assert.equal(getDocListenerCount('visibilitychange'), 0, 'visibilitychange listener must be removed on destroy');
});

check('constructing WorldAdventureMapCanvas while document.hidden is true defers RAF until visible', () => {
  resetState();
  document.hidden = true;
  const tracked = createTrackedCanvas();
  const instance = new WorldAdventureMapCanvas(tracked.canvasEl);

  assert.equal(activeRafs.size, 0, 'expected 0 active RAFs when constructed on hidden tab');
  assert.equal(instance.animFrameId, null, 'animFrameId should be null on hidden tab');

  dispatchVisibilityChange(false);
  assert.equal(activeRafs.size, 1, 'expected RAF to start once tab becomes visible');

  instance.destroy();
});

console.log('\n--- 4. Reduced-motion static rendering and interaction redraws while paused ---');

check('reduced motion renders static frame without RAF and redraws on camera, resize, prop, and store updates', () => {
  resetState();
  setCalmMotionPreference('on');

  const tracked = createTrackedCanvas();
  const instance = new WorldAdventureMapCanvas(tracked.canvasEl);

  assert.equal(activeRafs.size, 0, 'reduced motion should not schedule continuous RAF');
  assert.equal(instance.isRunning, false, 'loop should be paused under reduced motion');
  assert.equal(instance.animFrameId, null, 'animFrameId should be null under reduced motion');
  assert.equal(tracked.getClearRectCalls(), 1, 'should render initial static frame under reduced motion');

  // Camera orbit redraws while paused
  instance.orbitBy(0.2);
  assert.equal(tracked.getClearRectCalls(), 2, 'orbitBy should redraw while paused');
  assert.equal(activeRafs.size, 0, 'orbitBy must not start continuous RAF');

  // Camera zoom redraws while paused
  instance.zoomBy(0.15);
  assert.equal(tracked.getClearRectCalls(), 3, 'zoomBy should redraw while paused');

  // Resize redraws while paused
  instance.handleResize();
  assert.equal(tracked.getClearRectCalls(), 4, 'handleResize should redraw while paused');

  // Quick prop interaction redraws while paused
  const rendersBeforeProp = tracked.getClearRectCalls();
  instance.triggerQuickTreeShake();
  assert.ok(tracked.getClearRectCalls() > rendersBeforeProp, 'triggerQuickTreeShake should redraw while paused');

  // Store update (e.g. parent edits habits/season) redraws while paused
  const rendersBeforeStore = tracked.getClearRectCalls();
  store.state.worldAdventureMap.islandTimeOverride = 'morning';
  store.notify();
  assert.equal(tracked.getClearRectCalls(), rendersBeforeStore + 1, 'store.notify() should trigger renderIfPaused()');
  assert.equal(instance._cachedTimeOfDay, 'morning', 'static frame should reflect updated time override');
  assert.equal(activeRafs.size, 0, 'RAF must remain inactive under reduced motion');

  instance.destroy();
});

console.log('\n--- 5. Complete listener and store subscription cleanup on destroy() ---');

check('destroy() removes window listeners, visibilitychange listener, and store subscription', () => {
  resetState();
  const tracked = createTrackedCanvas();
  const instance = new WorldAdventureMapCanvas(tracked.canvasEl);

  assert.equal(getWindowListenerCount(), 3, 'expected 3 window listeners (pointermove, pointerup, resize)');
  assert.equal(getDocListenerCount('visibilitychange'), 1, 'expected 1 document visibilitychange listener');

  instance.destroy();

  assert.equal(activeRafs.size, 0, 'expected 0 active RAFs after destroy');
  assert.equal(instance.animFrameId, null, 'expected animFrameId to be null after destroy');
  assert.equal(getWindowListenerCount(), 0, 'expected 0 window listeners after destroy');
  assert.equal(getDocListenerCount('visibilitychange'), 0, 'expected 0 visibilitychange listeners after destroy');

  // Post-destroy store updates and visibility changes must be no-ops
  tracked.resetClearRectCalls();
  store.notify();
  dispatchVisibilityChange(true);
  dispatchVisibilityChange(false);
  assert.equal(tracked.getClearRectCalls(), 0, 'destroyed instance must not render on store or visibility events');
  assert.equal(activeRafs.size, 0, 'destroyed instance must not restart RAF');
});

// Restore globals
resetState();
setCalmMotionPreference('system');
globalThis.requestAnimationFrame = origRaf;
globalThis.cancelAnimationFrame = origCancelRaf;
if (origWinAdd) window.addEventListener = origWinAdd;
if (origWinRemove) window.removeEventListener = origWinRemove;
if (origDocAdd) document.addEventListener = origDocAdd;
if (origDocRemove) document.removeEventListener = origDocRemove;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
