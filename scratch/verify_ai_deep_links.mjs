/**
 * verify_ai_deep_links.mjs
 * Regression tests for Parent Portal AI assistant deep-link routing,
 * filter resets, target matching (.admin-task-card / #log-row-*),
 * selector escaping, and keyboard focus management.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  setSelectedAnalyticsKidIdForTest,
  setSelectedLedgerEntryTypeForTest
} from '../src/views/ParentPortalView.js';
import { parseHabitDeepLinks } from '../src/services/aiDataAssistantService.js';

console.log('🔗 --- Verifying Parent Portal AI Assistant Deep-Links --- 🔗');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const root = document.createElement('div');
root.id = 'app-root';
document.body.appendChild(root);

let focusCalls = [];
let scrollCalls = [];
let lastRenderedHtml = '';

function instrumentRenderedElements() {
  const seen = new Set();
  const track = (el) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    el.focus = (opts) => {
      focusCalls.push({ el, opts });
    };
    el.scrollIntoView = (opts) => {
      scrollCalls.push({ el, opts });
    };
  };

  for (const sel of [
    '[role="tabpanel"]',
    '.admin-task-card',
    '.task-tokens-input',
    '[data-approve-id]',
    '[data-log-id]',
    'tr'
  ]) {
    for (const el of document.querySelectorAll(sel)) {
      track(el);
    }
  }
}

let isRendering = false;
function renderIntoRoot(extraReportsMarkup = '') {
  if (isRendering) return;
  isRendering = true;
  try {
    let html = renderParentPortalView();
    if (extraReportsMarkup) {
      html += `<div id="test-deep-link-host">${extraReportsMarkup}</div>`;
    }
    lastRenderedHtml = html;
    root.innerHTML = html;
    instrumentRenderedElements();
    attachParentPortalListeners();
  } finally {
    isRendering = false;
  }
}

store.subscribe(() => {
  renderIntoRoot();
});

// Seed deterministic multi-hero, task, approval, and completion log fixtures
const heroes = store.getState().heroes || [];
assert.ok(heroes.length >= 1, 'store must have at least one hero');
if (heroes.length < 2) {
  store.addHero({ id: 'hero_deeplink_2', name: 'Nova', age: 8, role: 'Star Scout' });
}
const [heroA, heroB] = store.getState().heroes;

const exclusiveHabitId = 'habit_deeplink_exclusive';
const exclusiveTaskId = 'task_deeplink_exclusive';
const approvalId = 'approval_deeplink_1';
const logId = 'compl_deeplink_1';

store.state.habitIslands = [
  ...(store.state.habitIslands || []).filter((t) => t.id !== exclusiveHabitId),
  {
    id: exclusiveHabitId,
    title: 'Evening Floss Quest',
    zone: 'Habit Island',
    timeWindow: 'Evening',
    coins: 10,
    points: 5,
    heroIds: [heroA.id]
  }
];

store.state.taskForest = [
  ...(store.state.taskForest || []).filter((t) => t.id !== exclusiveTaskId),
  {
    id: exclusiveTaskId,
    title: 'Pack Backpack',
    zone: 'Task Forest',
    timeWindow: 'Evening',
    coins: 15,
    points: 10,
    heroIds: [heroA.id]
  }
];

store.state.pendingApprovals = [
  {
    id: approvalId,
    type: 'task_point_approval',
    kidId: heroA.id,
    kidName: heroA.name,
    taskId: exclusiveTaskId,
    taskTitle: 'Pack Backpack',
    pendingPoints: 10,
    tokensAwarded: 15,
    date: 'Today'
  }
];

store.state.taskCompletionLogs = [
  {
    id: logId,
    heroId: heroA.id,
    heroName: heroA.name,
    taskId: exclusiveHabitId,
    taskTitle: 'Evening Floss Quest',
    zone: 'Habit Island',
    completedAt: new Date().toISOString(),
    status: 'approved',
    coinsAwarded: 10,
    pointsAwarded: 5
  }
];

setSelectedAnalyticsKidIdForTest('all');

async function clickDeepLinkFromReports(markdownLink) {
  focusCalls = [];
  scrollCalls = [];
  setActiveAdminTab('reports');
  renderIntoRoot(parseHabitDeepLinks(markdownLink));

  const btn = document.querySelector('.habit-deep-link-btn');
  assert.ok(btn, `expected rendered .habit-deep-link-btn for ${markdownLink}`);
  btn.dispatchEvent({
    type: 'click',
    preventDefault() {},
    stopPropagation() {}
  });
  await wait(180);
}

await test('nav:rewards syncs domain to rewards, renders Rewards & Pricing, and focuses #admin-tabpanel-rewards', async () => {
  await clickDeepLinkFromReports('[Rewards](nav:rewards)');

  assert.ok(
    lastRenderedHtml.includes('id="admin-domain-rewards"') &&
      document.getElementById('admin-domain-rewards')?.getAttribute('aria-current') === 'page',
    'Rewards domain button must be active'
  );
  assert.notEqual(
    document.getElementById('admin-domain-insights')?.getAttribute('aria-current'),
    'page',
    'Insights domain button must no longer be active'
  );
  assert.ok(lastRenderedHtml.includes('id="new-reward-title"'), 'Real-Life Rewards section must render');
  assert.ok(lastRenderedHtml.includes('id="admin-save-pricing-btn"'), 'Shop Pricing section must render');

  const panel = document.getElementById('admin-tabpanel-rewards');
  assert.ok(panel, '#admin-tabpanel-rewards must exist');
  assert.equal(panel.getAttribute('aria-labelledby'), 'admin-domain-rewards', 'tabpanel aria-labelledby must match active domain');
  assert.equal(panel.getAttribute('tabindex'), '-1', 'tabpanel must be programmatically focusable');
  assert.equal(focusCalls.at(-1)?.el, panel, 'focus must move to #admin-tabpanel-rewards');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true }, 'focus must use preventScroll: true');
});

await test('nav:approvals syncs domain to inbox and focuses #admin-tabpanel-approvals', async () => {
  await clickDeepLinkFromReports('[Approvals](nav:approvals)');

  assert.equal(document.getElementById('admin-domain-inbox')?.getAttribute('aria-current'), 'page', 'Inbox domain must be active');
  const panel = document.getElementById('admin-tabpanel-approvals');
  assert.ok(panel, '#admin-tabpanel-approvals must exist');
  assert.equal(panel.getAttribute('aria-labelledby'), 'admin-domain-inbox');
  assert.equal(focusCalls.at(-1)?.el, panel, 'focus must move to #admin-tabpanel-approvals');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('nav:unknown falls back safely to inbox/approvals and focuses #admin-tabpanel-approvals', async () => {
  await clickDeepLinkFromReports('[Mystery Panel](nav:unknown)');

  assert.equal(document.getElementById('admin-domain-inbox')?.getAttribute('aria-current'), 'page', 'Unknown nav target must fall back to Inbox domain');
  const panel = document.getElementById('admin-tabpanel-approvals');
  assert.ok(panel, 'Fallback #admin-tabpanel-approvals must render');
  assert.equal(panel.getAttribute('aria-labelledby'), 'admin-domain-inbox');
  assert.equal(focusCalls.at(-1)?.el, panel, 'focus must move to fallback #admin-tabpanel-approvals');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('approval:* switches domain to inbox, highlights approval target, and moves focus', async () => {
  await clickDeepLinkFromReports(`[Pack Backpack](approval:${approvalId})`);

  assert.equal(document.getElementById('admin-domain-inbox')?.getAttribute('aria-current'), 'page', 'Inbox domain must be active');
  const approveTarget = document.querySelector(`[data-approve-id="${approvalId}"]`);
  assert.ok(approveTarget, 'Approval button must render');
  assert.ok(approveTarget.classList.contains('ring-4'), 'Approval target must receive highlight ring');
  assert.equal(scrollCalls.length, 1, 'Approval target must scroll into view');
  assert.equal(scrollCalls[0].opts?.block, 'center');
  assert.equal(focusCalls.at(-1)?.el, approveTarget, 'Approval target must receive keyboard focus');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('approval:<missing> switches to inbox and focuses #admin-tabpanel-approvals without throwing', async () => {
  await clickDeepLinkFromReports('[Missing Approval](approval:missing_approval_999)');

  assert.equal(document.getElementById('admin-domain-inbox')?.getAttribute('aria-current'), 'page');
  const panel = document.getElementById('admin-tabpanel-approvals');
  assert.ok(panel, '#admin-tabpanel-approvals must exist');
  assert.equal(focusCalls.at(-1)?.el, panel, 'Missing approval must focus #admin-tabpanel-approvals');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('habit:* resets activeTaskFilterHeroId, highlights .admin-task-card (not .task-tokens-input), and moves focus', async () => {
  // First set the task filter to heroB so heroA's exclusive habit is hidden
  setActiveAdminTab('tasks');
  renderIntoRoot();
  const heroBFilterPill = document.querySelector(`.admin-task-filter-pill[data-task-filter-hero="${heroB.id}"]`);
  assert.ok(heroBFilterPill, 'Hero B task filter pill must exist');
  heroBFilterPill.click();
  assert.equal(
    document.querySelector(`.admin-task-card[data-task-card-id="${exclusiveHabitId}"]`),
    null,
    'Exclusive habit card should be hidden while filtered to Hero B'
  );

  await clickDeepLinkFromReports(`[Evening Floss Quest](habit:${exclusiveHabitId})`);

  assert.equal(document.getElementById('admin-domain-family')?.getAttribute('aria-current'), 'page', 'Family domain must be active');
  assert.equal(
    document.querySelector('.admin-task-filter-pill[data-task-filter-hero="all"]')?.getAttribute('aria-pressed'),
    'true',
    'activeTaskFilterHeroId must reset to all'
  );

  const taskCard = document.querySelector(`.admin-task-card[data-task-card-id="${exclusiveHabitId}"]`);
  const tokenInput = document.querySelector(`.task-tokens-input[data-task-id="${exclusiveHabitId}"]`);
  assert.ok(taskCard, 'Matching .admin-task-card must render');
  assert.ok(tokenInput, 'Token input exists inside card');
  assert.ok(taskCard.classList.contains('ring-4'), '.admin-task-card must be highlighted');
  assert.ok(!tokenInput.classList.contains('ring-4'), '.task-tokens-input must NOT be highlighted');
  assert.equal(taskCard.getAttribute('tabindex'), '-1', '.admin-task-card must be focusable');
  assert.equal(focusCalls.at(-1)?.el, taskCard, 'focus must move to .admin-task-card');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('task:* switches to tasks, highlights .admin-task-card, and focuses it', async () => {
  await clickDeepLinkFromReports(`[Pack Backpack](task:${exclusiveTaskId})`);

  assert.equal(document.getElementById('admin-domain-family')?.getAttribute('aria-current'), 'page');
  const taskCard = document.querySelector(`.admin-task-card[data-task-card-id="${exclusiveTaskId}"]`);
  assert.ok(taskCard, 'Matching task .admin-task-card must render');
  assert.ok(taskCard.classList.contains('ring-4'), 'Task card must receive highlight ring');
  assert.equal(focusCalls.at(-1)?.el, taskCard, 'focus must move to task .admin-task-card');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('habit:<missing> switches to tasks and focuses #admin-tabpanel-tasks without throwing', async () => {
  await clickDeepLinkFromReports('[Missing Habit](habit:nonexistent_habit_42)');

  const panel = document.getElementById('admin-tabpanel-tasks');
  assert.ok(panel, '#admin-tabpanel-tasks must render');
  assert.equal(panel.getAttribute('aria-labelledby'), 'admin-tab-tasks');
  assert.equal(focusCalls.at(-1)?.el, panel, 'Missing habit must focus #admin-tabpanel-tasks');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('log:* resets selectedLedgerEntryType from transactions to all, switches to ledger, highlights #log-row-*, and moves focus', async () => {
  setSelectedLedgerEntryTypeForTest('transactions');
  await clickDeepLinkFromReports(`[Evening Floss Log](log:${logId})`);

  assert.equal(document.getElementById('admin-domain-insights')?.getAttribute('aria-current'), 'page', 'Insights domain must remain active');
  const panel = document.getElementById('admin-tabpanel-ledger');
  assert.ok(panel, '#admin-tabpanel-ledger must render');
  assert.equal(panel.getAttribute('aria-labelledby'), 'admin-tab-ledger');
  assert.equal(
    document.querySelector('.ledger-type-filter-btn[data-ledger-type="all"]')?.getAttribute('aria-pressed'),
    'true',
    'selectedLedgerEntryType must reset from transactions to all'
  );

  const logRow = document.getElementById(`log-row-${logId}`);
  assert.ok(logRow, `#log-row-${logId} must render in ledger`);
  assert.ok(logRow.classList.contains('ring-4'), 'Log row must receive highlight ring');
  assert.equal(logRow.getAttribute('tabindex'), '-1', 'Log row must be programmatically focusable');
  assert.equal(scrollCalls.length, 1, 'Log row must scroll into view');
  assert.equal(scrollCalls[0].opts?.block, 'center');
  assert.equal(focusCalls.at(-1)?.el, logRow, 'focus must move to #log-row-*');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('log:<missing> switches to ledger and focuses #admin-tabpanel-ledger without throwing', async () => {
  await clickDeepLinkFromReports('[Missing Log](log:missing_log_404)');

  const panel = document.getElementById('admin-tabpanel-ledger');
  assert.ok(panel, '#admin-tabpanel-ledger must render');
  assert.equal(focusCalls.at(-1)?.el, panel, 'Missing log must focus #admin-tabpanel-ledger');
  assert.deepEqual(focusCalls.at(-1)?.opts, { preventScroll: true });
});

await test('special characters in deep-link IDs are escaped safely without throwing', async () => {
  const trickyId = 'weird"id]with:chars\\test';
  for (const [type, expectedPanelId] of [
    ['approval', 'admin-tabpanel-approvals'],
    ['habit', 'admin-tabpanel-tasks'],
    ['log', 'admin-tabpanel-ledger']
  ]) {
    await clickDeepLinkFromReports(`[Tricky](${type}:${trickyId})`);
    const panel = document.getElementById(expectedPanelId);
    assert.ok(panel, `${type} with special-char ID must render #${expectedPanelId}`);
    assert.equal(focusCalls.at(-1)?.el, panel, `${type} with special-char ID must focus #${expectedPanelId}`);
  }
});

setActiveAdminTab('approvals');
console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
