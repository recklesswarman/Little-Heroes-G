/**
 * src/state/workflows/workoutWorkflow.js
 *
 * Deferred Dino Workout completion workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `dino_workout` route.
 */

import { getWorkoutByIdSafe as getWorkoutById } from '../petFallbacks.js';
import { DINO_WORKOUTS } from '../../data/petsData.js';
import { isLegacyLedger, ledgerClientFacade as ledgerClient } from '../../services/ledgerFacade.js';
import { reportError } from '../../services/telemetryService.js';
import { generateId } from '../../utils/idGenerator.js';

const CIRCUIT_ID = 'circuit_full';

const formatLocalDate = (d) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Each exercise pays once a day per kid. The full circuit is all of the exercises,
 * so it pays for the ones this kid has not been paid for yet today.
 *
 * @returns {string[]} the ids of the exercises still to pay
 */
function getUnpaidExercises(store, workoutId, heroId, now) {
  const today = formatLocalDate(now);
  const paid = new Set();
  for (const log of store.state.taskCompletionLogs || []) {
    if (!log || log.heroId !== heroId || !(log.coinsAwarded > 0)) continue;
    if (log.taskId !== CIRCUIT_ID && !DINO_WORKOUTS.some((w) => w.id === log.taskId)) continue;
    if (formatLocalDate(new Date(log.completedAt || log.timestamp)) === today) paid.add(log.taskId);
  }
  if (paid.has(CIRCUIT_ID)) return [];
  const ids = workoutId === CIRCUIT_ID ? DINO_WORKOUTS.map((w) => w.id) : [workoutId];
  return ids.filter((id) => !paid.has(id));
}

/** The share of a workout's rewards still to pay today: 0 to 1. */
export function getUnpaidWorkoutShare(store, workoutId, heroId = store.state.selectedHero?.id, now = new Date()) {
  const unpaid = getUnpaidExercises(store, workoutId, heroId, now).length;
  return workoutId === CIRCUIT_ID ? unpaid / DINO_WORKOUTS.length : unpaid;
}

// Each exercise is its own payment for the day, so the server can tell which ones it
// already paid, whichever tablet they were done on.
function sendWorkoutRewards(exerciseIds, heroId, petId, day, totals) {
  const each = (total) => Math.round(total / exerciseIds.length);
  return Promise.all(exerciseIds.map((activityId) => ledgerClient.run('play', {
    heroId,
    activityType: 'dino_workout',
    activityId,
    cycleId: day,
    petId: String(petId),
    requestedTokens: each(totals.coins),
    requestedSparks: each(totals.sparks),
    requestedPetXp: each(totals.xp)
  }))).catch((err) => reportError(err, { service: 'workoutWorkflow', op: 'sendWorkoutRewards' }));
}

export function recordWorkoutCompletion(store, workoutId, xpAwarded = 50, coinsAwarded = 50, sparksAwarded = 15, meta = {}) {
  const hero = store.state.selectedHero;
  const petId = hero?.activePetId || '1';

  // 1. Award Sparks, XP, and Coins, once a day per exercise
  const share = getUnpaidWorkoutShare(store, workoutId);
  sparksAwarded = Math.round(sparksAwarded * share);
  xpAwarded = Math.round(xpAwarded * share);
  coinsAwarded = Math.round(coinsAwarded * share);
  if (share > 0 && !isLegacyLedger()) {
    sendWorkoutRewards(getUnpaidExercises(store, workoutId, hero?.id, new Date()), hero?.id, petId,
      formatLocalDate(new Date()), { coins: coinsAwarded, sparks: sparksAwarded, xp: xpAwarded });
  } else if (share > 0) {
    store.addPetSparks(petId, sparksAwarded);
    store.addPetTrainingXp(petId, xpAwarded);
    store.addCoins(coinsAwarded);
  }

  // 2. Boost Pet Joy to 100%
  store.boostPetJoy(petId);

  // 3. Update 7-Day Workout Streak Stamp Card using local calendar dates so lastDate matches getDay()
  const now = new Date();
  const streakData = store.getWorkoutStreak();
  const todayStr = formatLocalDate(now);
  if (streakData.lastDate !== todayStr) {
    const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayStr = formatLocalDate(yesterdayDate);
    if (streakData.lastDate === yesterdayStr) {
      streakData.currentStreak = (streakData.currentStreak || 0) + 1;
    } else {
      streakData.currentStreak = 1;
    }
    streakData.lastDate = todayStr;
    const dayIdx = now.getDay(); // 0-6 (Sun-Sat)
    if (streakData.stamps && streakData.stamps.length === 7) {
      streakData.stamps[dayIdx] = true;
    }
  }

  // 4. Append per-hero movement session & task completion logs (without pendingApprovals)
  const isCircuit = workoutId === CIRCUIT_ID;
  const workoutInfo = isCircuit ? null : getWorkoutById(workoutId);
  const rawDurationSec = Number(meta?.durationSeconds);
  const durationSeconds = Number.isFinite(rawDurationSec) && rawDurationSec > 0
    ? rawDurationSec
    : (isCircuit ? 480 : 60);
  const rawDurationMin = Number(meta?.durationMinutes);
  const durationMinutes = Number.isFinite(rawDurationMin) && rawDurationMin > 0
    ? rawDurationMin
    : Math.max(1, Math.round(durationSeconds / 60));
  const workoutTitle = meta?.title
    || (isCircuit ? `${durationMinutes}-Min Dino Circuit` : (workoutInfo?.name || 'Dino Workout'));
  const posesCompleted = Number.isFinite(Number(meta?.movesCompleted)) && Number(meta.movesCompleted) > 0
    ? Number(meta.movesCompleted)
    : (isCircuit ? 8 : 1);

  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const dateString = now.toLocaleDateString();
  const timeString = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const heroId = hero?.id || null;
  const heroName = hero?.name || 'Little Hero';

  if (!Array.isArray(store.state.movementSessionHistory)) {
    store.state.movementSessionHistory = [];
  }
  store.state.movementSessionHistory.unshift({
    id: generateId('move_', 6),
    heroId,
    routineId: workoutId,
    title: workoutTitle,
    category: 'gross_motor',
    badge: isCircuit ? '🦖 Dino Circuit' : `🦖 ${workoutInfo?.coachName || 'Dino'} Workout`,
    durationMinutes,
    durationSeconds,
    durationTier: meta?.tier || null,
    posesCompleted,
    feverBursts: 0,
    pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
    timestamp: nowMs,
    dateIso: nowIso,
    dateString,
    timeString
  });
  if (store.state.movementSessionHistory.length > 100) {
    store.state.movementSessionHistory.pop();
  }

  if (!Array.isArray(store.state.taskCompletionLogs)) {
    store.state.taskCompletionLogs = [];
  }
  store.state.taskCompletionLogs.unshift({
    id: generateId('dino_log_', 6),
    taskId: workoutId,
    taskTitle: workoutTitle,
    zone: 'Gross Motor & Dance Party',
    category: 'gross_motor',
    pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
    durationMinutes,
    durationSeconds,
    posesCompleted,
    feverBursts: 0,
    heroId,
    heroName,
    completedAt: nowIso,
    timestamp: nowMs,
    dateString,
    timeString,
    coinsAwarded,
    pointsAwarded: 0,
    xpAwarded,
    sparksAwarded,
    status: 'approved',
    approvedAt: nowIso,
    rejectedAt: null
  });
  if (store.state.taskCompletionLogs.length > 200) {
    store.state.taskCompletionLogs.pop();
  }
  store.markDomainDirty('task_logs');

  store.saveState(false, false, ['dino_workout', 'workouts', 'analytics', 'taskCompletionLogs', 'heroes', 'wallet', 'header']);
  return streakData;
}
