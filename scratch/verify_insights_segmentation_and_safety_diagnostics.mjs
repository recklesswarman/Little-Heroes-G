/**
 * verify_insights_segmentation_and_safety_diagnostics.mjs
 * Verifies:
 *  - Insights 4-sub-tab segmentation (Progress Overview, Learning Standards, Activity & Ledger, AI Coaching & Reports)
 *  - Shared child & timeframe filter synchronization across Insights sub-tabs
 *  - Unified Activity & Ledger filters (All, Completions, Transactions) and plain-language empty state
 *  - ECharts lifecycle disposal when leaving Progress Overview and clean re-init on return
 *  - Removal of standalone App & Device row above #admin-tab-bar
 *  - Fridge Display & collapsed Troubleshooting & App Info in Safety & Screen Time -> Security & Access
 *  - Plain-language version label (no raw hex SHA) and dev-only Developer Preview gating
 *  - 44px minimum touch targets on sub-tabs and disclosure summaries
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

import { store } from '../src/state/store.js';
import { getBuildLabel } from '../src/components/TopHeader.js';
import {
  setEchartsLoaderForTest,
  disposeAnalyticsCharts
} from '../src/components/ParentAnalyticsCharts.js';
import { renderSecuritySection } from '../src/views/SettingsTabPanel.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  setSelectedAnalyticsKidIdForTest,
  setSelectedLedgerEntryTypeForTest
} from '../src/views/ParentPortalView.js';

console.log('🧪 Running Insights Segmentation & Safety Diagnostics Verification Suite...\n');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err?.stack || err}`);
  }
}

const flushMicrotasks = async (ticks = 6) => {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
};

await test('Insights renders 4 focused sub-tabs with role="tab", aria-controls, and min-h-[44px] touch targets', () => {
  setActiveAdminTab('analytics');
  const html = renderParentPortalView();
  assert.ok(html.includes('id="admin-subtab-bar"'), 'Insights renders #admin-subtab-bar');
  assert.ok(html.includes('role="tablist"'), 'Sub-tab bar uses renderTabList role="tablist"');
  for (const [id, label] of [
    ['analytics', 'Progress Overview'],
    ['standards', 'Learning Standards'],
    ['ledger', 'Activity & Ledger'],
    ['reports', 'AI Coaching &amp; Reports']
  ]) {
    assert.ok(html.includes(`data-admin-subtab="${id}"`), `sub-tab ${id} exists`);
    assert.ok(html.includes(label), `sub-tab label "${label}" exists`);
    assert.ok(html.includes(`aria-controls="admin-tabpanel-${id}"`), `sub-tab ${id} sets aria-controls`);
  }
  assert.ok(html.includes('admin-subtab-btn') && html.includes('min-h-[44px]'), 'sub-tab buttons enforce 44px min touch target');
  assert.ok(!html.includes('Analytics &amp; Ledger'), 'legacy Analytics & Ledger tab label is retired');
});

await test('Progress Overview focuses strictly on child summary cards, ECharts, and quick-jump footer links', () => {
  setActiveAdminTab('analytics');
  const html = renderParentPortalView();
  assert.ok(html.includes('id="admin-tabpanel-analytics"'), 'Progress Overview panel renders');
  assert.ok(html.includes('id="insights-shared-filter-bar"'), 'Shared child & timeframe filter bar renders');
  assert.ok(html.includes('id="chart-routine-consistency"'), 'Routine Consistency chart renders');
  assert.ok(html.includes('id="chart-screentime-balance"'), 'Screen Time Balance chart renders');
  assert.ok(html.includes('data-insights-jump="ledger"'), 'Footer quick-jump link to Activity & Ledger renders');
  assert.ok(html.includes('data-insights-jump="reports"'), 'Footer quick-jump link to AI Coaching & Reports renders');

  // Heavy secondary modules must not bloat Progress Overview
  assert.ok(!html.includes('Common Core Mastery Breakdown'), 'Progress Overview excludes Common Core mastery');
  assert.ok(!html.includes('id="parent-data-chat-panel"'), 'Progress Overview excludes AI Data Assistant chat');
  assert.ok(!html.includes('id="admin-generate-insights-btn"'), 'Progress Overview excludes AI Pediatric Coaching card');
  assert.ok(!html.includes('id="unified-activity-ledger-table"'), 'Progress Overview excludes Activity & Ledger table');
});

await test('Learning Standards sub-tab owns the 35-Standard Common Core Mastery Breakdown', () => {
  setActiveAdminTab('standards');
  const html = renderParentPortalView();
  assert.ok(html.includes('id="admin-tabpanel-standards"'), 'Learning Standards panel renders');
  assert.ok(html.includes('Common Core Mastery'), 'Learning Standards displays Common Core Mastery');
  assert.ok(!html.includes('id="chart-routine-consistency"'), 'Learning Standards does not render ECharts');
  assert.ok(!html.includes('id="parent-data-chat-panel"'), 'Learning Standards does not render AI chat');
});

await test('Activity & Ledger unifies Completions & Transactions with filters and a clean empty state', () => {
  const state = store.getState();
  const savedLogs = state.taskCompletionLogs;
  const savedLedger = state.taskLedgerLogs;
  const firstHero = state.heroes[0];

  try {
    state.taskCompletionLogs = [
      {
        id: 'c1',
        taskId: 't1',
        heroId: firstHero.id,
        heroName: firstHero.name,
        taskTitle: 'Brush Teeth',
        zone: 'Habit Islands',
        dateString: '2026-12-20',
        timeString: '08:00',
        coinsAwarded: 10,
        pointsAwarded: 5,
        status: 'approved'
      }
    ];
    state.taskLedgerLogs = [
      {
        time: '2026-12-20 09:00',
        kid: firstHero.name,
        action: 'Redeemed Sticker Pack',
        payout: '-20 Tokens'
      }
    ];

    setSelectedAnalyticsKidIdForTest('all');
    setSelectedLedgerEntryTypeForTest('all');
    setActiveAdminTab('ledger');
    const allHtml = renderParentPortalView();
    assert.ok(allHtml.includes('id="unified-activity-ledger-table"'), 'Unified Activity & Ledger table renders when rows exist');
    assert.ok(allHtml.includes('Brush Teeth') && allHtml.includes('Redeemed Sticker Pack'), 'All filter shows both completions and transactions');
    assert.ok(allHtml.includes('data-ledger-type="all"') && allHtml.includes('data-ledger-type="completions"') && allHtml.includes('data-ledger-type="transactions"'), 'Entry-type filter pills render');

    setSelectedLedgerEntryTypeForTest('completions');
    const completionsHtml = renderParentPortalView();
    assert.ok(completionsHtml.includes('Brush Teeth'), 'Completions filter shows completion rows');
    assert.ok(!completionsHtml.includes('Redeemed Sticker Pack'), 'Completions filter hides transaction rows');

    setSelectedLedgerEntryTypeForTest('transactions');
    const txHtml = renderParentPortalView();
    assert.ok(txHtml.includes('Redeemed Sticker Pack'), 'Transactions filter shows transaction rows');
    assert.ok(!txHtml.includes('Brush Teeth'), 'Transactions filter hides completion rows');

    // Empty state: no bare table headers, clear plain-language copy
    state.taskCompletionLogs = [];
    state.taskLedgerLogs = [];
    setSelectedLedgerEntryTypeForTest('all');
    const emptyHtml = renderParentPortalView();
    assert.ok(emptyHtml.includes('id="activity-ledger-empty-state"'), 'Empty state container renders when zero rows match');
    assert.ok(!emptyHtml.includes('id="unified-activity-ledger-table"'), 'No bare table headers render when zero rows match');
  } finally {
    state.taskCompletionLogs = savedLogs;
    state.taskLedgerLogs = savedLedger;
    setSelectedLedgerEntryTypeForTest('all');
  }
});

await test('AI Coaching & Reports consolidates Weekly AI Summaries, Chat with Your Data, and AI Pediatric Coaching', () => {
  setActiveAdminTab('reports');
  const html = renderParentPortalView();
  assert.ok(html.includes('id="admin-tabpanel-reports"'), 'AI Coaching & Reports panel renders');
  assert.ok(html.includes('id="parent-data-chat-panel"'), 'Chat with Your Data Assistant renders in AI Coaching & Reports');
  assert.ok(html.includes('AI Pediatric Habit Insights'), 'AI Pediatric Habit Insights & Coaching renders in AI Coaching & Reports');
  assert.ok(html.includes('Weekly AI Developmental Summaries'), 'Weekly AI Developmental Summaries renders in AI Coaching & Reports');
});

await test('Child & timeframe filters stay synchronized when switching across Insights sub-tabs', () => {
  const firstHero = store.getState().heroes[0];
  setSelectedAnalyticsKidIdForTest(firstHero.id);

  setActiveAdminTab('analytics');
  const overviewHtml = renderParentPortalView();
  assert.ok(overviewHtml.includes(`data-analytics-kid="${firstHero.id}"`) && overviewHtml.includes('aria-pressed="true"'), 'Selected child active in Progress Overview');

  setActiveAdminTab('standards');
  const standardsHtml = renderParentPortalView();
  assert.ok(standardsHtml.includes(`data-analytics-kid="${firstHero.id}"`), 'Selected child preserved in Learning Standards');

  setActiveAdminTab('ledger');
  const ledgerHtml = renderParentPortalView();
  assert.ok(ledgerHtml.includes(`data-analytics-kid="${firstHero.id}"`), 'Selected child preserved in Activity & Ledger');

  setActiveAdminTab('reports');
  const reportsHtml = renderParentPortalView();
  assert.ok(reportsHtml.includes(`Scope: ${firstHero.name}`), 'Selected child synchronized into AI Coaching & Reports scope');

  setSelectedAnalyticsKidIdForTest('all');
});

await test('ECharts instances initialize on Progress Overview, dispose cleanly when leaving, and re-initialize on return', async () => {
  disposeAnalyticsCharts();
  let initCount = 0;
  let disposeCount = 0;

  setEchartsLoaderForTest(() => ({
    init: () => {
      initCount++;
      return {
        setOption: () => {},
        resize: () => {},
        dispose: () => { disposeCount++; }
      };
    }
  }));

  setActiveAdminTab('analytics');
  document.body.innerHTML = renderParentPortalView();
  attachParentPortalListeners();
  await flushMicrotasks();
  assert.equal(initCount, 2, 'Entering Progress Overview initializes 2 ECharts instances');

  // Switch away to Learning Standards -> both charts must be disposed
  setActiveAdminTab('standards');
  document.body.innerHTML = renderParentPortalView();
  attachParentPortalListeners();
  await flushMicrotasks();
  assert.equal(disposeCount, 2, 'Leaving Progress Overview disposes both ECharts instances');

  // Return to Progress Overview -> clean re-initialization
  setActiveAdminTab('analytics');
  document.body.innerHTML = renderParentPortalView();
  attachParentPortalListeners();
  await flushMicrotasks();
  assert.equal(initCount, 4, 'Returning to Progress Overview cleanly re-initializes both ECharts instances');

  disposeAnalyticsCharts();
  setEchartsLoaderForTest(null);
});

await test('Standalone App & Device row is removed; Fridge Display and Troubleshooting & App Info live in Security & Access', () => {
  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.ok(!inboxHtml.includes('id="admin-app-device-btn"'), 'Standalone App & Device button row is absent above #admin-tab-bar');

  setActiveAdminTab('security');
  const secHtml = renderParentPortalView();
  assert.ok(secHtml.includes('id="security-fridge-display-card"'), 'Fridge Display card renders directly in Security & Access');
  assert.ok(secHtml.includes('id="parent-fridge-mode-btn"'), 'Fridge Display launch button renders in Security & Access');
  assert.ok(secHtml.includes('<details id="troubleshooting-app-info-section"'), 'Troubleshooting & App Info disclosure starts collapsed');
  assert.ok(!secHtml.includes('<details id="troubleshooting-app-info-section" open'), 'Troubleshooting & App Info must not default to open');
  assert.ok(secHtml.includes('id="parent-reload-latest-btn"'), 'Reload latest button renders inside Troubleshooting & App Info');
  assert.ok(secHtml.includes('id="admin-settings-clear-pending-btn"'), 'Reset stuck approval badges button renders inside Troubleshooting & App Info');
  assert.ok(secHtml.includes('id="credits-section"'), 'Credits renders inside Troubleshooting & App Info');
  assert.ok(!secHtml.includes('id="developer-preview-section"'), 'Developer Preview is omitted in production builds');
  assert.ok(!secHtml.includes('id="parent-simulate-battle-btn"'), 'Simulate Battle is omitted in production builds');

  // Dev build opt-in renders Developer Preview inside Troubleshooting & App Info
  const devSecHtml = renderSecuritySection({
    heroes: store.getState().heroes,
    settings: store.getState().parentSettings,
    showDeveloperPreview: true
  });
  assert.ok(devSecHtml.includes('id="developer-preview-section"') && devSecHtml.includes('id="parent-simulate-battle-btn"'), 'Developer Preview renders when showDeveloperPreview is true');

  // Plain-language app version check (no raw hex SHA)
  assert.equal(getBuildLabel('v1.0.0-6f8c88f'), 'Version 1.0.0');
  assert.ok(!/[0-9a-f]{7,}/i.test(getBuildLabel('v1.0.0-6f8c88f')), 'Version label never exposes a raw hex commit SHA');
});

setActiveAdminTab('approvals');
console.log(`\n📊 Results: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
