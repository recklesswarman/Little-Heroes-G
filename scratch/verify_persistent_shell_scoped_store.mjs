/**
 * scratch/verify_persistent_shell_scoped_store.mjs
 *
 * Regression test for persistent shell slots and scoped store subscriptions:
 * 1. store.subscribe(fn, slices), store.notify(slices), wildcard fallback, and store.batch() slice unioning.
 * 2. Tagged notifications from applyDomainList(), hydrateFromCloud(), firestoreSyncService, ledgerStoreBridge, and main.js.
 * 3. Persistent shell mount in AppShell.js: app.innerHTML written once; subsequent updates never overwrite app.innerHTML.
 * 4. All five canvas views (dino_workout, pet_sanctuary, world_map, dance_party, parent_studio) preserve live
 *    canvas instances with 0 destroyActiveCanvas() calls and 0 app.innerHTML writes during background sync updates,
 *    and cleanly destroy canvases on canonical route transitions.
 * 5. ParentPortalView + ParentAnalyticsCharts update existing ECharts instances in place via setOption() without
 *    re-initializing them when analytics data updates.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { store } from '../src/state/store.js';
import {
  mountAppShell,
  getAppShellSlots,
  setMainSlotContent
} from '../src/components/AppShell.js';
import {
  registerActiveCanvas,
  destroyActiveCanvas
} from '../src/utils/activeViewCanvasRegistry.js';
import { hasViewLifecycle } from '../src/views/viewRegistry.js';
import * as WorldAdventureMapView from '../src/views/WorldAdventureMapView.js';
import * as PetSanctuaryView from '../src/views/PetSanctuaryView.js';
import * as DinoWorkoutView from '../src/views/DinoWorkoutView.js';
import * as DancePartyView from '../src/views/DancePartyView.js';
import * as ParentStudioView from '../src/views/ParentStudioView.js';
import * as ParentPortalView from '../src/views/ParentPortalView.js';
import {
  WorldAdventureMapCanvas,
  WORLD_MAP_CANVAS_SUBSCRIBED_SLICES
} from '../src/components/WorldAdventureMapCanvas.js';
import {
  initAnalyticsCharts,
  updateAnalyticsCharts,
  disposeAnalyticsCharts,
  getAnalyticsChartInstances,
  setEchartsLoaderForTest
} from '../src/components/ParentAnalyticsCharts.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Running Persistent Shell Slots & Scoped Store Regression Tests...\n');

// ---------------------------------------------------------------------------
// 1. Scoped store subscriptions, wildcard fallback, and batch slice unioning
// ---------------------------------------------------------------------------
await test('store.subscribe(fn, slices) filters notifications and treats untagged notify() as wildcard', () => {
  const headerCalls = [];
  const analyticsCalls = [];
  const wildcardCalls = [];

  const unsubHeader = store.subscribe((_state, slices) => headerCalls.push(slices), ['header', 'sync']);
  const unsubAnalytics = store.subscribe((_state, slices) => analyticsCalls.push(slices), ['analytics']);
  const unsubWildcard = store.subscribe((_state, slices) => wildcardCalls.push(slices));

  try {
    store.notify(['header']);
    assert.equal(headerCalls.length, 1);
    assert.equal(analyticsCalls.length, 0);
    assert.equal(wildcardCalls.length, 1);
    assert.ok(headerCalls[0] instanceof Set && headerCalls[0].has('header'));

    store.notify(['analytics']);
    assert.equal(headerCalls.length, 1);
    assert.equal(analyticsCalls.length, 1);
    assert.equal(wildcardCalls.length, 2);

    // Untagged notify() is a wildcard update reaching all subscribers
    store.notify();
    assert.equal(headerCalls.length, 2);
    assert.equal(analyticsCalls.length, 2);
    assert.equal(wildcardCalls.length, 3);
    assert.equal(headerCalls[1], null, 'wildcard notify passes null changedSlices');
  } finally {
    unsubHeader();
    unsubAnalytics();
    unsubWildcard();
  }
});

await test('store.batch() unions tagged slices and promotes to wildcard when untagged notify() runs', () => {
  const seen = [];
  const unsub = store.subscribe((_state, slices) => seen.push(slices));
  try {
    store.batch(() => {
      store.notify(['sync']);
      store.notify(['wallet', 'header']);
    });
    assert.equal(seen.length, 1, 'batch emits a single notification');
    assert.ok(seen[0] instanceof Set);
    assert.deepEqual(Array.from(seen[0]).sort(), ['header', 'sync', 'wallet']);

    store.batch(() => {
      store.notify(['header']);
      store.notify(); // wildcard promotes entire batch
    });
    assert.equal(seen.length, 2);
    assert.equal(seen[1], null, 'untagged notify inside batch promotes batch to wildcard');
  } finally {
    unsub();
  }
});

await test('store.applyDomainList() and store.hydrateFromCloud() emit exact scoped slices', () => {
  const received = [];
  const unsub = store.subscribe((_state, slices) => received.push(slices));
  try {
    store.applyDomainList('taskCompletionLogs', []);
    assert.equal(received.length, 1);
    assert.ok(received[0] instanceof Set, 'applyDomainList must emit scoped Set');
    assert.ok(received[0].has('domains') && received[0].has('taskCompletionLogs') && received[0].has('analytics'));

    store.hydrateFromCloud({
      household: { name: 'Test Family', linkedDevices: 2 },
      devices: { dev_1: { lastSeen: new Date().toISOString() } }
    });
    assert.equal(received.length, 2);
    assert.ok(received[1] instanceof Set, 'hydrateFromCloud must emit scoped Set');
    assert.ok(received[1].has('cloud') && received[1].has('sync') && received[1].has('header'));
  } finally {
    unsub();
  }
});

// ---------------------------------------------------------------------------
// 2. Persistent shell slots in AppShell.js
// ---------------------------------------------------------------------------
await test('mountAppShell mounts persistent slots once and never overwrites app.innerHTML on re-entry', () => {
  const appEl = document.createElement('div');
  appEl.id = 'app';
  let innerHtmlWrites = 0;
  const origDesc = Object.getOwnPropertyDescriptor(appEl, 'innerHTML');
  Object.defineProperty(appEl, 'innerHTML', {
    configurable: true,
    get() {
      return origDesc.get.call(this);
    },
    set(val) {
      innerHtmlWrites += 1;
      origDesc.set.call(this, val);
    }
  });

  const slots1 = mountAppShell(appEl);
  assert.ok(slots1, 'mountAppShell returned slot references');
  assert.equal(innerHtmlWrites, 1, 'initial mount writes app.innerHTML once');
  assert.ok(slots1.headerSlot && slots1.mainSlot && slots1.navSlot && slots1.modalsSlot);
  assert.equal(slots1.mainSlot.id, 'main-content');

  const slots2 = mountAppShell(appEl);
  assert.equal(innerHtmlWrites, 1, 'subsequent mountAppShell must not overwrite app.innerHTML');
  assert.equal(slots2.mainSlot, slots1.mainSlot, 'mainSlot DOM node identity preserved');
  assert.equal(getAppShellSlots(appEl).headerSlot, slots1.headerSlot, 'headerSlot DOM node identity preserved');

  // Updating individual slots never touches app.innerHTML
  slots1.headerSlot.innerHTML = '<header>Sync Pill</header>';
  setMainSlotContent(slots1.mainSlot, { content: '<section>Canvas View</section>', pageTitle: 'Pet Sanctuary' });
  assert.equal(innerHtmlWrites, 1, 'slot updates must never overwrite app.innerHTML');
});

// ---------------------------------------------------------------------------
// 3. Five canvas views implement lifecycle contract and ignore background sync
// ---------------------------------------------------------------------------
await test('all 5 canvas views and ParentPortalView implement mount/update/unmount and ignore unrelated background slices', () => {
  const canvasViews = [
    ['world_map', WorldAdventureMapView],
    ['pet_sanctuary', PetSanctuaryView],
    ['dino_workout', DinoWorkoutView],
    ['dance_party', DancePartyView],
    ['parent_studio', ParentStudioView]
  ];

  // Seed minimal hero/pet state
  store.state.heroes = [
    {
      id: 'hero_slot_test',
      name: 'Nova',
      coins: 100,
      points: 50,
      xp: 10,
      level: 1,
      activePetId: 'rex',
      gameDifficulty: 'medium',
      hasCompletedOnboarding: true
    }
  ];
  store.state.selectedHero = store.state.heroes[0];
  store.state.selectedKidId = 'hero_slot_test';

  const backgroundTriggers = [
    ['online', new Set(['connectivity', 'sync', 'header'])],
    ['offline', new Set(['connectivity', 'sync', 'header'])],
    ['watchOsReducedMotion', new Set(['reducedMotion', 'header'])],
    ['applyDomainList', new Set(['domains', 'taskForest', 'chores'])],
    ['hydrateFromCloud', new Set(['cloud', 'sync', 'header', 'wallet', 'heroes'])],
    ['ledgerStoreBridge', new Set(['wallet', 'header', 'approvals'])]
  ];

  const appEl = document.createElement('div');
  appEl.id = 'app';
  let appInnerHtmlWrites = 0;
  const origDesc = Object.getOwnPropertyDescriptor(appEl, 'innerHTML');
  Object.defineProperty(appEl, 'innerHTML', {
    configurable: true,
    get() {
      return origDesc.get.call(this);
    },
    set(val) {
      appInnerHtmlWrites += 1;
      origDesc.set.call(this, val);
    }
  });

  const slots = mountAppShell(appEl);
  const baselineWrites = appInnerHtmlWrites;

  for (const [viewKey, viewMod] of canvasViews) {
    assert.equal(hasViewLifecycle(viewMod), true, `${viewKey} must implement mount/update/unmount lifecycle`);
    assert.equal(typeof viewMod.update, 'function', `${viewKey} must export update()`);
    assert.equal(typeof viewMod.unmount, 'function', `${viewKey} must export unmount()`);
    assert.ok(Array.isArray(viewMod.subscribedSlices), `${viewKey} must declare subscribedSlices`);

    let canvasDestroyed = 0;
    let mainReplacements = 0;
    const fakeCanvas = {
      id: `canvas_${viewKey}`,
      destroy() {
        canvasDestroyed += 1;
      }
    };
    registerActiveCanvas(fakeCanvas);

    const ctx = {
      state: store.getState(),
      pageTitle: viewKey,
      setMainContent(html) {
        mainReplacements += 1;
        setMainSlotContent(slots.mainSlot, { content: html, pageTitle: viewKey });
      }
    };

    for (const [triggerName, changedSlices] of backgroundTriggers) {
      viewMod.update(store.getState(), changedSlices, slots.mainSlot, ctx);
      assert.equal(
        canvasDestroyed,
        0,
        `${viewKey}: ${triggerName} must not destroy active canvas`
      );
      assert.equal(
        mainReplacements,
        0,
        `${viewKey}: ${triggerName} must not rebuild #main-content`
      );
      assert.equal(
        appInnerHtmlWrites,
        baselineWrites,
        `${viewKey}: ${triggerName} must not overwrite app.innerHTML`
      );
    }

    // Explicit route transition teardown DOES destroy the active canvas
    viewMod.unmount();
    destroyActiveCanvas();
    assert.equal(canvasDestroyed, 1, `${viewKey}: canonical route transition must destroy active canvas once`);
  }

  assert.equal(hasViewLifecycle(ParentPortalView), true, 'parent_portal must implement mount/update/unmount lifecycle');
});

// ---------------------------------------------------------------------------
// 4. ParentPortalView analytics update patches ECharts in place via setOption()
// ---------------------------------------------------------------------------
await test('ParentPortalView updates existing ECharts instances in place via setOption() without re-initializing', async () => {
  const origResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class MockResizeObserver {
    observe() {}
    disconnect() {}
  };

  let initCount = 0;
  let disposeCount = 0;
  let setOptionCount = 0;
  const createdInstances = [];

  const mockEcharts = {
    init(el) {
      initCount += 1;
      let disposed = false;
      const inst = {
        el,
        options: [],
        setOption(opt) {
          setOptionCount += 1;
          this.options.push(opt);
        },
        resize() {},
        isDisposed() {
          return disposed;
        },
        dispose() {
          if (!disposed) {
            disposed = true;
            disposeCount += 1;
          }
        }
      };
      createdInstances.push(inst);
      return inst;
    }
  };

  setEchartsLoaderForTest(() => Promise.resolve(mockEcharts));

  const routineEl = document.createElement('div');
  routineEl.id = 'chart-routine-consistency';
  const screenTimeEl = document.createElement('div');
  screenTimeEl.id = 'chart-screentime-balance';
  document.body.appendChild(routineEl);
  document.body.appendChild(screenTimeEl);

  try {
    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
    assert.equal(initCount, 2, 'initial chart mount initializes 2 ECharts instances');
    assert.equal(setOptionCount, 2, 'initial chart mount sets options on both instances');
    assert.equal(disposeCount, 0);

    const beforeInstances = getAnalyticsChartInstances();
    assert.equal(beforeInstances.routine, createdInstances[0]);
    assert.equal(beforeInstances.screenTime, createdInstances[1]);

    // Simulate background analytics data update arriving on parent_portal
    let mainRebuilds = 0;
    ParentPortalView.update(
      store.getState(),
      new Set(['domains', 'taskCompletionLogs', 'analytics']),
      null,
      { setMainContent: () => { mainRebuilds += 1; } }
    );

    assert.equal(mainRebuilds, 0, 'analytics data update must not rebuild ParentPortal #main-content');
    assert.equal(initCount, 2, 'ECharts instances must NOT be re-initialized on analytics update');
    assert.equal(disposeCount, 0, 'ECharts instances must NOT be disposed on analytics update');
    assert.equal(setOptionCount, 4, 'both ECharts instances updated in place via setOption()');

    const afterInstances = getAnalyticsChartInstances();
    assert.equal(afterInstances.routine, beforeInstances.routine, 'routine chart instance identity preserved');
    assert.equal(afterInstances.screenTime, beforeInstances.screenTime, 'screenTime chart instance identity preserved');

    // Direct updateAnalyticsCharts call also updates in place
    const updatedInPlace = updateAnalyticsCharts({ selectedKidId: 'all', timeframe: '30d' });
    assert.equal(updatedInPlace, true);
    assert.equal(initCount, 2);
    assert.equal(setOptionCount, 6);

    // Unmounting parent_portal disposes charts cleanly
    ParentPortalView.unmount();
    assert.equal(disposeCount, 2, 'unmount disposes both ECharts instances');
  } finally {
    disposeAnalyticsCharts();
    setEchartsLoaderForTest(null);
    globalThis.ResizeObserver = origResizeObserver;
  }
});

// ---------------------------------------------------------------------------
// 5. Static guardrails on src/main.js, firestoreSyncService.js, ledgerStoreBridge.js
// ---------------------------------------------------------------------------
await test('src/main.js restricts destroyActiveCanvas() to route transitions and tags shell/connectivity triggers', () => {
  const mainSrc = readFileSync('src/main.js', 'utf8');
  assert.ok(mainSrc.includes('mountAppShell(app)'), 'main.js mounts persistent shell via mountAppShell');
  assert.ok(mainSrc.includes('if (isCanonicalTransition)'), 'main.js gates teardown on isCanonicalTransition');
  assert.ok(mainSrc.includes("watchOsReducedMotion(() => store.notify(['reducedMotion', 'header']))"), 'reducedMotion trigger tagged');
  assert.ok(mainSrc.includes("store.notify(['connectivity', 'sync', 'header'])"), 'online/offline triggers tagged');
  assert.ok(mainSrc.includes("new Set(['pwa', 'header'])"), 'PWA update trigger tagged');

  const syncSrc = readFileSync('src/services/firestoreSyncService.js', 'utf8');
  assert.ok(syncSrc.includes("store.notify(['sync', 'header'])"), 'firestoreSyncService linkedDevices update tagged');

  const bridgeSrc = readFileSync('src/services/ledgerStoreBridge.js', 'utf8');
  assert.ok(bridgeSrc.includes("store.notify(['wallet', 'header', 'approvals'])"), 'ledgerStoreBridge wallet update tagged');
});

await test('src/main.js trusts declared slices for O(1) skipping without fallback renderFn() or post-patch HTML rebuilds', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /viewSpec\.renderFn\(\)\s*!==\s*lastMainHtml/, 'must not run fallback viewSpec.renderFn() on unsubscribed tagged updates');
  assert.doesNotMatch(src, /nextMainHtml\s*=\s*viewSpec\.renderFn\(\)/, 'must not speculatively render nextMainHtml on unsubscribed tagged updates');
  assert.doesNotMatch(src, /if\s*\(!didReplaceMainHtml\)\s*lastMainHtml\s*=\s*(?:nextMainHtml\s*\?\?\s*)?viewSpec\.renderFn\(\)/, 'must not rebuild full view HTML after in-place patches');
  assert.match(src, /captureFieldDrafts\(app\)/, 'typed drafts in modals survive a modal slot rewrite');
  assert.doesNotMatch(src, /shouldCheckHeader|shouldCheckNav|shouldCheckModals/, 'shell slots are always diffed');
});

await test('WorldAdventureMapCanvas subscribes with an explicit slice filter and skips unrelated store notifications', () => {
  const canvasSrc = readFileSync(new URL('../src/components/WorldAdventureMapCanvas.js', import.meta.url), 'utf8');
  assert.match(
    canvasSrc,
    /store\.subscribe\([\s\S]*?WORLD_MAP_CANVAS_SUBSCRIBED_SLICES\s*\)/,
    'WorldAdventureMapCanvas must pass WORLD_MAP_CANVAS_SUBSCRIBED_SLICES to store.subscribe()'
  );
  for (const requiredSlice of ['world_map', 'habits', 'chores', 'domains', 'heroes', 'pets', 'parentSettings']) {
    assert.ok(
      WORLD_MAP_CANVAS_SUBSCRIBED_SLICES.includes(requiredSlice),
      `WORLD_MAP_CANVAS_SUBSCRIBED_SLICES must include "${requiredSlice}"`
    );
  }

  const noop = () => {};
  const mockCtx = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'measureText') return () => ({ width: 24 });
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
          return () => ({ addColorStop: noop });
        }
        return noop;
      }
    }
  );
  const canvasEl = document.createElement('canvas');
  canvasEl.getContext = () => mockCtx;
  canvasEl.getBoundingClientRect = () => ({ width: 800, height: 600, left: 0, top: 0 });
  canvasEl.parentElement = { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ width: 800, height: 600 }) };

  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = noop;

  const mapCanvas = new WorldAdventureMapCanvas(canvasEl);
  let renderIfPausedCalls = 0;
  mapCanvas.renderIfPaused = () => {
    renderIfPausedCalls += 1;
  };

  try {
    // Clear initial dirty flags
    mapCanvas._waypointsDirty = false;
    mapCanvas._environmentDirty = false;
    mapCanvas._dayKeyDirty = false;
    renderIfPausedCalls = 0;

    // Unrelated notifications must NOT dirty caches or trigger renderIfPaused()
    store.notify(['sync', 'header']);
    assert.equal(mapCanvas._waypointsDirty, false, 'sync/header must not set _waypointsDirty');
    assert.equal(mapCanvas._environmentDirty, false, 'sync/header must not set _environmentDirty');
    assert.equal(mapCanvas._dayKeyDirty, false, 'sync/header must not set _dayKeyDirty');
    assert.equal(renderIfPausedCalls, 0, 'sync/header must not call renderIfPaused()');

    store.notify(['wallet', 'header', 'approvals']);
    assert.equal(mapCanvas._waypointsDirty, false, 'wallet/header/approvals must not set _waypointsDirty');
    assert.equal(mapCanvas._environmentDirty, false, 'wallet/header/approvals must not set _environmentDirty');
    assert.equal(mapCanvas._dayKeyDirty, false, 'wallet/header/approvals must not set _dayKeyDirty');
    assert.equal(renderIfPausedCalls, 0, 'wallet/header/approvals must not call renderIfPaused()');

    // Subscribed slices and untagged notify() MUST mark caches dirty and trigger redraw
    for (const slices of [['world_map'], ['habits'], null]) {
      mapCanvas._waypointsDirty = false;
      mapCanvas._environmentDirty = false;
      mapCanvas._dayKeyDirty = false;
      const beforeCalls = renderIfPausedCalls;

      if (slices === null) {
        store.notify();
      } else {
        store.notify(slices);
      }

      const label = slices ? slices.join(',') : 'untagged';
      assert.equal(mapCanvas._waypointsDirty, true, `${label} must set _waypointsDirty`);
      assert.equal(mapCanvas._environmentDirty, true, `${label} must set _environmentDirty`);
      assert.equal(mapCanvas._dayKeyDirty, true, `${label} must set _dayKeyDirty`);
      assert.equal(renderIfPausedCalls, beforeCalls + 1, `${label} must call renderIfPaused()`);
    }
  } finally {
    mapCanvas.destroy();
    destroyActiveCanvas();
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
