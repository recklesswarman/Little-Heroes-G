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
import { preloadDeferredCatalogs, DEFERRED_CATALOG_KEYS, getCatalog } from '../src/state/storeCatalogs.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';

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
  s.feedbackNotice = null;
  s.petSelectionModal = { isOpen: true, type: 'switch' };

  document.body.setMockHtml(renderPetSelectionModal());
  attachPetSelectionModalListeners();
  const stegoBtn = document.querySelectorAll('.choose-pet-btn').find((b) => b.getAttribute('data-choose-pet-id') === '3');
  assert.ok(stegoBtn, 'locked Stego button not found');
  stegoBtn.click();

  assert.equal(s.petSelectionModal.isOpen, true, 'switch modal closed silently on insufficient coins');
  assert.equal(s.rewardModal, null, 'insufficient coins should not open celebration rewardModal');
  assert.ok(s.feedbackNotice, 'insufficient coins feedback notice was not shown');
  assert.ok(String(s.feedbackNotice.title).includes('Habit Coins'), 'feedback notice title did not mention Habit Coins');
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

check('buying a locked pet twice charges once; owned, unknown, and Studio pets are never charged', () => {
  const s = store.getState();
  s.selectedHero.coins = 400;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
  assert.equal(store.buyPet('4'), true);
  assert.equal(s.selectedHero.coins, 400 - PET_PRICE_COINS);
  assert.equal(store.buyPet('4'), true, 'second tap equips the now-owned pet');
  assert.equal(s.selectedHero.coins, 400 - PET_PRICE_COINS, 'second tap charged again');
  assert.equal(s.selectedHero.unlockedPetIds.filter((id) => String(id) === '4').length, 1, 'pet id added twice');

  const before = s.selectedHero.coins;
  assert.equal(store.buyPet('missing_pet_999'), false, 'unknown pet id was sold');
  assert.equal(store.buyPet('REX'), false, 'a key/case variant id was sold as a new pet');
  assert.equal(store.buyPet(CUSTOM_ID), true, 'owned Studio pet should just equip');
  // A Studio pet that only an old save kept inside state.pets is still a gift, never sold.
  const legacyOnly = { id: 'ai_pet_legacy_only', name: 'Legacy Pup', isCustom: true, archetype: 'beast' };
  s.pets = [...s.pets, legacyOnly];
  assert.equal(store.buyPet('ai_pet_legacy_only'), false, 'Studio pet found only in state.pets was sold');
  s.pets = s.pets.filter((pet) => pet.id !== 'ai_pet_legacy_only');
  assert.equal(s.selectedHero.coins, before, 'coins changed on a refused purchase');
});

check('a locked pet cannot be equipped for free from the switch modal or setActivePet', () => {
  const s = store.getState();
  s.selectedHero.coins = 0;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1'];
  assert.equal(store.setActivePet('6'), false);
  assert.equal(String(s.selectedHero.activePetId), '1');
  s.petSelectionModal = { isOpen: true, type: 'switch' };
  document.body.setMockHtml(renderPetSelectionModal());
  attachPetSelectionModalListeners();
  const btn = document.querySelectorAll('.choose-pet-btn').find((b) => b.getAttribute('data-choose-pet-id') === '6');
  assert.ok(btn, 'locked pet button missing');
  btn.click();
  assert.equal(String(s.selectedHero.activePetId), '1', 'locked pet was equipped without paying');
  assert.ok(!s.selectedHero.unlockedPetIds.map(String).includes('6'), 'locked pet was unlocked for free');
  s.petSelectionModal = { isOpen: false };
  s.rewardModal = null;
});

check('resolution never crashes on a missing pet or odd synced pet data', () => {
  assert.equal(resolvePet(undefined, 'missing_pet_999').id, PETS_DATABASE[0].id);
  assert.equal(resolvePet([], undefined).id, PETS_DATABASE[0].id);
  assert.equal(resolvePet([null, { id: 'x', key: 42 }], '42').id, 'x', 'numeric key crashed or did not match');
  const s = store.getState();
  const prevActive = s.selectedHero.activePetId;
  s.selectedHero.activePetId = 'pet_that_was_deleted';
  assert.equal(store.getActivePet().id, PETS_DATABASE[0].id, 'missing active pet should fall back to Rex');
  s.petLockerModal = { isOpen: true, petId: 'pet_that_was_deleted' };
  assert.ok(renderPetLockerModal().includes('Pet Dressing Room'), 'Pet Locker crashed on a missing pet');
  s.petLockerModal = { isOpen: false };
  s.selectedPetDetailId = 'pet_that_was_deleted';
  assert.ok(typeof renderPetDetailView() === 'string');
  s.selectedHero.activePetId = prevActive;
});

check('Studio pet fields are escaped and image URLs checked in the switch modal and Pet Locker', () => {
  const s = store.getState();
  const evilId = 'ai_pet_evil" data-xss-canary="id';
  const evil = {
    id: evilId,
    name: '<img src=x data-xss-canary="name">',
    key: '"><svg data-xss-canary="key">',
    avatar: 'https://example.invalid/p.png" data-xss-canary="avatar',
    title: '<b data-xss-canary="title">t</b>',
    backstory: '<i data-xss-canary="story">s</i>',
    habitBonus: '<u data-xss-canary="bonus">b</u>',
    element: '<s data-xss-canary="elem">e</s>',
    isCustom: true,
    archetype: 'beast',
    targetChildProfile: 'all'
  };
  s.customPets = [...s.customPets, evil];
  s.pets = [...s.pets, evil];
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID, evilId];
  s.selectedHero.activePetId = '1';
  s.petSelectionModal = { isOpen: true, type: 'switch' };
  const modalHtml = renderPetSelectionModal();
  s.petLockerModal = { isOpen: true, petId: evilId };
  s.equippedPetGearSlots = { ...(s.equippedPetGearSlots || {}), [evilId]: { hat: '<b data-xss-canary="hat">Hat</b>', cape: null, aura: null } };
  const lockerHtml = renderPetLockerModal();
  for (const [label, html] of [['switch modal', modalHtml], ['Pet Locker', lockerHtml]]) {
    const leak = html.match(/<[^>]*\sdata-xss-canary="[^>]*>/);
    assert.ok(!leak, `${label} let a synced Studio pet field break out of its text or attribute: ${leak?.[0]}`);
    assert.ok(!html.includes('example.invalid/p.png'), `${label} rendered an unsafe avatar URL`);
  }
  assert.ok(modalHtml.includes(`data-choose-pet-id="${escapeHtml(evilId)}"`), 'switch modal pet id is escaped');
  assert.ok(lockerHtml.includes(`data-switch-pet="${escapeHtml(evilId)}"`), 'Pet Locker switcher id is escaped');
  assert.ok(modalHtml.includes('assets/pets/rex.webp'), 'unsafe Studio key/avatar falls back to the Rex image');
  s.petSelectionModal = { isOpen: false };
  s.petLockerModal = { isOpen: false };
  s.customPets = s.customPets.filter((pet) => pet.id !== evilId);
  s.pets = s.pets.filter((pet) => pet.id !== evilId);
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
});

// Pet resolution must not wait on the deferred (lazy) catalogs from main's two-stage
// boot: the same answers before and after preloadDeferredCatalogs() finishes.
{
  const snapshot = () => {
    const all = store.getAllPets();
    return JSON.stringify([
      all.length,
      resolvePet(all, CUSTOM_ID)?.name,
      resolvePet(all, 'missing_pet_999')?.id,
      store.getActivePet()?.id,
      storyPetFor(store.getState().selectedHero)?.id
    ]);
  };
  const before = snapshot();
  await preloadDeferredCatalogs();
  check('pet resolution is the same before and after the deferred catalogs load', () => {
    assert.ok(DEFERRED_CATALOG_KEYS.every((key) => getCatalog(key)), 'deferred catalogs did not finish loading');
    assert.equal(snapshot(), before);
  });
}

// Ledger mode: store.buyPet runs in a shadow and the bridge sends the purchase.
{
  const calls = [];
  // Profile saves go to Firestore: capture them here so this test never writes anywhere.
  const profileWrites = [];
  const realUpdateProfile = ledgerClient.updateHeroProfileFields;
  ledgerClient.updateHeroProfileFields = async (code, heroId, fields) => { profileWrites.push({ heroId, fields }); };
  walletService._resetForTest();
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('TESTFAM');
  ledgerClient.setCallableForTest(async (payload) => { calls.push(payload); return { ok: true }; });
  const s = store.getState();
  const heroId = String(s.selectedHero.id);
  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: { [heroId]: { version: 1, balances: { HABIT_TOKENS: 500, GOLD_POINTS: 0, HERO_XP: 0 } } },
    heroes: [{ id: heroId, name: s.selectedHero.name, activePetId: '1' }],
    approvals: [],
    inventory: [],
    fromCache: false
  });
  s.selectedHero.coins = 500;
  s.selectedHero.activePetId = '1';
  s.selectedHero.unlockedPetIds = ['1', CUSTOM_ID];
  const settle = async () => { try { await store.__lastLedgerOp; } catch { /* reverted */ } };
  const purchases = () => calls.filter((c) => c.action === 'purchase' && c.args?.kind === 'pet');

  store.buyPet('8');
  await settle();
  const firstCount = purchases().length;
  store.buyPet('8');
  await settle();
  store.buyPet(CUSTOM_ID);
  await settle();
  store.buyPet('missing_pet_999');
  await settle();
  check('ledger mode: one purchase per locked pet; owned/unknown pets send no purchase', () => {
    assert.equal(firstCount, 1, 'locked pet purchase was not sent to the ledger');
    assert.equal(purchases().length, 1, 'an owned, repeated, or unknown pet sent another purchase');
    assert.equal(purchases()[0].args.itemId, '8');
    assert.ok(profileWrites.some((w) => String(w.fields?.activePetId) === CUSTOM_ID), 'equipping an owned pet was not saved');
  });
  ledgerClient.updateHeroProfileFields = realUpdateProfile;
  ledgerClient.setCallableForTest(null);
  walletService._resetForTest();
  ledgerClient._resetForTest();
}

if (failures > 0) {
  console.error(`\n❌ ${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All unified pet catalog and switch-modal unlock checks passed.');
process.exit(0);
