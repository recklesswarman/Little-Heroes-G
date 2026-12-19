// Progressive quest-first starter dashboard & milestone-gated unlock verification
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderLiveRexWidget } from '../src/components/LiveRexWidget.js';
import { renderOnboardingWizardModal } from '../src/components/OnboardingWizardModal.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.message}`);
  }
}

console.log('🧪 Progressive Quest-First Dashboard & Milestone-Gated Unlock\n');

await test('fresh store defaults to onboardingStage: first_quest', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');
  assert.equal(store.isOnboardingFirstQuest(), true);
});

await test('starter dashboard renders focused hero banner, 3 starter quests, docked Rex, and <= 13 total buttons', () => {
  localStorage.clear();
  store.reloadState();

  const headerHtml = renderTopHeader();
  const dashHtml = renderDashboardView();
  const navHtml = renderBottomNav();
  const fullShellHtml = `${headerHtml}\n${dashHtml}\n${navHtml}`;

  // Header hides secondary shortcuts & version badge during first_quest
  assert.ok(!headerHtml.includes('id="header-hero-hq-btn"'), 'Hero HQ button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-sync-btn"'), 'Sync button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-fridge-btn"'), 'Fridge button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-version-btn"'), 'Version badge permanently removed from TopHeader');

  // BottomNav renders 3 starter tabs only
  const navMatches = navHtml.match(/class="nav-tab-btn/g) || [];
  assert.equal(navMatches.length, 3, 'BottomNav shows exactly 3 starter tabs during first_quest');
  assert.ok(navHtml.includes('Quests') && navHtml.includes('Sanctuary') && navHtml.includes('Shop'));
  assert.ok(!navHtml.includes('Arcade') && !navHtml.includes('>Map<'));

  // Dashboard renders compact banner, plain-language guide, docked Rex, 3 starter quests, and Explore all activities
  assert.ok(dashHtml.includes('data-purpose="compact-hero-greeting"'));
  assert.ok(dashHtml.includes('Tokens') && dashHtml.includes('Points'));
  assert.ok(dashHtml.includes('Today\'s Starter Quests'));
  assert.ok(dashHtml.includes('id="live-rex-floating-btn"'), 'Docked Rex button rendered in greeting card');
  assert.ok(dashHtml.includes('id="dash-explore-all-btn"'), 'Explore all activities button rendered');
  assert.ok(!dashHtml.includes('Hero HQ Playroom'), 'Full dashboard sections hidden during first_quest');

  // Count all <button elements across header (including Calm Motion a11y toggle) + starter dashboard + bottom nav
  const buttonCount = (fullShellHtml.match(/<button\b/g) || []).length;
  assert.ok(buttonCount <= 13, `Expected <= 13 total buttons in first_quest shell, got ${buttonCount}`);

  // No internal jargon
  assert.ok(!fullShellHtml.includes('Subagent Powered'));
  assert.ok(!fullShellHtml.includes('companion subagent'));
});

await test('docked LiveRexWidget uses inline relative positioning instead of fixed overlay', () => {
  const dockedHtml = renderLiveRexWidget({ docked: true });
  assert.ok(dockedHtml.includes('id="live-rex-floating-btn"'));
  assert.ok(!dockedHtml.includes('fixed bottom-20'));
  assert.ok(dockedHtml.includes('min-w-[44px] min-h-[44px]'));
});

await test('tapping "Explore all activities" persists onboardingStage: completed and unlocks full dashboard + 5 tabs', () => {
  localStorage.clear();
  store.reloadState();
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  const exploreBtn = document.getElementById('dash-explore-all-btn');
  assert.ok(exploreBtn, 'Found #dash-explore-all-btn');
  exploreBtn.click();

  assert.equal(store.getOnboardingStage(), 'completed');
  store.flushPendingLocalSave();
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(saved.household?.onboardingStage, 'completed');

  const fullDashHtml = renderDashboardView();
  const fullHeaderHtml = renderTopHeader();
  const fullNavHtml = renderBottomNav();

  assert.ok(fullDashHtml.includes('Habit Islands') && fullDashHtml.includes('Task Forest') && fullDashHtml.includes('AI Spark Quests'));
  assert.ok(fullDashHtml.includes("Rex's Quest Ideas"), 'Family-friendly copy replaces Subagent Powered');
  assert.ok(!fullDashHtml.includes('Subagent Powered'));
  assert.ok(!fullDashHtml.includes('companion subagent'));
  assert.ok(fullDashHtml.includes('flex-wrap justify-between'), 'AI Spark Quests header allows wrapping on mobile');
  assert.ok(!fullDashHtml.includes('min-h-[36px]'), 'Photo proof buttons upgraded from 36px to 44px');
  assert.ok(fullHeaderHtml.includes('id="header-hero-hq-btn"'));
  assert.ok(!fullHeaderHtml.includes('id="header-sync-btn"'));
  assert.ok(!fullHeaderHtml.includes('id="header-fridge-btn"'));
  assert.ok(!fullHeaderHtml.includes('id="header-version-btn"'));

  const navMatches = fullNavHtml.match(/class="nav-tab-btn/g) || [];
  assert.equal(navMatches.length, 5, 'BottomNav restores all 5 tabs once completed');
});

await test('completing a starter habit automatically transitions onboardingStage to completed', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');

  store.toggleHabitIsland('drink_water');
  assert.equal(store.getOnboardingStage(), 'completed');

  store.flushPendingLocalSave();
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  assert.equal(saved.household?.onboardingStage, 'completed');
});

await test('existing localStorage save with task history or earned points migrates to onboardingStage: completed', () => {
  localStorage.clear();
  const legacySave = {
    selectedHero: { id: 'hero_1', name: 'Alex', points: 25, coins: 40, xp: 50, level: 1 },
    heroes: [{ id: 'hero_1', name: 'Alex', points: 25, coins: 40, xp: 50, level: 1 }],
    taskCompletionLogs: [{ id: 'log_1', taskId: 'drink_water', taskTitle: 'Drink 4 Cups of Water' }]
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacySave));
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'completed');
});

await test('existing localStorage save with zero progress migrates to onboardingStage: first_quest', () => {
  localStorage.clear();
  const emptySave = {
    selectedHero: { id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 },
    heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1 }],
    taskCompletionLogs: []
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(emptySave));
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');
});

await test('multi-child household isolates onboardingStage per hero and Parent Portal addHero stays unobstructed', () => {
  localStorage.clear();
  store.reloadState();

  // First child completes wizard -> still in starter dashboard
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'medium', petId: '1' });
  assert.equal(store.getOnboardingStage(), 'first_quest');
  assert.equal(store.getState().selectedHero.hasCompletedOnboarding, true);

  // First child completes a starter quest -> unlocks full dashboard for first child only
  const firstHeroId = store.getState().selectedHero.id;
  store.toggleHabitIsland('drink_water');
  assert.equal(store.getOnboardingStage(), 'completed');

  // Parent opens Parent Portal and adds a second child
  store.getState().activeView = 'parent_portal';
  const sibling = store.addHero({ name: 'Leo', gameDifficulty: 'easy', coins: 50, points: 0, switchToHero: false });
  assert.equal(sibling.hasCompletedOnboarding, false);
  assert.equal(sibling.onboardingStage, 'first_quest');
  assert.equal(sibling.hasChosenStarterPet, false);
  assert.equal(renderOnboardingWizardModal(), '', 'Wizard must not overlay Parent Portal after adding sibling');

  // Exiting Parent Portal and switching to the new sibling -> completing companion picker hands off to starter dashboard with 3 tabs
  store.getState().activeView = 'dashboard';
  store.switchHero(sibling.id);
  store.completeOnboarding({ petId: '2' });
  assert.equal(store.getOnboardingStage(), 'first_quest');
  const sibDash = renderDashboardView();
  const sibNav = renderBottomNav();
  assert.ok(sibDash.includes('data-purpose="starter-quests-section"'), 'New sibling sees starter dashboard');
  assert.equal((sibNav.match(/class="nav-tab-btn/g) || []).length, 3, 'New sibling sees 3 starter nav tabs');

  // Switching back to older sibling restores full dashboard + 5 tabs
  store.switchHero(firstHeroId);
  assert.equal(store.getOnboardingStage(), 'completed');
  assert.ok(!renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Older sibling keeps full dashboard');
  assert.equal((renderBottomNav().match(/class="nav-tab-btn/g) || []).length, 5, 'Older sibling keeps 5 nav tabs');

  // Reload preserves both siblings' independent stages
  store.reloadState();
  const reloadedOlder = store.getState().heroes.find((h) => h.id === firstHeroId);
  const reloadedYounger = store.getState().heroes.find((h) => h.id === sibling.id);
  assert.equal(reloadedOlder.onboardingStage, 'completed');
  assert.equal(reloadedYounger.onboardingStage, 'first_quest');
});

await test('cloud snapshot merge migrates legacy heroes and monotonically preserves completed onboardingStage', () => {
  localStorage.clear();
  store.reloadState();

  // Local hero already completed starter stage
  store.completeOnboarding();
  assert.equal(store.getOnboardingStage(), 'completed');

  // Stale cloud snapshot says hero_1 is still first_quest, plus a legacy established sibling and a new first_quest sibling
  store.hydrateFromCloud({
    household: { onboardingStage: 'completed' },
    heroes: [
      { id: 'hero_1', name: 'Maya', onboardingStage: 'first_quest', hasCompletedOnboarding: true },
      { id: 'hero_legacy', name: 'Alex', points: 40, coins: 20, level: 2 },
      { id: 'hero_new_sib', name: 'Sam', coins: 50, onboardingStage: 'first_quest', hasCompletedOnboarding: true }
    ]
  });

  const heroes = store.getState().heroes;
  assert.equal(heroes.find((h) => h.id === 'hero_1')?.onboardingStage, 'completed', 'Local completed wins monotonically over stale cloud first_quest');
  assert.equal(heroes.find((h) => h.id === 'hero_legacy')?.onboardingStage, 'completed', 'Legacy cloud hero with progress migrates to completed');
  assert.equal(heroes.find((h) => h.id === 'hero_new_sib')?.onboardingStage, 'first_quest', 'Explicit cloud first_quest sibling stays in starter mode');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} progressive starter dashboard check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All progressive starter dashboard checks passed');
process.exit(0);
