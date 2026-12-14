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

export const DIFFICULTY_TO_READING_LEVEL = {
  easy: 'pre_reader',
  medium: 'early',
  hard: 'independent'
};

export const HERO_INTEREST_PRESETS = [
  { label: 'Dinosaurs', emoji: '🦕' },
  { label: 'Space', emoji: '🚀' },
  { label: 'Soccer', emoji: '⚽' },
  { label: 'Ocean Animals', emoji: '🐬' },
  { label: 'Robots', emoji: '🤖' },
  { label: 'Superheroes', emoji: '🦸' }
];

export const STARTER_HABIT_ISLAND_CATALOG = {
  brushing_teeth: [
    {
      id: 'brush_teeth_am',
      title: 'Morning Toothbrush Quest',
      subtitle: '2 min brush to banish morning sugar bugs',
      desc: '2 min brush to banish morning sugar bugs',
      zone: 'Habit Islands',
      icon: 'clean_hands',
      points: 1,
      tokens: 15,
      coins: 15,
      xp: 25,
      type: 'hygiene',
      category: 'hygiene',
      targetPerDay: 1,
      timeWindow: 'morning',
      completed: false,
      pointsApproved: false,
      isAR: true
    },
    {
      id: 'brush_teeth_pm',
      title: 'Nighttime Toothbrush Quest',
      subtitle: 'Defeat the Plaque Monster before bed',
      desc: 'Defeat the Plaque Monster before bed',
      zone: 'Habit Islands',
      icon: 'bedtime',
      points: 1,
      tokens: 15,
      coins: 15,
      xp: 25,
      type: 'hygiene',
      category: 'hygiene',
      targetPerDay: 1,
      timeWindow: 'evening',
      completed: false,
      pointsApproved: false,
      isAR: true
    }
  ],
  cleaning_toys: [
    {
      id: 'clean_toys',
      title: 'Tidy Toys & Hero Base',
      subtitle: 'Put toys in bins and make bed neat',
      desc: 'Put toys in bins and make bed neat',
      zone: 'Habit Islands',
      icon: 'toys',
      points: 2,
      tokens: 20,
      coins: 20,
      xp: 30,
      type: 'responsibility',
      category: 'chores',
      targetPerDay: 1,
      timeWindow: 'anytime',
      completed: false,
      pointsApproved: false
    }
  ],
  healthy_meals: [
    {
      id: 'healthy_snack',
      title: 'Eat Fruit or Veggie Snack',
      subtitle: 'Crunch on apples, carrots, or berries for instant vitality',
      desc: 'Crunch on apples, carrots, or berries for instant vitality',
      zone: 'Habit Islands',
      icon: 'nutrition',
      points: 1,
      tokens: 15,
      coins: 15,
      xp: 20,
      type: 'health',
      category: 'health',
      targetPerDay: 1,
      timeWindow: 'anytime',
      completed: false,
      pointsApproved: false
    }
  ],
  drinking_water: [
    {
      id: 'drink_water',
      title: 'Hero Hydration Power-Up',
      subtitle: 'Drink a glass of water to recharge energy',
      desc: 'Drink a glass of water to recharge energy',
      zone: 'Habit Islands',
      icon: 'water_drop',
      points: 1,
      tokens: 10,
      coins: 10,
      xp: 20,
      type: 'health',
      category: 'health',
      targetPerDay: 3,
      timeWindow: 'anytime',
      completed: false,
      pointsApproved: false
    }
  ],
  reading_homework: [
    {
      id: 'reading_homework_habit',
      title: 'Daily Reading & Story Quest',
      subtitle: 'Read a story or practice phonics for 10-15 minutes',
      desc: 'Read a story or practice phonics for 10-15 minutes',
      zone: 'Habit Islands',
      icon: 'menu_book',
      points: 2,
      tokens: 20,
      coins: 20,
      xp: 30,
      type: 'learning',
      category: 'learning',
      targetPerDay: 1,
      timeWindow: 'afternoon',
      completed: false,
      pointsApproved: false
    }
  ],
  bedtime_rest: [
    {
      id: 'bedtime_wind_down',
      title: 'Cozy Bedtime Wind-Down',
      subtitle: 'Pajamas on, calm breathing, and ready for rest',
      desc: 'Pajamas on, calm breathing, and ready for rest',
      zone: 'Habit Islands',
      icon: 'bedtime',
      points: 2,
      tokens: 15,
      coins: 15,
      xp: 25,
      type: 'rest',
      category: 'rest',
      targetPerDay: 1,
      timeWindow: 'evening',
      completed: false,
      pointsApproved: false
    }
  ]
};

export const DEFAULT_STARTER_HABIT_SLUGS = ['brushing_teeth', 'cleaning_toys', 'drinking_water'];

export function mapDifficultyToReadingLevel(gameDifficulty, fallback = 'early') {
  const normalized = typeof gameDifficulty === 'string' ? gameDifficulty.trim().toLowerCase() : '';
  if (Object.prototype.hasOwnProperty.call(DIFFICULTY_TO_READING_LEVEL, normalized)) {
    return DIFFICULTY_TO_READING_LEVEL[normalized];
  }
  return sanitizeReadingLevel(fallback, 'early');
}

export function buildStarterHabitIslands(focusHabits = []) {
  const cleanSlugs = sanitizeFocusHabits(focusHabits);
  const effectiveSlugs = cleanSlugs.length > 0 ? cleanSlugs : DEFAULT_STARTER_HABIT_SLUGS;
  const seenIds = new Set();
  const islands = [];

  for (const slug of effectiveSlugs) {
    const entries = STARTER_HABIT_ISLAND_CATALOG[slug];
    if (!Array.isArray(entries)) continue;
    for (const item of entries) {
      if (!item || !item.id || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      islands.push({ ...item });
    }
  }

  if (islands.length === 0) {
    for (const slug of DEFAULT_STARTER_HABIT_SLUGS) {
      for (const item of STARTER_HABIT_ISLAND_CATALOG[slug] || []) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          islands.push({ ...item });
        }
      }
    }
  }

  return islands;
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
