import './setup_mock_env.js';

// Regression checks for the toothbrush-battle voice/visibility hardening:
// 1. A speech recognizer that keeps ending right away must be restarted with a
//    delay and give up after a few quick failures (no tight restart loop), and
//    a pending restart must be cancelled when the battle is left.
// 2. Coming back to a hidden tab must only take away the seconds the throttled
//    1 Hz loop actually missed, not the ticks it already ran while hidden.
// 3. The visibilitychange listener is removed when the battle is left.

// No mediaDevices -> startBattle() starts voice recognition directly.
if (globalThis.navigator) delete globalThis.navigator.mediaDevices;

const recognizers = [];
class FakeSpeechRecognition {
  constructor() { this.started = 0; this.stopped = 0; recognizers.push(this); }
  start() { this.started++; }
  stop() { this.stopped++; }
  abort() { this.stopped++; }
}
globalThis.window.SpeechRecognition = FakeSpeechRecognition;

const docListeners = new Map();
const realDocAdd = globalThis.document.addEventListener;
const realDocRemove = globalThis.document.removeEventListener;
globalThis.document.addEventListener = (type, fn, ...rest) => {
  if (!docListeners.has(type)) docListeners.set(type, new Set());
  docListeners.get(type).add(fn);
  return realDocAdd?.call(globalThis.document, type, fn, ...rest);
};
globalThis.document.removeEventListener = (type, fn, ...rest) => {
  docListeners.get(type)?.delete(fn);
  return realDocRemove?.call(globalThis.document, type, fn, ...rest);
};

const { startBattle, abandonBattleIfRunning } = await import('../src/views/BattleView.js');
const { store } = await import('../src/state/store.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { console.log(`  ✅ PASS: ${msg}`); passed++; }
  else { console.error(`  ❌ FAIL: ${msg}`); failed++; }
}

// Runs fn with setTimeout captured instead of scheduled, returns the captures.
function captureTimeouts(fn) {
  const captured = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (cb, delay) => { captured.push({ cb, delay }); return 0; };
  try { fn(); } finally { globalThis.setTimeout = realSetTimeout; }
  return captured;
}

console.log('\n--- Voice recognizer restart is delayed, backed off and capped ---');
store.initColosseumBattle('sugar_bandit', 120);
startBattle();
assert(recognizers.length === 1 && recognizers[0].started === 1, `startBattle() starts one speech recognizer (got ${recognizers.length})`);

const delays = [];
let gaveUp = false;
for (let i = 0; i < 10; i++) {
  const current = recognizers[recognizers.length - 1];
  const before = recognizers.length;
  const timers = captureTimeouts(() => current.onend());
  assert(recognizers.length === before, `quick end #${i + 1} does not recreate the recognizer synchronously`);
  if (timers.length === 0) { gaveUp = true; break; }
  delays.push(timers[0].delay);
  timers[0].cb();
}
assert(gaveUp, 'restarts stop after repeated quick ends (no endless restart loop)');
assert(delays.length >= 1 && delays.length <= 5, `a bounded number of restarts were scheduled (got ${delays.length})`);
assert(delays.every((d, i) => i === 0 || d > delays[i - 1]), `restart delays back off (${delays.join(', ')} ms)`);

// A stale recognizer's onend (one that was replaced) never schedules anything.
const stale = recognizers[0];
const staleTimers = captureTimeouts(() => stale.onend());
assert(staleTimers.length === 0, 'onend of a replaced recognizer schedules no restart');

abandonBattleIfRunning();

console.log('\n--- Pending restart is cancelled when the battle is left ---');
store.initColosseumBattle('sugar_bandit', 120);
startBattle();
const live = recognizers[recognizers.length - 1];
const pending = captureTimeouts(() => live.onend());
assert(pending.length === 1, 'a restart is scheduled after the recognizer ends mid-battle');
abandonBattleIfRunning();
const countAfterAbandon = recognizers.length;
pending[0]?.cb();
assert(recognizers.length === countAfterAbandon, 'a restart that fires after leaving the battle does not start a new recognizer');

console.log('\n--- Visibility drift correction does not double-count ticks ---');
const capturedIntervals = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (cb, delay, ...rest) => {
  capturedIntervals.push({ cb, delay });
  return realSetInterval(() => {}, 1 << 30);
};
store.initColosseumBattle('sugar_bandit', 120);
try { startBattle(); } finally { globalThis.setInterval = realSetInterval; }
const visListeners = docListeners.get('visibilitychange');
assert(visListeners && visListeners.size === 1, 'startBattle() attaches one visibilitychange listener');
const onVis = [...(visListeners || [])][0];
// The 1 Hz countdown loop is the last 1000 ms interval startBattle() creates.
const oneHz = capturedIntervals.filter((t) => t.delay === 1000);
const tick = oneHz[oneHz.length - 1]?.cb;
let lastReported = null;
const realUpdateTimer = store.updateColosseumTimer;
store.updateColosseumTimer = function (remaining, ...rest) {
  lastReported = remaining;
  return realUpdateTimer?.call(this, remaining, ...rest);
};
const setHidden = (v) => Object.defineProperty(globalThis.document, 'hidden', { value: v, configurable: true, writable: true });

const realNow = Date.now;
let fakeNow = realNow();
Date.now = () => fakeNow;
try {
  tick();
  const r0 = lastReported;
  assert(typeof r0 === 'number' && r0 > 30, `brush countdown is running (remaining ${r0})`);

  // Throttled-but-running: the loop still ticked 10 times while hidden 10 s.
  setHidden(true); onVis();
  for (let i = 0; i < 10; i++) { fakeNow += 1000; tick(); }
  setHidden(false); onVis();
  tick();
  assert(lastReported === r0 - 11, `ticks that ran while hidden are not subtracted again (expected ${r0 - 11}, got ${lastReported})`);

  // Fully suspended: no ticks ran while hidden 10 s -> the missed seconds are applied.
  const r1 = lastReported;
  setHidden(true); onVis();
  fakeNow += 10_000;
  setHidden(false); onVis();
  tick();
  assert(lastReported === r1 - 11, `seconds missed while suspended are caught up (expected ${r1 - 11}, got ${lastReported})`);
} finally {
  Date.now = realNow;
  store.updateColosseumTimer = realUpdateTimer;
  setHidden(false);
}

abandonBattleIfRunning();
assert((docListeners.get('visibilitychange')?.size || 0) === 0, 'leaving the battle removes the visibilitychange listener');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);
