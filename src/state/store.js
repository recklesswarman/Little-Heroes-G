import { Sound } from '../audio/soundFacade.js';
import { trackEventLazy, trackViewPageViewLazy, syncOnboardingRouteLazy } from '../services/analyticsLazy.js';
import { HABIT_COINS, COINS } from '../utils/userCopy.js';
import {
  resolveRouteEntry,
  resolveCanonicalView,
  formatDocumentTitle,
  buildRouteUrl
} from '../routing/routeManifest.js';
import { safeConfetti } from '../utils/safeConfetti.js';
import { getScrollBehavior } from '../utils/reducedMotion.js';
const confetti = safeConfetti;
import {
  walletFacade as walletService,
  isLegacyLedger,
  ledgerClientFacade as ledgerClient,
  attachLedgerBridge
} from '../services/ledgerFacade.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { activityTxnId, getTaskAliasGroup } from '../../shared/ledger/ids.js';
import { mergeCustomPets, buildPetList, findCustomPet, resolvePet, isKnownPetId } from './customPets.js';
import {
  registerCustomPetsProvider,
  sanitizeCustomVoiceLines,
  evaluateCustomPetHabitSynergy
} from './petProfileResolver.js';
import {
  sanitizeInterests,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  resolveEffectiveFocusHabits,
  resolveHeroPersonalization,
  FOCUS_HABIT_STARTER_QUEST_MAP,
  matchFocusHabit,
  difficultyToReadingLevel,
  readingLevelToDifficulty,
  readingLevelToAgeBand,
  ageBandToReadingLevel,
  readingLevelToBookLevel,
  ageBandToDifficulty
} from '../../shared/heroPersonalization.js';
import {
  getPetsDatabase,
  getPetByIdSafe as getPetById,
  getPetBondBonusSafe as getPetBondBonus,
  getSanctuaryTreats,
  makePetSvgFallback as makePetSvg,
  getPetLevelDataSafe as getPetLevelData,
  calculatePetStatBonusSafe as calculatePetStatBonus,
  getDailyRotatingPetCoachSafe as getDailyRotatingPetCoach,
  getWorkoutByIdSafe as getWorkoutById,
  getDigitalRewardsCatalog
} from './petFallbacks.js';
import { PROFILE_THEMES } from '../data/profileThemesData.js';
import { generate3DIcon } from '../utils/graphicsGenerator.js';
import { ROUTINES, HABIT_ISLANDS } from '../constants/routines.js';
import { getCurrentWeeklyChallenge } from '../data/weeklyChallengesData.js';
import { DEFAULT_HQ_THEME_ID, createDefaultHeroHQ } from '../data/heroHQDefaults.js';
import { speakCompanion } from '../services/voiceFacade.js';
import {
  isExistingActiveHousehold,
  usableHouseholdCode,
  isRetiredSharedHouseholdCode
} from '../utils/householdHeuristics.js';
import { generateId } from '../utils/idGenerator.js';
import { secureRandomHex } from '../utils/secureRandom.js';
import { dayKey } from '../../shared/familyInsights.js';

const HOUSEHOLD_DAY_FORMATTERS = new Map();
const HOUSEHOLD_DAY_FORMATTER_CACHE_LIMIT = 64;
let defaultHouseholdDayFormatter = null;

function getDefaultHouseholdDayFormatter() {
  if (!defaultHouseholdDayFormatter) {
    defaultHouseholdDayFormatter = new Intl.DateTimeFormat('en-CA');
  }
  return defaultHouseholdDayFormatter;
}

function getHouseholdDayFormatter(tz) {
  if (!tz || typeof tz !== 'string') {
    return getDefaultHouseholdDayFormatter();
  }
  const cached = HOUSEHOLD_DAY_FORMATTERS.get(tz);
  if (cached) return cached;
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  } catch {
    formatter = getDefaultHouseholdDayFormatter();
  }
  if (HOUSEHOLD_DAY_FORMATTERS.size >= HOUSEHOLD_DAY_FORMATTER_CACHE_LIMIT) {
    const oldestKey = HOUSEHOLD_DAY_FORMATTERS.keys().next().value;
    HOUSEHOLD_DAY_FORMATTERS.delete(oldestKey);
  }
  HOUSEHOLD_DAY_FORMATTERS.set(tz, formatter);
  return formatter;
}
import { BUNDLED_SCHOOL_CALENDAR } from '../../shared/schoolCalendar.js';
import {
  DEFAULT_REAL_LIFE_REWARDS,
  hydrateRealLifeRewards,
  slimCatalogsForPersistence
} from './catalogSerialization.js';
import { isStandInModel } from '../utils/itemModel.js';
import { safeSplineEmbedUrl } from '../utils/safeSplineUrl.js';
import { DEFAULT_COMPANION_PHRASES } from '../data/companionPhrasesData.js';
import { getRexVoicePersona } from '../data/rexVoicePersonas.js';
import { resolveSettingValue, validateSettingsPatch } from '../data/parentSettingsSchema.js';
import { getCatalog, ensureCatalog, onCatalogRegistered } from './storeCatalogs.js';

function recordJourneyCompletion(storeInstance, event) {
  const jc = getCatalog('journeyCoordinator');
  if (jc?.recordJourneyCompletion) return jc.recordJourneyCompletion(storeInstance, event);
  ensureCatalog('journeyCoordinator')
    .then((mod) => {
      if (mod?.recordJourneyCompletion) {
        mod.recordJourneyCompletion(storeInstance, event);
        storeInstance.saveState();
        storeInstance.notify();
      }
    })
    .catch((err) => {
      reportError(err, { service: 'store', op: 'recordJourneyCompletion' });
    });
  return null;
}

function isJourneyWaypointCompletedToday(storeInstance, waypointId, kidId, todayStr) {
  const jc = getCatalog('journeyCoordinator');
  return jc?.isJourneyWaypointCompletedToday
    ? jc.isJourneyWaypointCompletedToday(storeInstance, waypointId, kidId, todayStr)
    : false;
}
import {
  PICTURE_BOOK_SAVED_MAX,
  PICTURE_BOOK_RECENT_MAX,
  normalizePictureBookLibrary,
  normalizeRecentPictureBook,
  mergePictureBookLibrary
} from '../../shared/storyweaver/library.js';

function sanitizeGiftCrate(crate) {
  if (!crate || typeof crate !== 'object') return crate;
  if (!crate.item || typeof crate.item !== 'object' || crate.item.splineUrl === undefined) {
    return crate;
  }
  const validSplineUrl = safeSplineEmbedUrl(crate.item.splineUrl);
  if (validSplineUrl === crate.item.splineUrl) return crate;
  const sanitizedItem = { ...crate.item };
  if (validSplineUrl) {
    sanitizedItem.splineUrl = validSplineUrl;
  } else {
    delete sanitizedItem.splineUrl;
  }
  return { ...crate, item: sanitizedItem };
}

function sanitizePendingGiftCrates(crates) {
  if (!Array.isArray(crates)) return [];
  return crates.map(sanitizeGiftCrate);
}

export function hasHouseholdOnboardingProgress(targetState) {
  if (!targetState || typeof targetState !== 'object') return false;
  const heroesList = Array.isArray(targetState.heroes) ? targetState.heroes : [];
  const hasHeroProgress = [targetState.selectedHero, ...heroesList].some((h) => h && (
    Number(h.points) > 0 ||
    Number(h.coins) > 0 ||
    Number(h.tokens) > 0 ||
    Number(h.xp) > 0 ||
    Number(h.level) > 1
  ));
  if (hasHeroProgress) return true;
  return Boolean(
    (Array.isArray(targetState.taskCompletionLogs) && targetState.taskCompletionLogs.length > 0) ||
    (Array.isArray(targetState.taskLedgerLogs) && targetState.taskLedgerLogs.length > 0) ||
    (Array.isArray(targetState.pendingApprovals) && targetState.pendingApprovals.length > 0) ||
    (Array.isArray(targetState.dentalBattleHistory) && targetState.dentalBattleHistory.length > 0) ||
    (Array.isArray(targetState.habitIslands) && targetState.habitIslands.some((h) => h && h.completed)) ||
    (Array.isArray(targetState.taskForest) && targetState.taskForest.some((t) => t && t.completed))
  );
}

// Lazy catalog accessors (non-Dashboard catalogs load via view injection or Stage-2 preload)
const _getAdaptiveMastery = () => getCatalog('adaptiveMastery');
const _VALID_ADAPTIVE_TIERS = ['easy', 'medium', 'hard'];
const _TIER_RANK = Object.freeze({ easy: 0, medium: 1, hard: 2 });
const _VALID_ADAPTIVE_DOMAINS = ['math', 'reading', 'general'];
const _normalizeAdaptiveTier = (tier) => (_VALID_ADAPTIVE_TIERS.includes(tier) ? tier : null);
const _normalizeTimestamp = (val) => {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};
const _normalizeAdaptiveDomain = (domain) => {
  if (_VALID_ADAPTIVE_DOMAINS.includes(domain)) return domain;
  const fn = _getAdaptiveMastery()?.getDomainForGame;
  return fn ? fn(domain) : 'general';
};
const _fallbackNormalizeHeroProgress = (raw) => {
  const rawTiers = raw?.tiers && typeof raw.tiers === 'object' ? raw.tiers : {};
  const rawTierStamps = raw?.tierStamps && typeof raw.tierStamps === 'object' ? raw.tierStamps : {};
  return {
    autoAdaptive: raw?.autoAdaptive === undefined ? true : Boolean(raw.autoAdaptive),
    autoAdaptiveUpdatedAt: _normalizeTimestamp(raw?.autoAdaptiveUpdatedAt),
    tiers: {
      math: _normalizeAdaptiveTier(rawTiers.math),
      reading: _normalizeAdaptiveTier(rawTiers.reading),
      general: _normalizeAdaptiveTier(rawTiers.general)
    },
    tierStamps: {
      math: _normalizeTimestamp(rawTierStamps.math),
      reading: _normalizeTimestamp(rawTierStamps.reading),
      general: _normalizeTimestamp(rawTierStamps.general)
    },
    tiersResetAt: _normalizeTimestamp(raw?.tiersResetAt),
    skills: raw?.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    games: raw?.games && typeof raw.games === 'object' ? { ...raw.games } : {},
    labs: {
      mathSims: raw?.labs?.mathSims && typeof raw.labs.mathSims === 'object' ? { ...raw.labs.mathSims } : {},
      letters: raw?.labs?.letters && typeof raw.labs.letters === 'object' ? { ...raw.labs.letters } : {}
    }
  };
};
const normalizeHeroProgress = (raw) => {
  const fn = _getAdaptiveMastery()?.normalizeHeroProgress;
  return fn ? fn(raw) : _fallbackNormalizeHeroProgress(raw);
};

function _hasNonDefaultHeroProgress(progress) {
  if (!progress || typeof progress !== 'object') return false;
  const norm = normalizeHeroProgress(progress);
  return Boolean(
    norm.tiers.math ||
    norm.tiers.reading ||
    norm.tiers.general ||
    norm.tiersResetAt > 0 ||
    norm.autoAdaptiveUpdatedAt > 0 ||
    norm.autoAdaptive === false ||
    Object.keys(norm.skills).length > 0 ||
    Object.keys(norm.games).length > 0 ||
    Object.keys(norm.labs.mathSims).length > 0 ||
    Object.keys(norm.labs.letters).length > 0
  );
}

export function mergeHeroGameProgress(localRaw, remoteRaw) {
  const local = normalizeHeroProgress(localRaw);
  const remote = normalizeHeroProgress(remoteRaw);
  let localRetainedNewer = false;

  const mergedResetAt = Math.max(local.tiersResetAt, remote.tiersResetAt);
  if (local.tiersResetAt > remote.tiersResetAt) {
    localRetainedNewer = true;
  }

  const mergedTiers = { math: null, reading: null, general: null };
  const mergedTierStamps = { math: 0, reading: 0, general: 0 };
  for (const domain of _VALID_ADAPTIVE_DOMAINS) {
    const lTier = local.tiers[domain];
    const rTier = remote.tiers[domain];
    const lStamp = local.tierStamps[domain];
    const rStamp = remote.tierStamps[domain];

    const lInvalidated = lTier !== null && mergedResetAt > 0 && (
      lStamp > 0 ? lStamp <= mergedResetAt : remote.tiersResetAt > local.tiersResetAt
    );
    const rInvalidated = rTier !== null && mergedResetAt > 0 && (
      rStamp > 0 ? rStamp <= mergedResetAt : local.tiersResetAt > remote.tiersResetAt
    );

    const effLTier = lInvalidated ? null : lTier;
    const effLStamp = lInvalidated ? 0 : lStamp;
    const effRTier = rInvalidated ? null : rTier;
    const effRStamp = rInvalidated ? 0 : rStamp;

    if (effLTier === null && effRTier === null) {
      mergedTiers[domain] = null;
      mergedTierStamps[domain] = 0;
      if (rTier !== null) localRetainedNewer = true;
    } else if (effLTier !== null && effRTier === null) {
      mergedTiers[domain] = effLTier;
      mergedTierStamps[domain] = effLStamp;
      localRetainedNewer = true;
    } else if (effLTier === null && effRTier !== null) {
      mergedTiers[domain] = effRTier;
      mergedTierStamps[domain] = effRStamp;
    } else if (effLStamp > effRStamp) {
      mergedTiers[domain] = effLTier;
      mergedTierStamps[domain] = effLStamp;
      if (effLTier !== rTier || effLStamp !== rStamp) localRetainedNewer = true;
    } else {
      mergedTiers[domain] = effRTier;
      mergedTierStamps[domain] = effRStamp;
    }
  }

  let mergedAutoAdaptive = remote.autoAdaptive;
  let mergedAutoAdaptiveUpdatedAt = remote.autoAdaptiveUpdatedAt;
  if (local.autoAdaptiveUpdatedAt > remote.autoAdaptiveUpdatedAt) {
    mergedAutoAdaptive = local.autoAdaptive;
    mergedAutoAdaptiveUpdatedAt = local.autoAdaptiveUpdatedAt;
    if (local.autoAdaptive !== remote.autoAdaptive || local.autoAdaptiveUpdatedAt !== remote.autoAdaptiveUpdatedAt) {
      localRetainedNewer = true;
    }
  }

  const mergedSkills = {};
  const skillKeys = new Set([
    ...Object.keys(local.skills || {}),
    ...Object.keys(remote.skills || {})
  ]);
  for (const key of skillKeys) {
    const lRec = local.skills?.[key];
    const rRec = remote.skills?.[key];
    if (lRec && !rRec) {
      mergedSkills[key] = { ...lRec };
      localRetainedNewer = true;
    } else if (!lRec && rRec) {
      mergedSkills[key] = { ...rRec };
    } else if (lRec && rRec) {
      const lLp = _normalizeTimestamp(lRec.lp);
      const rLp = _normalizeTimestamp(rRec.lp);
      const lA = Math.max(0, Math.trunc(Number(lRec.a) || 0));
      const rA = Math.max(0, Math.trunc(Number(rRec.a) || 0));
      const lM = Math.max(0, Math.round(Number(lRec.m) || 0));
      const rM = Math.max(0, Math.round(Number(rRec.m) || 0));

      let base;
      if (lLp > rLp && lA >= rA) {
        base = lRec;
      } else if (rLp > lLp && rA >= lA) {
        base = rRec;
      } else if (lA !== rA) {
        base = lA > rA ? lRec : rRec;
      } else if (lLp !== rLp) {
        base = lLp > rLp ? lRec : rRec;
      } else {
        base = lM > rM ? lRec : rRec;
      }
      const mergedRec = {
        ...base,
        a: Math.max(lA, rA),
        lp: Math.max(lLp, rLp)
      };
      mergedSkills[key] = mergedRec;
      if (
        mergedRec.lp > rLp ||
        mergedRec.a > rA ||
        (base === lRec && JSON.stringify(mergedRec) !== JSON.stringify(rRec))
      ) {
        localRetainedNewer = true;
      }
    }
  }

  const mergedGames = {};
  const gameKeys = new Set([
    ...Object.keys(local.games || {}),
    ...Object.keys(remote.games || {})
  ]);
  for (const gameId of gameKeys) {
    const lGame = local.games?.[gameId];
    const rGame = remote.games?.[gameId];
    if (lGame && !rGame) {
      mergedGames[gameId] = { ...lGame };
      localRetainedNewer = true;
    } else if (!lGame && rGame) {
      mergedGames[gameId] = { ...rGame };
    } else if (lGame && rGame) {
      const lStars = Math.max(0, Math.trunc(Number(lGame.stars) || 0));
      const rStars = Math.max(0, Math.trunc(Number(rGame.stars) || 0));
      const lCount = Math.max(0, Math.trunc(Number(lGame.completedCount) || 0));
      const rCount = Math.max(0, Math.trunc(Number(rGame.completedCount) || 0));
      const lHigh = Math.max(0, Math.trunc(Number(lGame.highScore) || 0));
      const rHigh = Math.max(0, Math.trunc(Number(rGame.highScore) || 0));
      const lPlayed = Date.parse(lGame.lastPlayed) || 0;
      const rPlayed = Date.parse(rGame.lastPlayed) || 0;
      const newer = lPlayed > rPlayed ? lGame : rGame;
      const mergedGame = {
        ...rGame,
        ...newer,
        stars: Math.max(lStars, rStars),
        completedCount: Math.max(lCount, rCount),
        highScore: Math.max(lHigh, rHigh)
      };
      mergedGames[gameId] = mergedGame;
      if (
        mergedGame.stars > rStars ||
        mergedGame.completedCount > rCount ||
        mergedGame.highScore > rHigh ||
        lPlayed > rPlayed
      ) {
        localRetainedNewer = true;
      }
    }
  }

  const mergedMathSims = {};
  const simKeys = new Set([
    ...Object.keys(local.labs?.mathSims || {}),
    ...Object.keys(remote.labs?.mathSims || {})
  ]);
  for (const simId of simKeys) {
    const lSim = local.labs?.mathSims?.[simId];
    const rSim = remote.labs?.mathSims?.[simId];
    if (lSim && !rSim) {
      mergedMathSims[simId] = typeof lSim === 'object' ? { ...lSim } : lSim;
      localRetainedNewer = true;
    } else if (!lSim && rSim) {
      mergedMathSims[simId] = typeof rSim === 'object' ? { ...rSim } : rSim;
    } else if (lSim && rSim) {
      const lCount = Math.max(0, Math.trunc(Number(lSim.count) || 0));
      const rCount = Math.max(0, Math.trunc(Number(rSim.count) || 0));
      const lLp = _normalizeTimestamp(lSim.lp);
      const rLp = _normalizeTimestamp(rSim.lp);
      const count = Math.max(lCount, rCount);
      const lp = Math.max(lLp, rLp);
      mergedMathSims[simId] = { count, lp };
      if (count > rCount || lp > rLp) {
        localRetainedNewer = true;
      }
    }
  }

  const mergedLetters = {};
  const letterKeys = new Set([
    ...Object.keys(local.labs?.letters || {}),
    ...Object.keys(remote.labs?.letters || {})
  ]);
  for (const letterKey of letterKeys) {
    const lVal = local.labs?.letters?.[letterKey];
    const rVal = remote.labs?.letters?.[letterKey];
    if (lVal !== undefined && rVal === undefined) {
      mergedLetters[letterKey] = typeof lVal === 'object' && lVal !== null ? { ...lVal } : lVal;
      localRetainedNewer = true;
    } else if (lVal === undefined && rVal !== undefined) {
      mergedLetters[letterKey] = typeof rVal === 'object' && rVal !== null ? { ...rVal } : rVal;
    } else if (lVal !== undefined && rVal !== undefined) {
      if ((typeof lVal === 'object' && lVal !== null) || (typeof rVal === 'object' && rVal !== null)) {
        const lCount = Math.max(0, Math.trunc(Number(typeof lVal === 'object' ? lVal.count : lVal) || 0));
        const rCount = Math.max(0, Math.trunc(Number(typeof rVal === 'object' ? rVal.count : rVal) || 0));
        const lLp = _normalizeTimestamp(typeof lVal === 'object' ? lVal.lp : 0);
        const rLp = _normalizeTimestamp(typeof rVal === 'object' ? rVal.lp : 0);
        const count = Math.max(lCount, rCount);
        const lp = Math.max(lLp, rLp);
        mergedLetters[letterKey] = { count, lp };
        if (count > rCount || lp > rLp) localRetainedNewer = true;
      } else {
        const lCount = Math.max(0, Math.trunc(Number(lVal) || 0));
        const rCount = Math.max(0, Math.trunc(Number(rVal) || 0));
        const count = Math.max(lCount, rCount);
        mergedLetters[letterKey] = count;
        if (count > rCount) localRetainedNewer = true;
      }
    }
  }

  return {
    merged: {
      autoAdaptive: mergedAutoAdaptive,
      autoAdaptiveUpdatedAt: mergedAutoAdaptiveUpdatedAt,
      tiers: mergedTiers,
      tierStamps: mergedTierStamps,
      tiersResetAt: mergedResetAt,
      skills: mergedSkills,
      games: mergedGames,
      labs: {
        mathSims: mergedMathSims,
        letters: mergedLetters
      }
    },
    localRetainedNewer
  };
}
const engineRecordSkillAttempt = (...args) => _getAdaptiveMastery()?.recordSkillAttempt?.(...args) || _fallbackNormalizeHeroProgress(args[0]);
const engineRecordPracticeExposure = (...args) => _getAdaptiveMastery()?.recordPracticeExposure?.(...args) || _fallbackNormalizeHeroProgress(args[0]);
const engineRecordGameCompletion = (...args) => _getAdaptiveMastery()?.recordGameCompletion?.(...args) || _fallbackNormalizeHeroProgress(args[0]);
const getRecommendedNextQuest = (...args) => _getAdaptiveMastery()?.getRecommendedNextQuest?.(...args) || null;
const getAllStandardsMastery = (...args) => _getAdaptiveMastery()?.getAllStandardsMastery?.(...args) || [];
const _getAdventureGames = () => getCatalog('learningGames')?.ADVENTURE_GAMES || [];
const _getHygieneBosses = () => getCatalog('hygieneBosses')?.HYGIENE_BOSSES || [];
const _getDentalBadges = () => getCatalog('hygieneBosses')?.DENTAL_BADGES || [];
const _getSugarAttackHazards = () => getCatalog('hygieneBosses')?.SUGAR_ATTACK_HAZARDS || [];
const _getFurnitureItems = () => getCatalog('heroHQ')?.FURNITURE_ITEMS || [];
const _getPetGearCatalog = () => getCatalog('petGearStudio')?.PET_GEAR_CATALOG || {};
const _getWaypoints = () => getCatalog('worldMap')?.PATH_OF_VALOR_WAYPOINTS || [];
const _getSecretShrines = () => getCatalog('worldMap')?.SECRET_SHRINES || [];
const _getBedtimeMorals = () => getCatalog('bedtimeStory')?.BEDTIME_MORALS || [];
const _getConstellationStickers = () => getCatalog('bedtimeStory')?.CONSTELLATION_STICKERS || [];
const _getThreeDAssets = () => getCatalog('threeDAssets')?.THREE_D_ASSETS || [];
const getStarterPenToy = (id) => getCatalog('penToys')?.getStarterPenToy?.(id) || null;

let _celebrationOverlayMod = null;
function triggerInteractiveCelebration(...args) {
  if (_celebrationOverlayMod) {
    _celebrationOverlayMod.triggerInteractiveCelebration(...args);
    return;
  }
  import('../components/InteractiveCelebrationOverlay.js')
    .then((mod) => {
      _celebrationOverlayMod = mod;
      mod.triggerInteractiveCelebration(...args);
    })
    .catch((err) => {
      reportError(err, { service: 'store', op: 'loadCelebrationOverlay' });
    });
}
function closeInteractiveCelebration() {
  _celebrationOverlayMod?.closeInteractiveCelebration();
}

const getMovementRoutine = (id) => getCatalog('movementRoutines')?.getMovementRoutine?.(id) || { id, name: 'Hero Workout', rewardCoins: 40, rewardXP: 60, rewardSparks: 10 };
const getHygieneBoss = (id) => getCatalog('hygieneBosses')?.getHygieneBoss?.(id) || null;
const getExpeditionBiome = (id) => getCatalog('petExpeditions')?.getExpeditionBiome?.(id) || null;
const calculateExpeditionAffinity = (...args) => getCatalog('petExpeditions')?.calculateExpeditionAffinity?.(...args) || { multiplier: 1, label: 'Ready' };
const generateExpeditionRewards = (...args) => getCatalog('petExpeditions')?.generateExpeditionRewards?.(...args) || { coins: 25, xp: 30, sparks: 10, artifact: null };

const defaultMealPlan = () =>
  getCatalog('mealPlan')?.defaultMealPlan?.() || {
    version: 1,
    settings: { defaultView: 'week', showSchoolMeals: true, schoolMealsLabel: 'School menu' },
    entries: []
  };
const normalizeMealPlan = (p) =>
  getCatalog('mealPlan')?.normalizeMealPlan?.(p) || (p && typeof p === 'object' ? p : defaultMealPlan());
const mergeMealPlans = (a, b) =>
  getCatalog('mealPlan')?.mergeMealPlans?.(a, b) || (b && typeof b === 'object' ? b : a);
const upsertMealEntry = (plan, input) =>
  getCatalog('mealPlan')?.upsertMealEntry?.(plan, input) || { plan: normalizeMealPlan(plan), entry: null };
const removeMealEntry = (plan, id) =>
  getCatalog('mealPlan')?.removeMealEntry?.(plan, id) || { plan: normalizeMealPlan(plan), removed: false };
const updateMealSettings = (plan, patch) =>
  getCatalog('mealPlan')?.updateMealSettings?.(plan, patch) || { plan: normalizeMealPlan(plan), settings: normalizeMealPlan(plan).settings };
const getHQTheme = (id) => getCatalog('heroHQ')?.getHQTheme?.(id) || null;
const getFurnitureItem = (id) => getCatalog('heroHQ')?.getFurnitureItem?.(id) || null;
const getTrophiesForDisplay = (state) => getCatalog('heroHQ')?.getTrophiesForDisplay?.(state) || [];
const calculateActiveGearBuffs = (equipped) => getCatalog('petGearStudio')?.calculateActiveGearBuffs?.(equipped) || { xpMultiplier: 1, coinMultiplier: 1, sparkMultiplier: 1, cleaningPower: 1, shieldPower: 1, buffs: [] };
const formatStatBonusName = (type) => getCatalog('petGearStudio')?.formatStatBonusName?.(type) || String(type || 'Power');
const normalizeGearSlot = (slot) => getCatalog('petGearStudio')?.normalizeGearSlot?.(slot) || String(slot || 'hat').toLowerCase();

// Story engine lazy helpers with shape-preserving fallbacks before bedtime/cloud preload
const normalizeStoryMemory = (raw) => {
  const fn = getCatalog('storyMemory')?.normalizeStoryMemory;
  if (fn) return fn(raw);
  return (raw && typeof raw === 'object')
    ? { ledger: Array.isArray(raw.ledger) ? raw.ledger : [], recurringCharacters: Array.isArray(raw.recurringCharacters) ? raw.recurringCharacters : [] }
    : { ledger: [], recurringCharacters: [] };
};
const mergeStoryMemory = (a, b) => {
  const fn = getCatalog('storyMemory')?.mergeStoryMemory;
  if (fn) return fn(a, b);
  return normalizeStoryMemory(b || a);
};
const commitStory = (mem, bible, opts) => {
  const fn = getCatalog('storyMemory')?.commitStory;
  return fn ? fn(mem, bible, opts) : normalizeStoryMemory(mem);
};
const normalizeStoryProfile = (raw) => {
  const fn = getCatalog('storyControls')?.normalizeStoryProfile;
  if (fn) return fn(raw);
  return (raw && typeof raw === 'object')
    ? { ageBand: raw.ageBand || '5-6', tone: raw.tone || 'calm', pronouns: raw.pronouns || 'they', petPronouns: raw.petPronouns || 'they' }
    : { ageBand: '5-6', tone: 'calm', pronouns: 'they', petPronouns: 'they' };
};
const normalizeStoryControls = (raw) => {
  const fn = getCatalog('storyControls')?.normalizeStoryControls;
  if (fn) return fn(raw);
  return (raw && typeof raw === 'object')
    ? { avoidTopics: Array.isArray(raw.avoidTopics) ? raw.avoidTopics : [], researchEnabled: raw.researchEnabled !== false, parentIdeas: Array.isArray(raw.parentIdeas) ? raw.parentIdeas : [] }
    : { avoidTopics: [], researchEnabled: true, parentIdeas: [] };
};
const normalizeSafetyLog = (raw) => {
  const fn = getCatalog('storyControls')?.normalizeSafetyLog;
  return fn ? fn(raw) : (Array.isArray(raw) ? raw : []);
};
const appendSafetyEvent = (log, ev) => {
  const fn = getCatalog('storyControls')?.appendSafetyEvent;
  return fn ? fn(log, ev) : [...(Array.isArray(log) ? log : []), ev].slice(-30);
};
const mergeSafetyLogs = (a, b) => {
  const fn = getCatalog('storyControls')?.mergeSafetyLogs;
  return fn ? fn(a, b) : (Array.isArray(b) && b.length ? b : (Array.isArray(a) ? a : []));
};
const requestFromControls = (...args) => {
  const fn = getCatalog('storyControls')?.requestFromControls;
  return fn ? fn(...args) : {};
};
const cleanTopic = (raw) => {
  const fn = getCatalog('storyControls')?.cleanTopic;
  if (fn) return fn(raw);
  if (typeof raw !== 'string') return '';
  const t = raw.replace(/[^\p{L}\p{N} '’-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30).trim();
  return t.length >= 2 ? t : '';
};

export const LEGACY_HERO_AVATAR_URL_MAP = Object.freeze({
  'https://lh3.googleusercontent.com/aida-public/AB6AXuAZfP7_Cwlp4sz41asI8ymuapAKvjmqHtvI4zcMAF_XwUmibj8IheGrS5cA5QD5gmXgVxEkZM9FlWJPRZnct3x6-9SQB7zJKqkEDjJ3m95tAy3zRqS-PbmcQ4kv_9pmIfm2Py4mh3Fw083hkDookz1w4_r50SBA1jc9igDaAPFLYBFgSP2aQBz7Q4jVE-DwhMOyUEHlxDkQk6Gwc2EAFCSKs1c0QuhUOi3tkrk5MXRARKqZcYVzyJe6gA': 'assets/avatars/dragon-explorer.svg',
  'https://lh3.googleusercontent.com/aida-public/AB6AXuARR2klW8usL-qhZiz0_G-YpTDfniXDjgHoCQ_TULj1qzslQkdWxX4Wq2evyu74EP6D3_HZhuWK7Ur01vaB-ih5z8SIKSqawthIwUeiiFFVbRjUfS_ESM6_-NzIkcPl9lgdpDNEqBDaoiMnhRiHE2oY84NKDgpdDwGB-ns1Pl0rX6OlqQa93LVIUhJuD5us2LFiF8zPaPCw3LYoZuCs5m2Eie-8vAsBx3XfthE2qlYBO4kcHUFrN_gtiA': 'assets/avatars/cyber-scout.svg',
  'https://lh3.googleusercontent.com/aida-public/AB6AXuBt3DBwfpcbbvoWYvwpXt_crRM01oD2FlSmnTjRotHTDi6sCpEpo0HGRngqdUbBC_cgHu1T3JOXkMdw4-qLzPcPEslBONYLu1qXkoOJ6btgq7pAJfCm1FvcueHfEMAmidhqBIchTbwNZKOjkPMEDo6oKzVt1PgftBS6r7sVVYel_-bHhlmi-n4oZI1RzBckf3DMsFIgVmoLzSNj29eK9AS8dChk10e_WQuIwzYNt21e4MKdKn02dg4RWg': 'assets/avatars/super-pup.svg',
  'assets/avatars/dragon-explorer.webp': 'assets/avatars/dragon-explorer.svg'
});

export function migrateLegacyHeroAvatarUrl(url) {
  if (typeof url !== 'string') return url;
  const trimmed = url.trim();
  return LEGACY_HERO_AVATAR_URL_MAP[trimmed] || url;
}

export const KID_AVATARS = [
  // legacyUrls: where this picture used to load from. Kids who picked it before keep that
  // URL saved on their hero, and still have to count as this avatar (story pictures use it).
  { id: 'avatar_dragon', label: 'Dragon Explorer', url: 'assets/avatars/dragon-explorer.svg', legacyUrls: ['https://lh3.googleusercontent.com/aida-public/AB6AXuAZfP7_Cwlp4sz41asI8ymuapAKvjmqHtvI4zcMAF_XwUmibj8IheGrS5cA5QD5gmXgVxEkZM9FlWJPRZnct3x6-9SQB7zJKqkEDjJ3m95tAy3zRqS-PbmcQ4kv_9pmIfm2Py4mh3Fw083hkDookz1w4_r50SBA1jc9igDaAPFLYBFgSP2aQBz7Q4jVE-DwhMOyUEHlxDkQk6Gwc2EAFCSKs1c0QuhUOi3tkrk5MXRARKqZcYVzyJe6gA', 'assets/avatars/dragon-explorer.webp'] },
  { id: 'avatar_cyber', label: 'Cyber Scout', url: 'assets/avatars/cyber-scout.svg', legacyUrls: ['https://lh3.googleusercontent.com/aida-public/AB6AXuARR2klW8usL-qhZiz0_G-YpTDfniXDjgHoCQ_TULj1qzslQkdWxX4Wq2evyu74EP6D3_HZhuWK7Ur01vaB-ih5z8SIKSqawthIwUeiiFFVbRjUfS_ESM6_-NzIkcPl9lgdpDNEqBDaoiMnhRiHE2oY84NKDgpdDwGB-ns1Pl0rX6OlqQa93LVIUhJuD5us2LFiF8zPaPCw3LYoZuCs5m2Eie-8vAsBx3XfthE2qlYBO4kcHUFrN_gtiA'] },
  { id: 'avatar_superpup', label: 'Super Pup', url: 'assets/avatars/super-pup.svg', legacyUrls: ['https://lh3.googleusercontent.com/aida-public/AB6AXuBt3DBwfpcbbvoWYvwpXt_crRM01oD2FlSmnTjRotHTDi6sCpEpo0HGRngqdUbBC_cgHu1T3JOXkMdw4-qLzPcPEslBONYLu1qXkoOJ6btgq7pAJfCm1FvcueHfEMAmidhqBIchTbwNZKOjkPMEDo6oKzVt1PgftBS6r7sVVYel_-bHhlmi-n4oZI1RzBckf3DMsFIgVmoLzSNj29eK9AS8dChk10e_WQuIwzYNt21e4MKdKn02dg4RWg'] },
  { id: 'avatar_space', label: 'Knight Adventurer', url: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAUTWERGwaJXM82ZeJ0adcNsuOm_cR4z5CXAleJ2oKcekqKsuaZZD315RkB188DDt6fevx8guS2V20knvs93SzLKjox7deSVry-v8kiyTM-H0Kg5vmB8inoBoKz2SqYnVzUKVk9uulAHGfsUmnIs4VI7GkWcmmfE2gvPnoehqZqjhxHZuHz9Tqs_Omja5bwoX9aPmW8Xf63V9KIQsux3ucTJHZBdI2U8eRyOy7bO0XQMqe2BNGXc3SoWg' },
  { id: 'avatar_ninja', label: 'Shadow Ninja Scout', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f977.png' },
  { id: 'avatar_wizard', label: 'Mystic Spell Sage', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f9d9.png' },
  { id: 'avatar_robot', label: 'Turbo Robot Guardian', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f916.png' },
  { id: 'avatar_lion', label: 'Brave Lion Champion', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f981.png' },
  { id: 'avatar_falcon', label: 'Soaring Falcon Ranger', url: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f985.png' }
];

/** The built-in avatar a saved avatar URL stands for (also matching its old URLs), or null. */
export function findKidAvatarByUrl(url) {
  if (!url) return null;
  return KID_AVATARS.find((a) => a.url === url || (Array.isArray(a.legacyUrls) && a.legacyUrls.includes(url))) || null;
}

export const STORAGE_KEY = 'little_heroes_adventure_master_v10';
export const VIEW_STATE_STORAGE_KEY = 'little_heroes_view_state_v1';
export const BEDTIME_SESSIONS_STORAGE_KEY = 'little_heroes_bedtime_sessions_v1';

const createDefaultBedtimeSanctuaryState = () => ({
  currentStep: 1,
  pajamasCompletedDate: null,
  selectedMoralId: 'brave_dark',
  customBedtimeWish: '',
  selectedRealmId: 'space',
  narrationMode: 'rex',
  autoReadMode: true,
  // Parent-selected companion voice for bedtime narration, overriding
  // whichever pet the child currently has active. null = match active
  // companion (default, matches pre-existing behavior).
  bedtimeVoicePetId: null
});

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
  'companionTurnsToday', 'companionTurnsDate',
  // Per-hero personalization a parent edits on one device: the learning/reading
  // tier (kept in step across gameDifficulty, readingLevel and the story age
  // band) and the kid's interests and focus habits. 'storyAgeBand' is
  // hero.storyProfile.ageBand (see readHeroStampedField).
  'gameDifficulty', 'readingLevel', 'storyAgeBand', 'storyAgeBandOverride', 'interests', 'focusHabits'
];

// The tier fields move together: whichever device changed the tier last wins
// all of them, so a merge never mixes one device's reading level with
// another device's difficulty.
export const HERO_TIER_STAMPED_FIELDS = ['gameDifficulty', 'readingLevel', 'storyAgeBand', 'storyAgeBandOverride'];

// Stamped fields that live inside a nested hero object.
const HERO_NESTED_STAMPED_FIELDS = {
  storyAgeBand: (h) => h?.storyProfile?.ageBand
};

export function readHeroStampedField(hero, field) {
  const read = HERO_NESTED_STAMPED_FIELDS[field];
  return read ? read(hero) : hero?.[field];
}

// Baseline/compare form of a stamped value. Arrays and objects are compared by
// content, so an in-place change is still seen and a fresh copy with the same
// content is not mistaken for a change.
function stampedFieldSnapshot(value) {
  if (value === undefined || value === null) return value;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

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

const HERO_MIRROR_NON_ENUMERABLE_KEYS = [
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

const EXPEDITION_HISTORY_CAP = 50;

const DEFAULT_HERO_HQ_EQUIPPED_FURNITURE = Object.freeze({
  bed: 'dino_leaf_canopy',
  petLounge: 'giant_beanbag',
  desk: 'hologram_mission_table',
  decor: 'starlight_projector_lamp',
  rug: 'hero_road_rug'
});

const DEFAULT_HERO_HQ_UNLOCKED_FURNITURE = Object.freeze([
  'dino_leaf_canopy',
  'giant_beanbag',
  'hologram_mission_table',
  'starlight_projector_lamp',
  'hero_road_rug'
]);

function cloneJourneyValue(val) {
  if (val === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return val;
  }
}

function createDefaultHeroWorldMapProgress() {
  return {
    discoveredSecrets: [],
    unlockedChestIds: [],
    claimedLandmarkIds: [],
    landmarkInteractionCounts: {},
    season: 'auto',
    islandTimeOverride: null,
    bedtimeLullabyActive: false,
    toyBoxInteractions: {
      applesHarvested: 0,
      waterfallSplashes: 0,
      chimesPlayed: 0
    }
  };
}

function createDefaultHeroHQRecord() {
  return {
    themeId: 'dino_treehouse',
    isNightMode: false,
    equippedFurniture: { ...DEFAULT_HERO_HQ_EQUIPPED_FURNITURE },
    unlockedFurnitureIds: [...DEFAULT_HERO_HQ_UNLOCKED_FURNITURE],
    featuredTrophyIds: ['rookie_hero_crest']
  };
}

function getLocalCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPreviousCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  return getLocalCalendarDateKey(prev);
}

function hasHeroEarnedProgress(hero) {
  if (!hero || typeof hero !== 'object') return false;
  return (
    Number(hero.points) > 0 ||
    Number(hero.coins) > 0 ||
    Number(hero.tokens) > 0 ||
    Number(hero.xp) > 0 ||
    Number(hero.level) > 1
  );
}

// Union of two resolved-approval lists by id (newest timestamp wins), capped
// to the most recent entries so the synced household doc can't grow forever.
const RESOLVED_APPROVALS_CAP = 300;
function mergeResolvedApprovals(a = [], b = []) {
  const byId = new Map();
  [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].forEach((e) => {
    if (!e || !e.id) return;
    const at = Number(e.at) || 0;
    if (!byId.has(e.id) || byId.get(e.id).at < at) byId.set(e.id, { id: e.id, at });
  });
  return Array.from(byId.values()).sort((x, y) => y.at - x.at).slice(0, RESOLVED_APPROVALS_CAP);
}

const defaultState = {
  isAuthenticated: false,
  isAuthReady: true,
  isHouseholdConfigured: false,
  householdSetupStep: 'auth', // 'auth' | 'choice' | 'create' | 'join' | 'handoff' | 'ready'
  isDeviceRevoked: false,
  revokedDeviceIds: [],
  activeView: 'dashboard', // dashboard, quest_map, pet_pen, pet_roster, pet_bath, shop, ar_battle, evolution, dance_party, profile, parent_portal, adventures_map, adventure_game
  previousView: 'dashboard',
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
    avatar: KID_AVATARS[0].url,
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
    onboardingStage: 'first_quest',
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
  },

  heroes: [
    {
      id: 'hero_1',
      name: 'Little Hero',
      role: 'Brave Adventurer',
      avatar: KID_AVATARS[0].url,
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
      onboardingStage: 'first_quest',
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
  pets: getPetsDatabase(),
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
  digitalGear: getDigitalRewardsCatalog().map((g) => ({ ...g })),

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
    biometricsEnabled: false,
    arBattleDuration: 120,
    toothbrushBattlePoints: 15,
    toothbrushBattleTokens: 30,
    motionSensitivity: 'medium',
    timerMode: 'standard',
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

  // Non-celebratory feedback notice (modal in kid views, top banner in Parent Portal)
  feedbackNotice: null,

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
  bedtimeSanctuaryState: createDefaultBedtimeSanctuaryState(),

  // Deleted kid profiles tracked to prevent resurrection across concurrent devices
  deletedHeroIds: [],

  // Deleted custom items tracked to prevent resurrection across concurrent devices
  deletedCustomItemIds: [],

  // Active connected devices in household
  devices: {}
};

class Store {
  constructor() {
    this.subscribers = new Set();
    this.heroSwitchListeners = new Set();
    this.isParentSessionUnlocked = false;
    this._isPreviewMode = false;
    this._previewSignUpPrompt = null;
    this.syncService = null;
    this._dirtyDomains = new Map();
    this._dirtyDomainSeq = 0;
    this._domainPersistScheduled = false;
    this._domainPersistDirty = false;
    this._bedtimeSanctuaryByHero = {};
    this._batchDepth = 0;
    this._batchDirty = false;
    this._batchImmediate = false;
    this._batchNotifyPending = false;
    this._localSavePending = false;
    this._localSaveScheduled = false;
    this._lastKnownStorageRaw = null;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem('gemini_api_key');
      } catch (err) {
        ignoreExpectedError('localStorage unavailable in private mode when clearing legacy key', err);
      }
    }
    this.state = this.loadState();
    if (this.state?.liveRex?.geminiApiKey) {
      delete this.state.liveRex.geminiApiKey;
    }
    this.resetHeroFieldBaseline();
    this.resetParentSettingsBaseline();
  }

  // Record every parentSettings value so the next stampParentSettingsChanges()
  // can tell which keys this device changed (including direct mutations).
  resetParentSettingsBaseline() {
    const ps = this.state?.parentSettings || {};
    const snap = {};
    Object.keys(ps).forEach((k) => {
      if (!PARENT_SETTINGS_UNSTAMPED.has(k)) snap[k] = JSON.stringify(ps[k] ?? null);
    });
    this._parentSettingsBaseline = snap;
  }

  stampParentSettingsChanges() {
    const ps = this.state?.parentSettings;
    if (!ps || typeof ps !== 'object') return;
    if (!this._parentSettingsBaseline) {
      this.resetParentSettingsBaseline();
      return;
    }
    const now = Date.now();
    const base = this._parentSettingsBaseline;
    const keys = new Set([...Object.keys(ps), ...Object.keys(base)]);
    const stamps = { ...(ps.fieldStamps || {}) };
    const nextBaseline = {};
    keys.forEach((k) => {
      if (PARENT_SETTINGS_UNSTAMPED.has(k)) return;
      const serialized = JSON.stringify(ps[k] ?? null);
      if (serialized !== (base[k] ?? 'null')) {
        stamps[k] = now;
      } else if (!(k in stamps)) {
        // Every key carries a stamp (0 = never changed here). The cloud doc is
        // deep-merged, so a push without one would leave another device's newer
        // stamp sitting next to this device's stale value.
        stamps[k] = 0;
      }
      if (Object.prototype.hasOwnProperty.call(ps, k)) {
        nextBaseline[k] = serialized;
      }
    });
    ps.fieldStamps = stamps;
    this._parentSettingsBaseline = nextBaseline;
  }

  // Record the current value of every stamped field for every hero, so the
  // next stampHeroFieldChanges() can tell which ones this device changed.
  resetHeroFieldBaseline() {
    this._heroFieldBaseline = {};
    (this.state?.heroes || []).forEach((h) => {
      if (!h || !h.id) return;
      const snap = {};
      HERO_STAMPED_FIELDS.forEach((f) => { snap[f] = stampedFieldSnapshot(readHeroStampedField(h, f)); });
      this._heroFieldBaseline[h.id] = snap;
    });
  }

  // Stamp every stamped field whose value changed since the last baseline.
  // Runs on every save (and before merging inbound cloud data), so it covers
  // every code path that mutates a hero without each one stamping by hand.
  stampHeroFieldChanges() {
    const baseline = this._heroFieldBaseline || {};
    const now = Date.now();
    (this.state?.heroes || []).forEach((h) => {
      if (!h || !h.id) return;
      const prev = baseline[h.id];
      if (!prev) return;
      HERO_STAMPED_FIELDS.forEach((f) => {
        // A field this device had no value for (e.g. balances left out of a save made
        // while the household was on the ledger) is being filled in, not changed:
        // stamping it would make a default 0 beat the real value in the cloud.
        if (prev[f] === undefined || prev[f] === null) return;
        if ((stampedFieldSnapshot(readHeroStampedField(h, f)) ?? '') !== prev[f]) {
          h.fieldStamps = { ...(h.fieldStamps || {}), [f]: now };
        }
      });
    });
    this.resetHeroFieldBaseline();
  }

  setSyncService(service) {
    this.syncService = service;
  }

  loadState() {
    if (this._localSavePending || this._domainPersistDirty) {
      const currentRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      if (currentRaw !== null && currentRaw === this._lastKnownStorageRaw) {
        // Normal reload without external storage mutation: flush pending save first
        this.flushPendingLocalSave();
      } else {
        // Storage was cleared, empty, or seeded externally: drop stale queued callbacks
        this._localSavePending = false;
        this._domainPersistDirty = false;
      }
    }
    try {
      const primarySaved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      this._lastKnownStorageRaw = primarySaved;
      const saved = typeof localStorage !== 'undefined'
        ? (primarySaved || localStorage.getItem('little_heroes_adventure_master_v7'))
        : null;
      if (saved) {
        const parsed = JSON.parse(saved);
        const savedOnboardingStage = parsed.household?.onboardingStage || parsed.onboardingStage;
        const testIds = ['leo', 'mia', 'sam', 'alex'];
        const isPureMock = parsed.heroes && parsed.heroes.length === 4 && parsed.heroes.every((h) => testIds.includes(h.id));
        if (isPureMock) {
          parsed.heroes = defaultState.heroes;
          parsed.selectedHero = defaultState.selectedHero;
          parsed.pendingApprovals = [];
        }

        // Pet Progression: Level/XP maps always present for all 24 pets.
        // Rebuild the pet list from the built-in catalog plus the saved Parent
        // Studio pets (older saves only had them inside parsed.pets).
        parsed.customPets = mergeCustomPets(parsed.customPets, parsed.pets);
        parsed.pets = buildPetList(parsed.customPets);
        if (!parsed.petLevelMap) parsed.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
        if (!parsed.petXpMap) parsed.petXpMap = { ...DEFAULT_PET_XP_MAP };
        ALL_24_PET_IDS.forEach((pId) => {
          if (!parsed.petLevelMap[pId]) parsed.petLevelMap[pId] = 1;
          if (parsed.petXpMap[pId] === undefined) parsed.petXpMap[pId] = 0;
        });

        // Pet Economy Migration: reverse the old "all 24 pets free" model
        // back into "first pet free, the rest purchased with coins." This
        // runs exactly ONCE per save -- on that one run it retroactively
        // collapses every hero's unlockedPetIds down to just their current
        // active pet (their free first pick); after that, ownership only
        // grows through Store.buyPet().
        if (!parsed.petEconomyMigrationApplied) {
          parsed.petEconomyMigrationApplied = true;
          if (parsed.heroes && parsed.heroes.length > 0) {
            parsed.heroes.forEach((h) => {
              const validActive = isKnownPetId(parsed.pets, h.activePetId) ? resolvePet(parsed.pets, h.activePetId) : null;
              h.activePetId = validActive ? String(validActive.id) : '1';
              h.unlockedPetIds = [h.activePetId];
              h.hasChosenStarterPet = true;
            });
          }
          if (parsed.selectedHero) {
            const validActive = isKnownPetId(parsed.pets, parsed.selectedHero.activePetId) ? resolvePet(parsed.pets, parsed.selectedHero.activePetId) : null;
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : '1';
            parsed.selectedHero.unlockedPetIds = [parsed.selectedHero.activePetId];
            parsed.selectedHero.hasChosenStarterPet = true;
          }
        }

        // Digital Rewards & Inventory Overhaul Migration (v10):
        // Non-destructively ensures starter items while preserving purchased inventory, gear, and consumables.
        if (!parsed.digitalRewardsOverhaulApplied) {
          parsed.digitalRewardsOverhaulApplied = true;
          if (!Array.isArray(parsed.digitalGear) || parsed.digitalGear.length === 0) {
            parsed.digitalGear = [...getDigitalRewardsCatalog()];
          }
          const ensureStarterHeroItems = (h) => {
            if (!h || typeof h !== 'object') return;
            const existingInv = Array.isArray(h.inventory) ? h.inventory : [];
            h.inventory = Array.from(new Set([...existingInv, 'laser_toothbrush', 'cowl_hero']));
            if (!h.equippedWeapon) h.equippedWeapon = 'laser_toothbrush';
            if (!h.equippedPetGear) h.equippedPetGear = 'cowl_hero';
            if (!h.consumables || typeof h.consumables !== 'object' || Array.isArray(h.consumables)) {
              h.consumables = {};
            }
            if (!h.consumables['flame_kibble_bowl']) {
              h.consumables['flame_kibble_bowl'] = { servingsRemaining: 3, totalPurchased: 3, title: 'Crunchy Flame Kibble', usageType: 'multi_use' };
            }
          };
          if (parsed.heroes && parsed.heroes.length > 0) {
            parsed.heroes.forEach(ensureStarterHeroItems);
          }
          if (parsed.selectedHero) {
            ensureStarterHeroItems(parsed.selectedHero);
          }
          const existingTopInv = Array.isArray(parsed.inventory) ? parsed.inventory : [];
          parsed.inventory = Array.from(new Set([...existingTopInv, 'laser_toothbrush', 'cowl_hero']));
        }

        // Automatic Schema Sync for Returning Browsers:
        // Ensure all entries in DIGITAL_REWARDS_CATALOG that are missing from parsed.digitalGear
        // are merged in upon initialization regardless of digitalRewardsOverhaulApplied flag
        const loadedDigitalCatalog = getDigitalRewardsCatalog();
        if (Array.isArray(parsed.digitalGear)) {
          loadedDigitalCatalog.forEach((catItem) => {
            const existingIdx = parsed.digitalGear.findIndex((d) => d.id === catItem.id);
            if (existingIdx === -1) {
              parsed.digitalGear.push({ ...catItem });
            } else {
              // Ensure assetUrl, image, and normalized schema are updated to local SVG assets
              parsed.digitalGear[existingIdx] = {
                ...catItem,
                ...parsed.digitalGear[existingIdx],
                assetUrl: catItem.assetUrl,
                image: catItem.image,
                // The built-in model, or the saved one unless it is the old stand-in astronaut.
                modelUrl: catItem.modelUrl || (isStandInModel(parsed.digitalGear[existingIdx].modelUrl) ? undefined : parsed.digitalGear[existingIdx].modelUrl),
                name: catItem.name,
                title: catItem.title,
                category: catItem.category,
                subCategory: catItem.subCategory,
                rarity: catItem.rarity
              };
            }
          });
        } else {
          parsed.digitalGear = loadedDigitalCatalog.map((g) => ({ ...g }));
        }

        if (Array.isArray(parsed.realLifeRewards)) {
          hydrateRealLifeRewards(parsed.realLifeRewards);
        }

        // Ensure parentCustomWeapons, parentCustomFood, and deletedCustomItemIds arrays exist and are preserved
        if (!Array.isArray(parsed.parentCustomWeapons)) {
          parsed.parentCustomWeapons = [];
        }
        if (!Array.isArray(parsed.parentCustomFood)) {
          parsed.parentCustomFood = [];
        }
        if (!Array.isArray(parsed.deletedCustomItemIds)) {
          parsed.deletedCustomItemIds = [];
        }

        if (parsed.heroes && parsed.heroes.length > 0) {
          parsed.heroes.forEach((h) => {
            // Validate activePetId against parsed.pets (built-ins + custom pets)
            // so Parent Studio pets survive reload instead of resetting to Rex.
            const validActive = isKnownPetId(parsed.pets, h.activePetId) ? resolvePet(parsed.pets, h.activePetId) : null;
            if (h.hasChosenStarterPet === false) {
              h.activePetId = validActive ? String(validActive.id) : null;
              h.unlockedPetIds = Array.isArray(h.unlockedPetIds) ? h.unlockedPetIds.map(String) : [];
            } else {
              h.activePetId = validActive ? String(validActive.id) : '1';
              // A hero with no ownership record at all starts owning just
              // their active pet as their free first pick.
              if (!Array.isArray(h.unlockedPetIds) || h.unlockedPetIds.length === 0) {
                h.unlockedPetIds = [h.activePetId];
              } else if (!h.unlockedPetIds.map(String).includes(h.activePetId)) {
                h.unlockedPetIds.push(h.activePetId);
              }
              h.unlockedPetIds = h.unlockedPetIds.map(String);
              if (h.hasChosenStarterPet === undefined) {
                h.hasChosenStarterPet = h.unlockedPetIds.length > 0;
              }
            }
            if (h.hasCompletedOnboarding === undefined) {
              const hasUnlockedPets = Array.isArray(h.unlockedPetIds) && h.unlockedPetIds.length > 0;
              const hasCustomHeroName = Boolean(h.name && h.name.trim() !== '' && h.name.trim() !== 'Little Hero');
              h.hasCompletedOnboarding = Boolean(
                parsed.hasCompletedOnboarding === true ||
                h.hasChosenStarterPet === true ||
                hasUnlockedPets ||
                hasCustomHeroName
              );
            }
            if (!h.petLevelMap) h.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
            if (!h.petXpMap) h.petXpMap = { ...DEFAULT_PET_XP_MAP };
            ALL_24_PET_IDS.forEach((pId) => {
              if (!h.petLevelMap[pId]) h.petLevelMap[pId] = 1;
              if (h.petXpMap[pId] === undefined) h.petXpMap[pId] = 0;
            });
            // Screen Time Bank Migration
            if (h.screenTimeMinutes === undefined) h.screenTimeMinutes = 45;
            if (h.screenTimeUsedToday === undefined) h.screenTimeUsedToday = 0;
            if (h.dailyMaxScreenTime === undefined) h.dailyMaxScreenTime = 60;
            if (h.bedtimeCurfew === undefined) h.bedtimeCurfew = '20:00';
            if (h.screenTimeRate === undefined) h.screenTimeRate = 2;
            if (h.isScreenTimePaused === undefined) h.isScreenTimePaused = false;
            if (!h.screenTimeLockMessage) h.screenTimeLockMessage = 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
            // Per-child story memory (plot ledger + friends met). Always reconciled, never behind a one-time flag.
            h.storyMemory = normalizeStoryMemory(h.storyMemory);
            // Per-child story profile (reading level, tone, pronouns). Always reconciled.
            h.storyProfile = normalizeStoryProfile(h.storyProfile);
            // Per-child Picture Book Library preferences, bookmarks, and recent reads.
            if (h.pictureBookLibrary && typeof h.pictureBookLibrary === 'object') {
              h.pictureBookLibrary = normalizePictureBookLibrary(h.pictureBookLibrary, h);
            }
            if (!h.arcadeHighScores || typeof h.arcadeHighScores !== 'object') h.arcadeHighScores = {};
            if (h.arcadeCoinsEarnedToday === undefined) h.arcadeCoinsEarnedToday = 0;
            if (!h.arcadeCoinsLastDate) h.arcadeCoinsLastDate = '';
          });
        }

        if (parsed.selectedHero) {
          const validActive = isKnownPetId(parsed.pets, parsed.selectedHero.activePetId) ? resolvePet(parsed.pets, parsed.selectedHero.activePetId) : null;
          if (parsed.selectedHero.hasChosenStarterPet === false) {
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : null;
            parsed.selectedHero.unlockedPetIds = Array.isArray(parsed.selectedHero.unlockedPetIds)
              ? parsed.selectedHero.unlockedPetIds.map(String)
              : [];
          } else {
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : '1';
            if (!Array.isArray(parsed.selectedHero.unlockedPetIds) || parsed.selectedHero.unlockedPetIds.length === 0) {
              parsed.selectedHero.unlockedPetIds = [parsed.selectedHero.activePetId];
            } else if (!parsed.selectedHero.unlockedPetIds.map(String).includes(parsed.selectedHero.activePetId)) {
              parsed.selectedHero.unlockedPetIds.push(parsed.selectedHero.activePetId);
            }
            parsed.selectedHero.unlockedPetIds = parsed.selectedHero.unlockedPetIds.map(String);
            if (parsed.selectedHero.hasChosenStarterPet === undefined) {
              parsed.selectedHero.hasChosenStarterPet = parsed.selectedHero.unlockedPetIds.length > 0;
            }
          }
          if (parsed.selectedHero.hasCompletedOnboarding === undefined) {
            const hasUnlockedPets = Array.isArray(parsed.selectedHero.unlockedPetIds) && parsed.selectedHero.unlockedPetIds.length > 0;
            const hasCustomHeroName = Boolean(
              parsed.selectedHero.name &&
              parsed.selectedHero.name.trim() !== '' &&
              parsed.selectedHero.name.trim() !== 'Little Hero'
            );
            const matchingHero = Array.isArray(parsed.heroes)
              ? parsed.heroes.find((h) => h && h.id === parsed.selectedHero.id)
              : null;
            parsed.selectedHero.hasCompletedOnboarding = Boolean(
              parsed.hasCompletedOnboarding === true ||
              matchingHero?.hasCompletedOnboarding === true ||
              parsed.selectedHero.hasChosenStarterPet === true ||
              hasUnlockedPets ||
              hasCustomHeroName
            );
          }
          if (!parsed.selectedHero.petLevelMap) parsed.selectedHero.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
          if (!parsed.selectedHero.petXpMap) parsed.selectedHero.petXpMap = { ...DEFAULT_PET_XP_MAP };
          ALL_24_PET_IDS.forEach((pId) => {
            if (!parsed.selectedHero.petLevelMap[pId]) parsed.selectedHero.petLevelMap[pId] = 1;
            if (parsed.selectedHero.petXpMap[pId] === undefined) parsed.selectedHero.petXpMap[pId] = 0;
          });
          if (parsed.selectedHero.screenTimeMinutes === undefined) parsed.selectedHero.screenTimeMinutes = 45;
          if (parsed.selectedHero.screenTimeUsedToday === undefined) parsed.selectedHero.screenTimeUsedToday = 0;
          if (parsed.selectedHero.dailyMaxScreenTime === undefined) parsed.selectedHero.dailyMaxScreenTime = 60;
          if (parsed.selectedHero.bedtimeCurfew === undefined) parsed.selectedHero.bedtimeCurfew = '20:00';
          if (parsed.selectedHero.screenTimeRate === undefined) parsed.selectedHero.screenTimeRate = 2;
          if (parsed.selectedHero.isScreenTimePaused === undefined) parsed.selectedHero.isScreenTimePaused = false;
          if (!parsed.selectedHero.screenTimeLockMessage) parsed.selectedHero.screenTimeLockMessage = 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
          parsed.selectedHero.storyMemory = normalizeStoryMemory(parsed.selectedHero.storyMemory);
          parsed.selectedHero.storyProfile = normalizeStoryProfile(parsed.selectedHero.storyProfile);
          if (parsed.selectedHero.pictureBookLibrary && typeof parsed.selectedHero.pictureBookLibrary === 'object') {
            parsed.selectedHero.pictureBookLibrary = normalizePictureBookLibrary(parsed.selectedHero.pictureBookLibrary, parsed.selectedHero);
          }
          if (!parsed.selectedHero.arcadeHighScores || typeof parsed.selectedHero.arcadeHighScores !== 'object') parsed.selectedHero.arcadeHighScores = {};
          if (parsed.selectedHero.arcadeCoinsEarnedToday === undefined) parsed.selectedHero.arcadeCoinsEarnedToday = 0;
          if (!parsed.selectedHero.arcadeCoinsLastDate) parsed.selectedHero.arcadeCoinsLastDate = '';
        }

        // Overlay lightweight view-navigation state persisted by navigate()
        this._applyPersistedViewState(parsed);

        // Never restore to parent_portal or parent_studio while locked on reload
        if (parsed.activeView === 'parent_portal' || parsed.activeView === 'parent_studio') {
          parsed.activeView = 'dashboard';
        }
        parsed.parentUnlocked = false;

        if (!parsed.taskCompletionLogs || !Array.isArray(parsed.taskCompletionLogs)) {
          parsed.taskCompletionLogs = [];
        }
        if (!parsed.movementSessionHistory || !Array.isArray(parsed.movementSessionHistory)) {
          parsed.movementSessionHistory = [];
        }
        if (!parsed.dentalBadges || !Array.isArray(parsed.dentalBadges)) {
          parsed.dentalBadges = ['enamel_guardian'];
        }
        if (!parsed.dentalBattleHistory || !Array.isArray(parsed.dentalBattleHistory)) {
          parsed.dentalBattleHistory = [];
        }
        if (!parsed.activeExpeditions || !Array.isArray(parsed.activeExpeditions)) {
          parsed.activeExpeditions = [];
        }
        if (!parsed.expeditionHistory || !Array.isArray(parsed.expeditionHistory)) {
          parsed.expeditionHistory = [];
        }
        if (!parsed.aiQuests || !Array.isArray(parsed.aiQuests)) {
          parsed.aiQuests = [];
        }
        if (!parsed.heroAiQuestsMap || typeof parsed.heroAiQuestsMap !== 'object') {
          parsed.heroAiQuestsMap = {};
        }
        if (parsed.selectedHero) {
          const sHeroId = parsed.selectedHero.id;
          if (!parsed.selectedHero.aiQuests || !Array.isArray(parsed.selectedHero.aiQuests) || parsed.selectedHero.aiQuests.length === 0) {
            parsed.selectedHero.aiQuests = parsed.heroAiQuestsMap?.[sHeroId] || parsed.aiQuests || [];
          }
        }
        if (parsed.heroes && parsed.heroes.length > 0) {
          parsed.heroes.forEach((h) => {
            if (!h.aiQuests || !Array.isArray(h.aiQuests) || h.aiQuests.length === 0) {
              h.aiQuests = parsed.heroAiQuestsMap?.[h.id] || [];
            }
          });
        }
        if (!parsed.heroHQ || typeof parsed.heroHQ !== 'object') {
          parsed.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
        } else {
          parsed.heroHQ = {
            ...defaultState.heroHQ,
            ...parsed.heroHQ,
            equippedFurniture: {
              ...defaultState.heroHQ.equippedFurniture,
              ...(parsed.heroHQ.equippedFurniture || {})
            },
            unlockedFurnitureIds: Array.isArray(parsed.heroHQ.unlockedFurnitureIds)
              ? Array.from(new Set([...defaultState.heroHQ.unlockedFurnitureIds, ...parsed.heroHQ.unlockedFurnitureIds]))
              : [...defaultState.heroHQ.unlockedFurnitureIds],
            furnitureOwners: (parsed.heroHQ.furnitureOwners && typeof parsed.heroHQ.furnitureOwners === 'object')
              ? { ...parsed.heroHQ.furnitureOwners }
              : {},
            featuredTrophyIds: Array.isArray(parsed.heroHQ.featuredTrophyIds)
              ? parsed.heroHQ.featuredTrophyIds
              : [...defaultState.heroHQ.featuredTrophyIds]
          };
        }
        if (!parsed.unlockedArtifacts || !Array.isArray(parsed.unlockedArtifacts)) {
          parsed.unlockedArtifacts = [];
        }
        if (!parsed.expeditionModal) {
          parsed.expeditionModal = { isOpen: false, selectedPetId: null, selectedBiomeId: 'fern_woods', selectedDuration: 15, snackPacked: false, activeTab: 'dispatch' };
        }
        if (!parsed.pendingGiftCrates || !Array.isArray(parsed.pendingGiftCrates)) {
          parsed.pendingGiftCrates = [];
        } else {
          parsed.pendingGiftCrates = sanitizePendingGiftCrates(parsed.pendingGiftCrates);
        }
        if (!parsed.pendingBounties || !Array.isArray(parsed.pendingBounties)) {
          parsed.pendingBounties = [];
        }
        const deletedInSave = new Set(Array.isArray(parsed.deletedCustomItemIds) ? parsed.deletedCustomItemIds : []);

        if (!parsed.parentCustomWeapons || !Array.isArray(parsed.parentCustomWeapons)) {
          parsed.parentCustomWeapons = [];
        }
        parsed.parentCustomWeapons = parsed.parentCustomWeapons.filter(item => item && !deletedInSave.has(item.id));
        parsed.parentCustomWeapons.forEach(item => {
          if (item && item.id) {
            const cat = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
            if (Array.isArray(cat) && !cat.some(w => w.id === item.id)) {
              cat.unshift(item);
            }
            if (parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
              const inDigital = parsed.digitalGear.some(g => g.id === item.id);
              if (!inDigital) {
                parsed.digitalGear.unshift(item);
              }
            }
          }
        });

        if (!parsed.parentCustomGear || !Array.isArray(parsed.parentCustomGear)) {
          parsed.parentCustomGear = [];
        }
        parsed.parentCustomGear = parsed.parentCustomGear.filter(item => item && !deletedInSave.has(item.id));
        // Hydrate parent custom gear into PET_GEAR_CATALOG (if loaded) and digitalGear
        const _petGearCat = _getPetGearCatalog();
        parsed.parentCustomGear.forEach(item => {
          if (item && item.socket && _petGearCat[item.socket]) {
            const inCatalog = _petGearCat[item.socket].some(g => g.id === item.id);
            if (!inCatalog) {
              _petGearCat[item.socket].unshift(item);
            }
          }
          if (item && parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
            const inDigital = parsed.digitalGear.some(g => g.id === item.id);
            if (!inDigital) {
              parsed.digitalGear.unshift(item);
            }
          }
        });

        if (!parsed.parentCustomFurniture || !Array.isArray(parsed.parentCustomFurniture)) {
          parsed.parentCustomFurniture = [];
        }
        parsed.parentCustomFurniture = parsed.parentCustomFurniture.filter(item => item && !deletedInSave.has(item.id));
        const _furnItems = _getFurnitureItems();
        parsed.parentCustomFurniture.forEach(item => {
          if (item && item.id) {
            if (_furnItems.length > 0 && !_furnItems.some(f => f.id === item.id)) {
              _furnItems.unshift(item);
            }
            if (parsed.heroHQ && Array.isArray(parsed.heroHQ.unlockedFurnitureIds)) {
              if (!parsed.heroHQ.unlockedFurnitureIds.includes(item.id)) {
                parsed.heroHQ.unlockedFurnitureIds.push(item.id);
              }
            }
          }
        });

        if (!parsed.parentCustomToys || !Array.isArray(parsed.parentCustomToys)) {
          parsed.parentCustomToys = [];
        }
        parsed.parentCustomToys = parsed.parentCustomToys.filter(item => item && !deletedInSave.has(item.id));

        if (!parsed.parentCustomFood || !Array.isArray(parsed.parentCustomFood)) {
          parsed.parentCustomFood = [];
        }
        parsed.parentCustomFood = parsed.parentCustomFood.filter(item => item && !deletedInSave.has(item.id));
        parsed.parentCustomFood.forEach(item => {
          if (item && item.id) {
            const cat = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
            if (Array.isArray(cat) && !cat.some(w => w.id === item.id)) {
              cat.unshift(item);
            }
            if (parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
              const inDigital = parsed.digitalGear.some(g => g.id === item.id);
              if (!inDigital) {
                parsed.digitalGear.unshift(item);
              }
            }
          }
        });

        if (!parsed.parentCustomBosses || !Array.isArray(parsed.parentCustomBosses)) {
          parsed.parentCustomBosses = [];
        }
        parsed.parentCustomBosses = parsed.parentCustomBosses.filter(boss => boss && !deletedInSave.has(boss.id));
        const _hygieneBosses = _getHygieneBosses();
        parsed.parentCustomBosses.forEach(boss => {
          if (boss && boss.id && _hygieneBosses.length > 0) {
            const inBosses = _hygieneBosses.some(b => b.id === boss.id);
            if (!inBosses) {
              _hygieneBosses.unshift(boss);
            }
          }
        });

        // Determine currently pending task IDs so we only preserve pending flags for active requests
        const pendingTaskIds = new Set(
          (parsed.pendingApprovals || [])
            .filter((r) => r.status === 'pending')
            .map((r) => r.taskId)
        );

        // Upgrade habit & chore icons to ensure Material Symbols render with zero broken images
        // and sanitize legacy permanent lockouts so routines are repeatable
        if (parsed.habitIslands) {
          parsed.habitIslands.forEach((h) => {
            if (!h) return;
            this.normalizeHabitIsland(h);
            const def = HABIT_ISLANDS.find((d) => d.id === h.id);
            if (def) {
              h.icon = def.icon;
            }
            if (h.coins === undefined && h.tokens !== undefined) {
              const migratedCoins = Number(h.tokens);
              if (Number.isFinite(migratedCoins)) h.coins = migratedCoins;
            }
            if (h.xp === undefined) {
              h.xp = def?.xp ?? 15;
            }
            if (h.desc === undefined && (h.subtitle || def?.desc)) {
              h.desc = h.subtitle || def.desc;
            }
            delete h.image;
            if (!pendingTaskIds.has(h.id)) {
              h.completed = false;
              h.pointsApproved = false;
            }
          });
          HABIT_ISLANDS.forEach((def) => {
            if (!parsed.habitIslands.some((h) => h.id === def.id)) {
              parsed.habitIslands.push({ ...def });
            }
          });
          const tbHabit = parsed.habitIslands.find((h) => h.id === 'toothbrush_adventure_battle');
          if (tbHabit && parsed.parentSettings) {
            if (parsed.parentSettings.toothbrushBattleTokens !== undefined) {
              tbHabit.coins = Number(parsed.parentSettings.toothbrushBattleTokens);
            }
            if (parsed.parentSettings.toothbrushBattlePoints !== undefined) {
              tbHabit.points = Number(parsed.parentSettings.toothbrushBattlePoints);
            }
          }
        } else {
          parsed.habitIslands = HABIT_ISLANDS;
        }

        if (parsed.taskForest) {
          parsed.taskForest.forEach((t) => {
            const def = ROUTINES.find((d) => d.id === t.id);
            if (def) {
              t.icon = def.icon;
            }
            delete t.image;
            if (!pendingTaskIds.has(t.id)) {
              t.completed = false;
              t.pointsApproved = false;
            }
          });
        } else {
          parsed.taskForest = ROUTINES;
        }

        if (!parsed.household) {
          parsed.household = { ...defaultState.household };
        }
        if (!parsed.household.parents || !Array.isArray(parsed.household.parents)) {
          parsed.household.parents = [];
          parsed.household.parentUids = [];
          parsed.household.parentEmails = [];
        }

        // Check if a persistent link session exists in localStorage
        let persistentCode = null;
        try {
          if (typeof localStorage !== 'undefined') {
            const rawSession = localStorage.getItem('stitch_persistent_link_session');
            if (rawSession) {
              const session = JSON.parse(rawSession);
              // A link to a retired shared code is not this device's household.
              persistentCode = usableHouseholdCode(session?.householdCode) || null;
            }
          }
        } catch (err) {
          reportError(err, { service: 'store', op: 'parsePersistentLinkSession' });
        }

        // A stored retired shared code means "no household": drop it so nothing
        // below syncs, joins or links to it. Local heroes/progress are kept.
        if (!usableHouseholdCode(parsed.household.syncCode)) {
          parsed.household.syncCode = '';
        }
        if (persistentCode && !parsed.household.syncCode) {
          parsed.household.syncCode = persistentCode;
        }

        // Identify whether this device has an active household configured
        const currentCode = usableHouseholdCode(parsed.household?.syncCode) || persistentCode || '';

        const myDeviceId = typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null;
        const isDeviceRevoked = Boolean(
          parsed.isDeviceRevoked === true ||
          (myDeviceId && (
            parsed.devices?.[myDeviceId]?.revoked === true ||
            (Array.isArray(parsed.revokedDeviceIds) && parsed.revokedDeviceIds.includes(myDeviceId))
          ))
        );

        if (parsed.household?.parentUser?.isAnonymous) {
          delete parsed.household.parentUser;
        }

        const isExistingHousehold = !isDeviceRevoked && isExistingActiveHousehold(parsed);

        if (isExistingHousehold) {
          parsed.isAuthenticated = true;
          parsed.isHouseholdConfigured = true;
          parsed.householdSetupStep = 'ready';
          parsed.isDeviceRevoked = false;
          // No usable code (none, or the retired shared one) keeps the device's
          // heroes and progress running local-only until a parent creates a
          // household or joins one by code. Never fall back to a shared code.
          parsed.household.syncCode = currentCode;
          if (!parsed.household.name || !parsed.household.name.trim()) {
            parsed.household.name = 'The Hero Family';
          }
        } else {
          // Unauthenticated, unconfigured visitor, or revoked device: show Landing Auth Wall
          parsed.isAuthenticated = false;
          parsed.isHouseholdConfigured = false;
          parsed.householdSetupStep = 'auth';
          parsed.household.syncCode = '';
          if (parsed.household?.parentUser?.isAnonymous) {
            delete parsed.household.parentUser;
          }
          if (isDeviceRevoked) {
            parsed.isDeviceRevoked = true;
          }
        }

        if (!parsed.petStreakShield) {
          parsed.petStreakShield = { ...defaultState.petStreakShield };
        }
        if (!parsed.equippedPetGearSlots || typeof parsed.equippedPetGearSlots !== 'object') {
          parsed.equippedPetGearSlots = { ...defaultState.equippedPetGearSlots };
        }
        if (!parsed.equippedPetGearMap || typeof parsed.equippedPetGearMap !== 'object') {
          parsed.equippedPetGearMap = { ...defaultState.equippedPetGearMap };
        }
        if (!parsed.customGearDyesMap || typeof parsed.customGearDyesMap !== 'object') {
          parsed.customGearDyesMap = { ...defaultState.customGearDyesMap };
        }
        if (!parsed.savedHeroCards || !Array.isArray(parsed.savedHeroCards)) {
          parsed.savedHeroCards = [];
        }
        if (!parsed.activeRunwayModal) {
          parsed.activeRunwayModal = { isOpen: false, petId: null, currentPose: 'idle' };
        }
        if (!parsed.petLockerModal) {
          parsed.petLockerModal = { isOpen: false, petId: null };
        }
        if (!parsed.gameMasteryMap || typeof parsed.gameMasteryMap !== 'object') {
          parsed.gameMasteryMap = {};
        }
        if (!parsed.bedtimeSanctuaryState) {
          parsed.bedtimeSanctuaryState = createDefaultBedtimeSanctuaryState();
        } else {
          parsed.bedtimeSanctuaryState = this._normalizeBedtimeSanctuarySession(parsed.bedtimeSanctuaryState);
        }
        this._loadBedtimeSessions(parsed);
        if (!parsed.bedtimeStoryLibrary || !Array.isArray(parsed.bedtimeStoryLibrary)) {
          parsed.bedtimeStoryLibrary = [];
        }
        if (!parsed.parentSettings || typeof parsed.parentSettings !== 'object') {
          parsed.parentSettings = { ...defaultState.parentSettings };
        }
        if (typeof parsed.parentSettings.pinConfigured !== 'boolean') {
          const savedPin = String(parsed.parentSettings.pin ?? '').trim();
          parsed.parentSettings.pinConfigured = savedPin.length > 0 && savedPin !== '1234';
        }
        if (!Array.isArray(parsed.parentSettings.companionPhrases) || parsed.parentSettings.companionPhrases.length === 0) {
          parsed.parentSettings.companionPhrases = Array.isArray(parsed.companionPhrases) && parsed.companionPhrases.length > 0
            ? parsed.companionPhrases
            : DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
        }
        delete parsed.companionPhrases;
        parsed.parentSettings.storyControls = normalizeStoryControls(parsed.parentSettings.storyControls);
        parsed.mealPlan = normalizeMealPlan(parsed.mealPlan);
        parsed.parentSettings.storySafetyLog = normalizeSafetyLog(parsed.parentSettings.storySafetyLog);
        if (!parsed.parentSettings.fieldStamps || typeof parsed.parentSettings.fieldStamps !== 'object') {
          parsed.parentSettings.fieldStamps = {};
        }
        // The voice persona used to live (unused) in liveRex.voiceName.
        if (!parsed.parentSettings.rexVoice) {
          parsed.parentSettings.rexVoice = getRexVoicePersona(parsed.liveRex?.voiceName).id;
        }

        // Progressive Starter Dashboard migration:
        // Reconcile monotonically so any household with task history or earned
        // progress promotes to 'completed' (even if 'first_quest' was stored),
        // while brand-new households with zero progress stay in 'first_quest'.
        if (!parsed.household || typeof parsed.household !== 'object') {
          parsed.household = { ...defaultState.household };
        }
        delete parsed.onboardingStage;
        const promotedOnboarding = this.reconcileOnboardingStage({
          targetState: parsed,
          incomingStage: savedOnboardingStage
        });

        delete parsed.activeHygieneReminder;
        const loaded = this._attachEphemeralPreviewAccessors({ ...defaultState, ...parsed });
        this.state = loaded;
        this.reconcileCatalogsAndHeroFields(this.state);
        this.migrateLegacyPetGearState(this.state);
        if (promotedOnboarding) {
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(this.state));
            }
          } catch (e) {
            console.warn('Could not persist promoted onboardingStage on loadState:', e);
          }
        }
        return this.state;
      }
    } catch (e) {
      console.warn('Failed to load store state', e);
    }
    const fallback = this._attachEphemeralPreviewAccessors(JSON.parse(JSON.stringify(defaultState)));
    this._applyPersistedViewState(fallback);
    if (fallback.activeView === 'parent_portal') {
      fallback.activeView = 'dashboard';
    }
    this.state = fallback;
    this.reconcileCatalogsAndHeroFields(this.state);
    return this.state;
  }

  _attachEphemeralPreviewAccessors(stateObj) {
    if (!stateObj || typeof stateObj !== 'object') return stateObj;
    delete stateObj.isPreviewMode;
    delete stateObj.previewSignUpPrompt;
    Object.defineProperties(stateObj, {
      isPreviewMode: {
        enumerable: false,
        configurable: true,
        get: () => Boolean(this._isPreviewMode),
        set: (val) => {
          this._isPreviewMode = Boolean(val);
        }
      },
      previewSignUpPrompt: {
        enumerable: false,
        configurable: true,
        get: () => this._previewSignUpPrompt || null,
        set: (val) => {
          this._previewSignUpPrompt = val || null;
        }
      }
    });
    return stateObj;
  }

  reloadState() {
    return this.loadState();
  }

  getOnboardingStage() {
    const heroStage = this.state?.selectedHero?.onboardingStage;
    if (heroStage === 'completed' || heroStage === 'first_quest') {
      return heroStage;
    }
    return this.state?.household?.onboardingStage === 'completed' ? 'completed' : 'first_quest';
  }

  isOnboardingFirstQuest() {
    return this.getOnboardingStage() === 'first_quest';
  }

  /**
   * Monotonically reconcile household and per-hero onboardingStage ('first_quest' -> 'completed').
   * Never reverts a completed household or hero back to 'first_quest', while preserving
   * explicit per-hero 'first_quest' siblings that have no earned progress or task history.
   * Returns true if household or any hero onboardingStage transitioned to 'completed'.
   */
  reconcileOnboardingStage({ targetState = this.state, incomingStage = null, persist = false, notify = false } = {}) {
    if (!targetState || typeof targetState !== 'object') return false;
    if (!targetState.household || typeof targetState.household !== 'object') {
      targetState.household = { ...defaultState.household };
    }
    const previousStage = targetState.household.onboardingStage;
    const isAlreadyCompleted = previousStage === 'completed';
    const nextStage = (
      isAlreadyCompleted ||
      incomingStage === 'completed' ||
      hasHouseholdOnboardingProgress(targetState)
    ) ? 'completed' : 'first_quest';

    targetState.household.onboardingStage = nextStage;
    let promoted = !isAlreadyCompleted && nextStage === 'completed';

    const heroesList = Array.isArray(targetState.heroes) ? targetState.heroes : [];
    const selectedHeroId = targetState.selectedHero?.id || null;
    const isSingleHero = heroesList.length <= 1;
    const householdCompleted = nextStage === 'completed';

    const hasHeroProgress = (hero, isSelectedHero) => {
      if (!hero || typeof hero !== 'object') return false;
      if (hasHeroEarnedProgress(hero)) return true;
      const heroId = hero.id;
      const matchesEntry = (entry) => {
        if (!entry || typeof entry !== 'object') return false;
        if (entry.heroId) return Boolean(heroId && entry.heroId === heroId);
        return isSingleHero || isSelectedHero;
      };
      if (
        (Array.isArray(targetState.taskCompletionLogs) && targetState.taskCompletionLogs.some(matchesEntry)) ||
        (Array.isArray(targetState.taskLedgerLogs) && targetState.taskLedgerLogs.some(matchesEntry)) ||
        (Array.isArray(targetState.pendingApprovals) && targetState.pendingApprovals.some(matchesEntry)) ||
        (Array.isArray(targetState.dentalBattleHistory) && targetState.dentalBattleHistory.some(matchesEntry))
      ) {
        return true;
      }
      if (isSelectedHero) {
        if (
          (Array.isArray(targetState.habitIslands) && targetState.habitIslands.some((h) => h && h.completed)) ||
          (Array.isArray(targetState.taskForest) && targetState.taskForest.some((t) => t && t.completed))
        ) {
          return true;
        }
      }
      return false;
    };

    const isUntouchedDefaultPlaceholder = (hero) => Boolean(
      hero &&
      hero.id === 'hero_1' &&
      hero.hasCompletedOnboarding === false &&
      (!hero.name || hero.name === 'Little Hero')
    );

    const explicitHouseholdCompleted = isAlreadyCompleted || incomingStage === 'completed';

    heroesList.forEach((h) => {
      if (!h || typeof h !== 'object') return;
      const prevHeroStage = h.onboardingStage;
      if (prevHeroStage === 'completed') return;
      const isPlaceholder = isUntouchedDefaultPlaceholder(h);
      const isExplicitFirstQuest = prevHeroStage === 'first_quest' && !isPlaceholder;
      if (isExplicitFirstQuest) return;
      const isSelected = Boolean(selectedHeroId && h.id === selectedHeroId);
      if (hasHeroProgress(h, isSelected) || explicitHouseholdCompleted || (isPlaceholder && householdCompleted)) {
        h.onboardingStage = 'completed';
        promoted = true;
      } else {
        h.onboardingStage = 'first_quest';
      }
    });

    if (targetState.selectedHero && typeof targetState.selectedHero === 'object') {
      const sel = targetState.selectedHero;
      const prevSelStage = sel.onboardingStage;
      const matchingHero = heroesList.find((h) => h && h.id === sel.id);
      if (prevSelStage === 'completed') {
        if (matchingHero && matchingHero.onboardingStage !== 'completed') {
          matchingHero.onboardingStage = 'completed';
        }
      } else {
        const isSelPlaceholder = isUntouchedDefaultPlaceholder(sel);
        const isExplicitSelFirstQuest = prevSelStage === 'first_quest' && !isSelPlaceholder;
        if (matchingHero?.onboardingStage === 'completed') {
          sel.onboardingStage = 'completed';
          promoted = true;
        } else if (!isExplicitSelFirstQuest) {
          if (matchingHero && matchingHero.onboardingStage === 'first_quest') {
            sel.onboardingStage = 'first_quest';
          } else if (hasHeroProgress(sel, true) || explicitHouseholdCompleted || (isSelPlaceholder && householdCompleted)) {
            sel.onboardingStage = 'completed';
            if (matchingHero && matchingHero.onboardingStage !== 'completed') {
              matchingHero.onboardingStage = 'completed';
            }
            promoted = true;
          } else {
            sel.onboardingStage = 'first_quest';
          }
        }
      }
    }

    if (promoted && persist) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(targetState));
          if (targetState === this.state) {
            this._domainPersistDirty = false;
            this._clearPendingPersistTimers();
          }
        }
      } catch (e) {
        console.warn('Could not persist promoted onboardingStage to localStorage:', e);
      }
    }

    if (promoted && notify) {
      this.notify();
    }

    return promoted;
  }

  // Idempotently seed missing starter habits/routines for chosen focus habits without
  // duplicating existing entries or overwriting custom parent-edited chores.
  _seedFocusHabitStarterQuests(focusHabits) {
    if (!this.state || !Array.isArray(focusHabits) || focusHabits.length === 0) return false;
    if (!Array.isArray(this.state.habitIslands)) this.state.habitIslands = [];
    if (!Array.isArray(this.state.taskForest)) this.state.taskForest = [];

    let seeded = false;
    for (const slug of focusHabits) {
      const mapping = FOCUS_HABIT_STARTER_QUEST_MAP[slug];
      if (!mapping) continue;

      const existingAll = [...this.state.habitIslands, ...this.state.taskForest];
      const alreadyPresent = existingAll.some(
        (item) =>
          item &&
          (item.id === mapping.id || matchFocusHabit(item, [slug], { getTaskAliasGroup }) === slug)
      );
      if (alreadyPresent) continue;

      const catalog = mapping.zone === 'taskForest' ? ROUTINES : HABIT_ISLANDS;
      const template = catalog.find((entry) => entry && entry.id === mapping.id);
      if (!template) continue;

      if (mapping.zone === 'taskForest') {
        this.state.taskForest.push({ ...template });
      } else {
        this.state.habitIslands.push({ ...template });
      }
      seeded = true;
    }

    if (seeded) {
      this.markDomainDirty('habits');
    }
    return seeded;
  }

  // Complete onboarding:
  // - With a wizard payload (additional hero setup): saves the hero's profile and marks
  //   hero.hasCompletedOnboarding = true without mutating household.onboardingStage.
  // - Without a wizard payload (first quest completed / "Explore all activities"):
  //   transitions household.onboardingStage to 'completed'.
  completeOnboarding({ name, avatar, gameDifficulty, readingLevel, focusHabits, interests, petId, save = true } = {}) {
    if (!this.state) return;
    if (!this.state.household || typeof this.state.household !== 'object') {
      this.state.household = { ...defaultState.household };
    }

    const hasWizardPayload =
      name !== undefined ||
      avatar !== undefined ||
      gameDifficulty !== undefined ||
      readingLevel !== undefined ||
      focusHabits !== undefined ||
      interests !== undefined ||
      petId !== undefined;

    const hero = (this.state.heroes || []).find((h) => h.id === this.state.selectedHero?.id) || this.state.selectedHero;

    if (hasWizardPayload) {
      if (!hero) return;
      const trimmedName = typeof name === 'string' ? name.trim() : '';
      if (trimmedName) {
        hero.name = trimmedName;
        this.state.selectedHero.name = trimmedName;
      }
      if (avatar) {
        hero.avatar = avatar;
        this.state.selectedHero.avatar = avatar;
      }
      if (interests !== undefined) {
        const cleanInterests = sanitizeInterests(interests);
        hero.interests = cleanInterests;
        this.state.selectedHero.interests = [...cleanInterests];
      }
      if (focusHabits !== undefined) {
        const cleanHabits = sanitizeFocusHabits(focusHabits);
        hero.focusHabits = cleanHabits;
        this.state.selectedHero.focusHabits = [...cleanHabits];
        this._seedFocusHabitStarterQuests(cleanHabits);
      }
      const validDiff = gameDifficulty && ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : null;
      const validReading = typeof readingLevel === 'string' && ['pre_reader', 'early', 'independent'].includes(readingLevel.trim().toLowerCase())
        ? sanitizeReadingLevel(readingLevel)
        : null;
      if (validDiff || validReading) {
        const nextReading = validReading || difficultyToReadingLevel(validDiff);
        const nextDiff = validDiff || readingLevelToDifficulty(nextReading);
        const nextAgeBand = readingLevelToAgeBand(nextReading);
        const nextBookLevel = readingLevelToBookLevel(nextReading);
        hero.gameDifficulty = nextDiff;
        hero.readingLevel = nextReading;
        hero.storyProfile = normalizeStoryProfile({ ...normalizeStoryProfile(hero.storyProfile), ageBand: nextAgeBand });
        hero.storyAgeBandOverride = false;
        const nextLib = normalizePictureBookLibrary(
          { ...(hero.pictureBookLibrary || {}), preferredLevel: String(nextBookLevel), readAlongOnly: nextBookLevel === 1 },
          hero
        );
        hero.pictureBookLibrary = nextLib;
        this.state.selectedHero.gameDifficulty = nextDiff;
        this.state.selectedHero.readingLevel = nextReading;
        this.state.selectedHero.storyProfile = { ...hero.storyProfile };
        this.state.selectedHero.storyAgeBandOverride = false;
        this.state.selectedHero.pictureBookLibrary = {
          ...nextLib,
          savedSlugs: [...nextLib.savedSlugs],
          recentlyOpened: nextLib.recentlyOpened.map((item) => ({ ...item }))
        };
      }
      hero.hasCompletedOnboarding = true;
      this.state.selectedHero.hasCompletedOnboarding = true;

      if (petId) {
        this.batch(() => {
          this.choosePet(String(petId), 'starter');
        });
        if (save) {
          this.flushPendingLocalSave();
        }
        return;
      }
      if (save) {
        this.saveState();
        this.flushPendingLocalSave();
      }
      return;
    }

    const wasStageCompleted = this.getOnboardingStage() === 'completed';
    if (hero) {
      hero.onboardingStage = 'completed';
    }
    if (this.state.selectedHero) {
      this.state.selectedHero.onboardingStage = 'completed';
    }
    this.state.household.onboardingStage = 'completed';

    if (!wasStageCompleted && save) {
      this.saveState();
    }
  }

  _getActiveHeroForMirror(stateObj = this.state) {
    if (!stateObj) return null;
    if (stateObj.selectedHero) return stateObj.selectedHero;
    return (Array.isArray(stateObj.heroes) && stateObj.heroes[0]) || null;
  }

  _ensureHeroHygieneFields(hero, legacyState = null) {
    if (!hero || typeof hero !== 'object') return hero;
    if (hero.sparks === undefined) hero.sparks = 0;
    if (hero.evolutionSparks === undefined) hero.evolutionSparks = hero.sparks;
    if (!hero.petSparkMap || typeof hero.petSparkMap !== 'object' || Array.isArray(hero.petSparkMap)) {
      hero.petSparkMap = {};
    }
    if (!Array.isArray(hero.dentalBadges)) {
      hero.dentalBadges = (legacyState && Array.isArray(legacyState.dentalBadges) && legacyState.dentalBadges.length > 0)
        ? [...legacyState.dentalBadges]
        : ['enamel_guardian'];
    } else if (!hero.dentalBadges.includes('enamel_guardian')) {
      hero.dentalBadges.unshift('enamel_guardian');
    }
    if (!Array.isArray(hero.dentalBattleHistory)) {
      hero.dentalBattleHistory = (legacyState && Array.isArray(legacyState.dentalBattleHistory))
        ? [...legacyState.dentalBattleHistory]
        : [];
    }
    if (!hero.cleanseAlbum || typeof hero.cleanseAlbum !== 'object' || Array.isArray(hero.cleanseAlbum)) {
      hero.cleanseAlbum = {};
    }
    if (!hero.brushStreakData || typeof hero.brushStreakData !== 'object' || Array.isArray(hero.brushStreakData)) {
      hero.brushStreakData = { count: Number(hero.brushStreak) || 0, lastDate: null, morningDate: null, eveningDate: null };
    } else {
      hero.brushStreakData = {
        count: Number(hero.brushStreakData.count) || 0,
        lastDate: hero.brushStreakData.lastDate || null,
        morningDate: hero.brushStreakData.morningDate || null,
        eveningDate: hero.brushStreakData.eveningDate || null
      };
    }
    if (!hero.weeklyChallenges || typeof hero.weeklyChallenges !== 'object' || Array.isArray(hero.weeklyChallenges)) {
      hero.weeklyChallenges = {};
    }
    if (!Array.isArray(hero.unlockedTrophyIds)) {
      hero.unlockedTrophyIds = ['rookie_hero_crest'];
    } else if (!hero.unlockedTrophyIds.includes('rookie_hero_crest')) {
      hero.unlockedTrophyIds.unshift('rookie_hero_crest');
    }
    if (!Array.isArray(hero.featuredTrophyIds)) {
      hero.featuredTrophyIds = (legacyState && Array.isArray(legacyState.heroHQ?.featuredTrophyIds))
        ? [...legacyState.heroHQ.featuredTrophyIds]
        : ['rookie_hero_crest'];
    }
    if (!Array.isArray(hero.colosseumBossesDefeated)) {
      const legacyBosses = legacyState?.hygieneBattle?.colosseumBossesDefeated || legacyState?.bossColosseum?.bossesDefeated;
      hero.colosseumBossesDefeated = Array.isArray(legacyBosses) ? [...legacyBosses] : [];
    }
    if (hero.lastBossId === undefined) hero.lastBossId = null;
    if (!Array.isArray(hero.bossRotationQueue)) hero.bossRotationQueue = [];
    if (hero.lastBrushedMorning === undefined) {
      hero.lastBrushedMorning = legacyState?.lastBrushedMorning ?? null;
    }
    if (hero.lastBrushedEvening === undefined) {
      hero.lastBrushedEvening = legacyState?.lastBrushedEvening ?? null;
    }
    if (hero.brushStreak === undefined) {
      hero.brushStreak = Number(hero.brushStreakData.count) || 0;
    }
    if (!hero.dentalHabits || typeof hero.dentalHabits !== 'object') {
      hero.dentalHabits = { morningBrushDate: null, bedtimeBrushDate: null };
    }
    if (!Array.isArray(hero.hazardRotationQueue)) hero.hazardRotationQueue = [];
    if (hero.lastHazardId === undefined) hero.lastHazardId = null;
    if (hero.flawlessZonesBest === undefined) hero.flawlessZonesBest = 0;
    return hero;
  }

  _normalizeHeroWorldMapProgress(raw, legacyMap = null) {
    const def = createDefaultHeroWorldMapProgress();
    const hasRaw = Boolean(raw && typeof raw === 'object' && !Array.isArray(raw));
    const src = hasRaw ? raw : (legacyMap && typeof legacyMap === 'object' ? legacyMap : {});

    const discoveredSecrets = Array.isArray(src.discoveredSecrets)
      ? Array.from(new Set(src.discoveredSecrets.filter(Boolean)))
      : [];

    const legacyUnlockedChestIds = (!hasRaw && legacyMap && Array.isArray(legacyMap.parentHiddenChests))
      ? legacyMap.parentHiddenChests.filter((c) => c && c.id && c.unlocked).map((c) => c.id)
      : [];
    const unlockedChestIds = Array.from(new Set([
      ...(Array.isArray(src.unlockedChestIds) ? src.unlockedChestIds.filter(Boolean) : []),
      ...legacyUnlockedChestIds
    ]));

    const legacyClaimedLandmarkIds = (!hasRaw && legacyMap && Array.isArray(legacyMap.customLandmarks))
      ? legacyMap.customLandmarks.filter((l) => l && l.id && l.claimed).map((l) => l.id)
      : [];
    const claimedLandmarkIds = Array.from(new Set([
      ...(Array.isArray(src.claimedLandmarkIds) ? src.claimedLandmarkIds.filter(Boolean) : []),
      ...legacyClaimedLandmarkIds
    ]));

    const landmarkInteractionCounts = {};
    if (src.landmarkInteractionCounts && typeof src.landmarkInteractionCounts === 'object' && !Array.isArray(src.landmarkInteractionCounts)) {
      Object.entries(src.landmarkInteractionCounts).forEach(([k, v]) => {
        if (k) landmarkInteractionCounts[k] = Math.max(0, Number(v) || 0);
      });
    }
    if (!hasRaw && legacyMap && Array.isArray(legacyMap.customLandmarks)) {
      legacyMap.customLandmarks.forEach((l) => {
        if (l && l.id && Number(l.interactedCount) > 0) {
          landmarkInteractionCounts[l.id] = Math.max(
            landmarkInteractionCounts[l.id] || 0,
            Number(l.interactedCount) || 0
          );
        }
      });
    }

    const rawToyBox = (src.toyBoxInteractions && typeof src.toyBoxInteractions === 'object')
      ? src.toyBoxInteractions
      : {};

    return {
      discoveredSecrets,
      unlockedChestIds,
      claimedLandmarkIds,
      landmarkInteractionCounts,
      season: src.season || src.islandSeason || def.season,
      islandTimeOverride: src.islandTimeOverride !== undefined ? src.islandTimeOverride : def.islandTimeOverride,
      bedtimeLullabyActive: Boolean(src.bedtimeLullabyActive),
      toyBoxInteractions: {
        applesHarvested: Math.max(0, Number(rawToyBox.applesHarvested) || 0),
        waterfallSplashes: Math.max(0, Number(rawToyBox.waterfallSplashes) || 0),
        chimesPlayed: Math.max(0, Number(rawToyBox.chimesPlayed) || 0)
      }
    };
  }

  _normalizeHeroHQRecord(raw, legacyHQ = null, fallbackFeatured = null, authoritativeHq = null) {
    const def = createDefaultHeroHQRecord();
    const hasRaw = Boolean(raw && typeof raw === 'object' && !Array.isArray(raw));
    const hasAuth = Boolean(authoritativeHq && typeof authoritativeHq === 'object' && !Array.isArray(authoritativeHq));
    const src = hasRaw
      ? raw
      : (hasAuth
        ? {
            themeId: authoritativeHq.activeTheme || authoritativeHq.themeId,
            isNightMode: authoritativeHq.isNightMode,
            equippedFurniture: authoritativeHq.placedFurniture || authoritativeHq.equippedFurniture,
            featuredTrophyIds: authoritativeHq.featuredTrophyIds
          }
        : (legacyHQ && typeof legacyHQ === 'object' ? legacyHQ : {}));

    const srcEquipped = (src.equippedFurniture && typeof src.equippedFurniture === 'object')
      ? src.equippedFurniture
      : ((src.placedFurniture && typeof src.placedFurniture === 'object') ? src.placedFurniture : {});
    const srcUnlocked = Array.isArray(src.unlockedFurnitureIds)
      ? src.unlockedFurnitureIds.filter(Boolean)
      : [];
    const srcFeatured = Array.isArray(src.featuredTrophyIds)
      ? [...src.featuredTrophyIds]
      : (Array.isArray(fallbackFeatured) ? [...fallbackFeatured] : [...def.featuredTrophyIds]);

    const normalized = {
      themeId: src.themeId || src.activeTheme || src.hqTheme || def.themeId,
      isNightMode: Boolean(src.isNightMode),
      equippedFurniture: {
        ...DEFAULT_HERO_HQ_EQUIPPED_FURNITURE,
        ...srcEquipped
      },
      unlockedFurnitureIds: Array.from(new Set([
        ...DEFAULT_HERO_HQ_UNLOCKED_FURNITURE,
        ...srcUnlocked
      ])),
      featuredTrophyIds: srcFeatured
    };
    if (src.hqTheme !== undefined) {
      normalized.hqTheme = src.hqTheme;
    }
    return normalized;
  }

  // Furniture a kid bought out of the old shared HQ, read from its furnitureOwners
  // map, so a brother or sister keeps what they paid for when the shared HQ moves
  // to heroes[0] (the old household-wide HQ only ever had one unlocked list).
  _legacyFurnitureOwnedBy(heroId, legacyHq) {
    if (!heroId || !legacyHq || typeof legacyHq !== 'object') return [];
    const owners = (legacyHq.furnitureOwners && typeof legacyHq.furnitureOwners === 'object')
      ? legacyHq.furnitureOwners
      : {};
    const unlocked = new Set(Array.isArray(legacyHq.unlockedFurnitureIds) ? legacyHq.unlockedFurnitureIds : []);
    return Object.entries(owners)
      .filter(([itemId, owner]) => itemId && owner === heroId && (unlocked.size === 0 || unlocked.has(itemId)))
      .map(([itemId]) => itemId);
  }

  _ensureHeroJourneyFields(hero, legacyState = null, householdState = null) {
    if (!hero || typeof hero !== 'object') return hero;

    hero.worldMapProgress = this._normalizeHeroWorldMapProgress(
      hero.worldMapProgress,
      legacyState?.worldAdventureMap || null
    );

    const hadHeroHQ = Boolean(hero.heroHQ && typeof hero.heroHQ === 'object' && !Array.isArray(hero.heroHQ));
    hero.heroHQ = this._normalizeHeroHQRecord(
      hero.heroHQ,
      legacyState?.heroHQ || null,
      hero.featuredTrophyIds,
      hero.hq || null
    );
    if (!hadHeroHQ && !legacyState && householdState?.heroHQ) {
      const owned = this._legacyFurnitureOwnedBy(hero.id, householdState.heroHQ);
      if (owned.length > 0) {
        hero.heroHQ.unlockedFurnitureIds = Array.from(new Set([...hero.heroHQ.unlockedFurnitureIds, ...owned]));
      }
    }
    if (Array.isArray(hero.featuredTrophyIds) && hero.featuredTrophyIds.length > 0) {
      hero.heroHQ.featuredTrophyIds = [...hero.featuredTrophyIds];
    }

    if (!Array.isArray(hero.activeExpeditions)) {
      hero.activeExpeditions = (legacyState && Array.isArray(legacyState.activeExpeditions))
        ? cloneJourneyValue(legacyState.activeExpeditions)
        : [];
    }

    if (!Array.isArray(hero.expeditionHistory)) {
      hero.expeditionHistory = (legacyState && Array.isArray(legacyState.expeditionHistory))
        ? cloneJourneyValue(legacyState.expeditionHistory).slice(0, EXPEDITION_HISTORY_CAP)
        : [];
    } else if (hero.expeditionHistory.length > EXPEDITION_HISTORY_CAP) {
      hero.expeditionHistory = hero.expeditionHistory.slice(0, EXPEDITION_HISTORY_CAP);
    }

    if (!Array.isArray(hero.unlockedArtifacts)) {
      hero.unlockedArtifacts = (legacyState && Array.isArray(legacyState.unlockedArtifacts))
        ? cloneJourneyValue(legacyState.unlockedArtifacts)
        : [];
    }

    if (!hero.gameMasteryMap || typeof hero.gameMasteryMap !== 'object' || Array.isArray(hero.gameMasteryMap)) {
      hero.gameMasteryMap = (legacyState && legacyState.gameMasteryMap && typeof legacyState.gameMasteryMap === 'object' && !Array.isArray(legacyState.gameMasteryMap))
        ? cloneJourneyValue(legacyState.gameMasteryMap)
        : {};
    }

    return hero;
  }

  _stripLegacyWorldMapFlags(stateObj = this.state) {
    const map = stateObj?.worldAdventureMap;
    if (!map || typeof map !== 'object') return;
    if (Array.isArray(map.parentHiddenChests)) {
      map.parentHiddenChests.forEach((chest) => {
        if (chest && typeof chest === 'object' && 'unlocked' in chest) {
          delete chest.unlocked;
        }
      });
    }
    if (Array.isArray(map.customLandmarks)) {
      map.customLandmarks.forEach((landmark) => {
        if (!landmark || typeof landmark !== 'object') return;
        if ('claimed' in landmark) delete landmark.claimed;
        if ('interactedCount' in landmark) delete landmark.interactedCount;
        if ('lastInteractedAt' in landmark) delete landmark.lastInteractedAt;
      });
    }
  }

  attachHeroStateMirrors(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return;
    ['petEconomyMigrationApplied', 'digitalRewardsOverhaulApplied'].forEach((flagKey) => {
      try {
        const desc = Object.getOwnPropertyDescriptor(stateObj, flagKey);
        if (!desc || desc.enumerable) {
          if (flagKey in stateObj) {
            delete stateObj[flagKey];
          }
          Object.defineProperty(stateObj, flagKey, {
            value: true,
            writable: true,
            enumerable: false,
            configurable: true
          });
        }
      } catch (err) {
        ignoreExpectedError('hero mirror property skipped on frozen or non-configurable state object', err);
      }
    });
    HERO_MIRROR_NON_ENUMERABLE_KEYS.forEach((prop) => {
      try {
        // Remove any stale own enumerable property so Object.keys(store.state).length remains strictly 77.
        const desc = Object.getOwnPropertyDescriptor(stateObj, prop);
        if (!desc || desc.enumerable || desc.get === undefined) {
          if (prop in stateObj) {
            delete stateObj[prop];
          }
          Object.defineProperty(stateObj, prop, {
            enumerable: false,
            configurable: true,
            get: () => {
              const hero = this._getActiveHeroForMirror(stateObj);
              if (!hero) {
                if (prop === 'cleanseAlbum' || prop === 'weeklyChallenges') return {};
                if (prop === 'brushStreakData') return { count: 0, lastDate: null, morningDate: null, eveningDate: null };
                if (prop === 'unlockedTrophyIds' || prop === 'featuredTrophyIds') return ['rookie_hero_crest'];
                if (prop === 'bossRotationQueue') return [];
                if (prop === 'brushStreak') return 0;
                if (prop === 'hasCompletedOnboarding') return false;
                return null;
              }
              this._ensureHeroHygieneFields(hero);
              return hero[prop];
            },
            set: (val) => {
              const hero = this._getActiveHeroForMirror(stateObj);
              if (!hero) return;
              this._ensureHeroHygieneFields(hero);
              hero[prop] = val;
              if (Array.isArray(stateObj.heroes)) {
                const match = stateObj.heroes.find((h) => h && h.id === hero.id);
                if (match && match !== hero) {
                  match[prop] = val;
                }
              }
              if (prop === 'featuredTrophyIds' && stateObj.heroHQ && Array.isArray(val)) {
                stateObj.heroHQ.featuredTrophyIds = [...val];
              }
            }
          });
        }
      } catch (err) {
        ignoreExpectedError('hero non-enumerable mirror skipped on frozen state object', err);
      }
    });
  }

  syncActiveHeroMirrorsToState(stateObj = this.state) {
    if (!stateObj) return;
    const hero = this._getActiveHeroForMirror(stateObj);
    if (!hero) return;
    this._ensureHeroHygieneFields(hero);
    this._ensureHeroJourneyFields(hero);
    stateObj.dentalBadges = [...hero.dentalBadges];
    stateObj.dentalBattleHistory = [...hero.dentalBattleHistory];
    stateObj.lastBrushedMorning = hero.lastBrushedMorning ?? null;
    stateObj.lastBrushedEvening = hero.lastBrushedEvening ?? null;

    // Mirror active hero's Hero HQ while preserving local-only drawer UI state
    const prevDrawerOpen = Boolean(stateObj.heroHQ?.redecorateDrawerOpen);
    const prevDrawerCategory = stateObj.heroHQ?.redecorateActiveCategory || 'themes';
    const prevFurnitureOwners = (stateObj.heroHQ?.furnitureOwners && typeof stateObj.heroHQ.furnitureOwners === 'object')
      ? stateObj.heroHQ.furnitureOwners
      : {};
    const hq = hero.heroHQ;
    stateObj.heroHQ = {
      themeId: hq.themeId,
      isNightMode: Boolean(hq.isNightMode),
      equippedFurniture: { ...hq.equippedFurniture },
      unlockedFurnitureIds: [...hq.unlockedFurnitureIds],
      furnitureOwners: prevFurnitureOwners,
      featuredTrophyIds: [...hero.featuredTrophyIds],
      redecorateDrawerOpen: prevDrawerOpen,
      redecorateActiveCategory: prevDrawerCategory
    };
    if (hq.hqTheme !== undefined) {
      stateObj.heroHQ.hqTheme = hq.hqTheme;
    }

    // Mirror active hero's worldMapProgress onto top-level worldAdventureMap
    // while preserving shared parent definitions and local UI state
    if (!stateObj.worldAdventureMap || typeof stateObj.worldAdventureMap !== 'object') {
      stateObj.worldAdventureMap = cloneJourneyValue(defaultState.worldAdventureMap);
    }
    const wp = hero.worldMapProgress;
    stateObj.worldAdventureMap.discoveredSecrets = [...wp.discoveredSecrets];
    stateObj.worldAdventureMap.unlockedChestIds = [...wp.unlockedChestIds];
    stateObj.worldAdventureMap.claimedLandmarkIds = [...wp.claimedLandmarkIds];
    stateObj.worldAdventureMap.landmarkInteractionCounts = { ...wp.landmarkInteractionCounts };
    stateObj.worldAdventureMap.season = wp.season || 'auto';
    stateObj.worldAdventureMap.islandSeason = wp.season || 'auto';
    stateObj.worldAdventureMap.islandTimeOverride = wp.islandTimeOverride ?? null;
    stateObj.worldAdventureMap.bedtimeLullabyActive = Boolean(wp.bedtimeLullabyActive);
    stateObj.worldAdventureMap.toyBoxInteractions = {
      applesHarvested: Number(wp.toyBoxInteractions?.applesHarvested) || 0,
      waterfallSplashes: Number(wp.toyBoxInteractions?.waterfallSplashes) || 0,
      chimesPlayed: Number(wp.toyBoxInteractions?.chimesPlayed) || 0
    };

    // Mirror active hero's expeditions, artifacts, and game mastery
    stateObj.activeExpeditions = cloneJourneyValue(hero.activeExpeditions || []);
    stateObj.expeditionHistory = cloneJourneyValue((hero.expeditionHistory || []).slice(0, EXPEDITION_HISTORY_CAP));
    stateObj.unlockedArtifacts = cloneJourneyValue(hero.unlockedArtifacts || []);
    stateObj.gameMasteryMap = cloneJourneyValue(hero.gameMasteryMap || {});

    if (stateObj.bossColosseum && typeof stateObj.bossColosseum === 'object') {
      stateObj.bossColosseum.bossesDefeated = [...hero.colosseumBossesDefeated];
    }
  }

  resolveHabitCoins(habit, fallback = 10) {
    if (!habit || typeof habit !== 'object') return fallback;
    const raw = habit.coins ?? habit.tokens;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  normalizeHabitIsland(habit) {
    if (!habit || typeof habit !== 'object') return habit;
    if (habit.coins === undefined || habit.coins === null || !Number.isFinite(Number(habit.coins))) {
      if (habit.tokens !== undefined && habit.tokens !== null && Number.isFinite(Number(habit.tokens))) {
        habit.coins = Number(habit.tokens);
      }
    } else {
      habit.coins = Number(habit.coins);
    }
    if (habit.xp === undefined || habit.xp === null || !Number.isFinite(Number(habit.xp))) {
      habit.xp = 15;
    }
    if (habit.sparks !== undefined && habit.sparks !== null && Number.isFinite(Number(habit.sparks))) {
      habit.sparks = Number(habit.sparks);
    }
    if (!habit.desc && habit.subtitle) {
      habit.desc = habit.subtitle;
    }
    return habit;
  }

  reconcileCatalogsAndHeroFields(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return stateObj;
    const deletedSet = new Set(Array.isArray(stateObj.deletedCustomItemIds) ? stateObj.deletedCustomItemIds : []);

    // 1. Unconditional non-destructive Digital Rewards Catalog reconciliation
    if (!Array.isArray(stateObj.digitalGear)) {
      stateObj.digitalGear = [];
    }
    stateObj.digitalGear = stateObj.digitalGear.filter((d) => d && d.id && !deletedSet.has(d.id));
    getDigitalRewardsCatalog().forEach((catItem) => {
      if (!catItem || !catItem.id || deletedSet.has(catItem.id)) return;
      const existingIdx = stateObj.digitalGear.findIndex((d) => d.id === catItem.id);
      if (existingIdx === -1) {
        stateObj.digitalGear.push({ ...catItem });
      } else {
        const existing = stateObj.digitalGear[existingIdx];
        stateObj.digitalGear[existingIdx] = {
          ...catItem,
          ...existing,
          assetUrl: catItem.assetUrl,
          image: catItem.image,
          name: catItem.name,
          title: catItem.title,
          category: catItem.category,
          subCategory: catItem.subCategory,
          subcategory: catItem.subcategory ?? catItem.subCategory,
          rarity: catItem.rarity,
          statBonusType: catItem.statBonusType ?? existing.statBonusType,
          statBonusLabel: catItem.statBonusLabel ?? existing.statBonusLabel,
          shieldDurationBonusSec: catItem.shieldDurationBonusSec ?? existing.shieldDurationBonusSec,
          costSparks: existing.costSparks ?? catItem.costSparks,
          costCoins: existing.costCoins ?? catItem.costCoins,
          price: existing.price ?? existing.costCoins ?? catItem.price ?? catItem.costCoins
        };
      }
    });

    // 2. Unconditional Habit Islands, Task Forest, Themes, Pets reconciliation
    if (!Array.isArray(stateObj.habitIslands)) {
      stateObj.habitIslands = HABIT_ISLANDS.map((h) => ({ ...h }));
    } else {
      stateObj.habitIslands.forEach((h) => {
        if (!h) return;
        const def = HABIT_ISLANDS.find((d) => d.id === h.id);
        if (h.xp === undefined && def?.xp !== undefined) {
          h.xp = def.xp;
        }
        if (h.desc === undefined && !h.subtitle && def?.desc) {
          h.desc = def.desc;
        }
        this.normalizeHabitIsland(h);
      });
      HABIT_ISLANDS.forEach((def) => {
        if (!stateObj.habitIslands.some((h) => h && h.id === def.id)) {
          stateObj.habitIslands.push({ ...def });
        }
      });
    }
    if (!Array.isArray(stateObj.taskForest)) {
      stateObj.taskForest = ROUTINES.map((r) => ({ ...r }));
    } else {
      ROUTINES.forEach((def) => {
        if (!stateObj.taskForest.some((t) => t && t.id === def.id)) {
          stateObj.taskForest.push({ ...def });
        }
      });
    }
    const existingThemes = Array.isArray(stateObj.profileThemes) ? stateObj.profileThemes : [];
    const existingThemeById = new Map();
    const customThemes = [];
    const defaultThemeIds = new Set(PROFILE_THEMES.map((t) => t.id));
    existingThemes.forEach((t) => {
      if (!t || !t.id) return;
      if (defaultThemeIds.has(t.id)) {
        existingThemeById.set(t.id, t);
      } else {
        customThemes.push(t);
      }
    });
    stateObj.profileThemes = [
      ...PROFILE_THEMES.map((theme) => {
        const override = existingThemeById.get(theme.id);
        return override ? { ...theme, ...override } : { ...theme };
      }),
      ...customThemes
    ];
    if (Array.isArray(stateObj.realLifeRewards)) {
      hydrateRealLifeRewards(stateObj.realLifeRewards);
    }
    // Pets: built-in catalog plus every custom pet, every time (never flag-guarded).
    stateObj.customPets = mergeCustomPets(stateObj.customPets, stateObj.pets);
    stateObj.pets = buildPetList(stateObj.customPets);

    // 3. Reconcile per-kid hygiene/progression & journey fields unconditionally (legacy top-level fields migrate ONLY to heroes[0])
    if (Array.isArray(stateObj.heroes)) {
      stateObj.heroes.forEach((h, idx) => {
        if (h && typeof h.avatar === 'string') {
          h.avatar = migrateLegacyHeroAvatarUrl(h.avatar);
        }
        this._ensureHeroHygieneFields(h, idx === 0 ? stateObj : null);
        this._ensureHeroJourneyFields(h, idx === 0 ? stateObj : null, stateObj);
      });
    }
    if (stateObj.selectedHero) {
      if (typeof stateObj.selectedHero.avatar === 'string') {
        stateObj.selectedHero.avatar = migrateLegacyHeroAvatarUrl(stateObj.selectedHero.avatar);
      }
      const heroIdx = Array.isArray(stateObj.heroes)
        ? stateObj.heroes.findIndex((h) => h && h.id === stateObj.selectedHero.id)
        : -1;
      this._ensureHeroHygieneFields(stateObj.selectedHero, heroIdx <= 0 ? stateObj : null);
      this._ensureHeroJourneyFields(stateObj.selectedHero, heroIdx <= 0 ? stateObj : null, stateObj);
    }
    if (stateObj.household?.parentUser && typeof stateObj.household.parentUser.photoURL === 'string') {
      stateObj.household.parentUser.photoURL = migrateLegacyHeroAvatarUrl(stateObj.household.parentUser.photoURL);
    }
    this._stripLegacyWorldMapFlags(stateObj);

    this.attachHeroStateMirrors(stateObj);
    this.syncActiveHeroMirrorsToState(stateObj);
    return stateObj;
  }

  /**
   * Keep selectedHero and heroes array 100% in sync at all times.
   * Ensures coins, points, level, xp, active pets, and game stats are never lost or stale.
   */
  syncSelectedHeroWithHeroes() {
    if (!this.state || !this.state.selectedHero || !this.state.heroes) return;
    const heroId = this.state.selectedHero.id;
    const idx = this.state.heroes.findIndex((h) => h.id === heroId);

    const sHero = this.state.selectedHero;
    // A balance missing from selectedHero (a save made in ledger mode leaves them out)
    // falls back to the hero list's value instead of becoming 0.
    const listHero = idx !== -1 ? this.state.heroes[idx] : {};
    const bal = (f) => (sHero[f] !== undefined && sHero[f] !== null ? sHero[f] : listHero?.[f]);
    const updatedHero = {
      ...listHero,
      id: heroId,
      name: sHero.name || 'Little Hero',
      role: sHero.title || sHero.role || 'Adventurer',
      title: sHero.title || sHero.role || 'Adventurer',
      avatar: sHero.avatar,
      level: sHero.level ?? 1,
      xp: bal('xp') ?? 0,
      xpNext: sHero.xpNext || 100,
      coins: Math.max(0, Number(bal('coins')) || 0),
      points: Math.max(0, Number(bal('points')) || 0),
      tokens: Math.max(0, Number(bal('tokens') ?? bal('coins')) || 0),
      activePetId: sHero.activePetId ? String(sHero.activePetId) : null,
      unlockedPetIds: (sHero.unlockedPetIds || []).map(String),
      hasChosenStarterPet: sHero.hasChosenStarterPet ?? ((sHero.unlockedPetIds || []).length > 0),
      hasCompletedOnboarding: Boolean(sHero.hasCompletedOnboarding ?? listHero?.hasCompletedOnboarding),
      onboardingStage:
        sHero.onboardingStage === 'completed' || sHero.onboardingStage === 'first_quest'
          ? sHero.onboardingStage
          : (listHero?.onboardingStage === 'completed' || listHero?.onboardingStage === 'first_quest'
              ? listHero.onboardingStage
              : (this.state?.household?.onboardingStage === 'completed' ? 'completed' : 'first_quest')),
      onboardingProfileConfigured: Boolean(sHero.onboardingProfileConfigured ?? listHero?.onboardingProfileConfigured),
      onboardingTierConfigured: Boolean(sHero.onboardingTierConfigured ?? listHero?.onboardingTierConfigured),
      habitatSlots: sHero.habitatSlots || 1,
      streak: sHero.streak || 1,
      stars: sHero.stars ?? listHero?.stars ?? 0,
      practicedLetters: Array.isArray(sHero.practicedLetters)
        ? [...sHero.practicedLetters]
        : (Array.isArray(listHero?.practicedLetters) ? [...listHero.practicedLetters] : []),
      completionRate: sHero.completionRate ?? 100,
      gameDifficulty: sHero.gameDifficulty || 'medium',
      readingFont: Boolean(sHero.readingFont),
      equippedProfileTheme: sHero.equippedProfileTheme || 'theme_dragon_emerald',
      unlockedThemes: [...(sHero.unlockedThemes || ['theme_dragon_emerald'])],
      equippedGear: Array.isArray(sHero.equippedGear) ? [...sHero.equippedGear] : { ...(sHero.equippedGear || {}) },
      equippedWeapon: sHero.equippedWeapon !== undefined ? sHero.equippedWeapon : null,
      equippedPetGear: sHero.equippedPetGear !== undefined ? sHero.equippedPetGear : null,
      equippedPetGearMap: { ...(sHero.equippedPetGearMap || this.state.equippedPetGearMap || {}) },
      customGearDyesMap: { ...(sHero.customGearDyesMap || this.state.customGearDyesMap || {}) },
      savedHeroCards: [...(sHero.savedHeroCards || this.state.savedHeroCards || [])],
      inventory: Array.isArray(sHero.inventory) ? [...sHero.inventory] : [],
      consumables: Array.isArray(sHero.consumables) ? [...sHero.consumables] : { ...(sHero.consumables || {}) },
      aiQuests: [...(sHero.aiQuests || this.state.heroAiQuestsMap?.[heroId] || this.state.aiQuests || [])],
      // Per-kid pet progress (training level/XP, hunger/hygiene/joy/energy,
      // bond levels, sanctuary drawer/eggs). Without flushing these back into
      // the heroes[] record here, switching to another kid on a shared
      // device (switchHero) would silently discard whatever this hero's pet
      // just did, since selectedHero is about to be overwritten.
      ...(sHero.petLevelMap
        ? { petLevelMap: { ...sHero.petLevelMap } }
        : (idx !== -1 && this.state.heroes[idx].petLevelMap ? { petLevelMap: { ...this.state.heroes[idx].petLevelMap } } : {})),
      ...(sHero.petXpMap
        ? { petXpMap: { ...sHero.petXpMap } }
        : (idx !== -1 && this.state.heroes[idx].petXpMap ? { petXpMap: { ...this.state.heroes[idx].petXpMap } } : {})),
      ...(sHero.petStatsMap
        ? { petStatsMap: Object.fromEntries(Object.entries(sHero.petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])) }
        : (idx !== -1 && this.state.heroes[idx].petStatsMap ? { petStatsMap: Object.fromEntries(Object.entries(this.state.heroes[idx].petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])) } : {})),
      ...(sHero.petSanctuary
        ? { petSanctuary: { ...sHero.petSanctuary } }
        : (idx !== -1 && this.state.heroes[idx].petSanctuary ? { petSanctuary: { ...this.state.heroes[idx].petSanctuary } } : {})),
      sparks: Math.max(0, Number(sHero.sparks) || 0),
      evolutionSparks: Math.max(0, Number(sHero.evolutionSparks ?? sHero.sparks) || 0),
      petSparkMap: sHero.petSparkMap
        ? { ...sHero.petSparkMap }
        : (idx !== -1 && this.state.heroes[idx].petSparkMap ? { ...this.state.heroes[idx].petSparkMap } : {}),
      // Story memory is per child: flush this child's copy into their own record (union, never overwrite).
      storyMemory: mergeStoryMemory(idx !== -1 ? this.state.heroes[idx].storyMemory : undefined, sHero.storyMemory),
      storyProfile: normalizeStoryProfile(sHero.storyProfile ?? (idx !== -1 ? this.state.heroes[idx].storyProfile : undefined)),
      ...(sHero.pictureBookLibrary || (idx !== -1 && this.state.heroes[idx].pictureBookLibrary)
        ? {
            pictureBookLibrary: normalizePictureBookLibrary(
              sHero.pictureBookLibrary ?? (idx !== -1 ? this.state.heroes[idx].pictureBookLibrary : undefined),
              sHero
            )
          }
        : {}),
      dentalBadges: Array.isArray(sHero.dentalBadges)
        ? [...sHero.dentalBadges]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].dentalBadges) ? [...this.state.heroes[idx].dentalBadges] : ['enamel_guardian']),
      dentalBattleHistory: Array.isArray(sHero.dentalBattleHistory)
        ? [...sHero.dentalBattleHistory]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].dentalBattleHistory) ? [...this.state.heroes[idx].dentalBattleHistory] : []),
      cleanseAlbum: (() => {
        const srcAlbum = (sHero.cleanseAlbum && typeof sHero.cleanseAlbum === 'object' && !Array.isArray(sHero.cleanseAlbum))
          ? sHero.cleanseAlbum
          : (idx !== -1 && this.state.heroes[idx].cleanseAlbum && typeof this.state.heroes[idx].cleanseAlbum === 'object' ? this.state.heroes[idx].cleanseAlbum : {});
        return Object.fromEntries(Object.entries(srcAlbum).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v]));
      })(),
      brushStreakData: sHero.brushStreakData
        ? { ...sHero.brushStreakData }
        : (idx !== -1 && this.state.heroes[idx].brushStreakData ? { ...this.state.heroes[idx].brushStreakData } : { count: 0, lastDate: null, morningDate: null, eveningDate: null }),
      weeklyChallenges: (() => {
        const srcChallenges = (sHero.weeklyChallenges && typeof sHero.weeklyChallenges === 'object' && !Array.isArray(sHero.weeklyChallenges))
          ? sHero.weeklyChallenges
          : (idx !== -1 && this.state.heroes[idx].weeklyChallenges && typeof this.state.heroes[idx].weeklyChallenges === 'object' ? this.state.heroes[idx].weeklyChallenges : {});
        return Object.fromEntries(Object.entries(srcChallenges).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v]));
      })(),
      unlockedTrophyIds: Array.isArray(sHero.unlockedTrophyIds)
        ? [...sHero.unlockedTrophyIds]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].unlockedTrophyIds) ? [...this.state.heroes[idx].unlockedTrophyIds] : ['rookie_hero_crest']),
      featuredTrophyIds: Array.isArray(sHero.featuredTrophyIds)
        ? [...sHero.featuredTrophyIds]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].featuredTrophyIds) ? [...this.state.heroes[idx].featuredTrophyIds] : ['rookie_hero_crest']),
      colosseumBossesDefeated: Array.isArray(sHero.colosseumBossesDefeated)
        ? [...sHero.colosseumBossesDefeated]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].colosseumBossesDefeated) ? [...this.state.heroes[idx].colosseumBossesDefeated] : []),
      lastBossId: sHero.lastBossId !== undefined
        ? sHero.lastBossId
        : (idx !== -1 ? (this.state.heroes[idx].lastBossId ?? null) : null),
      bossRotationQueue: Array.isArray(sHero.bossRotationQueue)
        ? [...sHero.bossRotationQueue]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].bossRotationQueue) ? [...this.state.heroes[idx].bossRotationQueue] : []),
      lastBrushedMorning: sHero.lastBrushedMorning !== undefined
        ? sHero.lastBrushedMorning
        : (idx !== -1 ? (this.state.heroes[idx].lastBrushedMorning ?? null) : null),
      lastBrushedEvening: sHero.lastBrushedEvening !== undefined
        ? sHero.lastBrushedEvening
        : (idx !== -1 ? (this.state.heroes[idx].lastBrushedEvening ?? null) : null),
      brushStreak: sHero.brushStreak !== undefined
        ? Number(sHero.brushStreak) || 0
        : (idx !== -1 ? (Number(this.state.heroes[idx].brushStreak) || 0) : 0),
      dentalHabits: sHero.dentalHabits
        ? { ...sHero.dentalHabits }
        : (idx !== -1 && this.state.heroes[idx].dentalHabits ? { ...this.state.heroes[idx].dentalHabits } : { morningBrushDate: null, bedtimeBrushDate: null }),
      hazardRotationQueue: Array.isArray(sHero.hazardRotationQueue)
        ? [...sHero.hazardRotationQueue]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].hazardRotationQueue) ? [...this.state.heroes[idx].hazardRotationQueue] : []),
      lastHazardId: sHero.lastHazardId !== undefined
        ? sHero.lastHazardId
        : (idx !== -1 ? (this.state.heroes[idx].lastHazardId ?? null) : null),
      flawlessZonesBest: sHero.flawlessZonesBest !== undefined
        ? Number(sHero.flawlessZonesBest) || 0
        : (idx !== -1 ? (Number(this.state.heroes[idx].flawlessZonesBest) || 0) : 0),
      bedtimeHistory: Array.isArray(sHero.bedtimeHistory)
        ? [...sHero.bedtimeHistory]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].bedtimeHistory) ? [...this.state.heroes[idx].bedtimeHistory] : []),
      worldMapProgress: this._normalizeHeroWorldMapProgress(
        sHero.worldMapProgress || (idx !== -1 ? this.state.heroes[idx].worldMapProgress : null)
      ),
      heroHQ: this._normalizeHeroHQRecord(
        sHero.heroHQ || (idx !== -1 ? this.state.heroes[idx].heroHQ : null),
        null,
        sHero.featuredTrophyIds || (idx !== -1 ? this.state.heroes[idx].featuredTrophyIds : null)
      ),
      activeExpeditions: cloneJourneyValue(
        Array.isArray(sHero.activeExpeditions)
          ? sHero.activeExpeditions
          : (idx !== -1 && Array.isArray(this.state.heroes[idx].activeExpeditions) ? this.state.heroes[idx].activeExpeditions : [])
      ),
      expeditionHistory: cloneJourneyValue(
        Array.isArray(sHero.expeditionHistory)
          ? sHero.expeditionHistory
          : (idx !== -1 && Array.isArray(this.state.heroes[idx].expeditionHistory) ? this.state.heroes[idx].expeditionHistory : [])
      ).slice(0, EXPEDITION_HISTORY_CAP),
      unlockedArtifacts: cloneJourneyValue(
        Array.isArray(sHero.unlockedArtifacts)
          ? sHero.unlockedArtifacts
          : (idx !== -1 && Array.isArray(this.state.heroes[idx].unlockedArtifacts) ? this.state.heroes[idx].unlockedArtifacts : [])
      ),
      gameMasteryMap: cloneJourneyValue(
        (sHero.gameMasteryMap && typeof sHero.gameMasteryMap === 'object' && !Array.isArray(sHero.gameMasteryMap))
          ? sHero.gameMasteryMap
          : (idx !== -1 && this.state.heroes[idx].gameMasteryMap && typeof this.state.heroes[idx].gameMasteryMap === 'object' ? this.state.heroes[idx].gameMasteryMap : {})
      ),
      lastUpdated: Date.now()
    };

    if (idx !== -1) {
      this.state.heroes[idx] = updatedHero;
    } else {
      this.state.heroes.push(updatedHero);
    }
  }

  _persistViewState() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(VIEW_STATE_STORAGE_KEY, JSON.stringify({
        activeView: this.state?.activeView || 'dashboard',
        selectedAdventureGameId: this.state?.selectedAdventureGameId ?? null
      }));
    } catch (e) {
      ignoreExpectedError('localStorage unavailable in private mode when persisting view state', e);
    }
  }

  _applyPersistedViewState(targetState) {
    if (!targetState || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(VIEW_STATE_STORAGE_KEY);
      if (!raw) return;
      const viewState = JSON.parse(raw);
      if (!viewState || typeof viewState !== 'object') return;
      if (typeof viewState.activeView === 'string' && viewState.activeView) {
        targetState.activeView = viewState.activeView;
      }
      if ('selectedAdventureGameId' in viewState) {
        targetState.selectedAdventureGameId = viewState.selectedAdventureGameId;
      }
    } catch (e) {
      ignoreExpectedError('localStorage unavailable or malformed persisted view state', e);
    }
  }

  _normalizeBedtimeSanctuarySession(raw = null) {
    const base = createDefaultBedtimeSanctuaryState();
    if (!raw || typeof raw !== 'object') return base;
    const merged = { ...base, ...raw };
    if (merged.autoReadMode === undefined) merged.autoReadMode = true;
    if (merged.bedtimeVoicePetId === undefined) merged.bedtimeVoicePetId = null;
    if (!merged.selectedRealmId || typeof merged.selectedRealmId !== 'string') {
      merged.selectedRealmId = 'space';
    }
    return merged;
  }

  _persistBedtimeSessions() {
    if (typeof localStorage === 'undefined') return;
    try {
      const map = this._bedtimeSanctuaryByHero && typeof this._bedtimeSanctuaryByHero === 'object'
        ? this._bedtimeSanctuaryByHero
        : {};
      localStorage.setItem(BEDTIME_SESSIONS_STORAGE_KEY, JSON.stringify(map));
    } catch (e) {
      console.warn('Could not persist local bedtime sessions:', e);
    }
  }

  _loadBedtimeSessions(targetState) {
    this._bedtimeSanctuaryByHero = {};
    const activeHeroId = targetState?.selectedHero?.id || targetState?.heroes?.[0]?.id || '__default__';
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(BEDTIME_SESSIONS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [hid, session] of Object.entries(parsed)) {
              if (!hid || !session || typeof session !== 'object') continue;
              this._bedtimeSanctuaryByHero[hid] = this._normalizeBedtimeSanctuarySession(session);
            }
          }
        }
      } catch (e) {
        console.warn('Could not load local bedtime sessions:', e);
      }
    }
    if (!this._bedtimeSanctuaryByHero[activeHeroId]) {
      this._bedtimeSanctuaryByHero[activeHeroId] = this._normalizeBedtimeSanctuarySession(
        targetState?.bedtimeSanctuaryState
      );
    }
    if (targetState && typeof targetState === 'object') {
      targetState.bedtimeSanctuaryState = this._bedtimeSanctuaryByHero[activeHeroId];
    }
  }

  _serializeStateForLocalStorage(stateObj = this.state, { alreadySlimmed = false } = {}) {
    const slimmed = alreadySlimmed ? stateObj : slimCatalogsForPersistence(stateObj);
    if (!isLegacyLedger()) {
      const cleaned = { ...slimmed };
      delete cleaned.pendingApprovals;
      delete cleaned.resolvedApprovals;
      delete cleaned.inventory;
      delete cleaned.heroHQ;
      delete cleaned.petXpMap;
      delete cleaned.petLevelMap;
      if (cleaned.parentSettings && typeof cleaned.parentSettings === 'object') {
        const ps = { ...cleaned.parentSettings };
        delete ps.pin;
        cleaned.parentSettings = ps;
      }
      if (Array.isArray(cleaned.heroes)) {
        cleaned.heroes = cleaned.heroes.map((h) => {
          if (!h || typeof h !== 'object') return h;
          const copy = { ...h };
          delete copy.coins;
          delete copy.points;
          delete copy.tokens;
          delete copy.xp;
          delete copy.sparks;
          delete copy.evolutionSparks;
          delete copy.petSparkMap;
          delete copy.inventory;
          return copy;
        });
      }
      if (cleaned.selectedHero && typeof cleaned.selectedHero === 'object') {
        const copy = { ...cleaned.selectedHero };
        delete copy.coins;
        delete copy.points;
        delete copy.tokens;
        delete copy.xp;
        delete copy.sparks;
        delete copy.evolutionSparks;
        delete copy.petSparkMap;
        delete copy.inventory;
        cleaned.selectedHero = copy;
      }
      return JSON.stringify({
        ...cleaned,
        petEconomyMigrationApplied: true,
        digitalRewardsOverhaulApplied: true
      });
    }

    return JSON.stringify({
      ...slimmed,
      petEconomyMigrationApplied: true,
      digitalRewardsOverhaulApplied: true
    });
  }

  _performLocalSaveFlush() {
    this.stampHeroFieldChanges();
    this.stampParentSettingsChanges();
    this._clearPendingPersistTimers();
    this._domainPersistDirty = false;
    const slimmed = slimCatalogsForPersistence(this.state);
    if (typeof localStorage !== 'undefined') {
      const serialized = this._serializeStateForLocalStorage(slimmed, { alreadySlimmed: true });
      localStorage.setItem(STORAGE_KEY, serialized);
      this._lastKnownStorageRaw = serialized;
    }
    if (this.syncService && typeof this.syncService.broadcastState === 'function') {
      this.syncService.broadcastState(slimmed, { alreadySlimmed: true });
    }
  }

  flushPendingLocalSave() {
    if (this._localSavePending) {
      this._localSavePending = false;
      try {
        this._performLocalSaveFlush();
      } catch (e) {
        console.warn('Failed to flush pending store state', e);
      }
      return true;
    }
    if (this._domainPersistDirty) {
      this.flushPendingPersist();
      return true;
    }
    return false;
  }

  _scheduleLocalSave() {
    this._localSavePending = true;
    if (this._localSaveScheduled) return;
    this._localSaveScheduled = true;
    const flush = () => {
      this._localSaveScheduled = false;
      if (!this._localSavePending) return;
      this.flushPendingLocalSave();
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(flush);
    } else {
      flush();
    }
  }

  batch(fn) {
    if (typeof fn !== 'function') return undefined;
    this._batchDepth += 1;
    let result;
    try {
      result = fn();
    } finally {
      this._batchDepth -= 1;
      if (this._batchDepth === 0) {
        const shouldSave = this._batchDirty;
        const immediate = this._batchImmediate;
        const shouldNotify = this._batchNotifyPending;
        this._batchDirty = false;
        this._batchImmediate = false;
        this._batchNotifyPending = false;
        if (shouldSave) {
          this.saveState(immediate, !shouldNotify);
        } else if (shouldNotify) {
          this.notify();
        }
      }
    }
    return result;
  }

  saveState(immediate = false, skipNotify = false) {
    // Guest preview is strictly read-only: never write to localStorage or Firestore.
    if (this.isGuestPreviewActive()) {
      if (!skipNotify) this.notify();
      return;
    }
    if (this._batchDepth > 0) {
      this._batchDirty = true;
      if (immediate) this._batchImmediate = true;
      if (!skipNotify) this._batchNotifyPending = true;
      return;
    }
    try {
      this.syncSelectedHeroWithHeroes();
      if (immediate) {
        this._localSavePending = false;
        this._performLocalSaveFlush();
        if (this.syncService) {
          this.syncService.pushStateToCloud(true);
        }
      } else {
        this._scheduleLocalSave();
        if (this.syncService) {
          this.syncService.pushStateToCloud(false);
        }
      }
    } catch (e) {
      console.warn('Failed to save store state', e);
    }
    if (!skipNotify) this.notify();
  }

  _clearPendingPersistTimers() {
    if (this._domainPersistTimer) {
      clearTimeout(this._domainPersistTimer);
      this._domainPersistTimer = null;
    }
    if (this._domainPersistIdleId != null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._domainPersistIdleId);
      this._domainPersistIdleId = null;
    }
    this._domainPersistScheduled = false;
  }

  _ensurePersistFlushListeners() {
    if (this._persistLifecycleWired) return;
    this._persistLifecycleWired = true;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushPendingPersist();
        }
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', () => {
        this.flushPendingPersist();
      });
    }
  }

  flushPendingPersist() {
    this._clearPendingPersistTimers();
    if (!this._domainPersistDirty) return false;
    this._domainPersistDirty = false;
    try {
      if (typeof localStorage !== 'undefined') {
        const serialized = this._serializeStateForLocalStorage(this.state);
        localStorage.setItem(STORAGE_KEY, serialized);
        this._lastKnownStorageRaw = serialized;
        return true;
      }
    } catch (e) {
      console.warn('Could not save synced list to localStorage:', e);
    }
    return false;
  }

  _scheduleDomainListPersist(delayMs = 750) {
    this._ensurePersistFlushListeners();
    this._domainPersistDirty = true;
    this._clearPendingPersistTimers();
    this._domainPersistScheduled = true;
    const waitMs = typeof delayMs === 'number' && delayMs >= 0 ? delayMs : 750;
    this._domainPersistTimer = setTimeout(() => {
      this._domainPersistTimer = null;
      if (!this._domainPersistDirty) {
        this._domainPersistScheduled = false;
        return;
      }
      if (typeof requestIdleCallback === 'function') {
        this._domainPersistIdleId = requestIdleCallback(() => {
          this._domainPersistIdleId = null;
          this.flushPendingPersist();
        }, { timeout: 250 });
      } else {
        this.flushPendingPersist();
      }
    }, waitMs);
    if (typeof this._domainPersistTimer?.unref === 'function') {
      this._domainPersistTimer.unref();
    }
  }

  /**
   * Phase 5: track which domain subcollections ('tasks', 'habits', 'task_logs', 'bedtime_stories')
   * have local mutations that need to be pushed on the next cloud sync.
   */
  markDomainDirty(domain) {
    if (domain === 'tasks' || domain === 'habits' || domain === 'task_logs' || domain === 'bedtime_stories') {
      this._dirtyDomainSeq = (this._dirtyDomainSeq || 0) + 1;
      this._dirtyDomains.set(domain, this._dirtyDomainSeq);
    }
  }

  getDirtyDomains() {
    return Array.from(this._dirtyDomains.keys());
  }

  getDirtyDomainVersions() {
    return new Map(this._dirtyDomains);
  }

  clearDirtyDomains(domainsOrSnapshot = null) {
    if (domainsOrSnapshot == null) {
      this._dirtyDomains.clear();
      return;
    }
    if (domainsOrSnapshot instanceof Map) {
      for (const [domain, ver] of domainsOrSnapshot.entries()) {
        if (this._dirtyDomains.get(domain) === ver) {
          this._dirtyDomains.delete(domain);
        }
      }
      return;
    }
    for (const domain of domainsOrSnapshot) {
      this._dirtyDomains.delete(domain);
    }
  }

  /**
   * Phase 5: put a list synced from its own subcollection (chores, habits, task logs,
   * bedtime stories) into the state and the local copy, without pushing the household doc.
   */
  applyDomainList(stateKey, items) {
    if (!stateKey || !Array.isArray(items)) return;
    this.state[stateKey] = items;
    const promotedOnboarding = this.reconcileOnboardingStage({ persist: true });
    if (!promotedOnboarding) {
      this._scheduleDomainListPersist();
    }
    this.notify();
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  onHeroSwitch(listener) {
    if (typeof listener !== 'function') return () => {};
    this.heroSwitchListeners.add(listener);
    return () => this.heroSwitchListeners.delete(listener);
  }

  notify() {
    if (this._batchDepth > 0) {
      this._batchNotifyPending = true;
      return;
    }
    for (const fn of this.subscribers) {
      try {
        fn(this.state);
      } catch (e) {
        console.error('Subscriber error', e);
      }
    }
  }

  getState() {
    return this.state;
  }

  init() {
    this.state = this.loadState();
    (this.state.heroes || []).forEach((h) => this.rollScreenTimeDay(h));
    this.resetHeroFieldBaseline();
    this.resetParentSettingsBaseline();
    return this.state;
  }

  getSelectedHero() {
    return this.state?.selectedHero || (this.state?.heroes && this.state.heroes[0]) || null;
  }

  getSelectedKidId() {
    return this.state?.selectedKidId || this.getSelectedHero()?.id || (this.state?.heroes && this.state.heroes[0]?.id) || null;
  }

  _syncBrowserRoute(viewName, { historyMode = 'push' } = {}) {
    const canonicalView = resolveCanonicalView(viewName);
    if (typeof document !== 'undefined') {
      document.title = formatDocumentTitle(canonicalView);
    }
    if (historyMode === 'none') return;
    if (typeof window === 'undefined' || !window.history || !window.location) return;
    const targetUrl = buildRouteUrl(canonicalView, window.location);
    const currentUrl = `${window.location.pathname || '/'}${window.location.search || ''}`;
    const hasHash = Boolean(window.location.hash);
    try {
      if (historyMode === 'replace') {
        if (typeof window.history.replaceState === 'function') {
          window.history.replaceState({ view: canonicalView }, '', targetUrl);
        }
      } else if (historyMode === 'push') {
        if ((currentUrl !== targetUrl || hasHash) && typeof window.history.pushState === 'function') {
          window.history.pushState({ view: canonicalView }, '', targetUrl);
        }
      }
    } catch (err) {
      ignoreExpectedError('history.pushState blocked in opaque origin or sandboxed frame', err);
    }
  }

  navigate(viewName, params = {}) {
    let targetView = viewName;
    let requestedSanctuaryDrawer = params?.drawer || null;
    const requestedWardrobeCategory = params?.wardrobeCategory || null;
    const historyMode = params?.historyMode || 'push';

    const legacySanctuaryDrawers = {
      pet_bath: 'bath',
      pet_roster: 'roster',
      pet_detail: 'roster',
      pet_locker: 'wardrobe'
    };

    if (legacySanctuaryDrawers[targetView]) {
      requestedSanctuaryDrawer = requestedSanctuaryDrawer || legacySanctuaryDrawers[targetView];
      targetView = 'pet_sanctuary';
    } else if (targetView === 'learn' || targetView === '/learn') {
      targetView = 'adventures_map';
    } else if (targetView === 'boost' || targetView === '/boost') {
      targetView = 'battle';
    } else if (targetView === 'hero_forge' || targetView === 'hero-forge') {
      targetView = 'hero_hq';
    }

    const resolvedEntry = resolveRouteEntry(targetView);
    const canonicalTarget = resolvedEntry ? resolvedEntry.id : resolveCanonicalView(targetView);
    const preservedAliases = new Set(['ar_battle', 'dental_battle', 'quest_map', 'adventures_map', 'bedtime_sanctuary', 'letters']);
    if (resolvedEntry && !preservedAliases.has(targetView)) {
      targetView = canonicalTarget;
    }

    if (canonicalTarget === 'pet_sanctuary' && (requestedSanctuaryDrawer || requestedWardrobeCategory)) {
      const sanct = this.getPetSanctuaryState();
      if (requestedSanctuaryDrawer) {
        sanct.activeDrawer = requestedSanctuaryDrawer;
      }
      if (requestedWardrobeCategory) {
        sanct.wardrobeCategory = requestedWardrobeCategory;
      }
    }

    if (this.isGuestPreviewActive()) {
      if (targetView === 'quest_map' || targetView === 'world_map' || targetView === 'adventure_map') {
        targetView = 'adventures_map';
      }
      const previewableTargets = [
        'adventures_map',
        'battle',
        'ar_battle',
        'dental_battle',
        'dance_party',
        'teamwork-preview',
        'teamwork_preview',
        '/teamwork-preview',
        '/teamwork_preview'
      ];
      if (!previewableTargets.includes(targetView)) {
        const featureLabels = {
          dashboard: 'Quests',
          pet_sanctuary: 'Pet Sanctuary',
          pet_pen: 'Pet Sanctuary',
          shop: 'Reward Shop',
          profile: 'Hero Profile',
          hero_hq: 'Hero HQ',
          bedtime_sanctuary: 'Bedtime Sanctuary',
          dino_workout: 'Dino Workout',
          parent_portal: 'Parent Portal'
        };
        this.openPreviewSignUpPrompt(featureLabels[targetView] || 'Full Family HQ');
        return;
      }
    }

    // The header gear always asks for a fresh PIN, so once a parent leaves the portal
    // there is no way back in without one. Keep it that way for the browser's Back and
    // Forward buttons (popstate, historyMode 'none') and for page-load deep links
    // ('replace'): only an in-app unlock (default 'push') may open the portal directly.
    const isParentTarget = canonicalTarget === 'parent_portal' || canonicalTarget === 'parent_studio';
    const currentCanonicalView = resolveCanonicalView(this.state.activeView);
    const isInParentArea = currentCanonicalView === 'parent_portal' || currentCanonicalView === 'parent_studio';
    const enteringPortalFromHistory = isParentTarget &&
      historyMode !== 'push' &&
      !isInParentArea;
    if (enteringPortalFromHistory && this.isParentUnlocked()) {
      this.lockParentSession();
    }
    if ((canonicalTarget === 'parent_portal' && !this.isParentUnlocked()) || (canonicalTarget === 'parent_studio' && !this.isParentUnlocked())) {
      const wasChanged = currentCanonicalView !== 'dashboard';
      this.state.activeView = 'dashboard';
      this._syncBrowserRoute('dashboard', { historyMode: 'replace' });
      if (wasChanged) {
        this._persistViewState();
        this.notify();
      }
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('open-parent-modal'));
      }
      return;
    }

    const canonicalCurrent = resolveCanonicalView(this.state.activeView);
    const isBattleTarget = canonicalTarget === 'battle';
    const wasBattleView = canonicalCurrent === 'battle';

    if (canonicalTarget === 'dance_party') {
      if (params?.arcadeSegment === 'move' || params?.arcadeSegment === 'games') {
        this._pendingArcadeSegment = params.arcadeSegment;
      } else if (canonicalCurrent !== 'dance_party') {
        this._pendingArcadeSegment = null;
      }
    }

    if (canonicalTarget === 'dino_workout' && canonicalCurrent !== 'dino_workout') {
      this._dinoWorkoutReturnView = params?.returnTo || canonicalCurrent || 'pet_sanctuary';
    }

    if (canonicalCurrent !== canonicalTarget) {
      if (wasBattleView && !isBattleTarget) {
        const col = this.getBossColosseumState();
        col.isVictoryModalOpen = false;
        col.isDefeatModalOpen = false;
        col.hasAwardedVictory = false;
        col.victoryReward = null;
        col.defeatInfo = null;
        this.state.hasExplicitBossSelection = false;
        this.state.activeWaypointChoreKey = null;
      }
      if (isBattleTarget && !wasBattleView) {
        const col = this.getBossColosseumState();
        if (!col.isVictoryModalOpen && !col.isDefeatModalOpen) {
          col.hasAwardedVictory = false;
          col.victoryReward = null;
        }
      }
      const isParentView = (view) => view === 'parent_portal' || view === 'parent_studio';
      if (isParentView(canonicalCurrent) && !isParentView(canonicalTarget)) {
        this.state.feedbackNotice = null;
        this._clearParentSession();
      }
      this.state.previousView = this.state.activeView;
      this.state.activeView = targetView;
      if (params.gameId) this.state.selectedAdventureGameId = params.gameId;
      this._syncBrowserRoute(canonicalTarget, { historyMode });
      Sound.click();
      this._persistViewState();
      this.notify();
      if (
        (this.state.isAuthenticated && this.state.isHouseholdConfigured) ||
        ['dance_party', 'battle', 'adventures_map', 'fridge'].includes(targetView)
      ) {
        trackViewPageViewLazy(targetView);
      }
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: getScrollBehavior() });
      }

      // When kid selects the pet sanctuary for the first time after profile creation:
      if (canonicalTarget === 'hero_hq') {
        this.checkHQMilestoneUnlocks();
      }
      if (canonicalTarget === 'pet_sanctuary') {
        const hero = this.state.selectedHero;
        if (!hero?.hasChosenStarterPet || !hero?.unlockedPetIds || hero.unlockedPetIds.length === 0) {
          setTimeout(() => {
            this.openPetSelectionModal('starter');
          }, 350);
        }
      }
    } else {
      if (historyMode === 'replace' || historyMode === 'none') {
        this._syncBrowserRoute(canonicalTarget, { historyMode });
      }
      if (canonicalTarget === 'pet_sanctuary') {
        if (requestedSanctuaryDrawer || requestedWardrobeCategory) {
          this.notify();
        }
        const hero = this.state.selectedHero;
        if (!hero?.hasChosenStarterPet || !hero?.unlockedPetIds || hero.unlockedPetIds.length === 0) {
          this.openPetSelectionModal('starter');
        }
      }
    }
  }

  setView(viewName, params = {}) {
    this.navigate(viewName, params);
  }

  consumePendingArcadeSegment() {
    const seg = this._pendingArcadeSegment || null;
    this._pendingArcadeSegment = null;
    return seg;
  }

  getDinoWorkoutReturnView() {
    if (this._dinoWorkoutReturnView && this._dinoWorkoutReturnView !== 'dino_workout') {
      return this._dinoWorkoutReturnView;
    }
    const prev = resolveCanonicalView(this.state.previousView);
    if (prev && prev !== 'dino_workout') {
      return prev;
    }
    return 'pet_sanctuary';
  }

  clearDinoWorkoutReturnView() {
    this._dinoWorkoutReturnView = null;
  }

  setActiveWorkoutId(id) {
    this.state.activeWorkoutId = id;
    this.saveState();
  }

  getAllPets() {
    const customPets = mergeCustomPets(this.state.pets, this.state.customPets);
    const builtInPets = getPetsDatabase();
    if (
      Array.isArray(this.state.pets) &&
      this.state.pets.length === builtInPets.length + customPets.length &&
      customPets.every((cp) => this.state.pets.some((p) => p === cp))
    ) {
      return this.state.pets;
    }
    return buildPetList(customPets);
  }

  getPet(id) {
    if (id === undefined || id === null) return this.getActivePet();
    const petData = resolvePet(this.getAllPets(), id) || getPetsDatabase()[0];
    const level = this.getPetLevel(petData.id);
    const xp = this.getPetXp(petData.id);
    const levelData = getPetLevelData(level);
    const statBonus = calculatePetStatBonus(petData, level);
    const stats = this.getPetStats(petData.id);
    const avatar = petData.avatar || `assets/pets/${petData.key || 'rex'}.webp`;
    return { ...petData, level, xp, levelData, statBonus, ...stats, image: avatar, avatar };
  }

  getActivePet() {
    const hero = this.state.selectedHero;
    const petId = hero?.activePetId || '1';
    const petData = resolvePet(this.getAllPets(), petId) || getPetsDatabase()[0];
    const level = this.getPetLevel(petData.id);
    const xp = this.getPetXp(petData.id);
    const levelData = getPetLevelData(level);
    const statBonus = calculatePetStatBonus(petData, level);
    const stats = this.getPetStats(petData.id);
    const avatar = petData.avatar || `assets/pets/${petData.key || 'rex'}.webp`;
    return { ...petData, level, xp, levelData, statBonus, ...stats, image: avatar, avatar };
  }

  // petStatsMap (hunger/hygiene/energy/joy) used to live ONLY in the single
  // shared, household-level this.state.petStatsMap, keyed by pet id -- so if
  // two kids both owned the same pet species, feeding/bathing/playing with
  // one kid's pet silently changed the stats the OTHER kid saw for theirs
  // too. It's now tracked per-hero; these two helpers are the only place
  // that should ever touch petStatsMap, so every pet-care call site reads
  // and writes through the currently selected hero's own copy.
  getPetStats(petId, defaults = { hunger: 75, hygiene: 90, energy: 65, joy: 85 }) {
    const id = String(petId);
    const hero = this.state.selectedHero;
    // Legacy data saved before per-hero tracking existed: fall back to the
    // shared copy once, but never let it override a hero who already has
    // their own value (handled by the branch above).
    const raw = hero?.petStatsMap?.[id] ?? this.state.petStatsMap?.[id];
    const source = raw && typeof raw === 'object' ? raw : {};
    const clampVital = (value, fallback) => {
      const parsed = value === null || value === undefined || value === '' || typeof value === 'boolean'
        ? NaN
        : Number(value);
      const fallbackNum = Number(fallback);
      const resolved = Number.isFinite(parsed)
        ? Math.round(parsed)
        : (Number.isFinite(fallbackNum) ? Math.round(fallbackNum) : 0);
      return Math.max(0, Math.min(100, resolved));
    };
    return {
      ...source,
      hunger: clampVital(source.hunger, defaults?.hunger ?? 75),
      hygiene: clampVital(source.hygiene, defaults?.hygiene ?? 90),
      energy: clampVital(source.energy, defaults?.energy ?? 65),
      joy: clampVital(source.joy, defaults?.joy ?? 85)
    };
  }

  ensurePetStats(petId, defaults = { hunger: 75, hygiene: 90, energy: 65, joy: 85 }) {
    const id = String(petId);
    const hero = this.state.selectedHero;
    if (!hero) {
      if (!this.state.petStatsMap) this.state.petStatsMap = {};
      if (!this.state.petStatsMap[id]) this.state.petStatsMap[id] = { ...defaults };
      return this.state.petStatsMap[id];
    }
    if (!hero.petStatsMap) hero.petStatsMap = {};
    if (!hero.petStatsMap[id]) {
      hero.petStatsMap[id] = { ...defaults, ...(this.state.petStatsMap?.[id] || {}) };
    }
    return hero.petStatsMap[id];
  }

  getPetLevel(petId) {
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    // petLevelMap/petXpMap started as a single shared (household-level) map
    // and later grew a per-hero copy alongside it, but reads here still
    // checked the shared copy FIRST -- so if two kids both own the same pet
    // (same id), whichever kid trained it last would silently overwrite the
    // level/XP the OTHER kid sees for their own copy of that pet. The
    // hero-scoped value must always win; the shared map is only a fallback
    // for data saved before per-hero tracking existed.
    const rawLvl = hero?.petLevelMap?.[id] ?? this.state.petLevelMap?.[id] ?? 1;
    return Math.max(1, Math.min(25, Math.floor(rawLvl)));
  }

  getPetXp(petId) {
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    return hero?.petXpMap?.[id] ?? this.state.petXpMap?.[id] ?? 0;
  }

  _isHeroMismatch(heroId) {
    if (!heroId) return false;
    const activeHeroId = this.state.selectedHero?.id || null;
    return Boolean(activeHeroId && String(heroId) !== String(activeHeroId));
  }

  addPetTrainingXp(petId, amount = 25, skipSave = false, heroId = null) {
    if (this._isHeroMismatch(heroId)) return null;
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    if (hero) {
      if (!hero.petLevelMap) hero.petLevelMap = {};
      if (!hero.petXpMap) hero.petXpMap = {};
    }

    let currentLvl = this.getPetLevel(id);
    let currentXp = this.getPetXp(id) + amount;
    const pet = this.getPet(id);
    let leveledUp = false;

    while (currentLvl < 25) {
      const needed = currentLvl * 100;
      if (currentXp >= needed) {
        currentXp -= needed;
        currentLvl += 1;
        leveledUp = true;
      } else {
        break;
      }
    }

    // Deliberately no longer written into the legacy shared this.state.
    // petLevelMap/petXpMap -- that map is now read-only migration fallback
    // for pre-existing data; continuing to write to it here would let one
    // kid's training progress silently become the "no history yet" default
    // for another kid who later unlocks the same pet id.
    if (hero) {
      hero.petLevelMap[id] = currentLvl;
      hero.petXpMap[id] = currentXp;
    } else {
      if (!this.state.petLevelMap) this.state.petLevelMap = {};
      if (!this.state.petXpMap) this.state.petXpMap = {};
      this.state.petLevelMap[id] = currentLvl;
      this.state.petXpMap[id] = currentXp;
    }

    if (leveledUp) {
      Sound.fanfare();
      Sound.sparkle();
      try {
        confetti({ particleCount: 90, spread: 80, origin: { y: 0.6 } });
      } catch (e) {
        ignoreExpectedError('pet level-up confetti skipped when canvas unavailable', e);
      }

      const lvlData = getPetLevelData(currentLvl);
      this.showReward(
        `Companion Level Up! 🌟`,
        `${pet.name} reached Level ${currentLvl} (${lvlData.title})! +${lvlData.bonusPercent}% Stat Perk Bonus!`,
        50,
        currentLvl * 10,
        pet.avatar,
        'military_tech'
      );
    }

    if (!skipSave) {
      this.saveState();
    }
    return { level: currentLvl, xp: currentXp, leveledUp };
  }

  addPetXP(petId, amount = 15) {
    return this.addPetTrainingXp(petId, amount);
  }

  deductPetTrainingXp(petId, amount = 0, heroId = null, skipSave = false) {
    const xpToDeduct = Math.max(0, Number(amount) || 0);
    if (xpToDeduct <= 0) return null;
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const id = petId !== undefined && petId !== null ? String(petId) : String(hero?.activePetId || '1');

    let currentLvl = Math.max(1, Math.min(25, Math.floor(hero?.petLevelMap?.[id] ?? this.state.petLevelMap?.[id] ?? 1)));
    let currentXp = Number(hero?.petXpMap?.[id] ?? this.state.petXpMap?.[id] ?? 0) || 0;
    let remaining = xpToDeduct;

    while (remaining > 0) {
      if (currentXp >= remaining) {
        currentXp -= remaining;
        remaining = 0;
      } else if (currentLvl > 1) {
        remaining -= currentXp;
        currentLvl -= 1;
        currentXp = currentLvl * 100;
      } else {
        currentXp = 0;
        remaining = 0;
      }
    }

    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petLevelMap) target.petLevelMap = {};
      if (!target.petXpMap) target.petXpMap = {};
      target.petLevelMap[id] = currentLvl;
      target.petXpMap[id] = currentXp;
    });
    if (!hero && !heroInArray && !selectedMatch) {
      if (!this.state.petLevelMap) this.state.petLevelMap = {};
      if (!this.state.petXpMap) this.state.petXpMap = {};
      this.state.petLevelMap[id] = currentLvl;
      this.state.petXpMap[id] = currentXp;
    }

    if (!skipSave) {
      this.saveState();
    }
    return { level: currentLvl, xp: currentXp };
  }

  getDailyCoach() {
    return getDailyRotatingPetCoach();
  }

  isPetUnlocked(petId) {
    if (petId === null || petId === undefined || petId === '') return false;
    const unlocked = this.state.selectedHero?.unlockedPetIds;
    if (!Array.isArray(unlocked)) return false;
    return unlocked.map(String).includes(String(petId));
  }

  setActivePet(petId) {
    const pId = String(petId);
    if (!this.state.selectedHero || !this.isPetUnlocked(pId)) {
      Sound.hit();
      return false;
    }
    const unlockedIds = this.state.selectedHero.unlockedPetIds.map(String);
    this.state.selectedHero.unlockedPetIds = unlockedIds;
    this.state.selectedHero.activePetId = pId;
    this.state.selectedHero.hasChosenStarterPet = true;

    const heroIdx = (this.state.heroes || []).findIndex(h => h.id === this.state.selectedHero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].activePetId = pId;
      this.state.heroes[heroIdx].unlockedPetIds = [...unlockedIds];
      this.state.heroes[heroIdx].hasChosenStarterPet = true;
    }

    if (this.state.petSelectionModal?.isOpen) {
      this.closePetSelectionModal();
    }

    Sound.fanfare();
    try {
      confetti({ particleCount: 50, spread: 60, origin: { y: 0.6 } });
    } catch (err) {
      ignoreExpectedError('pet unlock confetti skipped when canvas unavailable', err);
    }

    this.saveState();
    return true;
  }

  selectHeroPet(petId) {
    return this.setActivePet(petId);
  }

  // Pet Economy: purchase an individual companion with Habit Coins.
  buyPet(petId) {
    const id = String(petId);
    if (!this.state.selectedHero) this.state.selectedHero = {};
    const hero = this.state.heroes?.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    if (hero.unlockedPetIds.map(String).includes(id)) {
      this.setActivePet(id);
      return true;
    }
    // Parent Studio pets are gifts (instant or in a magic egg), never sold for coins.
    // Checked against the full pet list too, so a Studio pet that only an older
    // save kept inside state.pets is never sold either.
    if (findCustomPet(this.state.customPets, id) || findCustomPet(this.getAllPets(), id)) {
      Sound.hit();
      return false;
    }
    // Only a built-in catalog pet, by its exact id, can be bought: an unknown id
    // would otherwise be charged for and then resolve to Rex.
    if (!getPetsDatabase().some((p) => String(p.id) === id)) {
      Sound.hit();
      return false;
    }
    if ((this.state.selectedHero.coins || 0) < PET_PRICE_COINS) {
      Sound.hit();
      const currentCoins = this.state.selectedHero.coins || 0;
      this.showNotice({
        title: 'Need More Habit Coins!',
        message: `You need ${PET_PRICE_COINS} Habit Coins to unlock this companion. Keep completing habits to earn more!`,
        tone: 'warning',
        icon: 'generating_tokens',
        pill: `You have ${currentCoins} · Need ${PET_PRICE_COINS} Habit Coins`
      });
      return false;
    }
    const pet = resolvePet(this.getAllPets(), id);
    this.state.selectedHero.coins -= PET_PRICE_COINS;
    hero.coins = this.state.selectedHero.coins;
    hero.unlockedPetIds.push(id);
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    Sound.fanfare();
    confetti({ particleCount: 100, spread: 90, origin: { y: 0.5 } });
    this.logAction(`${hero.name} unlocked ${pet.name}!`, `-${PET_PRICE_COINS} Habit Coins 🪙`);
    this.showReward(
      'New Companion Unlocked! 🎉',
      `${pet.name} has joined your sanctuary!`,
      0,
      0,
      pet.avatar,
      'pets'
    );
    this.setActivePet(id);
    this.saveState();
    return true;
  }

  // Family calendar "get ready" chores (shared/calendarPrep.js via /api/calendar/plan).
  // Each one is a Task Forest chore with a fixed id, the kids it is for (heroIds) and the
  // evening it shows on (calendarShowOn). Ids are stable, so every device adding the same
  // plan ends up with the same list; chores whose evening has passed, or whose event is no
  // longer on the calendar, are taken off. Parent-made chores are never touched.
  applyCalendarPlan(plan, { save = true } = {}) {
    if (!plan || !Array.isArray(plan.prepTasks) || typeof plan.today !== 'string') return false;
    const today = plan.today;
    const list = Array.isArray(this.state.taskForest) ? this.state.taskForest : (this.state.taskForest = []);
    const wanted = new Map(plan.prepTasks
      .filter((t) => t && typeof t.id === 'string' && t.id.startsWith('cal_') && t.showOn >= today)
      .map((t) => [t.id, t]));
    let changed = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i];
      if (t && typeof t.id === 'string' && t.id.startsWith('cal_') && t.calendarShowOn && !wanted.has(t.id)) {
        list.splice(i, 1);
        changed = true;
      }
    }
    for (const t of wanted.values()) {
      const existing = list.find((x) => x && x.id === t.id);
      const fields = {
        title: String(t.title || 'Get ready for tomorrow').slice(0, 60),
        heroIds: Array.isArray(t.heroIds) ? t.heroIds.slice(0, 12) : [],
        calendarShowOn: t.showOn,
        calendarEventDay: t.eventDay,
        calendarEventTitle: String(t.eventTitle || '').slice(0, 60),
        desc: t.weather
          ? `${String(t.eventTitle || 'Weather tomorrow').slice(0, 60)}. Get ready tonight!`
          : `Tomorrow: ${String(t.eventTitle || 'a family event').slice(0, 60)}${t.eventTime ? ` at ${t.eventTime}` : ''}. Get ready tonight!`
      };
      if (existing) {
        const before = JSON.stringify([existing.title, existing.heroIds, existing.calendarShowOn, existing.desc]);
        Object.assign(existing, fields);
        if (before !== JSON.stringify([existing.title, existing.heroIds, existing.calendarShowOn, existing.desc])) changed = true;
        continue;
      }
      list.push({
        id: t.id,
        zone: 'Task Forest',
        icon: t.icon || 'event',
        image: '',
        timeWindow: 'Tonight',
        coins: 10,
        points: 5,
        xp: 15,
        completed: false,
        pointsApproved: false,
        fromCalendar: true,
        ...fields
      });
      changed = true;
    }
    if (changed) this.markDomainDirty('tasks');
    if (changed && save) this.saveState();
    return changed;
  }

  // "School days only": the chore rests on weekends and district no-school days
  // (shared/schoolCalendar.js), per kid (e.g. the Pre-K/K-only day off).
  setTaskSchoolDaysOnly(taskId, zone, on) {
    const list = zone === 'Habit Islands' ? this.state.habitIslands : this.state.taskForest;
    const task = (Array.isArray(list) ? list : []).find((t) => t && t.id === taskId);
    if (!task) return false;
    if (on) task.schoolDaysOnly = true;
    else delete task.schoolDaysOnly;
    this.markDomainDirty(zone === 'Habit Islands' ? 'habits' : 'tasks');
    this.saveState();
    return true;
  }

  // Normalize a task's heroIds array against current household heroes.
  // Returns null (meaning "all kids" / omit heroIds) when empty, invalid, or all heroes are selected.
  normalizeTaskHeroIds(heroIds) {
    if (!Array.isArray(heroIds) || heroIds.length === 0) return null;
    const validIds = (Array.isArray(this.state.heroes) ? this.state.heroes : [])
      .map((h) => h && h.id)
      .filter((id) => typeof id === 'string' && id.length > 0);
    const validSet = new Set(validIds);
    const filtered = [];
    for (const id of heroIds) {
      if (typeof id === 'string' && validSet.has(id) && !filtered.includes(id)) {
        filtered.push(id);
      }
    }
    if (filtered.length === 0) return null;
    if (validIds.length > 0 && filtered.length >= validIds.length) return null;
    return filtered;
  }

  // Update per-child assignment (heroIds) on any non-calendar item in habitIslands or taskForest.
  setTaskHeroIds(taskId, zone, heroIds) {
    const list = zone === 'Habit Islands' ? this.state.habitIslands : this.state.taskForest;
    const task = (Array.isArray(list) ? list : []).find((t) => t && t.id === taskId);
    if (!task) return false;
    if (task.calendarShowOn || task.fromCalendar || (typeof task.id === 'string' && task.id.startsWith('cal_'))) {
      return false;
    }
    const normalized = this.normalizeTaskHeroIds(heroIds);
    if (normalized && normalized.length > 0) task.heroIds = normalized;
    else delete task.heroIds;
    this.markDomainDirty(zone === 'Habit Islands' ? 'habits' : 'tasks');
    this.saveState();
    return true;
  }

  // 1. ADD NEW TASK / ROUTINE (Parent Portal)
  addNewTask(taskData) {
    const isHabit = taskData.zone === 'Habit Islands';
    const newId = 'task_' + Date.now();
    
    const iconName = taskData.icon || (isHabit ? 'favorite' : 'checklist');
    const colorTheme = isHabit ? 'green' : 'blue';
    const generatedGraphic = generate3DIcon(iconName, colorTheme, taskData.title.slice(0, 12));
    const normalizedHeroIds = this.normalizeTaskHeroIds(taskData.heroIds);

    const newItem = {
      id: newId,
      title: taskData.title,
      zone: taskData.zone || 'Task Forest',
      icon: iconName,
      image: generatedGraphic,
      timeWindow: taskData.timeWindow || 'Daily',
      coins: parseInt(taskData.coins) || 20,
      points: parseInt(taskData.points) || 10,
      xp: parseInt(taskData.xp) || 30,
      completed: false,
      pointsApproved: false,
      desc: taskData.desc || 'Custom parent-assigned task routine.',
      ...(taskData.schoolDaysOnly === true ? { schoolDaysOnly: true } : {}),
      ...(normalizedHeroIds ? { heroIds: normalizedHeroIds } : {})
    };

    if (isHabit) {
      this.state.habitIslands.push(newItem);
      this.markDomainDirty('habits');
    } else {
      this.state.taskForest.push(newItem);
      this.markDomainDirty('tasks');
    }

    this.logAction(`Parent created new chore: '${newItem.title}'`, `+${newItem.coins} ${COINS} 🪙, +${newItem.points} Points ⭐`);
    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70 });
    this.showReward(
      'Task Added Successfully!',
      `"${newItem.title}" is now active in ${newItem.zone} for your kids!`,
      0,
      0,
      newItem.image,
      newItem.icon
    );
    this.saveState();
  }

  deleteTask(taskId, zone) {
    if (zone === 'Habit Islands') {
      this.state.habitIslands = this.state.habitIslands.filter(t => t.id !== taskId);
      this.markDomainDirty('habits');
    } else {
      this.state.taskForest = this.state.taskForest.filter(t => t.id !== taskId);
      this.markDomainDirty('tasks');
    }
    this.state.pendingApprovals = this.state.pendingApprovals.filter(r => r.taskId !== taskId);
    Sound.click();
    this.saveState();
  }

  // 2. ADD NEW REAL-LIFE REWARD (Parent Portal)
  addNewRealLifeReward(rewardData) {
    const newId = 'reward_' + Date.now();
    const iconName = rewardData.icon || 'card_giftcard';
    const category = rewardData.category || 'Experience';
    const colorTheme = category === 'Treat' ? 'yellow' : category === 'Outing' ? 'green' : 'orange';
    const generatedGraphic = generate3DIcon(iconName, colorTheme, rewardData.title.slice(0, 14));

    const newReward = {
      id: newId,
      title: rewardData.title,
      costPoints: parseInt(rewardData.costPoints) || 50,
      category: category,
      image: generatedGraphic,
      icon: iconName,
      desc: rewardData.desc || 'Custom parent-created privilege.'
    };

    this.state.realLifeRewards.push(newReward);
    this.logAction(`Parent created real-life reward: '${newReward.title}'`, `Cost: ${newReward.costPoints} Points ⭐`);
    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80 });
    this.showReward(
      'Reward Added to Shop!',
      `"${newReward.title}" is now available in the Hero Shop for ${newReward.costPoints} Points ⭐!`,
      0,
      0,
      newReward.image,
      newReward.icon
    );
    this.saveState();
  }

  deleteRealLifeReward(rewardId) {
    this.state.realLifeRewards = this.state.realLifeRewards.filter(r => r.id !== rewardId);
    this.state.pendingApprovals = this.state.pendingApprovals.filter(r => r.rewardId !== rewardId);
    Sound.click();
    this.saveState();
  }

  // 3. EDIT PRICING & INVENTORY FOR ALL ITEMS (Parent Portal)
  updateAllPricing(realLifeMap, digitalMap, themesMap = {}, statBonusMap = {}, foodSettingsMap = {}) {
    // Update real life reward points costs
    this.state.realLifeRewards.forEach(r => {
      if (realLifeMap[r.id] !== undefined) {
        r.costPoints = Math.max(1, parseInt(realLifeMap[r.id]) || r.costPoints);
      }
    });

    // Update digital gear token costs and stat bonus percentages & food settings
    this.state.digitalGear.forEach(g => {
      if (digitalMap[g.id] !== undefined) {
        g.costCoins = Math.max(1, parseInt(digitalMap[g.id]) || g.costCoins);
      }
      if (statBonusMap[g.id] !== undefined) {
        if (typeof statBonusMap[g.id] === 'object') {
          g.statBonusPercent = Math.max(0, parseInt(statBonusMap[g.id].percent) || 0);
          if (statBonusMap[g.id].type) {
            g.statBonusType = statBonusMap[g.id].type;
          }
        } else {
          g.statBonusPercent = Math.max(0, parseInt(statBonusMap[g.id]) || 0);
        }
      }
      if (foodSettingsMap && foodSettingsMap[g.id]) {
        if (foodSettingsMap[g.id].usageType) {
          g.usageType = foodSettingsMap[g.id].usageType;
        }
        if (foodSettingsMap[g.id].maxServings !== undefined) {
          g.maxServings = Math.max(1, parseInt(foodSettingsMap[g.id].maxServings) || 1);
        }
      }
    });

    // Update profile themes token costs
    if (this.state.profileThemes) {
      this.state.profileThemes.forEach(t => {
        if (themesMap[t.id] !== undefined) {
          t.costCoins = Math.max(1, parseInt(themesMap[t.id]) || t.costCoins);
        }
      });
    }

    this.logAction('Parent updated shop pricing & stat bonuses', 'Shop prices, stat bonus percentages, and food usage rules updated');
    Sound.fanfare();
    this.showReward('Pricing & Settings Updated!', 'All reward prices, stat bonus percentages, and food rules have been updated in the Hero Shop!', 0, 0, null, 'payments');
    this.saveState();
  }

  // Per-kid easy-reading font (Atkinson Hyperlegible) toggle (Parent Portal)
  setKidReadingFont(kidId, enabled) {
    const hero = this.state.heroes.find(h => h.id === kidId);
    if (!hero) return;
    hero.readingFont = Boolean(enabled);
    if (this.state.selectedHero?.id === kidId) {
      this.state.selectedHero.readingFont = hero.readingFont;
    }
    this.logAction(`Parent turned ${hero.readingFont ? 'on' : 'off'} easy-reading font for ${hero.name}`, 'Reading Font');
    Sound.click();
    this.saveState();
  }

  recordLetterPractice(letter) {
    const normalized = String(letter || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(normalized)) return false;
    const hero = this.state?.selectedHero;
    if (!hero) return false;
    const current = Array.isArray(hero.practicedLetters) ? hero.practicedLetters : [];
    if (current.includes(normalized)) {
      if (!Array.isArray(hero.practicedLetters)) hero.practicedLetters = [...current];
      return false;
    }
    const next = [...current, normalized];
    hero.practicedLetters = next;
    const listHero = Array.isArray(this.state.heroes)
      ? this.state.heroes.find((h) => h.id === hero.id)
      : null;
    if (listHero) {
      listHero.practicedLetters = [...next];
    }
    this.saveState();
    return true;
  }

  // 4. PER-KID DIFFICULTY CONTROLS (Parent Portal)
  setKidDifficulty(kidId, difficultyLevel) {
    if (!_VALID_ADAPTIVE_TIERS.includes(difficultyLevel)) return;
    const hero = (this.state.heroes || []).find((h) => h.id === kidId)
      || (this.state.selectedHero?.id === kidId ? this.state.selectedHero : null);
    if (hero) {
      this._applyHeroTierUpdate(hero, { gameDifficulty: difficultyLevel }, { forceClearAdaptiveTiers: true, forceSyncPictureBook: true });
      this.logAction(`Parent set ${hero.name}'s learning level to ${difficultyLevel.toUpperCase()}`, `Learning Level: ${difficultyLevel}`);
      Sound.click();
      this.saveState();
    }
  }

  // 5. PROFILE THEMES (Buy & Equip)
  buyProfileTheme(themeId) {
    const theme = this.state.profileThemes.find(t => t.id === themeId);
    if (!theme) return;

    if (this.state.selectedHero.unlockedThemes?.includes(themeId)) {
      this.equipProfileTheme(themeId);
      return;
    }

    if (theme.seasonId && theme.seasonId !== this.getEffectiveSeason()) {
      // Defense in depth: never trust client-side visibility alone to gate
      // a purchase -- a season-exclusive theme can't be bought out of season.
      return;
    }

    if (this.state.selectedHero.coins < theme.costCoins) {
      Sound.hit();
      const currentCoins = this.state.selectedHero.coins || 0;
      this.showNotice({
        title: `Need More ${COINS}!`,
        message: `You need ${theme.costCoins - currentCoins} more ${HABIT_COINS} to unlock this profile theme!`,
        tone: 'warning',
        icon: 'palette',
        pill: `You have ${currentCoins} · Need ${theme.costCoins} ${HABIT_COINS}`
      });
      return;
    }

    this.state.selectedHero.coins -= theme.costCoins;
    if (!this.state.selectedHero.unlockedThemes) this.state.selectedHero.unlockedThemes = [];
    this.state.selectedHero.unlockedThemes.push(themeId);
    this.state.selectedHero.equippedProfileTheme = themeId;
    
    // Update active hero in heroes array
    const h = this.state.heroes.find(hero => hero.id === this.state.selectedHero.id);
    if (h) {
      if (!h.unlockedThemes) h.unlockedThemes = [];
      h.unlockedThemes.push(themeId);
      h.equippedProfileTheme = themeId;
    }

    this.saveState();

    // Mystery Surprise Unboxing: Theme arrives in a Glowing Treasure Chest!
    this.openMysterySurprise({
      type: 'chest',
      title: `${theme.name} Theme`,
      image: null,
      icon: 'palette',
      desc: `"${theme.name}" is now unlocked and equipped on your hero profile!`,
      category: 'Profile Theme',
      xpEarned: 25
    });
  }

  equipProfileTheme(themeId) {
    const theme = this.state.profileThemes.find(t => t.id === themeId);
    if (theme) {
      this.state.selectedHero.equippedProfileTheme = themeId;
      const h = this.state.heroes.find(hero => hero.id === this.state.selectedHero.id);
      if (h) h.equippedProfileTheme = themeId;
      Sound.click();
      this.showReward('Theme Equipped!', `"${theme.name}" is now styling your hero profile!`, 0, 0, null, 'palette');
      this.saveState();
    }
  }

  // 6. AI REWARD GENERATOR STUDIO WITH 3D GRAPHIC ENGINE
  async generateAIReward(name, type, description, costCoins) {
    try {
      const { firebaseAI } = await import('../services/firebaseAILogicService.js');
      const newItem = await firebaseAI.generateRewardItem(name, type, costCoins);
      if (description && description.trim()) {
        newItem.desc = description.trim();
      }

      if (type === 'theme') {
        const themeId = 'theme_' + Date.now();
        const customTheme = {
          id: themeId,
          name: newItem.title,
          desc: newItem.desc,
          costCoins: newItem.costCoins,
          primaryColor: newItem.colorTheme === 'blue' ? '#3498db' : newItem.colorTheme === 'yellow' ? '#f1c40f' : newItem.colorTheme === 'orange' ? '#e89300' : '#2ecc71',
          accentColor: newItem.colorTheme === 'blue' ? '#a3d3ff' : newItem.colorTheme === 'yellow' ? '#ffec85' : newItem.colorTheme === 'orange' ? '#ffb961' : '#54e98a',
          bgGradient: newItem.colorTheme === 'blue' 
            ? 'from-[#061826] via-[#0c2b42] to-[#030d14]'
            : newItem.colorTheme === 'yellow'
            ? 'from-[#2b2000] via-[#473600] to-[#140f00]'
            : newItem.colorTheme === 'orange'
            ? 'from-[#291700] via-[#4a2b00] to-[#120a00]'
            : 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
          cardBorder: 'border-primary/50',
          badgeIcon: newItem.iconSymbol || 'palette',
          bannerPattern: '✨'
        };
        this.state.profileThemes.push(customTheme);
      }

      this.state.digitalGear.unshift(newItem);
      this.logAction(`Parent AI Studio generated new ${type}: '${newItem.title}'`, `Price: ${newItem.costCoins} ${COINS} 🪙`);
      Sound.fanfare();
      confetti({ particleCount: 80, spread: 90 });
      this.showReward(
        '✨ AI Item Published Live!',
        `"${newItem.title}" is now live in the Hero Shop for ${newItem.costCoins} ${HABIT_COINS}!`,
        0,
        0,
        newItem.image,
        'auto_awesome'
      );
      this.saveState();
    } catch (e) {
      console.warn("AI generation fallback:", e);
      const iconName = type === 'badge' ? 'military_tech' : type === 'weapon' ? 'colorize' : type === 'snack' ? 'nutrition' : type === 'theme' ? 'palette' : 'shield';
      const colorTheme = type === 'weapon' ? 'blue' : type === 'badge' ? 'yellow' : type === 'snack' ? 'orange' : 'green';
      const generatedGraphic = generate3DIcon(iconName, colorTheme, name.slice(0, 12));

      const newItem = {
        id: 'ai_' + Date.now(),
        title: name,
        desc: description || 'AI Generated custom digital reward created by Parent Admin.',
        category: type === 'gear' ? 'Avatar Gear' : type === 'badge' ? 'Badges' : type === 'weapon' ? 'Weapons' : type === 'theme' ? 'Profile Themes' : 'Snacks',
        costCoins: parseInt(costCoins) || 100,
        image: generatedGraphic,
        isNew: true
      };

      if (type === 'theme') {
        this.state.profileThemes.push({
          id: 'theme_' + Date.now(),
          name: name,
          desc: description,
          costCoins: parseInt(costCoins) || 250,
          primaryColor: '#2ecc71',
          accentColor: '#54e98a',
          bgGradient: 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
          cardBorder: 'border-primary-container/50',
          badgeIcon: 'palette',
          bannerPattern: '🎨'
        });
      }

      this.state.digitalGear.unshift(newItem);
      this.showReward(
        '✨ AI Item Published Live!',
        `"${newItem.title}" is now live in the Hero Shop for ${newItem.costCoins} ${HABIT_COINS}!`,
        0,
        0,
        newItem.image,
        'auto_awesome'
      );
      this.saveState();
    }
  }

  // ROUTINE & TASK QUERY HELPERS
  getTaskAliasGroup(id) {
    return getTaskAliasGroup(id);
  }

  getChoreAliases(taskIdOrKey) {
    return this.getTaskAliasGroup(taskIdOrKey);
  }

  deduplicatePendingApprovals(approvals = []) {
    if (!Array.isArray(approvals)) return [];
    const seen = new Map();
    const sorted = [...approvals].sort((a, b) => {
      const timeA = a && a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const timeB = b && b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return timeB - timeA;
    });

    const result = [];
    for (const item of sorted) {
      if (!item || !item.id) continue;
      if (item.type === 'task_point_approval' && item.kidId && item.taskId) {
        const primaryTask = (this.getTaskAliasGroup ? this.getTaskAliasGroup(item.taskId)[0] : null) || item.taskId;
        const key = `${item.kidId}__${primaryTask}`;
        if (seen.has(key)) continue;
        seen.set(key, true);
      }
      result.push(item);
    }
    return result;
  }

  enqueuePendingApproval(approval) {
    if (!approval) return null;
    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.unshift(approval);
    this.state.pendingApprovals = this.deduplicatePendingApprovals(this.state.pendingApprovals);
    return approval;
  }

  getPendingTaskApproval(taskId, heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const targetIds = this.getTaskAliasGroup(taskId);
    return (this.state.pendingApprovals || []).find(
      (r) => r && targetIds.includes(r.taskId) && (!kidId || r.kidId === kidId || r.heroId === kidId) && r.status === 'pending'
    ) || null;
  }

  isTaskPendingApproval(taskId, heroId = null) {
    return Boolean(this.getPendingTaskApproval(taskId, heroId));
  }

  getTaskCompletions(taskId, heroId = null, includeRejected = false) {
    let actualTaskId = taskId;
    let actualHeroId = heroId;
    if (!heroId && taskId && (this.state.heroes || []).some(h => h.id === taskId)) {
      actualHeroId = taskId;
      actualTaskId = null;
    }
    const kidId = actualHeroId || this.state.selectedHero?.id;
    const targetIds = actualTaskId ? this.getTaskAliasGroup(actualTaskId) : null;
    return (this.state.taskCompletionLogs || []).filter(
      (l) => (!targetIds || targetIds.includes(l.taskId)) &&
             (!kidId || l.heroId === kidId) &&
             (includeRejected || l.status !== 'rejected')
    );
  }

  getTaskCompletionsToday(taskId, heroId = null, includeRejected = false) {
    let actualTaskId = taskId;
    let actualHeroId = heroId;
    if (!heroId && taskId && (this.state.heroes || []).some(h => h.id === taskId)) {
      actualHeroId = taskId;
      actualTaskId = null;
    }
    const kidId = actualHeroId || this.state.selectedHero?.id;
    const targetIds = actualTaskId ? this.getTaskAliasGroup(actualTaskId) : null;
    const todayStr = this.householdDayKey();
    const logs = this.state.taskCompletionLogs || [];
    const results = [];
    let checkedLatest = false;

    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (!l) continue;
      if (targetIds && !targetIds.includes(l.taskId)) continue;
      if (kidId && l.heroId !== kidId) continue;
      if (this.householdDayKey(l.completedAt || l.timestamp) !== todayStr) continue;

      if (actualTaskId && !includeRejected && !checkedLatest) {
        checkedLatest = true;
        if (l.status === 'rejected' && !this.isTaskPendingApproval(actualTaskId, kidId)) {
          return [];
        }
      }

      if (includeRejected || l.status !== 'rejected') {
        results.push(l);
      }
    }

    return results;
  }

  // Read-only per-render status snapshot for a single hero on the current
  // household day. Scans pendingApprovals once and taskCompletionLogs once,
  // indexing entries by canonical alias key for O(1) lookups without mutating
  // or persisting anything on this.state.
  getTodayTaskStatusSnapshot(heroId = null, now = Date.now()) {
    const kidId = heroId || this.state.selectedHero?.id;
    const todayStr = this.householdDayKey(now);
    const canonicalKey = (id) => (id ? (this.getTaskAliasGroup(id)[0] || id) : '');
    const customPendingApproval = this.getPendingTaskApproval !== Store.prototype.getPendingTaskApproval;
    const customPending = this.isTaskPendingApproval !== Store.prototype.isTaskPendingApproval || customPendingApproval;
    const customNeedsRedo = this.isTaskNeedsRedo !== Store.prototype.isTaskNeedsRedo;
    const customCompletions = this.getTaskCompletionsToday !== Store.prototype.getTaskCompletionsToday;

    const pendingByKey = new Map();
    if (!customPending || !customNeedsRedo || !customCompletions) {
      const approvals = this.state.pendingApprovals || [];
      for (let i = 0; i < approvals.length; i++) {
        const r = approvals[i];
        if (!r || r.status !== 'pending' || !r.taskId) continue;
        if (kidId && r.kidId !== kidId && r.heroId !== kidId) continue;
        const key = canonicalKey(r.taskId);
        if (key && !pendingByKey.has(key)) {
          pendingByKey.set(key, r);
        }
      }
    }

    const latestStatusByKey = new Map();
    const allLogsByKey = new Map();
    const nonRejectedLogsByKey = new Map();
    const allTodayLogs = [];
    const nonRejectedTodayLogs = [];

    const logs = this.state.taskCompletionLogs || [];
    const defaultDayKey = this.householdDayKey === Store.prototype.householdDayKey;
    const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
    const useFastDayFilter = defaultDayKey && Number.isFinite(nowMs);
    const dayFormatter = useFastDayFilter ? getHouseholdDayFormatter(this.state?.parentSettings?.timeZone) : null;
    const MAX_SAME_DAY_DELTA_MS = 26 * 60 * 60 * 1000;

    if (!customNeedsRedo || !customCompletions) {
      for (let i = 0; i < logs.length; i++) {
        const l = logs[i];
        if (!l) continue;
        if (kidId && l.heroId !== kidId) continue;
        const rawTs = l.completedAt || l.timestamp;
        if (useFastDayFilter) {
          const tsMs = rawTs instanceof Date
            ? rawTs.getTime()
            : (typeof rawTs === 'number' ? rawTs : Date.parse(rawTs));
          if (!Number.isFinite(tsMs) || Math.abs(tsMs - nowMs) > MAX_SAME_DAY_DELTA_MS) continue;
          if (dayFormatter.format(new Date(tsMs)) !== todayStr) continue;
        } else if (this.householdDayKey(rawTs) !== todayStr) {
          continue;
        }

        allTodayLogs.push(l);
        if (l.status !== 'rejected') {
          nonRejectedTodayLogs.push(l);
        }

        const key = canonicalKey(l.taskId);
        if (!key) continue;

        if (!latestStatusByKey.has(key)) {
          latestStatusByKey.set(key, l.status);
        }

        let allList = allLogsByKey.get(key);
        if (!allList) {
          allList = [];
          allLogsByKey.set(key, allList);
        }
        allList.push(l);

        if (l.status !== 'rejected') {
          let nonRejectedList = nonRejectedLogsByKey.get(key);
          if (!nonRejectedList) {
            nonRejectedList = [];
            nonRejectedLogsByKey.set(key, nonRejectedList);
          }
          nonRejectedList.push(l);
        }
      }
    }

    const getPendingApproval = customPendingApproval
      ? (taskId) => this.getPendingTaskApproval(taskId, kidId)
      : (taskId) => {
          if (!taskId) return null;
          return pendingByKey.get(canonicalKey(taskId)) || null;
        };

    const isPending = customPending
      ? (taskId) => this.isTaskPendingApproval(taskId, kidId)
      : (taskId) => {
          if (!taskId) return false;
          return pendingByKey.has(canonicalKey(taskId));
        };

    const isNeedsRedo = customNeedsRedo
      ? (taskId) => this.isTaskNeedsRedo(taskId, kidId)
      : (taskId) => {
          if (!taskId) return false;
          const key = canonicalKey(taskId);
          return latestStatusByKey.get(key) === 'rejected' && !pendingByKey.has(key);
        };

    const getCompletionsToday = customCompletions
      ? (taskId, includeRejected = false) => this.getTaskCompletionsToday(taskId, kidId, includeRejected)
      : (taskId, includeRejected = false) => {
          if (!taskId) {
            return (includeRejected ? allTodayLogs : nonRejectedTodayLogs).slice();
          }
          const key = canonicalKey(taskId);
          if (!includeRejected && latestStatusByKey.get(key) === 'rejected' && !pendingByKey.has(key)) {
            return [];
          }
          const list = includeRejected ? allLogsByKey.get(key) : nonRejectedLogsByKey.get(key);
          return list ? list.slice() : [];
        };

    return {
      heroId: kidId,
      todayStr,
      getPendingApproval,
      isPending,
      isNeedsRedo,
      getCompletionsToday
    };
  }

  // The household's local calendar day (YYYY-MM-DD) for a time, using the
  // parent-set time zone so "today" matches the family's clock, not UTC.
  householdDayKey(when = Date.now()) {
    if (when === undefined || when === null || when === '') return '';
    const d = when instanceof Date ? when : new Date(when);
    if (Number.isNaN(d.getTime())) return '';
    const tz = this.state?.parentSettings?.timeZone;
    return getHouseholdDayFormatter(tz).format(d);
  }

  isJourneyWaypointCompletedToday(waypointId, heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id || 'hero_1';
    const todayStr = this.householdDayKey();
    return isJourneyWaypointCompletedToday(this, waypointId, kidId, todayStr);
  }

  // A habit or chore pays out at most once per household day per kid (alias
  // groups count as one). A parent's "Needs Redo" reopens it for that day.
  hasTaskPaidOutToday(taskId, heroId = null) {
    return this.getTaskCompletionsToday(taskId, heroId).length > 0;
  }

  // Morning and bedtime brushing are once per kid per day. Every other chore can be
  // done again once the parent has approved (or rejected) the last one.
  isOncePerDayChore(taskId) {
    const group = this.getTaskAliasGroup(taskId);
    return group.includes('morning_brush') || group.includes('bedtime_brush');
  }

  // True when a kid can't do this chore again right now: one is waiting for the
  // parent, or it is a brush that's already done today.
  isChoreClosedForNow(taskId, heroId = null) {
    if (this.isTaskPendingApproval(taskId, heroId)) return true;
    return this.isOncePerDayChore(taskId) && this.hasTaskPaidOutToday(taskId, heroId);
  }

  isTaskNeedsRedo(taskId, heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const targetIds = this.getTaskAliasGroup(taskId);
    const todayStr = this.householdDayKey();
    const logsToday = (this.state.taskCompletionLogs || []).filter(
      (l) => targetIds.includes(l.taskId) &&
             (!kidId || l.heroId === kidId) &&
             this.householdDayKey(l.completedAt || l.timestamp) === todayStr
    );
    if (logsToday.length === 0) return false;
    const latest = logsToday[0];
    return latest.status === 'rejected' && !this.isTaskPendingApproval(taskId, kidId);
  }

  getNeedsRedoTasks(heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const todayStr = this.householdDayKey();
    const rejectedToday = (this.state.taskCompletionLogs || []).filter(
      (l) => (!kidId || l.heroId === kidId) &&
             l.status === 'rejected' &&
             this.householdDayKey(l.completedAt || l.timestamp) === todayStr
    );
    const result = new Set();
    for (const l of rejectedToday) {
      if (!this.isTaskPendingApproval(l.taskId, kidId)) {
        result.add(l.taskId);
      }
    }
    return Array.from(result);
  }

  getTaskConfig(taskIdOrKey) {
    if (!taskIdOrKey) return null;
    const aliases = this.getTaskAliasGroup(taskIdOrKey);
    const habit = (this.state.habitIslands || []).find(h => aliases.includes(h.id));
    if (habit) return habit;
    const chore = (this.state.taskForest || []).find(t => aliases.includes(t.id));
    if (chore) return chore;
    return null;
  }

  setTaskConfig(taskIdOrKey, config) {
    if (!taskIdOrKey || !config) return;
    const aliases = this.getTaskAliasGroup(taskIdOrKey);
    let found = false;
    let touchedTasks = false;
    let touchedHabits = false;
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        Object.assign(t, config);
        found = true;
        touchedTasks = true;
      }
    });
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        Object.assign(h, config);
        found = true;
        touchedHabits = true;
      }
    });
    if (!found) {
      if (!this.state.taskForest) this.state.taskForest = [];
      this.state.taskForest.push({ id: taskIdOrKey, ...config });
      touchedTasks = true;
    }
    if (touchedTasks) this.markDomainDirty('tasks');
    if (touchedHabits) this.markDomainDirty('habits');
    this.saveState();
  }

  setActiveSchoolCalendar(schoolCalendar) {
    if (schoolCalendar && typeof schoolCalendar === 'object') {
      this._activeSchoolCalendar = schoolCalendar;
    }
  }

  getActiveSchoolCalendar() {
    return this._activeSchoolCalendar || BUNDLED_SCHOOL_CALENDAR;
  }

  getDynamicWaypoints(heroOrId = null, opts = {}) {
    let hero = null;
    if (heroOrId && typeof heroOrId === 'object') {
      hero = heroOrId;
    } else if (typeof heroOrId === 'string') {
      hero = (this.state.heroes || []).find((h) => h && h.id === heroOrId) || null;
    }
    if (!hero) {
      hero = this.state.selectedHero || (this.state.heroes || [])[0] || null;
    }

    const now = opts.now ?? Date.now();
    const todayKey = opts.todayKey || this.householdDayKey(now) || dayKey(now);
    const schoolCalendar = opts.schoolCalendar || this.getActiveSchoolCalendar();
    const customLandmarks = this.state.worldAdventureMap?.customLandmarks || [];

    const buildDynamicWaypoints = getCatalog('dynamicWaypoints')?.buildDynamicWaypoints;
    if (typeof buildDynamicWaypoints !== 'function') {
      ensureCatalog('dynamicWaypoints');
      return [];
    }

    return buildDynamicWaypoints({
      habitIslands: this.state.habitIslands || [],
      taskForest: this.state.taskForest || [],
      hero,
      parentSettings: this.state.parentSettings || null,
      todayKey,
      schoolCalendar,
      getTaskAliasGroup: (id) => this.getTaskAliasGroup(id),
      customLandmarks
    });
  }

  resolveDynamicWaypoint(waypointIdOrChoreId, heroOrId = null, opts = {}) {
    if (!waypointIdOrChoreId) return null;
    const waypoints = this.getDynamicWaypoints(heroOrId, opts);
    const exact = waypoints.find(
      (w) => w.id === waypointIdOrChoreId || w.choreId === waypointIdOrChoreId || w.choreKey === waypointIdOrChoreId
    );
    if (exact) return exact;
    const aliases = this.getTaskAliasGroup(waypointIdOrChoreId);
    return waypoints.find(
      (w) => aliases.includes(w.id) || aliases.includes(w.choreId) || aliases.includes(w.choreKey)
    ) || null;
  }

  getWaypointRewards(waypointId, heroOrId = null, opts = {}) {
    const dynamicWp = this.resolveDynamicWaypoint(waypointId, heroOrId, opts);
    const staticWaypoints = _getWaypoints();
    const staticWp = dynamicWp?.staticTemplateId
      ? staticWaypoints.find((w) => w.id === dynamicWp.staticTemplateId)
      : staticWaypoints.find((w) => w.id === waypointId);
    const waypoint = dynamicWp || staticWp;
    if (!waypoint) return null;

    const lookupKey = dynamicWp?.choreId || waypoint.choreKey || waypoint.id;
    const taskConfig = this.getTaskConfig(lookupKey);

    if (staticWp) {
      const aliases = this.getTaskAliasGroup(lookupKey);
      const defaultRoutine =
        ROUTINES.find((r) => r.id === lookupKey || aliases.includes(r.id)) ||
        HABIT_ISLANDS.find((h) => h.id === lookupKey || aliases.includes(h.id));
      const isCoinsCustom = taskConfig?.coins !== undefined && (!defaultRoutine || taskConfig.coins !== defaultRoutine.coins);
      const isPointsCustom = taskConfig?.points !== undefined && (!defaultRoutine || taskConfig.points !== defaultRoutine.points);
      const isXpCustom = taskConfig?.xp !== undefined && (!defaultRoutine || taskConfig.xp !== defaultRoutine.xp);
      const isSparksCustom = taskConfig?.sparks !== undefined && (!defaultRoutine || taskConfig.sparks !== defaultRoutine.sparks);

      const defaultCoins = staticWp.id === 'wp_bedtime' ? 30 : staticWp.rewardCoins;
      const defaultSparks = staticWp.id === 'wp_bedtime' ? 15 : staticWp.rewardSparks;
      const defaultXp = staticWp.id === 'wp_bedtime' ? 20 : staticWp.rewardXp;
      const defaultPoints = staticWp.id === 'wp_bedtime' ? 15 : Math.round(staticWp.rewardCoins / 2);

      const coins = isCoinsCustom ? Number(taskConfig.coins) : defaultCoins;
      const points = isPointsCustom ? Number(taskConfig.points) : (isCoinsCustom ? Math.round(coins / 2) : defaultPoints);
      const xp = isXpCustom ? Number(taskConfig.xp) : defaultXp;
      const sparks = isSparksCustom ? Number(taskConfig.sparks) : defaultSparks;
      return { coins, points, xp, sparks };
    }

    const coins = taskConfig?.coins !== undefined ? Number(taskConfig.coins) : Number(waypoint.rewardCoins || 15);
    const points = taskConfig?.points !== undefined
      ? Number(taskConfig.points)
      : (waypoint.rewardPoints !== undefined ? Number(waypoint.rewardPoints) : Math.round(coins / 2));
    const xp = taskConfig?.xp !== undefined ? Number(taskConfig.xp) : Number(waypoint.rewardXp || 20);
    const sparks = taskConfig?.sparks !== undefined
      ? Number(taskConfig.sparks)
      : Number(waypoint.rewardSparks || Math.max(5, Math.round(coins / 2)));
    return { coins, points, xp, sparks };
  }

  // HABIT ISLANDS COMPLETION
  toggleHabitIsland(habitId) {
    let habit = this.state.habitIslands.find((h) => h.id === habitId);
    if (!habit) {
      if (habitId === 'eat_healthy_snack' || habitId === 'snack') {
        habit = this.state.habitIslands.find((h) => h.id === 'healthy_snack');
      } else if (habitId === 'brush_teeth' || habitId === 'teeth') {
        habit = this.state.habitIslands.find((h) => h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm' || h.id === 'brush_teeth');
        if (!habit && this.state.taskForest) {
          return this.toggleTaskForest('morning_brush');
        }
      } else if ((habitId === 'clean_toys' || habitId === 'toys') && this.state.taskForest) {
        return this.toggleTaskForest('clean_toys');
      }
    }
    if (!habit) return;

    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    // Check if habit is currently pending approval for this hero
    const isPending = this.isTaskPendingApproval(habit.id, heroId);

    if (isPending) {
      // Per requirements: All habits remain clickable, but when pending approval:
      // - NO duplicate tokens auto-issued until parent approves original request first
      Sound.click();
      this.showNotice({
        title: 'Waiting for Parent Sign-Off',
        message: `"${habit.title}" is currently pending review in the Parent Portal! Once approved, your Gold Points will be credited.`,
        tone: 'info',
        icon: 'hourglass_top'
      });
      return;
    }

    if (this.hasTaskPaidOutToday(habit.id, heroId)) {
      Sound.click();
      this.showNotice({
        title: 'Already Done Today!',
        message: `"${habit.title}" already earned its reward today. Come back tomorrow for more!`,
        tone: 'info',
        icon: 'event_available'
      });
      return;
    }

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_habit_' + habit.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    this.normalizeHabitIsland(habit);
    const aliases = this.getTaskAliasGroup(habit.id);
    const baseCoins = this.resolveHabitCoins(habit, 10);
    const baseXP = habit.xp !== undefined && habit.xp !== null && Number.isFinite(Number(habit.xp)) ? Number(habit.xp) : 15;
    // Factor in Pet Gear Stat Buffs & Custom Pet Assigned Habit Synergy
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const activePet = this.getActivePet ? this.getActivePet() : null;
    const habitSynergy = evaluateCustomPetHabitSynergy(activePet, habit.id, habit.title, aliases, baseCoins);
    const gearBonusCoins = petBuffs.coin_boost > 0 ? Math.ceil(baseCoins * (petBuffs.coin_boost / 100)) : 0;
    const bonusCoins = gearBonusCoins + habitSynergy.bonusCoins;
    const finalCoins = baseCoins + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil(baseXP * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = baseXP + bonusXP;

    const sparksEarned = habit.sparks !== undefined && habit.sparks !== null && Number.isFinite(Number(habit.sparks)) ? Number(habit.sparks) : 15;
    const completionLog = {
      id: logId,
      taskId: habit.id,
      taskTitle: habit.title,
      zone: 'Habit Islands',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: finalCoins,
      pointsAwarded: habit.points,
      xpAwarded: finalXP,
      sparksAwarded: sparksEarned,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };
    if (habitSynergy.matched) {
      completionLog.customPetSynergy = {
        petId: String(activePet.id),
        petName: habitSynergy.petName,
        habitLabel: habitSynergy.habitLabel,
        bonusCoins: habitSynergy.bonusCoins
      };
    }

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    // Set temporary pending flag for active card UI state
    habit.completed = true;
    habit.pointsApproved = false;
    this.markDomainDirty('habits');

    // 1:1 Parity: Also set matching aliases in taskForest
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });
    // 🪙 Tokens, Hero XP, and Pet Sparks are auto-issued immediately
    currentHero.coins += finalCoins;
    this.addXP(finalXP);
    this.addPetSparks(currentHero.activePetId, sparksEarned);
    this.awardTaskCareSynergy(habit.id, 'habit');
    recordJourneyCompletion(this, {
      heroId,
      kind: 'habit',
      taskId: habit.id,
      title: habit.title,
      zone: 'Habit Islands',
      boostExpedition: false
    });
    this.checkAndAwardHabitBounties(habit.id, currentHero);
    Sound.coin();
    Sound.fanfare();

    try {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
        colors: ['#2ecc71', '#ffb961', '#3498db', '#f1c40f']
      });
      triggerInteractiveCelebration(45);
    } catch (err) {
      ignoreExpectedError('task completion confetti skipped when canvas unavailable', err);
    }

    // ⭐ Points are queued for Parent Approval
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: habit.id,
      taskTitle: habit.title,
      title: habit.title,
      zone: 'Habit Islands',
      pendingPoints: habit.points,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    const buffParts = [];
    if (gearBonusCoins > 0) buffParts.push(`+${gearBonusCoins} Pet Gear Buff! 🐾`);
    if (habitSynergy.matched) buffParts.push(`+${habitSynergy.bonusCoins} ${habitSynergy.petName} Habit Synergy! ✨`);
    const buffMsg = buffParts.length > 0 ? ` (Includes ${buffParts.join(' & ')})` : '';
    this.logAction(`${currentHero.name} logged '${habit.title}'`, `+${finalCoins} ${COINS} 🪙 auto-issued${buffMsg}. (${habit.points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Habit Logged!`,
      `🪙 +${finalCoins} ${HABIT_COINS} auto-added to wallet!${buffMsg}\n⭐ +${habit.points} Gold Points sent to Parent for approval.`,
      finalCoins,
      finalXP,
      habit.image,
      habit.icon
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  }

  // TASK FOREST CHORE COMPLETION
  toggleTaskForest(taskId) {
    let task = this.state.taskForest.find((t) => t.id === taskId);
    if (!task) {
      if (taskId === 'morning_bed' || taskId === 'bed') {
        task = this.state.taskForest.find((t) => t.id === 'make_bed');
      } else if (taskId === 'brush_teeth' || taskId === 'teeth') {
        task = this.state.taskForest.find((t) => t.id === 'morning_brush' || t.id === 'bedtime_brush');
      } else if (taskId === 'drink_water' || taskId === 'water') {
        return this.toggleHabitIsland('drink_water');
      } else if (taskId === 'healthy_snack' || taskId === 'eat_healthy_snack' || taskId === 'snack') {
        return this.toggleHabitIsland('healthy_snack');
      }
    }
    if (!task) return;

    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    // Check if task is currently pending approval
    const isPending = this.isTaskPendingApproval(task.id, heroId);

    if (isPending) {
      Sound.click();
      this.showNotice({
        title: 'Waiting for Parent Sign-Off',
        message: `"${task.title}" is currently pending review in the Parent Portal! Once approved, your Gold Points will be credited.`,
        tone: 'info',
        icon: 'hourglass_top'
      });
      return;
    }

    if (this.isOncePerDayChore(task.id) && this.hasTaskPaidOutToday(task.id, heroId)) {
      Sound.click();
      this.showNotice({
        title: 'Already Done Today!',
        message: `"${task.title}" already earned its reward today. Come back tomorrow for more!`,
        tone: 'info',
        icon: 'event_available'
      });
      return;
    }

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_chore_' + task.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const sparksEarned = task.sparks || 15;
    const completionLog = {
      id: logId,
      taskId: task.id,
      taskTitle: task.title,
      zone: 'Task Forest',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: task.coins,
      pointsAwarded: task.points,
      xpAwarded: task.xp,
      sparksAwarded: sparksEarned,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    task.completed = true;
    task.pointsApproved = false;
    this.markDomainDirty('tasks');

    // 1:1 Parity: Also set matching aliases in habitIslands
    const aliases = this.getTaskAliasGroup(task.id);
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });

    // Factor in Pet Gear Stat Buffs & Custom Pet Assigned Habit Synergy
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const activePet = this.getActivePet ? this.getActivePet() : null;
    const habitSynergy = evaluateCustomPetHabitSynergy(activePet, task.id, task.title, aliases, task.coins || 15);
    const gearBonusCoins = petBuffs.coin_boost > 0 ? Math.ceil((task.coins || 15) * (petBuffs.coin_boost / 100)) : 0;
    const bonusCoins = gearBonusCoins + habitSynergy.bonusCoins;
    const finalCoins = (task.coins || 15) + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil((task.xp || 20) * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = (task.xp || 20) + bonusXP;
    completionLog.coinsAwarded = finalCoins;
    if (habitSynergy.matched) {
      completionLog.customPetSynergy = {
        petId: String(activePet.id),
        petName: habitSynergy.petName,
        habitLabel: habitSynergy.habitLabel,
        bonusCoins: habitSynergy.bonusCoins
      };
    }

    // 🪙 Tokens, Hero XP, and Pet Sparks are auto-issued immediately
    currentHero.coins += finalCoins;
    this.addXP(finalXP);
    this.addPetSparks(currentHero.activePetId, sparksEarned);
    this.awardTaskCareSynergy(task.id, 'task');
    recordJourneyCompletion(this, {
      heroId,
      kind: 'task',
      taskId: task.id,
      title: task.title,
      zone: 'Task Forest',
      boostExpedition: false
    });
    Sound.coin();
    Sound.fanfare();
    this.celebrate('confetti');
    this.notifyParents('task_submitted', { kidName: currentHero.name, title: task.title });

    try {
      confetti({
        particleCount: 70,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#2ecc71', '#54e98a', '#f1c40f']
      });
      triggerInteractiveCelebration(45);
    } catch (err) {
      ignoreExpectedError('habit completion confetti skipped when canvas unavailable', err);
    }

    // ⭐ Points are queued for Parent Approval
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: task.id,
      taskTitle: task.title,
      title: task.title,
      zone: 'Task Forest',
      pendingPoints: task.points,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    const buffParts = [];
    if (gearBonusCoins > 0) buffParts.push(`+${gearBonusCoins} Pet Gear Buff! 🐾`);
    if (habitSynergy.matched) buffParts.push(`+${habitSynergy.bonusCoins} ${habitSynergy.petName} Habit Synergy! ✨`);
    const buffMsg = buffParts.length > 0 ? ` (Includes ${buffParts.join(' & ')})` : '';
    this.logAction(`${currentHero.name} finished '${task.title}'`, `+${finalCoins} ${COINS} 🪙 auto-issued${buffMsg}. (${task.points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Chore Done: ${task.title}!`,
      `🪙 +${finalCoins} ${HABIT_COINS} auto-added to wallet!${buffMsg}\n⭐ +${task.points} Gold Points sent to Parent for approval.`,
      finalCoins,
      finalXP,
      task.image,
      task.icon
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  }

  // TODDLER VOICE COMPANION HABIT & CHORE CLAIM
  // Non-blocking, instant tactile celebration without full-screen modal interruption
  claimCompanionHabit(habitKey) {
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';
    const cleanKey = String(habitKey || '').toLowerCase().trim();

    let habit = null;
    let task = null;
    let zone = 'Habit Islands';
    let defaultTitle = 'Good Habit Champion';
    let baseCoins = 20;
    let baseXP = 25;
    let points = 5;

    if (cleanKey.includes('teeth') || cleanKey.includes('brush')) {
      const isMorning = new Date().getHours() < 14;
      task = this.state.taskForest?.find((t) => t.id === (isMorning ? 'morning_brush' : 'bedtime_brush')) ||
             this.state.taskForest?.find((t) => t.id === 'morning_brush');
      habit = this.state.habitIslands?.find((h) => h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm' || h.id === 'brush_teeth');
      zone = 'Task Forest';
      defaultTitle = isMorning ? 'Morning Toothbrush Quest' : 'Nighttime Toothbrush Quest';
      baseCoins = 30;
      baseXP = 35;
      points = 15;
    } else if (cleanKey.includes('toy') || cleanKey.includes('clean')) {
      task = this.state.taskForest?.find((t) => t.id === 'clean_toys');
      habit = this.state.habitIslands?.find((h) => h.id === 'clean_toys');
      zone = 'Task Forest';
      defaultTitle = 'Clean Up Toys & Blocks';
      baseCoins = 25;
      baseXP = 30;
      points = 10;
    } else if (cleanKey.includes('water') || cleanKey.includes('drink')) {
      habit = this.state.habitIslands?.find((h) => h.id === 'drink_water');
      task = this.state.taskForest?.find((t) => t.id === 'drink_water');
      zone = 'Habit Islands';
      defaultTitle = 'Drink Fresh Water';
      baseCoins = 15;
      baseXP = 20;
      points = 5;
    } else if (cleanKey.includes('snack') || cleanKey.includes('fruit') || cleanKey.includes('eat')) {
      habit = this.state.habitIslands?.find((h) => h.id === 'healthy_snack' || h.id === 'eat_healthy_snack');
      task = this.state.taskForest?.find((t) => t.id === 'healthy_snack');
      zone = 'Habit Islands';
      defaultTitle = 'Eat Fruit or Veggie Snack';
      baseCoins = 20;
      baseXP = 25;
      points = 5;
    }

    const item = habit || task;
    const itemId = item?.id || ('companion_' + cleanKey);
    const itemTitle = item?.title || defaultTitle;
    const coinsToAward = item?.coins || baseCoins;
    const xpToAward = item?.xp || baseXP;
    const pointsToQueue = item?.points || points;

    // Check if already completed today
    // Habits and brushing are once per household day per kid; any other chore can be
    // claimed again once the parent has approved the last one.
    const isAlreadyDone = habit
      ? (this.getTaskCompletionsToday(itemId, heroId).length > 0 || this.isTaskPendingApproval(itemId, heroId))
      : this.isChoreClosedForNow(itemId, heroId);
    if (isAlreadyDone) {
      return { title: itemTitle, coins: 0, xp: 0, isAlreadyDone: true };
    }

    // Factor in Pet Gear Stat Buffs
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const bonusCoins = petBuffs.coin_boost > 0 ? Math.ceil(coinsToAward * (petBuffs.coin_boost / 100)) : 0;
    const finalCoins = coinsToAward + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil(xpToAward * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = xpToAward + bonusXP;

    // Award currency, XP, and Sparks directly (suppressing full-screen reward modals per kid_voice_companion_guidelines)
    const sparksToAward = item?.sparks || 15;
    this._suppressRewardModal = true;
    try {
      currentHero.coins = (currentHero.coins || 0) + finalCoins;
      this.addXP(finalXP);
      this.addPetSparks(currentHero.activePetId, sparksToAward);
      if (item) {
        item.completed = true;
        this.markDomainDirty(habit ? 'habits' : 'tasks');
      }
    } finally {
      this._suppressRewardModal = false;
    }

    // Audit log for Parent Portal
    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_comp_' + itemId + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const completionLog = {
      id: logId,
      taskId: itemId,
      taskTitle: itemTitle,
      zone,
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: finalCoins,
      pointsAwarded: pointsToQueue,
      xpAwarded: finalXP,
      sparksAwarded: sparksToAward,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
    this.markDomainDirty('task_logs');

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: itemId,
      taskTitle: itemTitle,
      title: itemTitle,
      zone,
      pendingPoints: pointsToQueue,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksToAward,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    try { Sound.coin(); } catch (err) { ignoreExpectedError('onboarding coin sound skipped when AudioContext unavailable', err); }
    try { Sound.fanfare(); } catch (err) { ignoreExpectedError('onboarding fanfare sound skipped when AudioContext unavailable', err); }
    this.completeOnboarding({ save: false });
    this.saveState();

    return {
      title: itemTitle,
      coins: finalCoins,
      xp: finalXP,
      isAlreadyDone
    };
  }

  // SUBMIT CHORE WITH OPTIONAL PHOTO PROOF (+5 BONUS TOKENS & AI VISION CONFIRMATION)
  submitChoreWithPhoto({ task, photoUrl, aiConfidence = 92, aiFeedback = '', kidFeedback = '', badgeEarned = 'Photo Master' }) {
    if (!task) return;
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    if (this.isChoreClosedForNow(task.id, heroId)) {
      const waiting = this.isTaskPendingApproval(task.id, heroId);
      this.showNotice({
        title: waiting ? 'Waiting for Parent Sign-Off' : 'Already Done Today!',
        message: waiting
          ? `"${task.title}" is waiting for a parent to check it. Once it's approved you can do it again!`
          : `"${task.title}" already earned its reward today. Come back tomorrow for more!`,
        tone: 'info',
        icon: waiting ? 'hourglass_top' : 'event_available'
      });
      return { alreadyDone: true };
    }

    const logId = generateId('compl_photo_', 7);
    const approvalReqId = 'task_chore_photo_' + task.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const bonusCoins = 5; // +5 Bonus for snapping photo proof!
    const totalCoins = (task.coins || 15) + bonusCoins;
    const xpAwarded = (task.xp || 20) + 15;
    const sparksAwarded = 15;

    const completionLog = {
      id: logId,
      taskId: task.id,
      taskTitle: task.title,
      zone: task.zone || 'Task Forest',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: totalCoins,
      pointsAwarded: task.points || 10,
      xpAwarded,
      sparksAwarded,
      status: 'pending',
      approvalRequestId: approvalReqId,
      hasPhotoProof: true,
      photoUrl: photoUrl,
      aiConfidence: aiConfidence,
      aiFeedback: aiFeedback,
      badgeEarned: badgeEarned,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    task.completed = true;
    task.pointsApproved = false;
    this.markDomainDirty(task.zone === 'Habit Islands' ? 'habits' : 'tasks');

    // 🪙 Tokens, XP, and Sparks auto-issued
    currentHero.coins += totalCoins;
    this.addXP(xpAwarded);
    this.addPetSparks(currentHero.activePetId, sparksAwarded);
    this.awardTaskCareSynergy(task.id, 'photo_chore');
    Sound.coin();
    Sound.fanfare();

    // Enqueue into pending approvals with photo evidence and AI badge
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: task.id,
      taskTitle: task.title,
      title: task.title,
      zone: task.zone || 'Task Forest',
      pendingPoints: task.points || 10,
      tokensAwarded: totalCoins,
      xpAwarded,
      sparksAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending',
      hasPhotoProof: true,
      photoUrl: photoUrl,
      aiConfidence: aiConfidence,
      aiFeedback: aiFeedback,
      badgeEarned: badgeEarned
    });

    this.logAction(
      `${currentHero.name} snapped photo proof for '${task.title}'`,
      `+${totalCoins} ${COINS} 🪙 auto-issued (incl. +5 bonus!). AI Verified: ${aiConfidence}% confidence.`
    );

    this.showReward(
      '📸 Proof Sent to Rex & Parents!',
      `${kidFeedback || `Rex says: Incredible job, ${currentHero.name}!`} \n\n🪙 +${totalCoins} ${COINS} (Includes +5 Photo Bonus!)\n⭐ +${task.points || 10} Gold Points sent to Parent Inbox!`,
      totalCoins,
      (task.xp || 20) + 15,
      photoUrl,
      'photo_camera'
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  }

  getBrushStreakMultiplier(heroOrId = null) {
    let hero;
    if (heroOrId && typeof heroOrId === 'object') {
      hero = heroOrId;
    } else {
      const targetId = heroOrId || this.state.selectedHero?.id || this.getSelectedKidId();
      hero = (this.state.heroes || []).find((h) => h && h.id === targetId) ||
             (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
             this.getSelectedHero();
    }
    const count = Math.max(1, Number(hero?.brushStreakData?.count ?? hero?.brushStreak ?? 1) || 1);
    return Number((1 + Math.min(0.5, Math.max(0, count - 1) * 0.1)).toFixed(2));
  }

  getCleanseAlbum(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    if (!hero) return {};
    this._ensureHeroHygieneFields(hero);
    return { ...hero.cleanseAlbum };
  }

  getWeeklyChallengeState(heroId = null, now = new Date()) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const { weekKey, isoYear, isoWeek, challenge } = getCurrentWeeklyChallenge(now);
    const existing = hero?.weeklyChallenges?.[weekKey];
    const entry = existing && typeof existing === 'object'
      ? {
          challengeId: existing.challengeId || challenge.id,
          progress: Math.max(0, Number(existing.progress) || 0),
          target: Number(existing.target) || challenge.targetCount || 3,
          completed: Boolean(existing.completed),
          completedAt: existing.completedAt || null,
          claimedAt: existing.claimedAt || null
        }
      : {
          challengeId: challenge.id,
          progress: 0,
          target: challenge.targetCount || 3,
          completed: false,
          completedAt: null,
          claimedAt: null
        };
    return {
      weekKey,
      isoYear,
      isoWeek,
      challenge,
      ...entry
    };
  }

  // TOOTHBRUSH AR BATTLE COMPLETION 2.0
  completeToothbrushBattle(bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85, combatStats = {}) {
    const col = this.getBossColosseumState();
    // Guard against duplicate reward minting
    if (col.hasAwardedVictory && col.victoryReward) {
      return col.victoryReward;
    }

    const stats = (combatStats && typeof combatStats === 'object') ? combatStats : {};
    const parentCustomBosses = this.state.parentCustomBosses || [];
    const customMatch = parentCustomBosses.find(b => b.id === bossId);
    const boss = customMatch || getHygieneBoss(bossId) || _getHygieneBosses()[0] || {
      id: bossId || 'sugar_bandit',
      name: 'The Sugar Bandit',
      cleansedTitle: 'Minty Bandit',
      rewardCoins: 50,
      rewardXP: 75,
      rewardSparks: 15,
      trophyId: `trophy_${bossId || 'sugar_bandit'}`,
      avatar: '🍬'
    };
    const currentHero = this.getSelectedHero() || this.state.selectedHero || (this.state.heroes && this.state.heroes[0]);
    if (currentHero) {
      this._ensureHeroHygieneFields(currentHero);
    }
    const heroId = currentHero?.id || this.getSelectedKidId() || 'hero_1';
    const heroInArray = (this.state.heroes || []).find((h) => h && h.id === heroId);
    if (heroInArray && heroInArray !== currentHero) {
      this._ensureHeroHygieneFields(heroInArray);
    }

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const todayStr = nowDate.toDateString();
    const todayKey = getLocalCalendarDateKey(nowDate);
    const yesterdayKey = getPreviousCalendarDateKey(nowDate);

    const baseCoins = boss.rewardCoins || 50;
    const baseXp = boss.rewardXP || 75;
    const baseSparks = boss.rewardSparks || 15;

    const activePet = this.getActivePet();
    const petId = String(
      currentHero?.activePetId ||
      (Array.isArray(currentHero?.unlockedPetIds) && currentHero.unlockedPetIds[0]) ||
      activePet?.id ||
      '1'
    );
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(petId) : { damage_boost: 0, xp_boost: 0, coin_boost: 0 };

    const damageBonusCoins = petBuffs.damage_boost > 0 ? Math.ceil(baseCoins * (petBuffs.damage_boost / 100)) : 0;
    const coinsEarned = baseCoins + damageBonusCoins;
    const xpBonus = petBuffs.xp_boost > 0 ? Math.ceil(baseXp * (petBuffs.xp_boost / 100)) : 0;
    const xpEarned = baseXp + xpBonus;

    // Laser Toothbrush Shop Gear Buff (+30% boost)
    const heroGear = currentHero?.equippedGear || {};
    const hasLaserToothbrush = (Array.isArray(heroGear) && heroGear.includes('laser_toothbrush')) ||
                               (typeof heroGear === 'object' && Object.values(heroGear).includes('laser_toothbrush')) ||
                               (heroGear.weapon === 'laser_toothbrush') ||
                               (Array.isArray(currentHero?.inventory) && currentHero.inventory.includes('laser_toothbrush')) ||
                               (Array.isArray(this.state.inventory) && this.state.inventory.includes('laser_toothbrush'));
    const laserMult = hasLaserToothbrush ? 1.3 : 1.0;

    // Speed Scrub Multiplier (1x / 2x / 3x from combatStats or Tartar Tyrant thresholds)
    let speedScrubMult = 1;
    if (typeof stats.speedScrubMultiplier === 'number' && Number.isFinite(stats.speedScrubMultiplier)) {
      speedScrubMult = Math.max(1, Math.min(3, Math.round(stats.speedScrubMultiplier)));
    } else if (boss.armorShell?.speedScrubThresholds && typeof stats.speedScrubMs === 'number' && stats.speedScrubMs > 0) {
      const { tripleMs, doubleMs } = boss.armorShell.speedScrubThresholds;
      if (tripleMs && stats.speedScrubMs <= tripleMs) speedScrubMult = 3;
      else if (doubleMs && stats.speedScrubMs <= doubleMs) speedScrubMult = 2;
    }

    // Morning vs Evening detection (consumes activeWaypointChoreKey)
    const waypointChoreKey = this.state.activeWaypointChoreKey;
    this.state.activeWaypointChoreKey = null;
    const waypointAliases = waypointChoreKey ? this.getTaskAliasGroup(waypointChoreKey) : [];
    const isEveningBattle = waypointAliases.includes('brush_teeth_pm')
      ? true
      : waypointAliases.includes('brush_teeth_am')
        ? false
        : (this.isNighttimeToothbrushBattle() || bossId === 'sugar_boss' || this.state.previousView === 'bedtime_story');
    const isMorning = !isEveningBattle;
    const taskIdForLog = isMorning ? 'morning_brush' : 'brush_teeth_pm';
    const hasPendingHabitBrush = (this.state.pendingApprovals || []).some(
      (r) => r.taskId === 'toothbrush_adventure_battle' && (!heroId || r.kidId === heroId) && r.status === 'pending'
    );
    // "Pending" here also covers a brush that already paid out today: a habit
    // pays at most once per household day per kid, so a repeat battle is
    // recorded but earns no tokens, XP, sparks or points.
    const hasPendingBattleApproval = this.isTaskPendingApproval(taskIdForLog, heroId) ||
      hasPendingHabitBrush ||
      this.hasTaskPaidOutToday(taskIdForLog, heroId);

    // Escalating Calendar-Day Daily Brush Streak (deduplicated per calendar day; skip on duplicate pending battle)
    // DAILY_STREAK_MILESTONES: one-time escalating bonus coins awarded the day the
    // streak first reaches each threshold (never re-awarded for repeat battles the
    // same day, since nextCount only advances on a genuinely new calendar day below).
    const DAILY_STREAK_MILESTONES = { 3: 25, 7: 60, 14: 125, 30: 300 };
    let dailyStreakMilestoneBonusCoins = 0;
    let dailyStreakMilestoneHit = null;
    if (currentHero && !hasPendingBattleApproval) {
      const prevStreak = currentHero.brushStreakData || { count: 0, lastDate: null, morningDate: null, eveningDate: null };
      let nextCount = Number(prevStreak.count) || 0;
      const isNewStreakDay = prevStreak.lastDate !== todayKey;
      if (prevStreak.lastDate === todayKey) {
        nextCount = Math.max(1, nextCount);
      } else if (prevStreak.lastDate === yesterdayKey) {
        nextCount = Math.max(1, nextCount) + 1;
      } else {
        nextCount = 1;
      }
      if (isNewStreakDay && DAILY_STREAK_MILESTONES[nextCount]) {
        dailyStreakMilestoneBonusCoins = DAILY_STREAK_MILESTONES[nextCount];
        dailyStreakMilestoneHit = nextCount;
      }
      currentHero.brushStreakData = {
        count: nextCount,
        lastDate: todayKey,
        morningDate: isMorning ? todayKey : (prevStreak.morningDate || null),
        eveningDate: !isMorning ? todayKey : (prevStreak.eveningDate || null)
      };
      currentHero.brushStreak = nextCount;
      currentHero.streak = (currentHero.streak || 0) + 1;
    }
    const streakMult = this.getBrushStreakMultiplier(currentHero);

    // Weekly Challenge Progress & Bonus Payout (skip on duplicate pending battle so bonus isn't burned for 0 payout)
    const weeklyInfo = getCurrentWeeklyChallenge(nowDate);
    const weekKey = weeklyInfo.weekKey;
    const challenge = weeklyInfo.challenge;
    let weeklyBonusCoins = 0;
    let weeklyBonusXp = 0;
    let weeklyBonusSparks = 0;
    let weeklyCompletedNow = false;
    if (currentHero && !hasPendingBattleApproval) {
      if (!currentHero.weeklyChallenges || typeof currentHero.weeklyChallenges !== 'object') {
        currentHero.weeklyChallenges = {};
      }
      const prevEntry = currentHero.weeklyChallenges[weekKey] || {
        challengeId: challenge.id,
        progress: 0,
        target: challenge.targetCount || 3,
        completed: false,
        completedAt: null,
        claimedAt: null
      };
      const entry = { ...prevEntry, target: Number(prevEntry.target) || challenge.targetCount || 3 };
      if (!entry.completed) {
        let qualifiesForProgress = durationSec >= 60;
        if (qualifiesForProgress) {
          if (challenge.modifierType === 'hazard_focus' && stats.hazardId) {
            qualifiesForProgress = stats.hazardId === challenge.modifierConfig?.forcedHazardId;
          } else if (challenge.modifierType === 'sprite_swarm' && stats.spritesSpawned > 0) {
            qualifiesForProgress = Boolean(stats.spritesClearedNoDamage || stats.spritesCleared > 0);
          } else if (challenge.modifierType === 'speed_scrub' && avgCadence > 0) {
            qualifiesForProgress = avgCadence >= (challenge.modifierConfig?.minCadence || 85) || Boolean(stats.shellShatteredBeforeRecharge);
          } else if (challenge.modifierType === 'shield_endurance' && stats.shieldAbsorbs !== undefined) {
            qualifiesForProgress = Boolean(stats.mintyShieldFullBattleUptime) || Number(stats.shieldAbsorbs) >= (challenge.modifierConfig?.minShieldAbsorbs || 1);
          }
        }
        if (stats.weeklyChallengeCompleted === true && durationSec >= 60) {
          entry.progress = entry.target;
          qualifiesForProgress = true;
        } else if (qualifiesForProgress) {
          entry.progress = Math.min(entry.target, (Number(entry.progress) || 0) + 1);
        }
        if (qualifiesForProgress && entry.progress >= entry.target) {
          entry.completed = true;
          entry.completedAt = nowIso;
          entry.claimedAt = nowIso;
          weeklyCompletedNow = true;
          weeklyBonusCoins = Number(challenge.rewardCoins) || 0;
          weeklyBonusXp = Number(challenge.rewardXp) || 0;
          weeklyBonusSparks = Number(challenge.rewardSparks) || 0;
        }
      }
      currentHero.weeklyChallenges[weekKey] = entry;
    }

    const finalCoinsEarned = hasPendingBattleApproval
      ? 0
      : (Math.round(coinsEarned * laserMult * speedScrubMult * streakMult) + weeklyBonusCoins + dailyStreakMilestoneBonusCoins);
    const finalXpEarned = hasPendingBattleApproval
      ? 0
      : (Math.round(xpEarned * laserMult * speedScrubMult * streakMult) + weeklyBonusXp);
    const finalSparksEarned = hasPendingBattleApproval
      ? 0
      : (Math.round(baseSparks * speedScrubMult * streakMult) + weeklyBonusSparks);
    const trophyRelic = boss.trophyRelicId || 'trophy_sugar_bandit';

    // Set victory flags & reward payload BEFORE any sub-calls that trigger saveState()/notify(),
    // preventing re-entrant startBattle() from launching behind the Victory Modal.
    col.isVictoryModalOpen = true;
    col.hasAwardedVictory = true;
    col.victoryReward = {
      bossId: boss.id,
      bossName: boss.name,
      cleansedTitle: boss.cleansedTitle || 'Minty Friend 🍬',
      trophyId: trophyRelic,
      coins: finalCoinsEarned,
      xp: finalXpEarned,
      sparks: finalSparksEarned,
      speedScrubMultiplier: speedScrubMult,
      streakMultiplier: streakMult,
      brushStreakCount: currentHero?.brushStreakData?.count || 1,
      dailyStreakMilestoneHit,
      dailyStreakMilestoneBonusCoins: hasPendingBattleApproval ? 0 : dailyStreakMilestoneBonusCoins,
      newlyAwardedBadges: [],
      weeklyChallengeCompleted: weeklyCompletedNow,
      weeklyChallengeBonusCoins: hasPendingBattleApproval ? 0 : weeklyBonusCoins
    };

    // 1. Award Currency and Hero XP (Tokens credited immediately; gated if approval already pending)
    const preBattleLevel = currentHero ? (Number(currentHero.level) || 1) : 1;
    const preBattleXp = currentHero ? (Number(currentHero.xp) || 0) : 0;
    const preBattleXpNext = currentHero ? (Number(currentHero.xpNext) || 100) : 100;
    let levelUpBonusCoins = 0;
    let levelsGained = 0;
    let petTrainingXpAwarded = 0;
    if (!hasPendingBattleApproval) {
      if (currentHero) {
        currentHero.coins = (currentHero.coins || 0) + finalCoinsEarned;
        currentHero.tokens = currentHero.coins;
      }
      if (finalXpEarned > 0) {
        const xpRes = this.addXP(finalXpEarned);
        levelUpBonusCoins = Number(xpRes?.bonusCoinsEarned) || 0;
        levelsGained = Number(xpRes?.levelsGained) || 0;
      }
      if (currentHero) {
        currentHero.tokens = currentHero.coins;
      }

      // 2. Active Companion Pet Sparks & Max 100% Hygiene Boost (skipSave = true so single saveState at end; addPetSparks already grants addPetCareXp)
      if (finalSparksEarned > 0) {
        petTrainingXpAwarded = finalSparksEarned * 2;
        this.addPetSparks(petId, finalSparksEarned, currentHero?.id, true);
      }
    }
    const pStats = this.ensurePetStats(petId);
    pStats.hygiene = 100;
    pStats.joy = Math.min(100, (pStats.joy || 80) + 20);

    // 3. Morning / Bedtime Habit Auto-Verification (Pending parent sign-off for Gold Points)
    if (isMorning) {
      if (currentHero) {
        currentHero.lastBrushedMorning = todayStr;
        if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
        currentHero.dentalHabits.morningBrushDate = todayStr;
      }
      this.state.lastBrushedMorning = todayStr;
      const morningTask = this.state.taskForest ? this.state.taskForest.find(t => t.id === 'morning_brush' || t.id === 'brush_teeth_am' || t.id === 'brush_teeth' || t.id === 'wp_morning_teeth') : null;
      if (morningTask) {
        morningTask.completed = true;
        morningTask.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    } else {
      if (currentHero) {
        currentHero.lastBrushedEvening = todayStr;
        if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
        currentHero.dentalHabits.bedtimeBrushDate = todayStr;
      }
      this.state.lastBrushedEvening = todayStr;
      const eveningTask = this.state.taskForest ? this.state.taskForest.find(t => t.id === 'bedtime_brush' || t.id === 'brush_teeth_pm' || t.id === 'wp_night_teeth' || t.id === 'brush_teeth') : null;
      if (eveningTask) {
        eveningTask.completed = true;
        eveningTask.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
      if (!hasPendingBattleApproval) {
        this.syncHabitPetCare('brush_teeth', 'daily_routine', petId, false, true);
      }
    }
    const habitBrush = this.state.habitIslands ? this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle' || h.id === 'brush_teeth' || h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm') : null;
    if (habitBrush) {
      habitBrush.completed = true;
      habitBrush.pointsApproved = false;
      this.markDomainDirty('habits');
    }
    const dedicatedToothTask = this.state.habitIslands ? this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle') : null;
    if (dedicatedToothTask) {
      dedicatedToothTask.completed = true;
      dedicatedToothTask.pointsApproved = false;
      this.markDomainDirty('habits');
    }

    // 4. Per-Kid Dental Badges Evaluation (all 8 badges)
    const heroBadges = currentHero ? currentHero.dentalBadges : (this.state.dentalBadges || []);
    const newlyAwardedBadges = [];
    const awardBadge = (badgeId) => {
      if (!heroBadges.includes(badgeId)) {
        heroBadges.push(badgeId);
        newlyAwardedBadges.push(badgeId);
      }
    };

    if (durationSec >= 90) awardBadge('enamel_guardian');
    if (boss.id === 'plaque_kraken' || bossId === 'plaque_kraken') awardBadge('plaque_buster');
    if (avgCadence >= 80) awardBadge('diamond_grin');
    const brushedMorningVal = currentHero ? currentHero.lastBrushedMorning : this.state.lastBrushedMorning;
    const brushedEveningVal = currentHero ? currentHero.lastBrushedEvening : this.state.lastBrushedEvening;
    if (brushedMorningVal === todayStr && brushedEveningVal === todayStr) {
      awardBadge('twice_a_day');
    }
    if (stats.spritesClearedNoDamage === true && (Number(stats.spritesSpawned) || 0) > 0) awardBadge('plaque_whisperer');
    if (stats.shellShatteredBeforeRecharge === true) awardBadge('shell_shatter');
    if (stats.mintyShieldFullBattleUptime === true) awardBadge('minty_master');
    if (stats.victoryBurstOnPhaseShift === true) awardBadge('perfect_synergy');

    this.state.dentalBadges = [...heroBadges];
    col.victoryReward.newlyAwardedBadges = [...newlyAwardedBadges];

    // Also add Mint Knight Badge / Dental Badges to Inventory if not present
    if (!this.state.inventory) this.state.inventory = [];
    if (!this.state.inventory.includes('Mint Knight Badge')) {
      this.state.inventory.push('Mint Knight Badge');
    }
    if (currentHero) {
      if (!currentHero.inventory) currentHero.inventory = [];
      if (!currentHero.inventory.includes('Mint Knight Badge')) {
        currentHero.inventory.push('Mint Knight Badge');
      }
    }

    // 5. Record Per-Kid Dental Battle History & Cleanse Album
    const battleRecord = {
      id: generateId('dental_', 6),
      bossId: boss.id,
      bossName: boss.name,
      bossAvatar: boss.avatar,
      durationSec: durationSec,
      avgCadence: avgCadence,
      quadrantsCleaned: 4,
      sparksAwarded: finalSparksEarned,
      coinsAwarded: finalCoinsEarned,
      xpAwarded: finalXpEarned,
      speedScrubMultiplier: speedScrubMult,
      speedScrubMs: typeof stats.speedScrubMs === 'number' ? stats.speedScrubMs : null,
      streakMultiplier: streakMult,
      newlyAwardedBadges: newlyAwardedBadges,
      timestamp: Date.now(),
      dateIso: nowIso,
      dateString: nowDate.toLocaleDateString(),
      timeString: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    if (currentHero) {
      currentHero.dentalBattleHistory.unshift(battleRecord);
      if (currentHero.dentalBattleHistory.length > 100) {
        currentHero.dentalBattleHistory.pop();
      }
      this.state.dentalBattleHistory = [...currentHero.dentalBattleHistory];

      // Update Cleanse Album entry for this boss
      const prevAlbum = currentHero.cleanseAlbum[boss.id] || {};
      const incomingScrubMs = (typeof stats.speedScrubMs === 'number' && stats.speedScrubMs > 0) ? stats.speedScrubMs : null;
      const prevBestMs = (typeof prevAlbum.bestSpeedScrubMs === 'number' && prevAlbum.bestSpeedScrubMs > 0) ? prevAlbum.bestSpeedScrubMs : null;
      const isFlawless = Boolean(stats.flawlessBattle || (Number(stats.flawlessZones) || 0) >= 4);
      currentHero.cleanseAlbum[boss.id] = {
        cleansedCount: (Number(prevAlbum.cleansedCount) || 0) + 1,
        bestSpeedScrubMs: incomingScrubMs !== null
          ? (prevBestMs !== null ? Math.min(prevBestMs, incomingScrubMs) : incomingScrubMs)
          : prevBestMs,
        bestSpeedScrubMultiplier: Math.max(Number(prevAlbum.bestSpeedScrubMultiplier) || 1, speedScrubMult),
        bestCadence: Math.max(Number(prevAlbum.bestCadence) || 0, Number(avgCadence) || 0),
        flawlessCount: (Number(prevAlbum.flawlessCount) || 0) + (isFlawless ? 1 : 0),
        lastCleansedAt: nowIso
      };

      // Update Per-Kid Trophies & Bosses Defeated
      if (!currentHero.colosseumBossesDefeated.includes(boss.id)) {
        currentHero.colosseumBossesDefeated.push(boss.id);
      }
      if (!currentHero.unlockedTrophyIds.includes(trophyRelic)) {
        currentHero.unlockedTrophyIds.push(trophyRelic);
      }
      const flawlessZones = Number(stats.flawlessZones) || (stats.flawlessBattle ? 4 : 0);
      if (flawlessZones >= 1) {
        currentHero.flawlessZonesBest = Math.max(Number(currentHero.flawlessZonesBest) || 0, flawlessZones);
        if (!currentHero.unlockedTrophyIds.includes('trophy_flawless_zones')) {
          currentHero.unlockedTrophyIds.push('trophy_flawless_zones');
        }
      }
      if (flawlessZones >= 4) {
        if (!currentHero.unlockedTrophyIds.includes('trophy_flawless_sweep')) {
          currentHero.unlockedTrophyIds.push('trophy_flawless_sweep');
        }
      }
    } else {
      if (!this.state.dentalBattleHistory) this.state.dentalBattleHistory = [];
      this.state.dentalBattleHistory.unshift(battleRecord);
    }

    // 6. Audit Log for Parent Portal Pillar 1 & Pillar 2 (Queued for Parent Verification of Points)
    const targetTaskAliases = this.getTaskAliasGroup(taskIdForLog);
    const targetTaskAliasesForLog = Array.from(new Set([...targetTaskAliases, 'toothbrush_adventure_battle']));
    const todayIsoPrefix = nowIso.split('T')[0];
    const hasExistingCompletionLog = (this.state.taskCompletionLogs || []).some(
      (l) => l && targetTaskAliasesForLog.includes(l.taskId) && l.heroId === (currentHero?.id || heroId) && l.status !== 'rejected' && (l.completedAt || '').split('T')[0] === todayIsoPrefix
    );
    if (!hasPendingBattleApproval || !hasExistingCompletionLog) {
      const logId = generateId('brush_log_', 7);
      const existingPendingReq = hasPendingBattleApproval
        ? (this.state.pendingApprovals || []).find((r) => targetTaskAliasesForLog.includes(r.taskId) && r.kidId === (currentHero?.id || heroId) && r.status === 'pending')
        : null;
      const approvalReqId = existingPendingReq ? existingPendingReq.id : ('task_brush_' + taskIdForLog + '_' + Date.now());
      const completionLog = {
        id: logId,
        taskId: taskIdForLog,
        taskTitle: `Toothbrush AR Battle: Defeated ${boss.name}`,
        zone: 'Hygiene AR Battle',
        category: 'hygiene',
        durationMinutes: Math.round(durationSec / 60),
        durationSec: durationSec,
        avgCadence: avgCadence,
        bossId: boss.id,
        heroId: currentHero?.id || heroId,
        heroName: currentHero?.name || 'Little Hero',
        petId: petId,
        completedAt: nowIso,
        timestamp: Date.now(),
        dateString: nowDate.toLocaleDateString(),
        timeString: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        coinsAwarded: finalCoinsEarned,
        levelUpBonusCoins: levelUpBonusCoins,
        pointsAwarded: hasPendingBattleApproval
          ? 0
          : (this.state.habitIslands?.find(h => h.id === 'toothbrush_adventure_battle')?.points !== undefined
            ? Number(this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle').points)
            : (this.state.parentSettings?.toothbrushBattlePoints !== undefined ? Number(this.state.parentSettings.toothbrushBattlePoints) : 15)),
        xpAwarded: finalXpEarned,
        sparksAwarded: finalSparksEarned,
        petTrainingXpAwarded: petTrainingXpAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      };

      if (!this.state.taskCompletionLogs) {
        this.state.taskCompletionLogs = [];
      }
      this.state.taskCompletionLogs.unshift(completionLog);
      if (this.state.taskCompletionLogs.length > 200) {
        this.state.taskCompletionLogs.pop();
      }
      this.markDomainDirty('task_logs');

      if (!hasPendingBattleApproval) {
        this.enqueuePendingApproval({
          id: approvalReqId,
          logId: logId,
          kidId: currentHero?.id || heroId,
          kidName: currentHero?.name || 'Little Hero',
          petId: petId,
          type: 'task_point_approval',
          taskId: completionLog.taskId,
          taskTitle: completionLog.taskTitle,
          title: completionLog.taskTitle,
          zone: 'Hygiene AR Battle',
          pendingPoints: completionLog.pointsAwarded,
          tokensAwarded: finalCoinsEarned,
          levelUpBonusCoins: levelUpBonusCoins,
          levelsGained: levelsGained,
          preBattleLevel: preBattleLevel,
          preBattleXp: preBattleXp,
          preBattleXpNext: preBattleXpNext,
          xpAwarded: finalXpEarned,
          sparksAwarded: finalSparksEarned,
          petTrainingXpAwarded: petTrainingXpAwarded,
          date: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          timestamp: nowIso,
          status: 'pending'
        });
      }
    }

    // 7. Unlock Trophy Relic in HQ (structured object matching ShopView.js expectations)
    if (!this.state.recentlyUnlocked) this.state.recentlyUnlocked = [];
    const alreadyInRecent = this.state.recentlyUnlocked.some((r) => r === trophyRelic || r?.id === trophyRelic);
    if (!alreadyInRecent) {
      const displayTrophy = getTrophiesForDisplay({ ...this.state, selectedHero: currentHero }).find((t) => t.id === trophyRelic);
      const trophyTitle = displayTrophy?.title || `${boss.name} Trophy`;
      this.state.recentlyUnlocked.unshift({
        id: trophyRelic,
        title: trophyTitle,
        name: trophyTitle,
        type: 'Trophy',
        category: 'Trophies',
        image: `/assets/rewards/${trophyRelic}.svg`,
        assetUrl: `/assets/rewards/${trophyRelic}.svg`
      });
    }
    if (this.state.heroHQ && this.state.heroHQ.unlockedFurnitureIds) {
      if (!this.state.heroHQ.unlockedFurnitureIds.includes(trophyRelic)) {
        this.state.heroHQ.unlockedFurnitureIds.push(trophyRelic);
      }
      this._recordFurnitureOwner(trophyRelic, currentHero?.id || this.state.selectedHero?.id);
    }

    // Mark boss defeated in colosseum state and hygiene battle state
    if (!col.bossesDefeated) col.bossesDefeated = [];
    if (!col.bossesDefeated.includes(boss.id)) {
      col.bossesDefeated.push(boss.id);
    }
    if (!this.state.hygieneBattle) this.state.hygieneBattle = {};
    if (!this.state.hygieneBattle.colosseumBossesDefeated) this.state.hygieneBattle.colosseumBossesDefeated = [];
    if (!this.state.hygieneBattle.colosseumBossesDefeated.includes(boss.id)) {
      this.state.hygieneBattle.colosseumBossesDefeated.push(boss.id);
    }

    // Flush per-kid updates back into heroes[] if separate reference
    if (heroInArray && heroInArray !== currentHero) {
      heroInArray.coins = currentHero.coins;
      heroInArray.tokens = currentHero.tokens;
      heroInArray.level = currentHero.level;
      heroInArray.xp = currentHero.xp;
      heroInArray.xpNext = currentHero.xpNext;
      if (currentHero.petLevelMap) heroInArray.petLevelMap = { ...currentHero.petLevelMap };
      if (currentHero.petXpMap) heroInArray.petXpMap = { ...currentHero.petXpMap };
      heroInArray.streak = currentHero.streak;
      heroInArray.brushStreak = currentHero.brushStreak;
      heroInArray.brushStreakData = { ...currentHero.brushStreakData };
      heroInArray.dentalBadges = [...currentHero.dentalBadges];
      heroInArray.dentalBattleHistory = [...currentHero.dentalBattleHistory];
      heroInArray.cleanseAlbum = Object.fromEntries(
        Object.entries(currentHero.cleanseAlbum || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      heroInArray.weeklyChallenges = Object.fromEntries(
        Object.entries(currentHero.weeklyChallenges || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      heroInArray.unlockedTrophyIds = [...currentHero.unlockedTrophyIds];
      heroInArray.colosseumBossesDefeated = [...currentHero.colosseumBossesDefeated];
      heroInArray.lastBrushedMorning = currentHero.lastBrushedMorning;
      heroInArray.lastBrushedEvening = currentHero.lastBrushedEvening;
      heroInArray.dentalHabits = { ...currentHero.dentalHabits };
      heroInArray.flawlessZonesBest = currentHero.flawlessZonesBest;
    }

    this.checkAndAwardHabitBounties('brush_teeth', currentHero);

    this.applyChoreTurboBoost(15, 'Toothbrush AR Battle', true);
    this.logAction(
      `${currentHero?.name || 'Little Hero'} defeated ${boss.name} in Toothbrush Battle! 🪥🦷`,
      `+${finalCoinsEarned} ${COINS} 🪙, +${finalXpEarned} XP, +${finalSparksEarned} Sparks ⚡ for active companion pet, 100% Hygiene!`
    );

    // 8. Audio & Confetti Celebration
    Sound.fanfare();
    safeConfetti({
      particleCount: 160,
      spread: 110,
      origin: { y: 0.5 },
      colors: ['#54e98a', '#ffb961', '#38bdf8', '#f1c40f', '#06b6d4']
    });

    speakCompanion(`ROAR! You cleansed ${boss.name}! Your smile is gleaming like diamond armor!`);

    this.syncActiveHeroMirrorsToState();
    this.completeOnboarding({ save: false });
    this.saveState();

    return col.victoryReward;
  }

  // RECORD DENTAL BATTLE (Hook for dental battle completion & habit bounty streak progression)
  recordDentalBattle(bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85) {
    const currentHero = this.getSelectedHero() || this.state.selectedHero;
    this.checkAndAwardHabitBounties('brush_teeth', currentHero);
    return this.completeToothbrushBattle(bossId, durationSec, avgCadence);
  }

  getDentalBadges(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const unlockedIds = Array.isArray(hero?.dentalBadges)
      ? hero.dentalBadges
      : (this.state.dentalBadges || ['enamel_guardian']);
    return _getDentalBadges().map(b => ({
      ...b,
      unlocked: unlockedIds.includes(b.id)
    }));
  }


  // ---------------------------------------------------------
  // PET EXPEDITIONS & MINI-ADVENTURES 1.0
  // ---------------------------------------------------------

  openExpeditionModal(petId = null, tab = 'dispatch') {
    if (!this.state.expeditionModal) {
      this.state.expeditionModal = { isOpen: false, selectedPetId: null, selectedBiomeId: 'fern_woods', selectedDuration: 15, snackPacked: false, activeTab: 'dispatch' };
    }
    this.state.expeditionModal.isOpen = true;
    this.state.expeditionModal.activeTab = tab;
    if (petId) {
      this.state.expeditionModal.selectedPetId = petId;
    } else if (!this.state.expeditionModal.selectedPetId) {
      // Pick first idle unlocked pet
      const hero = this.getSelectedHero();
      this._ensureHeroJourneyFields(hero);
      const unlockedIds = hero?.unlockedPetIds || [1];
      const activeExpeditionPetIds = (hero?.activeExpeditions || []).map(e => String(e.petId));
      const idlePetId = unlockedIds.find(id => !activeExpeditionPetIds.includes(String(id)));
      this.state.expeditionModal.selectedPetId = idlePetId || unlockedIds[0] || 1;
    }
    this.notify();
  }

  closeExpeditionModal() {
    if (this.state.expeditionModal) {
      this.state.expeditionModal.isOpen = false;
    }
    this.notify();
  }

  setExpeditionModalTab(tab) {
    if (this.state.expeditionModal) {
      this.state.expeditionModal.activeTab = tab;
      this.notify();
    }
  }

  _syncSanctuaryExpeditionForHero(hero = this.getSelectedHero()) {
    const sanct = this.getPetSanctuaryState();
    if (!sanct) return sanct;
    const active = Array.isArray(hero?.activeExpeditions) ? hero.activeExpeditions : [];
    if (active.length === 0) {
      sanct.expedition = { active: false };
      return sanct;
    }
    const currentPetId = sanct.expedition?.active ? String(sanct.expedition.petId) : null;
    const target = (currentPetId && active.find((e) => e && String(e.petId) === currentPetId)) || active[0];
    if (target) {
      const startTime = Number(target.startTime) || Date.now();
      const endTime = Number(target.endTime) || startTime;
      sanct.expedition = {
        active: true,
        petId: String(target.petId),
        startTime,
        durationMs: Math.max(0, endTime - startTime)
      };
    } else {
      sanct.expedition = { active: false };
    }
    return sanct;
  }

  startPetExpedition(petId, biomeId = 'fern_woods', durationMinutes = 15, snackPacked = false) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const rawPetId = petId || (hero && hero.activePetId) || '1';
    const durationMs = durationMinutes * 60 * 1000;
    const now = Date.now();

    const activeList = hero.activeExpeditions;
    const heroLevel = hero?.level || 1;
    const maxSlots = heroLevel >= 3 ? 2 : 1;

    const pId = Number(rawPetId) || rawPetId;
    const isAlreadyExploring = activeList.some(e => String(e.petId) === String(pId));
    if (!isAlreadyExploring && activeList.length < maxSlots) {
      const builtInPets = getPetsDatabase();
      const pet = this.state.pets.find(p => String(p.id) === String(pId)) || builtInPets.find(p => String(p.id) === String(pId)) || this.state.pets[0] || builtInPets[0];
      const biome = getExpeditionBiome(biomeId);
      const affinity = calculateExpeditionAffinity(pet, biomeId);

      // If snack packed, deduct small treat tokens (free if insufficient)
      if (snackPacked && (hero.coins || 0) >= 5) {
        hero.coins -= 5;
      }

      const expeditionRecord = {
        id: 'exp_' + now + '_' + secureRandomHex(2),
        petId: pId,
        petName: pet.name,
        petAvatar: pet.avatar,
        biomeId: biome.id,
        biomeName: biome.name,
        biomeEmoji: biome.emoji,
        durationMinutes: durationMinutes,
        startTime: now,
        endTime: now + durationMs,
        snackPacked: snackPacked,
        affinityBonus: affinity.hasAffinity
      };

      activeList.push(expeditionRecord);

      this.logAction(
        `${pet.name} departed for ${biome.name}! 🎒🗺️`,
        `${durationMinutes}-min expedition • ${affinity.hasAffinity ? '+35% Affinity Bonus 🌟' : 'Perimeter Exploration'}`
      );
    }

    const sanct = this._syncSanctuaryExpeditionForHero(hero);
    this.syncActiveHeroMirrorsToState();

    Sound.tap();
    if (this.state.expeditionModal) {
      this.state.expeditionModal.activeTab = 'active';
    }

    this.saveState();

    return {
      success: true,
      expedition: sanct.expedition
    };
  }

  applyChoreTurboBoost(minutes = 15, sourceTaskTitle = 'Chore Completion', skipSave = false) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    if (hero && Array.isArray(this.state.activeExpeditions)) {
      const heroIds = (hero.activeExpeditions || []).map(e => e && e.id).join(',');
      const mirrorIds = this.state.activeExpeditions.map(e => e && e.id).join(',');
      if (heroIds !== mirrorIds) {
        hero.activeExpeditions = cloneJourneyValue(this.state.activeExpeditions);
      }
    }
    const active = hero?.activeExpeditions || [];
    const now = Date.now();
    let completedAny = false;
    const boostedCount = active.length;
    const cutMs = minutes * 60 * 1000;

    if (boostedCount === 0) return { boostedCount: 0, completedAny: false };

    active.forEach(exp => {
      exp.endTime = Math.max(now, exp.endTime - cutMs);
      if (exp.endTime <= now) {
        completedAny = true;
      }
    });

    this._syncSanctuaryExpeditionForHero(hero);
    this.syncActiveHeroMirrorsToState();

    this.logAction(
      `🚀 Chore Turbo Boost: -${minutes} mins travel time!`,
      `Triggered by ${sourceTaskTitle}. Active expeditions rushed closer to home!`
    );

    if (!skipSave) {
      this.saveState();
    }

    return {
      boostedCount,
      completedAny
    };
  }

  claimExpeditionRewards(expeditionId) {
    const currentHero = this.getSelectedHero();
    this._ensureHeroJourneyFields(currentHero);
    let activeList = currentHero.activeExpeditions;
    if (Array.isArray(this.state.activeExpeditions) && this.state.activeExpeditions !== activeList) {
      const hasInMirror = expeditionId
        ? this.state.activeExpeditions.some(e => e.id === expeditionId)
        : this.state.activeExpeditions.length > 0;
      if (hasInMirror && (!expeditionId || !activeList.some(e => e.id === expeditionId))) {
        currentHero.activeExpeditions = this.state.activeExpeditions;
        activeList = currentHero.activeExpeditions;
      }
    }
    const sanct = this.getPetSanctuaryState();

    if (!expeditionId && activeList.length === 0 && sanct.expedition && sanct.expedition.active) {
      const exp = sanct.expedition;
      const elapsed = Date.now() - exp.startTime;
      if (elapsed >= exp.durationMs) {
        currentHero.coins = (currentHero.coins || 0) + 100;
        this.addPetCareXp(exp.petId, 20);
        this.addXP(35);
        sanct.expedition = { active: false };
        this.syncActiveHeroMirrorsToState();
        Sound.fanfare();
        confetti({ particleCount: 80, spread: 80, origin: { y: 0.5 } });
        this.saveState();
        return { coins: 100, sparks: 20, xp: 35 };
      }
      return null;
    }

    if (!expeditionId && activeList.length > 0) {
      const now = Date.now();
      const ready = activeList.find(e => now >= e.endTime);
      if (ready) expeditionId = ready.id;
    }

    const expIdx = activeList.findIndex(e => e.id === expeditionId);
    if (expIdx === -1) return null;

    const expedition = activeList[expIdx];
    const pet = this.state.pets.find(p => String(p.id) === String(expedition.petId)) || this.state.pets[0];

    const rewards = generateExpeditionRewards(expedition, pet);

    // 1. Award Pet Training XP to exploring pet
    this.addPetCareXp(pet.id, rewards.sparksAwarded);

    // 2. Award Tokens & XP to hero
    currentHero.coins = (currentHero.coins || 0) + rewards.coinsAwarded;
    this.addXP(rewards.xpAwarded);

    // 3. Companion Pet Joy & Energy Boost
    const pStats = this.ensurePetStats(pet.id);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 25);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 15);

    // 4. Artifact Drop (scoped to active hero)
    if (rewards.artifactDropped) {
      const alreadyHas = currentHero.unlockedArtifacts.some(a => a && a.id === rewards.artifactDropped.id);
      if (!alreadyHas) {
        currentHero.unlockedArtifacts.push(rewards.artifactDropped);
      }
    }

    // 5. Exclusive Pet Gear Drop
    if (rewards.gearDropped) {
      if (!this.state.inventory) this.state.inventory = [];
      if (!this.state.inventory.includes(rewards.gearDropped.name)) {
        this.state.inventory.push(rewards.gearDropped.name);
      }
      if (!currentHero.inventory) currentHero.inventory = [];
      if (!currentHero.inventory.includes(rewards.gearDropped.name)) {
        currentHero.inventory.push(rewards.gearDropped.name);
      }
    }

    // 6. Save Postcard to active hero's Expedition History (capped at EXPEDITION_HISTORY_CAP)
    currentHero.expeditionHistory.unshift({
      ...expedition,
      claimedAt: Date.now(),
      rewards: rewards,
      postcard: rewards.postcard
    });
    if (currentHero.expeditionHistory.length > EXPEDITION_HISTORY_CAP) {
      currentHero.expeditionHistory.length = EXPEDITION_HISTORY_CAP;
    }

    // Remove from active hero's active expeditions and resync sanctuary & mirrors
    activeList.splice(expIdx, 1);
    this._syncSanctuaryExpeditionForHero(currentHero);
    this.syncActiveHeroMirrorsToState();

    // 7. Audit Log for Parent Portal. Coins/XP/sparks auto-issue above;
    // Gold Points are queued below for Parent Approval instead of being
    // logged as already-approved.
    const nowIso = new Date().toISOString();
    const logId = 'exp_log_' + Date.now();
    const approvalReqId = 'task_expedition_' + expedition.biomeId + '_' + Date.now();
    const pendingPoints = 10;
    const completionLog = {
      id: logId,
      taskId: 'expedition_' + expedition.biomeId,
      taskTitle: `Pet Expedition: ${pet.name} returned from ${expedition.biomeName}`,
      zone: 'Pet Expeditions',
      category: 'companion_exploration',
      durationMinutes: expedition.durationMinutes,
      petId: pet.id,
      petName: pet.name,
      biomeId: expedition.biomeId,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: rewards.coinsAwarded,
      pointsAwarded: pendingPoints,
      xpAwarded: rewards.xpAwarded,
      sparksAwarded: rewards.sparksAwarded,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: 'expedition_' + expedition.biomeId,
      title: completionLog.taskTitle,
      zone: 'Pet Expeditions',
      pendingPoints,
      tokensAwarded: rewards.coinsAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${pet.name} returned from ${expedition.biomeName}! 🎒✨`,
      `+${rewards.sparksAwarded} Sparks ⚡, +${rewards.coinsAwarded} Coins 🪙 auto-issued, +${rewards.xpAwarded} XP${rewards.artifactDropped ? ' & Found ' + rewards.artifactDropped.name : ''} (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 140,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#2ecc71', '#3498db', '#9b59b6', '#f39c12', '#00bcd4']
    });

    const dropMessage = rewards.artifactDropped
      ? `\n🏺 DISCOVERED ARTIFACT: "${rewards.artifactDropped.name}" added to Souvenir Shelf!`
      : '';
    const gearMessage = rewards.gearDropped
      ? `\n🧢 EXCLUSIVE GEAR: "${rewards.gearDropped.name}" added to Pet Locker!`
      : '';

    this.showReward(
      `${pet.name.toUpperCase()} RETURNED! 🎒🎉`,
      `⚡ +${rewards.sparksAwarded * 2} Training XP for ${pet.name}!\n🪙 +${rewards.coinsAwarded} ${HABIT_COINS} & +${rewards.xpAwarded} XP!\n💌 New illustrated postcard added to your Journal!${dropMessage}${gearMessage}`,
      rewards.coinsAwarded,
      rewards.xpAwarded,
      null,
      'explore'
    );

    this.saveState();

    return {
      rewards,
      pet,
      expedition
    };
  }

  recallPetExpedition(expeditionId) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const activeList = hero.activeExpeditions;
    const idx = activeList.findIndex(e => e.id === expeditionId);
    if (idx === -1) return false;

    const exp = activeList[idx];
    activeList.splice(idx, 1);
    this._syncSanctuaryExpeditionForHero(hero);
    this.syncActiveHeroMirrorsToState();

    this.logAction(
      `${exp.petName} was safely recalled home 🏡`,
      `Expedition to ${exp.biomeName} cancelled without penalty.`
    );

    Sound.tap();
    this.saveState();
    return true;
  }

  getExpeditionStats(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
      (this.state.heroes || []).find((h) => h && h.id === targetId) ||
      this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const history = hero?.expeditionHistory || [];
    const active = hero?.activeExpeditions || [];
    const artifacts = hero?.unlockedArtifacts || [];

    const totalSparksForaged = history.reduce((sum, h) => sum + (h.rewards?.sparksAwarded || 0), 0);
    const totalMinutesExplored = history.reduce((sum, h) => sum + (h.durationMinutes || 0), 0);

    return {
      activeCount: active.length,
      completedCount: history.length,
      totalSparksForaged,
      totalMinutesExplored,
      artifactsCount: artifacts.length,
      recentPostcards: history.map(h => h.postcard).filter(Boolean).slice(0, 10)
    };
  }

  getDentalStats(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const history = Array.isArray(hero?.dentalBattleHistory)
      ? hero.dentalBattleHistory
      : (this.state.dentalBattleHistory || []);
    const totalBattles = history.length;
    const avgCadenceAll = totalBattles > 0
      ? Math.round(history.reduce((sum, h) => sum + (h.avgCadence || 80), 0) / totalBattles)
      : 85;
    const bossesDefeated = {};
    _getHygieneBosses().forEach((b) => {
      bossesDefeated[b.id] = history.filter((h) => h.bossId === b.id).length;
    });
    return {
      totalBattles,
      avgCadence: avgCadenceAll,
      bossesDefeated,
      badges: this.getDentalBadges(targetId),
      recentBattles: history.slice(0, 10)
    };
  }

  // ---------------------------------------------------------
  // AI SPARK AUTONOMOUS MICRO-QUESTS
  // ---------------------------------------------------------
  setAiQuests(quests, heroId = null) {
    const questList = Array.isArray(quests) ? quests : [];
    const currentHero = this.state.selectedHero;
    const hId = heroId || currentHero?.id || 'hero_1';
    // Quests that arrive after the kid switched heroes belong to the hero they were
    // asked for, never to whoever is selected now.
    const isForSelectedHero = !currentHero || !currentHero.id || currentHero.id === hId;

    if (isForSelectedHero) this.state.aiQuests = questList;
    if (!this.state.heroAiQuestsMap) {
      this.state.heroAiQuestsMap = {};
    }
    this.state.heroAiQuestsMap[hId] = questList;

    if (currentHero && isForSelectedHero) {
      currentHero.aiQuests = questList;
    }
    const heroIdx = (this.state.heroes || []).findIndex((h) => h.id === hId);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].aiQuests = questList;
    }

    this.saveState();
  }

  getAiQuests(heroId = null) {
    const hId = heroId || this.state.selectedHero?.id;
    const heroMapQuests = (hId && this.state.heroAiQuestsMap?.[hId]) || [];
    const selectedHeroQuests = (hId && this.state.selectedHero?.id === hId && this.state.selectedHero?.aiQuests) || [];
    const globalQuests = this.state.aiQuests || [];

    const all = [...heroMapQuests];
    const seen = new Set(all.map((q) => q.id));

    selectedHeroQuests.forEach((q) => {
      if (q && q.id && !seen.has(q.id)) {
        seen.add(q.id);
        all.push(q);
      }
    });

    if (!hId || (this.state.selectedHero && this.state.selectedHero.id === hId)) {
      globalQuests.forEach((q) => {
        if (q && q.id && !seen.has(q.id)) {
          seen.add(q.id);
          all.push(q);
        }
      });
    }

    return all;
  }

  completeAiQuest(questId, verifiedResult = null) {
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';
    const quests = this.getAiQuests(heroId);
    const quest = (this.state.aiQuests || []).find((q) => q.id === questId) || quests.find((q) => q.id === questId);
    if (!quest) return;

    const coins = verifiedResult?.coinsEarned ?? quest.coinReward ?? 25;
    const points = verifiedResult?.pointsEarned ?? quest.pointReward ?? 10;
    const xp = verifiedResult?.xpEarned ?? quest.xpReward ?? 35;

    const logId = generateId('compl_ai_', 7);
    const approvalReqId = 'task_ai_' + quest.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const completionLog = {
      id: logId,
      taskId: quest.id,
      taskTitle: quest.title,
      zone: 'AI Spark Quests',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coins,
      pointsAwarded: points,
      xpAwarded: xp,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    quest.completed = true;
    if (this.state.heroAiQuestsMap?.[heroId]) {
      const qInMap = this.state.heroAiQuestsMap[heroId].find((q) => q.id === questId);
      if (qInMap) qInMap.completed = true;
    }

    currentHero.coins += coins;
    this.addXP(xp);
    this.awardTaskCareSynergy(quest.id, 'ai_quest');
    recordJourneyCompletion(this, {
      heroId,
      kind: 'ai_quest',
      taskId: quest.id,
      choreKey: quest.choreKey || null,
      title: quest.title,
      targetAction: quest.targetAction || '',
      description: quest.description || '',
      category: quest.category || '',
      zone: 'AI Spark Quests',
      boostExpedition: false
    });
    Sound.coin();
    Sound.fanfare();

    try {
      confetti({
        particleCount: 60,
        spread: 75,
        origin: { y: 0.6 },
        colors: ['#3498db', '#f1c40f', '#2ecc71', '#9b59b6']
      });
      triggerInteractiveCelebration(40);
    } catch (err) {
      ignoreExpectedError('quest completion confetti skipped when canvas unavailable', err);
    }

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: quest.id,
      title: quest.title,
      zone: 'AI Spark Quests',
      pendingPoints: points,
      tokensAwarded: coins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(`${currentHero.name} completed AI Spark Quest: '${quest.title}'`, `+${coins} ${COINS} 🪙 auto-issued. (${points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Spark Quest Done!`,
      `🪙 +${coins} ${HABIT_COINS} auto-added to wallet!\n⭐ +${points} Gold Points sent to Parent for approval.`,
      coins,
      xp,
      null,
      quest.icon || 'auto_awesome'
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  }

  addXP(amount) {
    const hero = this.state.selectedHero;
    hero.xp += amount;
    let levelsGained = 0;
    let bonusCoinsEarned = 0;
    while (hero.xp >= hero.xpNext) {
      hero.level += 1;
      hero.xp = hero.xp - hero.xpNext;
      hero.xpNext = Math.round(hero.xpNext * 1.35);
      hero.coins += 50;
      levelsGained += 1;
      bonusCoinsEarned += 50;
    }

    if (levelsGained > 0) {
      Sound.levelUp();
      Sound.sparkle();
      Sound.coin();

      safeConfetti({
        particleCount: 120,
        spread: 100,
        origin: { y: 0.5 },
        colors: ['#f1c40f', '#2ecc71', '#54e98a', '#ffffff']
      });

      this.showReward(
        `LEVEL UP! Hero Level ${hero.level}!`,
        levelsGained > 1
          ? `You unlocked new equipment and earned +${bonusCoinsEarned} Bonus ${COINS} across ${levelsGained} levels!`
          : `You unlocked new equipment and earned +50 Bonus ${COINS}!`,
        bonusCoinsEarned,
        0,
        hero.avatar,
        'military_tech'
      );
    }

    return { levelsGained, bonusCoinsEarned };
  }

  addCoins(amount, options = {}) {
    if (!amount || isNaN(amount)) return;
    const hero = this.state.selectedHero;
    if (!hero) return;
    hero.coins = (hero.coins || 0) + Number(amount);
    const skipNotify = Boolean(options && typeof options === 'object' ? options.skipNotify : options);
    this.saveState(false, skipNotify);
  }

  feedPet(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);
    const activePet = this.getActivePet();

    if (stats.hunger >= 100) {
      this.showReward(
        'Your Pet is Full!',
        'Your companion has plenty of energy right now!',
        0,
        0,
        activePet.avatar,
        'nutrition'
      );
      return;
    }

    stats.hunger = Math.min(100, (stats.hunger || 75) + 25);
    stats.joy = Math.min(100, (stats.joy || 85) + 15);
    stats.energy = Math.min(100, (stats.energy || 65) + 20);

    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hunger = stats.hunger;
      sanct.petNeedsMap[id].joy = stats.joy;
      sanct.petNeedsMap[id].energy = stats.energy;
    }
    this.touchPetNeeds(sanct, id);

    this.addXP(10);
    Sound.crunch();
    Sound.chirp();
    this.saveState();
  }

  playWithPet(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);

    // Increases BOTH Joy and Energy (not decreasing)
    stats.joy = Math.min(100, (stats.joy || 85) + 20);
    stats.energy = Math.min(100, (stats.energy || 65) + 15);

    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].joy = stats.joy;
      sanct.petNeedsMap[id].energy = stats.energy;
    }
    this.touchPetNeeds(sanct, id);

    this.addXP(15);
    Sound.cheer();
    this.saveState();
  }

  equipPetGear(gearTitle, petId, gearId) {
    if (['head', 'back', 'chest', 'feet'].includes(petId)) {
      return this.equipPetStudioGear(gearTitle, petId, gearId);
    }
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedGearMap) {
      this.state.equippedGearMap = {};
    }
    this.state.equippedGearMap[id] = gearTitle;
    this.state.equippedPetGear = gearTitle;
    if (this.state.selectedHero) {
      this.state.selectedHero.equippedPetGear = gearTitle;
    }
    Sound.sparkle();
    Sound.fanfare();
    confetti({
      particleCount: 45,
      spread: 60,
      origin: { y: 0.6 },
      colors: ['#f1c40f', '#2ecc71', '#3498db']
    });
    this.saveState();
  }

  unequipPetGear(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedGearMap) {
      this.state.equippedGearMap = {};
    }
    this.state.equippedGearMap[id] = null;
    this.state.equippedPetGear = null;
    if (this.state.selectedHero) {
      this.state.selectedHero.equippedPetGear = null;
    }
    Sound.click();
    this.saveState();
  }

  getEquippedPetGear(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (this.state.equippedGearMap && this.state.equippedGearMap[id] !== undefined) {
      return this.state.equippedGearMap[id];
    }
    return this.state.selectedHero?.equippedPetGear || this.state.equippedPetGear || null;
  }

  getEquippedPetGearSlots(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedPetGearSlots) {
      this.state.equippedPetGearSlots = {};
    }
    if (!this.state.equippedPetGearSlots[id]) {
      this.state.equippedPetGearSlots[id] = { hat: 'Enchanted Wizard Hat', cape: null, aura: null };
    }
    return { hat: null, cape: null, aura: null, ...this.state.equippedPetGearSlots[id] };
  }

  equipPetSlotGear(petId, slot, itemTitle) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedPetGearSlots) {
      this.state.equippedPetGearSlots = {};
    }
    if (!this.state.equippedPetGearSlots[id]) {
      this.state.equippedPetGearSlots[id] = { hat: null, cape: null, aura: null };
    }

    // Toggle off if same item is clicked
    if (this.state.equippedPetGearSlots[id][slot] === itemTitle) {
      this.state.equippedPetGearSlots[id][slot] = null;
    } else {
      this.state.equippedPetGearSlots[id][slot] = itemTitle;
    }

    // Sync legacy equippedPetGear if slot is hat
    if (slot === 'hat') {
      this.state.equippedPetGear = this.state.equippedPetGearSlots[id].hat;
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGear = this.state.equippedPetGearSlots[id].hat;
      }
    }

    Sound.sparkle();
    confetti({
      particleCount: 35,
      spread: 50,
      origin: { y: 0.6 }
    });
    this.saveState();
  }

  openPetLockerModal(petId) {
    const id = petId || this.getActivePet().id;
    this.state.petLockerModal = { isOpen: true, petId: id };
    this.notify();
  }

  closePetLockerModal() {
    this.state.petLockerModal = { isOpen: false, petId: null };
    this.notify();
  }

  // --- PET GEAR STUDIO & SKELETAL RIG METHODS ---

  _extractGearId(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return null;
    if (typeof rawVal === 'string') return rawVal.trim() || null;
    if (typeof rawVal === 'object') {
      const candidate = rawVal.id || rawVal.gearId || rawVal.name || rawVal.title || null;
      return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
    }
    return null;
  }

  _resolveLegacyGearEntry(rawVal, preferredSlot = null, stateObj = this.state) {
    const rawId = this._extractGearId(rawVal);
    if (!rawId) return null;

    const lower = rawId.toLowerCase();
    const categories = ['masks', 'capes', 'armor', 'boots'];

    const petGearCatalog = _getPetGearCatalog();
    for (const cat of categories) {
      const list = petGearCatalog[cat] || [];
      const byId = list.find((item) => item && item.id === rawId);
      if (byId) return { slot: cat, id: byId.id };
      const byName = list.find((item) => item && (String(item.name || '').toLowerCase() === lower || String(item.title || '').toLowerCase() === lower));
      if (byName) return { slot: cat, id: byName.id };
    }

    const customGear = Array.isArray(stateObj?.parentCustomGear) ? stateObj.parentCustomGear : [];
    const customHit = customGear.find(
      (item) => item && (item.id === rawId || String(item.name || '').toLowerCase() === lower || String(item.title || '').toLowerCase() === lower)
    );
    if (customHit) {
      const slot = normalizeGearSlot(customHit.socket || customHit.category || preferredSlot || 'masks');
      return { slot, id: customHit.id };
    }

    if (preferredSlot) {
      const slotMap = {
        hat: 'masks',
        head: 'masks',
        helmet: 'masks',
        masks: 'masks',
        cape: 'capes',
        back: 'capes',
        wings: 'capes',
        capes: 'capes',
        chest: 'armor',
        armor: 'armor',
        feet: 'boots',
        legs: 'boots',
        boots: 'boots'
      };
      const mappedSlot = slotMap[String(preferredSlot).toLowerCase()];
      if (mappedSlot) {
        return { slot: mappedSlot, id: rawId };
      }
    }

    return null;
  }

  _normalizePetGearEntry(rawEntry = {}) {
    const masks = this._extractGearId(rawEntry.masks ?? rawEntry.head ?? null);
    const capes = this._extractGearId(rawEntry.capes ?? rawEntry.back ?? null);
    const armor = this._extractGearId(rawEntry.armor ?? rawEntry.chest ?? null);
    const boots = this._extractGearId(rawEntry.boots ?? rawEntry.feet ?? null);
    return {
      masks,
      capes,
      armor,
      boots,
      head: masks,
      back: capes,
      chest: armor,
      feet: boots
    };
  }

  migrateLegacyPetGearState(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return {};
    if (!stateObj.equippedPetGearMap || typeof stateObj.equippedPetGearMap !== 'object') {
      stateObj.equippedPetGearMap = {};
    }

    const targetMap = stateObj.equippedPetGearMap;

    const ensureEntry = (petId) => {
      const pId = String(petId || stateObj.selectedHero?.activePetId || '1');
      if (!targetMap[pId] || typeof targetMap[pId] !== 'object') {
        targetMap[pId] = this._normalizePetGearEntry({});
      } else {
        targetMap[pId] = this._normalizePetGearEntry(targetMap[pId]);
      }
      return targetMap[pId];
    };

    const assignIfEmpty = (petId, slot, gearId) => {
      if (!slot || !gearId) return;
      const entry = ensureEntry(petId);
      const norm = normalizeGearSlot(slot);
      if (!entry[norm]) {
        entry[norm] = gearId;
        if (norm === 'masks') entry.head = gearId;
        if (norm === 'capes') entry.back = gearId;
        if (norm === 'armor') entry.chest = gearId;
        if (norm === 'boots') entry.feet = gearId;
      }
    };

    // 1. Normalize any existing entries in equippedPetGearMap (coercing objects -> string IDs)
    Object.keys(targetMap).forEach((pId) => {
      if (targetMap[pId] && typeof targetMap[pId] === 'object') {
        targetMap[pId] = this._normalizePetGearEntry(targetMap[pId]);
      }
    });

    // 2. Merge hero-level equippedPetGearMap if present
    const heroMap = stateObj.selectedHero?.equippedPetGearMap;
    if (heroMap && typeof heroMap === 'object') {
      Object.keys(heroMap).forEach((pId) => {
        const normalized = this._normalizePetGearEntry(heroMap[pId] || {});
        ['masks', 'capes', 'armor', 'boots'].forEach((slot) => {
          if (normalized[slot]) assignIfEmpty(pId, slot, normalized[slot]);
        });
      });
    }

    // 3. Migrate legacy state.petGear ({ [petId]: { masks|head|capes|back|armor|chest|boots|feet } })
    if (stateObj.petGear && typeof stateObj.petGear === 'object') {
      Object.keys(stateObj.petGear).forEach((pId) => {
        const legacyPet = stateObj.petGear[pId];
        if (!legacyPet || typeof legacyPet !== 'object') return;
        Object.entries(legacyPet).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
        });
      });
      // Keep the old record: an item whose slot was already filled, or whose slot key is unknown,
      // was not migrated, and the parent should not lose it silently.
      stateObj.legacyPetGearBackup = { ...(stateObj.legacyPetGearBackup || {}), ...stateObj.petGear };
      delete stateObj.petGear;
    }

    // 4. Migrate legacy state.equippedPetGearSlots ({ [petId]: { hat, cape, aura } })
    if (stateObj.equippedPetGearSlots && typeof stateObj.equippedPetGearSlots === 'object') {
      Object.keys(stateObj.equippedPetGearSlots).forEach((pId) => {
        const legacySlots = stateObj.equippedPetGearSlots[pId];
        if (!legacySlots || typeof legacySlots !== 'object') return;
        Object.entries(legacySlots).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
        });
      });
    }

    // 5. Migrate legacy single-string state.equippedGearMap / equippedPetGear
    const activePetId = String(stateObj.selectedHero?.activePetId || '1');
    if (stateObj.equippedGearMap && typeof stateObj.equippedGearMap === 'object') {
      Object.entries(stateObj.equippedGearMap).forEach(([pId, rawVal]) => {
        const resolved = this._resolveLegacyGearEntry(rawVal, null, stateObj);
        if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
      });
    }

    const legacySingle = stateObj.equippedPetGear ?? stateObj.selectedHero?.equippedPetGear ?? null;
    if (legacySingle) {
      if (typeof legacySingle === 'object') {
        Object.entries(legacySingle).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(activePetId, resolved.slot, resolved.id);
        });
      } else {
        const resolved = this._resolveLegacyGearEntry(legacySingle, null, stateObj);
        if (resolved) assignIfEmpty(activePetId, resolved.slot, resolved.id);
      }
    }

    // 6. Mirror normalized equippedPetGearMap onto selectedHero for cloud sync compatibility
    if (stateObj.selectedHero) {
      if (!stateObj.selectedHero.equippedPetGearMap || typeof stateObj.selectedHero.equippedPetGearMap !== 'object') {
        stateObj.selectedHero.equippedPetGearMap = {};
      }
      Object.keys(targetMap).forEach((pId) => {
        stateObj.selectedHero.equippedPetGearMap[pId] = { ...targetMap[pId] };
      });
    }

    return targetMap;
  }

  getEquippedPetStudioGear(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    if (!this.state.equippedPetGearMap) {
      this.state.equippedPetGearMap = {};
    }
    if (!this.state.equippedPetGearMap[id] && this.state.selectedHero?.equippedPetGearMap?.[id]) {
      this.state.equippedPetGearMap[id] = this._normalizePetGearEntry(this.state.selectedHero.equippedPetGearMap[id]);
    }
    if (!this.state.equippedPetGearMap[id]) {
      this.state.equippedPetGearMap[id] = {
        masks: 'crown_golden_horn',
        capes: 'cape_classic',
        armor: 'collar_titan',
        boots: 'boots_speed_neon',
        head: 'crown_golden_horn',
        back: 'cape_classic',
        chest: 'collar_titan',
        feet: 'boots_speed_neon'
      };
    }
    const normalized = this._normalizePetGearEntry(this.state.equippedPetGearMap[id]);
    this.state.equippedPetGearMap[id] = normalized;
    return { ...normalized };
  }

  equipPetStudioGear(petId, slot, gearId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const norm = normalizeGearSlot(slot);
    if (!this.state.equippedPetGearMap) {
      this.state.equippedPetGearMap = {};
    }
    if (!this.state.equippedPetGearMap[id]) {
      this.getEquippedPetStudioGear(id);
    } else {
      this.state.equippedPetGearMap[id] = this._normalizePetGearEntry(this.state.equippedPetGearMap[id]);
    }

    const normalizedGearId = this._extractGearId(gearId);

    // Toggle off if already equipped; explicit null always unequips
    const isEquipped = normalizedGearId !== null && this.state.equippedPetGearMap[id][norm] === normalizedGearId;
    const nextVal = normalizedGearId === null || isEquipped ? null : normalizedGearId;
    this.state.equippedPetGearMap[id][norm] = nextVal;

    // Keep legacy socket keys in sync
    if (norm === 'masks') this.state.equippedPetGearMap[id].head = nextVal;
    if (norm === 'capes') this.state.equippedPetGearMap[id].back = nextVal;
    if (norm === 'armor') this.state.equippedPetGearMap[id].chest = nextVal;
    if (norm === 'boots') this.state.equippedPetGearMap[id].feet = nextVal;

    if (this.state.selectedHero) {
      if (!this.state.selectedHero.equippedPetGearMap) this.state.selectedHero.equippedPetGearMap = {};
      this.state.selectedHero.equippedPetGearMap[id] = { ...this.state.equippedPetGearMap[id] };
      this.syncSelectedHeroWithHeroes();
    }

    Sound.gearSnap();
    safeConfetti({
      particleCount: 25,
      spread: 45,
      origin: { y: 0.6 }
    });
    this.saveState();
    return { ...this.state.equippedPetGearMap[id] };
  }

  getCustomGearDyes(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.customGearDyesMap) {
      this.state.customGearDyesMap = {};
    }
    if (!this.state.customGearDyesMap[id]) {
      this.state.customGearDyesMap[id] = { head: '#f59e0b', back: '#ef4444', chest: '#475569', feet: '#10b981' };
    }
    return { head: null, back: null, chest: null, feet: null, ...this.state.customGearDyesMap[id] };
  }

  setCustomGearDye(petId, slot, colorHex) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.customGearDyesMap) {
      this.state.customGearDyesMap = {};
    }
    if (!this.state.customGearDyesMap[id]) {
      this.state.customGearDyesMap[id] = {};
    }
    this.state.customGearDyesMap[id][slot] = colorHex;

    if (this.state.selectedHero) {
      if (!this.state.selectedHero.customGearDyesMap) this.state.selectedHero.customGearDyesMap = {};
      this.state.selectedHero.customGearDyesMap[id] = { ...this.state.customGearDyesMap[id] };
    }

    Sound.sparkle();
    this.saveState();
    return this.state.customGearDyesMap[id];
  }

  getActivePetGearBuffs(petId = null) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const equipped = this.getEquippedPetStudioGear(id);
    return calculateActiveGearBuffs(equipped);
  }

  
  getPendingGiftCrates() {
    return this.state.pendingGiftCrates || [];
  }

  getPendingBounties() {
    return this.state.pendingBounties || [];
  }

  /** True when this hero has already opened the crate (a crate for "all kids" is opened once per kid). */
  isGiftCrateOpenFor(crate, heroId) {
    if (!crate) return true;
    if (Array.isArray(crate.openedByHeroIds)) return crate.openedByHeroIds.includes(heroId);
    return Boolean(crate.unboxed); // crates made before per-kid tracking
  }

  /** Unopened gift crates this hero should see (their own, or ones for all kids). */
  getGiftCratesForHero(heroId) {
    const id = heroId || this.state.selectedHero?.id || 'hero_1';
    return (this.state.pendingGiftCrates || []).filter((c) =>
      (!c.targetChildProfile || c.targetChildProfile === 'all' || c.targetChildProfile === id) &&
      !this.isGiftCrateOpenFor(c, id)
    );
  }

  /**
   * Put a parent-crafted item into ONE kid's hands. Used when they open a gift crate or finish a bounty.
   * Weapons go in that kid's inventory (and are equipped), pet gear goes on that kid's active pet,
   * furniture unlocks in the shared Hero HQ. Never touches another kid.
   */
  grantStudioItemToHero(item, category, heroId) {
    if (!item || !item.id) return false;
    const id = heroId || this.state.selectedHero?.id;
    if (!id) return false;
    const targets = [];
    const listed = (this.state.heroes || []).find((h) => h.id === id);
    if (listed) targets.push(listed);
    if (this.state.selectedHero && this.state.selectedHero.id === id && !targets.includes(this.state.selectedHero)) {
      targets.push(this.state.selectedHero);
    }
    const kind = String(item.category || '').toLowerCase() === 'weapons' ? 'weapon' : (category || 'gear');

    if (kind === 'weapon') {
      targets.forEach((h) => {
        if (!h.inventory) h.inventory = ['laser_toothbrush'];
        if (!h.inventory.includes(item.id)) h.inventory.push(item.id);
        h.equippedWeapon = item.id;
      });
    } else if (kind === 'gear' && item.socket) {
      const norm = normalizeGearSlot(item.socket);
      const petId = (listed || this.state.selectedHero || {}).activePetId || 1;
      if (!this.state.equippedPetGearMap) this.state.equippedPetGearMap = {};
      const entry = this.state.equippedPetGearMap[petId] || { masks: null, capes: null, armor: null, boots: null };
      entry[norm] = item.id;
      if (norm === 'masks') entry.head = item.id;
      if (norm === 'capes') entry.back = item.id;
      if (norm === 'armor') entry.chest = item.id;
      if (norm === 'boots') entry.feet = item.id;
      this.state.equippedPetGearMap[petId] = entry;
      targets.forEach((h) => {
        if (!h.equippedPetGearMap) h.equippedPetGearMap = {};
        h.equippedPetGearMap[petId] = { ...entry };
      });
    } else if (kind === 'furniture') {
      if (!this.state.heroHQ) this.state.heroHQ = { unlockedFurnitureIds: [], furnitureOwners: {} };
      if (!this.state.heroHQ.unlockedFurnitureIds) this.state.heroHQ.unlockedFurnitureIds = [];
      if (!this.state.heroHQ.unlockedFurnitureIds.includes(item.id)) this.state.heroHQ.unlockedFurnitureIds.push(item.id);
      this._recordFurnitureOwner(item.id, id);
    }

    // Mark the canonical copies as owned too.
    ['parentCustomWeapons', 'parentCustomGear', 'parentCustomFurniture'].forEach((key) => {
      const hit = (this.state[key] || []).find((x) => x.id === item.id);
      if (hit) hit.unlocked = true;
    });
    Object.values(_getPetGearCatalog()).forEach((list) => {
      (Array.isArray(list) ? list : []).forEach((g) => { if (g && g.id === item.id) g.unlocked = true; });
    });
    item.unlocked = true;
    this.syncSelectedHeroWithHeroes();
    return true;
  }

  /** A kid opens a gift crate: the item lands with THAT kid only. */
  openGiftCrate(crateId, heroId) {
    const crate = (this.state.pendingGiftCrates || []).find((c) => c.id === crateId);
    if (!crate) return null;
    const id = heroId || this.state.selectedHero?.id || 'hero_1';
    if (!Array.isArray(crate.openedByHeroIds)) crate.openedByHeroIds = crate.unboxed ? [id] : [];
    if (!crate.openedByHeroIds.includes(id)) {
      crate.openedByHeroIds.push(id);
      this.grantStudioItemToHero(crate.item, crate.category, id);
    }
    crate.isOpened = true;
    const everyone = (this.state.heroes || []).map((h) => h.id);
    const forAll = !crate.targetChildProfile || crate.targetChildProfile === 'all';
    crate.unboxed = forAll ? (everyone.length > 0 && everyone.every((h) => crate.openedByHeroIds.includes(h))) : true;
    this.saveState();
    return crate;
  }

  checkAndAwardHabitBounties(habitId, currentHero) {
    if (!this.state.pendingBounties || !this.state.pendingBounties.length) return;
    const heroId = currentHero?.id || 'hero_1';
    const dayKey = getLocalCalendarDateKey();

    for (let i = this.state.pendingBounties.length - 1; i >= 0; i--) {
      const b = this.state.pendingBounties[i];
      if (b.targetChildProfile && b.targetChildProfile !== 'all' && b.targetChildProfile !== heroId) continue;
      const isHabitMatch = !b.habitId || b.habitId === 'any' || b.habitId === habitId ||
        (b.habitId === 'brush_teeth' && (habitId === 'brush_teeth_am' || habitId === 'brush_teeth_pm' || habitId === 'toothbrush_adventure_battle' || habitId === 'morning_brush' || habitId === 'bedtime_brush')) ||
        ((b.habitId === 'brush_teeth_am' || b.habitId === 'brush_teeth_pm') && habitId === 'brush_teeth');
      if (!isHabitMatch) continue;

      // Progress counts once per calendar day, and per kid when the bounty is for everyone.
      if (!b.progressByHero) b.progressByHero = {};
      if (!b.lastProgressDate) b.lastProgressDate = {};
      if (b.lastProgressDate[heroId] === dayKey) continue;
      b.lastProgressDate[heroId] = dayKey;
      b.progressByHero[heroId] = (b.progressByHero[heroId] || 0) + 1;
      b.currentStreakProgress = b.progressByHero[heroId];
      if (b.progressByHero[heroId] >= (b.targetStreakDays || 1)) {
        if (!b.item || typeof b.item !== 'object' || !b.item.id) {
          console.warn('[Store] Skipping corrupt habit bounty without valid item id:', b);
          this.state.pendingBounties.splice(i, 1);
          continue;
        }

        // The kid who finished the streak gets a crate of their own, and the item goes to them only.
        const crate = {
          id: `crate_${Date.now()}_${secureRandomHex(2)}`,
          item: b.item,
          category: b.category,
          targetChildProfile: heroId,
          isBountyReward: true,
          isOpened: false,
          unboxed: false,
          openedByHeroIds: [],
          createdAt: new Date().toISOString()
        };
        if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
        this.state.pendingGiftCrates.unshift(crate);
        this.state.activeUnboxingCrateId = crate.id;
        this.grantStudioItemToHero(b.item, b.category, heroId);
        if (b.category === 'weapon') {
          if (!this.state.parentCustomWeapons) this.state.parentCustomWeapons = [];
          if (!this.state.parentCustomWeapons.some(w => w.id === b.item.id)) this.state.parentCustomWeapons.push(b.item);
        }

        // A bounty for everyone stays open for the kids who haven't finished it yet.
        if (!Array.isArray(b.completedHeroIds)) b.completedHeroIds = [];
        if (!b.completedHeroIds.includes(heroId)) b.completedHeroIds.push(heroId);
        const forAll = !b.targetChildProfile || b.targetChildProfile === 'all';
        const allDone = forAll && (this.state.heroes || []).length > 0 && (this.state.heroes || []).every(h => b.completedHeroIds.includes(h.id));
        if (!forAll || allDone) {
          this.state.pendingBounties.splice(i, 1);
        }

        Sound.fanfare();
        confetti({ particleCount: 80, spread: 85, origin: { y: 0.6 } });
        const rewardName = b.item.name || b.item.title || 'Hero Reward';
        this.logAction(
          `🎉 Habit Bounty Unlocked: '${rewardName}'!`,
          `Earned by completing streak goal for '${habitId}'!`
        );
      }
    }
  }

  getParentCustomWeapons() {
    return this.state.parentCustomWeapons || [];
  }

  publishCustomAIWeapon(weaponItem) {
    if (!weaponItem || (!weaponItem.name && !weaponItem.title)) return null;

    const name = weaponItem.name || weaponItem.title || 'Custom Battle Weapon';
    const deliveryMethod = weaponItem.deliveryMethod || 'instant_gift';
    const targetChildProfile = weaponItem.targetChildProfile || 'all';
    const craftedBy = weaponItem.craftedBy || 'Mom & Dad';

    const weapon = {
      ...weaponItem,
      id: weaponItem.id || `parent_weapon_${Date.now()}`,
      name,
      title: name,
      category: 'Weapons',
      isParentCrafted: true,
      isCustomAI: true,
      unlocked: false, // becomes true for the kid who opens the crate (grantStudioItemToHero)
      deliveryMethod,
      targetChildProfile,
      craftedBy,
      archetype: weaponItem.archetype || 'laser_sword',
      statBonusType: weaponItem.statBonusType || 'damage_boost',
      statBonusPercent: Number(weaponItem.statBonusPercent) || 30,
      statBonusLabel: weaponItem.statBonusLabel || `+${weaponItem.statBonusPercent || 30}% Boss Attack Power`,
      costCoins: Number(weaponItem.costCoins || weaponItem.coinPrice) || 200,
      image: weaponItem.image || '',
      icon: weaponItem.icon || 'swords',
      voiceLine: weaponItem.voiceLine || 'Enamel power surge! Ready to vanquish sugar bandits!',
      createdAt: weaponItem.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomWeapons) this.state.parentCustomWeapons = [];
    const existingIdx = this.state.parentCustomWeapons.findIndex(w => w.id === weapon.id);
    if (existingIdx >= 0) {
      this.state.parentCustomWeapons[existingIdx] = weapon;
    } else {
      this.state.parentCustomWeapons.unshift(weapon);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const digIdx = this.state.digitalGear.findIndex(g => g.id === weapon.id);
    if (digIdx >= 0) {
      this.state.digitalGear[digIdx] = weapon;
    } else {
      this.state.digitalGear.unshift(weapon);
    }

    const digitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(digitalCatalog)) {
      const catIdx = digitalCatalog.findIndex(w => w.id === weapon.id);
      if (catIdx >= 0) {
        digitalCatalog[catIdx] = weapon;
      } else {
        digitalCatalog.unshift(weapon);
      }
    }

    // Handle delivery channels
    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: weapon,
        category: 'weapon',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
      // The crate waits for the chosen kid. Nothing is granted (or shown) until they open it.
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: weapon,
        category: 'weapon',
        targetChildProfile,
        habitId: weaponItem.bountyRequirement?.habitId || 'brush_teeth',
        targetStreakDays: Number(weaponItem.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D Battle Weapon: '${weapon.name}' (Crafted by: ${craftedBy})`,
      `Published via ${deliveryMethod.toUpperCase()} (Target: ${targetChildProfile}). (${weapon.statBonusLabel})`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 75, spread: 80, origin: { y: 0.6 } }); } catch (err) { ignoreExpectedError('weapon publish confetti skipped when canvas unavailable', err); }
    this.showReward(
      `⚔️ 3D Battle Weapon Published!`,
      `"${weapon.name}" is now live via ${deliveryMethod === 'instant_gift' ? 'Surprise Gift Delivery 🎁' : deliveryMethod === 'habit_bounty' ? 'Habit Bounty 🎯' : 'Hero Shop 🪙'}!\n⭐ Crafted by: ${craftedBy}\n⚡ Bonus: ${weapon.statBonusLabel}\n⚔️ Combat ready!`,
      0,
      0,
      weapon.image,
      weapon.icon || 'auto_awesome'
    );

    this.saveState();
    return weapon;
  }

  deleteCustomAIWeapon(weaponId) {
    if (!weaponId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(weaponId)) {
      this.state.deletedCustomItemIds.push(weaponId);
    }

    let targetItem = null;
    if (this.state.parentCustomWeapons) {
      targetItem = this.state.parentCustomWeapons.find(w => w.id === weaponId);
      this.state.parentCustomWeapons = this.state.parentCustomWeapons.filter(w => w.id !== weaponId);
    }
    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(w => w.id !== weaponId);
    }
    const digitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(digitalCatalog)) {
      const catIdx = digitalCatalog.findIndex(w => w.id === weaponId);
      if (catIdx >= 0) {
        digitalCatalog.splice(catIdx, 1);
      }
    }

    // Global Cascade Purge: remove from all hero inventories and reset equipped slot
    const purgeHeroWeapon = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== weaponId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (hero.equippedWeapon === weaponId || (targetItem && (hero.equippedWeapon === targetItem.title || hero.equippedWeapon === targetItem.name))) {
        hero.equippedWeapon = 'laser_toothbrush';
      }
    };

    purgeHeroWeapon(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroWeapon);
    }

    Sound.click();
    this.saveState();
    return true;
  }

  getParentCustomGear() {
    return this.state.parentCustomGear || [];
  }

  publishCustomAIGear(gearItem) {
    if (!gearItem || (!gearItem.name && !gearItem.title)) return null;

    const socket = gearItem.socket || gearItem.targetPetSocket || 'head';
    const name = gearItem.name || gearItem.title || 'Custom Hero Gear';
    const deliveryMethod = gearItem.deliveryMethod || 'instant_gift';
    const targetChildProfile = gearItem.targetChildProfile || 'all';
    const craftedBy = gearItem.craftedBy || 'Mom & Dad';

    const gear = {
      ...gearItem,
      id: gearItem.id || `ai_gear_${Date.now()}`,
      name,
      title: name,
      socket,
      targetPetSocket: socket,
      isParentCrafted: true,
      isCustomAI: true,
      unlocked: false, // becomes true for the kid who opens the crate (grantStudioItemToHero)
      deliveryMethod,
      targetChildProfile,
      craftedBy,
      statBonusType: gearItem.statBonusType || (socket === 'feet' ? 'speed_boost' : socket === 'chest' ? 'defense_boost' : socket === 'head' ? 'damage_boost' : 'xp_boost'),
      statBonusPercent: Number(gearItem.statBonusPercent) || 25,
      statBonusLabel: gearItem.statBonusLabel || `+${gearItem.statBonusPercent || 25}% ${formatStatBonusName(gearItem.statBonusType)}`,
      costCoins: Number(gearItem.costCoins || gearItem.coinPrice) || 150,
      createdAt: gearItem.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomGear) this.state.parentCustomGear = [];
    const existingIdx = this.state.parentCustomGear.findIndex(g => g.id === gear.id);
    if (existingIdx >= 0) {
      this.state.parentCustomGear[existingIdx] = gear;
    } else {
      this.state.parentCustomGear.unshift(gear);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const digIdx = this.state.digitalGear.findIndex(g => g.id === gear.id);
    if (digIdx >= 0) {
      this.state.digitalGear[digIdx] = gear;
    } else {
      this.state.digitalGear.unshift(gear);
    }

    const _petGearCat = _getPetGearCatalog();
    if (_petGearCat[socket]) {
      const catIdx = _petGearCat[socket].findIndex(g => g.id === gear.id);
      if (catIdx >= 0) {
        _petGearCat[socket][catIdx] = gear;
      } else {
        _petGearCat[socket].unshift(gear);
      }
    }

    // Handle delivery channels
    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: gear,
        category: 'gear',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
      // The crate waits for the chosen kid. Nothing is granted (or shown) until they open it.
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: gear,
        category: 'gear',
        targetChildProfile,
        habitId: gearItem.bountyRequirement?.habitId || 'any',
        targetStreakDays: Number(gearItem.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D ${gear.category === 'Weapons' ? 'Battle Weapon' : 'Pet Gear'}: '${gear.name}' (Crafted by: ${craftedBy})`,
      `Published via ${deliveryMethod.toUpperCase()} (Target: ${targetChildProfile}). (${gear.statBonusLabel})`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 75, spread: 80, origin: { y: 0.6 } }); } catch (err) { ignoreExpectedError('gear publish confetti skipped when canvas unavailable', err); }
    this.showReward(
      `✨ 3D ${gear.category === 'Weapons' ? 'Weapon' : 'Pet Gear'} Published!`,
      `"${gear.name}" is now live via ${deliveryMethod === 'instant_gift' ? 'Surprise Gift Delivery 🎁' : deliveryMethod === 'habit_bounty' ? 'Habit Bounty 🎯' : 'Hero Shop 🪙'}!\n⭐ Crafted by: ${craftedBy}\n⚡ Bonus: ${gear.statBonusLabel}\n⚔️ Combat ready!`,
      0,
      0,
      gear.image,
      gear.icon || 'auto_awesome'
    );

    this.saveState();
    return gear;
  }

  deleteCustomAIGear(gearId) {
    if (!gearId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(gearId)) {
      this.state.deletedCustomItemIds.push(gearId);
    }

    let targetItem = null;
    if (this.state.parentCustomGear) {
      targetItem = this.state.parentCustomGear.find(g => g.id === gearId);
      this.state.parentCustomGear = this.state.parentCustomGear.filter(g => g.id !== gearId);
      const _petGearCat = _getPetGearCatalog();
      if (targetItem && targetItem.socket && _petGearCat[targetItem.socket]) {
        _petGearCat[targetItem.socket] = _petGearCat[targetItem.socket].filter(g => g.id !== gearId);
      }
    }

    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(g => g.id !== gearId);
    }
    const digitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(digitalCatalog)) {
      const catIdx = digitalCatalog.findIndex(g => g.id === gearId);
      if (catIdx >= 0) {
        digitalCatalog.splice(catIdx, 1);
      }
    }

    // Global Cascade Purge: remove from all hero inventories and equipped slots
    const purgeHeroGear = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== gearId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (Array.isArray(hero.equippedGear)) {
        hero.equippedGear = hero.equippedGear.filter(id => id !== gearId);
      } else if (hero.equippedGear && typeof hero.equippedGear === 'object') {
        Object.keys(hero.equippedGear).forEach(key => {
          if (hero.equippedGear[key] === gearId || (targetItem && hero.equippedGear[key] === targetItem.title)) {
            delete hero.equippedGear[key];
          }
        });
      }
      if (hero.equippedPetGear && typeof hero.equippedPetGear === 'object') {
        Object.keys(hero.equippedPetGear).forEach(key => {
          if (hero.equippedPetGear[key] === gearId || (targetItem && hero.equippedPetGear[key] === targetItem.title)) {
            delete hero.equippedPetGear[key];
          }
        });
      }
      if (hero.equippedPetGearMap && typeof hero.equippedPetGearMap === 'object') {
        Object.keys(hero.equippedPetGearMap).forEach(pId => {
          const petG = hero.equippedPetGearMap[pId];
          if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach(slot => {
              if (petG[slot] === gearId || (targetItem && petG[slot] === targetItem.title)) {
                delete petG[slot];
              }
            });
          }
        });
      }
    };

    purgeHeroGear(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroGear);
    }

    Sound.click();
    this.saveState();
    return true;
  }

  getParentCustomFurniture() {
    return this.state.parentCustomFurniture || [];
  }

  publishCustomAIFurniture(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Hero Furniture';
    const slot = item.slot || (item.furnitureType === 'light' || item.furnitureType === 'display' ? 'decor' : item.furnitureType || 'bed');
    const deliveryMethod = item.deliveryMethod || 'instant_gift';
    const targetChildProfile = item.targetChildProfile || 'all';

    const furniture = {
      ...item,
      id: item.id || `ai_furn_${Date.now()}`,
      name,
      title: name,
      slot,
      furnitureType: item.furnitureType || slot,
      isParentCrafted: true,
      isCustomAI: true,
      deliveryMethod,
      targetChildProfile,
      costCoins: Number(item.costCoins || item.coinPrice) || 180,
      comfortBuffPercent: Number(item.comfortBuffPercent) || 25,
      comfortBuffLabel: item.comfortBuffLabel || `+${item.comfortBuffPercent || 25}% HQ Room Comfort & Focus`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomFurniture) this.state.parentCustomFurniture = [];
    const idx = this.state.parentCustomFurniture.findIndex(f => f.id === furniture.id);
    if (idx >= 0) {
      this.state.parentCustomFurniture[idx] = furniture;
    } else {
      this.state.parentCustomFurniture.unshift(furniture);
    }

    if (!this.state.heroHQ) {
      this.state.heroHQ = { ...defaultState.heroHQ };
    }
    if (!this.state.heroHQ.unlockedFurnitureIds) {
      this.state.heroHQ.unlockedFurnitureIds = [];
    }
    if (!this.state.heroHQ.unlockedFurnitureIds.includes(furniture.id)) {
      this.state.heroHQ.unlockedFurnitureIds.push(furniture.id);
    }

    const _furnItems = _getFurnitureItems();
    const catIdx = _furnItems.findIndex(f => f.id === furniture.id);
    if (catIdx >= 0) {
      _furnItems[catIdx] = furniture;
    } else if (_furnItems.length > 0) {
      _furnItems.unshift(furniture);
    }

    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: furniture,
        category: 'furniture',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: furniture,
        category: 'furniture',
        targetChildProfile,
        habitId: item.bountyRequirement?.habitId || 'any',
        targetStreakDays: Number(item.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D Furniture: '${furniture.name}'`,
      `Unlocked into Hero HQ via ${deliveryMethod.toUpperCase()} (${furniture.comfortBuffLabel})`
    );

    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80 });
    this.showReward(
      '🛋️ 3D HQ Furniture Published!',
      `"${furniture.name}" is now live!\n✨ Comfort: ${furniture.comfortBuffLabel}\n🏠 Placed in your Hero HQ superhero hideout!`,
      0,
      0,
      furniture.image,
      furniture.icon || 'bed'
    );

    this.saveState();
    return furniture;
  }

  deleteCustomAIFurniture(furnitureId) {
    if (!furnitureId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(furnitureId)) {
      this.state.deletedCustomItemIds.push(furnitureId);
    }
    if (this.state.parentCustomFurniture) {
      this.state.parentCustomFurniture = this.state.parentCustomFurniture.filter(f => f.id !== furnitureId);
    }
    const _furnItems = _getFurnitureItems();
    const catIdx = _furnItems.findIndex(f => f.id === furnitureId);
    if (catIdx >= 0) {
      _furnItems.splice(catIdx, 1);
    }
    if (this.state.heroHQ && this.state.heroHQ.unlockedFurnitureIds) {
      this.state.heroHQ.unlockedFurnitureIds = this.state.heroHQ.unlockedFurnitureIds.filter(id => id !== furnitureId);
      Object.keys(this.state.heroHQ.equippedFurniture || {}).forEach(s => {
        if (this.state.heroHQ.equippedFurniture[s] === furnitureId) {
          this.state.heroHQ.equippedFurniture[s] = null;
        }
      });
    }
    this.saveState();
    return true;
  }

  getParentCustomToys() {
    return this.state.parentCustomToys || [];
  }

  publishCustomAIToy(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Hero Toy';
    const toy = {
      ...item,
      id: item.id || `ai_toy_${Date.now()}`,
      name,
      title: name,
      isParentCrafted: true,
      isCustomAI: true,
      costCoins: Number(item.costCoins || item.coinPrice) || 120,
      statRefillType: item.statRefillType || 'joy',
      statRefillAmount: Number(item.statRefillAmount) || 25,
      statRefillLabel: item.statRefillLabel || `+${item.statRefillAmount || 25}% Pet ${item.statRefillType || 'Joy'} Refill`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomToys) this.state.parentCustomToys = [];
    const idx = this.state.parentCustomToys.findIndex(t => t.id === toy.id);
    if (idx >= 0) {
      this.state.parentCustomToys[idx] = toy;
    } else {
      this.state.parentCustomToys.unshift(toy);
    }

    this.logAction(
      `Parent crafted 3D Pet Toy: '${toy.name}'`,
      `Added to Pet Pen playground with ${toy.statRefillLabel}!`
    );

    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    this.showReward(
      '🎾 Pet Playground Toy Published!',
      `"${toy.name}" is now ready in the Pet Pen!\n⚡ Effect: ${toy.statRefillLabel}\n🐾 Tap it in the sanctuary to watch your companion play!`,
      0,
      0,
      toy.image,
      toy.icon || 'sports_gymnastics'
    );

    this.saveState();
    return toy;
  }

  deleteCustomAIToy(toyId) {
    if (!toyId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(toyId)) {
      this.state.deletedCustomItemIds.push(toyId);
    }
    if (this.state.parentCustomToys) {
      this.state.parentCustomToys = this.state.parentCustomToys.filter(t => t.id !== toyId);
    }
    this.saveState();
    return true;
  }

  getParentCustomFood() {
    return this.state.parentCustomFood || [];
  }

  // Publishes a parent-generated limited-use pet food/snack. Lives in
  // parentCustomFood (audit/listing, mirrors the toy trio) AND is unshifted
  // into digitalGear as a 'Snacks' item so it's purchasable through the
  // existing Shop UI -- buying it grants stock in hero.consumables[id],
  // and feedPetTreat spends that stock exactly like a built-in treat.
  publishCustomAIFood(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Pet Snack';
    const craftedBy = item.craftedBy || 'Mom & Dad';
    const food = {
      ...item,
      id: item.id || `ai_food_${Date.now()}`,
      name,
      title: name,
      category: 'Snacks',
      isParentCrafted: true,
      isCustomAI: true,
      craftedBy,
      costCoins: Number(item.costCoins || item.coinPrice) || 20,
      hungerFill: Number(item.hungerFill || item.hunger) || 35,
      energyFill: Number(item.energyFill) || 20,
      joyBoost: Number(item.joyBoost) || 20,
      xpBoost: Number(item.xpBoost) || 20,
      quantityPerPurchase: Number(item.quantityPerPurchase || item.quantity) || 3,
      quantity: Number(item.quantityPerPurchase || item.quantity) || 3,
      usageType: item.usageType || (item.quantityPerPurchase === 1 ? 'single_use' : 'multi_use'),
      maxServings: Number(item.maxServings || item.quantityPerPurchase || item.quantity) || 3,
      voiceLine: item.voiceLine || item.cheerVoiceLine || `Munch munch! ${name} is delicious and full of pet power!`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomFood) this.state.parentCustomFood = [];
    const idx = this.state.parentCustomFood.findIndex(f => f.id === food.id);
    if (idx >= 0) {
      this.state.parentCustomFood[idx] = food;
    } else {
      this.state.parentCustomFood.unshift(food);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const shopIdx = this.state.digitalGear.findIndex(g => g.id === food.id);
    if (shopIdx >= 0) {
      this.state.digitalGear[shopIdx] = food;
    } else {
      this.state.digitalGear.unshift(food);
    }

    const digitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(digitalCatalog)) {
      const catIdx = digitalCatalog.findIndex(w => w.id === food.id);
      if (catIdx >= 0) {
        digitalCatalog[catIdx] = food;
      } else {
        digitalCatalog.unshift(food);
      }
    }

    this.logAction(
      `Parent crafted Pet Food: '${food.name}' (Crafted by: ${craftedBy})`,
      `Now purchasable in the Rewards Shop -- ${food.quantityPerPurchase}x uses for ${food.costCoins} coins!`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } }); } catch (err) { ignoreExpectedError('snack publish confetti skipped when canvas unavailable', err); }
    this.showReward(
      '🍎 Pet Snack Published!',
      `"${food.name}" is now in the Rewards Shop!\n⭐ Crafted by: ${craftedBy}\n🪙 ${food.costCoins} coins for ${food.quantityPerPurchase}x uses\n🐾 Feed it to companions in the Pet Sanctuary!`,
      0,
      0,
      food.image,
      food.icon || 'nutrition'
    );

    this.saveState();
    return food;
  }

  deleteCustomAIFood(foodId) {
    if (!foodId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(foodId)) {
      this.state.deletedCustomItemIds.push(foodId);
    }

    let targetItem = null;
    if (this.state.parentCustomFood) {
      targetItem = this.state.parentCustomFood.find(f => f.id === foodId);
      this.state.parentCustomFood = this.state.parentCustomFood.filter(f => f.id !== foodId);
    }
    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(g => g.id !== foodId);
    }
    const digitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(digitalCatalog)) {
      const catIdx = digitalCatalog.findIndex(w => w.id === foodId);
      if (catIdx >= 0) {
        digitalCatalog.splice(catIdx, 1);
      }
    }

    // Global Cascade Purge: remove from all hero consumables and inventories
    const purgeHeroFood = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== foodId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (Array.isArray(hero.consumables)) {
        hero.consumables = hero.consumables.filter(c => c && c.id !== foodId && (targetItem ? c.id !== targetItem.title && c.id !== targetItem.name : true));
      }
      if (hero.consumables && typeof hero.consumables === 'object') {
        delete hero.consumables[foodId];
        if (targetItem) {
          delete hero.consumables[targetItem.title];
          delete hero.consumables[targetItem.name];
        }
      }
    };

    purgeHeroFood(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroFood);
    }

    Sound.click();
    this.saveState();
    return true;
  }

  getParentCustomBosses() {
    return this.state.parentCustomBosses || [];
  }

  setSelectedBossId(bossId, skipNotify = false) {
    this.state.selectedBossId = bossId;
    this.state.hasExplicitBossSelection = true;
    if (!skipNotify) this.notify();
  }

  getSelectedBossId() {
    return this.state.selectedBossId || 'sugar_bandit';
  }

  publishCustomAIBoss(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom AR Villain';
    const boss = {
      ...item,
      id: item.id || `ai_boss_${Date.now()}`,
      name,
      title: item.title || name,
      maxHp: Number(item.hp || item.maxHp) || 200,
      hp: Number(item.hp || item.maxHp) || 200,
      rewardCoins: Number(item.rewardCoins) || 60,
      rewardXP: Number(item.rewardXp || item.rewardXP) || 120,
      rewardSparks: 20,
      shieldHp: 8,
      shieldMilestones: [70, 30],
      shieldName: item.attackName ? `${item.attackName} Barrier` : 'Sugar Shield',
      attackName: item.attackName || 'Sugar Wave Blast',
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomBosses) this.state.parentCustomBosses = [];
    const idx = this.state.parentCustomBosses.findIndex(b => b.id === boss.id);
    if (idx >= 0) {
      this.state.parentCustomBosses[idx] = boss;
    } else {
      this.state.parentCustomBosses.unshift(boss);
    }

    // Inject into HYGIENE_BOSSES if loaded
    const _hygieneBosses = _getHygieneBosses();
    const bIdx = _hygieneBosses.findIndex(b => b.id === boss.id);
    if (bIdx >= 0) {
      _hygieneBosses[bIdx] = boss;
    } else if (_hygieneBosses.length > 0) {
      _hygieneBosses.unshift(boss);
    }

    this.logAction(
      `Parent crafted 3D AR Boss: '${boss.name}'`,
      `Ready for battle in Toothbrush AR Arena! (HP: ${boss.maxHp}, 🪙 ${boss.rewardCoins} ${COINS})`
    );

    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80, origin: { y: 0.6 } });
    this.showReward(
      '👾 AR Quest Boss Published!',
      `"${boss.name}" has invaded the AR Battle Arena!\n⚔️ Boss HP: ${boss.maxHp}\n🪙 Bounty: ${boss.rewardCoins} ${COINS} & ${boss.rewardXP} XP!\n🦷 Grab your toothbrush and defeat the villain!`,
      0,
      0,
      boss.image,
      boss.icon || 'coronavirus'
    );

    this.saveState();
    return boss;
  }

  deleteCustomAIBoss(bossId) {
    if (!bossId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(bossId)) {
      this.state.deletedCustomItemIds.push(bossId);
    }
    if (this.state.parentCustomBosses) {
      this.state.parentCustomBosses = this.state.parentCustomBosses.filter(b => b.id !== bossId);
    }
    const _hygieneBosses = _getHygieneBosses();
    const bIdx = _hygieneBosses.findIndex(b => b.id === bossId);
    if (bIdx >= 0) {
      _hygieneBosses.splice(bIdx, 1);
    }
    this.saveState();
    return true;
  }

  interactWithHQFurniture(furnitureId, petId = null) {
    const furniture = (this.state.parentCustomFurniture || []).find(f => f.id === furnitureId)
      || _getFurnitureItems().find(f => f.id === furnitureId);
    if (!furniture) return null;

    const pId = petId || this.getActivePet()?.id || this.state.selectedHero?.activePetId || 1;
    const pet = this.getActivePet() || { name: 'Rex' };

    const voiceLine = furniture.petVoiceLine || furniture.companionReaction || `${pet.name} loves resting on the ${furniture.name}!`;
    speakCompanion(voiceLine);
    Sound.sparkle();
    confetti({ particleCount: 25, spread: 45, origin: { y: 0.6 } });

    // Comfort XP award and Pet Energy Refill
    const comfortBoost = furniture.comfortBuffPercent || furniture.comfort || 15;
    const comfortXp = Math.round(15 * (1 + comfortBoost / 100));
    this.addXP(comfortXp);

    const petStats = this.ensurePetStats(pId);
    const energyRefill = Math.min(100, (petStats.energy || 60) + Math.max(10, Math.round(comfortBoost * 0.8)));
    petStats.energy = energyRefill;

    this.logAction(
      `${pet.name} used ${furniture.name} in Hero HQ 🛋️`,
      `Comfort bonus: +${comfortXp} XP! "${voiceLine}"`
    );

    this.saveState();
    return { success: true, furniture, petId: pId, comfortXp, voiceLine };
  }

  playWithPenToy(toyId, petId = null) {
    const toy = (this.state.parentCustomToys || []).find(t => t.id === toyId) || getStarterPenToy(toyId);
    if (!toy) return null;

    const pId = petId || this.getActivePet()?.id || this.state.selectedHero?.activePetId || 1;
    const pet = this.getActivePet() || { name: 'Rex' };

    const petStats = this.ensurePetStats(pId);

    const statType = toy.statRefillType || 'joy';
    const amount = toy.statRefillAmount || 25;
    const currentVal = petStats[statType] || 70;
    petStats[statType] = Math.min(100, currentVal + amount);

    const voiceLine = toy.petVoiceLine || toy.companionReaction || `Wheee! Playing with the ${toy.name} is so much fun!`;
    speakCompanion(voiceLine);
    Sound.sparkle();
    Sound.coin();
    confetti({ particleCount: 30, spread: 50, origin: { y: 0.6 } });

    if (!toy.isStarter) this.addXP(10);
    this.logAction(
      `${pet.name} played with ${toy.name} in Sanctuary 🎾`,
      `+${amount}% ${statType.toUpperCase()}! "${voiceLine}"`
    );

    this.saveState();
    return { success: true, toy, petId: pId, refillStat: statType, refillAmount: amount, voiceLine, cheer: voiceLine };
  }

  getSavedHeroCards() {
    return this.state.savedHeroCards || [];
  }

  saveHeroCard(cardData) {
    if (!this.state.savedHeroCards) {
      this.state.savedHeroCards = [];
    }
    const newCard = {
      id: 'hero_card_' + Date.now(),
      createdAt: new Date().toISOString(),
      dateStr: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      ...cardData
    };
    this.state.savedHeroCards.unshift(newCard);
    if (this.state.savedHeroCards.length > 50) {
      this.state.savedHeroCards = this.state.savedHeroCards.slice(0, 50);
    }
    if (this.state.selectedHero) {
      this.state.selectedHero.savedHeroCards = [...this.state.savedHeroCards];
    }
    Sound.cameraShutter();
    confetti({
      particleCount: 50,
      spread: 65,
      origin: { y: 0.5 }
    });
    this.saveState();
    return newCard;
  }

  deleteHeroCard(cardId) {
    if (!this.state.savedHeroCards) return;
    this.state.savedHeroCards = this.state.savedHeroCards.filter(c => c.id !== cardId);
    if (this.state.selectedHero) {
      this.state.selectedHero.savedHeroCards = [...this.state.savedHeroCards];
    }
    Sound.pop();
    this.saveState();
  }

  openPetRunwayModal(petId) {
    const id = petId || this.getActivePet().id;
    this.state.activeRunwayModal = { isOpen: true, petId: id, currentPose: 'hero_landing' };
    Sound.whoosh();
    this.notify();
  }

  closePetRunwayModal() {
    this.state.activeRunwayModal = { isOpen: false, petId: null, currentPose: 'idle' };
    Sound.pop();
    this.notify();
  }

  // Grants Level 1-25 Pet Training XP progression (replaces the old
  // sparks/evolution-stage reward pipeline).
  addPetCareXp(petId, amount = 15, skipSave = false) {
    const id = petId || this.state.selectedHero?.activePetId || '1';
    return this.addPetTrainingXp(id, amount * 2, skipSave);
  }

  getPetStreakShield() {
    if (!this.state.petStreakShield) {
      this.state.petStreakShield = { available: true, usedThisWeek: false, lastProtectedDate: null };
    }
    const activePet = this.getActivePet();
    const stats = activePet?.id ? this.getPetStats(activePet.id) : { joy: 85 };
    const isHappy = (stats.joy || 80) >= 60;
    return {
      ...this.state.petStreakShield,
      isActive: isHappy && this.state.petStreakShield.available && !this.state.petStreakShield.usedThisWeek
    };
  }

  feedAllPetsPicnic() {
    const hero = this.state.selectedHero;
    const cost = 15;
    if (hero.coins < cost) {
      Sound.hit();
      this.showNotice({
        title: `Need 15 ${HABIT_COINS}!`,
        message: `You need ${cost} ${HABIT_COINS} to host a Group Treat Picnic! Complete a chore or brush teeth to earn more coins.`,
        tone: 'warning',
        icon: 'shopping_basket',
        pill: `You have ${hero.coins || 0} · Need ${cost} ${HABIT_COINS}`
      });
      return false;
    }

    hero.coins -= cost;
    Sound.picnicChime();
    Sound.snackMunch();

    const unlockedIds = hero.unlockedPetIds && hero.unlockedPetIds.length > 0
      ? hero.unlockedPetIds
      : [hero.activePetId || 1];

    unlockedIds.forEach(pId => {
      const s = this.ensurePetStats(pId, { hunger: 70, hygiene: 85, energy: 65, joy: 80 });
      s.hunger = Math.min(100, (s.hunger || 70) + 30);
      s.joy = Math.min(100, (s.joy || 80) + 25);
      s.energy = Math.min(100, (s.energy || 65) + 20);
      this.addPetCareXp(pId, 10);
    });

    this.addXP(25);
    confetti({
      particleCount: 80,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#2ecc71', '#f1c40f', '#e67e22', '#e74c3c', '#9b59b6']
    });

    this.logAction(
      `${hero.name} hosted a Sanctuary Group Treat Picnic!`,
      `All companions ate fresh fruit snacks: +30 Fullness, +25 Joy, +20 Energy & +20 Training XP!`
    );

    this.showReward(
      'Group Treat Picnic Time! 🧺🍎',
      `All ${unlockedIds.length} companion(s) gathered at the picnic clearing! Everyone gained +20 Training XP ⚡ and full bellies!`,
      0,
      25,
      null,
      'restaurant'
    );

    this.saveState();
    return true;
  }

  feedSinglePet(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const hero = this.state.selectedHero;
    const cost = 5;

    if (hero.coins < cost) {
      Sound.hit();
      this.showNotice({
        title: `Need 5 ${HABIT_COINS}!`,
        message: `You need ${cost} ${HABIT_COINS} for a crunchy snack treat! Complete a chore to earn more coins.`,
        tone: 'warning',
        icon: 'nutrition',
        pill: `You have ${hero.coins || 0} · Need ${cost} ${HABIT_COINS}`
      });
      return false;
    }

    hero.coins -= cost;
    const stats = this.ensurePetStats(id, { hunger: 70, hygiene: 85, energy: 65, joy: 80 });
    stats.hunger = Math.min(100, (stats.hunger || 70) + 25);
    stats.joy = Math.min(100, (stats.joy || 80) + 15);
    stats.energy = Math.min(100, (stats.energy || 65) + 10);
    this.addPetCareXp(id, 5);
    this.addXP(10);

    Sound.snackMunch();
    Sound.chirp();
    confetti({
      particleCount: 35,
      spread: 50,
      origin: { y: 0.7 }
    });

    const pet = this.state.pets.find(p => p.id === id) || getPetsDatabase().find(p => p.id === id);
    this.logAction(
      `${hero.name} fed ${pet?.name || 'companion'} a snack`,
      `+25 Fullness, +15 Joy, +10 Training XP ⚡`
    );

    this.saveState();
    return true;
  }

  petHugPet(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const stats = this.ensurePetStats(id);
    stats.joy = Math.min(100, (stats.joy || 80) + 20);
    stats.energy = Math.min(100, (stats.energy || 65) + 10);
    this.addPetCareXp(id, 5);
    this.addXP(15);
    Sound.boing();
    Sound.chirp();
    this.saveState();
  }

  setActiveCompanion(petId) {
    this.setActivePet(petId);
  }

  awardTaskCareSynergy(taskId, type = 'chore') {
    const activePet = this.getActivePet();
    if (!activePet || !activePet.id) return;
    const petId = activePet.id;
    const sparkAmount = type === 'ar_battle' ? 10 : 15;
    this.addPetCareXp(petId, sparkAmount);

    const stats = this.ensurePetStats(petId);
    stats.joy = Math.min(100, (stats.joy || 80) + 5);
    stats.energy = Math.min(100, (stats.energy || 70) + 5);
    this.applyChoreTurboBoost(15, taskId);
    this.saveState();
  }

  bathPetProgress(amount = 20, petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id, { hunger: 75, hygiene: 60, energy: 65, joy: 85 });
    stats.hygiene = Math.min(100, (stats.hygiene || 60) + amount);

    // Sync with Pet Sanctuary state
    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hygiene = stats.hygiene;
    }
    this.touchPetNeeds(sanct, id);

    this.saveState();
  }

  completePetBathReward(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id, { hunger: 75, hygiene: 60, energy: 65, joy: 85 });
    const activePet = this.getActivePet();

    stats.hygiene = 100;
    stats.joy = 100;

    // Sync with Pet Sanctuary state
    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: 100, joy: 100, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hygiene = 100;
      sanct.petNeedsMap[id].joy = 100;
    }
    this.touchPetNeeds(sanct, id);

    if (!this.state.selectedHero) this.state.selectedHero = {};
    this.state.selectedHero.coins = (this.state.selectedHero.coins || 0) + 25;
    this.addXP(35);
    Sound.sparkle();
    Sound.coin();
    Sound.fanfare();
    confetti({
      particleCount: 80,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#2ecc71', '#3498db', '#f1c40f', '#00d2d3']
    });

    this.logAction(
      `${this.state.selectedHero?.name || 'Hero'} washed and blow-dried ${activePet.name}`,
      `+25 ${COINS} 🪙 & +35 XP awarded! Pet is 100% clean and fluffy warm.`
    );

    this.showReward(
      'Sparkling Squeaky Clean & Fluffy!',
      `You fully washed and blow-dried ${activePet.name}!\n🪙 +25 ${HABIT_COINS} auto-added to your wallet!\n⭐ +35 Adventure XP!`,
      25,
      35,
      activePet.avatar || activePet.image,
      'bathtub'
    );
    this.saveState();
  }

  openPetSelectionModal(type = 'starter') {
    this.state.petSelectionModal = { isOpen: true, type };
    this.notify();
  }

  closePetSelectionModal() {
    this.state.petSelectionModal = { isOpen: false, type: null };
    this.notify();
  }

  choosePet(petId, type = 'starter') {
    const pId = String(petId);
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    hero.unlockedPetIds = hero.unlockedPetIds.map(String);

    const isAlreadyUnlocked = hero.unlockedPetIds.includes(pId);
    if (type === 'starter') {
      if (!hero.hasChosenStarterPet || (hero.habitatSlots || 1) <= 1) {
        hero.unlockedPetIds = [pId];
      } else if (!isAlreadyUnlocked) {
        hero.unlockedPetIds.push(pId);
      }
      hero.hasChosenStarterPet = true;
      hero.habitatSlots = Math.max(1, hero.habitatSlots || 1);
    } else {
      if (!isAlreadyUnlocked) {
        hero.unlockedPetIds.push(pId);
      }
      if (type === 'second_pet') {
        hero.habitatSlots = Math.max(2, hero.habitatSlots || 2);
      } else if (type === 'third_pet') {
        hero.habitatSlots = Math.max(3, hero.habitatSlots || 3);
      }
    }
    hero.activePetId = pId;

    this.state.selectedHero.activePetId = pId;
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    this.state.selectedHero.hasChosenStarterPet = true;
    this.state.selectedHero.habitatSlots = hero.habitatSlots;

    const heroIdx = this.state.heroes.findIndex(h => h.id === hero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].activePetId = pId;
      this.state.heroes[heroIdx].unlockedPetIds = [...hero.unlockedPetIds];
      this.state.heroes[heroIdx].hasChosenStarterPet = true;
      this.state.heroes[heroIdx].habitatSlots = hero.habitatSlots;
    }

    this.closePetSelectionModal();
    this.saveState();

    // Mystery Surprise Unboxing: Pet arrives in a Glowing Mystic Egg only for new milestone unlocks!
    if (type !== 'switch' && !isAlreadyUnlocked) {
      const builtInPets = getPetsDatabase();
      const allPets = this.state.pets || builtInPets;
      const pet = allPets.find(p => String(p.id) === pId || p.key === pId) || getPetById(pId) || builtInPets[0];
      this.openMysterySurprise({
        type: 'egg',
        title: `${pet?.name || 'Companion'} Hatched!`,
        image: pet?.avatar,
        icon: 'egg',
        desc: `Welcome ${pet?.name || 'your pet'}! They start at Stage 1 (Mystic Hatchling). Complete habits and brush to evolve together!`,
        category: 'Pet Companion',
        coinsEarned: 50,
        xpEarned: 35
      });
    } else {
      Sound.fanfare();
      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.6 } });
      } catch (err) {
        ignoreExpectedError('badge unlock confetti skipped when canvas unavailable', err);
      }
      this.notify();
    }
  }

  buyHabitatSlot() {
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    const currentSlots = hero.habitatSlots || Math.max(1, hero.unlockedPetIds?.length || 1);
    const cost = 250;

    if (this.state.selectedHero.coins < cost) {
      const haveCoins = Number(this.state.selectedHero.coins) || 0;
      const needed = Math.max(0, cost - haveCoins);
      if (typeof Sound?.hit === 'function') Sound.hit();
      this.showNotice({
        title: 'Need More Habit Coins',
        message: `You need ${cost} Habit Coins to unlock a new Habitat Slot. Complete your daily habits and routines to earn ${needed} more!`,
        tone: 'warning',
        icon: 'monetization_on',
        pill: `${haveCoins} / ${cost} Habit Coins`
      });
      return false;
    }

    this.state.selectedHero.coins -= cost;
    hero.coins = this.state.selectedHero.coins;
    hero.habitatSlots = currentSlots + 1;
    this.state.selectedHero.habitatSlots = hero.habitatSlots;

    Sound.fanfare();
    confetti({ particleCount: 90, spread: 80, origin: { y: 0.5 } });
    this.showReward(
      'Habitat Slot Unlocked! 🏠',
      `You unlocked Habitat Slot #${hero.habitatSlots}! You can now adopt an additional companion into your sanctuary!`,
      0,
      0,
      null,
      'holiday_village'
    );
    this.saveState();
    return true;
  }

  adoptPetIntoSlot(petId) {
    const pId = String(petId);
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    hero.unlockedPetIds = hero.unlockedPetIds.map(String);

    const currentSlots = hero.habitatSlots || 1;
    if (hero.unlockedPetIds.includes(pId)) {
      this.setActivePet(pId);
      return;
    }

    if (hero.unlockedPetIds.length >= currentSlots) {
      const slotCost = 250;
      this.showNotice({
        title: 'Habitat Slots Full',
        message: `Your Habitat Slots are full (${hero.unlockedPetIds.length}/${currentSlots}). Unlock a new Habitat Slot for ${slotCost} Habit Coins to adopt this companion!`,
        tone: 'info',
        icon: 'holiday_village',
        pill: `${hero.unlockedPetIds.length} / ${currentSlots} Slots Used`,
        actionLabel: `Unlock Slot (${slotCost} Coins)`,
        buttonLabel: 'Maybe Later',
        onAction: () => {
          if (this.buyHabitatSlot()) {
            this.adoptPetIntoSlot(pId);
          }
        }
      });
      return;
    }

    hero.unlockedPetIds.push(pId);
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    const heroIdx = this.state.heroes.findIndex(h => h.id === hero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].unlockedPetIds = [...hero.unlockedPetIds];
    }

    const builtInPets = getPetsDatabase();
    const allPets = this.state.pets || builtInPets;
    const pet = allPets.find(p => String(p.id) === pId || p.key === pId) || getPetById(pId) || builtInPets[0];
    Sound.fanfare();
    confetti({ particleCount: 100, spread: 80, origin: { y: 0.5 } });
    this.showReward(
      'New Companion Adopted! 🐾',
      `${pet?.name || 'Your new companion'} has moved into your Habitat at Stage 1!`,
      0,
      0,
      pet?.avatar,
      'pets'
    );
    this.setActivePet(pId);
    this.saveState();
  }

  redeemRealLifeReward(rewardId) {
    const reward = this.state.realLifeRewards.find(r => r.id === rewardId);
    if (!reward) return;

    if (this.state.selectedHero.points < reward.costPoints) {
      Sound.hit();
      const currentPoints = this.state.selectedHero.points || 0;
      this.showNotice({
        title: 'Need More Gold Points!',
        message: `You have ${currentPoints} Points. Complete more Task Forest chores and have a parent verify them to earn ${reward.costPoints} Points!`,
        tone: 'warning',
        icon: reward.icon || 'stars',
        image: reward.image || null,
        pill: `You have ${currentPoints} · Need ${reward.costPoints} Gold Points`
      });
      return;
    }

    const newApproval = {
      id: 'req_' + Date.now(),
      kidId: this.state.selectedHero.id,
      kidName: this.state.selectedHero.name,
      type: 'reward',
      rewardId: reward.id,
      title: reward.title,
      costPoints: reward.costPoints,
      date: 'Just now',
      status: 'pending'
    };

    this.state.pendingApprovals.push(newApproval);
    Sound.coin();
    this.logAction(`${this.state.selectedHero.name} requested reward '${reward.title}'`, `Cost: ${reward.costPoints} Points ⭐ (Awaiting Parent Sign-off)`);
    this.celebrate('coins');
    this.notifyParents('reward_requested', { kidName: this.state.selectedHero.name, title: reward.title });
    this.showReward(
      'Request Sent to Parent!',
      `Your request for "${reward.title}" was submitted to the Parent Admin Inbox for sign-off!`,
      0,
      0,
      reward.image,
      reward.icon
    );
    this.saveState();
  }

  // Pet Economy: gear ownership/pricing helpers for the wardrobe-style gear
  // catalog (masks/capes/armor/boots), which has no built-in price field.
  isGearOwned(item) {
    if (!item) return false;
    if (!this.state.inventory) this.state.inventory = [];
    return this.state.inventory.includes(item.name || item.title || item.id);
  }

  getGearPrice(item) {
    if (!item) return 0;
    if (typeof item.costCoins === 'number') return item.costCoins;
    return Math.max(50, (item.level || 1) * 50);
  }

  buyAndEquipGear(petId, slot, item) {
    if (!item) return false;
    const gearId = this._extractGearId(item);
    if (this.isGearOwned(item)) {
      return this.equipPetStudioGear(petId, slot, gearId);
    }
    const price = this.getGearPrice(item);
    if ((this.state.selectedHero.coins || 0) < price) {
      Sound.hit();
      const currentCoins = this.state.selectedHero.coins || 0;
      this.showNotice({
        title: 'Need More Habit Coins!',
        message: `You need ${price} Habit Coins to unlock ${item.name || 'this gear'}. Keep completing habits!`,
        tone: 'warning',
        icon: 'lock',
        pill: `You have ${currentCoins} · Need ${price} Habit Coins`
      });
      return false;
    }
    if (!this.state.inventory) this.state.inventory = [];
    this.state.selectedHero.coins -= price;
    this.state.inventory.push(item.name || item.title || item.id);
    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    this.showReward(
      'Gear Unlocked! 🎉',
      `${item.name || 'New gear'} is now yours to equip!`,
      0,
      0,
      null,
      'checkroom'
    );
    this.equipPetStudioGear(petId, slot, gearId);
    this.saveState();
    return true;
  }

  getMintyShieldUpgradeDurationBonusSec(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetHeroId) ||
                 this.getSelectedHero();
    if (!hero) return 0;

    const inv = Array.isArray(hero.inventory) ? hero.inventory : [];
    const eqGear = hero.equippedGear;
    const eqValues = Array.isArray(eqGear)
      ? eqGear
      : (eqGear && typeof eqGear === 'object' ? Object.values(eqGear) : []);
    const catalogById = new Map();
    [...(this.state.digitalGear || []), ...getDigitalRewardsCatalog()].forEach((item) => {
      if (item && item.id && Number(item.shieldDurationBonusSec) > 0 && !catalogById.has(item.id)) {
        catalogById.set(item.id, item);
      }
    });

    let totalBonusSec = 0;
    catalogById.forEach((item) => {
      const ownedOrEquipped =
        inv.includes(item.id) ||
        (item.title && inv.includes(item.title)) ||
        (item.name && inv.includes(item.name)) ||
        hero.equippedWeapon === item.id ||
        eqValues.includes(item.id);
      if (ownedOrEquipped) {
        totalBonusSec += Number(item.shieldDurationBonusSec) || 0;
      }
    });
    return Math.max(0, totalBonusSec);
  }

  getMintyShieldUpgradeBonusSec(heroId = null) {
    return this.getMintyShieldUpgradeDurationBonusSec(heroId);
  }

  // A parent-crafted item shows in (and can be bought from) the Shop only when it was
  // published to the Shop, and only for the kid it was made for: gift crates and
  // bounties are delivered another way. Anything the kid already owns stays visible
  // so it can still be equipped.
  isShopItemVisibleToHero(item, hero = null) {
    if (!item) return false;
    const activeHero = hero || this.state.selectedHero || {};
    const owned = Array.isArray(activeHero.inventory) ? activeHero.inventory : [];
    if (owned.includes(item.id) || owned.includes(item.title) || owned.includes(item.name)) return true;
    if (item.deliveryMethod && item.deliveryMethod !== 'hero_shop') return false;
    const target = item.targetChildProfile;
    if (target && target !== 'all' && activeHero.id && target !== activeHero.id) return false;
    return true;
  }

  getShopCatalog({ hero = null, visibleOnly = false } = {}) {
    const activeHero = hero || this.state.selectedHero || {};
    const parentWeapons = typeof this.getParentCustomWeapons === 'function' ? this.getParentCustomWeapons() : [];
    const parentGear = typeof this.getParentCustomGear === 'function' ? this.getParentCustomGear() : [];
    const parentFood = typeof this.getParentCustomFood === 'function' ? this.getParentCustomFood() : [];
    const isShown = (item) => Boolean(item) && (!visibleOnly || this.isShopItemVisibleToHero(item, activeHero));

    const catalog = [...(this.state.digitalGear || [])].filter(isShown);
    const seenIds = new Set(catalog.map((d) => d?.id).filter(Boolean));

    [...parentWeapons, ...parentGear, ...parentFood].forEach((item) => {
      if (item && item.id && isShown(item) && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        catalog.unshift(item);
      }
    });

    return catalog;
  }

  // One lookup for every Shop item. Built-in catalogs win over a parent-crafted item
  // with the same id, so a synced custom item can never change a built-in price.
  // With visibleOnly, an item this hero cannot see in the Shop (a gift crate, a bounty,
  // another kid's item) is not found, so it cannot be bought from the Shop either.
  findShopItem(itemId, { hero = null, visibleOnly = false } = {}) {
    if (!itemId) return null;
    const byId = (i) => i && i.id === itemId;
    const parentItems = [
      ...(typeof this.getParentCustomWeapons === 'function' ? this.getParentCustomWeapons() : []),
      ...(typeof this.getParentCustomGear === 'function' ? this.getParentCustomGear() : []),
      ...(typeof this.getParentCustomFood === 'function' ? this.getParentCustomFood() : [])
    ];
    const item = (this.state.digitalGear || []).find(byId) ||
      getDigitalRewardsCatalog().find(byId) ||
      _getThreeDAssets().find(byId) ||
      parentItems.find(byId) ||
      null;
    if (!item) return null;
    if (visibleOnly && !this.isShopItemVisibleToHero(item, hero)) return null;
    return item;
  }

  buyDigitalGear(gearId) {
    const item = this.findShopItem(gearId, { hero: this.state.selectedHero, visibleOnly: true });
    if (!item) return { success: false, reason: 'Item not found' };

    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.inventory) hero.inventory = ['laser_toothbrush', 'cowl_hero'];
    if (!hero.consumables) hero.consumables = {};

    const sparkCost = Math.max(0, Number(item.costSparks) || 0);
    const rawCoinCost = item.costCoins ?? item.price ?? item.defaultPrice ?? (sparkCost > 0 ? 0 : 50);
    const coinCost = Math.max(0, Number(rawCoinCost) || 0);
    const activePetId = String(this.getActivePet()?.id || hero.activePetId || '1');
    const currentCoins = Math.max(0, Number(hero.coins) || 0);
    const currentSparks = Math.max(0, Number(this.getPetSparks(activePetId, hero.id)) || 0);

    const checkDualBalances = () => {
      if (currentCoins < coinCost) {
        Sound.deny();
        this.showNotice({
          title: `Not Enough ${HABIT_COINS}!`,
          message: `You need ${coinCost - currentCoins} more ${HABIT_COINS} for ${item.title || item.name}! Complete a quest to earn more coins.`,
          tone: 'warning',
          icon: 'generating_tokens',
          pill: `You have ${currentCoins} · Need ${coinCost} ${HABIT_COINS}`
        });
        return { ok: false, reason: 'Insufficient coins' };
      }
      if (sparkCost > 0 && currentSparks < sparkCost) {
        Sound.deny();
        this.showNotice({
          title: 'Not Enough Pet Sparks!',
          message: `You need ${sparkCost - currentSparks} more Pet Sparks for ${item.title || item.name}!`,
          tone: 'warning',
          icon: 'bolt',
          pill: `You have ${currentSparks} · Need ${sparkCost} Pet Sparks`
        });
        return { ok: false, reason: 'Insufficient sparks' };
      }
      return { ok: true };
    };

    const deductDualBalances = () => {
      if (coinCost > 0) {
        hero.coins = Math.max(0, currentCoins - coinCost);
        hero.tokens = hero.coins;
      }
      if (sparkCost > 0) {
        this.deductPetSparks(activePetId, sparkCost, hero.id, true);
      }
    };

    // 1. SNACKS / PET FOOD: Consumable servings engine (single-use vs multi-use)
    if (item.category === 'Snacks' || item.category === 'food' || item.subCategory === 'food' || item.subcategory === 'food') {
      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      const isSingleUse = item.usageType === 'single_use';
      const servingsToAdd = isSingleUse ? 1 : (item.maxServings || item.servingsMax || 3);
      if (!hero.consumables || !Array.isArray(hero.consumables)) {
        const oldObj = hero.consumables || {};
        const oldKeys = Object.keys(oldObj);
        const arr = oldKeys.map(k => {
          const entry = oldObj[k];
          return typeof entry === 'object' && entry !== null ? { id: k, ...entry } : { id: k, servingsRemaining: entry };
        });
        oldKeys.forEach(k => { arr[k] = arr.find(x => x.id === k); });
        hero.consumables = arr;
      }

      let existing = hero.consumables.find(c => c.id === item.id);
      if (!existing) {
        existing = {
          id: item.id,
          servingsRemaining: 0,
          totalPurchased: 0,
          title: item.title || item.name,
          image: item.image,
          usageType: isSingleUse ? 'single_use' : 'multi_use',
          maxServings: servingsToAdd,
          servingsMax: servingsToAdd
        };
        hero.consumables.push(existing);
      }
      existing.servingsRemaining = (existing.servingsRemaining || 0) + servingsToAdd;
      existing.totalPurchased = (existing.totalPurchased || 0) + servingsToAdd;
      hero.consumables[item.id] = existing;

      Sound.fanfare();
      try { confetti({ particleCount: 40, spread: 50 }); } catch (err) { ignoreExpectedError('consumable purchase confetti skipped when canvas unavailable', err); }
      try {
        speakCompanion(item.voiceLine || item.defaultVoiceLine || `Yum! You got ${servingsToAdd}x ${item.title || item.name} to feed your pet companions!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }

      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);
      this.showReward(
        isSingleUse ? 'Single-Use Treat Purchased! 🧺' : `${servingsToAdd}x Servings Pack Purchased! 🧺`,
        `You bought ${item.title || item.name}! Feed your companions in the Pet Sanctuary.`,
        0,
        0,
        item.image
      );
      return { success: true, item, servingsRemaining: servingsToAdd };
    }

    // 2. WEAPONS: Equippable 1-at-a-time combat tool for AR Toothbrush / Sugar Bug Battles
    if (item.category === 'Weapons' || item.category === 'weapon' || item.subCategory === 'weapon' || item.subcategory === 'weapon') {
      const isOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isOwned) {
        hero.equippedWeapon = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Equipped the ${item.title || item.name}! Ready to slash away sugar bugs!`);
        } catch (err) {
          reportError(err, { service: 'store', op: 'speakCompanionReward' });
        }
        this.saveState(false, true);
        this.showReward(
          'Weapon Equipped! ⚔️',
          `Your active hero weapon is now the ${item.title || item.name}! (+${item.statBonusPercent || 25}% Damage)`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      hero.equippedWeapon = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(30);
      Sound.fanfare();
      try { confetti({ particleCount: 60, spread: 70 }); } catch (err) { ignoreExpectedError('weapon unlock confetti skipped when canvas unavailable', err); }
      try {
        speakCompanion(item.voiceLine || item.defaultVoiceLine || `Awesome! You unlocked the ${item.title || item.name}!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }

      this.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.openMysterySurprise({
        type: 'chest',
        title: item.title || item.name,
        image: item.image,
        category: item.category,
        statBonusPercent: item.statBonusPercent || 25,
        statBonusType: item.statBonusType || 'damage_boost',
        xpEarned: 30
      });
      return { success: true, item, isNew: true };
    }

    // 2b. MINTY SHIELD DURATION UPGRADES (Accessories / shield_upgrade — passive & active shield boost, never overwrites weapon or pet gear)
    if (item.subCategory === 'shield_upgrade' || item.statBonusType === 'shield_duration') {
      const isShieldOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isShieldOwned) {
        if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
          hero.equippedGear = {};
        }
        hero.equippedGear.shield = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Minty Shield Upgrade active: ${item.title || item.name}! (+${item.shieldDurationBonusSec || 2}s Shield Duration)`);
        } catch (err) {
          reportError(err, { service: 'store', op: 'speakCompanionReward' });
        }
        this.saveState(false, true);
        this.showReward(
          'Minty Shield Upgrade Ready! ❄️',
          `${item.title || item.name} is active! Total Minty Shield bonus: +${this.getMintyShieldUpgradeDurationBonusSec(hero.id)}s.`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true, shieldDurationBonusSec: this.getMintyShieldUpgradeDurationBonusSec(hero.id) };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
        hero.equippedGear = {};
      }
      hero.equippedGear.shield = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(25);
      Sound.fanfare();
      try { confetti({ particleCount: 60, spread: 70 }); } catch (err) { ignoreExpectedError('shield unlock confetti skipped when canvas unavailable', err); }
      try {
        speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }

      this.logAction(
        `${hero.name} unlocked ${item.title || item.name}`,
        `Cost: ${coinCost} Tokens 🪙${sparkCost > 0 ? ` + ${sparkCost} Sparks ⚡` : ''}`
      );
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.openMysterySurprise({
        type: 'chest',
        title: item.title || item.name,
        image: item.image,
        icon: item.icon,
        desc: item.desc,
        category: item.category,
        statBonusPercent: item.statBonusPercent,
        statBonusType: item.statBonusType,
        xpEarned: 25
      });
      return { success: true, item, isNew: true, shieldDurationBonusSec: this.getMintyShieldUpgradeDurationBonusSec(hero.id) };
    }

    // 2c. BATTLE MUSIC TRACKS (Equippable 1-at-a-time procedural battle rhythm style for AR Toothbrush Battles)
    if (item.subCategory === 'music_track' || item.category === 'Music') {
      const isMusicOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isMusicOwned) {
        if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
          hero.equippedGear = {};
        }
        hero.equippedGear.music = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Battle music set to ${item.title || item.name}! Let's brush to the beat!`);
        } catch (err) {
          reportError(err, { service: 'store', op: 'speakCompanionReward' });
        }
        this.saveState(false, true);
        this.showReward(
          'Battle Music Equipped! 🎵',
          `Your AR Battle soundtrack is now ${item.title || item.name}!`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
        hero.equippedGear = {};
      }
      hero.equippedGear.music = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(15);
      Sound.fanfare();
      try { confetti({ particleCount: 40, spread: 60 }); } catch (err) { ignoreExpectedError('music unlock confetti skipped when canvas unavailable', err); }
      try {
        speakCompanion(item.voiceLine || `Sweet new beat unlocked! ${item.title || item.name} is ready to rock your next battle!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }

      this.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.showReward(
        'New Battle Track Unlocked! 🎵',
        `${item.title || item.name} is now in your AR Battle jukebox!`,
        0,
        15,
        item.image
      );
      return { success: true, item, isNew: true };
    }

    // 3. AVATAR & PET GEAR (Masks, Capes, Armor, Boots)
    const isGearOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
    if (isGearOwned) {
      hero.equippedPetGear = item.title || item.name;
      this.state.equippedPetGear = item.title || item.name;
      const socket = item.targetPetSocket || item.subcategory || item.socket || 'head';
      this.equipPetStudioGear(activePetId, socket, item.id);

      Sound.sparkle();
      try {
        speakCompanion(`Equipped the ${item.title || item.name}! Looking heroic!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }

      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);
      this.showReward(
        'Gear Equipped! 🛡️',
        `Your avatar and pet companion are now equipped with ${item.title || item.name}!`,
        0,
        0,
        item.image
      );
      return { success: true, item, equipped: true };
    }

    const check = checkDualBalances();
    if (!check.ok) return { success: false, reason: check.reason };

    deductDualBalances();
    hero.inventory.push(item.id);
    if (item.title) hero.inventory.push(item.title);
    hero.equippedPetGear = item.title || item.name;
    this.state.inventory = [...hero.inventory];
    this.state.equippedPetGear = item.title || item.name;

    if (item.targetPetSocket || item.subcategory || item.socket || item.isParentCrafted) {
      const targetSocket = item.targetPetSocket || item.subcategory || item.socket || 'head';
      this.equipPetStudioGear(activePetId, targetSocket, item.id);
      const _petGearCat = _getPetGearCatalog();
      if (_petGearCat[targetSocket]) {
        const catItem = _petGearCat[targetSocket].find(g => g.id === item.id);
        if (catItem) catItem.unlocked = true;
      }
    }

    this.addXP(25);
    Sound.coin();
    try {
      speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    this.logAction(`${hero.name} bought ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
    this.syncSelectedHeroWithHeroes();
    this.saveState(false, true);

    this.openMysterySurprise({
      type: 'chest',
      title: item.title || item.name,
      image: item.image,
      icon: item.icon,
      desc: item.desc,
      category: item.category,
      statBonusPercent: item.statBonusPercent,
      statBonusType: item.statBonusType,
      xpEarned: 25
    });
    return { success: true, item, isNew: true };
  }

  // Feed a consumable snack from kid profile's inventory to the active pet
  feedPetConsumableSnack(snackId) {
    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.consumables) hero.consumables = [];

    if (!Array.isArray(hero.consumables)) {
      const oldObj = hero.consumables || {};
      const oldKeys = Object.keys(oldObj);
      const arr = oldKeys.map(k => {
        const entry = oldObj[k];
        return typeof entry === 'object' && entry !== null ? { id: k, ...entry } : { id: k, servingsRemaining: entry };
      });
      oldKeys.forEach(k => { arr[k] = arr.find(x => x.id === k); });
      hero.consumables = arr;
    }

    const consumable = hero.consumables.find(c => c.id === snackId) || hero.consumables[snackId];
    if (!consumable) {
      Sound.deny();
      return { success: false, reason: 'Out of treats' };
    }

    let remaining = 0;
    if (typeof consumable === 'object' && consumable !== null) {
      remaining = consumable.servingsRemaining !== undefined ? consumable.servingsRemaining : 0;
    } else if (typeof consumable === 'number') {
      remaining = consumable;
    }

    if (remaining <= 0) {
      Sound.deny();
      this.showNotice({
        title: 'Out of Treats!',
        message: 'No servings remaining for this snack! Buy more in the Hero Shop.',
        tone: 'warning',
        icon: 'nutrition'
      });
      return { success: false, reason: 'Out of treats' };
    }

    const newRemaining = Math.max(0, remaining - 1);
    if (typeof consumable === 'object' && consumable !== null) {
      consumable.servingsRemaining = newRemaining;
    }
    hero.consumables[snackId] = consumable;

    // When 0 servings remain, remove from active consumables
    if (newRemaining === 0) {
      hero.consumables = hero.consumables.filter(c => c.id !== snackId);
      delete hero.consumables[snackId];
    }

    const item = this.findShopItem(snackId);

    // Feed active pet
    const activePet = this.getActivePet() || { id: '1', name: 'Rex the T-Rex' };
    const pId = String(activePet.id);
    const stats = this.ensurePetStats(pId);
    stats.hunger = Math.min(100, (stats.hunger || 50) + 35);
    stats.joy = Math.min(100, (stats.joy || 50) + 20);
    stats.energy = Math.min(100, (stats.energy || 50) + 15);

    if (this.state.petSanctuary) {
      this.state.petSanctuary.hunger = Math.min(100, (this.state.petSanctuary.hunger || 50) + 35);
      this.state.petSanctuary.joy = Math.min(100, (this.state.petSanctuary.joy || 50) + 20);
      this.state.petSanctuary.energy = Math.min(100, (this.state.petSanctuary.energy || 50) + 15);
    }

    this.addPetXP(pId, 15);
    this.addXP(10);
    Sound.snackMunch();
    try {
      confetti({ particleCount: 30, spread: 45, origin: { y: 0.6 } });
    } catch (err) {
      ignoreExpectedError('pet snack confetti skipped when canvas unavailable', err);
    }

    const voiceMsg = item?.voiceLine || item?.defaultVoiceLine || `Munch munch! ${activePet.name} loved the ${item?.title || item?.name || 'snack'}! Super tasty!`;
    try {
      speakCompanion(voiceMsg);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    this.showReward(
      'Yum! Snack Time! 🍎',
      `Fed ${item?.title || item?.name || 'treat'} to ${activePet.name}! (+35 Hunger, +20 Joy, +15 Energy)\n${newRemaining} servings remaining.`,
      0,
      0,
      item?.image || null,
      'nutrition'
    );

    this.syncSelectedHeroWithHeroes();
    this.saveState();
    return { success: true, servingsRemaining: newRemaining };
  }

  // Equip a specific weapon owned by the active hero
  equipHeroWeapon(weaponId) {
    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.inventory) hero.inventory = ['laser_toothbrush'];

    const weapon = this.findShopItem(weaponId);

    if (!weapon) return { success: false, reason: 'Weapon not found' };

    const isOwned = hero.inventory.includes(weapon.id) || hero.inventory.includes(weapon.title) || hero.inventory.includes(weapon.name);
    if (!isOwned) return { success: false, reason: 'Weapon not owned' };

    hero.equippedWeapon = weapon.id;
    this.syncSelectedHeroWithHeroes();
    Sound.sparkle();
    try {
      speakCompanion(`Equipped the ${weapon.title || weapon.name}! ${weapon.statBonusLabel || 'Ready for battle!'}`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }
    this.saveState();
    return { success: true, weaponId: weapon.id };
  }

  // Get active hero's currently equipped weapon
  getEquippedHeroWeapon(asObject = false) {
    const hero = this.state.selectedHero;
    const weaponId = hero?.equippedWeapon || null;
    if (!asObject) {
      return weaponId;
    }
    if (!weaponId) return null;
    const weapon = this.findShopItem(weaponId);
    return weapon;
  }

  getEquippedHeroWeaponObject() {
    return this.getEquippedHeroWeapon(true);
  }

  approveParentRequest(reqId) {
    const reqIndex = this.state.pendingApprovals.findIndex(r => r.id === reqId);
    if (reqIndex === -1) return;
    const req = this.state.pendingApprovals[reqIndex];

    const hero = this.state.heroes.find(h => h.id === req.kidId) || this.state.selectedHero;

    if (req.type === 'task_point_approval' || req.type === 'task') {
      const pointsToAward = req.pendingPoints || req.rewardPoints || 10;
      hero.points = (hero.points || 0) + pointsToAward;

      // CRITICAL REQUIREMENT R3:
      // REMOVED auto-conversion of Gold Points to screen time minutes!
      // Points remain in hero.points for kids to spend in the Shop.

      if (this.state.selectedHero.id === hero.id) {
        this.state.selectedHero.points = hero.points;
      }

      // 1. Update the structured completion log record
      const nowIso = new Date().toISOString();
      if (this.state.taskCompletionLogs) {
        const logEntry = this.state.taskCompletionLogs.find(l => 
          (req.logId && l.id === req.logId) || 
          (l.approvalRequestId === req.id) ||
          (l.taskId === req.taskId && l.heroId === req.kidId && l.status === 'pending')
        );
        if (logEntry) {
          logEntry.status = 'approved';
          logEntry.approvedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      }

      // 2. Release routine definition so kid is NOT locked out for subsequent cycles/times/days!
      if (req.taskId) {
        const aliases = this.getTaskAliasGroup(req.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
            this.markDomainDirty('habits');
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
            this.markDomainDirty('tasks');
          }
        });
      }

      this.logAction(
        `Parent verified '${req.taskTitle || req.title}' for ${req.kidName}`,
        `+${pointsToAward} Points ⭐ Credited to Bank`
      );
    } else if (req.type === 'reward') {
      hero.points = Math.max(0, (hero.points || 0) - req.costPoints);
      if (this.state.selectedHero.id === hero.id) {
        this.state.selectedHero.points = hero.points;
      }
      this.logAction(`Parent fulfilled reward '${req.title}' for ${req.kidName}`, `-${req.costPoints} Points ⭐ Deducted`);
    }

    this.state.pendingApprovals.splice(reqIndex, 1);
    this.markApprovalResolved(req.id);
    Sound.click();
    this.saveState();
  }

  rejectParentRequest(reqId) {
    const reqIndex = this.state.pendingApprovals.findIndex(r => r.id === reqId);
    if (reqIndex === -1) return;
    const req = this.state.pendingApprovals[reqIndex];

    // Keep selectedHero and heroes[] mirror in sync prior to clawback calculation
    if (this.state.selectedHero && this.state.selectedHero.id === req.kidId) {
      const h = (this.state.heroes || []).find(x => x.id === req.kidId);
      if (h && h !== this.state.selectedHero) {
        h.coins = this.state.selectedHero.coins;
        h.tokens = this.state.selectedHero.tokens ?? this.state.selectedHero.coins;
        h.level = this.state.selectedHero.level ?? h.level ?? 1;
        h.xp = this.state.selectedHero.xp;
        h.xpNext = this.state.selectedHero.xpNext ?? h.xpNext ?? 100;
        h.sparks = this.state.selectedHero.sparks;
        h.evolutionSparks = this.state.selectedHero.evolutionSparks ?? this.state.selectedHero.sparks;
        if (this.state.selectedHero.petLevelMap) h.petLevelMap = { ...this.state.selectedHero.petLevelMap };
        if (this.state.selectedHero.petXpMap) h.petXpMap = { ...this.state.selectedHero.petXpMap };
      }
    }

    const hero = (this.state.heroes || []).find(h => h.id === req.kidId) || this.state.selectedHero;

    if (req.type === 'task_point_approval' || req.type === 'task') {
      const nowIso = new Date().toISOString();
      if (this.state.taskCompletionLogs) {
        const logEntry = this.state.taskCompletionLogs.find(l => 
          (req.logId && l.id === req.logId) || 
          (l.approvalRequestId === req.id) ||
          (l.taskId === req.taskId && l.heroId === req.kidId && l.status === 'pending')
        );
        if (logEntry) {
          logEntry.status = 'rejected';
          logEntry.rejectedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      }

      // Claw back auto-issued Tokens (including any level-up bonus coins), Hero XP/level, Pet Sparks, and Pet Training XP floored at 0
      const tokensToClawback = (Number(req.tokensAwarded) || 0) + (Number(req.levelUpBonusCoins) || 0);
      const xpToClawback = Number(req.xpAwarded) || 0;
      const sparksToClawback = Number(req.sparksAwarded) || 0;
      const petXpToClawback = Number(req.petTrainingXpAwarded) || 0;

      if (hero) {
        const prevTokens = hero.tokens ?? hero.coins ?? 0;
        hero.coins = Math.max(0, (hero.coins || 0) - tokensToClawback);
        hero.tokens = Math.max(0, prevTokens - tokensToClawback);

        const preBattleLevel = Math.max(1, Number(req.preBattleLevel) || 1);
        const levelsGained = Math.max(0, Number(req.levelsGained) || 0);
        const currentLevel = Math.max(1, Number(hero.level) || 1);
        const minAllowedLevel = req.preBattleLevel !== undefined ? preBattleLevel : 1;
        const thresholdMap = new Map();
        if (req.preBattleLevel !== undefined && req.preBattleXpNext) {
          let lvlCursor = preBattleLevel;
          let nextCursor = Math.max(1, Number(req.preBattleXpNext) || 100);
          while (lvlCursor <= currentLevel) {
            thresholdMap.set(lvlCursor, nextCursor);
            lvlCursor += 1;
            nextCursor = Math.round(nextCursor * 1.35);
          }
        }
        let remainingXp = xpToClawback;
        let workingLevel = currentLevel;
        let workingXp = Math.max(0, Number(hero.xp) || 0);
        let workingXpNext = Math.max(1, Number(hero.xpNext) || 100);
        while (remainingXp > 0) {
          if (workingXp >= remainingXp) {
            workingXp -= remainingXp;
            remainingXp = 0;
          } else if (workingLevel > minAllowedLevel && levelsGained > 0) {
            remainingXp -= workingXp;
            workingLevel -= 1;
            workingXpNext = thresholdMap.has(workingLevel)
              ? thresholdMap.get(workingLevel)
              : Math.max(100, Math.round(workingXpNext / 1.35));
            workingXp = workingXpNext;
          } else {
            workingXp = Math.max(0, workingXp - remainingXp);
            remainingXp = 0;
          }
        }
        hero.level = workingLevel;
        hero.xp = workingXp;
        hero.xpNext = workingXpNext;

        const petId = String(
          req.petId ||
          hero.activePetId ||
          (Array.isArray(hero.unlockedPetIds) && hero.unlockedPetIds[0]) ||
          '1'
        );
        if (sparksToClawback > 0) {
          this.deductPetSparks(petId, sparksToClawback, hero.id, true);
        }
        if (petXpToClawback > 0) {
          this.deductPetTrainingXp(petId, petXpToClawback, hero.id, true);
        }

        if (this.state.selectedHero && this.state.selectedHero.id === hero.id) {
          this.state.selectedHero.coins = hero.coins;
          this.state.selectedHero.tokens = hero.tokens;
          this.state.selectedHero.level = hero.level;
          this.state.selectedHero.xp = hero.xp;
          this.state.selectedHero.xpNext = hero.xpNext;
          this.state.selectedHero.sparks = hero.sparks;
          this.state.selectedHero.evolutionSparks = hero.evolutionSparks;
          if (hero.petLevelMap) this.state.selectedHero.petLevelMap = { ...hero.petLevelMap };
          if (hero.petXpMap) this.state.selectedHero.petXpMap = { ...hero.petXpMap };
        }

        const mirroredHero = (this.state.heroes || []).find(h => h.id === hero.id);
        if (mirroredHero && mirroredHero !== hero) {
          mirroredHero.coins = hero.coins;
          mirroredHero.tokens = hero.tokens;
          mirroredHero.level = hero.level;
          mirroredHero.xp = hero.xp;
          mirroredHero.xpNext = hero.xpNext;
          mirroredHero.sparks = hero.sparks;
          mirroredHero.evolutionSparks = hero.evolutionSparks;
          if (hero.petLevelMap) mirroredHero.petLevelMap = { ...hero.petLevelMap };
          if (hero.petXpMap) mirroredHero.petXpMap = { ...hero.petXpMap };
        }
      }

      if (req.taskId) {
        const aliases = this.getTaskAliasGroup(req.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
            this.markDomainDirty('habits');
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
            this.markDomainDirty('tasks');
          }
        });
      }
      this.logAction(
        `Parent rejected Point Approval for '${req.taskTitle || req.title}' (${req.kidName})`,
        `0 Points ⭐ Issued; auto-issued rewards clawed back (${tokensToClawback}🪙, ${xpToClawback} XP, ${sparksToClawback} Sparks)`
      );
    } else if (req.type === 'reward') {
      this.logAction(`Parent declined reward '${req.title}' for ${req.kidName}`, `0 Points Deducted`);
    }

    this.state.pendingApprovals.splice(reqIndex, 1);
    this.markApprovalResolved(req.id);
    Sound.click();
    this.saveState();
  }

  markApprovalResolved(id) {
    if (!id) return;
    const list = Array.isArray(this.state.resolvedApprovals) ? this.state.resolvedApprovals : [];
    this.state.resolvedApprovals = mergeResolvedApprovals(list, [{ id, at: Date.now() }]);
  }

  // Clear all pending parent approval notifications and reset buttons across all tasks & habits
  clearAllPendingApprovals() {
    // 1. Clear state.pendingApprovals
    (this.state.pendingApprovals || []).forEach((p) => this.markApprovalResolved(p?.id));
    this.state.pendingApprovals = [];

    // Mark pending logs as cleared
    const nowIso = new Date().toISOString();
    if (this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs.forEach(l => {
        if (l.status === 'pending') {
          l.status = 'rejected';
          l.rejectedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      });
    }

    // 2. Reset all habit islands to uncompleted / not pending
    if (this.state.habitIslands && this.state.habitIslands.length > 0) {
      this.state.habitIslands.forEach((h) => {
        h.completed = false;
        h.pointsApproved = false;
      });
      this.markDomainDirty('habits');
    }

    // 3. Reset all task forest chores to uncompleted / not pending
    if (this.state.taskForest && this.state.taskForest.length > 0) {
      this.state.taskForest.forEach((t) => {
        t.completed = false;
        t.pointsApproved = false;
      });
      this.markDomainDirty('tasks');
    }

    this.logAction('Parent Cleared All Pending Approvals', 'All pending approval notifications and button states were reset to ready.');
    this.saveState();
    Sound.click();
    this.notify();
  }

  // Approve all pending requests in queue
  approveAllPendingRequests() {
    if (!this.state.pendingApprovals || this.state.pendingApprovals.length === 0) return;
    this.batch(() => {
      const reqs = [...this.state.pendingApprovals];
      reqs.forEach((req) => {
        this.approveParentRequest(req.id);
      });
      this.saveState();
    });
  }

  // SCREEN TIME & PRIVILEGES BANK METHODS
  // Ledger mode: banked minutes change on more than one device at once (a parent's
  // +15 on one, a kid's play time on another). Each change goes to the kid's profile
  // as an increment, so neither overwrites the other. The profile sync skips this
  // field (PROFILE_INCREMENT_KEYS in ledgerShadow.js). Legacy mode syncs it as before.
  addScreenTimeMinutesOnServer(heroId, delta) {
    const d = Math.trunc(Number(delta) || 0);
    if (!heroId || d === 0 || isLegacyLedger()) return null;
    try {
      const p = ledgerClient.updateHeroProfileFields(this.state.household?.syncCode, heroId, {}, { screenTimeMinutes: d });
      return Promise.resolve(p).catch((err) => {
        console.warn('[store] screen time change not saved:', heroId, err?.code || err?.message);
        return false;
      });
    } catch (err) {
      console.warn('[store] screen time change not saved:', heroId, err?.message);
      return null;
    }
  }

  grantScreenTimeBonus(heroId, minutes = 15) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    const before = Number(hero.screenTimeMinutes) || 0;
    hero.screenTimeMinutes = before + minutes;
    if (this.state.selectedHero?.id === hero.id) {
      this.state.selectedHero.screenTimeMinutes = hero.screenTimeMinutes;
    }
    this.addScreenTimeMinutesOnServer(hero.id, hero.screenTimeMinutes - before);
    this.logAction(`Parent granted +${minutes}m screen time bonus for ${hero.name}`, `New balance: ${hero.screenTimeMinutes} minutes`);
    Sound.coin();
    this.saveState();
  }

  deductScreenTime(heroId, minutes = 15) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    const before = Number(hero.screenTimeMinutes) || 0;
    hero.screenTimeMinutes = Math.max(0, before - minutes);
    if (this.state.selectedHero?.id === hero.id) {
      this.state.selectedHero.screenTimeMinutes = hero.screenTimeMinutes;
    }
    this.addScreenTimeMinutesOnServer(hero.id, hero.screenTimeMinutes - before);
    this.logAction(`Parent deducted ${minutes}m screen time for ${hero.name}`, `New balance: ${hero.screenTimeMinutes} minutes`);
    Sound.click();
    this.saveState();
  }

  toggleScreenTimePause(heroId) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    hero.isScreenTimePaused = !hero.isScreenTimePaused;
    if (this.state.selectedHero.id === hero.id) {
      this.state.selectedHero.isScreenTimePaused = hero.isScreenTimePaused;
    }
    const status = hero.isScreenTimePaused ? 'PAUSED / LOCKED' : 'RESUMED';
    this.logAction(`Parent ${status} screen time for ${hero.name}`, `Active lock status: ${hero.isScreenTimePaused}`);
    Sound.click();
    this.saveState();
  }

  // Clean a Screen Time policy from the Parent Panel form. Anything invalid
  // falls back to the safe default, so stored rules are always usable.
  normalizeScreenTimePolicy({ dailyMaxScreenTime, bedtimeCurfew, screenTimeRate, screenTimeLockMessage } = {}) {
    const out = {};
    if (dailyMaxScreenTime !== undefined) {
      const cap = Number(dailyMaxScreenTime);
      out.dailyMaxScreenTime = Number.isInteger(cap) && cap >= 0 && cap <= SCREEN_TIME_MAX_CAP ? cap : 60;
    }
    if (bedtimeCurfew !== undefined) {
      const c = String(bedtimeCurfew ?? '').trim();
      out.bedtimeCurfew = c === '' ? '' : (/^([01]\d|2[0-3]):[0-5]\d$/.test(c) ? c : '20:00');
    }
    if (screenTimeRate !== undefined) {
      const r = Number(screenTimeRate);
      out.screenTimeRate = SCREEN_TIME_RATES.includes(r) ? r : 2;
    }
    if (screenTimeLockMessage !== undefined) {
      const m = String(screenTimeLockMessage ?? '').trim().slice(0, 160);
      out.screenTimeLockMessage = m || DEFAULT_SCREEN_TIME_LOCK_MESSAGE;
    }
    return out;
  }

  updateScreenTimeSettings(heroId, policy = {}) {
    const clean = this.normalizeScreenTimePolicy(policy);
    const targets = heroId === 'all'
      ? (this.state.heroes || [])
      : [(this.state.heroes || []).find(h => h.id === heroId) || this.state.selectedHero];

    targets.forEach(h => {
      if (!h) return;
      Object.assign(h, clean);
      if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
        Object.assign(this.state.selectedHero, {
          dailyMaxScreenTime: h.dailyMaxScreenTime,
          bedtimeCurfew: h.bedtimeCurfew,
          screenTimeRate: h.screenTimeRate,
          screenTimeLockMessage: h.screenTimeLockMessage
        });
      }
    });

    const anyKid = targets.find(Boolean) || {};
    this.logAction('Parent updated Screen Time governance rules', `Rate: ${anyKid.screenTimeRate ?? 2}m/pt, Cap: ${anyKid.dailyMaxScreenTime ?? 60}m, Curfew: ${anyKid.bedtimeCurfew || 'none'}`);
    this.saveState();
    return clean;
  }

  // Start a fresh day of screen time usage. Returns true when it reset.
  rollScreenTimeDay(h) {
    if (!h) return false;
    const today = new Date().toDateString();
    if (h.screenTimeUsageDate !== today) {
      h.screenTimeUsedToday = 0;
      h.screenTimeUsageDate = today;
      if (this.state?.selectedHero && this.state.selectedHero !== h && this.state.selectedHero.id === h.id) {
        this.state.selectedHero.screenTimeUsedToday = 0;
        this.state.selectedHero.screenTimeUsageDate = today;
      }
      return true;
    }
    return false;
  }

  // null when the kid may play; otherwise 'paused' | 'daily_cap' | 'bank_empty' | 'curfew'.
  getScreenTimeLockReason(hero = null, now = new Date()) {
    const h = hero || this.state.selectedHero;
    if (!h) return null;
    const stored = (this.state.heroes || []).find((x) => x && x.id === h.id);
    if (stored) this.rollScreenTimeDay(stored);
    if (h !== stored) this.rollScreenTimeDay(h);
    // The object the caller holds (usually selectedHero) can be newer than the
    // copy in heroes[] (e.g. a pause toggled on the selected kid), so it wins.
    const src = stored && stored !== h ? { ...stored, ...h } : h;
    if (src.isScreenTimePaused) return 'paused';
    const capNum = Number(src.dailyMaxScreenTime);
    const cap = src.dailyMaxScreenTime !== undefined && src.dailyMaxScreenTime !== null && Number.isFinite(capNum) ? capNum : 60;
    if ((Number(src.screenTimeUsedToday) || 0) >= cap) return 'daily_cap';
    if (typeof src.screenTimeMinutes === 'number' && src.screenTimeMinutes <= 0) return 'bank_empty';
    if (src.bedtimeCurfew && /^\d{1,2}:\d{2}$/.test(String(src.bedtimeCurfew))) {
      const [ch, cm] = String(src.bedtimeCurfew).split(':').map(Number);
      const curfew = ch * 60 + cm;
      const cur = now.getHours() * 60 + now.getMinutes();
      const WAKE = 360; // curfew lasts until 6:00 AM
      const locked = curfew >= WAKE ? (cur >= curfew || cur < WAKE) : (cur >= curfew && cur < WAKE);
      if (locked) return 'curfew';
    }
    return null;
  }

  isScreenTimeLocked(hero = null, now = new Date()) {
    return this.getScreenTimeLockReason(hero, now) !== null;
  }

  getScreenTimeLockMessage(hero = null) {
    const h = hero || this.state.selectedHero;
    return h?.screenTimeLockMessage || DEFAULT_SCREEN_TIME_LOCK_MESSAGE;
  }

  // Record `minutes` of play: adds to today's usage and spends banked minutes.
  // Saves without re-rendering so a running game isn't torn down.
  consumeScreenTime(heroId, minutes = 1) {
    const h = (this.state.heroes || []).find((x) => x && x.id === heroId);
    if (!h) return { locked: false, reason: null };
    this.rollScreenTimeDay(h);
    const m = Math.max(0, Number(minutes) || 0);
    h.screenTimeUsedToday = (Number(h.screenTimeUsedToday) || 0) + m;
    const bankBefore = Number(h.screenTimeMinutes) || 0;
    h.screenTimeMinutes = Math.max(0, bankBefore - m);
    this.addScreenTimeMinutesOnServer(h.id, h.screenTimeMinutes - bankBefore);
    if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
      Object.assign(this.state.selectedHero, {
        screenTimeUsedToday: h.screenTimeUsedToday,
        screenTimeMinutes: h.screenTimeMinutes,
        screenTimeUsageDate: h.screenTimeUsageDate
      });
    }
    this.saveState(false, true);
    const reason = this.getScreenTimeLockReason(h);
    return { locked: reason !== null, reason };
  }

  getArcadeHighScores(gameId, hero = null) {
    const h = hero || this.state.selectedHero;
    if (!h || !h.arcadeHighScores) return [];
    const list = h.arcadeHighScores[gameId];
    return Array.isArray(list) ? [...list] : [];
  }

  recordArcadeResult(gameId, score = 0, options = {}) {
    const h = this.state.selectedHero;
    if (!h) return { success: false, reason: 'no_hero' };

    if (this.isScreenTimeLocked(h)) {
      return { success: false, locked: true, lockMessage: this.getScreenTimeLockMessage(h) };
    }

    if (!h.arcadeHighScores || typeof h.arcadeHighScores !== 'object') {
      h.arcadeHighScores = {};
    }
    const currentScores = Array.isArray(h.arcadeHighScores[gameId]) ? [...h.arcadeHighScores[gameId]] : [];
    const prevBest = currentScores.length > 0 ? currentScores[0] : 0;
    const isNewHighScore = score > 0 && score > prevBest;

    if (score > 0) {
      currentScores.push(score);
      currentScores.sort((a, b) => b - a);
      h.arcadeHighScores[gameId] = currentScores.slice(0, 3);
      // Sync into this.state.heroes as well
      const matchedHero = (this.state.heroes || []).find(hero => hero.id === h.id);
      if (matchedHero) {
        matchedHero.arcadeHighScores = { ...h.arcadeHighScores };
      }
    }

    // Daily coin cap tracking: 50 coins/day max from arcade games
    const todayStr = new Date().toISOString().slice(0, 10);
    if (h.arcadeCoinsLastDate !== todayStr) {
      h.arcadeCoinsEarnedToday = 0;
      h.arcadeCoinsLastDate = todayStr;
    }

    // Base coins: 5–15 coins based on performance/options
    const requestedCoins = Math.min(15, Math.max(5, options.coinsWon !== undefined ? options.coinsWon : (5 + Math.min(10, Math.floor(score / 50)))));
    const remainingCap = Math.max(0, 50 - (h.arcadeCoinsEarnedToday || 0));
    const actualCoins = Math.min(requestedCoins, remainingCap);
    h.arcadeCoinsEarnedToday = (h.arcadeCoinsEarnedToday || 0) + actualCoins;
    h.coins = (h.coins || 0) + actualCoins;

    // Pet Sparks: 5–10 sparks per round
    const sparksAwarded = Math.min(10, Math.max(5, options.sparksWon !== undefined ? options.sparksWon : (5 + Math.min(5, Math.floor(score / 100)))));
    const activePet = this.getActivePet();
    if (activePet) {
      this.addPetTrainingXp(activePet.id, sparksAwarded);
    }

    const nowMs = Date.now();
    const sessionEntry = {
      gameId: String(gameId || 'arcade'),
      score: Math.max(0, Number(score) || 0),
      timestamp: nowMs,
      dateIso: new Date(nowMs).toISOString()
    };
    const prevArcadeHistory = Array.isArray(h.arcadeSessionHistory) ? h.arcadeSessionHistory : [];
    h.arcadeSessionHistory = [sessionEntry, ...prevArcadeHistory].slice(0, 50);

    // Match in this.state.heroes
    const matchedHero = (this.state.heroes || []).find(hero => hero.id === h.id);
    if (matchedHero) {
      matchedHero.coins = h.coins;
      matchedHero.arcadeCoinsEarnedToday = h.arcadeCoinsEarnedToday;
      matchedHero.arcadeCoinsLastDate = h.arcadeCoinsLastDate;
      matchedHero.arcadeSessionHistory = [...h.arcadeSessionHistory];
    }

    this.saveState();
    this.notify();

    // Trigger dynamic companion voice cheers
    try {
      const petId = activePet ? activePet.id : 'rex';
      if (isNewHighScore) {
        speakCompanion("New High Score! You're an arcade superstar!", petId).catch((err) => {
          reportError(err, { service: 'store', op: 'speakArcadeScore' });
        });
      } else if (options.cleared || score > 0) {
        speakCompanion("Awesome job, Little Hero! That was so much fun!", petId).catch((err) => {
          reportError(err, { service: 'store', op: 'speakArcadeScore' });
        });
      }
    } catch (e) {
      reportError(e, { service: 'store', op: 'speakArcadeScore' });
    }

    return {
      success: true,
      coinsWon: actualCoins,
      coinsCapped: actualCoins < requestedCoins,
      sparksWon: sparksAwarded,
      isNewHighScore,
      highScores: h.arcadeHighScores[gameId] || []
    };
  }

  getHeroGameProgress(heroId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    return normalizeHeroProgress(this.state.gameProgress?.[hid]);
  }

  isHeroAutoAdaptive(heroId = null) {
    return this.getHeroGameProgress(heroId).autoAdaptive !== false;
  }

  _clearHeroAdaptiveTiers(heroId, now = Date.now()) {
    if (!heroId) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const ts = _normalizeTimestamp(now) || Date.now();
    const current = normalizeHeroProgress(this.state.gameProgress[heroId]);
    current.tiers = { math: null, reading: null, general: null };
    current.tierStamps = { math: 0, reading: 0, general: 0 };
    current.tiersResetAt = Math.max(current.tiersResetAt || 0, ts);
    this.state.gameProgress[heroId] = current;
    return current;
  }

  _syncHeroTierFieldsToSelected(hero) {
    if (!hero || !this.state.selectedHero || this.state.selectedHero.id !== hero.id) return;
    if (this.state.selectedHero === hero) return;
    this.state.selectedHero.gameDifficulty = hero.gameDifficulty;
    this.state.selectedHero.readingLevel = sanitizeReadingLevel(hero.readingLevel);
    if (hero.storyProfile) {
      this.state.selectedHero.storyProfile = { ...normalizeStoryProfile(hero.storyProfile) };
    }
    if (hero.pictureBookLibrary) {
      this.state.selectedHero.pictureBookLibrary = {
        ...hero.pictureBookLibrary,
        savedSlugs: [...(hero.pictureBookLibrary.savedSlugs || [])],
        recentlyOpened: (hero.pictureBookLibrary.recentlyOpened || []).map((item) => ({ ...item }))
      };
    }
  }

  _applyHeroTierUpdate(hero, { gameDifficulty, readingLevel } = {}, { forceClearAdaptiveTiers = false, forceSyncPictureBook = false, now = Date.now() } = {}) {
    if (!hero) return false;
    const prevResolved = resolveHeroPersonalization(hero, this.state.parentSettings);
    const prevDifficulty = _normalizeAdaptiveTier(hero.gameDifficulty) || prevResolved.gameDifficulty || 'medium';
    const prevReadingLevel = sanitizeReadingLevel(hero.readingLevel, difficultyToReadingLevel(prevDifficulty));
    const hasDiffUpdate = gameDifficulty !== undefined && _VALID_ADAPTIVE_TIERS.includes(gameDifficulty);
    const hasReadingUpdate = readingLevel !== undefined;
    if (!hasDiffUpdate && !hasReadingUpdate) return false;

    const nextDiffCandidate = hasDiffUpdate ? gameDifficulty : prevDifficulty;
    const nextReadingCandidate = hasReadingUpdate ? sanitizeReadingLevel(readingLevel) : prevReadingLevel;
    const diffChanged = hasDiffUpdate && nextDiffCandidate !== prevDifficulty;
    const readingChanged = hasReadingUpdate && nextReadingCandidate !== prevReadingLevel;

    let syncedDiff = nextDiffCandidate;
    let syncedReading = nextReadingCandidate;
    if (hasDiffUpdate && !hasReadingUpdate) {
      syncedReading = difficultyToReadingLevel(syncedDiff);
    } else if (hasReadingUpdate && !hasDiffUpdate) {
      syncedDiff = readingLevelToDifficulty(syncedReading);
    }

    hero.gameDifficulty = syncedDiff;
    hero.readingLevel = syncedReading;

    const targetAgeBand = readingLevelToAgeBand(syncedReading);
    const currentProfile = normalizeStoryProfile(hero.storyProfile);
    if (!hero.storyAgeBandOverride) {
      hero.storyProfile = normalizeStoryProfile({ ...currentProfile, ageBand: targetAgeBand });
    }

    const nextBookLevel = readingLevelToBookLevel(syncedReading);
    if (forceSyncPictureBook || diffChanged || readingChanged || !hero.pictureBookLibrary) {
      hero.pictureBookLibrary = normalizePictureBookLibrary(
        { ...(hero.pictureBookLibrary || {}), preferredLevel: String(nextBookLevel), readAlongOnly: nextBookLevel === 1 },
        hero
      );
    }

    this._syncHeroTierFieldsToSelected(hero);

    if (forceClearAdaptiveTiers || diffChanged || readingChanged) {
      this._clearHeroAdaptiveTiers(hero.id, now);
    }
    return true;
  }

  getEffectiveDifficulty(heroId = null, domain = 'general') {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const hero = (this.state.heroes || []).find((h) => h.id === hid)
      || (this.state.selectedHero?.id === hid ? this.state.selectedHero : null)
      || this.state.selectedHero
      || {};
    const resolved = resolveHeroPersonalization(hero, this.state.parentSettings);
    const staticDiff = _normalizeAdaptiveTier(resolved?.gameDifficulty) || 'medium';
    if (!this.isHeroAutoAdaptive(hid)) return staticDiff;
    const domainKey = _normalizeAdaptiveDomain(domain);
    const progress = this.getHeroGameProgress(hid);
    const adaptiveTier = _normalizeAdaptiveTier(progress.tiers?.[domainKey]);
    if (!adaptiveTier) return staticDiff;
    return _TIER_RANK[adaptiveTier] >= _TIER_RANK[staticDiff] ? adaptiveTier : staticDiff;
  }

  recordDomainTierShift(heroId = null, domain = 'general', tier = null, now = Date.now()) {
    const validTier = _normalizeAdaptiveTier(tier);
    if (!validTier) return null;
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    if (!this.isHeroAutoAdaptive(hid)) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const domainKey = _normalizeAdaptiveDomain(domain);
    const ts = _normalizeTimestamp(now) || Date.now();
    const current = normalizeHeroProgress(this.state.gameProgress[hid]);
    current.tiers[domainKey] = validTier;
    current.tierStamps[domainKey] = ts;
    this.state.gameProgress[hid] = current;
    this.saveState(false);
    return validTier;
  }

  resetHeroAdaptiveTiers(heroId, { now = Date.now() } = {}) {
    if (!heroId) return null;
    const updated = this._clearHeroAdaptiveTiers(heroId, now);
    const hero = (this.state.heroes || []).find((h) => h.id === heroId);
    if (hero) {
      this.logAction(
        `Parent reset adaptive learning tiers for ${hero.name}`,
        'Adaptive Tiers Reset'
      );
    }
    Sound.click();
    this.saveState();
    return updated;
  }

  setHeroAutoAdaptive(heroId, enabled, now = Date.now()) {
    if (!heroId) return;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const ts = _normalizeTimestamp(now) || Date.now();
    const current = normalizeHeroProgress(this.state.gameProgress[heroId]);
    current.autoAdaptive = Boolean(enabled);
    current.autoAdaptiveUpdatedAt = ts;
    this.state.gameProgress[heroId] = current;
    const hero = (this.state.heroes || []).find((h) => h.id === heroId);
    if (hero) {
      this.logAction(
        `Parent turned ${current.autoAdaptive ? 'on' : 'off'} Auto-Adaptive learning for ${hero.name}`,
        `Auto-Adaptive: ${current.autoAdaptive ? 'ON' : 'OFF'}`
      );
    }
    Sound.click();
    this.saveState();
  }

  recordSkillAttempt({ skillKey, firstTryCorrect, missedCount = 0, heroId = null, now = Date.now() } = {}) {
    if (!skillKey) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordSkillAttempt(this.state.gameProgress[hid], {
      skillKey,
      firstTryCorrect: Boolean(firstTryCorrect),
      missedCount,
      now
    });
    this.state.gameProgress[hid] = updated;
    this.saveState(false);
    return updated.skills[skillKey];
  }

  recordPracticeExposure({ skillKeys = [], kind = 'lab', itemId = '', heroId = null, now = Date.now() } = {}) {
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordPracticeExposure(this.state.gameProgress[hid], {
      skillKeys,
      kind,
      itemId,
      now
    });
    this.state.gameProgress[hid] = updated;
    this.saveState(false);
    return updated;
  }

  recordAdventureGameMastery(gameId, score = 3, maxScore = 3, heroId = null) {
    if (!gameId) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordGameCompletion(this.state.gameProgress[hid], {
      gameId,
      score,
      maxScore
    });
    this.state.gameProgress[hid] = updated;

    // Persist per-hero gameMasteryMap and keep active-hero mirror in sync for trophy/badge ladders
    const heroGame = updated?.games?.[gameId];
    if (!heroGame) {
      this.saveState(false);
      return null;
    }
    const targetHeroes = [];
    if (this.state.selectedHero && this.state.selectedHero.id === hid) {
      targetHeroes.push(this.state.selectedHero);
    }
    const listHero = (this.state.heroes || []).find((h) => h && h.id === hid);
    if (listHero && !targetHeroes.includes(listHero)) {
      targetHeroes.push(listHero);
    }
    for (const targetHero of targetHeroes) {
      this._ensureHeroJourneyFields(targetHero);
      const prevMastery = targetHero.gameMasteryMap[gameId] || { stars: 0, completedCount: 0, highScore: 0 };
      targetHero.gameMasteryMap[gameId] = {
        stars: Math.max(prevMastery.stars || 0, heroGame.stars || 0),
        completedCount: (prevMastery.completedCount || 0) + 1,
        highScore: Math.max(prevMastery.highScore || 0, heroGame.highScore || 0),
        lastScore: heroGame.lastScore,
        lastMaxScore: heroGame.lastMaxScore,
        lastPlayed: heroGame.lastPlayed
      };
    }
    if (this.state.selectedHero && this.state.selectedHero.id === hid) {
      this.syncActiveHeroMirrorsToState();
    } else if (targetHeroes.length === 0) {
      if (!this.state.gameMasteryMap) {
        this.state.gameMasteryMap = {};
      }
      const prevLegacy = this.state.gameMasteryMap[gameId] || { stars: 0, completedCount: 0, highScore: 0 };
      this.state.gameMasteryMap[gameId] = {
        stars: Math.max(prevLegacy.stars || 0, heroGame.stars || 0),
        completedCount: (prevLegacy.completedCount || 0) + 1,
        highScore: Math.max(prevLegacy.highScore || 0, heroGame.highScore || 0),
        lastScore: heroGame.lastScore,
        lastMaxScore: heroGame.lastMaxScore,
        lastPlayed: heroGame.lastPlayed
      };
    }
    this.saveState(false);
    return heroGame;
  }

  getRecommendedQuestForHero(heroId = null, now = Date.now()) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const hero = (this.state.selectedHero?.id === hid ? this.state.selectedHero : null) ||
      (this.state.heroes || []).find((h) => h.id === hid) ||
      this.state.selectedHero || {};
    const diff = _normalizeAdaptiveTier(resolveHeroPersonalization(hero, this.state.parentSettings)?.gameDifficulty) || 'medium';
    const progress = this.getHeroGameProgress(hid);
    const anyHeroHasGame = Object.values(this.state.gameProgress || {}).some(
      (p) => p && p.games && Object.keys(p.games).length > 0
    );
    const legacyMastery = (hero && hero.gameMasteryMap && typeof hero.gameMasteryMap === 'object')
      ? hero.gameMasteryMap
      : (hid === this.state.heroes?.[0]?.id ? (this.state.gameMasteryMap || {}) : {});
    return getRecommendedNextQuest(_getAdventureGames(), diff, progress, legacyMastery, {
      now,
      anyHeroHasGame,
      resolveDifficulty: (game) => this.getEffectiveDifficulty(hid, _normalizeAdaptiveDomain(game))
    });
  }

  getStandardsBreakdownForHero(heroId = null, now = Date.now()) {
    const progress = this.getHeroGameProgress(heroId);
    return getAllStandardsMastery(progress, { now });
  }

  getGameMastery(gameId, heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const perHero = targetId ? this.state.gameProgress?.[targetId]?.games?.[gameId] : null;
    if (perHero) {
      return {
        stars: 0,
        completedCount: 0,
        highScore: 0,
        ...perHero
      };
    }
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
      (this.state.heroes || []).find((h) => h && h.id === targetId) ||
      this.getSelectedHero();
    const hadHeroMasteryMap = Boolean(hero && hero.gameMasteryMap && typeof hero.gameMasteryMap === 'object');
    this._ensureHeroJourneyFields(hero);
    const masteryMap = hero?.gameMasteryMap || {};
    if (masteryMap[gameId]) {
      return {
        stars: 0,
        completedCount: 0,
        highScore: 0,
        ...masteryMap[gameId]
      };
    }
    // Legacy fallback when hero record has not been migrated yet (only for primary hero, never leaking across siblings)
    if (!hadHeroMasteryMap && this.state.gameMasteryMap?.[gameId]) {
      const ownedByAnotherHero = Boolean(
        targetId && (
          (this.state.gameProgress &&
            Object.entries(this.state.gameProgress).some(([k, p]) => k !== targetId && p?.games?.[gameId])) ||
          (this.state.heroes || []).some((h) => h && h.id !== targetId && h.gameMasteryMap?.[gameId])
        )
      );
      const isPrimaryOrSingle = !this.state.heroes?.length || this.state.heroes[0]?.id === targetId;
      if (!ownedByAnotherHero && isPrimaryOrSingle) {
        return {
          stars: 0,
          completedCount: 0,
          highScore: 0,
          ...this.state.gameMasteryMap[gameId]
        };
      }
    }
    return {
      stars: 0,
      completedCount: 0,
      highScore: 0,
      ...(masteryMap[gameId] || {})
    };
  }

  setGameDifficulty(difficulty) {
    if (!_VALID_ADAPTIVE_TIERS.includes(difficulty)) return;
    const targetHero = (this.state.heroes || []).find((h) => h.id === this.state.selectedHero?.id)
      || this.state.selectedHero;
    if (targetHero) {
      this._applyHeroTierUpdate(targetHero, { gameDifficulty: difficulty }, { forceClearAdaptiveTiers: true, forceSyncPictureBook: true });
    }
    Sound.click();
    this.saveState();
  }

  completeAdventureGame(gameId, score = 3, maxScore = 3) {
    const game = _getAdventureGames().find(g => g.id === gameId);
    if (!game) return { stars: 1, coins: 25, xp: 30, sparks: 10 };

    const currentHero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const petId = activePet.id || 1;

    // Calculate stars earned (1 to 3) from actual accuracy
    const safeMax = Math.max(1, Math.trunc(Number(maxScore) || 1));
    const safeScore = Math.max(0, Math.min(safeMax, Math.trunc(Number(score) || 0)));
    let starsEarned = 1;
    if (safeScore / safeMax >= 0.9) {
      starsEarned = 3;
    } else if (safeScore / safeMax >= 0.6) {
      starsEarned = 2;
    }

    // Persist per-child stars & scores inside state.gameProgress[heroId]
    // and per-hero hero.gameMasteryMap (mirrored onto store.state.gameMasteryMap)
    this.recordAdventureGameMastery(gameId, safeScore, safeMax, currentHero?.id);

    // Calculate rewards
    const baseCoins = game.rewardCoins || 25;
    const bonusCoins = starsEarned === 3 ? 15 : starsEarned === 2 ? 10 : 5;
    const totalCoins = baseCoins + bonusCoins;
    const totalXP = (game.rewardXP || 30) + (starsEarned * 10);
    const sparksEarned = 10;

    // Auto-issue coins & XP
    currentHero.coins = (currentHero.coins || 0) + totalCoins;
    this.addXP(totalXP);

    // Grant Pet Training XP to companion
    this.addPetCareXp(petId, sparksEarned);

    // Boost Joy and Energy of active companion
    const pStats = this.ensurePetStats(petId);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 15);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 10);

    // Log to taskCompletionLogs for Parent Portal Pillar 2 (Cognitive & Motor Milestones)
    // sync. Coins/XP/sparks auto-issue above; Gold Points are queued below
    // for Parent Approval instead of being logged as already-approved.
    const nowIso = new Date().toISOString();
    const logId = generateId('adv_', 6);
    const approvalReqId = 'task_adventure_' + gameId + '_' + Date.now();
    const pendingPoints = starsEarned * 5;
    const completionLog = {
      id: logId,
      taskId: gameId,
      taskTitle: game.title,
      zone: 'Adventure Learning Games',
      subject: game.subject,
      realm: game.realm || game.title,
      starsEarned: starsEarned,
      score: score,
      maxScore: maxScore,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: totalCoins,
      pointsAwarded: pendingPoints,
      xpAwarded: totalXP,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: gameId,
      taskTitle: game.title,
      title: game.title,
      zone: 'Adventure Learning Games',
      pendingPoints,
      tokensAwarded: totalCoins,
      xpAwarded: totalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    recordJourneyCompletion(this, {
      heroId: currentHero.id,
      kind: 'learning',
      taskId: gameId,
      title: game.title,
      zone: 'Adventure Learning Games',
      boostExpedition: true
    });

    this.logAction(
      `${currentHero.name} mastered ${game.realm || game.title} (${starsEarned}⭐)`,
      `+${totalCoins} Tokens 🪙 auto-issued, +${totalXP} XP, +${sparksEarned * 2} Training XP ⚡ for ${activePet.name} (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 100,
      spread: 90,
      origin: { y: 0.5 },
      colors: ['#f1c40f', '#2ecc71', '#3498db', '#e67e22', '#9b59b6']
    });

    this.saveState();

    return {
      stars: starsEarned,
      coins: totalCoins,
      xp: totalXP,
      sparks: sparksEarned
    };
  }

  completeMovementRoutine(routineId, durationMinutes = 2, posesCompleted = 4, feverBursts = 1, heroId = null) {
    if (this._isHeroMismatch(heroId)) return null;
    const routine = getMovementRoutine(routineId);
    const currentHero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const petId = activePet.id || 1;

    const coinsEarned = routine.rewardCoins || 40;
    const xpEarned = routine.rewardXP || 60;
    const sparksEarned = (routine.rewardSparks || 10) + (feverBursts > 1 ? 5 : 0);
    const pendingPoints = 10;

    // 1. Rewards to Hero (tokens/XP/sparks auto-issue immediately; Gold
    // Points are queued below for Parent Approval -- previously neither
    // currentHero.points nor the Parent Portal ever saw these points at
    // all, even though the audit log below falsely claimed they were
    // already 'approved').
    currentHero.coins = (currentHero.coins || 0) + coinsEarned;
    this.addXP(xpEarned);
    this.addPetSparks(petId, sparksEarned);

    // 2. Active Pet Training XP & Vitality Boosts
    this.addPetCareXp(petId, sparksEarned);
    const pStats = this.ensurePetStats(petId);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 25);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 20);

    // 3. Movement Session History
    if (!this.state.movementSessionHistory) {
      this.state.movementSessionHistory = [];
    }
    const sessionRecord = {
      id: generateId('move_', 6),
      heroId: this.state.selectedHero?.id || null,
      routineId: routine.id,
      title: routine.title,
      category: routine.category,
      badge: routine.badge,
      durationMinutes: durationMinutes,
      posesCompleted: posesCompleted,
      feverBursts: feverBursts,
      pediatricMarker: routine.pediatricMarker,
      timestamp: Date.now(),
      dateIso: new Date().toISOString(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    this.state.movementSessionHistory.unshift(sessionRecord);
    if (this.state.movementSessionHistory.length > 100) {
      this.state.movementSessionHistory.pop();
    }

    // 4. Audit Log for Parent Portal Pillar 2 (Cognitive & Motor Milestones) & Pillar 4
    const logId = 'move_log_' + Date.now();
    const approvalReqId = 'task_movement_' + routine.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    const completionLog = {
      id: logId,
      taskId: routine.id,
      taskTitle: routine.title,
      zone: 'Gross Motor & Dance Party',
      category: 'gross_motor',
      pediatricMarker: routine.pediatricMarker,
      durationMinutes: durationMinutes,
      posesCompleted: posesCompleted,
      feverBursts: feverBursts,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coinsEarned,
      pointsAwarded: pendingPoints,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: routine.id,
      taskTitle: routine.title,
      title: routine.title,
      zone: 'Gross Motor & Dance Party',
      pendingPoints,
      tokensAwarded: coinsEarned,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.applyChoreTurboBoost(15, 'Movement Routine: ' + routine.title);
    this.logAction(
      `${currentHero.name} rocked ${routine.title}! 🕺💃`,
      `+${coinsEarned} Tokens 🪙 auto-issued, +${xpEarned} XP, +${sparksEarned} Sparks ⚡ for ${activePet.name} (${durationMinutes} mins active). (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 120,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#f39c12', '#e74c3c', '#9b59b6', '#2ecc71', '#00bcd4']
    });

    this.saveState();

    return {
      coins: coinsEarned,
      xp: xpEarned,
      sparks: sparksEarned,
      durationMinutes: durationMinutes,
      routine: routine
    };
  }

  getMovementStats(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || null;
    const primaryHeroId = this.state.heroes?.[0]?.id || null;
    const allHistory = Array.isArray(this.state.movementSessionHistory) ? this.state.movementSessionHistory : [];
    const history = targetHeroId
      ? allHistory.filter((s) => {
          if (!s) return false;
          if (s.heroId) return s.heroId === targetHeroId;
          // Legacy records without heroId attribute only to heroes[0]
          return Boolean(primaryHeroId && targetHeroId === primaryHeroId);
        })
      : allHistory;
    const totalMinutes = history.reduce((acc, s) => acc + (s.durationMinutes || 0), 0);
    const morningCount = history.filter(s => s.routineId === 'morning_wake_up').length;
    const afternoonCount = history.filter(s => s.routineId === 'afternoon_wiggle').length;
    const bedtimeCount = history.filter(s => s.routineId === 'bedtime_wind_down').length;
    const freestyleCount = history.filter(s => s.routineId === 'freestyle_disco').length;
    const feverBurstsTotal = history.reduce((acc, s) => acc + (s.feverBursts || 0), 0);

    return {
      totalSessions: history.length,
      totalMinutes,
      morningCount,
      afternoonCount,
      bedtimeCount,
      freestyleCount,
      feverBurstsTotal,
      recentSessions: history.slice(0, 10)
    };
  }

  playAdventureGame(gameId, isWin, score = 3, maxScore = 3) {
    const game = _getAdventureGames().find(g => g.id === gameId);
    if (!game) return;

    const activePet = this.getActivePet();
    if (activePet.energy < game.energyCost) {
      this.showNotice({
        title: 'Pet Needs Energy!',
        message: 'Feed snacks or let your pet rest to restore energy before playing!',
        tone: 'warning',
        icon: 'battery_low',
        image: activePet.avatar || null
      });
      return;
    }

    const id = this.state.selectedHero.activePetId || 1;
    const petStats = this.ensurePetStats(id);
    petStats.energy = Math.max(0, (petStats.energy || 50) - game.energyCost);

    if (isWin) {
      this.completeAdventureGame(gameId, score, maxScore);
    }
  }

  switchHero(heroId) {
    const previousHeroId = this.state.selectedHero?.id || this.state.selectedKidId || null;
    if (previousHeroId && this.state.bedtimeSanctuaryState && typeof this.state.bedtimeSanctuaryState === 'object') {
      if (!this._bedtimeSanctuaryByHero || typeof this._bedtimeSanctuaryByHero !== 'object') {
        this._bedtimeSanctuaryByHero = {};
      }
      this._bedtimeSanctuaryByHero[previousHeroId] = this._normalizeBedtimeSanctuarySession(
        this.state.bedtimeSanctuaryState
      );
    }
    // 1. Sync outgoing selectedHero state back into heroes array first
    this.syncSelectedHeroWithHeroes();

    const hero = this.state.heroes.find((h) => h.id === heroId);
    if (hero) {
      const didChangeHero = Boolean(previousHeroId && hero.id && previousHeroId !== hero.id);
      if (!hero.unlockedPetIds) {
        hero.unlockedPetIds = hero.activePetId ? [hero.activePetId] : [];
      }
      if (hero.hasChosenStarterPet === undefined) {
        hero.hasChosenStarterPet = hero.unlockedPetIds.length > 0;
      }
      if (!hero.habitatSlots) {
        hero.habitatSlots = Math.max(1, hero.unlockedPetIds.length);
      }

      this.state.selectedKidId = hero.id;
      this.state.selectedHero.id = hero.id;
      this.state.selectedHero.name = hero.name;
      this.state.selectedHero.title = hero.role;
      this.state.selectedHero.avatar = hero.avatar;
      this.state.selectedHero.level = hero.level || 1;
      this.state.selectedHero.points = hero.points || 0;
      this.state.selectedHero.coins = hero.coins || 0;
      this.state.selectedHero.tokens = hero.tokens !== undefined ? Number(hero.tokens) : (hero.coins || 0);
      this.state.selectedHero.xp = hero.xp || 0;
      this.state.selectedHero.xpNext = hero.xpNext || 100;
      this.state.selectedHero.sparks = hero.sparks || 0;
      this.state.selectedHero.evolutionSparks = hero.evolutionSparks || hero.sparks || 0;
      this.state.selectedHero.petSparkMap = hero.petSparkMap ? { ...hero.petSparkMap } : {};
      if (hero.hasChosenStarterPet === false) {
        this.state.selectedHero.activePetId = hero.activePetId ? String(hero.activePetId) : null;
        this.state.selectedHero.unlockedPetIds = Array.isArray(hero.unlockedPetIds) ? hero.unlockedPetIds.map(String) : [];
        this.state.selectedHero.hasChosenStarterPet = false;
      } else {
        const rawPetId = hero.activePetId || (hero.unlockedPetIds?.[0] || '1');
        this.state.selectedHero.activePetId = rawPetId ? String(rawPetId) : '1';
        this.state.selectedHero.unlockedPetIds = (hero.unlockedPetIds || ['1']).map(String);
        this.state.selectedHero.hasChosenStarterPet = hero.hasChosenStarterPet ?? (this.state.selectedHero.unlockedPetIds.length > 0);
      }
      this.state.selectedHero.hasCompletedOnboarding = Boolean(hero.hasCompletedOnboarding);
      this.state.selectedHero.onboardingStage =
        hero.onboardingStage === 'completed' || hero.onboardingStage === 'first_quest'
          ? hero.onboardingStage
          : (this.state?.household?.onboardingStage === 'completed' ? 'completed' : 'first_quest');
      this.state.selectedHero.onboardingProfileConfigured = Boolean(hero.onboardingProfileConfigured);
      this.state.selectedHero.onboardingTierConfigured = Boolean(hero.onboardingTierConfigured);
      this.state.selectedHero.habitatSlots = hero.habitatSlots || 1;
      this.state.selectedHero.streak = hero.streak || 1;
      this.state.selectedHero.stars = hero.stars ?? 0;
      this.state.selectedHero.practicedLetters = Array.isArray(hero.practicedLetters) ? [...hero.practicedLetters] : [];
      this.state.selectedHero.gameDifficulty = hero.gameDifficulty || 'medium';
      this.state.selectedHero.readingLevel = sanitizeReadingLevel(hero.readingLevel);
      this.state.selectedHero.interests = sanitizeInterests(hero.interests);
      this.state.selectedHero.focusHabits = sanitizeFocusHabits(hero.focusHabits);
      this.state.selectedHero.readingFont = Boolean(hero.readingFont);
      this.state.selectedHero.equippedProfileTheme = hero.equippedProfileTheme || 'theme_dragon_emerald';
      this.state.selectedHero.unlockedThemes = hero.unlockedThemes || ['theme_dragon_emerald'];
      // This kid's own pet training level/XP, hunger/hygiene/joy/energy, bond
      // levels, and sanctuary state -- never the other kid's, whose data was
      // just flushed out (above) into their own heroes[] record instead.
      if (hero.petLevelMap) {
        this.state.selectedHero.petLevelMap = { ...hero.petLevelMap };
      } else {
        delete this.state.selectedHero.petLevelMap;
      }
      if (hero.petXpMap) {
        this.state.selectedHero.petXpMap = { ...hero.petXpMap };
      } else {
        delete this.state.selectedHero.petXpMap;
      }
      if (hero.petStatsMap) {
        this.state.selectedHero.petStatsMap = Object.fromEntries(
          Object.entries(hero.petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
        );
      } else {
        delete this.state.selectedHero.petStatsMap;
      }
      if (hero.petSanctuary) {
        this.state.selectedHero.petSanctuary = { ...hero.petSanctuary };
      } else {
        delete this.state.selectedHero.petSanctuary;
      }
      this.state.selectedHero.storyMemory = normalizeStoryMemory(hero.storyMemory);
      this.state.selectedHero.storyProfile = normalizeStoryProfile(hero.storyProfile);
      this.state.selectedHero.storyAgeBandOverride = Boolean(hero.storyAgeBandOverride);
      this.state.selectedHero.bedtimeHistory = Array.isArray(hero.bedtimeHistory) ? [...hero.bedtimeHistory] : [];
      this.state.selectedHero.pictureBookLibrary = normalizePictureBookLibrary(hero.pictureBookLibrary, hero);
      this._ensureHeroHygieneFields(hero);
      this._ensureHeroJourneyFields(hero);
      this.state.selectedHero.dentalBadges = [...hero.dentalBadges];
      this.state.selectedHero.dentalBattleHistory = [...hero.dentalBattleHistory];
      this.state.selectedHero.cleanseAlbum = Object.fromEntries(
        Object.entries(hero.cleanseAlbum || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      this.state.selectedHero.brushStreakData = { ...hero.brushStreakData };
      this.state.selectedHero.weeklyChallenges = Object.fromEntries(
        Object.entries(hero.weeklyChallenges || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      this.state.selectedHero.unlockedTrophyIds = [...hero.unlockedTrophyIds];
      this.state.selectedHero.featuredTrophyIds = [...hero.featuredTrophyIds];
      this.state.selectedHero.colosseumBossesDefeated = [...hero.colosseumBossesDefeated];
      this.state.selectedHero.lastBossId = hero.lastBossId ?? null;
      this.state.selectedHero.bossRotationQueue = [...(hero.bossRotationQueue || [])];
      this.state.selectedHero.lastBrushedMorning = hero.lastBrushedMorning ?? null;
      this.state.selectedHero.lastBrushedEvening = hero.lastBrushedEvening ?? null;
      this.state.selectedHero.brushStreak = Number(hero.brushStreak) || 0;
      this.state.selectedHero.dentalHabits = { ...(hero.dentalHabits || { morningBrushDate: null, bedtimeBrushDate: null }) };
      this.state.selectedHero.hazardRotationQueue = [...(hero.hazardRotationQueue || [])];
      this.state.selectedHero.lastHazardId = hero.lastHazardId ?? null;
      this.state.selectedHero.flawlessZonesBest = Number(hero.flawlessZonesBest) || 0;
      // Restore incoming hero's per-hero journey records
      this.state.selectedHero.worldMapProgress = this._normalizeHeroWorldMapProgress(hero.worldMapProgress);
      this.state.selectedHero.heroHQ = this._normalizeHeroHQRecord(hero.heroHQ, null, hero.featuredTrophyIds);
      this.state.selectedHero.activeExpeditions = cloneJourneyValue(hero.activeExpeditions || []);
      this.state.selectedHero.expeditionHistory = cloneJourneyValue((hero.expeditionHistory || []).slice(0, EXPEDITION_HISTORY_CAP));
      this.state.selectedHero.unlockedArtifacts = cloneJourneyValue(hero.unlockedArtifacts || []);
      this.state.selectedHero.gameMasteryMap = cloneJourneyValue(hero.gameMasteryMap || {});

      this.state.selectedHero.inventory = Array.isArray(hero.inventory) ? [...hero.inventory] : [];
      this.state.selectedHero.consumables = Array.isArray(hero.consumables) ? [...hero.consumables] : { ...(hero.consumables || {}) };
      this.state.selectedHero.equippedGear = Array.isArray(hero.equippedGear)
        ? [...hero.equippedGear]
        : { ...(hero.equippedGear || {}) };
      this.state.selectedHero.equippedWeapon = hero.equippedWeapon !== undefined ? hero.equippedWeapon : null;
      this.state.selectedHero.equippedPetGear = hero.equippedPetGear !== undefined ? hero.equippedPetGear : null;
      this.state.inventory = [...this.state.selectedHero.inventory];
      this.state.equippedPetGear = this.state.selectedHero.equippedPetGear;

      // Restore hero-specific AI Spark Quests, Sanctuary Expedition, Bedtime Session & Journey/Hygiene Mirrors
      this.state.aiQuests = this.getAiQuests(hero.id);
      this._syncSanctuaryExpeditionForHero(this.state.selectedHero);
      this.state.bedtimeSanctuaryState = this.getBedtimeSanctuaryState(hero.id);
      this._persistBedtimeSessions();
      this.syncActiveHeroMirrorsToState();

      if (didChangeHero) {
        this.state.activeBedtimeStory = null;
        for (const listener of this.heroSwitchListeners) {
          try {
            listener({
              previousHeroId,
              prevHeroId: previousHeroId,
              nextHeroId: hero.id,
              hero,
              reason: 'hero_switch'
            });
          } catch (e) {
            console.error('Hero switch listener error', e);
          }
        }
        this.state.liveRex = {
          ...defaultState.liveRex,
          voiceMode: this.state.liveRex?.voiceMode || defaultState.liveRex.voiceMode,
          voiceName: this.state.liveRex?.voiceName || defaultState.liveRex.voiceName,
          autoListenInQuests: this.state.liveRex?.autoListenInQuests ?? defaultState.liveRex.autoListenInQuests
        };
      }

      Sound.fanfare();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('hero-switched', { detail: { heroId: hero.id } }));
      }
      this.saveState();
    }
  }

  // Add a new Kid Profile
  addHero({
    name,
    role = 'Adventurer',
    avatar,
    gameDifficulty = 'medium',
    readingLevel = undefined,
    interests = [],
    focusHabits = [],
    level = 1,
    coins = 0,
    points = 0,
    hasCompletedOnboarding = false,
    onboardingStage = 'first_quest',
    switchToHero = true
  }) {
    if (!name || !name.trim()) return;
    const resolvedDiff = ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : 'medium';
    const mappedReading = difficultyToReadingLevel(resolvedDiff);
    const resolvedReading = readingLevel !== undefined
      ? sanitizeReadingLevel(readingLevel, mappedReading)
      : mappedReading;
    const resolvedAgeBand = readingLevelToAgeBand(resolvedReading);
    const newHero = {
      id: 'hero_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      name: name.trim(),
      role: role.trim() || 'Adventurer',
      avatar: avatar || KID_AVATARS[0].url,
      level: Number(level) || 1,
      points: Number(points) || 0,
      coins: Number(coins) || 0,
      tokens: Number(coins) || 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      activePetId: null,
      unlockedPetIds: [],
      hasChosenStarterPet: false,
      hasCompletedOnboarding: hasCompletedOnboarding === true,
      onboardingStage: onboardingStage === 'completed' ? 'completed' : 'first_quest',
      onboardingProfileConfigured: true,
      onboardingTierConfigured: true,
      habitatSlots: 1,
      streak: 1,
      stars: 0,
      practicedLetters: [],
      completionRate: 100,
      gameDifficulty: resolvedDiff,
      readingLevel: resolvedReading,
      storyProfile: normalizeStoryProfile({ ageBand: resolvedAgeBand }),
      interests: sanitizeInterests(interests),
      focusHabits: sanitizeFocusHabits(focusHabits),
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      equippedGear: {},
      equippedWeapon: null,
      equippedPetGear: null,
      inventory: [],
      consumables: [],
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
    this._ensureHeroJourneyFields(newHero, null);
    if (this.state.deletedHeroIds) {
      this.state.deletedHeroIds = this.state.deletedHeroIds.filter((id) => id !== newHero.id);
    }
    this.state.heroes.push(newHero);
    if (switchToHero) {
      this.switchHero(newHero.id);
    } else {
      Sound.fanfare();
      this.saveState();
    }
    return newHero;
  }

  // Edit an existing Kid Profile
  editHero(heroId, updatedData) {
    const hero = this.state.heroes.find((h) => h.id === heroId);
    if (!hero) return;
    if (updatedData.name !== undefined) hero.name = updatedData.name.trim() || hero.name;
    if (updatedData.role !== undefined) hero.role = updatedData.role.trim() || hero.role;
    if (updatedData.avatar !== undefined) hero.avatar = updatedData.avatar;
    if (updatedData.avatarDesign && typeof updatedData.avatarDesign === 'object') {
      const d = updatedData.avatarDesign;
      hero.avatarDesign = { style: String(d.style || '').slice(0, 20), seed: String(d.seed || '').slice(0, 40), background: String(d.background || '').slice(0, 6) };
    }
    this._applyHeroTierUpdate(hero, {
      gameDifficulty: updatedData.gameDifficulty,
      readingLevel: updatedData.readingLevel
    });
    if (updatedData.interests !== undefined) hero.interests = sanitizeInterests(updatedData.interests);
    if (updatedData.focusHabits !== undefined) hero.focusHabits = sanitizeFocusHabits(updatedData.focusHabits);
    if (updatedData.level !== undefined) hero.level = Math.max(1, Number(updatedData.level));
    if (updatedData.coins !== undefined) {
      hero.coins = Math.max(0, Number(updatedData.coins));
      hero.tokens = hero.coins;
    }
    if (updatedData.points !== undefined) hero.points = Math.max(0, Number(updatedData.points));
    if (updatedData.activePetId !== undefined) {
      hero.activePetId = String(updatedData.activePetId);
      if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
      if (!hero.unlockedPetIds.map(String).includes(hero.activePetId)) {
        hero.unlockedPetIds.push(hero.activePetId);
      }
    }
    if (updatedData.unlockedPetIds !== undefined && Array.isArray(updatedData.unlockedPetIds)) {
      hero.unlockedPetIds = Array.from(new Set(updatedData.unlockedPetIds.map(String)));
    }
    if (updatedData.hasChosenStarterPet !== undefined) hero.hasChosenStarterPet = Boolean(updatedData.hasChosenStarterPet);
    if (updatedData.hasCompletedOnboarding !== undefined) hero.hasCompletedOnboarding = Boolean(updatedData.hasCompletedOnboarding);
    if (updatedData.onboardingStage === 'completed' || updatedData.onboardingStage === 'first_quest') {
      hero.onboardingStage = updatedData.onboardingStage;
    }
    if (updatedData.habitatSlots !== undefined) hero.habitatSlots = Math.max(1, Number(updatedData.habitatSlots));

    // If currently active hero was edited, synchronize selectedHero
    if (this.state.selectedHero.id === heroId) {
      this.state.selectedHero.name = hero.name;
      this.state.selectedHero.title = hero.role;
      this.state.selectedHero.avatar = hero.avatar;
      if (hero.avatarDesign) this.state.selectedHero.avatarDesign = { ...hero.avatarDesign };
      this.state.selectedHero.gameDifficulty = hero.gameDifficulty;
      this.state.selectedHero.readingLevel = sanitizeReadingLevel(hero.readingLevel);
      if (hero.storyProfile) this.state.selectedHero.storyProfile = { ...normalizeStoryProfile(hero.storyProfile) };
      if (hero.pictureBookLibrary) {
        this.state.selectedHero.pictureBookLibrary = {
          ...hero.pictureBookLibrary,
          savedSlugs: [...(hero.pictureBookLibrary.savedSlugs || [])],
          recentlyOpened: (hero.pictureBookLibrary.recentlyOpened || []).map((item) => ({ ...item }))
        };
      }
      this.state.selectedHero.interests = sanitizeInterests(hero.interests);
      this.state.selectedHero.focusHabits = sanitizeFocusHabits(hero.focusHabits);
      this.state.selectedHero.level = hero.level;
      this.state.selectedHero.coins = hero.coins;
      this.state.selectedHero.tokens = hero.coins;
      this.state.selectedHero.points = hero.points;
      if (hero.activePetId) this.state.selectedHero.activePetId = hero.activePetId;
      if (hero.unlockedPetIds) this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
      if (hero.hasChosenStarterPet !== undefined) this.state.selectedHero.hasChosenStarterPet = hero.hasChosenStarterPet;
      if (hero.hasCompletedOnboarding !== undefined) this.state.selectedHero.hasCompletedOnboarding = hero.hasCompletedOnboarding;
      if (hero.onboardingStage === 'completed' || hero.onboardingStage === 'first_quest') {
        this.state.selectedHero.onboardingStage = hero.onboardingStage;
      }
      if (hero.habitatSlots !== undefined) this.state.selectedHero.habitatSlots = hero.habitatSlots;
    }

    this.saveState();
    Sound.fanfare();
  }

  // Skip first-visit onboarding while keeping hasChosenStarterPet=false so Sanctuary still prompts
  skipOnboarding({ name, avatar, gameDifficulty, readingLevel, focusHabits, interests } = {}) {
    const hero = this.state.heroes.find((h) => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero) return;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (trimmedName) {
      hero.name = trimmedName;
      this.state.selectedHero.name = trimmedName;
    }
    if (avatar) {
      hero.avatar = avatar;
      this.state.selectedHero.avatar = avatar;
    }
    if (interests !== undefined) {
      const cleanInterests = sanitizeInterests(interests);
      hero.interests = cleanInterests;
      this.state.selectedHero.interests = [...cleanInterests];
    }
    if (focusHabits !== undefined) {
      const cleanHabits = sanitizeFocusHabits(focusHabits);
      hero.focusHabits = cleanHabits;
      this.state.selectedHero.focusHabits = [...cleanHabits];
      this._seedFocusHabitStarterQuests(cleanHabits);
    }
    const validDiff = gameDifficulty && ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : null;
    const validReading = typeof readingLevel === 'string' && ['pre_reader', 'early', 'independent'].includes(readingLevel.trim().toLowerCase())
      ? sanitizeReadingLevel(readingLevel)
      : null;
    if (validDiff || validReading) {
      const nextReading = validReading || difficultyToReadingLevel(validDiff);
      const nextDiff = validDiff || readingLevelToDifficulty(nextReading);
      const nextAgeBand = readingLevelToAgeBand(nextReading);
      const nextBookLevel = readingLevelToBookLevel(nextReading);
      hero.gameDifficulty = nextDiff;
      hero.readingLevel = nextReading;
      hero.storyProfile = normalizeStoryProfile({ ...normalizeStoryProfile(hero.storyProfile), ageBand: nextAgeBand });
      hero.storyAgeBandOverride = false;
      const nextLib = normalizePictureBookLibrary(
        { ...(hero.pictureBookLibrary || {}), preferredLevel: String(nextBookLevel), readAlongOnly: nextBookLevel === 1 },
        hero
      );
      hero.pictureBookLibrary = nextLib;
      this.state.selectedHero.gameDifficulty = nextDiff;
      this.state.selectedHero.readingLevel = nextReading;
      this.state.selectedHero.storyProfile = { ...hero.storyProfile };
      this.state.selectedHero.storyAgeBandOverride = false;
      this.state.selectedHero.pictureBookLibrary = {
        ...nextLib,
        savedSlugs: [...nextLib.savedSlugs],
        recentlyOpened: nextLib.recentlyOpened.map((item) => ({ ...item }))
      };
    }
    hero.hasCompletedOnboarding = true;
    hero.onboardingStage = 'completed';
    this.state.selectedHero.hasCompletedOnboarding = true;
    this.state.selectedHero.onboardingStage = 'completed';
    if (!this.state.household || typeof this.state.household !== 'object') {
      this.state.household = { ...defaultState.household };
    }
    this.state.household.onboardingStage = 'completed';
    this.saveState();
    this.flushPendingLocalSave();
  }

  // Delete a Kid Profile
  deleteHero(heroId) {
    if (!this.state.deletedHeroIds) this.state.deletedHeroIds = [];
    if (!this.state.deletedHeroIds.includes(heroId)) {
      this.state.deletedHeroIds.push(heroId);
    }
    if (this.state.pendingApprovals) {
      this.state.pendingApprovals = this.state.pendingApprovals.filter((p) => p.kidId !== heroId);
    }
    const stripDeletedHeroFromTasks = (list, domain) => {
      if (!Array.isArray(list)) return;
      let modified = false;
      for (const task of list) {
        if (!task || !Array.isArray(task.heroIds) || !task.heroIds.includes(heroId)) continue;
        const remaining = task.heroIds.filter((id) => id !== heroId);
        if (remaining.length === 0) delete task.heroIds;
        else task.heroIds = remaining;
        modified = true;
      }
      if (modified) this.markDomainDirty(domain);
    };
    stripDeletedHeroFromTasks(this.state.habitIslands, 'habits');
    stripDeletedHeroFromTasks(this.state.taskForest, 'tasks');
    this.state.heroes = this.state.heroes.filter((h) => h.id !== heroId);
    if (this.state.heroes.length === 0) {
      // Ensure there's always at least 1 hero
      const freshHero = {
        id: 'hero_' + Date.now(),
        name: 'Little Hero',
        role: 'Brave Adventurer',
        avatar: KID_AVATARS[0].url,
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
        habitatSlots: 1,
        streak: 1,
        completionRate: 100,
        gameDifficulty: 'medium',
        equippedProfileTheme: 'theme_dragon_emerald',
        unlockedThemes: ['theme_dragon_emerald'],
        equippedGear: {},
        inventory: [],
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
      this.state.heroes.push(freshHero);
      this.switchHero(freshHero.id);
    } else if (this.state.selectedHero.id === heroId) {
      // Switch active hero to the first remaining kid
      this.switchHero(this.state.heroes[0].id);
    } else {
      this.saveState();
    }
    Sound.hit();
  }

  // Create a brand new household while preserving existing local heroes and signed-in parent identity
  async createNewHousehold(familyName = 'The Hero Family') {
    const resolvedName = (typeof familyName === 'string' ? familyName.trim() : '') || 'The Hero Family';
    const activeParentUser = this.state.household?.parentUser || null;
    this.state.pendingApprovals = [];
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'ready';

    return this._provisionHousehold({
      familyName: resolvedName,
      parentUser: activeParentUser,
      allowFallbackOwnerRecord: false,
      playFanfare: true,
      lastSyncLabel: 'Created Just Now'
    });
  }

  // Remove test kids and reset to clean state
  removeTestKids() {
    const cleanHero = {
      id: 'hero_' + Date.now(),
      name: 'Little Hero',
      role: 'Brave Adventurer',
      avatar: KID_AVATARS[0].url,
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
      onboardingStage: 'first_quest',
      habitatSlots: 1,
      streak: 1,
      completionRate: 100,
      gameDifficulty: 'medium',
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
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
    this.state.heroes = [cleanHero];
    this.state.pendingApprovals = [];
    this.state.taskLedgerLogs = [];
    this.switchHero(cleanHero.id);
    Sound.fanfare();
  }

  logAction(action, payout) {
    this.state.taskLedgerLogs.unshift({
      id: Date.now(),
      kid: this.state.selectedHero.name,
      action: action,
      payout: payout,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'Recorded'
    });
    if (this.state.taskLedgerLogs.length > 50) this.state.taskLedgerLogs.pop();
  }

  // Ask the UI to play a LottieFiles-style reward animation ('confetti' | 'trophy' | 'coins').
  // Decoupled through a window event so the store stays free of DOM/animation code;
  // src/services/rewardAnimationService.js listens for it.
  celebrate(kind = 'confetti') {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('lh:celebrate', { detail: { kind } }));
    } catch (err) {
      ignoreExpectedError('CustomEvent lh:celebrate dispatch skipped in non-browser environment', err);
    }
  }

  // Ask the app to push a parent alert through the family Pi's ntfy server
  // (server/ntfyService.js). Same window-event decoupling as celebrate();
  // src/services/parentNotifyService.js does the network call.
  notifyParents(kind, data = {}) {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('lh:parent-notify', { detail: { kind, kidName: data.kidName || '', title: data.title || '' } }));
    } catch (err) {
      ignoreExpectedError('CustomEvent lh:parent-notify dispatch skipped in non-browser environment', err);
    }
  }

  showNotice(options = {}) {
    const opts = typeof options === 'string' ? { message: options } : (options || {});
    const allowedTones = new Set(['info', 'warning', 'error', 'success']);
    const tone = allowedTones.has(opts.tone) ? opts.tone : 'info';
    this.state.feedbackNotice = {
      title: opts.title || 'Notice',
      message: opts.message || '',
      tone,
      icon: opts.icon || null,
      image: opts.image || null,
      pill: opts.pill || null,
      buttonLabel: opts.buttonLabel || 'OK, Got It',
      actionLabel: typeof opts.actionLabel === 'string' && opts.actionLabel.trim() ? opts.actionLabel.trim() : null,
      onAction: typeof opts.onAction === 'function' ? opts.onAction : null,
      originView: this.state.activeView || 'dashboard'
    };
    this.notify();
  }

  closeNotice() {
    if (!this.state.feedbackNotice) return;
    this.state.feedbackNotice = null;
    this.notify();
  }

  showReward(title, message, coins = 0, xp = 0, image = null, icon = null) {
    if (this._suppressRewardModal) return;
    if (this.state.activeView === 'parent_portal' || this.state.activeView === 'parent_studio') {
      this.showNotice({
        title,
        message,
        tone: 'info',
        icon: icon || 'info',
        image
      });
      return;
    }
    this.state.rewardModal = { title, message, coins, xp, image, icon };
    this.notify();
  }

  closeReward() {
    this.state.rewardModal = null;
    closeInteractiveCelebration();
    this.notify();
  }

  openMysterySurprise(data) {
    this.state.mysterySurprise = {
      isOpen: true,
      type: data.type || 'chest', // 'egg' for pets, 'chest' for all other digital content
      title: data.title || 'Mystery Reward',
      image: data.image || null,
      icon: data.icon || (data.type === 'egg' ? 'egg' : 'inventory_2'),
      desc: data.desc || '',
      category: data.category || 'Digital Content',
      statBonusPercent: data.statBonusPercent || 0,
      statBonusType: data.statBonusType || '',
      coinsEarned: data.coinsEarned || 0,
      xpEarned: data.xpEarned || 0,
      onComplete: data.onComplete || null
    };
    this.notify();
  }

  closeMysterySurprise() {
    if (this.state.mysterySurprise?.onComplete) {
      try {
        this.state.mysterySurprise.onComplete();
      } catch (e) {
        console.error('Error in onComplete callback:', e);
      }
    }
    this.state.mysterySurprise = null;
    this.notify();
  }

  // ===========================================================================
  // FLOSS & MOUTHWASH REMINDERS (Parent Panel: per-kid, per-day toggles)
  // ===========================================================================

  getHygieneReminderRecord(kidId) {
    if (!this.state.hygieneReminders) this.state.hygieneReminders = {};
    if (!this.state.hygieneReminders[kidId]) {
      this.state.hygieneReminders[kidId] = { flossDate: null, flossAckDate: null, mouthwashDate: null, mouthwashAckDate: null };
    }
    return this.state.hygieneReminders[kidId];
  }

  // The day a parent turned a kid's reminder on (date string), or null. The parent's
  // choice lives in parentSettings.hygieneReminderDates (per-key stamped, so a kid's
  // device saving its acknowledgement can't switch it back). Older data kept it in
  // hygieneReminders[kidId].{type}Date, which is still read when there's no new entry.
  getHygieneReminderDate(kidId, type) {
    const byKid = this.state.parentSettings?.hygieneReminderDates?.[kidId];
    if (byKid && Object.prototype.hasOwnProperty.call(byKid, type)) return byKid[type] || null;
    return this.state.hygieneReminders?.[kidId]?.[`${type}Date`] || null;
  }

  // Turns a kid's floss/mouthwash reminder on (for today) or off.
  setHygieneReminder(kidId, type, enabled) {
    if (!kidId || (type !== 'floss' && type !== 'mouthwash')) return;
    const today = new Date().toDateString();
    const rec = this.getHygieneReminderRecord(kidId);
    rec[`${type}Date`] = enabled ? today : null;
    if (enabled) {
      rec[`${type}AckDate`] = null;
    }
    const all = { ...(this.state.parentSettings?.hygieneReminderDates || {}) };
    all[kidId] = { ...(all[kidId] || {}), [type]: enabled ? today : null };
    this.updateParentSettings({ hygieneReminderDates: all });
  }

  isHygieneReminderActive(kidId, type) {
    return this.getHygieneReminderDate(kidId, type) === new Date().toDateString();
  }

  // Which companion voice reads bedtime stories ('' / null = the kid's active pet).
  // Stored per hero in parentSettings.bedtimeNarratorPetIdByHero[heroId] (per-key stamped),
  // falling back to legacy household-wide parentSettings.bedtimeNarratorPetId and older
  // bedtimeSanctuaryState.bedtimeVoicePetId when no per-child entry exists.
  getBedtimeNarratorPetId(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || null;
    const ps = this.state.parentSettings || {};
    const byHero = ps.bedtimeNarratorPetIdByHero;
    if (
      targetHeroId &&
      byHero &&
      typeof byHero === 'object' &&
      Object.prototype.hasOwnProperty.call(byHero, targetHeroId)
    ) {
      return byHero[targetHeroId] || null;
    }
    if (Object.prototype.hasOwnProperty.call(ps, 'bedtimeNarratorPetId')) {
      return ps.bedtimeNarratorPetId || null;
    }
    const sanctuary = targetHeroId
      ? this.getBedtimeSanctuaryState(targetHeroId)
      : this.state.bedtimeSanctuaryState;
    return sanctuary?.bedtimeVoicePetId || null;
  }

  setBedtimeNarratorPetId(petId, heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || null;
    const normalized = petId ? String(petId) : null;
    if (targetHeroId) {
      const all = { ...(this.state.parentSettings?.bedtimeNarratorPetIdByHero || {}) };
      all[targetHeroId] = normalized;
      this.updateParentSettings({ bedtimeNarratorPetIdByHero: all });
      return;
    }
    this.updateParentSettings({ bedtimeNarratorPetId: normalized });
  }

  // Auto-Wake Rex in Easy Mode quests (parentSettings.rexAutoWake; older data: liveRex.autoListenInQuests).
  getRexAutoWake() {
    const v = this.state.parentSettings?.rexAutoWake;
    if (typeof v === 'boolean') return v;
    return this.state.liveRex?.autoListenInQuests !== false;
  }

  setRexAutoWake(enabled) {
    const on = Boolean(enabled);
    if (this.state.liveRex) this.state.liveRex = { ...this.state.liveRex, autoListenInQuests: on };
    this.updateParentSettings({ rexAutoWake: on });
  }

  hasAcknowledgedHygieneReminderToday(kidId, type) {
    const rec = this.state.hygieneReminders?.[kidId];
    if (!rec) return false;
    return rec[`${type}AckDate`] === new Date().toDateString();
  }

  // Checks if the toothbrush battle is considered an evening / nighttime battle:
  // After 5:00 PM (17:00), before 5:00 AM, or during bedtime routines.
  isNighttimeToothbrushBattle() {
    const hour = new Date().getHours();
    return hour >= 17 || hour < 5 || this.state.activeView === 'bedtime_story' || this.state.previousView === 'bedtime_story' || this.state.selectedBossId === 'sugar_boss';
  }

  // Directly acknowledge a hygiene reminder (floss or mouthwash) for a kid.
  acknowledgeHygieneReminder(kidId, type, options = {}) {
    if (!kidId || !type) return;
    const rec = this.getHygieneReminderRecord(kidId);
    rec[`${type}AckDate`] = new Date().toDateString();
    const skipNotify = Boolean(options && typeof options === 'object' ? options.skipNotify : options);
    this.saveState(false, skipNotify);
  }

  // True when the parent flagged this reminder for today AND the kid hasn't
  // already seen it yet today (so a battle retry doesn't re-nag them).
  shouldShowHygieneReminder(kidId, type) {
    return this.isHygieneReminderActive(kidId, type) && !this.hasAcknowledgedHygieneReminderToday(kidId, type);
  }

  toggleLiveRexModal(forceOpen) {
    if (!this.state.liveRex) {
      this.state.liveRex = { ...defaultState.liveRex };
    }
    this.state.liveRex.isOpen = typeof forceOpen === 'boolean' ? forceOpen : !this.state.liveRex.isOpen;
    this.notify();
  }

  setLiveRexState(partial, skipNotify = false) {
    if (!this.state.liveRex) {
      this.state.liveRex = { ...defaultState.liveRex };
    }
    this.state.liveRex = { ...this.state.liveRex, ...partial };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('live-rex-state-update', { detail: this.state.liveRex }));
    }
    if (!skipNotify) {
      this.notify();
    }
  }

  setLiveRexApiKey() {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('gemini_api_key');
    }
    if (this.state.liveRex) {
      delete this.state.liveRex.geminiApiKey;
    }
    this.saveState();
  }

  // Rex's voice persona is a household setting (parentSettings.rexVoice), read by
  // voiceService (Web Speech / previews) and geminiLiveService (Live voice name).
  setRexVoicePersona(voice) {
    const persona = getRexVoicePersona(voice);
    this.updateParentSettings({ rexVoice: persona.id });
    return persona;
  }

  getRexVoicePersona() {
    return getRexVoicePersona(this.state?.parentSettings?.rexVoice);
  }

  // Older name kept for existing callers.
  setLiveRexVoice(voice) {
    return this.setRexVoicePersona(voice);
  }

  isParentUnlocked() {
    return this.isParentSessionUnlocked === true;
  }

  isEasyMode() {
    const hero = this.state.selectedHero;
    if (!hero) return false;
    const diff = (hero.gameDifficulty || hero.difficulty || hero.learningLevel || '').toLowerCase();
    const role = (hero.role || hero.title || '').toLowerCase();
    return (
      diff === 'easy' ||
      diff === 'toddler' ||
      role.includes('toddler') ||
      (hero.age !== undefined && hero.age !== null && Number(hero.age) <= 4)
    );
  }

  unlockParentSession(serverExpiresAtMs = null) {
    this.isParentSessionUnlocked = true;
    this.parentSessionExpiresAtMs = serverExpiresAtMs || null;
    this.parentLockReason = null;
    this.touchParentActivity();
    this._startParentSessionWatch();
    // Each unlock opens on the Action Inbox (approving tasks and habits is
    // what parents do most); ParentPortalView listens for this.
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('parent-panel-unlocked')); } catch (err) { ignoreExpectedError('CustomEvent parent-panel-unlocked skipped without CustomEvent support', err); }
    }
    this.navigate('parent_portal');
  }

  // The Parent Panel locks itself after PARENT_IDLE_LOCK_MS without a tap or key
  // press, and when the server's parent session ends (ledger mode: 20 minutes after
  // the PIN), so a tablet left open doesn't stay unlocked for a child.
  touchParentActivity(nowMs = Date.now()) {
    this.parentLastActivityMs = nowMs;
  }

  // 'expired' | 'idle' | null. Pure apart from reading the clock it is given.
  getParentSessionTimeoutReason(nowMs = Date.now()) {
    if (!this.isParentSessionUnlocked) return null;
    const exp = Number(this.parentSessionExpiresAtMs) || 0;
    if (exp && nowMs >= exp - PARENT_SESSION_EXPIRY_MARGIN_MS) return 'expired';
    const last = Number(this.parentLastActivityMs) || 0;
    if (last && nowMs - last >= PARENT_IDLE_LOCK_MS) return 'idle';
    return null;
  }

  // Locks when the session has timed out. Returns the reason, or null.
  checkParentSessionTimeout(nowMs = Date.now()) {
    const reason = this.getParentSessionTimeoutReason(nowMs);
    if (reason) {
      this.lockParentSession();
      this.parentLockReason = reason;
    }
    return reason;
  }

  _isParentRouteActive() {
    const view = resolveCanonicalView(this.state?.activeView);
    return view === 'parent_portal' || view === 'parent_studio';
  }

  _clearParentSession() {
    this.isParentSessionUnlocked = false;
    this.parentSessionExpiresAtMs = null;
    this.parentLockReason = null;
    this._stopParentSessionWatch();
  }

  _startParentSessionWatch() {
    if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return;
    if (!this._parentActivityListenersAdded && typeof window.addEventListener === 'function') {
      this._parentActivityListenersAdded = true;
      const touch = () => {
        if (this.isParentSessionUnlocked && this._isParentRouteActive()) {
          this.touchParentActivity();
        }
      };
      ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((type) => {
        window.addEventListener(type, touch, { capture: true, passive: true });
      });
      // A sleeping tablet pauses timers: check as soon as it wakes.
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') this.checkParentSessionTimeout();
        });
      }
    }
    if (this._parentSessionTimer) window.clearInterval(this._parentSessionTimer);
    this._parentSessionTimer = window.setInterval(() => this.checkParentSessionTimeout(), 15000);
  }

  _stopParentSessionWatch() {
    if (this._parentSessionTimer && typeof window !== 'undefined') window.clearInterval(this._parentSessionTimer);
    this._parentSessionTimer = null;
  }

  lockParentSession() {
    // Flush any coalesced local save before locking or auth sign-out clears STORAGE_KEY.
    this.flushPendingLocalSave();
    this._clearParentSession();
    if (this._isParentRouteActive()) {
      this.navigate('dashboard');
    } else {
      this.notify();
    }
  }

  // A household setting's value, or its one default from
  // src/data/parentSettingsSchema.js when it is unset or not an allowed value.
  getParentSetting(key) {
    return resolveSettingValue(key, this.state?.parentSettings || {});
  }

  getTimerMode() {
    return this.getParentSetting('timerMode');
  }

  updateParentSettings(newSettings, { immediate = false } = {}) {
    // Schema settings only take allowed values; anything else is dropped (never thrown).
    const { clean, rejected } = validateSettingsPatch(newSettings);
    if (rejected.length > 0) {
      console.warn('[parentSettings] ignored values that are not allowed for:', rejected.join(', '));
    }
    const merged = { ...this.state.parentSettings, ...clean };
    if (!isLegacyLedger()) {
      delete merged.pin;
    }
    this.state.parentSettings = merged;
    this.saveState(Boolean(immediate));
  }

  // { mode: 'local' | 'ok' | 'paused' | 'error' } for this device's cloud writes.
  getSyncHealth() {
    return this.syncService?.getSyncHealth?.() || { mode: 'local' };
  }

  // Validates and saves the Parent Dashboard PIN (4 to 8 digits).
  // Always resolves to { success, error } (legacy saves right away; the ledger
  // hashes the PIN on the server).
  async setParentPin(rawPin) {
    const pin = String(rawPin ?? '').trim();
    if (!PARENT_PIN_PATTERN.test(pin)) {
      return { success: false, error: 'PIN must be 4 to 8 digits (numbers only).' };
    }
    if (!isLegacyLedger()) {
      try {
        await ledgerClient.run('setParentPin', { newPin: pin }, { queueOnNetworkError: false });
        this.updateParentSettings({ pinLockEnabled: true, pinConfigured: true });
        return { success: true };
      } catch (err) {
        return { success: false, error: err?.message || 'Could not update PIN.' };
      }
    }
    this.updateParentSettings({ pin, pinLockEnabled: true, pinConfigured: true }, { immediate: true });
    return { success: true };
  }

  verifyParentPin(rawPin) {
    if (!isLegacyLedger()) {
      return false;
    }
    const pin = String(rawPin ?? '').trim();
    const current = String(this.state?.parentSettings?.pin || '1234');
    return pin.length > 0 && pin === current;
  }

  // Rex companion rules from the Safety tab, with optional per-hero personalization.
  getCompanionRules(heroId = null) {
    const ps = this.state?.parentSettings || {};
    const targetHero = heroId
      ? (this.state?.heroes || []).find((h) => h && h.id === heroId)
      : null;
    const focusAreas = targetHero
      ? resolveEffectiveFocusHabits(targetHero, ps)
      : resolveSettingValue('focusAreas', ps);
    return {
      companionEnabled: resolveSettingValue('companionEnabled', ps),
      bedtimeHour: resolveSettingValue('bedtimeHour', ps),
      tone: resolveSettingValue('tone', ps),
      maxDailyTurns: resolveSettingValue('maxDailyTurns', ps),
      focusAreas,
      restrictedTopics: Array.isArray(ps.restrictedTopics) ? [...ps.restrictedTopics] : [],
      ...(targetHero
        ? {
            interests: sanitizeInterests(targetHero.interests),
            readingLevel: sanitizeReadingLevel(targetHero.readingLevel)
          }
        : {})
    };
  }

  // Per-kid, per-day count of messages a child sent Rex (Daily Chat Turn Limit).
  // Stored on the hero (companionTurnsToday / companionTurnsDate) so it syncs.
  countCompanionTurn(heroId) {
    const h = (this.state.heroes || []).find((x) => x && x.id === heroId);
    if (!h) return 0;
    const today = new Date().toDateString();
    const count = (h.companionTurnsDate === today ? Number(h.companionTurnsToday) || 0 : 0) + 1;
    h.companionTurnsToday = count;
    h.companionTurnsDate = today;
    if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
      Object.assign(this.state.selectedHero, { companionTurnsToday: count, companionTurnsDate: today });
    }
    this.saveState(false, true);
    return count;
  }

  getCompanionTurnsToday(heroId) {
    const h = (this.state?.heroes || []).find((x) => x && x.id === heroId);
    return h && h.companionTurnsDate === new Date().toDateString() ? Number(h.companionTurnsToday) || 0 : 0;
  }

  addParentUser({ email, displayName, role = 'admin', uid = null }) {
    if (!email || !email.includes('@')) {
      return { success: false, error: 'Please provide a valid email address.' };
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!this.state.household.parents) this.state.household.parents = [];
    if (!this.state.household.parentUids) this.state.household.parentUids = [];
    if (!this.state.household.parentEmails) this.state.household.parentEmails = [];

    const existing = this.state.household.parents.find(p => (p.email || '').toLowerCase() === cleanEmail);
    if (existing) {
      return { success: false, error: 'This parent is already added to the household.' };
    }

    const realUid = (uid && !String(uid).startsWith('parent_')) ? String(uid) : null;
    const newParent = {
      uid: realUid,
      email: cleanEmail,
      displayName: displayName || cleanEmail.split('@')[0] || 'Parent Admin',
      role: role || 'admin',
      status: realUid ? 'active' : 'pending',
      addedAt: new Date().toISOString()
    };

    this.state.household.parents.push(newParent);
    if (realUid && !this.state.household.parentUids.includes(realUid)) {
      this.state.household.parentUids.push(realUid);
    }
    if (!this.state.household.parentEmails.some(e => (e || '').toLowerCase() === cleanEmail)) {
      this.state.household.parentEmails.push(cleanEmail);
    }

    this.saveState(true);
    return { success: true, parent: newParent };
  }

  removeParentUser(parentUidOrEmail) {
    const parents = this.state.household.parents || [];
    if (parents.length <= 1) {
      return { success: false, error: 'Cannot remove the only parent administrator of the household.' };
    }
    const needle = String(parentUidOrEmail || '').trim();
    const needleLower = needle.toLowerCase();
    const target = parents.find(p =>
      (p.uid && p.uid === needle) ||
      (p.email && p.email.toLowerCase() === needleLower)
    );
    if (!target) {
      return { success: false, error: 'Parent not found in household.' };
    }
    const targetEmailLower = (target.email || '').toLowerCase();
    this.state.household.parents = parents.filter(p => p !== target);
    if (target.uid) {
      this.state.household.parentUids = (this.state.household.parentUids || []).filter(id => id !== target.uid);
    }
    if (targetEmailLower) {
      this.state.household.parentEmails = (this.state.household.parentEmails || []).filter(
        em => (em || '').toLowerCase() !== targetEmailLower
      );
    }

    this.saveState(true);
    return { success: true };
  }

  isCurrentUserParent() {
    const currentUid = this.state.household.parentUser?.uid;
    const currentEmail = this.state.household.parentUser?.email?.toLowerCase();
    const parentUids = this.state.household.parentUids || [];
    const parentEmails = (this.state.household.parentEmails || []).map(e => e.toLowerCase());

    if (currentUid && parentUids.includes(currentUid)) return true;
    if (currentEmail && parentEmails.includes(currentEmail)) return true;
    return this.isParentUnlocked();
  }

  setAuthService(service) {
    this.authService = service;
  }

  setPersistentLinkService(service) {
    this.persistentLinkService = service;
  }

  setHouseholdSetupStep(step) {
    const previousStep = this.state.householdSetupStep || 'auth';
    this.state.householdSetupStep = step;
    if (previousStep !== step) {
      trackEventLazy('onboarding_step_changed', {
        step,
        previous_step: previousStep
      });
    }
    if (step && step !== 'ready') {
      syncOnboardingRouteLazy(step);
    }
    this.notify();
  }

  getAuthError() {
    return this.authError || '';
  }

  setAuthError(message) {
    this.authError = message ? String(message) : '';
    this.notify();
  }

  clearAuthError(shouldNotify = false) {
    if (!this.authError) return;
    this.authError = '';
    if (shouldNotify) {
      this.notify();
    }
  }

  setPendingJoinRecovery({ code = '', error = '' } = {}) {
    const cleanCode = String(code || '').trim().toUpperCase();
    const cleanError = String(error || '').trim();
    this.pendingJoinRecovery = (cleanCode || cleanError)
      ? { code: cleanCode, error: cleanError }
      : null;
  }

  getPendingJoinRecovery() {
    return this.pendingJoinRecovery ? { ...this.pendingJoinRecovery } : null;
  }

  consumePendingJoinRecovery() {
    const current = this.pendingJoinRecovery ? { ...this.pendingJoinRecovery } : null;
    this.pendingJoinRecovery = null;
    return current;
  }

  clearPendingJoinRecovery() {
    this.pendingJoinRecovery = null;
  }

  /**
   * Shared async household provisioning flow used by both onboarding (`initNewHousehold`)
   * and settings / Household Cloud Sync (`createNewHousehold`).
   * Preserves parent ownership, bootstraps authoritative ledger mode when online with a
   * verified parent account and a single hero (falling back to legacy mode when offline,
   * unauthenticated, or migrating multiple local heroes), updates persistent linking, and
   * starts cloud sync.
   */
  async _provisionHousehold(options = {}) {
    const { provisionHousehold } = await import('./householdProvisioner.js');
    return provisionHousehold(this, options);
  }

  isGuestPreviewActive() {
    return Boolean(
      this.state?.isPreviewMode === true &&
      (!this.state?.isAuthenticated || !this.state?.isHouseholdConfigured)
    );
  }

  enterPreviewMode(targetView = 'adventures_map') {
    const allowedViews = ['adventures_map', 'battle', 'dance_party'];
    const resolvedView = allowedViews.includes(targetView) ? targetView : 'adventures_map';
    this.state.isPreviewMode = true;
    this.state.previewSignUpPrompt = null;
    this.state.previousView = this.state.activeView || 'adventures_map';
    this.state.activeView = resolvedView;
    this.notify();
  }

  exitPreviewMode(targetStep = 'auth') {
    this.state.isPreviewMode = false;
    this.state.previewSignUpPrompt = null;
    this.state.householdSetupStep = targetStep || 'auth';
    this.state.activeView = 'dashboard';
    this.notify();
  }

  openPreviewSignUpPrompt(feature = 'Full Family HQ') {
    this.state.previewSignUpPrompt = { feature: String(feature || 'Full Family HQ') };
    this.notify();
  }

  closePreviewSignUpPrompt() {
    if (!this.state.previewSignUpPrompt) return;
    this.state.previewSignUpPrompt = null;
    this.notify();
  }

  completeHouseholdHandoff(destination = 'dashboard') {
    this.state.isPreviewMode = false;
    this.state.previewSignUpPrompt = null;
    this.state.householdSetupStep = 'ready';
    if (destination === 'parent_portal') {
      this.isParentSessionUnlocked = true;
      this.state.activeView = 'parent_portal';
      this.saveState();
      return;
    }
    this.isParentSessionUnlocked = false;
    this.parentSessionExpiresAtMs = null;
    this.state.activeView = 'dashboard';
    this.saveState();
  }

  _buildStarterHero({
    id,
    name,
    avatar,
    color = '#2ecc71',
    gameDifficulty = 'medium',
    readingLevel,
    focusHabits,
    interests = [],
    petId = null,
    hasCompletedOnboarding = true,
    onboardingProfileConfigured = true,
    onboardingTierConfigured = true
  }) {
    const safeDifficulty = ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : 'medium';
    const mappedReading = difficultyToReadingLevel(safeDifficulty);
    const safeReadingLevel = readingLevel !== undefined
      ? sanitizeReadingLevel(readingLevel, mappedReading)
      : mappedReading;
    const resolvedAgeBand = readingLevelToAgeBand(safeReadingLevel);
    const resolvedBookLevel = readingLevelToBookLevel(safeReadingLevel);
    const safeFocusHabits = sanitizeFocusHabits(focusHabits);
    const safeInterests = sanitizeInterests(interests);
    const resolvedPetId = petId ? String(petId) : (hasCompletedOnboarding ? String(getPetsDatabase()[0]?.id || '1') : null);
    return {
      id,
      name: (name || 'Little Hero').trim() || 'Little Hero',
      title: 'Brave Adventurer',
      avatar: avatar || KID_AVATARS[0].url,
      color,
      level: 1,
      xp: 0,
      xpNext: 100,
      points: 0,
      coins: 0,
      tokens: 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      streak: 1,
      stars: 0,
      activePetId: resolvedPetId,
      unlockedPetIds: resolvedPetId ? [resolvedPetId] : [],
      hasChosenStarterPet: Boolean(resolvedPetId),
      hasCompletedOnboarding: Boolean(hasCompletedOnboarding),
      onboardingStage: 'first_quest',
      onboardingProfileConfigured: Boolean(onboardingProfileConfigured),
      onboardingTierConfigured: Boolean(onboardingTierConfigured),
      habitatSlots: 1,
      gameDifficulty: safeDifficulty,
      readingLevel: safeReadingLevel,
      storyProfile: normalizeStoryProfile({ ageBand: resolvedAgeBand }),
      storyAgeBandOverride: false,
      pictureBookLibrary: normalizePictureBookLibrary(
        { preferredLevel: String(resolvedBookLevel), readAlongOnly: resolvedBookLevel === 1 },
        { gameDifficulty: safeDifficulty, readingLevel: safeReadingLevel }
      ),
      focusHabits: safeFocusHabits,
      interests: safeInterests,
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      equippedGear: {},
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
      dailyMaxScreenTime: 60,
      bedtimeCurfew: '20:00',
      screenTimeRate: 2,
      isScreenTimePaused: false,
      screenTimeLockMessage: 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙',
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
  }

  /**
   * Initialize a fresh, isolated household for a verified parent user.
   * Accepts either `children` (1 to 4 child profile objects `{ name, avatar }`)
   * or legacy single-child `{ childName, avatar }`, plus optional unified
   * personalization fields (`gameDifficulty`, `readingLevel`, `focusHabits`,
   * `interests`, `petId`). Generates a unique 13-char sync code (HERO-XXXXXXXX)
   * and transitions to the post-setup `handoff` step.
   */
  async initNewHousehold({
    familyName,
    childName,
    avatar,
    children,
    parentUser,
    gameDifficulty,
    readingLevel,
    focusHabits,
    interests = [],
    petId,
    hasCompletedOnboarding
  }) {
    const rawChildren = Array.isArray(children) && children.length > 0
      ? children.slice(0, 4)
      : [{ name: childName || 'Little Hero', avatar: avatar || KID_AVATARS[0].url }];

    const normalizedChildren = rawChildren
      .map((entry, idx) => ({
        name: String(entry?.name || '').trim(),
        avatar: entry?.avatar || KID_AVATARS[idx % KID_AVATARS.length].url
      }))
      .filter((entry) => entry.name.length > 0);

    if (normalizedChildren.length === 0) {
      normalizedChildren.push({
        name: (childName || 'Little Hero').trim() || 'Little Hero',
        avatar: avatar || KID_AVATARS[0].url
      });
    }

    const hasExplicitPet = petId !== undefined && petId !== null && String(petId).trim() !== '';
    const isUnifiedSetupComplete = hasCompletedOnboarding !== undefined
      ? Boolean(hasCompletedOnboarding)
      : true;
    const safeDifficulty = ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : 'medium';
    const mappedReading = difficultyToReadingLevel(safeDifficulty);
    const safeReadingLevel = readingLevel !== undefined
      ? sanitizeReadingLevel(readingLevel, mappedReading)
      : mappedReading;
    const safeFocusHabits = sanitizeFocusHabits(focusHabits);
    const safeInterests = sanitizeInterests(interests);
    const safePetId = hasExplicitPet
      ? String(petId)
      : (isUnifiedSetupComplete ? String(getPetsDatabase()[0]?.id || '1') : null);
    const tierConfigured = Boolean(gameDifficulty !== undefined || isUnifiedSetupComplete);

    const heroPalette = ['#2ecc71', '#38bdf8', '#f59e0b', '#a855f7'];
    const createdHeroes = normalizedChildren.slice(0, 4).map((child, idx) => {
      if (idx === 0) {
        return this._buildStarterHero({
          id: `hero_${idx + 1}`,
          name: child.name,
          avatar: child.avatar,
          color: heroPalette[idx % heroPalette.length],
          gameDifficulty: child.gameDifficulty || safeDifficulty,
          readingLevel: safeReadingLevel,
          focusHabits: safeFocusHabits,
          interests: safeInterests,
          petId: safePetId,
          hasCompletedOnboarding: isUnifiedSetupComplete,
          onboardingProfileConfigured: true,
          onboardingTierConfigured: tierConfigured
        });
      }

      // Siblings (idx > 0): defer tier, habits, interests, and companion choice to first profile switch
      return this._buildStarterHero({
        id: `hero_${idx + 1}`,
        name: child.name,
        avatar: child.avatar,
        color: heroPalette[idx % heroPalette.length],
        gameDifficulty: 'medium',
        readingLevel: undefined,
        focusHabits: [],
        interests: [],
        petId: null,
        hasCompletedOnboarding: false,
        onboardingProfileConfigured: true,
        onboardingTierConfigured: false
      });
    });

    const primaryChildName = createdHeroes[0]?.name || 'Hero';

    this.state.selectedHero = createdHeroes[0];
    this.state.selectedKidId = createdHeroes[0].id;
    this.state.heroes = createdHeroes;
    this.state.deletedHeroIds = [];
    this.state.pendingApprovals = [];
    this.state.taskCompletionLogs = [];
    this.state.taskLedgerLogs = [];
    this.markDomainDirty('task_logs');
    this.markDomainDirty('habits');

    if (this.state.parentSettings && typeof this.state.parentSettings === 'object' && safeFocusHabits.length > 0) {
      this.state.parentSettings.focusAreas = [...safeFocusHabits];
    }

    // Build starter habits tailored to selected focusHabits (with dentist & parent-approved fallback)
    const { buildStarterHabitIslands } = await import('../../shared/heroPersonalizationPresets.js');
    this.state.habitIslands = buildStarterHabitIslands(safeFocusHabits).map((h) => this.normalizeHabitIsland(h));

    this.state.isPreviewMode = false;
    this.state.previewSignUpPrompt = null;
    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'handoff';
    this.state.activeView = 'dashboard';
    if (this.state.parentSettings) {
      this.state.parentSettings.biometricsEnabled = false;
    }

    const result = await this._provisionHousehold({
      familyName: (familyName || `The ${primaryChildName} Family`).trim(),
      parentUser,
      allowFallbackOwnerRecord: true,
      playFanfare: false,
      lastSyncLabel: 'Cloud Connected',
      onboardingStage: 'first_quest'
    });

    trackEventLazy('onboarding_completed', {
      step: 'ready',
      previous_step: 'create',
      method: 'create_household',
      outcome: 'success',
      view: 'dashboard'
    });
    trackViewPageViewLazy('dashboard');

    return result;
  }

  /**
   * Connect and link this device into an existing household via sync code and optional parent invite token.
   * Verifies the household exists before mutating local auth/household state.
   */
  async joinExistingHousehold(syncCode, inviteToken = '') {
    const cleanCode = (syncCode || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!cleanCode || cleanCode.length < 4) {
      trackEventLazy('onboarding_join_failed', {
        step: 'join',
        method: 'sync_code',
        outcome: 'error',
        error_code: 'invalid_sync_code'
      });
      return {
        success: false,
        code: 'INVALID_CODE',
        error: 'Please enter a valid household sync code (e.g. HERO-8K4M9P2X).'
      };
    }

    if (isRetiredSharedHouseholdCode(cleanCode)) {
      return {
        success: false,
        code: 'RETIRED_CODE',
        error: `"${cleanCode}" is an old shared code that is no longer used. Ask your family's parent for your household's own code, or create a new household.`
      };
    }

    if (!this.syncService || typeof this.syncService.joinHousehold !== 'function') {
      trackEventLazy('onboarding_join_failed', {
        step: 'join',
        method: 'sync_code',
        outcome: 'error',
        error_code: 'sync_service_unavailable'
      });
      return {
        success: false,
        code: 'OFFLINE',
        error: 'Cloud sync is unavailable right now. Please connect to the internet and try again.'
      };
    }

    const myDeviceId = this.syncService?.getDeviceId ? this.syncService.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
    const deviceLabel = this.syncService?.getDeviceName ? this.syncService.getDeviceName() : 'Hero Device';

    // firestoreSync.joinHousehold awaits ledgerClient.joinHouseholdWithInvite before fetching
    // households/{code} so strictMemberReads succeeds on first attempt.
    const joinRes = await this.syncService.joinHousehold(cleanCode, { requireExisting: true, inviteToken });
    if (!joinRes || joinRes.success !== true || joinRes.isNew === true) {
      trackEventLazy('onboarding_join_failed', {
        step: 'join',
        method: 'sync_code',
        outcome: 'error',
        error_code: joinRes?.errorCode || joinRes?.code || 'household_not_found'
      });
      return {
        success: false,
        code: joinRes?.code || ((joinRes?.notFound || joinRes?.isNew) ? 'NOT_FOUND' : 'JOIN_FAILED'),
        notFound: Boolean(joinRes?.notFound || joinRes?.isNew || joinRes?.code === 'NOT_FOUND'),
        error: joinRes?.error || `No household was found for sync code "${cleanCode}". Check the code in your Parent Portal and try again.`
      };
    }

    if (!joinRes.ledgerJoined) {
      await ledgerClient.joinHouseholdOnStart(cleanCode, myDeviceId || '', deviceLabel, inviteToken);
    }

    this.lastRejoinedTimestamp = Date.now();
    this.state.household.syncCode = cleanCode;
    this.state.isDeviceRevoked = false;

    if (myDeviceId) {
      if (this.state.devices && this.state.devices[myDeviceId]) {
        this.state.devices[myDeviceId].revoked = false;
      }
      if (Array.isArray(this.state.revokedDeviceIds)) {
        this.state.revokedDeviceIds = this.state.revokedDeviceIds.filter(id => id !== myDeviceId);
      }
    }

    this.clearPendingJoinRecovery();
    this.state.isPreviewMode = false;
    this.state.previewSignUpPrompt = null;
    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'ready';
    this.state.isDeviceRevoked = false;
    this.state.activeView = 'dashboard';

    const parentUser = this.state.household.parentUser;
    if (this.persistentLinkService && parentUser) {
      try {
        await this.persistentLinkService.establishPersistentLink({
          userId: parentUser.uid,
          email: parentUser.email,
          displayName: parentUser.displayName,
          householdCode: cleanCode
        });
      } catch (err) {
        console.warn('Could not link session on join:', err);
      }
    }

    this.saveState(true);
    trackEventLazy('onboarding_completed', {
      step: 'ready',
      previous_step: 'join',
      method: 'sync_code',
      outcome: 'success',
      view: 'dashboard'
    });
    trackViewPageViewLazy('dashboard');
    this.notify();
    return { success: true, householdName: joinRes.householdName || this.state.household.name || cleanCode };
  }

  /**
   * Handle device session revocation: resets household configuration and prompts for sync code
   */
  handleDeviceRevoked() {
    if (this.persistentLinkService && this.persistentLinkService.clearSession) {
      this.persistentLinkService.clearSession();
    }

    if (this.syncService && this.syncService.stopSync) {
      this.syncService.stopSync();
    }

    if (this.authService && this.authService.signOut) {
      this.authService.signOut().catch((err) => {
        reportError(err, { service: 'store', op: 'authSignOut' });
      });
    }

    if (this.state.household) {
      delete this.state.household.parentUser;
      this.state.household.syncCode = '';
      this.state.household.lastSync = 'Device Logged Out by Parent';
    }

    this.state.isAuthenticated = false;
    this.state.isHouseholdConfigured = false;
    this.state.householdSetupStep = 'auth';
    this.state.isDeviceRevoked = true;
    this.state.activeView = 'dashboard';

    this._localSavePending = false;
    this._domainPersistDirty = false;
    try {
      if (typeof localStorage !== 'undefined') {
        const serialized = this._serializeStateForLocalStorage(this.state);
        localStorage.setItem(STORAGE_KEY, serialized);
        this._lastKnownStorageRaw = serialized;
        localStorage.removeItem(VIEW_STATE_STORAGE_KEY);
        localStorage.removeItem(BEDTIME_SESSIONS_STORAGE_KEY);
      }
      this._bedtimeSanctuaryByHero = {};
    } catch (e) {
      console.warn('Could not save revoked state:', e);
    }

    this.notify();
  }

  /**
   * Revoke a device from the household
   */
  async revokeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'No device ID provided' };
    if (this.syncService && typeof this.syncService.revokeDevice === 'function') {
      return await this.syncService.revokeDevice(targetDeviceId);
    }

    const myDeviceId = typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null;
    if (!this.state.devices) this.state.devices = {};
    if (this.state.devices[targetDeviceId]) {
      this.state.devices[targetDeviceId].revoked = true;
      this.state.devices[targetDeviceId].lastSeen = new Date().toISOString();
    } else {
      this.state.devices[targetDeviceId] = {
        deviceId: targetDeviceId,
        name: 'Hero Device',
        revoked: true,
        lastSeen: new Date().toISOString()
      };
    }
    if (!this.state.revokedDeviceIds) this.state.revokedDeviceIds = [];
    if (!this.state.revokedDeviceIds.includes(targetDeviceId)) {
      this.state.revokedDeviceIds.push(targetDeviceId);
    }
    this.saveState(true);
    if (targetDeviceId === myDeviceId) {
      this.handleDeviceRevoked();
    } else {
      this.notify();
    }
    return { success: true };
  }

  /**
   * Remove/delete an old device from household records
   */
  async removeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'No device ID provided' };
    if (this.syncService && typeof this.syncService.removeDevice === 'function') {
      return await this.syncService.removeDevice(targetDeviceId);
    }
    if (this.state.devices && this.state.devices[targetDeviceId]) {
      delete this.state.devices[targetDeviceId];
    }
    if (Array.isArray(this.state.revokedDeviceIds)) {
      this.state.revokedDeviceIds = this.state.revokedDeviceIds.filter(id => id !== targetDeviceId);
    }
    this.saveState(true);
    return { success: true };
  }

  /**
   * Safe Sign Out: Clears persistent device link, unhooks Firestore, and returns to Auth Wall.
   */
  async signOutHousehold() {
    this.flushPendingLocalSave();

    if (this.persistentLinkService && this.persistentLinkService.clearSession) {
      this.persistentLinkService.clearSession();
    }

    if (this.syncService && this.syncService.stopSync) {
      this.syncService.stopSync();
    }

    if (this.state.household) {
      delete this.state.household.parentUser;
      this.state.household.syncCode = '';
      this.state.household.name = '';
      this.state.household.parents = [];
      this.state.household.parentUids = [];
      this.state.household.parentEmails = [];
      this.state.household.lastSync = 'Not connected';
    }

    this.state.isAuthenticated = false;
    this.state.isHouseholdConfigured = false;
    this.state.householdSetupStep = 'auth';
    this.state.activeView = 'dashboard';

    if (this.authService && this.authService.signOut) {
      await this.authService.signOut().catch((err) => {
        reportError(err, { service: 'store', op: 'authSignOut' });
      });
    }

    this._localSavePending = false;
    this._domainPersistDirty = false;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(VIEW_STATE_STORAGE_KEY);
        localStorage.removeItem(BEDTIME_SESSIONS_STORAGE_KEY);
        this._lastKnownStorageRaw = null;
      }
      this._bedtimeSanctuaryByHero = {};
    } catch (e) {
      console.warn('Could not remove storage on signout:', e);
    }

    this.notify();
  }

  /**
   * Hydrate store with real-time cloud data from Firestore
   * Automatically updates heroes, tasks, habits, inventory, and persists to localStorage
   */
  hydrateFromCloud(cloudData) {
    if (!cloudData) return;

    // 0. Check if this device has been revoked by a parent
    const myDeviceId = this.syncService?.getDeviceId ? this.syncService.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
    
    // Grace window for device that just successfully re-authenticated with the household code
    const isJustRejoined = Boolean(
      this.lastRejoinedTimestamp && 
      (Date.now() - this.lastRejoinedTimestamp < 15000)
    );

    const isRevoked = !isJustRejoined && Boolean(
      this.state.isDeviceRevoked === true ||
      (myDeviceId && (
        cloudData.devices?.[myDeviceId]?.revoked === true ||
        (Array.isArray(cloudData.revokedDeviceIds) && cloudData.revokedDeviceIds.includes(myDeviceId))
      ))
    );

    if (isRevoked) {
      console.warn(`🚫 Device ${myDeviceId} has been logged out of household by parent.`);
      this.handleDeviceRevoked();
      return;
    }

    if (isJustRejoined && myDeviceId) {
      // Cleanse revoked status from hydrated data
      if (cloudData.devices?.[myDeviceId]) {
        cloudData.devices[myDeviceId].revoked = false;
      }
      if (Array.isArray(cloudData.revokedDeviceIds)) {
        cloudData.revokedDeviceIds = cloudData.revokedDeviceIds.filter(id => id !== myDeviceId);
      }
    }

    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    if (this.state.householdSetupStep !== 'handoff') {
      this.state.householdSetupStep = 'ready';
    }
    this.state.isDeviceRevoked = false;

    // Apply the generic mutable snapshot first so newly added state fields
    // participate in live sync without requiring a second hand-maintained list.
    // Feature-specific merges below retain their conflict-safe behavior.
    if (cloudData.stateSnapshot && typeof cloudData.stateSnapshot === 'object') {
      const localOnlyKeys = new Set([
        'isAuthenticated',
        'isAuthReady',
        'isPreviewMode',
        'previewSignUpPrompt',
        'householdSetupStep',
        'activeView',
        'previousView',
        'selectedPetDetailId',
        'selectedAdventureGameId',
        'petSelectionModal',
        'rewardModal',
        'feedbackNotice',
        'mysterySurprise',
        'activeUnboxingCrateId',
        'activeDrawer',
        'devices',
        // Household fields are merged explicitly in Section 1 below so local-only
        // fields (parentUser) and monotonic onboardingStage are never clobbered.
        'household',
        // The story being read and bedtime sanctuary draft belong to this device;
        // older builds still push theirs in stateSnapshot.
        'activeBedtimeStory',
        'bedtimeSanctuaryState',
        // A live AR Toothbrush Battle is single-device and second-to-second (HP,
        // countdown, victory modal); a wholesale overwrite here would reset or
        // clobber an in-progress battle from a stale/foreign snapshot. The
        // boss that battle is fighting is just as single-device/session-scoped
        // -- without this, a cloud snapshot landing mid-fight could silently
        // swap the active boss for whatever was last explicitly selected on
        // another device.
        'bossColosseum',
        'selectedBossId',
        // These three have dedicated, conflict-safe merges further down in this
        // function (heroes: preferLocalRewards guard; selectedHero: re-derived
        // from the merged heroes array, keyed off this device's own currently
        // active kid; pendingApprovals: preserves not-yet-cloud-confirmed local
        // requests). A blind overwrite here would replace them with the raw
        // cloud copy BEFORE those merges run, so "local" would already equal
        // "cloud" by the time the guards check it -- silently defeating the
        // guard and reverting an in-progress profile switch or a just-issued
        // approval back to a stale snapshot.
        'heroes',
        'selectedHero',
        'pendingApprovals',
        'resolvedApprovals',
        // AI Spark Quests are generated locally and merged safely in Section 6 below;
        // blind snapshot overwrites would wipe active quests with empty arrays.
        'aiQuests',
        'heroAiQuestsMap',
        // parentSettings and liveRex have dedicated merges near the end of this
        // function (parentSettings: per-key fieldStamps; liveRex: only the
        // household-wide auto-listen flag). A blind overwrite here made every
        // stale device's copy win -- e.g. a kid tablet putting the old PIN back.
        'parentSettings',
        'liveRex',
        // Deleted custom item tombstones are unioned cleanly in Section 2b below.
        'deletedCustomItemIds',
        // Meal planner entries merge per entry (newest wins) right after this loop.
        'mealPlan',
        // Per-kid mirrored & hygiene/currency fields merged in Section 3 below;
        // allowing stateSnapshot to set them would bypass Section 3 and mutate selectedHero via non-enumerable setters.
        ...HERO_MIRROR_NON_ENUMERABLE_KEYS,
        'lastBrushedMorning',
        'lastBrushedEvening',
        'dentalBadges',
        'dentalBattleHistory',
        'equippedGear',
        'sparks',
        'evolutionSparks',
        'petSparkMap',
        // digitalGear, profileThemes, realLifeRewards, and heroHQ have dedicated
        // merges below (digitalGear & profileThemes merge defaults + overrides/custom
        // items; realLifeRewards reattaches default icons; heroHQ, worldAdventureMap,
        // expeditions, artifacts, gameMasteryMap, and movementSessionHistory are
        // merged per-hero or conflict-safely below so cloud snapshots never
        // overwrite active-hero mirrors).
        'digitalGear',
        'profileThemes',
        'realLifeRewards',
        'heroHQ',
        'worldAdventureMap',
        'activeExpeditions',
        'expeditionHistory',
        'unlockedArtifacts',
        'gameMasteryMap',
        'movementSessionHistory',
        // Custom pets are unioned by id further down (section 4), so another
        // device's older list can't drop a pet that was just made here.
        'customPets'
      ]);
      Object.entries(cloudData.stateSnapshot).forEach(([key, value]) => {
        if (!localOnlyKeys.has(key) && value !== undefined && !(value && typeof value === 'object' && (value._methodName || value.__op))) {
          this.state[key] = value;
        }
      });
      if (cloudData.stateSnapshot.mealPlan && typeof cloudData.stateSnapshot.mealPlan === 'object') {
        this.state.mealPlan = mergeMealPlans(this.state.mealPlan, cloudData.stateSnapshot.mealPlan);
      }
      // Merge shared household movementSessionHistory audit log by entry id
      const incomingMovement = Array.isArray(cloudData.stateSnapshot.movementSessionHistory)
        ? cloudData.stateSnapshot.movementSessionHistory
        : (Array.isArray(cloudData.movementSessionHistory) ? cloudData.movementSessionHistory : null);
      if (incomingMovement) {
        const byMoveId = new Map();
        [...(Array.isArray(this.state.movementSessionHistory) ? this.state.movementSessionHistory : []), ...incomingMovement].forEach((entry, idx) => {
          if (!entry || typeof entry !== 'object') return;
          const k = entry.id || `${entry.heroId || 'legacy'}_${entry.routineId || 'movement_entry'}_${entry.timestamp || entry.dateIso || idx}`;
          if (!byMoveId.has(k)) byMoveId.set(k, entry);
        });
        this.state.movementSessionHistory = Array.from(byMoveId.values())
          .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
          .slice(0, 100);
      }
      // Merge shared parent definitions (parentHiddenChests & customLandmarks) from cloud worldAdventureMap
      const incomingWorldMap = cloudData.stateSnapshot.worldAdventureMap || cloudData.worldAdventureMap;
      if (incomingWorldMap && typeof incomingWorldMap === 'object') {
        if (!this.state.worldAdventureMap || typeof this.state.worldAdventureMap !== 'object') {
          this.state.worldAdventureMap = cloneJourneyValue(defaultState.worldAdventureMap);
        }
        if (Array.isArray(incomingWorldMap.parentHiddenChests)) {
          this.state.worldAdventureMap.parentHiddenChests = incomingWorldMap.parentHiddenChests.map((c) => {
            if (!c || typeof c !== 'object') return c;
            const copy = cloneJourneyValue(c);
            delete copy.unlocked;
            return copy;
          });
        }
        if (Array.isArray(incomingWorldMap.customLandmarks)) {
          this.state.worldAdventureMap.customLandmarks = incomingWorldMap.customLandmarks.map((l) => {
            if (!l || typeof l !== 'object') return l;
            const copy = cloneJourneyValue(l);
            delete copy.claimed;
            delete copy.interactedCount;
            delete copy.lastInteractedAt;
            return copy;
          });
        }
      }
    }

    // Sanitize cloud-synced gift crate splineUrl values at the sync boundary so
    // non-allowlisted iframe URLs never persist in client state.
    if (Array.isArray(cloudData.stateSnapshot?.pendingGiftCrates)) {
      this.state.pendingGiftCrates = sanitizePendingGiftCrates(cloudData.stateSnapshot.pendingGiftCrates);
    } else if (Array.isArray(cloudData.pendingGiftCrates)) {
      this.state.pendingGiftCrates = sanitizePendingGiftCrates(cloudData.pendingGiftCrates);
    } else if (Array.isArray(this.state.pendingGiftCrates)) {
      this.state.pendingGiftCrates = sanitizePendingGiftCrates(this.state.pendingGiftCrates);
    }

    // 1. Household Details & Parent Administrators
    if (!this.state.household || typeof this.state.household !== 'object') {
      this.state.household = { ...defaultState.household };
    }
    const snapshotHousehold = (cloudData.stateSnapshot?.household && typeof cloudData.stateSnapshot.household === 'object')
      ? cloudData.stateSnapshot.household
      : null;
    if (snapshotHousehold) {
      const explicitHouseholdKeys = new Set([
        'onboardingStage',
        'lastSync',
        'parentUser',
        'name',
        'syncCode',
        'parents',
        'parentUids',
        'parentEmails',
        'pendingParentEmails'
      ]);
      for (const [k, v] of Object.entries(snapshotHousehold)) {
        if (explicitHouseholdKeys.has(k)) continue;
        if (v !== undefined && !(v && typeof v === 'object' && (v._methodName || v.__op))) {
          this.state.household[k] = v;
        }
      }
    }
    const incomingOnboardingStage =
      cloudData.onboardingStage ||
      cloudData.household?.onboardingStage ||
      snapshotHousehold?.onboardingStage ||
      cloudData.stateSnapshot?.onboardingStage ||
      null;

    const incomingName = cloudData.householdName || cloudData.household?.name || snapshotHousehold?.name;
    if (incomingName) {
      this.state.household.name = incomingName;
    }
    const incomingCode = (cloudData.syncCode || cloudData.householdCode || cloudData.household?.syncCode || snapshotHousehold?.syncCode);
    if (incomingCode) {
      this.state.household.syncCode = incomingCode.trim().toUpperCase();
    }
    const incomingParents = cloudData.parents || cloudData.household?.parents || (Array.isArray(snapshotHousehold?.parents) && snapshotHousehold.parents.length > 0 ? snapshotHousehold.parents : null);
    if (incomingParents && Array.isArray(incomingParents)) {
      this.state.household.parents = incomingParents;
    }
    const incomingParentUids = cloudData.parentUids || cloudData.household?.parentUids || (Array.isArray(snapshotHousehold?.parentUids) && snapshotHousehold.parentUids.length > 0 ? snapshotHousehold.parentUids : null);
    if (incomingParentUids && Array.isArray(incomingParentUids)) {
      this.state.household.parentUids = incomingParentUids;
    }
    const incomingParentEmails = cloudData.parentEmails || cloudData.household?.parentEmails || (Array.isArray(snapshotHousehold?.parentEmails) && snapshotHousehold.parentEmails.length > 0 ? snapshotHousehold.parentEmails : null);
    if (incomingParentEmails && Array.isArray(incomingParentEmails)) {
      this.state.household.parentEmails = incomingParentEmails;
    }
    const incomingPendingParentEmails = cloudData.pendingParentEmails || cloudData.household?.pendingParentEmails || (Array.isArray(snapshotHousehold?.pendingParentEmails) && snapshotHousehold.pendingParentEmails.length > 0 ? snapshotHousehold.pendingParentEmails : null);
    if (incomingPendingParentEmails && Array.isArray(incomingPendingParentEmails)) {
      this.state.household.pendingParentEmails = incomingPendingParentEmails;
    }
    this.state.household.lastSync = 'Synced Just Now';

    // 2. Deleted Heroes Tracking (Prevents resurrecting deleted kids across devices)
    if (cloudData.deletedHeroIds && Array.isArray(cloudData.deletedHeroIds)) {
      this.state.deletedHeroIds = Array.from(new Set([
        ...(this.state.deletedHeroIds || []),
        ...cloudData.deletedHeroIds
      ]));
    }
    const deletedHeroIdsSet = new Set(this.state.deletedHeroIds || []);

    // 2b. Deleted Custom Items Tracking (Prevents resurrecting deleted custom weapons/items across devices)
    const incomingDeletedCustomItems = [
      ...(Array.isArray(cloudData.deletedCustomItemIds) ? cloudData.deletedCustomItemIds : []),
      ...(Array.isArray(cloudData.stateSnapshot?.deletedCustomItemIds) ? cloudData.stateSnapshot.deletedCustomItemIds : [])
    ].filter(Boolean);
    if (incomingDeletedCustomItems.length > 0 || Array.isArray(this.state.deletedCustomItemIds)) {
      this.state.deletedCustomItemIds = Array.from(new Set([
        ...(this.state.deletedCustomItemIds || []).filter(Boolean),
        ...incomingDeletedCustomItems
      ]));
    }
    const deletedCustomItemIdsSet = new Set(this.state.deletedCustomItemIds || []);

    // 3. Heroes & Kid Profiles (Smart Merge from heroesMap AND heroes array)
    let repairPushNeeded = false;
    let incomingHeroes = [];
    if (cloudData.heroesMap && typeof cloudData.heroesMap === 'object') {
      incomingHeroes = Object.values(cloudData.heroesMap).filter(Boolean);
    }
    if (Array.isArray(cloudData.heroes)) {
      cloudData.heroes.forEach((h) => {
        if (h && h.id && !incomingHeroes.some((existing) => existing && existing.id === h.id)) {
          incomingHeroes.push(h);
        }
      });
    }

    if (incomingHeroes.length > 0) {
      // Filter out any hero that was deleted
      incomingHeroes = incomingHeroes.filter((h) => h && h.id && !deletedHeroIdsSet.has(h.id));

      // Give any not-yet-saved local change its stamp first, so it isn't
      // mistaken for an older value by the merge below.
      this.syncSelectedHeroWithHeroes();
      this.stampHeroFieldChanges();

      // Legacy fallback, used only for a field neither side has stamped yet
      // (data from before fieldStamps existed): if this device has a local
      // push queued or in flight, the inbound snapshot may predate it.
      const trustLocalRewards = Boolean(this.syncService?.hasPendingLocalChanges?.());

      // Merge with local heroes so no kids or progress are dropped
      const mergedHeroes = incomingHeroes.map((cloudH) => {
        const localH = (this.state.heroes || []).find((h) => h.id === cloudH.id);
        const preferLocalRewards = trustLocalRewards && Boolean(localH);
        const localStamps = localH?.fieldStamps || {};
        const cloudStamps = cloudH.fieldStamps || {};
        const fieldStamps = {};
        // The most recent real change to a field wins, whichever device made
        // it -- so a device re-saving an old copy (e.g. a kid's tablet that
        // hadn't received a parent's approval yet) can't erase it. If our
        // copy is the newer one, the cloud copy is stale: flag a repair push.
        const resolve = (field, cloudValue, legacyValue) => {
          const ls = Number(localStamps[field]) || 0;
          const cs = Number(cloudStamps[field]) || 0;
          if (!ls && !cs) return legacyValue;
          fieldStamps[field] = Math.max(ls, cs);
          if (localH && ls > cs) {
            if (String(localH[field] ?? '') !== String(cloudValue ?? '')) repairPushNeeded = true;
            return localH[field];
          }
          return cloudValue !== undefined ? cloudValue : localH?.[field];
        };
        const num = (v) => (v !== undefined && v !== null ? Number(v) : undefined);
        const rawUnlocked = Array.from(new Set([
          ...(cloudH.unlockedPetIds || []),
          ...(localH?.unlockedPetIds || [])
        ])).map(String);
        const explicitlyNoStarterPet = Boolean(
          (cloudH.hasChosenStarterPet === false || cloudH.hasCompletedOnboarding === false) &&
          localH?.hasChosenStarterPet !== true &&
          rawUnlocked.length === 0
        );
        const resolvedActivePet = explicitlyNoStarterPet
          ? null
          : resolve(
              'activePetId',
              cloudH.activePetId,
              localH?.activePetId || cloudH?.activePetId || rawUnlocked[0] || '1'
            );
        const unlockedPetIds = explicitlyNoStarterPet
          ? []
          : Array.from(new Set([...rawUnlocked, resolvedActivePet].filter(Boolean))).map(String);
        const resolvedSparks = resolve('sparks', num(cloudH.sparks), preferLocalRewards ? (localH.sparks ?? 0) : (cloudH.sparks !== undefined ? Number(cloudH.sparks) : (localH?.sparks ?? 0)));
        const lsSparks = Number(localStamps.sparks) || 0;
        const csSparks = Number(cloudStamps.sparks) || 0;
        const localSparksWon = Boolean(
          localH && (
            lsSparks > csSparks ||
            (!lsSparks && !csSparks && preferLocalRewards)
          )
        );
        const mergedPetSparkMap = localSparksWon
          ? { ...(cloudH.petSparkMap || {}), ...(localH?.petSparkMap || {}) }
          : { ...(localH?.petSparkMap || {}), ...(cloudH.petSparkMap || {}) };
        if (localSparksWon && resolvedActivePet && localH?.petSparkMap?.[resolvedActivePet] === undefined && resolvedSparks !== undefined) {
          mergedPetSparkMap[resolvedActivePet] = Number(resolvedSparks) || 0;
        } else if (!localSparksWon && resolvedActivePet && cloudH.sparks !== undefined && cloudH.petSparkMap?.[resolvedActivePet] === undefined) {
          mergedPetSparkMap[resolvedActivePet] = Number(resolvedSparks) || 0;
        }
        if (localSparksWon && JSON.stringify(mergedPetSparkMap) !== JSON.stringify(cloudH.petSparkMap || {})) {
          repairPushNeeded = true;
        }
        // Learning/reading tier: one decision for the whole group, so the most
        // recent tier change wins every tier field (difficulty, reading level,
        // story age band, picture-book level) and a device re-saving an old copy
        // can't undo a parent's newer change. Unstamped data keeps cloud-wins.
        const tierLocalStamp = Math.max(0, ...HERO_TIER_STAMPED_FIELDS.map((f) => Number(localStamps[f]) || 0));
        const tierCloudStamp = Math.max(0, ...HERO_TIER_STAMPED_FIELDS.map((f) => Number(cloudStamps[f]) || 0));
        HERO_TIER_STAMPED_FIELDS.forEach((f) => {
          const stamp = Math.max(Number(localStamps[f]) || 0, Number(cloudStamps[f]) || 0);
          if (stamp) fieldStamps[f] = stamp;
        });
        const localTierWins = Boolean(localH) && tierLocalStamp > tierCloudStamp;
        if (localTierWins && HERO_TIER_STAMPED_FIELDS.some(
          (f) => (stampedFieldSnapshot(readHeroStampedField(localH, f)) ?? '') !== (stampedFieldSnapshot(readHeroStampedField(cloudH, f)) ?? '')
        )) {
          repairPushNeeded = true;
        }
        const cloudStoryProfile = normalizeStoryProfile(cloudH.storyProfile ?? localH?.storyProfile);
        const mergedStoryProfile = localTierWins
          ? normalizeStoryProfile({ ...cloudStoryProfile, ageBand: normalizeStoryProfile(localH.storyProfile).ageBand })
          : cloudStoryProfile;
        const tierHero = localTierWins ? localH : { ...(localH || {}), ...cloudH };
        const mergedGameDifficulty = localTierWins
          ? (localH.gameDifficulty || cloudH.gameDifficulty || 'medium')
          : (cloudH.gameDifficulty || localH?.gameDifficulty || 'medium');
        const mergedTierHint = {
          gameDifficulty: mergedGameDifficulty,
          readingLevel: tierHero.readingLevel,
          storyProfile: mergedStoryProfile,
          storyAgeBandOverride: tierHero.storyAgeBandOverride
        };
        let mergedPictureBookLibrary = mergePictureBookLibrary(localH?.pictureBookLibrary, cloudH.pictureBookLibrary, mergedTierHint);
        if (localTierWins && localH.pictureBookLibrary) {
          const localLib = normalizePictureBookLibrary(localH.pictureBookLibrary, mergedTierHint);
          mergedPictureBookLibrary = { ...mergedPictureBookLibrary, preferredLevel: localLib.preferredLevel, readAlongOnly: localLib.readAlongOnly };
        }
        return {
          ...defaultState.selectedHero,
          ...localH,
          ...cloudH,
          readingLevel: tierHero.readingLevel,
          storyAgeBandOverride: Boolean(tierHero.storyAgeBandOverride),
          interests: resolve('interests', cloudH.interests, cloudH.interests ?? localH?.interests),
          focusHabits: resolve('focusHabits', cloudH.focusHabits, cloudH.focusHabits ?? localH?.focusHabits),
          coins: resolve('coins', num(cloudH.coins), preferLocalRewards ? (localH.coins ?? 0) : (cloudH.coins !== undefined ? Number(cloudH.coins) : (localH?.coins ?? 0))),
          points: resolve('points', num(cloudH.points), preferLocalRewards ? (localH.points ?? 0) : (cloudH.points !== undefined ? Number(cloudH.points) : (localH?.points ?? 0))),
          tokens: resolve('tokens', num(cloudH.tokens), preferLocalRewards ? (localH.tokens ?? localH.coins ?? 0) : (cloudH.tokens !== undefined ? Number(cloudH.tokens) : (localH?.tokens ?? (cloudH.coins !== undefined ? Number(cloudH.coins) : 0)))),
          level: resolve('level', num(cloudH.level), Math.max(cloudH.level || 1, localH?.level || 1)),
          xp: resolve('xp', num(cloudH.xp), preferLocalRewards ? (localH.xp ?? 0) : (cloudH.xp !== undefined ? Number(cloudH.xp) : (localH?.xp ?? 0))),
          xpNext: resolve('xpNext', num(cloudH.xpNext), cloudH.xpNext || localH?.xpNext || 100),
          sparks: resolvedSparks,
          evolutionSparks: resolve('evolutionSparks', num(cloudH.evolutionSparks), preferLocalRewards ? (localH.evolutionSparks ?? localH.sparks ?? 0) : (cloudH.evolutionSparks !== undefined ? Number(cloudH.evolutionSparks) : (localH?.evolutionSparks ?? 0))),
          petSparkMap: mergedPetSparkMap,
          storyMemory: mergeStoryMemory(localH?.storyMemory, cloudH.storyMemory),
          // Settings, not history: the cloud copy wins when it has one, otherwise keep this device's
          // (except the tier fields above, which follow the newest tier change).
          storyProfile: mergedStoryProfile,
          pictureBookLibrary: mergedPictureBookLibrary,
          unlockedPetIds,
          habitatSlots: Math.max(cloudH.habitatSlots || 1, localH?.habitatSlots || 1, unlockedPetIds.length || 1),
          hasChosenStarterPet: explicitlyNoStarterPet ? false : (cloudH.hasChosenStarterPet ?? (unlockedPetIds.length > 0)),
          // Older cloud heroes have no hasCompletedOnboarding. Derive it the way loadState() does,
          // so an established kid never sees the first-visit wizard on a new device; once done, it stays done.
          hasCompletedOnboarding: Boolean(
            cloudH.hasCompletedOnboarding === true ||
            localH?.hasCompletedOnboarding === true ||
            (cloudH.hasCompletedOnboarding === undefined && localH?.hasCompletedOnboarding !== false && (
              cloudH.hasChosenStarterPet === true ||
              unlockedPetIds.length > 0 ||
              Boolean((cloudH.name || '').trim() && (cloudH.name || '').trim() !== 'Little Hero')
            ))
          ),
          onboardingStage: (() => {
            if (localH?.onboardingStage === 'completed' || cloudH.onboardingStage === 'completed') {
              if (localH?.onboardingStage === 'completed' && cloudH.onboardingStage === 'first_quest') {
                repairPushNeeded = true;
              }
              return 'completed';
            }
            if (cloudH.onboardingStage === 'first_quest') {
              return 'first_quest';
            }
            if (incomingOnboardingStage === 'completed' || hasHeroEarnedProgress(cloudH)) {
              return 'completed';
            }
            return undefined;
          })(),
          onboardingProfileConfigured: Boolean(cloudH.onboardingProfileConfigured ?? localH?.onboardingProfileConfigured),
          onboardingTierConfigured: Boolean(cloudH.onboardingTierConfigured ?? localH?.onboardingTierConfigured),
          activePetId: resolvedActivePet,
          fieldStamps,
          streak: Math.max(cloudH.streak || 1, localH?.streak || 1),
          stars: Math.max(cloudH.stars || 0, localH?.stars || 0),
          role: cloudH.role || localH?.role || cloudH.title || 'Brave Adventurer',
          title: cloudH.title || localH?.title || cloudH.role || 'Brave Adventurer',
          avatar: cloudH.avatar || localH?.avatar || defaultState.selectedHero.avatar,
          gameDifficulty: mergedGameDifficulty,
          equippedProfileTheme: cloudH.equippedProfileTheme || localH?.equippedProfileTheme || 'theme_dragon_emerald',
          unlockedThemes: Array.from(new Set([...(cloudH.unlockedThemes || []), ...(localH?.unlockedThemes || ['theme_dragon_emerald'])])),
          equippedGear: { ...(localH?.equippedGear || {}), ...(cloudH.equippedGear || {}) },
          equippedPetGearMap: cloudH.equippedPetGearMap || localH?.equippedPetGearMap || {},
          customGearDyesMap: cloudH.customGearDyesMap || localH?.customGearDyesMap || {},
          savedHeroCards: cloudH.savedHeroCards || localH?.savedHeroCards || [],
          screenTimeMinutes: resolve('screenTimeMinutes', num(cloudH.screenTimeMinutes), preferLocalRewards ? (localH.screenTimeMinutes ?? 45) : (cloudH.screenTimeMinutes !== undefined ? Number(cloudH.screenTimeMinutes) : (localH?.screenTimeMinutes ?? 45))),
          screenTimeUsedToday: Math.max(0, Number(resolve('screenTimeUsedToday', num(cloudH.screenTimeUsedToday), cloudH.screenTimeUsedToday !== undefined ? Number(cloudH.screenTimeUsedToday) : (localH?.screenTimeUsedToday ?? 0))) || 0),
          screenTimeUsageDate: resolve('screenTimeUsageDate', cloudH.screenTimeUsageDate, cloudH.screenTimeUsageDate ?? localH?.screenTimeUsageDate ?? ''),
          dailyMaxScreenTime: Number(resolve('dailyMaxScreenTime', num(cloudH.dailyMaxScreenTime), cloudH.dailyMaxScreenTime !== undefined ? Number(cloudH.dailyMaxScreenTime) : (localH?.dailyMaxScreenTime ?? 60))),
          bedtimeCurfew: resolve('bedtimeCurfew', cloudH.bedtimeCurfew, cloudH.bedtimeCurfew ?? localH?.bedtimeCurfew ?? '20:00'),
          screenTimeRate: Number(resolve('screenTimeRate', num(cloudH.screenTimeRate), cloudH.screenTimeRate !== undefined ? Number(cloudH.screenTimeRate) : (localH?.screenTimeRate ?? 2))),
          isScreenTimePaused: Boolean(resolve('isScreenTimePaused', cloudH.isScreenTimePaused, cloudH.isScreenTimePaused !== undefined ? Boolean(cloudH.isScreenTimePaused) : (localH?.isScreenTimePaused ?? false))),
          companionTurnsToday: Number(resolve('companionTurnsToday', num(cloudH.companionTurnsToday), cloudH.companionTurnsToday ?? localH?.companionTurnsToday ?? 0)) || 0,
          companionTurnsDate: resolve('companionTurnsDate', cloudH.companionTurnsDate, cloudH.companionTurnsDate ?? localH?.companionTurnsDate ?? ''),
          screenTimeLockMessage: resolve('screenTimeLockMessage', cloudH.screenTimeLockMessage, cloudH.screenTimeLockMessage || localH?.screenTimeLockMessage || DEFAULT_SCREEN_TIME_LOCK_MESSAGE),
          arcadeHighScores: cloudH.arcadeHighScores || localH?.arcadeHighScores || {},
          arcadeSessionHistory: (() => {
            const byKey = new Map();
            [...(localH?.arcadeSessionHistory || []), ...(cloudH.arcadeSessionHistory || [])].forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return;
              const k = `${entry.gameId || 'arcade'}_${entry.timestamp || entry.dateIso || idx}`;
              if (!byKey.has(k)) byKey.set(k, entry);
            });
            return Array.from(byKey.values())
              .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
              .slice(0, 50);
          })(),
          arcadeCoinsEarnedToday: cloudH.arcadeCoinsEarnedToday !== undefined ? Number(cloudH.arcadeCoinsEarnedToday) : (localH?.arcadeCoinsEarnedToday ?? 0),
          arcadeCoinsLastDate: cloudH.arcadeCoinsLastDate || localH?.arcadeCoinsLastDate || '',
          inventory: Array.from(new Set([...(localH?.inventory || []), ...(cloudH.inventory || [])])).filter(id => !deletedCustomItemIdsSet.has(id)),
          dentalBadges: Array.from(new Set(['enamel_guardian', ...(localH?.dentalBadges || []), ...(cloudH.dentalBadges || [])])),
          unlockedTrophyIds: Array.from(new Set(['rookie_hero_crest', ...(localH?.unlockedTrophyIds || []), ...(cloudH.unlockedTrophyIds || [])])),
          colosseumBossesDefeated: Array.from(new Set([...(localH?.colosseumBossesDefeated || []), ...(cloudH.colosseumBossesDefeated || [])])),
          featuredTrophyIds: Array.isArray(cloudH.featuredTrophyIds)
            ? [...cloudH.featuredTrophyIds]
            : (Array.isArray(localH?.featuredTrophyIds) ? [...localH.featuredTrophyIds] : ['rookie_hero_crest']),
          dentalBattleHistory: (() => {
            const byId = new Map();
            [...(localH?.dentalBattleHistory || []), ...(cloudH.dentalBattleHistory || [])].forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return;
              const k = entry.id || `${entry.bossId || 'boss'}_${entry.timestamp || entry.dateIso || idx}`;
              if (!byId.has(k)) byId.set(k, entry);
            });
            return Array.from(byId.values())
              .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
              .slice(0, 100);
          })(),
          cleanseAlbum: (() => {
            const localAlbum = (localH?.cleanseAlbum && typeof localH.cleanseAlbum === 'object') ? localH.cleanseAlbum : {};
            const cloudAlbum = (cloudH.cleanseAlbum && typeof cloudH.cleanseAlbum === 'object') ? cloudH.cleanseAlbum : {};
            const mergedAlbum = {};
            const bossKeys = new Set([...Object.keys(localAlbum), ...Object.keys(cloudAlbum)]);
            bossKeys.forEach((bId) => {
              const l = localAlbum[bId] || {};
              const c = cloudAlbum[bId] || {};
              const lMs = (typeof l.bestSpeedScrubMs === 'number' && l.bestSpeedScrubMs > 0) ? l.bestSpeedScrubMs : null;
              const cMs = (typeof c.bestSpeedScrubMs === 'number' && c.bestSpeedScrubMs > 0) ? c.bestSpeedScrubMs : null;
              const bestSpeedScrubMs = (lMs !== null && cMs !== null) ? Math.min(lMs, cMs) : (lMs ?? cMs);
              const lAt = l.lastCleansedAt || '';
              const cAt = c.lastCleansedAt || '';
              mergedAlbum[bId] = {
                cleansedCount: Math.max(Number(l.cleansedCount) || 0, Number(c.cleansedCount) || 0),
                bestSpeedScrubMs,
                bestSpeedScrubMultiplier: Math.max(Number(l.bestSpeedScrubMultiplier) || 1, Number(c.bestSpeedScrubMultiplier) || 1),
                bestCadence: Math.max(Number(l.bestCadence) || 0, Number(c.bestCadence) || 0),
                flawlessCount: Math.max(Number(l.flawlessCount) || 0, Number(c.flawlessCount) || 0),
                lastCleansedAt: cAt > lAt ? cAt : (lAt || cAt || null)
              };
            });
            return mergedAlbum;
          })(),
          brushStreakData: (() => {
            const l = (localH?.brushStreakData && typeof localH.brushStreakData === 'object') ? localH.brushStreakData : {};
            const c = (cloudH.brushStreakData && typeof cloudH.brushStreakData === 'object') ? cloudH.brushStreakData : {};
            const lDate = l.lastDate || '';
            const cDate = c.lastDate || '';
            const lCount = Math.max(Number(l.count) || 0, Number(localH?.brushStreak) || 0);
            const cCount = Math.max(Number(c.count) || 0, Number(cloudH.brushStreak) || 0);
            let count = Math.max(lCount, cCount);
            if (lDate && cDate && lDate !== cDate) {
              const lMs = Date.parse(`${lDate}T00:00:00Z`);
              const cMs = Date.parse(`${cDate}T00:00:00Z`);
              const dayDiff = (Number.isFinite(lMs) && Number.isFinite(cMs))
                ? Math.round(Math.abs(lMs - cMs) / 86400000)
                : 999;
              if (dayDiff <= 1) {
                const olderCount = lDate < cDate ? lCount : cCount;
                const newerCount = lDate > cDate ? lCount : cCount;
                count = (newerCount <= 1 && olderCount >= 1)
                  ? (olderCount + 1)
                  : Math.max(lCount, cCount);
              } else {
                count = lDate > cDate ? lCount : cCount;
              }
            }
            const pickNewer = (a, b) => ((a || '') >= (b || '') ? (a || b || null) : (b || null));
            return {
              count,
              lastDate: pickNewer(l.lastDate, c.lastDate),
              morningDate: pickNewer(l.morningDate, c.morningDate),
              eveningDate: pickNewer(l.eveningDate, c.eveningDate)
            };
          })(),
          weeklyChallenges: (() => {
            const lMap = (localH?.weeklyChallenges && typeof localH.weeklyChallenges === 'object') ? localH.weeklyChallenges : {};
            const cMap = (cloudH.weeklyChallenges && typeof cloudH.weeklyChallenges === 'object') ? cloudH.weeklyChallenges : {};
            const merged = {};
            const keys = new Set([...Object.keys(lMap), ...Object.keys(cMap)]);
            keys.forEach((wk) => {
              const l = lMap[wk] || {};
              const c = cMap[wk] || {};
              merged[wk] = {
                challengeId: c.challengeId || l.challengeId || null,
                progress: Math.max(Number(l.progress) || 0, Number(c.progress) || 0),
                target: Math.max(Number(l.target) || 0, Number(c.target) || 0) || 3,
                completed: Boolean(l.completed || c.completed),
                completedAt: l.completedAt || c.completedAt || null,
                claimedAt: l.claimedAt || c.claimedAt || null
              };
            });
            return merged;
          })(),
          bossRotationQueue: (() => {
            const validBossIds = new Set(_getHygieneBosses().map((b) => b.id));
            const rawQ = (Array.isArray(localH?.bossRotationQueue) && localH.bossRotationQueue.length > 0)
              ? localH.bossRotationQueue
              : (Array.isArray(cloudH.bossRotationQueue) ? cloudH.bossRotationQueue : []);
            return validBossIds.size > 0 ? rawQ.filter((id) => validBossIds.has(id)) : rawQ;
          })(),
          lastBossId: localH?.lastBossId || cloudH.lastBossId || null,
          lastBrushedMorning: localH?.lastBrushedMorning || cloudH.lastBrushedMorning || null,
          lastBrushedEvening: localH?.lastBrushedEvening || cloudH.lastBrushedEvening || null,
          brushStreak: (() => {
            const l = (localH?.brushStreakData && typeof localH.brushStreakData === 'object') ? localH.brushStreakData : {};
            const c = (cloudH.brushStreakData && typeof cloudH.brushStreakData === 'object') ? cloudH.brushStreakData : {};
            const lDate = l.lastDate || '';
            const cDate = c.lastDate || '';
            const lCount = Math.max(Number(l.count) || 0, Number(localH?.brushStreak) || 0);
            const cCount = Math.max(Number(c.count) || 0, Number(cloudH.brushStreak) || 0);
            if (lDate && cDate && lDate !== cDate) {
              const lMs = Date.parse(`${lDate}T00:00:00Z`);
              const cMs = Date.parse(`${cDate}T00:00:00Z`);
              const dayDiff = (Number.isFinite(lMs) && Number.isFinite(cMs))
                ? Math.round(Math.abs(lMs - cMs) / 86400000)
                : 999;
              if (dayDiff <= 1) {
                const olderCount = lDate < cDate ? lCount : cCount;
                const newerCount = lDate > cDate ? lCount : cCount;
                return (newerCount <= 1 && olderCount >= 1) ? (olderCount + 1) : Math.max(lCount, cCount);
              }
              return lDate > cDate ? lCount : cCount;
            }
            return Math.max(lCount, cCount);
          })(),
          dentalHabits: {
            morningBrushDate: localH?.dentalHabits?.morningBrushDate || cloudH.dentalHabits?.morningBrushDate || null,
            bedtimeBrushDate: localH?.dentalHabits?.bedtimeBrushDate || cloudH.dentalHabits?.bedtimeBrushDate || null
          },
          hazardRotationQueue: (Array.isArray(localH?.hazardRotationQueue) && localH.hazardRotationQueue.length > 0)
            ? [...localH.hazardRotationQueue]
            : (Array.isArray(cloudH.hazardRotationQueue) ? [...cloudH.hazardRotationQueue] : []),
          lastHazardId: localH?.lastHazardId || cloudH.lastHazardId || null,
          flawlessZonesBest: Math.max(Number(localH?.flawlessZonesBest) || 0, Number(cloudH.flawlessZonesBest) || 0),
          worldMapProgress: (() => {
            const l = this._normalizeHeroWorldMapProgress(localH?.worldMapProgress);
            const c = this._normalizeHeroWorldMapProgress(cloudH.worldMapProgress);
            const hasCloudProgress = Boolean(cloudH.worldMapProgress && typeof cloudH.worldMapProgress === 'object');
            const counts = { ...l.landmarkInteractionCounts };
            Object.entries(c.landmarkInteractionCounts || {}).forEach(([k, v]) => {
              counts[k] = Math.max(Number(counts[k]) || 0, Number(v) || 0);
            });
            return {
              discoveredSecrets: Array.from(new Set([...l.discoveredSecrets, ...c.discoveredSecrets])),
              unlockedChestIds: Array.from(new Set([...l.unlockedChestIds, ...c.unlockedChestIds])),
              claimedLandmarkIds: Array.from(new Set([...l.claimedLandmarkIds, ...c.claimedLandmarkIds])),
              landmarkInteractionCounts: counts,
              season: preferLocalRewards
                ? (l.season || c.season || 'auto')
                : (hasCloudProgress ? (c.season || l.season || 'auto') : (l.season || 'auto')),
              islandTimeOverride: preferLocalRewards
                ? (l.islandTimeOverride ?? c.islandTimeOverride ?? null)
                : (hasCloudProgress && cloudH.worldMapProgress.islandTimeOverride !== undefined
                  ? cloudH.worldMapProgress.islandTimeOverride
                  : (l.islandTimeOverride ?? null)),
              bedtimeLullabyActive: preferLocalRewards
                ? Boolean(l.bedtimeLullabyActive)
                : (hasCloudProgress && cloudH.worldMapProgress.bedtimeLullabyActive !== undefined
                  ? Boolean(cloudH.worldMapProgress.bedtimeLullabyActive)
                  : Boolean(l.bedtimeLullabyActive)),
              toyBoxInteractions: {
                applesHarvested: Math.max(Number(l.toyBoxInteractions?.applesHarvested) || 0, Number(c.toyBoxInteractions?.applesHarvested) || 0),
                waterfallSplashes: Math.max(Number(l.toyBoxInteractions?.waterfallSplashes) || 0, Number(c.toyBoxInteractions?.waterfallSplashes) || 0),
                chimesPlayed: Math.max(Number(l.toyBoxInteractions?.chimesPlayed) || 0, Number(c.toyBoxInteractions?.chimesPlayed) || 0)
              }
            };
          })(),
          heroHQ: (() => {
            const hasCloudHQ = Boolean(
              (cloudH.heroHQ && typeof cloudH.heroHQ === 'object') ||
              (cloudH.hq && typeof cloudH.hq === 'object')
            );
            const l = this._normalizeHeroHQRecord(localH?.heroHQ, null, localH?.featuredTrophyIds, localH?.hq);
            const c = this._normalizeHeroHQRecord(cloudH.heroHQ, null, cloudH.featuredTrophyIds, cloudH.hq);
            const preferLocal = preferLocalRewards || !hasCloudHQ;
            const mergedHQ = {
              themeId: preferLocal ? (l.themeId || c.themeId) : (c.themeId || l.themeId),
              isNightMode: preferLocal ? Boolean(l.isNightMode) : Boolean(c.isNightMode),
              equippedFurniture: preferLocal
                ? { ...c.equippedFurniture, ...l.equippedFurniture }
                : { ...l.equippedFurniture, ...c.equippedFurniture },
              unlockedFurnitureIds: Array.from(new Set([...l.unlockedFurnitureIds, ...c.unlockedFurnitureIds])),
              featuredTrophyIds: Array.isArray(cloudH.featuredTrophyIds)
                ? [...cloudH.featuredTrophyIds]
                : (Array.isArray(localH?.featuredTrophyIds) ? [...localH.featuredTrophyIds] : ['rookie_hero_crest'])
            };
            const mergedLegacyTheme = preferLocal ? (l.hqTheme ?? c.hqTheme) : (c.hqTheme ?? l.hqTheme);
            if (mergedLegacyTheme !== undefined) {
              mergedHQ.hqTheme = mergedLegacyTheme;
            }
            return mergedHQ;
          })(),
          expeditionHistory: (() => {
            const byId = new Map();
            const merged = [...(Array.isArray(localH?.expeditionHistory) ? localH.expeditionHistory : []), ...(Array.isArray(cloudH.expeditionHistory) ? cloudH.expeditionHistory : [])];
            merged.forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return;
              const k = entry.id || `${entry.petId || 'pet'}_${entry.claimedAt || entry.endTime || idx}`;
              if (!byId.has(k)) byId.set(k, cloneJourneyValue(entry));
            });
            return Array.from(byId.values())
              .sort((a, b) => (Number(b.claimedAt || b.endTime || b.startTime) || 0) - (Number(a.claimedAt || a.endTime || a.startTime) || 0))
              .slice(0, EXPEDITION_HISTORY_CAP);
          })(),
          activeExpeditions: (() => {
            const claimedIds = new Set([
              ...(Array.isArray(localH?.expeditionHistory) ? localH.expeditionHistory : []),
              ...(Array.isArray(cloudH.expeditionHistory) ? cloudH.expeditionHistory : [])
            ].map((e) => e && e.id).filter(Boolean));
            const byId = new Map();
            const primary = preferLocalRewards
              ? (Array.isArray(localH?.activeExpeditions) ? localH.activeExpeditions : [])
              : (Array.isArray(cloudH.activeExpeditions) ? cloudH.activeExpeditions : []);
            const secondary = preferLocalRewards
              ? (Array.isArray(cloudH.activeExpeditions) ? cloudH.activeExpeditions : [])
              : (Array.isArray(localH?.activeExpeditions) ? localH.activeExpeditions : []);
            [...primary, ...secondary].forEach((exp) => {
              if (!exp || typeof exp !== 'object' || !exp.id) return;
              if (claimedIds.has(exp.id)) return;
              if (!byId.has(exp.id)) byId.set(exp.id, cloneJourneyValue(exp));
            });
            return Array.from(byId.values());
          })(),
          unlockedArtifacts: (() => {
            const byId = new Map();
            [...(Array.isArray(localH?.unlockedArtifacts) ? localH.unlockedArtifacts : []), ...(Array.isArray(cloudH.unlockedArtifacts) ? cloudH.unlockedArtifacts : [])].forEach((art, idx) => {
              if (!art) return;
              const k = typeof art === 'object' ? (art.id || `art_${idx}`) : String(art);
              if (!byId.has(k)) byId.set(k, cloneJourneyValue(art));
            });
            return Array.from(byId.values());
          })(),
          gameMasteryMap: (() => {
            const lMap = (localH?.gameMasteryMap && typeof localH.gameMasteryMap === 'object' && !Array.isArray(localH.gameMasteryMap)) ? localH.gameMasteryMap : {};
            const cMap = (cloudH.gameMasteryMap && typeof cloudH.gameMasteryMap === 'object' && !Array.isArray(cloudH.gameMasteryMap)) ? cloudH.gameMasteryMap : {};
            const merged = {};
            const keys = new Set([...Object.keys(lMap), ...Object.keys(cMap)]);
            keys.forEach((gameId) => {
              const lRaw = lMap[gameId];
              const cRaw = cMap[gameId];
              if ((lRaw === undefined || typeof lRaw === 'number') && (cRaw === undefined || typeof cRaw === 'number')) {
                merged[gameId] = Math.max(Number(lRaw) || 0, Number(cRaw) || 0);
                return;
              }
              const l = (lRaw && typeof lRaw === 'object') ? lRaw : {};
              const c = (cRaw && typeof cRaw === 'object') ? cRaw : {};
              const lAt = l.lastPlayed || '';
              const cAt = c.lastPlayed || '';
              merged[gameId] = {
                stars: Math.max(Number(l.stars) || 0, Number(c.stars) || 0),
                completedCount: Math.max(Number(l.completedCount) || 0, Number(c.completedCount) || 0),
                highScore: Math.max(Number(l.highScore) || 0, Number(c.highScore) || 0),
                lastPlayed: cAt > lAt ? cAt : (lAt || cAt || null)
              };
            });
            return merged;
          })(),
          aiQuests: (localH?.aiQuests && localH.aiQuests.length > 0)
            ? localH.aiQuests
            : (this.state.heroAiQuestsMap?.[cloudH.id]?.length > 0)
              ? this.state.heroAiQuestsMap[cloudH.id]
              : (this.state.selectedHero?.id === cloudH.id && this.state.selectedHero?.aiQuests?.length > 0)
                ? this.state.selectedHero.aiQuests
                : (cloudH?.aiQuests || [])
        };
      });

      // Also preserve any local heroes that aren't yet in incomingHeroes AND not deleted
      (this.state.heroes || []).forEach((localH) => {
        if (localH && localH.id && !deletedHeroIdsSet.has(localH.id) && !mergedHeroes.some((h) => h.id === localH.id)) {
          if (Array.isArray(localH.inventory)) {
            localH.inventory = localH.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
          }
          mergedHeroes.push(localH);
        }
      });

      if (mergedHeroes.length === 0) {
        // Guarantee at least 1 hero
        const freshHero = {
          id: 'hero_' + Date.now(),
          name: 'Little Hero',
          role: 'Brave Adventurer',
          avatar: KID_AVATARS[0]?.url || defaultState.selectedHero.avatar,
          level: 1,
          points: 0,
          coins: 0,
          tokens: 0,
          activePetId: null,
          unlockedPetIds: [],
          hasChosenStarterPet: false,
          onboardingStage: 'first_quest',
          habitatSlots: 1,
          streak: 1,
          completionRate: 100,
          gameDifficulty: 'medium',
          equippedProfileTheme: 'theme_dragon_emerald',
          unlockedThemes: ['theme_dragon_emerald'],
          equippedGear: {},
          inventory: []
        };
        mergedHeroes.push(freshHero);
      }

      this.state.heroes = mergedHeroes;

      // Update active selectedHero with matching merged data (preserve active kid on this device)
      const currentId = this.state.selectedHero?.id;
      let matchedHero = this.state.heroes.find((h) => h.id === currentId);
      if (!matchedHero) {
        matchedHero = this.state.heroes[0];
      }
      if (matchedHero) {
        const existingHeroQuests = this.state.selectedHero?.aiQuests || [];
        this.state.selectedHero = {
          ...defaultState.selectedHero,
          ...matchedHero
        };
        if ((!this.state.selectedHero.aiQuests || this.state.selectedHero.aiQuests.length === 0) && existingHeroQuests.length > 0) {
          this.state.selectedHero.aiQuests = existingHeroQuests;
        }
      }

      // Values just adopted from the cloud are not local changes.
      this.resetHeroFieldBaseline();
    }

    // 4. Pet Stats, Level/XP Progression & Gear Maps
    // petStatsMap/petLevelMap/petXpMap/petSanctuary started as single shared
    // (household-level) fields and only later grew a per-hero copy on each
    // hero object (kept in sync by section 3's merge above, and by
    // switchHero/syncSelectedHeroWithHeroes locally). The legacy flat cloud
    // copy below is no longer authoritative once a hero has their own copy
    // -- it must never clobber it, or every snapshot from ANY device would
    // reassign whichever kid's progress it happened to carry onto whichever
    // kid is currently selected here. It's only ever used to migrate data
    // saved before per-hero tracking existed.
    if (cloudData.petStatsMap) {
      this.state.petStatsMap = { ...this.state.petStatsMap, ...cloudData.petStatsMap };
      if (this.state.selectedHero && !this.state.selectedHero.petStatsMap) {
        this.state.selectedHero.petStatsMap = { ...cloudData.petStatsMap };
      }
    }
    if (cloudData.petLevelMap && typeof cloudData.petLevelMap === 'object') {
      this.state.petLevelMap = { ...this.state.petLevelMap, ...cloudData.petLevelMap };
      if (this.state.selectedHero && !this.state.selectedHero.petLevelMap) {
        this.state.selectedHero.petLevelMap = { ...cloudData.petLevelMap };
      }
    }
    if (cloudData.petXpMap && typeof cloudData.petXpMap === 'object') {
      this.state.petXpMap = { ...this.state.petXpMap, ...cloudData.petXpMap };
      if (this.state.selectedHero && !this.state.selectedHero.petXpMap) {
        this.state.selectedHero.petXpMap = { ...cloudData.petXpMap };
      }
    }
    if (cloudData.equippedGearMap) {
      this.state.equippedGearMap = { ...this.state.equippedGearMap, ...cloudData.equippedGearMap };
    }
    if (cloudData.equippedPetGear !== undefined) {
      this.state.equippedPetGear = cloudData.equippedPetGear;
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGear = cloudData.equippedPetGear;
      }
    }
    if (cloudData.equippedPetGearSlots && typeof cloudData.equippedPetGearSlots === 'object') {
      this.state.equippedPetGearSlots = { ...(this.state.equippedPetGearSlots || {}), ...cloudData.equippedPetGearSlots };
    }
    if (cloudData.equippedPetGearMap && typeof cloudData.equippedPetGearMap === 'object') {
      this.state.equippedPetGearMap = { ...(this.state.equippedPetGearMap || {}), ...cloudData.equippedPetGearMap };
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGearMap = { ...(this.state.selectedHero.equippedPetGearMap || {}), ...cloudData.equippedPetGearMap };
      }
    }
    if (cloudData.customGearDyesMap && typeof cloudData.customGearDyesMap === 'object') {
      this.state.customGearDyesMap = { ...(this.state.customGearDyesMap || {}), ...cloudData.customGearDyesMap };
      if (this.state.selectedHero) {
        this.state.selectedHero.customGearDyesMap = { ...(this.state.selectedHero.customGearDyesMap || {}), ...cloudData.customGearDyesMap };
      }
    }
    if (cloudData.savedHeroCards && Array.isArray(cloudData.savedHeroCards)) {
      this.state.savedHeroCards = cloudData.savedHeroCards;
      if (this.state.selectedHero) {
        this.state.selectedHero.savedHeroCards = cloudData.savedHeroCards;
      }
    }
    if (cloudData.petStreakShield && typeof cloudData.petStreakShield === 'object') {
      this.state.petStreakShield = { ...(this.state.petStreakShield || {}), ...cloudData.petStreakShield };
    }
    // Custom pets merge by id (local + cloud); the built-in catalog is never taken from the payload.
    if (Array.isArray(cloudData.pets) || Array.isArray(cloudData.customPets) || Array.isArray(cloudData.stateSnapshot?.customPets)) {
      this.state.customPets = mergeCustomPets(
        this.state.customPets,
        this.state.pets,
        cloudData.pets,
        cloudData.customPets,
        cloudData.stateSnapshot?.customPets
      );
      this.state.pets = buildPetList(this.state.customPets);
    }

    // 5. Living Pet Sanctuary, Hero HQ, and Hero Forge
    if (cloudData.petSanctuary && typeof cloudData.petSanctuary === 'object') {
      this.state.petSanctuary = {
        ...(this.state.petSanctuary || {}),
        ...cloudData.petSanctuary,
        petBondMap: {
          ...(this.state.petSanctuary?.petBondMap || {}),
          ...(cloudData.petSanctuary.petBondMap || {})
        },
        petNeedsMap: {
          ...(this.state.petSanctuary?.petNeedsMap || {}),
          ...(cloudData.petSanctuary.petNeedsMap || {})
        }
      };
    }
    // Legacy top-level cloud journey fields (pre-per-hero schema): migrate ONLY to
    // heroes[0] when the incoming cloud hero_0 did not already carry per-hero journey fields,
    // so they never clobber per-hero records or leak across siblings.
    const primaryHero = Array.isArray(this.state.heroes) ? this.state.heroes[0] : null;
    const cloudHero0 = primaryHero ? incomingHeroes.find((h) => h && h.id === primaryHero.id) : null;
    if (primaryHero) {
      let migratedLegacyFlat = false;
      const legacyCloudMap = cloudData.stateSnapshot?.worldAdventureMap || cloudData.worldAdventureMap;
      if (legacyCloudMap && typeof legacyCloudMap === 'object' && !cloudHero0?.worldMapProgress) {
        migratedLegacyFlat = true;
        const migrated = this._normalizeHeroWorldMapProgress(null, legacyCloudMap);
        const cur = this._normalizeHeroWorldMapProgress(primaryHero.worldMapProgress);
        const counts = { ...cur.landmarkInteractionCounts };
        Object.entries(migrated.landmarkInteractionCounts || {}).forEach(([k, v]) => {
          counts[k] = Math.max(Number(counts[k]) || 0, Number(v) || 0);
        });
        primaryHero.worldMapProgress = {
          discoveredSecrets: Array.from(new Set([...cur.discoveredSecrets, ...migrated.discoveredSecrets])),
          unlockedChestIds: Array.from(new Set([...cur.unlockedChestIds, ...migrated.unlockedChestIds])),
          claimedLandmarkIds: Array.from(new Set([...cur.claimedLandmarkIds, ...migrated.claimedLandmarkIds])),
          landmarkInteractionCounts: counts,
          season: cur.season !== 'auto' ? cur.season : migrated.season,
          islandTimeOverride: cur.islandTimeOverride ?? migrated.islandTimeOverride ?? null,
          bedtimeLullabyActive: Boolean(cur.bedtimeLullabyActive || migrated.bedtimeLullabyActive),
          toyBoxInteractions: {
            applesHarvested: Math.max(cur.toyBoxInteractions.applesHarvested, migrated.toyBoxInteractions.applesHarvested),
            waterfallSplashes: Math.max(cur.toyBoxInteractions.waterfallSplashes, migrated.toyBoxInteractions.waterfallSplashes),
            chimesPlayed: Math.max(cur.toyBoxInteractions.chimesPlayed, migrated.toyBoxInteractions.chimesPlayed)
          }
        };
      }
      if (cloudData.heroHQ && typeof cloudData.heroHQ === 'object' && !cloudHero0?.heroHQ && !cloudHero0?.hq) {
        migratedLegacyFlat = true;
        const migratedHQ = this._normalizeHeroHQRecord(null, cloudData.heroHQ, primaryHero.featuredTrophyIds);
        const curHQ = this._normalizeHeroHQRecord(primaryHero.heroHQ, null, primaryHero.featuredTrophyIds);
        primaryHero.heroHQ = {
          themeId: curHQ.themeId !== 'dino_treehouse' ? curHQ.themeId : migratedHQ.themeId,
          isNightMode: curHQ.isNightMode || migratedHQ.isNightMode,
          // Both sides are normalized with the starter pieces in every slot, so a
          // slot this device never changed must not hide the cloud's arrangement.
          equippedFurniture: (() => {
            const out = { ...migratedHQ.equippedFurniture };
            Object.entries(curHQ.equippedFurniture || {}).forEach(([slot, itemId]) => {
              if (itemId && (itemId !== DEFAULT_HERO_HQ_EQUIPPED_FURNITURE[slot] || out[slot] === undefined)) {
                out[slot] = itemId;
              }
            });
            return out;
          })(),
          unlockedFurnitureIds: Array.from(new Set([...curHQ.unlockedFurnitureIds, ...migratedHQ.unlockedFurnitureIds])),
          featuredTrophyIds: Array.from(new Set([...(curHQ.featuredTrophyIds || []), ...(migratedHQ.featuredTrophyIds || [])]))
        };
        if (curHQ.hqTheme !== undefined || migratedHQ.hqTheme !== undefined) {
          primaryHero.heroHQ.hqTheme = curHQ.hqTheme ?? migratedHQ.hqTheme;
        }
      }
      if (Array.isArray(cloudData.activeExpeditions) && cloudData.activeExpeditions.length > 0 && !Array.isArray(cloudHero0?.activeExpeditions)) {
        migratedLegacyFlat = true;
        const existingIds = new Set((primaryHero.activeExpeditions || []).map((e) => e && e.id));
        const claimedIds = new Set((primaryHero.expeditionHistory || []).map((e) => e && e.id));
        cloudData.activeExpeditions.forEach((e) => {
          if (e && e.id && !existingIds.has(e.id) && !claimedIds.has(e.id)) {
            primaryHero.activeExpeditions.push(cloneJourneyValue(e));
          }
        });
      }
      if (Array.isArray(cloudData.expeditionHistory) && cloudData.expeditionHistory.length > 0 && !Array.isArray(cloudHero0?.expeditionHistory)) {
        migratedLegacyFlat = true;
        const byId = new Map();
        [...(primaryHero.expeditionHistory || []), ...cloudData.expeditionHistory].forEach((entry, idx) => {
          if (!entry || typeof entry !== 'object') return;
          const k = entry.id || `legacy_exp_${idx}`;
          if (!byId.has(k)) byId.set(k, cloneJourneyValue(entry));
        });
        primaryHero.expeditionHistory = Array.from(byId.values()).slice(0, EXPEDITION_HISTORY_CAP);
      }
      if (Array.isArray(cloudData.unlockedArtifacts) && cloudData.unlockedArtifacts.length > 0 && !Array.isArray(cloudHero0?.unlockedArtifacts)) {
        migratedLegacyFlat = true;
        const byId = new Map();
        [...(primaryHero.unlockedArtifacts || []), ...cloudData.unlockedArtifacts].forEach((art, idx) => {
          if (!art) return;
          const k = typeof art === 'object' ? (art.id || `art_${idx}`) : String(art);
          if (!byId.has(k)) byId.set(k, cloneJourneyValue(art));
        });
        primaryHero.unlockedArtifacts = Array.from(byId.values());
      }
      if (cloudData.gameMasteryMap && typeof cloudData.gameMasteryMap === 'object' && !cloudHero0?.gameMasteryMap) {
        migratedLegacyFlat = true;
        const curMap = primaryHero.gameMasteryMap || {};
        Object.entries(cloudData.gameMasteryMap).forEach(([gameId, c]) => {
          if (typeof c === 'number') {
            const l = curMap[gameId];
            if (l === undefined || typeof l === 'number') {
              curMap[gameId] = Math.max(Number(l) || 0, c);
            }
            return;
          }
          if (!c || typeof c !== 'object') return;
          const l = (curMap[gameId] && typeof curMap[gameId] === 'object') ? curMap[gameId] : {};
          curMap[gameId] = {
            stars: Math.max(Number(l.stars) || 0, Number(c.stars) || 0),
            completedCount: Math.max(Number(l.completedCount) || 0, Number(c.completedCount) || 0),
            highScore: Math.max(Number(l.highScore) || 0, Number(c.highScore) || 0),
            lastPlayed: (c.lastPlayed || '') > (l.lastPlayed || '') ? c.lastPlayed : (l.lastPlayed || c.lastPlayed || null)
          };
        });
        primaryHero.gameMasteryMap = curMap;
      }
      const selectedIsInCloud = Boolean(
        this.state.selectedHero &&
        incomingHeroes.some((h) => h && h.id === this.state.selectedHero.id)
      );
      if (this.state.selectedHero && (this.state.selectedHero.id === primaryHero.id || (migratedLegacyFlat && !selectedIsInCloud))) {
        this.state.selectedHero.worldMapProgress = cloneJourneyValue(primaryHero.worldMapProgress);
        this.state.selectedHero.heroHQ = cloneJourneyValue(primaryHero.heroHQ);
        this.state.selectedHero.activeExpeditions = cloneJourneyValue(primaryHero.activeExpeditions);
        this.state.selectedHero.expeditionHistory = cloneJourneyValue(primaryHero.expeditionHistory);
        this.state.selectedHero.unlockedArtifacts = cloneJourneyValue(primaryHero.unlockedArtifacts);
        this.state.selectedHero.gameMasteryMap = cloneJourneyValue(primaryHero.gameMasteryMap);
      }
    }
    // Brothers and sisters keep the furniture they bought out of the old shared HQ
    // (recorded in its furnitureOwners map) when the cloud has no HQ of their own yet.
    if (cloudData.heroHQ && typeof cloudData.heroHQ === 'object' && Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach((h, idx) => {
        if (idx === 0 || !h || !h.id) return;
        const cloudH = incomingHeroes.find((c) => c && c.id === h.id);
        if (cloudH?.heroHQ || cloudH?.hq) return;
        const owned = this._legacyFurnitureOwnedBy(h.id, cloudData.heroHQ);
        if (owned.length === 0) return;
        this._ensureHeroJourneyFields(h);
        h.heroHQ.unlockedFurnitureIds = Array.from(new Set([...h.heroHQ.unlockedFurnitureIds, ...owned]));
        if (this.state.selectedHero?.id === h.id) {
          this._ensureHeroJourneyFields(this.state.selectedHero);
          this.state.selectedHero.heroHQ.unlockedFurnitureIds = [...h.heroHQ.unlockedFurnitureIds];
        }
      });
    }
    if (cloudData.heroHQ?.furnitureOwners && typeof cloudData.heroHQ.furnitureOwners === 'object') {
      if (!this.state.heroHQ) this.state.heroHQ = cloneJourneyValue(defaultState.heroHQ);
      this.state.heroHQ.furnitureOwners = {
        ...cloudData.heroHQ.furnitureOwners,
        ...(this.state.heroHQ.furnitureOwners || {})
      };
    }
    if (cloudData.heroForge && typeof cloudData.heroForge === 'object') {
      this.state.heroForge = {
        ...(this.state.heroForge || {}),
        ...cloudData.heroForge,
        customDyes: {
          ...(this.state.heroForge?.customDyes || {}),
          ...(cloudData.heroForge.customDyes || {})
        },
        craftedHistory: Array.from(new Set([
          ...(this.state.heroForge?.craftedHistory || []),
          ...(cloudData.heroForge.craftedHistory || [])
        ]))
      };
    }

    // 6. Autonomous Micro-Quests (AI Spark) & Badges/Trophies
    if (cloudData.aiQuests && Array.isArray(cloudData.aiQuests)) {
      if (cloudData.aiQuests.length > 0) {
        const localQuests = this.state.aiQuests || [];
        const cloudQuestIds = new Set(cloudData.aiQuests.map((q) => q.id));
        this.state.aiQuests = [
          ...cloudData.aiQuests,
          ...localQuests.filter((q) => !cloudQuestIds.has(q.id))
        ];

        const currentHeroId = this.state.selectedHero?.id;
        if (currentHeroId) {
          if (!this.state.heroAiQuestsMap) this.state.heroAiQuestsMap = {};
          const localHeroQuests = this.state.heroAiQuestsMap[currentHeroId] || [];
          const existingIds = new Set(localHeroQuests.map((q) => q.id));
          const toAdd = cloudData.aiQuests.filter((q) => !existingIds.has(q.id));
          if (toAdd.length > 0) {
            this.state.heroAiQuestsMap[currentHeroId] = [...localHeroQuests, ...toAdd];
          }
        }
      }
      // If cloudData.aiQuests is empty, preserve existing local active quests
    }
    if (cloudData.heroAiQuestsMap && typeof cloudData.heroAiQuestsMap === 'object') {
      if (!this.state.heroAiQuestsMap) this.state.heroAiQuestsMap = {};
      Object.entries(cloudData.heroAiQuestsMap).forEach(([hId, quests]) => {
        if (Array.isArray(quests) && quests.length > 0) {
          const localHeroQuests = this.state.heroAiQuestsMap[hId] || [];
          const cloudIds = new Set(quests.map((q) => q.id));
          this.state.heroAiQuestsMap[hId] = [
            ...quests,
            ...localHeroQuests.filter((q) => !cloudIds.has(q.id))
          ];
        }
      });
    }
    if (this.state.selectedHero) {
      const activeQuests = this.getAiQuests(this.state.selectedHero.id);
      if (activeQuests.length > 0) {
        this.state.selectedHero.aiQuests = activeQuests;
      }
    }
    if (cloudData.recentlyUnlocked && Array.isArray(cloudData.recentlyUnlocked)) {
      this.state.recentlyUnlocked = cloudData.recentlyUnlocked;
    }

    // 7. Chores, Habits, Rewards, Inventory, Rex Guardrails & Progress
    if (cloudData.taskForest && Array.isArray(cloudData.taskForest)) {
      this.state.taskForest = cloudData.taskForest;
    }
    if (cloudData.habitIslands && Array.isArray(cloudData.habitIslands)) {
      this.state.habitIslands = cloudData.habitIslands.map((h) => {
        if (!h) return h;
        const copy = { ...h };
        if (copy.coins === undefined && copy.tokens !== undefined) {
          const migratedCoins = Number(copy.tokens);
          if (Number.isFinite(migratedCoins)) copy.coins = migratedCoins;
        }
        if (copy.desc === undefined && copy.subtitle) {
          copy.desc = copy.subtitle;
        }
        return copy;
      });
    }
    if (cloudData.realLifeRewards && Array.isArray(cloudData.realLifeRewards)) {
      this.state.realLifeRewards = cloudData.realLifeRewards;
    }
    if (cloudData.digitalGear && Array.isArray(cloudData.digitalGear)) {
      const cloudById = new Map();
      const extraCloudItems = [];
      cloudData.digitalGear.forEach((d) => {
        if (!d || !d.id || deletedCustomItemIdsSet.has(d.id)) return;
        cloudById.set(d.id, d);
      });
      const defaultIds = new Set();
      const mergedGear = [];
      getDigitalRewardsCatalog().forEach((catItem) => {
        if (!catItem || !catItem.id || deletedCustomItemIdsSet.has(catItem.id)) return;
        defaultIds.add(catItem.id);
        const override = cloudById.get(catItem.id);
        mergedGear.push(override ? { ...catItem, ...override } : { ...catItem });
      });
      cloudData.digitalGear.forEach((d) => {
        if (!d || !d.id || deletedCustomItemIdsSet.has(d.id) || defaultIds.has(d.id)) return;
        extraCloudItems.push(d);
      });
      this.state.digitalGear = [...mergedGear, ...extraCloudItems];
    } else if (Array.isArray(this.state.digitalGear)) {
      this.state.digitalGear = this.state.digitalGear.filter(d => d && !deletedCustomItemIdsSet.has(d.id));
      getDigitalRewardsCatalog().forEach((catItem) => {
        if (catItem && catItem.id && !deletedCustomItemIdsSet.has(catItem.id) && !this.state.digitalGear.some(d => d.id === catItem.id)) {
          this.state.digitalGear.push({ ...catItem });
        }
      });
    }

    // Prune tombstoned custom items from in-memory DIGITAL_REWARDS_CATALOG
    const loadedDigitalCatalog = getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG;
    if (Array.isArray(loadedDigitalCatalog)) {
      for (let i = loadedDigitalCatalog.length - 1; i >= 0; i--) {
        if (deletedCustomItemIdsSet.has(loadedDigitalCatalog[i]?.id)) {
          loadedDigitalCatalog.splice(i, 1);
        }
      }
    }
    if (cloudData.parentCustomWeapons && Array.isArray(cloudData.parentCustomWeapons)) {
      this.state.parentCustomWeapons = cloudData.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
      if (Array.isArray(loadedDigitalCatalog)) {
        this.state.parentCustomWeapons.forEach(w => {
          if (w && w.id && !loadedDigitalCatalog.some(cat => cat.id === w.id)) {
            loadedDigitalCatalog.unshift(w);
          }
        });
      }
    } else if (Array.isArray(this.state.parentCustomWeapons)) {
      this.state.parentCustomWeapons = this.state.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
    } else {
      this.state.parentCustomWeapons = [];
    }
    if (cloudData.parentCustomGear && Array.isArray(cloudData.parentCustomGear)) {
      this.state.parentCustomGear = cloudData.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
      const _petGearCat = _getPetGearCatalog();
      this.state.parentCustomGear.forEach(g => {
        if (Array.isArray(loadedDigitalCatalog) && g && g.id && !loadedDigitalCatalog.some(cat => cat.id === g.id)) {
          loadedDigitalCatalog.unshift(g);
        }
        if (g && g.id && g.socket && _petGearCat[g.socket] && !_petGearCat[g.socket].some(cat => cat.id === g.id)) {
          _petGearCat[g.socket].unshift(g);
        }
      });
    } else if (Array.isArray(this.state.parentCustomGear)) {
      this.state.parentCustomGear = this.state.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
    } else {
      this.state.parentCustomGear = [];
    }
    if (cloudData.parentCustomFood && Array.isArray(cloudData.parentCustomFood)) {
      this.state.parentCustomFood = cloudData.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
      if (Array.isArray(loadedDigitalCatalog)) {
        this.state.parentCustomFood.forEach(f => {
          if (f && f.id && !loadedDigitalCatalog.some(cat => cat.id === f.id)) {
            loadedDigitalCatalog.unshift(f);
          }
        });
      }
    } else if (Array.isArray(this.state.parentCustomFood)) {
      this.state.parentCustomFood = this.state.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    } else {
      this.state.parentCustomFood = [];
    }
    if (cloudData.parentCustomFurniture && Array.isArray(cloudData.parentCustomFurniture)) {
      this.state.parentCustomFurniture = cloudData.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
      const _furnItems = _getFurnitureItems();
      this.state.parentCustomFurniture.forEach(f => {
        if (f && f.id && _furnItems.length > 0 && !_furnItems.some(cat => cat.id === f.id)) {
          _furnItems.unshift(f);
        }
        if (f && f.id && this.state.heroHQ && Array.isArray(this.state.heroHQ.unlockedFurnitureIds) && !this.state.heroHQ.unlockedFurnitureIds.includes(f.id)) {
          this.state.heroHQ.unlockedFurnitureIds.push(f.id);
        }
      });
    } else if (Array.isArray(this.state.parentCustomFurniture)) {
      this.state.parentCustomFurniture = this.state.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    } else {
      this.state.parentCustomFurniture = [];
    }
    if (cloudData.parentCustomToys && Array.isArray(cloudData.parentCustomToys)) {
      this.state.parentCustomToys = cloudData.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
    } else if (Array.isArray(this.state.parentCustomToys)) {
      this.state.parentCustomToys = this.state.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
    } else {
      this.state.parentCustomToys = [];
    }
    if (cloudData.parentCustomBosses && Array.isArray(cloudData.parentCustomBosses)) {
      this.state.parentCustomBosses = cloudData.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
      const _bosses = _getHygieneBosses();
      this.state.parentCustomBosses.forEach(b => {
        if (b && b.id && _bosses.length > 0 && !_bosses.some(cat => cat.id === b.id)) {
          _bosses.unshift(b);
        }
      });
    } else if (Array.isArray(this.state.parentCustomBosses)) {
      this.state.parentCustomBosses = this.state.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
    } else {
      this.state.parentCustomBosses = [];
    }
    if (deletedCustomItemIdsSet.size > 0) {
      const _petGearCat = _getPetGearCatalog();
      Object.keys(_petGearCat || {}).forEach((socketKey) => {
        if (Array.isArray(_petGearCat[socketKey])) {
          _petGearCat[socketKey] = _petGearCat[socketKey].filter(g => g && !deletedCustomItemIdsSet.has(g.id));
        }
      });
      const _bosses = _getHygieneBosses();
      for (let i = _bosses.length - 1; i >= 0; i--) {
        if (deletedCustomItemIdsSet.has(_bosses[i]?.id)) {
          _bosses.splice(i, 1);
        }
      }
      const _furnItems = _getFurnitureItems();
      for (let i = _furnItems.length - 1; i >= 0; i--) {
        if (deletedCustomItemIdsSet.has(_furnItems[i]?.id)) {
          _furnItems.splice(i, 1);
        }
      }
      if (this.state.equippedPetGearMap && typeof this.state.equippedPetGearMap === 'object') {
        Object.keys(this.state.equippedPetGearMap).forEach((pId) => {
          const petG = this.state.equippedPetGearMap[pId];
          if (typeof petG === 'string' && deletedCustomItemIdsSet.has(petG)) {
            delete this.state.equippedPetGearMap[pId];
          } else if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach((slot) => {
              if (deletedCustomItemIdsSet.has(petG[slot])) {
                delete petG[slot];
              }
            });
          }
        });
      }
    }
    if (cloudData.inventory && Array.isArray(cloudData.inventory)) {
      this.state.inventory = Array.from(new Set([...(this.state.inventory || []), ...cloudData.inventory])).filter(id => !deletedCustomItemIdsSet.has(id));
    } else if (Array.isArray(this.state.inventory)) {
      this.state.inventory = this.state.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
    }
    const pruneHeroTombstonedItems = (hero) => {
      if (!hero || typeof hero !== 'object') return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
      }
      if (deletedCustomItemIdsSet.has(hero.equippedWeapon)) {
        hero.equippedWeapon = 'laser_toothbrush';
      }
      if (Array.isArray(hero.equippedGear)) {
        hero.equippedGear = hero.equippedGear.filter(id => !deletedCustomItemIdsSet.has(id));
      } else if (hero.equippedGear && typeof hero.equippedGear === 'object') {
        if (deletedCustomItemIdsSet.has(hero.equippedGear.shield)) {
          delete hero.equippedGear.shield;
        }
      }
      if (Array.isArray(hero.consumables)) {
        hero.consumables = hero.consumables.filter(c => c && !deletedCustomItemIdsSet.has(c.id || c));
      } else if (hero.consumables && typeof hero.consumables === 'object') {
        Object.keys(hero.consumables).forEach((cId) => {
          if (deletedCustomItemIdsSet.has(cId)) {
            delete hero.consumables[cId];
          }
        });
      }
      if (hero.equippedPetGearMap && typeof hero.equippedPetGearMap === 'object') {
        Object.keys(hero.equippedPetGearMap).forEach((pId) => {
          const petG = hero.equippedPetGearMap[pId];
          if (typeof petG === 'string' && deletedCustomItemIdsSet.has(petG)) {
            delete hero.equippedPetGearMap[pId];
          } else if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach((slot) => {
              if (deletedCustomItemIdsSet.has(petG[slot])) {
                delete petG[slot];
              }
            });
          }
        });
      }
    };
    pruneHeroTombstonedItems(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(pruneHeroTombstonedItems);
    }
    // liveRex is per-device session state (open/connected/status/transcripts);
    // only the household-wide auto-listen preference comes from the cloud.
    const cloudLiveRex = (cloudData.liveRex && typeof cloudData.liveRex === 'object')
      ? cloudData.liveRex
      : (cloudData.stateSnapshot?.liveRex && typeof cloudData.stateSnapshot.liveRex === 'object' ? cloudData.stateSnapshot.liveRex : null);
    if (cloudLiveRex && typeof cloudLiveRex.autoListenInQuests === 'boolean') {
      this.state.liveRex = { ...(this.state.liveRex || defaultState.liveRex), autoListenInQuests: cloudLiveRex.autoListenInQuests };
    }

    // parentSettings: per-key merge. The most recent real change to each key
    // wins, whichever device made it (parentSettings.fieldStamps). Unstamped
    // keys on both sides (data from before stamps existed, or a new device
    // still on defaults) take the cloud value, as before.
    const cloudPS = (cloudData.parentSettings && typeof cloudData.parentSettings === 'object')
      ? cloudData.parentSettings
      : (cloudData.stateSnapshot?.parentSettings && typeof cloudData.stateSnapshot.parentSettings === 'object' ? cloudData.stateSnapshot.parentSettings : null);
    if (cloudPS) {
      // Anything this device changed but hasn't saved yet counts as a local change.
      this.stampParentSettingsChanges();
      const localPS = this.state.parentSettings || {};
      const ls = localPS.fieldStamps || {};
      const cs = cloudPS.fieldStamps || {};
      const merged = { ...localPS };
      const stamps = { ...ls };
      Object.keys(cloudPS).forEach((k) => {
        if (PARENT_SETTINGS_UNSTAMPED.has(k)) return;
        const l = Number(ls[k]) || 0;
        const c = Number(cs[k]) || 0;
        if (l > c) {
          if (JSON.stringify(localPS[k] ?? null) !== JSON.stringify(cloudPS[k] ?? null)) repairPushNeeded = true;
          return; // our copy is newer: keep it and repair the cloud
        }
        merged[k] = cloudPS[k];
        if (c) stamps[k] = c;
      });
      // Keys this device changed that the cloud copy doesn't have at all yet.
      Object.keys(ls).forEach((k) => {
        if (!(k in cloudPS) && (Number(ls[k]) || 0) > 0) repairPushNeeded = true;
      });
      merged.fieldStamps = stamps;
      if (typeof merged.pinConfigured !== 'boolean') {
        const mergedPin = String(merged.pin ?? '').trim();
        merged.pinConfigured = mergedPin.length > 0 && mergedPin !== '1234';
      } else if (!('pinConfigured' in cloudPS) && merged.pinConfigured === false) {
        const cloudPin = String(cloudPS.pin ?? '').trim();
        if (cloudPin.length > 0 && cloudPin !== '1234') {
          merged.pinConfigured = true;
        }
      }
      merged.storyControls = normalizeStoryControls(merged.storyControls);
      // The safety log is history: two devices' events are unioned, never overwritten.
      merged.storySafetyLog = mergeSafetyLogs(localPS.storySafetyLog, cloudPS.storySafetyLog);
      if (!Array.isArray(merged.companionPhrases) || merged.companionPhrases.length === 0) {
        merged.companionPhrases = Array.isArray(localPS.companionPhrases) && localPS.companionPhrases.length > 0
          ? localPS.companionPhrases
          : DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
      }
      this.state.parentSettings = merged;
      // Values just adopted from the cloud are not local changes.
      this.resetParentSettingsBaseline();
    }
    if (cloudData.profileThemes && Array.isArray(cloudData.profileThemes)) {
      const SAFE_THEME_CLASS_RE = /^[a-zA-Z0-9_\-/[\]#:\s]+$/;
      const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
      this.state.profileThemes = cloudData.profileThemes
        .filter((theme) => theme && typeof theme === 'object' && !Array.isArray(theme) && typeof theme.id === 'string' && theme.id.trim().length > 0)
        .map((theme) => {
          const clean = { ...theme };
          for (const classField of ['bgGradient', 'cardBorder']) {
            if (classField in clean) {
              const val = typeof clean[classField] === 'string' ? clean[classField].trim() : '';
              if (!val || !SAFE_THEME_CLASS_RE.test(val)) {
                delete clean[classField];
              } else {
                clean[classField] = val;
              }
            }
          }
          for (const colorField of ['primaryColor', 'accentColor']) {
            if (colorField in clean) {
              const val = typeof clean[colorField] === 'string' ? clean[colorField].trim() : '';
              if (!val || !SAFE_HEX_COLOR_RE.test(val)) {
                delete clean[colorField];
              } else {
                clean[colorField] = val;
              }
            }
          }
          return clean;
        });
    }
    if (cloudData.gameProgress && typeof cloudData.gameProgress === 'object') {
      const localProgressMap = this.state.gameProgress && typeof this.state.gameProgress === 'object'
        ? this.state.gameProgress
        : {};
      const mergedProgress = { ...localProgressMap };
      for (const [hid, localHeroProg] of Object.entries(localProgressMap)) {
        if (!(hid in cloudData.gameProgress) && _hasNonDefaultHeroProgress(localHeroProg)) {
          repairPushNeeded = true;
        }
      }
      for (const [hid, remoteHeroProg] of Object.entries(cloudData.gameProgress)) {
        if (!remoteHeroProg || typeof remoteHeroProg !== 'object') continue;
        const localHeroProg = mergedProgress[hid];
        if (!localHeroProg || typeof localHeroProg !== 'object') {
          mergedProgress[hid] = normalizeHeroProgress(remoteHeroProg);
        } else {
          const { merged, localRetainedNewer } = mergeHeroGameProgress(localHeroProg, remoteHeroProg);
          mergedProgress[hid] = merged;
          if (localRetainedNewer) {
            repairPushNeeded = true;
          }
        }
      }
      this.state.gameProgress = mergedProgress;
    }

    // 8. Smart Merge Completion & Ledger Logs (Prevents dropped concurrent logs across devices)
    if (cloudData.taskCompletionLogs && Array.isArray(cloudData.taskCompletionLogs)) {
      const logMap = new Map();
      (this.state.taskCompletionLogs || []).forEach((log) => {
        if (log && log.id) logMap.set(log.id, log);
      });
      const cloudLogIds = new Set(cloudData.taskCompletionLogs.filter((l) => l && l.id).map((l) => l.id));
      // A log id this device knows about but the cloud snapshot doesn't means
      // this whole-array field was overwritten by another device's concurrent
      // write (e.g. two kids completing tasks on separate devices moments
      // apart -- Firestore {merge:true} replaces an array field wholesale, it
      // doesn't union its entries). We recover it locally below, but unless we
      // also push it back, the cloud (and every other device reading only the
      // cloud, like the Parent Portal) never learns it exists until some
      // unrelated save happens to carry it along.
      logMap.forEach((log, id) => { if (!cloudLogIds.has(id)) repairPushNeeded = true; });
      cloudData.taskCompletionLogs.forEach((log) => {
        if (log && log.id) {
          const existing = logMap.get(log.id);
          // A resolved (approved/rejected) log is terminal -- an older cloud
          // snapshot that still shows 'pending' for this same log id (e.g.
          // pushed by another device, or an earlier in-flight push of our
          // own, before this device's approval happened) must never regress
          // it back to pending. Without this guard the approval "reappears"
          // exactly like the request in pendingApprovals it's tied to.
          const existingResolved = existing && (existing.status === 'approved' || existing.status === 'rejected');
          const incomingResolved = log.status === 'approved' || log.status === 'rejected';
          if (existingResolved && !incomingResolved) {
            logMap.set(log.id, existing);
            repairPushNeeded = true;
          } else {
            logMap.set(log.id, { ...(existing || {}), ...log });
          }
        }
      });
      this.state.taskCompletionLogs = Array.from(logMap.values())
        .sort((a, b) => (new Date(b.completedAt || b.timestamp || 0).getTime()) - (new Date(a.completedAt || a.timestamp || 0).getTime()))
        .slice(0, 300);
    }
    if (cloudData.taskLedgerLogs && Array.isArray(cloudData.taskLedgerLogs)) {
      const ledgerMap = new Map();
      (this.state.taskLedgerLogs || []).forEach((log) => {
        if (log && log.id) ledgerMap.set(log.id, log);
      });
      const cloudLedgerIds = new Set(cloudData.taskLedgerLogs.filter((l) => l && l.id).map((l) => l.id));
      ledgerMap.forEach((log, id) => { if (!cloudLedgerIds.has(id)) repairPushNeeded = true; });
      cloudData.taskLedgerLogs.forEach((log) => {
        if (log && log.id) {
          const existing = ledgerMap.get(log.id);
          ledgerMap.set(log.id, { ...(existing || {}), ...log });
        }
      });
      this.state.taskLedgerLogs = Array.from(ledgerMap.values())
        .sort((a, b) => (new Date(b.timestamp || b.date || 0).getTime()) - (new Date(a.timestamp || a.date || 0).getTime()))
        .slice(0, 300);
    }

    // 9. Approvals Queue (Authoritative Cloud with In-Flight Local Preservation)
    // Union every device's record of already-resolved requests first, so a
    // resolution made anywhere is known here before the queue is merged.
    if (Array.isArray(cloudData.resolvedApprovals)) {
      this.state.resolvedApprovals = mergeResolvedApprovals(this.state.resolvedApprovals, cloudData.resolvedApprovals);
    }
    if (cloudData.pendingApprovals !== undefined && Array.isArray(cloudData.pendingApprovals)) {
      if (!this._confirmedCloudApprovalIds) {
        this._confirmedCloudApprovalIds = new Set();
      }
      cloudData.pendingApprovals.forEach((c) => {
        if (c && c.id) this._confirmedCloudApprovalIds.add(c.id);
      });

      // A request is resolved if any device approved/rejected it -- either via
      // the synced resolvedApprovals list (covers every request type,
      // including reward redemptions, which have no completion log) or via
      // its task completion log.
      const resolvedIds = new Set((this.state.resolvedApprovals || []).map((e) => e.id));
      (this.state.taskCompletionLogs || [])
        .filter((l) => l.status === 'approved' || l.status === 'rejected')
        .forEach((l) => resolvedIds.add(l.approvalRequestId || l.id));

      const unconfirmedLocal = (this.state.pendingApprovals || []).filter((localReq) => {
        if (!localReq || !localReq.id) return false;
        if (resolvedIds.has(localReq.id)) return false;
        const inCloud = cloudData.pendingApprovals.some((c) => c.id === localReq.id);
        if (inCloud) return false;
        // Zero-drop guarantee: NEVER drop an unresolved local pending approval, regardless of whether it was previously seen in cloud!
        return true;
      });
      // The cloud list can still hold a request that's already resolved: it
      // was re-saved by a device (or an in-flight push) from before the
      // approval. Never let that bring it back -- and push our corrected
      // queue so the cloud stops carrying it.
      const freshCloudPending = cloudData.pendingApprovals.filter((c) => c && c.id && !resolvedIds.has(c.id));
      if (freshCloudPending.length !== cloudData.pendingApprovals.length) {
        repairPushNeeded = true;
      }
      if (unconfirmedLocal.length > 0) {
        repairPushNeeded = true;
      }
      this.state.pendingApprovals = this.deduplicatePendingApprovals([...freshCloudPending, ...unconfirmedLocal]);
    }

    // Ensure rejected / needs-redo tasks across habitIslands and taskForest are uncompleted
    const currentHeroId = this.state.selectedHero?.id || 'hero_1';
    (this.state.taskCompletionLogs || []).forEach(log => {
      if (log && log.status === 'rejected' && log.heroId === currentHeroId && log.taskId && !this.isTaskPendingApproval(log.taskId, currentHeroId)) {
        const aliases = this.getTaskAliasGroup(log.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
          }
        });
      }
    });

    // 10. Linked Devices Presence Tracking & Revocations
    if (cloudData.devices && typeof cloudData.devices === 'object') {
      this.state.devices = { ...cloudData.devices };
      const now = Date.now();
      const activeDevs = Object.entries(this.state.devices).filter(([, dev]) => {
        if (!dev) return false;
        if (dev.revoked) return false;
        if (!dev.lastSeen) return true;
        return now - new Date(dev.lastSeen).getTime() < 86400000 * 7;
      });
      this.state.household.linkedDevices = Math.max(1, activeDevs.length);
    }
    if (cloudData.revokedDeviceIds && Array.isArray(cloudData.revokedDeviceIds)) {
      this.state.revokedDeviceIds = Array.from(new Set([
        ...(this.state.revokedDeviceIds || []),
        ...cloudData.revokedDeviceIds
      ]));
    }

    // Unconditionally reconcile catalogs & per-kid hygiene fields/mirrors after cloud merge
    this.reconcileCatalogsAndHeroFields(this.state);

    // Monotonically reconcile onboardingStage from local state, incoming cloud stage, and hydrated progress.
    // Persist immediately only on the one-time first_quest -> completed transition or if a local save was
    // already pending; otherwise debounce cloud hydration writes.
    const promotedOnboarding = this.reconcileOnboardingStage({ incomingStage: incomingOnboardingStage, persist: true });
    if (promotedOnboarding) {
      this._localSavePending = false;
    } else if (this._localSavePending) {
      this.flushPendingLocalSave();
    } else {
      // Persist hydrated cloud state via debounced idle write (flushes immediately on visibilitychange/pagehide)
      this._scheduleDomainListPersist();
    }

    // The cloud copy was stale somewhere -- a hero field older than ours, or a
    // request that's already resolved (another device re-saved an old copy).
    // Push ours back so every device and the cloud converge.
    // On the ledger, kids' balances and profiles live on the server and the
    // household copy of the kids is never pushed, so it always looks older than
    // ours: a repair push would never fix it and two open devices would answer
    // each other's push forever. Only a legacy household repairs.
    if (repairPushNeeded && isLegacyLedger() && typeof this.syncService?.pushStateToCloud === 'function') {
      this.syncService.pushStateToCloud(true);
    }

    // Notify subscribers and trigger immediate UI re-render
    this.notify();
  }

  // --- HERO HQ & SUPERHERO HIDEOUT STUDIO ACTIONS ---
  setHQTheme(themeId) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const theme = getHQTheme(themeId);
    hero.heroHQ.themeId = theme.id;
    this.syncActiveHeroMirrorsToState();
    Sound.sparkle();
    this.saveState();
    return theme;
  }

  toggleHQNightMode(forceState = null) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    hero.heroHQ.isNightMode = forceState !== null ? Boolean(forceState) : !hero.heroHQ.isNightMode;
    this.syncActiveHeroMirrorsToState();
    Sound.lightSwitch();
    this.saveState();
    return hero.heroHQ.isNightMode;
  }

  equipHQFurniture(slot, furnitureId) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const item = getFurnitureItem(furnitureId);
    if (!item) return false;

    const heroId = hero?.id || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || null;
    if (!this.isHQFurnitureOwnedByHero(heroId, furnitureId)) {
      return false;
    }

    hero.heroHQ.equippedFurniture[slot] = furnitureId;
    if (!isLegacyLedger() && heroId) {
      const profile = walletService.getHeroProfile(heroId);
      if (profile) {
        if (!profile.hq || typeof profile.hq !== 'object') {
          profile.hq = { activeTheme: hero.heroHQ.themeId || DEFAULT_HQ_THEME_ID, placedFurniture: {} };
        }
        if (!profile.hq.placedFurniture || typeof profile.hq.placedFurniture !== 'object') {
          profile.hq.placedFurniture = {};
        }
        profile.hq.placedFurniture[slot] = furnitureId;
      }
    }
    this.syncActiveHeroMirrorsToState();
    Sound.placeFurniture();
    this.saveState();
    return true;
  }

  _recordFurnitureOwner(itemId, heroId) {
    if (!itemId) return;
    const ownerId = heroId || this.state.selectedHero?.id;
    if (!ownerId) return;
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    if (!this.state.heroHQ.furnitureOwners || typeof this.state.heroHQ.furnitureOwners !== 'object') {
      this.state.heroHQ.furnitureOwners = {};
    }
    if (!this.state.heroHQ.furnitureOwners[itemId]) {
      this.state.heroHQ.furnitureOwners[itemId] = ownerId;
    }
  }

  unlockHQFurniture(furnitureId, autoEquip = true) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const item = getFurnitureItem(furnitureId);
    if (!item) return { success: false, reason: 'Item not found' };

    const heroId = hero?.id || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || null;
    if (this.isHQFurnitureOwnedByHero(heroId, furnitureId)) {
      if (autoEquip && item.slot) {
        this.equipHQFurniture(item.slot, furnitureId);
      }
      return { success: true, reason: 'Already unlocked' };
    }

    const currentCoins = Number(this.getHeroBalance(heroId, CURRENCIES.HABIT_TOKENS)) || 0;
    const cost = Number(item.costCoins ?? item.cost ?? 0) || 0;

    if (cost > 0 && currentCoins < cost) {
      Sound.pop();
      return { success: false, reason: `Need ${cost - currentCoins} more ${COINS} 🪙` };
    }

    if (cost > 0 && hero) {
      hero.coins = Math.max(0, currentCoins - cost);
    }

    if (!hero.heroHQ.unlockedFurnitureIds.includes(furnitureId)) {
      hero.heroHQ.unlockedFurnitureIds.push(furnitureId);
    }
    this._recordFurnitureOwner(furnitureId, heroId);
    if (autoEquip && item.slot) {
      hero.heroHQ.equippedFurniture[item.slot] = furnitureId;
      if (!isLegacyLedger() && heroId) {
        const profile = walletService.getHeroProfile(heroId);
        if (profile) {
          if (!profile.hq || typeof profile.hq !== 'object') {
            profile.hq = { activeTheme: hero.heroHQ.themeId || DEFAULT_HQ_THEME_ID, placedFurniture: {} };
          }
          if (!profile.hq.placedFurniture || typeof profile.hq.placedFurniture !== 'object') {
            profile.hq.placedFurniture = {};
          }
          profile.hq.placedFurniture[item.slot] = furnitureId;
        }
      }
    }
    this.syncActiveHeroMirrorsToState();

    Sound.fanfare();
    Sound.placeFurniture();
    try {
      confetti({
        particleCount: 75,
        spread: 80,
        origin: { y: 0.6 }
      });
    } catch (e) {
      ignoreExpectedError('reward claim confetti skipped when canvas unavailable', e);
    }

    this.showReward(
      `Unlocked: ${item.name}!`,
      `Your new ${item.name} is ready in Hero HQ!\n🪙 Spent ${cost} ${COINS}. Tap to interact anytime!`,
      cost,
      25,
      item.emoji,
      'place'
    );

    this.saveState();
    return { success: true, item };
  }

  setFeaturedTrophy(slotIndex, trophyId) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const baseList = Array.isArray(hero?.featuredTrophyIds)
      ? hero.featuredTrophyIds
      : (Array.isArray(hero?.heroHQ?.featuredTrophyIds) ? hero.heroHQ.featuredTrophyIds : ['rookie_hero_crest']);
    const list = [...baseList];
    while (list.length < 4) {
      list.push(null);
    }
    if (slotIndex >= 0 && slotIndex < 4) {
      list[slotIndex] = trophyId;
    }
    if (hero) {
      hero.featuredTrophyIds = [...list];
      hero.heroHQ.featuredTrophyIds = [...list];
      const match = (this.state.heroes || []).find((h) => h && h.id === hero.id);
      if (match && match !== hero) {
        match.featuredTrophyIds = [...list];
        if (match.heroHQ && typeof match.heroHQ === 'object') {
          match.heroHQ.featuredTrophyIds = [...list];
        }
      }
    }
    this.syncActiveHeroMirrorsToState();
    Sound.sparkle();
    this.saveState();
    return true;
  }

  setHQRedecorateDrawer(isOpen, activeCategory = null) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    this.state.heroHQ.redecorateDrawerOpen = Boolean(isOpen);
    if (activeCategory) {
      this.state.heroHQ.redecorateActiveCategory = activeCategory;
    }
    Sound.whoosh();
    this.saveState();
  }

  getHQStats() {
    const heroHQ = this.getHeroHQ();
    const theme = getHQTheme(heroHQ.themeId || heroHQ.activeTheme);
    const trophies = getTrophiesForDisplay(this.state);
    const unlockedCount = (heroHQ.unlockedFurnitureIds || []).length;
    const totalFurnitureCount = _getFurnitureItems().length;
    return {
      theme,
      themeId: heroHQ.themeId || heroHQ.activeTheme,
      isNightMode: Boolean(heroHQ.isNightMode),
      equippedFurniture: heroHQ.equippedFurniture || heroHQ.placedFurniture || {},
      unlockedCount,
      totalFurnitureCount,
      trophiesCount: trophies.length,
      coins: this.state.selectedHero?.coins || 0
    };
  }

  checkHQMilestoneUnlocks() {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const unlocked = new Set(hero.heroHQ.unlockedFurnitureIds || []);
    const newlyUnlocked = [];

    const brushStreak = this.state.brushStreak || hero?.streak || 0;
    const choreCount = (this.state.choresCompletedCount || 0) + (this.state.taskCompletionLogs?.length || 0);
    const danceCount = this.getMovementStats(hero?.id).totalSessions || 0;
    const expCount = hero.expeditionHistory?.length || 0;
    const bossDefeatCount = (this.state.dentalBattleHistory?.length || 0) + (this.state.hygieneBattle?.bossesDefeated?.length || 0);
    const learningStars = this.state.learningGames?.totalStars || 0;
    const masteryMap = hero.gameMasteryMap || {};

    _getFurnitureItems().forEach(item => {
      if (unlocked.has(item.id)) return;
      if (!item.milestoneRequirement) return;

      let qualifies = false;
      switch (item.milestoneRequirement) {
        case '3_day_brush_streak':
          qualifies = brushStreak >= 3;
          break;
        case '4_day_brush_streak':
          qualifies = brushStreak >= 4;
          break;
        case '5_day_brush_streak':
          qualifies = brushStreak >= 5;
          break;
        case '7_day_brush_streak':
          qualifies = brushStreak >= 7;
          break;
        case '5_chores_completed':
          qualifies = choreCount >= 5;
          break;
        case '10_chores_completed':
          qualifies = choreCount >= 10;
          break;
        case '15_chores_completed':
          qualifies = choreCount >= 15;
          break;
        case 'dance_party_1':
          qualifies = danceCount >= 1;
          break;
        case 'dance_party_2':
          qualifies = danceCount >= 2;
          break;
        case 'pet_expedition_1':
          qualifies = expCount >= 1;
          break;
        case 'pet_expedition_2':
          qualifies = expCount >= 2;
          break;
        case 'pet_level_5':
          qualifies = (hero?.level || 1) >= 5;
          break;
        case 'learning_streak_3':
          qualifies = learningStars >= 3;
          break;
        case 'learning_streak_5':
          qualifies = learningStars >= 5;
          break;
        case 'learning_math_1':
          qualifies = Boolean(this.state.learningGames?.mathPassed || masteryMap?.math);
          break;
        case 'learning_science_1':
          qualifies = Boolean(this.state.learningGames?.sciencePassed || masteryMap?.science);
          break;
        case 'boss_defeat_1':
          qualifies = bossDefeatCount >= 1;
          break;
        case 'boss_defeat_3':
          qualifies = bossDefeatCount >= 3;
          break;
        case 'boss_cavity_king':
          qualifies = Boolean(this.state.dentalBadges?.includes('cavity_crusher') || this.state.hygieneBattle?.sugarfangDefeated);
          break;
        default:
          break;
      }

      if (qualifies) {
        hero.heroHQ.unlockedFurnitureIds.push(item.id);
        this._recordFurnitureOwner(item.id, hero?.id);
        unlocked.add(item.id);
        newlyUnlocked.push(item);
      }
    });

    if (newlyUnlocked.length > 0) {
      this.syncActiveHeroMirrorsToState();
      this.saveState();
    }
    return newlyUnlocked;
  }

  // =========================================================================
  // 3D HYGIENE BOSS BLASTER COLOSSEUM METHODS
  // =========================================================================

  // Draws this kid's next toothbrush-battle boss from a persisted, per-kid
  // shuffle-bag across all HYGIENE_BOSSES IDs so every boss rotates cleanly
  // without repeating the immediately preceding session's boss. Deliberately
  // does NOT call saveState() or notify() so synchronous callers never re-trigger
  // render loops.
  drawNextHygieneBossId(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const heroInArray = (this.state.heroes || []).find((h) => h && h.id === targetHeroId);
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const hero = heroInArray || selectedMatch || this.state.selectedHero || {};

    const validIds = _getHygieneBosses().map((b) => b.id).filter(Boolean);
    const validSet = new Set(validIds);
    let queue = Array.isArray(hero.bossRotationQueue)
      ? Array.from(new Set(hero.bossRotationQueue.filter((id) => validSet.has(id))))
      : [];

    const buildFreshBag = () => {
      const ids = [...validIds];
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      if (hero.lastBossId && ids[0] === hero.lastBossId && ids.length > 1) {
        [ids[0], ids[1]] = [ids[1], ids[0]];
      }
      return ids;
    };

    if (queue.length === 0) {
      queue = buildFreshBag();
    } else if (hero.lastBossId && queue[0] === hero.lastBossId) {
      const altIdx = queue.findIndex((id) => id !== hero.lastBossId);
      if (altIdx > 0) {
        [queue[0], queue[altIdx]] = [queue[altIdx], queue[0]];
      } else if (validIds.length > 1) {
        queue = buildFreshBag();
      }
    }

    const nextId = queue.shift() || validIds[0] || 'sugar_bandit';
    hero.bossRotationQueue = queue;
    hero.lastBossId = nextId;

    if (heroInArray && heroInArray !== hero) {
      heroInArray.bossRotationQueue = [...queue];
      heroInArray.lastBossId = nextId;
    }
    if (selectedMatch && selectedMatch !== hero) {
      selectedMatch.bossRotationQueue = [...queue];
      selectedMatch.lastBossId = nextId;
    }
    return nextId;
  }

  // Draws this kid's next toothbrush-battle sugar hazard from a persisted,
  // per-kid shuffle-bag of all 7 SUGAR_ATTACK_HAZARDS ids, so they cycle
  // through every hazard before any repeat (instead of a flat random pick
  // that can repeat the same hazard several battles in a row over a week).
  // Returns a hazard id; look it up via getSugarHazardById(). Deliberately
  // does NOT call saveState()/notify() -- this is called from inside
  // renderBattleView() itself as a defensive fallback, and notifying
  // subscribers synchronously mid-render would re-trigger a render pass
  // (an infinite-loop class of bug this app already has a regression test
  // for). The mutation still lands on the in-memory hero object immediately
  // and rides along on whatever the next real saveState() call persists.
  drawNextSugarHazardId(heroId) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero.hazardRotationQueue || hero.hazardRotationQueue.length === 0) {
      const ids = _getSugarAttackHazards().map(h => h.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      // Avoid repeating the just-used hazard right across the reshuffle boundary.
      if (hero.lastHazardId && ids[0] === hero.lastHazardId && ids.length > 1) {
        [ids[0], ids[1]] = [ids[1], ids[0]];
      }
      hero.hazardRotationQueue = ids;
    }
    const nextId = hero.hazardRotationQueue.shift();
    hero.lastHazardId = nextId;
    return nextId;
  }

  getBossColosseumState() {
    if (!this.state.bossColosseum) {
      this.state.bossColosseum = {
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
        isDefeatModalOpen: false,
        defeatInfo: null,
        bossesDefeated: [],
        showPipCam: true
      };
    }
    return this.state.bossColosseum;
  }

  getColosseumPhaseHpFloor(maxHp = 100, secondsRemaining = 120, totalDuration = 120) {
    if (secondsRemaining <= 0) return 0;
    const dur = Math.max(1, totalDuration || 120);
    const timeRatio = Math.max(0, Math.min(1, secondsRemaining / dur));
    if (timeRatio > 0.75) return Math.max(1, Math.ceil(maxHp * 0.75));
    if (timeRatio > 0.50) return Math.max(1, Math.ceil(maxHp * 0.50));
    if (timeRatio > 0.25) return Math.max(1, Math.ceil(maxHp * 0.25));
    if (timeRatio > 0.083) return Math.max(1, Math.ceil(maxHp * 0.10));
    return 1;
  }

  initColosseumBattle(bossId = 'sugar_bandit', durationSec = 120, skipNotify = false) {
    const col = this.getBossColosseumState();
    const boss = getHygieneBoss(bossId) || _getHygieneBosses()[0];
    col.activeBossId = boss.id;
    col.maxHp = boss.maxHp || 100;
    col.currentHp = col.maxHp;
    col.totalDuration = durationSec || 120;
    col.secondsRemaining = durationSec || 120;
    col.maxShieldHp = boss.shieldHp || 6;
    col.shieldHp = col.maxShieldHp;
    col.isShieldActive = false;
    col.shieldMilestonesTriggered = { 90: false, 30: false };
    col.ammoTank = 100;
    
    // Calculate Chore Supernova charge based on real chores completed
    const choresDone = (this.state.choresCompletedCount || 0) + (this.state.taskCompletionLogs?.length || 0);
    const brushStreak = this.state.selectedHero?.streak || 1;
    col.choreSupernovaCharge = Math.min(100, Math.max(30, choresDone * 20 + brushStreak * 10));

    col.isDeflecting = false;
    col.comboCount = 0;
    col.enamelCleanPercent = 0;
    col.isVictoryModalOpen = false;
    col.victoryReward = null;
    col.hasAwardedVictory = false;
    col.isDefeatModalOpen = false;
    col.defeatInfo = null;
    this.saveState(false, skipNotify);
    return col;
  }

  updateColosseumTimer(secondsRemaining, totalDuration = 120, skipNotify = true) {
    const col = this.getBossColosseumState();
    col.secondsRemaining = secondsRemaining;
    col.totalDuration = totalDuration;

    if (secondsRemaining <= 0) {
      col.currentHp = 0;
      col.isShieldActive = false;
      col.enamelCleanPercent = 100;
    } else {
      const timeRatio = Math.max(0, secondsRemaining / (totalDuration || 120));
      // 5-stage phase-gated HP floor aligned with DENTAL_QUADRANTS (75% / 50% / 25% / 10% / 1)
      const minHpFloor = this.getColosseumPhaseHpFloor(col.maxHp, secondsRemaining, totalDuration);
      col.currentHp = Math.max(minHpFloor, col.currentHp);
      col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

      // Trigger shield milestones offset slightly from quadrant boundaries (72% / 22% time)
      // to avoid same-tick voice cancellations against Q2 (75%) and Q4 (25%) transitions
      const hpPercent = Math.round((col.currentHp / col.maxHp) * 100);
      if ((hpPercent <= 90 || timeRatio <= 0.72) && !col.shieldMilestonesTriggered[90]) {
        col.shieldMilestonesTriggered[90] = true;
        col.isShieldActive = true;
        col.shieldHp = col.maxShieldHp;
      } else if ((hpPercent <= 30 || timeRatio <= 0.22) && !col.shieldMilestonesTriggered[30]) {
        col.shieldMilestonesTriggered[30] = true;
        col.isShieldActive = true;
        col.shieldHp = col.maxShieldHp;
      }
    }
    if (!skipNotify) {
      this.notify();
    }
  }

  fireColosseumBlaster(customDamage = null, chargeGain = 4, skipNotify = false) {
    const col = this.getBossColosseumState();
    // Do not hit if battle is already concluded at 0s
    if (col.secondsRemaining !== undefined && col.secondsRemaining <= 0) return { hit: false, defeated: true };

    const hero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const equipped = (hero && activePet && hero.equippedPetGearMap) ? (hero.equippedPetGearMap[activePet.id] || {}) : {};
    const buffs = calculateActiveGearBuffs(equipped);

    // Duration-normalized damage with capped gear multiplier (<= 1.5x)
    const dur = Math.max(30, col.totalDuration || 120);
    const defaultShotBase = (col.maxHp || 100) / (dur * 0.95);
    const cappedGearMult = Math.min(1.5, Math.max(1.0, buffs.damageMultiplier || 1.0));
    const bonusDamage = (typeof customDamage === 'number' && Number.isFinite(customDamage))
      ? Math.max(0.25, customDamage)
      : Number((defaultShotBase * cappedGearMult).toFixed(2));

    col.comboCount = (col.comboCount || 0) + 1;

    let shieldBroken = false;
    // Damage shield or boss HP
    if (col.isShieldActive && col.shieldHp > 0) {
      col.shieldHp = Math.max(0, col.shieldHp - 1);
      if (col.shieldHp === 0) {
        col.isShieldActive = false;
        shieldBroken = true;
        if (typeof Sound?.shieldShatter === 'function') Sound.shieldShatter();
        else if (typeof Sound?.sparkle === 'function') Sound.sparkle();
      }
    } else {
      // Phase-gated HP floor keeps boss alive until 0 seconds remain
      const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
      const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
      col.currentHp = Math.max(minHp, Number((col.currentHp - bonusDamage).toFixed(2)));
    }

    // Charge Foam Power / Chore Supernova from active brushing
    if (chargeGain > 0) {
      col.choreSupernovaCharge = Math.min(100, (col.choreSupernovaCharge || 0) + chargeGain);
    }

    // Update clean enamel percentage
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    // Check shield milestones (at 90% and 30% HP)
    const hpPercent = Math.round((col.currentHp / (col.maxHp || 100)) * 100);
    if (hpPercent <= 90 && !col.shieldMilestonesTriggered[90]) {
      col.shieldMilestonesTriggered[90] = true;
      col.isShieldActive = true;
      col.shieldHp = col.maxShieldHp;
    } else if (hpPercent <= 30 && !col.shieldMilestonesTriggered[30]) {
      col.shieldMilestonesTriggered[30] = true;
      col.isShieldActive = true;
      col.shieldHp = col.maxShieldHp;
    }

    // Ammo drain and refill
    col.ammoTank = Math.max(20, (col.ammoTank || 100) - 1);

    if (!skipNotify) {
      this.notify();
    }
    return { hit: true, damage: bonusDamage, shieldBroken, currentHp: col.currentHp, defeated: false };
  }

  triggerColosseumDeflect(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isDeflecting = true;

    const hero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const equipped = (hero && activePet && hero.equippedPetGearMap) ? (hero.equippedPetGearMap[activePet.id] || {}) : {};
    const buffs = calculateActiveGearBuffs(equipped);

    // Deflect damage bounced back to boss (capped & phase-floored so boss never dies early)
    const dur = Math.max(30, col.totalDuration || 120);
    const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
    const deflectDamage = Math.min(12, Math.round(6 * Math.min(1.5, buffs.defenseMultiplier || 1.0)));
    const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
    col.currentHp = Math.max(minHp, Number((col.currentHp - deflectDamage).toFixed(2)));
    col.comboCount = (col.comboCount || 0) + 2;
    col.choreSupernovaCharge = Math.min(100, (col.choreSupernovaCharge || 0) + 12);
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    if (typeof Sound?.hit === 'function') Sound.hit();
    else if (typeof Sound?.click === 'function') Sound.click();

    setTimeout(() => {
      col.isDeflecting = false;
      if (!skipNotify) this.notify();
    }, 800);

    if (!skipNotify) this.notify();
    return { deflected: true, damage: deflectDamage };
  }

  unleashChoreSupernova(skipNotify = false) {
    const col = this.getBossColosseumState();
    if ((col.choreSupernovaCharge || 0) < 40) return { success: false, message: 'Supernova charging!' };

    // Screen clearing blast (respects phase HP floor so boss isn't defeated early)
    col.choreSupernovaCharge = 0;
    col.isShieldActive = false;
    col.shieldHp = 0;
    const dur = Math.max(30, col.totalDuration || 120);
    const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
    const megaDamage = Math.max(12, Math.round((col.maxHp || 100) * 0.18));
    const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
    col.currentHp = Math.max(minHp, Number((col.currentHp - megaDamage).toFixed(2)));
    col.comboCount = (col.comboCount || 0) + 5;
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    safeConfetti({
      particleCount: 80,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#00d2d3', '#54e98a', '#ffb961', '#ffffff']
    });

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();

    if (!skipNotify) this.notify();
    return { success: true, damage: megaDamage };
  }

  defeatColosseumBoss() {
    const col = this.getBossColosseumState();
    // Guard against duplicate reward minting
    if (col.hasAwardedVictory && col.victoryReward) {
      return col.victoryReward;
    }
    return this.completeToothbrushBattle(col.activeBossId || 'sugar_bandit');
  }

  toggleColosseumPipCam(show = null) {
    const col = this.getBossColosseumState();
    col.showPipCam = (show !== null) ? Boolean(show) : !col.showPipCam;
    this.notify();
  }

  openColosseumVictoryModal(data = {}) {
    const col = this.getBossColosseumState();
    col.isVictoryModalOpen = true;
    if (data) {
      col.victoryReward = {
        bossId: data.bossId || col.activeBossId || 'sugar_bandit',
        bossName: data.bossName || 'The Sugar Bandit',
        cleansedTitle: data.cleansedTitle || 'Minty Bandit',
        trophyId: data.trophyId || 'trophy_sugar_bandit',
        coins: data.coins !== undefined ? data.coins : 30,
        xp: data.xp !== undefined ? data.xp : 35,
        sparks: data.sparks !== undefined ? data.sparks : 10,
        ...data
      };
    }
    this.notify();
  }

  closeColosseumVictoryModal(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isVictoryModalOpen = false;
    if (!skipNotify) this.notify();
  }

  // Shown when a kid quits/backs out of a battle before the timer finishes --
  // deliberately carries no reward data (no coins/xp/sparks/trophy): quitting
  // early stays reward-free so finishing the full brush routine still means
  // something, it just no longer silently dumps the kid back to the dashboard
  // with a toast.
  openColosseumDefeatModal(data = {}) {
    const col = this.getBossColosseumState();
    col.isDefeatModalOpen = true;
    col.defeatInfo = {
      bossId: data.bossId || col.activeBossId || 'sugar_bandit',
      bossName: data.bossName || 'The Sugar Bandit',
      bossAvatar: data.bossAvatar || '🍬'
    };
    this.notify();
  }

  closeColosseumDefeatModal(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isDefeatModalOpen = false;
    if (!skipNotify) this.notify();
  }

  // =========================================================================
  // 3D PET SANCTUARY & LIVING COMPANION PLAYPARK METHODS
  // =========================================================================

  getPetSanctuaryState() {
    // petSanctuary (pet bond levels, hunger/hygiene/joy/energy needs, eggs,
    // bath/picnic state) used to live ONLY in the single shared, household-
    // level this.state.petSanctuary -- so two kids who both owned the same
    // pet id would see and silently overwrite each other's bond XP and
    // needs bars. It's now tracked per-hero; this getter is the only place
    // that should ever touch petSanctuary, so every call site above reads
    // and writes through the currently selected hero's own copy.
    const defaults = () => ({
      activeDrawer: null,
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
    });
    const hero = this.state.selectedHero;
    if (!hero) {
      if (!this.state.petSanctuary) this.state.petSanctuary = defaults();
      return this.state.petSanctuary;
    }
    if (!hero.petSanctuary) {
      // Legacy data saved before per-hero tracking existed: migrate the
      // shared copy in once, then never again -- each hero's own copy
      // evolves independently from here on.
      hero.petSanctuary = this.state.petSanctuary ? { ...defaults(), ...this.state.petSanctuary } : defaults();
    }
    return hero.petSanctuary;
  }

  // Marks a pet's needs as freshly tended, resetting the decay clock used by
  // getPetNeedsWithDecay(). Called by every feed/bath/play/workout method
  // that already touches petNeedsMap, so the gentle decay always measures
  // from the most recent real care action.
  touchPetNeeds(sanct, petId) {
    if (!sanct.needsLastTendedAt) sanct.needsLastTendedAt = {};
    sanct.needsLastTendedAt[String(petId)] = Date.now();
  }

  // Read-only, gentle needs decay: the 4 pet-need meters (hunger/hygiene/
  // joy/energy) used to be flat values that, once filled, never needed
  // attention again. This computes a softened "current" view based on real
  // elapsed time since the pet was last tended (same offline-elapsed-time
  // pattern already used by claimExpeditionRewards -- a plain timestamp
  // diff, no setInterval loop) without ever mutating the stored values, and
  // never below a comfortable floor so a forgotten pet is never blocked
  // from anything it already earned -- only a nudge to go say hello.
  getPetNeedsWithDecay(petId) {
    const sanct = this.getPetSanctuaryState();
    const id = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: 75, hygiene: 80, joy: 85, energy: 90 };
    }
    const raw = sanct.petNeedsMap[id];
    if (!sanct.needsLastTendedAt) sanct.needsLastTendedAt = {};
    if (!sanct.needsLastTendedAt[id]) {
      // First time this pet's needs have ever been read: treat "now" as
      // freshly tended so a pet that's simply never been visited doesn't
      // instantly look neglected.
      sanct.needsLastTendedAt[id] = Date.now();
      return { ...raw };
    }
    const hoursSinceTended = Math.max(0, (Date.now() - sanct.needsLastTendedAt[id]) / (60 * 60 * 1000));
    const DECAY_PER_HOUR = { hunger: 1.5, energy: 1, joy: 0.75, hygiene: 0.5 };
    const FLOOR = 35;
    const decayed = {};
    for (const stat of ['hunger', 'hygiene', 'joy', 'energy']) {
      const base = raw[stat] ?? 75;
      const lost = DECAY_PER_HOUR[stat] * hoursSinceTended;
      decayed[stat] = Math.max(FLOOR, Math.round(base - lost));
    }
    return decayed;
  }

  getPetBondState(petId = null) {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    const bonus = getPetBondBonus(bond.level);
    const isPearly = (bond.pearlyGleamUntil || 0) > Date.now();
    return {
      ...bonus,
      currentXp: bond.xp,
      pearlyGleamActive: isPearly,
      isPearlyGleamActive: isPearly
    };
  }

  getPearlyGleamStatus(petId = null) {
    const bond = this.getPetBondState(petId);
    return bond.pearlyGleamActive;
  }

  openSanctuaryDrawer(drawerName) {
    const sanct = this.getPetSanctuaryState();
    sanct.activeDrawer = drawerName;
    if (typeof Sound?.tap === 'function') Sound.tap();
    this.notify();
  }

  closeSanctuaryDrawer() {
    const sanct = this.getPetSanctuaryState();
    sanct.activeDrawer = null;
    this.notify();
  }

  // Pet Economy: how many single-use portions of a treat this hero has in
  // stock (always Infinity-equivalent for the free fallback treat).
  // Every feedable item: the 4 built-in SANCTUARY_TREATS plus any
  // parent-published AI food packs.
  getAllFeedableTreats() {
    return [...getSanctuaryTreats(), ...this.getParentCustomFood()];
  }

  getTreatStock(treatId) {
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId);
    if (treat && treat.costCoins <= 0) return Infinity;
    if (!this.state.selectedHero?.consumables) return 0;
    const consumables = this.state.selectedHero.consumables;
    let entry = consumables[treatId];
    if (entry === undefined && Array.isArray(consumables)) {
      entry = consumables.find(c => c && c.id === treatId);
    }
    if (entry === undefined || entry === null) return 0;
    if (typeof entry === 'object') {
      return entry.servingsRemaining !== undefined ? (Number(entry.servingsRemaining) || 0) : 0;
    }
    if (typeof entry === 'number') {
      return isNaN(entry) ? 0 : entry;
    }
    const num = Number(entry);
    return isNaN(num) ? 0 : num;
  }

  // Buy a pack of a purchasable treat (grants quantityPerPurchase uses).
  buyTreatPack(treatId) {
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId);
    if (!treat || treat.costCoins <= 0) return false;
    if ((this.state.selectedHero.coins || 0) < treat.costCoins) {
      if (typeof Sound?.hit === 'function') Sound.hit();
      const currentCoins = this.state.selectedHero.coins || 0;
      this.showNotice({
        title: 'Need More Habit Coins!',
        message: `You need ${treat.costCoins} Habit Coins for a pack of ${treat.name}.`,
        tone: 'warning',
        icon: 'lock',
        pill: `You have ${currentCoins} · Need ${treat.costCoins} Habit Coins`
      });
      return false;
    }
    this.state.selectedHero.coins -= treat.costCoins;
    if (!this.state.selectedHero.consumables) this.state.selectedHero.consumables = {};
    const qty = treat.quantityPerPurchase || 1;
    this.state.selectedHero.consumables[treatId] = (this.state.selectedHero.consumables[treatId] || 0) + qty;
    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    this.showReward(
      'Treat Pack Purchased! 🛒',
      `You bought ${qty}x ${treat.name}! Feed your companions in the Sanctuary.`,
      0,
      0,
      null,
      'nutrition'
    );
    this.saveState();
    return true;
  }

  feedPetTreat(petId = null, treatId = 'crunchy_apple') {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId) || getSanctuaryTreats()[0];

    // Consumable stock check (the free fallback treat has unlimited stock)
    const hero = this.state.selectedHero;
    if (treat.costCoins > 0) {
      if (!hero.consumables) hero.consumables = {};
      const stock = this.getTreatStock(treatId);
      if (stock <= 0) {
        if (typeof Sound?.hit === 'function') Sound.hit();
        this.showNotice({
          title: 'Out of Stock!',
          message: `You're out of ${treat.name}! Buy another pack for ${treat.costCoins} Habit Coins.`,
          tone: 'warning',
          icon: 'nutrition'
        });
        return { success: false, message: 'Out of stock for this treat!' };
      }

      let entry = hero.consumables[treatId];
      if (entry === undefined && Array.isArray(hero.consumables)) {
        entry = hero.consumables.find(c => c && c.id === treatId);
      }

      if (typeof entry === 'object' && entry !== null) {
        if (typeof entry.servingsRemaining === 'number' && !isNaN(entry.servingsRemaining)) {
          entry.servingsRemaining--;
        } else {
          entry.servingsRemaining = Math.max(0, (Number(stock) || 1) - 1);
        }
        if (entry.servingsRemaining <= 0) {
          if (Array.isArray(hero.consumables)) {
            hero.consumables = hero.consumables.filter(c => c && c.id !== treatId);
          }
          delete hero.consumables[treatId];
        }
      } else {
        const count = typeof entry === 'number' && !isNaN(entry) ? entry : (Number(stock) || 0);
        hero.consumables[treatId] = Math.max(0, count - 1);
      }
    }

    // Refill hunger & energy
    if (!sanct.petNeedsMap[pId]) {
      sanct.petNeedsMap[pId] = { hunger: 70, hygiene: 80, joy: 80, energy: 80 };
    }
    const needs = sanct.petNeedsMap[pId];
    needs.hunger = Math.min(100, (needs.hunger || 70) + treat.hungerFill);
    needs.energy = Math.min(100, (needs.energy || 70) + treat.energyFill);
    needs.joy = Math.min(100, (needs.joy || 70) + treat.joyBoost);

    // Boost Bond XP (+20 XP)
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 20;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
      if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    } else {
      if (typeof Sound?.bloop === 'function') Sound.bloop();
    }

    sanct.activePicnicSnack = treat;
    this.touchPetNeeds(sanct, pId);
    this.ensurePetStats(pId);
    this.state.selectedHero.petStatsMap[pId] = {
      hunger: needs.hunger,
      hygiene: needs.hygiene,
      joy: needs.joy,
      energy: needs.energy
    };
    this.saveState();
    return { success: true, treat, needs, bond };
  }

  bathPetScrub(petId = null, scrubAmount = 15) {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petNeedsMap[pId]) {
      sanct.petNeedsMap[pId] = { hunger: 70, hygiene: 80, joy: 80, energy: 80 };
    }
    const needs = sanct.petNeedsMap[pId];
    needs.hygiene = Math.min(100, (needs.hygiene || 70) + scrubAmount);
    needs.joy = Math.min(100, (needs.joy || 70) + 10);

    // Boost Bond XP (+15 XP)
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 15;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
      if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    } else {
      if (typeof Sound?.sparkle === 'function') Sound.sparkle();
    }

    sanct.activeBathLather = Math.min(100, (sanct.activeBathLather || 0) + 20);
    this.touchPetNeeds(sanct, pId);
    this.ensurePetStats(pId);
    this.state.selectedHero.petStatsMap[pId] = {
      hunger: needs.hunger,
      hygiene: needs.hygiene,
      joy: needs.joy,
      energy: needs.energy
    };
    this.saveState();
    return { success: true, needs, bond };
  }

  equipPetForgeGear(petId, slot, gearItem) {
    const pId = String(petId || this.getActivePet()?.id || '1');
    const gearId = this._extractGearId(gearItem);
    return this.equipPetStudioGear(pId, slot, gearId);
  }

  addCustomAIPet(petConfig, deliveryMode = 'egg') {
    const petId = petConfig.id || ('ai_pet_' + Date.now());
    const newPet = {
      id: petId,
      name: petConfig.name || 'Starfire Companion',
      title: petConfig.title || 'The AI Guardian',
      element: petConfig.element || 'Starlight',
      color: petConfig.primaryColor || petConfig.color || '#2ecc71',
      accentColor: petConfig.accentColor || '#f39c12',
      archetype: petConfig.archetype || 'dragon',
      avatar: petConfig.avatar || makePetSvg('🐾', 'pet', petConfig.primaryColor || petConfig.color || '#2ecc71'),
      targetChildProfile: petConfig.targetChildProfile || 'all',
      craftedBy: petConfig.craftedBy || '',
      backstory: petConfig.backstory || 'Born from creative stardust in the Parent Studio.',
      habitBonus: petConfig.habitBonus || '+25% Coins on Daily Routine',
      assignedHabit: petConfig.assignedHabit || 'brush_teeth',
      modelUrl: petConfig.modelUrl || null,
      splineUrl: petConfig.splineUrl || null,
      isCustom: true,
      customVoiceLines: petConfig.customVoiceLines || []
    };

    this.state.customPets = mergeCustomPets(this.state.customPets, this.state.pets, [newPet]);
    this.state.pets = buildPetList(this.state.customPets);

    const sanct = this.getPetSanctuaryState();
    if (deliveryMode === 'egg' || deliveryMode === 'magic_egg') {
      sanct.unhatchedEggs.push({
        id: petConfig.id || ('egg_' + Date.now()),
        petId: newPet.id,
        petName: newPet.name,
        petColor: newPet.color,
        archetype: newPet.archetype,
        targetChildProfile: newPet.targetChildProfile,
        tapsRemaining: 3
      });
    } else {
      // Instant unlock for the chosen kid (or every kid), never just whoever is selected.
      const heroes = this.state.heroes || [];
      const targets = newPet.targetChildProfile && newPet.targetChildProfile !== 'all'
        ? heroes.filter(h => String(h.id) === String(newPet.targetChildProfile))
        : heroes;
      const selected = this.state.selectedHero;
      const unlockFor = targets.length ? [...targets] : [selected];
      // selectedHero is a separate copy that saveState() writes back over its
      // heroes entry, so the selected kid has to be unlocked there as well.
      if (selected && targets.some(h => h && String(h.id) === String(selected.id))) unlockFor.push(selected);
      unlockFor.forEach(h => {
        if (!h) return;
        if (!h.unlockedPetIds) h.unlockedPetIds = [];
        if (!h.unlockedPetIds.includes(newPet.id)) h.unlockedPetIds.push(newPet.id);
      });
    }

    this.saveState();
    return newPet;
  }

  hatchMagicEgg(eggId) {
    const sanct = this.getPetSanctuaryState();
    const eggIdx = (sanct.unhatchedEggs || []).findIndex(e => e.id === eggId);
    if (eggIdx === -1) return { success: false };

    const egg = sanct.unhatchedEggs[eggIdx];
    sanct.unhatchedEggs.splice(eggIdx, 1);

    // Unlock pet for hero
    if (!this.state.selectedHero.unlockedPetIds) this.state.selectedHero.unlockedPetIds = [];
    if (!this.state.selectedHero.unlockedPetIds.includes(egg.petId)) {
      this.state.selectedHero.unlockedPetIds.push(egg.petId);
    }
    this.state.selectedHero.activePetId = egg.petId;

    safeConfetti({
      particleCount: 150,
      spread: 120,
      origin: { y: 0.5 },
      colors: ['#2ecc71', '#00d2d3', '#f39c12', '#ffb961', '#ffffff']
    });

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    speakCompanion(`Hooray! ${egg.petName} hatched from the Magic Egg! Welcome to our sanctuary!`);

    this.saveState();
    return { success: true, petId: egg.petId, petName: egg.petName };
  }

  getPetSparks(petId, heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (hero?.petSparkMap?.[pId] !== undefined) {
      return Number(hero.petSparkMap[pId]) || 0;
    }
    if (this.state.petSparkMap?.[partitionKey] !== undefined) {
      return Number(this.state.petSparkMap[partitionKey]) || 0;
    }
    if (hero?.sparks !== undefined) {
      return Number(hero.sparks) || 0;
    }
    if (this.state.petSparkMap?.[pId] !== undefined) {
      return Number(this.state.petSparkMap[pId]) || 0;
    }
    return 0;
  }

  getActivePetSparks(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const petId = String(hero?.activePetId || '1');
    return this.getPetSparks(petId, targetHeroId);
  }

  addPetSparks(petId, amount = 15, heroId = null, skipSave = false) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (!this.state.petSparkMap) this.state.petSparkMap = {};
    if (hero && !hero.petSparkMap) hero.petSparkMap = {};

    const current = this.getPetSparks(pId, targetHeroId);
    const next = current + amount;

    this.state.petSparkMap[partitionKey] = next;
    this.state.petSparkMap[pId] = next;
    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petSparkMap) target.petSparkMap = {};
      target.petSparkMap[pId] = next;
      target.sparks = next;
      target.evolutionSparks = next;
    });
    if (typeof this.addPetCareXp === 'function') {
      this.addPetCareXp(pId, amount, skipSave);
    }
    if (!skipSave) {
      this.saveState();
    }
    return next;
  }

  deductPetSparks(petId, amount = 100, heroId = null, skipSave = false) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (!this.state.petSparkMap) this.state.petSparkMap = {};
    if (hero && !hero.petSparkMap) hero.petSparkMap = {};

    const current = this.getPetSparks(pId, targetHeroId);
    const next = Math.max(0, current - amount);

    this.state.petSparkMap[partitionKey] = next;
    this.state.petSparkMap[pId] = next;
    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petSparkMap) target.petSparkMap = {};
      target.petSparkMap[pId] = next;
      target.sparks = next;
      target.evolutionSparks = next;
    });
    if (!skipSave) {
      this.saveState();
    }
    return next;
  }

  addEvolutionSparks(petId, amount = 15) {
    return this.addPetSparks(petId, amount);
  }

  getWorkoutStreak() {
    const hero = this.state.selectedHero;
    if (!hero) return { currentStreak: 0, lastDate: null, stamps: [false, false, false, false, false, false, false] };
    if (!hero.workoutStreakData) {
      hero.workoutStreakData = {
        currentStreak: 0,
        lastDate: null,
        stamps: [false, false, false, false, false, false, false]
      };
    }
    return hero.workoutStreakData;
  }

  boostPetJoy(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);
    stats.joy = 100;
    stats.energy = Math.max(20, (stats.energy || 80) - 10);
    const hero = this.state.selectedHero;
    if (hero) {
      if (!hero.petNeedsMap) hero.petNeedsMap = {};
      if (!hero.petNeedsMap[id]) hero.petNeedsMap[id] = {};
      hero.petNeedsMap[id].joy = 100;
      hero.petNeedsMap[id].energy = stats.energy;
    }
    this.saveState();
    this.notify();
  }

  recordWorkoutCompletion(workoutId, xpAwarded = 50, coinsAwarded = 50, sparksAwarded = 15, meta = {}) {
    const hero = this.state.selectedHero;
    const petId = hero?.activePetId || '1';

    // 1. Award Sparks, XP, and Coins
    this.addPetSparks(petId, sparksAwarded);
    this.addPetTrainingXp(petId, xpAwarded);
    this.addCoins(coinsAwarded);

    // 2. Boost Pet Joy to 100%
    this.boostPetJoy(petId);

    // 3. Update 7-Day Workout Streak Stamp Card using local calendar dates so lastDate matches getDay()
    const formatLocalDate = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };
    const now = new Date();
    const streakData = this.getWorkoutStreak();
    const todayStr = formatLocalDate(now);
    if (streakData.lastDate !== todayStr) {
      const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const yesterdayStr = formatLocalDate(yesterdayDate);
      if (streakData.lastDate === yesterdayStr) {
        streakData.currentStreak = (streakData.currentStreak || 0) + 1;
      } else {
        streakData.currentStreak = 1;
      }
      streakData.lastDate = todayStr;
      const dayIdx = now.getDay(); // 0-6 (Sun-Sat)
      if (streakData.stamps && streakData.stamps.length === 7) {
        streakData.stamps[dayIdx] = true;
      }
    }

    // 4. Append per-hero movement session & task completion logs (without pendingApprovals)
    const isCircuit = workoutId === 'circuit_full';
    const workoutInfo = isCircuit ? null : getWorkoutById(workoutId);
    const rawDurationSec = Number(meta?.durationSeconds);
    const durationSeconds = Number.isFinite(rawDurationSec) && rawDurationSec > 0
      ? rawDurationSec
      : (isCircuit ? 480 : 60);
    const rawDurationMin = Number(meta?.durationMinutes);
    const durationMinutes = Number.isFinite(rawDurationMin) && rawDurationMin > 0
      ? rawDurationMin
      : Math.max(1, Math.round(durationSeconds / 60));
    const workoutTitle = meta?.title
      || (isCircuit ? `${durationMinutes}-Min Dino Circuit` : (workoutInfo?.name || 'Dino Workout'));
    const posesCompleted = Number.isFinite(Number(meta?.movesCompleted)) && Number(meta.movesCompleted) > 0
      ? Number(meta.movesCompleted)
      : (isCircuit ? 8 : 1);

    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const dateString = now.toLocaleDateString();
    const timeString = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const heroId = hero?.id || null;
    const heroName = hero?.name || 'Little Hero';

    if (!Array.isArray(this.state.movementSessionHistory)) {
      this.state.movementSessionHistory = [];
    }
    this.state.movementSessionHistory.unshift({
      id: generateId('move_', 6),
      heroId,
      routineId: workoutId,
      title: workoutTitle,
      category: 'gross_motor',
      badge: isCircuit ? '🦖 Dino Circuit' : `🦖 ${workoutInfo?.coachName || 'Dino'} Workout`,
      durationMinutes,
      durationSeconds,
      durationTier: meta?.tier || null,
      posesCompleted,
      feverBursts: 0,
      pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
      timestamp: nowMs,
      dateIso: nowIso,
      dateString,
      timeString
    });
    if (this.state.movementSessionHistory.length > 100) {
      this.state.movementSessionHistory.pop();
    }

    if (!Array.isArray(this.state.taskCompletionLogs)) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift({
      id: generateId('dino_log_', 6),
      taskId: workoutId,
      taskTitle: workoutTitle,
      zone: 'Gross Motor & Dance Party',
      category: 'gross_motor',
      pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
      durationMinutes,
      durationSeconds,
      posesCompleted,
      feverBursts: 0,
      heroId,
      heroName,
      completedAt: nowIso,
      timestamp: nowMs,
      dateString,
      timeString,
      coinsAwarded,
      pointsAwarded: 0,
      xpAwarded,
      sparksAwarded,
      status: 'approved',
      approvedAt: nowIso,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    this.saveState();
    return streakData;
  }

  syncHabitPetCare(habitId, type, petId = null, awardSparks = true, skipSave = false) {
    const activePet = this.getActivePet();
    const pId = String(petId || activePet?.id || '2');
    const sanct = this.getPetSanctuaryState();

    // 1. Award +15 Evolution Sparks (if not already awarded by caller)
    if (awardSparks) {
      this.addPetSparks(pId, 15, null, skipSave);
    }

    // 2. Award +35 Bond XP
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 35;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
    }

    // 3. Activate 24h Pearly Gleam
    bond.pearlyGleamUntil = Date.now() + (24 * 60 * 60 * 1000);

    if (!skipSave) {
      this.saveState();
    }
    return { sparksAwarded: awardSparks ? 15 : 0, bondXpAwarded: 35, pearlyGleam: true };
  }

  // =========================================================================
  // 3D WORLD ADVENTURE MAP & WAYPOINT QUESTS
  // =========================================================================

  getHeroWorldMapProgress(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
      (this.state.heroes || []).find((h) => h && h.id === targetId) ||
      this.getSelectedHero();
    if (!hero) return createDefaultHeroWorldMapProgress();
    if (!hero.worldMapProgress || typeof hero.worldMapProgress !== 'object') {
      hero.worldMapProgress = this._normalizeHeroWorldMapProgress(hero.worldMapProgress);
    }
    return hero.worldMapProgress;
  }

  isParentChestUnlocked(chestId, heroId = null) {
    if (!chestId) return false;
    const progress = this.getHeroWorldMapProgress(heroId);
    return (progress.unlockedChestIds || []).includes(chestId);
  }

  isCustomLandmarkClaimed(landmarkId, heroId = null) {
    if (!landmarkId) return false;
    const progress = this.getHeroWorldMapProgress(heroId);
    return (progress.claimedLandmarkIds || []).includes(landmarkId);
  }

  getCustomLandmarkInteractionCount(landmarkId, heroId = null) {
    if (!landmarkId) return 0;
    const progress = this.getHeroWorldMapProgress(heroId);
    return Number(progress.landmarkInteractionCounts?.[landmarkId]) || 0;
  }

  getWorldAdventureMapState() {
    if (!this.state.worldAdventureMap) {
      this.state.worldAdventureMap = {
        activeTab: 'path',
        season: 'auto',
        discoveredSecrets: [],
        parentHiddenChests: [
          {
            id: 'chest_streak_starter',
            title: 'Parent Secret Stash: 3-Day Streak Vault',
            description: 'Keep your 3-day habit streak going to crack open this golden crate!',
            rewardCoins: 100,
            rewardSparks: 50,
            requiredStreak: 3,
            biomeId: 'whispering_meadows',
            coordinates: { x: -8, y: 1.8, z: -14 },
            createdAt: Date.now()
          }
        ],
        customLandmarks: [],
        islandTimeOverride: null,
        bedtimeLullabyActive: false,
        selectedWaypointId: null,
        toyBoxInteractions: {
          applesHarvested: 0,
          waterfallSplashes: 0,
          chimesPlayed: 0
        }
      };
    }
    if (!this.state.worldAdventureMap.season) {
      this.state.worldAdventureMap.season = 'auto';
    }
    return this.state.worldAdventureMap;
  }

  setWorldMapTab(tab = 'path') {
    const mapState = this.getWorldAdventureMapState();
    mapState.activeTab = tab === 'island' ? 'island' : 'path';
    if (typeof Sound?.tap === 'function') Sound.tap();
    this.notify();
  }

  setWorldWaypointSelected(waypointId) {
    const mapState = this.getWorldAdventureMapState();
    mapState.selectedWaypointId = waypointId;
    this.notify();
  }

  discoverWorldSecret(shrineId) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const progress = hero.worldMapProgress;
    if (progress.discoveredSecrets.includes(shrineId)) {
      return { alreadyDiscovered: true };
    }
    const shrine = _getSecretShrines().find(s => s.id === shrineId);
    if (!shrine) return { success: false };
    if (shrine.seasonId && shrine.seasonId !== this.getEffectiveSeason()) {
      return { success: false, outOfSeason: true };
    }

    progress.discoveredSecrets.push(shrineId);
    this.syncActiveHeroMirrorsToState();

    // Award Rewards (coins/stars/sparks auto-issue immediately; Gold Points
    // are queued below for Parent Approval instead of self-granting)
    const pendingPoints = Math.round(shrine.rewardCoins / 2);
    hero.coins = (hero.coins || 0) + shrine.rewardCoins;
    hero.stars = (hero.stars || 0) + 1;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, shrine.rewardSparks || 15);

    const logId = 'shrine_log_' + Date.now();
    const approvalReqId = 'task_shrine_' + shrine.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: shrine.id,
      taskTitle: shrine.name,
      zone: 'World Map Secrets',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: shrine.rewardCoins,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: shrine.id,
      title: shrine.name,
      zone: 'World Map Secrets',
      pendingPoints,
      tokensAwarded: shrine.rewardCoins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} discovered the secret shrine '${shrine.name}'! 🗺️✨`,
      `+${shrine.rewardCoins} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });

    this.saveState();
    return {
      success: true,
      shrine,
      rewardCoins: shrine.rewardCoins,
      rewardSparks: shrine.rewardSparks
    };
  }

  placeParentWorldChest(chestData) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.parentHiddenChests) mapState.parentHiddenChests = [];

    const newChest = {
      id: chestData.id || `chest_${Date.now()}`,
      title: chestData.title || 'Parent Mystery Stash',
      description: chestData.description || 'Complete your streaks to unlock!',
      rewardCoins: Number(chestData.rewardCoins) || 100,
      rewardSparks: Number(chestData.rewardSparks) || 50,
      requiredStreak: Number(chestData.requiredStreak) || 3,
      biomeId: chestData.biomeId || 'whispering_meadows',
      coordinates: chestData.coordinates || { x: 0, y: 2, z: 0 },
      createdAt: Date.now()
    };

    mapState.parentHiddenChests.push(newChest);
    this.saveState();
    return newChest;
  }

  unlockParentWorldChest(chestId) {
    const mapState = this.getWorldAdventureMapState();
    const chest = (mapState.parentHiddenChests || []).find(c => c.id === chestId);
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const progress = hero.worldMapProgress;

    if (!chest || progress.unlockedChestIds.includes(chestId)) {
      return { success: false, reason: 'Already unlocked or not found' };
    }

    const currentStreak = hero.streak || 1;

    if (currentStreak < chest.requiredStreak) {
      if (typeof Sound?.hit === 'function') Sound.hit();
      return {
        success: false,
        reason: `Need a ${chest.requiredStreak}-day streak! Current streak is ${currentStreak}.`
      };
    }

    progress.unlockedChestIds.push(chestId);
    this.syncActiveHeroMirrorsToState();
    // Coins/sparks auto-issue immediately; Gold Points are queued below for
    // Parent Approval instead of self-granting.
    const pendingPoints = Math.round(chest.rewardCoins / 2);
    hero.coins = (hero.coins || 0) + chest.rewardCoins;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, chest.rewardSparks || 50);

    const logId = 'chest_log_' + Date.now();
    const approvalReqId = 'task_chest_' + chest.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: chest.id,
      taskTitle: chest.title,
      zone: 'World Map Chests',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: chest.rewardCoins,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: chest.id,
      title: chest.title,
      zone: 'World Map Chests',
      pendingPoints,
      tokensAwarded: chest.rewardCoins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} unlocked the chest '${chest.title}'! 📦✨`,
      `+${chest.rewardCoins} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 75, spread: 80, origin: { y: 0.5 } });

    this.saveState();
    return { success: true, chest: { ...chest, unlocked: true, unlockedAt: Date.now() } };
  }

  getEffectiveSeason() {
    const progress = this.getHeroWorldMapProgress();
    const season = progress?.season || this.getWorldAdventureMapState().season || 'auto';
    if (season !== 'auto') return season;
    const month = new Date().getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
  }

  setIslandSeason(season = 'auto') {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    hero.worldMapProgress.season = season;
    this.syncActiveHeroMirrorsToState();
    if (typeof Sound?.chirp === 'function') Sound.chirp();
    else if (typeof Sound?.tap === 'function') Sound.tap();
    this.saveState();
    return this.getEffectiveSeason();
  }

  addCustomWorldLandmark(landmarkData) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.customLandmarks) mapState.customLandmarks = [];

    const landmark = {
      id: landmarkData.id || `landmark_${Date.now()}`,
      name: landmarkData.name || 'AI Starlight Landmark',
      description: landmarkData.description || 'A magical structure summoned by parent creativity!',
      type: landmarkData.type || 'fort', // 'fort', 'lighthouse', 'observatory', 'fossil_dig', 'launchpad', 'crystal_tree', 'hearth_cabin'
      biomeId: landmarkData.biomeId || 'whispering_meadows',
      icon: landmarkData.icon || 'castle',
      color: landmarkData.color || '#2ecc71',
      coordinates: landmarkData.coordinates || { x: -26, y: 2.2, z: -12 },
      rewardCoins: Number(landmarkData.rewardCoins) || 40,
      rewardSparks: Number(landmarkData.rewardSparks) || 15,
      voiceLine: landmarkData.voiceLine || 'Welcome to our secret hero landmark!',
      createdAt: Date.now()
    };

    mapState.customLandmarks.push(landmark);
    this.saveState();
    return landmark;
  }

  removeCustomWorldLandmark(landmarkId) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.customLandmarks) return false;
    const initialLen = mapState.customLandmarks.length;
    mapState.customLandmarks = mapState.customLandmarks.filter(l => l.id !== landmarkId);
    if (mapState.customLandmarks.length !== initialLen) {
      this.saveState();
      return true;
    }
    return false;
  }

  interactWithCustomLandmark(landmarkId) {
    const mapState = this.getWorldAdventureMapState();
    const landmark = (mapState.customLandmarks || []).find(l => l.id === landmarkId);
    if (!landmark) return { success: false, reason: 'Landmark not found' };

    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const progress = hero.worldMapProgress;

    const wasClaimed = progress.claimedLandmarkIds.includes(landmarkId);
    progress.landmarkInteractionCounts[landmarkId] = (Number(progress.landmarkInteractionCounts[landmarkId]) || 0) + 1;

    if (wasClaimed) {
      this.syncActiveHeroMirrorsToState();
      if (typeof Sound?.tap === 'function') Sound.tap();
      return {
        success: true,
        alreadyClaimed: true,
        landmark,
        rewardCoins: 0,
        rewardSparks: 0,
        voiceLine: landmark.voiceLine
      };
    }

    progress.claimedLandmarkIds.push(landmarkId);
    this.syncActiveHeroMirrorsToState();
    const coinsAwarded = landmark.rewardCoins || 25;
    const sparksAwarded = landmark.rewardSparks || 10;
    // Coins/sparks auto-issue immediately; Gold Points are queued below for
    // Parent Approval instead of self-granting.
    const pendingPoints = Math.round(coinsAwarded / 2);

    hero.coins = (hero.coins || 0) + coinsAwarded;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, sparksAwarded);

    const logId = 'landmark_log_' + Date.now();
    const approvalReqId = 'task_landmark_' + landmark.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: landmark.id,
      taskTitle: landmark.name,
      zone: 'World Map Landmarks',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: landmark.id,
      title: landmark.name,
      zone: 'World Map Landmarks',
      pendingPoints,
      tokensAwarded: coinsAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} discovered the landmark '${landmark.name}'! 🏰✨`,
      `+${coinsAwarded} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    else if (typeof Sound?.chirp === 'function') Sound.chirp();

    this.saveState();

    return {
      success: true,
      alreadyClaimed: false,
      landmark,
      rewardCoins: coinsAwarded,
      rewardSparks: sparksAwarded,
      voiceLine: landmark.voiceLine
    };
  }

  setIslandTimeOverride(override) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    hero.worldMapProgress.islandTimeOverride = override; // null, 'morning', 'day', 'sunset', 'bedtime'
    this.syncActiveHeroMirrorsToState();
    this.saveState();
  }

  toggleBedtimeLullaby(active = null) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    hero.worldMapProgress.bedtimeLullabyActive = active !== null ? Boolean(active) : !hero.worldMapProgress.bedtimeLullabyActive;
    const isActive = hero.worldMapProgress.bedtimeLullabyActive;
    this.syncActiveHeroMirrorsToState();
    if (isActive) {
      if (typeof Sound?.startLullaby === 'function') {
        Sound.startLullaby();
      } else if (typeof Sound?.chirp === 'function') {
        Sound.chirp();
      }
    } else {
      if (typeof Sound?.stopLullaby === 'function') {
        Sound.stopLullaby();
      }
    }
    this.saveState();
    return isActive;
  }

  recordToyBoxInteraction(type) {
    const hero = this.getSelectedHero();
    this._ensureHeroJourneyFields(hero);
    const toyBox = hero.worldMapProgress.toyBoxInteractions;
    if (type === 'apple') {
      toyBox.applesHarvested = (toyBox.applesHarvested || 0) + 1;
      hero.coins = (hero.coins || 0) + 2;
    } else if (type === 'splash') {
      toyBox.waterfallSplashes = (toyBox.waterfallSplashes || 0) + 1;
    } else if (type === 'chime') {
      toyBox.chimesPlayed = (toyBox.chimesPlayed || 0) + 1;
    }
    this.syncActiveHeroMirrorsToState();
    this.saveState();
  }

  completeWaypointChore(waypointId, opts = {}) {
    const hero = this.state.selectedHero;
    const heroId = hero?.id || this.getSelectedKidId() || 'hero_1';
    const waypoint = this.resolveDynamicWaypoint(waypointId, hero, opts);
    if (!waypoint) return { success: false, ineligible: true };

    const realTaskId = waypoint.choreId || waypoint.choreKey;

    // Prevent duplicate submission while already pending approval OR already done today
    if (this.isTaskPendingApproval(realTaskId, heroId)) {
      return { success: false, alreadyPending: true, waypoint };
    }
    if (this.isChoreClosedForNow(realTaskId, heroId)) {
      return { success: false, alreadyCompleted: true, waypoint };
    }

    const rewards = this.getWaypointRewards(waypoint.id, hero, opts) || {
      coins: waypoint.rewardCoins,
      points: waypoint.rewardPoints ?? Math.round(waypoint.rewardCoins / 2),
      xp: waypoint.rewardXp,
      sparks: waypoint.rewardSparks
    };

    const pId = String(hero.activePetId || '1');
    const pendingPoints = rewards.points;
    const coinsToAward = rewards.coins;
    const xpToAward = rewards.xp;
    const sparksToAward = rewards.sparks;

    // Tokens/XP/Sparks auto-issue immediately; Gold Points are queued below for Parent Approval
    hero.coins = (hero.coins || 0) + coinsToAward;
    hero.xp = (hero.xp || 0) + xpToAward;
    this.addPetSparks(pId, sparksToAward, heroId);

    // 1:1 Parity: Also set matching aliases in habitIslands and taskForest as completed
    const aliases = this.getTaskAliasGroup(realTaskId);
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_waypoint_' + waypoint.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: realTaskId,
      taskTitle: waypoint.title,
      zone: "Today's Path",
      heroId,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coinsToAward,
      pointsAwarded: pendingPoints,
      xpAwarded: xpToAward,
      sparksAwarded: sparksToAward,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: heroId,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: realTaskId,
      taskTitle: waypoint.title,
      title: waypoint.title,
      zone: "Today's Path",
      pendingPoints,
      tokensAwarded: coinsToAward,
      xpAwarded: xpToAward,
      sparksAwarded: sparksToAward,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    // Sync habit care & pearly gleam if dental
    if (aliases.some((a) => String(a).includes('brush'))) {
      this.syncHabitPetCare('brush_teeth', 'daily_routine');
    }

    recordJourneyCompletion(this, {
      heroId,
      kind: 'waypoint',
      waypointId: waypoint.id,
      taskId: waypoint.choreKey,
      choreKey: waypoint.choreKey,
      title: waypoint.title,
      zone: "Today's Path",
      boostExpedition: true
    });

    this.logAction(
      `${hero.name} completed '${waypoint.title}'`,
      `+${coinsToAward} Tokens 🪙 auto-issued. (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 45, spread: 60, origin: { y: 0.6 } });

    this.saveState();
    return {
      success: true,
      waypoint: {
        ...waypoint,
        rewardCoins: coinsToAward,
        rewardPoints: pendingPoints,
        rewardXp: xpToAward,
        rewardSparks: sparksToAward
      }
    };
  }

  // --- Bedtime AI Storybook Adventure & Bookshelf Library Methods ---
  getBedtimeSanctuaryState(heroId = null) {
    const activeHeroId = this.state?.selectedHero?.id || '__default__';
    const targetHeroId = heroId || activeHeroId;
    if (!this._bedtimeSanctuaryByHero || typeof this._bedtimeSanctuaryByHero !== 'object') {
      this._bedtimeSanctuaryByHero = {};
    }
    if (!heroId && this.state.bedtimeSanctuaryState === undefined) {
      this._bedtimeSanctuaryByHero[targetHeroId] = createDefaultBedtimeSanctuaryState();
    }
    let session = this._bedtimeSanctuaryByHero[targetHeroId];
    if (!session || typeof session !== 'object') {
      session = createDefaultBedtimeSanctuaryState();
      this._bedtimeSanctuaryByHero[targetHeroId] = session;
    } else {
      if (session.autoReadMode === undefined) session.autoReadMode = true;
      if (session.bedtimeVoicePetId === undefined) session.bedtimeVoicePetId = null;
      if (!session.selectedRealmId || typeof session.selectedRealmId !== 'string') {
        session.selectedRealmId = 'space';
      }
    }
    if (targetHeroId === activeHeroId) {
      this.state.bedtimeSanctuaryState = session;
    }
    return session;
  }

  updateBedtimeSanctuaryState(partial = {}, heroId = null) {
    const activeHeroId = this.state?.selectedHero?.id || '__default__';
    const targetHeroId = heroId || activeHeroId;
    const next = this._normalizeBedtimeSanctuarySession({
      ...this.getBedtimeSanctuaryState(targetHeroId),
      ...partial
    });
    this._bedtimeSanctuaryByHero[targetHeroId] = next;
    if (targetHeroId === activeHeroId) {
      this.state.bedtimeSanctuaryState = next;
    }
    this._persistBedtimeSessions();
    this.saveState();
    return next;
  }

  isPajamasCompletedToday(heroId = null, nowOrOptions = Date.now()) {
    const isOptionsObj = nowOrOptions && typeof nowOrOptions === 'object' && !(nowOrOptions instanceof Date);
    const now = isOptionsObj ? (nowOrOptions.now ?? Date.now()) : nowOrOptions;
    const snapshot = isOptionsObj ? nowOrOptions.snapshot : null;
    const targetHeroId = heroId || this.state?.selectedHero?.id || null;
    const todayKey = this.householdDayKey(now);
    const todayDateStr = new Date(now).toDateString();
    const logs = snapshot && typeof snapshot.getCompletionsToday === 'function'
      ? snapshot.getCompletionsToday(null, true)
      : (this.state?.taskCompletionLogs || []);
    const fromSnapshot = Boolean(snapshot && typeof snapshot.getCompletionsToday === 'function');
    let checkedLatest = false;
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (!l || l.taskId !== 'pajamas_tidy') continue;
      if (!fromSnapshot) {
        if (targetHeroId && l.heroId !== targetHeroId) continue;
        if (this.householdDayKey(l.completedAt || l.timestamp) !== todayKey) continue;
      }
      if (!checkedLatest) {
        checkedLatest = true;
        const isPending = fromSnapshot && typeof snapshot.isPending === 'function'
          ? snapshot.isPending('pajamas_tidy')
          : this.isTaskPendingApproval('pajamas_tidy', targetHeroId);
        if (l.status === 'rejected' && !isPending) {
          return false;
        }
      }
      if (l.status !== 'rejected') {
        return true;
      }
    }
    const localSanctuary = this.getBedtimeSanctuaryState(targetHeroId);
    const localDate = localSanctuary?.pajamasCompletedDate;
    return Boolean(localDate && (localDate === todayDateStr || localDate === todayKey));
  }

  completePajamasTidyStep() {
    const today = new Date().toDateString();
    const hero = this.state.selectedHero;
    const sanctuary = this.getBedtimeSanctuaryState(hero?.id || null);
    sanctuary.pajamasCompletedDate = today;
    sanctuary.currentStep = 3;
    this._persistBedtimeSessions();
    const coinsAwarded = 15;
    const xpAwarded = 10;
    const sparksAwarded = 10;
    const pendingPoints = Math.round(coinsAwarded / 2);
    if (hero) {
      hero.coins = (hero.coins || 0) + coinsAwarded;
      hero.xp = (hero.xp || 0) + xpAwarded;
      this.addPetSparks(hero.activePetId, sparksAwarded, hero.id);

      const logId = generateId('compl_', 7);
      const approvalReqId = 'task_pajamas_' + Date.now();
      const nowIso = new Date().toISOString();

      if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
      this.state.taskCompletionLogs.unshift({
        id: logId,
        taskId: 'pajamas_tidy',
        taskTitle: 'Pajamas & Tidy Up',
        zone: 'Bedtime Sanctuary',
        heroId: hero.id,
        heroName: hero.name,
        completedAt: nowIso,
        timestamp: Date.now(),
        dateString: new Date().toLocaleDateString(),
        timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        coinsAwarded,
        pointsAwarded: pendingPoints,
        xpAwarded,
        sparksAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      });
      if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
      this.markDomainDirty('task_logs');

      if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
      this.state.pendingApprovals.push({
        id: approvalReqId,
        logId,
        kidId: hero.id,
        kidName: hero.name,
        type: 'task_point_approval',
        taskId: 'pajamas_tidy',
        taskTitle: 'Pajamas & Tidy Up',
        title: 'Pajamas & Tidy Up',
        zone: 'Bedtime Sanctuary',
        pendingPoints,
        tokensAwarded: coinsAwarded,
        xpAwarded,
        sparksAwarded,
        date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: nowIso,
        status: 'pending'
      });
    }

    this.syncHabitPetCare('clean_toys', 'daily_routine');
    this.logAction('Completed Pajamas & Tidy Up', `+${coinsAwarded} Tokens 🪙 auto-issued. (${pendingPoints} Points ⭐ pending Parent Approval)`);
    if (typeof Sound?.chime === 'function') Sound.chime();
    this.saveState();
    return { success: true, coinsAwarded, xpAwarded };
  }

  getAvailableBedtimeMorals(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const selected = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const history = selected?.bedtimeHistory || heroInArray?.bedtimeHistory || [];
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const recentMoralIds = new Set();
    history.forEach(item => {
      if (item && item.moralId && (now - (item.timestamp || 0)) < THIRTY_DAYS_MS) {
        recentMoralIds.add(item.moralId);
      }
    });

    const currentSeason = this.getEffectiveSeason();
    const inSeasonMorals = _getBedtimeMorals().filter(m => !m.seasonId || m.seasonId === currentSeason);

    const available = inSeasonMorals.filter(m => !recentMoralIds.has(m.id));
    if (available.length > 0) return available;
    return inSeasonMorals;
  }

  buildChildStoryContext(heroId = null, options = {}) {
    const targetHeroId = heroId || this.state.selectedHero?.id || (this.state.heroes && this.state.heroes[0]?.id) || 'hero_1';
    const hero = (this.state.heroes || []).find(h => h.id === targetHeroId) ||
                 (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null) ||
                 this.state.selectedHero ||
                 (this.state.heroes && this.state.heroes[0]);

    const age = Number(hero?.age) || 5;
    const ageTier = hero?.ageTier || (age <= 4 ? '3-4' : (age <= 6 ? '5-6' : '7+'));

    // 1. Child profile
    const child = {
      heroId: targetHeroId,
      name: hero?.name || 'Little Hero',
      ageTier,
      level: hero?.level || 1,
      title: hero?.title || 'Brave Explorer'
    };

    // 2. Today's completed chores/habits and pet expeditions (household local day)
    const todayStr = this.householdDayKey(options?.now ?? Date.now());
    const completions = this.getTaskCompletionsToday(targetHeroId).filter(
      c => c.category !== 'companion_exploration' && !String(c.taskId || '').startsWith('expedition_')
    );
    const taskTitles = completions.map(c => c.taskTitle || c.taskId).filter(Boolean);
    const uniqueTaskTitles = Array.from(new Set(taskTitles)).slice(0, 4);

    const expeditionsToday = (this.state.expeditionHistory || []).filter(entry =>
      entry &&
      (!entry.heroId || entry.heroId === targetHeroId) &&
      this.householdDayKey(entry.claimedAt || entry.endTime || entry.startTime) === todayStr
    );
    const expeditions = Array.from(new Set(expeditionsToday.map(entry => {
      const rawPet = String(entry.petName || '').trim();
      const shortPet = rawPet ? rawPet.split(/\s+the\s+/i)[0].trim() : '';
      const biome = String(entry.biomeName || entry.postcard?.title || '').trim();
      if (!biome) return '';
      const suffix = /expedition$/i.test(biome) ? '' : ' Expedition';
      return shortPet ? `${shortPet}'s ${biome}${suffix}` : `${biome}${suffix}`;
    }))).filter(Boolean).slice(0, 4);

    const summaryItems = [...uniqueTaskTitles, ...expeditions];
    const summarySentence = summaryItems.length > 0 ? summaryItems.join(', ') : '';

    const daytimeAccomplishments = {
      localDayKey: todayStr,
      completions,
      taskTitles: uniqueTaskTitles,
      expeditions,
      summarySentence
    };

    // 3. Active pet companion details from unified pet catalog
    const activePetId = String(hero?.activePetId || '1');
    const petFromDb = resolvePet(this.getAllPets(), activePetId) || getPetsDatabase()[0];

    const activePet = {
      id: petFromDb?.id || activePetId,
      key: petFromDb?.key || 'rex',
      name: petFromDb?.name || 'Rex the T-Rex',
      shortName: petFromDb?.shortName || petFromDb?.name || 'Rex',
      title: petFromDb?.title || 'The Apex Stomper',
      element: petFromDb?.element || 'Earth & Thunder',
      archetype: petFromDb?.archetype || 'dino',
      backstory: petFromDb?.backstory || ''
    };

    // 4. Equipped hero gear
    const equippedWeapon = typeof this.getEquippedHeroWeapon === 'function'
      ? (this.getEquippedHeroWeapon(true) || this.getEquippedHeroWeapon(false) || { id: hero?.equippedWeapon || 'laser_toothbrush' })
      : { id: hero?.equippedWeapon || 'laser_toothbrush' };

    // 5. Parent bedtime wish and story preferences
    const parentWish = options?.customWish || options?.parentWish || hero?.bedtimeWish || hero?.parentWish || this.state.parentSettings?.bedtimeWish || this.state.parentSettings?.parentWish || 'Rest peacefully under the glowing starlight';
    const storyPreferences = options?.storyPreferences || hero?.storyPreferences || this.state.parentSettings?.storyPreferences || { theme: 'calm', pace: 'soothing' };

    const gearAndChoices = {
      equippedWeapon,
      parentWish,
      storyPreferences
    };

    return {
      child,
      daytimeAccomplishments,
      activePet,
      gearAndChoices,
      hero: child,
      pet: activePet,
      tasksToday: uniqueTaskTitles,
      parentWish,
      storyPreferences
    };
  }

  getBedtimeStoryLibrary(heroId = null) {
    if (!this.state.bedtimeStoryLibrary) {
      this.state.bedtimeStoryLibrary = [];
    }
    if (!heroId) {
      return this.state.bedtimeStoryLibrary;
    }
    const targetHero = (this.state.heroes || []).find(h => h.id === heroId) ||
                       (this.state.selectedHero?.id === heroId ? this.state.selectedHero : null);
    const targetHeroName = targetHero?.name;

    return this.state.bedtimeStoryLibrary.filter(s => {
      if (s.heroId) {
        return s.heroId === heroId;
      }
      if (targetHeroName && s.heroName) {
        return s.heroName === targetHeroName;
      }
      return this.state.selectedHero?.id === heroId;
    });
  }

  toggleFavoriteBedtimeStory(storyId) {
    if (!this.state.bedtimeStoryLibrary) return false;
    const story = this.state.bedtimeStoryLibrary.find(s => s.id === storyId);
    if (!story) return false;
    story.isFavorite = !story.isFavorite;
    this.markDomainDirty('bedtime_stories');
    this.saveState();
    return story.isFavorite;
  }

  toggleBedtimeStoryFavorite(storyId) {
    return this.toggleFavoriteBedtimeStory(storyId);
  }

  saveBedtimeStory(storyData, heroId = null) {
    if (!this.state.bedtimeStoryLibrary) {
      this.state.bedtimeStoryLibrary = [];
    }
    const storyId = storyData.id || `story_${Date.now()}`;

    // Resolve target child identity for sibling bookshelf isolation
    const targetHeroId = heroId || storyData.heroId || this.state.selectedHero?.id || 'hero_1';
    const targetHero = (this.state.heroes || []).find(h => h.id === targetHeroId) ||
                       (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null);
    const targetHeroName = storyData.heroName || targetHero?.name || 'Little Hero';

    // Assign a constellation star sticker badge if not already present
    let stickerId = storyData.constellationStickerId;
    if (!stickerId) {
      const stickers = _getConstellationStickers();
      const idx = stickers.length ? Math.floor(Math.random() * stickers.length) : 0;
      stickerId = stickers[idx]?.id || 'starlight_dino';
    }

    const newStory = {
      ...storyData,
      id: storyId,
      heroId: targetHeroId,
      heroName: targetHeroName,
      constellationStickerId: stickerId,
      isFavorite: Boolean(storyData.isFavorite),
      savedAt: storyData.savedAt || Date.now()
    };

    const idx = this.state.bedtimeStoryLibrary.findIndex(s => s.id === storyId);
    if (idx >= 0) {
      this.state.bedtimeStoryLibrary[idx] = newStory;
    } else {
      this.state.bedtimeStoryLibrary.unshift(newStory);
    }
    this.markDomainDirty('bedtime_stories');

    // Also mirror to child profile for sibling bookshelf isolation
    if (targetHero) {
      if (!Array.isArray(targetHero.bedtimeStoryLibrary)) {
        targetHero.bedtimeStoryLibrary = [];
      }
      const hStoryIdx = targetHero.bedtimeStoryLibrary.findIndex(s => s.id === storyId);
      if (hStoryIdx >= 0) {
        targetHero.bedtimeStoryLibrary[hStoryIdx] = newStory;
      } else {
        targetHero.bedtimeStoryLibrary.unshift(newStory);
      }
    }

    this.saveState();
    return newStory;
  }

  /** This child's story profile (reading level, tone, pronouns), always valid. */
  getStoryProfile(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizeStoryProfile(hero?.storyProfile);
  }

  /** Change one child's story profile. Written to the selected child and their heroes[] record. */
  setStoryProfile(heroId, patch = {}) {
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === heroId);
    const target = sel && sel.id === heroId ? sel : inArray;
    if (!target) return null;
    const next = normalizeStoryProfile({ ...normalizeStoryProfile(target.storyProfile), ...(patch && typeof patch === 'object' ? patch : {}) });
    target.storyProfile = next;
    if (inArray && inArray !== target) inArray.storyProfile = { ...next };
    if (inArray && inArray === target && sel && sel.id === heroId) sel.storyProfile = { ...next };

    // When a parent explicitly sets ageBand in Story Controls, mark manual override and
    // synchronize readingLevel, gameDifficulty, and default pictureBookLibrary tier.
    if (patch && typeof patch === 'object' && typeof patch.ageBand === 'string' && ['3-4', '5-6', '7-8'].includes(patch.ageBand)) {
      const syncedReading = ageBandToReadingLevel(next.ageBand);
      const syncedDiff = ageBandToDifficulty(next.ageBand);
      const nextBookLevel = readingLevelToBookLevel(syncedReading);
      const applyTierSync = (h) => {
        if (!h) return;
        h.storyAgeBandOverride = true;
        h.readingLevel = syncedReading;
        h.gameDifficulty = syncedDiff;
        h.pictureBookLibrary = normalizePictureBookLibrary(
          { ...(h.pictureBookLibrary || {}), preferredLevel: String(nextBookLevel), readAlongOnly: nextBookLevel === 1 },
          h
        );
      };
      applyTierSync(target);
      if (inArray && inArray !== target) applyTierSync(inArray);
      if (sel && sel.id === heroId && sel !== target) applyTierSync(sel);
    }

    this.saveState();
    return next;
  }

  /** This child's Picture Book Library state (level, read-along, bookmarks, recent reads). */
  getPictureBookLibrary(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizePictureBookLibrary(hero?.pictureBookLibrary, hero);
  }

  /** Persist a hero's pictureBookLibrary to both selectedHero and heroes[] without touching top-level keys. */
  _writePictureBookLibrary(heroId, next) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const clone = {
      preferredLevel: next.preferredLevel,
      readAlongOnly: next.readAlongOnly,
      savedSlugs: [...next.savedSlugs],
      recentlyOpened: next.recentlyOpened.map((item) => ({ ...item }))
    };
    if (sel && sel.id === id) sel.pictureBookLibrary = clone;
    if (inArray) {
      inArray.pictureBookLibrary = {
        preferredLevel: next.preferredLevel,
        readAlongOnly: next.readAlongOnly,
        savedSlugs: [...next.savedSlugs],
        recentlyOpened: next.recentlyOpened.map((item) => ({ ...item }))
      };
    }
    this.saveState();
    return clone;
  }

  /** Update a child's Picture Book Library filter preferences (preferredLevel / readAlongOnly). */
  setPictureBookLibraryPrefs(heroId, patch = {}) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target) return null;
    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const next = normalizePictureBookLibrary(
      { ...current, ...(patch && typeof patch === 'object' ? patch : {}) },
      target
    );
    return this._writePictureBookLibrary(id, next);
  }

  /** Bookmark or unbookmark a StoryWeaver picture book for the active (or specified) hero. */
  toggleSavedPictureBook(slug, heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target || typeof slug !== 'string') return { saved: false, savedSlugs: [] };
    const cleanSlug = slug.trim();
    if (!/^[0-9]+-[a-z0-9-]+$/i.test(cleanSlug)) return { saved: false, savedSlugs: [] };

    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const exists = current.savedSlugs.includes(cleanSlug);
    const savedSlugs = exists
      ? current.savedSlugs.filter((s) => s !== cleanSlug)
      : [cleanSlug, ...current.savedSlugs].slice(0, PICTURE_BOOK_SAVED_MAX);

    const next = normalizePictureBookLibrary({ ...current, savedSlugs }, target);
    this._writePictureBookLibrary(id, next);
    return { saved: !exists, savedSlugs: next.savedSlugs };
  }

  /** Record a recently opened StoryWeaver picture book on the hero's shelf (never touches taskCompletionLogs). */
  recordPictureBookOpen(book, heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target) return null;

    const entry = normalizeRecentPictureBook({
      ...(book && typeof book === 'object' ? book : {}),
      openedAt: Number.isFinite(Number(book?.openedAt)) && Number(book?.openedAt) > 0 ? Number(book.openedAt) : Date.now()
    });
    if (!entry) return null;

    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const recentlyOpened = [
      entry,
      ...current.recentlyOpened.filter((item) => item.slug !== entry.slug)
    ].slice(0, PICTURE_BOOK_RECENT_MAX);

    const next = normalizePictureBookLibrary({ ...current, recentlyOpened }, target);
    this._writePictureBookLibrary(id, next);
    return entry;
  }

  // ---- Meal planner (shared/mealPlan.js) ----
  getMealPlan() {
    this.state.mealPlan = normalizeMealPlan(this.state.mealPlan);
    return this.state.mealPlan;
  }

  /** Add or change a planned meal; returns the saved entry. Throws with a readable message. */
  saveMealEntry(input) {
    const { plan, entry } = upsertMealEntry(this.state.mealPlan, { source: 'app', ...input });
    this.state.mealPlan = plan;
    this.saveState();
    return entry;
  }

  deleteMealEntry(id) {
    const { plan, removed } = removeMealEntry(this.state.mealPlan, id);
    this.state.mealPlan = plan;
    if (removed) this.saveState();
    return removed;
  }

  updateMealSettings(patch = {}) {
    const { plan, settings } = updateMealSettings(this.state.mealPlan, patch);
    this.state.mealPlan = plan;
    this.saveState();
    return settings;
  }

  getStoryControls() {
    return normalizeStoryControls(this.state.parentSettings?.storyControls);
  }

  updateStoryControls(patch = {}) {
    const next = normalizeStoryControls({ ...this.getStoryControls(), ...(patch && typeof patch === 'object' ? patch : {}) });
    this.updateParentSettings({ storyControls: next });
    return next;
  }

  /** Unified household blocked topics across both Rex companion rules and bedtime story controls. */
  getUnifiedBlockedTopics() {
    const storyTopics = this.getStoryControls().avoidTopics || [];
    const rexTopics = Array.isArray(this.state.parentSettings?.restrictedTopics)
      ? this.state.parentSettings.restrictedTopics
      : [];
    const out = [];
    const seen = new Set();
    for (const raw of [...storyTopics, ...rexTopics]) {
      const cleaned = cleanTopic(raw);
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
      }
    }
    return out;
  }

  /** Persist a unified blocked topics list to both parentSettings.restrictedTopics and storyControls.avoidTopics. */
  setUnifiedBlockedTopics(topics = []) {
    const normalized = normalizeStoryControls({ ...this.getStoryControls(), avoidTopics: topics });
    this.updateParentSettings({
      restrictedTopics: [...normalized.avoidTopics],
      storyControls: normalized
    });
    return normalized.avoidTopics;
  }

  addBlockedTopic(rawTopic) {
    const topic = cleanTopic(rawTopic);
    if (!topic) return this.getUnifiedBlockedTopics();
    return this.setUnifiedBlockedTopics([...this.getUnifiedBlockedTopics(), topic]);
  }

  removeBlockedTopic(topic) {
    const cleaned = cleanTopic(topic);
    return this.setUnifiedBlockedTopics(
      this.getUnifiedBlockedTopics().filter((t) => t !== cleaned && t !== topic)
    );
  }

  getStorySafetyLog() {
    return normalizeSafetyLog(this.state.parentSettings?.storySafetyLog);
  }

  /** Record what a story filter did (reason codes only). Quietly ignores unknown event kinds. */
  logStorySafetyEvent(event) {
    const log = appendSafetyEvent(this.state.parentSettings?.storySafetyLog, event);
    this.state.parentSettings = { ...this.state.parentSettings, storySafetyLog: log };
    this.saveState();
    return log;
  }

  clearStorySafetyLog() {
    this.updateParentSettings({ storySafetyLog: [] });
  }

  /** The parent-controlled fields a child's story request carries. */
  getStoryRequestFields(heroId = null) {
    return requestFromControls(this.getStoryProfile(heroId), this.getStoryControls());
  }

  /** This child's story memory (plot ledger + friends met), always a valid bounded object. */
  getStoryMemory(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizeStoryMemory(hero?.storyMemory);
  }

  /**
   * Record a finished story in this child's memory. Idempotent by story id (the app completes a
   * story from two places), and written to the selected child and their heroes[] record so a
   * sibling switch or a cloud merge cannot lose it. Does not save; callers save right after.
   */
  commitStoryMemory(heroId, storyData) {
    if (!storyData) return null;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === heroId);
    const target = sel && sel.id === heroId ? sel : inArray;
    if (!target) return null;
    const next = commitStory(normalizeStoryMemory(target.storyMemory), storyData);
    target.storyMemory = next;
    if (inArray && inArray !== target) {
      inArray.storyMemory = mergeStoryMemory(inArray.storyMemory, next);
    }
    return next;
  }

  completeBedtimeStory(storyData) {
    const requestedHeroId = storyData?.heroId || null;
    const selectedHero = this.state.selectedHero;
    const heroInArray = requestedHeroId
      ? (this.state.heroes || []).find(h => h.id === requestedHeroId)
      : (selectedHero ? (this.state.heroes || []).find(h => h.id === selectedHero.id) : null);
    const isSelectedHeroTarget = Boolean(
      selectedHero && (!requestedHeroId || selectedHero.id === requestedHeroId)
    );
    const hero = isSelectedHeroTarget
      ? selectedHero
      : (heroInArray || selectedHero || (this.state.heroes && this.state.heroes[0]));
    const heroId = requestedHeroId || hero?.id || 'hero_1';

    // Always save/update the story in the bookshelf first so no story is ever lost,
    // even if today's sleep_on_time reward is already pending parent approval.
    // Remember the plot first: memory must not depend on whether today's reward is pending approval.
    this.commitStoryMemory(heroId, storyData);
    const savedStory = this.saveBedtimeStory(storyData, heroId);

    // Anti-Repetition Story Memory:
    // Track last 25 story records containing { seed, archetype, title, chapterOpenings, timestamp } per child (heroId)
    if (hero) {
      const chapterOpenings = Array.isArray(storyData?.chapters)
        ? storyData.chapters.map(ch => (ch.chapterText || ch.text || '').slice(0, 120)).filter(Boolean)
        : (Array.isArray(storyData?.acts) ? storyData.acts.map(a => (a.text || '').slice(0, 120)).filter(Boolean) : []);

      if (!Array.isArray(hero.bedtimeHistory)) {
        hero.bedtimeHistory = [];
      }
      const explicitStoryId = storyData?.id || null;
      const alreadyRecorded = Boolean(
        explicitStoryId && hero.bedtimeHistory.some(entry => entry && entry.id === explicitStoryId)
      );
      if (!alreadyRecorded) {
        hero.bedtimeHistory.unshift({
          id: explicitStoryId || `story_${Date.now()}`,
          seed: storyData?.seed || storyData?.combinatorialSeed || storyData?.childContext?.antiRepetition?.deterministicSeed || Date.now(),
          archetype: storyData?.archetype || storyData?.archetypeId || storyData?.realmId || 'calm_journey',
          archetypeId: storyData?.archetypeId || storyData?.archetype || storyData?.realmId || 'calm_journey',
          realmId: storyData?.realmId || undefined,
          title: storyData?.title || 'Bedtime Story',
          moralId: storyData?.moralId || 'brave_dark',
          chapterOpenings,
          timestamp: Date.now()
        });
        if (hero.bedtimeHistory.length > 25) {
          hero.bedtimeHistory = hero.bedtimeHistory.slice(0, 25);
        }
      }
      if (isSelectedHeroTarget && heroInArray && heroInArray !== hero) {
        heroInArray.bedtimeHistory = hero.bedtimeHistory;
      }
    }

    // Enforce the one completion payout at a time invariant:
    // Call isTaskPendingApproval('sleep_on_time', hero.id). If true, return failure message.
    if (this.isTaskPendingApproval('sleep_on_time', heroId)) {
      return {
        success: false,
        alreadyPending: true,
        story: savedStory,
        message: 'Bedtime story completion is already pending parent approval.'
      };
    }

    // Dynamically calculate rewards from parent-configured settings using getWaypointRewards('wp_bedtime')
    const wpRewards = this.getWaypointRewards('wp_bedtime') || {
      coins: 30,
      points: 15,
      xp: 20,
      sparks: 15
    };
    const coinsAwarded = Number(wpRewards.coins) || 30;
    const pointsToQueue = Number(wpRewards.points) || Math.round(coinsAwarded / 2);
    const xpAwarded = Number(wpRewards.xp) || 20;
    const sparksAwarded = Number(wpRewards.sparks) || 15;

    if (hero) {
      // Auto-issue Tokens (coins), Hero XP, and Pet Sparks immediately upon valid submission
      hero.coins = (hero.coins || 0) + coinsAwarded;
      hero.tokens = (hero.tokens ?? hero.coins ?? 0);
      hero.xp = (hero.xp || 0) + xpAwarded;
      this.addPetSparks(hero.activePetId || '1', sparksAwarded, hero.id);

      // Also mirror to matching hero in heroes array when target is selectedHero
      const hIdx = (this.state.heroes || []).findIndex(h => h.id === hero.id);
      if (hIdx !== -1 && this.state.heroes[hIdx] !== hero) {
        this.state.heroes[hIdx].coins = hero.coins;
        this.state.heroes[hIdx].tokens = hero.tokens;
        this.state.heroes[hIdx].xp = hero.xp;
        this.state.heroes[hIdx].bedtimeHistory = hero.bedtimeHistory;
      }

      const logId = generateId('compl_', 7);
      const approvalReqId = 'task_point_approval_bedtime_story_' + Date.now();
      const nowIso = new Date().toISOString();

      if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
      this.state.taskCompletionLogs.unshift({
        id: logId,
        taskId: 'bedtime_story',
        taskTitle: storyData?.title || 'Sleep on Time',
        zone: "Today's Path",
        heroId: hero.id,
        heroName: hero.name,
        completedAt: nowIso,
        timestamp: Date.now(),
        dateString: new Date().toLocaleDateString(),
        timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        coinsAwarded: 0,
        pointsAwarded: pointsToQueue,
        xpAwarded,
        sparksAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      });
      if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
      this.markDomainDirty('task_logs');

      // Gold Points are NEVER auto-issued. Queue Gold Points in pendingApprovals with full delta schema
      this.enqueuePendingApproval({
        id: approvalReqId,
        logId,
        kidId: hero.id,
        kidName: hero.name,
        type: 'task_point_approval',
        taskId: 'bedtime_story',
        taskTitle: 'Sleep on Time',
        title: storyData?.title || 'Sleep on Time',
        zone: "Today's Path",
        tokensAwarded: coinsAwarded,
        xpAwarded,
        sparksAwarded,
        pendingPoints: pointsToQueue,
        date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: nowIso,
        status: 'pending'
      });
    }

    // 1:1 Parity: Mark sleep_on_time aliases in habitIslands and taskForest as completed
    const aliases = this.getTaskAliasGroup('sleep_on_time');
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });

    // Quiet habit sync: award pet-care bond/pearly gleam for the bedtime habit (sparks already awarded above).
    const activePet = this.getActivePet ? this.getActivePet() : null;
    const petName = activePet?.name || activePet?.shortName || 'Rex';

    this.syncHabitPetCare('sleep_on_time', 'daily_routine', hero?.activePetId, false);
    this.toggleBedtimeLullaby(true);

    // Non-blocking log per kid_voice_companion_guidelines.md (NO blocking full-screen modal)
    this.logAction('Completed Bedtime Storybook Adventure', `Read "${storyData?.title || 'Bedtime Story'}" with ${petName}. +${coinsAwarded} 🪙 auto-issued, +${sparksAwarded} ⚡. (${pointsToQueue} Points ⭐ pending Parent Approval)`);

    if (typeof Sound?.bloop === 'function') Sound.bloop();

    this.saveState();

    return {
      success: true,
      story: savedStory,
      rewardCoins: coinsAwarded,
      rewardSparks: sparksAwarded,
      sparksAwarded: sparksAwarded,
      rewardXp: xpAwarded,
      pendingPoints: pointsToQueue
    };
  }

  // --- Companion Preset Phrases CRUD & Zero-Lag Shuffle Rotation ---
  getCompanionPhrases() {
    if (!this.state.parentSettings || typeof this.state.parentSettings !== 'object') {
      this.state.parentSettings = { ...defaultState.parentSettings };
    }
    if (!Array.isArray(this.state.parentSettings.companionPhrases) || this.state.parentSettings.companionPhrases.length === 0) {
      this.state.parentSettings.companionPhrases = DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
    }
    return this.state.parentSettings.companionPhrases;
  }

  addCompanionPhrase(text, category = 'custom') {
    const cleaned = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMPANION_PHRASE_LENGTH);
    if (!cleaned) return null;
    const phrases = this.getCompanionPhrases();
    if (phrases.length >= MAX_COMPANION_PHRASES) return null;
    const newPhrase = {
      id: generateId('cp_', 8),
      category: category || 'custom',
      text: cleaned
    };
    phrases.unshift(newPhrase);
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: { phrases: [cleaned], petId: this.getActivePet?.()?.id || 'rex' }
        }));
      } catch (err) {
        ignoreExpectedError('CustomEvent companion-phrases-updated skipped in non-browser environment', err);
      }
    }
    return newPhrase;
  }

  updateCompanionPhrase(phraseId, newTextOrPatch, category) {
    const rawText = (newTextOrPatch && typeof newTextOrPatch === 'object')
      ? newTextOrPatch.text
      : newTextOrPatch;
    const rawCategory = (newTextOrPatch && typeof newTextOrPatch === 'object')
      ? newTextOrPatch.category
      : category;
    const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMPANION_PHRASE_LENGTH);
    if (!phraseId || !cleaned) return false;
    const phrases = this.getCompanionPhrases();
    const target = phrases.find(p => p.id === phraseId);
    if (!target) return false;
    target.text = cleaned;
    if (rawCategory && typeof rawCategory === 'string') {
      target.category = rawCategory.trim();
    }
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: { phrases: [cleaned], petId: this.getActivePet?.()?.id || 'rex' }
        }));
      } catch (err) {
        ignoreExpectedError('CustomEvent companion-phrases-updated skipped in non-browser environment', err);
      }
    }
    return true;
  }

  deleteCompanionPhrase(phraseId) {
    const phrases = this.getCompanionPhrases();
    if (phrases.length <= 1) return false; // Always keep at least 1 phrase
    const next = phrases.filter(p => p.id !== phraseId);
    if (next.length === phrases.length) return false;
    this.state.parentSettings.companionPhrases = next;
    this.saveState();
    return true;
  }

  resetCompanionPhrasesToDefault() {
    if (!this.state.parentSettings || typeof this.state.parentSettings !== 'object') {
      this.state.parentSettings = { ...defaultState.parentSettings };
    }
    this.state.parentSettings.companionPhrases = DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
    this._recentCompanionPhraseIds = [];
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: {
            phrases: this.state.parentSettings.companionPhrases.map(p => p.text),
            petId: this.getActivePet?.()?.id || 'rex'
          }
        }));
      } catch (err) {
        ignoreExpectedError('CustomEvent companion-phrases-updated skipped in non-browser environment', err);
      }
    }
    return this.state.parentSettings.companionPhrases;
  }

  pickRandomCompanionPhrase(options = {}) {
    const basePhrases = this.getCompanionPhrases();
    const activePet = this.getActivePet ? this.getActivePet() : null;
    const customLines = activePet?.isCustom
      ? sanitizeCustomVoiceLines(activePet.customVoiceLines).map((text, idx) => ({
          id: `custom_${activePet.id}_${idx}`,
          category: idx === 1 ? 'bedtime' : 'custom',
          text,
          isCustomVoiceLine: true
        }))
      : [];

    let phrases = [...customLines, ...basePhrases];
    if (options && options.category === 'bedtime') {
      const bedtimeCustom = customLines.filter((p) => p.category === 'bedtime');
      if (bedtimeCustom.length > 0) {
        phrases = bedtimeCustom;
      } else {
        const bedtimeBase = basePhrases.filter((p) => p.category === 'bedtime');
        if (bedtimeBase.length > 0) phrases = bedtimeBase;
      }
    }

    if (phrases.length === 0) {
      return { id: 'cp_fallback', text: 'Rawr! You are doing an amazing job today, Little Hero!' };
    }
    if (phrases.length === 1) return phrases[0];

    if (!Array.isArray(this._recentCompanionPhraseIds)) {
      this._recentCompanionPhraseIds = [];
    }
    const maxRecent = Math.min(8, Math.floor(phrases.length / 2));
    const candidates = phrases.filter(p => !this._recentCompanionPhraseIds.includes(p.id));
    const pool = candidates.length > 0 ? candidates : phrases;
    const chosen = pool[Math.floor(Math.random() * pool.length)];

    this._recentCompanionPhraseIds.push(chosen.id);
    if (this._recentCompanionPhraseIds.length > maxRecent) {
      this._recentCompanionPhraseIds.shift();
    }
    return chosen;
  }

  // =========================================================================
  // PHASE 3: AUTHORITATIVE LEDGER & PER-KID HQ HELPERS
  // =========================================================================

  awardDancePartyRewards(coins, sourceKey = 'dance_party', heroId = null) {
    if (this._isHeroMismatch(heroId)) return null;
    const amt = Math.trunc(Number(coins) || 0);
    if (amt <= 0) return null;
    const hero = this.getSelectedHero() || this.state.selectedHero;
    if (!hero) return null;
    if (isLegacyLedger()) {
      hero.coins = (Number(hero.coins) || 0) + amt; // LEGACY_LEDGER
      return { coins: hero.coins };
    }
    const actId = activityTxnId(hero.id, 'dance_party', sourceKey, String(Date.now()));
    return ledgerClient.run('recordActivity', {
      heroId: hero.id,
      activityType: 'dance_party',
      activityId: actId,
      taskId: sourceKey,
      requestedTokens: amt
    }, {
      idemId: actId,
      optimistic: { heroId: hero.id, txnId: actId, deltas: { [CURRENCIES.HABIT_TOKENS]: amt } }
    });
  }

  awardWorldMapRewards(coins, xp, sourceKey = 'world_map', heroId = null) {
    if (this._isHeroMismatch(heroId)) return null;
    const c = Math.trunc(Number(coins) || 0);
    const x = Math.trunc(Number(xp) || 0);
    const hero = this.getSelectedHero() || this.state.selectedHero;
    if (!hero) return null;
    if (String(sourceKey || '').startsWith('world_')) {
      recordJourneyCompletion(this, {
        heroId: hero.id,
        kind: 'learning',
        taskId: sourceKey,
        title: String(sourceKey).replace(/^world_(quiz|read_along)_/, '').replace(/_/g, ' '),
        zone: 'Adventure Learning Games',
        boostExpedition: true
      });
    }
    if (isLegacyLedger()) {
      if (c > 0) hero.coins = (Number(hero.coins) || 0) + c; // LEGACY_LEDGER
      if (x > 0) hero.xp = (Number(hero.xp) || 0) + x; // LEGACY_LEDGER
      return { coins: hero.coins, xp: hero.xp };
    }
    const actId = activityTxnId(hero.id, 'world_map', sourceKey, String(Date.now()));
    return ledgerClient.run('recordActivity', {
      heroId: hero.id,
      activityType: 'world_map',
      activityId: actId,
      taskId: sourceKey,
      requestedTokens: c,
      requestedXp: x
    }, {
      idemId: actId,
      optimistic: {
        heroId: hero.id,
        txnId: actId,
        deltas: {
          [CURRENCIES.HABIT_TOKENS]: c,
          [CURRENCIES.HERO_XP]: x
        }
      }
    });
  }

  getHeroBalance(heroId, currency, petId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const hero = (this.state.heroes || []).find((h) => h && h.id === hid) || this.state.selectedHero;
    return walletService.balanceOf(hid, currency, petId, hero);
  }

  formatHeroBalance(heroId, currency, petId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const hero = (this.state.heroes || []).find((h) => h && h.id === hid) || this.state.selectedHero;
    return walletService.formatBalance(hid, currency, petId, hero);
  }

  getHeroHQ(heroId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const isActiveHero = !heroId || heroId === this.state.selectedHero?.id;
    const matchedHero = (this.state.selectedHero?.id === hid ? this.state.selectedHero : null) ||
      (this.state.heroes || []).find((h) => h && h.id === hid) ||
      null;
    const hero = matchedHero ||
      (!heroId ? (this.state.selectedHero || this.state.heroes?.[0] || null) : null);
    if (hero && (!hero.heroHQ || typeof hero.heroHQ !== 'object')) {
      hero.heroHQ = this._normalizeHeroHQRecord(hero.heroHQ, null, hero.featuredTrophyIds);
    }
    const defaultHQ = createDefaultHeroHQ();
    const base = hero?.heroHQ ? cloneJourneyValue(hero.heroHQ) : createDefaultHeroHQRecord();
    if (isLegacyLedger()) {
      return {
        ...defaultHQ,
        ...base,
        furnitureOwners: this.state.heroHQ?.furnitureOwners
          ? { ...this.state.heroHQ.furnitureOwners }
          : defaultHQ.furnitureOwners,
        redecorateDrawerOpen: isActiveHero ? Boolean(this.state.heroHQ?.redecorateDrawerOpen) : false,
        redecorateActiveCategory: isActiveHero
          ? (this.state.heroHQ?.redecorateActiveCategory || defaultHQ.redecorateActiveCategory)
          : defaultHQ.redecorateActiveCategory
      };
    }
    const profile = walletService.getHeroProfile(hid);
    const hq = profile?.hq;
    if (!hq || typeof hq !== 'object') {
      if (!matchedHero) {
        return { activeTheme: DEFAULT_HQ_THEME_ID, placedFurniture: {} };
      }
      return {
        ...base,
        activeTheme: base.themeId || DEFAULT_HQ_THEME_ID,
        placedFurniture: { ...base.equippedFurniture },
        redecorateDrawerOpen: isActiveHero ? Boolean(this.state.heroHQ?.redecorateDrawerOpen) : false,
        redecorateActiveCategory: isActiveHero
          ? (this.state.heroHQ?.redecorateActiveCategory || defaultHQ.redecorateActiveCategory)
          : defaultHQ.redecorateActiveCategory
      };
    }
    const themeId = hq.activeTheme || hq.themeId || base.themeId || DEFAULT_HQ_THEME_ID;
    const equippedFurniture = {
      ...base.equippedFurniture,
      ...(hq.placedFurniture || hq.equippedFurniture || {})
    };
    return {
      ...base,
      themeId,
      activeTheme: themeId,
      isNightMode: hq.isNightMode !== undefined ? Boolean(hq.isNightMode) : Boolean(base.isNightMode),
      equippedFurniture,
      placedFurniture: equippedFurniture,
      featuredTrophyIds: Array.isArray(hq.featuredTrophyIds) ? [...hq.featuredTrophyIds] : base.featuredTrophyIds,
      redecorateDrawerOpen: isActiveHero ? Boolean(this.state.heroHQ?.redecorateDrawerOpen) : false,
      redecorateActiveCategory: isActiveHero
        ? (this.state.heroHQ?.redecorateActiveCategory || defaultHQ.redecorateActiveCategory)
        : defaultHQ.redecorateActiveCategory
    };
  }

  isHQFurnitureOwnedByHero(heroId, itemId) {
    if (!itemId) return false;
    const item = getFurnitureItem(itemId);
    const itemCost = item ? (Number(item.costCoins ?? item.cost ?? 0) || 0) : null;
    if (item && (item.isStarter || item.unlockedByDefault || itemCost === 0)) {
      return true;
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    if (isLegacyLedger()) {
      const hero = (this.state.selectedHero?.id === hid ? this.state.selectedHero : null) ||
        (this.state.heroes || []).find((h) => h && h.id === hid);
      if (hero) {
        this._ensureHeroJourneyFields(hero);
        return (hero.heroHQ?.unlockedFurnitureIds || []).includes(itemId);
      }
      const unlocked = this.state.heroHQ?.unlockedFurnitureIds || [];
      return unlocked.includes(itemId);
    }
    return walletService.heroOwnsItem(hid, 'hq_furniture', itemId);
  }

  getTaskLockState(heroId, lockKey) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    if (isLegacyLedger()) {
      const pending = (this.state.pendingApprovals || []).some(
        (r) => r && r.status === 'pending' && r.kidId === hid && (r.taskId === lockKey || r.habitId === lockKey)
      );
      return { pending, needsRedo: false };
    }
    return {
      pending: walletService.hasPendingLock(hid, lockKey),
      needsRedo: walletService.needsRedo(hid, lockKey)
    };
  }

  updateHeroProfile(heroId, fields = {}, counters = {}) {
    const hid = heroId || this.state.selectedHero?.id;
    if (!hid) return Promise.resolve(false);
    const sanitizedFields = { ...(fields || {}) };
    if ('readingLevel' in sanitizedFields) {
      sanitizedFields.readingLevel = sanitizeReadingLevel(sanitizedFields.readingLevel);
    }
    if ('interests' in sanitizedFields) {
      sanitizedFields.interests = sanitizeInterests(sanitizedFields.interests);
    }
    if ('focusHabits' in sanitizedFields) {
      sanitizedFields.focusHabits = sanitizeFocusHabits(sanitizedFields.focusHabits);
    }
    if (isLegacyLedger()) {
      const hero = (this.state.heroes || []).find((h) => h && h.id === hid);
      if (hero) {
        Object.assign(hero, sanitizedFields);
        for (const [k, delta] of Object.entries(counters || {})) {
          hero[k] = (Number(hero[k]) || 0) + (Number(delta) || 0);
        }
        if (this.state.selectedHero && this.state.selectedHero.id === hid) {
          Object.assign(this.state.selectedHero, sanitizedFields);
          for (const [k, delta] of Object.entries(counters || {})) {
            this.state.selectedHero[k] = (Number(this.state.selectedHero[k]) || 0) + (Number(delta) || 0);
          }
        }
        this.saveState();
      }
      return Promise.resolve(true);
    }
    return ledgerClient.updateHeroProfileFields(this.state.household?.syncCode, hid, sanitizedFields, counters);
  }

  resetAllProgress() {
    this._isPreviewMode = false;
    this._previewSignUpPrompt = null;
    const freshState = JSON.parse(JSON.stringify(defaultState));
    this.state = typeof this._attachEphemeralPreviewAccessors === 'function'
      ? this._attachEphemeralPreviewAccessors(freshState)
      : freshState;
    ['tasks', 'habits', 'task_logs', 'bedtime_stories'].forEach((d) => this.markDomainDirty(d));
    this.saveState(true);
  }
}

export const store = attachLedgerBridge(new Store());
registerCustomPetsProvider(() => store?.state?.customPets || []);

// When deferred catalogs load later (e.g. when a lazy view opens), hydrate any
// parent-created custom items saved in state into the newly registered catalogs.
onCatalogRegistered('petGearStudio', (mod) => {
  const catalog = mod?.PET_GEAR_CATALOG;
  if (!catalog || !Array.isArray(store.state?.parentCustomGear)) return;
  store.state.parentCustomGear.forEach((item) => {
    if (item && item.socket && catalog[item.socket]) {
      if (!catalog[item.socket].some((g) => g.id === item.id)) {
        catalog[item.socket].unshift(item);
      }
    }
  });
});

onCatalogRegistered('heroHQ', (mod) => {
  const items = mod?.FURNITURE_ITEMS;
  if (!Array.isArray(items) || !Array.isArray(store.state?.parentCustomFurniture)) return;
  store.state.parentCustomFurniture.forEach((item) => {
    if (item && item.id && !items.some((f) => f.id === item.id)) {
      items.unshift(item);
    }
  });
});

onCatalogRegistered('hygieneBosses', (mod) => {
  const bosses = mod?.HYGIENE_BOSSES;
  if (!Array.isArray(bosses) || !Array.isArray(store.state?.parentCustomBosses)) return;
  store.state.parentCustomBosses.forEach((boss) => {
    if (boss && boss.id && !bosses.some((b) => b.id === boss.id)) {
      bosses.unshift(boss);
    }
  });
});

onCatalogRegistered('petsData', () => {
  if (!store?.state) return;
  store.state.pets = buildPetList(store.state.customPets);
  if (typeof store.notify === 'function') store.notify();
});

onCatalogRegistered('digitalRewardsCatalog', (mod) => {
  const catalog = mod?.DIGITAL_REWARDS_CATALOG;
  if (!Array.isArray(catalog) || !store?.state) return;
  const deletedSet = new Set(Array.isArray(store.state.deletedCustomItemIds) ? store.state.deletedCustomItemIds : []);
  if (!Array.isArray(store.state.digitalGear)) {
    store.state.digitalGear = [];
  }
  catalog.forEach((catItem) => {
    if (!catItem || !catItem.id || deletedSet.has(catItem.id)) return;
    const existingIdx = store.state.digitalGear.findIndex((d) => d && d.id === catItem.id);
    if (existingIdx === -1) {
      store.state.digitalGear.push({ ...catItem });
    } else {
      store.state.digitalGear[existingIdx] = {
        ...catItem,
        ...store.state.digitalGear[existingIdx],
        assetUrl: catItem.assetUrl,
        image: catItem.image,
        modelUrl: catItem.modelUrl || (isStandInModel(store.state.digitalGear[existingIdx].modelUrl) ? undefined : store.state.digitalGear[existingIdx].modelUrl),
        name: catItem.name,
        title: catItem.title,
        category: catItem.category,
        subCategory: catItem.subCategory,
        rarity: catItem.rarity
      };
    }
  });
  for (const list of [store.state.parentCustomWeapons, store.state.parentCustomGear, store.state.parentCustomFood]) {
    if (!Array.isArray(list)) continue;
    list.forEach((item) => {
      if (item && item.id && !deletedSet.has(item.id) && !catalog.some((c) => c && c.id === item.id)) {
        catalog.unshift(item);
      }
    });
  }
  if (typeof store.notify === 'function') store.notify();
});
