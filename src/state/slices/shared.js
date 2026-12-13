import { PETS_DATABASE, getPetById, getPetArchetype, getPetBondBonus, SANCTUARY_TREATS, makePetSvg, getPetLevelData, calculatePetStatBonus, getDailyRotatingPetCoach, getWorkoutById } from '../../data/petsData.js';
import { PROFILE_THEMES } from '../../data/profileThemesData.js';
import { ROUTINES, HABIT_ISLANDS } from '../../constants/routines.js';
import {
  ROOM_THEMES,
  DEFAULT_HQ_THEME_ID,
  FURNITURE_SLOTS,
  FURNITURE_ITEMS,
  createDefaultHeroHQ,
  getHQTheme,
  getFurnitureItem,
  getTrophiesForDisplay
} from '../../data/heroHQData.js';
import { DIGITAL_REWARDS_CATALOG } from '../../data/digitalRewardsCatalog.js';
import {
  DEFAULT_REAL_LIFE_REWARDS,
  hydrateRealLifeRewards,
  slimCatalogsForPersistence
} from '../catalogSerialization.js';
import { DEFAULT_COMPANION_PHRASES } from '../../data/companionPhrasesData.js';
import { defaultMealPlan, normalizeMealPlan, mergeMealPlans, upsertMealEntry, removeMealEntry, updateMealSettings } from '../../../shared/mealPlan.js';

export const KID_AVATARS = [
  { id: 'avatar_dragon', label: 'Dragon Explorer', url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAZfP7_Cwlp4sz41asI8ymuapAKvjmqHtvI4zcMAF_XwUmibj8IheGrS5cA5QD5gmXgVxEkZM9FlWJPRZnct3x6-9SQB7zJKqkEDjJ3m95tAy3zRqS-PbmcQ4kv_9pmIfm2Py4mh3Fw083hkDookz1w4_r50SBA1jc9igDaAPFLYBFgSP2aQBz7Q4jVE-DwhMOyUEHlxDkQk6Gwc2EAFCSKs1c0QuhUOi3tkrk5MXRARKqZcYVzyJe6gA' },
  { id: 'avatar_cyber', label: 'Cyber Scout', url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuARR2klW8usL-qhZiz0_G-YpTDfniXDjgHoCQ_TULj1qzslQkdWxX4Wq2evyu74EP6D3_HZhuWK7Ur01vaB-ih5z8SIKSqawthIwUeiiFFVbRjUfS_ESM6_-NzIkcPl9lgdpDNEqBDaoiMnhRiHE2oY84NKDgpdDwGB-ns1Pl0rX6OlqQa93LVIUhJuD5us2LFiF8zPaPCw3LYoZuCs5m2Eie-8vAsBx3XfthE2qlYBO4kcHUFrN_gtiA' },
  { id: 'avatar_superpup', label: 'Super Pup', url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuBt3DBwfpcbbvoWYvwpXt_crRM01oD2FlSmnTjRotHTDi6sCpEpo0HGRngqdUbBC_cgHu1T3JOXkMdw4-qLzPcPEslBONYLu1qXkoOJ6btgq7pAJfCm1FvcueHfEMAmidhqBIchTbwNZKOjkPMEDo6oKzVt1PgftBS6r7sVVYel_-bHhlmi-n4oZI1RzBckf3DMsFIgVmoLzSNj29eK9AS8dChk10e_WQuIwzYNt21e4MKdKn02dg4RWg' },
  { id: 'avatar_space', label: 'Knight Adventurer', url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAUTWERGwaJXM82ZeJ0adcNsuOm_cR4z5CXAleJ2oKcekqKsuaZZD315RkB188DDt6fevx8guS2V20knvs93SzLKjox7deSVry-v8kiyTM-H0Kg5vmB8inoBoKz2SqYnVzUKVk9uulAHGfsUmnIs4VI7GkWcmmfE2gvPnoehqZqjhxHZuHz9Tqs_Omja5bwoX9aPmW8Xf63V9KIQsux3ucTJHZBdI2U8eRyOy7bO0XQMqe2BNGXc3SoWg' },
  { id: 'avatar_ninja', label: 'Shadow Ninja Scout', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f977.png' },
  { id: 'avatar_wizard', label: 'Mystic Spell Sage', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f9d9.png' },
  { id: 'avatar_robot', label: 'Turbo Robot Guardian', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f916.png' },
  { id: 'avatar_lion', label: 'Brave Lion Champion', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f981.png' },
  { id: 'avatar_falcon', label: 'Soaring Falcon Ranger', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f985.png' }
];

export const STORAGE_KEY = 'little_heroes_adventure_master_v10';
export const VIEW_STATE_STORAGE_KEY = 'little_heroes_view_state_v1';

export const ALL_24_PET_IDS = Array.from({ length: 24 }, (_, i) => String(i + 1));
export const DEFAULT_PET_LEVEL_MAP = Object.fromEntries(ALL_24_PET_IDS.map((id) => [id, 1]));
export const DEFAULT_PET_XP_MAP = Object.fromEntries(ALL_24_PET_IDS.map((id) => [id, 0]));
export const PET_PRICE_COINS = 150;

// Hero fields that more than one device can change (a kid earning/spending on
// their own device, a parent approving on another). Each carries its own
// change timestamp in hero.fieldStamps, set only when THIS device actually
// changes the value, so a cross-device merge keeps the most recent real
// change instead of whichever device happened to save last.
export const HERO_STAMPED_FIELDS = [
  'points', 'coins', 'tokens', 'xp', 'sparks', 'evolutionSparks', 'level', 'xpNext', 'screenTimeMinutes', 'activePetId',
  // Screen Time Bank rules a parent edits on one device and usage a kid's device records.
  'screenTimeUsedToday', 'screenTimeUsageDate', 'dailyMaxScreenTime', 'bedtimeCurfew',
  'screenTimeRate', 'isScreenTimePaused', 'screenTimeLockMessage',
  // Rex chat turns the kid used today (Daily Chat Turn Limit).
  'companionTurnsToday', 'companionTurnsDate'
];

// parentSettings keys are stamped the same way (parentSettings.fieldStamps), so
// a device re-saving an old copy can't undo a parent's change (e.g. a new PIN).
// storySafetyLog is history and is unioned instead; fieldStamps is the stamp map.
export const PARENT_SETTINGS_UNSTAMPED = new Set(['storySafetyLog', 'fieldStamps']);

export const PARENT_PIN_PATTERN = /^\d{4,8}$/;
// "Unlimited" Rex chat turns per day. Stored as this number (older devices
// read it the same way), so keep it rather than switching to null.
export const UNLIMITED_COMPANION_TURNS = 999;
// Companion phrases live in the household doc (1 MiB limit), so keep the list bounded.
export const MAX_COMPANION_PHRASES = 100;
export const MAX_COMPANION_PHRASE_LENGTH = 220;
// The Parent Panel locks after this long without a tap or key press.
export const PARENT_IDLE_LOCK_MS = 10 * 60 * 1000;
// Lock a little before the server's parent session ends, so a save never fails on it.
export const PARENT_SESSION_EXPIRY_MARGIN_MS = 30 * 1000;

export const DEFAULT_SCREEN_TIME_LOCK_MESSAGE = 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
export const SCREEN_TIME_RATES = [1, 2, 3, 5];
export const SCREEN_TIME_MAX_CAP = 240;

export const HERO_MIRROR_NON_ENUMERABLE_KEYS = [
  'cleanseAlbum',
  'brushStreakData',
  'weeklyChallenges',
  'unlockedTrophyIds',
  'featuredTrophyIds',
  'lastBossId',
  'bossRotationQueue',
  'brushStreak',
  'hasCompletedOnboarding'
];

export function getLocalCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getPreviousCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  return getLocalCalendarDateKey(prev);
}

// Union of two resolved-approval lists by id (newest timestamp wins), capped
// to the most recent entries so the synced household doc can't grow forever.
export const RESOLVED_APPROVALS_CAP = 300;
export function mergeResolvedApprovals(a = [], b = []) {
  const byId = new Map();
  [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].forEach((e) => {
    if (!e || !e.id) return;
    const at = Number(e.at) || 0;
    if (!byId.has(e.id) || byId.get(e.id).at < at) byId.set(e.id, { id: e.id, at });
  });
  return Array.from(byId.values()).sort((x, y) => y.at - x.at).slice(0, RESOLVED_APPROVALS_CAP);
}

export const defaultState = {
  isAuthenticated: false,
  isAuthReady: false,
  isHouseholdConfigured: false,
  householdSetupStep: 'auth', // 'auth' | 'choice' | 'create' | 'join' | 'ready'
  isDeviceRevoked: false,
  revokedDeviceIds: [],
  activeView: 'dashboard', // dashboard, quest_map, pet_pen, pet_roster, pet_detail, pet_bath, shop, ar_battle, evolution, dance_party, profile, parent_portal, adventures_map, adventure_game
  previousView: 'dashboard',
  selectedPetDetailId: 1,
  selectedAdventureGameId: null,
  parentCustomWeapons: [],
  parentCustomGear: [],
  parentCustomFurniture: [],
  parentCustomToys: [],
  parentCustomFood: [],
  parentCustomBosses: [],
  selectedBossId: 'sugar_bandit',
  pendingGiftCrates: [],
  pendingBounties: [],
  activeUnboxingCrateId: null,

  // Hero Crafting Forge & 3D Tinkering Lab
  heroForge: {
    selectedCategory: 'wings',
    selectedBlueprintId: 'bp_cyber_jetpack',
    customDyes: {
      primary: '#2ecc71',
      accent: '#f39c12',
      glow: '#00d2d3'
    },
    forgeMode: 'forge', // 'forge' | 'testing'
    activeForgedModal: null,
    craftedHistory: []
  },

  // 3D Hygiene Boss Blaster Colosseum
  bossColosseum: {
    activeBossId: 'sugar_bandit',
    currentHp: 100,
    maxHp: 100,
    shieldHp: 6,
    maxShieldHp: 6,
    isShieldActive: false,
    shieldMilestonesTriggered: { 90: false, 30: false },
    ammoTank: 100,
    choreSupernovaCharge: 100,
    isDeflecting: false,
    comboCount: 0,
    enamelCleanPercent: 0,
    isVictoryModalOpen: false,
    victoryReward: null,
    hasAwardedVictory: false,
    bossesDefeated: [],
    showPipCam: true
  },

  // 3D Living Pet Sanctuary & Playpark Overhaul
  petSanctuary: {
    hunger: 60,
    hygiene: 70,
    joy: 75,
    energy: 65,
    activeDrawer: null, // null | 'feed' | 'bath' | 'wardrobe' | 'evolution' | 'roster' | 'egg'
    petBondMap: {
      '1': { level: 3, xp: 180, pearlyGleamUntil: 0 },
      '2': { level: 4, xp: 240, pearlyGleamUntil: 0 },
      'rex': { level: 4, xp: 240, pearlyGleamUntil: 0 },
      'sparky': { level: 3, xp: 180, pearlyGleamUntil: 0 }
    },
    petNeedsMap: {
      '1': { hunger: 85, hygiene: 80, joy: 90, energy: 90 },
      '2': { hunger: 90, hygiene: 85, joy: 95, energy: 90 },
      'rex': { hunger: 90, hygiene: 85, joy: 95, energy: 90 },
      'sparky': { hunger: 85, hygiene: 80, joy: 90, energy: 90 }
    },
    unhatchedEggs: [],
    hatchingEggModal: null,
    activeBathLather: 0,
    activePicnicSnack: null
  },

  // Household Link Architecture & Parent User Administration
  household: {
    syncCode: '',
    name: '',
    linkedDevices: 1,
    lastSync: 'Not connected',
    parents: [],
    parentUids: [],
    parentEmails: [],
    onboardingStage: 'first_quest' // 'first_quest' | 'completed'
  },

  // Active Hero Profile (Starts with 0 pets, prompts starter choice at Stage 1)
  selectedHero: {
    id: 'hero_1',
    name: 'Little Hero',
    title: 'Brave Adventurer',
    avatar: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAZfP7_Cwlp4sz41asI8ymuapAKvjmqHtvI4zcMAF_XwUmibj8IheGrS5cA5QD5gmXgVxEkZM9FlWJPRZnct3x6-9SQB7zJKqkEDjJ3m95tAy3zRqS-PbmcQ4kv_9pmIfm2Py4mh3Fw083hkDookz1w4_r50SBA1jc9igDaAPFLYBFgSP2aQBz7Q4jVE-DwhMOyUEHlxDkQk6Gwc2EAFCSKs1c0QuhUOi3tkrk5MXRARKqZcYVzyJe6gA',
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
    activePetId: null,
    unlockedPetIds: [],
    hasChosenStarterPet: false,
    hasCompletedOnboarding: false,
    habitatSlots: 24,
    petLevelMap: { ...DEFAULT_PET_LEVEL_MAP },
    petXpMap: { ...DEFAULT_PET_XP_MAP },
    gameDifficulty: 'medium', // 'easy' (Toddler 3-4), 'medium' (Kids 5-6), 'hard' (Kids 7-9)
    readingLevel: 'early', // 'pre_reader' | 'early' | 'independent'
    interests: [],
    focusHabits: [],
    equippedProfileTheme: 'theme_dragon_emerald',
    unlockedThemes: ['theme_dragon_emerald'],
    equippedWeapon: 'laser_toothbrush',
    equippedPetGear: 'cowl_hero',
    equippedPetGearMap: {},
    customGearDyesMap: {},
    inventory: ['laser_toothbrush', 'cowl_hero'],
    consumables: {
      'flame_kibble_bowl': { servingsRemaining: 3, totalPurchased: 3, title: 'Crunchy Flame Kibble', usageType: 'multi_use' }
    },
    savedHeroCards: [],
    screenTimeMinutes: 45,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: '',
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '20:00',
    screenTimeRate: 2, // 2 minutes per point
    isScreenTimePaused: false,
    screenTimeLockMessage: 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙',
    arcadeHighScores: {},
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
  },

  heroes: [
    {
      id: 'hero_1',
      name: 'Little Hero',
      role: 'Brave Adventurer',
      avatar: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAZfP7_Cwlp4sz41asI8ymuapAKvjmqHtvI4zcMAF_XwUmibj8IheGrS5cA5QD5gmXgVxEkZM9FlWJPRZnct3x6-9SQB7zJKqkEDjJ3m95tAy3zRqS-PbmcQ4kv_9pmIfm2Py4mh3Fw083hkDookz1w4_r50SBA1jc9igDaAPFLYBFgSP2aQBz7Q4jVE-DwhMOyUEHlxDkQk6Gwc2EAFCSKs1c0QuhUOi3tkrk5MXRARKqZcYVzyJe6gA',
      level: 1,
      points: 0,
      coins: 0,
      tokens: 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      activePetId: null,
      unlockedPetIds: [],
      hasChosenStarterPet: false,
      hasCompletedOnboarding: false,
      habitatSlots: 24,
      petLevelMap: { ...DEFAULT_PET_LEVEL_MAP },
      petXpMap: { ...DEFAULT_PET_XP_MAP },
      streak: 1,
      stars: 0,
      practicedLetters: [],
      completionRate: 100,
      gameDifficulty: 'medium',
      readingLevel: 'early',
      interests: [],
      focusHabits: [],
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      equippedWeapon: 'laser_toothbrush',
      equippedPetGear: 'cowl_hero',
      equippedPetGearMap: {},
      customGearDyesMap: {},
      inventory: ['laser_toothbrush', 'cowl_hero'],
      consumables: {
        'flame_kibble_bowl': { servingsRemaining: 3, totalPurchased: 3, title: 'Crunchy Flame Kibble', usageType: 'multi_use' }
      },
      savedHeroCards: [],
      screenTimeMinutes: 45,
      screenTimeUsedToday: 0,
      screenTimeUsageDate: '',
      dailyMaxScreenTime: 60,
      bedtimeCurfew: '20:00',
      screenTimeRate: 2,
      isScreenTimePaused: false,
      screenTimeLockMessage: 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙',
      arcadeHighScores: {},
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
    }
  ],

  // Kids Profile Themes Catalog
  profileThemes: PROFILE_THEMES.map((t) => ({ ...t })),

  // Habit Islands (Preset Daily Positive Behaviors)
  habitIslands: HABIT_ISLANDS,

  // Task Forest (Scheduled Chores & Routines with Time Windows)
  taskForest: ROUTINES,

  // AI Spark Autonomous Micro-Quests (Dynamic Gemini 2.5 Flash Subagent Quests)
  aiQuests: [],
  heroAiQuestsMap: {},

  // 24 Pets Universe & Active Pet State
  pets: PETS_DATABASE,
  // Parent Studio pets (isCustom). state.pets is always PETS_DATABASE + these.
  customPets: [],
  petLevelMap: { ...DEFAULT_PET_LEVEL_MAP },
  petXpMap: { ...DEFAULT_PET_XP_MAP },
  petSelectionModal: { isOpen: false, type: 'starter' },
  petStatsMap: {
    1: { hunger: 75, hygiene: 90, energy: 65, joy: 85 }
  },

  // Recently Unlocked Badges & Trophies
  recentlyUnlocked: [
    {
      id: 'rocket_badge',
      title: 'Hero Rocket Badge',
      name: 'Hero Rocket Badge',
      type: 'Sticker',
      category: 'Stickers',
      image: '/assets/rewards/rocket_badge.svg',
      assetUrl: '/assets/rewards/rocket_badge.svg'
    },
    {
      id: 'wizard_hat',
      title: 'Enchanted Wizard Hat',
      name: 'Enchanted Wizard Hat',
      type: 'Accessory',
      category: 'Accessories',
      image: '/assets/rewards/wizard_hat.svg',
      assetUrl: '/assets/rewards/wizard_hat.svg'
    },
    {
      id: 'gem_trove',
      title: 'Crystal Gem Trove',
      name: 'Crystal Gem Trove',
      type: 'Loot',
      category: 'Loot',
      image: '/assets/rewards/gem_trove.svg',
      assetUrl: '/assets/rewards/gem_trove.svg'
    },
    {
      id: 'star_trophy',
      title: 'Awesome Job Star',
      name: 'Awesome Job Star',
      type: 'Trophy',
      category: 'Trophies',
      image: '/assets/rewards/star_trophy.svg',
      assetUrl: '/assets/rewards/star_trophy.svg'
    }
  ],

  // Real-Life Rewards (Cost Points ⭐ - Require Parent Approval)
  realLifeRewards: DEFAULT_REAL_LIFE_REWARDS.map((r) => ({ ...r })),

  // Digital Goods Catalog (Cost Habit Tokens 🪙 - Auto-Issued & Instant Unlock)
  digitalGear: DIGITAL_REWARDS_CATALOG.map((g) => ({ ...g })),

  // Pet Economy: no gear is free -- everything here starts empty and is
  // only populated once a kid actually purchases an item.
  inventory: [],
  equippedPetGear: null,
  equippedPetGearSlots: {},
  equippedPetGearMap: {},
  customGearDyesMap: {},
  savedHeroCards: [],
  activeRunwayModal: {
    isOpen: false,
    petId: null,
    currentPose: 'idle'
  },
  petStreakShield: {
    available: true,
    usedThisWeek: false,
    lastProtectedDate: null
  },
  petLockerModal: {
    isOpen: false,
    petId: null
  },
  gameMasteryMap: {},
  movementSessionHistory: [],
  dentalBadges: ['enamel_guardian'],
  dentalBattleHistory: [],
  lastBrushedMorning: null,
  lastBrushedEvening: null,
    // Hero HQ & Superhero Hideout Studio
  heroHQ: createDefaultHeroHQ(),
  activeExpeditions: [],
  expeditionHistory: [],
  unlockedArtifacts: [],
  expeditionModal: { isOpen: false, selectedPetId: null, selectedBiomeId: 'fern_woods', selectedDuration: 15, snackPacked: false, activeTab: 'dispatch' },

  // Parent Admin Portal: Action Approvals Queue
  pendingApprovals: [],
  // {id, at} for every approval request already approved/rejected on any
  // device. Synced so no device re-adds a request it only has a stale copy of.
  resolvedApprovals: [],

  // Dedicated Timestamped Routine & Task Completion Audit Trail
  taskCompletionLogs: [],

  // Parent Admin Portal: Ledger Logs History
  taskLedgerLogs: [],

  // Parent Settings & Difficulty Sliders
  parentSettings: {
    pin: '1234',
    pinConfigured: false,
    pinLockEnabled: true,
    biometricsEnabled: true,
    arBattleDuration: 120,
    toothbrushBattlePoints: 15,
    toothbrushBattleTokens: 30,
    motionSensitivity: 'medium',
    // Rex's voice persona (see src/data/rexVoicePersonas.js). Household-wide.
    rexVoice: 'Puck',
    // Story controls (household): topics to avoid, research on/off, the parent's own story ideas.
    storyControls: { avoidTopics: [], researchEnabled: true, parentIdeas: [] },
    // What the story filters did (reason codes only, newest first, capped).
    storySafetyLog: [],
    companionPhrases: DEFAULT_COMPANION_PHRASES.map(p => ({ ...p })),
    // { [settingKey]: ms epoch of this household's last real change } -- see PARENT_SETTINGS_UNSTAMPED.
    fieldStamps: {}
  },

  // Reward celebration modal
  rewardModal: null,

  // Mystery Surprise Unboxing (Glowing Egg / Treasure Chest)
  mysterySurprise: null,

  // Parent-scheduled Floss & Mouthwash Reminders, keyed by kid id:
  // { [kidId]: { flossDate, flossAckDate, mouthwashDate, mouthwashAckDate } }
  // A reminder is "on" for a kid when its *Date field matches today's date
  // string; it auto-clears the next day instead of nagging forever. The
  // *AckDate field records the day the kid last dismissed that reminder, so
  // once shown before a kid's first battle (floss) or after their first
  // victory (mouthwash) that same day, it won't pop up again on a retry.
  hygieneReminders: {},

  // Family meal planner (shared/mealPlan.js): settings + planned meals, layered over the school
  // breakfast/lunch menu. Synced in stateSnapshot.mealPlan with a per-entry newest-wins merge
  // (see mergeMealPlans in hydrateFromCloud); other apps write it through /api/meals/v1.
  mealPlan: defaultMealPlan(),

  // Transient single-device prompt currently on screen for the active kid:
  // { type: 'floss' | 'mouthwash', kidId, payload }. Never synced to the
  // cloud/other devices (see localOnlyKeys in mergeCloudState).
  activeHygieneReminder: null,

  // Live Interactive Rex the Dino (Gemini Live & Interactions API)
  liveRex: {
    isOpen: false,
    isConnected: false,
    isListening: false,
    isSpeaking: false,
    status: 'idle',
    statusMessage: '',
    voiceMode: 'free',
    walkieState: 'idle',
    lastUserTranscript: '',
    lastRexTranscript: '',
    voiceName: 'Puck',
    autoListenInQuests: true
  },

  // 3D World Adventure Map & Waypoint Quests State
  worldAdventureMap: {
    activeTab: 'path', // 'path' (Today's Path) or 'island' (3D Adventure Island)
    discoveredSecrets: [],
    parentHiddenChests: [
      {
        id: 'chest_streak_starter',
        title: 'Parent Secret Stash: 3-Day Streak Vault',
        description: 'Keep your 3-day habit streak going to crack open this golden crate!',
        rewardCoins: 100,
        rewardSparks: 50,
        requiredStreak: 3,
        unlocked: false,
        biomeId: 'whispering_meadows',
        coordinates: { x: -8, y: 1.8, z: -14 },
        createdAt: Date.now()
      }
    ],
    customLandmarks: [],
    islandTimeOverride: null, // null (real-time) or 'morning' | 'day' | 'sunset' | 'bedtime'
    bedtimeLullabyActive: false,
    selectedWaypointId: null,
    toyBoxInteractions: {
      applesHarvested: 0,
      waterfallSplashes: 0,
      chimesPlayed: 0
    }
  },

  // Bedtime AI Storybook Adventure & Bookshelf Library
  bedtimeStoryLibrary: [],
  activeBedtimeStory: null,
  bedtimeSanctuaryState: {
    currentStep: 1,
    pajamasCompletedDate: null,
    selectedMoralId: 'brave_dark',
    customBedtimeWish: '',
    narrationMode: 'rex',
    autoReadMode: true,
    // Parent-selected companion voice for bedtime narration, overriding
    // whichever pet the child currently has active. null = match active
    // companion (default, matches pre-existing behavior).
    bedtimeVoicePetId: null
  },

  // Deleted kid profiles tracked to prevent resurrection across concurrent devices
  deletedHeroIds: [],

  // Deleted custom items tracked to prevent resurrection across concurrent devices
  deletedCustomItemIds: [],

  // Active connected devices in household
  devices: {}
};
