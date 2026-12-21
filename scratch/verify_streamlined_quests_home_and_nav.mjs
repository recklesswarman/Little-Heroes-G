// Verifies streamlined post-onboarding Quests home (segmented Habits/Chores/Spark tabs,
// zero duplicate launchers, conditional Rex proactive banner, compact streak strip)
// and canonical navigation highlights in routeManifest.js, BottomNav.js, and TopHeader.js.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  getActiveDashboardQuestTab,
  setActiveDashboardQuestTab,
  resetDashboardAsyncState
} from '../src/views/DashboardView.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { getActiveNavTarget } from '../src/routing/routeManifest.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('🧪 Verifying Streamlined Quests Home & Canonical Nav...\n');

// Prepare post-onboarding state
localStorage.clear();
store.reloadState();
store.completeOnboarding({ save: false });
resetDashboardAsyncState();

check('DashboardView defaults to Habits tab with accessible ARIA tablist and 44x44px touch targets', () => {
  assert.equal(getActiveDashboardQuestTab(), 'habits');
  const html = renderDashboardView();

  assert.ok(html.includes('id="dashboard-quest-tabs"'), 'renders #dashboard-quest-tabs');
  assert.ok(html.includes('role="tablist"'), 'segmented control uses role="tablist"');
  assert.match(html, /role="tab"[^>]*id="dash-quest-tab-habits"[^>]*aria-selected="true"[^>]*tabindex="0"/, 'Habits tab selected by default');
  assert.match(html, /role="tab"[^>]*id="dash-quest-tab-chores"[^>]*aria-selected="false"[^>]*tabindex="-1"/, 'Chores tab unselected by default');
  assert.match(html, /role="tab"[^>]*id="dash-quest-tab-spark"[^>]*aria-selected="false"[^>]*tabindex="-1"/, 'Spark tab unselected by default');

  // Touch target >= 44x44px on all 3 tabs
  const tabTags = html.match(/<button[^>]*class="[^"]*dashboard-quest-tab[^"]*"[^>]*>/g) || [];
  assert.equal(tabTags.length, 3, 'renders exactly 3 quest category tabs');
  for (const tag of tabTags) {
    assert.ok(tag.includes('min-h-[44px]') && tag.includes('min-w-[44px]'), `Tab meets 44x44px target: ${tag}`);
  }

  // Only Habits panel is visible initially
  assert.match(html, /id="dash-quest-panel-habits"[^>]*role="tabpanel"[^>]*class="flex /, 'Habits panel visible initially');
  assert.match(html, /id="dash-quest-panel-chores"[^>]*role="tabpanel"[^>]*class="hidden"/, 'Chores panel hidden initially');
  assert.match(html, /id="dash-quest-panel-spark"[^>]*role="tabpanel"[^>]*class="hidden"/, 'Spark panel hidden initially');
});

check('DashboardView removes all duplicate launchers and idle proactive placeholder', () => {
  const html = renderDashboardView();
  assert.ok(!html.includes('id="dash-to-pen-btn"'), 'no duplicate Sanctuary launcher');
  assert.ok(!html.includes('data-purpose="dashboard-next-learning-quest"'), 'no duplicate Next Learning Quest card');
  assert.ok(!html.includes('id="dash-next-quest-play-btn"'), 'no duplicate Next Learning Quest play button');
  assert.ok(!html.includes('id="dashboard-goto-letters-btn"'), 'no duplicate Letter Sounds button');
  assert.ok(!html.includes('id="dashboard-goto-math-lab-btn"'), 'no duplicate Math Lab button');
  assert.ok(!html.includes('id="dash-to-adventures-btn"'), 'no duplicate Mini Adventure Map launcher');
  assert.ok(!html.includes('data-proactive-placeholder'), 'no permanent idle proactive placeholder');
  assert.ok(html.includes('id="rex-proactive-container" class="hidden"'), 'proactive container hidden when idle');
  assert.ok(html.includes('data-purpose="streak-summary-bar"'), 'compact streak summary bar rendered');
});

check('Switching between Habits, Chores, and Spark updates visible panels immediately and preserves pending/done states', () => {
  // Mark a habit as done so pending/completion state exists before switching
  const firstHabit = store.getState().habitIslands.find((h) => !h.isAR && !h.id.includes('brush'));
  assert.ok(firstHabit, 'found non-AR habit');
  store.toggleHabitIsland(firstHabit.id);

  setActiveDashboardQuestTab('habits');
  const html = renderDashboardView();
  document.body.setMockHtml(html);
  attachDashboardListeners();

  const habitsPanel = document.getElementById('dash-quest-panel-habits');
  const choresPanel = document.getElementById('dash-quest-panel-chores');
  const sparkPanel = document.getElementById('dash-quest-panel-spark');
  const choresTab = document.getElementById('dash-quest-tab-chores');
  const sparkTab = document.getElementById('dash-quest-tab-spark');
  const habitsTab = document.getElementById('dash-quest-tab-habits');

  choresTab.click();
  assert.equal(getActiveDashboardQuestTab(), 'chores');
  assert.equal(choresTab.getAttribute('aria-selected'), 'true');
  assert.equal(habitsTab.getAttribute('aria-selected'), 'false');
  assert.ok(!choresPanel.classList.contains('hidden'), 'Chores panel visible after click');
  assert.ok(habitsPanel.classList.contains('hidden'), 'Habits panel hidden after click');

  sparkTab.click();
  assert.equal(getActiveDashboardQuestTab(), 'spark');
  assert.equal(sparkTab.getAttribute('aria-selected'), 'true');
  assert.ok(!sparkPanel.classList.contains('hidden'), 'Spark panel visible after click');
  assert.ok(choresPanel.classList.contains('hidden'), 'Chores panel hidden after click');

  habitsTab.click();
  assert.equal(getActiveDashboardQuestTab(), 'habits');
  assert.ok(!habitsPanel.classList.contains('hidden'), 'Habits panel visible again');

  // Re-render confirms pending/completion state is preserved
  const reRendered = renderDashboardView();
  const stillPendingOrDone = store.isTaskPendingApproval(firstHabit.id, store.getState().selectedHero.id)
    || store.getTaskCompletionsToday(firstHabit.id, store.getState().selectedHero.id).length > 0;
  assert.equal(stillPendingOrDone, true, 'Habit completion/pending state preserved across tab switches');
  assert.ok(reRendered.includes(`data-habit-card-id="${firstHabit.id}"`), 'Habit card still rendered');
});

check('Canonical nav highlights Map for math_lab, letter_sounds, and story_library, and clears header highlights', () => {
  for (const route of ['math_lab', 'letter_sounds', 'story_library']) {
    const target = getActiveNavTarget(route);
    assert.deepEqual(target, { region: 'bottom', id: 'quest_map' }, `${route} maps to bottom quest_map`);

    store.state.activeView = route;
    const navHtml = renderBottomNav();
    const headerHtml = renderTopHeader();
    assert.match(navHtml, /data-nav-id="quest_map"[^>]*aria-current="page"/, `${route} highlights Map tab`);
    assert.ok(!headerHtml.includes('aria-current="page"'), `${route} clears header highlights`);
  }
});

check('Profile route highlights #header-profile-btn with aria-current="page" and clears bottom tab highlights', () => {
  const target = getActiveNavTarget('profile');
  assert.deepEqual(target, { region: 'header', id: 'header-profile-btn' });

  store.state.activeView = 'profile';
  const navHtml = renderBottomNav();
  const headerHtml = renderTopHeader();
  assert.ok(!navHtml.includes('aria-current="page"'), 'profile clears BottomNav highlights');
  assert.match(headerHtml, /<button id="header-profile-btn"[^>]*aria-current="page"/, 'profile sets aria-current="page" on #header-profile-btn');
  assert.match(headerHtml, /<button id="header-profile-btn"[^>]*ring-2 ring-primary/, 'profile applies active highlight ring to #header-profile-btn');
});

check('BottomNav keeps all 5 post-onboarding tabs unchanged', () => {
  store.state.activeView = 'dashboard';
  const navHtml = renderBottomNav();
  for (const label of ['Quests', 'Map', 'Sanctuary', 'Shop', 'Arcade']) {
    assert.ok(navHtml.includes(label), `BottomNav preserves ${label} tab`);
  }
});

console.log(`\n=============================================`);
console.log(`STREAMLINED QUESTS HOME & NAV: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
process.exit(failed > 0 ? 1 : 0);
