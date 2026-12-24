/**
 * src/utils/heroProfileMerge.js
 *
 * Shared, deterministic field-level merger for non-currency hero profile fields.
 * Used by:
 *   - src/state/store.js (hydrateFromCloud)
 *   - src/services/ledgerStoreBridge.js (walletService.subscribe)
 *   - src/services/ledgerClient.js (transactional updateHeroProfileFields)
 */

import { getCatalog } from '../state/storeCatalogs.js';
import {
  mergePictureBookLibrary,
  normalizeStoredPictureBookLibrary,
  withStoredBookPrefs
} from '../../shared/storyweaver/library.js';

export const EXPEDITION_HISTORY_CAP = 50;
export const RECENTLY_UNLOCKED_CAP = 100;
export const BEDTIME_HISTORY_CAP = 25;
export const ARCADE_SESSION_HISTORY_CAP = 50;
export const DENTAL_BATTLE_HISTORY_CAP = 100;
export const STORY_MEMORY_LEDGER_CAP = 60;
export const STORY_MEMORY_FRIENDS_CAP = 12;
export const MAX_PROFILE_STAMP_MS = 10000000000000;

// Exact match with ledgerHeroFields() in firestore.rules: server-only keys.
export const LEDGER_HERO_KEYS = Object.freeze([
  'points', 'coins', 'tokens', 'xp', 'level', 'xpNext', 'sparks', 'evolutionSparks',
  'petSparkMap', 'petXpMap', 'petLevelMap', 'inventory', 'consumables',
  'unlockedPetIds', 'habitatSlots', 'unlockedThemes', 'fieldStamps'
]);
export const LEDGER_HERO_KEY_SET = new Set(LEDGER_HERO_KEYS);

// All stamped hero fields (used by legacy household sync in store.js).
export const HERO_STAMPED_FIELDS = Object.freeze([
  'points', 'coins', 'tokens', 'xp', 'sparks', 'evolutionSparks', 'level', 'xpNext', 'screenTimeMinutes', 'activePetId',
  'screenTimeUsedToday', 'screenTimeUsageDate', 'dailyMaxScreenTime', 'bedtimeCurfew',
  'screenTimeRate', 'isScreenTimePaused', 'screenTimeLockMessage',
  'companionTurnsToday', 'companionTurnsDate',
  'gameDifficulty', 'readingLevel', 'storyAgeBand', 'storyAgeBandOverride', 'interests', 'focusHabits'
]);

// Non-ledger stamped hero fields stored in client-writable profileFieldStamps on heroes/{heroId}.
export const HERO_PROFILE_STAMPED_FIELDS = Object.freeze(
  HERO_STAMPED_FIELDS.filter((f) => !LEDGER_HERO_KEY_SET.has(f))
);
export const HERO_PROFILE_STAMPED_FIELD_SET = new Set(HERO_PROFILE_STAMPED_FIELDS);

// Tier fields move together so a merge never mixes one device's reading level with another's difficulty.
export const HERO_TIER_STAMPED_FIELDS = Object.freeze([
  'gameDifficulty', 'readingLevel', 'storyAgeBand', 'storyAgeBandOverride'
]);
const HERO_TIER_STAMPED_FIELD_SET = new Set(HERO_TIER_STAMPED_FIELDS);

// Fields on heroes/{heroId} that require transactional read-merge-write so concurrent device edits converge.
export const TRANSACTIONAL_HERO_PROFILE_FIELDS = Object.freeze([
  'storyMemory',
  'bedtimeHistory',
  'pictureBookLibrary',
  'worldMapProgress',
  'gameMasteryMap',
  'expeditionHistory',
  'activeExpeditions',
  'unlockedArtifacts',
  'recentlyUnlocked',
  'dentalBattleHistory',
  'cleanseAlbum',
  'brushStreakData',
  'brushStreak',
  'weeklyChallenges',
  'arcadeSessionHistory',
  'dentalBadges',
  'unlockedTrophyIds',
  'colosseumBossesDefeated',
  'flawlessZonesBest',
  'streak',
  'stars',
  'storyProfile',
  'profileFieldStamps',
  ...HERO_PROFILE_STAMPED_FIELDS
]);
export const TRANSACTIONAL_HERO_PROFILE_FIELD_SET = new Set(TRANSACTIONAL_HERO_PROFILE_FIELDS);

function cloneValue(val) {
  if (val === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return val;
  }
}

function sameValue(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

export function readHeroStampedField(hero, field) {
  if (field === 'storyAgeBand') return hero?.storyProfile?.ageBand;
  return hero?.[field];
}

export function stampedFieldSnapshot(value) {
  if (value === undefined || value === null) return value;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function sanitizeProfileFieldStamps(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!HERO_PROFILE_STAMPED_FIELD_SET.has(k)) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0 && n <= MAX_PROFILE_STAMP_MS) {
      out[k] = Math.trunc(n);
    }
  }
  return out;
}

export function hasTransactionalProfileFields(patch) {
  if (!patch || typeof patch !== 'object') return false;
  return Object.keys(patch).some((k) => TRANSACTIONAL_HERO_PROFILE_FIELD_SET.has(k));
}

export function createDefaultHeroWorldMapProgress() {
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

export function normalizeHeroWorldMapProgress(raw, legacyMap = null) {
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

export function mergeWorldMapProgress(localRaw, remoteRaw, { preferLocal = false } = {}) {
  const l = normalizeHeroWorldMapProgress(localRaw);
  const c = normalizeHeroWorldMapProgress(remoteRaw);
  const hasRemote = Boolean(remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw));
  const counts = { ...l.landmarkInteractionCounts };
  Object.entries(c.landmarkInteractionCounts || {}).forEach(([k, v]) => {
    counts[k] = Math.max(Number(counts[k]) || 0, Number(v) || 0);
  });
  return {
    discoveredSecrets: Array.from(new Set([...l.discoveredSecrets, ...c.discoveredSecrets])),
    unlockedChestIds: Array.from(new Set([...l.unlockedChestIds, ...c.unlockedChestIds])),
    claimedLandmarkIds: Array.from(new Set([...l.claimedLandmarkIds, ...c.claimedLandmarkIds])),
    landmarkInteractionCounts: counts,
    season: preferLocal
      ? (l.season || c.season || 'auto')
      : (hasRemote ? (c.season || l.season || 'auto') : (l.season || 'auto')),
    islandTimeOverride: preferLocal
      ? (l.islandTimeOverride ?? c.islandTimeOverride ?? null)
      : (hasRemote && remoteRaw.islandTimeOverride !== undefined
        ? remoteRaw.islandTimeOverride
        : (l.islandTimeOverride ?? null)),
    bedtimeLullabyActive: preferLocal
      ? Boolean(l.bedtimeLullabyActive)
      : (hasRemote && remoteRaw.bedtimeLullabyActive !== undefined
        ? Boolean(remoteRaw.bedtimeLullabyActive)
        : Boolean(l.bedtimeLullabyActive)),
    toyBoxInteractions: {
      applesHarvested: Math.max(Number(l.toyBoxInteractions?.applesHarvested) || 0, Number(c.toyBoxInteractions?.applesHarvested) || 0),
      waterfallSplashes: Math.max(Number(l.toyBoxInteractions?.waterfallSplashes) || 0, Number(c.toyBoxInteractions?.waterfallSplashes) || 0),
      chimesPlayed: Math.max(Number(l.toyBoxInteractions?.chimesPlayed) || 0, Number(c.toyBoxInteractions?.chimesPlayed) || 0)
    }
  };
}

export function normalizeStoryProfileFallback(raw) {
  const fn = getCatalog('storyControls')?.normalizeStoryProfile;
  if (fn) return fn(raw);
  return (raw && typeof raw === 'object')
    ? {
        ageBand: raw.ageBand || '5-6',
        tone: raw.tone || 'calm',
        pronouns: raw.pronouns || 'they',
        petPronouns: raw.petPronouns || 'they'
      }
    : { ageBand: '5-6', tone: 'calm', pronouns: 'they', petPronouns: 'they' };
}

export function mergeStoryMemoryProfile(a, b) {
  const fn = getCatalog('storyMemory')?.mergeStoryMemory;
  if (fn) return fn(a, b);
  const x = (a && typeof a === 'object') ? a : {};
  const y = (b && typeof b === 'object') ? b : {};
  const byId = new Map();
  for (const e of [...(Array.isArray(x.ledger) ? x.ledger : []), ...(Array.isArray(y.ledger) ? y.ledger : [])]) {
    if (!e || typeof e !== 'object' || !e.id) continue;
    const id = String(e.id).trim();
    if (!id) continue;
    const have = byId.get(id);
    if (!have || (Number(e.t) || 0) >= (Number(have.t) || 0)) {
      byId.set(id, cloneValue(e));
    }
  }
  const ledger = [...byId.values()]
    .sort((m, n) => (Number(n.t) || 0) - (Number(m.t) || 0))
    .slice(0, STORY_MEMORY_LEDGER_CAP);

  const byName = new Map();
  for (const f of [...(Array.isArray(x.recurringCharacters) ? x.recurringCharacters : []), ...(Array.isArray(y.recurringCharacters) ? y.recurringCharacters : [])]) {
    if (!f || typeof f !== 'object' || !f.name) continue;
    const key = String(f.name).trim().toLowerCase();
    if (!key) continue;
    const have = byName.get(key);
    if (!have) {
      byName.set(key, cloneValue(f));
      continue;
    }
    const fSeen = Number(f.lastSeen) || 0;
    const hSeen = Number(have.lastSeen) || 0;
    const newer = fSeen >= hSeen ? f : have;
    byName.set(key, {
      ...cloneValue(newer),
      count: Math.max(Number(f.count) || 1, Number(have.count) || 1),
      lastSeen: Math.max(fSeen, hSeen)
    });
  }
  const recurringCharacters = [...byName.values()]
    .sort((m, n) => (Number(n.count) || 0) - (Number(m.count) || 0) || (Number(n.lastSeen) || 0) - (Number(m.lastSeen) || 0))
    .slice(0, STORY_MEMORY_FRIENDS_CAP);

  return { ledger, recurringCharacters };
}

export function mergeBedtimeHistory(localList, remoteList) {
  const byKey = new Map();
  const combined = [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ];
  combined.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const key = entry.id
      ? String(entry.id)
      : `${entry.seed ?? ''}_${entry.title || 'story'}_${entry.timestamp || idx}`;
    const prev = byKey.get(key);
    if (!prev || (Number(entry.timestamp) || 0) >= (Number(prev.timestamp) || 0)) {
      byKey.set(key, cloneValue(entry));
    }
  });
  return Array.from(byKey.values())
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
    .slice(0, BEDTIME_HISTORY_CAP);
}

export function mergeGameMasteryMap(localRaw, remoteRaw) {
  const lMap = (localRaw && typeof localRaw === 'object' && !Array.isArray(localRaw)) ? localRaw : {};
  const cMap = (remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) ? remoteRaw : {};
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
}

export function mergeExpeditionHistory(localList, remoteList) {
  const byId = new Map();
  const combined = [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ];
  combined.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const k = entry.id || `${entry.petId || 'pet'}_${entry.claimedAt || entry.endTime || idx}`;
    if (!byId.has(k)) byId.set(k, cloneValue(entry));
  });
  return Array.from(byId.values())
    .sort((a, b) => (Number(b.claimedAt || b.endTime || b.startTime) || 0) - (Number(a.claimedAt || a.endTime || a.startTime) || 0))
    .slice(0, EXPEDITION_HISTORY_CAP);
}

export function mergeActiveExpeditions(localList, remoteList, mergedHistory = [], { preferLocal = false } = {}) {
  const claimedIds = new Set(
    (Array.isArray(mergedHistory) ? mergedHistory : [])
      .map((e) => e && e.id)
      .filter(Boolean)
  );
  const byId = new Map();
  const primary = preferLocal
    ? (Array.isArray(localList) ? localList : [])
    : (Array.isArray(remoteList) ? remoteList : []);
  const secondary = preferLocal
    ? (Array.isArray(remoteList) ? remoteList : [])
    : (Array.isArray(localList) ? localList : []);
  [...primary, ...secondary].forEach((exp) => {
    if (!exp || typeof exp !== 'object' || !exp.id) return;
    if (claimedIds.has(exp.id)) return;
    if (!byId.has(exp.id)) byId.set(exp.id, cloneValue(exp));
  });
  return Array.from(byId.values());
}

export function mergeUnlockedArtifacts(localList, remoteList) {
  const byId = new Map();
  [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ].forEach((art, idx) => {
    if (!art) return;
    const k = typeof art === 'object' ? (art.id || `art_${idx}`) : String(art);
    if (!byId.has(k)) byId.set(k, cloneValue(art));
  });
  return Array.from(byId.values());
}

export function mergeRecentlyUnlocked(localList, remoteList) {
  const byId = new Map();
  [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ].forEach((item, idx) => {
    if (!item) return;
    const k = typeof item === 'object' ? (item.id || `recent_${idx}`) : String(item);
    if (!byId.has(k)) byId.set(k, cloneValue(item));
  });
  return Array.from(byId.values()).slice(0, RECENTLY_UNLOCKED_CAP);
}

export function mergeDentalBattleHistory(localList, remoteList) {
  const byId = new Map();
  [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ].forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const k = entry.id || `${entry.bossId || 'boss'}_${entry.timestamp || entry.dateIso || idx}`;
    if (!byId.has(k)) byId.set(k, cloneValue(entry));
  });
  return Array.from(byId.values())
    .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
    .slice(0, DENTAL_BATTLE_HISTORY_CAP);
}

export function mergeCleanseAlbum(localRaw, remoteRaw) {
  const localAlbum = (localRaw && typeof localRaw === 'object' && !Array.isArray(localRaw)) ? localRaw : {};
  const cloudAlbum = (remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) ? remoteRaw : {};
  const mergedAlbum = {};
  const bossKeys = new Set([...Object.keys(localAlbum), ...Object.keys(cloudAlbum)]);
  bossKeys.forEach((bId) => {
    const l = (localAlbum[bId] && typeof localAlbum[bId] === 'object') ? localAlbum[bId] : {};
    const c = (cloudAlbum[bId] && typeof cloudAlbum[bId] === 'object') ? cloudAlbum[bId] : {};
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
}

export function mergeBrushStreakData(localData, remoteData, localCountFallback = 0, remoteCountFallback = 0) {
  const l = (localData && typeof localData === 'object') ? localData : {};
  const c = (remoteData && typeof remoteData === 'object') ? remoteData : {};
  const lDate = l.lastDate || '';
  const cDate = c.lastDate || '';
  const lCount = Math.max(Number(l.count) || 0, Number(localCountFallback) || 0);
  const cCount = Math.max(Number(c.count) || 0, Number(remoteCountFallback) || 0);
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
}

export function mergeWeeklyChallenges(localRaw, remoteRaw) {
  const lMap = (localRaw && typeof localRaw === 'object' && !Array.isArray(localRaw)) ? localRaw : {};
  const cMap = (remoteRaw && typeof remoteRaw === 'object' && !Array.isArray(remoteRaw)) ? remoteRaw : {};
  const merged = {};
  const keys = new Set([...Object.keys(lMap), ...Object.keys(cMap)]);
  keys.forEach((wk) => {
    const l = (lMap[wk] && typeof lMap[wk] === 'object') ? lMap[wk] : {};
    const c = (cMap[wk] && typeof cMap[wk] === 'object') ? cMap[wk] : {};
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
}

export function mergeArcadeSessionHistory(localList, remoteList) {
  const byKey = new Map();
  [
    ...(Array.isArray(localList) ? localList : []),
    ...(Array.isArray(remoteList) ? remoteList : [])
  ].forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const k = `${entry.gameId || 'arcade'}_${entry.timestamp || entry.dateIso || idx}`;
    if (!byKey.has(k)) byKey.set(k, cloneValue(entry));
  });
  return Array.from(byKey.values())
    .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
    .slice(0, ARCADE_SESSION_HISTORY_CAP);
}

export function mergePictureBookLibraryProfile(localRaw, remoteRaw, tierHint = null, { localTierWins = false, preferLocal = false } = {}) {
  let merged = mergePictureBookLibrary(localRaw, remoteRaw, tierHint);
  if (localRaw && typeof localRaw === 'object') {
    const localLib = normalizeStoredPictureBookLibrary(localRaw);
    if (localTierWins || preferLocal) merged = withStoredBookPrefs(merged, localLib);
    if (preferLocal) merged = { ...merged, savedSlugs: [...localLib.savedSlugs] };
  }
  return merged;
}

function readProfileStamps(hero) {
  if (!hero || typeof hero !== 'object') return {};
  const direct = sanitizeProfileFieldStamps(hero.profileFieldStamps);
  const legacy = sanitizeProfileFieldStamps(hero.fieldStamps);
  const merged = { ...legacy };
  for (const [k, v] of Object.entries(direct)) {
    merged[k] = Math.max(merged[k] || 0, v);
  }
  return merged;
}

/**
 * Deterministic non-currency hero profile merge.
 *
 * @param {object} localHero  In-memory hero (or incoming write patch when patchOnly=true)
 * @param {object} remoteHero Incoming server profile (or existing Firestore doc when patchOnly=true)
 * @param {object} [options]
 * @param {boolean} [options.preferLocal=false] Preserve unsaved local edits when timestamps tie / are unstamped
 * @param {boolean} [options.patchOnly=false] Return only keys relevant to localHero (for transactional updateDoc)
 * @param {boolean} [options.excludeLedgerKeys=true] Never include server-owned LEDGER_HERO_KEYS in output
 * @returns {{ merged: object, localRetainedNewer: boolean }}
 */
export function mergeHeroProfile(localHero, remoteHero, options = {}) {
  const {
    preferLocal = false,
    patchOnly = false,
    excludeLedgerKeys = true
  } = options;

  const local = (localHero && typeof localHero === 'object') ? localHero : {};
  const remote = (remoteHero && typeof remoteHero === 'object') ? remoteHero : {};
  const localStamps = readProfileStamps(local);
  const remoteStamps = readProfileStamps(remote);

  let localRetainedNewer = false;
  const mergedStamps = {};
  for (const key of HERO_PROFILE_STAMPED_FIELDS) {
    const ls = Number(localStamps[key]) || 0;
    const rs = Number(remoteStamps[key]) || 0;
    const maxStamp = Math.max(ls, rs);
    if (maxStamp > 0) mergedStamps[key] = maxStamp;
  }

  const out = {};
  if (!patchOnly) {
    // Base copy: start with local, overlay remote non-ledger fields (unless preferLocal on dirty keys).
    for (const [k, v] of Object.entries(local)) {
      if (excludeLedgerKeys && LEDGER_HERO_KEY_SET.has(k)) continue;
      if (v !== undefined) out[k] = cloneValue(v);
    }
    for (const [k, v] of Object.entries(remote)) {
      if (excludeLedgerKeys && LEDGER_HERO_KEY_SET.has(k)) continue;
      if (v === undefined) continue;
      if (preferLocal && local[k] !== undefined && !sameValue(local[k], v)) {
        localRetainedNewer = true;
        continue;
      }
      out[k] = cloneValue(v);
    }
  } else {
    for (const [k, v] of Object.entries(local)) {
      if (excludeLedgerKeys && LEDGER_HERO_KEY_SET.has(k)) continue;
      if (v !== undefined) out[k] = cloneValue(v);
    }
  }

  const shouldMerge = (key) => {
    if (patchOnly) return Object.prototype.hasOwnProperty.call(local, key);
    return local[key] !== undefined || remote[key] !== undefined;
  };

  // 1. Learning/reading tier group resolved atomically by profileFieldStamps.
  const tierTouched = !patchOnly || HERO_TIER_STAMPED_FIELDS.some((f) => Object.prototype.hasOwnProperty.call(local, f))
    || Object.prototype.hasOwnProperty.call(local, 'storyProfile');
  let localTierWins = false;
  if (tierTouched) {
    const tierLocalStamp = Math.max(0, ...HERO_TIER_STAMPED_FIELDS.map((f) => Number(localStamps[f]) || 0));
    const tierRemoteStamp = Math.max(0, ...HERO_TIER_STAMPED_FIELDS.map((f) => Number(remoteStamps[f]) || 0));
    if (tierLocalStamp > tierRemoteStamp) {
      localTierWins = true;
    } else if (tierRemoteStamp > tierLocalStamp) {
      localTierWins = false;
    } else {
      localTierWins = preferLocal;
    }

    if (localTierWins && HERO_TIER_STAMPED_FIELDS.some(
      (f) => readHeroStampedField(local, f) !== undefined &&
        (stampedFieldSnapshot(readHeroStampedField(local, f)) ?? '') !== (stampedFieldSnapshot(readHeroStampedField(remote, f)) ?? '')
    )) {
      localRetainedNewer = true;
    }

    const remoteStoryProfile = normalizeStoryProfileFallback(remote.storyProfile ?? local.storyProfile);
    const localStoryProfile = normalizeStoryProfileFallback(local.storyProfile ?? remote.storyProfile);
    const hasStoryProfile = shouldMerge('storyProfile') || (patchOnly && Object.prototype.hasOwnProperty.call(localStamps, 'storyAgeBand'));

    if (shouldMerge('gameDifficulty')) {
      out.gameDifficulty = localTierWins
        ? (local.gameDifficulty ?? remote.gameDifficulty ?? 'medium')
        : (remote.gameDifficulty ?? local.gameDifficulty ?? 'medium');
    }
    if (shouldMerge('readingLevel')) {
      const chosen = localTierWins
        ? (local.readingLevel !== undefined ? local.readingLevel : remote.readingLevel)
        : (remote.readingLevel !== undefined ? remote.readingLevel : local.readingLevel);
      if (chosen !== undefined) out.readingLevel = chosen;
    }
    if (shouldMerge('storyAgeBandOverride')) {
      const chosen = localTierWins
        ? (local.storyAgeBandOverride !== undefined ? local.storyAgeBandOverride : remote.storyAgeBandOverride)
        : (remote.storyAgeBandOverride !== undefined ? remote.storyAgeBandOverride : local.storyAgeBandOverride);
      if (chosen !== undefined) out.storyAgeBandOverride = Boolean(chosen);
    }
    if (hasStoryProfile) {
      const baseStoryProfile = preferLocal && local.storyProfile
        ? { ...remoteStoryProfile, ...localStoryProfile }
        : remoteStoryProfile;
      out.storyProfile = normalizeStoryProfileFallback({
        ...baseStoryProfile,
        ageBand: localTierWins ? localStoryProfile.ageBand : remoteStoryProfile.ageBand
      });
    }
  }

  // 2. Remaining non-ledger stamped fields (interests, focusHabits, activePetId, screen-time rules, etc.).
  for (const field of HERO_PROFILE_STAMPED_FIELDS) {
    if (HERO_TIER_STAMPED_FIELD_SET.has(field)) continue;
    if (!shouldMerge(field)) continue;
    const ls = Number(localStamps[field]) || 0;
    const rs = Number(remoteStamps[field]) || 0;
    const hasLocalVal = local[field] !== undefined;
    const hasRemoteVal = remote[field] !== undefined;
    let useLocal;
    if (ls > rs) {
      useLocal = hasLocalVal;
    } else if (rs > ls) {
      useLocal = !hasRemoteVal;
    } else {
      useLocal = preferLocal ? hasLocalVal : !hasRemoteVal;
    }
    if (useLocal) {
      if (hasLocalVal) {
        out[field] = cloneValue(local[field]);
        if (!sameValue(local[field], remote[field])) localRetainedNewer = true;
      }
    } else if (hasRemoteVal) {
      out[field] = cloneValue(remote[field]);
    }
  }

  // 3. Deterministic collection & journey mergers.
  if (shouldMerge('storyMemory')) {
    const mergedMem = mergeStoryMemoryProfile(local.storyMemory, remote.storyMemory);
    const remoteBaseline = mergeStoryMemoryProfile(undefined, remote.storyMemory);
    if (!sameValue(mergedMem, remoteBaseline)) localRetainedNewer = true;
    out.storyMemory = mergedMem;
  }

  if (shouldMerge('bedtimeHistory')) {
    const mergedHistory = mergeBedtimeHistory(local.bedtimeHistory, remote.bedtimeHistory);
    const remoteBaseline = mergeBedtimeHistory([], remote.bedtimeHistory);
    if (!sameValue(mergedHistory, remoteBaseline)) localRetainedNewer = true;
    out.bedtimeHistory = mergedHistory;
  }

  if (shouldMerge('pictureBookLibrary')) {
    const tierHint = {
      gameDifficulty: out.gameDifficulty ?? local.gameDifficulty ?? remote.gameDifficulty,
      readingLevel: out.readingLevel ?? local.readingLevel ?? remote.readingLevel,
      storyProfile: out.storyProfile ?? local.storyProfile ?? remote.storyProfile,
      storyAgeBandOverride: out.storyAgeBandOverride ?? local.storyAgeBandOverride ?? remote.storyAgeBandOverride
    };
    const mergedLib = mergePictureBookLibraryProfile(local.pictureBookLibrary, remote.pictureBookLibrary, tierHint, {
      localTierWins,
      preferLocal
    });
    const remoteBaseline = normalizeStoredPictureBookLibrary(remote.pictureBookLibrary);
    if (!sameValue(mergedLib, remoteBaseline)) localRetainedNewer = true;
    out.pictureBookLibrary = mergedLib;
  }

  if (shouldMerge('worldMapProgress')) {
    const mergedMap = mergeWorldMapProgress(local.worldMapProgress, remote.worldMapProgress, { preferLocal });
    const remoteBaseline = normalizeHeroWorldMapProgress(remote.worldMapProgress);
    if (!sameValue(mergedMap, remoteBaseline)) localRetainedNewer = true;
    out.worldMapProgress = mergedMap;
  }

  if (shouldMerge('gameMasteryMap')) {
    const mergedMastery = mergeGameMasteryMap(local.gameMasteryMap, remote.gameMasteryMap);
    const remoteBaseline = mergeGameMasteryMap({}, remote.gameMasteryMap);
    if (!sameValue(mergedMastery, remoteBaseline)) localRetainedNewer = true;
    out.gameMasteryMap = mergedMastery;
  }

  let mergedExpHistory = null;
  if (shouldMerge('expeditionHistory')) {
    mergedExpHistory = mergeExpeditionHistory(local.expeditionHistory, remote.expeditionHistory);
    const remoteBaseline = mergeExpeditionHistory([], remote.expeditionHistory);
    if (!sameValue(mergedExpHistory, remoteBaseline)) localRetainedNewer = true;
    out.expeditionHistory = mergedExpHistory;
  }

  if (shouldMerge('activeExpeditions')) {
    const historyForClaimed = mergedExpHistory ?? mergeExpeditionHistory(local.expeditionHistory, remote.expeditionHistory);
    const mergedActive = mergeActiveExpeditions(local.activeExpeditions, remote.activeExpeditions, historyForClaimed, { preferLocal });
    const remoteBaseline = mergeActiveExpeditions([], remote.activeExpeditions, historyForClaimed, { preferLocal: false });
    if (!sameValue(mergedActive, remoteBaseline)) localRetainedNewer = true;
    out.activeExpeditions = mergedActive;
  }

  if (shouldMerge('unlockedArtifacts')) {
    const mergedArtifacts = mergeUnlockedArtifacts(local.unlockedArtifacts, remote.unlockedArtifacts);
    const remoteBaseline = mergeUnlockedArtifacts([], remote.unlockedArtifacts);
    if (!sameValue(mergedArtifacts, remoteBaseline)) localRetainedNewer = true;
    out.unlockedArtifacts = mergedArtifacts;
  }

  if (shouldMerge('recentlyUnlocked')) {
    const mergedRecent = mergeRecentlyUnlocked(local.recentlyUnlocked, remote.recentlyUnlocked);
    const remoteBaseline = mergeRecentlyUnlocked([], remote.recentlyUnlocked);
    if (!sameValue(mergedRecent, remoteBaseline)) localRetainedNewer = true;
    out.recentlyUnlocked = mergedRecent;
  }

  if (shouldMerge('dentalBattleHistory')) {
    const mergedDental = mergeDentalBattleHistory(local.dentalBattleHistory, remote.dentalBattleHistory);
    const remoteBaseline = mergeDentalBattleHistory([], remote.dentalBattleHistory);
    if (!sameValue(mergedDental, remoteBaseline)) localRetainedNewer = true;
    out.dentalBattleHistory = mergedDental;
  }

  if (shouldMerge('cleanseAlbum')) {
    const mergedAlbum = mergeCleanseAlbum(local.cleanseAlbum, remote.cleanseAlbum);
    const remoteBaseline = mergeCleanseAlbum({}, remote.cleanseAlbum);
    if (!sameValue(mergedAlbum, remoteBaseline)) localRetainedNewer = true;
    out.cleanseAlbum = mergedAlbum;
  }

  if (shouldMerge('brushStreakData') || shouldMerge('brushStreak')) {
    const mergedBrush = mergeBrushStreakData(
      local.brushStreakData,
      remote.brushStreakData,
      local.brushStreak,
      remote.brushStreak
    );
    const remoteBaseline = mergeBrushStreakData(undefined, remote.brushStreakData, 0, remote.brushStreak);
    if (!sameValue(mergedBrush, remoteBaseline)) localRetainedNewer = true;
    if (shouldMerge('brushStreakData')) out.brushStreakData = mergedBrush;
    if (shouldMerge('brushStreak')) out.brushStreak = mergedBrush.count;
  }

  if (shouldMerge('weeklyChallenges')) {
    const mergedWeekly = mergeWeeklyChallenges(local.weeklyChallenges, remote.weeklyChallenges);
    const remoteBaseline = mergeWeeklyChallenges({}, remote.weeklyChallenges);
    if (!sameValue(mergedWeekly, remoteBaseline)) localRetainedNewer = true;
    out.weeklyChallenges = mergedWeekly;
  }

  if (shouldMerge('arcadeSessionHistory')) {
    const mergedArcade = mergeArcadeSessionHistory(local.arcadeSessionHistory, remote.arcadeSessionHistory);
    const remoteBaseline = mergeArcadeSessionHistory([], remote.arcadeSessionHistory);
    if (!sameValue(mergedArcade, remoteBaseline)) localRetainedNewer = true;
    out.arcadeSessionHistory = mergedArcade;
  }

  // Monotonic set unions & max counters.
  for (const setKey of ['dentalBadges', 'unlockedTrophyIds', 'colosseumBossesDefeated']) {
    if (!shouldMerge(setKey)) continue;
    const union = Array.from(new Set([
      ...(Array.isArray(local[setKey]) ? local[setKey] : []),
      ...(Array.isArray(remote[setKey]) ? remote[setKey] : [])
    ]));
    const remoteSet = Array.from(new Set(Array.isArray(remote[setKey]) ? remote[setKey] : []));
    if (union.length > remoteSet.length) localRetainedNewer = true;
    out[setKey] = union;
  }

  for (const maxKey of ['flawlessZonesBest', 'streak', 'stars']) {
    if (!shouldMerge(maxKey)) continue;
    const lNum = Number(local[maxKey]) || 0;
    const rNum = Number(remote[maxKey]) || 0;
    const maxVal = Math.max(lNum, rNum);
    if (maxVal > rNum) localRetainedNewer = true;
    out[maxKey] = maxVal;
  }

  // Attach merged profileFieldStamps if any stamps exist (or if local explicitly included profileFieldStamps).
  if (Object.keys(mergedStamps).length > 0 && (!patchOnly || Object.prototype.hasOwnProperty.call(local, 'profileFieldStamps') || Object.keys(localStamps).length > 0)) {
    out.profileFieldStamps = mergedStamps;
    if (!sameValue(mergedStamps, remoteStamps)) {
      localRetainedNewer = true;
    }
  }

  return { merged: out, localRetainedNewer };
}
