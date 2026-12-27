// A pet's kind, and the voice a pet made in the Parent Studio gets from it. Loads at startup, so it
// stays apart from the voice tables in petVoices.js. Imports nothing: the Android build reads it too.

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
