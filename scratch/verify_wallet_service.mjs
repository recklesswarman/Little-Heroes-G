/**
 * scratch/verify_wallet_service.mjs
 *
 * Phase 3 Unit Tests for src/services/walletService.js:
 * - Version monotonicity (older wallet version ignored, newer accepted)
 * - Optimistic overlay add, clamp-at-0, clear on server convergence, clear on rejection
 * - fromCache stale status & "…" placeholder before first server snapshot
 * - EVOLUTION_SPARKS mirrors active pet's PET_SPARKS
 * - availableGoldPoints deducts held Gold Points
 * - hasPendingLock, needsRedo, and per-kid heroOwnsItem
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { walletService } from '../src/services/walletService.js';
import { CURRENCIES } from '../shared/ledger/currencies.js';

console.log('🧪 Running Phase 3 Wallet Service Tests...');

walletService._resetForTest();
walletService.setLedgerMode('authoritative');

// 1. Before first server snapshot: balanceOf returns null, formatBalance returns "…"
assert.equal(walletService.hasServerSnapshot(), false);
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), null);
assert.equal(walletService.formatBalance('hero_a', CURRENCIES.HABIT_TOKENS), '…');
console.log('  ✅ Returns null / "…" before first server snapshot');

// 2. Cached snapshot marks status connecting and does not satisfy hasServerSnapshot,
//    while balanceOf returns the IndexedDB-cached balance so UI avoids "…" flicker
walletService._injectSnapshotForTest({
  wallets: { hero_a: { version: 1, balances: { HABIT_TOKENS: 50, GOLD_POINTS: 20, HERO_XP: 10 }, held: { GOLD_POINTS: 5 } } },
  fromCache: true
});
assert.equal(walletService.hasServerSnapshot(), false);
assert.equal(walletService.getStatus(), 'connecting');
assert.equal(walletService.formatBalance('hero_a', CURRENCIES.HABIT_TOKENS), '50');
assert.equal(walletService.balanceOf('hero_unknown', CURRENCIES.HABIT_TOKENS), null);

// 3. First server snapshot flips status to live
walletService._injectSnapshotForTest({
  wallets: {
    hero_a: {
      version: 2,
      lastTxnId: 'txn_2',
      balances: { HABIT_TOKENS: 100, GOLD_POINTS: 40, HERO_XP: 25 },
      held: { GOLD_POINTS: 15 },
      petSparks: { '1': 35 },
      petXp: { '1': 70 },
      needsRedo: { 'habit:brush_teeth': true }
    }
  },
  heroes: [{ id: 'hero_a', activePetId: '1', hq: { activeTheme: 'space_pod', placedFurniture: { bed: 'rocket_bed' } } }],
  approvals: [{ id: 'appr_1', heroId: 'hero_a', status: 'pending', lockKey: 'task:clean_room' }],
  inventory: [{ heroId: 'hero_a', itemId: 'rocket_bed', kind: 'hq_furniture', quantity: 1 }],
  fromCache: false
});

assert.equal(walletService.getStatus(), 'live');
assert.equal(walletService.hasServerSnapshot(), true);
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 100);
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.GOLD_POINTS), 40);
assert.equal(walletService.availableGoldPoints('hero_a'), 25);
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.PET_SPARKS, '1'), 35);
assert.equal(walletService.balanceOf('hero_a', 'EVOLUTION_SPARKS'), 35, 'EVOLUTION_SPARKS must equal active pet PET_SPARKS');
assert.equal(walletService.hasPendingLock('hero_a', 'task:clean_room'), true);
assert.equal(walletService.hasPendingLock('hero_a', 'task:other'), false);
assert.equal(walletService.needsRedo('hero_a', 'habit:brush_teeth'), true);
assert.equal(walletService.heroOwnsItem('hero_a', 'hq_furniture', 'rocket_bed'), true);
assert.equal(walletService.heroOwnsItem('hero_b', 'hq_furniture', 'rocket_bed'), false);
console.log('  ✅ Server snapshot, held points, EVOLUTION_SPARKS mirror, locks, needsRedo & inventory verified');

// 4. Subsequent fromCache snapshot marks status 'stale'
walletService._injectSnapshotForTest({
  wallets: { hero_a: { version: 2, balances: { HABIT_TOKENS: 100 } } },
  fromCache: true
});
assert.equal(walletService.getStatus(), 'stale');
console.log('  ✅ fromCache after live snapshot marks status "stale"');

// 5. Version monotonicity: stale version 1 is rejected; version 3 is accepted
const acceptedOld = walletService.ingestWalletDoc('hero_a', { version: 1, balances: { HABIT_TOKENS: 9999 } });
assert.equal(acceptedOld, false);
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 100);
console.log('  ✅ Version monotonicity rejects older wallet version');

// 6. Optimistic overlay: adds delta, clamps at 0, clears on server convergence, clears on rejection
walletService.applyOptimistic('hero_a', { [CURRENCIES.HABIT_TOKENS]: -150 }, 'txn_fail');
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 0, 'optimistic balance clamped at 0');
walletService.clearOptimistic('hero_a', 'txn_fail');
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 100);

walletService.applyOptimistic('hero_a', { [CURRENCIES.HABIT_TOKENS]: 25 }, 'txn_3');
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 125);
walletService.ingestWalletDoc('hero_a', { version: 3, lastTxnId: 'txn_3', balances: { HABIT_TOKENS: 125, GOLD_POINTS: 40, HERO_XP: 25 } });
assert.equal(walletService.balanceOf('hero_a', CURRENCIES.HABIT_TOKENS), 125, 'overlay cleared cleanly on convergence');
console.log('  ✅ Optimistic overlay add, clamp-at-0, rejection clear, and convergence clear verified');

walletService._resetForTest();

// 7. Legacy ledger mode reads all five currencies and EVOLUTION_SPARKS via shared readLegacyBalance helper
assert.equal(walletService.isLegacyLedger(), true);
const legacyHero = {
  id: 'hero_legacy',
  points: 145,
  coins: 65,
  xp: 420,
  activePetId: '1',
  petSparkMap: { '1': 18, '2': 0 },
  petXpMap: { '1': 85, '2': 12 },
  sparks: 9,
  evolutionSparks: 4
};
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.GOLD_POINTS, null, legacyHero), 145);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.HABIT_TOKENS, null, legacyHero), 65);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.HERO_XP, null, legacyHero), 420);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_SPARKS, null, legacyHero), 18);
assert.equal(walletService.balanceOf('hero_legacy', 'EVOLUTION_SPARKS', null, legacyHero), 18);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_SPARKS, '2', legacyHero), 0);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_XP, null, legacyHero), 85);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_XP, '2', legacyHero), 12);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_XP, '99', legacyHero), 0);
assert.equal(walletService.balanceOf('hero_legacy', 'UNKNOWN_CURRENCY', null, legacyHero), 0);
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.GOLD_POINTS, null, null), 0);
assert.equal(walletService.formatBalance('hero_legacy', CURRENCIES.GOLD_POINTS, null, legacyHero), '145');

// Fallback from petSparkMap to hero.sparks and hero.evolutionSparks
assert.equal(walletService.balanceOf('hero_legacy', CURRENCIES.PET_SPARKS, '99', legacyHero), 9);
assert.equal(walletService.balanceOf('hero_legacy', 'EVOLUTION_SPARKS', null, { activePetId: '1', evolutionSparks: 7 }), 7);
console.log('  ✅ Legacy ledger mode balances verified for all 5 currencies and EVOLUTION_SPARKS');

// 8. Demand-gated pet catalog listener and getPetPrice()
walletService._resetForTest();
walletService.setLedgerMode('authoritative');
{
  const whereCalls = [];
  const snapshotsByPath = new Map();
  let catalogNotifyCount = 0;
  const unsubSub = walletService.subscribe(() => { catalogNotifyCount += 1; });

  const mockApi = {
    collection: (_db, ...segs) => ({ path: segs.join('/') }),
    where: (field, op, val) => {
      whereCalls.push([field, op, val]);
      return { field, op, val };
    },
    query: (ref, ...clauses) => ({ ...ref, clauses }),
    getDocsFromServer: async () => ({ forEach() {} }),
    onSnapshot(ref, optsOrNext, maybeNext) {
      const onNext = typeof optsOrNext === 'function' ? optsOrNext : maybeNext;
      snapshotsByPath.set(ref.path, { ref, onNext });
      return () => {};
    }
  };
  walletService._setTestHooks({ firestore: { fake: true }, firestoreApi: mockApi });
  walletService.start('FAMCAT1');
  assert.equal(walletService.isStreamAttached('catalog'), false, 'catalog stream is demand-gated on boot');

  assert.equal(walletService.ensureCatalog(), true);
  assert.equal(walletService.isStreamAttached('catalog'), true);
  assert.ok(snapshotsByPath.has('households/FAMCAT1/catalog'), 'catalog listener attached');
  assert.ok(
    whereCalls.some(([f, op, v]) => f === 'kind' && op === '==' && v === 'pet'),
    'catalog query filters where(kind == pet)'
  );
  // Idempotent second call
  const countBefore = whereCalls.length;
  assert.equal(walletService.ensureCatalog(), true);
  assert.equal(whereCalls.length, countBefore, 'ensureCatalog is idempotent');

  // Deliver live catalog snapshot
  const notifBefore = catalogNotifyCount;
  const catalogEntry = snapshotsByPath.get('households/FAMCAT1/catalog');
  const docs = [
    { id: 'pet:2', data: () => ({ kind: 'pet', itemId: '2', costCoins: 80, active: true }) },
    { id: 'pet:3', data: () => ({ kind: 'pet', itemId: '3', costCoins: 250 }) },
    { id: 'pet:4', data: () => ({ kind: 'pet', itemId: '4', costCoins: 90, active: false }) },
    { id: 'pet:5', data: () => ({ kind: 'pet', itemId: '5', costCoins: 0, active: true }) },
    { id: 'pet:6', data: () => ({ kind: 'pet', itemId: '6', costCoins: -15, active: true }) }
  ];
  catalogEntry.onNext({ forEach: (cb) => docs.forEach(cb) });
  assert.ok(catalogNotifyCount > notifBefore, 'catalog snapshot notifies subscribers');

  assert.equal(walletService.getPetPrice('2'), 80);
  assert.equal(walletService.getPetPrice(2), 80);
  assert.equal(walletService.getPetPrice('3'), 250);
  assert.equal(walletService.getPetPrice('4'), null, 'inactive catalog doc falls back');
  assert.equal(walletService.getPetPrice('5'), null, 'zero costCoins falls back');
  assert.equal(walletService.getPetPrice('6'), null, 'negative costCoins falls back');
  assert.equal(walletService.getPetPrice('99'), null, 'missing catalog doc falls back');

  // Legacy mode ignores catalog prices
  walletService.setLedgerMode('legacy');
  assert.equal(walletService.getPetPrice('2'), null, 'legacy mode ignores catalog prices');

  // stop() clears cached pet catalog
  walletService.setLedgerMode('authoritative');
  assert.equal(walletService.getPetPrice('2'), 80);
  walletService.stop();
  assert.equal(walletService.getPetPrice('2'), null, 'stop() clears pet catalog map');
  unsubSub();
}
console.log('  ✅ Demand-gated pet catalog stream & getPetPrice fallbacks verified');

walletService._resetForTest();
console.log('✅ All Phase 3 wallet service tests passed!');
process.exit(0);
