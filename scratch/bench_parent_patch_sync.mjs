/**
 * scratch/bench_parent_patch_sync.mjs
 *
 * Before-vs-after main-thread & serialized payload benchmark for parent household
 * document sync (following scratch/bench_domain_sync.mjs).
 *
 * Compares:
 *   - Before: full-document rebuild (heroesMap, unmemoized slim catalogs, full
 *     stateSnapshot, sanitizeForFirestore, JSON.stringify size check, full _setDoc write)
 *   - After:  field-diffed partial parent patch with split-domain bypass, authoritative
 *     heroesMap skip, and memoized catalog slimming
 */
import { performance } from 'node:perf_hooks';
import './setup_mock_env.js';
import { store, HERO_STAMPED_FIELDS } from '../src/state/store.js';
import {
  firestoreSync,
  buildCloudStateSnapshot,
  sanitizeForFirestore,
  RETIRED_SNAPSHOT_KEYS
} from '../src/services/firestoreSyncService.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { walletService } from '../src/services/walletService.js';
import { stripHeroStoryImages, DOMAIN_STATE_KEY_SET } from '../shared/domainSync.js';
import {
  buildSlimDigitalGear,
  buildSlimProfileThemes,
  buildSlimRealLifeRewards
} from '../src/state/catalogSerialization.js';

const DELETE_SENTINEL = { _methodName: 'deleteField' };

// Exact pre-change full-document _doPush serialization path
function legacyFullParentPush(state, { code, split, authoritative }) {
  if (typeof store.syncSelectedHeroWithHeroes === 'function') store.syncSelectedHeroWithHeroes();
  if (typeof store.stampHeroFieldChanges === 'function') store.stampHeroFieldChanges();
  if (typeof store.stampParentSettingsChanges === 'function') store.stampParentSettingsChanges();
  const timestamp = new Date().toISOString();

  // Pre-change built heroesMap unconditionally even in authoritative mode
  const heroesMap = {};
  (state.heroes || []).forEach((h) => {
    if (h && h.id) {
      heroesMap[h.id] = {
        ...h,
        coins: Math.max(0, Number(h.coins) || 0),
        points: Math.max(0, Number(h.points) || 0),
        tokens: Math.max(0, Number(h.tokens ?? h.coins) || 0),
        level: h.level || 1,
        xp: h.xp || 0,
        xpNext: h.xpNext || 100,
        sparks: Math.max(0, Number(h.sparks) || 0),
        evolutionSparks: Math.max(0, Number(h.evolutionSparks ?? h.sparks) || 0),
        petSparkMap: h.petSparkMap ? { ...h.petSparkMap } : {},
        fieldStamps: Object.fromEntries(HERO_STAMPED_FIELDS.map((f) => [f, Number(h.fieldStamps?.[f]) || 0])),
        updatedAt: timestamp
      };
    }
  });

  const pushParentSettings = state.parentSettings ? { ...state.parentSettings } : {};
  if (authoritative) delete pushParentSettings.pin;

  const pushPayload = {
    stateSnapshot: buildCloudStateSnapshot(state, { includeDeletes: !authoritative, authoritative }),
    householdName: state.household?.name || 'The Hero Family',
    syncCode: code,
    deletedHeroIds: state.deletedHeroIds || [],
    deletedCustomItemIds: state.deletedCustomItemIds || [],
    taskCompletionLogs: (state.taskCompletionLogs || []).slice(0, 200),
    taskLedgerLogs: (state.taskLedgerLogs || []).slice(0, 200),
    petStatsMap: state.petStatsMap || {},
    equippedGearMap: state.equippedGearMap || {},
    equippedPetGear: state.equippedPetGear || null,
    equippedPetGearSlots: state.equippedPetGearSlots || {},
    equippedPetGearMap: state.equippedPetGearMap || {},
    customGearDyesMap: state.customGearDyesMap || {},
    savedHeroCards: state.savedHeroCards || [],
    petSanctuary: state.petSanctuary || {},
    heroForge: state.heroForge || {},
    petStreakShield: state.petStreakShield || {},
    activeExpeditions: state.activeExpeditions || [],
    expeditionHistory: (state.expeditionHistory || []).slice(0, 100),
    unlockedArtifacts: state.unlockedArtifacts || [],
    gameMasteryMap: state.gameMasteryMap || {},
    taskForest: state.taskForest || [],
    habitIslands: state.habitIslands || [],
    aiQuests: state.aiQuests || [],
    heroAiQuestsMap: state.heroAiQuestsMap || {},
    recentlyUnlocked: state.recentlyUnlocked || [],
    // Clone arrays to bypass memoization and model pre-change deep comparisons
    realLifeRewards: buildSlimRealLifeRewards([...(state.realLifeRewards || [])]),
    digitalGear: buildSlimDigitalGear([...(state.digitalGear || [])]),
    liveRex: { autoListenInQuests: state.liveRex?.autoListenInQuests !== false },
    parentSettings: pushParentSettings,
    profileThemes: buildSlimProfileThemes([...(state.profileThemes || [])]),
    gameProgress: state.gameProgress || {},
    updatedAt: timestamp,
    lastWriterSessionId: firestoreSync.sessionId,
    lastWriterDeviceId: firestoreSync.deviceId,
    devices: { [firestoreSync.deviceId]: { deviceId: firestoreSync.deviceId, lastSeen: timestamp, name: 'Bench Device', revoked: false } }
  };

  if (!authoritative) {
    pushPayload.heroesMap = heroesMap;
    pushPayload.heroes = DELETE_SENTINEL;
    pushPayload.selectedHero = DELETE_SENTINEL;
    pushPayload.pendingApprovals = state.pendingApprovals || [];
    pushPayload.resolvedApprovals = (state.resolvedApprovals || []).slice(0, 200);
    pushPayload.petLevelMap = state.petLevelMap || {};
    pushPayload.petXpMap = state.petXpMap || {};
    pushPayload.heroHQ = state.heroHQ || {};
    pushPayload.inventory = state.inventory || [];
  }

  if (split) {
    pushPayload.taskForest = DELETE_SENTINEL;
    pushPayload.habitIslands = DELETE_SENTINEL;
    pushPayload.taskCompletionLogs = DELETE_SENTINEL;
    for (const key of DOMAIN_STATE_KEY_SET) pushPayload.stateSnapshot[key] = DELETE_SENTINEL;
  }
  for (const key of RETIRED_SNAPSHOT_KEYS) pushPayload.stateSnapshot[key] = DELETE_SENTINEL;

  const sanitized = sanitizeForFirestore(pushPayload);
  stripHeroStoryImages(sanitized);
  const bytes = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
  return bytes;
}

async function benchAsync(name, iterations, fn) {
  for (let i = 0; i < 3; i++) await fn(i);
  let totalBytes = 0;
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    totalBytes += await fn(i);
  }
  const elapsed = performance.now() - t0;
  return { name, perOpMs: elapsed / iterations, avgBytes: Math.round(totalBytes / iterations) };
}

async function run() {
  const state = store.getState();
  state.household = { ...(state.household || {}), syncCode: 'BENCHSYNC1', name: 'Bench Family' };
  state.taskLedgerLogs = Array.from({ length: 120 }, (_, i) => ({
    id: `ledger_${i}`,
    heroId: 'hero_1',
    title: `Task ${i}`,
    coins: 20,
    points: 10,
    at: new Date(Date.now() - i * 60_000).toISOString()
  }));
  state.expeditionHistory = Array.from({ length: 60 }, (_, i) => ({
    id: `exp_${i}`,
    zone: 'Crystal Caverns',
    rewardCoins: 30,
    completedAt: new Date(Date.now() - i * 3600_000).toISOString()
  }));

  firestoreSync.currentCode = 'BENCHSYNC1';
  firestoreSync._ensureAuthReady = async () => ({ uid: 'bench-uid' });
  localStorage.removeItem('firestore_quota_exhausted_until');

  const origSetDoc = firestoreSync._setDoc;
  const origPushDomains = domainSyncService.pushDomains;
  let lastWriteBytes = 0;
  firestoreSync._setDoc = async (_ref, payload) => {
    lastWriteBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  };
  domainSyncService.pushDomains = async () => ({ written: 1, deleted: 0 });

  const ITERS = 40;

  try {
    // Scenario 1: Split household + authoritative mode, chore-only edit
    walletService.setLedgerMode('authoritative');
    firestoreSync.domainSplit = true;
    firestoreSync.resetSyncedBaseline();
    await firestoreSync._doPush(); // seed baseline

    const beforeSplitChore = await benchAsync('before split chore edit', ITERS, async (i) => {
      state.taskForest = [{ id: 'chore_1', title: `Chore ${i}`, completed: i % 2 === 0 }];
      return legacyFullParentPush(state, { code: 'BENCHSYNC1', split: true, authoritative: true });
    });
    const afterSplitChore = await benchAsync('after split chore edit', ITERS, async (i) => {
      lastWriteBytes = 0;
      state.taskForest = [{ id: 'chore_1', title: `Chore ${i}`, completed: i % 2 === 0 }];
      await firestoreSync._doPush();
      return lastWriteBytes;
    });

    // Scenario 2: Split household + authoritative mode, single parentSettings edit
    const beforeParentSetting = await benchAsync('before single parentSettings edit', ITERS, async (i) => {
      state.parentSettings = { ...(state.parentSettings || {}), bedtimeCurfew: i % 2 === 0 ? '20:00' : '20:30' };
      return legacyFullParentPush(state, { code: 'BENCHSYNC1', split: true, authoritative: true });
    });
    const afterParentSetting = await benchAsync('after single parentSettings edit', ITERS, async (i) => {
      lastWriteBytes = 0;
      state.parentSettings = { ...(state.parentSettings || {}), bedtimeCurfew: i % 2 === 0 ? '20:00' : '20:30' };
      await firestoreSync._doPush();
      return lastWriteBytes;
    });

    // Scenario 3: Split household + authoritative mode, single mealPlan edit
    const beforeMealPlan = await benchAsync('before single mealPlan edit', ITERS, async (i) => {
      state.mealPlan = { monday: i % 2 === 0 ? 'Tacos' : 'Pasta' };
      return legacyFullParentPush(state, { code: 'BENCHSYNC1', split: true, authoritative: true });
    });
    const afterMealPlan = await benchAsync('after single mealPlan edit', ITERS, async (i) => {
      lastWriteBytes = 0;
      state.mealPlan = { monday: i % 2 === 0 ? 'Tacos' : 'Pasta' };
      await firestoreSync._doPush();
      return lastWriteBytes;
    });

    console.log('\n📊 Parent Patch & Split-Domain Bypass Benchmark');
    console.log('='.repeat(108));
    for (const [label, before, after] of [
      ['Split chore-only edit (parent write)', beforeSplitChore, afterSplitChore],
      ['Single parentSettings field edit', beforeParentSetting, afterParentSetting],
      ['Single mealPlan field edit', beforeMealPlan, afterMealPlan]
    ]) {
      const timeRed = before.perOpMs > 0 ? ((1 - after.perOpMs / before.perOpMs) * 100).toFixed(1) : '0.0';
      const byteRed = before.avgBytes > 0 ? ((1 - after.avgBytes / before.avgBytes) * 100).toFixed(1) : '0.0';
      console.log(
        `${label.padEnd(38)} | Time: ${before.perOpMs.toFixed(3).padStart(7)} ms -> ${after.perOpMs.toFixed(3).padStart(7)} ms (-${timeRed.padStart(5)}%) | Bytes: ${String(before.avgBytes).padStart(6)} -> ${String(after.avgBytes).padStart(5)} (-${byteRed.padStart(5)}%)`
      );
    }
    console.log('='.repeat(108));
  } finally {
    firestoreSync._setDoc = origSetDoc;
    domainSyncService.pushDomains = origPushDomains;
    firestoreSync.domainSplit = false;
    walletService.setLedgerMode('legacy');
    firestoreSync.resetSyncedBaseline();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Benchmark failed:', err);
  process.exit(1);
});
