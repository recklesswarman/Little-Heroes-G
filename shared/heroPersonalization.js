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

export const READING_LEVEL_OPTIONS = [
  { id: 'pre_reader', label: 'Pre-Reader', shortDesc: 'Audio & pictures' },
  { id: 'early', label: 'Early', shortDesc: 'Short words & phonics' },
  { id: 'independent', label: 'Independent', shortDesc: 'Chapter stories' }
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

export const PRESET_HERO_INTERESTS = [
  'Dinosaurs',
  'Space',
  'Soccer',
  'Robots',
  'Ocean Animals'
];

export const FOCUS_HABIT_STARTER_ISLANDS = {
  brushing_teeth: {
    id: 'brush_teeth_am',
    title: 'Morning Toothbrush Quest',
    zone: 'Habit Islands',
    icon: 'clean_hands',
    coins: 15,
    tokens: 15,
    points: 5,
    xp: 20,
    completed: false,
    pointsApproved: false,
    desc: 'Brush for 2 minutes to keep your hero smile sparkling!',
    subtitle: 'Brush for 2 minutes to keep your hero smile sparkling!',
    focusHabitSlug: 'brushing_teeth'
  },
  cleaning_toys: {
    id: 'clean_toys',
    title: 'Tidy Toys & Hero Base',
    zone: 'Habit Islands',
    icon: 'toys',
    coins: 20,
    tokens: 20,
    points: 10,
    xp: 25,
    completed: false,
    pointsApproved: false,
    desc: 'Put toys in bins and keep your hero base neat.',
    subtitle: 'Put toys in bins and keep your hero base neat.',
    focusHabitSlug: 'cleaning_toys'
  },
  healthy_meals: {
    id: 'healthy_snack',
    title: 'Eat Fruit or Veggie Snack',
    zone: 'Habit Islands',
    icon: 'nutrition',
    coins: 20,
    tokens: 20,
    points: 5,
    xp: 20,
    completed: false,
    pointsApproved: false,
    desc: 'Crunch on apples, carrots, or berries for instant vitality.',
    subtitle: 'Crunch on apples, carrots, or berries for instant vitality.',
    focusHabitSlug: 'healthy_meals'
  },
  drinking_water: {
    id: 'drink_water',
    title: 'Hero Hydration Power-Up',
    zone: 'Habit Islands',
    icon: 'water_drop',
    coins: 15,
    tokens: 15,
    points: 5,
    xp: 20,
    completed: false,
    pointsApproved: false,
    desc: 'Drink 4 cups of water today to keep your energy full.',
    subtitle: 'Drink 4 cups of water today to keep your energy full.',
    focusHabitSlug: 'drinking_water'
  },
  reading_homework: {
    id: 'reading_time',
    title: 'Reading Time Adventure',
    zone: 'Habit Islands',
    icon: 'menu_book',
    coins: 25,
    tokens: 25,
    points: 10,
    xp: 30,
    completed: false,
    pointsApproved: false,
    desc: 'Enjoy 10 minutes of stories, phonics, or reading practice.',
    subtitle: 'Enjoy 10 minutes of stories, phonics, or reading practice.',
    focusHabitSlug: 'reading_homework'
  },
  bedtime_rest: {
    id: 'bedtime_wind_down',
    title: 'Bedtime Wind-Down Quest',
    zone: 'Habit Islands',
    icon: 'bedtime',
    coins: 20,
    tokens: 20,
    points: 10,
    xp: 25,
    completed: false,
    pointsApproved: false,
    desc: 'Pajamas on, cozy wind-down, and ready for sweet dreams.',
    subtitle: 'Pajamas on, cozy wind-down, and ready for sweet dreams.',
    focusHabitSlug: 'bedtime_rest'
  }
};

export function mapDifficultyToReadingLevel(difficulty) {
  const normalized = typeof difficulty === 'string' ? difficulty.trim().toLowerCase() : '';
  if (normalized === 'easy') return 'pre_reader';
  if (normalized === 'hard') return 'independent';
  return 'early';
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
