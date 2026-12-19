// Pet Companion 3D Metadata & WebGL Feature Detection Service
// Manages 3D companion profile metadata and WebGL support detection for all 5 companion pets.

import { isWebGLSupported } from '../utils/webglSupport.js';
import { resolveCustomPet, buildCustomPet3DProfile } from '../state/petProfileResolver.js';

export { isWebGLSupported };

export const PETS_3D_CATALOG = {
  rex: {
    id: 'rex',
    name: 'Rex the Dino',
    species: 'Tyrannosaurus Spark',
    baseColor: '#2ecc71',
    bellyColor: '#f1c40f',
    eyeColor: '#16a085',
    accentColor: '#e67e22',
    stages: {
      1: {
        title: 'Baby Dino Hatchling',
        scale: 1.0,
        headSize: 1.2,
        horns: 0,
        tailLength: 1.0,
        specialFeature: 'Cute eggshell cap & tiny green claws',
        lore: 'A curious little dino who loves splashing in puddles and crunching healthy snacks!'
      },
      2: {
        title: 'Armored Guardian Raptor',
        scale: 1.25,
        headSize: 1.1,
        horns: 2,
        tailLength: 1.3,
        specialFeature: 'Emerald armor plates & dual horn ridges',
        lore: 'A brave protector powered by brushing streaks and completed chore quests!'
      },
      3: {
        title: 'Apex Titan T-Rex',
        scale: 1.5,
        headSize: 1.3,
        horns: 4,
        tailLength: 1.6,
        specialFeature: 'Golden lightning crest & fiery back spikes',
        lore: 'The legendary champion of Little Heroes League, feared by Sugar Bugs across the galaxy!'
      }
    }
  },
  aqua: {
    id: 'aqua',
    name: 'Aqua Drake',
    species: 'Tide Dragon',
    baseColor: '#00d2d3',
    bellyColor: '#54a0ff',
    eyeColor: '#0abde3',
    accentColor: '#10ac84',
    stages: {
      1: {
        title: 'Bubble Tadpole Drake',
        scale: 0.95,
        headSize: 1.15,
        horns: 0,
        tailLength: 1.1,
        specialFeature: 'Translucent finlet ears & water bubbles',
        lore: 'Swims gracefully in the Bubble Bath Lagoon and purrs when scrubbed with warm water.'
      },
      2: {
        title: 'Tide Crest Dragon',
        scale: 1.2,
        headSize: 1.05,
        horns: 2,
        tailLength: 1.4,
        specialFeature: 'Iridescent pearl scales & dorsal water wings',
        lore: 'Master of water currents who blasts high-pressure toothpaste foam cannons!'
      },
      3: {
        title: 'Leviathan Ocean King',
        scale: 1.55,
        headSize: 1.25,
        horns: 4,
        tailLength: 1.7,
        specialFeature: 'Crown of coral crystals & glowing aqua tentacles',
        lore: 'Ancient guardian of the Starlight Coral Grotto with shimmering tide energy.'
      }
    }
  },
  bella: {
    id: 'bella',
    name: 'Bella Bunny',
    species: 'Mystic Leporid',
    baseColor: '#e056fd',
    bellyColor: '#f8a5c2',
    eyeColor: '#686de0',
    accentColor: '#ffbe76',
    stages: {
      1: {
        title: 'Cotton Fluff Bunny',
        scale: 0.9,
        headSize: 1.3,
        horns: 0,
        tailLength: 0.6,
        specialFeature: 'Long floppy ears & twitched pink nose',
        lore: 'Loves tidy bedrooms, organized toy bins, and bouncing on mini trampolines!'
      },
      2: {
        title: 'Mystic Swift Hare',
        scale: 1.15,
        headSize: 1.1,
        horns: 0,
        tailLength: 0.8,
        specialFeature: 'Star dust whiskers & speed ribbons',
        lore: 'Can hop over entire chore piles in a single bound with energetic giggles!'
      },
      3: {
        title: 'Celestial Lunar Guardian',
        scale: 1.45,
        headSize: 1.2,
        horns: 2,
        tailLength: 1.0,
        specialFeature: 'Golden crescent crown & floating starlight rings',
        lore: 'Emits a soothing nightlight glow that guides heroes to peaceful bedtime slumber.'
      }
    }
  },
  barnaby: {
    id: 'barnaby',
    name: 'Barnaby Bear',
    species: 'Ursus Sapiens',
    baseColor: '#e17055',
    bellyColor: '#ffeaa7',
    eyeColor: '#d63031',
    accentColor: '#fdcb6e',
    stages: {
      1: {
        title: 'Honey Cub',
        scale: 1.05,
        headSize: 1.2,
        horns: 0,
        tailLength: 0.5,
        specialFeature: 'Round fuzzy ears & cute honey paw prints',
        lore: 'Gives the warmest bedtime hugs and loves taking deep afternoon power naps.'
      },
      2: {
        title: 'Forest Ursine Scout',
        scale: 1.3,
        headSize: 1.15,
        horns: 0,
        tailLength: 0.7,
        specialFeature: 'Carved pine bracers & strong hiking stride',
        lore: 'Cleans up heavy toy boxes with ease and forages for shiny expedition artifacts!'
      },
      3: {
        title: 'Mountain Ancient King',
        scale: 1.6,
        headSize: 1.3,
        horns: 2,
        tailLength: 0.9,
        specialFeature: 'Titan stone pauldron & golden honeycomb shield',
        lore: 'An unbreakable fortress of hero discipline who stands strong against all cavity monsters.'
      }
    }
  },
  pip: {
    id: 'pip',
    name: 'Pip Phoenix',
    species: 'Pyre Avis',
    baseColor: '#ff7675',
    bellyColor: '#ffeaa7',
    eyeColor: '#e17055',
    accentColor: '#fdcb6e',
    stages: {
      1: {
        title: 'Ember Hatchling',
        scale: 0.85,
        headSize: 1.35,
        horns: 0,
        tailLength: 0.9,
        specialFeature: 'Glowing down feathers & chirpy beak',
        lore: 'Sparks bright morning wake-up energy and cheers children on during tooth brushing!'
      },
      2: {
        title: 'Solar Flare Bird',
        scale: 1.15,
        headSize: 1.15,
        horns: 0,
        tailLength: 1.3,
        specialFeature: 'Flaming wingtips & golden crest plume',
        lore: 'Dances with blazing rhythm in the Movement Arena and sets dance party high scores!'
      },
      3: {
        title: 'Sol Apex Phoenix',
        scale: 1.5,
        headSize: 1.25,
        horns: 2,
        tailLength: 1.8,
        specialFeature: 'Blinding sun aura & iridescent tail ribbons',
        lore: 'Rises from routine consistency to bestow golden streak multipliers upon heroic kids.'
      }
    }
  }
};

export function getPet3DProfile(petOrId, customPets = null) {
  const customPet = resolveCustomPet(petOrId, customPets);
  if (customPet) {
    return buildCustomPet3DProfile(customPet);
  }
  const rawId = (petOrId && typeof petOrId === 'object') ? (petOrId.id ?? petOrId.key ?? 'rex') : petOrId;
  const normId = String(rawId || 'rex').toLowerCase();
  if (normId.includes('aqua') || normId.includes('drake')) return PETS_3D_CATALOG.aqua;
  if (normId.includes('bella') || normId.includes('bunny')) return PETS_3D_CATALOG.bella;
  if (normId.includes('barnaby') || normId.includes('bear')) return PETS_3D_CATALOG.barnaby;
  if (normId.includes('pip') || normId.includes('phoenix')) return PETS_3D_CATALOG.pip;
  return PETS_3D_CATALOG.rex;
}
