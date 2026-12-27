// Leaving the battle any other way than its own buttons (bottom bar, map, back gesture)
// must stop its clock, sensors and song.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  abandonBattleIfRunning,
  attachBattleListeners,
  getBattleTelemetryState,
  renderBattleView,
  startBattle
} from '../src/views/BattleView.js';
import { store } from '../src/state/store.js';

const running = new Set();
const { setInterval: realSetInterval, clearInterval: realClearInterval, setTimeout: realSetTimeout } = globalThis;
globalThis.setInterval = (fn, ms) => {
  const id = realSetInterval(() => {}, 1 << 30);
  running.add(id);
  return id;
};
globalThis.clearInterval = (id) => {
  running.delete(id);
  return realClearInterval(id);
};
const waits = [];
globalThis.setTimeout = (fn, ms, ...rest) => {
  if (ms >= 1000) {
    waits.push({ fn, ms });
    return realSetTimeout(() => {}, 0);
  }
  return realSetTimeout(fn, ms, ...rest);
};
const useWait = (query) => {
  window.location.search = query;
  window.location.href = `http://localhost/${query}`;
};
const open = () => {
  document.body.innerHTML = renderBattleView();
  attachBattleListeners();
};
const settings = (enabled, seconds) =>
  store.updateParentSettings({ battleVideoEnabled: enabled, battleVideoIntroDelaySec: seconds });

// Walking away stops everything, and doing it twice is fine.
store.initColosseumBattle('sugar_bandit', 120);
startBattle({ manualMode: true });
assert.ok(running.size >= 1, 'the battle has a clock');
abandonBattleIfRunning();
assert.equal(running.size, 0, 'walking away stops every clock');
abandonBattleIfRunning();
console.log('  ✅ walking away stops the battle');

// Coming back waits for the kid; then the song plays before the battle.
useWait('');
settings(true, 15);
open();
assert.equal(getBattleTelemetryState().isBattleRunning, false);
assert.equal(waits.some((w) => w.ms === 15000), false, 'nothing starts before the kid taps');
document.getElementById('battle-preflight-fallback-btn').click();
assert.equal(getBattleTelemetryState().isIntroPending, true);
assert.equal(getBattleTelemetryState().isBattleRunning, false, 'the song plays first');
assert.ok(document.getElementById('battle-video-pip-root'), 'the song video is on the page');
waits.find((w) => w.ms === 15000).fn();
assert.equal(getBattleTelemetryState().isBattleRunning, true, 'then the battle begins');
assert.ok(document.getElementById('battle-video-pip-root'), 'and the video keeps playing');
abandonBattleIfRunning();
assert.equal(document.getElementById('battle-video-pip-root'), null, 'walking away stops the song too');
assert.equal(running.size, 0);
console.log('  ✅ the song plays 15 seconds, then the battle begins and the song goes on');

// Walking away during the song: the battle must not start later on another screen.
waits.length = 0;
open();
document.getElementById('battle-preflight-fallback-btn').click();
abandonBattleIfRunning();
assert.equal(getBattleTelemetryState().isIntroPending, false);
assert.equal(document.getElementById('battle-video-pip-root'), null);
console.log('  ✅ walking away during the song cancels the battle');

// The parent's own wait, and skipping it.
waits.length = 0;
settings(true, 5);
open();
document.getElementById('battle-preflight-fallback-btn').click();
assert.ok(waits.some((w) => w.ms === 5000), 'the wait set by the parent is used');
document.getElementById('battle-skip-intro-btn').click();
assert.equal(getBattleTelemetryState().isBattleRunning, true, 'skipping starts the battle');
abandonBattleIfRunning();
console.log('  ✅ the parent sets the wait, and the kid can skip it');

// No song: straight into the battle.
settings(false, 15);
open();
document.getElementById('battle-preflight-fallback-btn').click();
assert.equal(getBattleTelemetryState().isBattleRunning, true);
assert.equal(document.getElementById('battle-video-pip-root'), null);
abandonBattleIfRunning();
console.log('  ✅ with the song turned off the battle starts right away');

console.log('\n✅ Battle navigation passes.');
process.exit(0);
