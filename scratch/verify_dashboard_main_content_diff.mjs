/**
 * scratch/verify_dashboard_main_content_diff.mjs
 *
 * Regression test verifying:
 * 1. src/main.js caches viewSpec.renderFn() in nextMainHtml, skips #main-content DOM
 *    replacement and viewSpec.attachFn() when rendered markup matches lastMainHtml,
 *    and calls ensureDashboardPetGearCatalog(state) when Dashboard is active and auth is ready.
 * 2. Stage-2 auth settlement in cloudBootstrap.js and firebaseAuthService.js emits
 *    tagged ['sync', 'header'] notifications instead of untagged store.notify().
 * 3. Untagged (null) and shell-only (['sync', 'header']) notifications with identical
 *    Dashboard markup perform 0 #main-content writes, call renderDashboardView() at most once,
 *    and still rebuild once when Dashboard markup changes.
 * 4. ensureDashboardPetGearCatalog(state) loads petGearStudio once isAuthReady becomes true
 *    even when #main-content skips re-attaching listeners.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { store } from '../src/state/store.js';
import { mountAppShell, setMainSlotContent } from '../src/components/AppShell.js';
import {
  renderDashboardView,
  ensureDashboardPetGearCatalog
} from '../src/views/DashboardView.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';

const ROOT = process.cwd();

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

console.log('🧪 Running Dashboard #main-content HTML Diff & Slice Tag Tests...\n');

// ---------------------------------------------------------------------------
// 1. Static contracts across main.js, cloudBootstrap.js, firebaseAuthService.js, DashboardView.js
// ---------------------------------------------------------------------------
await test('src/main.js caches nextMainHtml, guards non-lifecycle #main-content writes, and invokes ensureDashboardPetGearCatalog', () => {
  const mainSrc = readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.match(mainSrc, /let\s+nextMainHtml\s*=\s*null;/, 'declares nextMainHtml cache');
  assert.match(mainSrc, /nextMainHtml\s*=\s*viewSpec\.renderFn\(\);/, 'caches viewSpec.renderFn() in unsubscribed branch');
  assert.match(mainSrc, /const\s+renderedMainHtml\s*=\s*nextMainHtml\s*\?\?\s*viewSpec\.renderFn\(\);/, 'reuses cached nextMainHtml without double render');
  assert.match(mainSrc, /if\s*\(renderedMainHtml\s*!==\s*lastMainHtml\)/, 'guards non-lifecycle setMainContent and attachFn with lastMainHtml equality');
  assert.match(
    mainSrc,
    /if\s*\(resolvedCanonicalView\s*===\s*'dashboard'\s*&&\s*state\.isAuthReady\)\s*\{\s*ensureDashboardPetGearCatalog\(state\);/,
    'runs ensureDashboardPetGearCatalog(state) for dashboard when auth is ready even if #main-content is unchanged'
  );
});

await test('cloudBootstrap.js and firebaseAuthService.js tag Stage-2 auth settlement notifications with [sync, header]', () => {
  const cloudSrc = readFileSync(path.join(ROOT, 'src/services/cloudBootstrap.js'), 'utf8');
  const cloudAuthReadyMatches = cloudSrc.match(/state\.isAuthReady\s*=\s*true;\s*store\.notify\(\['sync',\s*'header'\]\);/g) || [];
  assert.equal(cloudAuthReadyMatches.length, 2, 'cloudBootstrap.js tags both auth-ready notify paths with [sync, header]');

  const authSrc = readFileSync(path.join(ROOT, 'src/services/firebaseAuthService.js'), 'utf8');
  const authTaggedMatches = authSrc.match(/store\.notify\(\['sync',\s*'header'\]\)/g) || [];
  assert.ok(authTaggedMatches.length >= 4, 'firebaseAuthService.js tags all 4 Stage-2 auth settlement notify paths with [sync, header]');
});

// ---------------------------------------------------------------------------
// 2. Non-lifecycle Dashboard #main-content diffing and single-render reuse
// ---------------------------------------------------------------------------
await test('untagged and shell-only updates with identical Dashboard markup trigger 0 #main-content writes and at most 1 render', () => {
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.householdSetupStep = 'ready';
  store.state.activeView = 'dashboard';
  store.state.isAuthReady = false;
  store.state.heroes = [
    {
      id: 'hero_dash_diff',
      name: 'Leo',
      coins: 150,
      points: 60,
      xp: 25,
      level: 2,
      activePetId: '1',
      unlockedPetIds: ['1'],
      gameDifficulty: 'medium',
      hasCompletedOnboarding: true
    }
  ];
  store.state.selectedHero = store.state.heroes[0];
  store.state.selectedKidId = 'hero_dash_diff';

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
  const isShellOnlyUpdate = (changedSlices) => {
    if (!(changedSlices instanceof Set) || changedSlices.size === 0) return false;
    for (const s of changedSlices) {
      if (!SHELL_ONLY_SLICES.has(s)) return false;
    }
    return true;
  };

  const appEl = document.createElement('div');
  appEl.id = 'app';
  const slots = mountAppShell(appEl);

  let mainSlotWrites = 0;
  let renderCalls = 0;
  let attachCalls = 0;
  let destroyCanvasCalls = 0;
  let lastMainHtml = null;

  const viewSpec = {
    viewMod: null,
    renderFn() {
      renderCalls += 1;
      return renderDashboardView();
    },
    attachFn() {
      attachCalls += 1;
    }
  };

  // Mirrors _renderAppInternal in src/main.js for non-lifecycle views
  const runRenderPass = ({ isMainViewMount = false, changedSlices = null } = {}) => {
    let nextMainHtml = null;
    let shouldUpdateMain = isMainViewMount || changedSlices == null;
    if (!shouldUpdateMain) {
      const subscribed = !isShellOnlyUpdate(changedSlices);
      if (subscribed) {
        shouldUpdateMain = true;
      } else {
        nextMainHtml = viewSpec.renderFn();
        shouldUpdateMain = nextMainHtml !== lastMainHtml;
      }
    }

    let didReplaceMainHtml = false;
    const setMainContent = (html) => {
      didReplaceMainHtml = true;
      lastMainHtml = html;
      destroyCanvasCalls += 1;
      mainSlotWrites += 1;
      setMainSlotContent(slots.mainSlot, {
        content: html,
        pageTitle: 'Dashboard',
        srOnlyHeading: 'auto'
      });
    };

    if (isMainViewMount) {
      setMainContent(viewSpec.renderFn());
      viewSpec.attachFn();
    } else if (shouldUpdateMain) {
      const renderedMainHtml = nextMainHtml ?? viewSpec.renderFn();
      if (renderedMainHtml !== lastMainHtml) {
        setMainContent(renderedMainHtml);
        viewSpec.attachFn();
      }
    }

    return { didReplaceMainHtml };
  };

  // Initial mount: 1 render, 1 write, 1 attach
  const mountRes = runRenderPass({ isMainViewMount: true, changedSlices: null });
  assert.equal(mountRes.didReplaceMainHtml, true);
  assert.equal(mainSlotWrites, 1);
  assert.equal(renderCalls, 1);
  assert.equal(attachCalls, 1);
  assert.equal(destroyCanvasCalls, 1);

  // Untagged notify with identical Dashboard markup: 0 writes, 0 attaches, 1 render
  renderCalls = 0;
  const untaggedRes = runRenderPass({ isMainViewMount: false, changedSlices: null });
  assert.equal(untaggedRes.didReplaceMainHtml, false, 'untagged notify with identical HTML keeps didReplaceMainHtml false');
  assert.equal(mainSlotWrites, 1, 'untagged notify with identical HTML triggers 0 #main-content writes');
  assert.equal(attachCalls, 1, 'untagged notify with identical HTML skips attachFn');
  assert.equal(destroyCanvasCalls, 1, 'untagged notify with identical HTML skips destroyActiveCanvas');
  assert.ok(renderCalls <= 1, `expected at most 1 renderDashboardView call, got ${renderCalls}`);

  // Shell-only ['sync', 'header'] notify (Stage-2 auth settle) with identical markup: 0 writes, 0 attaches, <=1 render
  renderCalls = 0;
  store.state.isAuthReady = true;
  store.state.household.lastSync = 'Auto-Synced';
  const shellRes = runRenderPass({ isMainViewMount: false, changedSlices: new Set(['sync', 'header']) });
  assert.equal(shellRes.didReplaceMainHtml, false, 'shell-only notify with identical HTML keeps didReplaceMainHtml false');
  assert.equal(mainSlotWrites, 1, 'shell-only notify with identical HTML triggers 0 #main-content writes');
  assert.equal(attachCalls, 1, 'shell-only notify with identical HTML skips attachFn');
  assert.ok(renderCalls <= 1, `expected at most 1 renderDashboardView call, got ${renderCalls}`);

  // Shell-only notify when Dashboard markup DOES change: reuses cached nextMainHtml (1 render total, 1 write, 1 attach)
  renderCalls = 0;
  store.state.selectedHero.name = 'Leo the Brave';
  const shellChangedRes = runRenderPass({ isMainViewMount: false, changedSlices: new Set(['sync', 'header']) });
  assert.equal(shellChangedRes.didReplaceMainHtml, true, 'changed markup during shell-only notify still updates #main-content');
  assert.equal(mainSlotWrites, 2, 'changed markup writes #main-content once');
  assert.equal(attachCalls, 2, 'changed markup re-attaches listeners once');
  assert.equal(renderCalls, 1, 'changed markup reuses cached nextMainHtml without calling renderDashboardView twice');

  // Untagged notify when Dashboard markup DOES change: 1 render, 1 write, 1 attach
  renderCalls = 0;
  store.state.selectedHero.name = 'Leo Star';
  const untaggedChangedRes = runRenderPass({ isMainViewMount: false, changedSlices: null });
  assert.equal(untaggedChangedRes.didReplaceMainHtml, true);
  assert.equal(mainSlotWrites, 3);
  assert.equal(attachCalls, 3);
  assert.equal(renderCalls, 1, 'untagged changed update calls renderDashboardView exactly once');
});

// ---------------------------------------------------------------------------
// 3. ensureDashboardPetGearCatalog loads petGearStudio once isAuthReady settles
// ---------------------------------------------------------------------------
await test('ensureDashboardPetGearCatalog loads petGearStudio when auth settles without re-attaching Dashboard', async () => {
  const heroNoGear = { id: 'hero_no_gear', activePetId: '1', equippedPetGearMap: {} };
  const heroWithGear = {
    id: 'hero_with_gear',
    activePetId: '1',
    equippedPetGearMap: { '1': { masks: 'crown_golden_horn' } }
  };

  assert.equal(
    ensureDashboardPetGearCatalog({ isAuthReady: false, selectedHero: heroWithGear }),
    null,
    'does not load petGearStudio before isAuthReady'
  );
  assert.equal(
    ensureDashboardPetGearCatalog({ isAuthReady: true, selectedHero: heroNoGear }),
    null,
    'does not load petGearStudio when hero has no equipped gear'
  );

  const catalogPromise = ensureDashboardPetGearCatalog({
    isAuthReady: true,
    selectedHero: heroWithGear,
    equippedPetGearMap: heroWithGear.equippedPetGearMap
  });
  assert.ok(catalogPromise && typeof catalogPromise.then === 'function', 'returns catalog load promise when auth is ready and gear is equipped');
  const mod = await catalogPromise;
  assert.ok(mod && typeof mod.calculateActiveGearBuffs === 'function', 'petGearStudio catalog resolves with calculateActiveGearBuffs');
});

// ---------------------------------------------------------------------------
// 4. firebaseAuthService Stage-2 retained household emits ['sync', 'header']
// ---------------------------------------------------------------------------
await test('firebaseAuthService Stage-2 retained household settlement emits [sync, header] slice tags', async () => {
  const seenSlices = [];
  const unsub = store.subscribe((_state, slices) => seenSlices.push(slices));

  const origStartSync = firestoreSync.startSync;
  const origIsLinked = persistentLink.isLinked;
  firestoreSync.startSync = () => {};
  persistentLink.isLinked = () => true;

  try {
    store.state.isAuthenticated = true;
    store.state.isHouseholdConfigured = true;
    store.state.householdSetupStep = 'ready';
    store.state.isAuthReady = false;
    store.state.household = {
      ...(store.state.household || {}),
      syncCode: 'FAM-DIFF-TEST',
      lastSync: 'Not connected'
    };

    await firebaseAuth.handleAuthUser(null);

    assert.ok(seenSlices.length >= 1, 'expected at least one store notification on retained household settlement');
    const lastSlice = seenSlices.at(-1);
    assert.ok(lastSlice instanceof Set, `expected tagged Set slices, got ${lastSlice}`);
    assert.deepEqual(Array.from(lastSlice).sort(), ['header', 'sync']);
  } finally {
    firestoreSync.startSync = origStartSync;
    persistentLink.isLinked = origIsLinked;
    unsub();
  }
});

console.log(`\nDASHBOARD MAIN-CONTENT DIFF RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
