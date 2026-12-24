/**
 * scratch/benchmark_persistent_shell_slots.mjs
 *
 * Before-and-after benchmark comparing:
 *   - Baseline (legacy): unconditional destroyActiveCanvas() + full app.innerHTML = renderAppShell(...)
 *     + view re-render/re-mount on every background store.notify().
 *   - Post-fix: persistent shell slots (mountAppShell) + scoped store subscriptions + view lifecycle update()
 *     skipping unrelated background slices in O(1) time.
 *
 * Simulates a burst of 50 background store.notify() calls while on `pet_sanctuary` and `dino_workout`,
 * recording total main-thread render duration (ms), app.innerHTML write count, and destroyActiveCanvas() calls.
 */
import './setup_mock_env.js';
import { performance } from 'node:perf_hooks';

import { store } from '../src/state/store.js';
import { renderAppShell, mountAppShell, setMainSlotContent } from '../src/components/AppShell.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { registerActiveCanvas, destroyActiveCanvas } from '../src/utils/activeViewCanvasRegistry.js';
import * as PetSanctuaryView from '../src/views/PetSanctuaryView.js';
import * as DinoWorkoutView from '../src/views/DinoWorkoutView.js';

const BURST_COUNT = 50;

// Seed deterministic hero/pet state
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.householdSetupStep = 'ready';
store.state.heroes = [
  {
    id: 'hero_bench',
    name: 'Nova',
    coins: 250,
    points: 120,
    xp: 45,
    level: 3,
    activePetId: 'rex',
    gameDifficulty: 'medium',
    hasCompletedOnboarding: true
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.selectedKidId = 'hero_bench';

const BACKGROUND_BURST_SLICES = [
  ['sync', 'header'],
  ['connectivity', 'sync', 'header'],
  ['reducedMotion', 'header'],
  ['wallet', 'header', 'approvals'],
  ['domains', 'taskForest', 'chores'],
  ['cloud', 'sync', 'header', 'wallet']
];

function createTrackedAppElement() {
  const el = document.createElement('div');
  el.id = 'app';
  let writes = 0;
  const origDesc = Object.getOwnPropertyDescriptor(el, 'innerHTML');
  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get() {
      return origDesc.get.call(this);
    },
    set(val) {
      writes += 1;
      origDesc.set.call(this, val);
    }
  });
  return {
    el,
    getWrites: () => writes,
    resetWrites: () => { writes = 0; }
  };
}

function runBaseline(viewKey, renderViewFn) {
  store.state.activeView = viewKey;
  const tracked = createTrackedAppElement();
  let destroyCount = 0;
  let renderFnCalls = 0;

  const renderLegacyFullShell = () => {
    destroyActiveCanvas();
    renderFnCalls += 1;
    tracked.el.innerHTML = renderAppShell({
      mode: 'standard',
      content: renderViewFn(),
      pageTitle: viewKey,
      headerHtml: renderTopHeader(),
      navHtml: renderBottomNav(),
      modalsHtml: ''
    });
    registerActiveCanvas({
      destroy() {
        destroyCount += 1;
      }
    });
  };

  // Initial mount
  renderLegacyFullShell();
  tracked.resetWrites();
  destroyCount = 0;
  renderFnCalls = 0;

  const unsub = store.subscribe(() => {
    renderLegacyFullShell();
  });

  const t0 = performance.now();
  for (let i = 0; i < BURST_COUNT; i++) {
    store.state.household.linkedDevices = (i % 3) + 1;
    store.notify(); // legacy unscoped notify
  }
  const durationMs = performance.now() - t0;
  const burstDestroyCalls = destroyCount;

  unsub();
  destroyActiveCanvas();

  return {
    durationMs,
    renderFnCalls,
    appInnerHtmlWrites: tracked.getWrites(),
    destroyActiveCanvasCalls: burstDestroyCalls
  };
}

function runPostFix(viewKey, viewMod) {
  store.state.activeView = viewKey;
  const tracked = createTrackedAppElement();
  let destroyCount = 0;
  let renderFnCalls = 0;
  let lastHeaderHtml = null;

  // Initial mount
  const slots = mountAppShell(tracked.el);
  slots.headerSlot.innerHTML = renderTopHeader();
  lastHeaderHtml = slots.headerSlot.innerHTML;
  slots.navSlot.innerHTML = renderBottomNav();
  setMainSlotContent(slots.mainSlot, {
    content: viewKey === 'pet_sanctuary' ? viewMod.renderPetSanctuaryView() : viewMod.renderDinoWorkoutView(),
    pageTitle: viewKey
  });
  registerActiveCanvas({
    destroy() {
      destroyCount += 1;
    }
  });

  tracked.resetWrites();
  destroyCount = 0;

  const HEADER_SLICES = new Set(['header', 'sync', 'connectivity', 'reducedMotion', 'pwa', 'wallet', 'cloud', 'approvals']);
  const viewCtx = {
    state: store.getState(),
    pageTitle: viewKey,
    setMainContent(html) {
      renderFnCalls += 1;
      setMainSlotContent(slots.mainSlot, { content: html, pageTitle: viewKey });
    }
  };

  const unsub = store.subscribe((state, changedSlices) => {
    // Header slot check
    const shouldCheckHeader = !changedSlices || Array.from(changedSlices).some((s) => HEADER_SLICES.has(s));
    if (shouldCheckHeader) {
      const nextHeader = renderTopHeader();
      if (nextHeader !== lastHeaderHtml) {
        slots.headerSlot.innerHTML = nextHeader;
        lastHeaderHtml = nextHeader;
      }
    }
    // Main slot lifecycle selector check (no destroyActiveCanvas on same-view update)
    const viewSlices = viewMod.subscribedSlices;
    const shouldUpdateMain = !changedSlices || !viewSlices || viewSlices.some((s) => changedSlices.has(s));
    if (shouldUpdateMain) {
      viewMod.update(state, changedSlices, slots.mainSlot, viewCtx);
    }
  });

  const t0 = performance.now();
  for (let i = 0; i < BURST_COUNT; i++) {
    store.state.household.linkedDevices = (i % 3) + 1;
    const slices = BACKGROUND_BURST_SLICES[i % BACKGROUND_BURST_SLICES.length];
    store.notify(slices);
  }
  const durationMs = performance.now() - t0;
  const burstDestroyCalls = destroyCount;

  unsub();
  destroyActiveCanvas();

  return {
    durationMs,
    renderFnCalls,
    appInnerHtmlWrites: tracked.getWrites(),
    destroyActiveCanvasCalls: burstDestroyCalls
  };
}

console.log(`\n📊 Persistent Shell Slots Benchmark (${BURST_COUNT} background store.notify() burst)\n`);

const views = [
  ['pet_sanctuary', PetSanctuaryView, PetSanctuaryView.renderPetSanctuaryView],
  ['dino_workout', DinoWorkoutView, DinoWorkoutView.renderDinoWorkoutView]
];

const results = [];
for (const [key, mod, renderFn] of views) {
  const baseline = runBaseline(key, renderFn);
  const postFix = runPostFix(key, mod);
  const speedup = postFix.durationMs > 0 ? baseline.durationMs / postFix.durationMs : Infinity;
  results.push({ view: key, baseline, postFix, speedup });

  console.log(`View: ${key}`);
  console.log(
    `  Baseline : ${baseline.durationMs.toFixed(2)} ms | renderFn calls: ${baseline.renderFnCalls} | app.innerHTML writes: ${baseline.appInnerHtmlWrites} | destroyActiveCanvas(): ${baseline.destroyActiveCanvasCalls}`
  );
  console.log(
    `  Post-Fix : ${postFix.durationMs.toFixed(2)} ms | renderFn calls: ${postFix.renderFnCalls} | app.innerHTML writes: ${postFix.appInnerHtmlWrites} | destroyActiveCanvas(): ${postFix.destroyActiveCanvasCalls} (${speedup.toFixed(1)}x faster)`
  );
  console.log('');
}

process.exit(0);
