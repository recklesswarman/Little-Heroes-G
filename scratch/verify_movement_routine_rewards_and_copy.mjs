/**
 * verify_movement_routine_rewards_and_copy.mjs
 *
 * Verifies:
 * 1. calculateMovementRoutineRewards computes unified coins, XP, base sparks,
 *    Fever Bonus sparks (+5 when feverBursts > 1), Pet Care XP (matching sparks),
 *    pending Gold Points (10), and companion joy (+25) / energy (+20) boosts.
 * 2. store.completeMovementRoutine uses calculateMovementRoutineRewards, returns
 *    the full payout payload, updates hero/pet state accurately, and preserves
 *    Parent Portal audit log + movementSessionHistory + pendingApprovals fields.
 * 3. Every routine has kid-friendly celebrationLine and every pose has kidPillarLabel
 *    free of clinical jargon.
 * 4. DancePartyView Move hub header and routine card footers derive exact values
 *    from calculateMovementRoutineRewards and never mention '+20 Training XP'.
 * 5. Active pose header renders kidPillarLabel instead of clinical targetPillar.
 * 6. Completion trophy screen renders stored payout values for both 1 Fever Burst
 *    (+10 Pet Sparks, no Fever Bonus badge) and >=2 Fever Bursts (+15 Pet Sparks,
 *    +5 Fever Bonus!), displays '10 Gold Points pending Parent Portal approval',
 *    shows kid-friendly celebrationLine, and gates routine.pediatricMarker /
 *    routine.pediatricDesc behind a collapsed Parent note toggle with aria-expanded.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  MOVEMENT_ROUTINES,
  MOVEMENT_ROUTINE_FEVER_BONUS_SPARKS,
  MOVEMENT_ROUTINE_PENDING_GOLD_POINTS,
  MOVEMENT_ROUTINE_PET_JOY_BOOST,
  MOVEMENT_ROUTINE_PET_ENERGY_BOOST,
  calculateMovementRoutineRewards
} from '../src/data/movementRoutinesData.js';
import {
  renderDancePartyView,
  attachDancePartyListeners,
  abandonDancePartyIfRunning,
  setArcadeSegment
} from '../src/views/DancePartyView.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('\n🏃 Movement Routine Rewards & Kid-Friendly Copy Verification');

// 1. Reward calculator helper across all routines
check('calculateMovementRoutineRewards returns exact payouts for 1 vs >=2 Fever Bursts', () => {
  assert.equal(MOVEMENT_ROUTINE_FEVER_BONUS_SPARKS, 5);
  assert.equal(MOVEMENT_ROUTINE_PENDING_GOLD_POINTS, 10);
  assert.equal(MOVEMENT_ROUTINE_PET_JOY_BOOST, 25);
  assert.equal(MOVEMENT_ROUTINE_PET_ENERGY_BOOST, 20);

  for (const routine of MOVEMENT_ROUTINES) {
    const base = calculateMovementRoutineRewards(routine, 1);
    assert.deepEqual(base, {
      coins: routine.rewardCoins,
      xp: routine.rewardXP,
      baseSparks: routine.rewardSparks,
      feverBonusSparks: 0,
      sparks: routine.rewardSparks,
      petCareXp: routine.rewardSparks,
      pendingPoints: 10,
      petJoyBoost: 25,
      petEnergyBoost: 20
    });

    const fever = calculateMovementRoutineRewards(routine.id, 2);
    assert.deepEqual(fever, {
      coins: routine.rewardCoins,
      xp: routine.rewardXP,
      baseSparks: routine.rewardSparks,
      feverBonusSparks: 5,
      sparks: routine.rewardSparks + 5,
      petCareXp: routine.rewardSparks + 5,
      pendingPoints: 10,
      petJoyBoost: 25,
      petEnergyBoost: 20
    });
  }
});

// 2. Kid-friendly pose labels and celebration copy
check('every routine has celebrationLine and every pose has non-clinical kidPillarLabel', () => {
  const clinicalTerms = /\b(vestibular|propriocepti|parasympathetic|vagal|inhibitory|hemispheric|intercostal|somatic|neural pathways|gross motor|entrainment)\b/i;
  for (const routine of MOVEMENT_ROUTINES) {
    assert.ok(typeof routine.celebrationLine === 'string' && routine.celebrationLine.trim().length > 15, `${routine.id} needs celebrationLine`);
    assert.ok(!clinicalTerms.test(routine.celebrationLine), `${routine.id} celebrationLine must not contain clinical jargon`);
    for (const pose of routine.poses) {
      assert.ok(typeof pose.kidPillarLabel === 'string' && pose.kidPillarLabel.trim().length >= 4, `${routine.id}/${pose.id} needs kidPillarLabel`);
      assert.ok(!clinicalTerms.test(pose.kidPillarLabel), `${routine.id}/${pose.id} kidPillarLabel must not contain clinical jargon`);
      assert.notEqual(pose.kidPillarLabel, pose.targetPillar, `${routine.id}/${pose.id} kidPillarLabel should be kid-friendly`);
    }
  }
});

// 3. store.completeMovementRoutine payload and Parent Portal audit logs
check('store.completeMovementRoutine returns full payout payload and preserves Parent Portal logs', () => {
  const hero = {
    id: 'hero_move_test',
    name: 'Milo',
    gameDifficulty: 'medium',
    coins: 100,
    points: 25,
    xp: 50,
    stars: 3,
    sparks: 0,
    streak: 1,
    activePetId: '2',
    unlockedPetIds: ['2'],
    avatar: 'assets/avatars/hero_1.png'
  };
  store.state.heroes = [hero];
  store.state.selectedHero = hero;
  store.state.movementSessionHistory = [];
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  const activePetId = store.getActivePet().id || 1;
  const petStats = store.ensurePetStats(activePetId);
  petStats.joy = 60;
  petStats.energy = 60;

  const payout1 = store.completeMovementRoutine('bedtime_wind_down', 2, 4, 1, hero.id);
  assert.equal(payout1.coins, 40);
  assert.equal(payout1.xp, 60);
  assert.equal(payout1.sparks, 10);
  assert.equal(payout1.feverBonusSparks, 0);
  assert.equal(payout1.petCareXp, 10);
  assert.equal(payout1.pendingPoints, 10);
  assert.equal(payout1.petJoyBoost, 25);
  assert.equal(payout1.petEnergyBoost, 20);
  assert.equal(payout1.durationMinutes, 2);
  assert.equal(payout1.routine.id, 'bedtime_wind_down');

  assert.equal(hero.coins, 140);
  assert.equal(store.ensurePetStats(activePetId).joy, 85);
  assert.equal(store.ensurePetStats(activePetId).energy, 80);

  const hist1 = store.state.movementSessionHistory[0];
  assert.equal(hist1.routineId, 'bedtime_wind_down');
  assert.equal(hist1.pediatricMarker, 'Somatic Calming & Parasympathetic Sleep Transition');

  const log1 = store.state.taskCompletionLogs[0];
  assert.equal(log1.coinsAwarded, 40);
  assert.equal(log1.pointsAwarded, 10);
  assert.equal(log1.xpAwarded, 60);
  assert.equal(log1.sparksAwarded, 10);
  assert.equal(log1.pediatricMarker, 'Somatic Calming & Parasympathetic Sleep Transition');

  const approval1 = store.state.pendingApprovals[store.state.pendingApprovals.length - 1];
  assert.equal(approval1.pendingPoints, 10);
  assert.equal(approval1.sparksAwarded, 10);

  // With 2 Fever Bursts
  const payout2 = store.completeMovementRoutine('morning_wake_up', 2, 4, 2, hero.id);
  assert.equal(payout2.sparks, 15);
  assert.equal(payout2.feverBonusSparks, 5);
  assert.equal(payout2.petCareXp, 15);
  assert.equal(payout2.pendingPoints, 10);
  assert.equal(store.state.taskCompletionLogs[0].sparksAwarded, 15);
});

// 4. Hub header and routine card footers
check('DancePartyView Move hub header and cards show exact helper-derived rewards and no +20 Training XP', () => {
  abandonDancePartyIfRunning();
  setArcadeSegment('move');
  const html = renderDancePartyView();
  assert.ok(!html.includes('+20 Training XP'), 'Hub must not advertise +20 Training XP');
  assert.ok(html.includes('+40 Coins'), 'Routine card footer shows +40 Coins');
  assert.ok(html.includes('+60 XP'), 'Routine card footer shows +60 XP');
  assert.ok(html.includes('+10 Pet Sparks'), 'Routine card footer shows +10 Pet Sparks');
  assert.ok(html.includes('+5 Fever Bonus'), 'Hub previews +5 Fever Bonus');
  assert.ok(html.includes('10 Gold Points'), 'Hub previews 10 Gold Points pending');
});

// 5. Active pose header & completion trophy screen (1 Fever Burst and >=2 Fever Bursts + Parent note toggle)
check('Active pose shows kidPillarLabel and completion trophy shows exact rewards and collapsed Parent note', () => {
  abandonDancePartyIfRunning();
  setArcadeSegment('move');
  store.state.pendingApprovals = [];

  // Launch Bedtime Wind-Down (which has the most clinical pediatricMarker / targetPillar strings)
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyListeners();
  const bedtimeBtn = Array.from(document.querySelectorAll('.launch-routine-btn'))
    .find((b) => b.getAttribute('data-launch-routine-id') === 'bedtime_wind_down');
  assert.ok(bedtimeBtn, 'Expected bedtime_wind_down launch button');
  bedtimeBtn.click();

  const activeHtml = renderDancePartyView();
  assert.ok(activeHtml.includes('Gentle Flutter'), 'Active pose header renders kidPillarLabel');
  assert.ok(!activeHtml.includes('Pelvic & Lower Body Calm'), 'Active pose header hides clinical targetPillar');

  // Step through all 4 poses via #movement-next-pose-btn to finish with 1 Fever Burst (default min 1)
  for (let i = 0; i < 4; i++) {
    document.body.setMockHtml(renderDancePartyView());
    attachDancePartyListeners();
    const nextBtn = document.getElementById('movement-next-pose-btn');
    if (nextBtn) nextBtn.click();
  }

  const trophy1Html = renderDancePartyView();
  assert.ok(trophy1Html.includes('Movement Quest Complete!'), 'Trophy badge uses kid-friendly copy');
  assert.ok(!trophy1Html.includes('Gross Motor Milestone Achieved'), 'Trophy omits clinical milestone heading');
  assert.ok(!trophy1Html.includes('+20 XP') && !trophy1Html.includes('Training XP'), 'Trophy omits stale +20 Training XP');
  assert.ok(trophy1Html.includes('+40 Coins'), 'Trophy displays +40 Coins');
  assert.ok(trophy1Html.includes('+60 XP'), 'Trophy displays +60 XP');
  assert.ok(trophy1Html.includes('+10 Pet Sparks'), 'Trophy displays +10 Pet Sparks for 1 Fever Burst');
  assert.ok(trophy1Html.includes('Includes +10 Pet Care XP'), 'Trophy displays +10 Pet Care XP');
  assert.ok(!trophy1Html.includes('+5 Fever Bonus!'), 'Trophy hides Fever Bonus badge when feverBonusSparks is 0');
  assert.ok(trophy1Html.includes('10 Gold Points pending Parent Portal approval'), 'Trophy displays pending Gold Points pill');
  assert.ok(trophy1Html.includes('aria-expanded="false"'), 'Parent note toggle starts collapsed');
  assert.ok(!trophy1Html.includes('Somatic Calming &amp; Parasympathetic Sleep Transition') && !trophy1Html.includes('Somatic Calming & Parasympathetic Sleep Transition'), 'Clinical pediatricMarker is hidden while Parent note is collapsed');
  assert.ok(trophy1Html.includes('You fluttered softly, curled into your cozy shell'), 'Trophy shows kid-friendly celebrationLine');

  // Toggle Parent note open
  document.body.setMockHtml(trophy1Html);
  attachDancePartyListeners();
  const noteToggle = document.getElementById('trophy-parent-note-toggle');
  assert.ok(noteToggle, 'Expected #trophy-parent-note-toggle button');
  noteToggle.click();

  const trophyOpenHtml = renderDancePartyView();
  assert.ok(trophyOpenHtml.includes('aria-expanded="true"'), 'Parent note toggle updates aria-expanded to true');
  assert.ok(trophyOpenHtml.includes('Somatic Calming &amp; Parasympathetic Sleep Transition'), 'Expanded Parent note reveals pediatricMarker');
  assert.ok(trophyOpenHtml.includes('Slows heart rate, activates vagal nerve tone'), 'Expanded Parent note reveals pediatricDesc');

  // Exit back to hub clears completion state
  document.body.setMockHtml(trophyOpenHtml);
  attachDancePartyListeners();
  document.getElementById('movement-exit-to-hub-btn')?.click();
  const hubAgainHtml = renderDancePartyView();
  assert.ok(hubAgainHtml.includes('Guided Movement Quests'), 'Exiting trophy returns to hub');

  // Now complete morning_wake_up with 2 Fever Bursts by tapping dance pads
  const origSetTimeout = globalThis.setTimeout;
  const scheduledCallbacks = [];
  globalThis.setTimeout = (fn, ms) => {
    if (ms === 4500) {
      scheduledCallbacks.push(fn);
      return scheduledCallbacks.length;
    }
    return origSetTimeout(fn, ms);
  };
  try {
    document.body.setMockHtml(renderDancePartyView());
    attachDancePartyListeners();
    const morningBtn = Array.from(document.querySelectorAll('.launch-routine-btn'))
      .find((b) => b.getAttribute('data-launch-routine-id') === 'morning_wake_up');
    morningBtn.click();

    const sessionHtml = renderDancePartyView();
    assert.ok(sessionHtml.includes('Big Stretch'), 'Morning routine pose 1 shows Big Stretch');
    assert.ok(!sessionHtml.includes('Proprioception'), 'Morning routine pose 1 hides Proprioception');

    document.body.setMockHtml(sessionHtml);
    attachDancePartyListeners();
    const padBtn = document.querySelector('.rhythm-pad-btn');
    assert.ok(padBtn, 'Expected rhythm pad button');

    // Trigger Fever Burst #1 (7 taps * 15% = 105% >= 100%)
    for (let i = 0; i < 7; i++) padBtn.click();
    // Flush fever cooldown so Fever Burst #2 can trigger
    while (scheduledCallbacks.length > 0) scheduledCallbacks.shift()();
    // Trigger Fever Burst #2 (6 taps * 15% + 20% = 110% >= 100%)
    for (let i = 0; i < 6; i++) padBtn.click();

    // Finish routine via next pose button
    for (let i = 0; i < 4; i++) {
      document.body.setMockHtml(renderDancePartyView());
      attachDancePartyListeners();
      document.getElementById('movement-next-pose-btn')?.click();
    }

    const trophy2Html = renderDancePartyView();
    assert.ok(trophy2Html.includes('+15 Pet Sparks'), 'Trophy displays +15 Pet Sparks for 2 Fever Bursts');
    assert.ok(trophy2Html.includes('+5 Fever Bonus!'), 'Trophy displays +5 Fever Bonus! indicator');
    assert.ok(trophy2Html.includes('Includes +15 Pet Care XP'), 'Trophy displays +15 Pet Care XP');
    assert.ok(trophy2Html.includes('Fever Bursts: 2'), 'Trophy displays Fever Bursts: 2');
    assert.ok(trophy2Html.includes('10 Gold Points pending Parent Portal approval'), 'Trophy displays 10 Gold Points pending pill');
  } finally {
    globalThis.setTimeout = origSetTimeout;
    abandonDancePartyIfRunning();
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
