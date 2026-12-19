// Per-hero personalization constants and sanitizers shared across the browser store,
// Parent Portal UI, developmental reports, and server Rex agent.
//
// Constraints enforced here:
//  - interests: max 8 tags, max 24 chars each, safe label characters only (blocks prompt injection)
//  - focusHabits: max 6 allowlisted habit slugs matching /^[a-z_]{2,32}$/
//  - readingLevel: strictly 'pre_reader' | 'early' | 'independent' (defaults to 'early')

export const MAX_HERO_INTERESTS = 8;
export const MAX_HERO_INTEREST_LENGTH = 24;
export const MAX_HERO_FOCUS_HABITS = 6;
export const FOCUS_HABIT_SLUG_RE = /^[a-z_]{2,32}$/;
export const MAX_CHILD_NAME_LENGTH = 30;
export const MAX_AVOID_TOPICS = 20;
export const MAX_AVOID_TOPIC_LENGTH = 40;
export const COMPANION_TONES = ['energetic', 'gentle', 'focused'];
const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const READING_LEVELS = ['pre_reader', 'early', 'independent'];

export const READING_LEVEL_OPTIONS = [
  { id: 'pre_reader', label: 'Pre-Reader', shortDesc: 'Audio & pictures' },
  { id: 'early', label: 'Early', shortDesc: 'Short words & phonics' },
  { id: 'independent', label: 'Independent', shortDesc: 'Chapter stories' }
];

export const HERO_INTEREST_QUICK_PICKS = [
  'Dinosaurs',
  'Space',
  'Ocean',
  'Trains',
  'Soccer',
  'Robots',
  'Animals',
  'Art'
];

export const HERO_FOCUS_HABIT_OPTIONS = [
  { id: 'brushing_teeth', label: 'Brushing Teeth', emoji: '🪥' },
  { id: 'cleaning_toys', label: 'Cleaning Toys', emoji: '🧸' },
  { id: 'healthy_meals', label: 'Healthy Veggies', emoji: '🥦' },
  { id: 'drinking_water', label: 'Drinking Water', emoji: '💧' },
  { id: 'reading_homework', label: 'Reading Time', emoji: '📚' },
  { id: 'bedtime_rest', label: 'Bedtime Wind-Down', emoji: '😴' }
];

export const ALLOWED_FOCUS_HABIT_SLUGS = new Set(HERO_FOCUS_HABIT_OPTIONS.map((h) => h.id));

/**
 * Single source of truth for matching household quests (habitIslands & taskForest)
 * and map waypoints against the 6 selectable HERO_FOCUS_HABIT_OPTIONS slugs.
 */
export const FOCUS_HABIT_MATCHERS = Object.freeze({
  brushing_teeth: Object.freeze({
    ids: new Set([
      'morning_brush',
      'bedtime_brush',
      'brush_teeth_am',
      'brush_teeth_pm',
      'wp_morning_teeth',
      'wp_night_teeth',
      'brush_teeth',
      'teeth_am',
      'teeth_pm',
      'sugar_fortress_night_showdown',
      'toothbrush_adventure_battle'
    ]),
    pattern: /brush|teeth|dental|floss/i
  }),
  cleaning_toys: Object.freeze({
    ids: new Set(['clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys', 'make_bed', 'wp_wake_up']),
    pattern: /toy|clean|tidy|room/i
  }),
  healthy_meals: Object.freeze({
    ids: new Set(['healthy_snack', 'healthy_meals', 'eat_veggies', 'veggies']),
    pattern: /veggie|meal|eat|food|dinner|breakfast|lunch|fruit|snack|healthy/i
  }),
  drinking_water: Object.freeze({
    ids: new Set(['drink_water', 'wp_hydration', 'water']),
    pattern: /water|hydrat|drink/i
  }),
  reading_homework: Object.freeze({
    ids: new Set(['homework', 'homework_reading', 'wp_homework', 'reading']),
    pattern: /read|homework|book|study|phonics/i
  }),
  bedtime_rest: Object.freeze({
    ids: new Set(['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep']),
    pattern: /bedtime|sleep|rest|wind[\s_-]?down/i
  })
});

/**
 * Canonical starter quest mapping for each focus habit slug, referencing
 * definitions in src/constants/routines.js (HABIT_ISLANDS / ROUTINES).
 */
export const FOCUS_HABIT_STARTER_QUEST_MAP = Object.freeze({
  brushing_teeth: Object.freeze({ zone: 'habitIslands', id: 'toothbrush_adventure_battle' }),
  cleaning_toys: Object.freeze({ zone: 'taskForest', id: 'clean_toys' }),
  healthy_meals: Object.freeze({ zone: 'habitIslands', id: 'healthy_snack' }),
  drinking_water: Object.freeze({ zone: 'habitIslands', id: 'drink_water' }),
  reading_homework: Object.freeze({ zone: 'taskForest', id: 'homework_reading' }),
  bedtime_rest: Object.freeze({ zone: 'taskForest', id: 'night_bedtime' })
});

/**
 * Returns the first matching focus habit slug for a chore (and optional static
 * waypoint template), or null if none of `focusHabits` match.
 */
export function matchFocusHabit(chore, focusHabits, { template = null, getTaskAliasGroup = null } = {}) {
  if (!chore || !Array.isArray(focusHabits) || focusHabits.length === 0) return null;
  const aliasList = typeof getTaskAliasGroup === 'function' ? getTaskAliasGroup(chore?.id) : [];
  const aliases = new Set([
    ...(Array.isArray(aliasList) ? aliasList : []),
    ...(template?.id ? [String(template.id)] : []),
    ...(template?.choreKey ? [String(template.choreKey)] : []),
    ...(chore?.id ? [String(chore.id)] : [])
  ]);
  const text = `${chore?.id || ''} ${chore?.title || ''} ${template?.id || ''} ${template?.title || ''}`;
  for (const slug of focusHabits) {
    const matcher = FOCUS_HABIT_MATCHERS[slug];
    if (matcher) {
      for (const alias of aliases) {
        if (matcher.ids.has(alias)) return slug;
      }
      if (matcher.pattern.test(text)) return slug;
    } else if (slug && text.toLowerCase().includes(String(slug).replace(/_/g, ' '))) {
      return slug;
    }
  }
  return null;
}

const VALID_DIFFICULTIES = ['easy', 'medium', 'hard'];
const VALID_AGE_BANDS = ['3-4', '5-6', '7-8'];

export function difficultyToReadingLevel(difficulty) {
  const norm = typeof difficulty === 'string' ? difficulty.trim().toLowerCase() : '';
  if (norm === 'easy') return 'pre_reader';
  if (norm === 'hard') return 'independent';
  return 'early';
}

export function readingLevelToDifficulty(readingLevel) {
  const norm = typeof readingLevel === 'string' ? readingLevel.trim().toLowerCase() : '';
  if (norm === 'pre_reader') return 'easy';
  if (norm === 'independent') return 'hard';
  return 'medium';
}

export function readingLevelToAgeBand(readingLevel) {
  const norm = typeof readingLevel === 'string' ? readingLevel.trim().toLowerCase() : '';
  if (norm === 'pre_reader') return '3-4';
  if (norm === 'independent') return '7-8';
  return '5-6';
}

export function ageBandToReadingLevel(ageBand) {
  const norm = typeof ageBand === 'string' ? ageBand.trim() : '';
  if (norm === '3-4') return 'pre_reader';
  if (norm === '7-8') return 'independent';
  return 'early';
}

export function readingLevelToBookLevel(readingLevel) {
  const norm = typeof readingLevel === 'string' ? readingLevel.trim().toLowerCase() : '';
  if (norm === 'pre_reader') return 1;
  if (norm === 'independent') return 3;
  return 2;
}

export function difficultyToAgeBand(difficulty) {
  return readingLevelToAgeBand(difficultyToReadingLevel(difficulty));
}

export function ageBandToDifficulty(ageBand) {
  return readingLevelToDifficulty(ageBandToReadingLevel(ageBand));
}

export function sanitizeReadingLevel(value, fallback = 'early') {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return READING_LEVELS.includes(normalized) ? normalized : fallback;
}

export function sanitizeInterestTag(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^A-Za-z0-9 &'\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HERO_INTEREST_LENGTH)
    .trim();
}

export function sanitizeInterests(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = sanitizeInterestTag(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_HERO_INTERESTS) break;
  }
  return out;
}

export function sanitizeFocusHabits(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const slug = item.trim().toLowerCase();
    if (!FOCUS_HABIT_SLUG_RE.test(slug)) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
    if (out.length >= MAX_HERO_FOCUS_HABITS) break;
  }
  return out;
}

/**
 * Maps a free-text AI habit suggestion (e.g. "Gentle bedtime wind-down" or
 * "Brushing teeth") or an existing slug to a valid allowlisted focus habit slug.
 */
export function mapSuggestedHabitToSlug(text) {
  if (typeof text !== 'string') return null;
  const raw = text.trim().toLowerCase();
  if (!raw) return null;
  if (FOCUS_HABIT_SLUG_RE.test(raw) && ALLOWED_FOCUS_HABIT_SLUGS.has(raw)) {
    return raw;
  }
  if (/brush|teeth|dental|floss|hygiene/.test(raw)) return 'brushing_teeth';
  if (/bedtime|sleep|wind[\s_-]?down|rest|night|calm/.test(raw)) return 'bedtime_rest';
  if (/toy|clean|tidy|room|\bbed\b|chore|organiz/.test(raw)) return 'cleaning_toys';
  if (/veggie|meal|eat|food|fruit|nutrition|healthy/.test(raw)) return 'healthy_meals';
  if (/water|hydrat|drink/.test(raw)) return 'drinking_water';
  if (/read|book|homework|study|math|learn|phonics/.test(raw)) return 'reading_homework';
  const slugified = raw.replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  return FOCUS_HABIT_SLUG_RE.test(slugified) ? slugified : null;
}

export function formatFocusHabitLabel(slug) {
  const match = HERO_FOCUS_HABIT_OPTIONS.find((h) => h.id === slug);
  if (match) return match.label;
  return String(slug || '')
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Resolves effective focus habits for a hero, falling back gracefully to
 * household `parentSettings.focusAreas` when a legacy hero profile has an
 * empty `focusHabits` array.
 */
export function resolveEffectiveFocusHabits(hero, parentSettings) {
  const perHero = sanitizeFocusHabits(hero?.focusHabits);
  if (perHero.length > 0) return perHero;
  const household = sanitizeFocusHabits(parentSettings?.focusAreas);
  if (household.length > 0) return household;
  return ['brushing_teeth', 'cleaning_toys'];
}

/**
 * Single deterministic resolver for per-hero personalization across all surfaces
 * (Bedtime Stories, Picture Book Library, World Adventure Map, Movement & Battle).
 *
 * Canonical tier mapping:
 *   easy   <-> pre_reader  <-> ageBand '3-4' <-> bookLevel 1
 *   medium <-> early       <-> ageBand '5-6' <-> bookLevel 2
 *   hard   <-> independent <-> ageBand '7-8' <-> bookLevel 3
 *
 * Precedence:
 *   1. Explicit hero.readingLevel (pre_reader | early | independent)
 *   2. Explicit non-default hero.storyProfile.ageBand ('3-4' | '7-8')
 *   3. Explicit hero.gameDifficulty (easy | medium | hard)
 *   4. Explicit hero.storyProfile.ageBand ('5-6')
 *   5. Safe defaults (medium / early / '5-6' / bookLevel 2)
 */
export function resolveHeroPersonalization(hero, parentSettings = null) {
  const interests = sanitizeInterests(hero?.interests);
  const perHeroHabits = sanitizeFocusHabits(hero?.focusHabits);
  const householdHabits = sanitizeFocusHabits(parentSettings?.focusAreas);
  const focusHabits = perHeroHabits.length > 0 ? perHeroHabits : householdHabits;

  const rawReading = typeof hero?.readingLevel === 'string' ? hero.readingLevel.trim().toLowerCase() : '';
  const hasExplicitReading = READING_LEVELS.includes(rawReading);

  const rawDiff = typeof hero?.gameDifficulty === 'string' ? hero.gameDifficulty.trim().toLowerCase() : '';
  const hasExplicitDiff = VALID_DIFFICULTIES.includes(rawDiff);

  const rawAgeBand = typeof hero?.storyProfile?.ageBand === 'string' ? hero.storyProfile.ageBand.trim() : '';
  const hasExplicitAgeBand = VALID_AGE_BANDS.includes(rawAgeBand);
  const hasManualAgeOverride = Boolean(hero?.storyAgeBandOverride);

  let readingLevel = 'early';
  let gameDifficulty = 'medium';
  let ageBand = '5-6';

  if (hasExplicitReading) {
    readingLevel = rawReading;
    gameDifficulty = hasExplicitDiff ? rawDiff : readingLevelToDifficulty(readingLevel);
    ageBand = hasManualAgeOverride && hasExplicitAgeBand ? rawAgeBand : readingLevelToAgeBand(readingLevel);
  } else if (hasExplicitAgeBand && (rawAgeBand === '3-4' || rawAgeBand === '7-8')) {
    ageBand = rawAgeBand;
    readingLevel = ageBandToReadingLevel(ageBand);
    gameDifficulty = hasExplicitDiff ? rawDiff : ageBandToDifficulty(ageBand);
  } else if (hasExplicitDiff) {
    gameDifficulty = rawDiff;
    readingLevel = difficultyToReadingLevel(gameDifficulty);
    ageBand = hasManualAgeOverride && hasExplicitAgeBand ? rawAgeBand : difficultyToAgeBand(gameDifficulty);
  } else if (hasExplicitAgeBand) {
    ageBand = rawAgeBand;
    readingLevel = ageBandToReadingLevel(ageBand);
    gameDifficulty = ageBandToDifficulty(ageBand);
  }

  const bookLevel = readingLevelToBookLevel(readingLevel);

  return {
    interests,
    focusHabits,
    readingLevel,
    gameDifficulty,
    ageBand,
    bookLevel
  };
}

/**
 * Returns a short, safe interest-aware encouragement callout for movement and
 * battle views, or '' when the hero has no saved interests.
 */
export function formatInterestEncouragement(hero, context = 'workout', parentSettings = null) {
  const { interests } = resolveHeroPersonalization(hero, parentSettings);
  if (!interests.length) return '';
  const top = interests[0];
  const heroName = typeof hero?.name === 'string' && hero.name.trim() ? hero.name.trim() : 'Hero';
  if (context === 'dance') {
    return `Channel your ${top} energy on the dance floor, ${heroName}!`;
  }
  if (context === 'battle') {
    return `Power up your ${top} hero energy and scrub those sugar villains away!`;
  }
  return `Powered by ${top} adventure energy — stomp strong, ${heroName}!`;
}

export function sanitizeChildName(raw, fallback = 'Little Hero') {
  if (typeof raw !== 'string') return fallback;
  const clean = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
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
    const clean = item
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[^A-Za-z0-9 &'\-]/g, '')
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

/**
 * Sanitizes an untrusted hero context payload received over HTTP or WebSocket
 * before any field enters a model prompt.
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

