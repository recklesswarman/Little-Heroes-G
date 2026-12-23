/**
 * scratch/verify_household_admin_reader.mjs
 *
 * Emulator checks for the Pi's Admin SDK household reader (server/householdReader.js,
 * server/adminFirestore.js):
 *   - fetchHousehold/updateHouseholdField use the Admin SDK when it has credentials and the
 *     REST reader otherwise (or when a test passes its own fetch).
 *   - The Admin reader returns the same store shape as the REST reader (top-level fields win,
 *     Timestamps become ISO strings).
 *   - A household back in legacy mode keeps its own balances even if an old walletSummary
 *     from an earlier cutover is still there; an authoritative one shows the summary.
 *   - It reads a household locked with strictMemberReads, and the meal planner's write lands.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { adminReaderEnabled, getAdminDb, resetAdminDbForTests } from '../server/adminFirestore.js';
import { fetchHousehold, updateHouseholdField, householdStateFromDoc, encodeFields } from '../server/householdReader.js';

const PROJECT_ID = 'little-heroes-quest-8842';
const CODE = 'ADMINREAD1';

async function run() {
  console.log('🧪 Running household Admin reader suite...');

  // --- When the Admin SDK is used ---
  assert.equal(adminReaderEnabled({}), false, 'no credentials: REST');
  assert.equal(adminReaderEnabled({ GOOGLE_APPLICATION_CREDENTIALS: '/home/pi/key.json' }), true, 'key file: Admin');
  assert.equal(adminReaderEnabled({ HOUSEHOLD_READER: 'admin' }), true, 'built-in credentials: Admin');
  assert.equal(adminReaderEnabled({ HOUSEHOLD_READER: 'rest', GOOGLE_APPLICATION_CREDENTIALS: '/k.json' }), false, 'rest forces REST');
  assert.equal(await getAdminDb({}), null, 'no Admin Firestore without credentials');
  console.log('  ✅ Admin SDK only with credentials; HOUSEHOLD_READER overrides');

  resetAdminDbForTests();
  const env = { HOUSEHOLD_READER: 'admin', VITE_FIREBASE_PROJECT_ID: PROJECT_ID };
  const adminDb = await getAdminDb(env);
  assert.ok(adminDb, 'Admin Firestore created');
  assert.equal(await getAdminDb(env), adminDb, 'reused');

  const { Timestamp } = await import('firebase-admin/firestore');
  const hRef = adminDb.collection('households').doc(CODE);
  const legacyDoc = {
    ledgerMode: 'legacy',
    strictMemberReads: true,
    updatedAt: Timestamp.fromMillis(Date.parse('2026-11-29T12:00:00.000Z')),
    heroes: [{ id: 'hero_a', name: 'Hero A', coins: 120, points: 40, level: 3 }],
    taskForest: [],
    stateSnapshot: {
      heroes: [{ id: 'hero_a', name: 'Old', coins: 1 }],
      taskForest: [{ id: 'clean_room', title: 'Clean Room' }],
      mealPlan: { monday: 'Tacos' }
    }
  };
  await hRef.set(legacyDoc);
  // An old summary from an earlier cutover that was rolled back.
  await hRef.collection('public').doc('walletSummary').set({ heroes: { hero_a: { coins: 999, points: 999, xp: 0, level: 9 } } });

  // --- Same shape as REST ---
  const viaAdmin = await fetchHousehold(CODE, { env });
  const restDoc = { fields: encodeFields({ ...legacyDoc, updatedAt: '2026-11-29T12:00:00.000Z' }) };
  const viaRest = householdStateFromDoc(restDoc);
  assert.deepEqual(viaAdmin, viaRest, 'Admin and REST readers agree');
  assert.equal(viaAdmin.updatedAt, '2026-11-29T12:00:00.000Z', 'Timestamps become ISO strings');
  assert.equal(viaAdmin.taskForest.length, 1, 'an empty top-level list does not hide the snapshot copy');
  console.log('  ✅ Admin reader returns the REST reader\'s store shape');

  // --- Legacy keeps its own balances; authoritative shows the summary ---
  assert.equal(viaAdmin.heroes[0].coins, 120, 'legacy household ignores a stale walletSummary');
  await hRef.update({ ledgerMode: 'authoritative' });
  const auth = await fetchHousehold(CODE, { env });
  assert.equal(auth.heroes[0].coins, 999, 'authoritative household shows walletSummary');
  await hRef.update({ ledgerMode: 'legacy' });
  console.log('  ✅ walletSummary only overlays balances on an authoritative household');

  // --- A stand-in fetch keeps tests on REST ---
  let restCalls = 0;
  const fakeFetch = async () => { restCalls++; return { ok: true, json: async () => restDoc }; };
  const rest = await fetchHousehold(CODE, { env, fetchImpl: fakeFetch, config: { projectId: PROJECT_ID, apiKey: '', databaseId: '(default)' } });
  assert.equal(restCalls, 2, 'stand-in fetch uses REST (root + speculative walletSummary)');
  assert.equal(rest.heroes[0].coins, 120);
  console.log('  ✅ a stand-in fetch still uses the REST reader');

  // --- Meal planner write on a locked household ---
  let seenState = null;
  await updateHouseholdField(CODE, 'stateSnapshot.mealPlan', (cur, state) => {
    seenState = state;
    return { ...(cur || {}), tuesday: 'Dino Pasta' };
  }, { env, extra: { lastWriterSessionId: 'meals-api' } });
  const after = (await hRef.get()).data();
  assert.deepEqual(after.stateSnapshot.mealPlan, { monday: 'Tacos', tuesday: 'Dino Pasta' });
  assert.equal(after.lastWriterSessionId, 'meals-api');
  assert.equal(seenState.heroes[0].coins, 120, 'update gets the household in store shape');
  assert.equal(after.strictMemberReads, true);
  console.log('  ✅ meal planner write lands on a locked household');

  // --- Scoped reads & time-bounded task_logs range query against real Firestore emulator ---
  await hRef.update({ ledgerMode: 'authoritative' });
  await hRef.collection('tasks').doc('t1').set({ title: 'Subcollection Task' });
  await hRef.collection('bedtime_stories').doc('s1').set({ title: 'Secret Bedtime Story' });
  await hRef.collection('task_logs').doc('old_log').set({ heroId: 'hero_a', taskId: 't1', completedAt: '2026-10-01T10:00:00.000Z' });
  await hRef.collection('task_logs').doc('new_log').set({ heroId: 'hero_a', taskId: 't1', completedAt: '2026-11-29T10:00:00.000Z' });

  const rootOnly = await fetchHousehold(CODE, { env, includeWalletSummary: false, subcollections: [] });
  assert.equal(rootOnly.heroes[0].coins, 120, 'includeWalletSummary: false skips walletSummary even in authoritative mode');
  assert.equal(rootOnly.bedtimeStoryLibrary, undefined, 'subcollections: [] skips bedtime_stories');
  assert.equal(rootOnly.taskForest[0].id, 'clean_room', 'subcollections: [] skips tasks subcollection');

  const bounded = await fetchHousehold(CODE, {
    env,
    includeWalletSummary: true,
    subcollections: ['tasks', 'task_logs'],
    taskLogsSince: '2026-11-20T00:00:00.000Z'
  });
  assert.equal(bounded.heroes[0].coins, 999, 'includeWalletSummary: true overlays walletSummary');
  assert.equal(bounded.taskForest.length, 1);
  assert.equal(bounded.taskForest[0].id, 't1');
  assert.equal(bounded.bedtimeStoryLibrary, undefined, 'bedtime_stories skipped when not requested');
  assert.equal(bounded.taskCompletionLogs.length, 1, 'where(completedAt >= cutoff) returns only recent logs');
  assert.equal(bounded.taskCompletionLogs[0].id, 'new_log');
  console.log('  ✅ scoped reads and time-bounded task_logs queries work on Firestore emulator');

  console.log('🎉 Household Admin reader suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Household Admin reader suite failed:', err);
  process.exit(1);
});
