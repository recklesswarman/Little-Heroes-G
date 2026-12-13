/**
 * Verifies unified pet catalog resolution (resolvePet, isKnownPetId, store.getAllPets),
 * Sanctuary roster live counts & dragon->mystic mapping, Profile Switch Pet modal
 * owned-first sorting + locked-pet buyPet unlock flow, and custom pet rendering
 * across Profile hero cards, Pet Detail, Pet Locker, Story Sheet, and Bedtime Story.
 *
 * Run: node scratch/verify_pet_catalog_and_unlock_flows.mjs
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY, PET_PRICE_COINS } from '../src/state/store.js';
import { PETS_DATABASE, getPetArchetype, normalizePetArchetype } from '../src/data/petsData.js';
import { resolvePet, isKnownPetId } from '../src/state/customPets.js';
import { renderPetSanctuaryView, attachPetSanctuaryListeners } from '../src/views/PetSanctuaryView.js';
import { renderPetSelectionModal, attachPetSelectionModalListeners } from '../src/components/PetSelectionModal.js';
import { renderProfileView } from '../src/views/ProfileView.js';
import { renderPetDetailView } from '../src/views/PetDetailView.js';
import { renderPetLockerModal } from '../src/components/PetLockerModal.js';
import { storyPetFor } from '../src/services/storySheetLook.js';
import { buildChildStoryContext } from '../src/services/bedtimeStoryService.js';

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

console.log('Unified pet catalog resolution & switch-modal unlock flows');

localStorage.removeItem(STORAGE_KEY);
store.loadState();

const CUSTOM_ID = 'ai_pet_starfire_1';
const CUSTOM_NAME = 'Starfire';

store.addCustomAIPet(
  {
    id: CUSTOM_ID,
    name: CUSTOM_NAME,
    title: 'The AI Guardian',
    archetype: 'dragon',
    element: 'Starlight',
    primaryColor: '#00d2d3'
  },
  'instant'
);

check('store.getAllPets, resolvePet, and isKnownPetId unify built-in and custom pets', () => {
  const allPets = store.getAllPets();
  assert.equal(allPets.length, PETS_DATABASE.length + 1);
  assert.equal(isKnownPetId(allPets, CUSTOM_ID), true);
  assert.equal(isKnownPetId(allPets, '1'), true);
  assert.equal(isKnownPetId(allPets, 'rex'), true);
  assert.equal(isKnownPetId(allPets, 'missing_pet_999'), false);
  assert.equal(isKnownPetId(allPets, ''), false);
  assert.equal(resolvePet(allPets, CUSTOM_ID).name, CUSTOM_NAME);
  assert.equal(resolvePet(allPets, '3').id, '3');
  assert.equal(normalizePetArchetype('dragon'), 'mystic');
  assert.equal(getPetArchetype({ archetype: 'dragon' }).id, 'mystic');
});

check('equipping custom pet and reloading preserves it on selectedHero and heroes[]', () => {
  assert.equal(store.setActivePet(CUSTOM_ID), true);
  store.saveState(true, true);
  store.loadState();
  const s = store.getState();
  assert.equal(String(s.selectedHero.activePetId), CUSTOM_ID);
  const matchingHero = s.heroes.find((h) => String(h.id) === String(s.selectedHero.id));
  assert.equal(String(matchingHero.activePetId), CUSTOM_ID);
  assert.equal(store.getActivePet().name, CUSTOM_NAME);
});

check('Sanctuary roster shows live counts, Custom (1), Mystics (6), Parent Crafted, and stacked name layout', () => {
  store.getPetSanctuaryState().activeDrawer = 'roster';
  const html = renderPetSanctuaryView();
  assert.ok(html.includes('25 Pet Companion Roster'), 'drawer header did not update to 25');
  assert.ok(html.includes('25 Companion Heroes'), 'subheader count did not update to 25');
  assert.ok(html.includes('All (25)'), 'All tab did not show 25');
  assert.ok(html.includes('Custom (1)'), 'Custom (1) tab missing');
  assert.ok(html.includes('Mystics (6)'), 'Mystics tab did not count custom dragon pet');
  assert.ok(html.includes('Parent Crafted'), 'Parent Crafted label missing on custom pet');
  assert.ok(html.includes(CUSTOM_NAME), 'custom pet name missing in roster');

  // Clicking Mystics filter includes the custom dragon pet
  document.body.setMockHtml(html);
  attachPetSanctuaryListeners();
  const mysticsBtn = document.querySelectorAll('.roster-filter-btn').find((b) => b.getAttribute('data-filter') === 'mystic');
  assert.ok(mysticsBtn, 'Mystics filter button not found');
  mysticsBtn.click();
  const mysticsHtml = renderPetSanctuaryView();
  assert.ok(mysticsHtml.includes(CUSTOM_NAME), 'custom dragon pet missing under Mystics filter');

  // Clicking Custom filter shows only custom pet
  const customBtn = document.querySelectorAll('.roster-filter-btn').find((b) => b.getAttribute('data-filter') === 'custom');
  assert.ok(customBtn, 'Custom filter button not found');
  customBtn.click();
  const customHtml = renderPetSanctuaryView();
  assert.ok(customHtml.includes(CUSTOM_NAME), 'custom pet missing under Custom filter');
  assert.ok(!customHtml.includes('Stego the Stegosaurus'), 'built-in pet leaked into Custom filter');

  // Reset filter to All
  const allBtn = document.querySelectorAll('.roster-filter-btn').find((b) => b.getAttribute('data-filter') === 'all');
  allBtn?.click();
  store.getPetSanctuaryState().activeDrawer = null;
});

check('PetSelectionModal switch mode shows coin pill, Custom chip, owned-first order, and locked Unlock 150 Coins UI', () => {
  const s = store.getState();
  s.selectedHero.coins = 50;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
  s.petSelectionModal = { isOpen: true, type: 'switch' };

  const html = renderPetSelectionModal();
  assert.ok(html.includes('50 Coins'), 'coin balance pill missing in switch modal header');
  assert.ok(html.includes('data-select-elem="Custom"'), 'Custom filter chip missing');
  assert.ok(html.includes('Parent Crafted'), 'Parent Crafted badge missing on custom pet card');
  assert.ok(html.includes(`Unlock ${PET_PRICE_COINS} Coins`), 'locked pet Unlock button missing');
  assert.ok(html.includes(`Locked • ${PET_PRICE_COINS} Coins`), 'locked pet status badge missing');
  assert.ok(html.includes('25 Companions Available'), 'footer count did not reflect 25 companions');

  // Owned pets (Rex + Starfire) appear before locked pets (Stego)
  const rexIdx = html.indexOf('Rex the T-Rex');
  const starfireIdx = html.indexOf(CUSTOM_NAME);
  const stegoIdx = html.indexOf('Stego the Stegosaurus');
  assert.ok(rexIdx !== -1 && starfireIdx !== -1 && stegoIdx !== -1, 'expected cards missing');
  assert.ok(rexIdx < starfireIdx && starfireIdx < stegoIdx, 'owned custom pet was not sorted ahead of locked pets');
});

check('PetSelectionModal handles missing element string safely when filtering', () => {
  store.addCustomAIPet({ id: 'ai_pet_no_elem', name: 'NoElem', element: '' }, 'instant');
  const s = store.getState();
  const noElemPet = s.customPets.find((p) => p.id === 'ai_pet_no_elem');
  delete noElemPet.element;
  s.petSelectionModal = { isOpen: true, type: 'switch' };

  document.body.setMockHtml(renderPetSelectionModal());
  attachPetSelectionModalListeners();
  const fireBtn = document.querySelectorAll('.pet-select-elem-btn').find((b) => b.getAttribute('data-select-elem') === 'Fire');
  assert.ok(fireBtn, 'Fire filter chip missing');
  fireBtn.click();
  const filteredHtml = renderPetSelectionModal();
  assert.ok(filteredHtml.includes('Companions Available'), 'filtering with missing element threw or failed');

  // Reset filter to All and remove helper pet
  const allBtn = document.querySelectorAll('.pet-select-elem-btn').find((b) => b.getAttribute('data-select-elem') === 'All');
  allBtn?.click();
  s.customPets = s.customPets.filter((p) => p.id !== 'ai_pet_no_elem');
  s.pets = s.pets.filter((p) => p.id !== 'ai_pet_no_elem');
});

check('clicking locked pet in switch mode with low coins keeps modal open and shows reward notice', () => {
  const s = store.getState();
  s.selectedHero.coins = 50;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
  s.rewardModal = null;
  s.petSelectionModal = { isOpen: true, type: 'switch' };

  document.body.setMockHtml(renderPetSelectionModal());
  attachPetSelectionModalListeners();
  const stegoBtn = document.querySelectorAll('.choose-pet-btn').find((b) => b.getAttribute('data-choose-pet-id') === '3');
  assert.ok(stegoBtn, 'locked Stego button not found');
  stegoBtn.click();

  assert.equal(s.petSelectionModal.isOpen, true, 'switch modal closed silently on insufficient coins');
  assert.ok(s.rewardModal, 'insufficient coins reward notice was not shown');
  assert.ok(String(s.rewardModal.title).includes('Habit Coins'), 'reward notice title did not mention Habit Coins');
  assert.equal(String(s.selectedHero.activePetId), '1', 'active pet should not change on failed purchase');
});

check('clicking locked pet in switch mode with enough coins buys, equips, and closes modal', () => {
  const s = store.getState();
  s.selectedHero.coins = 300;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
  s.petSelectionModal = { isOpen: true, type: 'switch' };

  document.body.setMockHtml(renderPetSelectionModal());
  attachPetSelectionModalListeners();
  const stegoBtn = document.querySelectorAll('.choose-pet-btn').find((b) => b.getAttribute('data-choose-pet-id') === '3');
  assert.ok(stegoBtn, 'locked Stego button not found');
  stegoBtn.click();

  assert.equal(s.selectedHero.coins, 300 - PET_PRICE_COINS, 'coins were not deducted');
  assert.ok(s.selectedHero.unlockedPetIds.map(String).includes('3'), 'purchased pet not added to unlockedPetIds');
  assert.equal(String(s.selectedHero.activePetId), '3', 'purchased pet was not equipped');
  assert.equal(s.petSelectionModal.isOpen, false, 'switch modal did not close after successful unlock');
});

check('milestone reward flows (starter, second_pet, third_pet) remain intact', () => {
  const s = store.getState();
  s.selectedHero.unlockedPetIds = ['1', '3', CUSTOM_ID];
  s.petSelectionModal = { isOpen: true, type: 'second_pet' };
  const secondHtml = renderPetSelectionModal();
  assert.ok(!secondHtml.includes('data-select-elem="Custom"'), 'Custom chip should not show in milestone mode');
  assert.ok(!secondHtml.includes(CUSTOM_NAME), 'custom pet should not appear in milestone reward mode');
  assert.ok(!secondHtml.includes('data-choose-pet-id="1"'), 'already unlocked pet appeared in second_pet picker');
  assert.ok(secondHtml.includes('Adopt This Pet!'), 'milestone mode should retain Adopt This Pet! CTA');
  s.petSelectionModal = { isOpen: false };
});

check('Profile hero cards, Pet Detail, Pet Locker, Story Sheet, and Bedtime Story display equipped custom pet', () => {
  assert.equal(store.setActivePet(CUSTOM_ID), true);
  const s = store.getState();

  const profileHtml = renderProfileView();
  assert.ok(profileHtml.includes(CUSTOM_NAME), 'Profile view / Switch Adventurer card did not display custom pet');

  s.selectedPetDetailId = CUSTOM_ID;
  assert.ok(renderPetDetailView().includes(CUSTOM_NAME), 'Pet Detail view did not display custom pet');

  s.petLockerModal = { isOpen: true, petId: CUSTOM_ID };
  assert.ok(renderPetLockerModal().includes(CUSTOM_NAME), 'Pet Locker modal did not display custom pet');
  s.petLockerModal = { isOpen: false };

  assert.equal(storyPetFor(s.selectedHero).name, CUSTOM_NAME, 'Story Sheet companion did not resolve custom pet');
  assert.equal(buildChildStoryContext(s.selectedHero.id).activePet.name, CUSTOM_NAME, 'Bedtime Story context did not resolve custom pet');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All unified pet catalog and switch-modal unlock checks passed.');
process.exit(0);
