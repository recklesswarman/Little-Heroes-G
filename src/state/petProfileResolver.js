// Unified Custom Pet Profile Resolver
// Single source of truth for resolving Parent Studio custom pets ahead of
// PETS_DATABASE and deriving normalized archetype, skeletal face, 3D dance,
// voice, and habit synergy profiles across all client surfaces.

import { getPetArchetypes, getPetByIdSafe } from './petFallbacks.js';
import { isCustomPet, findCustomPet } from './customPets.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';

let _customPetsProvider = null;

/**
 * Registers a live provider function returning state.customPets so standalone
 * services (face, 3D, voice) can resolve custom pet IDs without circular
 * imports on store.js.
 */
export function registerCustomPetsProvider(providerFn) {
  _customPetsProvider = typeof providerFn === 'function' ? providerFn : null;
}

function getRegisteredCustomPets() {
  if (!_customPetsProvider) return [];
  try {
    const list = _customPetsProvider();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const ARCHETYPE_ALIASES = {
  dino: 'dino',
  dinosaur: 'dino',
  dragon: 'mystic',
  mystic: 'mystic',
  mystics: 'mystic',
  beast: 'beast',
  aquatic: 'aquatic',
  mech: 'mech',
  robot: 'mech'
};

/**
 * Normalizes Parent Studio and built-in archetypes into the 5 canonical
 * Pet Sanctuary archetype keys: dino, mystic, beast, aquatic, mech.
 */
export function normalizePetArchetype(archetypeOrPet) {
  const raw = (archetypeOrPet && typeof archetypeOrPet === 'object')
    ? archetypeOrPet.archetype
    : archetypeOrPet;
  const key = String(raw || '').toLowerCase().trim();
  return ARCHETYPE_ALIASES[key] || 'dino';
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function sanitizeHexColor(value, fallback = '#2ecc71') {
  const raw = String(value || '').trim();
  return HEX_COLOR_RE.test(raw) ? raw : fallback;
}

export function sanitizeAvatarUrl(value) {
  return safeImageUrl(value, '');
}

export function sanitizeCustomText(value, maxLength = 180) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizeCustomVoiceLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .map((line) => sanitizeCustomText(line, 200))
    .filter(Boolean);
}

/**
 * Resolves a custom pet from an object or ID using an explicit customPets array
 * or the registered store provider. Returns null if the input is not a custom pet.
 */
export function resolveCustomPet(petOrId, customPets = null) {
  if (petOrId === undefined || petOrId === null || petOrId === '') return null;
  const list = Array.isArray(customPets) ? customPets : getRegisteredCustomPets();

  if (typeof petOrId === 'object') {
    if (isCustomPet(petOrId)) {
      return findCustomPet(list, petOrId.id) || petOrId;
    }
    if (petOrId.id !== undefined && petOrId.id !== null) {
      return findCustomPet(list, petOrId.id);
    }
    return null;
  }

  return findCustomPet(list, petOrId);
}

/**
 * Resolves any pet by object or ID: custom pets first, then PETS_DATABASE.
 */
export function resolveUnifiedPet(petOrId, customPets = null) {
  const custom = resolveCustomPet(petOrId, customPets);
  if (custom) return custom;
  if (petOrId && typeof petOrId === 'object' && petOrId.id !== undefined) {
    return getPetByIdSafe(petOrId.id);
  }
  return getPetByIdSafe(petOrId);
}

const ARCHETYPE_FACE_DEFAULTS = {
  dino: {
    baseColor: '#2ecc71',
    snoutColor: '#34d399',
    bellyColor: '#f1c40f',
    eyeColor: '#16a085',
    crestColor: '#e67e22',
    earType: 'crest_spikes',
    hasSnout: true,
    hasBeak: false
  },
  aquatic: {
    baseColor: '#00d2d3',
    snoutColor: '#48dbfb',
    bellyColor: '#54a0ff',
    eyeColor: '#0abde3',
    crestColor: '#10ac84',
    earType: 'finlets',
    hasSnout: true,
    hasBeak: false
  },
  mystic: {
    baseColor: '#f39c12',
    snoutColor: '#fbbf24',
    bellyColor: '#fef08a',
    eyeColor: '#0ea5e9',
    crestColor: '#f59e0b',
    earType: 'feather_crest',
    hasSnout: true,
    hasBeak: false
  },
  beast: {
    baseColor: '#e17055',
    snoutColor: '#fab1a0',
    bellyColor: '#fdcb6e',
    eyeColor: '#d63031',
    crestColor: '#e17055',
    earType: 'bear_ears',
    hasSnout: true,
    hasBeak: false
  },
  mech: {
    baseColor: '#48dbfb',
    snoutColor: '#38bdf8',
    bellyColor: '#94a3b8',
    eyeColor: '#06b6d4',
    crestColor: '#f59e0b',
    earType: 'crest_spikes',
    hasSnout: false,
    hasBeak: false
  }
};

/**
 * Builds a normalized face profile for a Parent Studio custom pet,
 * compatible with PET_FACE_PROFILES and PetSkeletalFaceCanvas.
 */
export function buildCustomPetFaceProfile(customPet) {
  if (!customPet || typeof customPet !== 'object') return null;
  const archetype = normalizePetArchetype(customPet);
  const defaults = ARCHETYPE_FACE_DEFAULTS[archetype] || ARCHETYPE_FACE_DEFAULTS.dino;
  const baseColor = sanitizeHexColor(customPet.color || customPet.primaryColor, defaults.baseColor);
  const accentColor = sanitizeHexColor(customPet.accentColor, defaults.crestColor);
  const safeName = sanitizeCustomText(customPet.name, 80) || 'Custom Companion';
  const safeAvatar = sanitizeAvatarUrl(customPet.avatar);
  const archetypes = getPetArchetypes();
  const archMeta = archetypes[archetype] || archetypes.dino;

  return {
    id: String(customPet.id),
    name: safeName,
    species: sanitizeCustomText(customPet.title, 80) || archMeta.name,
    archetype,
    avatar: safeAvatar,
    emoji: customPet.emoji || archMeta.emoji,
    isCustom: true,
    baseColor,
    snoutColor: accentColor,
    bellyColor: accentColor,
    eyeColor: defaults.eyeColor,
    crestColor: accentColor,
    earType: defaults.earType,
    hasSnout: defaults.hasSnout,
    hasBeak: defaults.hasBeak
  };
}

const ARCHETYPE_3D_STAGES = {
  1: { title: 'Hatchling Companion', scale: 1.0, headSize: 1.2, horns: 0, tailLength: 1.0 },
  2: { title: 'Guardian Companion', scale: 1.25, headSize: 1.15, horns: 2, tailLength: 1.3 },
  3: { title: 'Apex Companion', scale: 1.5, headSize: 1.25, horns: 4, tailLength: 1.6 }
};

/**
 * Builds a normalized 3D / Dance Party profile for a Parent Studio custom pet,
 * recolored with pet.color and pet.accentColor and tagged with its normalized archetype.
 */
export function buildCustomPet3DProfile(customPet) {
  if (!customPet || typeof customPet !== 'object') return null;
  const archetype = normalizePetArchetype(customPet);
  const defaults = ARCHETYPE_FACE_DEFAULTS[archetype] || ARCHETYPE_FACE_DEFAULTS.dino;
  const baseColor = sanitizeHexColor(customPet.color || customPet.primaryColor, defaults.baseColor);
  const accentColor = sanitizeHexColor(customPet.accentColor, defaults.crestColor);
  const safeName = sanitizeCustomText(customPet.name, 80) || 'Custom Companion';
  const safeAvatar = sanitizeAvatarUrl(customPet.avatar);
  const archetypes = getPetArchetypes();
  const archMeta = archetypes[archetype] || archetypes.dino;

  return {
    id: String(customPet.id),
    name: safeName,
    species: sanitizeCustomText(customPet.title, 80) || archMeta.name,
    archetype,
    avatar: safeAvatar,
    emoji: customPet.emoji || archMeta.emoji,
    isCustom: true,
    baseColor,
    bellyColor: accentColor,
    eyeColor: defaults.eyeColor,
    accentColor,
    stages: ARCHETYPE_3D_STAGES
  };
}

const ARCHETYPE_VOICE_MAP = {
  aquatic: 'aqua',
  mystic: 'luna',
  beast: 'barnaby',
  mech: 'cosmo',
  dino: 'rex'
};

/**
 * Maps a custom pet's normalized archetype to a companion voice profile key.
 */
export function getCustomPetVoiceKey(customPet) {
  const archetype = normalizePetArchetype(customPet);
  return ARCHETYPE_VOICE_MAP[archetype] || 'rex';
}

const ASSIGNED_HABIT_GROUPS = {
  brush_teeth: ['brush_teeth', 'dental', 'brush_teeth_am', 'brush_teeth_pm', 'morning_brush', 'bedtime_brush', 'teeth', 'teeth_am', 'teeth_pm', 'wp_morning_teeth', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle'],
  dental: ['brush_teeth', 'dental', 'brush_teeth_am', 'brush_teeth_pm', 'morning_brush', 'bedtime_brush', 'teeth', 'teeth_am', 'teeth_pm', 'wp_morning_teeth', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle'],
  bedtime: ['bedtime', 'bedtime_routine', 'sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep', 'pajamas_tidy'],
  bedtime_routine: ['bedtime', 'bedtime_routine', 'sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep', 'pajamas_tidy'],
  chores: ['chores', 'clean_room', 'clean_toys', 'make_bed', 'wp_tidy_room', 'wp_wake_up', 'bed', 'toys', 'pajamas_tidy'],
  clean_room: ['chores', 'clean_room', 'clean_toys', 'wp_tidy_room', 'toys'],
  clean_toys: ['chores', 'clean_room', 'clean_toys', 'wp_tidy_room', 'toys'],
  nutrition: ['nutrition', 'healthy_eating', 'healthy_snack', 'eat_healthy_snack', 'snack', 'drink_water', 'wp_hydration', 'water', 'eat_veggies'],
  healthy_eating: ['nutrition', 'healthy_eating', 'healthy_snack', 'eat_healthy_snack', 'snack', 'drink_water', 'wp_hydration', 'water', 'eat_veggies'],
  drink_water: ['drink_water', 'wp_hydration', 'water', 'nutrition'],
  reading: ['reading', 'reading_time', 'homework', 'homework_reading', 'wp_homework', 'learning_challenge'],
  homework: ['reading', 'reading_time', 'homework', 'homework_reading', 'wp_homework', 'learning_challenge']
};

const HABIT_DISPLAY_LABELS = {
  brush_teeth: 'Brush Teeth',
  dental: 'Brush Teeth',
  bedtime: 'Bedtime',
  bedtime_routine: 'Bedtime',
  chores: 'Chores',
  clean_room: 'Clean Room',
  clean_toys: 'Clean Toys',
  nutrition: 'Healthy Eating',
  healthy_eating: 'Healthy Eating',
  drink_water: 'Drink Water',
  reading: 'Reading',
  homework: 'Reading & Homework'
};

export function formatAssignedHabitLabel(assignedHabit) {
  const raw = String(assignedHabit || '').trim();
  if (!raw) return '';
  const key = raw.toLowerCase().replace(/\s+/g, '_');
  if (HABIT_DISPLAY_LABELS[key]) return HABIT_DISPLAY_LABELS[key];
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Evaluates whether a completed habit/task matches a custom pet's assignedHabit
 * and calculates the synergy coin bonus.
 */
export function evaluateCustomPetHabitSynergy(pet, taskId, taskTitle = '', aliases = [], baseCoins = 10) {
  if (!isCustomPet(pet) || !pet.assignedHabit) {
    return { matched: false, bonusCoins: 0, bonusPercent: 0, petName: '', habitLabel: '' };
  }

  const assignedKey = String(pet.assignedHabit).toLowerCase().trim().replace(/\s+/g, '_');
  const candidateIds = new Set(
    [taskId, ...(Array.isArray(aliases) ? aliases : [])]
      .filter(Boolean)
      .map((x) => String(x).toLowerCase().trim())
  );

  const matchGroup = ASSIGNED_HABIT_GROUPS[assignedKey] || [assignedKey];
  let matched = matchGroup.some((id) => candidateIds.has(id));

  if (!matched && taskTitle) {
    const titleNorm = String(taskTitle).toLowerCase();
    const labelNorm = formatAssignedHabitLabel(assignedKey).toLowerCase();
    if (labelNorm && titleNorm.includes(labelNorm)) {
      matched = true;
    }
  }

  if (!matched) {
    return { matched: false, bonusCoins: 0, bonusPercent: 0, petName: '', habitLabel: '' };
  }

  const pctMatch = String(pet.habitBonus || '').match(/(\d+)\s*%/);
  const bonusPercent = pctMatch ? Math.max(5, Math.min(100, Number(pctMatch[1]))) : 25;
  const bonusCoins = Math.max(1, Math.ceil((Number(baseCoins) || 10) * (bonusPercent / 100)));

  return {
    matched: true,
    bonusCoins,
    bonusPercent,
    petName: sanitizeCustomText(pet.name, 80) || 'Custom Companion',
    habitLabel: formatAssignedHabitLabel(assignedKey)
  };
}
