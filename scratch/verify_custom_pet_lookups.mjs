/**
 * A Parent Studio pet (id like `ai_pet_...`) must show as itself everywhere,
 * never as Rex. getPetById only knows the built-in catalog and answers Rex
 * (PETS_DATABASE[0]) for an unknown id, so every pet lookup that can see a
 * custom id goes through resolvePet / findCustomPet instead.
 *
 * Run: node scratch/verify_custom_pet_lookups.mjs
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { PETS_DATABASE } from '../src/data/petsData.js';
import { resolvePet } from '../src/state/customPets.js';
import { storyPetFor } from '../src/services/storySheetLook.js';
import { buildChildStoryContext } from '../src/services/bedtimeStoryService.js';
import { renderPetDetailView } from '../src/views/PetDetailView.js';
import { renderPetLockerModal } from '../src/components/PetLockerModal.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderPetSelectionModal } from '../src/components/PetSelectionModal.js';

const PET_ID = 'ai_pet_lookup_1';
const PET_NAME = 'Comet Whisker';
const REX_NAME = PETS_DATABASE[0].name;

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ❌ ${name}\n     ${e.message}`);
  }
}

console.log('Parent Studio pets show as themselves, not Rex');

localStorage.removeItem(STORAGE_KEY);
store.loadState();
const BUILT_IN_COUNT = PETS_DATABASE.length;
store.addCustomAIPet({ id: PET_ID, name: PET_NAME, primaryColor: '#ff9933' }, 'instant');
// Make sure no copy leaked into the shared catalog would hide a lost lookup.
for (let i = PETS_DATABASE.length - 1; i >= BUILT_IN_COUNT; i--) PETS_DATABASE.splice(i, 1);

const heroId = store.getState().selectedHero.id;
const setActive = () => {
  const s = store.getState();
  s.selectedHero.activePetId = PET_ID;
  const h = s.heroes.find((x) => String(x.id) === String(heroId));
  if (h) h.activePetId = PET_ID;
};
setActive();

check('resolvePet finds the custom pet and still finds built-ins', () => {
  assert.equal(resolvePet(store.getState().customPets, PET_ID).name, PET_NAME);
  assert.equal(resolvePet(store.getState().customPets, PETS_DATABASE[2].id).id, PETS_DATABASE[2].id);
  assert.equal(resolvePet([], 'nope_unknown_id').id, PETS_DATABASE[0].id);
});

check('the active custom pet survives a reload instead of turning into Rex', () => {
  store.saveState(true, true);
  store.loadState();
  const s = store.getState();
  assert.equal(String(s.selectedHero.activePetId), PET_ID, 'selected hero active pet was reset');
  const h = s.heroes.find((x) => String(x.id) === String(heroId));
  assert.equal(String(h.activePetId), PET_ID, 'hero active pet was reset');
  assert.equal(store.getActivePet().name, PET_NAME);
});

check('pet detail view shows the custom pet', () => {
  store.getState().selectedPetDetailId = PET_ID;
  const html = renderPetDetailView();
  assert.ok(html.includes(PET_NAME), 'detail view does not name the custom pet');
});

check('pet locker shows the custom pet', () => {
  store.getState().petLockerModal = { isOpen: true, petId: PET_ID };
  const html = renderPetLockerModal();
  assert.ok(html.includes(PET_NAME), 'locker does not name the custom pet');
  store.getState().petLockerModal = { isOpen: false };
});

check('story sheet companion is the custom pet', () => {
  setActive();
  assert.equal(storyPetFor(store.getState().selectedHero).name, PET_NAME);
  assert.equal(storyPetFor({ activePetId: '' }).name, REX_NAME, 'no pet set should still mean Rex');
});

check('bedtime story companion is the custom pet', () => {
  setActive();
  assert.equal(buildChildStoryContext(heroId).activePet.name, PET_NAME);
});

check('daily story context in the store uses the custom pet', () => {
  setActive();
  assert.equal(store.buildChildStoryContext(heroId).activePet.name, PET_NAME);
});

const EGG_PET_ID = 'ai_pet_lookup_egg';
const EGG_PET_NAME = 'Puddle Glimmer';
const OTHER_KID_PET_NAME = 'Not For This Kid';

check('sanctuary roster lists the kid\'s custom pets', () => {
  store.addCustomAIPet({ id: EGG_PET_ID, name: EGG_PET_NAME }, 'egg');
  store.addCustomAIPet({ id: 'ai_pet_lookup_other', name: OTHER_KID_PET_NAME, targetChildProfile: 'some_other_kid' }, 'egg');
  store.getPetSanctuaryState().activeDrawer = 'roster';
  const html = renderPetSanctuaryView();
  assert.ok(html.includes(PET_NAME), 'owned custom pet missing from roster');
  assert.ok(html.includes(EGG_PET_NAME), 'custom pet waiting in an egg missing from roster');
  assert.ok(!html.includes(OTHER_KID_PET_NAME), 'another kid\'s custom pet shown in this roster');
  assert.ok(html.includes(`All (${PETS_DATABASE.length + 2})`), 'All tab count does not include custom pets');
  assert.ok(html.includes('Studio (2)'), 'no Studio filter tab');
  assert.ok(html.includes('In a magic egg'), 'unhatched custom pet should not offer a coin unlock');
  assert.ok(!new RegExp(`unlock-sanctuary-pet-btn[^>]*data-pet-id="${EGG_PET_ID}"`).test(html), 'coin unlock button offered for a custom pet');
  store.getPetSanctuaryState().activeDrawer = null;
});

check('custom pets cannot be bought with coins', () => {
  const s = store.getState();
  s.selectedHero.coins = 9999;
  assert.equal(store.buyPet(EGG_PET_ID), false);
  assert.ok(!(s.selectedHero.unlockedPetIds || []).map(String).includes(EGG_PET_ID), 'custom pet was sold');
});

check('companion switch picker lists owned custom pets only', () => {
  store.getState().petSelectionModal = { isOpen: true, type: 'switch' };
  const html = renderPetSelectionModal();
  assert.ok(html.includes(PET_NAME), 'owned custom pet missing from the switch picker');
  assert.ok(!html.includes(EGG_PET_NAME), 'unhatched custom pet offered in the switch picker');
  store.getState().petSelectionModal = { isOpen: true, type: 'starter' };
  assert.ok(!renderPetSelectionModal().includes(PET_NAME), 'custom pet offered as a free starter');
  store.getState().petSelectionModal = { isOpen: false };
});

if (failures > 0) {
  console.error(`\n❌ ${failures} custom pet lookup check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ Custom pets resolve as themselves everywhere they are looked up.');
process.exit(0);
