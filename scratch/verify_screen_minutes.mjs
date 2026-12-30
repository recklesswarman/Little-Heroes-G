/**
 * Each day's screen minutes on the website: a big game counts and sends them (screenMinutes.js),
 * and Progress shows the family's record (screenMinutesRecord.js).
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { ledgerClient, setCallableForTest } = await import('../src/services/ledgerClient.js');
const { walletService } = await import('../src/services/walletService.js');
const { store } = await import('../src/state/store.js');
const { SCREEN_MINUTES_KEY, countScreenMinute, localDay, sendScreenMinutes, _resetScreenMinutesForTest } =
  await import('../src/services/screenMinutes.js');
const { refreshScreenMinutes, screenMinutesOn, screenMinutesRecord, setScreenMinutesReaderForTest } =
  await import('../src/services/screenMinutesRecord.js');
const { aggregateMetrics, renderAnalyticsChartsSection } = await import('../src/components/ParentAnalyticsCharts.js');
const { ArcadeModal, ARCADE_MODAL_STATES } = await import('../src/arcade/ArcadeModal.js');

const saved = () => JSON.parse(localStorage.getItem(SCREEN_MINUTES_KEY) || '{}');
const restart = () => _resetScreenMinutesForTest();
let calls = [];
let answer = () => ({ saved: 1, refused: [] });
setCallableForTest(async ({ action, code, args }) => {
  if (action !== 'saveScreenMinutes') return {};
  calls.push({ code, ...structuredClone(args) });
  return answer(args);
});
const refuse = (code) => () => { throw Object.assign(new Error(code), { code }); };
localStorage.removeItem(SCREEN_MINUTES_KEY);
walletService.setLedgerMode('authoritative');

const noon = (day, minute = 0) => new Date(2026, 11, day, 12, minute);

// --- Without a family account nothing is kept ---
ledgerClient.setActiveHouseholdCode(null);
await countScreenMinute('kid_a', noon(28));
assert.deepEqual(saved(), {});
ledgerClient.setActiveHouseholdCode('MINUTES1');

// --- Whole totals go out, at first and then every five minutes ---
for (let i = 0; i < 7; i += 1) await countScreenMinute('kid_a', noon(28, i));
assert.deepEqual(calls.map((call) => call.days), [
  [{ heroId: 'kid_a', day: '2026-12-28', minutes: 1 }],
  [{ heroId: 'kid_a', day: '2026-12-28', minutes: 6 }]
]);
assert.match(calls[0].counter, /^[A-Za-z0-9_-]{8,64}$/);
assert.equal(calls[0].counter, calls[1].counter);
await sendScreenMinutes(noon(28, 8));
assert.equal(calls.at(-1).days[0].minutes, 7, 'closing the game sends the rest');
await sendScreenMinutes(noon(28, 9));
assert.equal(calls.length, 3, 'and nothing twice');

// --- Offline for days: each day's total waits, however long, and goes out once ---
restart();
calls = [];
answer = refuse('functions/unavailable');
await countScreenMinute('kid_a', noon(29));
await countScreenMinute('kid_b', noon(30));
await countScreenMinute('kid_b', noon(30, 1));
answer = () => ({ saved: 1, refused: [{ index: 0, reason: 'kid' }] });
restart(); // the browser was closed meanwhile
calls = [];
await sendScreenMinutes(noon(31));
assert.deepEqual(calls.map((call) => call.days), [[
  { heroId: 'kid_a', day: '2026-12-29', minutes: 1 },
  { heroId: 'kid_b', day: '2026-12-30', minutes: 2 }
]]);
await sendScreenMinutes(noon(31));
assert.equal(calls.length, 1, 'what the server refused is not sent again either');

// --- A minute played while the totals are on their way isn't lost ---
restart();
calls = [];
let arrive;
answer = () => new Promise((resolve) => { arrive = () => resolve({ saved: 1, refused: [] }); });
const first = countScreenMinute('kid_a', noon(31));
while (!arrive) await new Promise((resolve) => setTimeout(resolve, 1));
await countScreenMinute('kid_a', noon(31, 1));
const arriveFirst = arrive;
answer = () => ({ saved: 1, refused: [] });
arriveFirst();
await first;
assert.deepEqual(calls.map((call) => call.days[0].minutes), [1, 2]);

// --- A server that says no isn't asked again right away, and nothing is thrown away ---
restart();
calls = [];
answer = refuse('functions/permission-denied');
await countScreenMinute('kid_a', noon(31, 10));
await sendScreenMinutes(noon(31, 11));
assert.equal(calls.length, 1);
answer = () => ({ saved: 1, refused: [] });
await sendScreenMinutes(noon(31, 16));
assert.equal(calls.at(-1).days[0].minutes, 3);

// --- Another family on this device has its own count; old days go ---
restart();
calls = [];
ledgerClient.setActiveHouseholdCode('MINUTES2');
await countScreenMinute('kid_z', noon(31));
assert.deepEqual([calls[0].code, calls[0].days.length], ['MINUTES2', 1]);
assert.notEqual(calls[0].counter, saved().MINUTES1.counter);
ledgerClient.setActiveHouseholdCode('MINUTES1');
await countScreenMinute('kid_a', new Date(2027, 1, 3, 12));
assert.deepEqual(Object.keys(saved().MINUTES1.days.kid_a), ['2026-12-31', '2027-02-03']);
assert.equal(localDay(new Date(2027, 0, 5, 23, 59)), '2027-01-05');

// --- An older household without the ledger has no record on the server ---
restart();
calls = [];
walletService.setLedgerMode('legacy');
await countScreenMinute('kid_a', new Date());
assert.equal(calls.length, 0);
walletService.setLedgerMode('authoritative');

// --- A big game counts its minutes, and sends them when it closes ---
restart();
calls = [];
localStorage.removeItem(SCREEN_MINUTES_KEY);
const kidOf = (id, more = {}) => ({ id, name: id, avatar: '', dailyMaxScreenTime: 60, screenTimeMinutes: 60, ...more });
store.state.heroes = [kidOf('kid_a'), kidOf('kid_b')];
store.state.selectedHero = store.state.heroes[0];
store.consumeScreenTime = () => ({ locked: false, reason: null }); // whatever the time of day is
const realSetInterval = globalThis.setInterval;
let tick = null;
globalThis.setInterval = (fn, ms) => {
  if (ms === ArcadeModal.SCREEN_TIME_TICK_MS) { tick = fn; return { unref() {} }; }
  const timer = realSetInterval(fn, ms);
  timer.unref?.();
  return timer;
};
const modal = new ArcadeModal('starlight_runner', { difficulty: 'medium' });
modal.modalEl = document.createElement('div');
modal.setModalState(ARCADE_MODAL_STATES.READY);
modal.gameInstance = { pause() {}, destroy() {}, start() {} };
modal.startScreenTimeTracking();
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
tick();
await settle();
tick();
modal.isPaused = true;
tick();
await settle();
assert.equal(calls.length, 1);
modal.isPaused = false;
modal.close();
await settle();
assert.deepEqual(calls.map((call) => call.days), [1, 2].map((minutes) => [{ heroId: 'kid_a', day: localDay(), minutes }]));

// --- Progress: the record's sum, 0 for a day without play, and "Not recorded" before the record ---
const dayAgo = (n) => { const d = new Date(); return localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };
const used = (kid) => aggregateMetrics(kid, '7d').screenTime.redeemedMinutes;
const today = new Date().toDateString();
store.state.heroes = [
  kidOf('kid_a', { screenTimeUsedToday: 12, screenTimeUsageDate: today }),
  kidOf('kid_b', { screenTimeUsedToday: 40, screenTimeUsageDate: 'Thu Dec 24 2020' })
];
store.state.taskCompletionLogs = [];
setScreenMinutesReaderForTest(async () => { throw new Error('offline'); });
await refreshScreenMinutes();
assert.equal(screenMinutesRecord(), null);
assert.deepEqual(used('kid_a'), [null, null, null, null, null, null, 12]);

let reads = 0;
let kids = {
  kid_a: { from: dayAgo(4), days: { [dayAgo(3)]: { phone: 20, tablet: 15, rest: 1 }, [dayAgo(1)]: { phone: 61 }, [dayAgo(0)]: { phone: 5 } } },
  kid_b: { from: dayAgo(2), days: { [dayAgo(1)]: { phone: 4 }, [dayAgo(0)]: { tablet: 9 } } }
};
setScreenMinutesReaderForTest(async (code) => { reads += 1; assert.equal(code, 'MINUTES1'); return structuredClone(kids); });
await refreshScreenMinutes(1000);
await refreshScreenMinutes(2000);
assert.equal(reads, 1, 'asked at most once a minute');
assert.deepEqual(used('kid_a'), [null, null, 0, 36, 0, 61, 12], "today's own count is ahead of the record");
assert.deepEqual(used('kid_b'), [null, null, null, null, 0, 4, 9], "yesterday's count isn't today's");
assert.deepEqual(used('all'), [null, null, 0, 36, 0, 65, 21]);
assert.equal(screenMinutesOn('constructor', dayAgo(0)), null);
const html = renderAnalyticsChartsSection('kid_a', '7d');
assert(html.includes('Not recorded') && html.includes('Reached Cap (60m)') && !html.includes('NaN') && !html.includes("aren't kept"));

const before = screenMinutesRecord();
await refreshScreenMinutes(90_000);
assert.equal(screenMinutesRecord(), before, 'the same answer changes nothing');
kids = { ...kids, kid_b: { from: dayAgo(2), days: {} } };
await refreshScreenMinutes(180_000);
assert.notEqual(screenMinutesRecord(), before);
ledgerClient.setActiveHouseholdCode('MINUTES2');
assert.equal(screenMinutesRecord(), null, "never another family's minutes");

console.log("✅ Each day's screen minutes on the website: all checks passed.");
process.exit(0);
