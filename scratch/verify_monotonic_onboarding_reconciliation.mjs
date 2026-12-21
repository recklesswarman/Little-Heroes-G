// Monotonic onboarding reconciliation across local boot, cloud hydration, split-domain lists, authoritative wallets, and cloud snapshots
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY, hasHouseholdOnboardingProgress } from '../src/state/store.js';
import { buildCloudStateSnapshot } from '../src/services/firestoreSyncService.js';
import { walletService } from '../src/services/walletService.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function resetFreshStore() {
  walletService.stop();
  walletService.setLedgerMode('legacy');
  localStorage.clear();
  store.reloadState();
  store.resetHeroFieldBaseline();
  assert.equal(store.getOnboardingStage(), 'first_quest', 'fresh store should start in first_quest');
}

console.log('🧪 Monotonic Onboarding Reconciliation Across All Hydration Paths\n');

await test('legacy cloud snapshot lacking onboardingStage with hero progress promotes to completed, persists, and unlocks full UI', () => {
  const cases = [
    { label: 'points', hero: { id: 'hero_1', name: 'Alex', points: 10, coins: 0, tokens: 0, xp: 0, level: 1 } },
    { label: 'coins', hero: { id: 'hero_1', name: 'Alex', points: 0, coins: 15, tokens: 0, xp: 0, level: 1 } },
    { label: 'tokens', hero: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 20, xp: 0, level: 1 } },
    { label: 'xp', hero: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 0, xp: 35, level: 1 } },
    { label: 'level > 1', hero: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 0, xp: 0, level: 2 } }
  ];

  for (const { label, hero } of cases) {
    resetFreshStore();
    store.hydrateFromCloud({
      householdName: 'Active Legacy Family',
      syncCode: 'HERO-ACTIVE01',
      heroesMap: { [hero.id]: hero },
      stateSnapshot: {
        household: { name: 'Active Legacy Family', syncCode: 'HERO-ACTIVE01' }
      }
    });

    assert.equal(store.getOnboardingStage(), 'completed', `expected completed for hero ${label}`);
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    assert.equal(saved.household?.onboardingStage, 'completed', `expected persisted completed for hero ${label}`);
  }

  // Verify full UI is unlocked (5 nav tabs, Hero HQ button, full dashboard)
  const navHtml = renderBottomNav();
  const headerHtml = renderTopHeader();
  const dashHtml = renderDashboardView();
  const navMatches = navHtml.match(/class="nav-tab-btn/g) || [];
  assert.equal(navMatches.length, 5, 'BottomNav renders all 5 tabs after hydration');
  assert.ok(headerHtml.includes('id="header-hero-hq-btn"'), 'Hero HQ button visible after hydration');
  assert.ok(dashHtml.includes('id="dashboard-quest-tabs"') && dashHtml.includes('id="dash-quest-panel-habits"') && dashHtml.includes('id="dash-quest-panel-chores"'), 'Full dashboard renders after hydration');
});

await test('legacy cloud snapshot lacking onboardingStage with task history promotes to completed and persists', () => {
  resetFreshStore();
  store.hydrateFromCloud({
    householdName: 'History Family',
    syncCode: 'HERO-HIST0001',
    heroesMap: {
      hero_1: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }
    },
    taskCompletionLogs: [{ id: 'log_1', heroId: 'hero_1', taskId: 'drink_water', taskTitle: 'Drink Water' }]
  });

  assert.equal(store.getOnboardingStage(), 'completed');
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(saved.household?.onboardingStage, 'completed');
});

await test('stale snapshot monotonicity: completed device never reverts on first_quest or missing onboardingStage', () => {
  resetFreshStore();
  store.completeOnboarding();
  store.state.household.parentUser = { uid: 'parent_1', email: 'parent@example.com' };
  assert.equal(store.getOnboardingStage(), 'completed');

  // Incoming snapshot explicitly carries first_quest inside stateSnapshot.household
  store.hydrateFromCloud({
    householdName: 'Completed Family',
    syncCode: 'HERO-COMP0001',
    heroesMap: {
      hero_1: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }
    },
    stateSnapshot: {
      household: {
        name: 'Completed Family',
        syncCode: 'HERO-COMP0001',
        onboardingStage: 'first_quest'
      }
    }
  });

  assert.equal(store.getOnboardingStage(), 'completed', 'must remain completed when stateSnapshot.household has first_quest');
  assert.equal(store.state.household.parentUser?.uid, 'parent_1', 'must preserve local-only parentUser on household');

  // Incoming snapshot omits onboardingStage completely
  store.hydrateFromCloud({
    householdName: 'Completed Family',
    syncCode: 'HERO-COMP0001',
    heroesMap: {
      hero_1: { id: 'hero_1', name: 'Alex', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }
    },
    stateSnapshot: {
      household: { name: 'Completed Family' }
    }
  });

  assert.equal(store.getOnboardingStage(), 'completed', 'must remain completed when stateSnapshot.household omits onboardingStage');
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(saved.household?.onboardingStage, 'completed');
});

await test('brand-new household with zero progress stays first_quest until another device syncs completed', () => {
  resetFreshStore();
  store.hydrateFromCloud({
    householdName: 'Brand New Family',
    syncCode: 'HERO-NEW00001',
    heroesMap: {
      hero_1: { id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }
    },
    taskCompletionLogs: [],
    stateSnapshot: {
      household: { name: 'Brand New Family', syncCode: 'HERO-NEW00001' }
    }
  });

  assert.equal(store.getOnboardingStage(), 'first_quest');

  // Another device taps "Explore all activities" and syncs onboardingStage: 'completed'
  store.hydrateFromCloud({
    householdName: 'Brand New Family',
    syncCode: 'HERO-NEW00001',
    heroesMap: {
      hero_1: { id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }
    },
    stateSnapshot: {
      household: { name: 'Brand New Family', syncCode: 'HERO-NEW00001', onboardingStage: 'completed' }
    }
  });

  assert.equal(store.getOnboardingStage(), 'completed');
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(saved.household?.onboardingStage, 'completed');
});

await test('split-domain hydration via applyDomainList promotes on task logs, completed habits, or completed tasks and notifies', async () => {
  const domainCases = [
    { key: 'taskCompletionLogs', items: [{ id: 'log_1', taskId: 'drink_water' }] },
    { key: 'habitIslands', items: [{ id: 'drink_water', title: 'Drink Water', completed: true }] },
    { key: 'taskForest', items: [{ id: 'clean_room', title: 'Clean Room', completed: true }] }
  ];

  for (const { key, items } of domainCases) {
    resetFreshStore();
    let notifiedStage = null;
    const unsub = store.subscribe((st) => {
      notifiedStage = st.household?.onboardingStage;
    });
    try {
      store.applyDomainList(key, items);
    } finally {
      unsub();
    }
    assert.equal(store.getOnboardingStage(), 'completed', `applyDomainList(${key}) should promote to completed`);
    assert.equal(notifiedStage, 'completed', `subscriber should observe completed stage on applyDomainList(${key})`);
    await Promise.resolve();
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    assert.equal(saved.household?.onboardingStage, 'completed', `applyDomainList(${key}) should persist completed on microtask flush`);
  }

  // Uncompleted domain items must keep first_quest
  resetFreshStore();
  store.applyDomainList('habitIslands', [{ id: 'drink_water', title: 'Drink Water', completed: false }]);
  store.applyDomainList('taskForest', [{ id: 'clean_room', title: 'Clean Room', completed: false }]);
  store.applyDomainList('taskCompletionLogs', []);
  assert.equal(store.getOnboardingStage(), 'first_quest');
});

await test('authoritative wallet hydration via walletService.subscribe promotes on non-zero balances or pending approvals without repair push loops', () => {
  const origSync = store.syncService;
  let pushes = 0;
  try {
    // Case 1: non-zero wallet balances
    resetFreshStore();
    store.syncService = { ...(origSync || {}), pushStateToCloud: () => { pushes += 1; }, hasPendingLocalChanges: () => false, getDeviceId: () => 'dev_auth' };
    walletService.setLedgerMode('authoritative');

    let notifiedStages = [];
    const unsub = store.subscribe((st) => notifiedStages.push(st.household?.onboardingStage));
    try {
      walletService._injectSnapshotForTest({
        heroes: [{ id: 'kid_1', name: 'Leo' }],
        wallets: {
          kid_1: {
            heroId: 'kid_1',
            version: 3,
            heroLevel: 1,
            balances: { HABIT_TOKENS: 25, GOLD_POINTS: 0, HERO_XP: 0 },
            pets: {}
          }
        },
        approvals: [],
        fromCache: false
      });
    } finally {
      unsub();
    }

    assert.equal(store.getOnboardingStage(), 'completed', 'non-zero wallet balance should promote to completed');
    assert.ok(notifiedStages.includes('completed'), 'walletService.subscribe should notify with completed stage');
    assert.equal(pushes, 0, 'authoritative wallet hydration must not trigger legacy repair pushes');
    const saved1 = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    assert.equal(saved1.household?.onboardingStage, 'completed');

    // Case 2: pending approvals from authoritative ledger
    resetFreshStore();
    walletService.setLedgerMode('authoritative');
    walletService._injectSnapshotForTest({
      heroes: [{ id: 'kid_1', name: 'Leo' }],
      wallets: {
        kid_1: {
          heroId: 'kid_1',
          version: 1,
          heroLevel: 1,
          balances: { HABIT_TOKENS: 0, GOLD_POINTS: 0, HERO_XP: 0 },
          pets: {}
        }
      },
      approvals: [{ id: 'req_1', heroId: 'kid_1', taskId: 'clean_room', title: 'Clean Room', status: 'pending' }],
      fromCache: false
    });

    assert.equal(store.getOnboardingStage(), 'completed', 'pending approval from walletService should promote to completed');
    const saved2 = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    assert.equal(saved2.household?.onboardingStage, 'completed');

    // Case 3: zero-balance wallet and no pending approvals stays first_quest
    resetFreshStore();
    walletService.setLedgerMode('authoritative');
    walletService._injectSnapshotForTest({
      heroes: [{ id: 'kid_1', name: 'Leo' }],
      wallets: {
        kid_1: {
          heroId: 'kid_1',
          version: 1,
          heroLevel: 1,
          balances: { HABIT_TOKENS: 0, GOLD_POINTS: 0, HERO_XP: 0 },
          pets: {}
        }
      },
      approvals: [],
      fromCache: false
    });
    assert.equal(store.getOnboardingStage(), 'first_quest', 'zero-balance wallet with no approvals should remain first_quest');
  } finally {
    store.syncService = origSync;
    walletService.setLedgerMode('legacy');
  }
});

await test('buildCloudStateSnapshot omits first_quest and includes completed in both legacy and authoritative modes', () => {
  resetFreshStore();
  const firstQuestLegacy = buildCloudStateSnapshot(store.getState(), { authoritative: false });
  assert.equal('onboardingStage' in firstQuestLegacy.household, false, 'legacy snapshot must omit onboardingStage during first_quest');

  const firstQuestAuth = buildCloudStateSnapshot(store.getState(), { authoritative: true });
  assert.equal('onboardingStage' in firstQuestAuth.household, false, 'authoritative snapshot must omit onboardingStage during first_quest');

  store.completeOnboarding();
  const completedLegacy = buildCloudStateSnapshot(store.getState(), { authoritative: false });
  assert.equal(completedLegacy.household.onboardingStage, 'completed', 'legacy snapshot must include onboardingStage: completed');

  const completedAuth = buildCloudStateSnapshot(store.getState(), { authoritative: true });
  assert.equal(completedAuth.household.onboardingStage, 'completed', 'authoritative snapshot must include onboardingStage: completed');
});

await test('loadState promotes explicit first_quest in localStorage when hero progress or task history exists and persists completed', () => {
  localStorage.clear();
  const stuckSave = {
    household: { name: 'Stuck Family', syncCode: 'HERO-STUCK001', onboardingStage: 'first_quest' },
    selectedHero: { id: 'hero_1', name: 'Alex', points: 30, coins: 0, tokens: 0, xp: 0, level: 1 },
    heroes: [{ id: 'hero_1', name: 'Alex', points: 30, coins: 0, tokens: 0, xp: 0, level: 1 }],
    taskCompletionLogs: []
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stuckSave));
  store.reloadState();

  assert.equal(store.getOnboardingStage(), 'completed');
  const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(persisted.household?.onboardingStage, 'completed');

  // Also check dentalBattleHistory signal via helper
  assert.equal(hasHouseholdOnboardingProgress({ dentalBattleHistory: [{ id: 'battle_1' }] }), true);
  assert.equal(hasHouseholdOnboardingProgress({ heroes: [{ points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }] }), false);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} monotonic onboarding reconciliation check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All monotonic onboarding reconciliation checks passed');
process.exit(0);
