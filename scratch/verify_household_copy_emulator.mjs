/**
 * scratch/verify_household_copy_emulator.mjs
 *
 * Emulator checks for scripts/ledger/copy_household.mjs (practice run of the ledger switch):
 *   1. A dry run reports counts and writes nothing.
 *   2. --apply copies the household doc (code fields renamed, legacy mode), the chore, habit,
 *      log, story and Studio lists, members and the parent PIN, and nothing from the ledger,
 *      kid profiles or private backups.
 *   3. The source household is left exactly as it was.
 *   4. It refuses an existing target, the same code and a bad code.
 *   5. seed → backfill (dry run, freeze, cutover) runs on the copy, and the source stays legacy.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { copyHousehold, replaceCode, copiedHouseholdDoc } from '../scripts/ledger/copy_household.mjs';
import { seedHousehold } from '../scripts/ledger/seed_ledger.mjs';
import { backfillHousehold } from '../scripts/ledger/backfill.mjs';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');

const PROJECT_ID = 'little-heroes-quest-8842';
const FROM = 'COPYSRC1';
const TO = 'COPYTEST1';

async function snapshotTree(ref) {
  const out = { doc: (await ref.get()).data() || null, subs: {} };
  for (const c of await ref.listCollections()) {
    out.subs[c.id] = Object.fromEntries((await c.get()).docs.map((d) => [d.id, d.data()]));
  }
  return JSON.stringify(out);
}

async function run() {
  console.log('🧪 Running household copy suite...');

  // --- Pure helpers ---
  assert.deepEqual(
    replaceCode({ syncCode: 'copysrc1', nested: { code: 'COPYSRC1', other: 'COPYSRC12' }, list: ['COPYSRC1', 3] }, FROM, TO),
    { syncCode: TO, nested: { code: TO, other: 'COPYSRC12' }, list: [TO, 3] },
    'only exact matches of the code are renamed'
  );
  assert.equal(copiedHouseholdDoc({ ledgerMode: 'authoritative' }, FROM, TO).ledgerMode, 'legacy', 'the copy always starts in legacy mode');
  console.log('  ✅ the code is renamed only where it is the whole value');

  const app = getApps().find((a) => a.name === 'copy-admin') || initializeApp({ projectId: PROJECT_ID }, 'copy-admin');
  const db = getFirestore(app);
  const src = db.collection('households').doc(FROM);
  const dst = db.collection('households').doc(TO);
  for (const ref of [src, dst]) await db.recursiveDelete(ref);

  // --- A legacy household with leftovers from an earlier ledger attempt ---
  const heroes = [
    { id: 'hero_a', name: 'Hero A', coins: 420, points: 80, xp: 30, level: 2, sparks: 12, activePetId: '1', unlockedPetIds: ['1'] },
    { id: 'hero_b', name: 'Hero B', coins: 150, points: 20, xp: 5, level: 1, sparks: 0, activePetId: '1', unlockedPetIds: ['1'] }
  ];
  await src.set({
    ledgerMode: 'legacy',
    syncCode: FROM,
    parentUids: ['uid_parent'],
    heroes,
    selectedHero: heroes[0],
    parentSettings: { timeZone: 'America/New_York' },
    domainSyncMode: 'subcollections',
    stateSnapshot: { household: { syncCode: FROM, name: 'Copy Family' }, heroes, parentSettings: { timeZone: 'America/New_York' } }
  });
  await src.collection('tasks').doc('clean_room').set({ id: 'clean_room', title: 'Clean Room', coins: 20, points: 10, xp: 10, _order: 0 });
  await src.collection('habits').doc('drink_water').set({ id: 'drink_water', title: 'Water', coins: 5, points: 0, xp: 5, _order: 0 });
  await src.collection('task_logs').doc('log_1').set({ id: 'log_1', taskId: 'clean_room', heroId: 'hero_a', status: 'approved' });
  await src.collection('bedtime_stories').doc('story_1').set({ id: 'story_1', title: 'Dino Dream' });
  await src.collection('studio_items').doc('stud_1').set({ id: 'stud_1', kind: 'furniture', householdCode: FROM });
  await src.collection('members').doc('anon_tablet').set({ deviceId: 'tablet_1', deviceLabel: 'Family Tablet', role: 'device' });
  await src.collection('private').doc('parentAuth').set({ pinHash: 'hash', salt: 'salt' });
  await src.collection('private').doc('preCutoverSnapshot').set({ savedAt: 'old' });
  await src.collection('private').doc('passkeys').set({ list: [] });
  await src.collection('wallets').doc('hero_a').set({ balances: { HABIT_TOKENS: 0 } });
  await src.collection('heroes').doc('hero_a').set({ id: 'hero_a', name: 'Hero A' });
  await src.collection('approval_requests').doc('req_1').set({ status: 'pending' });
  await src.collection('parent_sessions').doc('anon_tablet').set({ until: 1 });
  const before = await snapshotTree(src);

  // 1. Dry run
  const dry = await copyHousehold(db, FROM, TO);
  assert.equal(dry.applied, false);
  assert.equal(dry.kids, 2);
  assert.deepEqual(dry.counts, { tasks: 1, habits: 1, task_logs: 1, bedtime_stories: 1, studio_items: 1, members: 1 });
  assert.deepEqual(dry.private, ['parentAuth']);
  assert.equal((await dst.get()).exists, false, 'a dry run writes nothing');
  console.log('  ✅ dry run reports counts and writes nothing');

  // 2. Apply
  const res = await copyHousehold(db, FROM, TO.toLowerCase(), { apply: true });
  assert.equal(res.applied, true);
  const copy = (await dst.get()).data();
  assert.equal(copy.ledgerMode, 'legacy');
  assert.equal(copy.syncCode, TO, 'the copy carries its own code');
  assert.equal(copy.stateSnapshot.household.syncCode, TO);
  assert.deepEqual(copy.parentUids, ['uid_parent'], 'the parent stays a parent on the copy');
  assert.deepEqual(copy.heroes.map((h) => [h.id, h.coins, h.level]), [['hero_a', 420, 2], ['hero_b', 150, 1]], 'balances copied as they are');
  assert.equal(copy.domainSyncMode, 'subcollections');
  const ids = async (name) => (await dst.collection(name).get()).docs.map((d) => d.id).sort();
  assert.deepEqual(await ids('tasks'), ['clean_room']);
  assert.deepEqual(await ids('habits'), ['drink_water']);
  assert.deepEqual(await ids('task_logs'), ['log_1']);
  assert.deepEqual(await ids('bedtime_stories'), ['story_1']);
  assert.equal((await dst.collection('studio_items').doc('stud_1').get()).data().householdCode, TO);
  assert.deepEqual(await ids('members'), ['anon_tablet']);
  assert.deepEqual(await ids('private'), ['parentAuth'], 'only the PIN is copied from private');
  for (const name of ['wallets', 'heroes', 'approval_requests', 'parent_sessions']) {
    assert.deepEqual(await ids(name), [], `${name} is not copied`);
  }
  console.log('  ✅ apply copies the household, its lists, members and PIN, and nothing from the ledger');

  // 3. Source untouched
  assert.equal(await snapshotTree(src), before, 'the source household is unchanged');
  console.log('  ✅ the source household is left exactly as it was');

  // 4. Refusals
  await assert.rejects(copyHousehold(db, FROM, TO, { apply: true }), /already exists/);
  await assert.rejects(copyHousehold(db, FROM, TO), /already exists/, 'even a dry run says the target is taken');
  await assert.rejects(copyHousehold(db, FROM, FROM, { apply: true }), /different/);
  await assert.rejects(copyHousehold(db, FROM, 'bad code!', { apply: true }), /Invalid household code/);
  await assert.rejects(copyHousehold(db, 'NOPE0000', 'NEWCODE1', { apply: true }), /not found/);
  console.log('  ✅ refuses an existing target, the same code, a bad code and a missing source');

  // 5. Practice run on the copy
  const seeded = await seedHousehold(db, TO, { apply: true });
  assert.ok(seeded, 'seed ran on the copy');
  const plan = await backfillHousehold(db, TO, { mode: 'dry-run' });
  assert.equal(plan.heroCount, 2);
  assert.equal(plan.joinedMembersCount, 1);
  await backfillHousehold(db, TO, { mode: 'freeze' });
  const cut = await backfillHousehold(db, TO, { mode: 'cutover', nowMs: Date.now() + 61_000 });
  assert.equal(cut.newLedgerMode, 'authoritative');
  const wA = (await dst.collection('wallets').doc('hero_a').get()).data();
  assert.equal(wA.balances.HABIT_TOKENS, 420, 'the copy\'s wallet starts from the copied balance');
  assert.equal((await src.get()).data().ledgerMode, 'legacy', 'the real household stays in legacy mode');
  assert.equal(await snapshotTree(src), before, 'the practice run never touches the source');
  console.log('  ✅ seed → freeze → cutover runs on the copy and leaves the source alone');

  for (const ref of [src, dst]) await db.recursiveDelete(ref);
  console.log('🎉 Household copy suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Household copy suite failed:', err);
  process.exit(1);
});
