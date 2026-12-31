// A new family's shop and pay (shared/newFamily.js) are what scripts/ledger/seed_ledger.mjs gives
// an older family, and hold everything the app can offer a kid.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_CATALOG, FIRST_RULES } from '../shared/newFamily.js';
import { newFamilySource } from '../scripts/ledger/write_new_family.mjs';
import { catalogDocId } from '../shared/ledger/ids.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';
import { PETS_DATABASE, SANCTUARY_TREATS } from '../src/data/petsData.js';
import { PROFILE_THEMES } from '../src/data/profileThemesData.js';
import { FURNITURE_ITEMS } from '../src/data/heroHQData.js';
import { DEFAULT_REAL_LIFE_REWARDS } from '../src/state/catalogSerialization.js';

assert.equal(readFileSync(new URL('../shared/newFamily.js', import.meta.url), 'utf8'), newFamilySource(),
  'shared/newFamily.js is old; run: node scripts/ledger/write_new_family.mjs && node scripts/sync-ledger-core.mjs');

const sold = new Set(FIRST_CATALOG.map((entry) => entry.docId));
for (const [kind, items] of Object.entries({
  digital_gear: DIGITAL_REWARDS_CATALOG, theme: PROFILE_THEMES, pet: PETS_DATABASE, treat: SANCTUARY_TREATS,
  hq_furniture: FURNITURE_ITEMS, reward: DEFAULT_REAL_LIFE_REWARDS
})) {
  assert.ok(items.length > 0, kind);
  for (const item of items) assert.ok(sold.has(catalogDocId(kind, String(item.id))), `${kind} ${item.id}`);
}
assert.ok(sold.has('habitat_slot:habitat_slot') && sold.has('fee:expedition_snack'));

const paid = new Set(FIRST_RULES.map((rule) => rule.ruleId));
for (const boss of HYGIENE_BOSSES) assert.ok(paid.has(`toothbrush_battle:${boss.id}`), boss.id);
assert.ok(['toothbrush_battle', 'bedtime_story', 'pet_care', 'expedition'].every((id) => paid.has(id)));
assert.equal(sold.size, FIRST_CATALOG.length);
assert.equal(paid.size, FIRST_RULES.length);
console.log(`✅ a new family starts with ${sold.size} shop entries and ${paid.size} rules`);
