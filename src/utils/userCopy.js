/**
 * Canonical user-facing copy and display formatters for Little Heroes.
 * Keeps currency terminology and labels consistent across kid and parent screens.
 */
import { escapeHtml } from './escapeHtml.js';
import { resolvePetPersona } from '../../shared/petPersonas.js';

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
  food: 'Pet Snack',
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

export const DEFAULT_COMPANION_NAME = 'Your companion';
export const DEFAULT_COMPANION_EMOJI = '🐾';

/**
 * Formats a companion name in possessive form, handling names ending in "s"
 * (for example, "Cosmos'" instead of "Cosmos's").
 * @param {string} name
 * @returns {string}
 */
export function formatCompanionPossessive(name) {
  const clean = String(name || '').trim() || DEFAULT_COMPANION_NAME;
  return /s$/i.test(clean) ? `${clean}'` : `${clean}'s`;
}

/**
 * Normalizes an active companion pet object into plain and HTML-escaped copy fields.
 * Plain variants are intended for TTS, textContent, and ARIA live announcements;
 * *Html variants are safely escaped for template-literal innerHTML interpolation.
 * @param {object | null | undefined} pet
 * @returns {{
 *   shortName: string,
 *   fullName: string,
 *   emoji: string,
 *   possessive: string,
 *   shortNameHtml: string,
 *   fullNameHtml: string,
 *   emojiHtml: string,
 *   possessiveHtml: string
 * }}
 */
export function getCompanionCopy(pet = null) {
  const rawFull = typeof pet?.name === 'string' ? pet.name.trim() : '';
  const rawShort = typeof pet?.shortName === 'string' ? pet.shortName.trim() : '';

  const fullName = rawFull || rawShort || DEFAULT_COMPANION_NAME;
  let shortName = rawShort;
  if (!shortName && rawFull) {
    const titleMatch = /^(.+?)\s+the\s+/i.exec(rawFull);
    shortName = titleMatch ? titleMatch[1].trim() : rawFull;
  }
  if (!shortName) {
    shortName = DEFAULT_COMPANION_NAME;
  }

  const rawEmoji = typeof pet?.emoji === 'string' ? pet.emoji.trim() : '';
  const emoji = rawEmoji || DEFAULT_COMPANION_EMOJI;
  const possessive = formatCompanionPossessive(shortName);

  const shortNameHtml = escapeHtml(shortName);
  const fullNameHtml = escapeHtml(fullName);
  const emojiHtml = escapeHtml(emoji);
  const possessiveHtml = /s$/i.test(shortName) ? `${shortNameHtml}'` : `${shortNameHtml}'s`;

  return {
    shortName,
    fullName,
    emoji,
    possessive,
    shortNameHtml,
    fullNameHtml,
    emojiHtml,
    possessiveHtml
  };
}

/**
 * Resolves a friendly spoken greeting for any built-in companion (via shared/petPersonas.js)
 * or custom Parent Studio pet (falling back to a friendly default built from getCompanionCopy).
 * @param {object | string | number | null | undefined} petOrId
 * @param {object | null | undefined} [customPet]
 * @returns {string}
 */
export function getCompanionGreeting(petOrId = null, customPet = null) {
  const petObj = (petOrId && typeof petOrId === 'object')
    ? petOrId
    : (customPet && typeof customPet === 'object' ? customPet : null);
  const rawId = (petOrId && typeof petOrId === 'object') ? petOrId.id : petOrId;

  if (petObj?.isCustom) {
    const directGreeting = typeof petObj.greeting === 'string' ? petObj.greeting.trim() : '';
    if (directGreeting) return directGreeting;
    const customLine = Array.isArray(petObj.customVoiceLines)
      ? petObj.customVoiceLines.find((line) => typeof line === 'string' && line.trim())
      : '';
    if (customLine) return customLine.trim();
    const companion = getCompanionCopy(petObj);
    return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
  }

  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
    const persona = resolvePetPersona(rawId, petObj);
    if (persona && typeof persona.greeting === 'string' && persona.greeting.trim()) {
      const normalizedRaw = String(rawId).trim().toLowerCase();
      const fellBackToRex = persona.id === '1' && normalizedRaw !== '1' && normalizedRaw !== 'rex';
      if (!fellBackToRex) {
        return persona.greeting.trim();
      }
    }
  }

  const companion = getCompanionCopy(petObj);
  if (companion.shortName === DEFAULT_COMPANION_NAME) {
    return "Hi Little Hero! Let's go on an adventure!";
  }
  return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
}

/**
 * Formats the default bedtime curfew message for the active companion.
 * @param {object | null | undefined} pet
 * @returns {string}
 */
export function formatCompanionBedtimeFallback(pet = null) {
  const companion = getCompanionCopy(pet);
  return `${companion.shortName} says: Time to get cozy for sleep! ${companion.emoji}🌙`;
}
