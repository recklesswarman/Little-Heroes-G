import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, KID_AVATARS } from '../src/state/store.js';
import {
  PETS_DATABASE,
  PET_ARCHETYPES,
  STARTER_COMPANION_IDS,
  getVisibleStarterPets
} from '../src/data/petsData.js';
import {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  resetCreateHouseholdDraft,
  setLandingAuthUiState
} from '../src/components/LandingAuthModal.js';
import {
  renderOnboardingWizardModal,
  attachOnboardingWizardModalListeners,
  getOnboardingWizardSteps,
  resetOnboardingWizardDraft,
  setOnboardingWizardStepForTest
} from '../src/components/OnboardingWizardModal.js';

console.log('\n🧪 === Sibling Deferral & Curated Starter Pets Verification === 🧪\n');

// 1. Curated starter pets catalog check
assert.strictEqual(STARTER_COMPANION_IDS.length, 6, 'STARTER_COMPANION_IDS must contain 6 starter companion IDs');
assert.strictEqual(new Set(STARTER_COMPANION_IDS).size, 6, 'STARTER_COMPANION_IDS must be unique');
const starterPets = getVisibleStarterPets({ expanded: false });
assert.strictEqual(starterPets.length, 6, 'getVisibleStarterPets defaults to 6 curated companions');
const coveredArchetypes = new Set(starterPets.map((p) => p.archetype));
for (const archKey of Object.keys(PET_ARCHETYPES)) {
  assert.ok(coveredArchetypes.has(archKey), `Starter set must cover archetype "${archKey}"`);
}
const allPets = getVisibleStarterPets({ expanded: true });
assert.strictEqual(allPets.length, PETS_DATABASE.length, 'Expanded starter list includes all 24 pets');
assert.deepStrictEqual(
  allPets.slice(0, 6).map((p) => String(p.id)),
  [...STARTER_COMPANION_IDS],
  'Expanded list keeps curated starters first so cards do not jump'
);
const collapsedWithNonStarter = getVisibleStarterPets({ expanded: false, selectedPetId: '2' });
assert.ok(
  collapsedWithNonStarter.some((p) => String(p.id) === '2'),
  'Selected non-starter pet stays visible even when collapsed'
);
console.log('  ✅ PASS: Curated 6 starter companions cover all 5 PET_ARCHETYPES and preserve non-starter selection on collapse');

// 2. Multi-child initNewHousehold applies wizard personalization ONLY to Child 1
localStorage.clear();
store.loadState();
await store.initNewHousehold({
  familyName: 'The Rivera Family',
  children: [
    { name: 'Maya', avatar: KID_AVATARS[0].url },
    { name: 'Leo', avatar: KID_AVATARS[2].url }
  ],
  gameDifficulty: 'hard',
  readingLevel: 'independent',
  focusHabits: ['reading_homework', 'cleaning_toys'],
  interests: ['Space', 'Dinosaurs'],
  petId: '9',
  hasCompletedOnboarding: true
});

const state = store.getState();
assert.strictEqual(state.heroes.length, 2, 'Two heroes created for Maya and Leo');

const maya = state.heroes[0];
const leo = state.heroes[1];

assert.strictEqual(maya.name, 'Maya');
assert.strictEqual(maya.hasCompletedOnboarding, true, 'Child 1 (Maya) hasCompletedOnboarding=true');
assert.strictEqual(maya.onboardingProfileConfigured, true, 'Child 1 (Maya) onboardingProfileConfigured=true');
assert.strictEqual(maya.onboardingTierConfigured, true, 'Child 1 (Maya) onboardingTierConfigured=true');
assert.strictEqual(maya.gameDifficulty, 'hard', 'Child 1 (Maya) receives chosen difficulty');
assert.strictEqual(maya.readingLevel, 'independent', 'Child 1 (Maya) receives chosen reading level');
assert.deepStrictEqual(maya.focusHabits, ['reading_homework', 'cleaning_toys'], 'Child 1 (Maya) receives chosen focus habits');
assert.deepStrictEqual(maya.interests, ['Space', 'Dinosaurs'], 'Child 1 (Maya) receives chosen interests');
assert.strictEqual(maya.activePetId, '9', 'Child 1 (Maya) receives chosen companion Sparky ("9")');
assert.deepStrictEqual(maya.unlockedPetIds, ['9'], 'Child 1 (Maya) unlocks chosen companion');

assert.strictEqual(leo.name, 'Leo');
assert.strictEqual(leo.avatar, KID_AVATARS[2].url, 'Sibling (Leo) preserves avatar chosen in Step 1');
assert.strictEqual(leo.hasCompletedOnboarding, false, 'Sibling (Leo) hasCompletedOnboarding=false');
assert.strictEqual(leo.onboardingProfileConfigured, true, 'Sibling (Leo) onboardingProfileConfigured=true');
assert.strictEqual(leo.onboardingTierConfigured, false, 'Sibling (Leo) onboardingTierConfigured=false');
assert.strictEqual(leo.gameDifficulty, 'medium', 'Sibling (Leo) receives neutral default difficulty');
assert.strictEqual(leo.readingLevel, 'early', 'Sibling (Leo) receives neutral default reading level');
assert.deepStrictEqual(leo.focusHabits, [], 'Sibling (Leo) does not clone Child 1 focus habits');
assert.deepStrictEqual(leo.interests, [], 'Sibling (Leo) does not clone Child 1 interests');
assert.strictEqual(leo.activePetId, null, 'Sibling (Leo) has no active pet until onboarding');
assert.deepStrictEqual(leo.unlockedPetIds, [], 'Sibling (Leo) has empty unlockedPetIds until onboarding');
assert.strictEqual(leo.hasChosenStarterPet, false, 'Sibling (Leo) hasChosenStarterPet=false');
console.log('  ✅ PASS: initNewHousehold applies wizard personalization only to Maya and defers Leo with neutral defaults');

// 3. Switching to Leo opens #onboarding-wizard-modal at `tier` step (skipping `profile`)
store.state.activeView = 'dashboard';
store.switchHero(leo.id);
resetOnboardingWizardDraft();
assert.deepStrictEqual(
  getOnboardingWizardSteps(store.getState().selectedHero),
  ['tier', 'companion'],
  'Sibling wizard steps skip profile and start at tier'
);
const leoTierHtml = renderOnboardingWizardModal();
assert.ok(leoTierHtml.includes('id="onboarding-wizard-modal"'), 'Onboarding wizard modal opens for Leo');
assert.ok(leoTierHtml.includes('data-onboarding-step="tier"'), 'Leo onboarding starts at the tier step');
assert.ok(!leoTierHtml.includes('>Hero Name<'), 'Profile step is skipped for Leo');
console.log('  ✅ PASS: Switching to Leo opens #onboarding-wizard-modal at tier step');

// 4. OnboardingWizardModal companion step: 6 starters by default, expand to 24, preserve non-starter on collapse, reset on hero switch
setOnboardingWizardStepForTest('companion');
const leoCompanionDefaultHtml = renderOnboardingWizardModal();
const defaultOnboardingPetMatches = leoCompanionDefaultHtml.match(/data-onboarding-pet-id="/g) || [];
assert.strictEqual(defaultOnboardingPetMatches.length, 6, 'OnboardingWizardModal renders 6 curated companions by default');
assert.ok(
  leoCompanionDefaultHtml.includes('See all 24 companions'),
  'OnboardingWizardModal renders expand toggle button'
);

document.body.setMockHtml(leoCompanionDefaultHtml);
attachOnboardingWizardModalListeners();
document.getElementById('onboarding-toggle-all-pets-btn').click();
const leoCompanionExpandedHtml = renderOnboardingWizardModal();
const expandedOnboardingPetMatches = leoCompanionExpandedHtml.match(/data-onboarding-pet-id="/g) || [];
assert.strictEqual(expandedOnboardingPetMatches.length, 24, 'Clicking toggle expands OnboardingWizardModal to all 24 companions');
assert.ok(
  leoCompanionExpandedHtml.includes('Show top 6 starters'),
  'Expanded OnboardingWizardModal toggle shows "Show top 6 starters"'
);

// Select non-starter pet "2" (Raptor) and collapse
document.body.setMockHtml(leoCompanionExpandedHtml);
attachOnboardingWizardModalListeners();
const raptorCard = document.querySelectorAll('.onboarding-pet-card').find((el) => el.getAttribute('data-onboarding-pet-id') === '2');
assert.ok(raptorCard, 'Non-starter pet card "2" is present when expanded');
raptorCard.click();
document.body.setMockHtml(renderOnboardingWizardModal());
attachOnboardingWizardModalListeners();
document.getElementById('onboarding-toggle-all-pets-btn').click();
const leoCollapsedWithRaptorHtml = renderOnboardingWizardModal();
assert.ok(
  leoCollapsedWithRaptorHtml.includes('data-onboarding-pet-id="2"'),
  'Selected non-starter pet "2" stays visible when OnboardingWizardModal collapses'
);
assert.ok(
  leoCollapsedWithRaptorHtml.includes('Adopt Raptor & Start!'),
  'Selected non-starter pet "2" stays selected in CTA after collapsing'
);

// Switching to a different hero resets expanded state
const anotherSibling = store.addHero({
  name: 'Sam',
  avatar: KID_AVATARS[3].url,
  hasCompletedOnboarding: false,
  switchToHero: true
});
assert.ok(anotherSibling, 'Third hero created for hero-switch reset check');
// First expand for Leo? We just switched to Sam, so syncDraftWithHero resets showAllPets=false
const samHtml = renderOnboardingWizardModal();
const samPetMatches = samHtml.match(/data-onboarding-pet-id="/g) || [];
assert.strictEqual(samPetMatches.length, 6, 'Switching to another hero resets companion list to 6 curated starters');
console.log('  ✅ PASS: OnboardingWizardModal curates 6 starters, expands to 24, preserves non-starter on collapse, and resets on hero switch');

// 5. LandingAuthModal: sibling notice on Steps 2 & 3 for 2+ children, hidden for 1 child, curated 6 starters + toggle + reset
resetCreateHouseholdDraft();
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'create';

// Single-child family: no sibling notice on Step 2 or Step 3
setLandingAuthUiState({ createWizardStep: 2 });
const singleStep2Html = renderLandingAuthModal();
assert.ok(
  !singleStep2Html.includes('id="landing-sibling-deferral-notice"'),
  'Single-child family sees no sibling notice on Step 2'
);
setLandingAuthUiState({ createWizardStep: 3 });
const singleStep3Html = renderLandingAuthModal();
assert.ok(
  !singleStep3Html.includes('id="landing-sibling-deferral-notice"'),
  'Single-child family sees no sibling notice on Step 3'
);
const singleStep3Pets = singleStep3Html.match(/data-landing-pet-id="/g) || [];
assert.strictEqual(singleStep3Pets.length, 6, 'LandingAuthModal Step 3 renders 6 curated starters by default');
assert.ok(singleStep3Html.includes('See all 24 companions'), 'LandingAuthModal Step 3 renders expand toggle');

// Multi-child family (Maya & Leo): add sibling on Step 1
resetCreateHouseholdDraft();
setLandingAuthUiState({ createWizardStep: 1 });
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('btn-add-setup-child').click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const childInputs = document.querySelectorAll('.landing-child-name-input');
childInputs[0].value = 'Maya';
childInputs[0].dispatchEvent({ type: 'input', target: childInputs[0] });
childInputs[1].value = 'Leo';
childInputs[1].dispatchEvent({ type: 'input', target: childInputs[1] });

setLandingAuthUiState({ createWizardStep: 2 });
const multiStep2Html = renderLandingAuthModal();
assert.ok(
  multiStep2Html.includes('id="landing-sibling-deferral-notice"'),
  'Multi-child family sees sibling deferral notice on Step 2'
);
assert.ok(
  multiStep2Html.includes('Setting up') && multiStep2Html.includes('Maya') && multiStep2Html.includes('Leo'),
  'Step 2 sibling notice names Maya and Leo'
);

setLandingAuthUiState({ createWizardStep: 3 });
const multiStep3Html = renderLandingAuthModal();
assert.ok(
  multiStep3Html.includes('id="landing-sibling-deferral-notice"'),
  'Multi-child family sees sibling deferral notice on Step 3'
);
assert.strictEqual(
  (multiStep3Html.match(/data-landing-pet-id="/g) || []).length,
  6,
  'Multi-child Step 3 renders 6 curated starters by default'
);

// Expand to 24, pick non-starter "2", collapse, verify stays visible and selected
document.body.setMockHtml(multiStep3Html);
attachLandingAuthModalListeners();
document.getElementById('btn-landing-toggle-all-pets').click();
const multiStep3ExpandedHtml = renderLandingAuthModal();
assert.strictEqual(
  (multiStep3ExpandedHtml.match(/data-landing-pet-id="/g) || []).length,
  24,
  'Clicking toggle expands LandingAuthModal Step 3 to all 24 companions'
);
assert.ok(multiStep3ExpandedHtml.includes('Show top 6 starters'), 'Expanded Step 3 toggle shows "Show top 6 starters"');

document.body.setMockHtml(multiStep3ExpandedHtml);
attachLandingAuthModalListeners();
const landingRaptorCard = document.querySelectorAll('.landing-pet-card').find((el) => el.getAttribute('data-landing-pet-id') === '2');
assert.ok(landingRaptorCard, 'Non-starter pet "2" rendered in expanded Step 3');
landingRaptorCard.click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('btn-landing-toggle-all-pets').click();
const multiStep3CollapsedWithRaptorHtml = renderLandingAuthModal();
assert.ok(
  multiStep3CollapsedWithRaptorHtml.includes('data-landing-pet-id="2"'),
  'Selected non-starter pet "2" stays visible in Step 3 after collapsing'
);
assert.ok(
  multiStep3CollapsedWithRaptorHtml.includes('Launch with Raptor!'),
  'Selected non-starter pet "2" stays selected in Launch CTA after collapsing'
);

// Resetting wizard draft resets expanded state
setLandingAuthUiState({ createShowAllPets: true });
resetCreateHouseholdDraft();
setLandingAuthUiState({ createWizardStep: 3 });
const resetStep3Html = renderLandingAuthModal();
assert.strictEqual(
  (resetStep3Html.match(/data-landing-pet-id="/g) || []).length,
  6,
  'Restarting wizard resets expanded companion state back to 6 starters'
);
console.log('  ✅ PASS: LandingAuthModal sibling notice, curated 6 starters, expand/collapse, and reset verified');

// 6. Family Handoff quick-add: keeps primary child active, defers sibling tier & companion onboarding, and preserves addHero defaults
localStorage.clear();
store.loadState();
await store.initNewHousehold({
  familyName: 'The Rivera Family',
  children: [{ name: 'Maya', avatar: KID_AVATARS[0].url }],
  gameDifficulty: 'hard',
  readingLevel: 'independent',
  focusHabits: ['reading_homework', 'cleaning_toys'],
  interests: ['Space', 'Dinosaurs'],
  petId: '9',
  hasCompletedOnboarding: true
});

assert.strictEqual(store.getState().householdSetupStep, 'handoff', 'initNewHousehold lands on Family Handoff step');
const primaryMayaId = store.getState().selectedHero.id;
assert.strictEqual(store.getState().selectedHero.name, 'Maya', 'Primary child Maya is selected on Family Handoff');
assert.strictEqual(store.getState().selectedKidId, primaryMayaId, 'selectedKidId matches primary child Maya');

// Open quick-add form on Family Handoff and submit a sibling ("Leo")
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('handoff-add-child-chip-btn').click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const quickAddInput = document.getElementById('handoff-quick-add-name');
assert.ok(quickAddInput, 'Family Handoff quick-add input renders after clicking + Add');
quickAddInput.value = 'Leo';
const quickAddFormEl = document.getElementById('handoff-quick-add-form');
assert.ok(quickAddFormEl, 'Family Handoff quick-add form is present');
quickAddFormEl.dispatchEvent({ type: 'submit', preventDefault() {} });

const afterQuickAddState = store.getState();
assert.strictEqual(afterQuickAddState.heroes.length, 2, 'Quick-add creates a second hero on Family Handoff');
assert.strictEqual(afterQuickAddState.selectedHero.id, primaryMayaId, 'Quick-add keeps state.selectedHero on primary child Maya');
assert.strictEqual(afterQuickAddState.selectedKidId, primaryMayaId, 'Quick-add keeps state.selectedKidId on primary child Maya');

const handoffLeo = afterQuickAddState.heroes.find((h) => h.name === 'Leo');
assert.ok(handoffLeo, 'Handoff-added sibling Leo exists in state.heroes');
assert.strictEqual(handoffLeo.hasCompletedOnboarding, false, 'Handoff-added sibling has hasCompletedOnboarding=false');
assert.strictEqual(handoffLeo.onboardingProfileConfigured, true, 'Handoff-added sibling has onboardingProfileConfigured=true');
assert.strictEqual(handoffLeo.onboardingTierConfigured, false, 'Handoff-added sibling has onboardingTierConfigured=false');
assert.strictEqual(handoffLeo.gameDifficulty, 'medium', 'Handoff-added sibling does not copy primary child hard difficulty');
assert.strictEqual(handoffLeo.readingLevel, 'early', 'Handoff-added sibling uses neutral default reading level');
assert.deepStrictEqual(handoffLeo.focusHabits, [], 'Handoff-added sibling does not copy primary child focus habits');
assert.deepStrictEqual(handoffLeo.interests, [], 'Handoff-added sibling does not copy primary child interests');
assert.strictEqual(handoffLeo.activePetId, null, 'Handoff-added sibling has no active pet yet');
assert.deepStrictEqual(handoffLeo.unlockedPetIds, [], 'Handoff-added sibling has no unlocked pets yet');

// Clicking #handoff-to-child-btn lands on primary child dashboard with no blocking modal
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('handoff-to-child-btn').click();
const afterHandoffState = store.getState();
assert.strictEqual(afterHandoffState.householdSetupStep, 'ready', 'Handoff completes household setup');
assert.strictEqual(afterHandoffState.activeView, 'dashboard', 'Handoff opens dashboard');
assert.strictEqual(afterHandoffState.selectedHero.id, primaryMayaId, 'Dashboard launches for primary child Maya');
resetOnboardingWizardDraft();
assert.strictEqual(
  renderOnboardingWizardModal(),
  '',
  'Primary child dashboard has no blocking #onboarding-wizard-modal after handoff'
);

// Switching to handoff-added sibling opens #onboarding-wizard-modal at tier step with ['tier', 'companion']
store.switchHero(handoffLeo.id);
resetOnboardingWizardDraft();
assert.deepStrictEqual(
  getOnboardingWizardSteps(store.getState().selectedHero),
  ['tier', 'companion'],
  'Switching to handoff-added sibling yields ["tier", "companion"] wizard steps'
);
const handoffLeoTierHtml = renderOnboardingWizardModal();
assert.ok(handoffLeoTierHtml.includes('id="onboarding-wizard-modal"'), 'Wizard modal renders for handoff-added sibling');
assert.ok(handoffLeoTierHtml.includes('data-onboarding-step="tier"'), 'Handoff-added sibling starts at tier step');

// Completing the wizard saves difficulty, reading level, focus habits, interests, companion, and onboardingTierConfigured=true
store.completeOnboarding({
  name: 'Leo',
  avatar: handoffLeo.avatar,
  gameDifficulty: 'easy',
  readingLevel: 'pre_reader',
  focusHabits: ['brushing_teeth'],
  interests: ['Animals'],
  petId: '5'
});
const completedLeoSelected = store.getState().selectedHero;
const completedLeoRecord = store.getState().heroes.find((h) => h.id === handoffLeo.id);
assert.strictEqual(completedLeoSelected.gameDifficulty, 'easy', 'Wizard saves sibling difficulty');
assert.strictEqual(completedLeoSelected.readingLevel, 'pre_reader', 'Wizard saves sibling reading level');
assert.deepStrictEqual(completedLeoSelected.focusHabits, ['brushing_teeth'], 'Wizard saves sibling focus habits');
assert.deepStrictEqual(completedLeoSelected.interests, ['Animals'], 'Wizard saves sibling interests');
assert.strictEqual(completedLeoSelected.activePetId, '5', 'Wizard saves sibling companion');
assert.strictEqual(completedLeoSelected.hasCompletedOnboarding, true, 'Wizard marks sibling hasCompletedOnboarding=true');
assert.strictEqual(completedLeoSelected.onboardingTierConfigured, true, 'Wizard marks selectedHero onboardingTierConfigured=true');
assert.strictEqual(completedLeoRecord.onboardingTierConfigured, true, 'Wizard marks heroes[] record onboardingTierConfigured=true');

// Parent Portal style addHero call (omitting onboardingTierConfigured, switchToHero: false) preserves defaults
const portalChild = store.addHero({
  name: 'Nora',
  role: 'Dragon Explorer',
  avatar: KID_AVATARS[1].url,
  gameDifficulty: 'hard',
  readingLevel: 'independent',
  focusHabits: ['reading_homework'],
  interests: ['Art'],
  hasCompletedOnboarding: true,
  switchToHero: false
});
assert.strictEqual(portalChild.onboardingTierConfigured, true, 'store.addHero defaults onboardingTierConfigured to true');
assert.strictEqual(store.getState().selectedHero.id, handoffLeo.id, 'Parent Portal addHero with switchToHero:false keeps active hero');

// Default addHero call (omitting both switchToHero and onboardingTierConfigured) preserves defaults
const defaultChild = store.addHero({ name: 'Eli' });
assert.strictEqual(defaultChild.onboardingTierConfigured, true, 'Default store.addHero sets onboardingTierConfigured=true');
assert.strictEqual(store.getState().selectedHero.id, defaultChild.id, 'Default store.addHero still switches to new hero');
console.log('  ✅ PASS: Family Handoff quick-add defers sibling onboarding, keeps primary child active, and preserves store.addHero defaults');

console.log('\n🎉 All sibling deferral and curated starter pet checks passed!\n');
process.exit(0);
