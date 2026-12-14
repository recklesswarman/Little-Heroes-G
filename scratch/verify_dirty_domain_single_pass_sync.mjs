/**
 * scratch/verify_dirty_domain_single_pass_sync.mjs
 *
 * Verifies dirty-domain tracking, scoped snapshot write-backs, single-pass
 * prepareDomainItem, and fitStoryInDoc fast paths.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import {
  planDomainWrites,
  mergeRemoteDomain,
  contentKey,
  fitStoryInDoc,
  stripStoryImages,
  prepareDomainItem,
  DOMAIN_SUBCOLLECTIONS
} from '../shared/domainSync.js';
import { store } from '../src/state/store.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { runInShadow } from '../src/services/ledgerShadow.js';

const agreed = (domain, items) => {
  const synced = new Map();
  const syncedSort = new Map();
  items.forEach((it, i) => {
    synced.set(String(it.id), contentKey(domain, it));
    syncedSort.set(String(it.id), i);
  });
  return { synced, syncedSort };
};

const remoteOf = (items) =>
  items.map((it, i) => ({ ...it, id: String(it.id), _sortIndex: i, _domainUpdatedAt: '2026-12-09T00:00:00Z' }));

async function run() {
  console.log('🧪 Running dirty-domain single-pass sync suite...');

  // -------------------------------------------------------------------------
  // 1. fitStoryInDoc fast-path & equivalence for small, borderline, oversized
  // -------------------------------------------------------------------------
  {
    const origStringify = JSON.stringify;
    let stringifyCalls = 0;
    JSON.stringify = (...args) => {
      stringifyCalls++;
      return origStringify(...args);
    };
    try {
      // No inline images: returns immediately with ZERO JSON.stringify calls.
      const textOnly = { id: 's_text', title: 'Moonlight', pages: [{ text: 'Hello world' }], acts: [{ text: 'Act 1', imageUrl: 'https://cdn.example.com/a.png' }] };
      stringifyCalls = 0;
      const resText = fitStoryInDoc(textOnly);
      assert.equal(resText, textOnly, 'text-only story returned unchanged');
      assert.equal(stringifyCalls, 0, 'text-only story skips JSON.stringify');

      // Oversized inline images (> 900,000 bytes): strips images with ZERO JSON.stringify calls.
      const bigImg = 'data:image/jpeg;base64,' + 'A'.repeat(460_000);
      const oversized = { id: 's_big', title: 'Dragon', coverImage: bigImg, acts: [{ text: 'Once', imageUrl: bigImg }] };
      stringifyCalls = 0;
      const resBig = fitStoryInDoc(oversized);
      assert.equal(stringifyCalls, 0, 'oversized inline-image story skips JSON.stringify');
      assert.deepEqual(resBig, stripStoryImages(oversized), 'oversized story strips inline images identically');
      assert.equal(resBig.acts[0].text, 'Once', 'oversized story keeps text');

      // Small illustrated story: keeps images (runs JSON.stringify once).
      const small = { id: 's_small', title: 'Tiny', pages: [{ text: 'Hi', image: 'data:image/png;base64,AAAA' }] };
      stringifyCalls = 0;
      const resSmall = fitStoryInDoc(small);
      assert.equal(resSmall, small, 'small illustrated story kept intact');
      assert.equal(stringifyCalls, 1, 'small illustrated story checks size once');

      // Borderline stories right below and right above 900,000 bytes.
      const base = { id: 's_border', title: 'Edge', pages: [{ text: 'T', image: '' }] };
      const overhead = origStringify(base).length;
      const exactFitImg = 'data:image/png;base64,' + 'B'.repeat(900_000 - overhead - 'data:image/png;base64,'.length);
      const borderlineUnder = { id: 's_border', title: 'Edge', pages: [{ text: 'T', image: exactFitImg }] };
      assert.equal(origStringify(borderlineUnder).length, 900_000);
      assert.equal(fitStoryInDoc(borderlineUnder), borderlineUnder, 'borderline <= 900,000 keeps image');

      const borderlineOver = { id: 's_border', title: 'Edge', pages: [{ text: 'T', image: exactFitImg + 'B' }] };
      assert.equal(origStringify(borderlineOver).length, 900_001);
      const fittedOver = fitStoryInDoc(borderlineOver);
      assert.equal('image' in fittedOver.pages[0], false, 'borderline > 900,000 strips image');
      assert.equal(fittedOver.pages[0].text, 'T', 'borderline > 900,000 keeps text');
    } finally {
      JSON.stringify = origStringify;
    }
    console.log('  ✅ fitStoryInDoc fast-path and boundary equivalence');
  }

  // -------------------------------------------------------------------------
  // 2. Single-pass planDomainWrites (fitStoryInDoc & firestoreSafe once/item)
  // -------------------------------------------------------------------------
  {
    const origStringify = JSON.stringify;
    let stringifyCalls = 0;
    JSON.stringify = (...args) => {
      stringifyCalls++;
      return origStringify(...args);
    };
    try {
      // Track how many times `firestoreSafe` / `stripDomainMeta` reads a custom property.
      let customFieldReads = 0;
      const story = {
        id: 'story_single_pass',
        title: 'Starlight',
        pages: [{ text: 'Page 1', image: 'data:image/png;base64,AAAA' }]
      };
      Object.defineProperty(story, 'mood', {
        enumerable: true,
        get() {
          customFieldReads++;
          return 'calm';
        }
      });

      // Before single-pass: contentKey + second pass in planDomainWrites called fitStoryInDoc
      // twice (2 JSON.stringify calls on the story object) and firestoreSafe twice.
      // With single-pass prepareDomainItem:
      //   - fitStoryInDoc runs JSON.stringify(story) ONCE (reads `mood` once)
      //   - stripDomainMeta(fitted) spreads `story` ONCE (reads `mood` once)
      //   - firestoreSafe reads `mood` from the stripped copy (NOT from `story`)
      //   - total `story.mood` reads = 2 (1 in JSON.stringify + 1 in stripDomainMeta), NOT 4!
      stringifyCalls = 0;
      const plan = planDomainWrites('bedtime_stories', [story], { synced: new Map(), syncedSort: new Map() });
      assert.equal(plan.upserts.length, 1);
      assert.equal(plan.upserts[0].data.mood, 'calm');
      assert.equal(plan.upserts[0].data._sortIndex, 0);
      assert.equal(customFieldReads, 2, 'modified story is fitted and cloned in a single pass (not twice)');
      // Verify prepareDomainItem matches contentKey.
      const prep = prepareDomainItem('bedtime_stories', { id: 'story_single_pass', title: 'Starlight', pages: [{ text: 'Page 1', image: 'data:image/png;base64,AAAA' }], mood: 'calm' });
      assert.equal(plan.upserts[0].key, prep.key);
      assert.equal(plan.upserts[0].key, contentKey('bedtime_stories', { id: 'story_single_pass', title: 'Starlight', pages: [{ text: 'Page 1', image: 'data:image/png;base64,AAAA' }], mood: 'calm' }));
    } finally {
      JSON.stringify = origStringify;
    }
    console.log('  ✅ planDomainWrites prepares each modified story in a single pass');
  }

  // -------------------------------------------------------------------------
  // 3. mergeRemoteDomain hasLocalPending flag
  // -------------------------------------------------------------------------
  {
    const chores = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
    const s = agreed('tasks', chores);

    // Clean remote update (no local edits) -> hasLocalPending === false
    let m = mergeRemoteDomain('tasks', chores, remoteOf([chores[0], { id: 'b', title: 'B-remote' }]), s);
    assert.equal(m.hasLocalPending, false, 'remote-only edit has no local pending');

    // Concurrent edit to same item (cloud wins) -> hasLocalPending === false
    m = mergeRemoteDomain('tasks', [chores[0], { id: 'b', title: 'B-local' }], remoteOf([chores[0], { id: 'b', title: 'B-remote' }]), s);
    assert.equal(m.hasLocalPending, false, 'cloud-wins conflict has no local pending');

    // Local edit to A while remote updated B -> hasLocalPending === true
    m = mergeRemoteDomain('tasks', [{ id: 'a', title: 'A-local' }, chores[1]], remoteOf([chores[0], { id: 'b', title: 'B-remote' }]), s);
    assert.equal(m.hasLocalPending, true, 'kept local edit sets hasLocalPending');

    // Unsynced new local item -> hasLocalPending === true
    m = mergeRemoteDomain('tasks', [{ id: 'new1', title: 'New' }, ...chores], remoteOf(chores), s);
    assert.equal(m.hasLocalPending, true, 'unsynced new local item sets hasLocalPending');

    // First snapshot drops stale local item -> hasLocalPending === false
    m = mergeRemoteDomain('tasks', [{ id: 'stale', title: 'Old' }, ...chores], remoteOf(chores), { synced: new Map(), firstSnapshot: true });
    assert.equal(m.hasLocalPending, false, 'first snapshot with stale local chore has no local pending');

    // Locally resolved task log vs remote pending -> hasLocalPending === true
    const lp = { id: 'l1', completedAt: '2026-12-09T10:00:00Z', status: 'pending' };
    m = mergeRemoteDomain('task_logs', [{ ...lp, status: 'approved' }], [lp], agreed('task_logs', [lp]));
    assert.equal(m.hasLocalPending, true, 'locally approved task log sets hasLocalPending');

    // Unsynced local task log on first snapshot -> hasLocalPending === true
    m = mergeRemoteDomain('task_logs', [{ id: 'l9', completedAt: '2026-12-09T11:00:00Z', status: 'pending' }], [], { synced: new Map(), firstSnapshot: true });
    assert.equal(m.hasLocalPending, true, 'unsynced local task log on first snapshot sets hasLocalPending');

    console.log('  ✅ mergeRemoteDomain sets hasLocalPending accurately');
  }

  // -------------------------------------------------------------------------
  // 4. _doPush skips pushDomains / planDomainWrites on non-domain state changes
  // -------------------------------------------------------------------------
  {
    const state = store.getState();
    state.household = { ...(state.household || {}), syncCode: 'DIRTYTEST1' };
    firestoreSync.currentCode = 'DIRTYTEST1';
    firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });
    localStorage.removeItem('firestore_quota_exhausted_until');

    const origSetDoc = firestoreSync._setDoc;
    const origPushToCloud = firestoreSync.pushStateToCloud;
    const origPushDomains = domainSyncService.pushDomains;
    const origPlan = domainSyncService.planDomainWrites;

    let pushCalls = [];
    let planCalls = 0;

    firestoreSync._setDoc = async () => {};
    firestoreSync.pushStateToCloud = () => {};
    domainSyncService.planDomainWrites = (...args) => {
      planCalls++;
      return origPlan(...args);
    };
    domainSyncService.pushDomains = async (_state, opts) => {
      pushCalls.push(opts);
      if (typeof opts?.onCommitted === 'function' && Array.isArray(opts?.domains)) {
        opts.onCommitted(opts.domains);
      }
      return { written: 0, deleted: 0 };
    };

    try {
      firestoreSync.domainSplit = true;
      store.clearDirtyDomains();

      // Unrelated non-domain state change (hero coins / parent setting / pet)
      state.selectedHero.coins = (state.selectedHero.coins || 0) + 10;
      state.parentSettings = { ...(state.parentSettings || {}), theme: 'starlight' };
      assert.deepEqual(store.getDirtyDomains(), [], 'non-domain edits leave dirtyDomains empty');

      await firestoreSync._doPush();
      assert.equal(pushCalls.length, 1, 'unrelated _doPush makes one pushDomains call');
      assert.deepEqual(new Set(pushCalls[0].domains), new Set(['tasks', 'habits']), 'unrelated _doPush only compares the small chore/habit lists');
      assert.equal(planCalls, 0, 'unrelated _doPush plans no task logs or stories');
      console.log('  ✅ _doPush after non-domain state change skips task logs and stories');

      // 4b. A chore edited in place without a dirty mark (the Parent Portal's Tokens/Points
      // inputs do exactly this, then call saveState) must still reach the cloud.
      store.clearDirtyDomains();
      pushCalls = [];
      state.taskForest = [{ id: 'chore_rates', title: 'Rates', coins: 10, points: 5 }];
      state.habitIslands = [{ id: 'habit_rates', title: 'Habit', coins: 10, points: 5 }];
      state.taskForest[0].coins = 99;
      state.habitIslands[0].points = 42;
      assert.deepEqual(store.getDirtyDomains(), [], 'in-place view edit sets no dirty mark');
      await firestoreSync._doPush();
      assert.equal(pushCalls.length, 1, 'unmarked chore edit still pushes');
      assert.ok(pushCalls[0].domains.includes('tasks'), 'unmarked chore edit pushes tasks');
      assert.ok(pushCalls[0].domains.includes('habits'), 'unmarked habit edit pushes habits');
      console.log('  ✅ unmarked in-place chore/habit edits are still pushed');

      // -----------------------------------------------------------------------
      // 5. In-place store mutations mark dirty, push only that domain, and clear after commit
      // -----------------------------------------------------------------------
      // 5a. toggleFavoriteBedtimeStory (in-place mutation)
      state.bedtimeStoryLibrary = [{ id: 'story_fav_1', title: 'Dreaming', isFavorite: false }];
      store.clearDirtyDomains();
      pushCalls = [];
      store.toggleFavoriteBedtimeStory('story_fav_1');
      assert.deepEqual(store.getDirtyDomains(), ['bedtime_stories'], 'toggleFavoriteBedtimeStory marks bedtime_stories dirty');
      await firestoreSync._doPush();
      assert.equal(pushCalls.length, 1);
      assert.deepEqual(new Set(pushCalls[0].domains), new Set(['tasks', 'habits', 'bedtime_stories']), '_doPush pushes bedtime_stories (plus the always-compared chores/habits), not task logs');
      assert.deepEqual(store.getDirtyDomains(), [], 'dirty flag cleared after commit succeeds');

      // 5b. Commit failure preserves dirty flag for retry
      store.toggleFavoriteBedtimeStory('story_fav_1');
      assert.deepEqual(store.getDirtyDomains(), ['bedtime_stories']);
      domainSyncService.pushDomains = async () => {
        throw new Error('simulated commit failure');
      };
      await firestoreSync._doPush();
      assert.deepEqual(store.getDirtyDomains(), ['bedtime_stories'], 'failed commit preserves dirty flag');

      // 5c. Concurrent mutation while commit is in flight does not get cleared
      domainSyncService.pushDomains = async (_state, opts) => {
        // Mutate bedtime_stories again while commit is in flight!
        store.toggleFavoriteBedtimeStory('story_fav_1');
        if (typeof opts?.onCommitted === 'function') opts.onCommitted(opts.domains);
        return { written: 1, deleted: 0 };
      };
      await firestoreSync._doPush();
      assert.deepEqual(store.getDirtyDomains(), ['bedtime_stories'], 'in-flight edit keeps domain dirty');

      // Restore normal mock
      domainSyncService.pushDomains = async (_state, opts) => {
        pushCalls.push(opts);
        if (typeof opts?.onCommitted === 'function' && Array.isArray(opts?.domains)) {
          opts.onCommitted(opts.domains);
        }
        return { written: 1, deleted: 0 };
      };

      // 5d. Chore completion (toggleTaskForest) marks tasks and task_logs dirty
      store.clearDirtyDomains();
      pushCalls = [];
      state.taskForest = [{ id: 'chore_clean_desk', title: 'Clean Desk', coins: 10, points: 5, xp: 10, completed: false }];
      state.pendingApprovals = [];
      state.taskCompletionLogs = [];
      store.toggleTaskForest('chore_clean_desk');
      const afterChore = new Set(store.getDirtyDomains());
      assert.ok(afterChore.has('tasks'), 'toggleTaskForest marks tasks dirty');
      assert.ok(afterChore.has('task_logs'), 'toggleTaskForest marks task_logs dirty');
      assert.ok(!afterChore.has('bedtime_stories'), 'toggleTaskForest does not mark bedtime_stories dirty');
      await firestoreSync._doPush();
      assert.equal(pushCalls.length, 1);
      assert.deepEqual(new Set(pushCalls[0].domains), new Set(['tasks', 'habits', 'task_logs']));
      assert.deepEqual(store.getDirtyDomains(), []);

      // 5e. Log approval (approveParentRequest) marks task_logs and tasks dirty
      const pendingReq = state.pendingApprovals.find((r) => r.taskId === 'chore_clean_desk');
      assert.ok(pendingReq, 'pending approval created for chore');
      store.clearDirtyDomains();
      pushCalls = [];
      store.approveParentRequest(pendingReq.id);
      const afterApprove = new Set(store.getDirtyDomains());
      assert.ok(afterApprove.has('task_logs'), 'approveParentRequest marks task_logs dirty');
      assert.ok(afterApprove.has('tasks'), 'approveParentRequest marks tasks dirty');
      await firestoreSync._doPush();
      assert.equal(pushCalls.length, 1);
      assert.deepEqual(store.getDirtyDomains(), []);

      console.log('  ✅ in-place store mutations mark dirty, scope pushes, and clear only on commit');
    } finally {
      firestoreSync._setDoc = origSetDoc;
      firestoreSync.pushStateToCloud = origPushToCloud;
      domainSyncService.pushDomains = origPushDomains;
      domainSyncService.planDomainWrites = origPlan;
      firestoreSync.domainSplit = false;
      store.clearDirtyDomains();
    }
  }

  // -------------------------------------------------------------------------
  // 6. Inbound snapshot write-back in _applyDomainSyncMode
  // -------------------------------------------------------------------------
  {
    const origStart = domainSyncService.start;
    const origStop = domainSyncService.stop;
    const origIsActive = domainSyncService.isDomainSyncActive;
    const origSubscribe = domainSyncService.subscribe;
    const origPushDomains = domainSyncService.pushDomains;
    const prevUnsub = firestoreSync._domainUnsub;

    let capturedCb = null;
    const snapshotPushes = [];

    domainSyncService.isDomainSyncActive = () => false;
    domainSyncService.start = () => true;
    domainSyncService.stop = () => {};
    domainSyncService.subscribe = (cb) => {
      capturedCb = cb;
      return () => { capturedCb = null; };
    };
    domainSyncService.pushDomains = async (_state, opts) => {
      snapshotPushes.push(opts);
      return { written: 1, deleted: 0 };
    };

    try {
      firestoreSync.domainSplit = false;
      firestoreSync._domainUnsub = null;
      firestoreSync._applyDomainSyncMode('SNAPTEST1', { domainSyncMode: 'subcollections' });
      assert.ok(typeof capturedCb === 'function', 'subscribed to domainSyncService');

      // Clean snapshot (hasLocalPending: false) -> ZERO pushDomains calls
      capturedCb({ domain: 'tasks', stateKey: 'taskForest', items: [{ id: 't1', title: 'T1' }], hasLocalPending: false });
      assert.equal(snapshotPushes.length, 0, 'clean snapshot triggers zero pushDomains writes');

      // Snapshot with local pending edit -> pushes ONLY that single domain
      capturedCb({ domain: 'tasks', stateKey: 'taskForest', items: [{ id: 't1', title: 'T1-local' }], hasLocalPending: true });
      assert.equal(snapshotPushes.length, 1, 'pending snapshot triggers one pushDomains call');
      assert.deepEqual(snapshotPushes[0].domains, ['tasks'], 'pending snapshot pushes only the affected domain');

      console.log('  ✅ inbound snapshots skip clean write-backs and scope pending write-backs to one domain');
    } finally {
      firestoreSync.domainSplit = false;
      firestoreSync._domainUnsub = prevUnsub;
      domainSyncService.start = origStart;
      domainSyncService.stop = origStop;
      domainSyncService.isDomainSyncActive = origIsActive;
      domainSyncService.subscribe = origSubscribe;
      domainSyncService.pushDomains = origPushDomains;
    }
  }

  // -------------------------------------------------------------------------
  // 7. A ledger action the server refuses is undone locally; the undo must be pushed
  //    even if the action's own push already went out and cleared the dirty marks.
  // -------------------------------------------------------------------------
  {
    const marked = [];
    const fake = {
      state: { taskCompletionLogs: [], habitIslands: [], taskForest: [{ id: 'c1', completed: false }], heroes: [] },
      markDomainDirty(d) { marked.push(d); }
    };
    const shadow = runInShadow(fake, function () {
      this.state.taskCompletionLogs.unshift({ id: 'log_refused', status: 'pending' });
      this.state.taskForest[0].completed = true;
    }, []);
    assert.equal(shadow.changed, true);
    marked.length = 0; // the action's push committed and cleared its marks
    shadow.revert();
    assert.equal(fake.state.taskCompletionLogs.length, 0, 'revert removed the refused log');
    assert.ok(marked.includes('task_logs'), 'revert marks task_logs dirty so the removal is pushed');
    assert.ok(marked.includes('tasks'), 'revert marks tasks dirty');
    assert.ok(!marked.includes('habits'), 'revert leaves untouched lists clean');
    console.log('  ✅ ledger revert marks the reverted lists dirty');
  }

  // -------------------------------------------------------------------------
  // 8. resetAllProgress replaces every list: all four must be pushed.
  // -------------------------------------------------------------------------
  {
    const marked = new Set();
    const fake = { state: {}, markDomainDirty(d) { marked.add(d); }, saveState() {} };
    Object.getPrototypeOf(store).resetAllProgress.call(fake);
    assert.deepEqual(marked, new Set(['tasks', 'habits', 'task_logs', 'bedtime_stories']), 'resetAllProgress marks every domain dirty');
    console.log('  ✅ resetAllProgress marks every domain dirty');
  }

  // Verify DOMAIN_SUBCOLLECTIONS export untouched
  assert.deepEqual(DOMAIN_SUBCOLLECTIONS, ['tasks', 'habits', 'task_logs', 'bedtime_stories']);

  console.log('🎉 Dirty-domain single-pass sync suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Dirty-domain single-pass sync suite failed:', err);
  process.exit(1);
});
