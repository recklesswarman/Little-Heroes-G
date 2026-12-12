// Regression test: pets a parent makes in the Parent Studio (addCustomAIPet,
// isCustom: true, ids like ai_pet_...) must survive a reload, the catalog
// reconcile step, a cross-tab broadcast and a cloud sync round trip.
// loadState()/reconcileCatalogsAndHeroFields() used to reset state.pets to the
// static PETS_DATABASE and hydrateFromCloud() replaced it with whatever list the
// payload carried, so custom pets vanished on every reload.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { PETS_DATABASE } from '../src/data/petsData.js';
import { buildCloudStateSnapshot } from '../src/services/firestoreSyncService.js';

const BUILT_IN_COUNT = PETS_DATABASE.length;
const PET_ID = 'ai_pet_verify_1';
const clone = (v) => JSON.parse(JSON.stringify(v));
const hasPet = (state, id = PET_ID) => (state.pets || []).some((p) => String(p.id) === id);
const builtInsIntact = (state) => PETS_DATABASE.every((bp) => state.pets.some((p) => String(p.id) === String(bp.id)));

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

function freshDevice() {
  localStorage.removeItem(STORAGE_KEY);
  store.loadState();
}

console.log('Custom Parent Studio pets persist across reload, reconcile and sync');

freshDevice();
const created = store.addCustomAIPet({ id: PET_ID, name: 'Nova Sprite', primaryColor: '#3366ff' }, 'instant');
const savedState = clone(store.getState());

check('addCustomAIPet adds the pet without touching the built-in catalog', () => {
  assert.equal(created.id, PET_ID);
  assert.ok(hasPet(store.getState()), 'pet missing from state.pets');
  assert.equal(PETS_DATABASE.length, BUILT_IN_COUNT, 'PETS_DATABASE was mutated');
  assert.ok(!PETS_DATABASE.some((p) => p.id === PET_ID), 'custom pet leaked into PETS_DATABASE');
});

// A real reload starts from a clean module, so undo any leak into the shared
// catalog before the reload checks (otherwise it would mask a lost pet).
for (let i = PETS_DATABASE.length - 1; i >= BUILT_IN_COUNT; i--) PETS_DATABASE.splice(i, 1);

check('saveState -> fresh loadState keeps the custom pet', () => {
  store.saveState(true, true);
  store.loadState();
  const s = store.getState();
  assert.ok(hasPet(s), 'custom pet lost on reload');
  assert.equal(s.pets.length, BUILT_IN_COUNT + 1);
  assert.ok(builtInsIntact(s), 'a built-in pet is missing');
});

check('reload still works when the saved payload omits the static pets list', () => {
  const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
  delete raw.pets;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
  store.loadState();
  assert.ok(hasPet(store.getState()), 'custom pet lost when pets was not persisted');
});

check('old saves that only kept custom pets inside pets are migrated', () => {
  const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
  delete raw.customPets;
  raw.pets = [...PETS_DATABASE, savedState.pets.find((p) => p.id === PET_ID)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
  store.loadState();
  assert.ok(hasPet(store.getState()), 'legacy custom pet lost');
  assert.ok(store.getState().customPets.some((p) => p.id === PET_ID), 'legacy pet not moved into customPets');
});

check('reconcileCatalogsAndHeroFields keeps the custom pet (and runs repeatedly)', () => {
  store.reconcileCatalogsAndHeroFields(store.getState());
  store.reconcileCatalogsAndHeroFields(store.getState());
  const s = store.getState();
  assert.ok(hasPet(s), 'custom pet lost on reconcile');
  assert.equal(s.pets.length, BUILT_IN_COUNT + 1, 'pet list duplicated or shrank');
});

check('the active pet resolves to the custom pet, not the first built-in', () => {
  const s = store.getState();
  const hero = s.selectedHero;
  assert.ok(hero, 'no selected hero');
  assert.ok((hero.unlockedPetIds || []).map(String).includes(PET_ID), 'instant delivery did not unlock the pet');
  hero.activePetId = PET_ID;
  const active = store.getActivePet();
  assert.equal(active.id, PET_ID);
  assert.equal(active.name, 'Nova Sprite');
  assert.equal(store.getPet(PET_ID).name, 'Nova Sprite');
  assert.equal(store.getPetLevel(PET_ID), 1);
  assert.equal(store.getPetXp(PET_ID), 0);
});

check('cloud payload round trip brings the pet to another device', () => {
  const snapshot = clone(buildCloudStateSnapshot(savedState, { includeDeletes: false, authoritative: true }));
  assert.ok(Array.isArray(snapshot.customPets) && snapshot.customPets.some((p) => p.id === PET_ID), 'customPets not in the cloud snapshot');
  const cloudPayload = { stateSnapshot: snapshot, syncCode: savedState.household?.syncCode };
  freshDevice();
  assert.ok(!hasPet(store.getState()), 'fresh device should start without the pet');
  store.hydrateFromCloud(cloudPayload);
  assert.ok(hasPet(store.getState()), 'custom pet not restored from cloud payload');
  assert.ok(builtInsIntact(store.getState()), 'a built-in pet is missing after cloud sync');
  store.saveState(true, true);
  store.loadState();
  assert.ok(hasPet(store.getState()), 'cloud-synced pet lost on the next reload');
});

check('a cloud payload without the pet does not erase a local custom pet', () => {
  store.hydrateFromCloud({ pets: clone(PETS_DATABASE), stateSnapshot: { customPets: [] } });
  assert.ok(hasPet(store.getState()), 'stale cloud payload dropped the local custom pet');
});

check('cross-tab broadcast payload brings the pet to another tab', () => {
  freshDevice();
  store.hydrateFromCloud(clone(savedState), { fromBroadcast: true });
  assert.ok(hasPet(store.getState()), 'custom pet not restored from broadcast');
  assert.equal(store.getState().pets.length, BUILT_IN_COUNT + 1);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} custom pet persistence check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ Custom pets survive reload, reconcile, broadcast and cloud sync.');
process.exit(0);
