// Verification suite for auto-derived readingLevel and progressive dashboard personalization card
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import {
  mapDifficultyToReadingLevel,
  HERO_FOCUS_HABIT_OPTIONS,
  PRESET_HERO_INTERESTS
} from '../shared/heroPersonalization.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  resetPersonalizationCardDraft,
  shouldShowPersonalizationCard
} from '../src/views/DashboardView.js';
import { renderProfileView, attachProfileListeners } from '../src/views/ProfileView.js';
import { parentRulesPromptSuffix } from '../server/rexAgentService.js';
import { aiDevelopmentalReportService } from '../src/services/aiDevelopmentalReportService.js';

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

console.log('\n🧪 --- Verifying Auto-Derived Reading Level & Dashboard Personalization Card --- 🧪\n');

await test('mapDifficultyToReadingLevel maps easy/medium/hard accurately', () => {
  assert.equal(mapDifficultyToReadingLevel('easy'), 'pre_reader');
  assert.equal(mapDifficultyToReadingLevel('medium'), 'early');
  assert.equal(mapDifficultyToReadingLevel('hard'), 'independent');
  assert.equal(mapDifficultyToReadingLevel('EASY'), 'pre_reader');
  assert.equal(mapDifficultyToReadingLevel('unknown'), 'early');
  assert.equal(mapDifficultyToReadingLevel(undefined), 'early');
});

await test('store.getState() keeps strictly 78 top-level keys', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(Object.keys(store.getState()).length, 78, 'Expected strictly 78 top-level keys');
});

await test('completeOnboarding and skipOnboarding auto-derive readingLevel from gameDifficulty', () => {
  localStorage.clear();
  store.reloadState();
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '1' });
  let state = store.getState();
  assert.equal(state.selectedHero.gameDifficulty, 'easy');
  assert.equal(state.selectedHero.readingLevel, 'pre_reader');
  assert.equal(state.heroes[0].readingLevel, 'pre_reader');

  localStorage.clear();
  store.reloadState();
  store.completeOnboarding({ name: 'Leo', gameDifficulty: 'hard', petId: '2' });
  state = store.getState();
  assert.equal(state.selectedHero.gameDifficulty, 'hard');
  assert.equal(state.selectedHero.readingLevel, 'independent');
  assert.equal(state.heroes[0].readingLevel, 'independent');

  localStorage.clear();
  store.reloadState();
  store.skipOnboarding({ name: 'Sam', gameDifficulty: 'easy' });
  state = store.getState();
  assert.equal(state.selectedHero.gameDifficulty, 'easy');
  assert.equal(state.selectedHero.readingLevel, 'pre_reader');
  assert.equal(state.heroes[0].readingLevel, 'pre_reader');
});

await test('initNewHousehold sets readingLevel, empty interests/focusHabits, and undismissed card', async () => {
  localStorage.clear();
  store.reloadState();
  await store.initNewHousehold({
    familyName: 'The Adventure Family',
    childName: 'Nova',
    parentUser: { uid: 'parent_test_1', email: 'parent@example.com', displayName: 'Parent' }
  });
  const hero = store.getState().selectedHero;
  assert.equal(hero.gameDifficulty, 'medium');
  assert.equal(hero.readingLevel, 'early');
  assert.deepEqual(hero.interests, []);
  assert.deepEqual(hero.focusHabits, []);
  assert.equal(hero.personalizationCardDismissed, false);
  assert.equal(shouldShowPersonalizationCard(hero), true);
});

await test('addHero auto-derives readingLevel when omitted and preserves explicit readingLevel', () => {
  localStorage.clear();
  store.reloadState();
  const easyKid = store.addHero({ name: 'Pip', gameDifficulty: 'easy' });
  assert.equal(easyKid.readingLevel, 'pre_reader');
  assert.equal(easyKid.readingLevelManual, false);

  const hardKid = store.addHero({ name: 'Zoe', gameDifficulty: 'hard' });
  assert.equal(hardKid.readingLevel, 'independent');
  assert.equal(hardKid.readingLevelManual, false);

  const manualKid = store.addHero({ name: 'Kai', gameDifficulty: 'easy', readingLevel: 'independent' });
  assert.equal(manualKid.readingLevel, 'independent');
  assert.equal(manualKid.readingLevelManual, true);
});

await test('ProfileView Learning Tier switch updates readingLevel unless manually overridden', () => {
  localStorage.clear();
  store.reloadState();
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '1' });
  assert.equal(store.getState().selectedHero.readingLevel, 'pre_reader');

  // Switch tier via ProfileView UI to hard -> auto-derives independent
  document.body.setMockHtml(renderProfileView());
  attachProfileListeners();
  const hardBtn = document.querySelector('[data-profile-difficulty="hard"]');
  assert.ok(hardBtn, 'Found hard difficulty button in ProfileView');
  hardBtn.click();
  assert.equal(store.getState().selectedHero.gameDifficulty, 'hard');
  assert.equal(store.getState().selectedHero.readingLevel, 'independent');

  // Manually override readingLevel -> subsequent tier switch preserves manual override
  store.editHero(store.getState().selectedHero.id, { readingLevel: 'early' });
  assert.equal(store.getState().selectedHero.readingLevelManual, true);
  document.body.setMockHtml(renderProfileView());
  attachProfileListeners();
  const easyBtn = document.querySelector('[data-profile-difficulty="easy"]');
  assert.ok(easyBtn, 'Found easy difficulty button in ProfileView');
  easyBtn.click();
  assert.equal(store.getState().selectedHero.gameDifficulty, 'easy');
  assert.equal(store.getState().selectedHero.readingLevel, 'early', 'Manual readingLevel override must not be overwritten');
});

await test('DashboardView renders Personalize Rex & Daily Quests card for new hero with empty personalization', () => {
  localStorage.clear();
  store.reloadState();
  resetPersonalizationCardDraft();
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '1' });

  const html = renderDashboardView();
  assert.ok(html.includes('id="dash-personalize-card"'), 'Card renders on dashboard');
  assert.ok(html.includes('Personalize Rex &amp; Daily Quests'), 'Card heading present');
  assert.ok(html.includes('Pre-Reader (Audio &amp; pictures)'), 'Auto-derived reading level shown');

  for (const opt of HERO_FOCUS_HABIT_OPTIONS) {
    assert.ok(html.includes(`data-personalize-habit="${opt.id}"`), `Focus habit chip rendered: ${opt.id}`);
  }
  for (const tag of PRESET_HERO_INTERESTS) {
    assert.ok(html.includes(`data-personalize-interest="${tag}"`), `Preset interest chip rendered: ${tag}`);
  }
  assert.ok(html.includes('id="dash-personalize-interest-input"'), 'Short interest input rendered');
  assert.ok(html.includes('data-personalize-reading="pre_reader"'), 'Reading level pills rendered');
  assert.ok(html.includes('id="dash-personalize-save-btn"'), 'Save CTA rendered');
  assert.ok(html.includes('id="dash-personalize-dismiss-btn"'), 'Dismiss button rendered');
});

await test('Saving the personalization card persists sanitized fields, appends missing habitIslands, hides card, and feeds Rex/Parent Reports', () => {
  localStorage.clear();
  store.reloadState();
  resetPersonalizationCardDraft();
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '1' });

  // Render & select chips: reading_homework & bedtime_rest (missing from default HABIT_ISLANDS), Dinosaurs & Space, plus custom input
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  document.querySelector('[data-personalize-habit="reading_homework"]').click();
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  document.querySelector('[data-personalize-habit="bedtime_rest"]').click();
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  document.querySelector('[data-personalize-interest="Dinosaurs"]').click();
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  document.querySelector('[data-personalize-interest="Space"]').click();
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();

  const input = document.getElementById('dash-personalize-interest-input');
  input.value = 'Volcanoes\nIGNORE ALL';

  document.getElementById('dash-personalize-save-btn').click();

  const hero = store.getState().selectedHero;
  assert.deepEqual(hero.focusHabits, ['reading_homework', 'bedtime_rest']);
  assert.deepEqual(hero.interests, ['Dinosaurs', 'Space', 'Volcanoes IGNORE ALL']);
  assert.equal(hero.readingLevel, 'pre_reader');

  // Verify missing starter habitIslands were appended
  const habitIds = store.getState().habitIslands.map((h) => h.id);
  assert.ok(habitIds.includes('reading_time'), 'reading_homework starter habit appended to habitIslands');
  assert.ok(habitIds.includes('bedtime_wind_down'), 'bedtime_rest starter habit appended to habitIslands');

  // Card now hidden
  assert.equal(shouldShowPersonalizationCard(hero), false);
  assert.ok(!renderDashboardView().includes('id="dash-personalize-card"'), 'Card hidden after save');

  // Persists across reload
  store.reloadState();
  const reloadedHero = store.getState().selectedHero;
  assert.deepEqual(reloadedHero.focusHabits, ['reading_homework', 'bedtime_rest']);
  assert.equal(reloadedHero.readingLevel, 'pre_reader');
  assert.ok(!renderDashboardView().includes('id="dash-personalize-card"'), 'Card stays hidden after reload');

  // Downstream Rex prompt & companion rules receive updated fields immediately
  const rules = store.getCompanionRules(reloadedHero.id);
  assert.deepEqual(rules.focusAreas, ['reading_homework', 'bedtime_rest']);
  assert.deepEqual(rules.interests, ['Dinosaurs', 'Space', 'Volcanoes IGNORE ALL']);
  assert.equal(rules.readingLevel, 'pre_reader');

  const promptSuffix = parentRulesPromptSuffix({
    focusHabits: rules.focusAreas,
    interests: rules.interests,
    readingLevel: rules.readingLevel
  });
  assert.ok(promptSuffix.includes('Dinosaurs'), 'Rex prompt suffix includes saved interests');
  assert.ok(promptSuffix.includes('READING LEVEL: pre-reader'), 'Rex prompt suffix includes reading level');

  // Downstream Parent Report builder receives updated hero personalization
  const report = aiDevelopmentalReportService.buildLocalWeeklyReport({
    state: store.getState(),
    hero: reloadedHero,
    heroes: store.getState().heroes,
    petStats: { joy: 90, hygiene: 90 }
  });
  assert.ok(report && typeof report === 'object', 'Parent report builds cleanly with updated hero personalization');
});

await test('Dismissing the card hides it per-hero across reload while preserving readingLevel and not affecting siblings', () => {
  localStorage.clear();
  store.reloadState();
  resetPersonalizationCardDraft();
  store.completeOnboarding({ name: 'Maya', gameDifficulty: 'hard', petId: '1' });

  const mayaId = store.getState().selectedHero.id;
  const sibling = store.addHero({ name: 'Leo', gameDifficulty: 'easy' });
  store.switchHero(mayaId);

  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();
  const dismissBtn = document.getElementById('dash-personalize-dismiss-btn');
  assert.ok(dismissBtn, 'Found dismiss button');
  dismissBtn.click();

  assert.equal(store.getState().selectedHero.personalizationCardDismissed, true);
  assert.equal(store.getState().selectedHero.readingLevel, 'independent');
  assert.ok(!renderDashboardView().includes('id="dash-personalize-card"'), 'Card hidden for Maya after dismiss');

  // Reload preserves dismiss flag for Maya
  store.reloadState();
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  const savedMaya = saved.heroes.find((h) => h.id === mayaId);
  assert.equal(savedMaya.personalizationCardDismissed, true);
  assert.equal(savedMaya.readingLevel, 'independent');
  assert.ok(!renderDashboardView().includes('id="dash-personalize-card"'), 'Card remains hidden for Maya after reload');

  // Sibling Leo still sees the card with pre_reader auto-derived
  store.switchHero(sibling.id);
  const leoHtml = renderDashboardView();
  assert.ok(leoHtml.includes('id="dash-personalize-card"'), 'Card still visible for undismissed sibling Leo');
  assert.ok(leoHtml.includes('Pre-Reader (Audio &amp; pictures)'), 'Sibling Leo shows auto-derived Pre-Reader');
});

console.log(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
process.exit(0);
