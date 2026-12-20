/**
 * Canonical user-facing copy and display formatters for Little Heroes.
 * Keeps currency terminology and labels consistent across kid and parent screens.
 */

export const HABIT_COINS = 'Habit Coins';
export const COINS = 'Coins';
export const GOLD_POINTS = 'Gold Points';
export const PET_SPARKS = 'Pet Sparks';

export const CURRENCY = Object.freeze({
  HABIT_COINS,
  COINS,
  GOLD_POINTS,
  PET_SPARKS
});

/**
 * Formats a coin amount with the canonical currency label.
 * @param {number} amount
 * @param {{ long?: boolean, sign?: boolean }} [options]
 * @returns {string}
 */
export function formatCoins(amount, { long = false, sign = false } = {}) {
  const num = Number(amount) || 0;
  const formatted = num.toLocaleString();
  const prefix = sign && num >= 0 ? '+' : '';
  const unit = long ? HABIT_COINS : COINS;
  return `${prefix}${formatted} ${unit}`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Converts an ISO week key (e.g. "2026-W50") into a friendly date label
 * such as "Week of Dec 7".
 * @param {string} weekKey
 * @returns {string}
 */
export function formatWeekLabel(weekKey) {
  if (!weekKey || typeof weekKey !== 'string') return 'This Week';
  const trimmed = weekKey.trim();
  if (!trimmed) return 'This Week';

  const match = /^(\d{4})-W(\d{1,2})$/i.exec(trimmed);
  if (!match) return trimmed;

  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!Number.isFinite(year) || week < 1 || week > 53) return 'This Week';

  // ISO-8601: Week 1 is the week containing Jan 4; weeks start on Monday.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4IsoDay = jan4.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  const week1MondayMs = Date.UTC(year, 0, 4 - (jan4IsoDay - 1));
  const targetMonday = new Date(week1MondayMs + (week - 1) * 7 * 86400000);

  const month = SHORT_MONTHS[targetMonday.getUTCMonth()];
  const day = targetMonday.getUTCDate();
  return `Week of ${month} ${day}`;
}

const ITEM_CATEGORY_LABELS = Object.freeze({
  gear: 'Pet Gear',
  pet_gear: 'Pet Gear',
  wearable: 'Pet Gear',
  furniture: 'HQ Furniture',
  toy: 'Pet Toy',
  treat: 'Pet Treat',
  weapon: 'Hero Gear',
  boss: 'Quest Boss',
  theme: 'Hero Theme'
});

/**
 * Converts an internal item category slug into a friendly kid-facing label.
 * @param {string} category
 * @returns {string}
 */
export function formatItemCategory(category) {
  const key = String(category || '').trim().toLowerCase();
  if (!key) return 'Reward';
  if (ITEM_CATEGORY_LABELS[key]) return ITEM_CATEGORY_LABELS[key];
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
