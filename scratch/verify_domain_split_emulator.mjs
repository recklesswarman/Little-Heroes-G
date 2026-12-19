/**
 * scratch/verify_domain_split_emulator.mjs
 *
 * Phase 5 emulator checks for moving chores, habits, task logs and bedtime stories into
 * subcollections:
 *   1. split_domains.mjs: a dry run writes nothing; --apply backs the lists up, writes one
 *      doc per item (in order), sets domainSyncMode, and leaves balances and ledgerMode alone.
 *   2. Rules: a device can't set or clear domainSyncMode; members read and write the lists.
 *   3. The app's sync (src/services/domainSyncService.js) on a member device: the first
 *      snapshot fills the device's lists, its edits and deletes are written per item, and
 *      another device's edit arrives without undoing this device's unsaved one.
 *   4. The Pi's Admin reader shows the split lists.
 *   5. --rollback puts the lists back in the household doc and clears the mode.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import './setup_mock_env.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, collection, getDocs, setDoc, updateDoc, deleteField } from 'firebase/firestore';

import { splitDomains, rollbackSplit } from '../scripts/ledger/split_domains.mjs';
import { fetchHouseholdWithAdmin } from '../server/householdReader.js';
import * as domainSync from '../src/services/domainSyncService.js';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ID = 'little-heroes-quest-8842';
const [HOST, PORT_STR] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const CODE = 'SPLITTEST1';
const DEVICE_A = 'tablet_a';
const DEVICE_B = 'tablet_b';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await wait(100); }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function run() {
  console.log('🧪 Running domain split emulator suite...');
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: HOST, port: Number(PORT_STR) || 8080, rules: fs.readFileSync(path.join(REPO_ROOT, 'firestore.rules'), 'utf8') }
  });
  await testEnv.clearFirestore();
  const app = getApps().find((a) => a.name === 'split-admin') || initializeApp({ projectId: PROJECT_ID }, 'split-admin');
  const adminDb = getFirestore(app);
  const hRef = adminDb.collection('households').doc(CODE);

  try {
    const taskForest = [{ id: 'clean_room', title: 'Clean Room', coins: 40 }, { id: 'homework', title: 'Homework', coins: 50 }];
    const habitIslands = [{ id: 'drink_water', title: 'Water' }];
    const logs = Array.from({ length: 5 }, (_, i) => ({ id: `log_${i}`, taskId: 'clean_room', status: 'pending', completedAt: `2026-11-2${i}T10:00:00.000Z` }));
    const stories = [{ id: 'story_1', title: 'Dragon Nap', pages: [{ text: 'Once upon a time' }] }];
    await hRef.set({
      syncCode: CODE,
      ledgerMode: 'legacy',
      heroes: [{ id: 'hero_a', name: 'Hero A', coins: 120, points: 40 }],
      taskForest,
      habitIslands,
      taskCompletionLogs: logs,
      stateSnapshot: { taskForest, habitIslands, bedtimeStoryLibrary: stories, mealPlan: { monday: 'Tacos' } }
    });
    for (const uid of [DEVICE_A, DEVICE_B]) {
      await hRef.collection('members').doc(uid).set({ uid, role: 'device', joinedAt: new Date().toISOString() });
    }

    // --- 1. Split script ---
    const dry = await splitDomains(adminDb, CODE);
    assert.equal(dry.applied, false);
    assert.deepEqual(dry.counts, { tasks: 2, habits: 1, task_logs: 5, bedtime_stories: 1 });
    assert.equal((await hRef.collection('tasks').get()).size, 0, 'dry run writes nothing');
    assert.equal((await hRef.get()).data().domainSyncMode, undefined);

    const applied = await splitDomains(adminDb, CODE, { apply: true });
    assert.equal(applied.applied, true);
    const after = (await hRef.get()).data();
    assert.equal(after.domainSyncMode, 'subcollections');
    assert.equal(after.ledgerMode, 'legacy', 'ledger mode untouched');
    assert.equal(after.heroes[0].coins, 120, 'balances untouched');
    assert.ok((await hRef.collection('private').doc('preSplitDomains').get()).exists, 'lists backed up');
    const homework = (await hRef.collection('tasks').doc('homework').get()).data();
    assert.equal(homework.title, 'Homework');
    assert.equal(homework._sortIndex, 1, 'chore order kept');
    assert.equal((await hRef.collection('task_logs').get()).size, 5);
    assert.equal((await hRef.collection('bedtime_stories').doc('story_1').get()).data().title, 'Dragon Nap');
    assert.equal((await splitDomains(adminDb, CODE, { apply: true })).applied, false, 'a second run does nothing');
    console.log('  ✅ split script: dry run, backup, one doc per item in order, idempotent');

    // --- 2. Rules ---
    const dbA = testEnv.authenticatedContext(DEVICE_A).firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();
    await assertFails(updateDoc(doc(dbA, 'households', CODE), { domainSyncMode: deleteField() }));
    await assertFails(updateDoc(doc(dbA, 'households', CODE), { domainSyncMode: 'documents' }));
    await assertSucceeds(setDoc(doc(dbA, 'households', CODE, 'tasks', 'probe'), { id: 'probe' }));
    await assertFails(setDoc(doc(outsider, 'households', CODE, 'tasks', 'evil'), { id: 'evil' }));
    await adminDb.doc(`households/${CODE}/tasks/probe`).delete();
    // A device's next save removes the old copies from the household doc.
    await assertSucceeds(updateDoc(doc(dbA, 'households', CODE), {
      taskForest: deleteField(), habitIslands: deleteField(), taskCompletionLogs: deleteField(),
      'stateSnapshot.taskForest': deleteField(), 'stateSnapshot.habitIslands': deleteField(),
      'stateSnapshot.bedtimeStoryLibrary': deleteField(), lastWriterDeviceId: DEVICE_A
    }));
    const slim = (await hRef.get()).data();
    assert.equal('taskForest' in slim, false);
    assert.equal('bedtimeStoryLibrary' in slim.stateSnapshot, false);
    assert.equal(slim.stateSnapshot.mealPlan.monday, 'Tacos');
    console.log('  ✅ rules: domainSyncMode is server-only; lists are member-only; a device can drop the doc copies');

    // --- 3. The app's sync on device A ---
    const state = { taskForest: [{ id: 'old_local', title: 'Stale' }], habitIslands: [], taskCompletionLogs: [], bedtimeStoryLibrary: [] };
    const applyList = ({ stateKey, items }) => { state[stateKey] = items; };
    const unsub = domainSync.subscribe(applyList);
    assert.equal(domainSync.start(CODE, dbA, { getState: () => state }), true);
    await until(() => state.taskForest.length === 2 && state.taskCompletionLogs.length === 5, 'first eager snapshot');
    assert.equal(state.bedtimeStoryLibrary.length, 0, 'bedtime_stories is deferred at boot');
    assert.equal(domainSync.ensureDomainAttached('bedtime_stories'), true, 'attach bedtime_stories on demand');
    await until(() => state.bedtimeStoryLibrary.length === 1, 'bedtime_stories first snapshot');
    assert.deepEqual(state.taskForest.map((t) => t.id), ['clean_room', 'homework'], 'the cloud replaces a stale local copy');
    assert.equal('_sortIndex' in state.taskForest[0], false);
    assert.equal((await domainSync.pushDomains(state)).written, 0, 'nothing to write after the first snapshot');

    // Edit one chore, add one, delete one; approve a log.
    state.taskForest = [{ id: 'clean_room', title: 'Clean Room!', coins: 40 }, { id: 'feed_fish', title: 'Feed Fish' }];
    state.taskCompletionLogs = state.taskCompletionLogs.map((l) => (l.id === 'log_4' ? { ...l, status: 'approved' } : l));
    const res = await domainSync.pushDomains(state);
    assert.deepEqual(res, { written: 3, deleted: 1 }, 'edited, new, moved-up log... only what changed');
    assert.equal((await hRef.collection('tasks').doc('clean_room').get()).data().title, 'Clean Room!');
    assert.equal((await hRef.collection('tasks').doc('homework').get()).exists, false, 'deleted chore removed');
    assert.equal((await hRef.collection('tasks').doc('feed_fish').get()).data()._sortIndex, 1);
    assert.equal((await hRef.collection('task_logs').doc('log_4').get()).data().status, 'approved');

    // Device A edits Feed Fish (not written yet) while device B renames Clean Room.
    state.taskForest = state.taskForest.map((t) => (t.id === 'feed_fish' ? { ...t, title: 'Feed Fish (A)' } : t));
    const dbB = testEnv.authenticatedContext(DEVICE_B).firestore();
    await setDoc(doc(dbB, 'households', CODE, 'tasks', 'clean_room'), { id: 'clean_room', title: 'Tidy Room (B)', coins: 40, _sortIndex: 0 });
    await until(() => state.taskForest[0]?.title === 'Tidy Room (B)', 'device B edit arrives');
    assert.equal(state.taskForest[1].title, 'Feed Fish (A)', 'device A\'s unsaved edit survives the snapshot');
    await domainSync.pushDomains(state);
    assert.equal((await hRef.collection('tasks').doc('feed_fish').get()).data().title, 'Feed Fish (A)');
    console.log('  ✅ app sync: first snapshot, per-item writes and deletes, concurrent edits both kept');

    domainSync.stop();
    unsub();

    // --- 4. Pi reader ---
    const pi = await fetchHouseholdWithAdmin(adminDb, CODE);
    assert.deepEqual(pi.taskForest.map((t) => t.title).sort(), ['Feed Fish (A)', 'Tidy Room (B)']);
    assert.equal(pi.bedtimeStoryLibrary.length, 1);
    console.log('  ✅ Pi Admin reader shows the split lists');

    // --- 5. Rollback ---
    const rb = await rollbackSplit(adminDb, CODE);
    assert.equal(rb.rolledBack, true);
    const back = (await hRef.get()).data();
    assert.equal(back.domainSyncMode, undefined, 'mode cleared');
    assert.deepEqual(back.taskForest.map((t) => t.id), ['clean_room', 'feed_fish'], 'chores back in order');
    assert.deepEqual(back.stateSnapshot.taskForest.map((t) => t.id), ['clean_room', 'feed_fish']);
    assert.equal(back.stateSnapshot.bedtimeStoryLibrary[0].title, 'Dragon Nap');
    assert.equal(back.taskCompletionLogs.length, 5);
    assert.equal(back.taskCompletionLogs[0].id, 'log_4', 'newest log first');
    assert.equal('_sortIndex' in back.taskForest[0], false);
    assert.equal(back.stateSnapshot.mealPlan.monday, 'Tacos', 'other fields untouched');
    assert.equal((await hRef.collection('tasks').get()).size, 0, 'subcollection docs removed');
    assert.ok((await hRef.collection('private').doc('preRollbackDomains').get()).exists, 'backed up first');
    console.log('  ✅ rollback puts the lists back and clears the mode');

    // --- 6. Bounded task_logs listener with 1,000 documents ---
    const BOUND_CODE = 'BOUNDLOG1';
    const boundRef = adminDb.collection('households').doc(BOUND_CODE);
    await boundRef.set({ syncCode: BOUND_CODE, domainSyncMode: 'subcollections' });
    await boundRef.collection('members').doc(DEVICE_A).set({ uid: DEVICE_A, role: 'device', joinedAt: new Date().toISOString() });
    const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
    const totalLogs = 1000;
    for (let startIdx = 0; startIdx < totalLogs; startIdx += 400) {
      const batch = adminDb.batch();
      const endIdx = Math.min(startIdx + 400, totalLogs);
      for (let i = startIdx; i < endIdx; i++) {
        const id = `log_${String(i).padStart(4, '0')}`;
        const ms = baseMs + i * 60_000;
        batch.set(boundRef.collection('task_logs').doc(id), {
          id,
          taskId: 'clean_room',
          status: 'pending',
          timestamp: ms,
          completedAt: new Date(ms).toISOString()
        });
      }
      await batch.commit();
    }

    // Unbounded read sees all 1,000 documents; bounded domainSync listener receives only newest LOG_LIMIT (300).
    const unboundedSnap = await getDocs(collection(dbA, 'households', BOUND_CODE, 'task_logs'));
    assert.equal(unboundedSnap.size, totalLogs, 'unbounded collection read fetches all 1,000 docs');

    const boundState = { taskForest: [], habitIslands: [], taskCompletionLogs: [], bedtimeStoryLibrary: [] };
    const unsubBound = domainSync.subscribe(({ stateKey, items }) => { boundState[stateKey] = items; });
    try {
      assert.equal(domainSync.start(BOUND_CODE, dbA, { getState: () => boundState }), true);
      await until(() => boundState.taskCompletionLogs.length === domainSync.LOG_LIMIT, 'bounded 300 task_logs snapshot');
      assert.equal(boundState.taskCompletionLogs.length, 300);
      assert.equal(boundState.taskCompletionLogs[0].id, 'log_0999', 'newest log first');
      assert.equal(boundState.taskCompletionLogs[299].id, 'log_0700', '300th newest log last');

      // Live update on a recent log within the newest 300 arrives via the bounded listener
      await boundRef.collection('task_logs').doc('log_0999').update({ status: 'approved' });
      await until(() => boundState.taskCompletionLogs[0]?.status === 'approved', 'live approval arrives on bounded listener');
    } finally {
      domainSync.stop();
      unsubBound();
    }
    console.log('  ✅ bounded task_logs emulator check: 300 newest docs synced out of 1,000');

    console.log('🎉 Domain split emulator suite passed.');
  } finally {
    domainSync.stop();
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Domain split emulator suite failed:', err);
  process.exit(1);
});
