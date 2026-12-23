/**
 * verify_parent_portal_async_error_retry.mjs
 * Verifies shared async error banners, failure-aware retry caching,
 * and error recovery across all 5 Parent Portal async workflows:
 * 1. Cloud Sync (admin-sync-now-btn)
 * 2. Weekly AI Developmental Report Regeneration (report-regenerate-btn)
 * 3. Enrolled Passkeys (_refreshEnrolledPasskeys + SettingsTabPanel)
 * 4. Kids' Tablet Internet Card (TabletInternetCard + two-step remove-all confirmation)
 * 5. Meal Planner School Menu (MealPlannerPanel)
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { renderAsyncErrorBanner, createRetryableCache } from '../src/utils/parentPortalAsyncHelpers.js';
import { store } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { aiDevelopmentalReportService } from '../src/services/aiDevelopmentalReportService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  resetParentPortalAsyncStateForTest,
  getEnrolledPasskeysStateForTest,
  setDevelopmentalReportForTest
} from '../src/views/ParentPortalView.js';
import {
  renderTabletInternetCard,
  bindTabletInternetCard,
  _resetTabletInternetCard,
  _getTabletInternetViewForTest
} from '../src/views/TabletInternetCard.js';
import {
  renderMealPlannerTab,
  bindMealPlannerTab,
  _resetMealPlannerCacheForTest
} from '../src/views/MealPlannerPanel.js';

console.log('🧪 Running Parent Portal Async Error Banner & Retry Verification Suite...\n');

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

const flushMicrotasks = async (ticks = 8) => {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
};

const settleAsync = async (ms = 60) => {
  await flushMicrotasks(8);
  await new Promise((r) => setTimeout(r, ms));
  await flushMicrotasks(8);
};

function mountHtml(html) {
  document.body.innerHTML = html;
}

const origSyncNow = firestoreSync.syncNow;
const origGetWeeklyReport = aiDevelopmentalReportService.getWeeklyReport;
const origLedgerRun = ledgerClient.run;
const origIsLegacyLedger = walletService.isLegacyLedger;
const origFetch = globalThis.fetch;

async function run() {
  // 0. Shared helper unit checks
  await test('renderAsyncErrorBanner escapes dynamic text, keeps role="alert" opt-in, and renders 44px aria-disabled Retry button', () => {
    const html = renderAsyncErrorBanner({
      id: 'test-err-banner',
      title: 'Failed <script>alert(1)</script>',
      message: 'Network <img src=x onerror=1>',
      retryButtonId: 'test-retry-btn',
      retryLabel: 'Retry Now',
      retryFocusFallback: '#recovery-target'
    });
    assert.ok(html.includes('id="test-err-banner"'), 'Banner id must render');
    assert.ok(!html.includes('role="alert"'), 'Banner must omit role="alert" by default to avoid double speech with announceStatus()');
    assert.ok(html.includes('min-h-[44px]'), 'Retry button must enforce 44px minimum height');
    assert.ok(html.includes('id="test-retry-btn"'), 'Retry button id must render');
    assert.ok(html.includes('data-async-focus-key="test-retry-btn"'), 'Retry button must emit data-async-focus-key');
    assert.ok(html.includes('data-async-focus-fallback="#recovery-target"'), 'Retry button must emit data-async-focus-fallback');
    assert.ok(!html.includes('<script>'), 'Title must be HTML-escaped');
    assert.ok(!html.includes('<img src=x'), 'Message must be HTML-escaped');
    assert.ok(html.includes('&lt;script&gt;'), 'Escaped title entities must appear');

    const optInHtml = renderAsyncErrorBanner({
      id: 'opt-in-banner',
      title: 'Opt-in alert',
      liveAlert: true
    });
    assert.ok(optInHtml.includes('role="alert"'), 'Banner must render role="alert" when liveAlert: true is passed');
  });

  await test('createRetryableCache separates loadedAt from failedAt and bypasses backoff on force=true', () => {
    let clock = 1000;
    const cache = createRetryableCache({ staleMs: 30_000, retryMs: 60_000, now: () => clock });
    assert.equal(cache.shouldFetch('k'), true, 'Empty cache should fetch');

    cache.begin('k');
    assert.equal(cache.shouldFetch('k', { force: true }), false, 'In-flight key should not double-fetch');
    cache.recordFailure('k', 'offline');
    cache.end('k');

    const failedEntry = cache.get('k');
    assert.equal(failedEntry.loadedAt, 0, 'Failure must not stamp loadedAt');
    assert.equal(failedEntry.failedAt, 1000, 'Failure must stamp failedAt');
    assert.equal(cache.shouldFetch('k', { force: false }), false, 'Passive render respects retryMs backoff');
    assert.equal(cache.shouldFetch('k', { force: true }), true, 'Manual retry bypasses retryMs backoff');

    clock += 60_000;
    assert.equal(cache.shouldFetch('k', { force: false }), true, 'Passive render retries once retryMs elapses');

    cache.recordSuccess('k', { ok: true });
    const okEntry = cache.get('k');
    assert.equal(okEntry.loadedAt, clock, 'Success stamps loadedAt');
    assert.equal(okEntry.failedAt, 0, 'Success clears failedAt');
    assert.equal(cache.shouldFetch('k', { force: false }), false, 'Fresh success skips passive fetch');
    assert.equal(cache.shouldFetch('k', { force: true }), true, 'Manual force bypasses staleMs');
  });

  // Ensure household syncCode exists for cloud sync, passkey, and tablet tests
  const state = store.getState();
  if (!state.household) {
    state.household = { name: 'Test Family', syncCode: 'HERO-TEST', linkedDevices: 1, parents: [] };
  } else if (!state.household.syncCode) {
    state.household.syncCode = 'HERO-TEST';
  }

  // 1. Cloud sync rejection re-enables button, restores label, shows inline alert + Retry
  await test('Cloud sync rejection re-enables admin-sync-now-btn, restores label, and shows inline error + Retry', async () => {
    resetParentPortalAsyncStateForTest();
    setActiveAdminTab('kids');

    let calls = 0;
    firestoreSync.syncNow = async () => {
      calls++;
      if (calls === 1) {
        throw new Error('Firestore unreachable <err>');
      }
      return { verified: true, householdName: 'Test Family', code: 'HERO-TEST', kidCount: 2, deviceCount: 2 };
    };

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();
    const toggleBtn = document.getElementById('admin-household-devices-toggle');
    if (toggleBtn && toggleBtn.getAttribute('aria-expanded') !== 'true') {
      toggleBtn.click();
      mountHtml(renderParentPortalView());
      attachParentPortalListeners();
    }

    const syncBtn = document.getElementById('admin-sync-now-btn');
    assert.ok(syncBtn, 'admin-sync-now-btn must render');
    syncBtn.click();
    await flushMicrotasks();

    assert.equal(calls, 1, 'syncNow must be invoked once');
    assert.equal(syncBtn.disabled, false, 'admin-sync-now-btn must be re-enabled after rejection');
    assert.ok(syncBtn.innerHTML.includes('Sync Now'), 'admin-sync-now-btn label must be restored after rejection');

    const errorHtml = renderParentPortalView();
    assert.ok(errorHtml.includes('id="admin-sync-now-error"'), 'Inline sync error banner must render');
    assert.ok(errorHtml.includes('data-async-focus-fallback="#admin-sync-now-btn"'), 'Sync retry button must declare fallback target');
    assert.ok(errorHtml.includes('Firestore unreachable &lt;err&gt;'), 'Error message must be escaped and rendered');
    assert.ok(errorHtml.includes('id="admin-sync-now-retry-btn"'), 'Retry Sync button must render');

    // Click Retry Sync -> recovers
    mountHtml(errorHtml);
    attachParentPortalListeners();
    document.getElementById('admin-sync-now-retry-btn').click();
    await flushMicrotasks();

    assert.equal(calls, 2, 'Clicking Retry Sync must re-invoke syncNow');
    const recoveredHtml = renderParentPortalView();
    assert.ok(!recoveredHtml.includes('id="admin-sync-now-error"'), 'Sync error banner must clear on recovery');
    assert.ok(recoveredHtml.includes('id="admin-sync-now-status"'), 'Verified status banner must render on recovery');
  });

  // 2. Cloud sync offline result shows offline message instead of 'Local mode active.'
  await test('Cloud sync offline result displays offline message instead of Local mode active.', async () => {
    resetParentPortalAsyncStateForTest();
    setActiveAdminTab('kids');

    const offlineMsg = 'Saved on this device. Will sync automatically when back online.';
    firestoreSync.syncNow = async () => ({
      success: false,
      verified: false,
      mode: 'offline',
      message: offlineMsg
    });

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();
    const toggleBtn = document.getElementById('admin-household-devices-toggle');
    if (toggleBtn && toggleBtn.getAttribute('aria-expanded') !== 'true') {
      toggleBtn.click();
      mountHtml(renderParentPortalView());
      attachParentPortalListeners();
    }
    document.getElementById('admin-sync-now-btn').click();
    await flushMicrotasks();

    const html = renderParentPortalView();
    assert.ok(html.includes('id="admin-sync-now-error"'), 'Offline sync result must render inline alert');
    assert.ok(html.includes(offlineMsg), 'Offline message must be displayed');
    assert.ok(!html.includes('Local mode active.'), 'Must not fall back to Local mode active. when message is provided');
  });

  // 3. Report regeneration failure shows inline error banner + Retry while preserving existing report
  await test('Report regeneration rejection renders inline error banner with Retry and preserves loaded report', async () => {
    resetParentPortalAsyncStateForTest();
    setActiveAdminTab('reports');

    const existingReport = {
      ...aiDevelopmentalReportService.buildLocalWeeklyReport({
        state,
        hero: null,
        heroes: state.heroes || [],
        completionLogs: [],
        movementSessionHistory: [],
        pendingApprovals: [],
        petStats: {},
        weekOffset: 0
      }),
      overallRating: 'Stellar Week',
      consistencyScore: 92,
      isEmpty: false
    };
    setDevelopmentalReportForTest(existingReport);

    let reportCalls = 0;
    aiDevelopmentalReportService.getWeeklyReport = async () => {
      reportCalls++;
      if (reportCalls === 1) {
        throw new Error('AI report timeout');
      }
      return {
        ...existingReport,
        overallRating: 'Refreshed Champion Week',
        consistencyScore: 97
      };
    };

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();
    document.getElementById('report-regenerate-btn').click();
    await flushMicrotasks();

    assert.equal(reportCalls, 1, 'getWeeklyReport must be called once');
    const errorHtml = renderParentPortalView();
    assert.ok(errorHtml.includes('id="report-regenerate-error"'), 'Report error banner must render');
    assert.ok(errorHtml.includes('AI report timeout'), 'Report error message must render');
    assert.ok(errorHtml.includes('id="report-regenerate-retry-btn"'), 'Retry Analysis button must render');
    assert.ok(errorHtml.includes('Stellar Week'), 'Existing loaded report must remain visible');

    // Click Retry Analysis -> recovers with updated report
    mountHtml(errorHtml);
    attachParentPortalListeners();
    document.getElementById('report-regenerate-retry-btn').click();
    await flushMicrotasks();

    assert.equal(reportCalls, 2, 'Clicking Retry Analysis must invoke getWeeklyReport again');
    const recoveredHtml = renderParentPortalView();
    assert.ok(!recoveredHtml.includes('id="report-regenerate-error"'), 'Report error banner must clear on success');
    assert.ok(recoveredHtml.includes('Refreshed Champion Week'), 'Regenerated report must render on success');
  });

  // 4. Enrolled passkeys failure skips enrolledPasskeysLoadedForCode, shows error banner + Retry
  await test('Passkey listPasskeys rejection skips loaded-code cache, renders error banner instead of empty state, and retries on click', async () => {
    resetParentPortalAsyncStateForTest();
    setActiveAdminTab('security');

    walletService.isLegacyLedger = () => false;
    // Enable passkey support in mock env
    globalThis.window.PublicKeyCredential = function PublicKeyCredential() {};
    globalThis.window.isSecureContext = true;
    globalThis.navigator.credentials = { get: async () => null, create: async () => null };

    let passkeyCalls = 0;
    ledgerClient.run = async (action) => {
      if (action === 'listPasskeys') {
        passkeyCalls++;
        if (passkeyCalls === 1) {
          throw new Error('Passkey service offline');
        }
        return {
          passkeys: [{ id: 'pk-1', label: 'Mom iPhone', rpId: 'localhost', createdAt: Date.now() }]
        };
      }
      return { ok: true };
    };

    mountHtml(renderParentPortalView());
    attachParentPortalListeners();
    await flushMicrotasks();

    assert.equal(passkeyCalls, 1, 'Initial Settings render must attempt listPasskeys once');
    const stateAfterFail = getEnrolledPasskeysStateForTest();
    assert.equal(stateAfterFail.enrolledPasskeysLoadedForCode, null, 'enrolledPasskeysLoadedForCode must NOT be cached on failure');
    assert.ok(stateAfterFail.enrolledPasskeysError.includes('Passkey service offline'), 'Passkey error must be stored');

    const errorHtml = renderParentPortalView();
    assert.ok(errorHtml.includes('id="enrolled-passkeys-error"'), 'Passkey error banner must render');
    assert.ok(errorHtml.includes('id="retry-enrolled-passkeys-btn"'), 'Passkey Retry button must render');
    assert.ok(!errorHtml.includes('No passkeys enrolled yet'), 'Must not show misleading empty state on fetch error');

    // Passive re-render must respect backoff and not loop listPasskeys
    mountHtml(errorHtml);
    attachParentPortalListeners();
    await flushMicrotasks();
    assert.equal(passkeyCalls, 1, 'Passive re-render must not immediately hammer failing listPasskeys');

    // Clicking Retry immediately calls listPasskeys and recovers
    document.getElementById('retry-enrolled-passkeys-btn').click();
    await flushMicrotasks();

    assert.equal(passkeyCalls, 2, 'Clicking Retry must immediately invoke listPasskeys');
    const stateAfterRetry = getEnrolledPasskeysStateForTest();
    assert.equal(stateAfterRetry.enrolledPasskeysLoadedForCode, 'HERO-TEST', 'Success must cache enrolledPasskeysLoadedForCode');
    assert.equal(stateAfterRetry.enrolledPasskeysError, '', 'Error must clear on recovery');

    const recoveredHtml = renderParentPortalView();
    assert.ok(!recoveredHtml.includes('id="enrolled-passkeys-error"'), 'Passkey error banner must clear on recovery');
    assert.ok(recoveredHtml.includes('Mom iPhone'), 'Loaded passkey must render after retry');
  });

  // 5. Tablet Internet Card: failed status load, immediate manual retry, run() error surfacing, two-step remove-all
  await test('TabletInternetCard renders error banner with immediate retry, surfaces Unknown tablet error, and confirms remove-all', async () => {
    _resetTabletInternetCard(null);

    const requests = [];
    let statusCalls = 0;
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (body.action === 'status') {
        statusCalls++;
        if (statusCalls === 1) {
          return {
            ok: false,
            status: 503,
            headers: { get: () => 'application/json' },
            json: async () => ({ configured: false, error: 'Home hub unreachable' })
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            configured: true,
            now: Date.now(),
            settings: { youtube: 'strict', safeSearch: true, alerts: true },
            tablets: [{ id: 'tab-1', name: 'Kids iPad', heroId: 'h1', client: '192.168.1.20', online: true, onAt: '07:00', offAt: '' }],
            devices: []
          })
        };
      }
      if (body.action === 'off') {
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'application/json' },
          json: async () => ({ error: 'Unknown tablet' })
        };
      }
      if (body.action === 'remove-all') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ configured: true, tablets: [], settings: { youtube: 'strict', safeSearch: true, alerts: true } })
        };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
    };

    // Initial load fails
    mountHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    await settleAsync();

    assert.equal(statusCalls, 1, 'Initial status fetch must run once');
    assert.equal(_getTabletInternetViewForTest().loadedAt, 0, 'Failed load() must NOT stamp view.loadedAt');

    const failHtml = renderTabletInternetCard();
    assert.ok(failHtml.includes('id="netguard-status-error"'), 'Shared error banner must render on configured:false');
    assert.ok(failHtml.includes('Home hub unreachable'), 'Error message must render');
    assert.ok(failHtml.includes('id="netguard-retry-btn"'), 'Retry button must render');

    // Passive re-bind respects 30s backoff
    mountHtml(failHtml);
    bindTabletInternetCard();
    await settleAsync(20);
    assert.equal(statusCalls, 1, 'Passive re-render must respect 30s backoff');

    // Clicking Retry immediately re-fetches without waiting 30s
    document.getElementById('netguard-retry-btn').click();
    await settleAsync();
    assert.equal(statusCalls, 2, 'Clicking Retry must immediately bypass 30s backoff');
    assert.ok(_getTabletInternetViewForTest().loadedAt > 0, 'Successful load must stamp view.loadedAt');

    // Action returning { error: 'Unknown tablet' } surfaces error inline
    mountHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    const offBtn = document.querySelector('[data-netguard-action="off"]');
    assert.ok(offBtn, 'Turn off button must render');
    offBtn.click();
    await settleAsync();

    const actionErrHtml = renderTabletInternetCard();
    assert.ok(actionErrHtml.includes('Unknown tablet'), 'Action error without configured/tablets must display inline');
    assert.ok(actionErrHtml.includes('id="netguard-action-message"'), 'Action error element must render');
    assert.ok(actionErrHtml.includes('role="alert"'), 'Action error must use role="alert"');

    // Clicking remove-all once shows confirmation step instead of invoking remove-all
    mountHtml(actionErrHtml);
    bindTabletInternetCard();
    document.getElementById('netguard-remove-all-btn').click();
    await flushMicrotasks();
    assert.equal(requests.filter((r) => r.action === 'remove-all').length, 0, 'First click on remove-all must NOT invoke remove-all');

    const confirmHtml = renderTabletInternetCard();
    assert.ok(confirmHtml.includes('id="netguard-remove-all-confirm-panel"'), 'Inline confirmation panel must render');
    assert.ok(confirmHtml.includes('id="netguard-remove-all-confirm-btn"'), 'Confirm button must render');
    assert.ok(confirmHtml.includes('id="netguard-remove-all-cancel-btn"'), 'Cancel button must render');

    // Cancel closes confirmation without calling remove-all
    mountHtml(confirmHtml);
    bindTabletInternetCard();
    document.getElementById('netguard-remove-all-cancel-btn').click();
    await flushMicrotasks();
    assert.equal(requests.filter((r) => r.action === 'remove-all').length, 0, 'Cancel must not invoke remove-all');
    assert.ok(!renderTabletInternetCard().includes('id="netguard-remove-all-confirm-panel"'), 'Cancel must hide confirmation panel');

    // Re-open confirmation and confirm -> invokes remove-all
    mountHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    document.getElementById('netguard-remove-all-btn').click();
    mountHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    document.getElementById('netguard-remove-all-confirm-btn').click();
    await settleAsync();
    assert.equal(requests.filter((r) => r.action === 'remove-all').length, 1, 'Confirming must invoke remove-all once');
  });

  // 6. Meal Planner: failed school menu shows Retry button that bypasses 5-minute RETRY_MS
  await test('MealPlannerPanel renders Retry button when loadSchoolMenu returns null and bypasses 5-minute RETRY_MS on click', async () => {
    _resetMealPlannerCacheForTest();
    store.updateMealSettings({ showSchoolMenu: true });

    let fetchCalls = 0;
    let succeed = false;
    globalThis.fetch = async (url) => {
      fetchCalls++;
      if (!succeed) {
        throw new Error('School menu network failure');
      }
      let parsedUrl;
      try {
        parsedUrl = new URL(String(url), 'http://localhost');
      } catch {
        return { ok: false, status: 503 };
      }
      if (parsedUrl.protocol === 'https:' && parsedUrl.hostname === 'api.mealviewer.com') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            physicalLocation: { name: 'Canterbury Street Magnet' },
            menuSchedules: []
          })
        };
      }
      return { ok: false, status: 503 };
    };

    mountHtml(renderMealPlannerTab());
    bindMealPlannerTab();
    await flushMicrotasks(12);

    const callsAfterFirstFail = fetchCalls;
    assert.ok(callsAfterFirstFail >= 1, 'Initial render must attempt to fetch school menu');

    const failHtml = renderMealPlannerTab();
    assert.ok(failHtml.includes('id="meal-school-error"'), 'School menu error banner must render');
    assert.ok(!failHtml.includes('id="meal-school-error" class="') || !failHtml.includes('role="alert"'), 'School menu error banner must not duplicate role="alert"');
    assert.ok(failHtml.includes('id="meal-school-retry-btn"'), 'Manual Retry School Menu button must render');

    // Passive re-bind respects 5-minute RETRY_MS
    mountHtml(failHtml);
    bindMealPlannerTab();
    await flushMicrotasks(8);
    assert.equal(fetchCalls, callsAfterFirstFail, 'Passive re-render must respect 5-minute RETRY_MS backoff');

    // Click Retry -> immediately bypasses RETRY_MS and succeeds
    succeed = true;
    document.getElementById('meal-school-retry-btn').click();
    await flushMicrotasks(12);

    assert.ok(fetchCalls > callsAfterFirstFail, 'Clicking Retry must immediately bypass 5-minute RETRY_MS and fetch again');
    const recoveredHtml = renderMealPlannerTab();
    assert.ok(!recoveredHtml.includes('id="meal-school-error"'), 'Error banner must clear after successful retry');
    assert.ok(recoveredHtml.includes('School menu from Canterbury Street Magnet.'), 'Recovered school menu status must render');
  });
}

try {
  await run();
} finally {
  firestoreSync.syncNow = origSyncNow;
  aiDevelopmentalReportService.getWeeklyReport = origGetWeeklyReport;
  ledgerClient.run = origLedgerRun;
  walletService.isLegacyLedger = origIsLegacyLedger;
  globalThis.fetch = origFetch;
  resetParentPortalAsyncStateForTest();
  _resetTabletInternetCard(null);
  _resetMealPlannerCacheForTest();
}

console.log(`\n📊 Parent Portal Async Error & Retry Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
process.exit(0);
