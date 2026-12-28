/**
 * verify_parent_portal_error_states.mjs
 * Verifies explicit error states, chart retries, reward rate rollback,
 * and pre-stream chat error handling in the Parent Portal.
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
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { setRewardRuleReaderForTest } from '../src/services/rewardRules.js';
import { streamChatWithData } from '../src/services/aiDataAssistantService.js';
import {
  renderAnalyticsChartsSection,
  initAnalyticsCharts,
  disposeAnalyticsCharts,
  setEchartsLoaderForTest
} from '../src/components/ParentAnalyticsCharts.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  resetParentAnalyticsErrorStateForTest,
  getParentInsightsStateForTest
} from '../src/views/ParentPortalView.js';

console.log('🧪 Running Parent Portal Error States, Retries & Rollback Verification Suite...\n');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(`     ${err?.stack || err}`);
    failed++;
  }
}

const flushMicrotasks = async (ticks = 6) => {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
};

function mountHtml(html) {
  document.body.innerHTML = html;
}

// Keep store.saveState local/quiet during offline test
const origGetParentInsights = cloudFunctionsService.getParentInsights;
const origLedgerRun = ledgerClient.run;
const origIsLegacyLedger = walletService.isLegacyLedger;

async function run() {
  // 1. AI insights failure (initial load) -> no fabricated advice, inline error card + Retry works
  await test('AI insights failure with empty state never writes hardcoded advice and shows Retry button', async () => {
    resetParentAnalyticsErrorStateForTest();
    setActiveAdminTab('reports');

    let attempts = 0;
    cloudFunctionsService.getParentInsights = async () => {
      attempts++;
      if (attempts === 1) {
        throw new Error('503 Gemini backend unavailable');
      }
      return {
        insights: {
          executiveSummary: 'Real Gemini summary from family records.',
          praiseHighlights: ['Completed morning routine 5 days in a row'],
          habitFocusAreas: ['reading_time'],
          parentTips: ['Keep praising effort at bedtime'],
          recommendedReward: 'Board game night'
        }
      };
    };

    // Stub ECharts so initAnalyticsCharts doesn't try to import canvas in mock DOM
    setEchartsLoaderForTest(() => ({
      init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
    }));

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();

    const genBtn = document.getElementById('admin-generate-insights-btn');
    assert.ok(genBtn, 'Generate AI Insights button must render initially');
    genBtn.click();
    await flushMicrotasks();

    const stateAfterFail = getParentInsightsStateForTest();
    assert.strictEqual(stateAfterFail.activeParentInsights, null, 'activeParentInsights must remain null on error');
    assert.ok(stateAfterFail.parentInsightsError, 'parentInsightsError must be set on error');
    assert.ok(!stateAfterFail.parentInsightsError.includes('503'), 'Error copy must not leak backend error codes');

    const errorHtml = renderParentPortalView();
    assert.ok(errorHtml.includes('id="admin-insights-error-panel"'), 'Inline insights error panel must render');
    assert.ok(errorHtml.includes('id="admin-retry-insights-btn"'), 'Retry Analysis button must render');
    assert.ok(!errorHtml.includes('insights-apply-habit-btn'), 'Must not render active habit apply buttons on error');
    assert.ok(!errorHtml.includes('insights-add-reward-btn'), 'Must not render active reward add buttons on error');
    assert.ok(!errorHtml.includes('Family movie night or special weekend outing'), 'Must not render hardcoded fallback reward');
    const errorPanelStart = errorHtml.indexOf('id="admin-insights-error-panel"');
    const errorPanelSlice = errorPanelStart >= 0 ? errorHtml.slice(errorPanelStart, errorPanelStart + 1500) : '';
    assert.ok(!errorPanelSlice.includes('brushing_teeth'), 'Must not render hardcoded fallback habit focus areas');

    // Click Retry -> recovers with real report
    mountHtml(errorHtml);
    attachParentPortalListeners();
    const retryBtn = document.getElementById('admin-retry-insights-btn');
    assert.ok(retryBtn, 'Retry Analysis button must be present in DOM');
    retryBtn.click();
    await flushMicrotasks();

    const stateAfterRetry = getParentInsightsStateForTest();
    assert.strictEqual(attempts, 2, 'Retry button must invoke getParentInsights again');
    assert.strictEqual(stateAfterRetry.parentInsightsError, null, 'Error state must clear after successful retry');
    assert.strictEqual(
      stateAfterRetry.activeParentInsights?.executiveSummary,
      'Real Gemini summary from family records.',
      'Successful retry must populate real insights'
    );
  });

  // 2. AI insights refresh failure with prior valid report -> preserves report + retry banner
  await test('AI insights refresh failure preserves prior valid report and renders retry banner', async () => {
    // Prior test left a valid activeParentInsights report in state
    let refreshAttempts = 0;
    cloudFunctionsService.getParentInsights = async () => {
      refreshAttempts++;
      throw new Error('Network timeout');
    };

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();

    const refreshBtn = document.getElementById('admin-refresh-insights-btn');
    assert.ok(refreshBtn, 'Refresh Analysis button must render when report exists');
    refreshBtn.click();
    await flushMicrotasks();

    const stateAfterRefreshFail = getParentInsightsStateForTest();
    assert.strictEqual(refreshAttempts, 1, 'Refresh button must call getParentInsights');
    assert.strictEqual(
      stateAfterRefreshFail.activeParentInsights?.executiveSummary,
      'Real Gemini summary from family records.',
      'Existing valid report must be preserved on refresh failure'
    );
    assert.ok(stateAfterRefreshFail.parentInsightsError, 'Refresh error message must be recorded');

    const preservedHtml = renderParentPortalView();
    assert.ok(preservedHtml.includes('Real Gemini summary from family records.'), 'Preserved report must stay rendered');
    assert.ok(preservedHtml.includes('id="admin-insights-refresh-error"'), 'Non-destructive refresh error banner must render');
    assert.ok(preservedHtml.includes('id="admin-retry-insights-refresh-btn"'), 'Refresh retry button must render');
  });

  // 3. Chart load failure -> inline error state, Retry Charts button, auto-opened <details> tables, recovery on retry
  await test('loadEcharts failure renders inline errors, Retry Charts buttons, opens daily tables, and retries cleanly', async () => {
    disposeAnalyticsCharts();
    let loadCalls = 0;
    let initCalls = 0;
    setEchartsLoaderForTest(async () => {
      loadCalls++;
      if (loadCalls === 1) {
        throw new Error('ChunkLoadError: echarts failed');
      }
      return {
        init: () => {
          initCalls++;
          return { setOption: () => {}, resize: () => {}, dispose: () => {} };
        }
      };
    });

    const chartsHtml = renderAnalyticsChartsSection('all', '7d');
    mountHtml(chartsHtml);

    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
    await flushMicrotasks();

    const routineEl = document.getElementById('chart-routine-consistency');
    const screenTimeEl = document.getElementById('chart-screentime-balance');
    assert.ok(routineEl.innerHTML.includes('Charts could not load right now'), 'Routine chart must show inline error notice');
    assert.ok(screenTimeEl.innerHTML.includes('Charts could not load right now'), 'Screen time chart must show inline error notice');
    assert.ok(routineEl.innerHTML.includes('analytics-retry-charts-btn'), 'Routine chart must render Retry Charts button');
    assert.ok(screenTimeEl.innerHTML.includes('analytics-retry-charts-btn'), 'Screen time chart must render Retry Charts button');

    const routineDetails = document.querySelector('[data-analytics-table="routine"]');
    const screenTimeDetails = document.querySelector('[data-analytics-table="screentime"]');
    assert.strictEqual(routineDetails?.open, true, 'Routine daily data table must auto-open on chart load failure');
    assert.strictEqual(screenTimeDetails?.open, true, 'Screen time daily data table must auto-open on chart load failure');

    // Trigger Retry Charts button
    const retryBtn = routineEl.querySelector('.analytics-retry-charts-btn');
    assert.ok(retryBtn, 'Retry Charts button must be queryable');
    retryBtn.click();
    await flushMicrotasks();

    assert.strictEqual(loadCalls, 2, 'Clicking Retry Charts must re-invoke loadEcharts');
    assert.strictEqual(initCalls, 2, 'Successful retry must initialize both ECharts instances');
    assert.strictEqual(routineEl.innerHTML, '', 'Routine error panel must be cleared on recovery');
    assert.strictEqual(screenTimeEl.innerHTML, '', 'Screen time error panel must be cleared on recovery');
  });

  // 4. Reward rate rollback on upsertRewardRules rejection (authoritative mode) + legacy mode unchanged
  await test('upsertRewardRules rejection rolls back store and DOM input and shows inline error; legacy mode stays unchanged', async () => {
    resetParentAnalyticsErrorStateForTest();
    setActiveAdminTab('tasks');

    const firstHabit = (store.getState().habitIslands || [])[0];
    assert.ok(firstHabit, 'Store must have at least one habit for testing');
    const originalCoins = Number(firstHabit.coins) || 0;
    const originalPoints = Number(firstHabit.points) || 0;

    // Authoritative mode: reject upsertRewardRules
    walletService.isLegacyLedger = () => false;
    setRewardRuleReaderForTest(async () => new Map());
    ledgerClient.run = async (action) => {
      if (action === 'upsertRewardRules') {
        throw new Error('permission-denied: invalid rule');
      }
      return { ok: true };
    };

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();

    const tokensInput = Array.from(document.querySelectorAll('.task-tokens-input'))
      .find((el) => el.getAttribute('data-task-id') === firstHabit.id);
    assert.ok(tokensInput, 'Task tokens input must exist for first habit');

    // Simulate editing tokens to a rejected value
    const attemptedCoins = originalCoins + 25;
    tokensInput.value = String(attemptedCoins);
    tokensInput.dispatchEvent({ type: 'change', target: tokensInput });
    await flushMicrotasks();

    const updatedHabit = (store.getState().habitIslands || []).find((h) => h.id === firstHabit.id);
    assert.strictEqual(updatedHabit.coins, originalCoins, 'Habit coins in store must roll back on upsertRewardRules rejection');
    assert.strictEqual(String(tokensInput.value), String(originalCoins), 'DOM input value must roll back on rejection');
    assert.strictEqual(tokensInput.disabled, false, 'Input must be re-enabled after rejection');

    const feedbackEl = Array.from(document.querySelectorAll('.task-rate-feedback'))
      .find((el) => el.getAttribute('data-task-rate-feedback') === firstHabit.id);
    assert.ok(feedbackEl, 'Inline feedback element must exist for edited task');
    assert.ok(
      feedbackEl.textContent.includes('Restored the previous value'),
      `Inline error message must explain rollback (got: "${feedbackEl.textContent}")`
    );
    assert.strictEqual(feedbackEl.getAttribute('role'), null, 'Inline rollback error must not duplicate role="alert" (announced via liveAnnouncer)');
    assert.ok(feedbackEl.id, 'Inline rollback feedback element must have a deterministic id');
    assert.strictEqual(tokensInput.getAttribute('aria-invalid'), 'true', 'Rolled back input must set aria-invalid="true"');
    assert.ok(
      (tokensInput.getAttribute('aria-describedby') || '').split(/\s+/).includes(feedbackEl.id),
      'Rolled back input must link aria-describedby to feedbackEl.id'
    );

    // Legacy mode: mutation persists locally without calling ledgerClient.run
    let legacyLedgerCalled = false;
    walletService.isLegacyLedger = () => true;
    ledgerClient.run = async () => {
      legacyLedgerCalled = true;
      throw new Error('Should not be called in legacy mode');
    };

    const pointsInput = Array.from(document.querySelectorAll('.task-points-input'))
      .find((el) => el.getAttribute('data-task-id') === firstHabit.id);
    assert.ok(pointsInput, 'Task points input must exist for first habit');
    const newPoints = originalPoints + 5;
    pointsInput.value = String(newPoints);
    pointsInput.dispatchEvent({ type: 'change', target: pointsInput });
    await flushMicrotasks();

    assert.strictEqual(legacyLedgerCalled, false, 'Legacy mode must not call ledgerClient.run');
    assert.strictEqual(updatedHabit.points, newPoints, 'Legacy mode must keep local mutation');

    // Restore original points cleanly
    updatedHabit.points = originalPoints;
  });

  // 5. Pre-stream chat error in buildGroundedHouseholdContext -> onError called + assistant error reply appended
  await test('throwing during buildGroundedHouseholdContext calls onError and appends assistant error reply in chat', async () => {
    resetParentAnalyticsErrorStateForTest();
    setActiveAdminTab('reports');
    setEchartsLoaderForTest(() => ({
      init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
    }));

    // Direct service test: force store.getState() to throw inside buildGroundedHouseholdContext
    const origGetState = store.getState;
    let serviceErrorCaught = null;
    try {
      store.getState = () => {
        throw new Error('Corrupt state snapshot');
      };
      await streamChatWithData({
        userQuery: 'How are streaks?',
        selectedKidId: 'all',
        onError: (err) => {
          serviceErrorCaught = err;
        }
      });
    } finally {
      store.getState = origGetState;
    }
    assert.ok(serviceErrorCaught instanceof Error, 'streamChatWithData must forward pre-stream errors to onError');
    assert.strictEqual(serviceErrorCaught.message, 'Corrupt state snapshot');

    // Portal UI chat submit test: throw during buildGroundedHouseholdContext when submitting form
    mountHtml(renderParentPortalView());
    attachParentPortalListeners();
    await flushMicrotasks();

    const chatForm = document.getElementById('analytics-chat-form');
    const chatInput = document.getElementById('analytics-chat-input');
    const chatSendBtn = document.getElementById('analytics-chat-send-btn');
    const chatThread = document.getElementById('analytics-chat-thread');
    assert.ok(chatForm && chatInput && chatSendBtn, 'Analytics chat form controls must render');
    if (chatThread && typeof chatThread.insertBefore !== 'function') {
      chatThread.insertBefore = (node) => chatThread.appendChild(node);
    }

    chatInput.value = 'Check daily screen time';
    try {
      store.getState = () => {
        throw new Error('Context builder failed');
      };
      chatForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
      await flushMicrotasks();
    } finally {
      store.getState = origGetState;
    }

    const chatState = getParentInsightsStateForTest();
    assert.strictEqual(chatState.isAssistantStreaming, false, 'Streaming flag must clear on pre-stream error');
    assert.strictEqual(chatSendBtn.disabled, false, 'Send button must be re-enabled on pre-stream error');
    const lastMsg = chatState.analyticsChatMessages[chatState.analyticsChatMessages.length - 1];
    assert.ok(lastMsg, 'Chat thread must contain an error reply');
    assert.strictEqual(lastMsg.role, 'assistant', 'Error reply must be from assistant');
    assert.ok(
      lastMsg.text.includes('temporary issue') && !lastMsg.text.includes('Context builder failed'),
      `Assistant error reply must be parent-friendly (got: "${lastMsg.text}")`
    );
  });
}

run()
  .catch((err) => {
    console.error('Unexpected suite error:', err);
    failed++;
  })
  .finally(() => {
    cloudFunctionsService.getParentInsights = origGetParentInsights;
    ledgerClient.run = origLedgerRun;
    walletService.isLegacyLedger = origIsLegacyLedger;
    setEchartsLoaderForTest(null);
    disposeAnalyticsCharts();

    console.log(`\n📊 Results: ${passed} passed, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
  });
