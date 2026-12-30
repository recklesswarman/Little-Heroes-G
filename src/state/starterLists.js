import { ROUTINES, HABIT_ISLANDS } from '../constants/routines.js';
import { HERO_FOCUS_HABIT_OPTIONS, buildStarterHabitIslands } from '../../shared/heroPersonalizationPresets.js';

/** What a parent can change about a chore. Ticks and pictures don't count. */
const OWN_FIELDS = ['title', 'icon', 'desc', 'timeWindow', 'coins', 'points', 'xp', 'sparks', 'schoolDaysOnly', 'heroIds'];

/**
 * The ids of this device's chores and habits, for createHousehold to write the same ones from its
 * own copy of these lists. Null as soon as one is a parent's own or was changed: the server only
 * knows the built-in ones, so such a family's lists stay in the household document.
 */
export function starterListIds({ taskForest, habitIslands } = {}) {
  const habits = [...HABIT_ISLANDS, ...buildStarterHabitIslands(HERO_FOCUS_HABIT_OPTIONS.map((o) => o.id))];
  const idsOf = (list, builtIn) => (Array.isArray(list) && list.every((item) => builtIn.some((def) =>
    def.id === item?.id && OWN_FIELDS.every((field) => JSON.stringify(item[field]) === JSON.stringify(def[field]))
  )) ? list.map((item) => item.id) : null);
  const tasks = idsOf(taskForest, ROUTINES);
  const mine = idsOf(habitIslands, habits);
  return tasks && mine ? { tasks, habits: mine } : null;
}
