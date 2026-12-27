// Shared cold-start fallback constants, normalizers, and catalog-backed accessors
// for adaptive mastery, story defaults, and deferred catalogs used by
// src/state/store.js, src/state/workflows/cloudHydration.js, and
// src/utils/heroProfileMerge.js.
// Keeps deferred data/service modules out of the cold-start entry bundle until
// preloadDeferredCatalogs() or a lazy view registers them in storeCatalogs.js.

import { getCatalog } from './storeCatalogs.js';

export const VALID_ADAPTIVE_TIERS = Object.freeze(['easy', 'medium', 'hard']);
export const VALID_ADAPTIVE_DOMAINS = Object.freeze(['math', 'reading', 'general']);

export function normalizeAdaptiveTier(tier) {
  return VALID_ADAPTIVE_TIERS.includes(tier) ? tier : null;
}

export function normalizeTimestamp(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

export function fallbackNormalizeHeroProgress(raw) {
  const rawTiers = raw?.tiers && typeof raw.tiers === 'object' ? raw.tiers : {};
  const rawTierStamps = raw?.tierStamps && typeof raw.tierStamps === 'object' ? raw.tierStamps : {};
  return {
    autoAdaptive: raw?.autoAdaptive === undefined ? true : Boolean(raw.autoAdaptive),
    autoAdaptiveUpdatedAt: normalizeTimestamp(raw?.autoAdaptiveUpdatedAt),
    tiers: {
      math: normalizeAdaptiveTier(rawTiers.math),
      reading: normalizeAdaptiveTier(rawTiers.reading),
      general: normalizeAdaptiveTier(rawTiers.general)
    },
    tierStamps: {
      math: normalizeTimestamp(rawTierStamps.math),
      reading: normalizeTimestamp(rawTierStamps.reading),
      general: normalizeTimestamp(rawTierStamps.general)
    },
    tiersResetAt: normalizeTimestamp(raw?.tiersResetAt),
    skills: raw?.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    games: raw?.games && typeof raw.games === 'object' ? { ...raw.games } : {},
    labs: {
      mathSims: raw?.labs?.mathSims && typeof raw.labs.mathSims === 'object' ? { ...raw.labs.mathSims } : {},
      letters: raw?.labs?.letters && typeof raw.labs.letters === 'object' ? { ...raw.labs.letters } : {}
    }
  };
}

export function normalizeHeroProgress(raw) {
  const fn = getCatalog('adaptiveMastery')?.normalizeHeroProgress;
  return fn ? fn(raw) : fallbackNormalizeHeroProgress(raw);
}

export function getHygieneBosses() {
  return getCatalog('hygieneBosses')?.HYGIENE_BOSSES || [];
}

export function getFurnitureItems() {
  return getCatalog('heroHQ')?.FURNITURE_ITEMS || [];
}

export function getPetGearCatalog() {
  return getCatalog('petGearStudio')?.PET_GEAR_CATALOG || {};
}

export function normalizeStoryProfile(raw) {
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

export function normalizeStoryControls(raw) {
  const fn = getCatalog('storyControls')?.normalizeStoryControls;
  if (fn) return fn(raw);
  return (raw && typeof raw === 'object')
    ? {
        avoidTopics: Array.isArray(raw.avoidTopics) ? raw.avoidTopics : [],
        researchEnabled: raw.researchEnabled !== false,
        parentIdeas: Array.isArray(raw.parentIdeas) ? raw.parentIdeas : []
      }
    : { avoidTopics: [], researchEnabled: true, parentIdeas: [] };
}
