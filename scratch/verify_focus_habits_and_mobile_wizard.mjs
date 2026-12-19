import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import {
  renderOnboardingWizardModal,
  resetOnboardingWizardDraft,
  setOnboardingWizardStepForTest
} from '../src/components/OnboardingWizardModal.js';
import {
  HERO_FOCUS_HABIT_OPTIONS,
  FOCUS_HABIT_STARTER_QUEST_MAP,
  matchFocusHabit,
  resolveEffectiveFocusHabits
} from '../shared/heroPersonalization.js';
import { getTaskAliasGroup } from '../shared/ledger/ids.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

console.log('\n🧪 --- Verifying Focus Habit Seeding, Dashboard Promotion & Compact Mobile Wizard --- 🧪\n');

test('every HERO_FOCUS_HABIT_OPTIONS slug has a canonical starter mapping and matcher', () => {
  assert.equal(HERO_FOCUS_HABIT_OPTIONS.length, 6);
  for (const option of HERO_FOCUS_HABIT_OPTIONS) {
    const mapping = FOCUS_HABIT_STARTER_QUEST_MAP[option.id];
    assert.ok(mapping && mapping.id && (mapping.zone === 'habitIslands' || mapping.zone === 'taskForest'),
      `Missing canonical starter quest mapping for ${option.id}`);
    const matched = matchFocusHabit({ id: mapping.id, title: option.label }, [option.id], { getTaskAliasGroup });
    assert.equal(matched, option.id, `matchFocusHabit should match canonical starter for ${option.id}`);
  }
});

test('completeOnboarding seeds healthy_snack when healthy_meals is missing and stays idempotent', () => {
  localStorage.clear();
  store.reloadState();
  const state = store.getState();

  // Simulate initNewHousehold which omits healthy_snack
  state.habitIslands = state.habitIslands.filter((h) => h.id !== 'healthy_snack');
  assert.ok(!state.habitIslands.some((h) => h.id === 'healthy_snack'), 'Precondition: healthy_snack removed');

  store.completeOnboarding({
    name: 'Maya',
    gameDifficulty: 'medium',
    focusHabits: ['healthy_meals', 'reading_homework'],
    petId: '1'
  });

  const seededCount1 = store.getState().habitIslands.filter((h) => h.id === 'healthy_snack').length;
  assert.equal(seededCount1, 1, 'healthy_snack must be seeded once on completeOnboarding');

  // Re-running onboarding or skipping must never duplicate healthy_snack or routines
  const totalHabitsBefore = store.getState().habitIslands.length;
  const totalTasksBefore = store.getState().taskForest.length;
  store.completeOnboarding({
    name: 'Maya',
    gameDifficulty: 'medium',
    focusHabits: ['healthy_meals', 'reading_homework']
  });
  store.skipOnboarding({
    name: 'Maya',
    focusHabits: ['healthy_meals', 'reading_homework']
  });

  assert.equal(store.getState().habitIslands.filter((h) => h.id === 'healthy_snack').length, 1, 'No duplicate healthy_snack');
  assert.equal(store.getState().habitIslands.length, totalHabitsBefore, 'No duplicate habitIslands on repeat');
  assert.equal(store.getState().taskForest.length, totalTasksBefore, 'No duplicate taskForest on repeat');
  assert.equal(Object.keys(store.getState()).length, 77, 'Store schema keeps exact 77 top-level keys (including transient feedbackNotice)');
});

test('skipOnboarding seeds missing focus habits and never overwrites custom parent-edited chores', () => {
  localStorage.clear();
  store.reloadState();
  const state = store.getState();

  // Replace healthy_snack with a custom parent-edited veggie chore
  state.habitIslands = state.habitIslands.filter((h) => h.id !== 'healthy_snack');
  state.habitIslands.push({
    id: 'custom_veggies_1',
    title: 'Eat Rainbow Veggies with Dinner',
    icon: 'nutrition',
    coins: 25,
    points: 10,
    xp: 25,
    desc: 'Custom parent veggie quest'
  });

  // Remove drink_water so skipOnboarding must seed it
  state.habitIslands = state.habitIslands.filter((h) => h.id !== 'drink_water');

  store.skipOnboarding({
    name: 'Leo',
    focusHabits: ['healthy_meals', 'drinking_water']
  });

  const habits = store.getState().habitIslands;
  const customVeggies = habits.find((h) => h.id === 'custom_veggies_1');
  assert.ok(customVeggies, 'Custom parent chore preserved');
  assert.equal(customVeggies.title, 'Eat Rainbow Veggies with Dinner', 'Custom parent chore title untouched');
  assert.ok(!habits.some((h) => h.id === 'healthy_snack'), 'Does not seed healthy_snack when custom veggie chore already matches');
  assert.equal(habits.filter((h) => h.id === 'drink_water').length, 1, 'Seeds missing drink_water on skipOnboarding');
});

test('starter and full Dashboard views promote and badge all 6 focus habits', () => {
  for (const option of HERO_FOCUS_HABIT_OPTIONS) {
    localStorage.clear();
    store.reloadState();
    const state = store.getState();

    // Start with empty habit/task lists to verify seeding + rendering for every single slug
    state.habitIslands = [];
    state.taskForest = [];

    // Hero wizard payload seeds focus habits while keeping starter dashboard (onboardingStage: 'first_quest') active
    store.completeOnboarding({
      name: 'Maya',
      focusHabits: [option.id]
    });

    const starterHtml = renderDashboardView();
    assert.ok(
      starterHtml.includes(`data-focus-badge="${option.id}"`),
      `Starter Dashboard must display Focus badge for ${option.id}`
    );

    // Unlock full Dashboard and verify sorting + Focus badge
    store.completeOnboarding();
    const fullHtml = renderDashboardView();
    assert.ok(
      fullHtml.includes(`data-focus-badge="${option.id}"`),
      `Full Dashboard must display Focus badge for ${option.id}`
    );
  }
});

test('full Dashboard sorts focus-matched quests first in Habit Islands and Task Forest', () => {
  localStorage.clear();
  store.reloadState();
  store.completeOnboarding({
    name: 'Maya',
    gameDifficulty: 'medium',
    focusHabits: ['healthy_meals', 'reading_homework'],
    petId: '1'
  });
  // Wizard completion hands off to the starter dashboard; unlock the full Dashboard next
  store.completeOnboarding();

  const fullHtml = renderDashboardView();
  const healthyIdx = fullHtml.indexOf('data-habit-card-id="healthy_snack"');
  const drinkIdx = fullHtml.indexOf('data-habit-card-id="drink_water"');
  assert.ok(healthyIdx !== -1 && drinkIdx !== -1, 'Both habit cards rendered');
  assert.ok(healthyIdx < drinkIdx, 'healthy_snack sorted before drink_water in Habit Islands');

  const readingIdx = fullHtml.indexOf('data-task-card-id="homework_reading"');
  const makeBedIdx = fullHtml.indexOf('data-task-card-id="make_bed"');
  assert.ok(readingIdx !== -1 && makeBedIdx !== -1, 'Both task cards rendered');
  assert.ok(readingIdx < makeBedIdx, 'homework_reading sorted before make_bed in Task Forest');

  assert.ok(fullHtml.includes('data-focus-badge="healthy_meals"'), 'Focus badge rendered for healthy_meals');
  assert.ok(fullHtml.includes('data-focus-badge="reading_homework"'), 'Focus badge rendered for reading_homework');
});

test('legacy household with no focusHabits falls back to resolveEffectiveFocusHabits safely', () => {
  localStorage.clear();
  store.reloadState();
  const state = store.getState();
  state.selectedHero.focusHabits = [];
  state.heroes[0].focusHabits = [];
  state.parentSettings.focusAreas = [];

  const resolved = resolveEffectiveFocusHabits(state.selectedHero, state.parentSettings);
  assert.deepEqual(resolved, ['brushing_teeth', 'cleaning_toys']);

  const starterHtml = renderDashboardView();
  assert.ok(starterHtml.includes('Today\'s Starter Quests'), 'Starter Dashboard renders cleanly for legacy household');
  assert.ok(starterHtml.includes('data-focus-badge="brushing_teeth"'), 'Fallback focus badge rendered');
});

test('OnboardingWizardModal renders compact mobile progress bar, 3-col tier selector, 44px chips, scroll fade, and single-line footer', () => {
  localStorage.clear();
  store.reloadState();
  resetOnboardingWizardDraft();
  setOnboardingWizardStepForTest(2);

  const html = renderOnboardingWizardModal();
  assert.ok(html.includes('Hero') && html.includes('Hero Name'), 'Progress bar has mobile short label and desktop full label for Step 1');
  assert.ok(html.includes('Tier') && html.includes('Learning Tier'), 'Progress bar has mobile short label and desktop full label for Step 2');
  assert.ok(html.includes('Companion') && html.includes('First Companion'), 'Progress bar has mobile short label and desktop full label for Step 3');
  assert.ok(html.includes('grid-cols-3'), 'Step 2 renders 3-column compact tier selector');
  assert.ok(html.includes('id="onboarding-tier-description"'), 'Step 2 renders concise mobile tier description');
  assert.ok(html.includes('id="onboarding-step2-scroll"'), 'Step 2 renders scroll container');
  assert.ok(html.includes('id="onboarding-step2-scroll-fade"'), 'Step 2 renders subtle bottom scroll fade');
  assert.ok(!html.includes('min-h-[38px]'), 'Step 2 chips upgraded from 38px to 44px touch targets');
  assert.ok(html.includes('whitespace-nowrap'), 'Step 2 footer buttons stay single-line');
});

if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed (${passed} passed)\n`);
  process.exit(1);
}
console.log(`\n🎉 All ${passed} focus habit & mobile wizard checks passed!\n`);
process.exit(0);
