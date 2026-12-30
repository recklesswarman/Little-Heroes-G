// Who made a studio item is only what a parent typed: nothing fills in "Mom & Dad" by itself.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { store } = await import('../src/state/store.js');

const publish = {
  publishCustomAIWeapon: { id: 'w1', name: 'Plain Sword' },
  publishCustomAIGear: { id: 'g1', name: 'Plain Cape' },
  publishCustomAIToy: { id: 't1', name: 'Plain Ball' },
  publishCustomAIFood: { id: 'f1', name: 'Plain Berry' },
};
for (const [action, item] of Object.entries(publish)) {
  assert.equal(store[action]({ ...item }).craftedBy, '', `${action}: no name typed, none saved`);
  const named = store[action]({ ...item, id: `${item.id}_named`, craftedBy: '  Aunt Bea  ' });
  assert.equal(named.craftedBy, 'Aunt Bea', `${action}: a typed name is kept`);
}

// No page of the website fills the name in either.
for (const file of [
  '../src/state/store.js',
  '../src/views/ParentStudioView.js',
  '../src/views/ShopView.js',
  '../src/views/PetSanctuaryView.js',
  '../src/components/GiftCrateModal.js',
]) {
  assert.doesNotMatch(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), /Mom (&|&amp;) Dad/, file);
}

console.log('✅ A maker is named only when a parent typed one');
process.exit(0);
