/**
 * scratch/verify_ledger_hero_profile_merge.mjs
 *
 * Verifies multi-device hero profile merging in authoritative ledger mode:
 *  1. walletService snapshot firing within the 400ms profile debounce window preserves
 *     unsaved local edits to storyMemory, bedtimeHistory, worldMapProgress, and gameMasteryMap
 *     while applying server wallet updates.
 *  2. Two simulated devices concurrently editing different keys in worldMapProgress,
 *     gameMasteryMap, storyMemory, bedtimeHistory, pictureBookLibrary, expeditionHistory,
 *     activeExpeditions, unlockedArtifacts, dentalBattleHistory, cleanseAlbum,
 *     brushStreakData, weeklyChallenges, and arcadeSessionHistory converge to the union
 *     via transactional updateHeroProfileFields.
 *  3. Conflicting edits to interests, focusHabits, readingLevel, gameDifficulty, and
 *     storyAgeBand converge on the newer profileFieldStamps timestamp across both devices.
 *  4. Offline transactional profile write failures queue merged local state and retry cleanly
 *     when connectivity returns.
 *  5. Authoritative-mode hydrateFromCloud triggers an immediate household repair push when
 *     mergeHeroGameProgress retains newer local progress, without writing forbidden hero keys
 *     or looping on frozen heroesMap.
 *  6. firestore.rules allows bounded profileFieldStamps for non-ledger HERO_STAMPED_FIELDS
 *     while keeping currency/ledger keys and fieldStamps inside ledgerHeroFields().
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { store } from '../src/state/store.js';
import { AUTHORITATIVE_FORBIDDEN_KEYS } from '../src/services/firestoreSyncService.js';
import {
  HERO_PROFILE_STAMPED_FIELDS,
  LEDGER_HERO_KEYS,
  mergeHeroProfile
} from '../src/utils/heroProfileMerge.js';

console.log('🧪 Running authoritative hero profile merge, transactional write & stamps suite...');

// Helper: in-memory transactional Firestore mock for households/{code}/heroes/{heroId}
function createMockHeroFirestore(initialDocs = {}) {
  const docs = new Map();
  for (const [path, data] of Object.entries(initialDocs)) {
    docs.set(path, JSON.parse(JSON.stringify(data)));
  }
  let txCount = 0;
  let updateDocCount = 0;
  let offline = false;

  const db = { __mock: true };
  const firestoreMod = {
    doc(_db, ...segments) {
      return { path: segments.join('/') };
    },
    increment(delta) {
      return { __inc: delta };
    },
    async runTransaction(_db, updateFn) {
      if (offline) {
        const err = new Error('Client is offline');
        err.code = 'unavailable';
        throw err;
      }
      txCount += 1;
      const staged = [];
      const tx = {
        async get(ref) {
          const data = docs.get(ref.path);
          return {
            exists: () => data !== undefined,
            data: () => (data !== undefined ? JSON.parse(JSON.stringify(data)) : undefined)
          };
        },
        update(ref, patch) {
          staged.push({ path: ref.path, patch: JSON.parse(JSON.stringify(patch)) });
        }
      };
      await updateFn(tx);
      for (const { path, patch } of staged) {
        const cur = docs.get(path) || {};
        const next = { ...cur };
        for (const [k, v] of Object.entries(patch)) {
          if (v && typeof v === 'object' && typeof v.__inc === 'number') {
            next[k] = (Number(next[k]) || 0) + v.__inc;
          } else {
            next[k] = v;
          }
        }
        docs.set(path, next);
      }
    },
    async updateDoc(ref, patch) {
      if (offline) {
        const err = new Error('Client is offline');
        err.code = 'unavailable';
        throw err;
      }
      updateDocCount += 1;
      const cur = docs.get(ref.path) || {};
      docs.set(ref.path, { ...cur, ...JSON.parse(JSON.stringify(patch)) });
    }
  };

  return {
    db,
    firestoreMod,
    getDocData: (path) => JSON.parse(JSON.stringify(docs.get(path) || {})),
    setOffline: (val) => { offline = Boolean(val); },
    getStats: () => ({ txCount, updateDocCount })
  };
}

// ---------------------------------------------------------------------------
// 1. Wallet update arriving within 400ms of local profile edits preserves BOTH
// ---------------------------------------------------------------------------
{
  const heroId = 'hero_merge_1';
  const baseHero = {
    id: heroId,
    name: 'Nova',
    coins: 50,
    points: 20,
    tokens: 50,
    xp: 100,
    level: 2,
    sparks: 5,
    activePetId: '1',
    unlockedPetIds: ['1'],
    storyMemory: { ledger: [{ id: 's_old', t: 1000, title: 'Old Story' }], recurringCharacters: [] },
    bedtimeHistory: [{ id: 's_old', title: 'Old Story', timestamp: 1000 }],
    worldMapProgress: {
      discoveredSecrets: ['secret_base'],
      unlockedChestIds: [],
      claimedLandmarkIds: [],
      landmarkInteractionCounts: { tower: 1 },
      season: 'auto',
      islandTimeOverride: null,
      bedtimeLullabyActive: false,
      toyBoxInteractions: { applesHarvested: 1, waterfallSplashes: 0, chimesPlayed: 0 }
    },
    gameMasteryMap: {
      math_dash: { stars: 2, completedCount: 1, highScore: 100, lastPlayed: '2026-12-20T10:00:00Z' }
    }
  };

  store.state.household = { ...(store.state.household || {}), syncCode: 'MERGE1' };
  store.state.heroes = [JSON.parse(JSON.stringify(baseHero))];
  store.state.selectedHero = store.state.heroes[0];
  store.resetHeroFieldBaseline();

  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: {
      [heroId]: {
        heroId,
        version: 1,
        heroLevel: 2,
        balances: { HABIT_TOKENS: 50, GOLD_POINTS: 20, HERO_XP: 100 },
        pets: { 1: { PET_SPARKS: 5, PET_XP: 10, level: 1 } }
      }
    },
    heroes: [JSON.parse(JSON.stringify(baseHero))],
    fromCache: false
  });

  // Stub updateHeroProfileFields so the 400ms timer never tries to reach live Firestore.
  const origUpdate = ledgerClient.updateHeroProfileFields;
  const capturedWrites = [];
  ledgerClient.updateHeroProfileFields = async (code, id, fields) => {
    capturedWrites.push({ code, id, fields: JSON.parse(JSON.stringify(fields)) });
    return true;
  };

  try {
    // Make local edits and call saveState() (starts the 400ms debounce timer).
    const h = store.state.selectedHero;
    h.storyMemory = {
      ledger: [
        { id: 's_local', t: 2000, title: 'Local Bedtime Tale' },
        { id: 's_old', t: 1000, title: 'Old Story' }
      ],
      recurringCharacters: [{ name: 'Barnaby', role: 'friend', trait: 'kind', count: 1, lastSeen: 2000 }]
    };
    h.bedtimeHistory = [
      { id: 's_local', title: 'Local Bedtime Tale', timestamp: 2000 },
      { id: 's_old', title: 'Old Story', timestamp: 1000 }
    ];
    h.worldMapProgress.discoveredSecrets.push('secret_tablet');
    h.worldMapProgress.landmarkInteractionCounts.tower = 3;
    h.gameMasteryMap.phonics_quest = { stars: 3, completedCount: 2, highScore: 240, lastPlayed: '2026-12-22T12:00:00Z' };
    store.saveState();

    // Within the 400ms window, a parent approves a chore on another device:
    // walletService notifies with a NEW wallet balance and the OLD hero profile.
    walletService._injectSnapshotForTest({
      wallets: {
        [heroId]: {
          heroId,
          version: 2,
          heroLevel: 3,
          balances: { HABIT_TOKENS: 85, GOLD_POINTS: 45, HERO_XP: 250 },
          pets: { 1: { PET_SPARKS: 5, PET_XP: 10, level: 1 } }
        }
      },
      heroes: [JSON.parse(JSON.stringify(baseHero))],
      fromCache: false
    });

    const after = store.state.heroes.find((x) => x.id === heroId);
    assert.equal(after.coins, 85, 'server wallet HABIT_TOKENS update applied');
    assert.equal(after.points, 45, 'server wallet GOLD_POINTS update applied');
    assert.equal(store.state.selectedHero.coins, 85, 'selectedHero wallet update applied');
    assert.ok(after.storyMemory.ledger.some((e) => e.id === 's_local'), 'local storyMemory preserved across wallet snapshot');
    assert.ok(after.bedtimeHistory.some((e) => e.id === 's_local'), 'local bedtimeHistory preserved across wallet snapshot');
    assert.ok(after.worldMapProgress.discoveredSecrets.includes('secret_tablet'), 'local worldMapProgress preserved');
    assert.equal(after.worldMapProgress.landmarkInteractionCounts.tower, 3, 'local landmark count preserved');
    assert.equal(after.gameMasteryMap.phonics_quest?.stars, 3, 'local gameMasteryMap preserved');

    // Trigger immediate profile sync to verify the repair patch contains local edits.
    store.__syncLedgerProfilesNow();
    assert.ok(capturedWrites.length >= 1, 'profile sync wrote local edits');
    const lastPatch = capturedWrites[capturedWrites.length - 1].fields;
    assert.ok(lastPatch.storyMemory.ledger.some((e) => e.id === 's_local'));
    assert.ok(lastPatch.bedtimeHistory.some((e) => e.id === 's_local'));
    assert.ok(lastPatch.worldMapProgress.discoveredSecrets.includes('secret_tablet'));
    assert.equal(lastPatch.gameMasteryMap.phonics_quest.stars, 3);
    console.log('  ✅ walletService snapshot within 400ms window preserves local edits + applies wallet balance');
  } finally {
    ledgerClient.updateHeroProfileFields = origUpdate;
  }
}

// ---------------------------------------------------------------------------
// 2. Concurrent multi-device transactional writes converge to the union
// ---------------------------------------------------------------------------
{
  const CODE = 'CONCUR1';
  const HERO = 'hero_duo';
  const docPath = `households/${CODE}/heroes/${HERO}`;
  const mockFs = createMockHeroFirestore({
    [docPath]: {
      id: HERO,
      name: 'Leo',
      worldMapProgress: { discoveredSecrets: ['s0'], unlockedChestIds: [], claimedLandmarkIds: [], landmarkInteractionCounts: { cave: 1 }, toyBoxInteractions: { applesHarvested: 1, waterfallSplashes: 0, chimesPlayed: 0 } },
      gameMasteryMap: { math: { stars: 1, completedCount: 1, highScore: 50, lastPlayed: '2026-12-20T00:00:00Z' } },
      storyMemory: { ledger: [{ id: 'st_0', t: 100, title: 'Intro' }], recurringCharacters: [] },
      bedtimeHistory: [{ id: 'st_0', title: 'Intro', timestamp: 100 }],
      pictureBookLibrary: { preferredLevel: '2', readAlongOnly: false, savedSlugs: [], recentlyOpened: [] },
      expeditionHistory: [],
      activeExpeditions: [{ id: 'exp_1', petId: '1' }, { id: 'exp_2', petId: '2' }],
      unlockedArtifacts: ['art_0'],
      dentalBattleHistory: [],
      cleanseAlbum: {},
      brushStreakData: { count: 2, lastDate: '2026-12-21', morningDate: '2026-12-21', eveningDate: null },
      weeklyChallenges: { '2026-W51': { challengeId: 'c1', progress: 1, target: 3, completed: false } },
      arcadeSessionHistory: []
    }
  });

  // Device A writes its edits
  const okA = await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    worldMapProgress: { discoveredSecrets: ['s0', 's_device_a'], unlockedChestIds: ['chest_a'], landmarkInteractionCounts: { cave: 4, peak: 2 }, toyBoxInteractions: { applesHarvested: 3, waterfallSplashes: 0, chimesPlayed: 0 } },
    gameMasteryMap: { math: { stars: 3, completedCount: 2, highScore: 150, lastPlayed: '2026-12-22T09:00:00Z' }, spelling: { stars: 2, completedCount: 1, highScore: 90, lastPlayed: '2026-12-22T09:05:00Z' } },
    storyMemory: { ledger: [{ id: 'st_a', t: 200, title: 'Story A' }], recurringCharacters: [{ name: 'Pip', role: 'owl', trait: 'wise', count: 1, lastSeen: 200 }] },
    bedtimeHistory: [{ id: 'st_a', title: 'Story A', timestamp: 200 }],
    pictureBookLibrary: { preferredLevel: '2', readAlongOnly: false, savedSlugs: ['100-book-a'], recentlyOpened: [{ slug: '100-book-a', title: 'Book A', level: 2, openedAt: 2000 }] },
    expeditionHistory: [{ id: 'exp_1', petId: '1', claimedAt: 2000 }],
    activeExpeditions: [{ id: 'exp_2', petId: '2' }],
    unlockedArtifacts: ['art_0', 'art_a'],
    dentalBattleHistory: [{ id: 'db_a', bossId: 'sugar_bandit', timestamp: 2000 }],
    cleanseAlbum: { sugar_bandit: { cleansedCount: 2, bestSpeedScrubMs: 12000, bestSpeedScrubMultiplier: 2, bestCadence: 90, flawlessCount: 1, lastCleansedAt: '2026-12-22T08:00:00Z' } },
    brushStreakData: { count: 3, lastDate: '2026-12-22', morningDate: '2026-12-22', eveningDate: null },
    weeklyChallenges: { '2026-W51': { challengeId: 'c1', progress: 2, target: 3, completed: false } },
    arcadeSessionHistory: [{ gameId: 'dino_hop', score: 120, timestamp: 2000 }]
  }, {}, mockFs.db, mockFs.firestoreMod);
  assert.equal(okA, true);

  // Device B (starting from stale pre-A state) writes its concurrent edits
  const okB = await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    worldMapProgress: { discoveredSecrets: ['s0', 's_device_b'], unlockedChestIds: ['chest_b'], landmarkInteractionCounts: { cave: 2, lagoon: 5 }, toyBoxInteractions: { applesHarvested: 1, waterfallSplashes: 4, chimesPlayed: 0 } },
    gameMasteryMap: { math: { stars: 2, completedCount: 3, highScore: 120, lastPlayed: '2026-12-22T10:00:00Z' }, science: { stars: 3, completedCount: 1, highScore: 200, lastPlayed: '2026-12-22T10:05:00Z' } },
    storyMemory: { ledger: [{ id: 'st_b', t: 300, title: 'Story B' }], recurringCharacters: [{ name: 'Milo', role: 'fox', trait: 'brave', count: 1, lastSeen: 300 }] },
    bedtimeHistory: [{ id: 'st_b', title: 'Story B', timestamp: 300 }],
    pictureBookLibrary: { preferredLevel: '2', readAlongOnly: false, savedSlugs: ['200-book-b'], recentlyOpened: [{ slug: '200-book-b', title: 'Book B', level: 2, openedAt: 3000 }] },
    expeditionHistory: [{ id: 'exp_b', petId: '3', claimedAt: 3000 }],
    activeExpeditions: [{ id: 'exp_1', petId: '1' }, { id: 'exp_3', petId: '3' }],
    unlockedArtifacts: ['art_0', 'art_b'],
    dentalBattleHistory: [{ id: 'db_b', bossId: 'plaque_king', timestamp: 3000 }],
    cleanseAlbum: { sugar_bandit: { cleansedCount: 1, bestSpeedScrubMs: 10500, bestSpeedScrubMultiplier: 3, bestCadence: 85, flawlessCount: 2, lastCleansedAt: '2026-12-22T09:00:00Z' }, plaque_king: { cleansedCount: 1, bestSpeedScrubMs: 15000, bestSpeedScrubMultiplier: 1, bestCadence: 80, flawlessCount: 0, lastCleansedAt: '2026-12-22T09:30:00Z' } },
    brushStreakData: { count: 3, lastDate: '2026-12-22', morningDate: '2026-12-21', eveningDate: '2026-12-22' },
    weeklyChallenges: { '2026-W51': { challengeId: 'c1', progress: 3, target: 3, completed: true, completedAt: '2026-12-22T10:00:00Z' } },
    arcadeSessionHistory: [{ gameId: 'star_catcher', score: 300, timestamp: 3000 }]
  }, {}, mockFs.db, mockFs.firestoreMod);
  assert.equal(okB, true);
  assert.equal(mockFs.getStats().txCount, 2, 'both concurrent writes used Firestore runTransaction');

  const finalDoc = mockFs.getDocData(docPath);
  assert.deepEqual(new Set(finalDoc.worldMapProgress.discoveredSecrets), new Set(['s0', 's_device_a', 's_device_b']));
  assert.deepEqual(new Set(finalDoc.worldMapProgress.unlockedChestIds), new Set(['chest_a', 'chest_b']));
  assert.equal(finalDoc.worldMapProgress.landmarkInteractionCounts.cave, 4);
  assert.equal(finalDoc.worldMapProgress.landmarkInteractionCounts.peak, 2);
  assert.equal(finalDoc.worldMapProgress.landmarkInteractionCounts.lagoon, 5);
  assert.equal(finalDoc.worldMapProgress.toyBoxInteractions.applesHarvested, 3);
  assert.equal(finalDoc.worldMapProgress.toyBoxInteractions.waterfallSplashes, 4);

  assert.equal(finalDoc.gameMasteryMap.math.stars, 3);
  assert.equal(finalDoc.gameMasteryMap.math.completedCount, 3);
  assert.equal(finalDoc.gameMasteryMap.math.highScore, 150);
  assert.equal(finalDoc.gameMasteryMap.spelling.stars, 2);
  assert.equal(finalDoc.gameMasteryMap.science.stars, 3);

  assert.deepEqual(new Set(finalDoc.storyMemory.ledger.map((e) => e.id)), new Set(['st_0', 'st_a', 'st_b']));
  assert.deepEqual(new Set(finalDoc.storyMemory.recurringCharacters.map((c) => c.name)), new Set(['Pip', 'Milo']));
  assert.deepEqual(new Set(finalDoc.bedtimeHistory.map((e) => e.id)), new Set(['st_0', 'st_a', 'st_b']));
  assert.deepEqual(new Set(finalDoc.pictureBookLibrary.recentlyOpened.map((e) => e.slug)), new Set(['100-book-a', '200-book-b']));
  assert.deepEqual(new Set(finalDoc.expeditionHistory.map((e) => e.id)), new Set(['exp_1', 'exp_b']));
  // exp_1 was claimed by Device A so it must not remain in activeExpeditions!
  assert.deepEqual(new Set(finalDoc.activeExpeditions.map((e) => e.id)), new Set(['exp_2', 'exp_3']));
  assert.deepEqual(new Set(finalDoc.unlockedArtifacts), new Set(['art_0', 'art_a', 'art_b']));
  assert.deepEqual(new Set(finalDoc.dentalBattleHistory.map((e) => e.id)), new Set(['db_a', 'db_b']));
  assert.equal(finalDoc.cleanseAlbum.sugar_bandit.cleansedCount, 2);
  assert.equal(finalDoc.cleanseAlbum.sugar_bandit.bestSpeedScrubMs, 10500);
  assert.equal(finalDoc.cleanseAlbum.plaque_king.cleansedCount, 1);
  assert.equal(finalDoc.brushStreakData.morningDate, '2026-12-22');
  assert.equal(finalDoc.brushStreakData.eveningDate, '2026-12-22');
  assert.equal(finalDoc.weeklyChallenges['2026-W51'].completed, true);
  assert.equal(finalDoc.weeklyChallenges['2026-W51'].progress, 3);
  assert.equal(finalDoc.arcadeSessionHistory.length, 2);
  console.log('  ✅ concurrent multi-device transactional writes converge to union across all profile fields');
}

// ---------------------------------------------------------------------------
// 3. Conflicting parent edits to interests, focusHabits, readingLevel,
//    gameDifficulty, and storyAgeBand converge on newest profileFieldStamps
// ---------------------------------------------------------------------------
{
  const CODE = 'STAMP1';
  const HERO = 'hero_stamps';
  const docPath = `households/${CODE}/heroes/${HERO}`;
  const mockFs = createMockHeroFirestore({
    [docPath]: {
      id: HERO,
      name: 'Maya',
      interests: ['cats'],
      focusHabits: ['brushing_teeth'],
      readingLevel: 'early',
      gameDifficulty: 'medium',
      storyProfile: { ageBand: '5-6', tone: 'calm', pronouns: 'she', petPronouns: 'they' },
      profileFieldStamps: {
        interests: 1000,
        focusHabits: 1000,
        readingLevel: 1000,
        gameDifficulty: 1000,
        storyAgeBand: 1000
      }
    }
  });

  // Device B (newer at t=3000) updates tier + interests
  await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    interests: ['dinosaurs', 'robots'],
    readingLevel: 'independent',
    gameDifficulty: 'hard',
    storyProfile: { ageBand: '7-8', tone: 'calm', pronouns: 'she', petPronouns: 'they' },
    profileFieldStamps: {
      interests: 3000,
      readingLevel: 3000,
      gameDifficulty: 3000,
      storyAgeBand: 3000
    }
  }, {}, mockFs.db, mockFs.firestoreMod);

  // Device A (older at t=2000 for interests & tier, but NEWER at t=4000 for focusHabits) writes next
  await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    interests: ['unicorns'],
    focusHabits: ['reading_homework', 'bedtime_rest'],
    readingLevel: 'pre_reader',
    gameDifficulty: 'easy',
    storyProfile: { ageBand: '3-4', tone: 'calm', pronouns: 'she', petPronouns: 'they' },
    profileFieldStamps: {
      interests: 2000,
      focusHabits: 4000,
      readingLevel: 2000,
      gameDifficulty: 2000,
      storyAgeBand: 2000
    }
  }, {}, mockFs.db, mockFs.firestoreMod);

  const converged = mockFs.getDocData(docPath);
  assert.deepEqual(converged.interests, ['dinosaurs', 'robots'], 'newer interests (t=3000) beats older (t=2000)');
  assert.deepEqual(converged.focusHabits, ['reading_homework', 'bedtime_rest'], 'newer focusHabits (t=4000) wins');
  assert.equal(converged.readingLevel, 'independent', 'newer tier readingLevel (t=3000) wins');
  assert.equal(converged.gameDifficulty, 'hard', 'newer tier gameDifficulty (t=3000) wins');
  assert.equal(converged.storyProfile.ageBand, '7-8', 'newer tier storyAgeBand (t=3000) wins');
  assert.equal(converged.profileFieldStamps.interests, 3000);
  assert.equal(converged.profileFieldStamps.focusHabits, 4000);

  // Also verify Device A merging the converged remote snapshot converges locally too
  const { merged: devALocal } = mergeHeroProfile({
    id: HERO,
    interests: ['unicorns'],
    focusHabits: ['reading_homework', 'bedtime_rest'],
    readingLevel: 'pre_reader',
    gameDifficulty: 'easy',
    storyProfile: { ageBand: '3-4', tone: 'calm', pronouns: 'she', petPronouns: 'they' },
    profileFieldStamps: { interests: 2000, focusHabits: 4000, readingLevel: 2000, gameDifficulty: 2000, storyAgeBand: 2000 }
  }, converged, { preferLocal: false, excludeLedgerKeys: true });
  assert.deepEqual(devALocal.interests, ['dinosaurs', 'robots']);
  assert.deepEqual(devALocal.focusHabits, ['reading_homework', 'bedtime_rest']);
  assert.equal(devALocal.readingLevel, 'independent');
  assert.equal(devALocal.gameDifficulty, 'hard');
  assert.equal(devALocal.storyProfile.ageBand, '7-8');
  console.log('  ✅ conflicting parent personalization edits converge on newest profileFieldStamps');
}

// ---------------------------------------------------------------------------
// 4. Offline transactional writes queue merged local state & retry on reconnect
// ---------------------------------------------------------------------------
{
  ledgerClient._resetForTest();
  const CODE = 'OFFLINE1';
  const HERO = 'hero_off';
  const docPath = `households/${CODE}/heroes/${HERO}`;
  const mockFs = createMockHeroFirestore({
    [docPath]: {
      id: HERO,
      name: 'Sam',
      worldMapProgress: { discoveredSecrets: ['s_remote'] }
    }
  });
  mockFs.setOffline(true);

  const r1 = await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    worldMapProgress: { discoveredSecrets: ['s_off_1'] }
  }, {}, mockFs.db, mockFs.firestoreMod);
  assert.equal(r1, false, 'offline write returns false and queues');
  const r2 = await ledgerClient.updateHeroProfileFields(CODE, HERO, {
    worldMapProgress: { discoveredSecrets: ['s_off_2'] }
  }, {}, mockFs.db, mockFs.firestoreMod);
  assert.equal(r2, false);
  assert.equal(ledgerClient.getPendingProfileWriteCount(), 1, 'multiple offline writes merge into 1 queued hero write');

  // Reconnect and flush
  mockFs.setOffline(false);
  const res = await ledgerClient.flushPendingProfileWrites();
  assert.equal(res.flushed, 1);
  assert.equal(res.remaining, 0);
  const flushedDoc = mockFs.getDocData(docPath);
  assert.deepEqual(new Set(flushedDoc.worldMapProgress.discoveredSecrets), new Set(['s_remote', 's_off_1', 's_off_2']));
  console.log('  ✅ offline transactional writes merge locally and flush cleanly when connectivity returns');
}

// ---------------------------------------------------------------------------
// 4b. Multi-hero offline flush runs with bounded concurrency & error isolation
// ---------------------------------------------------------------------------
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function createDelayedMockHeroFirestore(initialDocs = {}, { delayMs = 30 } = {}) {
    const base = createMockHeroFirestore(initialDocs);
    let inFlight = 0;
    let peakInFlight = 0;
    const errorByPath = new Map();
    const onTxStartHooks = new Map();

    const wrappedFirestoreMod = {
      ...base.firestoreMod,
      async runTransaction(dbArg, updateFn) {
        inFlight += 1;
        if (inFlight > peakInFlight) peakInFlight = inFlight;
        try {
          let touchedPath = null;
          const wrappedUpdateFn = async (tx) => {
            const wrappedTx = {
              async get(ref) {
                touchedPath = ref.path;
                const hook = onTxStartHooks.get(ref.path);
                if (hook) {
                  onTxStartHooks.delete(ref.path);
                  await hook();
                }
                const injected = errorByPath.get(ref.path);
                if (injected) throw injected;
                if (delayMs > 0) await sleep(delayMs);
                return tx.get(ref);
              },
              update(ref, patch) {
                touchedPath = ref.path;
                return tx.update(ref, patch);
              }
            };
            return updateFn(wrappedTx);
          };
          await base.firestoreMod.runTransaction(dbArg, wrappedUpdateFn);
          return touchedPath;
        } finally {
          inFlight -= 1;
        }
      }
    };

    return {
      ...base,
      firestoreMod: wrappedFirestoreMod,
      getPeakInFlight: () => peakInFlight,
      resetPeakInFlight: () => { peakInFlight = 0; },
      setPathError: (path, err) => {
        if (err) errorByPath.set(path, err);
        else errorByPath.delete(path);
      },
      onPathTxStart: (path, fn) => { onTxStartHooks.set(path, fn); }
    };
  }

  // 4b-1: Bounded concurrency (limit=3 across 6 heroes) beats sequential execution
  try {
    ledgerClient._resetForTest();
    const CODE = 'CONCUR_FLUSH';
    const heroIds = ['hero_c1', 'hero_c2', 'hero_c3', 'hero_c4', 'hero_c5', 'hero_c6'];
    const initialDocs = {};
    for (const id of heroIds) {
      initialDocs[`households/${CODE}/heroes/${id}`] = {
        id,
        name: id,
        worldMapProgress: { discoveredSecrets: ['base'] }
      };
    }
    const DELAY_MS = 35;
    const CONCURRENCY_LIMIT = 3;
    const mockFs = createDelayedMockHeroFirestore(initialDocs, { delayMs: DELAY_MS });
    mockFs.setOffline(true);

    for (const id of heroIds) {
      const ok = await ledgerClient.updateHeroProfileFields(CODE, id, {
        worldMapProgress: { discoveredSecrets: [`secret_${id}`] }
      }, {}, mockFs.db, mockFs.firestoreMod);
      assert.equal(ok, false, `offline write queued for ${id}`);
    }
    assert.equal(ledgerClient.getPendingProfileWriteCount(), heroIds.length);

    ledgerClient.setMaxConcurrentCallsForTest(CONCURRENCY_LIMIT);
    mockFs.setOffline(false);

    const startMs = Date.now();
    const res = await ledgerClient.flushPendingProfileWrites();
    const elapsedMs = Date.now() - startMs;

    assert.equal(res.flushed, heroIds.length, 'all 6 queued heroes flushed');
    assert.equal(res.remaining, 0, 'no heroes remaining after successful flush');
    assert.equal(mockFs.getPeakInFlight(), CONCURRENCY_LIMIT, 'peak concurrency matches setMaxConcurrentCallsForTest');
    assert.ok(
      elapsedMs < DELAY_MS * heroIds.length * 0.8,
      `parallel flush (${elapsedMs}ms) must beat sequential time (${DELAY_MS * heroIds.length}ms)`
    );
    for (const id of heroIds) {
      const docData = mockFs.getDocData(`households/${CODE}/heroes/${id}`);
      assert.deepEqual(
        new Set(docData.worldMapProgress.discoveredSecrets),
        new Set(['base', `secret_${id}`]),
        `hero ${id} merged and persisted`
      );
    }

    // 4b-2: Offline error re-queues only the failed hero while siblings flush
    ledgerClient._resetForTest();
    const partialHeroIds = ['hero_p1', 'hero_p2', 'hero_p3', 'hero_p4'];
    const partialDocs = {};
    for (const id of partialHeroIds) {
      partialDocs[`households/${CODE}/heroes/${id}`] = {
        id,
        name: id,
        worldMapProgress: { discoveredSecrets: ['init'] }
      };
    }
    const partialFs = createDelayedMockHeroFirestore(partialDocs, { delayMs: 10 });
    partialFs.setOffline(true);
    for (const id of partialHeroIds) {
      await ledgerClient.updateHeroProfileFields(CODE, id, {
        worldMapProgress: { discoveredSecrets: [`p_${id}`] }
      }, {}, partialFs.db, partialFs.firestoreMod);
    }
    assert.equal(ledgerClient.getPendingProfileWriteCount(), 4);

    const offlineErr = new Error('Client is offline');
    offlineErr.code = 'unavailable';
    const failingPath = `households/${CODE}/heroes/hero_p2`;
    partialFs.setOffline(false);
    partialFs.setPathError(failingPath, offlineErr);

    const partialRes = await ledgerClient.flushPendingProfileWrites();
    assert.equal(partialRes.flushed, 3, '3 healthy heroes flushed');
    assert.equal(partialRes.remaining, 1, 'only the offline hero remains queued');
    assert.equal(ledgerClient.getPendingProfileWriteCount(), 1);
    for (const id of ['hero_p1', 'hero_p3', 'hero_p4']) {
      assert.ok(
        partialFs.getDocData(`households/${CODE}/heroes/${id}`).worldMapProgress.discoveredSecrets.includes(`p_${id}`),
        `sibling ${id} persisted despite hero_p2 offline failure`
      );
    }
    assert.ok(
      !partialFs.getDocData(failingPath).worldMapProgress.discoveredSecrets.includes('p_hero_p2'),
      'failed hero_p2 was not persisted yet'
    );

    // Clear the error and retry: remaining hero flushes cleanly
    partialFs.setPathError(failingPath, null);
    const retryRes = await ledgerClient.flushPendingProfileWrites();
    assert.equal(retryRes.flushed, 1, 'retried hero_p2 flushed');
    assert.equal(retryRes.remaining, 0, 'queue empty after retry');
    assert.ok(
      partialFs.getDocData(failingPath).worldMapProgress.discoveredSecrets.includes('p_hero_p2'),
      'hero_p2 persisted on retry'
    );

    // 4b-3: Non-network error does not block sibling heroes or throw out of flush
    ledgerClient._resetForTest();
    const errHeroIds = ['hero_e1', 'hero_e2', 'hero_e3', 'hero_e4'];
    const errDocs = {};
    for (const id of errHeroIds) {
      errDocs[`households/${CODE}/heroes/${id}`] = {
        id,
        name: id,
        worldMapProgress: { discoveredSecrets: ['init'] }
      };
    }
    const errFs = createDelayedMockHeroFirestore(errDocs, { delayMs: 10 });
    errFs.setOffline(true);
    for (const id of errHeroIds) {
      await ledgerClient.updateHeroProfileFields(CODE, id, {
        worldMapProgress: { discoveredSecrets: [`e_${id}`] }
      }, {}, errFs.db, errFs.firestoreMod);
    }
    const permErr = new Error('Missing or insufficient permissions');
    permErr.code = 'permission-denied';
    const permPath = `households/${CODE}/heroes/hero_e1`;
    errFs.setOffline(false);
    errFs.setPathError(permPath, permErr);

    const errRes = await ledgerClient.flushPendingProfileWrites();
    assert.equal(errRes.flushed, 3, 'sibling heroes still flush when one hero throws non-network error');
    assert.equal(errRes.remaining, 0, 'non-network error is not re-queued');
    for (const id of ['hero_e2', 'hero_e3', 'hero_e4']) {
      assert.ok(
        errFs.getDocData(`households/${CODE}/heroes/${id}`).worldMapProgress.discoveredSecrets.includes(`e_${id}`),
        `sibling ${id} persisted despite hero_e1 permission-denied`
      );
    }

    // 4b-4: Newer offline edit queued mid-flush is not deleted by the active flush
    ledgerClient._resetForTest();
    const midPath = `households/${CODE}/heroes/hero_mid`;
    const midFs = createDelayedMockHeroFirestore({
      [midPath]: { id: 'hero_mid', name: 'Mid', worldMapProgress: { discoveredSecrets: ['init'] } }
    }, { delayMs: 15 });
    midFs.setOffline(true);
    await ledgerClient.updateHeroProfileFields(CODE, 'hero_mid', {
      worldMapProgress: { discoveredSecrets: ['edit_1'] }
    }, {}, midFs.db, midFs.firestoreMod);
    midFs.setOffline(false);

    // While edit_1 is in flight, queue a newer offline edit_2 under the same key
    midFs.onPathTxStart(midPath, async () => {
      const offlineOnlyFs = createMockHeroFirestore({});
      offlineOnlyFs.setOffline(true);
      await ledgerClient.updateHeroProfileFields(CODE, 'hero_mid', {
        worldMapProgress: { discoveredSecrets: ['edit_2'] }
      }, {}, midFs.db, offlineOnlyFs.firestoreMod);
    });

    const midRes1 = await ledgerClient.flushPendingProfileWrites();
    assert.equal(midRes1.flushed, 1, 'initial snapshotted edit flushed');
    assert.equal(midRes1.remaining, 1, 'newer edit queued mid-flush was preserved');
    assert.ok(
      midFs.getDocData(midPath).worldMapProgress.discoveredSecrets.includes('edit_1'),
      'edit_1 persisted'
    );

    console.log('  ✅ multi-hero offline flush runs with bounded concurrency, isolates errors, and preserves mid-flush edits');
  } finally {
    ledgerClient._resetForTest();
  }
}

// ---------------------------------------------------------------------------
// 5. Authoritative-mode gameProgress repair push without writing forbidden hero keys
// ---------------------------------------------------------------------------
{
  const heroId = 'hero_gp_1';
  store.state.heroes = [{
    id: heroId,
    name: 'Kai',
    coins: 200,
    points: 50,
    tokens: 200,
    xp: 300,
    level: 3,
    sparks: 10,
    activePetId: '1',
    unlockedPetIds: ['1'],
    fieldStamps: { coins: Date.now(), points: Date.now() }
  }];
  store.state.selectedHero = store.state.heroes[0];
  store.state.gameProgress = {
    [heroId]: {
      tiers: { math: 'hard', reading: null, general: null },
      tierStamps: { math: 5000, reading: 0, general: 0 },
      games: {
        star_math: {
          stars: 3,
          plays: 4,
          bestScore: 980,
          lastPlayed: 5000
        }
      }
    }
  };

  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: {
      [heroId]: {
        heroId,
        version: 3,
        heroLevel: 3,
        balances: { HABIT_TOKENS: 200, GOLD_POINTS: 50, HERO_XP: 300 },
        pets: { 1: { PET_SPARKS: 10, PET_XP: 20, level: 2 } }
      }
    },
    heroes: [{ id: heroId, name: 'Kai' }],
    fromCache: false
  });

  const immediatePushes = [];
  store.syncService = {
    ...(store.syncService || {}),
    pushStateToCloud: (immediate) => { immediatePushes.push(Boolean(immediate)); },
    hasPendingLocalChanges: () => false,
    getDeviceId: () => 'dev_tablet'
  };

  // Remote household doc has older gameProgress + frozen pre-cutover heroesMap
  store.hydrateFromCloud({
    ledgerMode: 'authoritative',
    lastWriterSessionId: 'sess_other',
    lastWriterDeviceId: 'dev_phone',
    heroesMap: {
      [heroId]: { id: heroId, name: 'Kai', coins: 10, points: 5, fieldStamps: { coins: 1, points: 1 } }
    },
    gameProgress: {
      [heroId]: {
        tiers: { math: 'easy', reading: null, general: null },
        tierStamps: { math: 1000, reading: 0, general: 0 },
        games: {
          star_math: {
            stars: 1,
            plays: 1,
            bestScore: 400,
            lastPlayed: 1000
          }
        }
      }
    }
  });

  assert.equal(immediatePushes.length, 1, 'authoritative mode immediately triggers household repair push for newer local gameProgress');
  assert.equal(immediatePushes[0], true, 'repair push is immediate (true)');
  assert.equal(store.state.gameProgress[heroId].tiers.math, 'hard', 'newer local gameProgress tier retained');
  assert.equal(store.state.heroes[0].coins, 200, 'authoritative server wallet balance preserved');
  assert.ok(AUTHORITATIVE_FORBIDDEN_KEYS.has('heroes') && AUTHORITATIVE_FORBIDDEN_KEYS.has('heroesMap') && AUTHORITATIVE_FORBIDDEN_KEYS.has('selectedHero'), 'forbidden hero keys remain blocked from household doc pushes');

  // Subsequent snapshot with matching gameProgress + frozen heroesMap does NOT trigger another push (no loop!)
  store.hydrateFromCloud({
    ledgerMode: 'authoritative',
    lastWriterSessionId: 'sess_other',
    lastWriterDeviceId: 'dev_phone',
    heroesMap: {
      [heroId]: { id: heroId, name: 'Kai', coins: 10, points: 5, fieldStamps: { coins: 1, points: 1 } }
    },
    gameProgress: JSON.parse(JSON.stringify(store.state.gameProgress))
  });
  assert.equal(immediatePushes.length, 1, 'frozen heroesMap alone never triggers a repair push loop in authoritative mode');
  console.log('  ✅ authoritative gameProgress repair push triggers immediately without hero-sync loops');
}

// ---------------------------------------------------------------------------
// 6. firestore.rules validation contract for profileFieldStamps vs ledgerHeroFields
// ---------------------------------------------------------------------------
{
  const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.ok(rulesText.includes('function allowedProfileStampKeys()'), 'firestore.rules defines allowedProfileStampKeys()');
  assert.ok(rulesText.includes('function isValidProfileFieldStamps(data)'), 'firestore.rules defines isValidProfileFieldStamps(data)');
  assert.ok(rulesText.includes('&& isValidProfileFieldStamps(request.resource.data)'), 'heroes/{heroId} update rule enforces isValidProfileFieldStamps');
  assert.ok(rulesText.includes('&& !request.resource.data.keys().hasAny(ledgerHeroFields())'), 'heroes/{heroId} update rule still blocks ledgerHeroFields()');
  assert.ok(rulesText.includes('&& request.resource.data.size() < 200;'), 'heroes/{heroId} size < 200 rule preserved');

  const ledgerBlockMatch = rulesText.match(/function ledgerHeroFields\(\)\s*\{[\s\S]*?\}/);
  assert.ok(ledgerBlockMatch, 'ledgerHeroFields() function found');
  for (const key of LEDGER_HERO_KEYS) {
    assert.ok(ledgerBlockMatch[0].includes(`'${key}'`), `ledgerHeroFields() retains server-only key '${key}'`);
  }

  const allowedBlockMatch = rulesText.match(/function allowedProfileStampKeys\(\)\s*\{[\s\S]*?\}/);
  assert.ok(allowedBlockMatch, 'allowedProfileStampKeys() function found');
  for (const key of HERO_PROFILE_STAMPED_FIELDS) {
    assert.ok(allowedBlockMatch[0].includes(`'${key}'`), `allowedProfileStampKeys() allows non-ledger stamped key '${key}'`);
    assert.ok(!ledgerBlockMatch[0].includes(`'${key}'`), `non-ledger stamped key '${key}' is not in ledgerHeroFields()`);
  }
  for (const key of LEDGER_HERO_KEYS) {
    assert.ok(!allowedBlockMatch[0].includes(`'${key}'`), `ledger key '${key}' is NOT in allowedProfileStampKeys()`);
  }
  console.log('  ✅ firestore.rules profileFieldStamps & ledgerHeroFields() invariants verified');
}

// ---------------------------------------------------------------------------
// 7. Bridge: a pending local save must not revert another device's change
// ---------------------------------------------------------------------------
{
  const { walletService } = await import('../src/services/walletService.js');
  const { store } = await import('../src/state/store.js');
  const id = 'hero_bridge_dirty';
  const profile = { id, name: 'Kai', petNames: { 1: 'Old' }, screenTimeMinutes: 40 };
  store.state.heroes = [{ ...profile, petNames: { 1: 'Old' } }];
  store.state.selectedHero = { ...store.state.heroes[0] };
  walletService._injectSnapshotForTest({ heroes: [{ ...profile }] });

  store.saveState(); // a profile sync is now pending
  store.state.heroes[0].screenTimeMinutes = 55;
  store.state.selectedHero.screenTimeMinutes = 55;
  walletService._injectSnapshotForTest({
    heroes: [{ ...profile, name: 'Kai Renamed', screenTimeMinutes: 30 }]
  });
  assert.equal(store.state.heroes[0].name, 'Kai Renamed', 'unedited field takes the other device\'s change');
  assert.equal(store.state.heroes[0].screenTimeMinutes, 30, 'increment-only screen time follows the server');
  console.log('  ✅ pending local save keeps other devices\' changes');
}

console.log('🎉 All authoritative hero profile merge, transactional write, and stamp tests passed!');
process.exit(0);
