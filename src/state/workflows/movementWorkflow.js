/**
 * src/state/workflows/movementWorkflow.js
 *
 * Deferred movement routine completion workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `dance_party` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { generateId } from '../../utils/idGenerator.js';
import { getCatalog } from '../storeCatalogs.js';

const confetti = safeConfetti;
const getMovementRoutine = (id) =>
  getCatalog('movementRoutines')?.getMovementRoutine?.(id) || { id, name: 'Hero Workout', rewardCoins: 40, rewardXP: 60, rewardSparks: 10 };

const calculateMovementRoutineRewards = (routine, feverBursts = 1) => {
  const calc = getCatalog('movementRoutines')?.calculateMovementRoutineRewards;
  if (typeof calc === 'function') return calc(routine, feverBursts);
  const baseSparks = Number(routine?.rewardSparks) || 10;
  const feverBonusSparks = (Number(feverBursts) || 0) > 1 ? 5 : 0;
  const sparks = baseSparks + feverBonusSparks;
  return {
    coins: Number(routine?.rewardCoins) || 40,
    xp: Number(routine?.rewardXP) || 60,
    baseSparks,
    feverBonusSparks,
    sparks,
    petCareXp: sparks,
    pendingPoints: 10,
    petJoyBoost: 25,
    petEnergyBoost: 20
  };
};

export function completeMovementRoutine(store, routineId, durationMinutes = 2, posesCompleted = 4, feverBursts = 1, heroId = null) {
  if (store._isHeroMismatch(heroId)) return null;
  const routine = getMovementRoutine(routineId);
  const currentHero = store.state.selectedHero;
  const activePet = store.getActivePet();
  const petId = activePet.id || 1;

  const rewards = calculateMovementRoutineRewards(routine, feverBursts);
  const coinsEarned = rewards.coins;
  const xpEarned = rewards.xp;
  const sparksEarned = rewards.sparks;
  const pendingPoints = rewards.pendingPoints;

  // 1. Rewards to Hero (tokens/XP/sparks auto-issue immediately; Gold
  // Points are queued below for Parent Approval -- previously neither
  // currentHero.points nor the Parent Portal ever saw these points at
  // all, even though the audit log below falsely claimed they were
  // already 'approved').
  currentHero.coins = (currentHero.coins || 0) + coinsEarned;
  store.addXP(xpEarned);
  store.addPetSparks(petId, sparksEarned);

  // 2. Active Pet Training XP & Vitality Boosts
  store.addPetCareXp(petId, rewards.petCareXp);
  const pStats = store.ensurePetStats(petId);
  pStats.joy = Math.min(100, (pStats.joy || 80) + rewards.petJoyBoost);
  pStats.energy = Math.min(100, (pStats.energy || 70) + rewards.petEnergyBoost);

  // 3. Movement Session History
  if (!store.state.movementSessionHistory) {
    store.state.movementSessionHistory = [];
  }
  const sessionRecord = {
    id: generateId('move_', 6),
    heroId: store.state.selectedHero?.id || null,
    routineId: routine.id,
    title: routine.title,
    category: routine.category,
    badge: routine.badge,
    durationMinutes: durationMinutes,
    posesCompleted: posesCompleted,
    feverBursts: feverBursts,
    pediatricMarker: routine.pediatricMarker,
    timestamp: Date.now(),
    dateIso: new Date().toISOString(),
    dateString: new Date().toLocaleDateString(),
    timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  store.state.movementSessionHistory.unshift(sessionRecord);
  if (store.state.movementSessionHistory.length > 100) {
    store.state.movementSessionHistory.pop();
  }

  // 4. Audit Log for Parent Portal Pillar 2 (Cognitive & Motor Milestones) & Pillar 4
  const logId = 'move_log_' + Date.now();
  const approvalReqId = 'task_movement_' + routine.id + '_' + Date.now();
  store._recordTaskCompletionAndApproval({
    logId,
    approvalReqId,
    taskId: routine.id,
    taskTitle: routine.title,
    zone: 'Gross Motor & Dance Party',
    heroId: currentHero.id,
    heroName: currentHero.name,
    coinsAwarded: coinsEarned,
    pendingPoints,
    logExtra: {
      category: 'gross_motor',
      pediatricMarker: routine.pediatricMarker,
      durationMinutes,
      posesCompleted,
      feverBursts,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned
    },
    approvalExtra: {
      taskTitle: routine.title,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned
    }
  });

  store.applyChoreTurboBoost(15, 'Movement Routine: ' + routine.title);
  store.logAction(
    `${currentHero.name} rocked ${routine.title}! 🕺💃`,
    `+${coinsEarned} Tokens 🪙 auto-issued, +${xpEarned} XP, +${sparksEarned} Sparks ⚡ for ${activePet.name} (${durationMinutes} mins active). (${pendingPoints} Points ⭐ pending Parent Approval)`
  );

  Sound.fanfare();
  confetti({
    particleCount: 120,
    spread: 100,
    origin: { y: 0.5 },
    colors: ['#f39c12', '#e74c3c', '#9b59b6', '#2ecc71', '#00bcd4']
  });

  store.saveState(false, false, ['dance_party', 'workouts', 'analytics', 'taskCompletionLogs', 'approvals', 'heroes', 'wallet', 'header']);

  return {
    coins: rewards.coins,
    xp: rewards.xp,
    sparks: rewards.sparks,
    baseSparks: rewards.baseSparks,
    feverBonusSparks: rewards.feverBonusSparks,
    petCareXp: rewards.petCareXp,
    pendingPoints: rewards.pendingPoints,
    petJoyBoost: rewards.petJoyBoost,
    petEnergyBoost: rewards.petEnergyBoost,
    durationMinutes: durationMinutes,
    routine: routine
  };
}
