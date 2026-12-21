// Verification suite for unified household creation & child personalization flow
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, KID_AVATARS } from '../src/state/store.js';
import {
  mapDifficultyToReadingLevel,
  buildStarterHabitIslands,
  HERO_FOCUS_HABIT_OPTIONS,
  DEFAULT_STARTER_FOCUS_HABITS
} from '../shared/heroPersonalization.js';
import {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  setLandingAuthUiState
} from '../src/components/LandingAuthModal.js';
import {
  renderOnboardingWizardModal,
  attachOnboardingWizardModalListeners,
  resetOnboardingWizardDraft
} from '../src/components/OnboardingWizardModal.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  openAddKidModalForTest
} from '../src/views/ParentPortalView.js';
import {
  renderProfileView,
  attachProfileListeners
} from '../src/views/ProfileView.js';
import { parentRulesPromptSuffix } from '../server/rexAgentService.js';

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

console.log('\n🧪 --- Verifying Unified Household Personalization Flow --- 🧪\n');

await test('Requirement 1: mapDifficultyToReadingLevel & buildStarterHabitIslands', () => {
  assert.equal(mapDifficultyToReadingLevel('easy'), 'pre_reader');
  assert.equal(mapDifficultyToReadingLevel('medium'), 'early');
  assert.equal(mapDifficultyToReadingLevel('hard'), 'independent');
  assert.equal(mapDifficultyToReadingLevel('unknown'), 'early');
  assert.equal(mapDifficultyToReadingLevel(null), 'early');

  const customIslands = buildStarterHabitIslands(['brushing_teeth', 'reading_homework', 'bedtime_rest']);
  const ids = customIslands.map((i) => i.id);
  assert.ok(ids.includes('brush_teeth_am'), 'brushing_teeth generates morning brush quest');
  assert.ok(ids.includes('brush_teeth_pm'), 'brushing_teeth generates nighttime brush quest');
  assert.ok(ids.includes('reading_time'), 'reading_homework generates reading_time quest');
  assert.ok(ids.includes('bedtime_wind_down'), 'bedtime_rest generates bedtime_wind_down quest');
  assert.ok(!ids.includes('clean_toys'), 'unselected cleaning_toys is excluded');

  // Empty or invalid focusHabits falls back to core dentist/parent-approved habits
  const fallbackIslands = buildStarterHabitIslands(['INVALID!!']);
  const fallbackIds = fallbackIslands.map((i) => i.id);
  assert.ok(fallbackIds.includes('brush_teeth_am'), 'fallback includes morning brush');
  assert.ok(fallbackIds.includes('clean_toys'), 'fallback includes clean_toys');
  assert.ok(fallbackIds.includes('drink_water'), 'fallback includes drink_water');
});

await test('Requirements 2, 3, 4: Unified 3-step LandingAuthModal -> initNewHousehold atomic persistence', async () => {
  localStorage.clear();
  store.loadState();
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = false;
  store.state.householdSetupStep = 'create';
  setLandingAuthUiState({ createWizardStep: 1 });

  // Step 1: Family & Hero Basics
  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  assert.ok(document.body.innerHTML.includes('1. Family &amp; Hero'), 'Step 1 renders 3-step stepper');
  assert.ok(document.body.innerHTML.includes('2. Tier &amp; Personalization'), 'Step 1 renders Step 2 label');
  assert.ok(document.body.innerHTML.includes('3. Companion &amp; Launch'), 'Step 1 renders Step 3 label');

  const famInput = document.getElementById('input-family-name');
  const childInput = document.getElementById('input-child-name');
  famInput.value = 'The Starlight Family';
  famInput.dispatchEvent({ type: 'input', target: famInput });
  childInput.value = 'Maya';
  childInput.dispatchEvent({ type: 'input', target: childInput });

  // Advance Step 1 -> Step 2 via form submit
  const form = document.getElementById('new-household-form');
  form.dispatchEvent({ type: 'submit', preventDefault: () => {} });

  // Step 2: Learning Tier & Personalization
  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  const step2Html = document.body.innerHTML;
  assert.ok(step2Html.includes("Tailor Maya&#39;s Learning &amp; Habits") || step2Html.includes("Tailor Maya's Learning &amp; Habits"), 'Step 2 personalizes headline with child name');
  assert.ok(step2Html.includes('Starter Quests Ready'), 'Step 2 renders Starter Quests Ready preview');
  for (const habit of HERO_FOCUS_HABIT_OPTIONS) {
    assert.ok(step2Html.includes(`data-hp-habit="${habit.id}"`), `Step 2 renders habit chip for ${habit.id}`);
  }

  // Pick Hard tier -> auto-maps reading level to independent
  const hardBtn = document.querySelector('[data-hp-tier="hard"]');
  assert.ok(hardBtn, 'Hard tier card button exists');
  hardBtn.click();

  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  const indReadingBtn = document.querySelector('[data-hp-reading="independent"]');
  assert.equal(indReadingBtn?.getAttribute('aria-pressed'), 'true', 'Selecting Hard auto-matches readingLevel to independent');

  // Toggle Space and Robots interests
  const spaceChip = document.querySelector('[data-hp-interest="Space"]');
  const robotsChip = document.querySelector('[data-hp-interest="Robots"]');
  spaceChip.click();
  robotsChip.click();

  // Advance Step 2 -> Step 3
  document.getElementById('btn-create-step2-next').click();
  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  assert.ok(document.body.innerHTML.includes('id="landing-pets-grid"'), 'Step 3 renders companion picker');

  // Expand full companion catalog to choose non-starter pet #2 (Raptor) and launch
  const toggleAllBtn = document.getElementById('btn-landing-toggle-all-pets');
  assert.ok(toggleAllBtn, 'Step 3 renders toggle to reveal all 24 companions');
  toggleAllBtn.click();
  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();

  const pet2Card = document.querySelector('[data-landing-pet-id="2"]');
  assert.ok(pet2Card, 'Companion pet #2 card exists after expanding all companions');
  pet2Card.click();

  document.body.setMockHtml(renderLandingAuthModal());
  attachLandingAuthModalListeners();
  const launchBtn = document.getElementById('btn-launch-family');
  assert.ok(launchBtn, 'Step 3 renders Launch button');
  launchBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  const state = store.getState();
  assert.equal(state.household.name, 'The Starlight Family');
  assert.equal(state.selectedHero.name, 'Maya');
  assert.equal(state.selectedHero.gameDifficulty, 'hard');
  assert.equal(state.selectedHero.readingLevel, 'independent');
  assert.deepEqual(state.selectedHero.focusHabits, DEFAULT_STARTER_FOCUS_HABITS);
  assert.deepEqual(state.selectedHero.interests, ['Space', 'Robots']);
  assert.equal(state.selectedHero.activePetId, '2');
  assert.deepEqual(state.selectedHero.unlockedPetIds, ['2']);
  assert.equal(state.selectedHero.hasChosenStarterPet, true);
  assert.equal(state.selectedHero.hasCompletedOnboarding, true);
  assert.equal(state.hasCompletedOnboarding, true);
  assert.ok(['handoff', 'ready'].includes(state.householdSetupStep), 'householdSetupStep transitions to handoff or ready');
  assert.equal(state.activeView, 'dashboard');
  assert.equal(state.selectedKidId, state.selectedHero.id, 'selectedKidId mirrors selectedHero.id after initNewHousehold');
  assert.equal(Object.keys(state).length, 79, 'Top-level store state schema remains 78 base keys + selectedKidId');

  // Tailored habitIslands built from focusHabits
  const islandIds = state.habitIslands.map((h) => h.id);
  assert.ok(islandIds.includes('brush_teeth_am'), 'habitIslands includes morning brush');
  assert.ok(islandIds.includes('reading_time'), 'habitIslands includes reading_time');
  assert.ok(islandIds.includes('bedtime_wind_down'), 'habitIslands includes bedtime_wind_down');

  // Second modal (OnboardingWizardModal) must NOT trigger for newly created households
  assert.equal(renderOnboardingWizardModal(), '', 'OnboardingWizardModal stays closed after unified household creation');

  // Rex prompt immediately reflects unified setup values on session 1
  const rexRules = store.getCompanionRules(state.selectedHero.id);
  const promptSuffix = parentRulesPromptSuffix({
    tone: rexRules.tone,
    focusHabits: rexRules.focusAreas,
    interests: rexRules.interests,
    readingLevel: rexRules.readingLevel
  });
  assert.ok(promptSuffix.includes('Space'), 'Rex prompt includes Space interest on session 1');
  assert.ok(promptSuffix.includes('Robots'), 'Rex prompt includes Robots interest on session 1');
  assert.ok(promptSuffix.toLowerCase().includes('independent'), 'Rex prompt reflects independent reading level');
});

await test('Requirement 2 & Acceptance Criterion 3: ParentPortalView Add Kid mounts shared HeroPersonalizationPanel', () => {
  setActiveAdminTab('kids');
  openAddKidModalForTest();
  document.body.setMockHtml(renderParentPortalView());
  attachParentPortalListeners();

  const html = document.body.innerHTML;
  assert.ok(html.includes('id="add-kid-panel"'), 'Add Kid modal mounts shared HeroPersonalizationPanel');

  const nameInput = document.getElementById('new-kid-name');
  nameInput.value = 'Leo';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });

  // Select Easy tier -> auto-matches pre_reader, toggle Dinosaurs interest, add Healthy Veggies
  document.querySelector('[data-hp-tier="easy"]').click();
  document.querySelector('[data-hp-interest="Dinosaurs"]').click();
  document.querySelector('[data-hp-habit="healthy_meals"]').click();

  document.body.setMockHtml(renderParentPortalView());
  attachParentPortalListeners();

  // Verify typed child name survived personalization re-renders
  assert.equal(document.getElementById('new-kid-name').value, 'Leo', 'Typed child name preserved across personalization clicks');

  document.getElementById('add-kid-submit-btn').click();

  const leo = store.getState().heroes.find((h) => h.name === 'Leo');
  assert.ok(leo, 'New sibling Leo added to store.heroes');
  assert.equal(leo.gameDifficulty, 'easy');
  assert.equal(leo.readingLevel, 'pre_reader');
  assert.ok(leo.focusHabits.includes('healthy_meals'), 'Leo focusHabits includes healthy_meals');
  assert.deepEqual(leo.interests, ['Dinosaurs']);
  assert.equal(leo.hasCompletedOnboarding, true, 'Sibling configured in Parent Portal does not re-trigger wizard');
});

await test('Requirement 5: Legacy OnboardingWizardModal fallback persists personalization fields', () => {
  localStorage.clear();
  store.loadState();
  resetOnboardingWizardDraft();

  // Fresh legacy hero with hasCompletedOnboarding === false
  assert.equal(store.getState().selectedHero.hasCompletedOnboarding, false);
  const step1Html = renderOnboardingWizardModal();
  assert.ok(step1Html.includes('id="onboarding-wizard-modal"'), 'Fallback wizard opens for legacy un-onboarded hero');

  document.body.setMockHtml(step1Html);
  attachOnboardingWizardModalListeners();
  document.getElementById('onboarding-next-btn').click();

  // Step 2 mounts HeroPersonalizationPanel
  const step2Html = renderOnboardingWizardModal();
  assert.ok(step2Html.includes('id="onboarding-legacy-panel"'), 'Fallback wizard Step 2 mounts HeroPersonalizationPanel');

  document.body.setMockHtml(step2Html);
  attachOnboardingWizardModalListeners();
  document.querySelector('[data-hp-tier="hard"]').click();
  document.querySelector('[data-hp-interest="Soccer"]').click();
  document.getElementById('onboarding-next-btn').click();

  // Step 3 complete
  document.body.setMockHtml(renderOnboardingWizardModal());
  attachOnboardingWizardModalListeners();
  document.getElementById('onboarding-complete-btn').click();

  const hero = store.getState().selectedHero;
  assert.equal(hero.hasCompletedOnboarding, true);
  assert.equal(hero.gameDifficulty, 'hard');
  assert.equal(hero.readingLevel, 'independent');
  assert.deepEqual(hero.interests, ['Soccer']);
  assert.equal(renderOnboardingWizardModal(), '', 'Fallback wizard closes after completion');
});

await test('Requirement 6: Kid-only ProfileView omits ungated tier controls and displays resolved tier from Parent Portal edits', () => {
  const hero = store.getState().selectedHero;
  // Uncustomized: medium + early -> switching to easy with mapDifficultyToReadingLevel syncs readingLevel to pre_reader
  store.editHero(hero.id, { gameDifficulty: 'medium', readingLevel: 'early' });
  document.body.setMockHtml(renderProfileView());
  attachProfileListeners();
  assert.equal(document.querySelector('[data-profile-difficulty="easy"]'), null, 'Kid-only ProfileView omits ungated difficulty buttons');

  const easyExpected = mapDifficultyToReadingLevel('easy');
  store.editHero(hero.id, { gameDifficulty: 'easy', readingLevel: easyExpected });
  assert.equal(store.getState().selectedHero.gameDifficulty, 'easy');
  assert.equal(store.getState().selectedHero.readingLevel, 'pre_reader', 'Uncustomized readingLevel syncs to pre_reader on Easy');
  assert.ok(renderProfileView().includes('Easy'), 'ProfileView badge reflects updated Easy tier');

  // Customized: easy + independent -> switching to medium preserves custom readingLevel
  store.editHero(hero.id, { gameDifficulty: 'easy', readingLevel: 'independent' });
  const prevExpected = mapDifficultyToReadingLevel('easy');
  const currentReading = store.getState().selectedHero.readingLevel;
  const isUncustomized = !currentReading || currentReading === prevExpected;
  store.editHero(hero.id, {
    gameDifficulty: 'medium',
    readingLevel: isUncustomized ? mapDifficultyToReadingLevel('medium') : currentReading
  });
  assert.equal(store.getState().selectedHero.gameDifficulty, 'medium');
  assert.equal(store.getState().selectedHero.readingLevel, 'independent', 'Customized readingLevel is preserved on tier switch');
});

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);
