/**
 * verify_lifecycle_guards_and_finish_button.mjs
 *
 * Verifies all 5 acceptance criteria for targeted lifecycle guards and final-move finish button:
 * 1. On Move 8 (currentCircuitIndex === 7), #btn-skip-next displays "Finish Workout" with
 *    emoji_events icon and clicking it enters circuit_complete (#btn-finish-circuit visible)
 *    without wrapping back to Move 1.
 * 2. Calling teardownAndExit() (#btn-close-workout) or abandonDinoWorkoutIfRunning() resets
 *    sessionMode to 'circuit' and currentCircuitIndex to 0.
 * 3. DinoWorkoutView subscribedSlices includes 'heroes'; changing selectedHero and invoking
 *    update() with 'heroes' resets stale circuit/practice state and resolves the new hero's tier.
 * 4. Clicking .practice-select-btn or .duration-tier-btn during ready, active, or rest_break
 *    is ignored (no change to activeWorkoutId, selectedDurationTier, or timers), both controls
 *    are disabled, while #btn-toggle-music and #btn-toggle-voice stay interactive.
 * 5. Triggering each of the four Dance Party warmup pet actions (#arcade-pet-actor,
 *    #pet-warmup-stretch-btn, #pet-dance-spin-btn, #pet-high-five-btn) and calling unmount()
 *    before 1500 ms results in zero delayed store.notify() calls.
 */

import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners,
  abandonDinoWorkoutIfRunning,
  subscribedSlices as dinoSubscribedSlices,
  update as updateDinoWorkoutView
} from '../src/views/DinoWorkoutView.js';
import {
  renderDancePartyView,
  attachDancePartyEvents,
  setArcadeSegment,
  unmount as unmountDancePartyView
} from '../src/views/DancePartyView.js';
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

// Deterministic fake clock for both setInterval and setTimeout
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;

let now = 0;
let nextTimerId = 1;
const scheduledTimers = new Map();

globalThis.setTimeout = (fn, delay = 0, ...args) => {
  const id = nextTimerId++;
  scheduledTimers.set(id, { id, fn, args, at: now + Math.max(0, Number(delay) || 0), interval: null });
  return id;
};
globalThis.clearTimeout = (id) => {
  scheduledTimers.delete(id);
};
globalThis.setInterval = (fn, delay = 0, ...args) => {
  const id = nextTimerId++;
  const ms = Math.max(1, Number(delay) || 1);
  scheduledTimers.set(id, { id, fn, args, at: now + ms, interval: ms });
  return id;
};
globalThis.clearInterval = (id) => {
  scheduledTimers.delete(id);
};

function advanceTime(ms) {
  const target = now + ms;
  while (true) {
    let next = null;
    for (const t of scheduledTimers.values()) {
      if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) {
        next = t;
      }
    }
    if (!next) break;
    now = next.at;
    if (next.interval !== null) {
      next.at = now + next.interval;
    } else {
      scheduledTimers.delete(next.id);
    }
    next.fn(...next.args);
  }
  now = target;
}

function activeIntervalCount() {
  let count = 0;
  for (const t of scheduledTimers.values()) {
    if (t.interval !== null) count++;
  }
  return count;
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

let currentHtml = '';
let notifyCount = 0;
let autoMountDino = true;

function mountDino() {
  currentHtml = renderDinoWorkoutView();
  document.body.setMockHtml(currentHtml);
  attachDinoWorkoutListeners();
}

const unsubscribe = store.subscribe(() => {
  notifyCount++;
  if (autoMountDino) {
    mountDino();
  }
});

try {
  console.log('\n======================================================================');
  console.log('🛡️ LIFECYCLE GUARDS & FINAL-MOVE FINISH BUTTON VERIFICATION');
  console.log('======================================================================\n');

  const heroA = makeHero('hero_alpha', 'Nova', 'medium');
  const heroB = makeHero('hero_beta', 'Milo', 'easy');
  store.state.heroes = [heroA, heroB];
  store.state.selectedHero = heroA;
  store.state.pets = [{ id: '2', name: 'Raptor', species: 'dino', key: 'rex', joy: 50, energy: 60, xp: 0, sparks: 0 }];
  store.state.activeView = 'dino_workout';
  store.state.movementSessionHistory = [];
  store.state.taskCompletionLogs = [];

  // -------------------------------------------------------------------------
  // 1. Move 8 displays "Finish Workout" and completes circuit without wrapping
  // -------------------------------------------------------------------------
  console.log('--- 1. Move 8 Finish Workout button & circuit_complete transition ---');
  abandonDinoWorkoutIfRunning();
  mountDino();

  // Move 1 renders "Next Move"
  assert(
    currentHtml.includes('id="btn-skip-next"') &&
    currentHtml.includes('Next Move') &&
    !currentHtml.includes('Finish Workout'),
    'Move 1 renders #btn-skip-next with "Next Move" label'
  );

  // Jump to Move 8 (index 7) while idle and start workout
  const move8Dot = document.querySelector('.circuit-step-dot[data-index="7"]');
  assert(Boolean(move8Dot), 'Move 8 circuit step dot exists');
  move8Dot.click();
  assert(
    currentHtml.includes('Circuit: Move 8/8') &&
    currentHtml.includes('Spinosaurus Stretch'),
    'Selecting Move 8 dot shows Circuit: Move 8/8 (Spinosaurus Stretch)'
  );
  assert(
    currentHtml.includes('Finish Workout') &&
    currentHtml.includes('emoji_events') &&
    !currentHtml.includes('Next Move'),
    'Move 8 replaces #btn-skip-next with "Finish Workout" and emoji_events icon'
  );

  // Start Move 8 -> ready (4s) -> active
  document.getElementById('btn-start-workout')?.click();
  advanceTime(4000);
  assert(
    !document.getElementById('workout-active-controls').classList.contains('hidden') &&
    document.getElementById('btn-finish-circuit').classList.contains('hidden'),
    'Move 8 enters active phase with active controls visible'
  );

  // Click Finish Workout (#btn-skip-next) on Move 8
  document.getElementById('btn-skip-next')?.click();
  assert(
    !document.getElementById('btn-finish-circuit').classList.contains('hidden') &&
    document.getElementById('workout-active-controls').classList.contains('hidden') &&
    document.getElementById('workout-ready-display').classList.contains('hidden') &&
    currentHtml.includes('Circuit: Move 8/8'),
    'Clicking Finish Workout on Move 8 transitions to circuit_complete and reveals #btn-finish-circuit without restarting Move 1'
  );
  assert(
    activeIntervalCount() === 0,
    `Finishing Move 8 leaves zero active intervals (got ${activeIntervalCount()})`
  );

  // -------------------------------------------------------------------------
  // 2. teardownAndExit() and abandonDinoWorkoutIfRunning() reset mode & index
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Teardown & abandon reset sessionMode and currentCircuitIndex ---');
  // Test teardownAndExit() via #btn-close-workout from Practice mode
  abandonDinoWorkoutIfRunning();
  mountDino();
  document.getElementById('btn-mode-practice')?.click();
  assert(
    document.getElementById('btn-mode-practice')?.getAttribute('aria-pressed') === 'true',
    'Switched to Practice mode before teardownAndExit()'
  );
  document.getElementById('btn-close-workout')?.click();
  mountDino();
  assert(
    document.getElementById('btn-mode-circuit')?.getAttribute('aria-pressed') === 'true' &&
    currentHtml.includes('Circuit: Move 1/8'),
    'teardownAndExit() resets sessionMode to circuit and currentCircuitIndex to 0'
  );

  // Test abandonDinoWorkoutIfRunning() from Move 5 in Circuit mode
  document.querySelector('.circuit-step-dot[data-index="4"]')?.click();
  assert(currentHtml.includes('Circuit: Move 5/8'), 'Navigated to Move 5/8 before abandon');
  abandonDinoWorkoutIfRunning();
  mountDino();
  assert(
    document.getElementById('btn-mode-circuit')?.getAttribute('aria-pressed') === 'true' &&
    currentHtml.includes('Circuit: Move 1/8'),
    'abandonDinoWorkoutIfRunning() resets sessionMode to circuit and currentCircuitIndex to 0'
  );

  // -------------------------------------------------------------------------
  // 3. subscribedSlices includes 'heroes' and hero switch resets stale state
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Hero slice subscription & hero-switch session reset ---');
  assert(
    Array.isArray(dinoSubscribedSlices) && dinoSubscribedSlices.includes('heroes'),
    'DinoWorkoutView subscribedSlices includes "heroes"'
  );

  // Put Hero A on Move 5 and start active workout
  abandonDinoWorkoutIfRunning();
  store.state.selectedHero = heroA;
  mountDino();
  document.querySelector('.circuit-step-dot[data-index="4"]')?.click();
  document.getElementById('btn-start-workout')?.click();
  advanceTime(4000);
  assert(
    currentHtml.includes('Circuit: Move 5/8') && activeIntervalCount() > 0,
    'Hero A is actively running Move 5/8 before sibling switch'
  );

  // Switch active hero to Hero B (easy -> 30s Toddler Hop) and invoke update() with 'heroes' slice
  store.state.selectedHero = heroB;
  let updatedViaSlice = false;
  updateDinoWorkoutView(store.getState(), new Set(['heroes']), document.body, {
    setMainContent: (html) => {
      updatedViaSlice = true;
      currentHtml = html;
      document.body.setMockHtml(html);
    }
  });
  assert(updatedViaSlice, 'update() re-renders DinoWorkoutView when changedSlices contains "heroes"');
  assert(
    currentHtml.includes('Circuit: Move 1/8') &&
    document.getElementById('btn-mode-circuit')?.getAttribute('aria-pressed') === 'true' &&
    !document.getElementById('btn-start-workout').classList.contains('hidden') &&
    document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.getAttribute('aria-pressed') === 'true' &&
    activeIntervalCount() === 0,
    'Switching hero resets circuit to Move 1/8, stops timers, and resolves new hero duration tier (toddler)'
  );

  // -------------------------------------------------------------------------
  // 4. .practice-select-btn & .duration-tier-btn locked during ready/active/rest_break
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Lock guards & disabled states for practice & duration tier controls ---');
  abandonDinoWorkoutIfRunning();
  store.state.selectedHero = heroA; // medium -> junior (45s)
  mountDino();

  // Practice mode: select Move 1, start -> ready phase
  document.getElementById('btn-mode-practice')?.click();
  const initialWorkoutId = store.getState().activeWorkoutId || DINO_WORKOUTS[0].id;
  document.getElementById('btn-start-workout')?.click();

  // Ready phase assertions
  assert(
    Array.from(document.querySelectorAll('.practice-select-btn')).every((b) => b.disabled === true) &&
    Array.from(document.querySelectorAll('.duration-tier-btn')).every((b) => b.disabled === true),
    'Practice move buttons and duration tier buttons are disabled during ready phase'
  );
  const beforeReadyNotify = notifyCount;
  document.querySelector('.practice-select-btn[data-workout-id="trex_run"]')?.click();
  document.querySelector('.duration-tier-btn[data-tier="titan"]')?.click();
  assert(
    notifyCount === beforeReadyNotify &&
    store.getState().activeWorkoutId === initialWorkoutId &&
    document.querySelector('.duration-tier-btn[data-tier="junior"]')?.getAttribute('aria-pressed') === 'true',
    'Clicking .practice-select-btn or .duration-tier-btn during ready phase is ignored'
  );

  // Active phase assertions
  advanceTime(4000);
  const timerBeforeLockedClicks = document.getElementById('workout-timer-display')?.textContent.trim();
  const beforeActiveNotify = notifyCount;
  document.querySelector('.practice-select-btn[data-workout-id="trex_run"]')?.click();
  document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.click();
  assert(
    notifyCount === beforeActiveNotify &&
    store.getState().activeWorkoutId === initialWorkoutId &&
    document.getElementById('workout-timer-display')?.textContent.trim() === timerBeforeLockedClicks &&
    Array.from(document.querySelectorAll('.practice-select-btn')).every((b) => b.disabled === true) &&
    Array.from(document.querySelectorAll('.duration-tier-btn')).every((b) => b.disabled === true),
    'Clicking .practice-select-btn or .duration-tier-btn during active phase is ignored and controls stay disabled'
  );

  // Audio & voice toggles stay interactive during active phase
  const musicIconBefore = document.getElementById('music-toggle-icon')?.textContent;
  const voiceIconBefore = document.getElementById('voice-toggle-icon')?.textContent;
  document.getElementById('btn-toggle-music')?.click();
  document.getElementById('btn-toggle-voice')?.click();
  assert(
    document.getElementById('music-toggle-icon')?.textContent !== musicIconBefore &&
    document.getElementById('voice-toggle-icon')?.textContent !== voiceIconBefore,
    '#btn-toggle-music and #btn-toggle-voice remain interactive during locked active phase'
  );

  // Rest break phase assertions (Circuit mode, Move 1 -> 0s -> rest_break)
  abandonDinoWorkoutIfRunning();
  mountDino();
  document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.click();
  document.getElementById('btn-start-workout')?.click();
  advanceTime(4000);  // ready -> active
  advanceTime(30000); // active -> rest_break
  assert(
    !document.getElementById('workout-rest-display').classList.contains('hidden') &&
    Array.from(document.querySelectorAll('.duration-tier-btn')).every((b) => b.disabled === true),
    'Duration tier buttons are disabled during rest_break phase'
  );
  const beforeRestNotify = notifyCount;
  document.querySelector('.duration-tier-btn[data-tier="titan"]')?.click();
  assert(
    notifyCount === beforeRestNotify &&
    document.querySelector('.duration-tier-btn[data-tier="toddler"]')?.getAttribute('aria-pressed') === 'true',
    'Clicking .duration-tier-btn during rest_break phase is ignored'
  );

  abandonDinoWorkoutIfRunning();

  // -------------------------------------------------------------------------
  // 5. Dance Party warmup pet timeouts cleared on unmount() -> 0 delayed notifies
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Dance Party warmup pet timeouts cleared on unmount() ---');
  autoMountDino = false;
  const warmupButtonIds = [
    'arcade-pet-actor',
    'pet-warmup-stretch-btn',
    'pet-dance-spin-btn',
    'pet-high-five-btn'
  ];

  for (const btnId of warmupButtonIds) {
    unmountDancePartyView();
    setArcadeSegment('move');
    document.body.setMockHtml(renderDancePartyView());
    attachDancePartyEvents();

    const btn = document.getElementById(btnId);
    assert(Boolean(btn), `Dance Party Movement Hub renders #${btnId}`);
    if (!btn) continue;

    btn.click(); // immediate notify + schedules 1000-1500ms timeout
    unmountDancePartyView(); // unmount before timeout fires

    const notifiesAfterUnmount = notifyCount;
    advanceTime(2000);
    assert(
      notifyCount === notifiesAfterUnmount,
      `Triggering #${btnId} and calling unmount() before 1500 ms causes 0 delayed store.notify() calls (got ${notifyCount - notifiesAfterUnmount})`
    );
  }
} finally {
  unsubscribe();
  abandonDinoWorkoutIfRunning();
  unmountDancePartyView();
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
}

console.log('\n======================================================================');
console.log(`📊 RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('======================================================================\n');
process.exit(failed > 0 ? 1 : 0);
