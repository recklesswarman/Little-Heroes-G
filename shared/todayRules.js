// The few day, chore and reward rules that the app needs as soon as it opens. The summaries and
// reports that build on them are in familyInsights.js, which loads only when a screen needs it.

import { BUNDLED_SCHOOL_CALENDAR, schoolDayInfo } from './schoolCalendar.js';

export const DEFAULT_TIME_ZONE = 'America/New_York';

const DAY_KEY_FORMATTERS = new Map();
const DAY_KEY_FORMATTER_CACHE_LIMIT = 64;

function getDayKeyFormatter(timeZone) {
  const key = typeof timeZone === 'string' ? timeZone : String(timeZone);
  if (DAY_KEY_FORMATTERS.has(key)) {
    return DAY_KEY_FORMATTERS.get(key);
  }
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  } catch {
    formatter = null;
  }
  if (DAY_KEY_FORMATTERS.size >= DAY_KEY_FORMATTER_CACHE_LIMIT) {
    const oldestKey = DAY_KEY_FORMATTERS.keys().next().value;
    DAY_KEY_FORMATTERS.delete(oldestKey);
  }
  DAY_KEY_FORMATTERS.set(key, formatter);
  return formatter;
}

/** YYYY-MM-DD for a time in the given time zone. */
export function dayKey(ms, timeZone = DEFAULT_TIME_ZONE) {
  const d = new Date(ms);
  const formatter = getDayKeyFormatter(timeZone);
  if (formatter) {
    try {
      const parts = formatter.formatToParts(d);
      const get = (t) => parts.find((p) => p.type === t)?.value;
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch {
      // Fall through to ISO fallback (e.g., Invalid Date)
    }
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Is chore `c` on this kid's list today? Chores with `heroIds` are only for those kids,
 * and calendar "get ready" chores (`calendarShowOn`, see shared/calendarPrep.js) only show
 * on their evening.
 */
export function isChoreForHeroToday(c, heroId, today, { hero = null, schoolCalendar = BUNDLED_SCHOOL_CALENDAR } = {}) {
  if (!c) return false;
  if (Array.isArray(c.heroIds) && c.heroIds.length && heroId && !c.heroIds.includes(heroId)) return false;
  if (c.calendarShowOn && today && c.calendarShowOn !== today) return false;
  // "School days only" chores (Parent Portal) rest on weekends, holidays and vacations.
  if (c.schoolDaysOnly === true && today && !schoolDayInfo(today, hero || { id: heroId }, schoolCalendar).school) return false;
  return true;
}

/**
 * Is real-life reward `r` visible/redeemable for `heroId`?
 * Rewards without a non-empty `heroIds` array apply to all kids.
 */
export function isRealLifeRewardForHero(r, heroId) {
  if (!r) return false;
  if (Array.isArray(r.heroIds) && r.heroIds.length > 0 && heroId && !r.heroIds.includes(heroId)) {
    return false;
  }
  return true;
}
