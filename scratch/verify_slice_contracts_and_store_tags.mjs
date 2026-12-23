/**
 * scratch/verify_slice_contracts_and_store_tags.mjs
 *
 * Regression test & micro-benchmark for:
 * 1. src/main.js slice contract enforcement (no speculative HTML diff, no lastMainHtml,
 *    no viewIgnoresChange, shell-only updates skip #main-content, no post-patch renderFn()).
 * 2. Shell notifications (['pwa', 'header'], ['reducedMotion', 'header'],
 *    ['connectivity', 'sync', 'header']) update the header slot and invoke 0 renderFn() calls.
 * 3. Analytics-safe updates (['taskCompletionLogs', 'analytics']) patch ECharts in place via
 *    updateAnalyticsCharts() with 0 renderParentPortalView() calls.
 * 4. Unsubscribed tagged updates on all 5 other lifecycle views (ParentStudioView,
 *    WorldAdventureMapView, DancePartyView, PetSanctuaryView, DinoWorkoutView) invoke 0 renders,
 *    while subscribed slices trigger updates.
 * 5. store.saveState(immediate, skipNotify, slices) forwards slices and merges into
 *    _batchNotifySlices inside store.batch() instead of resetting to null.
 * 6. High-frequency store mutators emit explicit slice tags.
 * 7. Before-vs-after benchmark measuring renderFn() invocation counts and main-thread time
 *    on shell, unsubscribed, and analytics updates.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import { store } from '../src/state/store.js';
import { mountAppShell, setMainSlotContent } from '../src/components/AppShell.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import * as ParentPortalView from '../src/views/ParentPortalView.js';
import * as ParentStudioView from '../src/views/ParentStudioView.js';
import * as WorldAdventureMapView from '../src/views/WorldAdventureMapView.js';
import * as DancePartyView from '../src/views/DancePartyView.js';
import * as PetSanctuaryView from '../src/views/PetSanctuaryView.js';
import * as DinoWorkoutView from '../src/views/DinoWorkoutView.js';
import {
  initAnalyticsCharts,
  disposeAnalyticsCharts,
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

// Seed deterministic hero/state
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.householdSetupStep = 'ready';
store.state.heroes = [
  {
    id: 'hero_slice_test',
    name: 'Nova',
    coins: 200,
    points: 80,
    xp: 40,
    level: 2,
    activePetId: '2',
    unlockedPetIds: ['1', '2'],
    gameDifficulty: 'medium',
    hasCompletedOnboarding: true
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.selectedKidId = 'hero_slice_test';

const SHELL_ONLY_SLICES = new Set([
  'header',
  'sync',
  'connectivity',
  'reducedMotion',
  'pwa',
  'modals',
  'navigation',
  'shell'
]);

function isShellOnlyUpdate(changedSlices) {
  if (!(changedSlices instanceof Set) || changedSlices.size === 0) return false;
  for (const s of changedSlices) {
    if (!SHELL_ONLY_SLICES.has(s)) return false;
  }
  return true;
}

console.log('🧪 Running Slice Contract Enforcement & Store Tag Propagation Tests...\n');

// ---------------------------------------------------------------------------
// 1. Static guardrails on src/main.js
// ---------------------------------------------------------------------------
await test('src/main.js removes speculative HTML diff, viewIgnoresChange, and lastMainHtml cache', () => {
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(mainSrc, /viewSpec\.renderFn\(\) !== lastMainHtml/, 'speculative HTML diff must not exist');
  assert.doesNotMatch(mainSrc, /if \(!didReplaceMainHtml\)\s*lastMainHtml\s*=/, 'post-patch renderFn() must not exist');
  assert.doesNotMatch(mainSrc, /\blastMainHtml\b/, 'lastMainHtml cache must be removed');
  assert.doesNotMatch(mainSrc, /\bviewIgnoresChange\b/, 'viewIgnoresChange flag must be removed');
  assert.match(mainSrc, /if \(!shouldUpdateMain && !isShellOnlyUpdate\(changedSlices\)\)/, 'shell-only guard must gate #main-content');
  assert.match(mainSrc, /mountedViewMod\.update\(state,\s*changedSlices,\s*slots\.mainSlot,\s*viewCtx\)/, 'update() receives changedSlices directly');
});

// ---------------------------------------------------------------------------
// 2. Shell-only notifications update header slot and invoke 0 renderFn() calls
// ---------------------------------------------------------------------------
await test('shell notifications update header slot and invoke 0 viewSpec.renderFn() calls', () => {
  const appEl = document.createElement('div');
  appEl.id = 'app';
  const slots = mountAppShell(appEl);

  let lastHeaderHtml = renderTopHeader();
  slots.headerSlot.innerHTML = lastHeaderHtml;

  let renderFnCalls = 0;
  let headerSlotWrites = 0;
  const viewSpec = {
    renderFn() {
      renderFnCalls += 1;
      return '<section>Active View</section>';
    }
  };

  // Mirrors _renderAppInternal in src/main.js
  const renderUpdate = (changedSlices, mountedViewMod = null) => {
    const isMainViewMount = false;
    let shouldUpdateMain = isMainViewMount || changedSlices == null;
    if (!shouldUpdateMain && !isShellOnlyUpdate(changedSlices)) {
      const usesLifecycle = typeof mountedViewMod?.update === 'function';
      const viewSlices = mountedViewMod?.subscribedSlices;
      shouldUpdateMain = usesLifecycle
        ? (!viewSlices || viewSlices.some((s) => changedSlices.has(s)))
        : true;
    }

    const headerHtml = renderTopHeader();
    if (headerHtml !== lastHeaderHtml) {
      slots.headerSlot.innerHTML = headerHtml;
      lastHeaderHtml = headerHtml;
      headerSlotWrites += 1;
    }

    if (shouldUpdateMain) {
      viewSpec.renderFn();
    }
  };

  const shellPayloads = [
    new Set(['pwa', 'header']),
    new Set(['reducedMotion', 'header']),
    new Set(['connectivity', 'sync', 'header'])
  ];

  // Test both non-lifecycle view (null) and lifecycle view (PetSanctuaryView, ParentPortalView)
  for (const mod of [null, PetSanctuaryView, ParentPortalView]) {
    for (let i = 0; i < shellPayloads.length; i++) {
      store.state.soundEnabled = i % 2 === 0;
      store.state.selectedHero.coins = 200 + i;
      renderUpdate(shellPayloads[i], mod);
    }
  }

  assert.equal(renderFnCalls, 0, 'shell-only notifications must invoke 0 viewSpec.renderFn() calls');
  assert.ok(headerSlotWrites >= 1, 'header slot still updates when header markup changes');
});

// ---------------------------------------------------------------------------
// 3. Analytics-safe update patches ECharts in place with 0 renderParentPortalView() calls
// ---------------------------------------------------------------------------
await test('analytics-safe update (taskCompletionLogs, analytics) invokes updateAnalyticsCharts() and 0 full renders', async () => {
  const origResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class MockResizeObserver {
    observe() {}
    disconnect() {}
  };

  let setOptionCount = 0;
  const mockEcharts = {
    init(el) {
      let disposed = false;
      return {
        el,
        setOption() { setOptionCount += 1; },
        resize() {},
        isDisposed() { return disposed; },
        dispose() { disposed = true; }
      };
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
    assert.equal(setOptionCount, 2, 'initial mount sets options on both charts');

    let fullRenderCalls = 0;
    const changedSlices = new Set(['taskCompletionLogs', 'analytics']);
    assert.equal(isShellOnlyUpdate(changedSlices), false);
    assert.equal(
      ParentPortalView.subscribedSlices.some((s) => changedSlices.has(s)),
      true,
      'ParentPortalView subscribes to taskCompletionLogs/analytics'
    );

    ParentPortalView.update(store.getState(), changedSlices, null, {
      setMainContent() {
        fullRenderCalls += 1;
      }
    });

    assert.equal(fullRenderCalls, 0, 'analytics-safe update must invoke 0 renderParentPortalView() / setMainContent() calls');
    assert.equal(setOptionCount, 4, 'updateAnalyticsCharts() patched both charts in place');
  } finally {
    disposeAnalyticsCharts();
    setEchartsLoaderForTest(null);
    globalThis.ResizeObserver = origResizeObserver;
  }
});

// ---------------------------------------------------------------------------
// 4. Unsubscribed tagged updates on all 5 other lifecycle views invoke 0 renders
// ---------------------------------------------------------------------------
await test('unsubscribed tagged updates invoke 0 renders across all 5 canvas lifecycle views', () => {
  const views = [
    ['parent_studio', ParentStudioView, 'parent_studio', ['connectivity', 'sync', 'header', 'battle']],
    ['world_map', WorldAdventureMapView, 'world_map', ['connectivity', 'sync', 'header', 'battle', 'pets']],
    ['dance_party', DancePartyView, 'dance_party', ['connectivity', 'sync', 'header', 'battle', 'world_map']],
    ['pet_sanctuary', PetSanctuaryView, 'pet_sanctuary', ['connectivity', 'sync', 'header', 'battle', 'world_map']],
    ['dino_workout', DinoWorkoutView, 'dino_workout', ['connectivity', 'sync', 'header', 'battle', 'world_map']]
  ];

  const appEl = document.createElement('div');
  appEl.id = 'app';
  const slots = mountAppShell(appEl);

  for (const [viewKey, viewMod, subscribedSlice, unsubscribedList] of views) {
    assert.ok(Array.isArray(viewMod.subscribedSlices) && viewMod.subscribedSlices.length > 0, `${viewKey} declares subscribedSlices`);

    let fullRenders = 0;
    const ctx = {
      state: store.getState(),
      pageTitle: viewKey,
      setMainContent(html) {
        fullRenders += 1;
        setMainSlotContent(slots.mainSlot, { content: html, pageTitle: viewKey });
      }
    };

    for (const slice of unsubscribedList) {
      const changed = new Set([slice]);
      const shouldUpdate = !isShellOnlyUpdate(changed) && viewMod.subscribedSlices.some((s) => changed.has(s));
      assert.equal(shouldUpdate, false, `${viewKey} must not match unsubscribed slice "${slice}"`);
      viewMod.update(store.getState(), changed, slots.mainSlot, ctx);
    }
    assert.equal(fullRenders, 0, `${viewKey}: unsubscribed updates must invoke 0 renders`);

    // Subscribed slice SHOULD match
    const subscribedSet = new Set([subscribedSlice]);
    assert.equal(
      viewMod.subscribedSlices.some((s) => subscribedSet.has(s)),
      true,
      `${viewKey} must subscribe to "${subscribedSlice}"`
    );
  }
});

// ---------------------------------------------------------------------------
// 5. store.saveState(..., slices) and store.batch() slice preservation
// ---------------------------------------------------------------------------
await test('store.saveState() forwards slices and preserves merged slice set inside store.batch()', () => {
  const seen = [];
  const unsub = store.subscribe((_state, slices) => seen.push(slices));

  try {
    // Standalone tagged saveState
    store.saveState(false, false, ['pets', 'pet_sanctuary']);
    assert.equal(seen.length, 1);
    assert.ok(seen[0] instanceof Set, 'standalone tagged saveState emits Set');
    assert.deepEqual(Array.from(seen[0]).sort(), ['pet_sanctuary', 'pets']);

    // Tagged mutators inside store.batch() preserve merged Set instead of null
    store.batch(() => {
      store.setActiveWorkoutId('dino_stomp');
      store.addCoins(10);
      store.openSanctuaryDrawer('treats');
    });
    assert.equal(seen.length, 2, 'batch emits a single merged notification');
    assert.ok(seen[1] instanceof Set, 'batch with tagged mutators preserves Set instead of null');
    for (const expected of ['dino_workout', 'workouts', 'wallet', 'header', 'heroes', 'pet_sanctuary']) {
      assert.ok(seen[1].has(expected), `merged batch set includes "${expected}"`);
    }

    // Untagged saveState inside batch still promotes to wildcard null
    store.batch(() => {
      store.saveState(false, false, ['world_map']);
      store.saveState();
    });
    assert.equal(seen.length, 3);
    assert.equal(seen[2], null, 'untagged saveState inside batch promotes to wildcard null');
  } finally {
    unsub();
  }
});

// ---------------------------------------------------------------------------
// 6. High-frequency store mutators emit explicit slice tags
// ---------------------------------------------------------------------------
await test('high-frequency store mutators emit explicit non-null slice tags', () => {
  const seen = [];
  const unsub = store.subscribe((_state, slices) => seen.push(slices));

  try {
    store.showNotice({ title: 'Hello', message: 'Test', tone: 'info' });
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('modals') && seen.at(-1).has('header'));

    store.closeNotice();
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('modals') && seen.at(-1).has('header'));

    store.setWorldMapTab('island');
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('world_map'));

    store.openSanctuaryDrawer('gear');
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('pet_sanctuary'));

    store.closeSanctuaryDrawer();
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('pet_sanctuary'));

    store.updateColosseumTimer(90, 120, false);
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('battle'));

    store.updateParentSettings({ allowSound: true });
    assert.ok(seen.at(-1) instanceof Set && seen.at(-1).has('parentSettings') && seen.at(-1).has('parent_portal'));
  } finally {
    unsub();
  }
});

// ---------------------------------------------------------------------------
// 7. Before-and-after benchmark: renderFn() counts & main-thread time
// ---------------------------------------------------------------------------
await test('benchmark: before vs after renderFn() invocation counts and main-thread time', async () => {
  const origResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class MockResizeObserver {
    observe() {}
    disconnect() {}
  };
  const mockEcharts = {
    init(el) {
      let disposed = false;
      return {
        el,
        setOption() {},
        resize() {},
        isDisposed() { return disposed; },
        dispose() { disposed = true; }
      };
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

    const ITERATIONS = 30;
    const shellBurst = [
      new Set(['pwa', 'header']),
      new Set(['reducedMotion', 'header']),
      new Set(['connectivity', 'sync', 'header'])
    ];
    const unsubscribedBurst = [
      new Set(['wallet', 'header', 'approvals']),
      new Set(['battle']),
      new Set(['domains', 'taskForest', 'chores'])
    ];
    const analyticsSlice = new Set(['taskCompletionLogs', 'analytics']);

    // BEFORE: speculative renderFn() !== lastMainHtml + post-patch renderFn()
    let beforeRenderCalls = 0;
    const lastPortalHtml = ParentPortalView.renderParentPortalView();
    const lastPetHtml = PetSanctuaryView.renderPetSanctuaryView();

    const tBefore0 = performance.now();
    for (let i = 0; i < ITERATIONS; i++) {
      // Shell update on PetSanctuaryView (speculative HTML diff)
      const shellHtml = PetSanctuaryView.renderPetSanctuaryView();
      beforeRenderCalls += 1;
      void (shellHtml !== lastPetHtml);

      // Unsubscribed update on PetSanctuaryView (speculative HTML diff)
      const unsubHtml = PetSanctuaryView.renderPetSanctuaryView();
      beforeRenderCalls += 1;
      void (unsubHtml !== lastPetHtml);

      // Analytics in-place patch on ParentPortalView + post-patch lastMainHtml = renderFn()
      ParentPortalView.update(store.getState(), analyticsSlice, null, { setMainContent() {} });
      const postPatchHtml = ParentPortalView.renderParentPortalView();
      beforeRenderCalls += 1;
      void (postPatchHtml !== lastPortalHtml);
    }
    const beforeMs = performance.now() - tBefore0;

    // AFTER: enforced slice contracts (no speculative diff, no post-patch renderFn)
    let afterRenderCalls = 0;
    const tAfter0 = performance.now();
    for (let i = 0; i < ITERATIONS; i++) {
      const sSlice = shellBurst[i % shellBurst.length];
      if (!isShellOnlyUpdate(sSlice) && PetSanctuaryView.subscribedSlices.some((s) => sSlice.has(s))) {
        PetSanctuaryView.renderPetSanctuaryView();
        afterRenderCalls += 1;
      }

      const uSlice = unsubscribedBurst[i % unsubscribedBurst.length];
      if (!isShellOnlyUpdate(uSlice) && PetSanctuaryView.subscribedSlices.some((s) => uSlice.has(s))) {
        PetSanctuaryView.renderPetSanctuaryView();
        afterRenderCalls += 1;
      }

      if (!isShellOnlyUpdate(analyticsSlice) && ParentPortalView.subscribedSlices.some((s) => analyticsSlice.has(s))) {
        ParentPortalView.update(store.getState(), analyticsSlice, null, {
          setMainContent() {
            afterRenderCalls += 1;
          }
        });
      }
    }
    const afterMs = performance.now() - tAfter0;

    console.log(
      `     📊 Benchmark (${ITERATIONS}x shell + unsubscribed + analytics): ` +
      `Before=${beforeRenderCalls} renderFn calls (${beforeMs.toFixed(2)}ms) -> ` +
      `After=${afterRenderCalls} renderFn calls (${afterMs.toFixed(2)}ms)`
    );

    assert.equal(beforeRenderCalls, ITERATIONS * 3);
    assert.equal(afterRenderCalls, 0, 'enforced slice contracts must invoke 0 full view renderFn() calls');
  } finally {
    disposeAnalyticsCharts();
    setEchartsLoaderForTest(null);
    globalThis.ResizeObserver = origResizeObserver;
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
