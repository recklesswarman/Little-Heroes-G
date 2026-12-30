/**
 * Verification Suite: Unified Async Retry Controls (aria-disabled, focus handoff, and live status)
 *
 * Covers:
 *  1. asyncControlA11y helpers (renderAsyncControlAttrs, setControlBusy, isControlBusy, focusRecoveryTarget)
 *  2. modalDialogA11y focus preservation on [data-async-focus-key] and fallback handoff on unmount
 *  3. All five renderAsyncErrorBanner flows (Meal Planner, Settings Passkeys, Tablet Internet,
 *     Weekly AI Report, Cloud Sync) + #report-regenerate-btn + #admin-sync-now-btn
 *  4. Reward rate inputs (.task-tokens-input / .task-points-input) busy state, isControlBusy guard,
 *     setFieldError (aria-invalid + aria-describedby), and announceStatus without inline role="alert"
 *  5. ParentAnalyticsCharts (.analytics-retry-charts-btn) busy state, focus handoff to headings
 *     with tabindex="-1", and announceStatus
 *  6. TopHeader (#shell-sync-retry-btn) busy state, plain <p> #shell-sync-retry-notice, focus
 *     preservation / restoration to #header-sync-status-pill, and announceStatus
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  renderAsyncControlAttrs,
  setControlBusy,
  isControlBusy,
  focusRecoveryTarget
} from '../src/utils/asyncControlA11y.js';
import { renderAsyncErrorBanner } from '../src/utils/parentPortalAsyncHelpers.js';
import {
  captureFocusBeforeRender,
  syncModalDialogA11y,
  resetModalDialogA11yForTests
} from '../src/utils/modalDialogA11y.js';
import {
  initLiveRegions,
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID
} from '../src/utils/liveAnnouncer.js';
import { store } from '../src/state/store.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  resetParentPortalAsyncStateForTest
} from '../src/views/ParentPortalView.js';
import {
  renderMealPlannerTab,
  bindMealPlannerTab,
  _resetMealPlannerCacheForTest
} from '../src/views/MealPlannerPanel.js';
import {
  renderTabletInternetCard,
  bindTabletInternetCard,
  _resetTabletInternetCard
} from '../src/views/TabletInternetCard.js';
import {
  renderAnalyticsChartsSection,
  initAnalyticsCharts,
  setEchartsLoaderForTest
} from '../src/components/ParentAnalyticsCharts.js';
import {
  renderTopHeader,
  attachTopHeaderListeners,
  setSyncStatusPopoverOpen,
  closeSyncStatusPopover,
  renderParentTopHeader,
  attachParentTopHeaderListeners
} from '../src/components/TopHeader.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { aiDevelopmentalReportService } from '../src/services/aiDevelopmentalReportService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { setRewardRuleReaderForTest } from '../src/services/rewardRules.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}`);
    console.error('    ', err?.stack || err);
  }
}

async function flushAsync(turns = 8) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 25));
}

function enhanceMockElement(el) {
  if (!el || typeof el !== 'object') return;
  if (el.nodeType === undefined) el.nodeType = 1;
  if (typeof el.hasAttribute !== 'function') {
    el.hasAttribute = (name) => el.getAttribute?.(name) !== null && el.getAttribute?.(name) !== undefined && el.getAttribute?.(name) !== false;
  }
  if (typeof el.contains !== 'function') {
    el.contains = (target) => {
      if (!target) return false;
      if (target === el) return true;
      let cur = target.parentElement;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    };
  }
  if (!el._a11yFocusPatched) {
    el._a11yFocusPatched = true;
    el.focus = () => {
      if (!el.disabled) {
        document.activeElement = el;
      }
    };
    const origClick = el.click;
    if (typeof origClick === 'function') {
      el.click = () => {
        if (el.disabled) return;
        el.dispatchEvent({ type: 'click', target: el, currentTarget: el, stopPropagation: () => {} });
      };
    }
    const origQs = el.querySelector;
    if (typeof origQs === 'function') {
      el.querySelector = (sel) => {
        if (typeof sel === 'string' && sel.includes(' ')) {
          const parts = sel.trim().split(/\s+/);
          if (parts.length === 2 && parts[0].startsWith('#')) {
            const container = document.getElementById(parts[0].slice(1));
            if (container) {
              const wantTag = parts[1].toLowerCase();
              const candidates = document.querySelectorAll(wantTag);
              for (const c of candidates) {
                if (container.contains?.(c) || c.parentElement === container) return c;
              }
              if (candidates.length > 0) return candidates[0];
            }
          }
        }
        return origQs.call(el, sel);
      };
    }
  }
}

function enhanceMockTree(root) {
  enhanceMockElement(root);
  for (const ch of root?.children || []) {
    enhanceMockTree(ch);
  }
  for (const tag of ['button', 'input', 'h2', 'h3', 'h4', 'p', 'div', 'section', 'main', 'a', 'span', 'details']) {
    for (const el of document.querySelectorAll(tag)) {
      enhanceMockElement(el);
    }
  }
}

if (typeof document.contains !== 'function') {
  document.contains = (target) => {
    if (!target) return false;
    if (target === document || target === document.body) return true;
    let cur = target.parentElement;
    while (cur) {
      if (cur === document.body) return true;
      cur = cur.parentElement;
    }
    return false;
  };
}
const origDocQs = document.querySelector;
document.querySelector = (sel) => {
  if (typeof sel === 'string' && sel.includes(' ')) {
    const parts = sel.trim().split(/\s+/);
    if (parts.length === 2 && parts[0].startsWith('#')) {
      const container = document.getElementById(parts[0].slice(1));
      if (container) {
        const wantTag = parts[1].toUpperCase();
        const walk = (node) => {
          for (const ch of node.children || []) {
            if (ch.tagName === wantTag) return ch;
            const nested = walk(ch);
            if (nested) return nested;
          }
          return null;
        };
        const direct = walk(container);
        if (direct) return direct;
      }
    }
  }
  return origDocQs.call(document, sel);
};

function mountAppHtml(html) {
  let app = document.getElementById('app');
  if (!app) {
    app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
  }
  app.innerHTML = html;
  enhanceMockTree(document.body);
  return app;
}

function ensureLiveRegions() {
  initLiveRegions();
  const polite = document.getElementById(LIVE_REGION_POLITE_ID);
  const assertive = document.getElementById(LIVE_REGION_ASSERTIVE_ID);
  if (polite) polite.textContent = '';
  if (assertive) assertive.textContent = '';
  return { polite, assertive };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Save originals for clean teardown
const origSyncNow = firestoreSync.syncNow;
const origGetWeeklyReport = aiDevelopmentalReportService.getWeeklyReport;
const origLedgerRun = ledgerClient.run;
const origIsLegacyLedger = walletService.isLegacyLedger;
const origFetch = globalThis.fetch;
const origStoreSyncService = store.syncService;

console.log('🧪 Running Unified Async Retry Controls A11y Verification Suite...\n');

// 1. asyncControlA11y unit tests
await test('asyncControlA11y renders aria-disabled/aria-busy/readonly without native disabled and guards busy state', () => {
  const btnAttrs = renderAsyncControlAttrs({
    busy: true,
    focusKey: 'my-retry',
    focusFallback: '#fallback-heading'
  });
  assert.ok(btnAttrs.includes('aria-disabled="true"'));
  assert.ok(btnAttrs.includes('aria-busy="true"'));
  assert.ok(btnAttrs.includes('data-async-focus-key="my-retry"'));
  assert.ok(btnAttrs.includes('data-async-focus-fallback="#fallback-heading"'));
  assert.ok(!btnAttrs.includes(' disabled'), 'Must never emit native disabled');
  assert.ok(!btnAttrs.includes('readonly'), 'Non-input must not emit readonly');

  const inputAttrs = renderAsyncControlAttrs({
    busy: true,
    isInput: true,
    focusKey: 'rate-input'
  });
  assert.ok(inputAttrs.includes('aria-disabled="true"'));
  assert.ok(inputAttrs.includes('aria-busy="true"'));
  assert.ok(inputAttrs.includes('readonly'), 'Busy input must emit readonly');

  const app = mountAppHtml('<input id="test-input" type="number" /><h3 id="test-heading">Heading</h3>');
  const inputEl = app.querySelector('#test-input');
  assert.equal(isControlBusy(inputEl), false);

  setControlBusy(inputEl, true);
  assert.equal(isControlBusy(inputEl), true);
  assert.equal(inputEl.getAttribute('aria-disabled'), 'true');
  assert.equal(inputEl.getAttribute('aria-busy'), 'true');
  assert.equal(inputEl.readOnly, true);
  assert.ok(!inputEl.disabled, 'setControlBusy must not set native disabled');

  setControlBusy(inputEl, false);
  assert.equal(isControlBusy(inputEl), false);
  assert.equal(inputEl.getAttribute('aria-disabled'), null);
  assert.equal(inputEl.getAttribute('aria-busy'), null);
  assert.equal(inputEl.readOnly, false);

  const focused = focusRecoveryTarget('#missing-target, #test-heading', { root: app });
  assert.equal(focused?.id, 'test-heading');
  assert.equal(focused.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, focused);
});

function simulateInnerHtmlReplace(app, html) {
  const prevActive = document.activeElement;
  const wasInsideApp = Boolean(prevActive && prevActive !== document.body && app.contains?.(prevActive));
  app.innerHTML = html;
  if (wasInsideApp) {
    prevActive.parentElement = null;
    document.activeElement = document.body;
  }
  enhanceMockTree(app);
}

// 2. modalDialogA11y focus preservation and fallback handoff
await test('modalDialogA11y preserves focus on [data-async-focus-key] while busy and moves to fallback on unmount', () => {
  resetModalDialogA11yForTests();
  const app = mountAppHtml(`
    <section>
      <h3 id="panel-heading">Panel Heading</h3>
      ${renderAsyncErrorBanner({
        id: 'panel-err',
        title: 'Load failed',
        retryButtonId: 'panel-retry-btn',
        retryLabel: 'Retry',
        retryDisabled: false,
        retryFocusKey: 'panel-retry-btn',
        retryFocusFallback: '#panel-heading'
      })}
    </section>
  `);

  const retryBtn = document.getElementById('panel-retry-btn');
  retryBtn.focus();
  assert.equal(document.activeElement, retryBtn);

  // Re-render in busy state: focus must stay on #panel-retry-btn
  const beforeBusy = captureFocusBeforeRender(app);
  simulateInnerHtmlReplace(app, `
    <section>
      <h3 id="panel-heading">Panel Heading</h3>
      ${renderAsyncErrorBanner({
        id: 'panel-err',
        title: 'Load failed',
        retryButtonId: 'panel-retry-btn',
        retryLabel: 'Retrying...',
        retryDisabled: true,
        retryFocusKey: 'panel-retry-btn',
        retryFocusFallback: '#panel-heading'
      })}
    </section>
  `);
  syncModalDialogA11y({ appRoot: app, beforeRenderFocus: beforeBusy });

  const busyBtn = document.getElementById('panel-retry-btn');
  assert.equal(busyBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(busyBtn.getAttribute('aria-busy'), 'true');
  assert.equal(document.activeElement, busyBtn, 'Focus must stay on busy retry button across re-render');

  // Re-render on recovery (banner removed): focus must move to #panel-heading with tabindex="-1"
  const beforeRecover = captureFocusBeforeRender(app);
  simulateInnerHtmlReplace(app, `<section><h3 id="panel-heading">Panel Heading</h3><p>Recovered!</p></section>`);
  syncModalDialogA11y({ appRoot: app, beforeRenderFocus: beforeRecover });

  const heading = document.getElementById('panel-heading');
  assert.equal(heading.getAttribute('tabindex'), '-1', 'Non-interactive fallback must receive tabindex="-1"');
  assert.equal(document.activeElement, heading, 'Focus must hand off to fallback target when retry banner unmounts');
});

// Ensure household syncCode exists for Parent Portal flows
const state = store.getState();
if (!state.household) {
  state.household = { name: 'Test Family', syncCode: 'HERO-TEST', linkedDevices: 1, parents: [] };
} else if (!state.household.syncCode) {
  state.household.syncCode = 'HERO-TEST';
}

// Helper to simulate renderApp() cycle with modalDialogA11y focus preservation
function rerenderWithFocusPreservation(app, renderFn, attachFn) {
  const before = captureFocusBeforeRender(app);
  simulateInnerHtmlReplace(app, renderFn());
  attachFn?.();
  syncModalDialogA11y({ appRoot: app, beforeRenderFocus: before });
}

// 3. Flow 1: Meal Planner (#meal-school-retry-btn)
await test('MealPlannerPanel retry keeps focus while busy, blocks duplicate click, hands off to #meal-school-status, and announces status', async () => {
  _resetMealPlannerCacheForTest();
  store.updateMealSettings({ showSchoolMenu: true });
  const { polite, assertive } = ensureLiveRegions();

  let fetchCalls = 0;
  let succeed = false;
  let deferred = null;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (!succeed) {
      throw new Error('Menu offline');
    }
    if (deferred) {
      await deferred.promise;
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

  const app = mountAppHtml(renderMealPlannerTab());
  bindMealPlannerTab();
  await flushAsync(12);

  assert.ok(assertive.textContent.includes('school menu'), `Failure must announce assertively (got "${assertive.textContent}")`);

  rerenderWithFocusPreservation(app, renderMealPlannerTab, bindMealPlannerTab);
  const retryBtn = document.getElementById('meal-school-retry-btn');
  assert.ok(retryBtn, '#meal-school-retry-btn must exist');
  assert.equal(retryBtn.getAttribute('data-async-focus-key'), 'meal-school-retry-btn');
  assert.equal(retryBtn.getAttribute('data-async-focus-fallback'), '#meal-school-status, #meal-planner-tab h2');
  retryBtn.focus();

  succeed = true;
  deferred = createDeferred();
  const callsBeforeRetry = fetchCalls;
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Retrying school menu'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, renderMealPlannerTab, bindMealPlannerTab);
  const busyBtn = document.getElementById('meal-school-retry-btn');
  assert.equal(busyBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(busyBtn.getAttribute('aria-busy'), 'true');
  assert.equal(document.activeElement, busyBtn, 'Focus must stay on #meal-school-retry-btn while loading');

  // Duplicate click while busy must be ignored
  const callsDuringBusy = fetchCalls;
  busyBtn.click();
  assert.equal(fetchCalls, callsDuringBusy, 'isControlBusy must block duplicate retry click');

  deferred.resolve();
  await flushAsync(12);

  rerenderWithFocusPreservation(app, renderMealPlannerTab, bindMealPlannerTab);
  assert.ok(fetchCalls > callsBeforeRetry, 'Retry must fetch school menu');
  assert.equal(document.getElementById('meal-school-retry-btn'), null, 'Error banner must unmount on recovery');
  assert.equal(document.activeElement?.id, 'meal-school-status', 'Focus must move to #meal-school-status on recovery');
  assert.ok(polite.textContent.includes('School menu loaded'), 'Recovery must announce politely');
});

// 4. Flow 2: Settings Passkeys (#retry-enrolled-passkeys-btn)
await test('Settings passkey retry preserves focus while busy, hands off to #enrolled-passkeys-list, and announces status', async () => {
  resetParentPortalAsyncStateForTest();
  setActiveAdminTab('security');
  const { polite, assertive } = ensureLiveRegions();

  walletService.isLegacyLedger = () => false;
  globalThis.window.PublicKeyCredential = function PublicKeyCredential() {};
  globalThis.window.isSecureContext = true;
  globalThis.navigator.credentials = { get: async () => null, create: async () => null };

  let calls = 0;
  let deferred = null;
  ledgerClient.run = async (action) => {
    if (action === 'listPasskeys') {
      calls++;
      if (calls === 1) throw new Error('Passkeys unavailable');
      if (deferred) await deferred.promise;
      return { passkeys: [{ id: 'pk-1', label: 'Mom iPhone', rpId: 'localhost', createdAt: Date.now() }] };
    }
    return { ok: true };
  };

  const app = mountAppHtml(renderParentPortalView());
  attachParentPortalListeners();
  await flushAsync(8);

  assert.ok(assertive.textContent.includes('Passkeys unavailable'), 'Initial passkey error must announce assertively');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const retryBtn = document.getElementById('retry-enrolled-passkeys-btn');
  assert.ok(retryBtn);
  retryBtn.focus();

  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Retrying enrolled passkeys'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const busyBtn = document.getElementById('retry-enrolled-passkeys-btn');
  assert.equal(busyBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(busyBtn.getAttribute('aria-busy'), 'true');
  assert.equal(document.activeElement, busyBtn, 'Focus must stay on #retry-enrolled-passkeys-btn while loading');

  busyBtn.click();
  assert.equal(calls, 2, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(8);

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  assert.equal(document.getElementById('retry-enrolled-passkeys-btn'), null);
  assert.equal(document.activeElement?.id, 'enrolled-passkeys-list', 'Focus must move to #enrolled-passkeys-list on recovery');
  assert.ok(polite.textContent.includes('Loaded 1 enrolled passkey'), 'Recovery must announce politely');
});

// 5. Flow 3: Tablet Internet Card (#netguard-retry-btn)
await test('TabletInternetCard retry preserves focus while busy, hands off to card h3, and announces status', async () => {
  _resetTabletInternetCard(null);
  const { polite, assertive } = ensureLiveRegions();

  let statusCalls = 0;
  let deferred = null;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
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
      if (deferred) await deferred.promise;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          configured: true,
          now: Date.now(),
          settings: { youtube: 'strict', safeSearch: true, alerts: true },
          tablets: [],
          devices: []
        })
      };
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
  };

  const app = mountAppHtml(renderTabletInternetCard());
  bindTabletInternetCard();
  await flushAsync(10);

  assert.ok(assertive.textContent.includes('Could not reach your home hub'), 'Failure must announce assertively');

  rerenderWithFocusPreservation(app, renderTabletInternetCard, bindTabletInternetCard);
  const retryBtn = document.getElementById('netguard-retry-btn');
  assert.ok(retryBtn);
  retryBtn.focus();

  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Checking your Family Internet Filter'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, renderTabletInternetCard, bindTabletInternetCard);
  const busyBtn = document.getElementById('netguard-retry-btn');
  assert.equal(busyBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(document.activeElement, busyBtn, 'Focus must stay on #netguard-retry-btn while loading');

  busyBtn.click();
  assert.equal(statusCalls, 2, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(10);

  rerenderWithFocusPreservation(app, renderTabletInternetCard, bindTabletInternetCard);
  assert.equal(document.getElementById('netguard-retry-btn'), null);
  assert.equal(document.activeElement?.tagName, 'H3', 'Focus must hand off to #tablet-internet-card h3 on recovery');
  assert.ok(polite.textContent.includes('Family Internet Filter connected'), 'Recovery must announce politely');
});

// 6. Flow 4: Weekly AI Report (#report-regenerate-btn & #report-regenerate-retry-btn)
await test('Weekly AI Report regenerate & retry keep focus while busy, hand off to #report-regenerate-btn, and announce status', async () => {
  resetParentPortalAsyncStateForTest();
  setActiveAdminTab('reports');
  const { polite, assertive } = ensureLiveRegions();

  let calls = 0;
  let deferred = null;
  aiDevelopmentalReportService.getWeeklyReport = async () => {
    calls++;
    if (calls === 1) throw new Error('Report service timed out');
    if (deferred) await deferred.promise;
    return aiDevelopmentalReportService.buildLocalWeeklyReport({
      state,
      hero: null,
      heroes: state.heroes || [],
      completionLogs: [],
      movementSessionHistory: [],
      pendingApprovals: [],
      petStats: {},
      weekOffset: 0
    });
  };

  const app = mountAppHtml(renderParentPortalView());
  attachParentPortalListeners();
  const regenBtn = document.getElementById('report-regenerate-btn');
  assert.ok(regenBtn);
  regenBtn.click();
  await flushAsync(8);

  assert.ok(assertive.textContent.includes('Report service timed out'), 'Report failure must announce assertively');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const retryBtn = document.getElementById('report-regenerate-retry-btn');
  assert.ok(retryBtn);
  retryBtn.focus();

  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Regenerating weekly report'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const busyRetryBtn = document.getElementById('report-regenerate-retry-btn');
  const busyRegenBtn = document.getElementById('report-regenerate-btn');
  assert.equal(busyRetryBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(busyRegenBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(document.activeElement, busyRetryBtn, 'Focus must stay on #report-regenerate-retry-btn while loading');

  busyRetryBtn.click();
  assert.equal(calls, 2, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(8);

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  assert.equal(document.getElementById('report-regenerate-retry-btn'), null);
  assert.equal(document.activeElement?.id, 'report-regenerate-btn', 'Focus must hand off to #report-regenerate-btn on recovery');
  assert.ok(polite.textContent.includes('Weekly report updated'), 'Recovery must announce politely');
});

// 7. Flow 5: Cloud Sync (#admin-sync-now-btn & #admin-sync-now-retry-btn)
await test('Cloud Sync retry keeps focus while busy, hands off to #admin-sync-now-btn, omits duplicate role="status", and announces status', async () => {
  resetParentPortalAsyncStateForTest();
  setActiveAdminTab('kids');
  const { polite, assertive } = ensureLiveRegions();

  let calls = 0;
  let deferred = null;
  firestoreSync.syncNow = async () => {
    calls++;
    if (calls === 1) throw new Error('Sync temporarily offline');
    if (deferred) await deferred.promise;
    return { verified: true, householdName: 'Test Family', code: 'HERO-TEST', kidCount: 2, deviceCount: 2 };
  };

  const app = mountAppHtml(renderParentPortalView());
  attachParentPortalListeners();
  const toggleBtn = document.getElementById('admin-household-devices-toggle');
  if (toggleBtn && toggleBtn.getAttribute('aria-expanded') !== 'true') {
    toggleBtn.click();
    rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  }

  document.getElementById('admin-sync-now-btn').click();
  await flushAsync(8);
  assert.ok(assertive.textContent.includes('Sync temporarily offline'), 'Sync failure must announce assertively');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const retryBtn = document.getElementById('admin-sync-now-retry-btn');
  assert.ok(retryBtn);
  retryBtn.focus();

  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Verifying cloud sync'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  const busyRetryBtn = document.getElementById('admin-sync-now-retry-btn');
  assert.equal(busyRetryBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(document.activeElement, busyRetryBtn, 'Focus must stay on #admin-sync-now-retry-btn while verifying');

  busyRetryBtn.click();
  assert.equal(calls, 2, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(8);

  rerenderWithFocusPreservation(app, renderParentPortalView, attachParentPortalListeners);
  assert.equal(document.getElementById('admin-sync-now-retry-btn'), null);
  assert.equal(document.activeElement?.id, 'admin-sync-now-btn', 'Focus must hand off to #admin-sync-now-btn on recovery');
  const statusEl = document.getElementById('admin-sync-now-status');
  assert.ok(statusEl, 'Verified status banner must render');
  assert.equal(statusEl.getAttribute('role'), null, 'Verified status banner must not duplicate role="status"');
  assert.ok(polite.textContent.includes('Cloud sync verified'), 'Recovery must announce politely');
});

// 8. Flow 6: Reward rate inputs (.task-tokens-input & .task-points-input)
await test('Reward rate inputs keep focus with aria-disabled/aria-busy/readonly while saving and bind setFieldError + announceStatus on rollback', async () => {
  resetParentPortalAsyncStateForTest();
  setActiveAdminTab('tasks');
  const { polite, assertive } = ensureLiveRegions();

  const firstHabit = (store.getState().habitIslands || [])[0];
  assert.ok(firstHabit);
  const originalCoins = Number(firstHabit.coins) || 0;

  walletService.isLegacyLedger = () => false;
  setRewardRuleReaderForTest(async () => new Map());
  let calls = 0;
  let deferred = createDeferred();
  ledgerClient.run = async (action) => {
    if (action === 'upsertRewardRules') {
      calls++;
      await deferred.promise;
      throw new Error('ledger unavailable');
    }
    return { ok: true };
  };

  const app = mountAppHtml(renderParentPortalView());
  attachParentPortalListeners();

  const tokensInput = Array.from(document.querySelectorAll('.task-tokens-input'))
    .find((el) => el.getAttribute('data-task-id') === firstHabit.id);
  assert.ok(tokensInput);
  tokensInput.focus();

  tokensInput.value = String(originalCoins + 10);
  tokensInput.dispatchEvent({ type: 'change', target: tokensInput });
  await flushAsync(4);

  assert.equal(tokensInput.getAttribute('aria-disabled'), 'true');
  assert.equal(tokensInput.getAttribute('aria-busy'), 'true');
  assert.equal(tokensInput.readOnly, true);
  assert.ok(!tokensInput.disabled, 'Reward input must not use native disabled');
  assert.equal(document.activeElement, tokensInput, 'Focus must stay on reward input while saving');
  assert.ok(polite.textContent.includes('Saving reward rate'), 'Saving must announce politely');

  // Duplicate change while busy must be ignored
  tokensInput.value = String(originalCoins + 20);
  tokensInput.dispatchEvent({ type: 'change', target: tokensInput });
  assert.equal(calls, 1, 'isControlBusy must ignore duplicate change events while saving');

  deferred.resolve();
  await flushAsync(8);

  const feedbackEl = Array.from(document.querySelectorAll('.task-rate-feedback'))
    .find((el) => el.getAttribute('data-task-rate-feedback') === firstHabit.id);
  assert.ok(feedbackEl?.id, 'Feedback element must have a deterministic id');
  assert.equal(feedbackEl.getAttribute('role'), null, 'Feedback element must not duplicate role="alert"');
  assert.equal(tokensInput.getAttribute('aria-invalid'), 'true', 'Rollback must set aria-invalid="true"');
  assert.ok(
    (tokensInput.getAttribute('aria-describedby') || '').split(/\s+/).includes(feedbackEl.id),
    'Rollback must link aria-describedby to feedbackEl.id'
  );
  assert.equal(tokensInput.getAttribute('aria-disabled'), null);
  assert.equal(tokensInput.getAttribute('aria-busy'), null);
  assert.equal(tokensInput.readOnly, false);
  assert.equal(document.activeElement, tokensInput, 'Focus must remain on reward input after rollback');
  assert.ok(assertive.textContent.includes('Restored the previous value'), 'Rollback must announce assertively');
});

// 9. Flow 7: Analytics Charts (.analytics-retry-charts-btn)
await test('ParentAnalyticsCharts retry keeps focus with aria-disabled/aria-busy, hands off to chart heading, and announces status', async () => {
  const { polite, assertive } = ensureLiveRegions();

  let loadCalls = 0;
  let deferred = null;
  setEchartsLoaderForTest(async () => {
    loadCalls++;
    if (loadCalls === 1) throw new Error('echarts chunk failed');
    if (deferred) await deferred.promise;
    return {
      init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
    };
  });

  mountAppHtml(renderAnalyticsChartsSection('all', '7d'));
  await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
  await flushAsync(6);

  assert.ok(assertive.textContent.includes('Charts could not load right now'), 'Chart error must announce assertively');

  const routineEl = document.getElementById('chart-routine-consistency');
  enhanceMockTree(routineEl);
  assert.ok(!routineEl.innerHTML.includes('role="alert"'), 'Chart error panel must not duplicate role="alert"');
  const retryBtn = routineEl.querySelector('.analytics-retry-charts-btn');
  assert.ok(retryBtn);
  retryBtn.focus();

  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);

  assert.equal(retryBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(retryBtn.getAttribute('aria-busy'), 'true');
  assert.ok(!retryBtn.disabled, 'Chart retry button must not set native disabled');
  assert.equal(document.activeElement, retryBtn, 'Focus must stay on chart retry button while loading');
  assert.ok(polite.textContent.includes('Retrying analytics charts'), 'Retry start must announce politely');

  // Duplicate click while busy must be ignored
  retryBtn.click();
  assert.equal(loadCalls, 2, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(8);

  const routineHeading = document.getElementById('analytics-routine-heading');
  assert.equal(routineHeading.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, routineHeading, 'Focus must move to #analytics-routine-heading on recovery');
  assert.ok(polite.textContent.includes('Analytics charts loaded'), 'Chart recovery must announce politely');
});

// 10. Flow 8: TopHeader (#shell-sync-retry-btn)
await test('TopHeader #shell-sync-retry-btn keeps focus while busy, keeps notice plain <p>, restores focus to pill, and announces status', async () => {
  walletService.isLegacyLedger = () => true;
  const { polite, assertive } = ensureLiveRegions();
  let currentMode = 'error';
  let syncCalls = 0;
  let deferred = null;

  store.setSyncService({
    getSyncHealth: () => ({ mode: currentMode, error: currentMode === 'error' ? 'unavailable' : null }),
    syncNow: async () => {
      syncCalls++;
      if (deferred) await deferred.promise;
      if (syncCalls >= 2) {
        currentMode = 'ok';
      }
      return { success: currentMode === 'ok', verified: currentMode === 'ok' };
    }
  });

  setSyncStatusPopoverOpen(true, { notify: false });
  const app = mountAppHtml(`${renderParentTopHeader()}<main id="main-content">Content</main>`);
  attachParentTopHeaderListeners();

  const retryBtn = document.getElementById('shell-sync-retry-btn');
  assert.ok(retryBtn);
  assert.equal(retryBtn.getAttribute('data-async-focus-key'), 'shell-sync-retry-btn');
  retryBtn.focus();

  // First retry stays in error state -> popover stays open, notice is plain <p>, focus stays on button
  deferred = createDeferred();
  retryBtn.click();
  await flushAsync(4);
  assert.ok(polite.textContent.includes('Retrying cloud sync'), 'Retry start must announce politely');

  rerenderWithFocusPreservation(app, () => `${renderParentTopHeader()}<main id="main-content">Content</main>`, attachParentTopHeaderListeners);
  const busyBtn = document.getElementById('shell-sync-retry-btn');
  assert.equal(busyBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(busyBtn.getAttribute('aria-busy'), 'true');
  assert.equal(document.activeElement, busyBtn, 'Focus must stay on #shell-sync-retry-btn while in flight');

  busyBtn.click();
  assert.equal(syncCalls, 1, 'Duplicate click while busy must be ignored');

  deferred.resolve();
  await flushAsync(8);

  rerenderWithFocusPreservation(app, () => `${renderParentTopHeader()}<main id="main-content">Content</main>`, attachParentTopHeaderListeners);
  const noticeEl = document.getElementById('shell-sync-retry-notice');
  assert.ok(noticeEl, '#shell-sync-retry-notice must render when still waiting');
  assert.equal(noticeEl.tagName, 'P');
  assert.equal(noticeEl.getAttribute('role'), null, '#shell-sync-retry-notice must stay a plain <p>');
  assert.equal(noticeEl.getAttribute('aria-live'), null, '#shell-sync-retry-notice must not set aria-live');
  assert.ok(assertive.textContent.includes('Still waiting for cloud sync'), 'Still-waiting notice must announce assertively');
  assert.equal(document.activeElement?.id, 'shell-sync-retry-btn', 'Focus must remain on #shell-sync-retry-btn while popover stays open');

  // Second retry recovers -> popover closes, announces politely, focus moves cleanly (never document.body)
  deferred = null;
  document.getElementById('shell-sync-retry-btn').click();
  await flushAsync(8);

  rerenderWithFocusPreservation(app, () => `${renderParentTopHeader()}<main id="main-content">Content</main>`, attachParentTopHeaderListeners);
  assert.equal(document.getElementById('shell-sync-status-popover'), null, 'Popover must close on recovery');
  assert.ok(polite.textContent.includes('Cloud sync recovered'), 'Recovery must announce politely');
  assert.notEqual(document.activeElement, document.body, 'Focus must never drop to document.body after popover closes');

  // Verify focus restoration to #header-sync-status-pill when pill remains present
  currentMode = 'error';
  setSyncStatusPopoverOpen(true, { notify: false });
  rerenderWithFocusPreservation(app, () => `${renderParentTopHeader()}<main id="main-content">Content</main>`, attachParentTopHeaderListeners);
  document.getElementById('shell-sync-retry-btn').focus();
  closeSyncStatusPopover({ notify: false, restoreFocus: true });
  rerenderWithFocusPreservation(app, () => `${renderParentTopHeader()}<main id="main-content">Content</main>`, attachParentTopHeaderListeners);
  assert.equal(document.activeElement?.id, 'header-sync-status-pill', 'Focus must restore to #header-sync-status-pill when popover closes');
});

// Cleanup
firestoreSync.syncNow = origSyncNow;
aiDevelopmentalReportService.getWeeklyReport = origGetWeeklyReport;
ledgerClient.run = origLedgerRun;
walletService.isLegacyLedger = origIsLegacyLedger;
globalThis.fetch = origFetch;
store.setSyncService(origStoreSyncService);
closeSyncStatusPopover({ notify: false });
resetParentPortalAsyncStateForTest();
_resetTabletInternetCard(null);
_resetMealPlannerCacheForTest();
setEchartsLoaderForTest(null);

console.log(`\n📊 Unified Async Retry A11y Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
process.exit(0);
