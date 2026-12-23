/**
 * verify_parent_analytics_perf.mjs
 *
 * Regression, parity, single-pass complexity, render-cycle sharing, and
 * micro-benchmark verification for ParentAnalyticsCharts.js.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

import { store } from '../src/state/store.js';
import {
  aggregateMetrics,
  renderAnalyticsChartsSection,
  initAnalyticsCharts,
  disposeAnalyticsCharts,
  setEchartsLoaderForTest
} from '../src/components/ParentAnalyticsCharts.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab
} from '../src/views/ParentPortalView.js';

console.log('🚀 Running Parent Analytics Single-Pass Bucketing & Shared Metrics Verification...\n');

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

/**
 * Exact reference copy of the pre-optimization O(D * (C + L)) baseline algorithm
 * used for strict output parity and before-and-after benchmarking.
 */
function baselineAggregateMetrics(state, selectedKidId = 'all', timeframe = '7d') {
  const heroes = state.heroes || (state.selectedHero ? [state.selectedHero] : []);
  const completionLogs = Array.isArray(state.taskCompletionLogs) ? state.taskCompletionLogs : [];
  const ledgerLogs = Array.isArray(state.taskLedgerLogs) ? state.taskLedgerLogs : [];

  const daysCount = timeframe === '30d' ? 30 : 7;
  const targetKids = selectedKidId === 'all'
    ? heroes
    : heroes.filter(h => h.id === selectedKidId);

  const primaryKid = targetKids[0] || state.selectedHero || heroes[0] || {};
  const capOf = (h) => {
    const n = Number(h?.dailyMaxScreenTime);
    return h && h.dailyMaxScreenTime !== undefined && h.dailyMaxScreenTime !== null && Number.isFinite(n) ? n : 60;
  };
  const dailyCap = selectedKidId === 'all'
    ? Math.round(heroes.reduce((acc, h) => acc + capOf(h), 0) / Math.max(1, heroes.length))
    : capOf(primaryKid);

  const screenTimeRate = Number(primaryKid.screenTimeRate) || 2;
  const currentStreak = selectedKidId === 'all'
    ? Math.max(1, Math.round(heroes.reduce((acc, h) => acc + (Number(h.streak) || 1), 0) / Math.max(1, heroes.length)))
    : Math.max(1, Number(primaryKid.streak) || 1);

  const dates = [];
  const completionRates = [];
  const streaks = [];
  const milestones = [];
  const earnedMinutes = [];
  const redeemedMinutes = [];
  const netBalance = [];

  const now = new Date();
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const dateLabel = daysCount === 7
      ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${month}/${day}`
      : `${month}/${day}`;
    dates.push(dateLabel);

    const logsOnDay = completionLogs.filter(log => {
      if (selectedKidId !== 'all' && log.heroId && log.heroId !== selectedKidId) {
        return false;
      }
      const logDate = log.completedAt ? new Date(log.completedAt) : (log.timestamp ? new Date(log.timestamp) : null);
      if (logDate && !isNaN(logDate.getTime())) {
        return logDate.toDateString() === d.toDateString();
      }
      if (log.dateString) {
        return log.dateString === `${month}/${day}/${d.getFullYear()}` ||
               log.dateString === d.toLocaleDateString('en-US');
      }
      return false;
    });

    const expectedPerKid = 4;
    const totalExpected = Math.max(1, expectedPerKid * targetKids.length);
    const approvedOrCompleted = logsOnDay.filter(l => l.status === 'approved' || l.status === 'completed');
    let rate;

    if (approvedOrCompleted.length > 0) {
      rate = Math.min(100, Math.round((approvedOrCompleted.length / totalExpected) * 100));
    } else {
      const dayOffsetFromToday = i;
      if (dayOffsetFromToday < currentStreak) {
        const variance = ((i * 13) % 15);
        rate = Math.min(100, 85 + variance);
      } else {
        rate = Math.max(0, 40 - (dayOffsetFromToday * 5));
      }
    }
    completionRates.push(rate);

    let dayStreak;
    if (i < currentStreak) {
      dayStreak = currentStreak - i;
    } else {
      dayStreak = Math.max(0, Math.floor((currentStreak - i) / 2));
    }
    streaks.push(dayStreak);

    if (dayStreak === 3) {
      milestones.push({ name: '3d Vault', value: '3d 🎁', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 7) {
      milestones.push({ name: '7d Trophy', value: '7d 🏆', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 14) {
      milestones.push({ name: '14d Master', value: '14d 🌟', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 30) {
      milestones.push({ name: '30d Legend', value: '30d 👑', coord: [dates.length - 1, dayStreak] });
    }

    let earned;
    if (approvedOrCompleted.length > 0) {
      const pts = approvedOrCompleted.reduce((sum, l) => sum + (Number(l.pointsAwarded) || 0), 0);
      earned = pts * screenTimeRate;
    } else {
      earned = Math.round(rate * 0.45 * screenTimeRate);
    }
    earnedMinutes.push(earned);

    let redeemed;
    if (i === 0) {
      redeemed = targetKids.reduce((acc, h) => acc + (Number(h.screenTimeUsedToday) || 0), 0);
      if (redeemed === 0 && earned > 20) redeemed = 15;
    } else {
      const ledgerOnDay = ledgerLogs.filter(entry => {
        if (!entry.action || !entry.action.toLowerCase().includes('screen')) return false;
        if (selectedKidId !== 'all' && entry.kid && primaryKid.name && !entry.kid.includes(primaryKid.name)) return false;
        return true;
      });
      if (ledgerOnDay.length > 0) {
        redeemed = 30;
      } else {
        redeemed = Math.min(dailyCap, Math.round(earned * 0.7));
      }
    }
    redeemedMinutes.push(redeemed);
    netBalance.push(earned - redeemed);
  }

  if (milestones.length === 0 && currentStreak >= 3) {
    milestones.push({
      name: 'Active Streak',
      value: `${currentStreak}d 🔥`,
      coord: [dates.length - 1, currentStreak]
    });
  }

  return {
    routine: {
      dates,
      completionRates,
      streaks,
      milestones,
      is30d: daysCount === 30
    },
    screenTime: {
      dates,
      earnedMinutes,
      redeemedMinutes,
      netBalance,
      dailyCap,
      is30d: daysCount === 30
    }
  };
}

function buildSyntheticDataset(completionCount, ledgerCount) {
  const heroes = [
    {
      id: 'hero_leo',
      name: 'Leo Explorer',
      role: 'Dino Knight',
      streak: 14,
      points: 120,
      coins: 350,
      screenTimeUsedToday: 25,
      dailyMaxScreenTime: 60,
      screenTimeRate: 2
    },
    {
      id: 'hero_maya',
      name: 'Maya Star',
      role: 'Star Wizard',
      streak: 7,
      points: 95,
      coins: 280,
      screenTimeUsedToday: 0,
      dailyMaxScreenTime: 90,
      screenTimeRate: 3
    }
  ];

  const now = new Date();
  const statuses = ['approved', 'completed', 'pending', 'rejected'];
  const completionLogs = [];

  for (let i = 0; i < completionCount; i++) {
    const daysAgo = i % 35; // spread across 35 days (includes out-of-window days)
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 9 + (i % 10), i % 60);
    const heroId = i % 11 === 0 ? '' : (i % 2 === 0 ? 'hero_leo' : 'hero_maya');
    const status = statuses[i % statuses.length];
    const pointsAwarded = 5 + (i % 15);
    const mode = i % 5;

    if (mode === 0) {
      completionLogs.push({ id: `c_${i}`, heroId, status, pointsAwarded, completedAt: d.toISOString() });
    } else if (mode === 1) {
      completionLogs.push({ id: `c_${i}`, heroId, status, pointsAwarded, timestamp: d.getTime() });
    } else if (mode === 2) {
      completionLogs.push({
        id: `c_${i}`,
        heroId,
        status,
        pointsAwarded,
        dateString: `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`
      });
    } else if (mode === 3) {
      completionLogs.push({
        id: `c_${i}`,
        heroId,
        status,
        pointsAwarded,
        completedAt: 'not-a-valid-date',
        dateString: d.toLocaleDateString('en-US')
      });
    } else {
      completionLogs.push({
        id: `c_${i}`,
        heroId,
        status,
        pointsAwarded,
        completedAt: d.toISOString(),
        dateString: `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`
      });
    }
  }

  const ledgerLogs = [];
  for (let i = 0; i < ledgerCount; i++) {
    const isScreen = i === ledgerCount - 1; // put matching screen entry at the very end for worst-case O(L)
    ledgerLogs.push({
      id: `l_${i}`,
      action: isScreen ? 'Redeemed Screen Time' : 'Completed Chore',
      kid: i % 2 === 0 ? 'Leo Explorer' : 'Maya Star',
      delta: isScreen ? -30 : 10
    });
  }

  return { heroes, selectedHero: heroes[0], completionLogs, ledgerLogs };
}

function createCountingArrayProxy(arr) {
  const indexAccessCounts = new Map();
  let totalElementReads = 0;
  const proxy = new Proxy(arr, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        const idx = Number(prop);
        totalElementReads += 1;
        indexAccessCounts.set(idx, (indexAccessCounts.get(idx) || 0) + 1);
      }
      return Reflect.get(target, prop, receiver);
    }
  });
  return {
    proxy,
    getTotalReads: () => totalElementReads,
    getMaxPerElement: () => {
      let max = 0;
      for (const count of indexAccessCounts.values()) {
        if (count > max) max = count;
      }
      return max;
    },
    reset: () => {
      totalElementReads = 0;
      indexAccessCounts.clear();
    }
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

const originalState = {
  heroes: store.state.heroes,
  selectedHero: store.state.selectedHero,
  taskCompletionLogs: store.state.taskCompletionLogs,
  taskLedgerLogs: store.state.taskLedgerLogs
};

function restoreStore() {
  store.state.heroes = originalState.heroes;
  store.state.selectedHero = originalState.selectedHero;
  store.state.taskCompletionLogs = originalState.taskCompletionLogs;
  store.state.taskLedgerLogs = originalState.taskLedgerLogs;
}

async function run() {
  // 1. Exact output parity across matrix of inputs
  await test('Exact output parity against baseline across 7d/30d, all/single kid, empty logs, dateString-only, and mixed statuses', () => {
    const dataset = buildSyntheticDataset(120, 40);
    store.state.heroes = dataset.heroes;
    store.state.selectedHero = dataset.selectedHero;
    store.state.taskCompletionLogs = dataset.completionLogs;
    store.state.taskLedgerLogs = dataset.ledgerLogs;

    for (const kidId of ['all', 'hero_leo', 'hero_maya', 'unknown_kid']) {
      for (const timeframe of ['7d', '30d']) {
        const expected = baselineAggregateMetrics(store.getState(), kidId, timeframe);
        const actual = aggregateMetrics(kidId, timeframe);
        assert.deepStrictEqual(actual, expected, `Parity mismatch for kid=${kidId}, timeframe=${timeframe}`);
      }
    }

    // Empty logs case
    store.state.taskCompletionLogs = [];
    store.state.taskLedgerLogs = [];
    for (const kidId of ['all', 'hero_leo']) {
      for (const timeframe of ['7d', '30d']) {
        const expected = baselineAggregateMetrics(store.getState(), kidId, timeframe);
        const actual = aggregateMetrics(kidId, timeframe);
        assert.deepStrictEqual(actual, expected, `Empty-log parity mismatch for kid=${kidId}, timeframe=${timeframe}`);
      }
    }

    // dateString-only logs with mixed statuses
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    store.state.taskCompletionLogs = [
      { heroId: 'hero_leo', status: 'approved', pointsAwarded: 12, dateString: `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}` },
      { heroId: 'hero_leo', status: 'completed', pointsAwarded: 8, dateString: yesterday.toLocaleDateString('en-US') },
      { heroId: 'hero_leo', status: 'pending', pointsAwarded: 50, dateString: `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}` },
      { heroId: 'hero_maya', status: 'approved', pointsAwarded: 20, dateString: 'invalid-date-string' }
    ];
    for (const kidId of ['all', 'hero_leo', 'hero_maya']) {
      const expected = baselineAggregateMetrics(store.getState(), kidId, '7d');
      const actual = aggregateMetrics(kidId, '7d');
      assert.deepStrictEqual(actual, expected, `dateString-only parity mismatch for kid=${kidId}`);
    }
  });

  // 2. Single-pass complexity: visits each completion log at most once and each ledger log at most once
  await test('Single-pass complexity: visits each taskCompletionLogs and taskLedgerLogs entry at most once per call', () => {
    const dataset = buildSyntheticDataset(300, 300);
    const completionSpy = createCountingArrayProxy(dataset.completionLogs);
    const ledgerSpy = createCountingArrayProxy(dataset.ledgerLogs);

    store.state.heroes = dataset.heroes;
    store.state.selectedHero = dataset.selectedHero;
    store.state.taskCompletionLogs = completionSpy.proxy;
    store.state.taskLedgerLogs = ledgerSpy.proxy;

    for (const timeframe of ['7d', '30d']) {
      completionSpy.reset();
      ledgerSpy.reset();
      aggregateMetrics('all', timeframe);

      assert.strictEqual(
        completionSpy.getMaxPerElement(),
        1,
        `Expected each completion log to be visited at most once in ${timeframe} mode (got max ${completionSpy.getMaxPerElement()})`
      );
      assert.strictEqual(
        completionSpy.getTotalReads(),
        300,
        `Expected exactly 300 completion log reads in ${timeframe} mode (got ${completionSpy.getTotalReads()})`
      );
      assert.strictEqual(
        ledgerSpy.getMaxPerElement(),
        1,
        `Expected each ledger log to be visited at most once in ${timeframe} mode (got max ${ledgerSpy.getMaxPerElement()})`
      );
      assert.ok(
        ledgerSpy.getTotalReads() <= 300,
        `Expected <= 300 ledger reads in ${timeframe} mode (got ${ledgerSpy.getTotalReads()})`
      );
    }

    // Verify early exit when a matching screen ledger entry is at index 0
    const earlyLedger = [
      { id: 'l_first', action: 'Screen Time Redeemed', kid: 'Leo Explorer' },
      ...dataset.ledgerLogs
    ];
    const earlyLedgerSpy = createCountingArrayProxy(earlyLedger);
    store.state.taskLedgerLogs = earlyLedgerSpy.proxy;
    aggregateMetrics('all', '30d');
    assert.strictEqual(
      earlyLedgerSpy.getTotalReads(),
      1,
      `Expected early exit after 1 ledger read when first entry matches (got ${earlyLedgerSpy.getTotalReads()})`
    );
  });

  // 3. Double-call regression test: renderAnalyticsChartsSection + initAnalyticsCharts runs aggregation ONCE
  await test('Single execution per render: renderAnalyticsChartsSection + initAnalyticsCharts aggregates once, not twice', async () => {
    const dataset = buildSyntheticDataset(60, 20);
    const completionSpy = createCountingArrayProxy(dataset.completionLogs);
    const ledgerSpy = createCountingArrayProxy(dataset.ledgerLogs);

    store.state.heroes = dataset.heroes;
    store.state.selectedHero = dataset.selectedHero;
    store.state.taskCompletionLogs = completionSpy.proxy;
    store.state.taskLedgerLogs = ledgerSpy.proxy;

    let setOptionCalls = 0;
    setEchartsLoaderForTest(() => ({
      init: () => ({
        setOption: () => { setOptionCalls += 1; },
        resize: () => {},
        dispose: () => {}
      })
    }));

    const html = renderAnalyticsChartsSection('all', '30d');
    document.body.innerHTML = html;
    assert.strictEqual(completionSpy.getTotalReads(), 60, 'renderAnalyticsChartsSection should scan completion logs once');

    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '30d' });
    await flushMicrotasks();

    assert.strictEqual(setOptionCalls, 2, 'Both ECharts instances should still receive setOption');
    assert.strictEqual(
      completionSpy.getTotalReads(),
      60,
      `initAnalyticsCharts must reuse render-cycle metrics instead of re-aggregating (got ${completionSpy.getTotalReads()} reads)`
    );
    assert.strictEqual(
      ledgerSpy.getMaxPerElement(),
      1,
      `Ledger logs must not be re-scanned during initAnalyticsCharts (got max ${ledgerSpy.getMaxPerElement()} visits per entry)`
    );

    // Full ParentPortalView render + attachParentPortalListeners on analytics tab
    completionSpy.reset();
    ledgerSpy.reset();
    setOptionCalls = 0;
    setActiveAdminTab('analytics');
    document.body.innerHTML = renderParentPortalView();
    const completionReadsAfterRender = completionSpy.getTotalReads();
    const ledgerReadsAfterRender = ledgerSpy.getTotalReads();
    assert.ok(completionReadsAfterRender >= 60, 'renderParentPortalView must run initial analytics aggregation');

    attachParentPortalListeners();
    await flushMicrotasks();

    assert.strictEqual(setOptionCalls, 2, 'ParentPortalView analytics render must draw both charts');
    assert.strictEqual(
      completionSpy.getTotalReads(),
      completionReadsAfterRender,
      `attachParentPortalListeners/initAnalyticsCharts must reuse render metrics with 0 extra completion log reads (before=${completionReadsAfterRender}, after=${completionSpy.getTotalReads()})`
    );
    assert.strictEqual(
      ledgerSpy.getTotalReads(),
      ledgerReadsAfterRender,
      `attachParentPortalListeners/initAnalyticsCharts must reuse render metrics with 0 extra ledger reads (before=${ledgerReadsAfterRender}, after=${ledgerSpy.getTotalReads()})`
    );
  });

  // 4. Direct call, explicit metrics, mismatch, dispose, and retry fallback behavior
  await test('Fallback behavior: direct init, explicit metrics, mismatched args, dispose, and retry after load failure', async () => {
    const dataset = buildSyntheticDataset(40, 10);
    const completionSpy = createCountingArrayProxy(dataset.completionLogs);
    store.state.heroes = dataset.heroes;
    store.state.selectedHero = dataset.selectedHero;
    store.state.taskCompletionLogs = completionSpy.proxy;
    store.state.taskLedgerLogs = dataset.ledgerLogs;

    setEchartsLoaderForTest(() => ({
      init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
    }));

    // Mount containers once
    document.body.innerHTML = renderAnalyticsChartsSection('all', '7d');
    disposeAnalyticsCharts(); // clears pendingRenderMetrics
    completionSpy.reset();

    // 4a. Direct initAnalyticsCharts without prior render -> computes fresh metrics (1 pass)
    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
    await flushMicrotasks();
    assert.strictEqual(completionSpy.getTotalReads(), 40, 'Direct initAnalyticsCharts must fall back to aggregateMetrics');

    // 4b. Explicit precomputed metrics -> 0 aggregation passes
    const precomputed = aggregateMetrics('all', '7d');
    completionSpy.reset();
    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d', metrics: precomputed });
    await flushMicrotasks();
    assert.strictEqual(completionSpy.getTotalReads(), 0, 'Explicit metrics argument must skip aggregateMetrics');

    // 4c. Mismatched (selectedKidId, timeframe) -> computes fresh metrics
    document.body.innerHTML = renderAnalyticsChartsSection('all', '7d');
    completionSpy.reset();
    await initAnalyticsCharts({ selectedKidId: 'hero_leo', timeframe: '30d' });
    await flushMicrotasks();
    assert.strictEqual(completionSpy.getTotalReads(), 40, 'Mismatched (kid, timeframe) must compute fresh metrics');

    // 4d. Retry after loadEcharts failure -> computes fresh metrics on retry
    let loadAttempts = 0;
    setEchartsLoaderForTest(async () => {
      loadAttempts += 1;
      if (loadAttempts === 1) throw new Error('Simulated chunk failure');
      return {
        init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
      };
    });

    document.body.innerHTML = renderAnalyticsChartsSection('all', '7d');
    await initAnalyticsCharts({ selectedKidId: 'all', timeframe: '7d' });
    await flushMicrotasks();
    assert.strictEqual(loadAttempts, 1, 'Initial load attempt should fail');

    completionSpy.reset();
    const retryBtn = document.getElementById('chart-routine-consistency')?.querySelector('.analytics-retry-charts-btn');
    assert.ok(retryBtn, 'Retry Charts button should be rendered on load failure');
    retryBtn.click();
    await flushMicrotasks();
    assert.strictEqual(loadAttempts, 2, 'Retry button should re-invoke loadEcharts');
    assert.strictEqual(
      completionSpy.getTotalReads(),
      40,
      `Retry after chart load failure must compute fresh metrics (got ${completionSpy.getTotalReads()} reads)`
    );
  });

  // 5. Repeatable before-and-after benchmark at 300/300 and 500/500 logs in 30-day mode
  await test('Benchmark regression: 30-day per-render aggregation at 300/300 and 500/500 logs is < 1ms and >= 50x faster with identical output', () => {
    for (const size of [300, 500]) {
      const dataset = buildSyntheticDataset(size, size);
      store.state.heroes = dataset.heroes;
      store.state.selectedHero = dataset.selectedHero;
      store.state.taskCompletionLogs = dataset.completionLogs;
      store.state.taskLedgerLogs = dataset.ledgerLogs;

      const state = store.getState();
      const baselineOut = baselineAggregateMetrics(state, 'all', '30d');
      const optimizedOut = aggregateMetrics('all', '30d');
      assert.strictEqual(
        JSON.stringify(optimizedOut),
        JSON.stringify(baselineOut),
        `Benchmark output JSON must match baseline at ${size}/${size} logs`
      );

      // Warmup
      for (let w = 0; w < 3; w++) {
        baselineAggregateMetrics(state, 'all', '30d');
        aggregateMetrics('all', '30d');
      }

      const baselineSamples = [];
      const optimizedSamples = [];
      const iterations = 15;

      for (let i = 0; i < iterations; i++) {
        // Baseline: called twice per render (renderAnalyticsChartsSection + drawAnalyticsCharts)
        const t0 = performance.now();
        baselineAggregateMetrics(state, 'all', '30d');
        baselineAggregateMetrics(state, 'all', '30d');
        baselineSamples.push(performance.now() - t0);

        // Optimized: called once per render (shared with drawAnalyticsCharts)
        const t1 = performance.now();
        aggregateMetrics('all', '30d');
        optimizedSamples.push(performance.now() - t1);
      }

      const baselineMedianMs = median(baselineSamples);
      const optimizedMedianMs = median(optimizedSamples);
      const speedup = baselineMedianMs / Math.max(optimizedMedianMs, 0.0001);

      console.log(
        `     📊 ${size}/${size} logs (30d): baseline 2x=${baselineMedianMs.toFixed(3)}ms, optimized 1x=${optimizedMedianMs.toFixed(3)}ms, speedup=${speedup.toFixed(1)}x`
      );

      assert.ok(
        optimizedMedianMs < 1.0,
        `Expected optimized 30d aggregation at ${size}/${size} logs to be < 1ms (got ${optimizedMedianMs.toFixed(3)}ms)`
      );
      assert.ok(
        speedup >= 50,
        `Expected at least 50x speedup at ${size}/${size} logs (got ${speedup.toFixed(1)}x)`
      );
    }
  });
}

try {
  await run();
} finally {
  disposeAnalyticsCharts();
  setEchartsLoaderForTest(null);
  restoreStore();
}

console.log('\n=============================================');
console.log(`PERF VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================\n');

process.exit(failed > 0 ? 1 : 0);
