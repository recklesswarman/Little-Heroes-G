import assert from 'assert';

class LocalStorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

global.localStorage = new LocalStorageMock();
global.window = {
  location: { hostname: 'localhost', pathname: '/', hash: '' },
  addEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: () => ({ matches: false }),
  scrollTo: () => {},
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
global.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  visibilityState: 'visible',
  documentElement: { classList: { toggle: () => {} } }
};

const { store, STORAGE_KEY, KID_AVATARS } = await import('../src/state/store.js');
const {
  renderOnboardingWizardModal,
  resetOnboardingWizardDraft,
  getOnboardingWizardSteps,
  isOnboardingWizardAllowedView
} = await import('../src/components/OnboardingWizardModal.js');
const { renderDashboardView } = await import('../src/views/DashboardView.js');
const { renderProfileView } = await import('../src/views/ProfileView.js');

console.log('\n🧪 --- Verifying Onboarding Wizard & Inline Profile Editing --- 🧪\n');

// 1. Fresh localStorage session defaults
localStorage.clear();
store.loadState();
let state = store.getState();
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'Fresh selectedHero must start with hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'Fresh selectedHero must start with empty unlockedPetIds');
assert.strictEqual(state.selectedHero.activePetId, null, 'Fresh selectedHero must start with activePetId=null');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, false, 'Fresh selectedHero must start with hasCompletedOnboarding=false');
assert.strictEqual(state.hasCompletedOnboarding, false, 'State mirror hasCompletedOnboarding must be false');
assert.strictEqual(state.heroes[0].hasChosenStarterPet, false, 'Fresh heroes[0] must start with hasChosenStarterPet=false');
assert.deepStrictEqual(state.heroes[0].unlockedPetIds, [], 'Fresh heroes[0] must start with empty unlockedPetIds');
assert.strictEqual(state.heroes[0].activePetId, null, 'Fresh heroes[0] must start with activePetId=null');
assert.strictEqual(state.heroes[0].hasCompletedOnboarding, false, 'Fresh heroes[0] must start with hasCompletedOnboarding=false');
assert.strictEqual(Object.keys(state).length, 78, 'Store state must preserve exact 78 schema keys');
console.log('  ✅ PASS: Requirement 1 — Fresh defaultState hero defaults & 78-key schema preserved');

// 2. OnboardingWizardModal renders on fresh load
resetOnboardingWizardDraft();
const wizardHtml = renderOnboardingWizardModal();
assert.ok(wizardHtml.includes('id="onboarding-wizard-modal"'), 'Wizard modal should render when hasCompletedOnboarding is false');
assert.ok(wizardHtml.includes('Hero Name'), 'Wizard progress bar should display Hero Name');
assert.ok(wizardHtml.includes('Learning Tier'), 'Wizard progress bar should display Learning Tier');
assert.ok(wizardHtml.includes('First Companion'), 'Wizard progress bar should display First Companion');
assert.ok(wizardHtml.includes('Skip for now'), 'Wizard Step 1 should include Skip for now');
console.log('  ✅ PASS: Requirements 2 & 3 — OnboardingWizardModal opens automatically on fresh state');

// 3. Completing onboarding with Easy (Toddler 3-4) + starter pet
store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '2' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Maya', 'Hero name updated to Maya');
assert.strictEqual(state.heroes[0].name, 'Maya', 'heroes[0] name synced to Maya');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'Hero gameDifficulty updated to easy');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'hasChosenStarterPet set to true');
assert.strictEqual(state.selectedHero.activePetId, '2', 'activePetId set to 2');
assert.ok(state.selectedHero.unlockedPetIds.includes('2'), 'unlockedPetIds includes chosen starter pet');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'hasCompletedOnboarding set to true');
assert.strictEqual(store.getOnboardingStage(), 'first_quest', 'Completing hero wizard does not bypass household first_quest stage');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Wizard closes once hasCompletedOnboarding is true');

// Unlock full dashboard stage to verify Easy Mode unlocks Rex Spoken Voice Guide & Letter Sounds
store.completeOnboarding({ save: false });
const dashHtml = renderDashboardView();
assert.ok(dashHtml.includes('Rex Spoken Voice Guide Active (Age 3-4)'), 'DashboardView must show Rex Spoken Voice Guide Active (Age 3-4) in Easy Mode');
assert.ok(dashHtml.includes('id="dashboard-goto-letters-btn"'), 'DashboardView must show #dashboard-goto-letters-btn in Easy Mode');
console.log('  ✅ PASS: Requirements 4 & 5 — Completing wizard unlocks Easy Mode banner, Letter Sounds, and starter pet');

// Persistence across reload
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Maya', 'Hero name persists across reload');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'Easy Mode persists across reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'hasChosenStarterPet persists across reload');
assert.ok(state.selectedHero.unlockedPetIds.includes('2'), 'Unlocked starter pet persists across reload');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'hasCompletedOnboarding persists across reload');
console.log('  ✅ PASS: Acceptance Criterion 3 — Onboarding changes persist across reload');

// 4. Skip flow keeps hasChosenStarterPet=false so Sanctuary still prompts
localStorage.clear();
store.loadState();
store.skipOnboarding({ name: 'Sam' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Sam', 'Skipped wizard preserves entered name');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped wizard marks onboarding complete');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'Skipped wizard keeps hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'Skipped wizard keeps unlockedPetIds empty');
assert.strictEqual(state.selectedHero.activePetId, null, 'Skipped wizard keeps activePetId=null');

// Reload after skip still preserves hasChosenStarterPet=false
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped onboarding stays completed after reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'hasChosenStarterPet remains false after reload');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'unlockedPetIds remains empty after reload');

// Navigating to pet_sanctuary opens starter PetSelectionModal
store.navigate('pet_sanctuary');
await new Promise((r) => setTimeout(r, 400));
assert.strictEqual(store.getState().petSelectionModal.isOpen, true, 'Sanctuary opens PetSelectionModal when hasChosenStarterPet is false');
assert.strictEqual(store.getState().petSelectionModal.type, 'starter', 'Sanctuary PetSelectionModal opens in starter mode');
console.log('  ✅ PASS: Requirement 6 — Skip for now enters dashboard and Sanctuary still prompts starter pet');

// 5. ProfileView renders inline hero name input & learning tier controls wired to editHero
const profileHtml = renderProfileView();
assert.ok(profileHtml.includes('id="profile-hero-name-input"'), 'ProfileView renders editable hero name input');
assert.ok(profileHtml.includes('data-profile-difficulty="easy"'), 'ProfileView renders Easy (Toddler 3-4) button');
assert.ok(profileHtml.includes('data-profile-difficulty="medium"'), 'ProfileView renders Medium (5-6) button');
assert.ok(profileHtml.includes('data-profile-difficulty="hard"'), 'ProfileView renders Hard (7-9) button');

store.editHero(state.selectedHero.id, { name: 'Oliver', gameDifficulty: 'hard' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Oliver', 'editHero updates selectedHero.name immediately');
assert.strictEqual(state.heroes[0].name, 'Oliver', 'editHero updates heroes[0].name immediately');
assert.strictEqual(state.selectedHero.gameDifficulty, 'hard', 'editHero updates selectedHero.gameDifficulty immediately');
assert.strictEqual(state.heroes[0].gameDifficulty, 'hard', 'editHero updates heroes[0].gameDifficulty immediately');
console.log('  ✅ PASS: Requirement 7 — ProfileView inline controls & store.editHero synchronization verified');

// 6. Legacy localStorage migration skips onboarding for existing households
localStorage.clear();
localStorage.setItem(STORAGE_KEY, JSON.stringify({
  household: { syncCode: 'HERO-4321', name: 'The Legacy Family', parents: [{ uid: 'p1', displayName: 'Parent' }] },
  selectedHero: { id: 'hero_1', name: 'Leo', activePetId: '1', unlockedPetIds: ['1'], gameDifficulty: 'medium' },
  heroes: [{ id: 'hero_1', name: 'Leo', role: 'Brave Adventurer', activePetId: '1', unlockedPetIds: ['1'], gameDifficulty: 'medium' }]
}));
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Legacy household migrates hasCompletedOnboarding=true');
assert.strictEqual(state.heroes[0].hasCompletedOnboarding, true, 'Legacy heroes[0] migrates hasCompletedOnboarding=true');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Legacy household loads directly without wizard');
console.log('  ✅ PASS: Requirement 8 — Legacy localStorage migration skips onboarding and preserves hero state');

// 7. A new device joining an existing household: cloud heroes saved before onboarding existed
// have no hasCompletedOnboarding field and must not be sent through the first-visit wizard.
localStorage.clear();
store.loadState();
store.hydrateFromCloud({
  heroes: [
    { id: 'hero_cloud_old', name: 'Maya', activePetId: '2', unlockedPetIds: ['2'], hasChosenStarterPet: true, gameDifficulty: 'hard' },
    { id: 'hero_cloud_new', name: 'Little Hero', unlockedPetIds: [], hasCompletedOnboarding: false }
  ]
});
state = store.getState();
const cloudOld = state.heroes.find((h) => h.id === 'hero_cloud_old');
const cloudNew = state.heroes.find((h) => h.id === 'hero_cloud_new');
assert.ok(cloudOld, 'cloud hero is merged in');
assert.strictEqual(cloudOld.hasCompletedOnboarding, true, 'established cloud hero without the field counts as onboarded');
assert.strictEqual(cloudNew?.hasCompletedOnboarding, false, 'a cloud hero explicitly not onboarded keeps the wizard');
assert.deepStrictEqual(cloudNew?.unlockedPetIds, [], 'a cloud hero with no starter pet keeps unlockedPetIds empty');
console.log('  ✅ PASS: Requirement 9 — Cloud heroes from before onboarding skip the wizard on a new device');

// 8. AC 1 & 2: Single-pass initNewHousehold lands directly on Starter Dashboard with Rex active,
// while an un-onboarded hero with profile configured opens at Learning Tier (Step 1 of 2) and survives reload
localStorage.clear();
store.loadState();
const avatar7 = KID_AVATARS[6];
assert.strictEqual(avatar7.label, 'Turbo Robot Guardian', 'Avatar 7 is Turbo Robot Guardian');
await store.initNewHousehold({
  familyName: 'The Explorer Family',
  childName: 'Maya',
  avatar: avatar7.url,
  gameDifficulty: 'medium'
});
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'initNewHousehold completes first-run hero setup in a single pass');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'initNewHousehold activates starter pet Rex');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, ['1'], 'initNewHousehold unlocks Rex ("1")');
assert.strictEqual(state.selectedHero.activePetId, '1', 'initNewHousehold sets activePetId="1"');
assert.strictEqual(state.selectedHero.avatar, avatar7.url, 'initNewHousehold preserves avatar 7');
assert.strictEqual(state.selectedHero.onboardingProfileConfigured, true, 'initNewHousehold marks profile configured');
assert.strictEqual(state.selectedHero.onboardingTierConfigured, true, 'initNewHousehold marks learning tier configured');
resetOnboardingWizardDraft();
assert.strictEqual(renderOnboardingWizardModal(), '', 'New household lands directly on Starter Dashboard without duplicate wizard');

// Context-aware 2-step [tier, companion] wizard for a hero with profile configured but tier/companion pending
state.selectedHero.hasCompletedOnboarding = false;
state.selectedHero.hasChosenStarterPet = false;
state.selectedHero.unlockedPetIds = [];
state.selectedHero.activePetId = null;
state.selectedHero.onboardingProfileConfigured = true;
state.selectedHero.onboardingTierConfigured = false;
state.heroes[0].hasCompletedOnboarding = false;
state.heroes[0].hasChosenStarterPet = false;
state.heroes[0].unlockedPetIds = [];
state.heroes[0].activePetId = null;
state.heroes[0].onboardingProfileConfigured = true;
state.heroes[0].onboardingTierConfigured = false;
state.hasCompletedOnboarding = false;
store.saveState();
assert.deepStrictEqual(getOnboardingWizardSteps(state.selectedHero), ['tier', 'companion'], 'Profile-configured hero gets 2-step [tier, companion] wizard');

resetOnboardingWizardDraft();
const householdWizardHtml = renderOnboardingWizardModal();
assert.ok(householdWizardHtml.includes('data-onboarding-step="tier"'), 'Profile-configured hero starts directly on Learning Tier');
assert.ok(!householdWizardHtml.includes('>Hero Name<'), 'Skipped Hero Name step is omitted from progress bar');
assert.ok(householdWizardHtml.includes('id="onboarding-hero-summary"'), 'Hero summary pill renders on skipped-step screen');
assert.ok(householdWizardHtml.includes('Maya'), 'Hero summary pill shows child name');
assert.ok(householdWizardHtml.includes('Turbo Robot Guardian'), 'Hero summary pill shows chosen avatar 7');
assert.ok(householdWizardHtml.includes('id="onboarding-edit-hero-btn"'), 'Hero summary pill includes secondary Change button');

// Reload before completion keeps hasCompletedOnboarding=false and reopens at Learning Tier
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, false, 'Reload before completion keeps hasCompletedOnboarding=false');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'Reload before completion keeps hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'Reload before completion keeps unlockedPetIds empty');
assert.strictEqual(state.selectedHero.activePetId, null, 'Reload before completion keeps activePetId=null');
resetOnboardingWizardDraft();
const reloadedWizardHtml = renderOnboardingWizardModal();
assert.ok(reloadedWizardHtml.includes('data-onboarding-step="tier"'), 'Reload reopens wizard at Learning Tier');
console.log('  ✅ PASS: Acceptance Criteria 1 & 2 — Single-pass household setup & 2-step Learning Tier wizard with summary pill verified');

// 9. AC 3: Single-pet invariant during starter adoption
store.completeOnboarding({
  name: 'Maya',
  avatar: avatar7.url,
  gameDifficulty: 'medium',
  petId: '2'
});
state = store.getState();
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, ['2'], 'Adopting starter pet 2 leaves unlockedPetIds strictly ["2"]');
assert.strictEqual(state.selectedHero.activePetId, '2', 'activePetId is "2"');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'hasChosenStarterPet is true');
assert.strictEqual(state.selectedHero.habitatSlots, 1, 'habitatSlots is 1');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'hasCompletedOnboarding is true');
console.log('  ✅ PASS: Acceptance Criterion 3 — Starter pet adoption enforces single-pet invariant');

// 10. AC 4 & 5: Parent Portal Add Kid stays unobstructed and sibling opens single-step First Companion on dashboard
store.state.activeView = 'parent_portal';
const previousHeroId = store.getState().selectedHero.id;
const avatar9 = KID_AVATARS[8];
const sibling = store.addHero({
  name: 'Leo',
  role: 'Dragon Explorer',
  avatar: avatar9.url,
  gameDifficulty: 'hard',
  switchToHero: false
});
assert.ok(sibling && sibling.id, 'Sibling hero created');
assert.strictEqual(store.getState().selectedHero.id, previousHeroId, 'Adding sibling from Parent Portal does not switch active hero');
assert.strictEqual(store.getState().activeView, 'parent_portal', 'Parent Portal remains on parent_portal view');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Wizard never renders on Parent Portal');
assert.strictEqual(isOnboardingWizardAllowedView('parent_portal'), false, 'parent_portal is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('fridge'), false, 'fridge is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('fridge_display'), false, 'fridge_display is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('kiosk'), false, 'kiosk is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('boost'), false, 'boost direct preview is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('dance_party'), false, 'dance_party direct preview is blocked');
assert.strictEqual(isOnboardingWizardAllowedView('dashboard'), true, 'dashboard is allowed');

// Switch to sibling on dashboard -> single-step First Companion
store.state.activeView = 'dashboard';
store.switchHero(sibling.id);
resetOnboardingWizardDraft();
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Leo', 'Sibling name preserved');
assert.strictEqual(state.selectedHero.avatar, avatar9.url, 'Sibling avatar preserved');
assert.strictEqual(state.selectedHero.gameDifficulty, 'hard', 'Sibling learning tier preserved');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, false, 'Sibling hasCompletedOnboarding=false');
assert.deepStrictEqual(getOnboardingWizardSteps(state.selectedHero), ['companion'], 'Portal-created sibling gets single-step [companion] wizard');
const siblingWizardHtml = renderOnboardingWizardModal();
assert.ok(siblingWizardHtml.includes('data-onboarding-step="companion"'), 'Sibling wizard opens directly at First Companion');
assert.ok(siblingWizardHtml.includes('First Companion'), 'Sibling wizard displays First Companion step');
assert.ok(!siblingWizardHtml.includes('>Learning Tier<'), 'Sibling wizard omits Learning Tier step');
assert.ok(siblingWizardHtml.includes('Hard (7-9)'), 'Sibling summary pill displays preserved learning tier');
console.log('  ✅ PASS: Acceptance Criteria 4 & 5 — Parent Portal stays unobstructed and sibling opens single-step First Companion');

// 11. AC 6: Fresh hero Step 1 renders all 9 preset avatars from KID_AVATARS
localStorage.clear();
store.loadState();
resetOnboardingWizardDraft();
const step1Html = renderOnboardingWizardModal();
assert.strictEqual(KID_AVATARS.length, 9, 'KID_AVATARS has 9 presets');
KID_AVATARS.forEach((av) => {
  assert.ok(step1Html.includes(`aria-label="${av.label}"`), `Step 1 must render preset avatar: ${av.label}`);
});
assert.ok(step1Html.includes('aria-pressed="true"'), 'Active avatar is marked aria-pressed="true"');
assert.strictEqual(Object.keys(store.getState()).length, 78, 'Store state still preserves exact 78 top-level keys');
console.log('  ✅ PASS: Acceptance Criterion 6 — Step 1 renders all 9 preset avatars with active selection');

console.log('\n🎉 ALL ONBOARDING & INLINE PROFILE EDITING TESTS PASSED!\n');
