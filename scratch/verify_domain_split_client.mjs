/**
 * scratch/verify_domain_split_client.mjs
 *
 * Phase 5 client checks (no emulator): on a household split into subcollections, the
 * household push removes the old chore, habit, log and story copies from the doc, and a
 * household doc snapshot never puts its stale copies into the store. On a household that
 * isn't split, nothing changes.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { firestoreSync, stripDomainLists } from '../src/services/firestoreSyncService.js';

const isDelete = (v) => Boolean(v && typeof v === 'object' && (v._methodName === 'deleteField' || v.__op === 'deleteField'));

async function run() {
  console.log('🧪 Running domain split client suite...');

  // --- Snapshot stripping ---
  const cloud = {
    taskForest: [{ id: 'old' }], habitIslands: [{ id: 'old' }], taskCompletionLogs: [{ id: 'old' }],
    mealPlan: { monday: 'Tacos' },
    stateSnapshot: { taskForest: [{ id: 'old' }], bedtimeStoryLibrary: [{ id: 'old' }], gameProgress: { a: 1 } }
  };
  stripDomainLists(cloud);
  assert.equal('taskForest' in cloud, false);
  assert.equal('habitIslands' in cloud, false);
  assert.equal('taskCompletionLogs' in cloud, false);
  assert.equal('taskForest' in cloud.stateSnapshot, false);
  assert.equal('bedtimeStoryLibrary' in cloud.stateSnapshot, false);
  assert.deepEqual(cloud.mealPlan, { monday: 'Tacos' }, 'other fields kept');
  assert.deepEqual(cloud.stateSnapshot.gameProgress, { a: 1 });
  console.log('  ✅ a split household\'s doc snapshot drops the stale list copies');

  // --- Push payload ---
  const state = store.getState();
  state.household = { ...(state.household || {}), syncCode: 'SPLITCLI1' };
  state.taskForest = [{ id: 'clean_room', title: 'Clean Room' }];
  state.habitIslands = [{ id: 'drink_water' }];
  state.bedtimeStoryLibrary = [{ id: 'story_1', title: 'Nap' }];
  firestoreSync.currentCode = 'SPLITCLI1';
  firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });
  const origSetDoc = firestoreSync._setDoc;
  let payload = null;
  firestoreSync._setDoc = async (_ref, p) => { payload = p; };
  localStorage.removeItem('firestore_quota_exhausted_until');
  try {
    firestoreSync.domainSplit = false;
    await firestoreSync._doPush();
    assert.ok(payload, 'pushed');
    assert.equal(payload.taskForest[0].id, 'clean_room', 'not split: chores still in the doc');
    assert.equal(payload.stateSnapshot.bedtimeStoryLibrary[0].id, 'story_1');

    payload = null;
    firestoreSync.domainSplit = true;
    await firestoreSync._doPush();
    assert.ok(payload, 'pushed');
    for (const key of ['taskForest', 'habitIslands', 'taskCompletionLogs']) {
      assert.ok(isDelete(payload[key]), `split: top-level ${key} removed`);
    }
    for (const key of ['taskForest', 'habitIslands', 'taskCompletionLogs', 'bedtimeStoryLibrary']) {
      assert.ok(isDelete(payload.stateSnapshot[key]), `split: stateSnapshot.${key} removed`);
    }
    assert.ok(payload.parentSettings, 'the rest of the doc still pushes');
    console.log('  ✅ a split household\'s push removes the list copies from the doc');
  } finally {
    firestoreSync._setDoc = origSetDoc;
    firestoreSync.domainSplit = false;
  }

  console.log('🎉 Domain split client suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Domain split client suite failed:', err);
  process.exit(1);
});
