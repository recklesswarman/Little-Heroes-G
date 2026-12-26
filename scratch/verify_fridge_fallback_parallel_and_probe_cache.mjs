// Verification for Fridge Display parallel device fallback fetches and snapshot probe miss caching.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { resetTelemetryState } from '../src/services/telemetryService.js';
import { localDayKey } from '../src/services/schoolMenuService.js';
import {
  loadFridgeSnapshot,
  resetFridgeDisplayState,
  attachFridgeDisplayListeners,
  stopFridgeDisplay,
  renderFridgeDisplayView,
  SNAPSHOT_PROBE_COOLDOWN_MS
} from '../src/views/FridgeDisplayView.js';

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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TODAY = localDayKey();
const SAMPLE_CALENDAR_WEATHER = {
  current: { temp: 62, code: 1 },
  days: [
    { date: TODAY, emoji: '☀️', label: 'Calendar Sunny', high: 68, low: 50, rainChance: 0, wear: [{ emoji: '👕', text: 'T-shirt' }] }
  ]
};
const SAMPLE_DIRECT_WEATHER = {
  current: { temp: 44, code: 61 },
  days: [
    { date: TODAY, emoji: '🌧️', label: 'Direct Rain', high: 48, low: 39, rainChance: 80, wear: [{ emoji: '🧥', text: 'Raincoat' }] }
  ]
};
const SAMPLE_EXTRAS = {
  space: {
    title: 'Jupiter Clouds',
    image: 'https://apod.nasa.gov/apod/image/2611/jupiter.jpg',
    credit: 'NASA',
    fact: 'Jupiter has giant swirling storms.'
  },
  history: {
    text: 'On this day, explorers charted a new island!',
    source: 'Wikipedia'
  },
  sun: {
    sunrise: '2026-11-23T11:44:00.000Z',
    sunset: '2026-11-23T21:13:00.000Z'
  }
};
const SAMPLE_MEALS = {
  plan: { settings: { showSchoolMenu: true, schoolName: 'Oak Elementary' } },
  school: { school: 'Oak Elementary', days: [] },
  schoolError: '',
  days: [
    {
      date: TODAY,
      noSchool: false,
      meals: {
        lunch: {
          family: [],
          school: { main: [{ emoji: '🌮', name: 'Tacos' }], extras: [] }
        }
      }
    }
  ]
};
const SAMPLE_PLAN_NO_WEATHER = {
  configured: true,
  events: [{ day: TODAY, title: 'Soccer Practice', emoji: '⚽', time: '4:00 PM', heroIds: ['hero-1'] }],
  month: null
};
const SAMPLE_PLAN_WITH_WEATHER = {
  ...SAMPLE_PLAN_NO_WEATHER,
  weather: SAMPLE_CALENDAR_WEATHER
};

function setupConfiguredHousehold() {
  const state = store.getState();
  const backup = {
    isHouseholdConfigured: state.isHouseholdConfigured,
    household: state.household,
    heroes: state.heroes,
    mealPlan: state.mealPlan
  };
  state.isHouseholdConfigured = true;
  state.household = { syncCode: 'HERO-TEST9999', name: 'Test Family' };
  state.heroes = [{ id: 'hero-1', name: 'Nova', role: 'kid', streak: 3, points: 25, coins: 40 }];
  state.mealPlan = { settings: { showSchoolMenu: true, schoolSlug: 'north-elementary' }, entries: [] };
  return () => {
    state.isHouseholdConfigured = backup.isHouseholdConfigured;
    state.household = backup.household;
    state.heroes = backup.heroes;
    state.mealPlan = backup.mealPlan;
  };
}

console.log('🧪 Fridge Display Parallel Fallback & Snapshot Probe Cache Verification\n');

await test('cold device fallback starts calendar, weather, extras, and meals before any resolves', async () => {
  const restore = setupConfiguredHousehold();
  resetFridgeDisplayState();
  try {
    const calDef = deferred();
    const weatherDef = deferred();
    const extrasDef = deferred();
    const mealsDef = deferred();
    const started = [];

    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/fridge/snapshot')) {
        return { ok: false, status: 403, json: async () => ({ error: 'off network' }) };
      }
      if (u.includes('/api/fridge/extras')) {
        started.push('extras');
        return extrasDef.promise;
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const loadPromise = loadFridgeSnapshot({
      fetchImpl,
      now: 1_000_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: () => {
        started.push('calendar');
        return calDef.promise;
      },
      loadDeviceWeatherImpl: () => {
        started.push('weather');
        return weatherDef.promise;
      },
      loadDeviceMealsImpl: () => {
        started.push('meals');
        return mealsDef.promise;
      }
    });

    // Wait for the snapshot 403 probe to settle, then verify all 4 fallback fetches have started
    // while none of their promises have resolved yet.
    await sleep(15);
    assert.deepEqual(
      [...started].sort(),
      ['calendar', 'extras', 'meals', 'weather'],
      `All four fallback requests must start in parallel before any resolves; started=${JSON.stringify(started)}`
    );

    calDef.resolve(SAMPLE_PLAN_NO_WEATHER);
    weatherDef.resolve(SAMPLE_DIRECT_WEATHER);
    extrasDef.resolve({ ok: true, status: 200, json: async () => SAMPLE_EXTRAS });
    mealsDef.resolve(SAMPLE_MEALS);

    const snapshot = await loadPromise;
    assert.ok(snapshot, 'expected snapshot');
    assert.equal(snapshot.events[0]?.title, 'Soccer Practice');
    assert.equal(snapshot.weather?.days?.[0]?.label, 'Direct Rain');
    assert.equal(snapshot.extras?.space?.title, 'Jupiter Clouds');
    assert.equal(snapshot.meals?.days?.[0]?.meals?.lunch?.school?.main?.[0]?.name, 'Tacos');
  } finally {
    resetFridgeDisplayState();
    restore();
  }
});

await test('mock-latency benchmark: 4 x 60ms fallback sources finish near max(60ms), far below serial sum(240ms)', async () => {
  const restore = setupConfiguredHousehold();
  resetFridgeDisplayState();
  try {
    const LATENCY_MS = 60;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/fridge/snapshot')) {
        return { ok: false, status: 404, json: async () => ({ configured: false }) };
      }
      if (u.includes('/api/fridge/extras')) {
        await sleep(LATENCY_MS);
        return { ok: true, status: 200, json: async () => SAMPLE_EXTRAS };
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const t0 = performance.now();
    const snapshot = await loadFridgeSnapshot({
      fetchImpl,
      now: 2_000_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => {
        await sleep(LATENCY_MS);
        return SAMPLE_PLAN_NO_WEATHER;
      },
      loadDeviceWeatherImpl: async () => {
        await sleep(LATENCY_MS);
        return SAMPLE_DIRECT_WEATHER;
      },
      loadDeviceMealsImpl: async () => {
        await sleep(LATENCY_MS);
        return SAMPLE_MEALS;
      }
    });
    const elapsedMs = performance.now() - t0;

    assert.ok(snapshot, 'expected snapshot');
    assert.ok(
      elapsedMs < LATENCY_MS * 3,
      `Expected parallel fallback wave (~${LATENCY_MS}ms) to be well below serial sum (${LATENCY_MS * 4}ms), got ${elapsedMs.toFixed(1)}ms`
    );
  } finally {
    resetFridgeDisplayState();
    restore();
  }
});

await test('fault isolation: rejection or error in any single fallback source leaves remaining sources intact and preserves reportError telemetry', async () => {
  const restore = setupConfiguredHousehold();
  const reported = [];
  resetTelemetryState({ transport: (_url, payload) => reported.push(payload) });
  try {
    // 1. Calendar rejects
    resetFridgeDisplayState();
    let snap = await loadFridgeSnapshot({
      fetchImpl: async (url) => (String(url).includes('/api/fridge/snapshot')
        ? { ok: false, status: 403, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => SAMPLE_EXTRAS }),
      now: 3_000_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => { throw new Error('calendar boom'); },
      loadDeviceWeatherImpl: async () => SAMPLE_DIRECT_WEATHER,
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    });
    assert.equal(snap.events.length, 0);
    assert.equal(snap.weather?.days?.[0]?.label, 'Direct Rain');
    assert.equal(snap.extras?.space?.title, 'Jupiter Clouds');
    assert.equal(snap.meals?.days?.[0]?.meals?.lunch?.school?.main?.[0]?.name, 'Tacos');

    // 2. Weather rejects
    resetFridgeDisplayState();
    snap = await loadFridgeSnapshot({
      fetchImpl: async (url) => (String(url).includes('/api/fridge/snapshot')
        ? { ok: false, status: 403, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => SAMPLE_EXTRAS }),
      now: 3_100_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => SAMPLE_PLAN_NO_WEATHER,
      loadDeviceWeatherImpl: async () => { throw new Error('weather boom'); },
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    });
    assert.equal(snap.events[0]?.title, 'Soccer Practice');
    assert.equal(snap.weather, null);
    assert.equal(snap.extras?.space?.title, 'Jupiter Clouds');
    assert.equal(snap.meals?.days?.[0]?.meals?.lunch?.school?.main?.[0]?.name, 'Tacos');

    // 3. Extras throws network error -> reportError telemetry fires + others populate
    resetFridgeDisplayState();
    reported.length = 0;
    snap = await loadFridgeSnapshot({
      fetchImpl: async (url) => {
        if (String(url).includes('/api/fridge/snapshot')) return { ok: false, status: 403, json: async () => ({}) };
        throw new Error('extras network down');
      },
      now: 3_200_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => SAMPLE_PLAN_NO_WEATHER,
      loadDeviceWeatherImpl: async () => SAMPLE_DIRECT_WEATHER,
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    });
    assert.equal(snap.events[0]?.title, 'Soccer Practice');
    assert.equal(snap.weather?.days?.[0]?.label, 'Direct Rain');
    assert.equal(snap.extras, null);
    assert.equal(snap.meals?.days?.[0]?.meals?.lunch?.school?.main?.[0]?.name, 'Tacos');
    assert.ok(
      reported.some((p) => p.component === 'FridgeDisplayView' && p.op === 'fetchFridgeExtras'),
      `Expected fetchFridgeExtras telemetry, got: ${JSON.stringify(reported)}`
    );

    // 4. Meals rejects
    resetFridgeDisplayState();
    snap = await loadFridgeSnapshot({
      fetchImpl: async (url) => (String(url).includes('/api/fridge/snapshot')
        ? { ok: false, status: 403, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => SAMPLE_EXTRAS }),
      now: 3_300_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => SAMPLE_PLAN_NO_WEATHER,
      loadDeviceWeatherImpl: async () => SAMPLE_DIRECT_WEATHER,
      loadDeviceMealsImpl: async () => { throw new Error('meals boom'); }
    });
    assert.equal(snap.events[0]?.title, 'Soccer Practice');
    assert.equal(snap.weather?.days?.[0]?.label, 'Direct Rain');
    assert.equal(snap.extras?.space?.title, 'Jupiter Clouds');
    assert.equal(snap.meals, null);
  } finally {
    resetTelemetryState();
    resetFridgeDisplayState();
    restore();
  }
});

await test('plan.weather precedence: calendar plan weather wins over direct weather, and cached plan.weather skips loadDeviceWeather', async () => {
  const restore = setupConfiguredHousehold();
  resetFridgeDisplayState();
  try {
    const fetchImpl = async (url) => (String(url).includes('/api/fridge/snapshot')
      ? { ok: false, status: 403, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => SAMPLE_EXTRAS });

    // Cold calendar plan returns weather -> plan.weather takes precedence over direct weather
    let directWeatherCalls = 0;
    const snapCold = await loadFridgeSnapshot({
      fetchImpl,
      now: 4_000_000,
      getLastCalendarPlanImpl: () => null,
      refreshFamilyCalendarImpl: async () => SAMPLE_PLAN_WITH_WEATHER,
      loadDeviceWeatherImpl: async () => {
        directWeatherCalls++;
        return SAMPLE_DIRECT_WEATHER;
      },
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    });
    assert.equal(directWeatherCalls, 1, 'cold path starts weather in parallel before calendar resolves');
    assert.equal(snapCold.weather?.days?.[0]?.label, 'Calendar Sunny', 'plan.weather must take precedence over direct weather');

    // Cached calendar plan with weather -> skips starting loadDeviceWeather completely
    directWeatherCalls = 0;
    const snapCached = await loadFridgeSnapshot({
      fetchImpl,
      now: 4_060_000,
      getLastCalendarPlanImpl: () => SAMPLE_PLAN_WITH_WEATHER,
      refreshFamilyCalendarImpl: async () => {
        throw new Error('should not refresh when cached plan exists');
      },
      loadDeviceWeatherImpl: async () => {
        directWeatherCalls++;
        return SAMPLE_DIRECT_WEATHER;
      },
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    });
    assert.equal(directWeatherCalls, 0, 'cached plan.weather must skip starting loadDeviceWeather');
    assert.equal(snapCached.weather?.days?.[0]?.label, 'Calendar Sunny');
  } finally {
    resetFridgeDisplayState();
    restore();
  }
});

await test('403 and 404 snapshot misses are cached during cooldown and re-probed after cooldown expires', async () => {
  const restore = setupConfiguredHousehold();
  try {
    for (const status of [403, 404]) {
      resetFridgeDisplayState();
      let snapshotCalls = 0;
      const fetchImpl = async (url) => {
        if (String(url).includes('/api/fridge/snapshot')) {
          snapshotCalls++;
          return { ok: false, status, json: async () => ({ error: 'unavailable' }) };
        }
        return { ok: true, status: 200, json: async () => SAMPLE_EXTRAS };
      };
      const baseOpts = {
        fetchImpl,
        getLastCalendarPlanImpl: () => SAMPLE_PLAN_WITH_WEATHER,
        loadDeviceWeatherImpl: async () => null,
        loadDeviceMealsImpl: async () => SAMPLE_MEALS
      };

      // Initial call probes /api/fridge/snapshot and gets 403/404
      const t0 = 5_000_000;
      const first = await loadFridgeSnapshot({ ...baseOpts, now: t0 });
      assert.ok(first, `status ${status}: initial fallback snapshot returned`);
      assert.equal(snapshotCalls, 1, `status ${status}: initial call probes snapshot`);

      // 60s later (inside cooldown) -> skips /api/fridge/snapshot
      const second = await loadFridgeSnapshot({ ...baseOpts, now: t0 + 60_000 });
      assert.ok(second, `status ${status}: follow-up fallback snapshot returned`);
      assert.equal(snapshotCalls, 1, `status ${status}: follow-up within cooldown must skip snapshot probe`);

      // Just before cooldown expiry -> still skips
      await loadFridgeSnapshot({ ...baseOpts, now: t0 + SNAPSHOT_PROBE_COOLDOWN_MS - 1 });
      assert.equal(snapshotCalls, 1, `status ${status}: probe skipped until cooldown expires`);

      // At cooldown expiry -> probes again
      await loadFridgeSnapshot({ ...baseOpts, now: t0 + SNAPSHOT_PROBE_COOLDOWN_MS });
      assert.equal(snapshotCalls, 2, `status ${status}: probe resumes once cooldown expires`);
    }
  } finally {
    resetFridgeDisplayState();
    restore();
  }
});

await test('transient 500 and network errors from /api/fridge/snapshot are NOT cached', async () => {
  const restore = setupConfiguredHousehold();
  try {
    // 1. HTTP 500 -> next refresh probes again and recovers on 200
    resetFridgeDisplayState();
    let calls = 0;
    let mode = '500';
    const piSnapshot = {
      today: TODAY,
      heroes: [{ id: 'pi-1', name: 'PiHero', done: 1, total: 1, waiting: 0, chores: [] }],
      events: [],
      familyDone: 1,
      familyTotal: 1
    };
    const fetchImpl = async (url) => {
      if (String(url).includes('/api/fridge/snapshot')) {
        calls++;
        if (mode === '500') return { ok: false, status: 500, json: async () => ({ error: 'server error' }) };
        if (mode === 'network') throw new Error('ECONNRESET');
        return { ok: true, status: 200, json: async () => piSnapshot };
      }
      return { ok: true, status: 200, json: async () => SAMPLE_EXTRAS };
    };
    const baseOpts = {
      fetchImpl,
      getLastCalendarPlanImpl: () => SAMPLE_PLAN_WITH_WEATHER,
      loadDeviceWeatherImpl: async () => null,
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    };

    const t0 = 6_000_000;
    await loadFridgeSnapshot({ ...baseOpts, now: t0 });
    assert.equal(calls, 1);

    mode = 'network';
    await loadFridgeSnapshot({ ...baseOpts, now: t0 + 60_000 });
    assert.equal(calls, 2, '500 error must not be cached');

    mode = '200';
    const recovered = await loadFridgeSnapshot({ ...baseOpts, now: t0 + 120_000 });
    assert.equal(calls, 3, 'network error must not be cached');
    assert.equal(recovered?.heroes?.[0]?.name, 'PiHero', 'Pi kiosk recovers on next refresh when 200 returns');
  } finally {
    resetFridgeDisplayState();
    restore();
  }
});

await test('resetFridgeDisplayState and clicking Retry button clear/bypass snapshot probe cooldown', async () => {
  const restore = setupConfiguredHousehold();
  const origFetch = globalThis.fetch;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const origGetElementById = document.getElementById;
  const RealDate = globalThis.Date;
  const noonMs = new RealDate(2026, 10, 23, 12, 0, 0).getTime();
  class NoonDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(noonMs);
      else super(...args);
    }
    static now() {
      return noonMs;
    }
  }
  try {
    // Part A: resetFridgeDisplayState clears cooldown
    resetFridgeDisplayState();
    let probeCalls = 0;
    const fetchImpl = async (url) => {
      if (String(url).includes('/api/fridge/snapshot')) {
        probeCalls++;
        return { ok: false, status: 403, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => SAMPLE_EXTRAS };
    };
    const opts = {
      fetchImpl,
      now: 7_000_000,
      getLastCalendarPlanImpl: () => SAMPLE_PLAN_WITH_WEATHER,
      loadDeviceWeatherImpl: async () => null,
      loadDeviceMealsImpl: async () => SAMPLE_MEALS
    };
    await loadFridgeSnapshot(opts);
    assert.equal(probeCalls, 1);
    await loadFridgeSnapshot({ ...opts, now: 7_060_000 });
    assert.equal(probeCalls, 1, 'cooldown active before reset');

    resetFridgeDisplayState();
    await loadFridgeSnapshot({ ...opts, now: 7_060_000 });
    assert.equal(probeCalls, 2, 'resetFridgeDisplayState clears cooldown and re-probes');

    // Part B: Clicking [data-fridge-retry] bypasses cooldown and re-probes /api/fridge/snapshot
    globalThis.Date = NoonDate;
    resetFridgeDisplayState();
    globalThis.setInterval = () => 1;
    globalThis.clearInterval = () => {};

    let uiProbeCalls = 0;
    let shouldReturn200 = false;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/fridge/snapshot')) {
        uiProbeCalls++;
        if (shouldReturn200) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              today: TODAY,
              heroes: [{ id: 'pi-retry', name: 'RetryHero', done: 1, total: 1, waiting: 0, chores: [] }],
              events: [],
              familyDone: 1,
              familyTotal: 1
            })
          };
        }
        return { ok: false, status: 403, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => SAMPLE_EXTRAS };
    };

    // Unconfigured household so initial 403 lands on unconfigured, and cooldown is now active.
    const state = store.getState();
    state.isHouseholdConfigured = false;
    state.heroes = [];

    const listeners = {};
    const bodyEl = { innerHTML: '', contains: () => false, querySelector: () => null };
    const rootEl = {
      id: 'fridge-display-root',
      dataset: {},
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      querySelector(sel) {
        if (sel === '[data-fridge-body]') return bodyEl;
        return null;
      },
      querySelectorAll() {
        return [];
      }
    };
    document.getElementById = (id) => (id === 'fridge-display-root' ? rootEl : origGetElementById.call(document, id));

    renderFridgeDisplayView();
    attachFridgeDisplayListeners();
    await sleep(25);
    assert.equal(uiProbeCalls, 1, 'initial mount probed snapshot and entered 403 cooldown');

    // Simulate clicking the Retry button while cooldown is active
    shouldReturn200 = true;
    const retryTarget = {
      closest: (sel) => (sel === '[data-fridge-retry]' ? { dataset: { fridgeRetry: '1' } } : null)
    };
    for (const fn of listeners.click || []) {
      fn({ target: retryTarget });
    }
    await sleep(25);
    assert.equal(uiProbeCalls, 2, 'clicking Retry must bypass cooldown and re-probe /api/fridge/snapshot');
    assert.ok(bodyEl.innerHTML.includes('RetryHero'), 'Retry click rendered recovered Pi snapshot');
  } finally {
    stopFridgeDisplay();
    resetFridgeDisplayState();
    globalThis.fetch = origFetch;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    document.getElementById = origGetElementById;
    globalThis.Date = RealDate;
    restore();
  }
});

if (failures) {
  console.error(`\n❌ ${failures} fridge fallback parallel / probe cache check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All fridge fallback parallel & probe cache checks passed');
process.exit(0);
