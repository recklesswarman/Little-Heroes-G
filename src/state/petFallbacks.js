// Minimal cold-start fallback metadata and catalog-backed accessors for
// src/data/petsData.js and src/data/digitalRewardsCatalog.js.
// Keeps the full 24-pet + workouts catalog (54 kB) and digital rewards catalog
// (50 kB) out of the entry bundle until preloadDeferredCatalogs() or a lazy
// view registers them into src/state/storeCatalogs.js.

import { getCatalog } from './storeCatalogs.js';
import {
  PET_ARCHETYPES as FALLBACK_PET_ARCHETYPES,
  FALLBACK_REX_PET,
  CRUNCHY_APPLE_TREAT,
  makePetSvg,
  getPetLevelData,
  calculatePetStatBonus,
  getPetBondBonus
} from '../data/petsCore.js';

export { FALLBACK_PET_ARCHETYPES, FALLBACK_REX_PET };

export const FALLBACK_SANCTUARY_TREATS = [CRUNCHY_APPLE_TREAT];

const FALLBACK_PETS_LIST = [FALLBACK_REX_PET];

export function makePetSvgFallback(emoji, _bgGradient, glowColor) {
  const loaded = getCatalog('petsData');
  if (loaded?.makePetSvg) return loaded.makePetSvg(emoji, _bgGradient, glowColor);
  return makePetSvg(emoji, _bgGradient, glowColor);
}

export function getPetsDatabase() {
  const loaded = getCatalog('petsData');
  return Array.isArray(loaded?.PETS_DATABASE) && loaded.PETS_DATABASE.length > 0
    ? loaded.PETS_DATABASE
    : FALLBACK_PETS_LIST;
}

export function getPetArchetypes() {
  const loaded = getCatalog('petsData');
  return loaded?.PET_ARCHETYPES || FALLBACK_PET_ARCHETYPES;
}

export function getPetByIdSafe(id) {
  const loaded = getCatalog('petsData');
  if (loaded?.getPetById) return loaded.getPetById(id);
  return FALLBACK_REX_PET;
}

export function getPetArchetypeSafe(pet) {
  const loaded = getCatalog('petsData');
  if (loaded?.getPetArchetype) return loaded.getPetArchetype(pet);
  const archetypes = getPetArchetypes();
  const raw = !pet ? 'dino' : (typeof pet === 'string' ? pet : (pet.archetype || 'dino'));
  const key = String(raw || 'dino').toLowerCase().trim();
  return archetypes[key] || archetypes.dino;
}

export function getPetLevelDataSafe(level = 1) {
  const loaded = getCatalog('petsData');
  if (loaded?.getPetLevelData) return loaded.getPetLevelData(level);
  return getPetLevelData(level);
}

export function calculatePetStatBonusSafe(pet, level = 1) {
  const loaded = getCatalog('petsData');
  if (loaded?.calculatePetStatBonus) return loaded.calculatePetStatBonus(pet, level);
  return calculatePetStatBonus(pet, level);
}

export function getPetBondBonusSafe(level = 1) {
  const loaded = getCatalog('petsData');
  if (loaded?.getPetBondBonus) return loaded.getPetBondBonus(level);
  return getPetBondBonus(level);
}

export function getSanctuaryTreats() {
  const loaded = getCatalog('petsData');
  return Array.isArray(loaded?.SANCTUARY_TREATS) && loaded.SANCTUARY_TREATS.length > 0
    ? loaded.SANCTUARY_TREATS
    : FALLBACK_SANCTUARY_TREATS;
}

export function getDailyRotatingPetCoachSafe() {
  const loaded = getCatalog('petsData');
  if (loaded?.getDailyRotatingPetCoach) return loaded.getDailyRotatingPetCoach();
  return FALLBACK_REX_PET;
}

export function getWorkoutByIdSafe(workoutId) {
  const loaded = getCatalog('petsData');
  if (loaded?.getWorkoutById) return loaded.getWorkoutById(workoutId);
  return null;
}

export function getDigitalRewardsCatalog() {
  const loaded = getCatalog('digitalRewardsCatalog');
  return Array.isArray(loaded?.DIGITAL_REWARDS_CATALOG) ? loaded.DIGITAL_REWARDS_CATALOG : [];
}
