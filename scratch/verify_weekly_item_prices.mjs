// The weekly new shop items cost and help exactly what the owner approved for the shop's 120 new items, and what a kid
// already sees for each kind (#1037). Reads the source of functions-ledger, so it needs no build.
import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { TOY_ITEMS, TOY_FURNITURE } from '../src/data/toyItems.js';

const source = stripTypeScriptTypes(readFileSync(new URL('../functions-ledger/src/weeklyParts.ts', import.meta.url), 'utf8'), { mode: 'transform' });
const { PARTS, PRICES, BONUSES, RARITIES } = await import(`data:text/javascript,${encodeURIComponent(source)}`);

const CATEGORY = {
  weapon: 'Weapons', hero_gear: 'Avatar Gear', pet_gear: 'Pet Gear', accessory: 'Accessories', pet_toy: 'Pet Toys', snack: 'Snacks',
  sticker: 'Stickers', badge: 'Badges', trophy: 'Trophies', loot: 'Loot'
};
const amount = (item) => item.shieldDurationBonusSec ?? item.statBonusPercent;
for (const part of PARTS.filter((p) => p !== 'furniture')) {
  RARITIES.forEach((rarity, step) => {
    const same = TOY_ITEMS.filter((item) => item.category === CATEGORY[part] && item.rarity === rarity);
    assert.ok(same.length > 0, `${part} ${rarity}`);
    for (const item of same) {
      assert.equal(PRICES[part][step], item.price, `${part} ${rarity}: price of ${item.id}`);
      assert.equal(BONUSES[part]?.[step], amount(item), `${part} ${rarity}: bonus of ${item.id}`);
    }
  });
}
assert.deepEqual([...new Set(TOY_FURNITURE.map((item) => item.costCoins))].sort((a, b) => a - b), [...PRICES.furniture]);
assert.equal(BONUSES.furniture, undefined);
console.log('✅ PASS: weekly items have the approved prices and bonuses');
