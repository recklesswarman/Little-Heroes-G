/**
 * verify_activity_ledger_pagination.mjs
 * Verifies:
 *  - 600-record dataset renders at most 25 <tr> elements in #unified-activity-ledger-table
 *  - Row ordering and filtering match unpaginated reference across all child & entry-type combinations
 *  - Deferred date formatting uses a single shared Intl.DateTimeFormat (<=25 calls/render, 0 toLocaleString calls)
 *  - Date.parse is called at most once per record
 *  - Pagination controls (44px min height, aria-label, disabled bounds, range text, page indicator, polite live region)
 *  - Page resets to 1 on child/entry-type filter changes and clamps when filtered row count shrinks
 *  - Clicking .ledger-type-filter-btn, pagination buttons, .analytics-kid-pill on ledger tab, and background
 *    sync update() slices patch #activity-ledger-container in place without full mount() rebuild
 *  - Deep-linking to a completion log.id past row 25 opens the exact page and highlights #log-row-<id>
 *  - Microbenchmark at 100, 300, and 600 records confirms bounded HTML payload size and fast render latency
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store } from '../src/state/store.js';
import { LIVE_REGION_POLITE_ID, initLiveRegions } from '../src/utils/ariaControls.js';
import { parseHabitDeepLinks } from '../src/services/aiDataAssistantService.js';
import {
  mount,
  update,
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  setSelectedAnalyticsKidIdForTest,
  setSelectedLedgerEntryTypeForTest,
  setSelectedLedgerPageForTest,
  getSelectedLedgerPageForTest
} from '../src/views/ParentPortalView.js';

console.log('📒 --- Verifying Activity & Ledger Pagination & In-Place Patching --- 📒');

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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const state = store.getState();
const savedCompletionLogs = state.taskCompletionLogs;
const savedLedgerLogs = state.taskLedgerLogs;

if ((state.heroes || []).length < 2) {
  store.addHero({ id: 'hero_ledger_test_2', name: 'Nova', age: 8, role: 'Star Scout' });
}
const [heroA, heroB] = store.getState().heroes;

function seedLargeDataset(total = 600) {
  const half = Math.floor(total / 2);
  const txCount = total - half;
  const baseMs = Date.UTC(2026, 11, 20, 18, 0, 0);

  // Include intentional timestamp ties between completions and transactions
  const completionLogs = Array.from({ length: half }, (_, i) => {
    const hero = i % 2 === 0 ? heroA : heroB;
    const isTie = i % 10 === 0;
    const ts = isTie ? baseMs - i * 60000 : baseMs - i * 60000 - 10000;
    return {
      id: `compl-${i}`,
      taskId: `task-${i % 12}`,
      heroId: hero.id,
      heroName: hero.name,
      taskTitle: `Routine Completion #${i}`,
      zone: i % 2 === 0 ? 'Habit Islands' : 'Task Forest',
      completedAt: new Date(ts).toISOString(),
      coinsAwarded: 10 + (i % 5),
      pointsAwarded: 5 + (i % 3),
      status: i % 3 === 0 ? 'approved' : i % 3 === 1 ? 'pending' : 'declined'
    };
  });

  const ledgerLogs = Array.from({ length: txCount }, (_, i) => {
    const hero = i % 2 === 0 ? heroA : heroB;
    const isTie = i % 10 === 0;
    const ts = isTie ? baseMs - i * 60000 : baseMs - i * 60000 - 25000;
    return {
      timestamp: new Date(ts).toISOString(),
      time: `Dec 20, T-${i}`,
      kid: hero.name,
      action: `Coin Transaction #${i}`,
      payout: i % 2 === 0 ? '-15 Tokens' : '+20 Points ⭐'
    };
  });

  state.taskCompletionLogs = completionLogs;
  state.taskLedgerLogs = ledgerLogs;
  return { completionLogs, ledgerLogs };
}

function referenceUnpaginatedOrder({ heroes, logs, completionLogs, selectedKidId, entryType }) {
  const targetHero = selectedKidId === 'all' ? null : heroes.find((h) => h.id === selectedKidId);
  const rows = [];
  if (entryType === 'all' || entryType === 'completions') {
    completionLogs
      .filter((l) => selectedKidId === 'all' || !l.heroId || l.heroId === selectedKidId)
      .forEach((log, idx) => {
        const ts = Number.isFinite(Date.parse(log.completedAt)) ? Date.parse(log.completedAt) : 0;
        rows.push({ kind: 'completions', sortTs: ts, order: idx, key: `c:${log.id}:${log.taskTitle}` });
      });
  }
  if (entryType === 'all' || entryType === 'transactions') {
    logs
      .filter((log) => selectedKidId === 'all' || Boolean(targetHero && log.kid && log.kid.includes(targetHero.name)))
      .forEach((log, idx) => {
        const ts = Number.isFinite(Date.parse(log.timestamp || log.createdAt))
          ? Date.parse(log.timestamp || log.createdAt)
          : 0;
        rows.push({ kind: 'transactions', sortTs: ts, order: 10000 + idx, key: `t:${log.action}` });
      });
  }
  rows.sort((a, b) => (b.sortTs !== a.sortTs ? b.sortTs - a.sortTs : a.order - b.order));
  return rows;
}

function extractRenderedRowKeys(html) {
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  assert.ok(tbodyMatch, 'expected <tbody> in ledger table');
  const trMatches = [...tbodyMatch[1].matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)];
  return trMatches.map((m) => {
    const attrs = m[1];
    const body = m[2];
    const kindMatch = attrs.match(/data-entry-kind="([^"]+)"/);
    const kind = kindMatch ? kindMatch[1] : '';
    if (kind === 'completions') {
      const idMatch = attrs.match(/data-log-id="([^"]+)"/);
      const titleMatch = body.match(/Routine Completion #\d+/);
      return `c:${idMatch ? idMatch[1] : ''}:${titleMatch ? titleMatch[0] : ''}`;
    }
    const actionMatch = body.match(/Coin Transaction #\d+/);
    return `t:${actionMatch ? actionMatch[0] : ''}`;
  });
}

function countTableBodyRows(html) {
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  if (!tbodyMatch) return 0;
  return (tbodyMatch[1].match(/<tr\b/g) || []).length;
}

function countTableBodyCells(html) {
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
  if (!tbodyMatch) return 0;
  return (tbodyMatch[1].match(/<td\b/g) || []).length;
}

try {
  initLiveRegions();

  await test('600-record dataset renders at most 25 rows and 125 cells with accurate pagination copy & 44px controls', () => {
    seedLargeDataset(600);
    setSelectedAnalyticsKidIdForTest('all');
    setSelectedLedgerEntryTypeForTest('all');
    setActiveAdminTab('ledger');

    const html = renderParentPortalView();
    assert.ok(html.includes('id="unified-activity-ledger-table"'), 'ledger table renders');
    assert.ok(html.includes('id="activity-ledger-container"'), 'ledger container renders');
    assert.equal(countTableBodyRows(html), 25, 'initial load renders exactly 25 rows for 600 records');
    assert.equal(countTableBodyCells(html), 125, 'initial load renders at most 125 table cells');
    assert.ok(html.includes('Showing 1 to 25 of 600'), 'visible item range text matches page 1');
    assert.ok(html.includes('Page 1 of 24'), 'page indicator matches 600 / 25 = 24 pages');
    assert.ok(html.includes('aria-label="Previous ledger page"'), 'Previous button has aria-label');
    assert.ok(html.includes('aria-label="Next ledger page"'), 'Next button has aria-label');
    assert.ok(html.includes('id="ledger-page-prev-btn"') && html.includes('min-h-[44px]'), 'pagination buttons enforce >=44px height');
    assert.match(html, /id="ledger-page-prev-btn"[^>]*\bdisabled\b/, 'Previous button is disabled on page 1');
    assert.doesNotMatch(html, /id="ledger-page-next-btn"[^>]*\bdisabled\b/, 'Next button is enabled on page 1');

    // Last page bounds
    setSelectedLedgerPageForTest(24);
    const lastHtml = renderParentPortalView();
    assert.equal(countTableBodyRows(lastHtml), 25, 'page 24 renders 25 rows');
    assert.ok(lastHtml.includes('Showing 576 to 600 of 600'), 'last page range text is accurate');
    assert.ok(lastHtml.includes('Page 24 of 24'), 'last page indicator is accurate');
    assert.doesNotMatch(lastHtml, /id="ledger-page-prev-btn"[^>]*\bdisabled\b/, 'Previous button enabled on last page');
    assert.match(lastHtml, /id="ledger-page-next-btn"[^>]*\bdisabled\b/, 'Next button disabled on last page');
  });

  await test('Row ordering and filtering match reference unpaginated output across all child and entry-type combinations', () => {
    const { completionLogs, ledgerLogs } = seedLargeDataset(120);
    setActiveAdminTab('ledger');

    for (const kidId of ['all', heroA.id, heroB.id]) {
      for (const entryType of ['all', 'completions', 'transactions']) {
        const expected = referenceUnpaginatedOrder({
          heroes: state.heroes,
          logs: ledgerLogs,
          completionLogs,
          selectedKidId: kidId,
          entryType
        });

        setSelectedAnalyticsKidIdForTest(kidId);
        setSelectedLedgerEntryTypeForTest(entryType);

        const totalPages = Math.max(1, Math.ceil(expected.length / 25));
        const collectedKeys = [];
        for (let page = 1; page <= totalPages; page++) {
          setSelectedLedgerPageForTest(page);
          const html = renderParentPortalView();
          const rowCount = countTableBodyRows(html);
          assert.ok(rowCount <= 25, `page ${page} for (${kidId}, ${entryType}) must have <= 25 rows`);
          collectedKeys.push(...extractRenderedRowKeys(html));
        }

        assert.deepEqual(
          collectedKeys,
          expected.map((r) => r.key),
          `paginated sequence must exactly match unpaginated order for kid=${kidId}, type=${entryType}`
        );
      }
    }
  });

  await test('Deferred formatting calls Intl.DateTimeFormat at most 25 times, Date.parse at most once/record, and never calls toLocaleString', () => {
    seedLargeDataset(600);
    setSelectedAnalyticsKidIdForTest('all');
    setSelectedLedgerEntryTypeForTest('all');
    setActiveAdminTab('ledger');

    const origToLocaleString = Date.prototype.toLocaleString;
    const origFormatDesc = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format');
    const origDateParse = Date.parse;

    let toLocaleCalls = 0;
    let intlFormatCalls = 0;
    let dateParseCalls = 0;

    Date.prototype.toLocaleString = function (...args) {
      toLocaleCalls++;
      return origToLocaleString.apply(this, args);
    };
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
      configurable: true,
      get() {
        const boundFormat = origFormatDesc.get.call(this);
        return (...args) => {
          intlFormatCalls++;
          return boundFormat(...args);
        };
      }
    });
    Date.parse = function (...args) {
      dateParseCalls++;
      return origDateParse.apply(this, args);
    };

    try {
      const html = renderParentPortalView();
      assert.equal(countTableBodyRows(html), 25);
      assert.equal(toLocaleCalls, 0, 'Date.prototype.toLocaleString must not be called per row');
      assert.ok(
        intlFormatCalls > 0 && intlFormatCalls <= 25,
        `Intl.DateTimeFormat.format must only run on sliced page rows (got ${intlFormatCalls}, expected <= 25)`
      );
      assert.ok(
        dateParseCalls <= 600,
        `Date.parse must be called at most once per record (got ${dateParseCalls}, expected <= 600)`
      );
    } finally {
      Date.prototype.toLocaleString = origToLocaleString;
      Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', origFormatDesc);
      Date.parse = origDateParse;
    }
  });

  await test('Filter clicks, pagination clicks, and background sync update() patch in place without full mount() rebuild', async () => {
    seedLargeDataset(600);
    setSelectedAnalyticsKidIdForTest('all');
    setSelectedLedgerEntryTypeForTest('all');
    setActiveAdminTab('ledger');

    const root = document.createElement('div');
    root.id = 'ledger-test-root';
    document.body.appendChild(root);

    let fullMountCalls = 0;
    const setMainContent = (html) => {
      fullMountCalls++;
      root.innerHTML = html;
    };

    let storeNotifyCalls = 0;
    const unsubscribe = store.subscribe(() => {
      storeNotifyCalls++;
    });

    try {
      mount(root, { setMainContent });
      assert.equal(fullMountCalls, 1, 'initial mount calls setMainContent once');

      const container = document.getElementById('activity-ledger-container');
      assert.ok(container, '#activity-ledger-container is mounted');

      // 1. Click Next page -> updates in place, no mount(), no store.notify(), updates live region
      const nextBtn = document.getElementById('ledger-page-next-btn');
      assert.ok(nextBtn, 'Next page button exists');
      nextBtn.click();

      assert.equal(fullMountCalls, 1, 'Next page click must NOT trigger full mount()');
      assert.equal(storeNotifyCalls, 0, 'Next page click must NOT trigger store.notify()');
      assert.equal(getSelectedLedgerPageForTest(), 2, 'active page advances to 2');
      assert.ok(container.innerHTML.includes('Showing 26 to 50 of 600'), 'container patches to page 2 range');
      assert.ok(container.innerHTML.includes('Page 2 of 24'), 'container patches to page 2 indicator');
      assert.equal(countTableBodyRows(container.innerHTML), 25, 'page 2 still bounded to 25 rows');

      await wait(30);
      const politeRegion = document.getElementById(LIVE_REGION_POLITE_ID);
      if (politeRegion) {
        assert.ok(
          politeRegion.textContent.includes('Showing 26 to 50 of 600'),
          `polite live region should announce page change (got "${politeRegion.textContent}")`
        );
      }

      // 2. Click Previous page -> returns to page 1 in place
      const prevBtn = document.getElementById('ledger-page-prev-btn');
      assert.ok(prevBtn, 'Previous page button exists on page 2');
      prevBtn.click();
      assert.equal(fullMountCalls, 1, 'Previous page click must NOT trigger full mount()');
      assert.equal(getSelectedLedgerPageForTest(), 1, 'active page returns to 1');
      assert.ok(container.innerHTML.includes('Showing 1 to 25 of 600'), 'container patches back to page 1');

      // Advance to page 3, then click entry-type filter -> resets to page 1 in place
      document.getElementById('ledger-page-next-btn').click();
      document.getElementById('ledger-page-next-btn').click();
      assert.equal(getSelectedLedgerPageForTest(), 3, 'advanced to page 3');

      const completionsBtn = document.querySelector('.ledger-type-filter-btn[data-ledger-type="completions"]');
      assert.ok(completionsBtn, 'Completions filter button exists');
      completionsBtn.click();

      assert.equal(fullMountCalls, 1, 'Entry-type filter click must NOT trigger full mount()');
      assert.equal(storeNotifyCalls, 0, 'Entry-type filter click must NOT trigger store.notify()');
      assert.equal(getSelectedLedgerPageForTest(), 1, 'Entry-type filter click resets page to 1');
      assert.equal(completionsBtn.getAttribute('aria-pressed'), 'true', 'Completions button aria-pressed updates in place');
      assert.ok(container.innerHTML.includes('Showing 1 to 25 of 300'), 'Completions filter shows 300 completions');
      assert.equal(countTableBodyRows(container.innerHTML), 25, 'filtered table still bounded to 25 rows');

      // 3. Advance to page 2, then click child filter pill -> resets to page 1 in place
      document.getElementById('ledger-page-next-btn').click();
      assert.equal(getSelectedLedgerPageForTest(), 2);
      const heroAPill = document.querySelector(`.analytics-kid-pill[data-analytics-kid="${heroA.id}"]`);
      assert.ok(heroAPill, 'Hero A filter pill exists');
      heroAPill.click();

      assert.equal(fullMountCalls, 1, 'Child filter click on ledger tab must NOT trigger full mount()');
      assert.equal(getSelectedLedgerPageForTest(), 1, 'Child filter click resets page to 1');
      assert.equal(heroAPill.getAttribute('aria-pressed'), 'true', 'Hero A pill aria-pressed updates in place');
      assert.ok(container.innerHTML.includes('Showing 1 to 25 of 150'), 'Hero A completions filter shows 150 rows');

      // 4. Background sync update() shrinks dataset -> patches in place and clamps page
      setSelectedLedgerPageForTest(6);
      state.taskCompletionLogs = state.taskCompletionLogs.slice(0, 10); // only 5 for heroA -> 1 page
      update(state, new Set(['cloud', 'taskCompletionLogs', 'analytics', 'wallet']), root, { setMainContent });

      assert.equal(fullMountCalls, 1, 'Background sync update() on ledger tab must NOT trigger full mount()');
      assert.equal(getSelectedLedgerPageForTest(), 1, 'Background sync clamps page index when dataset shrinks');
      assert.ok(container.innerHTML.includes('Showing 1 to 5 of 5'), 'Clamped container shows updated 5 rows');
      assert.ok(container.innerHTML.includes('Page 1 of 1'), 'Clamped container shows Page 1 of 1');
    } finally {
      unsubscribe();
      root.remove();
    }
  });

  await test('Deep-linking to a completion log.id past row 25 opens the exact target page and highlights #log-row-<id>', async () => {
    seedLargeDataset(200); // 100 completions + 100 transactions
    const targetId = 'compl-42';

    const expectedAll = referenceUnpaginatedOrder({
      heroes: state.heroes,
      logs: state.taskLedgerLogs,
      completionLogs: state.taskCompletionLogs,
      selectedKidId: 'all',
      entryType: 'all'
    });
    const expectedIndex = expectedAll.findIndex((r) => r.key.startsWith(`c:${targetId}:`));
    assert.ok(expectedIndex >= 25, `target ${targetId} must be past row 25 (index=${expectedIndex})`);
    const expectedPage = Math.floor(expectedIndex / 25) + 1;

    const root = document.createElement('div');
    root.id = 'ledger-deeplink-root';
    document.body.appendChild(root);

    let isRendering = false;
    const renderWithExtra = (extra = '') => {
      if (isRendering) return;
      isRendering = true;
      try {
        root.innerHTML = renderParentPortalView() + extra;
        attachParentPortalListeners();
      } finally {
        isRendering = false;
      }
    };

    const unsubscribe = store.subscribe(() => {
      renderWithExtra();
    });

    try {
      // Start from reports tab with transactions filter and a non-matching child filter
      setSelectedAnalyticsKidIdForTest(heroB.id);
      setSelectedLedgerEntryTypeForTest('transactions');
      setActiveAdminTab('reports');
      renderWithExtra(`<div id="dl-host">${parseHabitDeepLinks(`[Inspect Log](log:${targetId})`)}</div>`);

      const dlBtn = document.querySelector('.habit-deep-link-btn');
      assert.ok(dlBtn, 'deep-link button renders');
      dlBtn.dispatchEvent({
        type: 'click',
        preventDefault() {},
        stopPropagation() {}
      });
      await wait(180);

      assert.equal(getSelectedLedgerPageForTest(), expectedPage, `deep link opens page ${expectedPage}`);
      const targetRow = document.getElementById(`log-row-${targetId}`);
      assert.ok(targetRow, `#log-row-${targetId} must be rendered on target page`);
      assert.ok(targetRow.classList.contains('ring-4'), `#log-row-${targetId} must be highlighted`);
      assert.ok(
        root.innerHTML.includes(`Page ${expectedPage} of 8`),
        `pagination indicator shows Page ${expectedPage} of 8`
      );
      assert.equal(countTableBodyRows(root.innerHTML), 25, 'target page still bounded to 25 rows');
    } finally {
      unsubscribe();
      root.remove();
    }
  });

  await test('Microbenchmark at 100, 300, and 600 records confirms bounded HTML payload and <5ms page render', () => {
    setSelectedAnalyticsKidIdForTest('all');
    setSelectedLedgerEntryTypeForTest('all');
    setActiveAdminTab('ledger');

    const results = [];
    for (const n of [100, 300, 600]) {
      seedLargeDataset(n);
      renderParentPortalView(); // warmup
      const runs = 10;
      let html = '';
      const t0 = performance.now();
      for (let i = 0; i < runs; i++) {
        html = renderParentPortalView();
      }
      const avgMs = (performance.now() - t0) / runs;
      const htmlBytes = Buffer.byteLength(html, 'utf8');
      const trCount = countTableBodyRows(html);
      results.push({ n, avgMs: Number(avgMs.toFixed(2)), htmlBytes, trCount });

      assert.equal(trCount, 25, `n=${n} must render 25 rows`);
      assert.ok(avgMs < 5, `n=${n} average render (${avgMs.toFixed(2)}ms) must stay under 5ms`);
    }

    // HTML payload size should stay near-constant between 100 and 600 records (only digits in "of 600" / "of 24" change)
    const byteDelta = Math.abs(results[2].htmlBytes - results[0].htmlBytes);
    assert.ok(
      byteDelta < 500,
      `HTML payload size must stay bounded across 100..600 records (delta=${byteDelta} bytes)`
    );
    console.log('     Benchmark:', JSON.stringify(results));
  });
} finally {
  state.taskCompletionLogs = savedCompletionLogs;
  state.taskLedgerLogs = savedLedgerLogs;
  setSelectedAnalyticsKidIdForTest('all');
  setSelectedLedgerEntryTypeForTest('all');
  setSelectedLedgerPageForTest(1);
  setActiveAdminTab('approvals');
}

console.log(`\n📊 Results: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
