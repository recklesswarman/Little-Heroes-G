/**
 * src/state/workflows/cloudHydration.js
 *
 * Deferred cloud snapshot hydration and hero game-progress merge logic
 * extracted from src/state/store.js. Preloaded in parallel during Stage-2
 * cloud bootstrap (src/services/cloudBootstrap.js) before Firestore sync or
 * Firebase Auth listeners can fire.
 */

import { isLegacyLedger } from '../../services/ledgerFacade.js';
import { mergeCustomPets, buildPetList } from '../customPets.js';
import { getDigitalRewardsCatalog } from '../petFallbacks.js';
import { DEFAULT_COMPANION_PHRASES } from '../../data/companionPhrasesData.js';
import { getCatalog } from '../storeCatalogs.js';
import { createDefaultHero } from '../heroDefaults.js';
import {
  VALID_ADAPTIVE_DOMAINS,
  normalizeTimestamp,
  normalizeHeroProgress,
  getHygieneBosses,
  getFurnitureItems,
  getPetGearCatalog,
  normalizeStoryProfile,
  normalizeStoryControls
} from '../storeFallbacks.js';
import {
  isSplitHousehold,
  stableStringify
} from '../../../shared/domainSync.js';
import {
  mergePictureBookLibrary,
  withStoredBookPrefs
} from '../../../shared/storyweaver/library.js';
import {
  mergeStoryMemoryProfile,
  mergeBedtimeHistory,
  mergeWorldMapProgress,
  mergeGameMasteryMap,
  mergeExpeditionHistory,
  mergeActiveExpeditions,
  mergeUnlockedArtifacts,
  mergeRecentlyUnlocked,
  mergeDentalBattleHistory,
  mergeCleanseAlbum,
  mergeBrushStreakData,
  mergeWeeklyChallenges,
  mergeArcadeSessionHistory
} from '../../utils/heroProfileMerge.js';

const _parseLogTimestampMs = (raw) => {
  if (!raw) return 0;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string') return Date.parse(raw);
  if (raw instanceof Date) return raw.getTime();
  return new Date(raw).getTime();
};
const _sortLogsByTimestampDesc = (iterable, getRawTimestamp, limit = 300) => {
  const entries = [];
  for (const log of iterable) {
    entries.push({ log, ts: _parseLogTimestampMs(getRawTimestamp(log)) });
  }
  entries.sort((a, b) => b.ts - a.ts);
  const count = Math.min(entries.length, limit);
  const result = new Array(count);
  for (let i = 0; i < count; i++) {
    result[i] = entries[i].log;
  }
  return result;
};
const mergeMealPlans = (a, b) =>
  getCatalog('mealPlan')?.mergeMealPlans?.(a, b) || (b && typeof b === 'object' ? b : a);
const mergeSafetyLogs = (a, b, clearedAt) => {
  const fn = getCatalog('storyControls')?.mergeSafetyLogs;
  return fn ? fn(a, b, clearedAt) : (Array.isArray(b) && b.length ? b : (Array.isArray(a) ? a : []));
};

const DAILY_JOURNEY_MAX_DAYS = 7;
const DAILY_JOURNEY_MAX_ACTIVITIES = 40;
const DAILY_JOURNEY_MAX_HIGHLIGHTS = 15;

const _dailyJourneyActivityKey = (act) => {
  if (!act || typeof act !== 'object') return null;
  const idPart = act.id !== undefined && act.id !== null && String(act.id).trim() !== ''
    ? String(act.id).trim()
    : `${act.kind || ''}:${act.title || ''}:${act.zone || ''}`;
  const tsPart = String(act.completedAt || act.timestamp || '').trim();
  return `${idPart}::${tsPart}`;
};

const _dailyJourneyHighlightKey = (h) => {
  if (!h || typeof h !== 'object') return null;
  const titlePart = String(h.title || '').trim();
  if (!titlePart) return null;
  const zonePart = String(h.zone || '').trim();
  return `${titlePart}::${zonePart}`;
};

const _normalizeDayRecord = (raw) => {
  const rec = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const waypoints = Array.isArray(rec.completedWaypointIds)
    ? rec.completedWaypointIds.filter((id) => typeof id === 'string' && id.trim() !== '')
    : [];
  const activities = Array.isArray(rec.completedActivities)
    ? rec.completedActivities.filter((a) => a && typeof a === 'object')
    : [];
  const highlights = Array.isArray(rec.storyHighlights)
    ? rec.storyHighlights.filter((h) => h && typeof h === 'object' && String(h.title || '').trim() !== '')
    : [];
  return {
    completedWaypointIds: waypoints,
    completedActivities: activities,
    storyHighlights: highlights
  };
};

/**
 * Conflict-safe per-hero, per-day merge for state.dailyJourneyByHero.
 * Keeps the newest 7 day keys per hero, unions completedWaypointIds,
 * deduplicates completedActivities by identity + timestamp (max 40/day),
 * and deduplicates storyHighlights by (title, zone) (max 15/day).
 */
export function mergeDailyJourneyByHero(localRaw, remoteRaw) {
  const localMap = (localRaw && typeof localRaw === 'object' && !Array.isArray(localRaw)) ? localRaw : {};
  const remoteMap = (remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) ? remoteRaw : {};

  const heroIds = new Set([
    ...Object.keys(localMap),
    ...Object.keys(remoteMap)
  ]);

  const merged = {};
  let localRetainedNewer = false;

  for (const heroId of heroIds) {
    if (!heroId) continue;
    const localHeroDays = (localMap[heroId] && typeof localMap[heroId] === 'object' && !Array.isArray(localMap[heroId]))
      ? localMap[heroId]
      : {};
    const remoteHeroDays = (remoteMap[heroId] && typeof remoteMap[heroId] === 'object' && !Array.isArray(remoteMap[heroId]))
      ? remoteMap[heroId]
      : {};

    const allDayKeys = Array.from(new Set([
      ...Object.keys(localHeroDays),
      ...Object.keys(remoteHeroDays)
    ])).filter(Boolean).sort();

    const retainedDayKeys = allDayKeys.length > DAILY_JOURNEY_MAX_DAYS
      ? allDayKeys.slice(allDayKeys.length - DAILY_JOURNEY_MAX_DAYS)
      : allDayKeys;

    if (retainedDayKeys.length === 0) continue;
    const mergedHeroDays = {};

    for (const dayKey of retainedDayKeys) {
      const hasRemoteDay = Object.hasOwn(remoteHeroDays, dayKey) && remoteHeroDays[dayKey] && typeof remoteHeroDays[dayKey] === 'object';
      const localDay = _normalizeDayRecord(localHeroDays[dayKey]);
      const remoteDay = _normalizeDayRecord(remoteHeroDays[dayKey]);

      if (!hasRemoteDay) {
        localRetainedNewer = true;
      }

      // 1. Union completedWaypointIds
      const mergedWaypoints = [];
      const seenWaypoints = new Set();
      for (const wpId of [...localDay.completedWaypointIds, ...remoteDay.completedWaypointIds]) {
        if (!seenWaypoints.has(wpId)) {
          seenWaypoints.add(wpId);
          mergedWaypoints.push(wpId);
        }
      }
      if (hasRemoteDay) {
        const remoteWpSet = new Set(remoteDay.completedWaypointIds);
        if (mergedWaypoints.some((wpId) => !remoteWpSet.has(wpId))) {
          localRetainedNewer = true;
        }
      }

      // 2. Deduplicate completedActivities by identity + timestamp, newest first, max 40
      const activityByKey = new Map();
      const remoteActKeys = new Set();
      for (const act of remoteDay.completedActivities) {
        const k = _dailyJourneyActivityKey(act);
        if (!k) continue;
        remoteActKeys.add(k);
        if (!activityByKey.has(k)) {
          activityByKey.set(k, { ...act });
        }
      }
      for (const act of localDay.completedActivities) {
        const k = _dailyJourneyActivityKey(act);
        if (!k) continue;
        if (!activityByKey.has(k)) {
          activityByKey.set(k, { ...act });
        }
      }
      const mergedActivities = Array.from(activityByKey.values())
        .sort((a, b) => (_parseLogTimestampMs(b.completedAt || b.timestamp) || 0) - (_parseLogTimestampMs(a.completedAt || a.timestamp) || 0))
        .slice(0, DAILY_JOURNEY_MAX_ACTIVITIES);

      if (hasRemoteDay) {
        for (const act of mergedActivities) {
          const k = _dailyJourneyActivityKey(act);
          if (k && !remoteActKeys.has(k)) {
            localRetainedNewer = true;
            break;
          }
        }
      }

      // 3. Deduplicate storyHighlights by (title, zone), newest first, max 15
      const highlightByKey = new Map();
      const remoteHighlightKeys = new Set();
      for (const h of remoteDay.storyHighlights) {
        const k = _dailyJourneyHighlightKey(h);
        if (!k) continue;
        remoteHighlightKeys.add(k);
        const existing = highlightByKey.get(k);
        if (!existing || (_parseLogTimestampMs(h.completedAt) || 0) > (_parseLogTimestampMs(existing.completedAt) || 0)) {
          highlightByKey.set(k, { ...(existing || {}), ...h });
        }
      }
      for (const h of localDay.storyHighlights) {
        const k = _dailyJourneyHighlightKey(h);
        if (!k) continue;
        const existing = highlightByKey.get(k);
        if (!existing) {
          highlightByKey.set(k, { ...h });
        } else {
          const localTs = _parseLogTimestampMs(h.completedAt) || 0;
          const existingTs = _parseLogTimestampMs(existing.completedAt) || 0;
          if (localTs > existingTs) {
            highlightByKey.set(k, {
              ...existing,
              ...h,
              waypointId: h.waypointId ?? existing.waypointId ?? null,
              waypointTitle: h.waypointTitle ?? existing.waypointTitle ?? null
            });
          } else {
            highlightByKey.set(k, {
              ...h,
              ...existing,
              waypointId: existing.waypointId ?? h.waypointId ?? null,
              waypointTitle: existing.waypointTitle ?? h.waypointTitle ?? null
            });
          }
        }
      }
      const mergedHighlights = Array.from(highlightByKey.values())
        .sort((a, b) => (_parseLogTimestampMs(b.completedAt) || 0) - (_parseLogTimestampMs(a.completedAt) || 0))
        .slice(0, DAILY_JOURNEY_MAX_HIGHLIGHTS);

      if (hasRemoteDay) {
        for (const h of mergedHighlights) {
          const k = _dailyJourneyHighlightKey(h);
          if (k && !remoteHighlightKeys.has(k)) {
            localRetainedNewer = true;
            break;
          }
        }
      }

      mergedHeroDays[dayKey] = {
        completedWaypointIds: mergedWaypoints,
        completedActivities: mergedActivities,
        storyHighlights: mergedHighlights
      };
    }

    merged[heroId] = mergedHeroDays;
  }

  const changed = stableStringify(merged) !== stableStringify(localMap);
  return { merged, changed, localRetainedNewer };
}

const _storyMetaTimestampMs = (story) => {
  if (!story || typeof story !== 'object') return 0;
  return _parseLogTimestampMs(story.updatedAt ?? story.savedAt ?? story.createdAt ?? 0) || 0;
};

const _storyFavoriteTimestampMs = (story) => {
  if (!story || typeof story !== 'object') return 0;
  return _parseLogTimestampMs(story.favoriteUpdatedAt ?? story.updatedAt ?? story.savedAt ?? story.createdAt ?? 0) || 0;
};

const _storySortTimestampMs = (story) => {
  if (!story || typeof story !== 'object') return 0;
  return _parseLogTimestampMs(story.savedAt ?? story.createdAt ?? story.updatedAt ?? 0) || 0;
};

/**
 * Conflict-safe story-ID merge for state.bedtimeStoryLibrary (non-split households).
 * Preserves stories created on either device and resolves concurrent favorite toggles
 * and metadata updates by newest timestamp.
 */
export function mergeBedtimeStoryLibraries(localRaw, remoteRaw) {
  const localList = Array.isArray(localRaw) ? localRaw.filter((s) => s && typeof s === 'object' && s.id) : [];
  const remoteList = Array.isArray(remoteRaw) ? remoteRaw.filter((s) => s && typeof s === 'object' && s.id) : [];

  const localById = new Map();
  for (const s of localList) {
    const id = String(s.id);
    if (!localById.has(id)) localById.set(id, s);
  }
  const remoteById = new Map();
  for (const s of remoteList) {
    const id = String(s.id);
    if (!remoteById.has(id)) remoteById.set(id, s);
  }

  const allIds = new Set([...localById.keys(), ...remoteById.keys()]);
  const mergedList = [];
  let localRetainedNewer = false;

  for (const id of allIds) {
    const localStory = localById.get(id) || null;
    const remoteStory = remoteById.get(id) || null;

    if (localStory && !remoteStory) {
      mergedList.push({ ...localStory });
      localRetainedNewer = true;
      continue;
    }
    if (!localStory && remoteStory) {
      mergedList.push({ ...remoteStory });
      continue;
    }

    const localMetaTs = _storyMetaTimestampMs(localStory);
    const remoteMetaTs = _storyMetaTimestampMs(remoteStory);
    const localFavTs = _storyFavoriteTimestampMs(localStory);
    const remoteFavTs = _storyFavoriteTimestampMs(remoteStory);

    const mergedStory = localMetaTs > remoteMetaTs
      ? { ...remoteStory, ...localStory }
      : { ...localStory, ...remoteStory };

    if (localFavTs > remoteFavTs) {
      mergedStory.isFavorite = Boolean(localStory.isFavorite);
      if (localStory.favoriteUpdatedAt !== undefined) {
        mergedStory.favoriteUpdatedAt = localStory.favoriteUpdatedAt;
      }
    } else if (remoteFavTs > localFavTs) {
      mergedStory.isFavorite = Boolean(remoteStory.isFavorite);
      if (remoteStory.favoriteUpdatedAt !== undefined) {
        mergedStory.favoriteUpdatedAt = remoteStory.favoriteUpdatedAt;
      }
    }

    if (
      (localMetaTs > remoteMetaTs && stableStringify(mergedStory) !== stableStringify(remoteStory)) ||
      (localFavTs > remoteFavTs && Boolean(mergedStory.isFavorite) !== Boolean(remoteStory.isFavorite))
    ) {
      localRetainedNewer = true;
    }

    mergedList.push(mergedStory);
  }

  mergedList.sort((a, b) => _storySortTimestampMs(b) - _storySortTimestampMs(a));
  const changed = stableStringify(mergedList) !== stableStringify(localList);
  return { merged: mergedList, changed, localRetainedNewer };
}

function _hasNonDefaultHeroProgress(progress) {
  if (!progress || typeof progress !== 'object') return false;
  const norm = normalizeHeroProgress(progress);
  return Boolean(
    norm.tiers.math ||
    norm.tiers.reading ||
    norm.tiers.general ||
    norm.tierStamps.math > 0 ||
    norm.tierStamps.reading > 0 ||
    norm.tierStamps.general > 0 ||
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
  for (const domain of VALID_ADAPTIVE_DOMAINS) {
    const lTier = local.tiers[domain];
    const rTier = remote.tiers[domain];
    const lStamp = local.tierStamps[domain];
    const rStamp = remote.tierStamps[domain];

    // A null tier with a non-zero tierStamp is a domain-scoped reset tombstone.
    const lDomainResetAt = Math.max(local.tiersResetAt, lTier === null ? lStamp : 0);
    const rDomainResetAt = Math.max(remote.tiersResetAt, rTier === null ? rStamp : 0);
    const domainMergedResetAt = Math.max(lDomainResetAt, rDomainResetAt);

    const lInvalidated = lTier !== null && domainMergedResetAt > 0 && (
      lStamp > 0 ? lStamp <= domainMergedResetAt : rDomainResetAt > lDomainResetAt
    );
    const rInvalidated = rTier !== null && domainMergedResetAt > 0 && (
      rStamp > 0 ? rStamp <= domainMergedResetAt : lDomainResetAt > rDomainResetAt
    );

    const effLTier = lInvalidated ? null : lTier;
    const effLStamp = lInvalidated ? 0 : lStamp;
    const effRTier = rInvalidated ? null : rTier;
    const effRStamp = rInvalidated ? 0 : rStamp;

    if (effLTier === null && effRTier === null) {
      mergedTiers[domain] = null;
      mergedTierStamps[domain] = domainMergedResetAt > mergedResetAt ? domainMergedResetAt : 0;
      if (rTier !== null || (lDomainResetAt > rDomainResetAt && lDomainResetAt > mergedResetAt)) {
        localRetainedNewer = true;
      }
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
      const lLp = normalizeTimestamp(lRec.lp);
      const rLp = normalizeTimestamp(rRec.lp);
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
      const lLp = normalizeTimestamp(lSim.lp);
      const rLp = normalizeTimestamp(rSim.lp);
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
        const lLp = normalizeTimestamp(typeof lVal === 'object' ? lVal.lp : 0);
        const rLp = normalizeTimestamp(typeof rVal === 'object' ? rVal.lp : 0);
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

export function hydrateFromCloud(store, cloudData, deps) {
  const {
    defaultState,
    KID_AVATARS,
    HERO_MIRROR_NON_ENUMERABLE_KEYS,
    HERO_TIER_STAMPED_FIELDS,
    PARENT_SETTINGS_UNSTAMPED,
    DEFAULT_SCREEN_TIME_LOCK_MESSAGE,
    DEFAULT_HERO_HQ_EQUIPPED_FURNITURE,
    EXPEDITION_HISTORY_CAP,
    readHeroStampedField,
    stampedFieldSnapshot,
    cloneJourneyValue,
    sanitizePendingGiftCrates,
    hasHeroEarnedProgress,
    mergeResolvedApprovals
  } = deps;

  if (!cloudData) return;

  // 0. Check if this device has been revoked by a parent
  const myDeviceId = store.syncService?.getDeviceId ? store.syncService.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
  
  // Grace window for device that just successfully re-authenticated with the household code
  const isJustRejoined = Boolean(
    store.lastRejoinedTimestamp && 
    (Date.now() - store.lastRejoinedTimestamp < 15000)
  );

  const isRevoked = !isJustRejoined && Boolean(
    store.state.isDeviceRevoked === true ||
    (myDeviceId && (
      cloudData.devices?.[myDeviceId]?.revoked === true ||
      (Array.isArray(cloudData.revokedDeviceIds) && cloudData.revokedDeviceIds.includes(myDeviceId))
    ))
  );

  if (isRevoked) {
    console.warn(`🚫 Device ${myDeviceId} has been logged out of household by parent.`);
    store.handleDeviceRevoked();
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

  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  if (store.state.pendingHouseholdHandoff === true || store.state.householdSetupStep === 'handoff') {
    store.state.householdSetupStep = 'handoff';
  } else {
    store.state.householdSetupStep = 'ready';
  }
  store.state.isDeviceRevoked = false;

  let legacyRepairPushNeeded = false;
  let householdRepairPushNeeded = false;
  let dailyJourneyChanged = false;
  let bedtimeStoryLibraryChanged = false;
  const splitHousehold = isSplitHousehold(cloudData);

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
      'pendingHouseholdHandoff',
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
      // Flat active-hero wardrobe, dye, and hero card mirrors are retired at the
      // household level; per-hero records are authoritative and top-level mirrors
      // are derived from selectedHero during post-hydration reconciliation.
      'equippedGearMap',
      'equippedPetGear',
      'equippedPetGearSlots',
      'equippedPetGearMap',
      'customGearDyesMap',
      'savedHeroCards',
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
      'recentlyUnlocked',
      'heroForge',
      'gameMasteryMap',
      'movementSessionHistory',
      // Daily journey progress and non-split bedtime story library merge
      // conflict-safely right after this loop so concurrent device writes
      // never wipe sibling waypoints, activities, highlights, or stories.
      'dailyJourneyByHero',
      'bedtimeStoryLibrary',
      // Custom pets are unioned by id further down (section 4), so another
      // device's older list can't drop a pet that was just made here.
      'customPets'
    ]);
    Object.entries(cloudData.stateSnapshot).forEach(([key, value]) => {
      if (!localOnlyKeys.has(key) && value !== undefined && !(value && typeof value === 'object' && (value._methodName || value.__op))) {
        store.state[key] = value;
      }
    });
    if (cloudData.stateSnapshot.mealPlan && typeof cloudData.stateSnapshot.mealPlan === 'object') {
      store.state.mealPlan = mergeMealPlans(store.state.mealPlan, cloudData.stateSnapshot.mealPlan);
    }
    const incomingDailyJourney = (cloudData.stateSnapshot.dailyJourneyByHero && typeof cloudData.stateSnapshot.dailyJourneyByHero === 'object')
      ? cloudData.stateSnapshot.dailyJourneyByHero
      : ((cloudData.dailyJourneyByHero && typeof cloudData.dailyJourneyByHero === 'object') ? cloudData.dailyJourneyByHero : null);
    if (incomingDailyJourney || (store.state.dailyJourneyByHero && typeof store.state.dailyJourneyByHero === 'object' && Object.keys(store.state.dailyJourneyByHero).length > 0)) {
      const journeyRes = mergeDailyJourneyByHero(store.state.dailyJourneyByHero, incomingDailyJourney || {});
      store.state.dailyJourneyByHero = journeyRes.merged;
      if (journeyRes.changed) dailyJourneyChanged = true;
      if (journeyRes.localRetainedNewer) householdRepairPushNeeded = true;
    }
    if (!splitHousehold) {
      const incomingStories = Array.isArray(cloudData.stateSnapshot.bedtimeStoryLibrary)
        ? cloudData.stateSnapshot.bedtimeStoryLibrary
        : (Array.isArray(cloudData.bedtimeStoryLibrary) ? cloudData.bedtimeStoryLibrary : null);
      if (incomingStories || (Array.isArray(store.state.bedtimeStoryLibrary) && store.state.bedtimeStoryLibrary.length > 0)) {
        const storyRes = mergeBedtimeStoryLibraries(store.state.bedtimeStoryLibrary, incomingStories || []);
        store.state.bedtimeStoryLibrary = storyRes.merged;
        if (storyRes.changed) bedtimeStoryLibraryChanged = true;
        if (storyRes.localRetainedNewer) householdRepairPushNeeded = true;
      }
    }
    // Merge shared household movementSessionHistory audit log by entry id
    const incomingMovement = Array.isArray(cloudData.stateSnapshot.movementSessionHistory)
      ? cloudData.stateSnapshot.movementSessionHistory
      : (Array.isArray(cloudData.movementSessionHistory) ? cloudData.movementSessionHistory : null);
    if (incomingMovement) {
      const byMoveId = new Map();
      [...(Array.isArray(store.state.movementSessionHistory) ? store.state.movementSessionHistory : []), ...incomingMovement].forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return;
        const k = entry.id || `${entry.heroId || 'legacy'}_${entry.routineId || 'movement_entry'}_${entry.timestamp || entry.dateIso || idx}`;
        if (!byMoveId.has(k)) byMoveId.set(k, entry);
      });
      store.state.movementSessionHistory = Array.from(byMoveId.values())
        .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
        .slice(0, 100);
    }
    // Merge shared parent definitions (parentHiddenChests & customLandmarks) from cloud worldAdventureMap
    const incomingWorldMap = cloudData.stateSnapshot.worldAdventureMap || cloudData.worldAdventureMap;
    if (incomingWorldMap && typeof incomingWorldMap === 'object') {
      if (!store.state.worldAdventureMap || typeof store.state.worldAdventureMap !== 'object') {
        store.state.worldAdventureMap = cloneJourneyValue(defaultState.worldAdventureMap);
      }
      if (Array.isArray(incomingWorldMap.parentHiddenChests)) {
        store.state.worldAdventureMap.parentHiddenChests = incomingWorldMap.parentHiddenChests.map((c) => {
          if (!c || typeof c !== 'object') return c;
          const copy = cloneJourneyValue(c);
          delete copy.unlocked;
          return copy;
        });
      }
      if (Array.isArray(incomingWorldMap.customLandmarks)) {
        store.state.worldAdventureMap.customLandmarks = incomingWorldMap.customLandmarks.map((l) => {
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

  // Also handle top-level dailyJourneyByHero / non-split bedtimeStoryLibrary when stateSnapshot is absent
  if (!cloudData.stateSnapshot || typeof cloudData.stateSnapshot !== 'object') {
    if (cloudData.dailyJourneyByHero && typeof cloudData.dailyJourneyByHero === 'object') {
      const journeyRes = mergeDailyJourneyByHero(store.state.dailyJourneyByHero, cloudData.dailyJourneyByHero);
      store.state.dailyJourneyByHero = journeyRes.merged;
      if (journeyRes.changed) dailyJourneyChanged = true;
      if (journeyRes.localRetainedNewer) householdRepairPushNeeded = true;
    }
    if (!splitHousehold && Array.isArray(cloudData.bedtimeStoryLibrary)) {
      const storyRes = mergeBedtimeStoryLibraries(store.state.bedtimeStoryLibrary, cloudData.bedtimeStoryLibrary);
      store.state.bedtimeStoryLibrary = storyRes.merged;
      if (storyRes.changed) bedtimeStoryLibraryChanged = true;
      if (storyRes.localRetainedNewer) householdRepairPushNeeded = true;
    }
  }

  // Sanitize cloud-synced gift crate splineUrl values at the sync boundary so
  // non-allowlisted iframe URLs never persist in client state.
  if (Array.isArray(cloudData.stateSnapshot?.pendingGiftCrates)) {
    store.state.pendingGiftCrates = sanitizePendingGiftCrates(cloudData.stateSnapshot.pendingGiftCrates);
  } else if (Array.isArray(cloudData.pendingGiftCrates)) {
    store.state.pendingGiftCrates = sanitizePendingGiftCrates(cloudData.pendingGiftCrates);
  } else if (Array.isArray(store.state.pendingGiftCrates)) {
    store.state.pendingGiftCrates = sanitizePendingGiftCrates(store.state.pendingGiftCrates);
  }

  // 1. Household Details & Parent Administrators
  if (!store.state.household || typeof store.state.household !== 'object') {
    store.state.household = { ...defaultState.household };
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
        store.state.household[k] = v;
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
    store.state.household.name = incomingName;
  }
  const incomingCode = (cloudData.syncCode || cloudData.householdCode || cloudData.household?.syncCode || snapshotHousehold?.syncCode);
  if (incomingCode) {
    store.state.household.syncCode = incomingCode.trim().toUpperCase();
  }
  const incomingParents = cloudData.parents || cloudData.household?.parents || (Array.isArray(snapshotHousehold?.parents) && snapshotHousehold.parents.length > 0 ? snapshotHousehold.parents : null);
  if (incomingParents && Array.isArray(incomingParents)) {
    store.state.household.parents = incomingParents;
  }
  const incomingParentUids = cloudData.parentUids || cloudData.household?.parentUids || (Array.isArray(snapshotHousehold?.parentUids) && snapshotHousehold.parentUids.length > 0 ? snapshotHousehold.parentUids : null);
  if (incomingParentUids && Array.isArray(incomingParentUids)) {
    store.state.household.parentUids = incomingParentUids;
  }
  const incomingParentEmails = cloudData.parentEmails || cloudData.household?.parentEmails || (Array.isArray(snapshotHousehold?.parentEmails) && snapshotHousehold.parentEmails.length > 0 ? snapshotHousehold.parentEmails : null);
  if (incomingParentEmails && Array.isArray(incomingParentEmails)) {
    store.state.household.parentEmails = incomingParentEmails;
  }
  const incomingPendingParentEmails = cloudData.pendingParentEmails || cloudData.household?.pendingParentEmails || (Array.isArray(snapshotHousehold?.pendingParentEmails) && snapshotHousehold.pendingParentEmails.length > 0 ? snapshotHousehold.pendingParentEmails : null);
  if (incomingPendingParentEmails && Array.isArray(incomingPendingParentEmails)) {
    store.state.household.pendingParentEmails = incomingPendingParentEmails;
  }
  store.state.household.lastSync = 'Synced Just Now';

  // 2. Deleted Heroes Tracking (Prevents resurrecting deleted kids across devices)
  if (cloudData.deletedHeroIds && Array.isArray(cloudData.deletedHeroIds)) {
    store.state.deletedHeroIds = Array.from(new Set([
      ...(store.state.deletedHeroIds || []),
      ...cloudData.deletedHeroIds
    ]));
  }
  const deletedHeroIdsSet = new Set(store.state.deletedHeroIds || []);

  // 2b. Deleted Custom Items Tracking (Prevents resurrecting deleted custom weapons/items across devices)
  const incomingDeletedCustomItems = [
    ...(Array.isArray(cloudData.deletedCustomItemIds) ? cloudData.deletedCustomItemIds : []),
    ...(Array.isArray(cloudData.stateSnapshot?.deletedCustomItemIds) ? cloudData.stateSnapshot.deletedCustomItemIds : [])
  ].filter(Boolean);
  if (incomingDeletedCustomItems.length > 0 || Array.isArray(store.state.deletedCustomItemIds)) {
    store.state.deletedCustomItemIds = Array.from(new Set([
      ...(store.state.deletedCustomItemIds || []).filter(Boolean),
      ...incomingDeletedCustomItems
    ]));
  }
  const deletedCustomItemIdsSet = new Set(store.state.deletedCustomItemIds || []);

  // 3. Heroes & Kid Profiles (Smart Merge from heroesMap AND heroes array)
  const cloudHeroExplicitWardrobeKeys = new Map();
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
    store.syncSelectedHeroWithHeroes();
    store.stampHeroFieldChanges();

    // Legacy fallback, used only for a field neither side has stamped yet
    // (data from before fieldStamps existed): if this device has a local
    // push queued or in flight, the inbound snapshot may predate it.
    const trustLocalRewards = Boolean(store.syncService?.hasPendingLocalChanges?.());

    // Merge with local heroes so no kids or progress are dropped
    const mergedHeroes = incomingHeroes.map((cloudH) => {
      const localH = (store.state.heroes || []).find((h) => h.id === cloudH.id);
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
          if (String(localH[field] ?? '') !== String(cloudValue ?? '')) legacyRepairPushNeeded = true;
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
        legacyRepairPushNeeded = true;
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
        legacyRepairPushNeeded = true;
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
        mergedPictureBookLibrary = withStoredBookPrefs(mergedPictureBookLibrary, localH.pictureBookLibrary);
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
        storyMemory: mergeStoryMemoryProfile(localH?.storyMemory, cloudH.storyMemory),
        bedtimeHistory: mergeBedtimeHistory(localH?.bedtimeHistory, cloudH.bedtimeHistory),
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
              legacyRepairPushNeeded = true;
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
        equippedPetGear: cloudH.equippedPetGear !== undefined ? cloudH.equippedPetGear : (localH?.equippedPetGear ?? null),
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
        arcadeSessionHistory: mergeArcadeSessionHistory(localH?.arcadeSessionHistory, cloudH.arcadeSessionHistory),
        arcadeCoinsEarnedToday: cloudH.arcadeCoinsEarnedToday !== undefined ? Number(cloudH.arcadeCoinsEarnedToday) : (localH?.arcadeCoinsEarnedToday ?? 0),
        arcadeCoinsLastDate: cloudH.arcadeCoinsLastDate || localH?.arcadeCoinsLastDate || '',
        inventory: Array.from(new Set([...(localH?.inventory || []), ...(cloudH.inventory || [])])).filter(id => !deletedCustomItemIdsSet.has(id)),
        ...(Array.isArray(localH?.recentlyUnlocked) || Array.isArray(cloudH.recentlyUnlocked)
          ? { recentlyUnlocked: mergeRecentlyUnlocked(localH?.recentlyUnlocked, cloudH.recentlyUnlocked) }
          : {}),
        dentalBadges: Array.from(new Set(['enamel_guardian', ...(localH?.dentalBadges || []), ...(cloudH.dentalBadges || [])])),
        unlockedTrophyIds: Array.from(new Set(['rookie_hero_crest', ...(localH?.unlockedTrophyIds || []), ...(cloudH.unlockedTrophyIds || [])])),
        colosseumBossesDefeated: Array.from(new Set([...(localH?.colosseumBossesDefeated || []), ...(cloudH.colosseumBossesDefeated || [])])),
        featuredTrophyIds: Array.isArray(cloudH.featuredTrophyIds)
          ? [...cloudH.featuredTrophyIds]
          : (Array.isArray(localH?.featuredTrophyIds) ? [...localH.featuredTrophyIds] : ['rookie_hero_crest']),
        dentalBattleHistory: mergeDentalBattleHistory(localH?.dentalBattleHistory, cloudH.dentalBattleHistory),
        cleanseAlbum: mergeCleanseAlbum(localH?.cleanseAlbum, cloudH.cleanseAlbum),
        brushStreakData: mergeBrushStreakData(localH?.brushStreakData, cloudH.brushStreakData, localH?.brushStreak, cloudH.brushStreak),
        weeklyChallenges: mergeWeeklyChallenges(localH?.weeklyChallenges, cloudH.weeklyChallenges),
        bossRotationQueue: (() => {
          const validBossIds = new Set(getHygieneBosses().map((b) => b.id));
          const rawQ = (Array.isArray(localH?.bossRotationQueue) && localH.bossRotationQueue.length > 0)
            ? localH.bossRotationQueue
            : (Array.isArray(cloudH.bossRotationQueue) ? cloudH.bossRotationQueue : []);
          return validBossIds.size > 0 ? rawQ.filter((id) => validBossIds.has(id)) : rawQ;
        })(),
        lastBossId: localH?.lastBossId || cloudH.lastBossId || null,
        lastBrushedMorning: localH?.lastBrushedMorning || cloudH.lastBrushedMorning || null,
        lastBrushedEvening: localH?.lastBrushedEvening || cloudH.lastBrushedEvening || null,
        brushStreak: mergeBrushStreakData(localH?.brushStreakData, cloudH.brushStreakData, localH?.brushStreak, cloudH.brushStreak).count,
        dentalHabits: {
          morningBrushDate: localH?.dentalHabits?.morningBrushDate || cloudH.dentalHabits?.morningBrushDate || null,
          bedtimeBrushDate: localH?.dentalHabits?.bedtimeBrushDate || cloudH.dentalHabits?.bedtimeBrushDate || null
        },
        hazardRotationQueue: (Array.isArray(localH?.hazardRotationQueue) && localH.hazardRotationQueue.length > 0)
          ? [...localH.hazardRotationQueue]
          : (Array.isArray(cloudH.hazardRotationQueue) ? [...cloudH.hazardRotationQueue] : []),
        lastHazardId: localH?.lastHazardId || cloudH.lastHazardId || null,
        flawlessZonesBest: Math.max(Number(localH?.flawlessZonesBest) || 0, Number(cloudH.flawlessZonesBest) || 0),
        worldMapProgress: mergeWorldMapProgress(localH?.worldMapProgress, cloudH.worldMapProgress, { preferLocal: preferLocalRewards }),
        heroHQ: (() => {
          const hasCloudHQ = Boolean(
            (cloudH.heroHQ && typeof cloudH.heroHQ === 'object') ||
            (cloudH.hq && typeof cloudH.hq === 'object')
          );
          const l = store._normalizeHeroHQRecord(localH?.heroHQ, null, localH?.featuredTrophyIds, localH?.hq, localH);
          const c = store._normalizeHeroHQRecord(cloudH.heroHQ, null, cloudH.featuredTrophyIds, cloudH.hq, cloudH);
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
        expeditionHistory: mergeExpeditionHistory(localH?.expeditionHistory, cloudH.expeditionHistory),
        activeExpeditions: mergeActiveExpeditions(
          localH?.activeExpeditions,
          cloudH.activeExpeditions,
          mergeExpeditionHistory(localH?.expeditionHistory, cloudH.expeditionHistory),
          { preferLocal: preferLocalRewards }
        ),
        unlockedArtifacts: mergeUnlockedArtifacts(localH?.unlockedArtifacts, cloudH.unlockedArtifacts),
        gameMasteryMap: mergeGameMasteryMap(localH?.gameMasteryMap, cloudH.gameMasteryMap),
        aiQuests: (
          (store.state.heroAiQuestsMap?.[cloudH.id]?.length > 0)
            ? store.state.heroAiQuestsMap[cloudH.id]
            : (localH?.aiQuests && localH.aiQuests.length > 0)
              ? localH.aiQuests
              : (store.state.selectedHero?.id === cloudH.id && store.state.selectedHero?.aiQuests?.length > 0)
                ? store.state.selectedHero.aiQuests
                : (cloudH?.aiQuests || [])
        ).filter((q) => q && (!q.heroId || q.heroId === cloudH.id))
      };
    });

    // Also preserve any local heroes that aren't yet in incomingHeroes AND not deleted
    (store.state.heroes || []).forEach((localH) => {
      if (localH && localH.id && !deletedHeroIdsSet.has(localH.id) && !mergedHeroes.some((h) => h.id === localH.id)) {
        if (Array.isArray(localH.inventory)) {
          localH.inventory = localH.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
        }
        mergedHeroes.push(localH);
      }
    });

    if (mergedHeroes.length === 0) {
      // Guarantee at least 1 hero
      const freshHero = createDefaultHero({
        id: 'hero_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        avatar: KID_AVATARS[0]?.url || defaultState.selectedHero.avatar,
        habitatSlots: 1,
        equippedWeapon: null,
        equippedPetGear: null,
        inventory: [],
        consumables: {}
      });
      mergedHeroes.push(freshHero);
    }

    // Which sanctuary panel is open belongs to this screen only. Older uploads still carry
    // it in hero records, which reopened a panel right after the child closed it.
    const liveDrawerHeroId = store.state.selectedHero?.id;
    const liveDrawer = store.state.selectedHero?.petSanctuary?.activeDrawer ?? null;
    for (const hero of mergedHeroes) {
      if (hero?.petSanctuary) hero.petSanctuary = { ...hero.petSanctuary, activeDrawer: null };
    }

    store.state.heroes = mergedHeroes;

    // Update active selectedHero with matching merged data (preserve active kid on this device)
    const currentId = store.state.selectedHero?.id;
    let matchedHero = store.state.heroes.find((h) => h.id === currentId);
    if (!matchedHero) {
      matchedHero = store.state.heroes[0];
    }
    if (matchedHero) {
      const previousSelectedHeroId = store.state.selectedHero?.id;
      const existingHeroQuests = (previousSelectedHeroId && previousSelectedHeroId === matchedHero.id)
        ? (store.state.selectedHero?.aiQuests || []).filter((q) => q && (!q.heroId || q.heroId === matchedHero.id))
        : [];
      store.state.selectedHero = {
        ...defaultState.selectedHero,
        ...matchedHero,
        ...(matchedHero.petSanctuary && typeof store._clonePetSanctuaryState === 'function'
          ? { petSanctuary: store._clonePetSanctuaryState(matchedHero.petSanctuary) }
          : {})
      };
      if (store.state.selectedHero.petSanctuary && matchedHero.id === liveDrawerHeroId) {
        store.state.selectedHero.petSanctuary.activeDrawer = liveDrawer;
      }
      if ((!store.state.selectedHero.aiQuests || store.state.selectedHero.aiQuests.length === 0) && existingHeroQuests.length > 0) {
        store.state.selectedHero.aiQuests = existingHeroQuests;
      }
    }

    // Values just adopted from the cloud are not local changes.
    store.resetHeroFieldBaseline();
  }

  // Record which per-hero wardrobe/card keys were explicitly present on incoming cloud heroes
  // so legacy flat-field fallback below only runs for genuinely unmigrated heroes.
  if (incomingHeroes.length > 0) {
    incomingHeroes.forEach((cloudH) => {
      if (!cloudH?.id) return;
      const explicit = new Set();
      for (const k of ['equippedPetGear', 'equippedPetGearMap', 'customGearDyesMap', 'savedHeroCards']) {
        if (Object.hasOwn(cloudH, k)) explicit.add(k);
      }
      cloudHeroExplicitWardrobeKeys.set(cloudH.id, explicit);
    });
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
    store.state.petStatsMap = { ...store.state.petStatsMap, ...cloudData.petStatsMap };
    if (store.state.selectedHero && !store.state.selectedHero.petStatsMap) {
      store.state.selectedHero.petStatsMap = { ...cloudData.petStatsMap };
    }
  }
  if (cloudData.petLevelMap && typeof cloudData.petLevelMap === 'object') {
    store.state.petLevelMap = { ...store.state.petLevelMap, ...cloudData.petLevelMap };
    if (store.state.selectedHero && !store.state.selectedHero.petLevelMap) {
      store.state.selectedHero.petLevelMap = { ...cloudData.petLevelMap };
    }
  }
  if (cloudData.petXpMap && typeof cloudData.petXpMap === 'object') {
    store.state.petXpMap = { ...store.state.petXpMap, ...cloudData.petXpMap };
    if (store.state.selectedHero && !store.state.selectedHero.petXpMap) {
      store.state.selectedHero.petXpMap = { ...cloudData.petXpMap };
    }
  }
  // Retired flat wardrobe, dye, and saved card fields: only used as a one-time
  // legacy fallback when an unmigrated hero lacks per-hero data in legacy mode.
  // Never overwrite selectedHero or store.state once per-hero data exists, and
  // ignore them completely in authoritative ledger mode. Top-level store.state
  // mirrors are derived strictly from selectedHero in reconcileCatalogsAndHeroFields.
  if (isLegacyLedger() && store.state.selectedHero) {
    const activeHero = store.state.selectedHero;
    const heroesList = Array.isArray(store.state.heroes) ? store.state.heroes : [];
    const activeHeroIdx = heroesList.findIndex((h) => h && h.id === activeHero.id);
    const listHero = activeHeroIdx >= 0 ? heroesList[activeHeroIdx] : null;

    const hasNonEmptyObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0);
    const hasNonEmptyArr = (v) => Array.isArray(v) && v.length > 0;
    const hasEquippedValue = (v) => {
      if (v === null || v === undefined || v === '') return false;
      if (typeof v === 'object') return Object.keys(v).length > 0;
      return true;
    };
    const anyHeroHasField = (field, predicate) => heroesList.some(
      (h) => h && predicate(h[field])
    );
    const anyCloudHeroHasKey = (field) => {
      for (const explicitSet of cloudHeroExplicitWardrobeKeys.values()) {
        if (explicitSet.has(field)) return true;
      }
      return false;
    };

    if (
      hasEquippedValue(cloudData.equippedPetGear) &&
      !hasEquippedValue(activeHero.equippedPetGear) &&
      !anyCloudHeroHasKey('equippedPetGear') &&
      !anyHeroHasField('equippedPetGear', hasEquippedValue)
    ) {
      const migratedGear = typeof cloudData.equippedPetGear === 'object'
        ? cloneJourneyValue(cloudData.equippedPetGear)
        : cloudData.equippedPetGear;
      activeHero.equippedPetGear = migratedGear;
      if (listHero && listHero !== activeHero) {
        listHero.equippedPetGear = typeof migratedGear === 'object' ? cloneJourneyValue(migratedGear) : migratedGear;
      }
      legacyRepairPushNeeded = true;
    }

    const canFallbackPetGearMap =
      !hasNonEmptyObj(activeHero.equippedPetGearMap) &&
      !anyCloudHeroHasKey('equippedPetGearMap') &&
      !anyHeroHasField('equippedPetGearMap', hasNonEmptyObj);

    if (canFallbackPetGearMap && hasNonEmptyObj(cloudData.equippedPetGearMap)) {
      const migratedMap = cloneJourneyValue(cloudData.equippedPetGearMap);
      activeHero.equippedPetGearMap = migratedMap;
      if (listHero && listHero !== activeHero) {
        listHero.equippedPetGearMap = cloneJourneyValue(migratedMap);
      }
      legacyRepairPushNeeded = true;
    } else if (
      canFallbackPetGearMap &&
      (hasNonEmptyObj(cloudData.equippedGearMap) || hasNonEmptyObj(cloudData.equippedPetGearSlots)) &&
      typeof store.migrateLegacyPetGearState === 'function'
    ) {
      const tempMigrationState = {
        selectedHero: activeHero,
        digitalGear: store.state.digitalGear,
        equippedPetGearMap: {},
        equippedGearMap: hasNonEmptyObj(cloudData.equippedGearMap) ? cloneJourneyValue(cloudData.equippedGearMap) : undefined,
        equippedPetGearSlots: hasNonEmptyObj(cloudData.equippedPetGearSlots) ? cloneJourneyValue(cloudData.equippedPetGearSlots) : undefined,
        equippedPetGear: activeHero.equippedPetGear ?? null
      };
      store.migrateLegacyPetGearState(tempMigrationState);
      if (hasNonEmptyObj(activeHero.equippedPetGearMap)) {
        if (listHero && listHero !== activeHero) {
          listHero.equippedPetGearMap = cloneJourneyValue(activeHero.equippedPetGearMap);
        }
        legacyRepairPushNeeded = true;
      }
    }

    if (
      hasNonEmptyObj(cloudData.customGearDyesMap) &&
      !hasNonEmptyObj(activeHero.customGearDyesMap) &&
      !anyCloudHeroHasKey('customGearDyesMap') &&
      !anyHeroHasField('customGearDyesMap', hasNonEmptyObj)
    ) {
      const migratedDyes = cloneJourneyValue(cloudData.customGearDyesMap);
      activeHero.customGearDyesMap = migratedDyes;
      if (listHero && listHero !== activeHero) {
        listHero.customGearDyesMap = cloneJourneyValue(migratedDyes);
      }
      legacyRepairPushNeeded = true;
    }

    if (
      hasNonEmptyArr(cloudData.savedHeroCards) &&
      !hasNonEmptyArr(activeHero.savedHeroCards) &&
      !anyCloudHeroHasKey('savedHeroCards') &&
      !anyHeroHasField('savedHeroCards', hasNonEmptyArr)
    ) {
      const migratedCards = cloneJourneyValue(cloudData.savedHeroCards);
      activeHero.savedHeroCards = migratedCards;
      if (listHero && listHero !== activeHero) {
        listHero.savedHeroCards = cloneJourneyValue(migratedCards);
      }
      legacyRepairPushNeeded = true;
    }
  }
  if (cloudData.petStreakShield && typeof cloudData.petStreakShield === 'object') {
    store.state.petStreakShield = { ...(store.state.petStreakShield || {}), ...cloudData.petStreakShield };
  }
  // Custom pets merge by id (local + cloud); the built-in catalog is never taken from the payload.
  if (Array.isArray(cloudData.pets) || Array.isArray(cloudData.customPets) || Array.isArray(cloudData.stateSnapshot?.customPets)) {
    store.state.customPets = mergeCustomPets(
      store.state.customPets,
      store.state.pets,
      cloudData.pets,
      cloudData.customPets,
      cloudData.stateSnapshot?.customPets
    );
    store.state.pets = buildPetList(store.state.customPets);
  }

  // 5. Living Pet Sanctuary, Hero HQ, and Hero Forge
  if (cloudData.petSanctuary && typeof cloudData.petSanctuary === 'object') {
    const mergedGlobalSanctuary = {
      ...(store.state.petSanctuary || {}),
      ...cloudData.petSanctuary,
      petBondMap: {
        ...(store.state.petSanctuary?.petBondMap || {}),
        ...(cloudData.petSanctuary.petBondMap || {})
      },
      petNeedsMap: {
        ...(store.state.petSanctuary?.petNeedsMap || {}),
        ...(cloudData.petSanctuary.petNeedsMap || {})
      },
      ...(store.state.petSanctuary?.needsLastTendedAt || cloudData.petSanctuary.needsLastTendedAt
        ? {
            needsLastTendedAt: {
              ...(store.state.petSanctuary?.needsLastTendedAt || {}),
              ...(cloudData.petSanctuary.needsLastTendedAt || {})
            }
          }
        : {})
    };
    store.state.petSanctuary = typeof store._clonePetSanctuaryState === 'function'
      ? store._clonePetSanctuaryState(mergedGlobalSanctuary)
      : mergedGlobalSanctuary;
  }
  // Legacy top-level cloud journey fields (pre-per-hero schema): migrate ONLY to
  // heroes[0] when the incoming cloud hero_0 did not already carry per-hero journey fields,
  // so they never clobber per-hero records or leak across siblings.
  const primaryHero = Array.isArray(store.state.heroes) ? store.state.heroes[0] : null;
  const cloudHero0 = primaryHero ? incomingHeroes.find((h) => h && h.id === primaryHero.id) : null;
  if (primaryHero) {
    let migratedLegacyFlat = false;
    const legacyCloudMap = cloudData.stateSnapshot?.worldAdventureMap || cloudData.worldAdventureMap;
    if (legacyCloudMap && typeof legacyCloudMap === 'object' && !cloudHero0?.worldMapProgress) {
      migratedLegacyFlat = true;
      const migrated = store._normalizeHeroWorldMapProgress(null, legacyCloudMap);
      const cur = store._normalizeHeroWorldMapProgress(primaryHero.worldMapProgress);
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
      const migratedHQ = store._normalizeHeroHQRecord(null, cloudData.heroHQ, primaryHero.featuredTrophyIds, null, primaryHero);
      const curHQ = store._normalizeHeroHQRecord(primaryHero.heroHQ, null, primaryHero.featuredTrophyIds, null, primaryHero);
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
    if (Array.isArray(cloudData.recentlyUnlocked) && cloudData.recentlyUnlocked.length > 0 && !Array.isArray(cloudHero0?.recentlyUnlocked)) {
      migratedLegacyFlat = true;
      primaryHero.recentlyUnlocked = mergeRecentlyUnlocked(cloudData.recentlyUnlocked, primaryHero.recentlyUnlocked);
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
      store.state.selectedHero &&
      incomingHeroes.some((h) => h && h.id === store.state.selectedHero.id)
    );
    if (store.state.selectedHero && (store.state.selectedHero.id === primaryHero.id || (migratedLegacyFlat && !selectedIsInCloud))) {
      store.state.selectedHero.worldMapProgress = cloneJourneyValue(primaryHero.worldMapProgress);
      store.state.selectedHero.heroHQ = cloneJourneyValue(primaryHero.heroHQ);
      store.state.selectedHero.activeExpeditions = cloneJourneyValue(primaryHero.activeExpeditions);
      store.state.selectedHero.expeditionHistory = cloneJourneyValue(primaryHero.expeditionHistory);
      store.state.selectedHero.unlockedArtifacts = cloneJourneyValue(primaryHero.unlockedArtifacts);
      store.state.selectedHero.gameMasteryMap = cloneJourneyValue(primaryHero.gameMasteryMap);
      if (Array.isArray(primaryHero.recentlyUnlocked)) {
        store.state.selectedHero.recentlyUnlocked = cloneJourneyValue(primaryHero.recentlyUnlocked);
      }
    }
  }
  // Brothers and sisters keep the furniture they bought out of the old shared HQ
  // (recorded in its furnitureOwners map) when the cloud has no HQ of their own yet.
  if (cloudData.heroHQ && typeof cloudData.heroHQ === 'object' && Array.isArray(store.state.heroes)) {
    store.state.heroes.forEach((h, idx) => {
      if (idx === 0 || !h || !h.id) return;
      const cloudH = incomingHeroes.find((c) => c && c.id === h.id);
      if (cloudH?.heroHQ || cloudH?.hq) return;
      const owned = store._legacyFurnitureOwnedBy(h.id, cloudData.heroHQ);
      if (owned.length === 0) return;
      store._ensureHeroJourneyFields(h);
      h.heroHQ.unlockedFurnitureIds = Array.from(new Set([...h.heroHQ.unlockedFurnitureIds, ...owned]));
      if (store.state.selectedHero?.id === h.id) {
        store._ensureHeroJourneyFields(store.state.selectedHero);
        store.state.selectedHero.heroHQ.unlockedFurnitureIds = [...h.heroHQ.unlockedFurnitureIds];
      }
    });
  }
  if (cloudData.heroHQ?.furnitureOwners && typeof cloudData.heroHQ.furnitureOwners === 'object') {
    if (!store.state.heroHQ) store.state.heroHQ = cloneJourneyValue(defaultState.heroHQ);
    store.state.heroHQ.furnitureOwners = {
      ...cloudData.heroHQ.furnitureOwners,
      ...(store.state.heroHQ.furnitureOwners || {})
    };
  }

  // 6. Autonomous Micro-Quests (AI Spark) & Badges/Trophies
  if (!store.state.heroAiQuestsMap || typeof store.state.heroAiQuestsMap !== 'object') {
    store.state.heroAiQuestsMap = {};
  }
  const mergeHeroAiQuests = (localQuests, cloudQuests, targetHeroId) => {
    const localById = new Map();
    const validLocal = [];
    (Array.isArray(localQuests) ? localQuests : []).forEach((q) => {
      if (!q || typeof q !== 'object' || !q.id) return;
      if (q.heroId && targetHeroId && q.heroId !== targetHeroId) return;
      const tagged = targetHeroId ? { ...q, heroId: targetHeroId } : { ...q };
      localById.set(q.id, tagged);
      validLocal.push(tagged);
    });

    const merged = [];
    const seenIds = new Set();
    (Array.isArray(cloudQuests) ? cloudQuests : []).forEach((q) => {
      if (!q || typeof q !== 'object' || !q.id) return;
      if (q.heroId && targetHeroId && q.heroId !== targetHeroId) return;
      if (seenIds.has(q.id)) return;
      seenIds.add(q.id);
      const localMatch = localById.get(q.id);
      merged.push({
        ...q,
        ...(targetHeroId ? { heroId: targetHeroId } : {}),
        completed: Boolean(q.completed || localMatch?.completed)
      });
    });

    validLocal.forEach((q) => {
      if (!seenIds.has(q.id)) {
        seenIds.add(q.id);
        merged.push(q);
      }
    });

    return merged;
  };

  const cloudHeroAiQuestsMap = (cloudData.heroAiQuestsMap && typeof cloudData.heroAiQuestsMap === 'object')
    ? cloudData.heroAiQuestsMap
    : null;
  const cloudHeroMapHasData = Boolean(
    cloudHeroAiQuestsMap &&
    Object.values(cloudHeroAiQuestsMap).some((list) => Array.isArray(list) && list.length > 0)
  );

  if (cloudHeroAiQuestsMap) {
    Object.entries(cloudHeroAiQuestsMap).forEach(([hId, quests]) => {
      if (Array.isArray(quests) && quests.length > 0) {
        store.state.heroAiQuestsMap[hId] = mergeHeroAiQuests(store.state.heroAiQuestsMap[hId], quests, hId);
      }
    });
  }

  // Legacy single-child migration: only adopt flat cloudData.aiQuests into heroes[0]
  // when cloud heroAiQuestsMap has no data and there is at most one hero in the household.
  const heroCount = Array.isArray(store.state.heroes) ? store.state.heroes.length : 0;
  if (!cloudHeroMapHasData && heroCount <= 1 && Array.isArray(cloudData.aiQuests) && cloudData.aiQuests.length > 0) {
    const primaryHeroId = store.state.heroes?.[0]?.id || store.state.selectedHero?.id;
    if (primaryHeroId) {
      store.state.heroAiQuestsMap[primaryHeroId] = mergeHeroAiQuests(
        store.state.heroAiQuestsMap[primaryHeroId],
        cloudData.aiQuests,
        primaryHeroId
      );
    }
  }

  if (Array.isArray(store.state.heroes)) {
    store.state.heroes.forEach((h) => {
      if (!h || !h.id) return;
      h.aiQuests = store.getAiQuests(h.id);
    });
  }
  if (store.state.selectedHero) {
    const activeQuests = store.getAiQuests(store.state.selectedHero.id);
    store.state.selectedHero.aiQuests = activeQuests;
    store.state.aiQuests = activeQuests;
  } else {
    store.state.aiQuests = [];
  }
  if (cloudData.recentlyUnlocked && Array.isArray(cloudData.recentlyUnlocked) && (!Array.isArray(store.state.heroes) || store.state.heroes.length === 0)) {
    store.state.recentlyUnlocked = mergeRecentlyUnlocked(cloudData.recentlyUnlocked, store.state.recentlyUnlocked);
  }

  // 7. Chores, Habits, Rewards, Inventory, Rex Guardrails & Progress
  if (cloudData.taskForest && Array.isArray(cloudData.taskForest)) {
    store.state.taskForest = cloudData.taskForest;
  }
  if (cloudData.habitIslands && Array.isArray(cloudData.habitIslands)) {
    store.state.habitIslands = cloudData.habitIslands.map((h) => {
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
    store.state.realLifeRewards = cloudData.realLifeRewards;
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
    store.state.digitalGear = [...mergedGear, ...extraCloudItems];
  } else if (Array.isArray(store.state.digitalGear)) {
    const existingGearIds = new Set();
    store.state.digitalGear = store.state.digitalGear.filter((d) => {
      if (!d || deletedCustomItemIdsSet.has(d.id)) return false;
      if (d.id) existingGearIds.add(d.id);
      return true;
    });
    getDigitalRewardsCatalog().forEach((catItem) => {
      if (catItem && catItem.id && !deletedCustomItemIdsSet.has(catItem.id) && !existingGearIds.has(catItem.id)) {
        existingGearIds.add(catItem.id);
        store.state.digitalGear.push({ ...catItem });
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
    store.state.parentCustomWeapons = cloudData.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
    if (Array.isArray(loadedDigitalCatalog)) {
      store.state.parentCustomWeapons.forEach(w => {
        if (w && w.id && !loadedDigitalCatalog.some(cat => cat.id === w.id)) {
          loadedDigitalCatalog.unshift(w);
        }
      });
    }
  } else if (Array.isArray(store.state.parentCustomWeapons)) {
    store.state.parentCustomWeapons = store.state.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
  } else {
    store.state.parentCustomWeapons = [];
  }
  if (cloudData.parentCustomGear && Array.isArray(cloudData.parentCustomGear)) {
    store.state.parentCustomGear = cloudData.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
    const _petGearCat = getPetGearCatalog();
    store.state.parentCustomGear.forEach(g => {
      if (Array.isArray(loadedDigitalCatalog) && g && g.id && !loadedDigitalCatalog.some(cat => cat.id === g.id)) {
        loadedDigitalCatalog.unshift(g);
      }
      if (g && g.id && g.socket && _petGearCat[g.socket] && !_petGearCat[g.socket].some(cat => cat.id === g.id)) {
        _petGearCat[g.socket].unshift(g);
      }
    });
  } else if (Array.isArray(store.state.parentCustomGear)) {
    store.state.parentCustomGear = store.state.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
  } else {
    store.state.parentCustomGear = [];
  }
  if (cloudData.parentCustomFood && Array.isArray(cloudData.parentCustomFood)) {
    store.state.parentCustomFood = cloudData.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    if (Array.isArray(loadedDigitalCatalog)) {
      store.state.parentCustomFood.forEach(f => {
        if (f && f.id && !loadedDigitalCatalog.some(cat => cat.id === f.id)) {
          loadedDigitalCatalog.unshift(f);
        }
      });
    }
  } else if (Array.isArray(store.state.parentCustomFood)) {
    store.state.parentCustomFood = store.state.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
  } else {
    store.state.parentCustomFood = [];
  }
  if (cloudData.parentCustomFurniture && Array.isArray(cloudData.parentCustomFurniture)) {
    store.state.parentCustomFurniture = cloudData.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    const _furnItems = getFurnitureItems();
    store.state.parentCustomFurniture.forEach(f => {
      if (f && f.id && _furnItems.length > 0 && !_furnItems.some(cat => cat.id === f.id)) {
        _furnItems.unshift(f);
      }
      if (f && f.id && store.state.heroHQ && Array.isArray(store.state.heroHQ.unlockedFurnitureIds) && !store.state.heroHQ.unlockedFurnitureIds.includes(f.id)) {
        store.state.heroHQ.unlockedFurnitureIds.push(f.id);
      }
    });
  } else if (Array.isArray(store.state.parentCustomFurniture)) {
    store.state.parentCustomFurniture = store.state.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
  } else {
    store.state.parentCustomFurniture = [];
  }
  if (cloudData.parentCustomToys && Array.isArray(cloudData.parentCustomToys)) {
    store.state.parentCustomToys = cloudData.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
  } else if (Array.isArray(store.state.parentCustomToys)) {
    store.state.parentCustomToys = store.state.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
  } else {
    store.state.parentCustomToys = [];
  }
  if (cloudData.parentCustomBosses && Array.isArray(cloudData.parentCustomBosses)) {
    store.state.parentCustomBosses = cloudData.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
    const _bosses = getHygieneBosses();
    store.state.parentCustomBosses.forEach(b => {
      if (b && b.id && _bosses.length > 0 && !_bosses.some(cat => cat.id === b.id)) {
        _bosses.unshift(b);
      }
    });
  } else if (Array.isArray(store.state.parentCustomBosses)) {
    store.state.parentCustomBosses = store.state.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
  } else {
    store.state.parentCustomBosses = [];
  }
  if (deletedCustomItemIdsSet.size > 0) {
    const _petGearCat = getPetGearCatalog();
    Object.keys(_petGearCat || {}).forEach((socketKey) => {
      if (Array.isArray(_petGearCat[socketKey])) {
        _petGearCat[socketKey] = _petGearCat[socketKey].filter(g => g && !deletedCustomItemIdsSet.has(g.id));
      }
    });
    const _bosses = getHygieneBosses();
    for (let i = _bosses.length - 1; i >= 0; i--) {
      if (deletedCustomItemIdsSet.has(_bosses[i]?.id)) {
        _bosses.splice(i, 1);
      }
    }
    const _furnItems = getFurnitureItems();
    for (let i = _furnItems.length - 1; i >= 0; i--) {
      if (deletedCustomItemIdsSet.has(_furnItems[i]?.id)) {
        _furnItems.splice(i, 1);
      }
    }
    if (store.state.equippedPetGearMap && typeof store.state.equippedPetGearMap === 'object') {
      Object.keys(store.state.equippedPetGearMap).forEach((pId) => {
        const petG = store.state.equippedPetGearMap[pId];
        if (typeof petG === 'string' && deletedCustomItemIdsSet.has(petG)) {
          delete store.state.equippedPetGearMap[pId];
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
    store.state.inventory = Array.from(new Set([...(store.state.inventory || []), ...cloudData.inventory])).filter(id => !deletedCustomItemIdsSet.has(id));
  } else if (Array.isArray(store.state.inventory)) {
    store.state.inventory = store.state.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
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
  pruneHeroTombstonedItems(store.state.selectedHero);
  if (Array.isArray(store.state.heroes)) {
    store.state.heroes.forEach(pruneHeroTombstonedItems);
  }
  // liveRex is per-device session state (open/connected/status/transcripts);
  // only the household-wide auto-listen preference comes from the cloud.
  const cloudLiveRex = (cloudData.liveRex && typeof cloudData.liveRex === 'object')
    ? cloudData.liveRex
    : (cloudData.stateSnapshot?.liveRex && typeof cloudData.stateSnapshot.liveRex === 'object' ? cloudData.stateSnapshot.liveRex : null);
  if (cloudLiveRex && typeof cloudLiveRex.autoListenInQuests === 'boolean') {
    store.state.liveRex = { ...(store.state.liveRex || defaultState.liveRex), autoListenInQuests: cloudLiveRex.autoListenInQuests };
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
    store.stampParentSettingsChanges();
    const localPS = store.state.parentSettings || {};
    const ls = localPS.fieldStamps || {};
    const cs = cloudPS.fieldStamps || {};
    const merged = { ...localPS };
    const stamps = { ...ls };
    Object.keys(cloudPS).forEach((k) => {
      if (PARENT_SETTINGS_UNSTAMPED.has(k)) return;
      const l = Number(ls[k]) || 0;
      const c = Number(cs[k]) || 0;
      if (l > c) {
        if (JSON.stringify(localPS[k] ?? null) !== JSON.stringify(cloudPS[k] ?? null)) householdRepairPushNeeded = true;
        return; // our copy is newer: keep it and repair the cloud
      }
      merged[k] = cloudPS[k];
      if (c) stamps[k] = c;
    });
    // Keys this device changed that the cloud copy doesn't have at all yet.
    Object.keys(ls).forEach((k) => {
      if (!(k in cloudPS) && (Number(ls[k]) || 0) > 0) householdRepairPushNeeded = true;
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
    merged.storySafetyLog = mergeSafetyLogs(localPS.storySafetyLog, cloudPS.storySafetyLog, merged.storySafetyLogClearedAt);
    if (!Array.isArray(merged.companionPhrases) || merged.companionPhrases.length === 0) {
      merged.companionPhrases = Array.isArray(localPS.companionPhrases) && localPS.companionPhrases.length > 0
        ? localPS.companionPhrases
        : DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
    }
    store.state.parentSettings = merged;
    // Values just adopted from the cloud are not local changes.
    store.resetParentSettingsBaseline();
  }
  if (cloudData.profileThemes && Array.isArray(cloudData.profileThemes)) {
    const SAFE_THEME_CLASS_RE = /^[a-zA-Z0-9_\-/[\]#:\s]+$/;
    const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
    store.state.profileThemes = cloudData.profileThemes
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
    const localProgressMap = store.state.gameProgress && typeof store.state.gameProgress === 'object'
      ? store.state.gameProgress
      : {};
    const mergedProgress = { ...localProgressMap };
    for (const [hid, localHeroProg] of Object.entries(localProgressMap)) {
      if (!(hid in cloudData.gameProgress) && _hasNonDefaultHeroProgress(localHeroProg)) {
        householdRepairPushNeeded = true;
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
          householdRepairPushNeeded = true;
        }
      }
    }
    store.state.gameProgress = mergedProgress;
  }

  // 8. Smart Merge Completion & Ledger Logs (Prevents dropped concurrent logs across devices)
  if (cloudData.taskCompletionLogs && Array.isArray(cloudData.taskCompletionLogs)) {
    const logMap = new Map();
    (store.state.taskCompletionLogs || []).forEach((log) => {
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
    logMap.forEach((log, id) => { if (!cloudLogIds.has(id)) householdRepairPushNeeded = true; });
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
          householdRepairPushNeeded = true;
        } else {
          logMap.set(log.id, { ...(existing || {}), ...log });
        }
      }
    });
    store.state.taskCompletionLogs = _sortLogsByTimestampDesc(
      logMap.values(),
      (log) => log.completedAt || log.timestamp || 0,
      300
    );
  }
  if (cloudData.taskLedgerLogs && Array.isArray(cloudData.taskLedgerLogs)) {
    const ledgerMap = new Map();
    (store.state.taskLedgerLogs || []).forEach((log) => {
      if (log && log.id) ledgerMap.set(log.id, log);
    });
    const cloudLedgerIds = new Set(cloudData.taskLedgerLogs.filter((l) => l && l.id).map((l) => l.id));
    ledgerMap.forEach((log, id) => { if (!cloudLedgerIds.has(id)) householdRepairPushNeeded = true; });
    cloudData.taskLedgerLogs.forEach((log) => {
      if (log && log.id) {
        const existing = ledgerMap.get(log.id);
        ledgerMap.set(log.id, { ...(existing || {}), ...log });
      }
    });
    store.state.taskLedgerLogs = _sortLogsByTimestampDesc(
      ledgerMap.values(),
      (log) => log.timestamp || log.date || 0,
      300
    );
  }

  // 9. Approvals Queue (Authoritative Cloud with In-Flight Local Preservation)
  // Union every device's record of already-resolved requests first, so a
  // resolution made anywhere is known here before the queue is merged.
  if (Array.isArray(cloudData.resolvedApprovals)) {
    store.state.resolvedApprovals = mergeResolvedApprovals(store.state.resolvedApprovals, cloudData.resolvedApprovals);
  }
  if (cloudData.pendingApprovals !== undefined && Array.isArray(cloudData.pendingApprovals)) {
    if (!store._confirmedCloudApprovalIds) {
      store._confirmedCloudApprovalIds = new Set();
    }
    cloudData.pendingApprovals.forEach((c) => {
      if (c && c.id) store._confirmedCloudApprovalIds.add(c.id);
    });

    // A request is resolved if any device approved/rejected it -- either via
    // the synced resolvedApprovals list (covers every request type,
    // including reward redemptions, which have no completion log) or via
    // its task completion log.
    const resolvedIds = new Set((store.state.resolvedApprovals || []).map((e) => e.id));
    (store.state.taskCompletionLogs || [])
      .filter((l) => l.status === 'approved' || l.status === 'rejected')
      .forEach((l) => resolvedIds.add(l.approvalRequestId || l.id));

    const unconfirmedLocal = (store.state.pendingApprovals || []).filter((localReq) => {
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
      legacyRepairPushNeeded = true;
    }
    if (unconfirmedLocal.length > 0) {
      legacyRepairPushNeeded = true;
    }
    store.state.pendingApprovals = store.deduplicatePendingApprovals([...freshCloudPending, ...unconfirmedLocal]);
  }

  // Ensure rejected / needs-redo tasks across habitIslands and taskForest are uncompleted
  const currentHeroId = store.state.selectedHero?.id || 'hero_1';
  let pendingTaskAliasIds = null;
  const rejectedAliasIds = new Set();
  for (const log of (store.state.taskCompletionLogs || [])) {
    if (!log || log.status !== 'rejected' || log.heroId !== currentHeroId || !log.taskId) continue;
    if (pendingTaskAliasIds === null) {
      pendingTaskAliasIds = new Set();
      for (const r of (store.state.pendingApprovals || [])) {
        if (r && r.status === 'pending' && r.taskId && (r.kidId === currentHeroId || r.heroId === currentHeroId)) {
          for (const alias of store.getTaskAliasGroup(r.taskId)) {
            pendingTaskAliasIds.add(alias);
          }
        }
      }
    }
    if (pendingTaskAliasIds.has(log.taskId)) continue;
    for (const alias of store.getTaskAliasGroup(log.taskId)) {
      rejectedAliasIds.add(alias);
    }
  }
  if (rejectedAliasIds.size > 0) {
    const hasRejectedBrushTask = rejectedAliasIds.has('morning_brush') || rejectedAliasIds.has('bedtime_brush');
    (store.state.habitIslands || []).forEach((h) => {
      if (h && (rejectedAliasIds.has(h.id) || (hasRejectedBrushTask && h.id === 'toothbrush_adventure_battle'))) {
        h.completed = false;
        h.pointsApproved = false;
      }
    });
    (store.state.taskForest || []).forEach((t) => {
      if (t && rejectedAliasIds.has(t.id)) {
        t.completed = false;
        t.pointsApproved = false;
      }
    });
  }

  // 10. Linked Devices Presence Tracking & Revocations
  if (cloudData.devices && typeof cloudData.devices === 'object') {
    store.state.devices = { ...cloudData.devices };
    const now = Date.now();
    const activeDevs = Object.entries(store.state.devices).filter(([, dev]) => {
      if (!dev) return false;
      if (dev.revoked) return false;
      if (!dev.lastSeen) return true;
      return now - new Date(dev.lastSeen).getTime() < 86400000 * 7;
    });
    store.state.household.linkedDevices = Math.max(1, activeDevs.length);
  }
  if (cloudData.revokedDeviceIds && Array.isArray(cloudData.revokedDeviceIds)) {
    store.state.revokedDeviceIds = Array.from(new Set([
      ...(store.state.revokedDeviceIds || []),
      ...cloudData.revokedDeviceIds
    ]));
  }

  // Unconditionally reconcile catalogs & per-kid hygiene fields/mirrors after cloud merge
  store.reconcileCatalogsAndHeroFields(store.state);

  // Monotonically reconcile onboardingStage from local state, incoming cloud stage, and hydrated progress.
  // Persist immediately only on the one-time first_quest -> completed transition or if a local save was
  // already pending; otherwise debounce cloud hydration writes.
  const promotedOnboarding = store.reconcileOnboardingStage({ incomingStage: incomingOnboardingStage, persist: true });
  if (promotedOnboarding) {
    store._localSavePending = false;
  } else if (store._localSavePending) {
    store.flushPendingLocalSave();
  } else {
    // Persist hydrated cloud state via debounced idle write (flushes immediately on visibilitychange/pagehide)
    store._scheduleDomainListPersist();
  }

  // The cloud copy was stale somewhere -- a household field (gameProgress,
  // parentSettings, logs) or, in legacy mode, a hero field / approval queue.
  // On the ledger, kids' balances and profiles live in heroes/{heroId} and
  // wallets/{heroId} (not on the household doc), so legacy hero-field drift on
  // the frozen household copy must NOT trigger pushStateToCloud; hero-profile
  // repairs are routed through ledgerStoreBridge's profile sync path instead.
  // Household-doc repairs (such as merged gameProgress) still push immediately.
  if ((householdRepairPushNeeded || (legacyRepairPushNeeded && isLegacyLedger())) && typeof store.syncService?.pushStateToCloud === 'function') {
    store.syncService.pushStateToCloud(true);
  }

  // Notify subscribers with scoped cloud hydration slices so unrelated active views
  // (such as interactive 2D/3D canvas screens) stay alive during background sync.
  const cloudSlices = ['cloud', 'sync', 'header'];
  if (cloudData.heroes || cloudData.selectedHero) {
    cloudSlices.push('wallet', 'heroes', 'analytics');
  }
  if (cloudData.pendingApprovals || cloudData.rewardRedemptions) {
    cloudSlices.push('approvals');
  }
  if (cloudData.taskCompletionLogs) {
    cloudSlices.push('domains', 'taskCompletionLogs', 'analytics');
  }
  if (cloudData.taskForest) {
    cloudSlices.push('domains', 'taskForest', 'chores');
  }
  if (cloudData.habitIslands) {
    cloudSlices.push('domains', 'habitIslands', 'habits');
  }
  if (dailyJourneyChanged) {
    cloudSlices.push('dailyJourney', 'dailyJourneyByHero', 'journey', 'stories');
  }
  if (cloudData.bedtimeStoryLibrary || bedtimeStoryLibraryChanged) {
    cloudSlices.push('domains', 'bedtimeStoryLibrary', 'stories');
  }
  if (cloudData.revokedDeviceIds || cloudData.devices) {
    cloudSlices.push('devices');
  }
  store.notify(Array.from(new Set(cloudSlices)));
}
