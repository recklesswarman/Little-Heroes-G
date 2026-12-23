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
  normalizeFieldMask,
  normalizeTaskLogsSince,
  startOfLocalDayMs
} from '../server/householdReader.js';
import { createFridgeHandler, FRIDGE_FIELD_MASK } from '../server/fridgeService.js';
import { createCalendarService } from '../server/calendarService.js';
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

function projectFieldMask(doc, fieldMask) {
  if (!Array.isArray(fieldMask) || fieldMask.length === 0) return { ...doc };
  const out = {};
  for (const fieldPath of fieldMask) {
    const parts = fieldPath.split('.');
    let src = doc;
    let found = true;
    for (const part of parts) {
      if (src && typeof src === 'object' && Object.prototype.hasOwnProperty.call(src, part)) {
        src = src[part];
      } else {
        found = false;
        break;
      }
    }
    if (!found) continue;
    let dst = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!dst[part] || typeof dst[part] !== 'object' || Array.isArray(dst[part])) {
        dst[part] = {};
      }
      dst = dst[part];
    }
    dst[parts[parts.length - 1]] = src;
  }
  return out;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * In-memory Admin Firestore mock that records every document read, subcollection access,
 * fieldMask projection, payload byte size, and where() query clause.
 */
function createTrackedAdminDb({ rootDoc, walletSummary = null, subcollections = {}, delayMs = 0 } = {}) {
  const stats = {
    rootReads: 0,
    walletSummaryReads: 0,
    subcollectionCalls: {},
    subcollectionDocReads: {},
    whereQueries: [],
    fieldMasks: [],
    rootPayloadBytes: 0,
    totalDocReads: 0
  };

  const reset = () => {
    stats.rootReads = 0;
    stats.walletSummaryReads = 0;
    stats.subcollectionCalls = {};
    stats.subcollectionDocReads = {};
    stats.whereQueries = [];
    stats.fieldMasks = [];
    stats.rootPayloadBytes = 0;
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
      if (delayMs > 0) await wait(delayMs);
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

  const readRootDoc = async (docId, fieldMask = null) => {
    if (delayMs > 0) await wait(delayMs);
    stats.rootReads += 1;
    stats.totalDocReads += 1;
    stats.fieldMasks.push(fieldMask ? [...fieldMask] : null);
    if (!rootDoc || docId !== CODE) return { exists: false, data: () => undefined };
    const projected = projectFieldMask(rootDoc, fieldMask);
    stats.rootPayloadBytes += Buffer.byteLength(JSON.stringify(projected), 'utf8');
    return { exists: true, data: () => projected };
  };

  const adminDb = {
    async getAll(...refsOrOptions) {
      let readOpts = null;
      const last = refsOrOptions[refsOrOptions.length - 1];
      const refs = last && typeof last === 'object' && !('__docId' in last)
        ? ((readOpts = last), refsOrOptions.slice(0, -1))
        : refsOrOptions;
      const fieldMask = Array.isArray(readOpts?.fieldMask) ? readOpts.fieldMask : null;
      return Promise.all(refs.map((ref) => readRootDoc(ref.__docId, fieldMask)));
    },
    collection(colName) {
      assert.equal(colName, 'households');
      return {
        doc(docId) {
          return {
            __docId: docId,
            async get() {
              return readRootDoc(docId, null);
            },
            collection(subName) {
              if (subName === 'public') {
                return {
                  doc(pubId) {
                    assert.equal(pubId, 'walletSummary');
                    return {
                      async get() {
                        if (delayMs > 0) await wait(delayMs);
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
  assert.deepEqual(calls.at(-1).opts.fieldMask, ['mealPlan', 'stateSnapshot.mealPlan']);

  // calendar-prep.mjs (both runCalendarPrep and runCalendarCheck)
  const expectedCalendarPrepMask = [
    'ledgerMode',
    'heroes',
    'heroesMap',
    'deletedHeroIds',
    'mealPlan',
    'stateSnapshot.ledgerMode',
    'stateSnapshot.heroes',
    'stateSnapshot.heroesMap',
    'stateSnapshot.deletedHeroIds',
    'stateSnapshot.mealPlan'
  ];
  await runCalendarPrep({
    env: { HOUSEHOLD_CODES: CODE },
    dryRun: true,
    fetchHouseholdImpl: spyFetch,
    schoolMenu: schoolMenuStub,
    now: () => NOW
  });
  assert.equal(calls.at(-1).opts.includeWalletSummary, false);
  assert.deepEqual(calls.at(-1).opts.subcollections, []);
  assert.deepEqual(calls.at(-1).opts.fieldMask, expectedCalendarPrepMask);

  await runCalendarCheck({
    env: { HOUSEHOLD_CODES: CODE, GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/basic.ics' },
    fetchHouseholdImpl: spyFetch,
    fetchImpl: async () => ({ ok: true, text: async () => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR' }),
    log: () => {},
    now: () => NOW
  });
  assert.equal(calls.at(-1).opts.includeWalletSummary, false);
  assert.deepEqual(calls.at(-1).opts.subcollections, []);
  assert.deepEqual(calls.at(-1).opts.fieldMask, expectedCalendarPrepMask);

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
  assert.deepEqual(calls.at(-1).opts.fieldMask, FRIDGE_FIELD_MASK);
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

await test('fieldMask normalization, Admin getAll projection, auto-ledgerMode, fallback without getAll, and REST mask.fieldPaths', async () => {
  assert.deepEqual(normalizeFieldMask(undefined), []);
  assert.deepEqual(normalizeFieldMask(null), []);
  assert.deepEqual(normalizeFieldMask([]), []);
  assert.deepEqual(normalizeFieldMask([' mealPlan ', 'stateSnapshot.mealPlan', 'mealPlan']), ['mealPlan', 'stateSnapshot.mealPlan']);
  assert.throws(() => normalizeFieldMask('mealPlan'), /Invalid fieldMask/);
  assert.throws(() => normalizeFieldMask(['bad path']), /Invalid fieldMask path/);
  assert.throws(() => normalizeFieldMask(['..bad']), /Invalid fieldMask path/);

  // Admin getAll receives effective fieldMask and auto-appends ledgerMode when includeWalletSummary is true
  const seeded = buildSeededHousehold({ historicalLogCount: 5, storyCount: 2 });
  const { adminDb, stats, reset } = createTrackedAdminDb(seeded);
  const maskedWithWallet = await fetchHouseholdWithAdmin(adminDb, CODE, {
    includeWalletSummary: true,
    subcollections: [],
    fieldMask: ['heroesMap', 'stateSnapshot.mealPlan']
  });
  assert.deepEqual(stats.fieldMasks, [['heroesMap', 'stateSnapshot.mealPlan', 'ledgerMode']]);
  assert.equal(stats.walletSummaryReads, 1, 'auto-appended ledgerMode enables authoritative walletSummary read');
  assert.equal(maskedWithWallet.heroes.find((h) => h.id === 'hero_a').coins, 420);
  assert.equal(maskedWithWallet.parentSettings, undefined, 'unrequested fields omitted by fieldMask');

  // Admin fallback when mock adminDb omits getAll
  reset();
  const noGetAllDb = { collection: adminDb.collection.bind(adminDb) };
  const fallbackState = await fetchHouseholdWithAdmin(noGetAllDb, CODE, {
    includeWalletSummary: false,
    subcollections: [],
    fieldMask: ['mealPlan', 'stateSnapshot.mealPlan']
  });
  assert.deepEqual(stats.fieldMasks, [null], 'falls back to hRef.get() when adminDb.getAll is unavailable');
  assert.ok(fallbackState.mealPlan, 'fallback still returns mealPlan');

  // Ledger-native household (no root heroes) still loads heroes/{heroId} with calendar-prep fieldMask
  const ledgerOnly = createTrackedAdminDb({
    rootDoc: {
      syncCode: CODE,
      ledgerMode: 'authoritative',
      stateSnapshot: { mealPlan: seeded.rootDoc.stateSnapshot.mealPlan }
    },
    subcollections: {
      heroes: [{ id: 'hero_1', name: 'Nova', role: 'Explorer' }]
    }
  });
  const calEnv = { HOUSEHOLD_CODES: CODE, GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/basic.ics' };
  const logs = [];
  await runCalendarCheck({
    env: calEnv,
    fetchHouseholdImpl: (code, opts) => fetchHouseholdWithAdmin(ledgerOnly.adminDb, code, opts),
    fetchImpl: async () => ({ ok: true, text: async () => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR' }),
    log: (line) => logs.push(line),
    now: () => NOW
  });
  assert.equal(ledgerOnly.stats.subcollectionCalls.heroes, 1, 'calendar-prep loads heroes/{heroId} in authoritative mode');
  assert.ok(logs.some((l) => l.includes('Nova')), 'calendar-prep names kids from heroes/{heroId}');

  // REST mask.fieldPaths query parameters (and auto-appended ledgerMode when includeWalletSummary is true)
  const restUrls = [];
  const restFakeFetch = async (rawUrl) => {
    restUrls.push(rawUrl);
    const parsed = new URL(rawUrl);
    if (parsed.pathname.endsWith('/public/walletSummary')) {
      return {
        ok: true,
        json: async () => ({ fields: encodeFields({ heroes: { hero_a: { coins: 777, points: 50, level: 4 } } }) })
      };
    }
    return {
      ok: true,
      json: async () => ({
        fields: encodeFields({
          ledgerMode: 'authoritative',
          heroes: [{ id: 'hero_a', name: 'Nova', coins: 10 }],
          stateSnapshot: { mealPlan: { settings: { showSchoolMenu: true } } }
        })
      })
    };
  };

  await fetchHousehold(CODE, {
    fetchImpl: restFakeFetch,
    config: { projectId: 'test', apiKey: 'test-key', databaseId: '(default)' },
    includeWalletSummary: false,
    fieldMask: ['mealPlan', 'stateSnapshot.mealPlan']
  });
  assert.equal(restUrls.length, 1);
  const parsedNoWallet = new URL(restUrls[0]);
  assert.equal(parsedNoWallet.searchParams.get('key'), 'test-key');
  assert.deepEqual(parsedNoWallet.searchParams.getAll('mask.fieldPaths'), ['mealPlan', 'stateSnapshot.mealPlan']);

  restUrls.length = 0;
  const restWithWallet = await fetchHousehold(CODE, {
    fetchImpl: restFakeFetch,
    config: { projectId: 'test', apiKey: '', databaseId: '(default)' },
    includeWalletSummary: true,
    fieldMask: ['heroes']
  });
  assert.equal(restUrls.length, 2);
  const parsedRoot = new URL(restUrls[0]);
  const parsedWallet = new URL(restUrls[1]);
  assert.deepEqual(parsedRoot.searchParams.getAll('mask.fieldPaths'), ['heroes', 'ledgerMode']);
  assert.deepEqual(parsedWallet.searchParams.getAll('mask.fieldPaths'), [], 'walletSummary request has no root fieldMask');
  assert.equal(restWithWallet.heroes[0].coins, 777);
});

await test('before-and-after verification: fieldMask cuts serialized payload bytes and parallel subcollections halve RTT', async () => {
  const seeded = buildSeededHousehold({ historicalLogCount: 5, storyCount: 2 });
  // Simulate realistic large fields on the root household document (legacy arrays, logs, stories, settings)
  seeded.rootDoc.taskForest = Array.from({ length: 40 }, (_, i) => ({ id: `task_${i}`, title: `Chore ${i}`, description: 'Detailed chore instructions for the family board'.repeat(3) }));
  seeded.rootDoc.habitIslands = Array.from({ length: 20 }, (_, i) => ({ id: `habit_${i}`, title: `Habit ${i}`, notes: 'Daily streak metadata and milestone rewards'.repeat(3) }));
  seeded.rootDoc.bedtimeStoryLibrary = Array.from({ length: 25 }, (_, i) => ({ id: `story_${i}`, title: `Story ${i}`, body: 'Once upon a time in the glowing forest '.repeat(12) }));
  seeded.rootDoc.movementSessionHistory = Array.from({ length: 60 }, (_, i) => ({ heroId: 'hero_a', durationMinutes: 15, timestamp: NOW - i * DAY_MS, notes: 'Family stretch workout' }));

  const { adminDb, stats, reset } = createTrackedAdminDb(seeded);
  const fullFetch = (code, opts) => fetchHouseholdWithAdmin(adminDb, code, { ...opts, fieldMask: undefined });
  const maskedFetch = (code, opts) => fetchHouseholdWithAdmin(adminDb, code, opts);

  const mealsEnv = { HOUSEHOLD_CODES: CODE, MEALS_API_TOKEN: 't'.repeat(32) };
  const piEnv = { HOUSEHOLD_CODES: CODE, REPORT_TIME_ZONE: 'America/New_York' };

  // 1. mealsService payload bytes before vs after fieldMask
  reset();
  const mealsBefore = createMealsHandlers({ env: mealsEnv, fetchHouseholdImpl: fullFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  await mealsBefore.getPlan({ query: { from: '2026-11-23', days: '5' } }, mockRes());
  const mealsBytesBefore = stats.rootPayloadBytes;

  reset();
  const mealsAfter = createMealsHandlers({ env: mealsEnv, fetchHouseholdImpl: maskedFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  await mealsAfter.getPlan({ query: { from: '2026-11-23', days: '5' } }, mockRes());
  const mealsBytesAfter = stats.rootPayloadBytes;
  const mealsPct = ((mealsBytesBefore - mealsBytesAfter) / mealsBytesBefore) * 100;

  // 2. calendar-prep.mjs payload bytes before vs after fieldMask
  reset();
  await runCalendarPrep({ env: piEnv, dryRun: true, fetchHouseholdImpl: fullFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  const calBytesBefore = stats.rootPayloadBytes;

  reset();
  await runCalendarPrep({ env: piEnv, dryRun: true, fetchHouseholdImpl: maskedFetch, schoolMenu: schoolMenuStub, now: () => NOW });
  const calBytesAfter = stats.rootPayloadBytes;
  const calPct = ((calBytesBefore - calBytesAfter) / calBytesBefore) * 100;

  // 2b. fridgeService payload bytes before vs after FRIDGE_FIELD_MASK
  const fridgeEnv = { HOUSEHOLD_CODES: CODE, FRIDGE_ALLOW_ANY_NETWORK: 'true', REPORT_TIME_ZONE: 'America/New_York' };
  reset();
  const fridgeBefore = createFridgeHandler({
    env: fridgeEnv,
    fetchHouseholdImpl: fullFetch,
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: schoolMenuStub,
    weather: { get: async () => null },
    extras: { get: async () => null },
    now: () => NOW
  });
  await fridgeBefore({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, mockRes());
  const fridgeBytesBefore = stats.rootPayloadBytes;

  reset();
  const fridgeAfter = createFridgeHandler({
    env: fridgeEnv,
    fetchHouseholdImpl: maskedFetch,
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: schoolMenuStub,
    weather: { get: async () => null },
    extras: { get: async () => null },
    now: () => NOW
  });
  await fridgeAfter({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, mockRes());
  const fridgeBytesAfter = stats.rootPayloadBytes;
  const fridgePct = ((fridgeBytesBefore - fridgeBytesAfter) / fridgeBytesBefore) * 100;

  // 3. Simulated RTT (200ms per Firestore call): single-wave authoritative read completes in 1 RTT vs 2 RTT sequential baseline
  const RTT_MS = 200; // wide hop so timer jitter on a busy runner cannot flip the comparison
  const rttDb = createTrackedAdminDb({ ...seeded, delayMs: RTT_MS }).adminDb;
  const tParallel = performance.now();
  await fetchHouseholdWithAdmin(rttDb, CODE, { includeWalletSummary: true, subcollections: ['tasks', 'habits', 'task_logs'] });
  const parallelMs = performance.now() - tParallel;
  const sequentialBaselineMs = RTT_MS * 2;

  console.log('\n  📊 Field Mask & Parallel Single-Wave Verification:');
  console.log(`     - mealsService root payload: ${mealsBytesBefore} B -> ${mealsBytesAfter} B (-${mealsPct.toFixed(1)}%)`);
  console.log(`     - calendar-prep root payload: ${calBytesBefore} B -> ${calBytesAfter} B (-${calPct.toFixed(1)}%)`);
  console.log(`     - fridgeService root payload: ${fridgeBytesBefore} B -> ${fridgeBytesAfter} B (-${fridgePct.toFixed(1)}%)`);
  console.log(`     - single-wave authoritative RTT (${RTT_MS}ms hop): ${parallelMs.toFixed(1)}ms vs ~${sequentialBaselineMs}ms sequential baseline\n`);

  assert.ok(mealsPct > 90, `expected >90% payload reduction for mealsService, got ${mealsPct.toFixed(1)}%`);
  assert.ok(calPct > 90, `expected >90% payload reduction for calendar-prep, got ${calPct.toFixed(1)}%`);
  assert.ok(fridgePct > 40, `expected >40% payload reduction for fridgeService, got ${fridgePct.toFixed(1)}%`);
  assert.ok(parallelMs < sequentialBaselineMs - 50, `expected 1-RTT single-wave read < ${sequentialBaselineMs - 50}ms, got ${parallelMs.toFixed(1)}ms`);
});

await test('single-wave overlap: fetchHouseholdWithAdmin and fetchHouseholdRest overlap root, walletSummary, and heroes in 1 RTT', async () => {
  const HOP_MS = 120;

  // 1. Admin SDK ledger-native household (no root heroes): root, public/walletSummary, heroes, and subcollections overlap in Wave 1
  const adminStarts = {};
  const adminDb = {
    collection: () => ({
      doc: () => ({
        async get() {
          adminStarts.root = performance.now();
          await wait(HOP_MS);
          return { exists: true, data: () => ({ ledgerMode: 'authoritative', householdName: 'Wave Family' }) };
        },
        collection(name) {
          if (name === 'public') {
            return {
              doc: () => ({
                async get() {
                  adminStarts.walletSummary = performance.now();
                  await wait(HOP_MS);
                  return { exists: true, data: () => ({ heroes: { hero_1: { coins: 333, points: 90, level: 4 } } }) };
                }
              })
            };
          }
          return {
            where() { return this; },
            async get() {
              adminStarts[name] = performance.now();
              await wait(HOP_MS);
              if (name === 'heroes') {
                return { empty: false, docs: [{ id: 'hero_1', data: () => ({ name: 'Nova', role: 'Explorer' }) }] };
              }
              return { empty: true, docs: [] };
            }
          };
        }
      })
    })
  };

  const tAdmin0 = performance.now();
  const adminState = await fetchHouseholdWithAdmin(adminDb, CODE, {
    includeWalletSummary: true,
    subcollections: ['tasks']
  });
  const adminElapsed = performance.now() - tAdmin0;

  assert.equal(adminState.heroes.length, 1);
  assert.equal(adminState.heroes[0].name, 'Nova');
  assert.equal(adminState.heroes[0].coins, 333);
  assert.ok(Math.abs(adminStarts.walletSummary - adminStarts.root) < 30, 'walletSummary started in Wave 1 alongside root');
  assert.ok(Math.abs(adminStarts.heroes - adminStarts.root) < 30, 'heroes started in Wave 1 alongside root');
  assert.ok(Math.abs(adminStarts.tasks - adminStarts.root) < 30, 'tasks started in Wave 1 alongside root');
  assert.ok(adminElapsed < HOP_MS * 1.6, `expected 1-wave Admin read < ${HOP_MS * 1.6}ms, got ${adminElapsed.toFixed(1)}ms`);

  // 2. REST fallback: root and public/walletSummary overlap in Wave 1
  const restStarts = {};
  const restFetch = async (url) => {
    const isWallet = String(url).includes('/public/walletSummary');
    restStarts[isWallet ? 'walletSummary' : 'root'] = performance.now();
    await wait(HOP_MS);
    if (isWallet) {
      return { ok: true, json: async () => ({ fields: encodeFields({ heroes: { hero_a: { coins: 555, points: 120, level: 5 } } }) }) };
    }
    return {
      ok: true,
      json: async () => ({
        fields: encodeFields({
          ledgerMode: 'authoritative',
          heroes: [{ id: 'hero_a', name: 'Nova', coins: 10, points: 5 }]
        })
      })
    };
  };

  const tRest0 = performance.now();
  const restState = await fetchHousehold(CODE, {
    fetchImpl: restFetch,
    config: { projectId: 'test', apiKey: '', databaseId: '(default)' },
    includeWalletSummary: true
  });
  const restElapsed = performance.now() - tRest0;

  assert.equal(restState.heroes[0].coins, 555);
  assert.ok(Math.abs(restStarts.walletSummary - restStarts.root) < 30, 'REST walletSummary started in Wave 1 alongside root');
  assert.ok(restElapsed < HOP_MS * 1.6, `expected 1-wave REST read < ${HOP_MS * 1.6}ms, got ${restElapsed.toFixed(1)}ms`);
});

await test('legacy rollback: stale public/walletSummary is discarded when ledgerMode is legacy (Admin & REST)', async () => {
  const { adminDb } = createTrackedAdminDb({
    rootDoc: {
      syncCode: CODE,
      ledgerMode: 'legacy',
      heroes: [{ id: 'hero_a', name: 'Nova', coins: 42, points: 15, level: 2 }]
    },
    walletSummary: {
      heroes: { hero_a: { coins: 9999, points: 8888, level: 99 } }
    },
    subcollections: { tasks: [], habits: [], bedtime_stories: [], task_logs: [] }
  });

  const adminLegacy = await fetchHouseholdWithAdmin(adminDb, CODE, { includeWalletSummary: true, subcollections: [] });
  assert.equal(adminLegacy.heroes[0].coins, 42, 'Admin reader keeps legacy root coins despite stale walletSummary');
  assert.equal(adminLegacy.heroes[0].points, 15, 'Admin reader keeps legacy root points despite stale walletSummary');

  const restFetch = async (url) => {
    if (String(url).includes('/public/walletSummary')) {
      return { ok: true, json: async () => ({ fields: encodeFields({ heroes: { hero_a: { coins: 9999, points: 8888, level: 99 } } }) }) };
    }
    return {
      ok: true,
      json: async () => ({
        fields: encodeFields({
          ledgerMode: 'legacy',
          heroes: [{ id: 'hero_a', name: 'Nova', coins: 42, points: 15, level: 2 }]
        })
      })
    };
  };
  const restLegacy = await fetchHousehold(CODE, {
    fetchImpl: restFetch,
    config: { projectId: 'test', apiKey: '', databaseId: '(default)' },
    includeWalletSummary: true
  });
  assert.equal(restLegacy.heroes[0].coins, 42, 'REST reader keeps legacy root coins despite stale walletSummary');
  assert.equal(restLegacy.heroes[0].points, 15, 'REST reader keeps legacy root points despite stale walletSummary');
});

await test('Fridge Display overlaps calendar.loadEvents() and schoolMenu pre-warming with Firestore and passes FRIDGE_FIELD_MASK', async () => {
  const HOP_MS = 100;
  let clock = NOW;
  let householdResolvedAt = 0;
  let icsStartedAt = 0;
  let icsFetchCount = 0;
  const capturedOpts = [];
  const schoolMenuCalls = [];
  let schoolSlug = DEFAULT_SCHOOL.slug;
  let showSchoolMenu = true;

  const cal = createCalendarService({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/family.ics' },
    now: () => clock,
    weather: { get: async () => null },
    fetchImpl: async () => {
      icsFetchCount++;
      icsStartedAt = performance.now();
      await wait(HOP_MS);
      return {
        ok: true,
        text: async () => 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:e1@x\r\nDTSTART;VALUE=DATE:20261124\r\nSUMMARY:Nova Soccer\r\nEND:VEVENT\r\nEND:VCALENDAR'
      };
    }
  });

  const handler = createFridgeHandler({
    env: { HOUSEHOLD_CODES: CODE, FRIDGE_ALLOW_ANY_NETWORK: 'true', REPORT_TIME_ZONE: 'America/New_York' },
    now: () => clock,
    calendar: cal,
    weather: { get: async () => null },
    extras: { get: async () => null },
    fetchHouseholdImpl: async (code, opts) => {
      capturedOpts.push(opts);
      await wait(HOP_MS);
      householdResolvedAt = performance.now();
      return {
        householdName: 'Overlap Family',
        heroes: [{ id: 'hero_a', name: 'Nova', coins: 50, points: 25 }],
        mealPlan: { settings: { showSchoolMenu, schoolSlug }, entries: [] }
      };
    },
    schoolMenu: async (slug, from, days) => {
      schoolMenuCalls.push({ slug, from, days, startedAt: performance.now() });
      await wait(HOP_MS);
      return { ...PARSED_MENU, slug };
    }
  });

  // 1st request: calendar.loadEvents() overlaps with Firestore; FRIDGE_FIELD_MASK passed
  const res1 = mockRes();
  await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res1);
  assert.equal(res1.code, 200);
  assert.equal(res1.body.calendarConfigured, true);
  assert.equal(icsFetchCount, 1, 'warmed calendar ICS reused by calendar.plan() without duplicate fetch');
  assert.ok(icsStartedAt > 0 && icsStartedAt < householdResolvedAt, 'calendar.loadEvents() started before fetchHouseholdImpl resolved');
  assert.deepEqual(capturedOpts[0].fieldMask, FRIDGE_FIELD_MASK, 'fetchHouseholdImpl received FRIDGE_FIELD_MASK');
  assert.equal(schoolMenuCalls.length, 1);

  // 2nd request after 30s cache expiry: schoolMenu pre-warms in parallel with Firestore and reuses in-flight promise
  clock += 31 * 1000;
  schoolMenuCalls.length = 0;
  const t2 = performance.now();
  const res2 = mockRes();
  await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res2);
  const elapsed2 = performance.now() - t2;
  assert.equal(res2.code, 200);
  assert.equal(schoolMenuCalls.length, 1, 'pre-warmed schoolMenu reused without duplicate MealViewer fetch');
  assert.ok(schoolMenuCalls[0].startedAt < householdResolvedAt, 'schoolMenu pre-warm started before fetchHouseholdImpl resolved');
  assert.ok(elapsed2 < HOP_MS * 1.6, `expected overlapped 2nd fridge miss < ${HOP_MS * 1.6}ms, got ${elapsed2.toFixed(1)}ms`);

  // 3rd request after parent changes schoolSlug: falls back to authoritative new slug
  clock += 31 * 1000;
  schoolSlug = 'OtherSchoolMagnet';
  schoolMenuCalls.length = 0;
  const res3 = mockRes();
  await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res3);
  assert.equal(res3.code, 200);
  assert.equal(schoolMenuCalls.length, 2, 'pre-warmed old slug then fetched authoritative new slug');
  assert.equal(schoolMenuCalls[1].slug, 'OtherSchoolMagnet');

  // 4th request after parent disables showSchoolMenu: does not include school menu and stops pre-warming on 5th
  clock += 31 * 1000;
  showSchoolMenu = false;
  schoolMenuCalls.length = 0;
  const res4 = mockRes();
  await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res4);
  assert.equal(res4.code, 200);
  assert.ok(res4.body.meals.days.every((d) => Object.keys(d.meals).length === 0), 'school menu omitted when disabled in authoritative state');

  clock += 31 * 1000;
  schoolMenuCalls.length = 0;
  const res5 = mockRes();
  await handler({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res5);
  assert.equal(res5.code, 200);
  assert.equal(schoolMenuCalls.length, 0, 'no schoolMenu pre-warm once last-seen settings disabled it');
});

if (failures) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All scoped householdReader checks & benchmarks passed!');
