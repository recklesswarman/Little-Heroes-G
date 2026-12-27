import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  mergeDailyJourneyByHero,
  mergeBedtimeStoryLibraries
} from '../src/state/workflows/cloudHydration.js';
import { firestoreSync as firestoreSyncService } from '../src/services/firestoreSyncService.js';
import { setLedgerMode } from '../src/services/walletService.js';
import { recordJourneyCompletion } from '../src/services/journeyCoordinator.js';
import { getDailyStoryHighlights } from '../src/services/journeyCoordinator.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed++;
  }
}

console.log('\nDaily Journey & Bedtime Story Cloud Hydration Verification\n');

const makeHero = (id, name) => ({
  id,
  name,
  level: 2,
  xp: 10,
  xpNext: 100,
  coins: 25,
  points: 10,
  streak: 2,
  title: 'Brave Explorer',
  avatar: 'assets/avatars/hero_1.png',
  activePetId: '1',
  hasChosenStarterPet: true,
  unlockedPetIds: ['1']
});

function resetBaseStore() {
  const maya = makeHero('hero_maya', 'Maya');
  const leo = makeHero('hero_leo', 'Leo');
  store.state.heroes = [maya, leo];
  store.state.selectedHero = maya;
  store.state.household = {
    ...(store.state.household || {}),
    name: 'Test Family',
    syncCode: 'TEST-HYD-1',
    isInitialized: true,
    onboardingStage: 'completed'
  };
  store.state.dailyJourneyByHero = {};
  store.state.bedtimeStoryLibrary = [];
  delete store.state.completedWaypointIds;
  store.state.isDeviceRevoked = false;
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
}

await test('1. mergeDailyJourneyByHero merges concurrent sibling progress and same-hero concurrent activities', () => {
  const local = {
    hero_maya: {
      '2026-05-10': {
        completedWaypointIds: ['wp_morning_brush'],
        completedActivities: [
          { id: 'act_brush', kind: 'habit', title: 'Brush Teeth', zone: 'Morning Lagoon', completedAt: '2026-05-10T08:00:00.000Z' }
        ],
        storyHighlights: [
          { title: 'Brush Teeth', zone: 'Morning Lagoon', kind: 'habit', waypointId: 'wp_morning_brush', completedAt: '2026-05-10T08:00:00.000Z' }
        ]
      }
    }
  };
  const remote = {
    hero_maya: {
      '2026-05-10': {
        completedWaypointIds: ['wp_math_quiz'],
        completedActivities: [
          { id: 'act_quiz', kind: 'game', title: 'Dino Math Quiz', zone: 'World Map', completedAt: '2026-05-10T09:00:00.000Z' }
        ],
        storyHighlights: [
          { title: 'Dino Math Quiz', zone: 'World Map', kind: 'game', waypointId: 'wp_math_quiz', completedAt: '2026-05-10T09:00:00.000Z' }
        ]
      }
    },
    hero_leo: {
      '2026-05-10': {
        completedWaypointIds: ['wp_make_bed'],
        completedActivities: [
          { id: 'act_bed', kind: 'chore', title: 'Make Bed', zone: 'Daily Journey', completedAt: '2026-05-10T08:30:00.000Z' }
        ],
        storyHighlights: [
          { title: 'Make Bed', zone: 'Daily Journey', kind: 'chore', waypointId: 'wp_make_bed', completedAt: '2026-05-10T08:30:00.000Z' }
        ]
      }
    }
  };

  const { merged, changed, localRetainedNewer } = mergeDailyJourneyByHero(local, remote);
  assert.equal(changed, true);
  assert.equal(localRetainedNewer, true);
  assert.deepEqual(
    new Set(merged.hero_maya['2026-05-10'].completedWaypointIds),
    new Set(['wp_morning_brush', 'wp_math_quiz'])
  );
  assert.equal(merged.hero_maya['2026-05-10'].completedActivities.length, 2);
  assert.equal(merged.hero_maya['2026-05-10'].completedActivities[0].id, 'act_quiz', 'newest activity first');
  assert.equal(merged.hero_maya['2026-05-10'].storyHighlights.length, 2);
  assert.deepEqual(merged.hero_leo['2026-05-10'].completedWaypointIds, ['wp_make_bed']);
});

await test('2. mergeDailyJourneyByHero deduplicates activities by identity+timestamp, highlights by title+zone, and enforces 7/40/15 retention caps', () => {
  const local = { hero_maya: {} };
  const remote = { hero_maya: {} };

  // 9 distinct days across local and remote -> should retain newest 7 (2026-05-04 .. 2026-05-10)
  for (let d = 2; d <= 6; d++) {
    const key = `2026-05-0${d}`;
    local.hero_maya[key] = { completedWaypointIds: [`wp_${d}`], completedActivities: [], storyHighlights: [] };
  }
  for (let d = 5; d <= 10; d++) {
    const key = `2026-05-${String(d).padStart(2, '0')}`;
    remote.hero_maya[key] = { completedWaypointIds: [`wp_r_${d}`], completedActivities: [], storyHighlights: [] };
  }

  // Day 2026-05-10: 25 local activities + 25 remote activities (5 overlapping) -> 45 unique -> capped at 40
  const localActs = [];
  const remoteActs = [];
  for (let i = 0; i < 25; i++) {
    const ts = new Date(Date.UTC(2026, 4, 10, 10, i, 0)).toISOString();
    localActs.push({ id: `act_${i}`, kind: 'chore', title: `Chore ${i}`, zone: 'Zone A', completedAt: ts });
  }
  for (let i = 20; i < 45; i++) {
    const ts = new Date(Date.UTC(2026, 4, 10, 10, i, 0)).toISOString();
    remoteActs.push({ id: `act_${i}`, kind: 'chore', title: `Chore ${i}`, zone: 'Zone A', completedAt: ts });
  }
  // Same task id at a different timestamp must NOT be deduplicated away
  localActs.push({ id: 'act_44', kind: 'chore', title: 'Chore 44 repeat', zone: 'Zone A', completedAt: new Date(Date.UTC(2026, 4, 10, 11, 0, 0)).toISOString() });

  // Story highlights: 12 local + 10 remote (with 2 same title+zone duplicates) -> 20 unique -> capped at 15
  const localHighlights = [];
  const remoteHighlights = [];
  for (let i = 0; i < 12; i++) {
    localHighlights.push({
      title: `Highlight ${i}`,
      zone: 'Zone A',
      waypointId: i === 0 ? 'wp_local_0' : null,
      completedAt: new Date(Date.UTC(2026, 4, 10, 12, i, 0)).toISOString()
    });
  }
  for (let i = 10; i < 20; i++) {
    remoteHighlights.push({
      title: `Highlight ${i}`,
      zone: 'Zone A',
      completedAt: new Date(Date.UTC(2026, 4, 10, 12, i + 1, 0)).toISOString()
    });
  }
  // Duplicate title in a DIFFERENT zone must remain distinct
  localHighlights.push({
    title: 'Highlight 19',
    zone: 'Zone B',
    completedAt: new Date(Date.UTC(2026, 4, 10, 13, 0, 0)).toISOString()
  });

  local.hero_maya['2026-05-10'] = {
    completedWaypointIds: ['wp_local_10'],
    completedActivities: localActs,
    storyHighlights: localHighlights
  };
  remote.hero_maya['2026-05-10'].completedActivities = remoteActs;
  remote.hero_maya['2026-05-10'].storyHighlights = remoteHighlights;

  const { merged } = mergeDailyJourneyByHero(local, remote);
  const retainedDays = Object.keys(merged.hero_maya).sort();
  assert.equal(retainedDays.length, 7, 'retains at most 7 day keys');
  assert.deepEqual(retainedDays, [
    '2026-05-04',
    '2026-05-05',
    '2026-05-06',
    '2026-05-07',
    '2026-05-08',
    '2026-05-09',
    '2026-05-10'
  ]);

  const day10 = merged.hero_maya['2026-05-10'];
  assert.equal(day10.completedActivities.length, 40, 'caps completedActivities at 40');
  assert.equal(day10.completedActivities[0].title, 'Chore 44 repeat', 'keeps same-id activity with distinct timestamp');
  assert.equal(day10.storyHighlights.length, 15, 'caps storyHighlights at 15');
  assert.equal(day10.storyHighlights[0].zone, 'Zone B', 'same title in different zone is distinct and newest');
});

await test('3. mergeBedtimeStoryLibraries preserves stories from both devices and resolves newer favorite/metadata', () => {
  const local = [
    { id: 'story_maya_1', heroId: 'hero_maya', title: 'Maya and the Moon', isFavorite: true, favoriteUpdatedAt: 2000, savedAt: 1000, updatedAt: 2000 },
    { id: 'story_shared', heroId: 'hero_maya', title: 'Shared Old Title', isFavorite: true, favoriteUpdatedAt: 5000, savedAt: 1500, updatedAt: 3000 }
  ];
  const remote = [
    { id: 'story_leo_1', heroId: 'hero_leo', title: 'Leo and the Comet', isFavorite: false, savedAt: 2500, updatedAt: 2500 },
    { id: 'story_shared', heroId: 'hero_maya', title: 'Shared New Title', isFavorite: false, favoriteUpdatedAt: 4000, savedAt: 1500, updatedAt: 4000 }
  ];

  const { merged, changed, localRetainedNewer } = mergeBedtimeStoryLibraries(local, remote);
  assert.equal(changed, true);
  assert.equal(localRetainedNewer, true);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((s) => s.id), ['story_leo_1', 'story_shared', 'story_maya_1']);
  const shared = merged.find((s) => s.id === 'story_shared');
  assert.equal(shared.title, 'Shared New Title', 'newer remote metadata wins');
  assert.equal(shared.isFavorite, true, 'newer local favorite toggle wins');
  assert.equal(shared.favoriteUpdatedAt, 5000);
});

await test('4. hydrateFromCloud preserves local dailyJourneyByHero and non-split bedtimeStoryLibrary on stale snapshot, triggers repair push in legacy & authoritative modes, and notifies slices', () => {
  for (const mode of ['legacy', 'authoritative']) {
    resetBaseStore();
    setLedgerMode(mode === 'legacy' ? 'legacy' : 'authoritative');

    store.state.dailyJourneyByHero = {
      hero_maya: {
        '2026-05-10': {
          completedWaypointIds: ['wp_local_maya'],
          completedActivities: [{ id: 'a1', kind: 'chore', title: 'Tidy Room', zone: 'Bedroom', completedAt: '2026-05-10T10:00:00.000Z' }],
          storyHighlights: [{ title: 'Tidy Room', zone: 'Bedroom', kind: 'chore', completedAt: '2026-05-10T10:00:00.000Z' }]
        }
      }
    };
    const savedLocal = store.saveBedtimeStory({ id: 'story_local_1', title: 'Local Bedtime Tale', isFavorite: false, savedAt: 3000 }, 'hero_maya');
    store.toggleFavoriteBedtimeStory(savedLocal.id);

    let repairPushes = 0;
    const prevSyncService = store.syncService;
    store.syncService = {
      pushStateToCloud: (immediate) => {
        if (immediate) repairPushes++;
      }
    };

    const notifiedSlices = [];
    const unsub = store.subscribe((_state, slices) => {
      if (slices) notifiedSlices.push(...Array.from(slices));
    });

    try {
      store.hydrateFromCloud({
        householdName: 'Test Family',
        syncCode: 'TEST-HYD-1',
        stateSnapshot: {
          dailyJourneyByHero: {
            hero_leo: {
              '2026-05-10': {
                completedWaypointIds: ['wp_remote_leo'],
                completedActivities: [{ id: 'a2', kind: 'game', title: 'Letter Quest', zone: 'Meadow', completedAt: '2026-05-10T11:00:00.000Z' }],
                storyHighlights: [{ title: 'Letter Quest', zone: 'Meadow', kind: 'game', completedAt: '2026-05-10T11:00:00.000Z' }]
              }
            }
          },
          bedtimeStoryLibrary: [
            { id: 'story_local_1', heroId: 'hero_maya', title: 'Local Bedtime Tale', isFavorite: false, savedAt: 3000, updatedAt: 3000 },
            { id: 'story_remote_2', heroId: 'hero_leo', title: 'Remote Starry Tale', isFavorite: false, savedAt: 4000, updatedAt: 4000 }
          ]
        }
      });

      assert.deepEqual(store.state.dailyJourneyByHero.hero_maya['2026-05-10'].completedWaypointIds, ['wp_local_maya'], `${mode}: local Maya waypoint retained`);
      assert.deepEqual(store.state.dailyJourneyByHero.hero_leo['2026-05-10'].completedWaypointIds, ['wp_remote_leo'], `${mode}: remote Leo waypoint hydrated`);
      assert.ok(getDailyStoryHighlights(store, 'hero_maya', '2026-05-10').completedHabits.includes('Tidy Room'), `${mode}: Maya story highlight intact`);

      const ids = store.state.bedtimeStoryLibrary.map((s) => s.id);
      assert.ok(ids.includes('story_local_1') && ids.includes('story_remote_2'), `${mode}: both local and remote stories retained`);
      const localAfter = store.state.bedtimeStoryLibrary.find((s) => s.id === 'story_local_1');
      assert.equal(localAfter.isFavorite, true, `${mode}: newer local favorite toggle survives stale snapshot`);

      assert.equal(repairPushes, 1, `${mode}: householdRepairPushNeeded triggers follow-up push`);
      assert.ok(notifiedSlices.includes('dailyJourneyByHero') && notifiedSlices.includes('journey'), `${mode}: journey slices notified`);
      assert.ok(notifiedSlices.includes('bedtimeStoryLibrary') && notifiedSlices.includes('stories'), `${mode}: story slices notified`);
    } finally {
      unsub();
      store.syncService = prevSyncService;
    }
  }
  setLedgerMode('legacy');
});

await test('5. Split households (domainSyncMode: subcollections) do not merge bedtimeStoryLibrary from stateSnapshot', () => {
  resetBaseStore();
  store.state.bedtimeStoryLibrary = [
    { id: 'story_subcollection_only', heroId: 'hero_maya', title: 'From Subcollection', isFavorite: false, savedAt: 5000 }
  ];

  let repairPushes = 0;
  const prevSyncService = store.syncService;
  store.syncService = {
    pushStateToCloud: () => { repairPushes++; }
  };

  try {
    store.hydrateFromCloud({
      householdName: 'Test Family',
      syncCode: 'TEST-HYD-1',
      domainSyncMode: 'subcollections',
      stateSnapshot: {
        bedtimeStoryLibrary: [
          { id: 'stale_snapshot_story', heroId: 'hero_leo', title: 'Stale Snapshot Story', isFavorite: false, savedAt: 1000 }
        ]
      }
    });

    assert.deepEqual(
      store.state.bedtimeStoryLibrary.map((s) => s.id),
      ['story_subcollection_only'],
      'split household ignores stateSnapshot.bedtimeStoryLibrary'
    );
    assert.equal(repairPushes, 0, 'split household does not trigger household repair push for bedtimeStoryLibrary');
  } finally {
    store.syncService = prevSyncService;
  }
});

await test('6. pushStateToCloud emits only changed hero and day entries under stateSnapshot.dailyJourneyByHero when a baseline exists', async () => {
  resetBaseStore();
  setLedgerMode('authoritative');
  firestoreSyncService.currentCode = 'TEST-HYD-1';
  firestoreSyncService.domainSplit = false;
  firestoreSyncService.resetSyncedBaseline();

  const initialJourney = {
    hero_maya: {
      '2026-05-09': { completedWaypointIds: ['wp_old'], completedActivities: [], storyHighlights: [] },
      '2026-05-10': { completedWaypointIds: ['wp_m1'], completedActivities: [], storyHighlights: [] }
    },
    hero_leo: {
      '2026-05-09': { completedWaypointIds: ['wp_l_old'], completedActivities: [], storyHighlights: [] },
      '2026-05-10': { completedWaypointIds: ['wp_l1'], completedActivities: [], storyHighlights: [] }
    }
  };
  store.state.dailyJourneyByHero = JSON.parse(JSON.stringify(initialJourney));

  const setDocCalls = [];
  const prevEnsureAuth = firestoreSyncService._ensureAuthReady;
  const prevSetDoc = firestoreSyncService._setDoc;
  firestoreSyncService._ensureAuthReady = async () => {};
  firestoreSyncService._setDoc = async (_ref, payload, opts) => {
    setDocCalls.push({ payload: JSON.parse(JSON.stringify(payload)), opts });
  };

  try {
    // Seed baseline with full initial push
    await firestoreSyncService._doPush();
    assert.equal(setDocCalls.length, 1, 'initial push writes full snapshot');
    assert.deepEqual(
      Object.keys(setDocCalls[0].payload.stateSnapshot.dailyJourneyByHero).sort(),
      ['hero_leo', 'hero_maya']
    );

    // Mutate only Maya's 2026-05-10 record
    store.state.dailyJourneyByHero.hero_maya['2026-05-10'].completedWaypointIds.push('wp_m2');
    await firestoreSyncService._doPush();
    assert.equal(setDocCalls.length, 2, 'second push writes scoped patch');
    const scopedPatch = setDocCalls[1].payload.stateSnapshot.dailyJourneyByHero;
    assert.deepEqual(Object.keys(scopedPatch), ['hero_maya'], 'omits unchanged sibling hero_leo');
    assert.deepEqual(Object.keys(scopedPatch.hero_maya), ['2026-05-10'], 'omits unchanged day 2026-05-09');
    assert.deepEqual(scopedPatch.hero_maya['2026-05-10'].completedWaypointIds, ['wp_m1', 'wp_m2']);

    // No-op push should emit zero writes
    await firestoreSyncService._doPush();
    assert.equal(setDocCalls.length, 2, 'no-op push emits zero writes');

    // Now mutate only Leo's 2026-05-10 record
    store.state.dailyJourneyByHero.hero_leo['2026-05-10'].completedWaypointIds.push('wp_l2');
    await firestoreSyncService._doPush();
    assert.equal(setDocCalls.length, 3, 'third push writes Leo scoped patch');
    const leoPatch = setDocCalls[2].payload.stateSnapshot.dailyJourneyByHero;
    assert.deepEqual(Object.keys(leoPatch), ['hero_leo'], 'omits unchanged sibling hero_maya');
    assert.deepEqual(Object.keys(leoPatch.hero_leo), ['2026-05-10'], 'omits unchanged day 2026-05-09');
    assert.deepEqual(leoPatch.hero_leo['2026-05-10'].completedWaypointIds, ['wp_l1', 'wp_l2']);
  } finally {
    firestoreSyncService._ensureAuthReady = prevEnsureAuth;
    firestoreSyncService._setDoc = prevSetDoc;
    firestoreSyncService.resetSyncedBaseline();
    setLedgerMode('legacy');
  }
});

await test('7. recordJourneyCompletion writes to dailyJourneyByHero without writing dead state.completedWaypointIds', () => {
  resetBaseStore();
  const res = recordJourneyCompletion(store, {
    heroId: 'hero_maya',
    waypointId: 'morning_brush',
    title: 'Morning Brush',
    kind: 'habit',
    now: new Date(2026, 4, 10, 8, 15)
  });
  assert.ok(res && res.heroId === 'hero_maya');
  assert.equal(store.state.completedWaypointIds, undefined, 'dead household-global state.completedWaypointIds is not written');
  const dayRec = store.state.dailyJourneyByHero?.hero_maya?.[res.dayKey];
  assert.ok(dayRec, 'dailyJourneyByHero day record created');
  assert.ok(dayRec.completedActivities.length === 1);
  assert.ok(dayRec.storyHighlights.length === 1);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
