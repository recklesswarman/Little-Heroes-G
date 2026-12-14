/**
 * scratch/verify_household_scoped_reads.mjs
 *
 * Verifies scoped read options and time-bounded task_logs queries in server/householdReader.js
 * and across all four backend callers:
 *   - server/fridgeService.js
 *   - server/mealsService.js
 *   - scripts/pi/weekly-report.mjs
 *   - scripts/pi/calendar-prep.mjs
 *
 * Covers:
 *   1. Exact Firestore document read counts & query filters (Admin SDK & REST fallback)
 *   2. Backward compatibility when scope options are omitted
 *   3. Legacy household preservation when subcollections are empty
 *   4. Timezone boundary safety for 24-hour buffered local midnight cutoffs
 *   5. Byte-identical output parity (scoped vs unscoped) for all four callers
 *   6. Regression guards failing if any caller omits minimal scope or touches bedtime_stories
 *   7. Benchmark with 1,000 historical task_logs + 200 bedtime_stories asserting >95% read reduction
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  fetchHousehold,
  fetchHouseholdWithAdmin,
  encodeFields,
  normalizeTaskLogsSince,
  startOfLocalDayMs
} from '../server/householdReader.js';
import { createFridgeHandler } from '../server/fridgeService.js';
import { createMealsHandlers } from '../server/mealsService.js';
import { runWeeklyReport } from '../scripts/pi/weekly-report.mjs';
import { runCalendarPrep, runCalendarCheck } from '../scripts/pi/calendar-prep.mjs';
import { upsertMealEntry } from '../shared/mealPlan.js';
import { parseMealViewer, DEFAULT_SCHOOL } from '../shared/schoolMenu.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-23T15:00:00.000Z'); // Mon Nov 23, 2026 10:00 AM EST
const CODE = 'SCOPED01';

/**
 * In-memory Admin Firestore mock that records every document read, subcollection access,
 * and where() query clause so we can assert exact Firestore read volume and query shapes.
 */
function createTrackedAdminDb({ rootDoc, walletSummary = null, subcollections = {} } = {}) {
  const stats = {
    rootReads: 0,
    walletSummaryReads: 0,
    subcollectionCalls: {},
    subcollectionDocReads: {},
    whereQueries: [],
    totalDocReads: 0
  };

  const reset = () => {
    stats.rootReads = 0;
    stats.walletSummaryReads = 0;
    stats.subcollectionCalls = {};
    stats.subcollectionDocReads = {};
    stats.whereQueries = [];
    stats.totalDocReads = 0;
  };

  const makeSnap = (docs) => ({
    empty: docs.length === 0,
    size: docs.length,
    docs: docs.map((d) => ({
      id: d.id,
      data: () => {
        const copy = { ...d };
        delete copy.id;
        return copy;
      }
    }))
  });

  const makeCollectionRef = (name, filters = []) => ({
    where(field, op, value) {
      return makeCollectionRef(name, [...filters, { field, op, value }]);
    },
    async get() {
      stats.subcollectionCalls[name] = (stats.subcollectionCalls[name] || 0) + 1;
      for (const f of filters) stats.whereQueries.push({ collection: name, ...f });
      let docs = subcollections[name] || [];
      for (const f of filters) {
        if (f.op === '>=') {
          docs = docs.filter((d) => typeof d[f.field] === 'string' && d[f.field] >= f.value);
        } else {
          throw new Error(`Unsupported mock operator: ${f.op}`);
        }
      }
      // Firestore charges 1 read per returned document (and 1 minimum for an empty query;
      // here we track returned document reads directly, plus subcollectionCalls for queries).
      stats.subcollectionDocReads[name] = (stats.subcollectionDocReads[name] || 0) + docs.length;
      stats.totalDocReads += docs.length;
      return makeSnap(docs);
    }
  });

  const adminDb = {
    collection(colName) {
      assert.equal(colName, 'households');
      return {
        doc(docId) {
          return {
            async get() {
              stats.rootReads += 1;
              stats.totalDocReads += 1;
              if (!rootDoc || docId !== CODE) return { exists: false, data: () => undefined };
              return { exists: true, data: () => ({ ...rootDoc }) };
            },
            collection(subName) {
              if (subName === 'public') {
                return {
                  doc(pubId) {
                    assert.equal(pubId, 'walletSummary');
                    return {
                      async get() {
                        stats.walletSummaryReads += 1;
                        stats.totalDocReads += 1;
                        if (!walletSummary) return { exists: false, data: () => undefined };
                        return { exists: true, data: () => ({ ...walletSummary }) };
                      }
                    };
                  }
                };
              }
              return makeCollectionRef(subName);
            }
          };
        }
      };
    }
  };

  return { adminDb, stats, reset };
}

function buildSeededHousehold({ historicalLogCount = 1000, storyCount = 200 } = {}) {
  const plan = upsertMealEntry(null, {
    id: 'dinner-1',
    date: '2026-11-23',
    mealType: 'dinner',
    title: 'Chicken Tacos'
  }, { now: NOW }).plan;

  const rootDoc = {
    syncCode: CODE,
    householdName: 'Benchmark Family',
    ledgerMode: 'authoritative',
    domainSyncMode: 'subcollections',
    parentSettings: { bedtimeHour: 20 },
    heroesMap: {
      hero_a: { id: 'hero_a', name: 'Nova', streak: 4, points: 10, coins: 20, level: 1, dentalBattleHistory: [{ timestamp: NOW - DAY_MS }] },
      hero_b: { id: 'hero_b', name: 'Leo', streak: 2, points: 5, coins: 10, level: 1, dentalBattleHistory: [] }
    },
    pendingApprovals: [
      { id: 'p1', kidId: 'hero_b', type: 'task_point_approval', taskId: 'homework_reading', status: 'pending' }
    ],
    movementSessionHistory: [
      { heroId: 'hero_a', durationMinutes: 10, timestamp: NOW - 2 * DAY_MS }
    ],
    stateSnapshot: {
      mealPlan: plan
    }
  };

  const walletSummary = {
    heroes: {
      hero_a: { coins: 420, points: 150, xp: 600, level: 5, sparks: 12 },
      hero_b: { coins: 180, points: 85, xp: 310, level: 3, sparks: 6 }
    }
  };

  const tasks = [
    { id: 'make_bed', title: 'Make Your Bed', points: 10, coins: 20 },
    { id: 'homework_reading', title: 'Homework / 15m Reading', points: 20, coins: 30 }
  ];
  const habits = [
    { id: 'drink_water', title: 'Drink Water', points: 5, coins: 10 }
  ];
  const stories = Array.from({ length: storyCount }, (_, i) => ({
    id: `story_${i}`,
    title: `Bedtime Story #${i}`,
    body: 'Once upon a time Rex explored the emerald forest under glowing stars.'
  }));

  // 2 logs today, 3 logs earlier this week (2-6 days ago), and `historicalLogCount` older logs (15-400 days ago)
  const recentLogs = [
    { id: 'log_today_1', heroId: 'hero_a', taskId: 'make_bed', taskTitle: 'Make Your Bed', status: 'approved', pointsAwarded: 10, completedAt: new Date(NOW - 2 * 3600000).toISOString() },
    { id: 'log_today_2', heroId: 'hero_b', taskId: 'homework_reading', taskTitle: 'Homework / 15m Reading', status: 'pending', pointsAwarded: 20, completedAt: new Date(NOW - 3600000).toISOString() },
    { id: 'log_week_1', heroId: 'hero_a', taskId: 'homework_reading', taskTitle: 'Homework / 15m Reading', status: 'approved', pointsAwarded: 20, completedAt: new Date(NOW - 2 * DAY_MS).toISOString() },
    { id: 'log_week_2', heroId: 'hero_a', taskId: 'drink_water', taskTitle: 'Drink Water', status: 'approved', pointsAwarded: 5, completedAt: new Date(NOW - 4 * DAY_MS).toISOString() },
    { id: 'log_week_3', heroId: 'hero_b', taskId: 'make_bed', taskTitle: 'Make Your Bed', status: 'approved', pointsAwarded: 10, completedAt: new Date(NOW - 6 * DAY_MS).toISOString() }
  ];
  const historicalLogs = Array.from({ length: historicalLogCount }, (_, i) => ({
    id: `hist_${i}`,
    heroId: i % 2 === 0 ? 'hero_a' : 'hero_b',
    taskId: 'make_bed',
    taskTitle: 'Make Your Bed',
    status: 'approved',
    pointsAwarded: 10,
    completedAt: new Date(NOW - (15 + (i % 365)) * DAY_MS - (i % 86400) * 1000).toISOString()
  }));

  return {
    rootDoc,
    walletSummary,
    subcollections: {
      tasks,
      habits,
      bedtime_stories: stories,
      task_logs: [...recentLogs, ...historicalLogs]
    }
  };
}

const mockRes = () => {
  const r = { code: 200, headers: {}, body: null };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};

const RAW_MENU = JSON.parse(readFileSync(new URL('./fixtures/mealviewer_canterbury.json', import.meta.url), 'utf8'));
const PARSED_MENU = parseMealViewer(RAW_MENU);
const schoolMenuStub = async () => ({ ...PARSED_MENU, slug: DEFAULT_SCHOOL.slug });

console.log('🧪 Scoped householdReader reads, parity, regression guards & benchmarks');

await test('root-only scope reads only households/{code} (1 read, 0 subcollections, 0 walletSummary)', async () => {
  const { adminDb, stats } = createTrackedAdminDb(buildSeededHousehold({ historicalLogCount: 50, storyCount: 20 }));
  const state = await fetchHouseholdWithAdmin(adminDb, CODE, { includeWalletSummary: false, subcollections: [] });

  assert.equal(stats.rootReads, 1);
  assert.equal(stats.walletSummaryReads, 0);
  assert.deepEqual(stats.subcollectionCalls, {});
  assert.equal(stats.totalDocReads, 1);
  assert.ok(state.mealPlan, 'root mealPlan still present');
  assert.equal(state.heroes.length, 2, 'root heroes still present');
  assert.equal(state.heroes[0].coins, 20, 'walletSummary not overlaid when skipped');
});

await test('fridge-style scope skips bedtime_stories and filters task_logs with where(completedAt >= cutoff)', async () => {
  const { adminDb, stats } = createTrackedAdminDb(buildSeededHousehold({ historicalLogCount: 50, storyCount: 20 }));
  const cutoff = new Date(NOW - DAY_MS).toISOString();
  const state = await fetchHouseholdWithAdmin(adminDb, CODE, {
    includeWalletSummary: true,
    subcollections: ['tasks', 'habits', 'task_logs'],
    taskLogsSince: cutoff
  });

  assert.equal(stats.rootReads, 1);
  assert.equal(stats.walletSummaryReads, 1);
  assert.equal(stats.subcollectionCalls.tasks, 1);
  assert.equal(stats.subcollectionCalls.habits, 1);
  assert.equal(stats.subcollectionCalls.task_logs, 1);
  assert.equal(stats.subcollectionCalls.bedtime_stories || 0, 0, 'bedtime_stories must never be queried');
  assert.deepEqual(stats.whereQueries, [{ collection: 'task_logs', field: 'completedAt', op: '>=', value: cutoff }]);
  assert.equal(state.taskCompletionLogs.length, 2, 'only today logs returned');
  assert.equal(state.heroes.find((h) => h.id === 'hero_a').coins, 420, 'walletSummary overlaid');
  assert.equal(state.bedtimeStoryLibrary, undefined);
});

await test('default unscoped fetchHouseholdWithAdmin preserves full backward compatibility', async () => {
  const { adminDb, stats } = createTrackedAdminDb(buildSeededHousehold({ historicalLogCount: 50, storyCount: 20 }));
  const state = await fetchHouseholdWithAdmin(adminDb, CODE);

  assert.equal(stats.rootReads, 1);
  assert.equal(stats.walletSummaryReads, 1);
  assert.equal(stats.subcollectionCalls.tasks, 1);
  assert.equal(stats.subcollectionCalls.habits, 1);
  assert.equal(stats.subcollectionCalls.bedtime_stories, 1);
  assert.equal(stats.subcollectionCalls.task_logs, 1);
  assert.equal(stats.whereQueries.length, 0);
  assert.equal(state.bedtimeStoryLibrary.length, 20);
  assert.equal(state.taskCompletionLogs.length, 55);
  assert.equal(state.heroes.find((h) => h.id === 'hero_a').coins, 420);
});

await test('normalizeTaskLogsSince accepts ISO strings, epoch ms, Date, and rejects invalid values', () => {
  assert.equal(normalizeTaskLogsSince(undefined), null);
  assert.equal(normalizeTaskLogsSince(null), null);
  assert.equal(normalizeTaskLogsSince(''), null);
  assert.equal(normalizeTaskLogsSince(NOW), '2026-11-23T15:00:00.000Z');
  assert.equal(normalizeTaskLogsSince('2026-11-23T15:00:00Z'), '2026-11-23T15:00:00.000Z');
  assert.equal(normalizeTaskLogsSince(new Date(NOW)), '2026-11-23T15:00:00.000Z');
  assert.throws(() => normalizeTaskLogsSince('not-a-timestamp'), /Invalid taskLogsSince/);
  assert.throws(() => normalizeTaskLogsSince(Number.NaN), /Invalid taskLogsSince/);
});

await test('legacy household keeps root arrays intact when queried subcollections are empty', async () => {
  const { adminDb } = createTrackedAdminDb({
    rootDoc: {
      syncCode: CODE,
      ledgerMode: 'legacy',
      heroes: [{ id: 'hero_a', name: 'Nova', coins: 99, points: 45 }],
      taskForest: [{ id: 'clean_room', title: 'Clean Room' }],
      habitIslands: [{ id: 'water', title: 'Water' }],
      taskCompletionLogs: [{ id: 'legacy_1', heroId: 'hero_a', taskId: 'clean_room', status: 'approved', completedAt: new Date(NOW - 1000).toISOString() }]
    },
    subcollections: { tasks: [], habits: [], bedtime_stories: [], task_logs: [] }
  });
  const state = await fetchHouseholdWithAdmin(adminDb, CODE, {
    includeWalletSummary: true,
    subcollections: ['tasks', 'habits', 'task_logs'],
    taskLogsSince: NOW - DAY_MS
  });
  assert.equal(state.taskForest.length, 1);
  assert.equal(state.habitIslands.length, 1);
  assert.equal(state.taskCompletionLogs.length, 1);
  assert.equal(state.taskCompletionLogs[0].id, 'legacy_1');
});

await test('REST fallback honors includeWalletSummary: false in authoritative mode', async () => {
  const restDoc = {
    fields: encodeFields({
      ledgerMode: 'authoritative',
      heroes: [{ id: 'hero_a', name: 'Nova', coins: 15 }],
      stateSnapshot: { mealPlan: { settings: { showSchoolMenu: true } } }
    })
  };
  const summaryDoc = {
    fields: encodeFields({
      heroes: { hero_a: { coins: 999, points: 500, level: 7 } }
    })
  };
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(url);
    if (url.includes('/public/walletSummary')) return { ok: true, json: async () => summaryDoc };
    return { ok: true, json: async () => restDoc };
  };

  const rootOnly = await fetchHousehold(CODE, {
    fetchImpl: fakeFetch,
    config: { projectId: 'test', apiKey: '', databaseId: '(default)' },
    includeWalletSummary: false,
    subcollections: []
  });
  assert.equal(urls.length, 1, 'REST skips public/walletSummary when includeWalletSummary is false');
  assert.equal(rootOnly.heroes[0].coins, 15);

  urls.length = 0;
  const withWallet = await fetchHousehold(CODE, {
    fetchImpl: fakeFetch,
    config: { projectId: 'test', apiKey: '', databaseId: '(default)' },
    includeWalletSummary: true
  });
  assert.equal(urls.length, 2, 'REST fetches public/walletSummary when includeWalletSummary is true');
  assert.equal(withWallet.heroes[0].coins, 999);
});

await test('timezone buffer around local midnight never drops valid logs across timezones', () => {
  for (const tz of ['America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu', 'UTC', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
    const midnightMs = startOfLocalDayMs(NOW, tz);
    const cutoffIso = new Date(midnightMs - DAY_MS).toISOString();
    // 1 second after local midnight must always be strictly >= cutoffIso
    const justAfterMidnight = new Date(midnightMs + 1000).toISOString();
    assert.ok(justAfterMidnight >= cutoffIso, `${tz}: log after local midnight must pass cutoff`);
    // Even 12 hours before local midnight is covered by the 24h safety buffer
    const twelveHoursBefore = new Date(midnightMs - 12 * 3600000).toISOString();
    assert.ok(twelveHoursBefore >= cutoffIso, `${tz}: 24h safety buffer covers DST and offset edge cases`);
  }
});

await test('byte-identical output parity for all four callers (scoped vs unscoped)', async () => {
  const seeded = buildSeededHousehold({ historicalLogCount: 200, storyCount: 50 });
  const { adminDb } = createTrackedAdminDb(seeded);
  const scopedFetch = (code, opts) => fetchHouseholdWithAdmin(adminDb, code, opts);
  const unscopedFetch = (code) => fetchHouseholdWithAdmin(adminDb, code);

  // 1. Fridge Display
  const fridgeEnv = { HOUSEHOLD_CODES: CODE, FRIDGE_ALLOW_ANY_NETWORK: 'true', REPORT_TIME_ZONE: 'America/New_York' };
  const fridgeScoped = createFridgeHandler({
    env: fridgeEnv,
    fetchHouseholdImpl: scopedFetch,
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: schoolMenuStub,
    weather: { get: async () => null },
    extras: { get: async () => null },
    now: () => NOW
  });
  const fridgeUnscoped = createFridgeHandler({
    env: fridgeEnv,
    fetchHouseholdImpl: unscopedFetch,
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: schoolMenuStub,
    weather: { get: async () => null },
    extras: { get: async () => null },
    now: () => NOW
  });
  const fRes1 = mockRes();
  const fRes2 = mockRes();
  await fridgeScoped({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, fRes1);
  await fridgeUnscoped({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, fRes2);
  assert.equal(fRes1.code, 200);
  assert.ok(fRes1.body.meals && fRes1.body.meals.days.length > 0, 'fridge snapshot includes meals');
  assert.equal(JSON.stringify(fRes1.body), JSON.stringify(fRes2.body), 'Fridge snapshot must be byte-identical');

  // 2. Meal Planner API (/plan, /school, /entries, /settings)
  const mealsEnv = { HOUSEHOLD_CODES: CODE, MEALS_API_TOKEN: 't'.repeat(32), REPORT_TIME_ZONE: 'America/New_York' };
  const mScoped = createMealsHandlers({ env: mealsEnv, fetchHouseholdImpl: scopedFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  const mUnscoped = createMealsHandlers({ env: mealsEnv, fetchHouseholdImpl: unscopedFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  for (const [name, query] of [
    ['getPlan', { from: '2026-11-23', days: '5' }],
    ['getSchoolForHousehold', { from: '2026-11-23', days: '5' }],
    ['listEntries', { from: '2026-11-23', to: '2026-11-30' }],
    ['getSettings', {}]
  ]) {
    const r1 = mockRes();
    const r2 = mockRes();
    await mScoped[name]({ query, params: {}, body: {}, headers: {} }, r1);
    await mUnscoped[name]({ query, params: {}, body: {}, headers: {} }, r2);
    assert.equal(r1.code, 200, `mealsService.${name} must return 200`);
    assert.equal(JSON.stringify(r1.body), JSON.stringify(r2.body), `mealsService.${name} must be byte-identical`);
  }

  // 3. Weekly Report
  const weeklyEnv = { HOUSEHOLD_CODES: CODE, NTFY_URL: 'http://127.0.0.1:8090', REPORT_TIME_ZONE: 'America/New_York' };
  const sentScoped = [];
  const sentUnscoped = [];
  await runWeeklyReport({
    env: weeklyEnv,
    fetchHouseholdImpl: scopedFetch,
    fetchImpl: async (url, init) => { sentScoped.push({ url, title: init.headers?.Title, body: init.body }); return { ok: true, status: 200 }; },
    now: NOW
  });
  await runWeeklyReport({
    env: weeklyEnv,
    fetchHouseholdImpl: unscopedFetch,
    fetchImpl: async (url, init) => { sentUnscoped.push({ url, title: init.headers?.Title, body: init.body }); return { ok: true, status: 200 }; },
    now: NOW
  });
  assert.equal(sentScoped.length, 1);
  assert.equal(JSON.stringify(sentScoped), JSON.stringify(sentUnscoped), 'weekly-report.mjs output must be byte-identical');

  // 4. Calendar Prep
  const calEnv = { HOUSEHOLD_CODES: CODE, NTFY_URL: 'http://127.0.0.1:8090', REPORT_TIME_ZONE: 'America/New_York' };
  const calScoped = [];
  const calUnscoped = [];
  await runCalendarPrep({
    env: calEnv,
    fetchHouseholdImpl: scopedFetch,
    fetchImpl: async (url, init) => { calScoped.push({ url, body: init.body }); return { ok: true, status: 200 }; },
    schoolMenu: schoolMenuStub,
    now: () => NOW
  });
  await runCalendarPrep({
    env: calEnv,
    fetchHouseholdImpl: unscopedFetch,
    fetchImpl: async (url, init) => { calUnscoped.push({ url, body: init.body }); return { ok: true, status: 200 }; },
    schoolMenu: schoolMenuStub,
    now: () => NOW
  });
  assert.equal(calScoped.length, 1, 'calendar-prep.mjs sends tomorrow lunch alert');
  assert.equal(JSON.stringify(calScoped), JSON.stringify(calUnscoped), 'calendar-prep.mjs output must be byte-identical');
});

await test('regression guard: all four callers must pass minimal read scopes and never read bedtime_stories', async () => {
  const seeded = buildSeededHousehold({ historicalLogCount: 10, storyCount: 5 });
  const { adminDb } = createTrackedAdminDb(seeded);
  const calls = [];
  const spyFetch = async (code, opts) => {
    calls.push({ code, opts });
    assert.ok(opts && typeof opts === 'object', 'caller must pass an explicit scope object');
    assert.ok(Array.isArray(opts.subcollections), 'caller must pass an explicit subcollections array');
    assert.ok(!opts.subcollections.includes('bedtime_stories'), 'no backend caller may read bedtime_stories');
    return fetchHouseholdWithAdmin(adminDb, code, opts);
  };

  // mealsService
  const meals = createMealsHandlers({
    env: { HOUSEHOLD_CODES: CODE, MEALS_API_TOKEN: 't'.repeat(32) },
    fetchHouseholdImpl: spyFetch,
    schoolMenu: schoolMenuStub,
    now: () => NOW
  });
  await meals.getPlan({ query: { from: '2026-11-23', days: '3' } }, mockRes());
  assert.equal(calls.at(-1).opts.includeWalletSummary, false);
  assert.deepEqual(calls.at(-1).opts.subcollections, []);

  // calendar-prep.mjs (both runCalendarPrep and runCalendarCheck)
  await runCalendarPrep({
    env: { HOUSEHOLD_CODES: CODE },
    dryRun: true,
    fetchHouseholdImpl: spyFetch,
    schoolMenu: schoolMenuStub,
    now: () => NOW
  });
  assert.equal(calls.at(-1).opts.includeWalletSummary, false);
  assert.deepEqual(calls.at(-1).opts.subcollections, []);

  await runCalendarCheck({
    env: { HOUSEHOLD_CODES: CODE, GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/basic.ics' },
    fetchHouseholdImpl: spyFetch,
    fetchImpl: async () => ({ ok: true, text: async () => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR' }),
    log: () => {},
    now: () => NOW
  });
  assert.equal(calls.at(-1).opts.includeWalletSummary, false);
  assert.deepEqual(calls.at(-1).opts.subcollections, []);

  // fridgeService
  const fridge = createFridgeHandler({
    env: { HOUSEHOLD_CODES: CODE, FRIDGE_ALLOW_ANY_NETWORK: 'true', REPORT_TIME_ZONE: 'America/New_York' },
    fetchHouseholdImpl: spyFetch,
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: schoolMenuStub,
    weather: { get: async () => null },
    extras: { get: async () => null },
    now: () => NOW
  });
  await fridge({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, mockRes());
  assert.equal(calls.at(-1).opts.includeWalletSummary, true);
  assert.deepEqual(calls.at(-1).opts.subcollections, ['tasks', 'habits', 'task_logs']);
  assert.equal(typeof calls.at(-1).opts.taskLogsSince, 'string');
  assert.ok(Date.parse(calls.at(-1).opts.taskLogsSince) < startOfLocalDayMs(NOW, 'America/New_York'));

  // weekly-report.mjs
  await runWeeklyReport({
    env: { HOUSEHOLD_CODES: CODE, REPORT_TIME_ZONE: 'America/New_York' },
    dryRun: true,
    fetchHouseholdImpl: spyFetch,
    now: NOW
  });
  assert.equal(calls.at(-1).opts.includeWalletSummary, true);
  assert.deepEqual(calls.at(-1).opts.subcollections, ['task_logs']);
  assert.equal(calls.at(-1).opts.taskLogsSince, new Date(NOW - 8 * DAY_MS).toISOString());
});

await test('benchmark (1,000 historical task_logs + 200 bedtime_stories): >95% fewer Firestore doc reads for all 4 callers', async () => {
  const seeded = buildSeededHousehold({ historicalLogCount: 1000, storyCount: 200 });
  const { adminDb, stats, reset } = createTrackedAdminDb(seeded);

  const measure = async (fn) => {
    reset();
    const t0 = performance.now();
    await fn();
    const elapsedMs = performance.now() - t0;
    return {
      totalDocReads: stats.totalDocReads,
      bedtimeStoryReads: stats.subcollectionDocReads.bedtime_stories || 0,
      taskLogReads: stats.subcollectionDocReads.task_logs || 0,
      elapsedMs
    };
  };

  const unscopedFetch = (code) => fetchHouseholdWithAdmin(adminDb, code);
  const scopedFetch = (code, opts) => fetchHouseholdWithAdmin(adminDb, code, opts);

  const mealsEnv = { HOUSEHOLD_CODES: CODE, MEALS_API_TOKEN: 't'.repeat(32) };
  const fridgeEnv = { HOUSEHOLD_CODES: CODE, FRIDGE_ALLOW_ANY_NETWORK: 'true', REPORT_TIME_ZONE: 'America/New_York' };
  const piEnv = { HOUSEHOLD_CODES: CODE, REPORT_TIME_ZONE: 'America/New_York' };

  const scenarios = [
    {
      name: 'mealsService',
      run: (fetchImpl) => {
        const h = createMealsHandlers({ env: mealsEnv, fetchHouseholdImpl: fetchImpl, schoolMenu: schoolMenuStub, now: () => NOW });
        return h.getPlan({ query: { from: '2026-11-23', days: '5' } }, mockRes());
      },
      expectedScopedReads: 1
    },
    {
      name: 'calendar-prep.mjs',
      run: (fetchImpl) => runCalendarPrep({ env: piEnv, dryRun: true, fetchHouseholdImpl: fetchImpl, schoolMenu: schoolMenuStub, now: () => NOW }),
      expectedScopedReads: 1
    },
    {
      name: 'fridgeService',
      run: (fetchImpl) => {
        const h = createFridgeHandler({
          env: fridgeEnv,
          fetchHouseholdImpl: fetchImpl,
          calendar: { plan: async () => ({ configured: false, events: [] }) },
          schoolMenu: schoolMenuStub,
          weather: { get: async () => null },
          extras: { get: async () => null },
          now: () => NOW
        });
        return h({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, mockRes());
      }
    },
    {
      name: 'weekly-report.mjs',
      run: (fetchImpl) => runWeeklyReport({ env: piEnv, dryRun: true, fetchHouseholdImpl: fetchImpl, now: NOW })
    }
  ];

  console.log('\n  📊 Benchmark Results (1,000 historical task_logs + 200 bedtime_stories):');
  for (const s of scenarios) {
    const before = await measure(() => s.run(unscopedFetch));
    const after = await measure(() => s.run(scopedFetch));
    const reductionPct = ((before.totalDocReads - after.totalDocReads) / before.totalDocReads) * 100;
    console.log(
      `     - ${s.name}: ${before.totalDocReads} reads (${before.elapsedMs.toFixed(2)}ms) -> ` +
      `${after.totalDocReads} reads (${after.elapsedMs.toFixed(2)}ms) | -${reductionPct.toFixed(2)}% reads`
    );
    assert.ok(before.totalDocReads >= 1200, `${s.name} baseline should scan all docs`);
    assert.equal(after.bedtimeStoryReads, 0, `${s.name} must read 0 bedtime_stories`);
    if (s.expectedScopedReads !== undefined) {
      assert.equal(after.totalDocReads, s.expectedScopedReads, `${s.name} should execute exactly ${s.expectedScopedReads} read`);
    }
    assert.ok(reductionPct > 95, `${s.name} must reduce reads by >95% (got ${reductionPct.toFixed(2)}%)`);
  }
  console.log('');
});

await test('ledger-created household (no kids on the doc): Admin reader takes names from heroes/{heroId}', async () => {
  const snapOf = (items) => ({ empty: items.length === 0, docs: items.map((it) => ({ id: it.id, data: () => ({ ...it }) })) });
  const reads = [];
  const hRef = {
    async get() { return { exists: true, data: () => ({ ledgerMode: 'authoritative', householdName: 'New Family' }) }; },
    collection(name) {
      if (name === 'public') {
        return { doc: () => ({ async get() { return { exists: true, data: () => ({ heroes: { hero_1: { coins: 7, points: 3, level: 2 } } }) }; } }) };
      }
      return {
        where() { return this; },
        async get() {
          reads.push(name);
          return name === 'heroes' ? snapOf([{ id: 'hero_1', name: 'Nova', role: 'Explorer', avatar: 'a.png' }]) : snapOf([]);
        }
      };
    }
  };
  const db = { collection: () => ({ doc: () => hRef }) };
  const state = await fetchHouseholdWithAdmin(db, 'HERO-NEW1');
  assert.ok(reads.includes('heroes'), 'heroes subcollection read');
  assert.equal(state.heroes.length, 1);
  assert.equal(state.heroes[0].name, 'Nova', 'name from heroes/{heroId}, not the hero id');
  assert.equal(state.heroes[0].title, 'Explorer');
  assert.equal(state.heroes[0].coins, 7, 'balances still from walletSummary');
});

if (failures) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All scoped householdReader checks & benchmarks passed!');
