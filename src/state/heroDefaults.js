/**
 * src/state/heroDefaults.js
 *
 * Canonical factory for default hero profile objects.
 * Intentionally kept lightweight with zero imports from store.js or heavy catalogs
 * so deferred workflows (such as src/state/workflows/cloudHydration.js) preserve
 * their lazy-loading boundary.
 */

export const DEFAULT_HERO_AVATAR = 'assets/avatars/dragon-explorer.svg';
export const DEFAULT_HERO_ROLE = 'Brave Adventurer';
export const DEFAULT_HERO_SCREEN_TIME_LOCK_MESSAGE =
  'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';

/**
 * Create a new canonical default hero object with fresh nested collections on every call.
 *
 * @param {Record<string, any>} [overrides={}] Per-site field overrides. Keys with `undefined`
 *   values are ignored so callers can safely pass optional parameters without clobbering defaults.
 * @returns {Record<string, any>}
 */
export function createDefaultHero(overrides = {}) {
  const safeOverrides = overrides && typeof overrides === 'object' ? overrides : {};
  const definedOverrides = {};
  for (const [key, value] of Object.entries(safeOverrides)) {
    if (value !== undefined) {
      definedOverrides[key] = value;
    }
  }

  const rawRole = typeof definedOverrides.role === 'string' ? definedOverrides.role.trim() : '';
  const rawTitle = typeof definedOverrides.title === 'string' ? definedOverrides.title.trim() : '';
  const resolvedRole = rawRole || rawTitle || DEFAULT_HERO_ROLE;
  const resolvedTitle = rawTitle || resolvedRole;

  const baseHero = {
    id: 'hero_1',
    name: 'Little Hero',
    role: resolvedRole,
    title: resolvedTitle,
    avatar: DEFAULT_HERO_AVATAR,
    color: '#2ecc71',
    level: 1,
    xp: 0,
    xpNext: 100,
    points: 0, // ⭐ Points (Parent-approved, spent on Real-Life Rewards)
    coins: 0,  // 🪙 Tokens (Auto-issued, spent on digital items)
    tokens: 0,
    sparks: 0,
    evolutionSparks: 0,
    petSparkMap: {},
    streak: 1,
    stars: 0,
    practicedLetters: [],
    completionRate: 100,
    activePetId: null,
    unlockedPetIds: [],
    hasChosenStarterPet: false,
    hasCompletedOnboarding: false,
    onboardingStage: 'first_quest',
    onboardingProfileConfigured: false,
    onboardingTierConfigured: false,
    habitatSlots: 1,
    gameDifficulty: 'medium', // 'easy' (Toddler 3-4), 'medium' (Kids 5-6), 'hard' (Kids 7-9)
    readingLevel: 'early', // 'pre_reader' | 'early' | 'independent'
    storyProfile: {
      ageBand: '5-6',
      tone: 'calm',
      pronouns: 'they',
      petPronouns: 'they'
    },
    storyAgeBandOverride: false,
    pictureBookLibrary: {
      savedSlugs: [],
      recentlyOpened: []
    },
    interests: [],
    focusHabits: [],
    equippedProfileTheme: 'theme_dragon_emerald',
    unlockedThemes: ['theme_dragon_emerald'],
    equippedGear: {},
    equippedWeapon: 'laser_toothbrush',
    equippedPetGear: 'cowl_hero',
    equippedPetGearMap: {},
    customGearDyesMap: {},
    inventory: ['laser_toothbrush', 'cowl_hero'],
    consumables: {
      flame_kibble_bowl: {
        servingsRemaining: 3,
        totalPurchased: 3,
        title: 'Crunchy Flame Kibble',
        usageType: 'multi_use'
      }
    },
    savedHeroCards: [],
    screenTimeMinutes: 45,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: '',
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '20:00',
    screenTimeRate: 2, // 2 minutes per point
    isScreenTimePaused: false,
    screenTimeLockMessage: DEFAULT_HERO_SCREEN_TIME_LOCK_MESSAGE,
    companionTurnsToday: 0,
    companionTurnsDate: '',
    arcadeHighScores: {},
    arcadeSessionHistory: [],
    arcadeCoinsEarnedToday: 0,
    arcadeCoinsLastDate: '',
    dentalBadges: ['enamel_guardian'],
    dentalBattleHistory: [],
    cleanseAlbum: {},
    brushStreakData: { count: 0, lastDate: null, morningDate: null, eveningDate: null },
    weeklyChallenges: {},
    unlockedTrophyIds: ['rookie_hero_crest'],
    featuredTrophyIds: ['rookie_hero_crest'],
    colosseumBossesDefeated: [],
    lastBossId: null,
    bossRotationQueue: [],
    lastBrushedMorning: null,
    lastBrushedEvening: null,
    brushStreak: 0,
    dentalHabits: { morningBrushDate: null, bedtimeBrushDate: null },
    hazardRotationQueue: [],
    lastHazardId: null,
    flawlessZonesBest: 0
  };

  return {
    ...baseHero,
    ...definedOverrides,
    role: resolvedRole,
    title: resolvedTitle,
    avatar: definedOverrides.avatar || DEFAULT_HERO_AVATAR
  };
}
