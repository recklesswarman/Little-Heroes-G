/**
 * scratch/verify_ai_quests_hero_isolation.mjs
 *
 * Verifies that AI Spark Quests are scoped strictly to heroAiQuestsMap:
 *  1. Multi-device cloud hydration isolates siblings even if legacy flat aiQuests is present.
 *  2. Single-device switchHero replaces selectedHero.aiQuests and state.aiQuests before listeners fire.
 *  3. getAiQuests reads strictly from heroAiQuestsMap[hId] and filters out foreign heroId entries.
 *  4. completeAiQuest only completes quests belonging to the active hero and logs under that hero.
 *  5. Merging local and cloud heroAiQuestsMap entries preserves completed: true from either side.
 *  6. pushStateToCloud omits top-level aiQuests, emits one-time deleteField() when present in baseline,
 *     and persists tagged quests under heroAiQuestsMap in both legacy and authoritative modes.
 *  7. Legacy single-child households migrate flat cloudData.aiQuests once into heroes[0].id,
 *     while multi-hero households ignore flat cloudData.aiQuests.
 *  8. selectedHero.aiQuests preservation during cloud hero merge never carries quests across heroes.
 *  9. loadState and syncSelectedHeroWithHeroes never fall back to shared flat state.aiQuests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './setup_mock_env.js';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { walletService } from '../src/services/walletService.js';
import { renderDashboardView } from '../src/views/DashboardView.js';

const isDeleteSentinel = (v) =>
  Boolean(v && typeof v === 'object' && (v._methodName === 'deleteField' || v.__op === 'deleteField'));

function resetTwoHeroHousehold(activeHeroIndex = 0) {
  const heroA = {
    id: 'hero_alice',
    name: 'Alice',
    role: 'Explorer',
    level: 2,
    coins: 50,
    points: 10,
    xp: 20,
    xpNext: 100,
    activePetId: '1',
    unlockedPetIds: ['1'],
    aiQuests: []
  };
  const heroB = {
    id: 'hero_bob',
    name: 'Bob',
    role: 'Builder',
    level: 1,
    coins: 30,
    points: 5,
    xp: 10,
    xpNext: 100,
    activePetId: '2',
    unlockedPetIds: ['2'],
    aiQuests: []
  };
  store.state.heroes = [heroA, heroB];
  store.state.selectedHero = { ...(activeHeroIndex === 0 ? heroA : heroB) };
  store.state.selectedKidId = store.state.selectedHero.id;
  store.state.aiQuests = [];
  store.state.heroAiQuestsMap = {};
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store.resetHeroFieldBaseline();
  return { heroA, heroB };
}

async function run() {
  console.log('🧪 Running AI Spark Quests hero isolation suite...');

  // 1. setAiQuests stamps heroId and getAiQuests strictly reads heroAiQuestsMap[hId] & filters heroId
  {
    const { heroA, heroB } = resetTwoHeroHousehold(0);
    store.setAiQuests([
      { id: 'q_a_1', title: 'Alice Reading Spark', coinReward: 25, completed: false }
    ], heroA.id);

    const aliceQuests = store.getAiQuests(heroA.id);
    assert.equal(aliceQuests.length, 1);
    assert.equal(aliceQuests[0].heroId, heroA.id, 'setAiQuests must stamp heroId onto every quest');

    // Pollute flat state.aiQuests, selectedHero.aiQuests, and Bob's map with Alice's tagged quest
    store.state.aiQuests = [{ id: 'q_flat_leak', title: 'Flat Leak Quest' }];
    store.state.selectedHero = { ...heroB, aiQuests: [{ id: 'q_sel_leak', title: 'Selected Leak Quest' }] };
    store.state.heroAiQuestsMap[heroB.id] = [
      { id: 'q_a_1', title: 'Foreign Alice Quest', heroId: heroA.id },
      { id: 'q_b_1', title: 'Bob Math Spark', heroId: heroB.id }
    ];

    const bobQuests = store.getAiQuests(heroB.id);
    assert.deepEqual(
      bobQuests.map((q) => q.id),
      ['q_b_1'],
      'getAiQuests must read strictly from heroAiQuestsMap[hId] and filter out foreign heroId quests'
    );
    console.log('  ✅ setAiQuests stamps heroId and getAiQuests filters strictly per hero');
  }

  // 2. Multi-device hydration isolation (Child A quests never appear on Child B's device)
  {
    const { heroA, heroB } = resetTwoHeroHousehold(1); // Device is showing Child B (Bob)
    store.setAiQuests([
      { id: 'q_bob_local', title: 'Bob Lego Tidy', coinReward: 20, completed: false }
    ], heroB.id);

    store.hydrateFromCloud({
      heroesMap: {
        [heroA.id]: { ...heroA },
        [heroB.id]: { ...heroB }
      },
      // Simulate an older device or mixed snapshot that still carries flat aiQuests from Alice
      aiQuests: [
        { id: 'q_alice_flat', title: 'Alice Flat Quest', coinReward: 30, completed: false }
      ],
      heroAiQuestsMap: {
        [heroA.id]: [
          { id: 'q_alice_cloud', title: 'Alice Space Story', heroId: heroA.id, coinReward: 30, completed: false }
        ],
        [heroB.id]: [
          { id: 'q_bob_cloud', title: 'Bob Dino Stretch', heroId: heroB.id, coinReward: 25, completed: false }
        ]
      }
    });

    const bobIds = store.getAiQuests(heroB.id).map((q) => q.id).sort();
    const aliceIds = store.getAiQuests(heroA.id).map((q) => q.id).sort();
    assert.deepEqual(bobIds, ['q_bob_cloud', 'q_bob_local'], 'Bob must only see Bob quests after cloud hydration');
    assert.deepEqual(aliceIds, ['q_alice_cloud'], 'Alice must only see Alice quests after cloud hydration');
    assert.deepEqual(
      store.state.selectedHero.aiQuests.map((q) => q.id).sort(),
      ['q_bob_cloud', 'q_bob_local'],
      'selectedHero.aiQuests must match Bob strictly'
    );
    assert.deepEqual(
      store.state.aiQuests.map((q) => q.id).sort(),
      ['q_bob_cloud', 'q_bob_local'],
      'state.aiQuests mirror must match Bob strictly'
    );

    const dashboardHtml = renderDashboardView();
    assert.ok(dashboardHtml.includes('Bob Dino Stretch'), 'Dashboard renders Bob quest');
    assert.ok(!dashboardHtml.includes('Alice Space Story'), 'Dashboard must not render Alice quest');
    assert.ok(!dashboardHtml.includes('Alice Flat Quest'), 'Dashboard must not render flat Alice quest');
    console.log('  ✅ multi-device cloud hydration keeps siblings completely isolated');
  }

  // 3. Single-device switchHero isolation (including before heroSwitchListeners fire)
  {
    const { heroA, heroB } = resetTwoHeroHousehold(0);
    store.setAiQuests([
      { id: 'q_alice_only', title: 'Alice Piano Spark', coinReward: 25, completed: false }
    ], heroA.id);
    // Hero B intentionally has NO quests
    let questsSeenInListener = null;
    const listener = () => {
      questsSeenInListener = {
        selectedHeroQuests: [...(store.state.selectedHero.aiQuests || [])],
        stateAiQuests: [...(store.state.aiQuests || [])]
      };
    };
    store.heroSwitchListeners.add(listener);
    try {
      store.switchHero(heroB.id);
    } finally {
      store.heroSwitchListeners.delete(listener);
    }

    assert.deepEqual(questsSeenInListener.selectedHeroQuests, [], 'selectedHero.aiQuests must be refreshed before listeners');
    assert.deepEqual(questsSeenInListener.stateAiQuests, [], 'state.aiQuests must be refreshed before listeners');
    assert.deepEqual(store.getAiQuests(heroB.id), [], 'Bob must have zero quests after switching from Alice');

    store.switchHero(heroA.id);
    assert.deepEqual(
      store.getAiQuests(heroA.id).map((q) => q.id),
      ['q_alice_only'],
      'Switching back to Alice restores Alice quests'
    );
    assert.deepEqual(
      store.state.selectedHero.aiQuests.map((q) => q.id),
      ['q_alice_only']
    );
    console.log('  ✅ switchHero isolates quests in memory and refreshes before listeners');
  }

  // 4. completeAiQuest updates only active hero and ignores foreign quests in flat state.aiQuests
  {
    const { heroA, heroB } = resetTwoHeroHousehold(0);
    store.setAiQuests([
      { id: 'q_alice_done', title: 'Alice Reading', coinReward: 25, pointReward: 10, xpReward: 30, completed: false }
    ], heroA.id);
    store.setAiQuests([
      { id: 'q_bob_active', title: 'Bob Drawing', coinReward: 20, pointReward: 10, xpReward: 25, completed: false }
    ], heroB.id);

    // Switch to Bob and pollute flat state.aiQuests with Alice's quest
    store.switchHero(heroB.id);
    store.state.aiQuests = [...store.state.heroAiQuestsMap[heroA.id]];
    store.completeAiQuest('q_alice_done');

    assert.equal(
      store.getAiQuests(heroA.id)[0].completed,
      false,
      'Completing Alice quest while Bob is active must be a no-op'
    );
    assert.equal(store.state.taskCompletionLogs.length, 0, 'No completion log should be written for mismatched hero');

    // Switch to Alice and complete Alice's quest
    store.switchHero(heroA.id);
    store.completeAiQuest('q_alice_done');
    assert.equal(store.getAiQuests(heroA.id)[0].completed, true, 'Alice quest must be marked completed');
    assert.equal(store.getAiQuests(heroB.id)[0].completed, false, 'Bob quest must remain untouched');
    assert.equal(store.state.taskCompletionLogs.length, 1);
    assert.equal(store.state.taskCompletionLogs[0].heroId, heroA.id, 'Completion log must be attributed to Alice');
    console.log('  ✅ completeAiQuest enforces strict hero ownership');
  }

  // 5. Completion status preservation when merging local and cloud heroAiQuestsMap by quest ID
  {
    const { heroA } = resetTwoHeroHousehold(0);
    store.setAiQuests([
      { id: 'q_local_done', title: 'Local Done', completed: true },
      { id: 'q_cloud_done', title: 'Cloud Done', completed: false }
    ], heroA.id);

    store.hydrateFromCloud({
      heroAiQuestsMap: {
        [heroA.id]: [
          { id: 'q_local_done', title: 'Local Done', heroId: heroA.id, completed: false },
          { id: 'q_cloud_done', title: 'Cloud Done', heroId: heroA.id, completed: true }
        ]
      }
    });

    const merged = store.getAiQuests(heroA.id);
    assert.equal(merged.find((q) => q.id === 'q_local_done')?.completed, true, 'Local completed:true must survive stale cloud completed:false');
    assert.equal(merged.find((q) => q.id === 'q_cloud_done')?.completed, true, 'Cloud completed:true must update local completed:false');
    console.log('  ✅ cloud merge preserves completion status monotonically by quest ID');
  }

  // 6. Legacy single-child household migrates flat cloudData.aiQuests once; multi-hero household ignores it
  {
    // Single-child household
    store.state.heroes = [
      { id: 'hero_solo', name: 'Solo', role: 'Hero', coins: 10, aiQuests: [] }
    ];
    store.state.selectedHero = { ...store.state.heroes[0] };
    store.state.selectedKidId = 'hero_solo';
    store.state.aiQuests = [];
    store.state.heroAiQuestsMap = {};
    store.resetHeroFieldBaseline();

    store.hydrateFromCloud({
      aiQuests: [
        { id: 'q_legacy_solo', title: 'Legacy Solo Quest', coinReward: 20, completed: false }
      ]
    });
    const soloQuests = store.getAiQuests('hero_solo');
    assert.deepEqual(soloQuests.map((q) => q.id), ['q_legacy_solo'], 'Legacy single-hero household retains flat aiQuests under heroes[0].id');
    assert.equal(soloQuests[0].heroId, 'hero_solo', 'Migrated legacy quest is stamped with primary heroId');

    // Multi-hero household with empty heroAiQuestsMap must ignore flat cloudData.aiQuests
    const { heroA, heroB } = resetTwoHeroHousehold(1);
    store.hydrateFromCloud({
      aiQuests: [
        { id: 'q_legacy_ambiguous', title: 'Ambiguous Flat Quest', coinReward: 20, completed: false }
      ],
      heroAiQuestsMap: {}
    });
    assert.deepEqual(store.getAiQuests(heroA.id), [], 'Multi-hero household must not migrate flat aiQuests into heroA');
    assert.deepEqual(store.getAiQuests(heroB.id), [], 'Multi-hero household must not migrate flat aiQuests into heroB');
    console.log('  ✅ legacy single-child migration works and multi-hero ignores flat aiQuests');
  }

  // 7. selectedHero.aiQuests preservation during cloud hero merge never leaks across different heroes
  {
    const { heroA, heroB } = resetTwoHeroHousehold(0);
    store.state.selectedHero.aiQuests = [{ id: 'q_alice_mem', title: 'Alice Only' }];
    store.state.heroAiQuestsMap = {};
    // Cloud deletes/replaces heroA so matchedHero falls back to heroB
    store.hydrateFromCloud({
      deletedHeroIds: [heroA.id],
      heroesMap: {
        [heroB.id]: { ...heroB, aiQuests: [] }
      },
      heroAiQuestsMap: {}
    });
    assert.equal(store.state.selectedHero.id, heroB.id);
    assert.deepEqual(store.state.selectedHero.aiQuests, [], 'Alice selectedHero.aiQuests must not carry over to Bob');
    console.log('  ✅ cloud hero merge guards selectedHero.aiQuests by hero ownership');
  }

  // 8. loadState & syncSelectedHeroWithHeroes never fall back to shared flat state.aiQuests
  {
    const { heroA, heroB } = resetTwoHeroHousehold(1);
    const savedPayload = {
      ...store.state,
      selectedHero: { ...heroB, aiQuests: [] },
      aiQuests: [{ id: 'q_flat_stale', title: 'Stale Flat Quest' }],
      heroAiQuestsMap: {
        [heroA.id]: [{ id: 'q_alice_saved', title: 'Alice Saved', heroId: heroA.id }]
      }
    };
    const prevStorage = global.localStorage;
    global.localStorage = {
      getItem: (k) => (k === STORAGE_KEY ? JSON.stringify(savedPayload) : null),
      setItem: () => {},
      removeItem: () => {}
    };
    try {
      store.loadState();
    } finally {
      global.localStorage = prevStorage;
    }
    assert.deepEqual(store.getAiQuests(heroB.id), [], 'loadState must not fall back to flat aiQuests for Bob');
    assert.deepEqual(store.state.selectedHero.aiQuests, [], 'loadState must leave Bob selectedHero.aiQuests empty');
    assert.deepEqual(store.getAiQuests(heroA.id).map((q) => q.id), ['q_alice_saved'], 'loadState preserves Alice quests');

    // syncSelectedHeroWithHeroes must never pull from flat state.aiQuests
    store.state.aiQuests = [{ id: 'q_flat_sync_leak', title: 'Sync Leak' }];
    store.syncSelectedHeroWithHeroes();
    const bobInHeroes = store.state.heroes.find((h) => h.id === heroB.id);
    assert.deepEqual(bobInHeroes.aiQuests, [], 'syncSelectedHeroWithHeroes must not fall back to flat state.aiQuests');
    console.log('  ✅ loadState and syncSelectedHeroWithHeroes never fall back to flat state.aiQuests');
  }

  // 9. pushStateToCloud omits top-level aiQuests, emits one-time deleteField() when present in baseline,
  //    and syncs tagged heroAiQuestsMap in both legacy and authoritative ledger modes
  {
    const { heroA, heroB } = resetTwoHeroHousehold(0);
    store.state.household = { ...(store.state.household || {}), syncCode: 'AIQUEST1' };
    store.setAiQuests([{ id: 'q_push_a', title: 'Push Alice' }], heroA.id);
    store.setAiQuests([{ id: 'q_push_b', title: 'Push Bob' }], heroB.id);

    const origSetDoc = firestoreSync._setDoc;
    const origEnsureAuth = firestoreSync._ensureAuthReady;
    const origCode = firestoreSync.currentCode;
    const origBaseline = firestoreSync._syncedBaseline;
    const origMode = walletService.getLedgerMode();

    const captured = [];
    firestoreSync.currentCode = 'AIQUEST1';
    firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });
    firestoreSync._setDoc = async (_ref, payload) => { captured.push(payload); };
    localStorage.removeItem('firestore_quota_exhausted_until');

    try {
      // Legacy mode: baseline has retired top-level aiQuests
      walletService.setLedgerMode('legacy');
      firestoreSync._seedSyncedBaselineFromCloud('AIQUEST1', {
        aiQuests: [{ id: 'q_old_flat', title: 'Old Flat' }],
        heroAiQuestsMap: {}
      });
      await firestoreSync._doPush();
      assert.equal(captured.length, 1, 'Legacy push 1 executed');
      assert.ok(isDeleteSentinel(captured[0].aiQuests), 'First push emits deleteField() to clean up retired top-level aiQuests');
      assert.equal(captured[0].heroAiQuestsMap[heroA.id][0].heroId, heroA.id);
      assert.equal(captured[0].heroAiQuestsMap[heroB.id][0].heroId, heroB.id);

      // Second legacy push after a quest change: aiQuests is completely omitted
      store.setAiQuests([{ id: 'q_push_a2', title: 'Push Alice 2' }], heroA.id);
      await firestoreSync._doPush();
      assert.equal(captured.length, 2, 'Legacy push 2 executed');
      assert.ok(!Object.hasOwn(captured[1], 'aiQuests'), 'Subsequent push omits top-level aiQuests completely');
      assert.equal(captured[1].heroAiQuestsMap[heroA.id][0].id, 'q_push_a2');

      // Authoritative ledger mode: same behavior (deleteField once when present, then omitted; heroAiQuestsMap synced)
      walletService.setLedgerMode('authoritative');
      firestoreSync._seedSyncedBaselineFromCloud('AIQUEST1', {
        aiQuests: [{ id: 'q_old_auth_flat', title: 'Old Auth Flat' }],
        heroAiQuestsMap: {}
      });
      await firestoreSync._doPush();
      assert.equal(captured.length, 3, 'Authoritative push 1 executed');
      assert.ok(isDeleteSentinel(captured[2].aiQuests), 'Authoritative push cleans up retired top-level aiQuests with deleteField()');
      assert.equal(captured[2].heroAiQuestsMap[heroA.id][0].heroId, heroA.id);
      assert.equal(captured[2].heroAiQuestsMap[heroB.id][0].heroId, heroB.id);

      store.setAiQuests([{ id: 'q_push_b2', title: 'Push Bob 2' }], heroB.id);
      await firestoreSync._doPush();
      assert.equal(captured.length, 4, 'Authoritative push 2 executed');
      assert.ok(!Object.hasOwn(captured[3], 'aiQuests'), 'Authoritative subsequent push omits top-level aiQuests');
      assert.equal(captured[3].heroAiQuestsMap[heroB.id][0].id, 'q_push_b2');
    } finally {
      firestoreSync._setDoc = origSetDoc;
      firestoreSync._ensureAuthReady = origEnsureAuth;
      firestoreSync.currentCode = origCode;
      firestoreSync._syncedBaseline = origBaseline;
      walletService.setLedgerMode(origMode);
    }
    console.log('  ✅ pushStateToCloud retires top-level aiQuests and syncs heroAiQuestsMap in legacy & authoritative modes');
  }

  // 10. Verify DashboardView stamps heroId on generated Spark Quests
  {
    const dashSrc = fs.readFileSync(path.resolve('src/views/DashboardView.js'), 'utf8');
    assert.ok(
      dashSrc.includes('heroId: hero.id'),
      'DashboardView.js must stamp heroId onto generated AI Spark Quests'
    );
    console.log('  ✅ DashboardView stamps heroId on generated AI Spark Quests');
  }

  console.log('🎉 AI Spark Quests hero isolation suite passed!');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ AI Spark Quests hero isolation suite failed:', err);
  process.exit(1);
});
