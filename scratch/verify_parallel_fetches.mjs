// Regression & benchmark checks for parallelized fridge, calendar, and household fetches
// and in-flight promise deduplication.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createCalendarService } from '../server/calendarService.js';
import { createFridgeHandler } from '../server/fridgeService.js';
import { createWeatherService } from '../server/weatherService.js';
import { createFridgeExtrasService } from '../server/fridgeExtrasService.js';
import { fetchHouseholdWithAdmin } from '../server/householdReader.js';

let failures = 0;
const unhandled = [];
process.on('unhandledRejection', (err) => {
  unhandled.push(err);
});

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const delay = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

const mockRes = () => {
  const r = { code: 200, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
};
const lanReq = () => ({ body: {}, headers: {}, socket: { remoteAddress: '192.168.1.50' } });

// Monday 2026-11-23, 7 PM Eastern
const NOW = Date.parse('2026-11-24T00:00:00Z');
const HEROES = [
  { id: 'kay', name: 'Nova', age: 7 },
  { id: 'kal', name: 'Milo', age: 4 }
];
const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT', 'UID:lib@x', 'DTSTART;VALUE=DATE:20261124', 'SUMMARY:Nova Library Day', 'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

const FORECAST_JSON = {
  current: { temperature_2m: 41.4, weather_code: 3 },
  daily: {
    time: ['2026-11-23', '2026-11-24', '2026-11-25'],
    weather_code: [3, 63, 0],
    temperature_2m_max: [47.2, 52.1, 30.4],
    temperature_2m_min: [33.9, 44.0, 18.0],
    precipitation_probability_max: [10, 85, 0],
    snowfall_sum: [0, 0, 0],
    uv_index_max: [2, 1, 2],
    wind_speed_10m_max: [8, 15, 5]
  }
};

const APOD_JSON = {
  date: '2026-11-23',
  title: 'Saturn Rings',
  media_type: 'image',
  url: 'https://apod.nasa.gov/apod/image/2611/saturn.jpg',
  copyright: 'NASA',
  explanation: 'Saturn has icy rings.'
};
const OTD_JSON = {
  selected: [
    { year: 1969, text: 'Apollo 12 astronauts landed on the Moon.', pages: [{ titles: { normalized: 'Apollo 12' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Apollo_12' } } }] }
  ]
};
const SUN_JSON = {
  status: 'OK',
  results: { sunrise: '2026-11-23T11:44:00+00:00', sunset: '2026-11-23T21:13:00+00:00' }
};

const HOUSEHOLD_STATE = {
  householdName: 'Hero Family',
  heroes: HEROES,
  taskForest: [{ id: 'make_bed', title: 'Make Bed', points: 10 }],
  habitIslands: [],
  taskCompletionLogs: [],
  mealPlan: { settings: { showSchoolMenu: true, schoolSlug: 'CanterburyStreetMagnet' }, entries: [] }
};

console.log('🧪 Parallel fetch benchmarks & in-flight deduplication');

await test('a fetch that throws at once still gets the stale forecast back, not a crash', async () => {
  let t = 1_000_000;
  let mode = 'ok';
  const weather = createWeatherService({
    env: {},
    now: () => t,
    fetchImpl: () => {
      if (mode === 'throw') throw new TypeError('network down');
      return Promise.resolve({ ok: true, json: async () => ({ daily: { time: ['2026-12-13'], weather_code: [0], temperature_2m_max: [10], temperature_2m_min: [2], precipitation_probability_max: [0] } }) });
    }
  });
  const first = await weather.get();
  assert.ok(first && first.days.length, 'first fetch works');
  mode = 'throw';
  t += 2 * 60 * 60 * 1000; // past the 1 h cache, inside the stale window
  const again = await weather.get();
  assert.deepEqual(again, first, 'the stale forecast comes back');
});

await test('calendarService.plan() runs ICS and weather in parallel (< 280ms for 150ms + 150ms mocks)', async () => {
  const weather = createWeatherService({
    env: {},
    now: () => NOW,
    fetchImpl: async () => {
      await delay(150);
      return { ok: true, json: async () => FORECAST_JSON };
    }
  });
  const cal = createCalendarService({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/calendar/ical/x/basic.ics' },
    now: () => NOW,
    weather,
    fetchImpl: async () => {
      await delay(150);
      return { ok: true, text: async () => ICS };
    }
  });

  const t0 = performance.now();
  const plan = await cal.plan(HEROES, { days: 7 });
  const elapsed = performance.now() - t0;

  assert.equal(plan.configured, true);
  assert.ok(plan.weather && plan.weather.days.length === 3, 'forecast attached');
  assert.ok(plan.events.some((e) => e.title === 'Nova Library Day'), 'ICS events parsed');
  assert.ok(elapsed < 280, `expected parallel plan < 280ms, got ${elapsed.toFixed(1)}ms`);
});

await test('calendarService.plan() returns immediately without calling weather when unconfigured', async () => {
  let weatherCalls = 0;
  const cal = createCalendarService({
    env: {},
    now: () => NOW,
    weather: { get: async () => { weatherCalls++; await delay(150); return null; } }
  });

  const t0 = performance.now();
  const plan = await cal.plan(HEROES, { days: 7 });
  const elapsed = performance.now() - t0;

  assert.deepEqual(plan, { configured: false, events: [], prepTasks: [] });
  assert.equal(weatherCalls, 0, 'weather.get must not be called when calendar is unconfigured');
  assert.ok(elapsed < 50, `expected immediate return, got ${elapsed.toFixed(1)}ms`);
});

await test('handleFridgeSnapshot runs 5 mocked 100ms upstreams in 2 overlapped stages (< 280ms)', async () => {
  let householdResolvedAt = 0;
  let weatherStartedAt = 0;
  let extrasStartedAt = 0;

  const handler = createFridgeHandler({
    env: { HOUSEHOLD_CODES: 'HERO-1334' },
    now: () => NOW,
    fetchHouseholdImpl: async () => {
      await delay(100);
      householdResolvedAt = performance.now();
      return HOUSEHOLD_STATE;
    },
    calendar: {
      plan: async () => {
        await delay(100);
        return { configured: true, events: [], prepTasks: [] };
      }
    },
    schoolMenu: async () => {
      await delay(100);
      return { school: 'Canterbury', days: {} };
    },
    weather: {
      get: async () => {
        weatherStartedAt = performance.now();
        await delay(100);
        return {
          current: { temp: 41, code: 3, label: 'Cloudy', emoji: '☁️' },
          days: [
            { date: '2026-11-23', high: 47, low: 34, rainChance: 10, code: 3, uv: 2, snow: 0, wind: 8 },
            { date: '2026-11-24', high: 52, low: 44, rainChance: 85, code: 63, uv: 1, snow: 0, wind: 15 }
          ]
        };
      }
    },
    extras: {
      get: async () => {
        extrasStartedAt = performance.now();
        await delay(100);
        return {
          space: { title: 'Saturn', image: 'https://apod.nasa.gov/apod/saturn.jpg', credit: 'NASA', fact: 'Rings' },
          history: { text: 'On this day in 1969, Moon!', source: 'Wikipedia' },
          sun: { sunrise: '2026-11-23T11:44:00.000Z', sunset: '2026-11-23T21:13:00.000Z' }
        };
      }
    }
  });

  const res = mockRes();
  const t0 = performance.now();
  await handler(lanReq(), res);
  const elapsed = performance.now() - t0;

  assert.equal(res.code, 200);
  assert.equal(res.body.heroes.length, 2);
  assert.ok(res.body.weather, 'direct weather forecast populated when calendar has none');
  assert.ok(res.body.extras?.space, 'extras populated');
  assert.ok(weatherStartedAt < householdResolvedAt, 'weather.get started before household resolved');
  assert.ok(extrasStartedAt < householdResolvedAt, 'extras.get started before household resolved');
  assert.ok(elapsed < 280, `expected 2-stage snapshot < 280ms, got ${elapsed.toFixed(1)}ms`);
});

await test('concurrent weather.get() from handleFridgeSnapshot and calendarService.plan() issues only 1 Open-Meteo request', async () => {
  let weatherFetchCalls = 0;
  const weather = createWeatherService({
    env: {},
    now: () => NOW,
    fetchImpl: async () => {
      weatherFetchCalls++;
      await delay(120);
      return { ok: true, json: async () => FORECAST_JSON };
    }
  });
  const calendar = createCalendarService({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/calendar/ical/x/basic.ics' },
    now: () => NOW,
    weather,
    fetchImpl: async () => {
      await delay(40);
      return { ok: true, text: async () => ICS };
    }
  });
  const handler = createFridgeHandler({
    env: { HOUSEHOLD_CODES: 'HERO-1334' },
    now: () => NOW,
    fetchHouseholdImpl: async () => {
      await delay(30);
      return HOUSEHOLD_STATE;
    },
    calendar,
    schoolMenu: async () => ({ school: 'Canterbury', days: {} }),
    weather,
    extras: { get: async () => null }
  });

  const res = mockRes();
  await handler(lanReq(), res);

  assert.equal(res.code, 200);
  assert.equal(weatherFetchCalls, 1, 'Open-Meteo must be fetched only once despite fridge + calendar both calling weather.get()');
  assert.ok(res.body.weather && res.body.weather.days.length === 2, 'forecast still present on snapshot');
});

await test('in-flight deduplication coalesces concurrent calls in weather, calendar, extras, and fridge handler', async () => {
  // 1. weatherService.get()
  let weatherCalls = 0;
  const weather = createWeatherService({
    env: {},
    now: () => NOW,
    fetchImpl: async () => {
      weatherCalls++;
      await delay(60);
      return { ok: true, json: async () => FORECAST_JSON };
    }
  });
  const wResults = await Promise.all([weather.get(), weather.get(), weather.get()]);
  assert.equal(weatherCalls, 1, 'weatherService.get coalesced 3 concurrent calls');
  assert.equal(wResults[0], wResults[1]);

  // 2. calendarService.loadEvents()
  let icsCalls = 0;
  const cal = createCalendarService({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/calendar/ical/x/basic.ics' },
    now: () => NOW,
    weather: { get: async () => null },
    fetchImpl: async () => {
      icsCalls++;
      await delay(60);
      return { ok: true, text: async () => ICS };
    }
  });
  const cResults = await Promise.all([cal.loadEvents(), cal.loadEvents(), cal.loadEvents()]);
  assert.equal(icsCalls, 1, 'calendarService.loadEvents coalesced 3 concurrent calls');
  assert.equal(cResults[0].length, cResults[1].length);

  // 3. fridgeExtrasService.daily()
  let extrasFetchCalls = 0;
  const extras = createFridgeExtrasService({
    env: {},
    now: () => NOW,
    kidFact: async () => 'On this day in 1969, astronauts visited the Moon!',
    fetchImpl: async (url) => {
      extrasFetchCalls++;
      await delay(60);
      const body = url.includes('nasa') ? APOD_JSON : url.includes('wikipedia') ? OTD_JSON : SUN_JSON;
      return { ok: true, json: async () => body };
    }
  });
  const eResults = await Promise.all([extras.get(), extras.get(), extras.get()]);
  assert.equal(extrasFetchCalls, 3, 'fridgeExtrasService.daily coalesced 3 concurrent get() calls into 3 upstream fetches (1 per extra)');
  assert.equal(eResults[0].space.title, 'Saturn Rings');
  assert.equal(eResults[2].space.title, 'Saturn Rings');

  // 4. handleFridgeSnapshot
  let householdCalls = 0;
  const handler = createFridgeHandler({
    env: { HOUSEHOLD_CODES: 'HERO-1334' },
    now: () => NOW,
    fetchHouseholdImpl: async () => {
      householdCalls++;
      await delay(60);
      return HOUSEHOLD_STATE;
    },
    calendar: { plan: async () => ({ configured: false, events: [], prepTasks: [] }) },
    schoolMenu: async () => ({ school: 'Canterbury', days: {} }),
    weather: { get: async () => null },
    extras: { get: async () => null }
  });
  const r1 = mockRes();
  const r2 = mockRes();
  const r3 = mockRes();
  await Promise.all([handler(lanReq(), r1), handler(lanReq(), r2), handler(lanReq(), r3)]);
  assert.equal(householdCalls, 1, 'handleFridgeSnapshot coalesced 3 concurrent requests into 1 household fetch');
  assert.equal(r1.code, 200);
  assert.equal(r2.code, 200);
  assert.equal(r3.code, 200);
  assert.deepEqual(r1.body, r2.body);
  assert.deepEqual(r2.body, r3.body);
});

await test('optional upstream failures are isolated and household failures produce no unhandled rejections', async () => {
  // Optional upstreams all fail -> snapshot still 200
  const resilient = createFridgeHandler({
    env: { HOUSEHOLD_CODES: 'HERO-1334' },
    now: () => NOW,
    fetchHouseholdImpl: async () => HOUSEHOLD_STATE,
    calendar: { plan: async () => { throw new Error('cal down'); } },
    schoolMenu: async () => { throw new Error('meals down'); },
    weather: { get: async () => { throw new Error('weather down'); } },
    extras: { get: async () => { throw new Error('extras down'); } }
  });
  const okRes = mockRes();
  await resilient(lanReq(), okRes);
  assert.equal(okRes.code, 200);
  assert.equal(okRes.body.calendarConfigured, false);
  assert.equal(okRes.body.weather, null);
  assert.equal(okRes.body.extras, null);

  // Household fails early while weather/extras reject later -> 502 and zero unhandled rejections
  const failing = createFridgeHandler({
    env: { HOUSEHOLD_CODES: 'HERO-1334' },
    now: () => NOW,
    fetchHouseholdImpl: async () => {
      await delay(10);
      throw new Error('firestore down');
    },
    calendar: { plan: async () => ({ configured: false, events: [] }) },
    schoolMenu: async () => ({ school: 'Canterbury', days: {} }),
    weather: { get: async () => { await delay(30); throw new Error('late weather error'); } },
    extras: { get: async () => { await delay(30); throw new Error('late extras error'); } }
  });
  const errRes = mockRes();
  await failing(lanReq(), errRes);
  assert.equal(errRes.code, 502);
  await delay(50);
  assert.equal(unhandled.length, 0, 'no unhandled rejections after early household failure');
});

await test('fetchHouseholdWithAdmin launches subcollections alongside household read and gates public/walletSummary on authoritative ledgerMode', async () => {
  function makeMockAdminDb(ledgerMode, { exists = true, rejectSubcollections = false } = {}) {
    const starts = {};
    const snapOf = (items) => ({
      empty: items.length === 0,
      docs: items.map((item) => ({ id: item.id, data: () => item }))
    });
    const docRef = {
      get: async () => {
        starts.household = performance.now();
        await delay(80);
        if (!exists) return { exists: false, data: () => undefined };
        return {
          exists: true,
          data: () => ({
            ledgerMode,
            heroes: [{ id: 'hero_a', name: 'Nova', coins: 10, points: 5 }]
          })
        };
      },
      collection: (name) => {
        if (name === 'public') {
          return {
            doc: (docId) => ({
              get: async () => {
                starts[`public/${docId}`] = performance.now();
                await delay(80);
                return {
                  exists: true,
                  data: () => ({ heroes: { hero_a: { coins: 250, points: 90, xp: 40, level: 4 } } })
                };
              }
            })
          };
        }
        return {
          get: async () => {
            starts[name] = performance.now();
            await delay(rejectSubcollections ? 20 : 80);
            if (rejectSubcollections) throw new Error(`subcollection ${name} failed`);
            if (name === 'tasks') return snapOf([{ id: 't1', title: 'Brush teeth' }]);
            return snapOf([]);
          }
        };
      }
    };
    const db = {
      collection: () => ({ doc: () => docRef })
    };
    return { db, starts };
  }

  // Authoritative: household + subcollections start together (80ms), then walletSummary (80ms) => ~160ms (< 220ms)
  const authMock = makeMockAdminDb('authoritative');
  const t0 = performance.now();
  const authState = await fetchHouseholdWithAdmin(authMock.db, 'HERO-1334');
  const elapsed = performance.now() - t0;

  assert.equal(authState.heroes[0].coins, 250, 'walletSummary merged');
  assert.equal(authState.taskForest.length, 1, 'subcollection tasks loaded');
  assert.ok('public/walletSummary' in authMock.starts, 'walletSummary was fetched');
  assert.ok(
    Math.abs(authMock.starts.tasks - authMock.starts.household) < 25,
    'tasks started alongside household read'
  );
  assert.ok(
    authMock.starts['public/walletSummary'] - authMock.starts.household >= 60,
    'walletSummary waited for household ledgerMode check'
  );
  assert.ok(elapsed < 220, `expected 2-round-trip authoritative read < 220ms, got ${elapsed.toFixed(1)}ms`);

  // Legacy: skips public/walletSummary completely
  const legacyMock = makeMockAdminDb('legacy');
  const legacyState = await fetchHouseholdWithAdmin(legacyMock.db, 'HERO-1334');
  assert.equal(legacyState.heroes[0].coins, 10, 'legacy balances kept');
  assert.equal('public/walletSummary' in legacyMock.starts, false, 'legacy household skips walletSummary read');
});

await test('fetchHouseholdWithAdmin completes in 1 round-trip when walletSummary is skipped and suppresses subcollection rejections on missing households', async () => {
  function makeMockAdminDb(ledgerMode, { exists = true, rejectSubcollections = false } = {}) {
    const starts = {};
    const snapOf = (items) => ({
      empty: items.length === 0,
      docs: items.map((item) => ({ id: item.id, data: () => item }))
    });
    const docRef = {
      get: async () => {
        starts.household = performance.now();
        await delay(80);
        if (!exists) return { exists: false, data: () => undefined };
        return {
          exists: true,
          data: () => ({
            ledgerMode,
            heroes: [{ id: 'hero_a', name: 'Nova', coins: 10, points: 5 }]
          })
        };
      },
      collection: (name) => {
        if (name === 'public') {
          return {
            doc: (docId) => ({
              get: async () => {
                starts[`public/${docId}`] = performance.now();
                await delay(80);
                return { exists: true, data: () => ({ heroes: { hero_a: { coins: 250 } } }) };
              }
            })
          };
        }
        return {
          get: async () => {
            starts[name] = performance.now();
            await delay(rejectSubcollections ? 20 : 80);
            if (rejectSubcollections) throw new Error(`late ${name} rejection`);
            if (name === 'tasks') return snapOf([{ id: 't1', title: 'Brush teeth' }]);
            return snapOf([]);
          }
        };
      }
    };
    return { db: { collection: () => ({ doc: () => docRef }) }, starts };
  }

  // 1 round-trip when includeWalletSummary is false (even for authoritative households)
  const noWalletMock = makeMockAdminDb('authoritative');
  const t1 = performance.now();
  const noWalletState = await fetchHouseholdWithAdmin(noWalletMock.db, 'HERO-1334', { includeWalletSummary: false });
  const elapsedNoWallet = performance.now() - t1;
  assert.equal(noWalletState.taskForest.length, 1);
  assert.equal('public/walletSummary' in noWalletMock.starts, false);
  assert.ok(Math.abs(noWalletMock.starts.tasks - noWalletMock.starts.household) < 25, 'tasks started alongside household');
  assert.ok(elapsedNoWallet < 140, `expected 1-round-trip read (< 140ms) when includeWalletSummary is false, got ${elapsedNoWallet.toFixed(1)}ms`);

  // 1 round-trip when ledgerMode is legacy
  const legacyMock = makeMockAdminDb('legacy');
  const t2 = performance.now();
  const legacyState = await fetchHouseholdWithAdmin(legacyMock.db, 'HERO-1334');
  const elapsedLegacy = performance.now() - t2;
  assert.equal(legacyState.taskForest.length, 1);
  assert.equal('public/walletSummary' in legacyMock.starts, false);
  assert.ok(Math.abs(legacyMock.starts.tasks - legacyMock.starts.household) < 25, 'tasks started alongside legacy household');
  assert.ok(elapsedLegacy < 140, `expected 1-round-trip read (< 140ms) for legacy household, got ${elapsedLegacy.toFixed(1)}ms`);

  // Missing household with rejecting in-flight subcollections: throws not found and leaves 0 unhandled rejections
  const missingMock = makeMockAdminDb('authoritative', { exists: false, rejectSubcollections: true });
  await assert.rejects(
    () => fetchHouseholdWithAdmin(missingMock.db, 'HERO-MISS'),
    /Household HERO-MISS not found/
  );
  await delay(50);
  assert.equal(unhandled.length, 0, 'no unhandled rejections when household does not exist');
});

if (unhandled.length) {
  failures++;
  console.error(`  ❌ Caught ${unhandled.length} unhandled promise rejection(s):`, unhandled);
}

if (failures) {
  console.error(`\n❌ ${failures} parallel fetch check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All parallel fetch & deduplication checks passed');
process.exit(0);
