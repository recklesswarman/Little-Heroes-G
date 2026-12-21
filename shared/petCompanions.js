import { PETS_DATABASE } from '../src/data/petsData.js';
import {
  PET_PERSONA_CATALOG as SHARED_PET_PERSONA_CATALOG,
  LEGACY_PET_PERSONAS,
  PET_PERSONAS,
  PET_VOICE_MAP,
  resolvePetPersona
} from './petPersonas.js';

// ── Canonical 24-Pet Companion Persona & Voice Registry ──────────────────────
// Single source of truth derived from shared/petPersonas.js + src/data/petsData.js,
// and synced to Python AGY (little-heroes-agy-service/data/pet_companions.json).
// Kept outside src/data/petsData.js so server-side AI system prompts stay out of
// the client main entry bundle.

const PET_BY_ID = new Map(PETS_DATABASE.map((pet) => [pet.id, pet]));

const LEGACY_METADATA = {
  bella: { title: 'The Kindness Bunny', archetype: 'guardian', emoji: '🐰', assignedHabit: 'Kindness & Reading', aliases: [] },
  pip: { title: 'The Sparkle Chick', archetype: 'mystic', emoji: '🐤', assignedHabit: 'Curiosity & Creativity', aliases: [] },
  aqua: { title: 'The Bubble Drake', archetype: 'aquatic', emoji: '🐉', assignedHabit: 'Hydration & Hygiene', aliases: ['aqua_drake'] }
};

export const LEGACY_PET_COMPANIONS = Object.fromEntries(
  ['bella', 'pip', 'aqua'].map((key) => {
    const persona = LEGACY_PET_PERSONAS[key];
    const meta = LEGACY_METADATA[key];
    return [
      key,
      {
        id: persona.id,
        key: persona.key,
        aliases: [...meta.aliases],
        name: persona.name,
        shortName: persona.shortName,
        title: meta.title,
        archetype: meta.archetype,
        emoji: meta.emoji,
        assignedHabit: meta.assignedHabit,
        voice: persona.voice,
        role: persona.role,
        greeting: persona.greeting,
        prompt: persona.prompt
      }
    ];
  })
);

export const CANONICAL_PET_COMPANIONS = SHARED_PET_PERSONA_CATALOG.map((persona) => {
  const pet = PET_BY_ID.get(persona.id) || {};
  return {
    id: persona.id,
    key: persona.key,
    aliases: persona.id === '22' ? ['shadow'] : [],
    name: persona.name,
    shortName: persona.shortName,
    title: pet.title || '',
    archetype: pet.archetype || '',
    emoji: pet.emoji || '🐾',
    assignedHabit: pet.assignedHabit || persona.favoriteHabit || '',
    voice: persona.voice,
    role: persona.role,
    greeting: persona.greeting,
    prompt: persona.prompt
  };
});

export const PET_PERSONA_CATALOG = { ...PET_PERSONAS };
export const PET_VOICE_CATALOG = { ...PET_VOICE_MAP };

export function resolvePetCompanion(petId) {
  return resolvePetPersona(petId);
}
