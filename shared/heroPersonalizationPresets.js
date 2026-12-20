import {
  ALLOWED_FOCUS_HABIT_SLUGS,
  FOCUS_HABIT_SLUG_RE,
  sanitizeFocusHabits
} from './heroPersonalization.js';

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
  { id: 'brushing_teeth', label: 'Brushing Teeth', emoji: '🪥', icon: 'dentistry' },
  { id: 'reading_homework', label: 'Reading Time', emoji: '📚', icon: 'menu_book' },
  { id: 'bedtime_rest', label: 'Bedtime Wind-Down', emoji: '😴', icon: 'bedtime' },
  { id: 'cleaning_toys', label: 'Cleaning Toys', emoji: '🧸', icon: 'toys' },
  { id: 'healthy_meals', label: 'Healthy Veggies', emoji: '🥦', icon: 'nutrition' },
  { id: 'drinking_water', label: 'Drinking Water', emoji: '💧', icon: 'water_drop' }
];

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

export const DEFAULT_STARTER_FOCUS_HABITS = ['brushing_teeth', 'reading_homework', 'bedtime_rest'];

export const HERO_LEARNING_TIERS = [
  {
    id: 'easy',
    label: 'Easy (Toddler 3-4)',
    description: 'Rex Spoken Voice Guide & Letter Sounds',
    icon: 'record_voice_over',
    accent: 'secondary',
    readingLevel: 'pre_reader'
  },
  {
    id: 'medium',
    label: 'Medium (5-6)',
    description: 'Balanced daily quests and phonics practice',
    icon: 'auto_stories',
    accent: 'tertiary',
    readingLevel: 'early'
  },
  {
    id: 'hard',
    label: 'Hard (7-9)',
    description: 'Independent reading and advanced math',
    icon: 'rocket_launch',
    accent: 'primary',
    readingLevel: 'independent'
  }
];

export const STARTER_INTEREST_SUGGESTIONS = [
  { label: 'Space', icon: 'public' },
  { label: 'Robots', icon: 'smart_toy' },
  { label: 'Dinosaurs', icon: 'pets' },
  { label: 'Soccer', icon: 'sports' },
  { label: 'Ocean Animals', icon: 'waves' }
];

const STARTER_HABIT_ISLAND_TEMPLATES = {
  brushing_teeth: [
    {
      id: 'brush_teeth_am',
      title: 'Morning Toothbrush Quest',
      zone: 'Habit Islands',
      subtitle: '2 min brush to banish morning sugar bugs',
      desc: '2 min brush to banish morning sugar bugs',
      icon: 'clean_hands',
      coins: 15,
      points: 1,
      xp: 25,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      isAR: true,
      type: 'hygiene',
      category: 'hygiene',
      targetPerDay: 1,
      timeWindow: 'morning'
    },
    {
      id: 'brush_teeth_pm',
      title: 'Nighttime Toothbrush Quest',
      zone: 'Habit Islands',
      subtitle: 'Defeat the Plaque Monster before bed',
      desc: 'Defeat the Plaque Monster before bed',
      icon: 'bedtime',
      coins: 15,
      points: 1,
      xp: 25,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      isAR: true,
      type: 'hygiene',
      category: 'hygiene',
      targetPerDay: 1,
      timeWindow: 'evening'
    }
  ],
  cleaning_toys: [
    {
      id: 'clean_toys',
      title: 'Tidy Toys & Hero Base',
      zone: 'Habit Islands',
      subtitle: 'Put toys in bins and make bed neat',
      desc: 'Put toys in bins and make bed neat',
      icon: 'toys',
      coins: 20,
      points: 2,
      xp: 30,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      type: 'responsibility',
      category: 'chores',
      targetPerDay: 1,
      timeWindow: 'anytime'
    }
  ],
  healthy_meals: [
    {
      id: 'healthy_veggies',
      title: 'Power-Up Veggies Quest',
      zone: 'Habit Islands',
      subtitle: 'Fuel your hero body with colorful veggies',
      desc: 'Fuel your hero body with colorful veggies',
      icon: 'nutrition',
      coins: 15,
      points: 1,
      xp: 20,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      type: 'health',
      category: 'health',
      targetPerDay: 1,
      timeWindow: 'anytime'
    }
  ],
  drinking_water: [
    {
      id: 'drink_water',
      title: 'Hero Hydration Power-Up',
      zone: 'Habit Islands',
      subtitle: 'Drink a glass of water to recharge energy',
      desc: 'Drink a glass of water to recharge energy',
      icon: 'water_drop',
      coins: 10,
      points: 1,
      xp: 15,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      type: 'health',
      category: 'health',
      targetPerDay: 3,
      timeWindow: 'anytime'
    }
  ],
  reading_homework: [
    {
      id: 'reading_time',
      title: 'Hero Story & Reading Quest',
      zone: 'Habit Islands',
      subtitle: '15-min reading adventure with Rex',
      desc: '15-min reading adventure with Rex',
      icon: 'menu_book',
      coins: 20,
      points: 2,
      xp: 30,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      type: 'learning',
      category: 'learning',
      targetPerDay: 1,
      timeWindow: 'afternoon'
    }
  ],
  bedtime_rest: [
    {
      id: 'bedtime_wind_down',
      title: 'Starlight Bedtime Wind-Down',
      zone: 'Habit Islands',
      subtitle: 'Calm breathing, cozy story & lights out',
      desc: 'Calm breathing, cozy story & lights out',
      icon: 'bedtime',
      coins: 15,
      points: 1,
      xp: 20,
      sparks: 15,
      completed: false,
      pointsApproved: false,
      type: 'hygiene',
      category: 'hygiene',
      targetPerDay: 1,
      timeWindow: 'evening'
    }
  ]
};

/**
 * Builds starter habitIslands tailored to the selected focusHabits slugs.
 * Falls back to core dentist/parent-approved habits if focusHabits is empty.
 */
export function buildStarterHabitIslands(focusHabits) {
  const sanitized = sanitizeFocusHabits(focusHabits);
  const slugs = sanitized.length > 0
    ? sanitized
    : ['brushing_teeth', 'cleaning_toys', 'drinking_water'];

  const seenIds = new Set();
  const islands = [];
  for (const slug of slugs) {
    const templates = STARTER_HABIT_ISLAND_TEMPLATES[slug];
    if (!templates) continue;
    for (const tpl of templates) {
      if (seenIds.has(tpl.id)) continue;
      seenIds.add(tpl.id);
      islands.push({ ...tpl });
    }
  }

  if (islands.length === 0) {
    return buildStarterHabitIslands(['brushing_teeth', 'cleaning_toys', 'drinking_water']);
  }
  return islands;
}
