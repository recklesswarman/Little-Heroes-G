/**
 * verify_dino_workout_live_dom_and_circuit.mjs
 *
 * Verifies all 5 acceptance criteria for stabilizing Dino Workout live DOM & circuit flow:
 * 1. Clicking #btn-toggle-music or #btn-toggle-voice during ready, active, paused, or rest_break
 *    updates the button icon/classes/title in place without calling store.notify() or interrupting timers.
 * 2. Triggering store.notify() during ready, active, paused, or rest_break preserves live countdown,
 *    keeps pause button and 3D/2D stage paused when isPaused is true, and shows #btn-finish-workout
 *    or #btn-finish-circuit at zero seconds.
 * 3. Mode tabs (#btn-mode-circuit, #btn-mode-practice) and circuit step dots (.circuit-step-dot)
 *    remain disabled during ready, active, and rest_break.
 * 4. Selecting 30s, 45s, or 60s in Circuit mode updates the rewards banner totals and awards those
 *    exact Sparks, XP, and Coins when claiming the circuit trophy.
 * 5. Finishing or skipping a 10-second water break advances to the next circuit move and starts its
 *    3-2-1 countdown automatically until Move 8 completes.
 */

import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners,
  abandonDinoWorkoutIfRunning,
  getWorkoutRewards,
  DURATION_TIERS
} from '../src/views/DinoWorkoutView.js';
import { WorkoutHero3DStage } from '../src/components/WorkoutHero3DStage.js';
import { WorkoutHeroDuoCanvas } from '../src/components/WorkoutHeroDuoCanvas.js';
import { DINO_WORKOUTS } from '../src/data/petsData.js';

let passed = 0;
let failed = 0;

function assert(cond, msg, details = '') {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}${details ? ` (${details})` : ''}`);
    failed++;
  }
}

// Deterministic interval harness so we can advance 1s ticks instantaneously
const scheduledIntervals = new Map();
let nextIntervalId = 1;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;

globalThis.setInterval = (fn, ms) => {
  const id = nextIntervalId++;
  scheduledIntervals.set(id, { fn, ms });
  return id;
};
globalThis.clearInterval = (id) => {
  scheduledIntervals.delete(id);
};

function tickIntervals(times = 1) {
  for (let i = 0; i < times; i++) {
    const entries = Array.from(scheduledIntervals.entries());
    for (const [id, entry] of entries) {
      if (scheduledIntervals.has(id)) {
        entry.fn();
      }
    }
  }
}

function makeHero(id, name, gameDifficulty = 'medium') {
  return {
    id,
    name,
    gameDifficulty,
    coins: 100,
    points: 50,
    xp: 100,
    stars: 5,
    sparks: 20,
    streak: 1,
    activePetId: '2',
    unlockedPetIds: ['2'],
    avatar: 'assets/avatars/dragon.png',
    unlockedThemes: ['theme_dragon_emerald']
  };
}

let notifyCount = 0;
let currentHtml = '';
let latestMountedStage = null;

const origStageInit = WorkoutHero3DStage.prototype.init;
WorkoutHero3DStage.prototype.init = function wrappedInit(...args) {
  latestMountedStage = this;
  return origStageInit.apply(this, args);
};

function getActiveCanvas() {
  return latestMountedStage;
}

function mountView() {
  currentHtml = renderDinoWorkoutView();
  document.body.setMockHtml(currentHtml);
  attachDinoWorkoutListeners();
}

function getRenderedTextById(html, id) {
  const marker = `id="${id}"`;
  const idx = html.indexOf(marker);
  if (idx === -1) return '';
  const openEnd = html.indexOf('>', idx + marker.length);
  if (openEnd === -1) return '';
  const closeStart = html.indexOf('</', openEnd + 1);
  if (closeStart === -1) return '';
  return html.slice(openEnd + 1, closeStart).trim();
}

const unsubscribe = store.subscribe(() => {
  notifyCount++;
  mountView();
});

try {
  console.log('\n======================================================================');
  console.log('🦖 DINO WORKOUT LIVE DOM & CIRCUIT FLOW VERIFICATION');
  console.log('======================================================================\n');

  const hero = makeHero('hero_workout_test', 'Nova', 'medium');
  store.state.heroes = [hero];
  store.state.selectedHero = hero;
  store.state.pets = [{ id: '2', name: 'Raptor', joy: 50, energy: 60, xp: 0, sparks: 0 }];
  store.state.activeView = 'dino_workout';
  store.state.movementSessionHistory = [];
  store.state.taskCompletionLogs = [];

  // -------------------------------------------------------------------------
  // 0. Direct stage initialPaused constructor contract
  // -------------------------------------------------------------------------
  console.log('--- 0. WorkoutHero3DStage & WorkoutHeroDuoCanvas initialPaused contract ---');
  const stageDiv = document.createElement('div');
  const pausedStage = new WorkoutHero3DStage(stageDiv, {
    workoutId: 'velociraptor_run',
    coachId: '2',
    totalDuration: 45,
    initialPaused: true
  });
  assert(
    pausedStage.isPaused === true && (!pausedStage.fallbackCanvas || pausedStage.fallbackCanvas.isPaused === true),
    'WorkoutHero3DStage honors options.initialPaused=true (including 2D fallback)'
  );
  pausedStage.destroy();

  const duoDiv = document.createElement('div');
  const pausedDuo = new WorkoutHeroDuoCanvas(duoDiv, {
    workoutId: 'velociraptor_run',
    coachId: '2',
    totalDuration: 45,
    initialPaused: true
  });
  assert(pausedDuo.isPaused === true, 'WorkoutHeroDuoCanvas honors options.initialPaused=true');
  pausedDuo.destroy();

  // -------------------------------------------------------------------------
  // 1. In-place audio/voice toggles & locked controls during ready, active, paused, rest_break
  // -------------------------------------------------------------------------
  console.log('\n--- 1. In-place audio/voice toggles & locked controls across phases ---');
  abandonDinoWorkoutIfRunning();
  mountView();

  // Select 30s tier so ticking through moves is fast and verify circuit banner
  document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.click();
  assert(
    currentHtml.includes('Circuit Rewards:') &&
    currentHtml.includes('+80 Sparks') &&
    currentHtml.includes('+360 XP') &&
    currentHtml.includes('+320 Coins'),
    '30s Toddler Circuit banner displays exact tier-scaled totals (+80 Sparks, +360 XP, +320 Coins)'
  );

  // Start Move 1 -> enters 'ready' phase
  document.getElementById('btn-start-workout')?.click();
  assert(
    !document.getElementById('workout-ready-display').classList.contains('hidden') &&
    document.getElementById('workout-ready-display').textContent.trim() === '3',
    'Starting workout enters ready phase showing 3'
  );
  assert(
    document.getElementById('btn-mode-circuit').disabled === true &&
    document.getElementById('btn-mode-practice').disabled === true &&
    Array.from(document.querySelectorAll('.circuit-step-dot')).every(d => d.disabled === true),
    'Mode tabs and circuit step dots are disabled during ready phase'
  );

  // Toggle music & voice during ready phase -> zero store.notify()
  let beforeNotify = notifyCount;
  document.getElementById('btn-toggle-music')?.click();
  document.getElementById('btn-toggle-voice')?.click();
  assert(
    notifyCount === beforeNotify &&
    document.getElementById('music-toggle-icon')?.textContent === 'music_off' &&
    document.getElementById('voice-toggle-icon')?.textContent === 'voice_over_off',
    'Music and voice toggles update icons in place during ready phase without calling store.notify()'
  );

  // Tick 1s in ready (3 -> 2), then trigger store.notify() full re-render
  tickIntervals(1);
  assert(
    document.getElementById('workout-ready-display')?.textContent.trim() === '2',
    'Ready countdown ticks to 2'
  );
  store.notify();
  assert(
    !document.getElementById('workout-ready-display').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'workout-ready-display') === '2' &&
    document.getElementById('btn-mode-circuit').disabled === true &&
    document.getElementById('btn-mode-practice').disabled === true,
    'store.notify() during ready phase preserves visible overlay with live value (2) and disabled tabs'
  );

  // Tick remaining ready ticks (2 -> 1 -> GO! -> active)
  tickIntervals(1);
  assert(document.getElementById('workout-ready-display')?.textContent.trim() === '1', 'Live ready overlay updates to 1 after re-render');
  tickIntervals(1);
  assert(document.getElementById('workout-ready-display')?.textContent.trim() === 'GO!', 'Live ready overlay updates to GO! after re-render');
  tickIntervals(1);
  assert(
    document.getElementById('workout-ready-display').classList.contains('hidden') &&
    !document.getElementById('workout-active-controls').classList.contains('hidden') &&
    document.getElementById('workout-timer-display').textContent.trim() === '30s',
    'Ready countdown transitions into active phase with 30s timer on newly rendered DOM'
  );

  // Toggle music/voice back ON during active phase without store.notify()
  beforeNotify = notifyCount;
  document.getElementById('btn-toggle-music')?.click();
  document.getElementById('btn-toggle-voice')?.click();
  assert(
    notifyCount === beforeNotify &&
    document.getElementById('music-toggle-icon')?.textContent === 'music_note' &&
    document.getElementById('voice-toggle-icon')?.textContent === 'record_voice_over',
    'Music and voice toggles update icons in place during active phase without calling store.notify()'
  );

  // Tick 5s in active (30s -> 25s), then trigger background sync store.notify()
  tickIntervals(5);
  assert(document.getElementById('workout-timer-display')?.textContent.trim() === '25s', 'Active timer ticks to 25s');
  store.notify();
  assert(
    !document.getElementById('workout-active-controls').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'workout-timer-display') === '25s' &&
    getRenderedTextById(currentHtml, 'pause-resume-text') === 'Pause' &&
    getActiveCanvas()?.isPaused === false,
    'store.notify() during active phase preserves 25s timer, Pause label, and unpaused 3D stage'
  );

  // Tick 2s after re-render (25s -> 23s) to prove interval updates new live DOM
  tickIntervals(2);
  assert(document.getElementById('workout-timer-display')?.textContent.trim() === '23s', 'Active timer continues updating live DOM after store.notify() (23s)');

  // Pause workout, toggle audio in place, then trigger store.notify()
  document.getElementById('btn-pause-resume')?.click();
  beforeNotify = notifyCount;
  document.getElementById('btn-toggle-music')?.click();
  assert(
    notifyCount === beforeNotify &&
    document.getElementById('music-toggle-icon')?.textContent === 'music_off',
    'Music toggle updates in place while paused without calling store.notify()'
  );
  store.notify();
  assert(
    getRenderedTextById(currentHtml, 'pause-resume-icon') === 'play_arrow' &&
    getRenderedTextById(currentHtml, 'pause-resume-text') === 'Resume' &&
    getActiveCanvas()?.isPaused === true,
    'store.notify() while paused preserves Resume label/icon and mounts 3D/2D stage paused'
  );
  // Ticking while paused must not decrement remaining time
  tickIntervals(3);
  store.notify();
  assert(getRenderedTextById(currentHtml, 'workout-timer-display') === '23s', 'Timer stays frozen at 23s while paused across ticks');

  // Resume workout and finish Move 1 (23s -> 0s)
  document.getElementById('btn-pause-resume')?.click();
  assert(getActiveCanvas()?.isPaused === false, 'Resuming workout unpauses active stage');
  tickIntervals(23);

  // -------------------------------------------------------------------------
  // 2. Water Break (rest_break) re-render survival, audio toggle, and auto-advance
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Water break phase, re-render hydration & auto-advance to Move 2 ---');
  assert(
    !document.getElementById('workout-rest-display').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'rest-timer-display') === '10' &&
    document.getElementById('btn-mode-circuit').disabled === true &&
    document.getElementById('btn-mode-practice').disabled === true &&
    Array.from(document.querySelectorAll('.circuit-step-dot')).every(d => d.disabled === true),
    'Move 1 completion enters rest_break (10s) with mode tabs and circuit dots disabled'
  );

  beforeNotify = notifyCount;
  document.getElementById('btn-toggle-voice')?.click();
  assert(
    notifyCount === beforeNotify &&
    document.getElementById('voice-toggle-icon')?.textContent === 'voice_over_off',
    'Voice toggle updates in place during rest_break without calling store.notify()'
  );

  // Tick 3s in rest_break (10 -> 7), trigger store.notify(), then finish remaining 7s
  tickIntervals(3);
  assert(document.getElementById('rest-timer-display')?.textContent.trim() === '7', 'Water break ticks to 7');
  store.notify();
  assert(
    !document.getElementById('workout-rest-display').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'rest-timer-display') === '7' &&
    getActiveCanvas()?.isPaused === true,
    'store.notify() during rest_break preserves visible overlay with 7s remaining and paused stage'
  );

  // Finish remaining 7s of water break -> auto-advances to Move 2 and starts 3-2-1 countdown!
  tickIntervals(7);
  assert(
    currentHtml.includes('Circuit: Move 2/8') &&
    !document.getElementById('workout-ready-display').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'workout-ready-display') === '3',
    'Completing water break auto-advances to Move 2/8 and launches 3-2-1 ready countdown automatically'
  );

  // Complete Move 2 and test clicking Skip Break
  tickIntervals(4); // 3 -> 2 -> 1 -> GO! -> active
  tickIntervals(30); // Move 2 completes -> rest_break
  assert(
    !document.getElementById('workout-rest-display').classList.contains('hidden'),
    'Move 2 completion enters water break'
  );
  document.getElementById('btn-skip-break')?.click();
  assert(
    currentHtml.includes('Circuit: Move 3/8') &&
    !document.getElementById('workout-ready-display').classList.contains('hidden') &&
    getRenderedTextById(currentHtml, 'workout-ready-display') === '3',
    'Skipping water break auto-advances to Move 3/8 and launches 3-2-1 ready countdown automatically'
  );

  // Power through Moves 3..8 to reach circuit_complete
  for (let moveNum = 3; moveNum <= DINO_WORKOUTS.length; moveNum++) {
    tickIntervals(4);  // ready countdown -> active
    tickIntervals(30); // active -> rest_break (or circuit_complete on Move 8)
    if (moveNum < DINO_WORKOUTS.length) {
      document.getElementById('btn-skip-break')?.click();
    }
  }

  assert(
    !document.getElementById('btn-finish-circuit').classList.contains('hidden') &&
    document.getElementById('workout-active-controls').classList.contains('hidden'),
    'Completing Move 8 transitions to circuit_complete and reveals #btn-finish-circuit'
  );

  // Claim 30s Toddler Circuit rewards and verify exact store.recordWorkoutCompletion args
  let recordedArgs = null;
  const origRecord = store.recordWorkoutCompletion.bind(store);
  store.recordWorkoutCompletion = (...args) => {
    recordedArgs = args;
    return origRecord(...args);
  };
  try {
    document.getElementById('btn-finish-circuit')?.click();
  } finally {
    store.recordWorkoutCompletion = origRecord;
  }

  assert(
    recordedArgs &&
    recordedArgs[0] === 'circuit_full' &&
    recordedArgs[1] === 360 &&
    recordedArgs[2] === 320 &&
    recordedArgs[3] === 80 &&
    recordedArgs[4]?.tier === 'toddler' &&
    recordedArgs[4]?.durationSeconds === 240 &&
    recordedArgs[4]?.movesCompleted === 8,
    'Claiming 30s Circuit trophy awards exact tier-scaled totals (80 Sparks, 360 XP, 320 Coins)',
    `Got: ${JSON.stringify(recordedArgs)}`
  );

  // -------------------------------------------------------------------------
  // 3. Verify 45s and 60s Circuit reward totals match banner and helper
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Tier-scaled Circuit rewards across 30s, 45s, and 60s ---');
  mountView();
  assert(
    currentHtml.includes('Earned today. More coins tomorrow!') && !currentHtml.includes('+320 Coins'),
    'After the circuit is claimed, the banner says it pays again tomorrow'
  );
  store.state.taskCompletionLogs = []; // a new day
  for (const [tierKey, expected] of [
    ['toddler', { sparks: 80, xp: 360, coins: 320, durationSeconds: 240 }],
    ['junior', { sparks: 120, xp: 480, coins: 400, durationSeconds: 360 }],
    ['titan', { sparks: 160, xp: 640, coins: 560, durationSeconds: 480 }]
  ]) {
    const computed = getWorkoutRewards('circuit', tierKey);
    assert(
      computed.sparks === expected.sparks &&
      computed.xp === expected.xp &&
      computed.coins === expected.coins &&
      computed.durationSeconds === expected.durationSeconds,
      `getWorkoutRewards('circuit', '${tierKey}') returns +${expected.sparks} Sparks, +${expected.xp} XP, +${expected.coins} Coins`
    );

    abandonDinoWorkoutIfRunning();
    mountView();
    document.querySelector(`.duration-tier-btn[data-tier="${tierKey}"]`)?.click();
    assert(
      currentHtml.includes(`+${expected.sparks} Sparks`) &&
      currentHtml.includes(`+${expected.xp} XP`) &&
      currentHtml.includes(`+${expected.coins} Coins`),
      `Circuit banner for '${tierKey}' renders +${expected.sparks} Sparks, +${expected.xp} XP, +${expected.coins} Coins`
    );
  }

  // -------------------------------------------------------------------------
  // 4. Practice mode completion after mid-workout store.notify() shows #btn-finish-workout
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Practice mode mid-workout re-render & completion button ---');
  abandonDinoWorkoutIfRunning();
  mountView();
  document.getElementById('btn-mode-practice')?.click();
  document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.click();
  document.getElementById('btn-start-workout')?.click();
  tickIntervals(4);  // ready -> active (30s)
  tickIntervals(10); // 20s left
  store.notify();    // mid-workout re-render
  tickIntervals(20); // 0s -> finished
  assert(
    !document.getElementById('btn-finish-workout').classList.contains('hidden') &&
    document.getElementById('workout-active-controls').classList.contains('hidden'),
    'Practice mode shows #btn-finish-workout at 0s even after mid-workout store.notify() re-render'
  );

  // Clean up
  abandonDinoWorkoutIfRunning();
  assert(scheduledIntervals.size === 0, 'abandonDinoWorkoutIfRunning() leaves zero active intervals');
} finally {
  unsubscribe();
  WorkoutHero3DStage.prototype.init = origStageInit;
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
}

console.log('\n======================================================================');
console.log(`📊 RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================\n');
process.exit(failed > 0 ? 1 : 0);
