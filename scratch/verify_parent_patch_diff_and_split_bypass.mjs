/**
 * scratch/verify_parent_patch_diff_and_split_bypass.mjs
 *
 * Regression test suite for field-diffed parent patch with split-domain bypass:
 *  1. Authoritative mode pushes never build or clone heroesMap (zero hero property reads for heroesMap).
 *  2. Split household with active baseline executes zero _setDoc writes on split-domain-only edits
 *     (taskForest, habitIslands, taskCompletionLogs, bedtimeStoryLibrary) while committing subcollection
 *     diffs via domainSyncService.pushDomains.
 *  3. Single-field parent edits (parentSettings, mealPlan) write only the changed field, its
 *     stateSnapshot counterpart, and writer metadata — zero unchanged catalogs.
 *  4. New household with no prior baseline writes the full sanitized document on its first push and
 *     transitions to partial patches on subsequent pushes.
 *  5. One-time deleteField() sentinels for retired/split-domain keys still present in cloud data,
 *     and explicit deleteField() sentinels for keys removed from merged nested maps (stateSnapshot, heroesMap).
 *  6. Catalog memoization (buildSlimDigitalGear, buildSlimProfileThemes, buildSlimRealLifeRewards)
 *     hits cache on unchanged arrays and invalidates on in-place item mutations and array changes.
 *  7. Baseline resets on stopSync() and household code changes, and is preserved on _setDoc failure.
 *  8. Removed kids are only added to the cloud's list, never replaced: a tab that doesn't know yet
 *     that another device removed a kid can't bring that kid back.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { arrayUnion } from 'firebase/firestore';
import { store } from '../src/state/store.js';
import { firestoreSync, RETIRED_SNAPSHOT_KEYS } from '../src/services/firestoreSyncService.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { walletService } from '../src/services/walletService.js';
import {
  buildSlimDigitalGear,
  buildSlimProfileThemes,
  buildSlimRealLifeRewards
} from '../src/state/catalogSerialization.js';

const isDelete = (v) => Boolean(v && typeof v === 'object' && (v._methodName === 'deleteField' || v.__op === 'deleteField'));

async function run() {
  console.log('🧪 Running field-diffed parent patch & split-domain bypass suite...');

  const origSetDoc = firestoreSync._setDoc;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origPushDomains = domainSyncService.pushDomains;
  const origLedgerMode = walletService.getLedgerMode?.() || 'legacy';

  try {
    localStorage.removeItem('firestore_quota_exhausted_until');
    firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });

    // -------------------------------------------------------------------------
    // 1. Authoritative mode pushes never invoke the heroesMap construction loop
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'AUTHHERO1' };
      firestoreSync.currentCode = 'AUTHHERO1';
      firestoreSync.domainSplit = false;
      firestoreSync.resetSyncedBaseline();
      walletService.setLedgerMode('authoritative');

      let heroMapGetterReads = 0;
      const instrumentedHero = { id: 'hero_2_auth_check', name: 'Nova' };
      Object.defineProperty(instrumentedHero, 'flawlessZonesBest', {
        enumerable: true,
        configurable: true,
        get() {
          heroMapGetterReads++;
          return 7;
        }
      });
      const origHeroes = state.heroes;
      state.heroes = [state.heroes[0] || { id: 'hero_1', name: 'Leo' }, instrumentedHero];

      let pushed = null;
      firestoreSync._setDoc = async (_ref, payload) => { pushed = payload; };

      try {
        await firestoreSync._doPush();
        assert.ok(pushed, 'authoritative first push writes parent doc');
        assert.equal('heroesMap' in pushed, false, 'authoritative push must not include heroesMap');
        assert.equal(heroMapGetterReads, 0, 'authoritative push must never read hero fields for heroesMap construction');

        // Sanity check: switching to legacy mode DOES run heroesMap construction and reads the getter
        walletService.setLedgerMode('legacy');
        await firestoreSync._doPush();
        assert.ok(heroMapGetterReads > 0, 'legacy mode builds heroesMap and reads hero properties');
      } finally {
        state.heroes = origHeroes;
        walletService.setLedgerMode('legacy');
      }
      console.log('  ✅ 1. Authoritative mode skips heroesMap construction completely');
    }

    // -------------------------------------------------------------------------
    // 2. New household writes full sanitized doc on first push, then partial patches
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'NEWHOUSE1', name: 'Starlight Family' };
      firestoreSync.currentCode = 'NEWHOUSE1';
      firestoreSync.domainSplit = false;
      firestoreSync.resetSyncedBaseline();
      walletService.setLedgerMode('legacy');

      const writes = [];
      firestoreSync._setDoc = async (_ref, payload) => { writes.push(payload); };

      // First push (no baseline) -> full sanitized document
      await firestoreSync._doPush();
      assert.equal(writes.length, 1, 'first push writes full document');
      assert.ok('householdName' in writes[0], 'first push includes householdName');
      assert.ok('digitalGear' in writes[0], 'first push includes digitalGear');
      assert.ok('profileThemes' in writes[0], 'first push includes profileThemes');
      assert.ok('realLifeRewards' in writes[0], 'first push includes realLifeRewards');
      assert.ok('parentSettings' in writes[0], 'first push includes parentSettings');
      assert.ok('heroesMap' in writes[0], 'first push includes heroesMap in legacy mode');
      assert.ok('stateSnapshot' in writes[0], 'first push includes stateSnapshot');
      assert.ok(writes[0].updatedAt && writes[0].lastWriterSessionId && writes[0].lastWriterDeviceId && writes[0].devices, 'first push includes writer metadata');

      // Second push with zero changes -> zero _setDoc calls
      await firestoreSync._doPush();
      assert.equal(writes.length, 1, 'unchanged push executes zero _setDoc calls');

      // Third push: single-field parentSettings edit
      state.parentSettings = { ...(state.parentSettings || {}), bedtimeCurfew: '20:30' };
      await firestoreSync._doPush();
      assert.equal(writes.length, 2, 'single-field parentSettings edit writes once');
      const psPatch = writes[1];
      assert.ok('parentSettings' in psPatch, 'parentSettings patch includes parentSettings');
      assert.ok(psPatch.stateSnapshot && 'parentSettings' in psPatch.stateSnapshot, 'parentSettings patch includes stateSnapshot.parentSettings');
      assert.equal('digitalGear' in psPatch, false, 'single-field patch omits unchanged digitalGear');
      assert.equal('profileThemes' in psPatch, false, 'single-field patch omits unchanged profileThemes');
      assert.equal('realLifeRewards' in psPatch, false, 'single-field patch omits unchanged realLifeRewards');
      assert.equal('heroesMap' in psPatch, false, 'single-field patch omits unchanged heroesMap');
      assert.equal('householdName' in psPatch, false, 'single-field patch omits unchanged householdName');
      assert.ok(psPatch.updatedAt && psPatch.lastWriterSessionId && psPatch.lastWriterDeviceId && psPatch.devices, 'partial patch attaches writer metadata');

      // Fourth push: single-field mealPlan edit (lives in stateSnapshot.mealPlan)
      state.mealPlan = { monday: 'Tacos', tuesday: 'Pasta' };
      await firestoreSync._doPush();
      assert.equal(writes.length, 3, 'mealPlan edit writes once');
      const mealPatch = writes[2];
      assert.deepEqual(Object.keys(mealPatch.stateSnapshot), ['mealPlan'], 'mealPlan patch only includes stateSnapshot.mealPlan');
      assert.equal('digitalGear' in mealPatch, false, 'mealPlan patch omits unchanged digitalGear');
      assert.equal('parentSettings' in mealPatch, false, 'mealPlan patch omits unchanged parentSettings');
      assert.ok(mealPatch.updatedAt && mealPatch.lastWriterSessionId && mealPatch.lastWriterDeviceId && mealPatch.devices, 'mealPlan patch includes writer metadata');

      console.log('  ✅ 2. First push writes full doc; subsequent single-field edits send minimal partial patches');
    }

    // -------------------------------------------------------------------------
    // 3. Split household with active baseline executes ZERO _setDoc on split-domain edits
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'SPLITBYP1' };
      firestoreSync.currentCode = 'SPLITBYP1';
      firestoreSync.domainSplit = true;
      walletService.setLedgerMode('authoritative');
      firestoreSync.resetSyncedBaseline();

      let parentWrites = [];
      let domainPushCalls = [];
      firestoreSync._setDoc = async (_ref, payload) => { parentWrites.push(payload); };
      domainSyncService.pushDomains = async (_state, opts) => {
        domainPushCalls.push(opts);
        if (typeof opts?.onCommitted === 'function' && Array.isArray(opts?.domains)) {
          opts.onCommitted(opts.domains);
        }
        return { written: 1, deleted: 0 };
      };

      // Seed active baseline via first split push
      await firestoreSync._doPush();
      assert.equal(parentWrites.length, 1, 'initial split push writes parent doc and seeds baseline');
      assert.equal(domainPushCalls.length, 1, 'initial split push also runs pushDomains');

      // Mutate ONLY split-domain fields: taskForest, habitIslands, taskCompletionLogs, bedtimeStoryLibrary
      parentWrites = [];
      domainPushCalls = [];
      state.taskForest = [{ id: 'chore_1', title: 'Make Bed', completed: true }];
      state.habitIslands = [{ id: 'habit_1', title: 'Brush Teeth', completed: true }];
      state.taskCompletionLogs = [{ id: 'log_1', taskId: 'chore_1', completedAt: new Date().toISOString(), status: 'pending' }];
      state.bedtimeStoryLibrary = [{ id: 'story_1', title: 'Starship Sleep', isFavorite: true }];
      store.markDomainDirty('task_logs');
      store.markDomainDirty('bedtime_stories');

      await firestoreSync._doPush();
      assert.equal(parentWrites.length, 0, 'split-domain-only edit must execute ZERO parent _setDoc writes');
      assert.equal(domainPushCalls.length, 1, 'split-domain-only edit must still commit via domainSyncService.pushDomains');
      assert.deepEqual(
        new Set(domainPushCalls[0].domains),
        new Set(['tasks', 'habits', 'task_logs', 'bedtime_stories']),
        'pushDomains receives all dirty split domains'
      );

      // Now edit one parent field -> writes ONLY that parent field + metadata, still calls pushDomains
      state.mealPlan = { monday: 'Pizza', tuesday: 'Salad' };
      await firestoreSync._doPush();
      assert.equal(parentWrites.length, 1, 'parent field edit in split mode writes once');
      assert.deepEqual(Object.keys(parentWrites[0].stateSnapshot), ['mealPlan'], 'only mealPlan changed in stateSnapshot');
      assert.equal('taskForest' in parentWrites[0], false, 'split mode does not re-emit deleteField once already absent');
      assert.equal('digitalGear' in parentWrites[0], false, 'unchanged catalogs omitted');
      assert.equal(domainPushCalls.length, 2, 'pushDomains still runs after parent write');

      walletService.setLedgerMode('legacy');
      firestoreSync.domainSplit = false;
      console.log('  ✅ 3. Split-domain-only edits skip parent _setDoc completely and commit via pushDomains');
    }

    // -------------------------------------------------------------------------
    // 4. One-time deleteField() for stale cloud keys & removed nested map keys
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'DELFIELD1' };
      firestoreSync.currentCode = 'DELFIELD1';
      firestoreSync.domainSplit = true;
      walletService.setLedgerMode('legacy');
      firestoreSync.resetSyncedBaseline();

      // Simulate an inbound onSnapshot cloud doc that still contains stale split lists,
      // retired activeBedtimeStory, a custom stateSnapshot key, and an old hero in heroesMap.
      firestoreSync._seedSyncedBaselineFromCloud('DELFIELD1', {
        householdName: state.household.name || 'The Hero Family',
        syncCode: 'DELFIELD1',
        taskForest: [{ id: 'stale_task' }],
        habitIslands: [{ id: 'stale_habit' }],
        taskCompletionLogs: [{ id: 'stale_log' }],
        heroesMap: {
          ...(state.heroes[0] ? { [state.heroes[0].id]: { ...state.heroes[0] } } : {}),
          removed_hero_99: { id: 'removed_hero_99', name: 'Old Hero' }
        },
        stateSnapshot: {
          activeBedtimeStory: { id: 'retired_story' },
          bedtimeStoryLibrary: [{ id: 'stale_story' }],
          customTempFlag: true
        }
      });

      const writes = [];
      firestoreSync._setDoc = async (_ref, payload) => { writes.push(payload); };
      domainSyncService.pushDomains = async () => ({ written: 0, deleted: 0 });

      await firestoreSync._doPush();
      assert.equal(writes.length, 1, 'cleanup push runs once');
      const cleanup = writes[0];
      assert.ok(isDelete(cleanup.taskForest), 'stale top-level taskForest gets one-time deleteField()');
      assert.ok(isDelete(cleanup.habitIslands), 'stale top-level habitIslands gets one-time deleteField()');
      assert.ok(isDelete(cleanup.taskCompletionLogs), 'stale top-level taskCompletionLogs gets one-time deleteField()');
      assert.ok(isDelete(cleanup.stateSnapshot.activeBedtimeStory), 'retired activeBedtimeStory gets one-time deleteField()');
      assert.ok(isDelete(cleanup.stateSnapshot.bedtimeStoryLibrary), 'stale stateSnapshot.bedtimeStoryLibrary gets one-time deleteField()');
      assert.ok(isDelete(cleanup.stateSnapshot.customTempFlag), 'removed stateSnapshot key gets explicit deleteField()');
      assert.ok(isDelete(cleanup.heroesMap.removed_hero_99), 'removed heroesMap key gets explicit deleteField()');

      // Second push with no further changes -> ZERO writes (sentinels are one-time!)
      await firestoreSync._doPush();
      assert.equal(writes.length, 1, 'one-time deleteField() sentinels are not re-emitted on subsequent pushes');

      firestoreSync.domainSplit = false;
      console.log('  ✅ 4. One-time deleteField() sentinels and removed nested map key deletions verified');
    }

    // -------------------------------------------------------------------------
    // 5. Catalog memoization hits on unchanged arrays and invalidates on edits
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      const gear1 = buildSlimDigitalGear(state.digitalGear);
      const gear2 = buildSlimDigitalGear(state.digitalGear);
      assert.equal(gear1, gear2, 'buildSlimDigitalGear returns cached array reference when unchanged');

      // In-place item mutation must invalidate memo cache
      const origCost = state.digitalGear[0].costCoins;
      state.digitalGear[0].costCoins = origCost + 111;
      const gear3 = buildSlimDigitalGear(state.digitalGear);
      assert.notEqual(gear3, gear2, 'buildSlimDigitalGear invalidates on in-place item mutation');
      assert.ok(gear3.some((g) => g.id === state.digitalGear[0].id && g.costCoins === origCost + 111), 'mutated item appears in slim output');
      state.digitalGear[0].costCoins = origCost;
      const gear4 = buildSlimDigitalGear(state.digitalGear);
      assert.equal(gear4.some((g) => g.id === state.digitalGear[0].id), false, 'restored default item is omitted again');

      // Profile themes memoization & in-place mutation
      const themes1 = buildSlimProfileThemes(state.profileThemes);
      const themes2 = buildSlimProfileThemes(state.profileThemes);
      assert.equal(themes1, themes2, 'buildSlimProfileThemes returns cached array reference when unchanged');
      const origThemeCost = state.profileThemes[0].costCoins;
      state.profileThemes[0].costCoins = origThemeCost + 55;
      const themes3 = buildSlimProfileThemes(state.profileThemes);
      assert.notEqual(themes3, themes2, 'buildSlimProfileThemes invalidates on in-place mutation');
      state.profileThemes[0].costCoins = origThemeCost;

      // Real-life rewards memoization & in-place mutation
      const rewards1 = buildSlimRealLifeRewards(state.realLifeRewards);
      const rewards2 = buildSlimRealLifeRewards(state.realLifeRewards);
      assert.equal(rewards1, rewards2, 'buildSlimRealLifeRewards returns cached array reference when unchanged');
      const origPts = state.realLifeRewards[0].costPoints;
      state.realLifeRewards[0].costPoints = origPts + 25;
      const rewards3 = buildSlimRealLifeRewards(state.realLifeRewards);
      assert.notEqual(rewards3, rewards2, 'buildSlimRealLifeRewards invalidates on in-place mutation');
      assert.equal(rewards3[0].costPoints, origPts + 25, 'mutated real-life reward price reflected');
      state.realLifeRewards[0].costPoints = origPts;

      console.log('  ✅ 5. Catalog slimming memoization hits on unchanged arrays and invalidates on in-place edits');
    }

    // -------------------------------------------------------------------------
    // 6. Baseline resets on stopSync() and household code changes, preserved on failure
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'RESETA1' };
      firestoreSync.currentCode = 'RESETA1';
      firestoreSync.domainSplit = false;
      firestoreSync.resetSyncedBaseline();

      let writeCount = 0;
      firestoreSync._setDoc = async () => { writeCount++; };

      await firestoreSync._doPush();
      assert.equal(writeCount, 1);
      assert.ok(firestoreSync._syncedBaseline, 'baseline populated after commit');

      // stopSync resets baseline -> next push writes full doc again
      firestoreSync.stopSync();
      assert.equal(firestoreSync._syncedBaseline, null, 'stopSync resets synced baseline');
      await firestoreSync._doPush();
      assert.equal(writeCount, 2, 'push after stopSync writes full doc');

      // Household code change resets baseline -> next push writes full doc for new code
      state.household.syncCode = 'RESETB2';
      firestoreSync.currentCode = 'RESETB2';
      await firestoreSync._doPush();
      assert.equal(writeCount, 3, 'push after household code change writes full doc');
      assert.equal(firestoreSync._syncedBaseline?.code, 'RESETB2', 'baseline tracks new household code');

      // Failed _setDoc preserves baseline so retry still sends the pending edit
      state.mealPlan = { friday: 'Sushi' };
      let shouldFail = true;
      firestoreSync._setDoc = async () => {
        writeCount++;
        if (shouldFail) {
          shouldFail = false;
          const err = new Error('transient');
          err.code = 'unavailable';
          throw err;
        }
      };
      await firestoreSync._doPush();
      assert.equal(writeCount, 4, 'failed push attempted _setDoc');
      firestoreSync._clearRetryTimer();
      await firestoreSync._doPush();
      assert.equal(writeCount, 5, 'retry after failed push still sees pending diff and commits');
      await firestoreSync._doPush();
      assert.equal(writeCount, 5, 'subsequent push after successful retry is a no-op');

      console.log('  ✅ 6. Baseline resets on stopSync/code change and preserves pending diff on _setDoc failure');
    }

    // -------------------------------------------------------------------------
    // 8. A stale tab can't bring a removed kid back
    // -------------------------------------------------------------------------
    {
      const state = store.getState();
      state.household = { ...(state.household || {}), syncCode: 'REMOVEDKID1' };
      firestoreSync.currentCode = 'REMOVEDKID1';
      firestoreSync.domainSplit = false;
      firestoreSync.resetSyncedBaseline();
      const before = state.deletedHeroIds;
      const writes = [];
      firestoreSync._setDoc = async (_ref, payload) => { writes.push(payload); };
      try {
        state.deletedHeroIds = [];
        await firestoreSync._doPush();
        assert.equal('deletedHeroIds' in writes[0], false, 'a tab that knows of no removed kid leaves the cloud list alone');

        state.deletedHeroIds = ['hero_gone'];
        await firestoreSync._doPush();
        assert.ok(writes[1].deletedHeroIds.isEqual(arrayUnion('hero_gone')), 'a removal is added to the cloud list');

        await firestoreSync._doPush();
        assert.equal(writes.length, 2, 'the same removal is written once');
      } finally {
        state.deletedHeroIds = before;
      }
      console.log("  ✅ 8. A stale tab can't bring a removed kid back");
    }

    assert.ok(RETIRED_SNAPSHOT_KEYS.includes('activeBedtimeStory'));
    console.log('🎉 Field-diffed parent patch & split-domain bypass suite passed.');
  } finally {
    firestoreSync._setDoc = origSetDoc;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    domainSyncService.pushDomains = origPushDomains;
    walletService.setLedgerMode(origLedgerMode);
    firestoreSync.domainSplit = false;
    firestoreSync.resetSyncedBaseline();
    firestoreSync._clearRetryTimer();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Field-diffed parent patch & split-domain bypass suite failed:', err);
  process.exit(1);
});
