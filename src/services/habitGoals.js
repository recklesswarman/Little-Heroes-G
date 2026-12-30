/**
 * Goals for days in a row, as a kid sees them. Which days count is decided by the server
 * (functions-ledger/src/habitGoals.ts) with the rules in shared/ledger/habitGoals.js. Families that aren't on
 * the ledger yet keep their goals in state.pendingBounties, and the store counts them.
 */
import { MAX_GOAL_DAYS, daysInARow, goalHabitId, isGoalFor } from '../../shared/ledger/habitGoals.js';
import { getTaskAliasGroup } from '../../shared/ledger/ids.js';
import { ledgerClient } from './ledgerClient.js';
import { reportError } from './telemetryService.js';
import { walletService } from './walletService.js';

const STUDIO_LISTS = {
  parentCustomWeapons: 'weapon',
  parentCustomGear: 'gear',
  parentCustomFurniture: 'furniture',
  parentCustomToys: 'toy',
  parentCustomFood: 'food',
  parentCustomHeroGear: 'gear',
  parentCustomCollectibles: 'gear'
};

export const GOAL_HABITS = Object.freeze([
  { id: 'brush_teeth', icon: '🪥', title: 'Brush teeth' },
  { id: 'drink_water', icon: '💧', title: 'Drink water' },
  { id: 'clean_toys', icon: '🧸', title: 'Tidy up toys' },
  { id: 'eat_healthy_snack', icon: '🍎', title: 'Healthy snack' },
  { id: 'make_bed', icon: '🛏️', title: 'Make the bed' },
  { id: 'any', icon: '⭐', title: 'Any habit' }
]);

// The gift boxes of reached goals. They live here and not in the household document, which every device writes.
const boxes = new Map();

/** The goals the server counts, or null while the family's older ones aren't taken over yet. */
const serverGoals = () => (walletService.isLegacyLedger() ? null : walletService.getHabitGoals()?.goals || null);

function choresFor(state, habitId) {
  const names = habitId === 'eat_healthy_snack' ? ['eat_healthy_snack', 'healthy_snack', 'snack'] : getTaskAliasGroup(habitId);
  return [...(state?.habitIslands || []), ...(state?.taskForest || [])].filter((chore) => chore && names.includes(chore.id));
}

/** The habits a parent can pick: only what the family has, and nothing that rests on days without school. */
export function pickableGoalHabits(state) {
  return GOAL_HABITS.filter(({ id }) => {
    if (id === 'any' || id === 'brush_teeth') return true;
    const chores = choresFor(state, id);
    return chores.length > 0 && !chores.some((chore) => chore.schoolDaysOnly);
  });
}

function findItem(state, itemId, title) {
  for (const [list, category] of Object.entries(STUDIO_LISTS)) {
    const item = (state?.[list] || []).find((one) => one?.id === itemId);
    if (item) return { item, category };
  }
  const old = (state?.pendingBounties || []).find((bounty) => bounty?.item?.id === itemId);
  return old ? { item: old.item, category: old.category } : { item: { id: itemId, name: title }, category: 'gear' };
}

/** A kid's reached goals as gift boxes. Opening one asks the server for the gift. */
export function goalCrates(store, heroId) {
  const goals = serverGoals();
  if (!goals) return [];
  return Object.values(goals).flatMap((goal) => {
    const kid = goal.kids?.[heroId];
    if (!isGoalFor(goal, heroId) || !kid?.reachedAt || kid.claimedAt) return [];
    const id = `goal_${heroId}_${goal.itemId}`;
    if (!boxes.has(id)) {
      boxes.set(id, {
        id,
        ...findItem(store.state, goal.itemId, goal.title),
        targetChildProfile: heroId,
        isBountyReward: true,
        openedByHeroIds: [],
        // The same id each time, so two taps or two tablets give one gift.
        claim: () => ledgerClient.run('claimHabitGoal', { heroId, itemId: goal.itemId }, { idemId: id }).catch((err) => {
          boxes.delete(id);
          reportError(err, { service: 'habitGoals', op: 'claimHabitGoal' });
          store.notify?.();
        })
      });
    }
    return [boxes.get(id)];
  });
}

/** Also an opened box, which stays on screen until the kid closes it. */
export const goalCrate = (crateId) => boxes.get(crateId) || null;

const goalView = (state, { itemId, title, habitId, targetDays }, count, isNewStart) => {
  const { item } = findItem(state, itemId, title);
  const habit = goalHabitId(habitId);
  return {
    itemId,
    prize: item.name || item.title || title || 'Surprise gift',
    image: item.image || '',
    icon: item.icon || '',
    habit: GOAL_HABITS.find(({ id }) => id === habit)?.title || choresFor(state, habit)[0]?.title || 'Habit',
    targetDays,
    count,
    isNewStart: isNewStart && count === 0,
    crateId: null
  };
};

const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Goals that the store still counts on this device. */
function oldGoals(store, heroId) {
  const day = store.householdDayKey();
  return (store.state?.pendingBounties || []).flatMap((bounty) => {
    if (!bounty?.item?.id || (bounty.completedHeroIds || []).includes(heroId)) return [];
    if (!isGoalFor({ heroId: bounty.targetChildProfile === 'all' ? null : bounty.targetChildProfile }, heroId)) return [];
    const targetDays = Math.max(1, Math.min(MAX_GOAL_DAYS, Number(bounty.targetStreakDays) || 1));
    const last = bounty.lastProgressDate?.[heroId];
    const isMissed = Boolean(bounty.rowSince?.[heroId]) && last < dayBefore(day);
    const count = isMissed ? 0 : Math.min(targetDays - 1, Number(bounty.progressByHero?.[heroId]) || 0);
    const goal = { itemId: bounty.item.id, title: bounty.item.name, habitId: bounty.habitId || 'any', targetDays };
    return [goalView(store.state, goal, count, isMissed)];
  });
}

/** Every open goal of a kid: a reached one with its gift box first, then the one with the fewest days left. */
export function goalsForKid(store, heroId) {
  if (!heroId) return [];
  const goals = serverGoals();
  const day = store.householdDayKey();
  const running = goals
    ? Object.values(goals)
      .filter((goal) => isGoalFor(goal, heroId) && !goal.kids?.[heroId]?.reachedAt)
      .map((goal) => {
        const kid = goal.kids?.[heroId];
        return goalView(store.state, goal, daysInARow(kid, goal.targetDays, day), Boolean(kid?.days?.length || kid?.carried));
      })
    : oldGoals(store, heroId);
  const reached = store.getGiftCratesForHero(heroId).filter((crate) => crate.isBountyReward && crate.item?.id).map((crate) => {
    const goal = goals?.[crate.item.id] || { itemId: crate.item.id, title: crate.item.name, habitId: 'any', targetDays: 1 };
    return { ...goalView(store.state, goal, goal.targetDays, false), crateId: crate.id };
  });
  return [...reached, ...running.sort((a, b) => (a.targetDays - a.count) - (b.targetDays - b.count))];
}
