// A gift from a parent that hasn't reached a kid: no empty box for the kid, and "Give again" for the parent.
// verify_ledger_bridge_contract.mjs gives them with the real server code in the emulator.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { findMissingGifts, setGiftReaderForTest } from '../src/services/giveAgain.js';
import { renderParentStudioContent } from '../src/views/ParentStudioView.js';
import { kidsWithoutGift, wrapAgain } from '../src/utils/giftDelivery.js';

// 1. Who hasn't got it.
const gift = { id: 'g', deliveryMethod: 'instant_gift', targetChildProfile: 'all' };
const has = (ownerId, qty = 1) => ({ ownerId, itemId: 'g', qty });
const entry = (heroId, type, walletVersionAfter) => ({ heroId, type, walletVersionAfter, refs: { itemId: 'g' } });
const without = (item, inventory, entries, backfills = []) => kidsWithoutGift(item, ['a', 'b'], inventory, entries, backfills).map((k) => k.uniqueSuffix);
assert.deepEqual(without(gift, [has('a')], []), ['gift_b_g']);
assert.deepEqual(without({ ...gift, targetChildProfile: 'a' }, [], []), ['gift_a_g']);
assert.deepEqual(without({ ...gift, targetChildProfile: 'gone' }, [], []), []);
assert.deepEqual(without({ ...gift, deliveryMethod: 'hero_shop' }, [], []), []);
assert.deepEqual(without({ ...gift, deliveryMethod: 'taken_back' }, [], []), []);
assert.deepEqual(without(gift, [has('a', 0)], [entry('a', 'GIFT_GRANT', 3), entry('a', 'CONSUME', 5), entry('b', 'ITEM_REVOKE', 9), entry('b', 'GIFT_GRANT', 4)]), ['gift_b_g_9']);
// A family whose older records were taken over: what was used up before that left no trace.
const takenOver = [{ heroId: 'a', type: 'BACKFILL', createdAt: '2026-10-01T10:00:00Z' }];
assert.deepEqual(without({ ...gift, createdAt: '2026-09-30T10:00:00Z' }, [], [], takenOver), ['gift_b_g'], 'maybe used up: nothing is said');
assert.deepEqual(without(gift, [], [], takenOver), ['gift_b_g'], 'nor without a date');
assert.deepEqual(without({ ...gift, createdAt: '2026-10-02T10:00:00Z' }, [], [], takenOver), ['gift_a_g', 'gift_b_g'], 'a later gift would be on record');
assert.deepEqual(without(gift, [], [entry('a', 'ITEM_REVOKE', 7)], takenOver), ['gift_a_g_7', 'gift_b_g'], 'and so is one that went back');
assert.deepEqual(without(gift, [has('a', 0)], []), ['gift_b_g'], 'an empty record means it was there');
console.log('  ✅ a gift is missing only for a kid who never got it, or gave it back');

// 2. The boxes.
const box = (more) => ({ id: 'c', item: { id: 'g' }, targetChildProfile: 'all', openedByHeroIds: ['a', 'b'], grantedHeroIds: ['a', 'b'], unboxed: true, ...more });
const other = { id: 'x', item: { id: 'other' }, openedByHeroIds: ['b'] };
assert.deepEqual(wrapAgain([box(), other], gift, 'toy', ['b'], 'now'), [box({ openedByHeroIds: ['a'], grantedHeroIds: ['a'], unboxed: false }), other]);
const made = wrapAgain(undefined, gift, 'toy', ['a', 'b'], 'now');
assert.deepEqual(made.map((c) => [c.targetChildProfile, c.category, c.openedByHeroIds]), [['a', 'toy', []], ['b', 'toy', []]]);
assert.equal(wrapAgain(made, gift, 'toy', ['a'], 'now').length, 2, 'trying again makes no second box');
const old = { id: 'o', item: { id: 'g' }, unboxed: true };
assert.deepEqual(wrapAgain([old], gift, 'toy', ['b'], 'now').at(-1), old, 'a box without names stays open for the others');
console.log('  ✅ only the kid without it gets a wrapped box');

// 3. What the kid sees.
const state = store.getState();
state.heroes = [{ id: 'a', name: 'Juniper' }, { id: 'b', name: 'Otis <b>' }];
state.selectedHero = { ...state.heroes[0] };
state.pendingGiftCrates = [box({ openedByHeroIds: [], unboxed: false })];
assert.equal(store.getGiftCratesForHero('a').length, 1, 'families without the server ledger see their boxes as before');
walletService.setLedgerMode('authoritative');
assert.equal(store.getGiftCratesForHero('a').length, 0, 'no box flashes up before it is known what the kid has');
walletService._injectSnapshotForTest({ inventory: [{ docId: 'a__g', ...has('a') }], fromCache: false });
assert.deepEqual(['a', 'b'].map((id) => store.getGiftCratesForHero(id).length), [1, 0]);
console.log('  ✅ a kid sees the box of a gift they have, and no empty one');

// 4. What the parent sees.
store.isParentUnlocked = () => true;
ledgerClient.setActiveHouseholdCode('GIVE01');
state.parentCustomToys = [{ ...gift, name: 'Moon Ball' }];
const page = () => { document.body.innerHTML = renderParentStudioContent(); return document.body.innerHTML; };
assert.ok(!page().includes('Not received'), 'nothing is said before the server has answered');
setGiftReaderForTest(async (field) => (field ? [] : [has('a')]));
await findMissingGifts();
const html = page();
assert.ok(html.includes('Not received: Otis &lt;b&gt;') && html.includes('Give again'));
assert.equal(html.split('give-again-btn').length, 2);
setGiftReaderForTest(async (field) => (field ? [] : [has('a'), has('b')]));
await findMissingGifts();
assert.ok(!page().includes('Not received'));
console.log('  ✅ the parent sees who is still waiting');
console.log('🎉 Gifts are given again only where they are missing.');
process.exit(0);
