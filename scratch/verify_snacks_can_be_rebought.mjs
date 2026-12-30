// Snacks get eaten, so a kid can buy them again; hats and weapons are bought once.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { SNACK_SERVINGS, servingsPerBuy } from '../shared/ledger/currencies.js';
import { plan } from '../shared/ledger/core.js';

const isSnack = (item) => item.category === 'Snacks' || item.subCategory === 'food' || /^(single|multi)_use$/.test(item.usageType || '');
const servings = (item) => (item.usageType === 'single_use' ? 1 : item.maxServings);
const snacks = DIGITAL_REWARDS_CATALOG.filter(isSnack);
for (const item of DIGITAL_REWARDS_CATALOG) {
  assert.equal(servingsPerBuy(item.id), isSnack(item) ? servings(item) : 0, `the ledger knows ${item.id} with the servings the Shop shows`);
}
assert.deepEqual(Object.keys(SNACK_SERVINGS).filter((id) => !snacks.some((i) => i.id === id)), [], 'every snack on the list is sold');
assert.equal(servingsPerBuy('constructor'), 0);
assert.equal(servingsPerBuy('flame_kibble_bowl', { servingsPerPurchase: 6 }), 6, "a parent's own number wins");

const actor = { uid: 'u_kid', deviceId: 'dev_1', role: 'device' };
const now = '2026-12-27T12:00:00.000Z';
const wallet = plan('openWallet', { heroId: 'kid_a', starting: { coins: 1000, level: 1 }, now, actor: { ...actor, role: 'parent' } }).walletAfter;
const buy = (itemId, existingInventory, uuid) =>
  plan('purchase', {
    wallet, catalogItem: { itemId, kind: 'digital_gear', active: true, costCoins: 35, costSparks: 0 },
    existingInventory, clientUuid: uuid, now, actor
  });
const inventoryOf = (result) => result.extraWrites.find((w) => w.collection === 'inventory').data;

const first = buy('flame_kibble_bowl', null, 'a');
assert.equal(first.error, undefined);
assert.equal(inventoryOf(first).servingsRemaining, 3);
const second = buy('flame_kibble_bowl', inventoryOf(first), 'b');
assert.equal(second.error, undefined);
assert.equal(inventoryOf(second).qty, 2);
assert.equal(inventoryOf(second).servingsRemaining, 6);
assert.equal(second.walletAfter.balances.HABIT_TOKENS, 965, 'each buy is paid');
// Bought before this was fixed: the record has no servings yet.
assert.equal(buy('flame_kibble_bowl', { qty: 1, kind: 'digital_gear' }, 'c').error, undefined);

const hat = buy('some_hat', null, 'd');
assert.equal(hat.error, undefined);
assert.match(buy('some_hat', inventoryOf(hat), 'e').error, /already owns/, 'a hat is bought once');

console.log('✅ Snacks can be bought again; gear is still bought once.');
process.exit(0);
