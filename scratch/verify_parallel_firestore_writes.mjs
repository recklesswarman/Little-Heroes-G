/**
 * scratch/verify_parallel_firestore_writes.mjs
 *
 * Concurrency and partial-failure regression tests for parallelized Firestore writes:
 * 1. `_doPush` on a split household runs parent `_setDoc` and `domainSyncService.pushDomains`
 *    concurrently (~1x write latency instead of ~2x) and keeps lifecycle flags held until both settle.
 * 2. Partial failure: `_setDoc` rejects and `pushDomains` resolves -> `_syncedBaseline` does not
 *    advance, `lastSync` is unchanged, `lastPushError` is set, and `_scheduleRetry` runs.
 * 3. Partial failure: `_setDoc` resolves and `pushDomains` rejects -> `_syncedBaseline` reflects
 *    the committed parent patch, `lastSync` is unchanged, `lastPushError` is set, and `_scheduleRetry` runs.
 * 4. Quota prioritization: when both branches reject and one is a quota error, `markQuotaExhausted`
 *    triggers and `lastPushError === 'quota'`.
 * 5. `domainSyncService.pushDomains` with 1,000+ operations runs at most 3 concurrent `batch.commit()`
 *    calls, overlaps them in time, updates `_synced`/`_syncedSort` only for fulfilled chunks,
 *    and calls `onCommitted` only for domains whose chunks all succeeded.
 * 6. `syncNow` runs `pingDevicePresence` and `persistentLink.slideWindow` in parallel while preserving
 *    `not-found` fallback (`resetSyncedBaseline()` + `_doPush()` without duplicate retry) and
 *    `isQuotaExhausted()` short-circuiting.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { store } from '../src/state/store.js';
import {
  firestoreSync,
  markQuotaExhaustedGlobal
} from '../src/services/firestoreSyncService.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { persistentLink } from '../src/services/persistentLinkService.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const origSetDoc = firestoreSync._setDoc;
const origUpdateDoc = firestoreSync._updateDoc;
const origDoc = firestoreSync._doc;
const origEnsureAuth = firestoreSync._ensureAuthReady;
const origNow = firestoreSync._now;
const origScheduleRetry = firestoreSync._scheduleRetry;
const origMarkQuotaExhausted = firestoreSync.markQuotaExhausted;
const origPushDomains = domainSyncService.pushDomains;
const origSlideWindow = persistentLink.slideWindow;
const origUnsubscribe = firestoreSync.unsubscribe;
const origStreamHandle = firestoreSync._householdStreamHandle;
const origDomainSplit = firestoreSync.domainSplit;
const origCurrentCode = firestoreSync.currentCode;

async function run() {
  console.log('🧪 Running parallel Firestore writes & settled-result guard tests...\n');

  const state = store.getState();
  state.isHouseholdConfigured = true;
  state.isDeviceRevoked = false;
  state.household = {
    ...(state.household || {}),
    syncCode: 'PARA-9001',
    name: 'Parallel Test Family',
    linkedDevices: 2,
    lastSync: 'Initial Sync'
  };

  firestoreSync.currentCode = 'PARA-9001';
  firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_parallel' });
  firestoreSync.unsubscribe = () => {};
  firestoreSync._householdStreamHandle = {
    getState: () => ({ status: 'active' }),
    reconnectNow: async () => {}
  };
  persistentLink.slideWindow = async () => {};
  localStorage.removeItem('firestore_quota_exhausted_until');

  // ---------------------------------------------------------------------------
  // 1. Mocked-latency benchmark: _doPush runs parent _setDoc and pushDomains in parallel
  // ---------------------------------------------------------------------------
  {
    const LATENCY_MS = 80;
    let activeCount = 0;
    let maxConcurrent = 0;
    let flagsWhileInFlight = false;

    firestoreSync.domainSplit = true;
    firestoreSync.resetSyncedBaseline();
    firestoreSync.lastPushError = null;
    state.household.lastSync = 'Before Parallel Push';
    state.parentSettings = { ...(state.parentSettings || {}), theme: 'aurora_parallel_1' };

    firestoreSync._setDoc = async () => {
      activeCount++;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      flagsWhileInFlight = flagsWhileInFlight || (firestoreSync.isPushing && firestoreSync.pushInFlight);
      await delay(LATENCY_MS);
      activeCount--;
    };
    domainSyncService.pushDomains = async (_st, opts) => {
      activeCount++;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      flagsWhileInFlight = flagsWhileInFlight || (firestoreSync.isPushing && firestoreSync.pushInFlight);
      await delay(LATENCY_MS);
      activeCount--;
      if (typeof opts?.onCommitted === 'function') opts.onCommitted(opts.domains || []);
      return { written: 1, deleted: 0 };
    };

    const t0 = performance.now();
    await firestoreSync._doPush();
    const elapsed = performance.now() - t0;

    assert.equal(maxConcurrent, 2, '_setDoc and pushDomains must overlap concurrently (maxConcurrent === 2)');
    assert.ok(
      elapsed < LATENCY_MS * 1.75,
      `Expected parallel _doPush to finish near 1x latency (${LATENCY_MS}ms), got ${Math.round(elapsed)}ms`
    );
    assert.equal(flagsWhileInFlight, true, 'isPushing and pushInFlight must be true while writes are in flight');
    assert.equal(firestoreSync.isPushing, false, 'isPushing must clear after both branches settle');
    assert.equal(firestoreSync.pushInFlight, false, 'pushInFlight must clear after both branches settle');
    assert.equal(state.household.lastSync, 'Synced Just Now', 'lastSync updates when both branches succeed');
    console.log(`  ✅ _doPush split household overlapped parent + domain writes (${Math.round(elapsed)}ms for 2x${LATENCY_MS}ms mocks)`);
  }

  // ---------------------------------------------------------------------------
  // 2. Partial failure: _setDoc rejects, pushDomains resolves
  // ---------------------------------------------------------------------------
  {
    firestoreSync.domainSplit = true;
    firestoreSync.resetSyncedBaseline();
    firestoreSync.lastPushError = null;
    state.household.lastSync = 'Before Parent Fail';
    state.parentSettings = { ...(state.parentSettings || {}), theme: 'parent_fail_theme' };

    let retryScheduled = 0;
    let domainFinished = false;
    let flagsHeldUntilDomainSettled = false;

    firestoreSync._scheduleRetry = () => { retryScheduled++; };
    firestoreSync._setDoc = async () => {
      await delay(15);
      const err = new Error('parent write failed');
      err.code = 'unavailable';
      throw err;
    };
    domainSyncService.pushDomains = async (_st, opts) => {
      await delay(50);
      flagsHeldUntilDomainSettled = firestoreSync.isPushing && firestoreSync.pushInFlight;
      domainFinished = true;
      if (typeof opts?.onCommitted === 'function') opts.onCommitted(opts.domains || []);
      return { written: 1, deleted: 0 };
    };

    await firestoreSync._doPush();

    assert.equal(domainFinished, true, 'pushDomains must finish settling before _doPush completes');
    assert.equal(flagsHeldUntilDomainSettled, true, 'isPushing/pushInFlight must stay true until slower branch settles');
    assert.equal(firestoreSync._syncedBaseline, null, '_syncedBaseline must not advance when _setDoc rejects');
    assert.equal(state.household.lastSync, 'Before Parent Fail', 'lastSync must remain unchanged on partial failure');
    assert.equal(firestoreSync.lastPushError, 'unavailable', 'lastPushError must record parent failure');
    assert.equal(retryScheduled, 1, '_scheduleRetry must run when _setDoc rejects');
    assert.equal(firestoreSync.isPushing, false);
    assert.equal(firestoreSync.pushInFlight, false);
    console.log('  ✅ Partial failure (_setDoc rejects, pushDomains resolves) preserves baseline & schedules retry');
  }

  // ---------------------------------------------------------------------------
  // 3. Partial failure: _setDoc resolves, pushDomains rejects
  // ---------------------------------------------------------------------------
  {
    firestoreSync.domainSplit = true;
    firestoreSync.resetSyncedBaseline();
    firestoreSync.lastPushError = null;
    state.household.lastSync = 'Before Domain Fail';
    state.parentSettings = { ...(state.parentSettings || {}), theme: 'domain_fail_theme' };

    let retryScheduled = 0;
    firestoreSync._scheduleRetry = () => { retryScheduled++; };
    firestoreSync._setDoc = async () => {
      await delay(15);
    };
    domainSyncService.pushDomains = async () => {
      await delay(30);
      const err = new Error('domain batch failed');
      err.code = 'aborted';
      throw err;
    };

    await firestoreSync._doPush();

    assert.ok(firestoreSync._syncedBaseline, '_syncedBaseline must reflect committed parent patch');
    assert.equal(firestoreSync._syncedBaseline.code, 'PARA-9001');
    assert.ok(
      firestoreSync._syncedBaseline.topLevel.get('parentSettings')?.includes('domain_fail_theme'),
      '_syncedBaseline should record the committed parentSettings patch'
    );
    assert.equal(state.household.lastSync, 'Before Domain Fail', 'lastSync must remain unchanged when pushDomains rejects');
    assert.equal(firestoreSync.lastPushError, 'aborted', 'lastPushError must record domain failure');
    assert.equal(retryScheduled, 1, '_scheduleRetry must run when pushDomains rejects');
    console.log('  ✅ Partial failure (_setDoc resolves, pushDomains rejects) advances parent baseline & schedules retry');
  }

  // ---------------------------------------------------------------------------
  // 4. Both reject with quota error in second branch -> quota error prioritized
  // ---------------------------------------------------------------------------
  {
    firestoreSync.domainSplit = true;
    firestoreSync.resetSyncedBaseline();
    firestoreSync.lastPushError = null;
    localStorage.removeItem('firestore_quota_exhausted_until');

    let retryScheduled = 0;
    let quotaMarkedWith = null;
    firestoreSync._scheduleRetry = () => { retryScheduled++; };
    firestoreSync.markQuotaExhausted = (err) => { quotaMarkedWith = err; };
    firestoreSync._setDoc = async () => {
      const err = new Error('transient network error');
      err.code = 'unavailable';
      throw err;
    };
    domainSyncService.pushDomains = async () => {
      await delay(15);
      const err = new Error('Quota exceeded');
      err.code = 'resource-exhausted';
      throw err;
    };

    await firestoreSync._doPush();

    assert.equal(firestoreSync.lastPushError, 'quota', 'quota error must be prioritized over generic error');
    assert.equal(quotaMarkedWith?.code, 'resource-exhausted', 'markQuotaExhausted must receive the quota error');
    assert.equal(retryScheduled, 0, '_scheduleRetry must not run when quota exhaustion triggers');
    firestoreSync.markQuotaExhausted = origMarkQuotaExhausted;
    firestoreSync._scheduleRetry = origScheduleRetry;
    localStorage.removeItem('firestore_quota_exhausted_until');
    console.log('  ✅ Quota error prioritized over non-quota error in parallel _doPush');
  }

  // ---------------------------------------------------------------------------
  // 5. Multi-batch domainSyncService.pushDomains (1,000+ ops, max 3 concurrent, chunk rollback)
  // ---------------------------------------------------------------------------
  {
    domainSyncService.pushDomains = origPushDomains;

    // Create 1,000 tasks (3 batches: 450, 450, 100) + 500 habits (total 1,500 ops = 4 batches: 450, 450, 450, 150)
    // Batch 0: tasks[0..449]
    // Batch 1: tasks[450..899]
    // Batch 2: tasks[900..999] + habits[0..349]
    // Batch 3: habits[350..499]
    const tasks = Array.from({ length: 1000 }, (_, i) => ({ id: `t_${i}`, title: `Task ${i}` }));
    const habits = Array.from({ length: 500 }, (_, i) => ({ id: `h_${i}`, title: `Habit ${i}` }));
    const domainState = { taskForest: tasks, habitIslands: habits };

    let inFlight = 0;
    let maxInFlight = 0;
    let batchCounter = 0;
    const committedDocIds = new Set();
    let failBatchIndex = 3; // Reject only batch 3 (habits[350..499]) so tasks succeeds completely and habits partially fails

    const mockFs = {
      collection: (_db, ...segs) => ({ path: segs.join('/') }),
      doc: (_db, ...segs) => ({ path: segs.join('/'), id: segs[segs.length - 1], sub: segs[segs.length - 2] }),
      onSnapshot: (_target, onData) => {
        // Immediately fire an empty first snapshot so _seen[sub] = true
        onData({ forEach: () => {} });
        return () => {};
      },
      writeBatch: () => {
        const myIndex = batchCounter++;
        const opsInBatch = [];
        return {
          set: (ref, data) => opsInBatch.push({ type: 'set', ref, data }),
          delete: (ref) => opsInBatch.push({ type: 'delete', ref }),
          commit: async () => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await delay(35);
            inFlight--;
            if (myIndex === failBatchIndex) {
              const err = new Error(`batch ${myIndex} failed`);
              err.code = 'unavailable';
              throw err;
            }
            for (const op of opsInBatch) {
              committedDocIds.add(`${op.ref.sub}:${op.ref.id}`);
            }
          }
        };
      }
    };

    const started = domainSyncService.start('PARA-9001', { __mock: true }, {
      getState: () => domainState,
      firestoreApi: mockFs,
      domains: ['tasks', 'habits']
    });
    assert.equal(started, true, 'domainSyncService.start should succeed with mock firestore');

    let committedDomainBatches = [];
    let pushThrew = null;
    try {
      await domainSyncService.pushDomains(domainState, {
        domains: ['tasks', 'habits'],
        onCommitted: (domains) => { committedDomainBatches = domains; }
      });
    } catch (err) {
      pushThrew = err;
    }

    assert.ok(pushThrew, 'pushDomains must reject when any batch fails');
    assert.equal(batchCounter, 4, '1,500 ops should be split into 4 batches of <=450 ops');
    assert.ok(maxInFlight >= 2 && maxInFlight <= 3, `Expected bounded concurrency in [2..3], got ${maxInFlight}`);
    assert.deepEqual(
      committedDomainBatches,
      ['tasks'],
      'onCommitted must include only domains whose batches all succeeded (tasks), excluding partially failed habits'
    );
    assert.equal(committedDocIds.size, 1350, '3 fulfilled batches (1,350 docs) should have committed');

    // Now retry pushDomains with no failures: only the 150 rolled-back habits from batch 3 should be written!
    failBatchIndex = -1;
    batchCounter = 0;
    committedDomainBatches = [];
    const retryRes = await domainSyncService.pushDomains(domainState, {
      domains: ['tasks', 'habits'],
      onCommitted: (domains) => { committedDomainBatches = domains; }
    });

    assert.equal(retryRes.written, 150, 'Retry must re-write only the 150 items whose batch failed (fulfilled batches stayed in _synced)');
    assert.equal(batchCounter, 1, 'Retry of 150 remaining items should take 1 batch');
    assert.deepEqual(committedDomainBatches, ['tasks', 'habits'], 'Both domains should report committed on clean retry');

    domainSyncService.stop();
    console.log(`  ✅ domainSyncService.pushDomains bounded concurrency (max=${maxInFlight}/3) & per-batch rollback verified`);
  }

  // ---------------------------------------------------------------------------
  // 6. syncNow: pingDevicePresence & persistentLink.slideWindow overlap, plus not-found & quota guards
  // ---------------------------------------------------------------------------
  {
    const LATENCY_MS = 70;
    let fakeNow = 1_700_000_000_000;
    let activeSyncBranches = 0;
    let maxSyncBranches = 0;

    firestoreSync._now = () => fakeNow;
    firestoreSync._doc = (_db, col, id) => ({ col, id });
    firestoreSync.lastPresencePingAt = 0;
    firestoreSync.lastPresencePingCode = null;
    firestoreSync.lastPushError = null;
    localStorage.removeItem('firestore_quota_exhausted_until');

    firestoreSync._updateDoc = async () => {
      activeSyncBranches++;
      maxSyncBranches = Math.max(maxSyncBranches, activeSyncBranches);
      await delay(LATENCY_MS);
      activeSyncBranches--;
    };
    persistentLink.slideWindow = async () => {
      activeSyncBranches++;
      maxSyncBranches = Math.max(maxSyncBranches, activeSyncBranches);
      await delay(LATENCY_MS);
      activeSyncBranches--;
    };

    const t0 = performance.now();
    const res = await firestoreSync.syncNow({ force: true });
    const elapsed = performance.now() - t0;

    assert.equal(res.success, true);
    assert.equal(res.verified, true);
    assert.equal(maxSyncBranches, 2, 'pingDevicePresence and persistentLink.slideWindow must overlap in time');
    assert.ok(
      elapsed < LATENCY_MS * 1.75,
      `Expected parallel syncNow to finish near 1x latency (${LATENCY_MS}ms), got ${Math.round(elapsed)}ms`
    );
    console.log(`  ✅ syncNow overlapped pingDevicePresence + persistentLink.slideWindow (${Math.round(elapsed)}ms)`);

    // 6b. not-found fallback inside pingDevicePresence resets baseline, runs _doPush once,
    //     and clears lastPushError so syncNow does NOT trigger a duplicate _doPush.
    let doPushCalls = 0;
    let resetBaselineCalls = 0;
    const origDoPush = firestoreSync._doPush;
    const origResetBaseline = firestoreSync.resetSyncedBaseline;

    firestoreSync.lastPresencePingAt = 0;
    firestoreSync.lastPushError = 'previous-error';
    firestoreSync._updateDoc = async () => {
      const err = new Error('No document to update');
      err.code = 'not-found';
      throw err;
    };
    firestoreSync.resetSyncedBaseline = () => {
      resetBaselineCalls++;
      return origResetBaseline.call(firestoreSync);
    };
    firestoreSync._doPush = async () => {
      doPushCalls++;
      firestoreSync.lastPushError = null;
    };
    persistentLink.slideWindow = async () => {};

    const notFoundRes = await firestoreSync.syncNow({ force: true });
    assert.equal(notFoundRes.success, true);
    assert.equal(resetBaselineCalls, 1, 'not-found fallback must call resetSyncedBaseline()');
    assert.equal(doPushCalls, 1, 'not-found fallback must call _doPush() once without duplicate retry when lastPushError clears');

    // 6c. isQuotaExhausted() short-circuits syncNow without calling _updateDoc, _doPush, or slideWindow
    let updateCalledUnderQuota = false;
    let slideCalledUnderQuota = false;
    doPushCalls = 0;
    firestoreSync._updateDoc = async () => { updateCalledUnderQuota = true; };
    persistentLink.slideWindow = async () => { slideCalledUnderQuota = true; };
    markQuotaExhaustedGlobal(60_000);

    const quotaRes = await firestoreSync.syncNow({ force: true });
    assert.equal(quotaRes.success, true);
    assert.equal(quotaRes.mode, 'read-only');
    assert.equal(updateCalledUnderQuota, false, 'quota-exhausted syncNow must not call _updateDoc');
    assert.equal(doPushCalls, 0, 'quota-exhausted syncNow must not call _doPush');
    assert.equal(slideCalledUnderQuota, false, 'quota-exhausted syncNow must not call slideWindow');

    firestoreSync._doPush = origDoPush;
    firestoreSync.resetSyncedBaseline = origResetBaseline;
    localStorage.removeItem('firestore_quota_exhausted_until');
    console.log('  ✅ syncNow not-found fallback & isQuotaExhausted() short-circuiting verified');
  }

  console.log('\n🎉 All parallel Firestore write tests passed!');
}

run()
  .catch((err) => {
    console.error('❌ Parallel Firestore write tests failed:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    firestoreSync._setDoc = origSetDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._doc = origDoc;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._now = origNow;
    firestoreSync._scheduleRetry = origScheduleRetry;
    firestoreSync.markQuotaExhausted = origMarkQuotaExhausted;
    domainSyncService.pushDomains = origPushDomains;
    persistentLink.slideWindow = origSlideWindow;
    firestoreSync.unsubscribe = origUnsubscribe;
    firestoreSync._householdStreamHandle = origStreamHandle;
    firestoreSync.domainSplit = origDomainSplit;
    firestoreSync.currentCode = origCurrentCode;
    localStorage.removeItem('firestore_quota_exhausted_until');
    process.exit(process.exitCode || 0);
  });
