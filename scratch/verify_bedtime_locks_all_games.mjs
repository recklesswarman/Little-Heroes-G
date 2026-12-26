/**
 * At bedtime, when paused, or when screen time is used up, all nine games lock: the four big arcade games and the five quick ones.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';

const at = (h, m = 0) => new Date(2026, 0, 15, h, m);
const kid = { id: 'kid_bedtime', bedtimeCurfew: '20:00', screenTimeMinutes: 30, screenTimeUsedToday: 0, dailyMaxScreenTime: 60 };
for (const [h, m, asleep] of [[20, 59, false], [21, 0, true], [23, 30, true], [0, 5, true], [6, 59, true], [7, 0, false], [12, 0, false]]) {
  assert.equal(store.isBedtime(at(h, m)), asleep, `${h}:${m}`);
}
assert.equal(store.getScreenTimeLockReason(kid, at(20, 30)), null, "a kid's own old time decides nothing");
assert.equal(store.getScreenTimeLockReason(kid, at(22)), 'curfew', 'big games follow the same clock');

// The server's setting reaches the store, is remembered for the next start, and can be changed or turned off.
const { applyBedtime, loadCachedBedtime, saveBedtime, bedtimeText } = await import('../src/services/householdBedtime.js');
const { walletService } = await import('../src/services/walletService.js');
assert.equal(bedtimeText(store.bedtime), '9:00 PM to 7:00 AM');
walletService._injectSnapshotForTest({ householdConfig: { timeZone: 'America/New_York', bedtime: { enabled: true, start: '20:30', end: '06:15' } } });
walletService.setLedgerMode('authoritative');
assert.equal(bedtimeText(store.bedtime), '8:30 PM to 6:15 AM', 'the wallet listener passes it on');
assert.deepEqual([store.isBedtime(at(20, 30)), store.isBedtime(at(6, 15))], [true, false]);
store.bedtime = { enabled: true, start: '21:00', end: '07:00' };
loadCachedBedtime(store);
assert.equal(store.bedtime.start, '20:30', 'remembered without internet');
const sent = [];
await saveBedtime(store, { run: async (action, args) => { sent.push([action, args]); return { bedtime: args }; } }, { enabled: false, start: '21:00', end: '07:00' });
assert.deepEqual(sent, [['setBedtime', { enabled: false, start: '21:00', end: '07:00' }]]);
assert.equal(store.isBedtime(at(23)), false, 'turned off');
await assert.rejects(saveBedtime(store, { run: async () => { throw new Error('refused'); } }, { enabled: true, start: '19:00', end: '07:00' }));
assert.equal(store.bedtime.enabled, false, 'a refused save changes nothing');
applyBedtime(store, { enabled: true, start: '00:30', end: '06:00' });
assert.deepEqual([[0, 29], [0, 31], [6, 0], [21, 0]].map(([h, m]) => store.isBedtime(at(h, m))), [false, true, false, false], 'a bedtime after midnight');
applyBedtime(store, null);
assert.equal(bedtimeText(store.bedtime), '9:00 PM to 7:00 AM', 'nothing saved yet means 9 PM to 7 AM');
walletService.stop();

// The live listener: a parent's change on the phone reaches an open tablet.
const heard = new Map();
walletService._setTestHooks({
  firestore: {},
  firestoreApi: {
    collection: (_db, ...path) => path.join('/'),
    doc: (_db, ...path) => path.join('/'),
    getDocsFromServer: async () => ({ forEach() {}, docs: [] }),
    onSnapshot: (ref, ...rest) => { heard.set(ref, rest.find((fn) => typeof fn === 'function')); return () => {}; }
  }
});
walletService.start('HERO-TEST');
await new Promise((resolve) => setTimeout(resolve, 20));
const tell = heard.get('households/HERO-TEST/ledger_config/household');
assert.ok(tell, 'listens to the household settings');
tell({ data: () => ({ bedtime: { enabled: true, start: '20:00', end: '07:30' } }), metadata: { fromCache: false } });
assert.equal(bedtimeText(store.bedtime), '8:00 PM to 7:30 AM');
tell({ data: () => undefined, metadata: { fromCache: true } });
assert.equal(store.bedtime.start, '20:00', 'an empty local copy does not reset it');
walletService.stop();
walletService._setTestHooks();
walletService._resetForTest();
applyBedtime(store, null);
walletService.setLedgerMode('legacy');
console.log('✅ one bedtime for the household');

const view = readFileSync(new URL('../src/views/DancePartyView.js', import.meta.url), 'utf8');
const guarded = (btn) => new RegExp(`${btn}\\.addEventListener\\('click', \\(\\) => \\{\\s+if \\(stopIfLocked\\(\\)\\) return;`).test(view);
for (const btn of ['launchTreatBtn', 'launchMemoryBtn', 'launchDiscoBtn', 'launchColorDashBtn', 'launchEchoMatchBtn', 'startTreatBtn', 'resetMemoryBtn', 'startColorDashBtn', 'startEchoMatchBtn', 'discoStartChallengeBtn', 'discoMusicBtn']) {
  assert.ok(guarded(btn), `${btn} checks the lock first`);
}

// Play it: a quick game opens by day, closes when screen time locks, and does not open again.
const buttons = new Map();
const realGet = document.getElementById.bind(document);
document.getElementById = (id) => {
  if (!['launch-memory-match-btn', 'launch-color-dash-btn', 'launch-echo-match-btn', 'launch-disco-party-btn', 'launch-treat-catch-btn'].includes(id)) return realGet(id);
  if (!buttons.has(id)) buttons.set(id, { addEventListener(type, fn) { this[type] = fn; } });
  return buttons.get(id);
};
const ticks = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { if (ms === 30000) { ticks.push(fn); return { unref() {} }; } const t = realSetInterval(fn, ms); t.unref?.(); return t; };
const { renderDancePartyView, attachDancePartyEvents, abandonDancePartyIfRunning } = await import('../src/views/DancePartyView.js');
const inHub = () => renderDancePartyView().includes('launch-memory-match-btn');
const live = store.state.selectedHero;
const open = { isScreenTimePaused: false, screenTimeMinutes: 30, screenTimeUsedToday: 0, screenTimeUsageDate: new Date().toDateString(), dailyMaxScreenTime: 60 };
const locks = {
  paused: () => { live.isScreenTimePaused = true; },
  daily_cap: () => { live.screenTimeUsedToday = 60; },
  bank_empty: () => { live.screenTimeMinutes = 0; },
  curfew: () => { store.isBedtime = () => true; }
};
for (const [reason, lock] of Object.entries(locks)) {
  Object.assign(live, open);
  store.isBedtime = () => false;
  ticks.length = 0;
  attachDancePartyEvents();
  buttons.get('launch-memory-match-btn').click();
  assert.equal(inHub(), false, `${reason}: the game opens while screen time is open`);
  attachDancePartyEvents();
  assert.equal(ticks.length, 1, 'an open quick game watches the lock');
  ticks[0]();
  assert.equal(inHub(), false, 'and stays open until then');
  lock();
  assert.equal(store.getScreenTimeLockReason(), reason);
  ticks[0]();
  assert.equal(inHub(), true, `${reason}: it closes`);
  for (const id of buttons.keys()) {
    attachDancePartyEvents();
    buttons.get(id).click();
    assert.equal(inHub(), true, `${reason}: ${id} stays shut`);
  }
}
abandonDancePartyIfRunning();
console.log('✅ all quick games lock with the big ones');
process.exit(0);
