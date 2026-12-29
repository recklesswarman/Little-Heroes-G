// New items of the app: a parent's page puts them into the family's list on the server, and only then a kid sees them.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { addNewShopItems, isInFamilyShop, lookForNewItems, setCatalogReaderForTest } from '../src/services/newShopItems.js';
import { renderShopView, setShopMode } from '../src/views/ShopView.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';

const item = (id, more) => ({ id, name: `Item ${id}`, title: `Item ${id}`, category: 'Badges', costCoins: 5, ...more });
const boots = item('boots', { waitsForServer: true, costCoins: 1 });
const builtIn = [item('old'), item('off'), boots];
let server = new Map();
const asked = [];
const sent = [];
const reader = async (ids) => {
  asked.push(ids);
  if (!server) throw new Error('offline');
  return ids.filter((id) => server.has(id)).map((id) => server.get(id));
};
const put = (itemId, costCoins, active = true) => server.set(`digital_gear:${itemId}`, { itemId, costCoins, active });
const realRun = ledgerClient.run;
let isOldServer = false;
ledgerClient.run = async (action, { items }) => {
  sent.push([action, items]);
  if (isOldServer) throw Object.assign(new Error('Unsupported ledger action'), { code: 'invalid-argument' });
  const missing = items.filter(({ itemId }) => !server.has(`digital_gear:${itemId}`));
  missing.forEach(({ itemId, costCoins }) => put(itemId, costCoins));
  return { added: missing.map(({ itemId }) => itemId), turnedOff: [] };
};
let isUnlocked = false;
store.isParentUnlocked = () => isUnlocked;
const forget = () => { localStorage.removeItem('lh_items_on_server'); setCatalogReaderForTest(reader); asked.length = 0; sent.length = 0; };

// Without the server ledger nothing is asked, and nothing is hidden.
walletService.setLedgerMode('legacy');
ledgerClient.setActiveHouseholdCode('SHOP01');
forget();
assert.ok(isInFamilyShop(boots));
isUnlocked = true;
await addNewShopItems(builtIn);
await lookForNewItems(builtIn);
assert.deepEqual([asked.length, sent.length], [0, 0]);

// A kid's page never writes, and hides what the server doesn't have.
walletService.setLedgerMode('authoritative');
isUnlocked = false;
await addNewShopItems(builtIn);
assert.equal(asked.length, 0);
const state = store.getState();
state.digitalGear = [...state.digitalGear, boots];
setShopMode('digital');
assert.ok(!renderShopView().includes('Item boots'));
assert.ok(isInFamilyShop(item('any')), 'older items are shown as before');
await lookForNewItems(builtIn);
assert.deepEqual(asked, [['digital_gear:boots']], 'only the new one is asked for');
assert.ok(!isInFamilyShop(boots));
await lookForNewItems(builtIn);
assert.equal(asked.length, 1, 'not again at once');

// A parent's page adds what is missing, with the built-in price, and leaves the rest.
forget();
put('old', 40);
put('off', 7, false);
isUnlocked = true;
await Promise.all([addNewShopItems(builtIn), addNewShopItems(builtIn)]);
assert.deepEqual(sent, [['addCatalogItems', [{ itemId: 'boots', title: 'Item boots', costSparks: 0, costCoins: 1 }]]]);
assert.equal(server.get('digital_gear:old').costCoins, 40);
assert.equal(server.get('digital_gear:off').active, false);
assert.ok(isInFamilyShop(boots));
assert.ok(renderShopView().includes('Item boots'));
await addNewShopItems(builtIn);
assert.deepEqual([asked.length, sent.length], [1, 1], 'once is enough');
setCatalogReaderForTest(reader);
await addNewShopItems(builtIn);
assert.equal(asked.length, 1, 'also after the page was opened anew');

// Another tablet finds it on the server.
forget();
isUnlocked = false;
await lookForNewItems(builtIn);
assert.ok(isInFamilyShop(boots));

// Turned off by a parent: hidden from kids.
put('boots', 1, false);
forget();
await lookForNewItems(builtIn);
assert.ok(!isInFamilyShop(boots));

// Another household starts from nothing.
ledgerClient.setActiveHouseholdCode('SHOP02');
assert.ok(!isInFamilyShop(boots));

// Offline, or an older server that doesn't know the action: nothing breaks, and nothing is taken for done.
isUnlocked = true;
const good = server;
forget();
server = null;
await addNewShopItems(builtIn);
assert.equal(sent.length, 0);
server = good;
server.delete('digital_gear:boots');
forget();
isOldServer = true;
await addNewShopItems(builtIn);
assert.ok(!isInFamilyShop(boots));
isOldServer = false;
setCatalogReaderForTest(reader);
await addNewShopItems(builtIn);
assert.ok(isInFamilyShop(boots));

// Every built-in item can be sent as it is.
server = new Map();
forget();
await addNewShopItems();
assert.equal(sent[0][1].length, DIGITAL_REWARDS_CATALOG.length);
assert.ok(sent[0][1].every(({ itemId, title, costCoins, costSparks }) => itemId && title && Number.isInteger(costCoins) && costCoins + costSparks > 0));
assert.ok(sent[0][1].length <= 200, 'more than the server takes at once');
ledgerClient.run = realRun;
console.log('✅ New shop items reach the family\'s list on the server, and kids see them after that');
process.exit(0);
