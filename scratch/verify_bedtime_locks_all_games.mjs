/**
 * At bedtime all nine games sleep: the four big arcade games and the five quick ones.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';

const at = (h, m = 0) => new Date(2026, 0, 15, h, m);
const kid = { id: 'kid_bedtime', bedtimeCurfew: '21:00', screenTimeMinutes: 30, screenTimeUsedToday: 0, dailyMaxScreenTime: 60 };
for (const [h, m, asleep] of [[20, 59, false], [21, 0, true], [23, 30, true], [0, 5, true], [5, 59, true], [6, 0, false], [12, 0, false]]) {
  assert.equal(store.isBedtime(kid, at(h, m)), asleep, `${h}:${m}`);
}
assert.equal(store.isBedtime({ ...kid, bedtimeCurfew: '' }, at(23)), false, 'no bedtime set');
assert.equal(store.isBedtime({ ...kid, screenTimeUsedToday: 60 }, at(12)), false, 'used-up minutes are not bedtime');
assert.equal(store.getScreenTimeLockReason(kid, at(22)), 'curfew', 'big games follow the same clock');
console.log('✅ bedtime follows the time set for the kid');

const view = readFileSync(new URL('../src/views/DancePartyView.js', import.meta.url), 'utf8');
const guarded = (btn) => new RegExp(`${btn}\\.addEventListener\\('click', \\(\\) => \\{\\s+if \\(stopForBedtime\\(\\)\\) return;`).test(view);
for (const btn of ['launchTreatBtn', 'launchMemoryBtn', 'launchDiscoBtn', 'launchColorDashBtn', 'launchEchoMatchBtn', 'startTreatBtn', 'resetMemoryBtn', 'startColorDashBtn', 'startEchoMatchBtn', 'discoStartChallengeBtn', 'discoMusicBtn']) {
  assert.ok(guarded(btn), `${btn} checks bedtime first`);
}

// Play it: a quick game opens by day, closes when bedtime comes, and does not open again.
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
let night = false;
store.isBedtime = () => night;
store.isScreenTimeLocked = () => night;

attachDancePartyEvents();
buttons.get('launch-memory-match-btn').click();
assert.equal(inHub(), false, 'the game opens by day');
attachDancePartyEvents();
assert.equal(ticks.length, 1, 'an open quick game watches the clock');
ticks[0]();
assert.equal(inHub(), false, 'and stays open while it is still day');
night = true;
ticks[0]();
assert.equal(inHub(), true, 'it closes when bedtime comes');
for (const id of buttons.keys()) {
  attachDancePartyEvents();
  buttons.get(id).click();
  assert.equal(inHub(), true, `${id} stays shut at bedtime`);
}
abandonDancePartyIfRunning();
console.log('✅ all quick games sleep at bedtime');
process.exit(0);
