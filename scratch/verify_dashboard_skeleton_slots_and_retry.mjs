import './setup_mock_env.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderDashboardView, attachDashboardListeners, resetDashboardAsyncState } from '../src/views/DashboardView.js';
import * as journeyCoordinatorMod from '../src/services/journeyCoordinator.js';
import * as adaptiveMasteryMod from '../src/services/adaptiveMasteryEngine.js';
import * as learningGamesMod from '../src/data/learningGamesData.js';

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

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
};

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
  return hero;
}

console.log('\n🧪 Running Dashboard Skeleton Slots & Inline Retry Verification...\n');

await test('1. Initial dashboard render emits reserved skeletons with data-slot-state="loading" when lazy catalogs are absent', () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });

  // All four lazy slots have data-slot-state="loading"
  assert.ok(html.includes('id="dash-journey-slot" data-slot-state="loading"'), '#dash-journey-slot starts in loading state');
  assert.ok(html.includes('id="dashboard-next-quest-slot" data-slot-state="loading"'), '#dashboard-next-quest-slot starts in loading state');
  assert.ok(html.includes('id="dash-bonus-streaks-slot" data-slot-state="loading"'), '#dash-bonus-streaks-slot starts in loading state');
  assert.ok(html.includes('id="dash-ai-quests-slot" data-slot-state="loading"'), '#dash-ai-quests-slot starts in loading state');

  // Reserved skeleton placeholders include explicit min-h-[...] classes
  assert.ok(html.includes('data-purpose="dashboard-journey-skeleton"') && /data-purpose="dashboard-journey-skeleton"[^>]*min-h-\[\d+px\]/.test(html), '#dash-journey-slot renders min-height skeleton');
  assert.ok(html.includes('data-purpose="dashboard-next-quest-skeleton"') && /data-purpose="dashboard-next-quest-skeleton"[^>]*min-h-\[\d+px\]/.test(html), '#dashboard-next-quest-slot renders min-height skeleton');
  assert.ok(html.includes('data-purpose="dashboard-bonus-streaks-skeleton"') && html.includes('min-h-[96px]'), '#dash-bonus-streaks-slot renders min-height skeleton');
  assert.ok(html.includes('data-purpose="dashboard-ai-quests-skeleton"') && /data-purpose="dashboard-ai-quests-skeleton"[^>]*min-h-\[\d+px\]/.test(html), '#dash-ai-quests-slot renders min-height skeleton');

  // Strict Explorer Palette check (zero pink/purple)
  assert.ok(!html.includes('pink-') && !html.includes('purple-'), 'Skeletons follow strict Explorer Palette');
});

await test('2. Explore More toggle works before journeyCoordinator loads so kids see loading skeletons', () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  // Keep journeyCoordinator pending indefinitely for this check
  const neverResolvingEnsure = () => new Promise(() => {});
  attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: neverResolvingEnsure });

  const toggleBtn = document.getElementById('dash-explore-more-toggle');
  const panel = document.getElementById('dash-explore-more-panel');
  assert.ok(toggleBtn && panel, 'Explore More toggle and panel exist');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false', 'Explore More starts collapsed');

  toggleBtn.click();
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true', 'Explore More expands before journeyCoordinator loads');
  assert.equal(document.getElementById('dash-bonus-streaks-slot').getAttribute('data-slot-state'), 'loading', 'Bonus streaks slot shows loading state inside expanded panel');
  assert.equal(document.getElementById('dash-ai-quests-slot').getAttribute('data-slot-state'), 'loading', 'AI quests slot shows loading state inside expanded panel');

  // Reset toggle back to closed
  toggleBtn.click();
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false', 'Explore More collapses cleanly');
});

await test('3. Successful lazy hydration replaces skeletons in place, sets data-slot-state="ready", and avoids duplicate handlers', async () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  const ensureCatalogStub = async (key) => {
    if (key === 'journeyCoordinator') return journeyCoordinatorMod;
    if (key === 'adaptiveMastery') return adaptiveMasteryMod;
    if (key === 'learningGames') return learningGamesMod;
    return null;
  };

  attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: ensureCatalogStub });
  await flushMicrotasks();

  assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'ready', '#dash-journey-slot transitions to ready');
  assert.ok(document.getElementById('dash-journey-slot').innerHTML.includes('id="dash-adventure-arc-card"'), '#dash-journey-slot renders real Adventure Arc');
  assert.equal(document.getElementById('dash-bonus-streaks-slot').getAttribute('data-slot-state'), 'ready', '#dash-bonus-streaks-slot transitions to ready');
  assert.ok(document.getElementById('dash-bonus-streaks-slot').innerHTML.includes('Daily Brush Streak'), '#dash-bonus-streaks-slot renders real Brush Streak');
  assert.equal(document.getElementById('dash-ai-quests-slot').getAttribute('data-slot-state'), 'ready', '#dash-ai-quests-slot transitions to ready');
  assert.ok(document.getElementById('dash-ai-quests-slot').innerHTML.includes('AI Spark Quests'), '#dash-ai-quests-slot renders real AI Spark Quests');
  assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'ready', '#dashboard-next-quest-slot transitions to ready');
  assert.ok(document.getElementById('dashboard-next-quest-slot').innerHTML.includes('id="dash-next-quest-play-btn"'), '#dashboard-next-quest-slot renders Play button');

  // Calling attachDashboardJourneyListeners again does not duplicate CTA clicks
  let navCount = 0;
  const origNavigate = store.navigate.bind(store);
  store.navigate = (...args) => {
    navCount++;
    return origNavigate(...args);
  };
  try {
    journeyCoordinatorMod.attachDashboardJourneyListeners({
      store,
      Sound: { tap: () => {}, click: () => {}, fanfare: () => {}, bloop: () => {} },
      speakRex: () => {},
      launchToothbrushBattle: () => {},
      onTogglePhasePreview: () => {},
      onToggleExploreMore: () => false
    });
    const playBtn = document.getElementById('dash-next-quest-play-btn');
    playBtn.click();
    assert.equal(navCount, 1, 'Next quest Play button fires exactly once (no duplicate handlers)');
  } finally {
    store.navigate = origNavigate;
  }
});

await test('4. Next Learning Quest collapses cleanly with data-slot-state="empty" when catalogs succeed with no recommendation', async () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  const origRecommend = store.getRecommendedQuestForHero;
  store.getRecommendedQuestForHero = () => ({ recommended: null });
  try {
    const ensureCatalogStub = async (key) => {
      if (key === 'journeyCoordinator') return journeyCoordinatorMod;
      if (key === 'adaptiveMastery') return adaptiveMasteryMod;
      if (key === 'learningGames') return learningGamesMod;
      return null;
    };
    attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: ensureCatalogStub });
    await flushMicrotasks();

    const nextSlot = document.getElementById('dashboard-next-quest-slot');
    assert.equal(nextSlot.getAttribute('data-slot-state'), 'empty', '#dashboard-next-quest-slot sets data-slot-state="empty"');
    assert.equal(nextSlot.innerHTML.trim(), '', '#dashboard-next-quest-slot collapses cleanly to empty HTML');
  } finally {
    store.getRecommendedQuestForHero = origRecommend;
  }
});

await test('5. Null catalog returns show inline error cards with 44px Try Again buttons and recover on retry', async () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  let failJourney = true;
  let failLearningGames = true;
  let journeyAttempts = 0;
  let gamesAttempts = 0;
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));

  const ensureCatalogStub = async (key) => {
    if (key === 'journeyCoordinator') {
      journeyAttempts++;
      return failJourney ? null : journeyCoordinatorMod;
    }
    if (key === 'adaptiveMastery') return adaptiveMasteryMod;
    if (key === 'learningGames') {
      gamesAttempts++;
      return failLearningGames ? null : learningGamesMod;
    }
    return null;
  };

  try {
    attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: ensureCatalogStub });
    await flushMicrotasks();

    // All four slots should now be in error state with Try Again buttons >= 44px
    for (const [slotId, btnId] of [
      ['dash-journey-slot', 'dash-retry-journey-slot-btn'],
      ['dash-bonus-streaks-slot', 'dash-retry-bonus-streaks-slot-btn'],
      ['dash-ai-quests-slot', 'dash-retry-ai-quests-slot-btn'],
      ['dashboard-next-quest-slot', 'dash-retry-next-quest-slot-btn']
    ]) {
      const slot = document.getElementById(slotId);
      assert.equal(slot.getAttribute('data-slot-state'), 'error', `${slotId} transitions to error on null catalog`);
      assert.ok(slot.innerHTML.includes('Try Again'), `${slotId} displays Try Again button`);
      assert.ok(slot.innerHTML.includes('min-h-[44px]'), `${slotId} Try Again button meets 44px minimum touch target`);
      assert.ok(document.getElementById(btnId), `${btnId} exists in DOM`);
    }
    assert.ok(warnings.length >= 2, 'Console warnings logged for failed catalog loads');

    // Now allow recovery and click Try Again on journey slot and next quest slot
    failJourney = false;
    failLearningGames = false;

    document.getElementById('dash-retry-journey-slot-btn').click();
    assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'loading', 'Clicking Try Again switches #dash-journey-slot back to loading');
    assert.equal(document.getElementById('dash-bonus-streaks-slot').getAttribute('data-slot-state'), 'loading', 'Clicking Try Again switches #dash-bonus-streaks-slot back to loading');
    assert.equal(document.getElementById('dash-ai-quests-slot').getAttribute('data-slot-state'), 'loading', 'Clicking Try Again switches #dash-ai-quests-slot back to loading');

    document.getElementById('dash-retry-next-quest-slot-btn').click();
    assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'loading', 'Clicking Try Again switches #dashboard-next-quest-slot back to loading');

    await flushMicrotasks();

    assert.equal(journeyAttempts, 2, 'journeyCoordinator loader was re-invoked on retry');
    assert.equal(gamesAttempts, 2, 'learningGames loader was re-invoked on retry');
    assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'ready', '#dash-journey-slot recovers to ready');
    assert.equal(document.getElementById('dash-bonus-streaks-slot').getAttribute('data-slot-state'), 'ready', '#dash-bonus-streaks-slot recovers to ready');
    assert.equal(document.getElementById('dash-ai-quests-slot').getAttribute('data-slot-state'), 'ready', '#dash-ai-quests-slot recovers to ready');
    assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'ready', '#dashboard-next-quest-slot recovers to ready');
  } finally {
    console.warn = origWarn;
  }
});

await test('6. Rejected ensureCatalog promises also render inline error cards and recover on retry', async () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  let rejectLoads = true;
  const origWarn = console.warn;
  console.warn = () => {};

  const ensureCatalogStub = async (key) => {
    if (rejectLoads) throw new Error(`Simulated chunk load error for ${key}`);
    if (key === 'journeyCoordinator') return journeyCoordinatorMod;
    if (key === 'adaptiveMastery') return adaptiveMasteryMod;
    if (key === 'learningGames') return learningGamesMod;
    return null;
  };

  try {
    attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: ensureCatalogStub });
    await flushMicrotasks();

    assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'error', 'Rejected journeyCoordinator sets error state');
    assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'error', 'Rejected next-quest catalog sets error state');

    rejectLoads = false;
    document.getElementById('dash-retry-journey-slot-btn').click();
    document.getElementById('dash-retry-next-quest-slot-btn').click();
    await flushMicrotasks();

    assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'ready', 'Rejected journeyCoordinator recovers on Try Again');
    assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'ready', 'Rejected next-quest catalog recovers on Try Again');
  } finally {
    console.warn = origWarn;
  }
});

await test('7. Async hydration guards against hero switch and view navigation', async () => {
  resetHeroForDashboard();
  const unloadedGetCatalog = () => null;
  const html = renderDashboardView({ getCatalog: unloadedGetCatalog });
  document.body.setMockHtml(html);

  let resolveJourney;
  let resolveGames;
  const ensureCatalogStub = (key) => {
    if (key === 'journeyCoordinator') return new Promise((r) => { resolveJourney = r; });
    if (key === 'adaptiveMastery') return Promise.resolve(adaptiveMasteryMod);
    if (key === 'learningGames') return new Promise((r) => { resolveGames = r; });
    return Promise.resolve(null);
  };

  attachDashboardListeners({ getCatalog: unloadedGetCatalog, ensureCatalog: ensureCatalogStub });
  await Promise.resolve();
  // Simulate navigating away before lazy chunks resolve
  store.state.activeView = 'world_map';
  resolveJourney(journeyCoordinatorMod);
  resolveGames(learningGamesMod);
  await flushMicrotasks();

  assert.equal(document.getElementById('dash-journey-slot').getAttribute('data-slot-state'), 'loading', 'Stale journey hydration does not mutate DOM after view change');
  assert.equal(document.getElementById('dashboard-next-quest-slot').getAttribute('data-slot-state'), 'loading', 'Stale next-quest hydration does not mutate DOM after view change');
});

await test('8. DashboardView.js keeps journeyCoordinator, adaptiveMastery, and learningGames lazy (no static imports)', () => {
  const src = fs.readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
  assert.ok(!/import\s+[^;]*journeyCoordinator/.test(src), 'No static import of journeyCoordinator');
  assert.ok(!/import\s+[^;]*adaptiveMasteryEngine/.test(src), 'No static import of adaptiveMasteryEngine');
  assert.ok(!/import\s+[^;]*learningGamesData/.test(src), 'No static import of learningGamesData');
});

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
