/**
 * scratch/verify_ledger_switch_gaps_emulator.mjs
 *
 * The gaps found before switching a real household that already had one failed attempt:
 *   1. Leftovers from the earlier attempt: freeze refuses until --archive-previous moves
 *      them to ledger_archive/{stamp} (copy, then delete), so the cutover starts clean.
 *   2. The fridge summary reads pet sparks from wallet.pets (backfill rollback suite).
 *   3. Pets: sparks follow the app's own read order, and household (custom) pets get a
 *      catalog entry from the seed.
 *   4. Habits and chores already paid today don't pay again after the cutover; a
 *      rejected (Needs Redo) one still can.
 *   5. The parent PIN hash is rebuilt from today's PIN, replacing an old attempt's hash.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import './setup_mock_env.js';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { backfillHousehold, todaysClaimsFromLogs, householdDay, legacyHeroPets } from '../scripts/ledger/backfill.mjs';
import { seedHousehold } from '../scripts/ledger/seed_ledger.mjs';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');
const { dispatchLedgerAction } = requireFromLedger('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const CODE = 'GAPSTEST1';
const TZ = 'America/New_York';
const NOW = Date.parse('2026-12-06T17:00:00Z'); // noon in New York
const HOUR = 60 * 60 * 1000;
const TABLET = { uid: 'anon_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };

async function run() {
  console.log('🧪 Running ledger switch gaps suite...');

  // --- Pure ---
  const logs = [
    { id: 'l1', taskId: 'drink_water', heroId: 'hero_a', status: 'approved', completedAt: new Date(NOW - HOUR).toISOString() },
    { id: 'l2', taskId: 'clean_room', heroId: 'hero_a', status: 'rejected', completedAt: new Date(NOW - HOUR).toISOString() },
    { id: 'l3', taskId: 'make_bed', heroId: 'hero_a', status: 'approved', completedAt: new Date(NOW - 24 * HOUR).toISOString() },
    { id: 'l4', taskId: 'homework', heroId: 'hero_b', status: 'pending', timestamp: NOW - 2 * HOUR },
    { id: 'l5', taskId: 'drink_water', heroId: 'hero_gone', status: 'approved', completedAt: new Date(NOW).toISOString() },
    { id: 'l6', taskId: 'drink_water', heroId: 'hero_a', status: 'approved', completedAt: new Date(NOW - 2 * HOUR).toISOString() }
  ];
  const claims = todaysClaimsFromLogs(logs, ['hero_a', 'hero_b'], NOW, TZ);
  assert.deepEqual(claims.map((c) => `${c.data.heroId}:${c.data.lockKey}`).sort(), ['hero_a:drink_water', 'hero_b:homework']);
  assert.ok(claims.every((c) => c.data.day === householdDay(NOW, TZ)));
  // 01:00 UTC is still the previous day in New York.
  assert.equal(householdDay(Date.parse('2026-12-07T01:00:00Z'), TZ), '2026-12-06');
  console.log('  ✅ today\'s paid habits become claims; rejected, old and unknown-kid logs don\'t');

  const pets = legacyHeroPets(
    { id: 'hero_a', activePetId: '1', sparks: 40, unlockedPetIds: ['1', 'cp_9'] },
    { petSparkMap: { 1: 999, hero_a_cp_9: 7 } }
  );
  assert.equal(pets['1'].PET_SPARKS, 40, 'the active pet uses the kid\'s sparks before an old flat household entry');
  assert.equal(pets.cp_9.PET_SPARKS, 7, 'a per-kid household entry is found');
  const allLevels = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [String(i + 1), 1]));
  const owned = legacyHeroPets(
    { id: 'hero_c', activePetId: '2', unlockedPetIds: ['2'], petLevelMap: allLevels, petXpMap: allLevels, petSparkMap: { 2: 5, 9: 0 } },
    { petSparkMap: { hero_c_7: 3 }, petLevelMap: allLevels }
  );
  assert.deepEqual(Object.keys(owned).sort(), ['2', '7'], 'only unlocked, active or spark-holding pets; not every pet in the level map');
  console.log('  ✅ pet sparks follow the app\'s own read order');

  // --- Emulator ---
  const app = getApps().find((a) => a.name === 'gaps-admin') || initializeApp({ projectId: PROJECT_ID }, 'gaps-admin');
  const db = getFirestore(app);
  const hRef = db.collection('households').doc(CODE);
  await db.recursiveDelete(hRef);

  const heroes = [
    { id: 'hero_a', name: 'Hero A', coins: 300, points: 60, xp: 20, level: 3, sparks: 40, activePetId: '1', unlockedPetIds: ['1', 'cp_9'] },
    { id: 'hero_b', name: 'Hero B', coins: 90, points: 10, xp: 0, level: 1, activePetId: '1', unlockedPetIds: ['1'] }
  ];
  await hRef.set({
    ledgerMode: 'legacy',
    syncCode: CODE,
    heroes,
    parentSettings: { timeZone: TZ, pin: '2468' },
    petSparkMap: { 1: 999 },
    pets: [{ id: 'cp_9', name: 'Comet Pup', isCustom: true }],
    domainSyncMode: 'subcollections'
  });
  // Split household: the chores and habits live only in their subcollections.
  await hRef.collection('habits').doc('drink_water').set({ id: 'drink_water', title: 'Water', coins: 5, points: 0, xp: 5, _sortIndex: 0 });
  await hRef.collection('habits').doc('feed_fish').set({ id: 'feed_fish', title: 'Feed the Fish', coins: 7, points: 2, xp: 6, _sortIndex: 1 });
  await hRef.collection('tasks').doc('clean_room').set({ id: 'clean_room', title: 'Clean Room', coins: 20, points: 10, xp: 10, _sortIndex: 0 });
  for (const l of logs.slice(0, 3)) await hRef.collection('task_logs').doc(l.id).set(l);
  await hRef.collection('members').doc(TABLET.uid).set({ deviceId: 'tablet_1', deviceLabel: 'Family Tablet', role: 'device' });

  // Leftovers from an earlier attempt.
  await hRef.collection('wallets').doc('hero_a').set({ heroId: 'hero_a', balances: { HABIT_TOKENS: 0, GOLD_POINTS: 0, HERO_XP: 0 }, heroLevel: 1, pets: {}, version: 1 });
  await hRef.collection('heroes').doc('hero_a').set({ id: 'hero_a', name: 'Hero A' });
  await hRef.collection('ledger_transactions').doc('old_txn').set({ txnId: 'old_txn' });
  await hRef.collection('private').doc('preCutoverSnapshot').set({ capturedAt: 'old', data: { heroes } });
  await hRef.collection('public').doc('walletSummary').set({ heroes: { hero_a: { coins: 0 } } });
  await hRef.collection('private').doc('parentAuth').set({ pinHash: 'old_hash', pinSalt: 'old_salt', algo: 'scrypt' });

  // 3. Seed: the household's own pets get catalog entries.
  await seedHousehold(db, CODE, { apply: true, nowMs: NOW });
  assert.equal((await hRef.collection('catalog').doc('pet:cp_9').get()).exists, true, 'custom pet is in the catalog');
  const fishRule = (await hRef.collection('reward_rules').doc('habit:feed_fish').get()).data();
  assert.ok(fishRule, 'a custom habit from the habits subcollection gets a reward rule');
  assert.equal(fishRule.tokens, 7, 'with the household\'s own amount');
  console.log('  ✅ the seed reads a split household\'s own habits and chores, and adds its own pets to the catalog');

  // 1. Leftovers block the freeze until archived.
  const dry = await backfillHousehold(db, CODE, { mode: 'dry-run', nowMs: NOW });
  assert.equal(dry.previousAttempt.found, true);
  assert.deepEqual(dry.previousAttempt.counts, { wallets: 1, ledger_transactions: 1, heroes: 1 });
  assert.equal(dry.previousAttempt.preCutoverSnapshot, true);
  await assert.rejects(backfillHousehold(db, CODE, { mode: 'freeze', nowMs: NOW }), /--archive-previous/);
  assert.equal((await hRef.get()).data().ledgerMode, 'legacy', 'a refused freeze changes nothing');

  const arch = await backfillHousehold(db, CODE, { mode: 'archive-previous', nowMs: NOW });
  assert.equal(arch.archived, true);
  const aRef = hRef.collection('ledger_archive').doc(arch.archiveId);
  assert.equal((await aRef.collection('wallets').doc('hero_a').get()).data().heroLevel, 1, 'old wallet kept in the archive');
  assert.equal((await aRef.collection('heroes').doc('hero_a').get()).exists, true);
  assert.equal((await aRef.collection('public').doc('walletSummary').get()).exists, true);
  assert.equal((await hRef.collection('private').doc(`archivedPreCutover_${arch.archiveId}`).get()).data().capturedAt, 'old');
  for (const name of ['wallets', 'heroes', 'ledger_transactions']) {
    assert.equal((await hRef.collection(name).get()).size, 0, `${name} cleared`);
  }
  assert.equal((await hRef.collection('private').doc('preCutoverSnapshot').get()).exists, false);
  assert.equal((await hRef.collection('public').doc('walletSummary').get()).exists, false);
  assert.ok((await hRef.collection('catalog').get()).size > 0, 'catalog and rules stay');
  assert.equal((await backfillHousehold(db, CODE, { mode: 'dry-run', nowMs: NOW })).previousAttempt.found, false);
  console.log('  ✅ freeze refuses until --archive-previous moves the old attempt aside (copy, then delete)');

  // Cutover.
  await backfillHousehold(db, CODE, { mode: 'freeze', nowMs: NOW });
  const frozen = (await hRef.collection('private').doc('preCutoverSnapshot').get()).data().data;
  assert.equal(frozen.habitIslands, undefined, 'the snapshot is the document as stored, without the subcollection lists');
  await assert.rejects(backfillHousehold(db, CODE, { mode: 'archive-previous', nowMs: NOW }), /legacy/, 'never archives a frozen or live ledger');
  const cut = await backfillHousehold(db, CODE, { mode: 'cutover', nowMs: NOW + 61_000 });
  assert.equal(cut.newLedgerMode, 'authoritative');
  assert.deepEqual(cut.warnings, []);
  const wA = (await hRef.collection('wallets').doc('hero_a').get()).data();
  assert.equal(wA.heroLevel, 3, 'level from the household, not the old wallet');
  assert.equal(wA.balances.HABIT_TOKENS, 300);
  assert.equal(wA.pets['1'].PET_SPARKS, 40);
  assert.ok(wA.pets.cp_9, 'custom pet carried over');

  // 5. PIN hash rebuilt from today's PIN.
  const auth = (await hRef.collection('private').doc('parentAuth').get()).data();
  assert.notEqual(auth.pinHash, 'old_hash');
  assert.equal(crypto.scryptSync('2468', auth.pinSalt, 64).toString('hex'), auth.pinHash, 'hash matches today\'s PIN');
  assert.equal((await hRef.get()).data().parentSettings.pin, undefined, 'plain PIN removed');
  console.log('  ✅ cutover keeps levels and pets, and rebuilds the PIN hash from today\'s PIN');

  // 4. Already paid today: no second payout. Rejected today: can still be redone.
  assert.equal(cut.todaysClaims, 1);
  const call = (args, nowMs) => dispatchLedgerAction(db, TABLET, { action: 'recordActivity', code: CODE, args }, { nowMs });
  const again = await call({ heroId: 'hero_a', activityType: 'habit', activityId: 'drink_water', petId: '1' }, NOW + 2 * 60_000);
  assert.equal(again.alreadyPaidToday, true, 'water already paid today on the old system');
  assert.equal((await hRef.collection('wallets').doc('hero_a').get()).data().balances.HABIT_TOKENS, 300, 'no second payout');
  const redo = await call({ heroId: 'hero_a', activityType: 'task', activityId: 'clean_room', petId: '1' }, NOW + 3 * 60_000);
  assert.notEqual(redo.alreadyDone, true, 'a chore rejected today can still be done');
  const tomorrow = await call({ heroId: 'hero_a', activityType: 'habit', activityId: 'drink_water', petId: '1' }, NOW + 24 * HOUR);
  assert.notEqual(tomorrow.alreadyPaidToday, true, 'tomorrow it pays again');
  console.log('  ✅ habits paid before the switch don\'t pay again that day; rejected ones and tomorrow still do');

  await db.recursiveDelete(hRef);
  console.log('🎉 Ledger switch gaps suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Ledger switch gaps suite failed:', err);
  process.exit(1);
});
