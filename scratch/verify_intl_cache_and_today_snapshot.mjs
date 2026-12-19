import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import './setup_mock_env.js';

const { store } = await import('../src/state/store.js');
const { dayKey } = await import('../shared/familyInsights.js');
const { renderDashboardView, buildProactiveCheckinPayload } = await import('../src/views/DashboardView.js');
const { renderWorldAdventureMapView } = await import('../src/views/WorldAdventureMapView.js');
const { renderBedtimeStoryView } = await import('../src/views/BedtimeStoryView.js');

console.log('🧪 Running verify_intl_cache_and_today_snapshot.mjs...');

// ---------------------------------------------------------------------------
// Helper: spy on Intl.DateTimeFormat constructions
// ---------------------------------------------------------------------------
const OriginalDateTimeFormat = Intl.DateTimeFormat;
let dtfConstructCount = 0;

function withDtfSpy(fn) {
  dtfConstructCount = 0;
  const SpyDTF = new Proxy(OriginalDateTimeFormat, {
    construct(target, args, newTarget) {
      dtfConstructCount += 1;
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, thisArg, args) {
      dtfConstructCount += 1;
      return Reflect.apply(target, thisArg, args);
    }
  });
  Intl.DateTimeFormat = SpyDTF;
  try {
    return fn();
  } finally {
    Intl.DateTimeFormat = OriginalDateTimeFormat;
  }
}

// Helper: count how many times elements of an array are accessed via Proxy
function createScanCountingArray(items) {
  let elementReads = 0;
  const proxy = new Proxy(items, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^(0|[1-9]\d*)$/.test(prop)) {
        elementReads += 1;
      }
      return Reflect.get(target, prop, receiver);
    }
  });
  return {
    proxy,
    getElementReads: () => elementReads,
    reset: () => { elementReads = 0; }
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// ---------------------------------------------------------------------------
// 1. Store schema key count guard (must remain exactly 77, including transient feedbackNotice)
// ---------------------------------------------------------------------------
const initialStateKeys = Object.keys(store.getState());
assert.equal(
  initialStateKeys.length,
  77,
  `Expected store.getState() to have exactly 77 keys, got ${initialStateKeys.length}`
);
console.log('✅ Store state key count baseline: 77');

// ---------------------------------------------------------------------------
// 2. Intl.DateTimeFormat caching in store.householdDayKey and familyInsights.dayKey
// ---------------------------------------------------------------------------
const sampleTs = Date.UTC(2026, 5, 15, 2, 30, 0); // 2026-06-15T02:30:00Z

// 2a. store.householdDayKey valid timezone caching
store.state.parentSettings = { ...(store.state.parentSettings || {}), timeZone: 'America/Chicago' };
const expectedChicago = new OriginalDateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(sampleTs));
const chicagoResults = withDtfSpy(() => {
  const out = [];
  for (let i = 0; i < 50; i++) {
    out.push(store.householdDayKey(sampleTs));
  }
  return out;
});
assert.equal(chicagoResults[0], expectedChicago, 'householdDayKey should match Intl en-CA output for America/Chicago');
assert.ok(chicagoResults.every((r) => r === expectedChicago), 'householdDayKey should return consistent YYYY-MM-DD');
assert.equal(dtfConstructCount, 1, `Expected 1 Intl.DateTimeFormat construction for America/Chicago, got ${dtfConstructCount}`);

// 2b. store.householdDayKey invalid timezone fallback + caching
store.state.parentSettings.timeZone = 'Invalid/Zone_Regression_Test';
const expectedDefault = new OriginalDateTimeFormat('en-CA').format(new Date(sampleTs));
const invalidStoreResults = withDtfSpy(() => {
  const out = [];
  for (let i = 0; i < 50; i++) {
    out.push(store.householdDayKey(sampleTs));
  }
  return out;
});
assert.ok(invalidStoreResults.every((r) => r === expectedDefault), 'householdDayKey should fall back to default formatter on invalid timeZone');
assert.ok(dtfConstructCount <= 2, `Expected at most 2 DTF constructions on repeated invalid timeZone, got ${dtfConstructCount}`);

// 2c. Bounded cache under many arbitrary invalid timeZones
for (let i = 0; i < 100; i++) {
  store.state.parentSettings.timeZone = `Invalid/Flood_${i}`;
  assert.equal(store.householdDayKey(sampleTs), expectedDefault);
}
// Restore a valid timezone for remaining tests
store.state.parentSettings.timeZone = 'America/New_York';

// 2d. shared/familyInsights.js dayKey valid timezone caching
const expectedTokyo = (() => {
  const parts = new OriginalDateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(sampleTs));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
})();

const tokyoResults = withDtfSpy(() => {
  const out = [];
  for (let i = 0; i < 50; i++) {
    out.push(dayKey(sampleTs, 'Asia/Tokyo'));
  }
  return out;
});
assert.ok(tokyoResults.every((r) => r === expectedTokyo), 'familyInsights.dayKey should match YYYY-MM-DD for Asia/Tokyo');
assert.equal(dtfConstructCount, 1, `Expected 1 DTF construction for Asia/Tokyo in familyInsights.dayKey, got ${dtfConstructCount}`);

// 2e. shared/familyInsights.js dayKey invalid timezone ISO fallback + caching
const expectedIso = new Date(sampleTs).toISOString().slice(0, 10);
const invalidDayKeyResults = withDtfSpy(() => {
  const out = [];
  for (let i = 0; i < 50; i++) {
    out.push(dayKey(sampleTs, 'Invalid/Insights_Zone_Test'));
  }
  return out;
});
assert.ok(invalidDayKeyResults.every((r) => r === expectedIso), 'familyInsights.dayKey should fall back to ISO slice on invalid timeZone');
assert.equal(dtfConstructCount, 1, `Expected 1 DTF construction on repeated invalid timeZone in dayKey, got ${dtfConstructCount}`);

console.log('✅ Intl.DateTimeFormat caching verified for store.householdDayKey and familyInsights.dayKey');

// ---------------------------------------------------------------------------
// 3. Snapshot parity across multi-kid, alias groups, pending, approved, rejected
// ---------------------------------------------------------------------------
const nowMs = Date.now();
const todayIso = new Date(nowMs).toISOString();
const yesterdayIso = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();

const heroA = {
  id: 'hero_alpha',
  name: 'Alpha',
  level: 4,
  xp: 120,
  xpNext: 300,
  streak: 5,
  coins: 150,
  points: 80,
  stars: 12,
  age: 7,
  title: 'Star Scout',
  avatar: 'assets/hero.png',
  hasChosenStarterPet: true,
  unlockedPetIds: ['pet_1'],
  onboardingCompleted: true,
  dentalHabits: {}
};
const heroB = {
  ...heroA,
  id: 'hero_beta',
  name: 'Beta'
};

store.state.heroes = [heroA, heroB];
store.state.selectedHero = heroA;
store.completeOnboarding({ save: false });
store.state.lastBrushedEvening = '';

// Newest-first taskCompletionLogs fixture
const parityLogs = [
  // hero_alpha: bedtime_brush completed via alias 'wp_night_teeth' (approved)
  { id: 'log_1', heroId: 'hero_alpha', taskId: 'wp_night_teeth', taskTitle: 'Night Brush', status: 'approved', completedAt: todayIso },
  // hero_alpha: clean_room rejected newest, with an older approved entry today -> Needs Redo!
  { id: 'log_2', heroId: 'hero_alpha', taskId: 'clean_room', taskTitle: 'Clean Room', status: 'rejected', completedAt: todayIso },
  { id: 'log_3', heroId: 'hero_alpha', taskId: 'wp_tidy_room', taskTitle: 'Tidy Room', status: 'approved', completedAt: todayIso },
  // hero_alpha: make_bed rejected newest, BUT has a pending approval -> pending suppresses Needs Redo!
  { id: 'log_4', heroId: 'hero_alpha', taskId: 'make_bed', taskTitle: 'Make Bed', status: 'rejected', completedAt: todayIso },
  { id: 'log_5', heroId: 'hero_alpha', taskId: 'wp_wake_up', taskTitle: 'Wake Up', status: 'approved', completedAt: todayIso },
  // hero_alpha: drink_water approved newest, older rejected today -> NOT Needs Redo, 1 completion
  { id: 'log_6', heroId: 'hero_alpha', taskId: 'drink_water', taskTitle: 'Drink Water', status: 'approved', completedAt: todayIso },
  { id: 'log_7', heroId: 'hero_alpha', taskId: 'water', taskTitle: 'Drink Water', status: 'rejected', completedAt: todayIso },
  // hero_alpha: yesterday log for homework -> should not count today
  { id: 'log_8', heroId: 'hero_alpha', taskId: 'homework', taskTitle: 'Homework', status: 'approved', completedAt: yesterdayIso },
  // hero_beta: exercise approved today -> must NOT bleed into hero_alpha
  { id: 'log_9', heroId: 'hero_beta', taskId: 'exercise', taskTitle: 'Exercise', status: 'approved', completedAt: todayIso }
];

store.state.taskCompletionLogs = parityLogs;
store.state.pendingApprovals = [
  { id: 'pend_1', kidId: 'hero_alpha', taskId: 'wp_wake_up', status: 'pending', timestamp: todayIso },
  { id: 'pend_2', kidId: 'hero_beta', taskId: 'clean_room', status: 'pending', timestamp: todayIso }
];

const tasksToCheck = [
  'bedtime_brush',
  'brush_teeth_pm',
  'wp_night_teeth',
  'clean_room',
  'wp_tidy_room',
  'make_bed',
  'wp_wake_up',
  'drink_water',
  'water',
  'homework',
  'exercise',
  'nonexistent_task'
];

for (const hero of [heroA, heroB]) {
  const snap = store.getTodayTaskStatusSnapshot(hero.id, nowMs);
  for (const taskId of tasksToCheck) {
    assert.equal(
      snap.isPending(taskId),
      store.isTaskPendingApproval(taskId, hero.id),
      `isPending mismatch for ${hero.id} / ${taskId}`
    );
    assert.equal(
      snap.isNeedsRedo(taskId),
      store.isTaskNeedsRedo(taskId, hero.id),
      `isNeedsRedo mismatch for ${hero.id} / ${taskId}`
    );
    assert.deepEqual(
      snap.getCompletionsToday(taskId, false),
      store.getTaskCompletionsToday(taskId, hero.id, false),
      `getCompletionsToday(false) mismatch for ${hero.id} / ${taskId}`
    );
    assert.deepEqual(
      snap.getCompletionsToday(taskId, true),
      store.getTaskCompletionsToday(taskId, hero.id, true),
      `getCompletionsToday(true) mismatch for ${hero.id} / ${taskId}`
    );
  }
}

// Specific semantic checks
const snapA = store.getTodayTaskStatusSnapshot(heroA.id, nowMs);
const snapB = store.getTodayTaskStatusSnapshot(heroB.id, nowMs);

assert.equal(snapA.getCompletionsToday('brush_teeth_pm').length, 1, 'Alias brush_teeth_pm should see wp_night_teeth completion');
assert.equal(snapA.isNeedsRedo('wp_tidy_room'), true, 'Newest-first rejected clean_room should trigger Needs Redo for alias wp_tidy_room');
assert.equal(snapA.getCompletionsToday('clean_room', false).length, 0, 'Needs Redo should suppress non-rejected completions');
assert.equal(snapA.getCompletionsToday('clean_room', true).length, 2, 'includeRejected=true should return all logs today');
assert.equal(snapA.isPending('make_bed'), true, 'Pending wp_wake_up should match alias make_bed');
assert.equal(snapA.isNeedsRedo('make_bed'), false, 'Pending approval must suppress Needs Redo');
assert.equal(snapA.getCompletionsToday('make_bed', false).length, 1, 'Suppressed Needs Redo should still expose approved log');
assert.equal(snapA.isNeedsRedo('drink_water'), false, 'Newer approved log should clear older rejected Needs Redo');
assert.equal(snapA.getCompletionsToday('drink_water', false).length, 1);
assert.equal(snapA.getCompletionsToday('exercise').length, 0, 'Sibling hero_beta completion must not bleed into hero_alpha');
assert.equal(snapB.getCompletionsToday('exercise').length, 1, 'hero_beta should see its own exercise completion');
assert.equal(snapB.isPending('clean_room'), true, 'hero_beta pending clean_room should not affect hero_alpha');
assert.equal(snapA.isPending('clean_room'), false, 'hero_alpha should not see hero_beta pending clean_room');

// Single-argument heroId overload of getTaskCompletionsToday
const allHeroAToday = store.getTaskCompletionsToday(heroA.id);
assert.equal(allHeroAToday.length, 4, `Single-arg getTaskCompletionsToday(heroId) should return 4 non-rejected logs for heroA, got ${allHeroAToday.length}`);
assert.deepEqual(allHeroAToday, snapA.getCompletionsToday(null, false));

// Zero stale cache: in-place mutation immediately reflected on next snapshot
store.state.taskCompletionLogs.unshift({
  id: 'log_10',
  heroId: 'hero_alpha',
  taskId: 'drink_water',
  taskTitle: 'Drink Water',
  status: 'rejected',
  completedAt: todayIso
});
const snapAAfterMutation = store.getTodayTaskStatusSnapshot(heroA.id, nowMs);
assert.equal(snapAAfterMutation.isNeedsRedo('drink_water'), true, 'Fresh snapshot must immediately reflect in-place log mutation');
store.state.taskCompletionLogs.shift();

console.log('✅ Snapshot parity, alias groups, multi-kid isolation, and single-arg overload verified');

// ---------------------------------------------------------------------------
// 4. View rendering parity & single-scan guards
// ---------------------------------------------------------------------------
// Build a realistic 25-task / 200-log workload
const habitIslands = [];
const taskForest = [];
const aiQuests = [];
const knownIds = ['drink_water', 'morning_brush', 'make_bed', 'clean_room', 'homework', 'exercise', 'bedtime_brush', 'sleep_on_time'];

for (let i = 0; i < 8; i++) {
  habitIslands.push({
    id: knownIds[i],
    title: `Habit ${i + 1}`,
    desc: 'Daily habit',
    icon: 'star',
    coins: 15,
    points: 5,
    timeWindow: 'Daily'
  });
}
for (let i = 0; i < 12; i++) {
  taskForest.push({
    id: `chore_bench_${i}`,
    title: `Chore ${i + 1}`,
    desc: 'Daily chore',
    icon: 'check_circle',
    coins: 20,
    points: 10,
    timeWindow: 'Afternoon'
  });
}
for (let i = 0; i < 5; i++) {
  aiQuests.push({
    id: `ai_quest_${i}`,
    title: `Spark Quest ${i + 1}`,
    description: 'Fun quest',
    icon: 'auto_awesome',
    coins: 25,
    points: 10,
    timeWindow: 'Daily',
    completed: false
  });
}

store.state.habitIslands = habitIslands;
store.state.taskForest = taskForest;
store.state.aiQuests = aiQuests;
store.state.heroAiQuestsMap = { [heroA.id]: aiQuests };

const benchLogs = [
  ...parityLogs,
  { id: 'log_ai_0', heroId: heroA.id, taskId: 'ai_quest_0', taskTitle: 'Spark Quest 1', status: 'approved', completedAt: todayIso }
];
while (benchLogs.length < 200) {
  const idx = benchLogs.length;
  const isToday = idx % 4 === 0;
  benchLogs.push({
    id: `bench_log_${idx}`,
    heroId: idx % 5 === 0 ? heroB.id : heroA.id,
    taskId: idx % 2 === 0 ? `chore_bench_${idx % 12}` : `ai_quest_${idx % 5}`,
    taskTitle: `Bench Task ${idx}`,
    status: idx % 11 === 0 ? 'rejected' : 'approved',
    completedAt: isToday ? todayIso : yesterdayIso
  });
}

// 4a. DashboardView single-scan guard + HTML badges
const dashCounter = createScanCountingArray(benchLogs);
store.state.taskCompletionLogs = dashCounter.proxy;

// Cold render for default familyInsights timezone constructs at most 1 formatter
store.householdDayKey(nowMs);
const dashHtml = withDtfSpy(() => renderDashboardView());
assert.ok(dtfConstructCount <= 1, `Expected at most 1 DTF construction on first DashboardView render, got ${dtfConstructCount}`);
assert.ok(
  dashCounter.getElementReads() <= benchLogs.length,
  `Expected at most 1 full scan (${benchLogs.length} reads) of taskCompletionLogs in renderDashboardView, got ${dashCounter.getElementReads()}`
);
// Warm second render constructs 0 formatters and still scans logs at most once
dashCounter.reset();
withDtfSpy(() => renderDashboardView());
assert.equal(dtfConstructCount, 0, `Expected 0 DTF constructions on warm DashboardView render, got ${dtfConstructCount}`);
assert.ok(
  dashCounter.getElementReads() <= benchLogs.length,
  `Expected at most 1 full scan (${benchLogs.length} reads) on warm renderDashboardView, got ${dashCounter.getElementReads()}`
);
assert.ok(dashHtml.includes('Pending Parent'), 'DashboardView should render Pending Parent badge');
assert.ok(dashHtml.includes('Needs Redo'), 'DashboardView should render Needs Redo badge');
assert.ok(dashHtml.includes('Done 1x today'), 'DashboardView should render Done 1x today badge');
assert.ok(dashHtml.includes('Verified'), 'DashboardView should render Verified badge for AI Spark Quest');

// Also check buildProactiveCheckinPayload single-scan guard
dashCounter.reset();
const checkinPayload = buildProactiveCheckinPayload(store.getState(), new Date(nowMs));
assert.ok(
  dashCounter.getElementReads() <= benchLogs.length,
  `Expected at most 1 full scan in buildProactiveCheckinPayload, got ${dashCounter.getElementReads()}`
);
assert.ok(checkinPayload.completedQuestsCount >= 1, 'Proactive checkin payload should count completed waypoints');

// 4b. WorldAdventureMapView single-scan guard + HTML badges
const mapCounter = createScanCountingArray(benchLogs);
store.state.taskCompletionLogs = mapCounter.proxy;
const mapHtml = withDtfSpy(() => renderWorldAdventureMapView());
assert.equal(dtfConstructCount, 0, `Expected 0 DTF constructions on warm WorldAdventureMapView render, got ${dtfConstructCount}`);
assert.ok(
  mapCounter.getElementReads() <= benchLogs.length,
  `Expected at most 1 full scan (${benchLogs.length} reads) of taskCompletionLogs in renderWorldAdventureMapView, got ${mapCounter.getElementReads()}`
);
assert.ok(mapHtml.includes('Needs Redo'), 'WorldAdventureMapView should render Needs Redo indicator');

// 4c. BedtimeStoryView deduplicated alias guard (1 scan for adventure chips + 1 for bedtime_brush; would be 4 scans if 3 duplicate aliases were reverted)
const bedtimeLogsNotDone = benchLogs.filter((l) => l.taskId !== 'wp_night_teeth' && l.taskId !== 'bedtime_brush' && l.taskId !== 'brush_teeth_pm');
const bedtimeCounter = createScanCountingArray(bedtimeLogsNotDone);
store.state.taskCompletionLogs = bedtimeCounter.proxy;
const bedtimeHtmlNotDone = renderBedtimeStoryView();
assert.ok(
  bedtimeCounter.getElementReads() <= bedtimeLogsNotDone.length * 2,
  `Expected at most 2 full scans (${bedtimeLogsNotDone.length * 2} reads) in renderBedtimeStoryView, got ${bedtimeCounter.getElementReads()}`
);
assert.ok(typeof bedtimeHtmlNotDone === 'string' && bedtimeHtmlNotDone.length > 0);

// And verify BedtimeStoryView detects alias 'wp_night_teeth' when done
store.state.taskCompletionLogs = benchLogs;
const bedtimeHtmlDone = renderBedtimeStoryView();
assert.ok(bedtimeHtmlDone.includes('Sparkling Clean') || bedtimeHtmlDone.includes('check_circle'), 'BedtimeStoryView should reflect bedtime brush done via alias');

// Re-verify store key count is still 77 after all renders and snapshots
assert.equal(
  Object.keys(store.getState()).length,
  77,
  `Expected store.getState() to keep 77 keys after renders, got ${Object.keys(store.getState()).length}`
);
console.log('✅ View rendering parity, single-scan guards, and 77-key schema invariant verified');

// ---------------------------------------------------------------------------
// 5. Performance benchmark: 25 tasks & 200 logs
// ---------------------------------------------------------------------------
store.state.taskCompletionLogs = benchLogs;
const allBenchTasks = [...habitIslands, ...taskForest, ...aiQuests];
assert.equal(allBenchTasks.length, 25);
assert.equal(benchLogs.length, 200);

// Simulate pre-optimization uncached baseline work (uncached Intl + per-card scans)
function runUncachedBaselineWork() {
  const tz = store.state.parentSettings.timeZone;
  const uncachedDayKey = (when = Date.now()) => {
    const d = when instanceof Date ? when : new Date(when);
    return new OriginalDateTimeFormat('en-CA', { timeZone: tz }).format(d);
  };
  const uncachedNeedsRedo = (taskId, heroId) => {
    const targetIds = store.getTaskAliasGroup(taskId);
    const todayStr = uncachedDayKey();
    const logsToday = benchLogs.filter(
      (l) => targetIds.includes(l.taskId) && l.heroId === heroId && uncachedDayKey(l.completedAt || l.timestamp) === todayStr
    );
    return logsToday.length > 0 && logsToday[0].status === 'rejected' && !store.isTaskPendingApproval(taskId, heroId);
  };
  const uncachedCompletionsToday = (taskId, heroId) => {
    if (uncachedNeedsRedo(taskId, heroId)) return [];
    const todayStr = uncachedDayKey();
    const targetIds = store.getTaskAliasGroup(taskId);
    return benchLogs.filter(
      (l) => targetIds.includes(l.taskId) && l.heroId === heroId && l.status !== 'rejected' && uncachedDayKey(l.completedAt || l.timestamp) === todayStr
    );
  };
  let count = 0;
  for (const t of allBenchTasks) {
    store.isTaskPendingApproval(t.id, heroA.id);
    count += uncachedCompletionsToday(t.id, heroA.id).length;
    if (uncachedNeedsRedo(t.id, heroA.id)) count += 1;
  }
  return count;
}

// Warmup
for (let i = 0; i < 3; i++) {
  renderDashboardView();
}

const baselineSamples = [];
for (let i = 0; i < 7; i++) {
  const t0 = performance.now();
  runUncachedBaselineWork();
  baselineSamples.push(performance.now() - t0);
}

const optimizedSnapshotSamples = [];
for (let i = 0; i < 25; i++) {
  const t0 = performance.now();
  const snap = store.getTodayTaskStatusSnapshot(heroA.id, nowMs);
  let count = 0;
  for (const t of allBenchTasks) {
    snap.isPending(t.id);
    count += snap.getCompletionsToday(t.id).length;
    if (snap.isNeedsRedo(t.id)) count += 1;
  }
  if (count < 0) throw new Error('unreachable');
  optimizedSnapshotSamples.push(performance.now() - t0);
}

const optimizedSamples = [];
for (let i = 0; i < 25; i++) {
  const t0 = performance.now();
  renderDashboardView();
  optimizedSamples.push(performance.now() - t0);
}

const baselineMedianMs = median(baselineSamples);
const snapshotMedianMs = median(optimizedSnapshotSamples);
const optimizedMedianMs = median(optimizedSamples);
const snapshotSpeedup = baselineMedianMs / Math.max(snapshotMedianMs, 0.0001);
const speedup = baselineMedianMs / Math.max(optimizedMedianMs, 0.0001);

console.log(
  `📊 Benchmark (25 tasks, 200 logs): baseline=${baselineMedianMs.toFixed(3)}ms median, snapshot=${snapshotMedianMs.toFixed(3)}ms (${snapshotSpeedup.toFixed(1)}x), DashboardView=${optimizedMedianMs.toFixed(3)}ms (${speedup.toFixed(1)}x)`
);
// Use CI-resilient thresholds (shared GitHub Actions runners are slower and noisier than local dev CPUs);
// deterministic formatter-count and single-scan invariants are enforced in Sections 2 and 4 above.
assert.ok(
  optimizedMedianMs < baselineMedianMs,
  `Expected optimized DashboardView median (${optimizedMedianMs.toFixed(3)} ms) to be faster than uncached baseline (${baselineMedianMs.toFixed(3)} ms)`
);
assert.ok(
  snapshotSpeedup >= 10,
  `Expected at least 10x median speedup for snapshot over uncached baseline, got ${snapshotSpeedup.toFixed(1)}x`
);
assert.ok(
  speedup >= 5,
  `Expected at least 5x median speedup for full DashboardView render over uncached baseline, got ${speedup.toFixed(1)}x`
);

console.log('🎉 ALL verify_intl_cache_and_today_snapshot.mjs CHECKS PASSED!');
