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

export const READING_LEVELS = ['pre_reader', 'early', 'independent'];

export {
  READING_LEVEL_OPTIONS,
  HERO_INTEREST_QUICK_PICKS,
  HERO_FOCUS_HABIT_OPTIONS,
  DEFAULT_STARTER_FOCUS_HABITS,
  HERO_LEARNING_TIERS,
  STARTER_INTEREST_SUGGESTIONS,
  buildStarterHabitIslands,
  mapSuggestedHabitToSlug,
  formatFocusHabitLabel
} from './heroPersonalizationPresets.js';

export const ALLOWED_FOCUS_HABIT_SLUGS = new Set([
  'brushing_teeth',
  'reading_homework',
  'bedtime_rest',
  'cleaning_toys',
  'healthy_meals',
  'drinking_water'
]);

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

export function mapDifficultyToReadingLevel(difficulty) {
  return difficultyToReadingLevel(difficulty);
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
  return Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0);
    return (code <= 0x1f || code === 0x7f) ? ' ' : ch;
  }).join('')
    .replace(/[^A-Za-z0-9 &'-]/g, '')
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
