import { getPetsDatabase, getPetByIdSafe } from './petFallbacks.js';

// Pets a parent makes in the Parent Studio (Store.addCustomAIPet) are kept in
// their own state.customPets slice. state.pets is always rebuilt from the
// built-in PETS_DATABASE plus that slice, so the static catalog never has to be
// saved and custom pets are never dropped when the catalog is restored.

function getBuiltInPetIds() {
  return new Set(getPetsDatabase().map((p) => String(p.id)));
}

export function isCustomPet(pet) {
  return Boolean(
    pet &&
    typeof pet === 'object' &&
    pet.isCustom === true &&
    pet.id !== undefined &&
    pet.id !== null &&
    !getBuiltInPetIds().has(String(pet.id))
  );
}

/**
 * Union of the custom pets found in any of the given lists (each may be a
 * customPets slice or a full pets list), keyed by id. A later list's copy of a
 * pet replaces an earlier one's, but keeps the earlier position.
 */
export function mergeCustomPets(...lists) {
  const byId = new Map();
  lists.forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((pet) => {
      if (isCustomPet(pet)) byId.set(String(pet.id), pet);
    });
  });
  return [...byId.values()];
}

/** The full pet list: every built-in pet, then the custom ones. */
export function buildPetList(customPets) {
  return [...getPetsDatabase(), ...mergeCustomPets(customPets)];
}

export function findCustomPet(customPets, id) {
  if (id === undefined || id === null || !Array.isArray(customPets)) return null;
  const idStr = String(id);
  return customPets.find((p) => isCustomPet(p) && String(p.id) === idStr) || null;
}

/**
 * Returns true if id matches a custom pet in petList (which may be state.pets
 * or state.customPets) or a built-in pet in PETS_DATABASE (by id or key).
 */
export function isKnownPetId(petList, id) {
  if (id === undefined || id === null || id === '') return false;
  if (findCustomPet(petList, id)) return true;
  const builtInPets = getPetsDatabase();
  const idStr = String(id).trim();
  const lower = idStr.toLowerCase();
  return builtInPets.some(
    (p) => String(p.id) === idStr || String(p.id).toLowerCase() === lower || (p.key && p.key.toLowerCase() === lower)
  );
}

/**
 * Any pet by id: a Parent Studio pet in petList first (accepting either
 * state.pets or state.customPets), then the built-in catalog.
 * getPetById only knows the catalog and answers Rex for an unknown id, so
 * use this wherever the id may belong to a custom pet.
 */
export function resolvePet(petList, id) {
  if (id !== undefined && id !== null && id !== '') {
    const customMatch = findCustomPet(petList, id);
    if (customMatch) return customMatch;
    if (Array.isArray(petList)) {
      const idStr = String(id).trim();
      const lower = idStr.toLowerCase();
      const listMatch = petList.find(
        (p) =>
          p &&
          (String(p.id) === idStr ||
            String(p.id).toLowerCase() === lower ||
            // A synced custom pet's key may not be a string.
            (p.key !== undefined && p.key !== null && String(p.key).toLowerCase() === lower))
      );
      if (listMatch) return listMatch;
    }
  }
  return getPetByIdSafe(id);
}

/**
 * The custom pets a kid should see: ones they already own, plus ones a parent
 * made for them or for every kid (still waiting in a magic egg).
 */
export function customPetsForHero(customPets, hero) {
  const owned = new Set((hero?.unlockedPetIds || []).map(String));
  const heroId = hero?.id === undefined || hero?.id === null ? null : String(hero.id);
  return mergeCustomPets(customPets).filter((pet) => {
    if (owned.has(String(pet.id))) return true;
    const target = pet.targetChildProfile;
    return !target || target === 'all' || (heroId !== null && String(target) === heroId);
  });
}
