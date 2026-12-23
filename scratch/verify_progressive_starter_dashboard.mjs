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

await test('starter dashboard renders focused hero banner, 3 starter quests, docked Rex, and exactly 12 total buttons', () => {
  localStorage.clear();
  store.reloadState();

  const headerHtml = renderTopHeader();
  const dashHtml = renderDashboardView();
  const navHtml = renderBottomNav();
  const fullShellHtml = `${headerHtml}\n${dashHtml}\n${navHtml}`;

  // Header hides secondary shortcuts & version badge during first_quest
  assert.ok(!headerHtml.includes('id="header-hero-hq-btn"'), 'Hero HQ button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-bedtime-btn"'), 'Bedtime button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-sync-btn"'), 'Sync button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-fridge-btn"'), 'Fridge button hidden during first_quest');
  assert.ok(!headerHtml.includes('id="header-version-btn"'), 'Version badge permanently removed from TopHeader');

  // BottomNav renders 3 starter tabs only
  const navMatches = navHtml.match(/class="nav-tab-btn/g) || [];
  assert.equal(navMatches.length, 3, 'BottomNav shows exactly 3 starter tabs during first_quest');
  assert.ok(navHtml.includes('Quests') && navHtml.includes('Sanctuary') && navHtml.includes('Shop'));
  assert.ok(!navHtml.includes('Arcade') && !navHtml.includes('>Map<'));

  // Dashboard renders compact banner with static hero portrait, plain-language guide, docked Rex, 3 starter quests, and Explore all activities
  assert.ok(dashHtml.includes('data-purpose="compact-hero-greeting"'));
  assert.ok(!dashHtml.includes('id="dash-hero-avatar-trigger"'), 'Starter hero avatar is non-interactive during first_quest');
  assert.ok(dashHtml.includes('data-purpose="static-hero-portrait"'), 'Starter hero portrait uses static container');
  assert.ok(dashHtml.includes('Coins') && dashHtml.includes('Points'));
  assert.ok(dashHtml.includes('Today\'s Starter Quests'));
  assert.ok(dashHtml.includes('id="live-rex-floating-btn"'), 'Docked Rex button rendered in greeting card');
  assert.ok(dashHtml.includes('id="dash-explore-all-btn"'), 'Explore all activities button rendered');
  assert.ok(!dashHtml.includes('Hero HQ Playroom'), 'Full dashboard sections hidden during first_quest');

  // Count all <button> elements across the first_quest shell (4 header + 1 hero banner + 3 starter cards + 1 explore + 3 nav = 12)
  const buttonTags = fullShellHtml.match(/<button\b[^>]*>/g) || [];
  assert.equal(buttonTags.length, 12, `Expected exactly 12 buttons in first_quest shell, got ${buttonTags.length}`);

  // Phone-only Gold Points chip is rendered inside the starter hero banner
  assert.ok(dashHtml.includes('id="dash-mobile-points"'), 'Starter hero banner renders #dash-mobile-points chip');
  assert.ok(dashHtml.includes('sm:hidden') && dashHtml.includes('Gold Points:'), 'Starter mobile Points chip uses sm:hidden and shows Gold Points label');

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

  assert.ok(fullDashHtml.includes('id="dashboard-quest-tabs"') && fullDashHtml.includes('Habits') && fullDashHtml.includes('Chores') && fullDashHtml.includes('Spark'));
  assert.ok(fullDashHtml.includes("Rex's Quest Ideas"), 'Family-friendly copy replaces Subagent Powered');
  assert.ok(!fullDashHtml.includes('Subagent Powered'));
  assert.ok(!fullDashHtml.includes('companion subagent'));
  assert.ok(fullDashHtml.includes('flex-wrap justify-between'), 'AI Spark Quests header allows wrapping on mobile');
  assert.ok(!fullDashHtml.includes('min-h-[36px]'), 'Photo proof buttons upgraded from 36px to 44px');
  assert.ok(fullDashHtml.includes('id="dash-hero-avatar-trigger"'), 'Full dashboard restores interactive #dash-hero-avatar-trigger');
  assert.ok(fullHeaderHtml.includes('id="header-hero-hq-btn"'));
  assert.ok(fullHeaderHtml.includes('id="header-bedtime-btn"'), 'Full header restores #header-bedtime-btn');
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

await test('initNewHousehold renders drink_water, clean_toys, and one toothbrush quest with exact token badges and mobile Gold Points', async () => {
  localStorage.clear();
  store.reloadState();
  await store.initNewHousehold({ familyName: 'Starter Test Family', childName: 'Little Hero' });

  assert.equal(store.getOnboardingStage(), 'first_quest');

  const dashHtml = renderDashboardView();
  document.body.setMockHtml(dashHtml);

  const cards = document.querySelectorAll('.habit-card-item');
  assert.equal(cards.length, 3, `Expected 3 starter quest cards, got ${cards.length}`);

  const cardIds = cards.map((c) => c.getAttribute('data-habit-card-id'));
  assert.ok(cardIds.includes('drink_water'), 'Starter quests include drink_water');
  assert.ok(cardIds.includes('clean_toys'), 'Starter quests include clean_toys');
  const brushCards = cardIds.filter((id) => id && id.includes('brush'));
  assert.equal(brushCards.length, 1, `Expected exactly 1 toothbrush quest card, got ${JSON.stringify(cardIds)}`);
  assert.ok(!cardIds.includes('brush_teeth_pm'), 'Duplicate nighttime toothbrush card is excluded from starter 3');

  // Exact configured coin rewards on starter cards
  assert.ok(dashHtml.includes('+10 Coins'), 'Hero Hydration Power-Up shows +10 Coins');
  assert.ok(dashHtml.includes('+20 Coins'), 'Tidy Toys & Hero Base shows +20 Coins');
  assert.ok(dashHtml.includes('+15 Coins'), 'Morning Toothbrush Quest shows +15 Coins');

  // Single stretched-action button per starter card (no duplicate .habit-card-primary-btn)
  const primaryBtns = document.querySelectorAll('.habit-card-primary-btn');
  assert.equal(primaryBtns.length, 0, 'Starter cards do not render duplicate .habit-card-primary-btn');
  assert.ok(cards.every((c) => (c.className || '').includes('interactive-card')), 'Starter cards use .interactive-card');

  const checkBtns = document.querySelectorAll('.habit-check-btn');
  const arBtns = document.querySelectorAll('.habit-ar-launch-btn');
  assert.equal(checkBtns.length, 2, '2 non-battle starter cards render .habit-check-btn');
  assert.equal(arBtns.length, 1, '1 toothbrush starter card renders .habit-ar-launch-btn');
  assert.ok(checkBtns.every((b) => (b.className || '').includes('stretched-action') && !(b.className || '').includes('relative')), 'Starter check buttons use .stretched-action without relative positioning');
  assert.ok(arBtns.every((b) => (b.className || '').includes('stretched-action') && !(b.className || '').includes('relative')), 'Starter battle button uses .stretched-action without relative positioning');
  const starterAriaLabels = [...checkBtns, ...arBtns].map((b) => b.getAttribute('aria-label'));
  assert.equal(new Set(starterAriaLabels).size, 3, 'All 3 starter card buttons have unique aria-label values');
  assert.ok(arBtns[0].getAttribute('aria-label')?.startsWith('Start ') && arBtns[0].getAttribute('aria-label')?.endsWith(' AR Battle'), 'Starter toothbrush button aria-label uses Start <title> AR Battle');
  assert.ok(checkBtns.every((b) => b.getAttribute('aria-label')?.startsWith('Complete ')), 'Starter standard buttons use Complete <title>');

  // Mobile Gold Points chip reflects live hero Gold Points
  const mobilePointsEl = document.getElementById('dash-mobile-points');
  assert.ok(mobilePointsEl, 'Found #dash-mobile-points in starter hero banner');
  assert.ok((mobilePointsEl.className || '').includes('sm:hidden'), '#dash-mobile-points is phone-only (sm:hidden)');
  assert.ok(dashHtml.includes('Gold Points: <strong>0</strong>'), 'Mobile Gold Points chip shows live balance 0');
});

await test('clicking a non-battle starter card body awards exact configured tokens + pet buff, logs coinsAwarded, and unlocks full dashboard without +undefined Tokens', async () => {
  localStorage.clear();
  store.reloadState();
  await store.initNewHousehold({ familyName: 'Payout Family', childName: 'Little Hero' });

  const heroBefore = store.getState().selectedHero;
  const coinsBefore = heroBefore.coins || 0;
  const petBuffs = store.getActivePetGearBuffs ? store.getActivePetGearBuffs(heroBefore.activePetId) : { coin_boost: 0 };
  const expectedBonus = petBuffs.coin_boost > 0 ? Math.ceil(20 * (petBuffs.coin_boost / 100)) : 0;
  const expectedPayout = 20 + expectedBonus;

  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  const cleanToysBtn = document.querySelector('.habit-check-btn[data-habit-id="clean_toys"]');
  assert.ok(cleanToysBtn, 'Found stretched .habit-check-btn for clean_toys');
  cleanToysBtn.click();

  assert.equal(store.getOnboardingStage(), 'completed', 'Completing via card body unlocks full dashboard');
  assert.equal(store.getState().selectedHero.coins - coinsBefore, expectedPayout, `Awarded exact ${expectedPayout} tokens for clean_toys (base 20 + buff ${expectedBonus})`);

  const log = store.getState().taskCompletionLogs[0];
  assert.ok(log, 'Created task completion log');
  assert.equal(log.taskId, 'clean_toys');
  assert.equal(log.coinsAwarded, expectedPayout, 'Completion log records exact coinsAwarded');

  const pending = store.getState().pendingApprovals.find((p) => p.taskId === 'clean_toys');
  assert.ok(pending && pending.pendingPoints === 2, 'Queued +2 Gold Points for parent approval');

  const fullDashHtml = renderDashboardView();
  assert.ok(!fullDashHtml.includes('+undefined Coins'), 'Full dashboard never shows +undefined Coins');
  assert.ok(!fullDashHtml.includes('+0 Coins'), 'Full dashboard never shows +0 Coins for starter habits');
  assert.ok(fullDashHtml.includes('+20 Coins'), 'Full dashboard shows +20 Coins for clean_toys');
});

await test('clicking the toothbrush starter card body launches Toothbrush AR Battle', async () => {
  localStorage.clear();
  store.reloadState();
  await store.initNewHousehold({ familyName: 'Brush Family', childName: 'Little Hero' });

  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  let navigatedView = null;
  const origNavigate = store.navigate.bind(store);
  store.navigate = (view, ...args) => {
    navigatedView = view;
    return origNavigate(view, ...args);
  };

  try {
    const brushCardBtn = document.querySelector('.habit-ar-launch-btn[data-habit-ar-id="brush_teeth_am"]');
    assert.ok(brushCardBtn, 'Found stretched .habit-ar-launch-btn for brush_teeth_am');
    brushCardBtn.click();
    assert.equal(navigatedView, 'ar_battle', 'Clicking toothbrush starter card body launches ar_battle');
  } finally {
    store.navigate = origNavigate;
  }
});

await test('legacy saved household with tokens instead of coins migrates cleanly on load without losing progress', () => {
  localStorage.clear();
  const legacyHouseholdSave = {
    selectedHero: { id: 'hero_1', name: 'Maya', points: 12, coins: 45, xp: 60, level: 2 },
    heroes: [{ id: 'hero_1', name: 'Maya', points: 12, coins: 45, xp: 60, level: 2 }],
    taskCompletionLogs: [{ id: 'log_old', taskId: 'drink_water', taskTitle: 'Hero Hydration Power-Up', coinsAwarded: 10 }],
    habitIslands: [
      { id: 'clean_toys', title: 'Tidy Toys & Hero Base', subtitle: 'Put toys away', icon: 'toys', points: 2, tokens: 20 },
      { id: 'drink_water', title: 'Hero Hydration Power-Up', subtitle: 'Drink water', icon: 'water_drop', points: 1, tokens: 10 }
    ]
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyHouseholdSave));
  store.reloadState();

  const cleanToys = store.getState().habitIslands.find((h) => h.id === 'clean_toys');
  const drinkWater = store.getState().habitIslands.find((h) => h.id === 'drink_water');
  assert.equal(cleanToys?.coins, 20, 'Migrated clean_toys.tokens (20) -> coins');
  assert.equal(drinkWater?.coins, 10, 'Migrated drink_water.tokens (10) -> coins');
  assert.equal(cleanToys?.desc, 'Put toys away', 'Backfilled desc from legacy subtitle');
  assert.equal(store.getState().selectedHero.points, 12, 'Preserved hero Gold Points progress');
  assert.equal(store.getState().selectedHero.coins, 45, 'Preserved hero coins progress');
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
