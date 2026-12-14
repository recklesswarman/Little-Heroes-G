/**
 * scratch/verify_ledger_restore_snapshot.mjs
 *
 * Emulator rehearsal for scripts/ledger/restore_from_snapshot.mjs:
 * 1. Seeds a legacy household with levels, pets, pet maps, HQ, a pending approval and a PIN.
 * 2. Runs the real backfill --freeze and --cutover.
 * 3. Simulates post-cutover drift: a non-ledger household edit and a stale hero copy.
 * 4. Dry run: no writes, report shows snapshot values vs current wallets.
 * 5. Apply: ledger keys equal the snapshot, fields are stamped, PIN is back, mode is legacy,
 *    the non-ledger edit survives, a backup doc exists, ledger subcollections are untouched.
 * 6. A legacy parent device can write the household again under firestore.rules.
 */

import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

import { backfillHousehold } from '../scripts/ledger/backfill.mjs';
import { restoreFromSnapshot, buildRestorePatch, RESTORED_KEYS } from '../scripts/ledger/restore_from_snapshot.mjs';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ID = 'little-heroes-quest-8842';
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const [HOST, PORT_STR] = EMULATOR_HOST.split(':');
const PORT = Number(PORT_STR) || 8080;
const CODE = 'RESTORE5';

const LEGACY_HEROES = [
  {
    id: 'hero_a', name: 'Kid A', avatar: 'a_v1', coins: 340, points: 75, xp: 60, level: 7, xpNext: 400,
    sparks: 44, activePetId: '3', unlockedPetIds: ['1', '3', '5'], fieldStamps: { coins: 1000, level: 1000 }
  },
  {
    id: 'hero_b', name: 'Kid B', avatar: 'b_v1', coins: 90, points: 20, xp: 15, level: 4, xpNext: 250,
    sparks: 8, activePetId: '2', unlockedPetIds: ['2'], fieldStamps: {}
  }
];

function pureChecks() {
  const now = 1_800_000_000_000;
  const snap = {
    heroes: [{ id: 'h', coins: 5, level: 3 }],
    stateSnapshot: { heroes: [{ id: 'h', coins: 5 }], parentSettings: { pin: '4321' } },
    parentSettings: { pin: '4321' }
  };
  const current = {
    heroes: [{ id: 'h', coins: 0, level: 1 }],
    stateSnapshot: { tasks: ['keep'], heroes: [] },
    parentSettings: { pinLockEnabled: true, fieldStamps: { pinLockEnabled: 5 } }
  };
  const patch = buildRestorePatch(snap, current, now);
  assert.equal(patch.heroes[0].coins, 5);
  assert.equal(patch.heroes[0].fieldStamps.coins, now);
  assert.equal(patch.heroes[0].fieldStamps.level, now);
  assert.deepEqual(patch.stateSnapshot.tasks, ['keep'], 'non-ledger stateSnapshot keys are kept');
  assert.equal(patch.stateSnapshot.heroes[0].coins, 5);
  assert.equal(patch.parentSettings.pin, '4321');
  assert.equal(patch.parentSettings.pinLockEnabled, true, 'other parent settings are kept');
  assert.equal(patch.parentSettings.fieldStamps.pin, now);
  assert.equal(patch.parentSettings.fieldStamps.pinLockEnabled, 5);
  assert.equal(patch.stateSnapshot.parentSettings.pin, '4321');
  assert.equal(patch.ledgerMode, 'legacy');
  assert.ok(!('tasks' in patch), 'only ledger keys, stateSnapshot, parentSettings and ledgerMode are written');
  console.log('  ✅ buildRestorePatch pure checks');
}

async function run() {
  console.log(`🧪 Running snapshot restore rehearsal against ${HOST}:${PORT}...`);
  pureChecks();

  const rules = fs.readFileSync(path.join(REPO_ROOT, 'firestore.rules'), 'utf8');
  const testEnv = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { host: HOST, port: PORT, rules } });
  await testEnv.clearFirestore();
  process.env.FIRESTORE_EMULATOR_HOST = `${HOST}:${PORT}`;
  const adminApp = getApps().length > 0 ? getApps()[0] : initializeApp({ projectId: PROJECT_ID });
  const db = getFirestore(adminApp);
  const hRef = db.collection('households').doc(CODE);

  try {
    const seed = {
      syncCode: CODE,
      ledgerMode: 'legacy',
      parentUids: [],
      parentSettings: { pin: '2468', pinLockEnabled: true },
      stateSnapshot: {
        parentSettings: { pin: '2468', pinLockEnabled: true },
        heroes: LEGACY_HEROES,
        petSparkMap: { hero_a: { 3: 12 } },
        tasks: ['brush_teeth']
      },
      heroes: LEGACY_HEROES,
      selectedHero: LEGACY_HEROES[0],
      petXpMap: { hero_a: { 1: 30, 3: 80 } },
      petLevelMap: { hero_a: { 1: 2, 3: 4 } },
      heroHQ: { themeId: 'space', furnitureOwners: { rocket_bed: 'hero_a' }, unlockedFurnitureIds: ['rocket_bed'] },
      pendingApprovals: [{ id: 'appr_1', kidId: 'hero_b', type: 'task_point_approval', taskId: 'make_bed', pendingPoints: 5, status: 'pending' }],
      resolvedApprovals: [{ id: 'appr_0', status: 'approved' }],
      mealPlan: { monday: 'tacos' }
    };
    await hRef.set(seed);

    await backfillHousehold(db, CODE, { mode: 'freeze' });
    await backfillHousehold(db, CODE, { mode: 'cutover', skipFreezeWait: true });
    const afterCutover = (await hRef.get()).data();
    assert.equal(afterCutover.ledgerMode, 'authoritative');
    assert.equal(afterCutover.parentSettings?.pin, undefined, 'cutover removed the plain PIN');

    // Post-cutover drift: a non-ledger edit and a stale/wrong hero copy on the doc.
    await hRef.update({
      mealPlan: { monday: 'pasta' },
      heroes: [{ ...LEGACY_HEROES[0], level: 1, coins: 0, unlockedPetIds: [] }, LEGACY_HEROES[1]]
    });
    const walletsBefore = (await hRef.collection('wallets').get()).docs.map((d) => [d.id, d.data()]);
    const txnCountBefore = (await hRef.collection('ledger_transactions').get()).size;

    // Dry run
    const dry = await restoreFromSnapshot(db, CODE);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.heroCount, 2);
    const a = dry.heroes.find((h) => h.id === 'hero_a');
    assert.equal(a.restoreTo.level, 7);
    assert.equal(a.restoreTo.pets, 3);
    assert.ok(a.ledgerWalletNow.heroLevel >= 1, 'report shows the current wallet level');
    assert.equal(dry.pinRestored, true);
    assert.equal(dry.pendingApprovalsToRestore, 1);
    assert.equal(dry.postCutoverLedgerActivity.count, 0);
    assert.equal((await hRef.get()).data().ledgerMode, 'authoritative', 'dry run must not write');
    console.log('  ✅ dry run reports snapshot vs wallets and writes nothing');

    // Apply
    const nowMs = Date.now();
    const res = await restoreFromSnapshot(db, CODE, { apply: true, nowMs });
    assert.equal(res.applied, true);
    const restored = (await hRef.get()).data();
    const snapData = (await hRef.collection('private').doc('preCutoverSnapshot').get()).data().data;

    assert.equal(restored.ledgerMode, 'legacy');
    for (const key of RESTORED_KEYS) {
      if (snapData[key] === undefined) continue;
      const strip = (v) => JSON.parse(JSON.stringify(v, (k, val) => (k === 'fieldStamps' ? undefined : val)));
      assert.deepEqual(strip(restored[key]), strip(snapData[key]), `${key} equals the snapshot`);
    }
    const ra = restored.heroes.find((h) => h.id === 'hero_a');
    assert.equal(ra.level, 7);
    assert.deepEqual(ra.unlockedPetIds, ['1', '3', '5']);
    assert.equal(ra.fieldStamps.coins, nowMs);
    assert.equal(ra.fieldStamps.level, nowMs);
    assert.equal(restored.parentSettings.pin, '2468');
    assert.equal(restored.parentSettings.fieldStamps.pin, nowMs);
    assert.equal(restored.stateSnapshot.parentSettings.pin, '2468');
    assert.deepEqual(restored.stateSnapshot.petSparkMap, { hero_a: { 3: 12 } });
    assert.deepEqual(restored.stateSnapshot.tasks, ['brush_teeth']);
    assert.deepEqual(restored.mealPlan, { monday: 'pasta' }, 'non-ledger edits after cutover are kept');
    console.log('  ✅ apply restores snapshot balances, levels, pets, PIN and legacy mode');

    const backup = await hRef.collection('private').doc(res.backupDoc.split('/')[1]).get();
    assert.ok(backup.exists);
    assert.equal(backup.data().data.ledgerMode, 'authoritative');
    const walletsAfter = (await hRef.collection('wallets').get()).docs.map((d) => [d.id, d.data()]);
    assert.deepEqual(walletsAfter, walletsBefore, 'wallets untouched');
    assert.equal((await hRef.collection('ledger_transactions').get()).size, txnCountBefore, 'transactions untouched');
    console.log('  ✅ backup written; ledger subcollections left for audit');

    // A legacy device (anonymous tablet, member of the household) can push balances again.
    const members = await hRef.collection('members').get();
    const anonUid = 'anon_tablet';
    if (!members.docs.some((d) => d.id === anonUid)) {
      await hRef.collection('members').doc(anonUid).set({ uid: anonUid, role: 'device', joinedAt: new Date() });
    }
    const tablet = testEnv.authenticatedContext(anonUid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertSucceeds(setDoc(doc(tablet, 'households', CODE), {
      heroes: restored.heroes.map((h) => (h.id === 'hero_b' ? { ...h, coins: 95 } : h))
    }, { merge: true }));
    console.log('  ✅ legacy device writes are accepted again after restore');

    console.log('🎉 Snapshot restore rehearsal passed.');
  } finally {
    await testEnv.cleanup();
  }
}

run().catch((err) => {
  console.error('❌ Snapshot restore rehearsal failed:', err);
  process.exit(1);
});
