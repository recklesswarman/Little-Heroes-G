/**
 * scratch/verify_parent_portal_lazy_tabs.mjs
 *
 * Regression test verifying that ParentPortalView.js lazy-loads extracted tab
 * panels, single-tab services, and tab-only catalogs on demand:
 * 1. ParentPortalView.js has zero top-level static imports for lazy tab panels
 *    and single-tab services.
 * 2. viewRegistry.js omits tab-only catalogs (storyMemory, storyControls,
 *    mealPlan, adaptiveMastery) from eager VIEW_CATALOGS.parent_portal.
 * 3. All required named exports of ParentPortalView.js remain intact.
 * 4. With Node sync fallback disabled, switching to lazy tabs and modals
 *    renders accessible aria-busy="true" placeholders synchronously, calls
 *    store.notify() once resolved, and renders full panels once loaded.
 * 5. Failed lazy loads render an accessible role="alert" error state with a
 *    Retry button that recovers cleanly.
 * 6. Analytics chart update/dispose/unmount guards are safe no-ops when
 *    ParentAnalyticsCharts is not loaded (never triggering a fetch).
 * 7. Built dist/assets/ParentPortalView-*.js (when dist/ is present) does not
 *    statically import single-tab companion chunks.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from '../src/state/store.js';
import * as portal from '../src/views/ParentPortalView.js';
import {
  getLoadedTabModuleIfPresent,
  resetTabModulesForTest,
  setTabModuleLoaderForTest,
  setTabModuleSyncNodeFallbackForTest
} from '../src/utils/parentPortalTabLoader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err?.stack || err}`);
  }
}

const flushAsync = async (ticks = 10) => {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
};

console.log('🧩 --- Verifying Parent Portal Lazy-Loaded Panels & Services --- 🧩');

await test('ParentPortalView.js has no top-level static imports for lazy tab panels or single-tab services', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/views/ParentPortalView.js'), 'utf8');
  const staticImports = [...src.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]\s*;/gm)].map((m) => m[1]);
  const forbidden = [
    'SettingsTabPanel.js',
    'ParentAnalyticsCharts.js',
    'aiDevelopmentalReportService.js',
    'TabletInternetCard.js',
    'AndroidAppCard.js',
    'HeroPersonalizationPanel.js',
    'aiDataAssistantService.js',
    'MealPlannerPanel.js',
    'StoryControlsPanel.js',
    'characterSheetService.js',
    'storySheetLook.js',
    'passkeyClient.js',
    'WeeklyReportCard.js',
    'voiceService.js'
  ];
  for (const file of forbidden) {
    const hit = staticImports.find((spec) => spec.endsWith(file));
    assert.equal(hit, undefined, `ParentPortalView.js must not statically import ${file} (found ${hit})`);
  }
});

await test('viewRegistry.js excludes tab-only catalogs from eager VIEW_CATALOGS.parent_portal', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/views/viewRegistry.js'), 'utf8');
  const match = src.match(/parent_portal\s*:\s*\[([^\]]*)\]/);
  assert.ok(match, 'VIEW_CATALOGS.parent_portal entry must exist');
  const list = match[1];
  for (const catalog of ['storyMemory', 'storyControls', 'mealPlan', 'adaptiveMastery']) {
    assert.ok(!list.includes(`'${catalog}'`) && !list.includes(`"${catalog}"`), `VIEW_CATALOGS.parent_portal must not eagerly preload ${catalog}`);
  }
});

await test('ParentPortalView.js preserves all required named exports', () => {
  const requiredExports = [
    'renderParentPortalView',
    'attachParentPortalListeners',
    'setActiveAdminTab',
    'renderParentStorySheet',
    'describeLastSeen',
    'flashFeedback',
    'attachTwoTapConfirm',
    'mount',
    'update',
    'unmount'
  ];
  for (const name of requiredExports) {
    assert.equal(typeof portal[name], 'function', `ParentPortalView.js must export function ${name}`);
  }
  assert.equal(portal.describeLastSeen(Date.now()), 'Last seen just now');
});

await test('Default approvals tab renders cleanly without eagerly loading non-default tab modules', () => {
  resetTabModulesForTest();
  setTabModuleSyncNodeFallbackForTest(false);
  try {
    portal.setActiveAdminTab('approvals');
    const html = portal.renderParentPortalView();
    assert.ok(html.includes('id="admin-tabpanel-approvals"'), 'approvals tabpanel renders');
    assert.ok(!html.includes('data-portal-module-loading='), 'default approvals tab has no loading placeholder');
    for (const key of ['settings', 'analyticsCharts', 'storyControls', 'mealPlanner', 'tabletInternet', 'weeklyReportCard', 'developmentalReport', 'heroPersonalization']) {
      assert.equal(getLoadedTabModuleIfPresent(key), null, `default approvals render must not load ${key}`);
    }
  } finally {
    resetTabModulesForTest();
  }
});

await test('Lazy tabs render accessible aria-busy placeholder, notify store on load, and render full panel once resolved', async () => {
  resetTabModulesForTest();
  setTabModuleSyncNodeFallbackForTest(false);

  let resolveMeal;
  setTabModuleLoaderForTest('mealPlanner', () => new Promise((resolve) => {
    resolveMeal = resolve;
  }));

  let notifies = 0;
  const origNotify = store.notify;
  store.notify = () => { notifies += 1; };

  try {
    portal.setActiveAdminTab('meals');
    const loadingHtml = portal.renderParentPortalView();
    assert.ok(loadingHtml.includes('id="admin-tabpanel-meals"'), 'outer meals tabpanel renders immediately');
    assert.ok(loadingHtml.includes('data-portal-module-loading="mealPlanner"'), 'renders mealPlanner loading placeholder');
    assert.ok(loadingHtml.includes('aria-busy="true"'), 'loading placeholder exposes aria-busy="true"');
    assert.equal(notifies, 0, 'store.notify not called before module resolves');

    resolveMeal({
      renderMealPlannerTab: () => '<section id="mock-meal-planner-loaded">Meal Planner Ready</section>',
      bindMealPlannerTab: () => {}
    });
    await flushAsync();

    assert.equal(notifies, 1, 'store.notify called once module resolves');
    const loadedHtml = portal.renderParentPortalView();
    assert.ok(loadedHtml.includes('id="mock-meal-planner-loaded"'), 'loaded panel renders after resolution');
    assert.ok(!loadedHtml.includes('data-portal-module-loading="mealPlanner"'), 'placeholder disappears once loaded');
  } finally {
    store.notify = origNotify;
    resetTabModulesForTest();
  }
});

await test('Failed lazy tab load renders accessible role="alert" error state and recovers via Retry button', async () => {
  resetTabModulesForTest();
  setTabModuleSyncNodeFallbackForTest(false);

  let attempts = 0;
  setTabModuleLoaderForTest('storyControls', () => {
    attempts += 1;
    if (attempts === 1) return Promise.reject(new Error('offline'));
    return Promise.resolve({
      renderStoryControlsTab: () => '<section id="mock-story-controls-recovered">Story Controls Ready</section>',
      bindStoryControlsTab: () => {},
      storyLooksToRedraw: () => [],
      checkStoryLooks: () => Promise.resolve()
    });
  });

  let notifies = 0;
  const origNotify = store.notify;
  store.notify = () => { notifies += 1; };

  try {
    portal.setActiveAdminTab('story');
    portal.renderParentPortalView();
    await flushAsync();

    const errorHtml = portal.renderParentPortalView();
    assert.ok(errorHtml.includes('role="alert"'), 'error placeholder uses role="alert"');
    assert.ok(errorHtml.includes('data-portal-module-retry="storyControls"'), 'error placeholder includes retry button');

    document.body.innerHTML = errorHtml;
    portal.attachParentPortalListeners();
    const retryBtn = document.querySelector('[data-portal-module-retry="storyControls"]');
    assert.ok(retryBtn, 'retry button is mounted in DOM');
    retryBtn.click();
    await flushAsync();

    const recoveredHtml = portal.renderParentPortalView();
    assert.ok(recoveredHtml.includes('id="mock-story-controls-recovered"'), 'panel renders cleanly after retry succeeds');
    assert.ok(attempts >= 2, 'retry triggered a second load attempt');
    assert.ok(notifies >= 2, 'store.notify called across failure and recovery');
  } finally {
    store.notify = origNotify;
    portal.unmount();
    resetTabModulesForTest();
  }
});

await test('Analytics chart update/dispose/abandonSession/unmount guards are no-ops when ParentAnalyticsCharts is unloaded', () => {
  resetTabModulesForTest();
  setTabModuleSyncNodeFallbackForTest(false);
  let loaderCalls = 0;
  setTabModuleLoaderForTest('analyticsCharts', () => {
    loaderCalls += 1;
    return Promise.resolve({
      renderAnalyticsChartsSection: () => '',
      initAnalyticsCharts: () => {},
      updateAnalyticsCharts: () => {},
      disposeAnalyticsCharts: () => {}
    });
  });

  try {
    portal.setActiveAdminTab('approvals');
    portal.abandonSession();
    portal.unmount();
    portal.update(store.getState(), new Set(['analytics']), null, {});
    assert.equal(loaderCalls, 0, 'guarded chart teardown/update hooks must not trigger ParentAnalyticsCharts fetch');
  } finally {
    resetTabModulesForTest();
  }
});

await test('Built dist/assets/ParentPortalView-*.js excludes single-tab companion static imports when dist/ exists', () => {
  const assetsDir = path.join(ROOT, 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) {
    console.log('    (dist/assets not present; skipping built-chunk static import check)');
    return;
  }
  const files = fs.readdirSync(assetsDir);
  const ppFile = files.find((f) => f.startsWith('ParentPortalView-') && f.endsWith('.js'));
  assert.ok(ppFile, 'ParentPortalView-*.js chunk must exist in dist/assets');
  const chunkSrc = fs.readFileSync(path.join(assetsDir, ppFile), 'utf8');
  const directImports = [
    ...[...chunkSrc.matchAll(/import[^;]*?from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
    ...[...chunkSrc.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1])
  ];
  const forbiddenPrefixes = [
    'firebase-ai-',
    'firebaseAILogicService-',
    'storySheetLook-',
    'controls-',
    'gradeLevelSkillsData-',
    'mealPlan-',
    'HeroPersonalizationPanel-'
  ];
  for (const prefix of forbiddenPrefixes) {
    const found = directImports.find((name) => name.startsWith(prefix));
    assert.equal(found, undefined, `${ppFile} must not statically import ${prefix}* (found ${found})`);
  }
});

portal.setActiveAdminTab('approvals');
portal.unmount();
console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed > 0 ? 1 : 0);
