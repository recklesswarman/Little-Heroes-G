/**
 * scratch/verify_ledger_two_device_sync.mjs
 *
 * Found after the real switch: with two devices open, each household-doc snapshot
 * from the other device made this one "repair" the cloud copy of the kids (which is
 * frozen at the switch, since kids aren't pushed on the ledger), so the two devices
 * pushed back and forth every second and the kid cards kept re-drawing. Also, a
 * device that hadn't run a ledger action showed the household copy's old balances.
 *
 * Checks, on the ledger: a snapshot from another device never triggers a push back,
 * and every kid shows the server's balances after a cloud sync and on a wallet update.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { walletService } from '../src/services/walletService.js';
import { store } from '../src/state/store.js';

console.log('🧪 Running two-device ledger sync check...');

const kid = (id, coins, points) => ({ id, name: id, coins, points, tokens: coins, xp: 0, level: 9, sparks: 10, activePetId: '1', unlockedPetIds: ['1'] });
const wallet = (heroId, tokens, points, version) => ({ heroId, version, heroLevel: 9, balances: { HABIT_TOKENS: tokens, GOLD_POINTS: points, HERO_XP: 5000 }, pets: { 1: { PET_SPARKS: 10, PET_XP: 20, level: 2 } } });

// This device: kids changed here after the switch (newer field stamps than the cloud copy).
store.state.heroes = [kid('kid_a', 3423, 314), kid('kid_b', 3463, 366)];
store.state.selectedHero = store.state.heroes[0];
for (const h of store.state.heroes) h.fieldStamps = { tokens: Date.now(), points: Date.now(), coins: Date.now() };

walletService.setLedgerMode('authoritative');
walletService._injectSnapshotForTest({
  wallets: { kid_a: wallet('kid_a', 3423, 314, 7), kid_b: wallet('kid_b', 3463, 366, 4) },
  heroes: [{ id: 'kid_a', name: 'kid_a' }, { id: 'kid_b', name: 'kid_b' }],
  fromCache: false
});

let pushes = 0;
store.syncService = { ...(store.syncService || {}), pushStateToCloud: () => { pushes += 1; }, hasPendingLocalChanges: () => false, getDeviceId: () => 'dev_this' };

// The other device's push: the household copy of the kids is the one frozen at the switch.
const cloudDoc = () => ({
  ledgerMode: 'authoritative',
  lastWriterSessionId: 'sess_other',
  lastWriterDeviceId: 'dev_other',
  heroesMap: {
    kid_a: { ...kid('kid_a', 3323, 344), fieldStamps: { tokens: 1, points: 1, coins: 1 } },
    kid_b: { ...kid('kid_b', 3463, 401), fieldStamps: { tokens: 1, points: 1, coins: 1 } }
  },
  stateSnapshot: { selectedBossId: 'gummy_ghost' }
});

for (let i = 0; i < 5; i += 1) store.hydrateFromCloud(cloudDoc());
assert.equal(pushes, 0, 'a snapshot from another device is not answered with a push on the ledger');
console.log('  ✅ two open devices no longer push back and forth');

const a = store.state.heroes.find((h) => h.id === 'kid_a');
const b = store.state.heroes.find((h) => h.id === 'kid_b');
assert.equal(a.coins, 3423, 'kid A shows the server\'s Tokens, not the household copy');
assert.equal(a.points, 314, 'kid A shows the server\'s Points');
assert.equal(b.points, 366, 'kid B shows the server\'s Points');
assert.equal(store.state.selectedHero.coins, 3423, 'the open kid too');
console.log('  ✅ after a cloud sync every kid shows the server\'s balances');

walletService._injectSnapshotForTest({ wallets: { kid_b: wallet('kid_b', 3500, 380, 5) }, fromCache: false });
assert.equal(store.state.heroes.find((h) => h.id === 'kid_b').coins, 3500, 'a wallet update shows at once');
assert.equal(store.state.heroes.find((h) => h.id === 'kid_b').points, 380);
console.log('  ✅ a wallet update from the server shows on every kid at once');

// Legacy households still repair a stale cloud copy.
walletService.setLedgerMode('legacy');
store.hydrateFromCloud({ ...cloudDoc(), ledgerMode: 'legacy' });
assert.ok(pushes >= 1, 'a legacy household still repairs the cloud copy');
console.log('  ✅ a legacy household still repairs a stale cloud copy');
console.log('🎉 Two-device ledger sync check passed.');
process.exit(0);
