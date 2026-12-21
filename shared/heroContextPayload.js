// Canonical sanitized hero personalization & parent-rules context payload
// shared across buildAppState (AGY / Rex Agent) and Gemini Live init.
// Kept separate from shared/heroPersonalization.js so cold-start entry chunks do not
// bundle companion-only payload builders and sanitizers.

import {
  resolveEffectiveFocusHabits,
  resolveHeroPersonalization
} from './heroPersonalization.js';

export const MAX_CHILD_NAME_LENGTH = 30;
export const MAX_AVOID_TOPICS = 20;
export const MAX_AVOID_TOPIC_LENGTH = 40;
export const COMPANION_TONES = ['energetic', 'gentle', 'focused'];

function replaceControlChars(value) {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += (code <= 0x1f || code === 0x7f) ? ' ' : value[i];
  }
  return out;
}

export function sanitizeChildName(raw, fallback = 'Little Hero') {
  if (typeof raw !== 'string') return fallback;
  const clean = replaceControlChars(raw)
    .replace(/[^A-Za-z0-9 '\-.]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHILD_NAME_LENGTH)
    .trim();
  return clean || fallback;
}

export function sanitizeCompanionTone(value) {
  const norm = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return COMPANION_TONES.includes(norm) ? norm : '';
}

export function sanitizeAvoidTopics(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = replaceControlChars(item)
      .replace(/[^A-Za-z0-9 &'-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_AVOID_TOPIC_LENGTH)
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_AVOID_TOPICS) break;
  }
  return out;
}

export function formatLocalDate(now = new Date()) {
  const d = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function sanitizeTimezoneOffsetMinutes(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.max(-840, Math.min(840, Math.trunc(num)));
}

/**
 * Builds the canonical sanitized hero personalization and parent-rules context
 * payload shared across buildAppState (AGY / Rex Agent) and Gemini Live init.
 */
export function buildHeroContextPayload({
  hero = null,
  parentSettings = null,
  companionRules = null,
  avoidTopics = null,
  now = new Date()
} = {}) {
  const safeHero = hero && typeof hero === 'object' ? hero : {};
  const safeSettings = parentSettings && typeof parentSettings === 'object' ? parentSettings : {};
  const safeRules = companionRules && typeof companionRules === 'object' ? companionRules : {};
  const resolved = resolveHeroPersonalization(safeHero, safeSettings);
  const focusHabits = resolveEffectiveFocusHabits(safeHero, safeSettings.focusAreas ? safeSettings : safeRules);
  const rawAvoid = Array.isArray(avoidTopics)
    ? avoidTopics
    : [
        ...(Array.isArray(safeSettings.storyAvoidTopics) ? safeSettings.storyAvoidTopics : []),
        ...(Array.isArray(safeSettings.restrictedTopics) ? safeSettings.restrictedTopics : []),
        ...(Array.isArray(safeRules.restrictedTopics) ? safeRules.restrictedTopics : [])
      ];
  const d = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();

  return {
    childName: sanitizeChildName(safeHero.name, 'Little Hero'),
    gameDifficulty: resolved.gameDifficulty,
    readingLevel: resolved.readingLevel,
    interests: resolved.interests,
    focusHabits,
    tone: sanitizeCompanionTone(safeRules.tone || safeSettings.companionTone || safeSettings.tone),
    avoidTopics: sanitizeAvoidTopics(rawAvoid),
    localDate: formatLocalDate(d),
    timezoneOffsetMinutes: sanitizeTimezoneOffsetMinutes(d.getTimezoneOffset())
  };
}
