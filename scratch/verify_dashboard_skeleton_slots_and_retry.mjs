import './setup_mock_env.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderDashboardView,
  requestAiSparkQuests,
  getAiQuestGenState,
  setActiveDashboardQuestTab,
  resetDashboardAsyncState
} from '../src/views/DashboardView.js';
import * as journeyCoordinatorMod from '../src/services/journeyCoordinator.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

function resetHeroForDashboard() {
  resetDashboardAsyncState();
  if (typeof store.completeOnboarding === 'function') {
    store.completeOnboarding();
  }
  store.state.activeView = 'dashboard';
  const hero = store.state.heroes?.[0] || store.state.selectedHero;
  store.state.selectedHero = hero;
  hero.isScreenTimePaused = false;
  hero.age = 7;
  store.state.activeExpeditions = [];
  store.setAiQuests([], hero.id);
  return hero;
}

console.log('\n🧪 Running Dashboard Lazy Hydration & Inline Retry Verification...\n');

await test('1. requestAiSparkQuests handles null journeyCoordinator catalog by showing inline retry banner and recovers on retry', async () => {
  const hero = resetHeroForDashboard();
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));

  try {
    await requestAiSparkQuests({
      loadCatalog: async () => null,
      loadService: async () => ({
        cloudFunctionsService: { generateDailyMicroQuests: async () => ({ quests: [] }) }
      })
    });

    assert.equal(getAiQuestGenState().status, 'error', 'null journeyCoordinator transitions aiQuestGenState to error');
    assert.ok(warnings.some((w) => w.includes('journeyCoordinator')), 'logs console.warn on null journeyCoordinator');

    setActiveDashboardQuestTab('spark');
    const errorHtml = renderDashboardView();
    assert.ok(errorHtml.includes('id="dash-ai-quests-error-banner"'), 'renders inline AI quests error banner');
    assert.ok(errorHtml.includes('id="dash-retry-ai-quests-btn"'), 'renders inline Try Again button');
    assert.ok(errorHtml.includes('min-h-[44px]'), 'Try Again button meets 44px touch target');

    // Retry succeeds when journeyCoordinator resolves
    await requestAiSparkQuests({
      loadCatalog: async () => journeyCoordinatorMod,
      loadService: async () => ({
        cloudFunctionsService: {
          generateDailyMicroQuests: async () => ({
            source: 'offline',
            quests: [{ id: 'sq_1', title: 'Count 10 stars', description: 'Count out loud', coins: 15, points: 5 }]
          })
        }
      })
    });

    assert.equal(getAiQuestGenState().status, 'idle', 'retry recovers aiQuestGenState to idle');
    assert.equal(store.getAiQuests(hero.id).length, 1, 'retry populates hero AI spark quests');
  } finally {
    console.warn = origWarn;
  }
});

await test('2. requestAiSparkQuests handles rejected journeyCoordinator promise without leaving loading stuck', async () => {
  resetHeroForDashboard();
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));

  try {
    await requestAiSparkQuests({
      loadCatalog: async () => {
        throw new Error('ChunkLoadError: journeyCoordinator');
      }
    });

    assert.equal(getAiQuestGenState().status, 'error', 'rejected journeyCoordinator transitions aiQuestGenState to error');
    assert.ok(warnings.some((w) => w.includes('journeyCoordinator')), 'logs console.warn on rejected journeyCoordinator');
  } finally {
    console.warn = origWarn;
  }
});

await test('3. hydrateDashboardJourneySlots hydrates loading/error slots to ready, fixes bonus streak store lookup, and deduplicates listeners', () => {
  const hero = resetHeroForDashboard();
  hero.brushStreakData = { count: 4 };

  document.body.setMockHtml(`
    <div id="dash-journey-slot" data-slot-state="loading">skeleton</div>
    <div id="dash-bonus-streaks-slot" data-slot-state="error">error card</div>
    <div id="dash-ai-quests-slot" data-slot-state="loading">skeleton</div>
  `);

  const noop = () => {};
  const deps = {
    store,
    Sound: { tap: noop, bloop: noop, click: noop },
    speakRex: noop,
    expectedHeroId: hero.id,
    dashboardPhasePreview: null,
    aiQuestGenState: { status: 'idle', heroId: hero.id, requestId: 0 },
    launchToothbrushBattle: noop,
    onTogglePhasePreview: noop,
    onToggleExploreMore: () => true,
    requestAiSparkQuests: noop,
    loadCloudFunctionsService: async () => ({}),
    aiQuestCompletionsInFlight: new Set(),
    clearSpeakingCardHighlight: noop,
    highlightSpeakingCard: () => noop,
    triggerQuestVoice: noop
  };

  journeyCoordinatorMod.hydrateDashboardJourneySlots(deps);

  const journeySlot = document.getElementById('dash-journey-slot');
  const bonusSlot = document.getElementById('dash-bonus-streaks-slot');
  const aiSlot = document.getElementById('dash-ai-quests-slot');

  assert.equal(journeySlot.getAttribute('data-slot-state'), 'ready', '#dash-journey-slot transitions from loading to ready');
  assert.ok(journeySlot.innerHTML.includes('id="dash-adventure-arc-card"'), '#dash-journey-slot renders Adventure Arc');
  assert.equal(bonusSlot.getAttribute('data-slot-state'), 'ready', '#dash-bonus-streaks-slot transitions from error to ready');
  assert.ok(bonusSlot.innerHTML.includes('Daily Brush Streak'), '#dash-bonus-streaks-slot renders Brush Streak without calling missing store methods');
  assert.equal(aiSlot.getAttribute('data-slot-state'), 'ready', '#dash-ai-quests-slot transitions from loading to ready');

  // Re-attaching journey listeners does not duplicate CTA clicks
  journeyCoordinatorMod.attachDashboardJourneyListeners(deps);
  let navCount = 0;
  const origNavigate = store.navigate.bind(store);
  store.navigate = (...args) => {
    navCount++;
    return origNavigate(...args);
  };
  try {
    const bedtimeBtn = document.getElementById('dashboard-goto-bedtime-btn');
    if (bedtimeBtn) {
      bedtimeBtn.click();
      assert.equal(navCount, 1, 'listener deduplication prevents duplicate clicks on #dashboard-goto-bedtime-btn');
    }
  } finally {
    store.navigate = origNavigate;
  }
});

await test('4. DashboardView.js keeps journeyCoordinator, adaptiveMastery, and learningGames out of static imports', () => {
  const src = fs.readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\s+.*journeyCoordinator/m.test(src), 'No static import of journeyCoordinator');
  assert.ok(!/^\s*import\s+.*adaptiveMasteryEngine/m.test(src), 'No static import of adaptiveMasteryEngine');
  assert.ok(!/^\s*import\s+.*learningGamesData/m.test(src), 'No static import of learningGamesData');
});

console.log(`\n=============================================`);
console.log(`DASHBOARD HYDRATION & RETRY: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
