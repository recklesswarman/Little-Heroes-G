import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  destroyActiveCanvas
} from '../src/utils/activeViewCanvasRegistry.js';
import {
  renderAnalyticsChartsSection,
  initAnalyticsCharts,
  disposeAnalyticsCharts,
  setEchartsLoaderForTest
} from '../src/components/ParentAnalyticsCharts.js';
import {
  loadView,
  abandonViewSession,
  resetAllViewSessions
} from '../src/views/viewRegistry.js';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Deterministic tracking for ECharts instances, ResizeObservers, window resize listeners, and rAFs
const activeCharts = new Set();
let totalChartInits = 0;
let totalChartDisposes = 0;
let totalChartResizes = 0;

function createMockEcharts() {
  return {
    init(el) {
      totalChartInits += 1;
      const instance = {
        el,
        disposed: false,
        setOption() {},
        resize() {
          totalChartResizes += 1;
        },
        dispose() {
          if (!this.disposed) {
            this.disposed = true;
            totalChartDisposes += 1;
            activeCharts.delete(this);
          }
        }
      };
      activeCharts.add(instance);
      return instance;
    }
  };
}

const activeObservers = new Set();
let totalObserverDisconnects = 0;
const origResizeObserver = globalThis.ResizeObserver;

globalThis.ResizeObserver = class MockResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.observed = new Set();
    activeObservers.add(this);
  }

  observe(el) {
    this.observed.add(el);
  }

  unobserve(el) {
    this.observed.delete(el);
  }

  disconnect() {
    this.observed.clear();
    if (activeObservers.has(this)) {
      activeObservers.delete(this);
      totalObserverDisconnects += 1;
    }
  }
};

let nextRafId = 1;
const activeRafs = new Map();
let totalRafScheduled = 0;
const origRaf = globalThis.requestAnimationFrame;
const origCancelRaf = globalThis.cancelAnimationFrame;

globalThis.requestAnimationFrame = (cb) => {
  const id = nextRafId++;
  totalRafScheduled += 1;
  activeRafs.set(id, cb);
  return id;
};

globalThis.cancelAnimationFrame = (id) => {
  activeRafs.delete(id);
};

function flushRafs() {
  const entries = [...activeRafs.entries()];
  activeRafs.clear();
  for (const [, cb] of entries) {
    cb(Date.now());
  }
}

const windowResizeListeners = new Set();
const origWinAdd = window.addEventListener?.bind(window);
const origWinRemove = window.removeEventListener?.bind(window);

window.addEventListener = (type, fn, opts) => {
  if (type === 'resize') windowResizeListeners.add(fn);
  if (origWinAdd) origWinAdd(type, fn, opts);
};

window.removeEventListener = (type, fn, opts) => {
  if (type === 'resize') windowResizeListeners.delete(fn);
  if (origWinRemove) origWinRemove(type, fn, opts);
};

function triggerWindowResize() {
  for (const fn of [...windowResizeListeners]) {
    fn({ type: 'resize' });
  }
}

function mountAnalyticsContainers() {
  document.body.setMockHtml(renderAnalyticsChartsSection('all', '7d'));
  const routineEl = document.getElementById('chart-routine-consistency');
  const screenTimeEl = document.getElementById('chart-screentime-balance');
  assert.ok(routineEl, 'routine chart container must exist');
  assert.ok(screenTimeEl, 'screen-time chart container must exist');
  routineEl.clientWidth = 640;
  screenTimeEl.clientWidth = 640;
  return { routineEl, screenTimeEl };
}

function resetState() {
  destroyActiveCanvas();
  disposeAnalyticsCharts();
  setEchartsLoaderForTest(() => createMockEcharts());
  activeCharts.clear();
  activeObservers.clear();
  activeRafs.clear();
  windowResizeListeners.clear();
  totalChartInits = 0;
  totalChartDisposes = 0;
  totalChartResizes = 0;
  totalObserverDisconnects = 0;
  totalRafScheduled = 0;
}

console.log('\n--- Parent Analytics Charts Teardown Verification ---');

// Load parent_portal through viewRegistry so abandonViewSession / resetAllViewSessions resolve it
const parentPortalMod = await loadView('parent_portal');
assert.equal(typeof parentPortalMod.abandonSession, 'function', 'ParentPortalView must export abandonSession');
assert.equal(typeof parentPortalMod.resetSession, 'function', 'ParentPortalView must export resetSession');

await check('destroyActiveCanvas() disposes 2 charts, 2 ResizeObservers, 1 window resize listener, and cancels queued rAF', async () => {
  resetState();
  mountAnalyticsContainers();

  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });

  assert.equal(activeCharts.size, 2, `expected 2 active charts, got ${activeCharts.size}`);
  assert.equal(activeObservers.size, 2, `expected 2 active ResizeObservers, got ${activeObservers.size}`);
  assert.equal(windowResizeListeners.size, 1, `expected 1 window resize listener, got ${windowResizeListeners.size}`);

  // Queue a resize rAF before tearing down
  const scheduledBefore = totalRafScheduled;
  triggerWindowResize();
  assert.equal(totalRafScheduled - scheduledBefore, 1, 'viewport resize should schedule 1 rAF while mounted');
  assert.equal(activeRafs.size, 1, '1 resize rAF should be queued before teardown');

  // Simulate main.js leaving parent_portal (including early-return routes like #fridge)
  destroyActiveCanvas();

  assert.equal(activeCharts.size, 0, `expected 0 active charts after destroyActiveCanvas(), got ${activeCharts.size}`);
  assert.equal(activeObservers.size, 0, `expected 0 active ResizeObservers after destroyActiveCanvas(), got ${activeObservers.size}`);
  assert.equal(windowResizeListeners.size, 0, `expected 0 window resize listeners after destroyActiveCanvas(), got ${windowResizeListeners.size}`);
  assert.equal(activeRafs.size, 0, `expected queued resize rAF to be canceled on destroyActiveCanvas(), got ${activeRafs.size}`);

  // Subsequent viewport resizes on other screens must schedule 0 rAFs
  const scheduledAfterExit = totalRafScheduled;
  triggerWindowResize();
  assert.equal(totalRafScheduled - scheduledAfterExit, 0, 'viewport resize after exit must schedule 0 rAF callbacks');
});

await check('abandonViewSession("parent_portal") returns true and releases all chart resources', async () => {
  resetState();
  mountAnalyticsContainers();

  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
  assert.equal(activeCharts.size, 2);
  assert.equal(activeObservers.size, 2);
  assert.equal(windowResizeListeners.size, 1);

  triggerWindowResize();
  assert.equal(activeRafs.size, 1, 'queued resize rAF should exist before abandonViewSession');

  const abandoned = abandonViewSession('parent_portal');
  assert.equal(abandoned, true, 'abandonViewSession("parent_portal") must return true');
  assert.equal(activeCharts.size, 0, 'expected 0 active charts after abandonViewSession');
  assert.equal(activeObservers.size, 0, 'expected 0 active observers after abandonViewSession');
  assert.equal(windowResizeListeners.size, 0, 'expected 0 window resize listeners after abandonViewSession');
  assert.equal(activeRafs.size, 0, 'expected 0 queued rAFs after abandonViewSession');

  const scheduledAfterExit = totalRafScheduled;
  triggerWindowResize();
  assert.equal(totalRafScheduled - scheduledAfterExit, 0, 'viewport resize after abandonViewSession must schedule 0 rAFs');
});

await check('resetAllViewSessions("hero_switch") releases all chart resources and cancels pending rAF', async () => {
  resetState();
  mountAnalyticsContainers();

  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '30d' });
  assert.equal(activeCharts.size, 2);
  assert.equal(activeObservers.size, 2);
  assert.equal(windowResizeListeners.size, 1);

  triggerWindowResize();
  assert.equal(activeRafs.size, 1);

  resetAllViewSessions('hero_switch');

  assert.equal(activeCharts.size, 0, 'expected 0 active charts after resetAllViewSessions');
  assert.equal(activeObservers.size, 0, 'expected 0 active observers after resetAllViewSessions');
  assert.equal(windowResizeListeners.size, 0, 'expected 0 window resize listeners after resetAllViewSessions');
  assert.equal(activeRafs.size, 0, 'expected 0 queued rAFs after resetAllViewSessions');
});

await check('navigating away while loadEcharts() is pending skips drawAnalyticsCharts() upon resolution', async () => {
  resetState();
  mountAnalyticsContainers();

  let resolveLoader;
  const deferred = new Promise((resolve) => {
    resolveLoader = resolve;
  });
  setEchartsLoaderForTest(() => deferred);

  const initPromise = initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });

  // Leave view before ECharts finishes downloading
  destroyActiveCanvas();

  resolveLoader(createMockEcharts());
  await initPromise;

  assert.equal(totalChartInits, 0, 'echarts.init must not be called when disposed before loadEcharts() resolves');
  assert.equal(activeCharts.size, 0, 'expected 0 active charts after canceled async load');
  assert.equal(activeObservers.size, 0, 'expected 0 active observers after canceled async load');
  assert.equal(windowResizeListeners.size, 0, 'expected 0 window resize listeners after canceled async load');
});

await check('repeated disposal across destroyActiveCanvas(), abandonViewSession(), and disposeAnalyticsCharts() is idempotent', async () => {
  resetState();
  mountAnalyticsContainers();

  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
  assert.equal(activeCharts.size, 2);

  destroyActiveCanvas();
  assert.equal(abandonViewSession('parent_portal'), true);
  disposeAnalyticsCharts();
  destroyActiveCanvas();

  assert.equal(totalChartDisposes, 2, `each chart should be disposed once, got ${totalChartDisposes}`);
  assert.equal(totalObserverDisconnects, 2, `each observer should disconnect once, got ${totalObserverDisconnects}`);
  assert.equal(activeCharts.size, 0);
  assert.equal(activeObservers.size, 0);
  assert.equal(windowResizeListeners.size, 0);
  assert.equal(activeRafs.size, 0);
});

await check('clean re-entry into Analytics tab recreates exactly 2 charts, 2 observers, and 1 resize listener', async () => {
  resetState();
  mountAnalyticsContainers();

  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
  destroyActiveCanvas();
  abandonViewSession('parent_portal');

  assert.equal(activeCharts.size, 0);
  assert.equal(activeObservers.size, 0);
  assert.equal(windowResizeListeners.size, 0);

  // Re-enter Analytics tab
  mountAnalyticsContainers();
  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '30d' });

  assert.equal(activeCharts.size, 2, `expected 2 charts on re-entry, got ${activeCharts.size}`);
  assert.equal(activeObservers.size, 2, `expected 2 observers on re-entry, got ${activeObservers.size}`);
  assert.equal(windowResizeListeners.size, 1, `expected 1 resize listener on re-entry, got ${windowResizeListeners.size}`);

  // Resizing works cleanly on re-entered charts
  triggerWindowResize();
  assert.equal(activeRafs.size, 1);
  flushRafs();
  assert.equal(activeRafs.size, 0);
  assert.equal(totalChartResizes, 2, `expected both charts to resize on flush, got ${totalChartResizes}`);

  // Final teardown leaves 0 resources
  destroyActiveCanvas();
  assert.equal(activeCharts.size, 0);
  assert.equal(activeObservers.size, 0);
  assert.equal(windowResizeListeners.size, 0);
});

// Restore globals and test hooks
destroyActiveCanvas();
disposeAnalyticsCharts();
setEchartsLoaderForTest(null);
globalThis.ResizeObserver = origResizeObserver;
globalThis.requestAnimationFrame = origRaf;
globalThis.cancelAnimationFrame = origCancelRaf;
if (origWinAdd) window.addEventListener = origWinAdd;
if (origWinRemove) window.removeEventListener = origWinRemove;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
