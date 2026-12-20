// Minimal cold-start fallback metadata and catalog-backed accessors for
// src/data/petsData.js and src/data/digitalRewardsCatalog.js.
// Keeps the full 24-pet + workouts catalog (54 kB) and digital rewards catalog
// (50 kB) out of the entry bundle until preloadDeferredCatalogs() or a lazy
// view registers them into src/state/storeCatalogs.js.

import { getCatalog } from './storeCatalogs.js';

export const FALLBACK_PET_ARCHETYPES = {
  dino: { id: 'dino', name: 'Prehistoric Dino', emoji: '🦖', badgeBg: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40', count: 8 },
  mystic: { id: 'mystic', name: 'Dragons & Mystics', emoji: '🐉', badgeBg: 'bg-cyan-500/20 text-cyan-400 border-cyan-500/40', count: 5 },
  beast: { id: 'beast', name: 'Wild Beasts', emoji: '🦁', badgeBg: 'bg-amber-500/20 text-amber-400 border-amber-500/40', count: 6 },
  aquatic: { id: 'aquatic', name: 'Aquatic Guardians', emoji: '🦈', badgeBg: 'bg-blue-500/20 text-blue-400 border-blue-500/40', count: 3 },
  mech: { id: 'mech', name: 'Tech Mechs', emoji: '🤖', badgeBg: 'bg-teal-500/20 text-teal-300 border-teal-500/40', count: 2 }
};

export const FALLBACK_REX_PET = {
  id: '1',
  key: 'rex',
  name: 'Rex the T-Rex',
  shortName: 'Rex',
  title: 'The Apex Stomper',
  archetype: 'dino',
  element: 'Earth & Thunder',
  color: '#2ecc71',
  accentColor: '#f1c40f',
  darkColor: '#1b7a43',
  cardContainer: '#142820',
  cardOutline: '#27ae60',
  avatar: 'assets/pets/rex.webp',
  image: 'assets/pets/rex.webp',
  emoji: '🦖',
  assignedHabit: 'Active Play / Sports',
  statBonusType: 'coin_boost',
  baseBonusPercent: 20,
  maxLevel: 25,
  workoutId: 'trex_run',
  workoutName: "Rex's Knee-Lifter Stomp"
};

export const FALLBACK_SANCTUARY_TREATS = [
  {
    id: 'crunchy_apple',
    name: 'Crunchy Orchard Apple',
    emoji: '🍎',
    color: '#e74c3c',
    hunger: 25,
    hungerFill: 25,
    energyFill: 15,
    joyBoost: 10,
    xpBoost: 20,
    costCoins: 0,
    unlockedByDefault: true,
    lore: 'Crisp sweet apple picked from the Sanctuary Meadow trees.'
  }
];

const FALLBACK_PETS_LIST = [FALLBACK_REX_PET];

export function makePetSvgFallback(emoji, _bgGradient, glowColor) {
  const loaded = getCatalog('petsData');
  if (loaded?.makePetSvg) return loaded.makePetSvg(emoji, _bgGradient, glowColor);
  const cleanGlow = (glowColor || '#2ecc71').replace('#', '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="100%" height="100%">
    <defs>
      <radialGradient id="bg-${cleanGlow}" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#${cleanGlow}" stop-opacity="0.4"/>
        <stop offset="100%" stop-color="#09141e" stop-opacity="0.95"/>
      </radialGradient>
      <filter id="glow-${cleanGlow}">
        <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#${cleanGlow}" flood-opacity="0.6"/>
      </filter>
    </defs>
    <circle cx="60" cy="60" r="54" fill="url(#bg-${cleanGlow})" stroke="#${cleanGlow}" stroke-width="3"/>
    <circle cx="60" cy="60" r="44" fill="#16212b" stroke="#202b35" stroke-width="2"/>
    <text x="60" y="74" font-size="48" text-anchor="middle" filter="url(#glow-${cleanGlow})">${emoji}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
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
  const lvl = Math.max(1, Math.min(25, Math.floor(level || 1)));
  let milestoneTitle = 'Rookie Companion';
  let badgeIcon = 'pets';
  let badgeColor = 'text-cyan-400 bg-cyan-950/60 border-cyan-400/40';
  if (lvl >= 25) {
    milestoneTitle = 'Apex Titan';
    badgeIcon = 'military_tech';
    badgeColor = 'text-amber-300 bg-amber-950/60 border-amber-400/50';
  } else if (lvl >= 20) {
    milestoneTitle = 'Mythic Vanguard';
    badgeIcon = 'auto_awesome';
    badgeColor = 'text-teal-300 bg-teal-950/60 border-teal-400/50';
  } else if (lvl >= 15) {
    milestoneTitle = 'Master Hero';
    badgeIcon = 'verified';
    badgeColor = 'text-emerald-400 bg-emerald-950/60 border-emerald-400/40';
  } else if (lvl >= 10) {
    milestoneTitle = 'Champion Guardian';
    badgeIcon = 'shield';
    badgeColor = 'text-blue-400 bg-blue-950/60 border-blue-400/40';
  } else if (lvl >= 5) {
    milestoneTitle = 'Apprentice Scout';
    badgeIcon = 'stars';
    badgeColor = 'text-yellow-300 bg-yellow-950/60 border-yellow-400/40';
  }
  return {
    level: lvl,
    maxLevel: 25,
    title: milestoneTitle,
    badgeIcon,
    badgeColor,
    bonusPercent: (lvl - 1) * 2,
    xpNeededForNext: lvl < 25 ? lvl * 100 : 0
  };
}

export function calculatePetStatBonusSafe(pet, level = 1) {
  const loaded = getCatalog('petsData');
  if (loaded?.calculatePetStatBonus) return loaded.calculatePetStatBonus(pet, level);
  if (!pet) return { bonusPercent: 0, label: '+0%' };
  const lvlData = getPetLevelDataSafe(level);
  const rawBase = pet.baseBonusPercent;
  const parsedBase = rawBase === null || rawBase === undefined || rawBase === '' || typeof rawBase === 'boolean'
    ? NaN
    : Number(rawBase);
  const base = Number.isFinite(parsedBase) ? parsedBase : 15;
  const totalPercent = base + lvlData.bonusPercent;
  return {
    bonusPercent: totalPercent,
    label: `+${totalPercent}%`,
    statType: pet.statBonusType || 'coin_boost',
    milestoneTitle: lvlData.title
  };
}

export function getPetBondBonusSafe(level = 1) {
  return getPetLevelDataSafe(level);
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
