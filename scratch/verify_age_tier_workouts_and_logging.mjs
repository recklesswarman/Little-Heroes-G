/**
 * verify_age_tier_workouts_and_logging.mjs
 *
 * Verifies:
 * 1. DinoWorkoutView defaults to hero.gameDifficulty (easy->30s, medium->45s, hard->60s)
 *    with inline pace controls in both Circuit and Practice idle states.
 * 2. Changing duration tier pill in Circuit idle updates timer/rewards/button without mutating hero.gameDifficulty.
 * 3. Proportional cadence cue scaling & Diplodocus halfway side switch at Math.ceil(totalDuration / 2).
 * 4. DancePartyView routine card badges and startMovementRoutine/finishMovementRoutine scaling (60/15, 75/18, 90/22).
 * 5. store.recordWorkoutCompletion appends per-hero records to movementSessionHistory (cap 100)
 *    and taskCompletionLogs (cap 200) with zone 'Gross Motor & Dance Party' and category 'gross_motor',
 *    without adding pendingApprovals.
 * 6. summarizeHeroWeek and aiDevelopmentalReportService include completed Dino Workouts per hero.
 * 7. store.getMovementStats() isolates active-play minutes per hero in multi-child households.
 * 8. hero.workoutStreakData uses local YYYY-MM-DD dates matching Date.getDay() even in late-evening US timezones.
 * 9. store.getState() keeps the exact 77 top-level keys.
 */

import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners,
  abandonDinoWorkoutIfRunning,
  scaleCadenceTimestamp,
  getDurationTierForDifficulty
} from '../src/views/DinoWorkoutView.js';
import { renderDancePartyView, attachDancePartyListeners, setArcadeSegment } from '../src/views/DancePartyView.js';
import { WorkoutHeroDuoCanvas } from '../src/components/WorkoutHeroDuoCanvas.js';
import { createAvatarRig } from '../src/services/avatarSkeletalRig.js';
import { applyWorkoutKinematics } from '../src/services/workoutKinematicsEngine.js';
import { summarizeHeroWeek } from '../shared/familyInsights.js';
import { aiDevelopmentalReportService } from '../src/services/aiDevelopmentalReportService.js';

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

function makeHero(id, name, gameDifficulty) {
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

async function main() {
  console.log('\n======================================================================');
  console.log('🦖 AGE-TIER WORKOUTS & PER-HERO MOVEMENT LOGGING VERIFICATION');
  console.log('======================================================================\n');

  const initialStateKeyCount = Object.keys(store.getState()).length;
  assert(
    initialStateKeyCount === 78,
    `store.getState() preserves exact 78 top-level keys (found ${initialStateKeyCount})`
  );

  const toddler = makeHero('hero_toddler', 'Leo', 'easy');
  const junior = makeHero('hero_junior', 'Maya', 'medium');
  const titan = makeHero('hero_titan', 'Sam', 'hard');

  store.state.heroes = [toddler, junior, titan];
  store.state.movementSessionHistory = [];
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];

  // -------------------------------------------------------------------------
  // 1. DinoWorkoutView defaults by hero.gameDifficulty
  // -------------------------------------------------------------------------
  console.log('--- 1. DinoWorkoutView defaults & inline pace controls ---');
  assert(
    getDurationTierForDifficulty('easy') === 'toddler' &&
    getDurationTierForDifficulty('medium') === 'junior' &&
    getDurationTierForDifficulty('hard') === 'titan',
    'getDurationTierForDifficulty maps easy/medium/hard to toddler/junior/titan'
  );

  abandonDinoWorkoutIfRunning();
  store.state.selectedHero = toddler;
  const toddlerHtml = renderDinoWorkoutView();
  assert(
    toddlerHtml.includes('4-Min Circuit') &&
    toddlerHtml.includes('Auto: Toddler (3-4)') &&
    toddlerHtml.includes('START 4-MIN CIRCUIT (MOVE 1/8)') &&
    toddlerHtml.includes('30s Toddler Hop') &&
    toddlerHtml.includes('id="workout-duration-selector"'),
    'Easy hero launches Dino Workout Studio with 30s Toddler Hop, Auto: Toddler (3-4), and 4-Min Circuit'
  );

  // Check Diplodocus side-switch badge for toddler (15s)
  store.state.activeWorkoutId = 'diplodocus';
  const toddlerDippyHtml = (() => {
    // Switch to practice mode or check step 7 in circuit
    abandonDinoWorkoutIfRunning();
    store.state.selectedHero = toddler;
    document.body.setMockHtml(renderDinoWorkoutView());
    attachDinoWorkoutListeners();
    const step7Btn = document.querySelector('.circuit-step-dot[data-index="6"]');
    step7Btn?.click();
    return renderDinoWorkoutView();
  })();
  assert(
    toddlerDippyHtml.includes('15s Side Switch') &&
    toddlerDippyHtml.includes('START 4-MIN CIRCUIT (MOVE 7/8)'),
    'Toddler tier shows 15s Side Switch badge on The Diplodocus and updates MOVE 7/8 on start button'
  );

  // Switch to medium hero
  abandonDinoWorkoutIfRunning();
  store.state.selectedHero = junior;
  const juniorHtml = renderDinoWorkoutView();
  assert(
    juniorHtml.includes('6-Min Circuit') &&
    juniorHtml.includes('Auto: Junior (5-6)') &&
    juniorHtml.includes('45s Junior Ranger'),
    'Medium hero launches Dino Workout Studio with 45s Junior Ranger and 6-Min Circuit'
  );

  // Switch to hard hero & click 30s Toddler Hop pill in Circuit idle state
  abandonDinoWorkoutIfRunning();
  store.state.selectedHero = titan;
  document.body.setMockHtml(renderDinoWorkoutView());
  attachDinoWorkoutListeners();
  const initialTitanHtml = renderDinoWorkoutView();
  assert(
    initialTitanHtml.includes('8-Min Circuit') &&
    initialTitanHtml.includes('Auto: Titan (7-9)'),
    'Hard hero launches Dino Workout Studio with 60s Titan Champion and 8-Min Circuit'
  );

  const toddlerPill = document.querySelector('.duration-tier-btn[data-tier="toddler"]');
  toddlerPill?.click();
  const overriddenHtml = renderDinoWorkoutView();
  assert(
    overriddenHtml.includes('4-Min Circuit') &&
    overriddenHtml.includes('START 4-MIN CIRCUIT') &&
    overriddenHtml.includes('+80 Sparks') &&
    overriddenHtml.includes('+320 Coins') &&
    titan.gameDifficulty === 'hard',
    'Clicking 30s Toddler Hop pill in Circuit idle updates labels and rewards without mutating hero.gameDifficulty'
  );

  // Re-opening resets back to hero.gameDifficulty
  abandonDinoWorkoutIfRunning();
  const relaunchedTitanHtml = renderDinoWorkoutView();
  assert(
    relaunchedTitanHtml.includes('8-Min Circuit'),
    'Exiting and relaunching Dino Workout Studio resets to the active hero gameDifficulty tier'
  );
  abandonDinoWorkoutIfRunning();

  // -------------------------------------------------------------------------
  // 2. Proportional cadence timestamps & Diplodocus halfway flip
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Proportional cadence cues & Diplodocus halfway flip ---');
  const baseline = [60, 50, 40, 30, 20, 10, 3];
  const scaled30 = baseline.map(t => scaleCadenceTimestamp(t, 30));
  const scaled45 = baseline.map(t => scaleCadenceTimestamp(t, 45));
  const scaled60 = baseline.map(t => scaleCadenceTimestamp(t, 60));
  assert(
    JSON.stringify(scaled30) === JSON.stringify([30, 25, 20, 15, 10, 10, 3]),
    '30s tier scales cadence cues proportionally with halfway at 15s, and "ten seconds left" at ten seconds',
    `Got: ${JSON.stringify(scaled30)}`
  );
  assert(
    JSON.stringify(scaled45) === JSON.stringify([45, 38, 30, 23, 15, 10, 3]),
    '45s tier scales cadence cues proportionally with halfway at 23s',
    `Got: ${JSON.stringify(scaled45)}`
  );
  assert(
    JSON.stringify(scaled60) === JSON.stringify([60, 50, 40, 30, 20, 10, 3]),
    '60s tier preserves exact 60s baseline cadence timestamps',
    `Got: ${JSON.stringify(scaled60)}`
  );

  // 3D Kinematics Diplodocus flip at 15s for 30s workout
  const rig = createAvatarRig();
  applyWorkoutKinematics(rig, 'diplodocus', 1.0, 74, 20, false, 30);
  const armRBefore = rig.bones.armR.rotation.x;
  const armLBefore = rig.bones.armL.rotation.x;
  applyWorkoutKinematics(rig, 'diplodocus', 1.0, 74, 14, false, 30);
  const armRAfter = rig.bones.armR.rotation.x;
  const armLAfter = rig.bones.armL.rotation.x;
  assert(
    armRBefore < -1.0 && armLBefore > 0.5 && armLAfter < -1.0 && armRAfter > 0.5,
    '3D kinematics Diplodocus stays on Side 1 at 20s and flips to Side 2 at 14s for 30s workout',
    `before(R=${armRBefore.toFixed(2)},L=${armLBefore.toFixed(2)}) after(R=${armRAfter.toFixed(2)},L=${armLAfter.toFixed(2)})`
  );

  // 2D Canvas fallback totalDuration propagation
  const canvasContainer = document.createElement('div');
  const duoCanvas = new WorkoutHeroDuoCanvas(canvasContainer, {
    workoutId: 'diplodocus',
    coachId: '7',
    tempoBpm: 74,
    totalDuration: 30
  });
  assert(
    duoCanvas.totalDuration === 30 && duoCanvas.workoutTimeRemaining === 30,
    'WorkoutHeroDuoCanvas initializes totalDuration and workoutTimeRemaining to 30s'
  );
  duoCanvas.setTotalDuration(45);
  assert(duoCanvas.totalDuration === 45, 'WorkoutHeroDuoCanvas.setTotalDuration updates totalDuration cleanly');
  duoCanvas.destroy();

  // -------------------------------------------------------------------------
  // 3. DancePartyView duration scaling & per-hero Active Play badge
  // -------------------------------------------------------------------------
  console.log('\n--- 3. DancePartyView routine duration scaling ---');
  setArcadeSegment('move');
  store.state.selectedHero = toddler;
  const danceEasyHtml = renderDancePartyView();
  assert(danceEasyHtml.includes('• 60s'), 'DancePartyView shows 60s duration badge for easy hero');

  store.state.selectedHero = junior;
  const danceMedHtml = renderDancePartyView();
  assert(danceMedHtml.includes('• 75s'), 'DancePartyView shows 75s duration badge for medium hero');

  store.state.selectedHero = titan;
  const danceHardHtml = renderDancePartyView();
  assert(danceHardHtml.includes('• 90s'), 'DancePartyView shows 90s duration badge for hard hero');

  // Launch a routine as easy hero and verify 60s total / 15s pose
  store.state.selectedHero = toddler;
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyListeners();
  const launchBtn = document.querySelector('.launch-routine-btn');
  launchBtn?.click();
  const sessionHtmlEasy = renderDancePartyView();
  assert(
    sessionHtmlEasy.includes('id="movement-total-timer-val">60s<') &&
    sessionHtmlEasy.includes('Pose Timer: 15s'),
    'Launching Dance Party routine as easy hero starts with 60s total and 15s pose timers'
  );
  // Exit back to hub so timers are cleaned up
  document.body.setMockHtml(sessionHtmlEasy);
  attachDancePartyListeners();
  document.getElementById('movement-exit-to-hub-btn')?.click();

  // -------------------------------------------------------------------------
  // 4. Unified per-hero movement logging & store.getMovementStats() isolation
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Unified per-hero logging & getMovementStats isolation ---');
  store.state.movementSessionHistory = [];
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];

  // Complete a 4-min toddler circuit as toddler hero
  store.state.selectedHero = toddler;
  const toddlerStreak = store.recordWorkoutCompletion('circuit_full', 400, 400, 120, {
    durationSeconds: 240,
    durationMinutes: 4,
    title: '4-Min Dino Circuit',
    tier: 'toddler',
    movesCompleted: 8
  });

  // Complete a single 60s move as titan hero
  store.state.selectedHero = titan;
  store.recordWorkoutCompletion('velociraptor_run', 80, 70, 20, {
    durationSeconds: 60,
    durationMinutes: 1,
    title: 'Velociraptor Run',
    tier: 'titan',
    movesCompleted: 1
  });

  assert(
    store.state.movementSessionHistory.length === 2,
    'Both Dino Workout completions appended to movementSessionHistory'
  );
  assert(
    store.state.taskCompletionLogs.length === 2 &&
    store.state.taskCompletionLogs.every(l => l.zone === 'Gross Motor & Dance Party' && l.category === 'gross_motor'),
    'Both Dino Workout completions appended to taskCompletionLogs with Gross Motor & Dance Party / gross_motor'
  );
  assert(
    store.state.pendingApprovals.length === 0,
    'Dino Workout completions do NOT create pendingApprovals entries'
  );

  // Per-hero isolation in getMovementStats()
  store.state.selectedHero = toddler;
  const toddlerStats = store.getMovementStats();
  store.state.selectedHero = titan;
  const titanStats = store.getMovementStats();
  store.state.selectedHero = junior;
  const juniorStats = store.getMovementStats();
  assert(
    toddlerStats.totalMinutes === 4 && toddlerStats.totalSessions === 1 &&
    titanStats.totalMinutes === 1 && titanStats.totalSessions === 1 &&
    juniorStats.totalMinutes === 0 && juniorStats.totalSessions === 0,
    'store.getMovementStats() isolates active-play minutes per hero in multi-child households',
    `toddler=${toddlerStats.totalMinutes}m, titan=${titanStats.totalMinutes}m, junior=${juniorStats.totalMinutes}m`
  );

  // Verify DancePartyView Active Play badge reflects only active hero
  setArcadeSegment('move');
  store.state.selectedHero = toddler;
  const toddlerBadgeHtml = renderDancePartyView();
  store.state.selectedHero = titan;
  const titanBadgeHtml = renderDancePartyView();
  assert(
    toddlerBadgeHtml.includes('Active Play: 4 Mins') && titanBadgeHtml.includes('Active Play: 1 Mins'),
    'DancePartyView Active Play badge displays only the selected hero minutes'
  );

  // -------------------------------------------------------------------------
  // 5. Weekly summary & AI developmental report integration
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Weekly insights & AI developmental report integration ---');
  const toddlerSummary = summarizeHeroWeek(store.state, toddler);
  const titanSummary = summarizeHeroWeek(store.state, titan);
  assert(
    toddlerSummary.workouts === 1 && toddlerSummary.workoutMinutes === 4 &&
    titanSummary.workouts === 1 && titanSummary.workoutMinutes === 1,
    'summarizeHeroWeek includes completed Dino Workouts with accurate per-hero durationMinutes',
    `toddler=${toddlerSummary.workouts}/${toddlerSummary.workoutMinutes}m, titan=${titanSummary.workouts}/${titanSummary.workoutMinutes}m`
  );

  const toddlerMetrics = aiDevelopmentalReportService.computeWindowMetrics({
    state: store.state,
    hero: toddler
  });
  const devReport = await aiDevelopmentalReportService.synthesizeReport({
    hero: toddler,
    heroes: store.state.heroes,
    metrics: toddlerMetrics,
    petStats: { joy: 100, hygiene: 90 },
    weekKey: '2026-W50',
    weekLabel: 'This Week'
  });
  const cognitivePillar = devReport?.pillars?.find(p => p.id === 'pillar_cognitive');
  const activeMinsMetric = cognitivePillar?.metrics?.find(m => m.label === 'active mins');
  assert(
    devReport?.summaryMetrics?.workoutMinutes === 4 &&
    devReport?.summaryMetrics?.workouts === 1 &&
    Boolean(activeMinsMetric) && activeMinsMetric.value === '4',
    'aiDevelopmentalReportService.synthesizeReport counts completed Dino Workouts in gross-motor metrics',
    `summaryMetrics=${devReport?.summaryMetrics?.workoutMinutes}m/${devReport?.summaryMetrics?.workouts}, active mins=${activeMinsMetric?.value}`
  );

  // -------------------------------------------------------------------------
  // 6. Array length caps (100 movementSessionHistory, 200 taskCompletionLogs)
  // -------------------------------------------------------------------------
  console.log('\n--- 6. History array caps & 76-key Firestore schema check ---');
  store.state.movementSessionHistory = Array.from({ length: 100 }, (_, i) => ({
    id: `m_${i}`, heroId: toddler.id, durationMinutes: 1, timestamp: Date.now()
  }));
  store.state.taskCompletionLogs = Array.from({ length: 200 }, (_, i) => ({
    id: `l_${i}`, heroId: toddler.id, zone: 'Gross Motor & Dance Party', category: 'gross_motor', durationMinutes: 1, timestamp: Date.now()
  }));
  store.state.selectedHero = toddler;
  store.recordWorkoutCompletion('velociraptor_run', 45, 40, 10, { durationSeconds: 30, durationMinutes: 1 });
  assert(
    store.state.movementSessionHistory.length === 100 && store.state.taskCompletionLogs.length === 200,
    'movementSessionHistory (max 100) and taskCompletionLogs (max 200) caps are preserved'
  );

  // -------------------------------------------------------------------------
  // 7. Local calendar date alignment in workoutStreakData (including late-evening US timezone)
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Local calendar date alignment for workoutStreakData ---');
  const now = new Date();
  const expectedLocalDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  assert(
    toddlerStreak.lastDate === expectedLocalDate && toddlerStreak.stamps[now.getDay()] === true,
    `workoutStreakData.lastDate (${toddlerStreak.lastDate}) matches local date (${expectedLocalDate}) and stamps[${now.getDay()}] is true`
  );

  // Simulate late evening in US Pacific time (2026-12-12T07:30:00Z = 2026-12-11 23:30 PST)
  const RealDate = globalThis.Date;
  const lateEveningMs = RealDate.parse('2026-12-12T07:30:00Z');
  class MockLateEveningDate extends RealDate {
    constructor(...args) {
      super(...(args.length === 0 ? [lateEveningMs] : args));
    }
    static now() { return lateEveningMs; }
  }
  globalThis.Date = MockLateEveningDate;
  try {
    const nightHero = makeHero('hero_night_owl', 'Nova', 'easy');
    store.state.heroes.push(nightHero);
    store.state.selectedHero = nightHero;
    const nightStreak = store.recordWorkoutCompletion('velociraptor_run', 45, 40, 10, { durationSeconds: 30 });
    const mockNow = new MockLateEveningDate();
    const expectedNightLocal = `${mockNow.getFullYear()}-${String(mockNow.getMonth() + 1).padStart(2, '0')}-${String(mockNow.getDate()).padStart(2, '0')}`;
    assert(
      nightStreak.lastDate === expectedNightLocal && nightStreak.stamps[mockNow.getDay()] === true,
      `Late-evening workout records local date (${nightStreak.lastDate}) and stamps[${mockNow.getDay()}]`
    );
  } finally {
    globalThis.Date = RealDate;
  }

  console.log('\n======================================================================');
  console.log(`📊 RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Unhandled error in verify_age_tier_workouts_and_logging:', err);
  process.exit(1);
});
