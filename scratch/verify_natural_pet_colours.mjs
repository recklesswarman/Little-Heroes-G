// Lions and bears keep a natural colour: the 24-story evaluation drew teal and green lions and bears, which look wrong
// to a child. Every other companion still gets one of the four calm PET_SKINS colours.
import assert from 'node:assert/strict';
import {
  PET_SKINS, NATURAL_PET_SKINS, naturalSkinsFor, petSkinFor, pickSkin, characterSheetPrompt, characterSheetSignature
} from '../shared/storyEngine/characterSheet.js';
import { skinFamily, petColourMismatch, petColourLock } from '../shared/storyEngine/picturePose.js';
import { petSpeciesFromName } from '../shared/storyEngine/engine.js';
import { PETS_DATABASE } from '../src/data/petsData.js';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const heroes = Array.from({ length: 40 }, (_, i) => `hero_${i}`);
const speciesOf = (key) => petSpeciesFromName(PETS_DATABASE.find((p) => p.key === key).name);

await test('the app lion and bear are recognised by their species', () => {
  assert.equal(speciesOf('leo'), 'Lion');
  assert.equal(speciesOf('barnaby'), 'Bear');
  assert.deepEqual(naturalSkinsFor('Lion'), NATURAL_PET_SKINS.lion);
  assert.deepEqual(naturalSkinsFor('baby bear'), NATURAL_PET_SKINS.bear);
  assert.equal(naturalSkinsFor('T-Rex'), null);
  assert.equal(naturalSkinsFor('Unicorn'), null);
});

await test('a lion is always golden yellow or amber, a bear always honey brown, never green or teal', () => {
  const lion = new Set(heroes.map((h) => petSkinFor(h, '17', 'Lion')));
  const bear = new Set(heroes.map((h) => petSkinFor(h, '23', 'Bear')));
  assert.deepEqual([...lion].sort(), ['sunny golden yellow', 'warm amber orange']);
  assert.deepEqual([...bear], ['warm honey brown']);
  for (const skin of [...lion, ...bear]) assert.ok(!['green', 'teal'].includes(skinFamily(skin)));
});

await test('other pets keep the four calm colours, unchanged', () => {
  for (const h of heroes) {
    assert.ok(PET_SKINS.includes(petSkinFor(h, '1', 'T-Rex')));
    assert.equal(petSkinFor(h, '1', 'T-Rex'), petSkinFor(h, '1'), 'same colour as before for non-natural pets');
  }
});

await test('honey brown is a known colour: accepted in requests, checked and locked against green', () => {
  assert.equal(pickSkin('warm honey brown'), 'warm honey brown');
  assert.equal(skinFamily('warm honey brown'), 'brown');
  assert.equal(petColourMismatch({ petColour: 'brown' }, 'warm honey brown'), '');
  assert.equal(petColourMismatch({ petColour: 'orange' }, 'warm honey brown'), '');
  assert.equal(petColourMismatch({ petColour: 'green' }, 'warm honey brown'), 'green');
  assert.equal(petColourMismatch({ petColour: 'teal' }, 'sunny golden yellow'), 'teal');
  assert.equal(petColourLock('warm honey brown'), 'always warm honey brown, never green');
});

await test('the sheet prompt asks for the natural colour; only lion and bear sheets get a new signature', () => {
  const lion = { heroId: 'hero_3', heroLook: '', petId: '17', petSpecies: 'Lion' };
  assert.ok(characterSheetPrompt(lion).includes(`lion with ${petSkinFor('hero_3', '17', 'Lion')} skin`));
  assert.ok(characterSheetPrompt({ ...lion, petId: '23', petSpecies: 'Bear' }).includes('bear with warm honey brown skin'));
  assert.ok(characterSheetSignature(lion).endsWith(`|${petSkinFor('hero_3', '17', 'Lion')}`));
  const rex = { heroId: 'hero_3', heroLook: '', petId: '1', petSpecies: 'T-Rex' };
  assert.equal(characterSheetSignature(rex), 'v1|hero 3||1|t-rex', 'other saved sheets stay valid');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
