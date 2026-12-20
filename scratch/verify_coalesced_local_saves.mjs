/**
 * scratch/verify_coalesced_local_saves.mjs
 *
 * Regression & benchmark verification for:
 * 1. Single-pass slimCatalogsForPersistence across _serializeStateForLocalStorage and broadcastState.
 * 2. Backward-compatible broadcastState() when alreadySlimmed flag is omitted.
 * 3. approveAllPendingRequests() with 5 pending items -> 1 localStorage write, 1 broadcastState,
 *    1 stampParentSettingsChanges, 1 stampHeroFieldChanges, 1 notify.
 * 4. Compound Dance Party and Pet Sanctuary expedition claim handlers -> 1 local persistence flush.
 * 5. store.batch() nesting and exception safety.
 * 6. store.flushPendingLocalSave() on-demand sync flush and src/main.js visibilitychange/pagehide wiring.
 * 7. Stale queued microtask callbacks never overwrite STORAGE_KEY after store.init() or signOutHousehold().
 * 8. 10-item bulk approval benchmark (unbatched N+1 vs batched 1 flush).
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { store, STORAGE_KEY } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';

function resetClean() {
  localStorage.clear();
  store.init();
}

async function run() {
  console.log('🧪 Running Coalesced Local Saves & Single-Pass Slimming Verification...\n');

  const savedSyncService = store.syncService;

  // -------------------------------------------------------------------------
  // 1. Single-pass slimming across _serializeStateForLocalStorage & broadcastState
  // -------------------------------------------------------------------------
  {
    resetClean();
    let broadcastArgs = null;
    let postedMsg = null;
    const origChannel = firestoreSync.broadcastChannel;
    const origPush = firestoreSync.pushStateToCloud.bind(firestoreSync);
    const origBroadcast = firestoreSync.broadcastState.bind(firestoreSync);
    firestoreSync.broadcastChannel = { postMessage: (msg) => { postedMsg = msg; } };
    firestoreSync.pushStateToCloud = () => {};
    firestoreSync.broadcastState = (payload, opts) => {
      broadcastArgs = { payload, opts };
      return origBroadcast(payload, opts);
    };
    store.setSyncService(firestoreSync);

    // Track how many times digitalGear is iterated during a single save flush.
    // Warm memoizeCatalogSlimmer on the Proxy first so the one-time snapshot-capture
    // pass does not double-count; each subsequent slimCatalogsForPersistence(state)
    // call reads digitalGear[0..length-1] exactly once.
    let itemReads = 0;
    const realGear = store.state.digitalGear;
    const gearLen = realGear.length;
    store.state.digitalGear = new Proxy(realGear, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) {
          itemReads += 1;
        }
        return Reflect.get(target, prop, receiver);
      }
    });
    store._serializeStateForLocalStorage(store.state);
    itemReads = 0;

    try {
      store.saveState();
      assert.equal(itemReads, 0, 'Routine saveState() must defer slimming/serialization to microtask');
      const didFlush = store.flushPendingLocalSave();
      assert.equal(didFlush, true, 'flushPendingLocalSave() must flush queued save synchronously');

      assert.equal(
        itemReads,
        gearLen,
        `Expected single-pass slimming (${gearLen} digitalGear reads), got ${itemReads} (double slimming regression!)`
      );
      assert.ok(broadcastArgs, 'broadcastState must be called during local save flush');
      assert.equal(
        broadcastArgs.opts?.alreadySlimmed,
        true,
        'store must pass { alreadySlimmed: true } to broadcastState'
      );
      assert.equal('pets' in postedMsg.payload, false, 'Broadcast payload must omit static pets');
      assert.deepEqual(postedMsg.payload.digitalGear, [], 'Broadcast payload must have slimmed digitalGear');

      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
      assert.equal('pets' in stored, false, 'localStorage payload must omit static pets');
      assert.deepEqual(stored.digitalGear, [], 'localStorage payload must have slimmed digitalGear');

      // 1b. Calling broadcastState WITHOUT { alreadySlimmed: true } still slims catalogs
      postedMsg = null;
      origBroadcast(store.state);
      assert.ok(postedMsg && postedMsg.payload, 'Direct broadcastState() must post message');
      assert.equal('pets' in postedMsg.payload, false, 'Direct broadcastState() must still omit pets');
      assert.deepEqual(postedMsg.payload.digitalGear, [], 'Direct broadcastState() must still slim digitalGear');
    } finally {
      store.state.digitalGear = realGear;
      firestoreSync.broadcastChannel = origChannel;
      firestoreSync.pushStateToCloud = origPush;
      firestoreSync.broadcastState = origBroadcast;
      store.setSyncService(savedSyncService);
    }
    console.log('  ✅ 1. Single-pass slimming verified across localStorage & broadcastState (with backward-compatible default)');
  }

  // -------------------------------------------------------------------------
  // 2. approveAllPendingRequests() with 5 pending approvals -> 1 flush, 1 notify
  // -------------------------------------------------------------------------
  {
    resetClean();
    let setItemCount = 0;
    let broadcastCount = 0;
    let stampParentCount = 0;
    let stampHeroCount = 0;
    let notifyCount = 0;

    const origSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => {
      if (k === STORAGE_KEY) setItemCount += 1;
      return origSetItem(k, v);
    };
    const origStampParent = store.stampParentSettingsChanges.bind(store);
    const origStampHero = store.stampHeroFieldChanges.bind(store);
    store.stampParentSettingsChanges = () => {
      stampParentCount += 1;
      return origStampParent();
    };
    store.stampHeroFieldChanges = () => {
      stampHeroCount += 1;
      return origStampHero();
    };
    store.setSyncService({
      broadcastState: () => { broadcastCount += 1; },
      pushStateToCloud: () => {}
    });
    const unsub = store.subscribe(() => { notifyCount += 1; });

    try {
      const hero = store.state.heroes[0];
      const startPoints = hero.points || 0;
      store.state.pendingApprovals = Array.from({ length: 5 }, (_, i) => ({
        id: `bulk_req_${i}`,
        type: 'task_point_approval',
        kidId: hero.id,
        kidName: hero.name,
        taskId: `bulk_task_${i}`,
        taskTitle: `Bulk Chore ${i}`,
        pendingPoints: 10
      }));

      store.approveAllPendingRequests();
      assert.equal(store.state.pendingApprovals.length, 0, 'All 5 pending requests must be approved');
      assert.equal(hero.points, startPoints + 50, 'All 50 points must be credited');
      assert.equal(notifyCount, 1, `Expected 1 notify() for 5-item approveAllPendingRequests, got ${notifyCount}`);

      // Await microtask flush
      await Promise.resolve();
      assert.equal(setItemCount, 1, `Expected 1 localStorage.setItem write, got ${setItemCount}`);
      assert.equal(broadcastCount, 1, `Expected 1 broadcastState call, got ${broadcastCount}`);
      assert.equal(stampParentCount, 1, `Expected 1 stampParentSettingsChanges pass, got ${stampParentCount}`);
      assert.equal(stampHeroCount, 1, `Expected 1 stampHeroFieldChanges pass, got ${stampHeroCount}`);
    } finally {
      unsub();
      localStorage.setItem = origSetItem;
      store.stampParentSettingsChanges = origStampParent;
      store.stampHeroFieldChanges = origStampHero;
      store.setSyncService(savedSyncService);
    }
    console.log('  ✅ 2. approveAllPendingRequests() (5 items) executes 1 write, 1 broadcast, 1 stamp pass, and 1 notify');
  }

  // -------------------------------------------------------------------------
  // 3. Compound Dance Party & Pet Sanctuary handlers execute 1 flush instead of 2
  // -------------------------------------------------------------------------
  {
    resetClean();
    let setItemCount = 0;
    let broadcastCount = 0;
    let notifyCount = 0;
    const origSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => {
      if (k === STORAGE_KEY) setItemCount += 1;
      return origSetItem(k, v);
    };
    store.setSyncService({
      broadcastState: () => { broadcastCount += 1; },
      pushStateToCloud: () => {}
    });
    const unsub = store.subscribe(() => { notifyCount += 1; });

    try {
      // 3a. Dance Party compound reward + pet XP completion
      store.batch(() => {
        store.awardDancePartyRewards(30, 'disco_challenge');
        const currentPet = store.getActivePet();
        if (currentPet) store.addPetTrainingXp(currentPet.id, 30);
        store.saveState();
        store.notify();
      });
      await Promise.resolve();
      assert.equal(setItemCount, 1, `Dance Party completion should write localStorage once, got ${setItemCount}`);
      assert.equal(broadcastCount, 1, `Dance Party completion should broadcast once, got ${broadcastCount}`);
      assert.equal(notifyCount, 1, `Dance Party completion should notify once, got ${notifyCount}`);

      // 3b. Pet Sanctuary expedition claim + pet XP + reward modal + close drawer
      setItemCount = 0;
      broadcastCount = 0;
      notifyCount = 0;
      const sanct = store.getPetSanctuaryState();
      const activePet = store.getActivePet();
      sanct.expedition = {
        active: true,
        petId: activePet.id,
        startTime: Date.now() - 600000,
        durationMs: 60000
      };
      store.batch(() => {
        store.claimExpeditionRewards();
        store.addPetTrainingXp(activePet.id, 50);
        store.showReward('Expedition Complete!', '100 Coins + 50 Pet XP', 100, 0, null, 'explore');
        store.closeSanctuaryDrawer();
      });
      await Promise.resolve();
      assert.equal(setItemCount, 1, `Expedition claim should write localStorage once, got ${setItemCount}`);
      assert.equal(broadcastCount, 1, `Expedition claim should broadcast once, got ${broadcastCount}`);
      assert.equal(notifyCount, 1, `Expedition claim should notify once, got ${notifyCount}`);
    } finally {
      unsub();
      localStorage.setItem = origSetItem;
      store.setSyncService(savedSyncService);
    }

    // Static verification that all 3 Dance Party paths & Pet Sanctuary claim handler use store.batch()
    const danceSrc = fs.readFileSync(path.resolve('src/views/DancePartyView.js'), 'utf8');
    const danceBatchCount = (danceSrc.match(/store\.batch\s*\(/g) || []).length;
    assert.ok(
      danceBatchCount >= 3,
      `Expected >= 3 store.batch() wrappers in DancePartyView.js, found ${danceBatchCount}`
    );
    const sanctSrc = fs.readFileSync(path.resolve('src/views/PetSanctuaryView.js'), 'utf8');
    assert.ok(
      sanctSrc.includes('store.batch(') && sanctSrc.includes('store.claimExpeditionRewards()'),
      'PetSanctuaryView.js must wrap expedition claim handler in store.batch()'
    );
    console.log('  ✅ 3. Compound Dance Party (3 paths) & Pet Sanctuary expedition claim execute 1 local flush');
  }

  // -------------------------------------------------------------------------
  // 4. store.batch() nesting & exception safety
  // -------------------------------------------------------------------------
  {
    resetClean();
    let notifyCount = 0;
    const unsub = store.subscribe(() => { notifyCount += 1; });
    try {
      const returned = store.batch(() => {
        store.batch(() => {
          store.saveState();
          store.notify();
        });
        assert.equal(notifyCount, 0, 'Inner batch must not notify before outermost batch finishes');
        store.saveState();
        return 'ok';
      });
      assert.equal(returned, 'ok', 'batch() must return fn() result');
      assert.equal(notifyCount, 1, 'Nested batch must emit exactly 1 notify() on exit');
      store.flushPendingLocalSave();

      // Exception safety
      assert.throws(() => {
        store.batch(() => {
          store.saveState();
          throw new Error('boom');
        });
      }, /boom/);
      assert.equal(store._batchDepth, 0, '_batchDepth must reset to 0 after thrown error');
      store.flushPendingLocalSave();
    } finally {
      unsub();
    }
    console.log('  ✅ 4. store.batch() nesting and exception safety verified');
  }

  // -------------------------------------------------------------------------
  // 5. flushPendingLocalSave() & src/main.js lifecycle hooks
  // -------------------------------------------------------------------------
  {
    resetClean();
    store.setSyncService(null);
    assert.equal(store.flushPendingLocalSave(), false, 'flushPendingLocalSave() returns false when nothing is queued');
    store.addCoins(15);
    assert.equal(localStorage.getItem(STORAGE_KEY), null, 'Routine save must not write synchronously');
    assert.equal(store.flushPendingLocalSave(), true, 'flushPendingLocalSave() returns true when flushing queued save');
    assert.ok(localStorage.getItem(STORAGE_KEY), 'STORAGE_KEY must exist immediately after flushPendingLocalSave()');
    assert.equal(store.flushPendingLocalSave(), false, 'Second flushPendingLocalSave() must be a no-op');
    store.setSyncService(savedSyncService);

    const mainSrc = fs.readFileSync(path.resolve('src/main.js'), 'utf8');
    const bootstrapSrc = fs.readFileSync(path.resolve('src/services/cloudBootstrap.js'), 'utf8');
    const visBlock = bootstrapSrc.slice(
      bootstrapSrc.indexOf("document.addEventListener('visibilitychange'"),
      bootstrapSrc.indexOf("window.addEventListener('pagehide'")
    );
    const pagehideBlock = bootstrapSrc.slice(
      bootstrapSrc.indexOf("window.addEventListener('pagehide'"),
      bootstrapSrc.indexOf("window.addEventListener('focus'")
    );
    assert.ok(
      visBlock.indexOf('store.flushPendingLocalSave()') !== -1 &&
      visBlock.indexOf('store.flushPendingLocalSave()') < visBlock.indexOf('firestoreSync.flushPendingPush()'),
      'cloudBootstrap visibilitychange(hidden) must call store.flushPendingLocalSave() before firestoreSync.flushPendingPush()'
    );
    assert.ok(
      pagehideBlock.indexOf('store.flushPendingLocalSave()') !== -1 &&
      pagehideBlock.indexOf('store.flushPendingLocalSave()') < pagehideBlock.indexOf('firestoreSync.flushPendingPush()'),
      'cloudBootstrap pagehide must call store.flushPendingLocalSave() before firestoreSync.flushPendingPush()'
    );
    assert.ok(
      mainSrc.includes("document.addEventListener('visibilitychange'") &&
      mainSrc.includes("window.addEventListener('pagehide'") &&
      mainSrc.includes('store.flushPendingLocalSave()'),
      'src/main.js must also flush pending local saves on visibilitychange(hidden) and pagehide for Stage-1/offline durability'
    );
    console.log('  ✅ 5. flushPendingLocalSave() & Stage-1/Stage-2 visibilitychange/pagehide wiring verified');
  }

  // -------------------------------------------------------------------------
  // 6. Stale queued callbacks never overwrite STORAGE_KEY after init() or signOutHousehold()
  // -------------------------------------------------------------------------
  {
    resetClean();
    store.setSyncService(null);
    store.saveState();
    store.flushPendingLocalSave();
    assert.ok(localStorage.getItem(STORAGE_KEY), 'Initial state persisted before testing external clear');
    store.addCoins(99);
    // Clear storage externally and reload before microtask runs
    localStorage.clear();
    store.init();
    await Promise.resolve();
    assert.equal(
      localStorage.getItem(STORAGE_KEY),
      null,
      'Stale queued microtask from before store.init() must not overwrite cleared STORAGE_KEY'
    );

    // Also verify fresh-store case where _lastKnownStorageRaw is null (never flushed yet)
    resetClean();
    store.setSyncService(null);
    store.addCoins(55);
    localStorage.clear();
    store.reloadState();
    await Promise.resolve();
    assert.equal(
      localStorage.getItem(STORAGE_KEY),
      null,
      'Stale queued microtask from fresh store must not flush into empty STORAGE_KEY on reloadState()'
    );

    // Queue save then sign out
    store.addCoins(77);
    await store.signOutHousehold();
    await Promise.resolve();
    assert.equal(
      localStorage.getItem(STORAGE_KEY),
      null,
      'Stale queued microtask from before signOutHousehold() must not resurrect STORAGE_KEY'
    );

    // Queue save then call firebaseAuth.signOut() directly (flushes via store.lockParentSession())
    resetClean();
    store.setSyncService(null);
    store.addCoins(33);
    await firebaseAuth.signOut();
    await Promise.resolve();
    assert.equal(
      localStorage.getItem(STORAGE_KEY),
      null,
      'Stale queued microtask from before direct firebaseAuth.signOut() must not resurrect STORAGE_KEY'
    );
    store.setSyncService(savedSyncService);
    console.log('  ✅ 6. Stale queued callbacks safely cancelled/flushed across init(), signOutHousehold(), and firebaseAuth.signOut()');
  }

  // -------------------------------------------------------------------------
  // 7. 10-item bulk approval benchmark (unbatched N+1 vs batched 1 flush)
  // -------------------------------------------------------------------------
  {
    resetClean();
    const origChannel = firestoreSync.broadcastChannel;
    const origPush = firestoreSync.pushStateToCloud.bind(firestoreSync);
    firestoreSync.broadcastChannel = { postMessage: () => {} };
    firestoreSync.pushStateToCloud = () => {};
    store.setSyncService(firestoreSync);

    let setItemCount = 0;
    const origSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => {
      if (k === STORAGE_KEY) setItemCount += 1;
      return origSetItem(k, v);
    };

    const seed = (n) => {
      const hero = store.state.heroes[0];
      store.state.pendingApprovals = Array.from({ length: n }, (_, i) => ({
        id: `bench_req_${i}`,
        type: 'task_point_approval',
        kidId: hero.id,
        kidName: hero.name,
        taskId: `bench_task_${i}`,
        taskTitle: `Bench Chore ${i}`,
        pendingPoints: 10
      }));
    };

    const measureCpuMs = (fn) => {
      const start = process.cpuUsage();
      fn();
      const diff = process.cpuUsage(start);
      return (diff.user + diff.system) / 1000;
    };

    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };

    try {
      // Warm-up both paths so JIT compilation does not skew early rounds
      for (let w = 0; w < 5; w++) {
        seed(10);
        const reqs = [...store.state.pendingApprovals];
        for (const req of reqs) {
          store.approveParentRequest(req.id);
          store.flushPendingLocalSave();
        }
        store.saveState();
        store.flushPendingLocalSave();

        seed(10);
        store.approveAllPendingRequests();
        store.flushPendingLocalSave();
      }

      const ROUNDS = 7;
      const ITERS_PER_ROUND = 4;
      const unbatchedSamples = [];
      const batchedSamples = [];
      let totalUnbatchedWrites = 0;
      let totalBatchedWrites = 0;

      // Interleave rounds using per-process CPU time so parallel test workers
      // (npm test concurrency=4) and isolated GC pauses cannot skew wall-clock ratios.
      for (let r = 0; r < ROUNDS; r++) {
        const runUnbatched = () => {
          setItemCount = 0;
          const cpuMs = measureCpuMs(() => {
            for (let i = 0; i < ITERS_PER_ROUND; i++) {
              seed(10);
              const reqs = [...store.state.pendingApprovals];
              for (const req of reqs) {
                store.approveParentRequest(req.id);
                store.flushPendingLocalSave();
              }
              store.saveState();
              store.flushPendingLocalSave();
            }
          });
          unbatchedSamples.push(cpuMs / ITERS_PER_ROUND);
          totalUnbatchedWrites += setItemCount;
        };

        const runBatched = () => {
          setItemCount = 0;
          const cpuMs = measureCpuMs(() => {
            for (let i = 0; i < ITERS_PER_ROUND; i++) {
              seed(10);
              store.approveAllPendingRequests();
              store.flushPendingLocalSave();
            }
          });
          batchedSamples.push(cpuMs / ITERS_PER_ROUND);
          totalBatchedWrites += setItemCount;
        };

        if (r % 2 === 0) {
          runUnbatched();
          runBatched();
        } else {
          runBatched();
          runUnbatched();
        }
      }

      const totalIters = ROUNDS * ITERS_PER_ROUND;
      const unbatchedMs = median(unbatchedSamples);
      const batchedMs = median(batchedSamples);
      const unbatchedWrites = totalUnbatchedWrites / totalIters;
      const batchedWrites = totalBatchedWrites / totalIters;

      console.log(
        `  📊 10-item bulk approval benchmark (median CPU): unbatched ${unbatchedMs.toFixed(3)} ms (${unbatchedWrites} writes) -> batched ${batchedMs.toFixed(3)} ms (${batchedWrites} write) | ${(unbatchedMs / Math.max(0.001, batchedMs)).toFixed(1)}x faster`
      );
      assert.equal(unbatchedWrites, 11, 'Unbatched 10-item burst performs 11 writes');
      assert.equal(batchedWrites, 1, 'Batched 10-item approveAllPendingRequests performs 1 write');
      assert.ok(batchedMs < unbatchedMs / 3, `Expected linear speedup (>3x), got ${(unbatchedMs / batchedMs).toFixed(2)}x`);
    } finally {
      localStorage.setItem = origSetItem;
      firestoreSync.broadcastChannel = origChannel;
      firestoreSync.pushStateToCloud = origPush;
      store.setSyncService(savedSyncService);
    }
    console.log('  ✅ 7. 10-item bulk approval benchmark confirmed linear reduction (11 -> 1 write)');
  }

  console.log('\n🎉 All Coalesced Local Saves & Single-Pass Slimming checks passed!');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
