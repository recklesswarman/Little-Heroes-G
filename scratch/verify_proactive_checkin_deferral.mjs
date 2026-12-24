import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { hasCatalog, registerCatalog } from '../src/state/storeCatalogs.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  buildProactiveCheckinPayload,
  resetDashboardAsyncState
} from '../src/views/DashboardView.js';
import {
  checkProactiveTriggerAGY,
  canRunProactiveCheckin,
  getProactiveHouseholdId,
  isLocalStaticPreviewHost
} from '../src/services/proactiveCheckinService.js';

let passed = 0;
let failed = 0;

async function runCheck(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

console.log('🧪 Proactive Check-In Extraction & Post-Paint Deferral Verification\n');

// ── 1. Static source & dependency guardrails ─────────────────────────────────
await runCheck('DashboardView.js does not import heroAgentService.js or eagerly ensure dynamicWaypoints', () => {
  const dashSrc = readFileSync('src/views/DashboardView.js', 'utf8');
  assert.ok(!dashSrc.includes('heroAgentService.js'), 'DashboardView.js must not import heroAgentService.js');
  assert.ok(!dashSrc.includes("ensureCatalog('dynamicWaypoints')"), 'DashboardView.js must not eagerly ensure dynamicWaypoints');
  assert.ok(!dashSrc.includes('ensureCatalog("dynamicWaypoints")'), 'DashboardView.js must not eagerly ensure dynamicWaypoints');
  assert.ok(dashSrc.includes("import('../services/proactiveCheckinService.js')"), 'DashboardView.js must dynamically import proactiveCheckinService.js');
  assert.ok(dashSrc.includes('requestIdleCallback'), 'DashboardView.js must schedule proactive check-in with requestIdleCallback');
});

await runCheck('proactiveCheckinService.js stays lightweight and keeps heroContext/safety inside its deferred import path', () => {
  const svcSrc = readFileSync('src/services/proactiveCheckinService.js', 'utf8');
  const importMatches = [...svcSrc.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(
    importMatches.sort(),
    ['../../shared/heroContextPayload.js', '../state/store.js', './companionSafety.js', './serverApi.js'],
    `proactiveCheckinService.js must only import lightweight entry/context/safety modules, got: ${JSON.stringify(importMatches)}`
  );
  assert.ok(svcSrc.includes('ensureAuth: false'), 'proactiveCheckinService.js must pass ensureAuth: false to getBearerAuthHeaders');
  assert.ok(svcSrc.includes('AbortSignal.timeout(6000)'), 'proactiveCheckinService.js must enforce 6000ms AbortSignal.timeout');
});

// ── 2. buildProactiveCheckinPayload parity with and without dynamicWaypoints ──
await runCheck('buildProactiveCheckinPayload computes identical completedQuestsCount with or without dynamicWaypoints loaded', async () => {
  assert.equal(hasCatalog('dynamicWaypoints'), false, 'dynamicWaypoints catalog should start unloaded in this test');

  const now = new Date();
  const todayIso = now.toISOString();
  const easyHero = {
    id: 'hero_easy_parity',
    name: 'Pip',
    streak: 4,
    gameDifficulty: 'easy',
    lastBrushedMorning: now.toDateString(),
    lastBrushedEvening: ''
  };
  const mediumHero = {
    id: 'hero_med_parity',
    name: 'Nova',
    streak: 7,
    gameDifficulty: 'medium',
    lastBrushedMorning: now.toDateString(),
    lastBrushedEvening: now.toDateString()
  };

  const origState = {
    heroes: store.state.heroes,
    selectedHero: store.state.selectedHero,
    habitIslands: store.state.habitIslands,
    taskForest: store.state.taskForest,
    taskCompletionLogs: store.state.taskCompletionLogs
  };

  try {
    store.state.heroes = [easyHero, mediumHero];
    store.state.habitIslands = [
      { id: 'brush_teeth_am', title: 'Brush Teeth AM', zone: 'Habit Islands' },
      { id: 'drink_water', title: 'Drink Water', zone: 'Habit Islands' }
    ];
    store.state.taskForest = [
      { id: 'homework', title: 'Homework', zone: 'Task Forest' },
      { id: 'task_custom_hw', title: 'Picture Book', zone: 'Task Forest' },
      // Duplicate ID across taskForest & habitIslands to verify deduplication
      { id: 'drink_water', title: 'Drink Water', zone: 'Task Forest' }
    ];
    store.state.taskCompletionLogs = [
      { taskId: 'brush_teeth_am', heroId: easyHero.id, timestamp: todayIso },
      { taskId: 'drink_water', heroId: easyHero.id, timestamp: todayIso },
      { taskId: 'homework', heroId: easyHero.id, timestamp: todayIso }, // hidden by easy age-tier!
      { taskId: 'task_custom_hw', heroId: easyHero.id, timestamp: todayIso },
      { taskId: 'brush_teeth_am', heroId: mediumHero.id, timestamp: todayIso },
      { taskId: 'homework', heroId: mediumHero.id, timestamp: todayIso }
    ];

    // Measure WITHOUT dynamicWaypoints loaded
    store.state.selectedHero = easyHero;
    const easyWithoutCatalog = buildProactiveCheckinPayload(store.getState(), now);
    store.state.selectedHero = mediumHero;
    const medWithoutCatalog = buildProactiveCheckinPayload(store.getState(), now);

    assert.equal(hasCatalog('dynamicWaypoints'), false, 'buildProactiveCheckinPayload must not load dynamicWaypoints');
    assert.equal(easyWithoutCatalog.completedQuestsCount, 3, 'easy hero counts brush_teeth_am + drink_water (deduped) + task_custom_hw, excluding default homework');
    assert.equal(medWithoutCatalog.completedQuestsCount, 2, 'medium hero counts brush_teeth_am + homework');

    // Now register dynamicWaypoints and verify exact parity
    const dwMod = await import('../src/utils/dynamicWaypoints.js');
    registerCatalog('dynamicWaypoints', dwMod);
    assert.equal(hasCatalog('dynamicWaypoints'), true, 'dynamicWaypoints catalog is now registered');

    store.state.selectedHero = easyHero;
    const easyWithCatalog = buildProactiveCheckinPayload(store.getState(), now);
    store.state.selectedHero = mediumHero;
    const medWithCatalog = buildProactiveCheckinPayload(store.getState(), now);

    assert.deepEqual(easyWithoutCatalog, easyWithCatalog, 'easy hero payload must match with and without dynamicWaypoints');
    assert.deepEqual(medWithoutCatalog, medWithCatalog, 'medium hero payload must match with and without dynamicWaypoints');
  } finally {
    store.state.heroes = origState.heroes;
    store.state.selectedHero = origState.selectedHero;
    store.state.habitIslands = origState.habitIslands;
    store.state.taskForest = origState.taskForest;
    store.state.taskCompletionLogs = origState.taskCompletionLogs;
  }
});

// ── 3. Eligibility helper & service error resilience ─────────────────────────
await runCheck('proactiveCheckinService guards preview/unlinked hosts and returns null on 401/503/errors', async () => {
  const origFetch = globalThis.fetch;
  const origHousehold = store.state.household;
  const origLocation = window.location;

  try {
    assert.equal(isLocalStaticPreviewHost({ location: { hostname: 'localhost', port: '3000' } }), true);
    assert.equal(isLocalStaticPreviewHost({ location: { hostname: '127.0.0.1', port: '4173' } }), true);
    assert.equal(isLocalStaticPreviewHost({ location: { hostname: '127.0.0.1', port: '8000' } }), false);
    assert.equal(isLocalStaticPreviewHost({ location: { hostname: 'localhost', port: '5173' } }), false);
    assert.equal(isLocalStaticPreviewHost({ location: { hostname: 'littleheroes.example.com', port: '' } }), false);

    assert.equal(getProactiveHouseholdId({ householdId: 'HH-EXPLICIT' }, { household: { syncCode: 'HH-STATE' } }), 'HH-EXPLICIT');
    assert.equal(getProactiveHouseholdId(null, { household: { id: 'hh_doc_1', syncCode: 'HH-STATE' } }), 'hh_doc_1');
    assert.equal(getProactiveHouseholdId(null, { household: { syncCode: 'fam_1234' } }), 'FAM_1234');
    assert.equal(getProactiveHouseholdId(null, { household: {} }), null);

    assert.equal(canRunProactiveCheckin({ household: { syncCode: 'FAM_1234' } }, { win: { location: { hostname: 'localhost', port: '3000' } } }), false);
    assert.equal(canRunProactiveCheckin({ household: {} }, { win: { location: { hostname: 'localhost', port: '8000' } } }), false);
    assert.equal(canRunProactiveCheckin({ household: { syncCode: 'FAM_1234' } }, { win: { location: { hostname: 'localhost', port: '8000' } } }), true);

    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    store.state.household = { syncCode: 'FAM_5555' };

    for (const status of [401, 503]) {
      globalThis.fetch = async () => ({ ok: false, status, json: async () => ({ error: 'fail' }) });
      const res = await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Mia' });
      assert.equal(res, null, `HTTP ${status} must return null`);
    }

    globalThis.fetch = async () => { throw new Error('TimeoutError'); };
    const errRes = await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Mia' });
    assert.equal(errRes, null, 'Thrown timeout error must return null');
  } finally {
    globalThis.fetch = origFetch;
    store.state.household = origHousehold;
    window.location = origLocation;
  }
});

// ── 4. Deferral timing, eligibility skipping, and timer cancellation ─────────
await runCheck('DashboardView defers proactive check-in, skips unlinked/preview, and cancels stale timers on hero switch & reset', async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origRic = window.requestIdleCallback;
  const origCancelRic = window.cancelIdleCallback;
  const origFetch = globalThis.fetch;
  const origLocation = window.location;
  const origHousehold = store.state.household;
  const origSelectedHero = store.state.selectedHero;
  const origHeroes = store.state.heroes;
  const RealDate = globalThis.Date;

  // Pin local clock to Wednesday 19:00 (inside bedtime pre-curfew window for default 20:00 curfew)
  const pinnedEvening = new RealDate(2026, 2, 18, 19, 0, 0, 0).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [pinnedEvening]));
    }
    static now() {
      return pinnedEvening;
    }
  };

  const scheduledTimers = new Map();
  const scheduledIdles = new Map();
  let nextTimerId = 1000;
  let nextIdleId = 5000;

  globalThis.setTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    scheduledTimers.set(id, { fn, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    scheduledTimers.delete(id);
  };
  window.requestIdleCallback = (fn, opts) => {
    const id = nextIdleId++;
    scheduledIdles.set(id, { fn, opts });
    return id;
  };
  window.cancelIdleCallback = (id) => {
    scheduledIdles.delete(id);
  };

  const proactiveRequests = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/api/rex/proactive')) {
      const body = JSON.parse(init.body);
      proactiveRequests.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          should_notify: true,
          rex_message: {
            reply: `Time for bedtime adventure, ${body.heroName}!`,
            suggested_action: 'navigate:quest_map'
          }
        })
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  try {
    if (typeof store.completeOnboarding === 'function') store.completeOnboarding();
    const heroA = { id: 'hero_a_defer', name: 'Ava', streak: 3, gameDifficulty: 'medium' };
    const heroB = { id: 'hero_b_defer', name: 'Leo', streak: 5, gameDifficulty: 'medium' };
    store.state.heroes = [heroA, heroB];

    // 4a. Unlinked household skips scheduling completely
    resetDashboardAsyncState();
    scheduledTimers.clear();
    scheduledIdles.clear();
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    store.state.household = { id: '', syncCode: '', onboardingStage: 'completed' };
    store.state.selectedHero = heroA;
    attachDashboardListeners();
    const unlinked4s = [...scheduledTimers.values()].filter((t) => t.delay === 4000);
    assert.equal(unlinked4s.length, 0, 'unlinked household must not schedule 4000ms proactive timer');

    // 4b. Local static preview port (e.g., 3000) skips scheduling completely
    resetDashboardAsyncState();
    scheduledTimers.clear();
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '3000' };
    store.state.household = { syncCode: 'FAM_7777', onboardingStage: 'completed' };
    attachDashboardListeners();
    const preview4s = [...scheduledTimers.values()].filter((t) => t.delay === 4000);
    assert.equal(preview4s.length, 0, 'local static preview port must not schedule 4000ms proactive timer');

    // 4c. Linked household on port 8000 defers 4000ms + requestIdleCallback, and hero switch cancels stale timer
    resetDashboardAsyncState();
    scheduledTimers.clear();
    scheduledIdles.clear();
    proactiveRequests.length = 0;
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    store.state.household = { syncCode: 'FAM_7777', onboardingStage: 'completed' };
    store.state.selectedHero = heroA;

    const appRoot = document.getElementById('app');
    if (appRoot) appRoot.innerHTML = renderDashboardView();
    attachDashboardListeners();

    assert.equal(proactiveRequests.length, 0, 'proactive check-in must NOT fire synchronously on mount');
    const heroATimers = [...scheduledTimers.entries()].filter(([, t]) => t.delay === 4000);
    assert.equal(heroATimers.length, 1, 'Hero A should schedule exactly one 4000ms proactive timer');
    const [heroATimerId] = heroATimers[0];

    // Switch to Hero B before Hero A's timer fires
    store.state.selectedHero = heroB;
    if (appRoot) appRoot.innerHTML = renderDashboardView();
    attachDashboardListeners();

    assert.equal(scheduledTimers.has(heroATimerId), false, 'Hero A pending timer must be cancelled on hero switch');
    const heroBTimers = [...scheduledTimers.entries()].filter(([, t]) => t.delay === 4000);
    assert.equal(heroBTimers.length, 1, 'Hero B should schedule a fresh 4000ms proactive timer');

    // Fire Hero B's 4000ms timer -> should enqueue requestIdleCallback, not fetch yet
    const [heroBTimerId, heroBTimer] = heroBTimers[0];
    scheduledTimers.delete(heroBTimerId);
    heroBTimer.fn();
    assert.equal(proactiveRequests.length, 0, 'proactive check-in waits for requestIdleCallback after 4000ms timer');
    assert.equal(scheduledIdles.size, 1, 'requestIdleCallback should be scheduled after 4000ms timer');

    // Fire requestIdleCallback -> runs dynamic import & POST /api/rex/proactive for Hero B ONLY
    const [[idleId, idleEntry]] = [...scheduledIdles.entries()];
    scheduledIdles.delete(idleId);
    idleEntry.fn();

    // Flush microtasks + real dynamic import resolution
    await new Promise((resolve) => origSetTimeout(resolve, 50));

    assert.equal(proactiveRequests.length, 1, 'exactly one proactive check-in request should fire (Hero B only)');
    assert.equal(proactiveRequests[0].heroName, 'Leo', 'proactive request must be for active Hero B, not cancelled Hero A');
    assert.equal(proactiveRequests[0].householdId, 'FAM_7777');

    // 4d. resetDashboardAsyncState cancels pending idle callback as well
    resetDashboardAsyncState();
    scheduledTimers.clear();
    scheduledIdles.clear();
    store.state.selectedHero = heroA;
    attachDashboardListeners();
    const [[tId, tEntry]] = [...scheduledTimers.entries()].filter(([, t]) => t.delay === 4000);
    scheduledTimers.delete(tId);
    tEntry.fn();
    assert.equal(scheduledIdles.size, 1, 'idle callback should be pending before reset');
    resetDashboardAsyncState();
    assert.equal(scheduledIdles.size, 0, 'resetDashboardAsyncState must cancel pending idle callback');
  } finally {
    resetDashboardAsyncState();
    globalThis.Date = RealDate;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    window.requestIdleCallback = origRic;
    window.cancelIdleCallback = origCancelRic;
    globalThis.fetch = origFetch;
    window.location = origLocation;
    store.state.household = origHousehold;
    store.state.selectedHero = origSelectedHero;
    store.state.heroes = origHeroes;
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);
