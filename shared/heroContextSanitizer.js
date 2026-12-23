// Server-side sanitizer for untrusted hero context payloads received over HTTP
// or WebSocket before any field enters a model prompt.
// Kept separate from shared/heroContextPayload.js so client bundles do not retain
// server-only sanitization helpers or extra exports in the main entry chunk.

import {
  READING_LEVELS,
  difficultyToReadingLevel,
  readingLevelToDifficulty,
  sanitizeFocusHabits,
  sanitizeInterests,
  sanitizeReadingLevel
} from './heroPersonalization.js';
import {
  sanitizeAvoidTopics,
  sanitizeChildName,
  sanitizeCompanionTone,
  sanitizeTimezoneOffsetMinutes
} from './heroContextPayload.js';

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_DIFFICULTIES = ['easy', 'medium', 'hard'];

export {
  sanitizeAvoidTopics,
  sanitizeChildName,
  sanitizeCompanionTone,
  sanitizeTimezoneOffsetMinutes
};

export function sanitizeLocalDate(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!LOCAL_DATE_RE.test(trimmed)) return '';
  const [y, m, d] = trimmed.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return '';
  }
  return trimmed;
}

/**
 * Sanitizes an untrusted hero context payload received over HTTP or WebSocket
 * before any field enters a model prompt.
 * @param {Record<string, any> | null} [raw]
 */
export function sanitizeHeroContextPayload(raw = null) {
  if (!raw || typeof raw !== 'object') return null;
  const rawDifficulty = typeof raw.gameDifficulty === 'string' ? raw.gameDifficulty.trim().toLowerCase() : '';
  const hasReading = typeof raw.readingLevel === 'string' && READING_LEVELS.includes(raw.readingLevel.trim().toLowerCase());
  const readingLevel = hasReading
    ? sanitizeReadingLevel(raw.readingLevel)
    : (VALID_DIFFICULTIES.includes(rawDifficulty) ? difficultyToReadingLevel(rawDifficulty) : 'early');
  const gameDifficulty = VALID_DIFFICULTIES.includes(rawDifficulty)
    ? rawDifficulty
    : readingLevelToDifficulty(readingLevel);

  return {
    childName: sanitizeChildName(raw.childName ?? raw.heroName ?? raw.name, 'Little Hero'),
    gameDifficulty,
    readingLevel,
    interests: sanitizeInterests(raw.interests),
    focusHabits: sanitizeFocusHabits(Array.isArray(raw.focusHabits) ? raw.focusHabits : raw.focusAreas),
    tone: sanitizeCompanionTone(raw.tone),
    avoidTopics: sanitizeAvoidTopics(raw.avoidTopics ?? raw.restrictedTopics),
    localDate: sanitizeLocalDate(raw.localDate),
    timezoneOffsetMinutes: sanitizeTimezoneOffsetMinutes(raw.timezoneOffsetMinutes)
  };
}
