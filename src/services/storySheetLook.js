/**
 * The character-sheet look for a kid in the store (their built-in avatar's look and their active companion), shared by
 * the Profile, Story Time and the Parent Portal so all three talk about the same sheet.
 */
import { KID_AVATARS, store } from '../state/store.js';
import { findCustomPet } from '../state/customPets.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { sheetLook } from './characterSheetService.js';
import { lookForAvatarId } from '../../shared/storyEngine/avatarLook.js';
import { petSpeciesFromName } from '../../shared/storyEngine/engine.js';

/** The kid's active companion: a Parent Studio pet, else the pet catalogue (Rex when none is set). */
export function storyPetFor(hero) {
  const petId = String(hero?.activePetId || '1');
  return findCustomPet(store.getState?.().customPets, petId)
    || PETS_DATABASE.find((p) => String(p.id) === petId || p.key === petId) || PETS_DATABASE[0];
}

/** { heroId, heroLook, petId, petSpecies } for the kid's sheet. */
export function heroSheetLook(hero, pet = storyPetFor(hero)) {
  const avatar = KID_AVATARS.find((a) => a.url === hero?.avatar);
  return sheetLook({
    heroId: hero?.id,
    heroLook: avatar ? lookForAvatarId(avatar.id) : '',
    petId: pet?.id || 'rex',
    petSpecies: petSpeciesFromName(pet?.name || '')
  });
}

/** A short name for the companion in a sentence ("Rex"). */
export function storyPetName(hero) {
  const pet = storyPetFor(hero);
  return pet?.shortName || pet?.name || 'The companion';
}
