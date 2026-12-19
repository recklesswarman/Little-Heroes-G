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

const { store, STORAGE_KEY } = await import('../src/state/store.js');
const { renderOnboardingWizardModal, resetOnboardingWizardDraft } = await import('../src/components/OnboardingWizardModal.js');
const { renderDashboardView } = await import('../src/views/DashboardView.js');
const { renderTopHeader } = await import('../src/components/TopHeader.js');
const { renderBottomNav } = await import('../src/components/BottomNav.js');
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
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'Fresh selectedHero must start with onboardingStage=first_quest');
assert.strictEqual(state.hasCompletedOnboarding, false, 'State mirror hasCompletedOnboarding must be false');
assert.strictEqual(state.heroes[0].hasChosenStarterPet, false, 'Fresh heroes[0] must start with hasChosenStarterPet=false');
assert.deepStrictEqual(state.heroes[0].unlockedPetIds, [], 'Fresh heroes[0] must start with empty unlockedPetIds');
assert.strictEqual(state.heroes[0].activePetId, null, 'Fresh heroes[0] must start with activePetId=null');
assert.strictEqual(state.heroes[0].hasCompletedOnboarding, false, 'Fresh heroes[0] must start with hasCompletedOnboarding=false');
assert.strictEqual(state.heroes[0].onboardingStage, 'first_quest', 'Fresh heroes[0] must start with onboardingStage=first_quest');
assert.strictEqual(Object.keys(state).length, 78, 'Store state must preserve exact 78 schema keys');
console.log('  ✅ PASS: Requirement 1 — Fresh defaultState hero defaults & 78-key schema preserved');

// 2. OnboardingWizardModal renders on fresh load, suppressed in Parent Portal
resetOnboardingWizardDraft();
const wizardHtml = renderOnboardingWizardModal();
assert.ok(wizardHtml.includes('id="onboarding-wizard-modal"'), 'Wizard modal should render when hasCompletedOnboarding is false');
assert.ok(wizardHtml.includes('Hero Name'), 'Wizard progress bar should display Hero Name');
assert.ok(wizardHtml.includes('Learning Tier'), 'Wizard progress bar should display Learning Tier');
assert.ok(wizardHtml.includes('First Companion'), 'Wizard progress bar should display First Companion');
assert.ok(wizardHtml.includes('Skip for now'), 'Wizard Step 1 should include Skip for now');
state.activeView = 'parent_portal';
assert.strictEqual(renderOnboardingWizardModal(), '', 'Wizard modal must never overlay Parent Portal');
state.activeView = 'dashboard';
console.log('  ✅ PASS: Requirements 2 & 3 — OnboardingWizardModal opens automatically on fresh state and stays hidden in Parent Portal');

// 3. Completing onboarding wizard with Easy (Toddler 3-4) + starter pet lands on starter dashboard
store.completeOnboarding({ name: 'Maya', gameDifficulty: 'easy', petId: '2' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Maya', 'Hero name updated to Maya');
assert.strictEqual(state.heroes[0].name, 'Maya', 'heroes[0] name synced to Maya');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'Hero gameDifficulty updated to easy');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'hasChosenStarterPet set to true');
assert.strictEqual(state.selectedHero.activePetId, '2', 'activePetId set to 2');
assert.ok(state.selectedHero.unlockedPetIds.includes('2'), 'unlockedPetIds includes chosen starter pet');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'hasCompletedOnboarding set to true');
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'Wizard completion keeps onboardingStage at first_quest');
assert.strictEqual(state.heroes[0].onboardingStage, 'first_quest', 'heroes[0] onboardingStage stays first_quest after wizard');
assert.strictEqual(store.isOnboardingFirstQuest(), true, 'Store remains in first_quest starter dashboard mode after wizard');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Wizard closes once hasCompletedOnboarding is true');

// Starter dashboard handoff after wizard submission
const starterDashHtml = renderDashboardView();
const starterHeaderHtml = renderTopHeader();
const starterNavHtml = renderBottomNav();
assert.ok(starterDashHtml.includes('data-purpose="starter-quests-section"'), 'Wizard completion routes to starter dashboard');
assert.ok(!starterHeaderHtml.includes('id="header-hero-hq-btn"'), 'Hero HQ header button hidden on starter dashboard');
assert.strictEqual((starterNavHtml.match(/class="nav-tab-btn/g) || []).length, 3, 'BottomNav shows 3 starter tabs after wizard');

// Unlock full dashboard (Explore all activities / first quest completion) -> Easy Mode full dashboard renders
store.completeOnboarding();
state = store.getState();
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'Unlocking starter stage sets onboardingStage to completed');
assert.strictEqual(state.heroes[0].onboardingStage, 'completed', 'heroes[0] onboardingStage synced to completed');
assert.strictEqual(store.isOnboardingFirstQuest(), false, 'Store exits starter dashboard mode once unlocked');
const dashHtml = renderDashboardView();
assert.ok(dashHtml.includes('Rex Spoken Voice Guide Active (Age 3-4)'), 'DashboardView must show Rex Spoken Voice Guide Active (Age 3-4) in Easy Mode');
assert.ok(dashHtml.includes('id="dashboard-goto-letters-btn"'), 'DashboardView must show #dashboard-goto-letters-btn in Easy Mode');
console.log('  ✅ PASS: Requirements 4 & 5 — Wizard hands off to starter dashboard; unlocking enables Easy Mode full dashboard');

// Persistence across reload
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Maya', 'Hero name persists across reload');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'Easy Mode persists across reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'hasChosenStarterPet persists across reload');
assert.ok(state.selectedHero.unlockedPetIds.includes('2'), 'Unlocked starter pet persists across reload');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'hasCompletedOnboarding persists across reload');
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'onboardingStage persists across reload');

// Multi-child sibling flow from Parent Portal
state.activeView = 'parent_portal';
const olderHeroId = state.selectedHero.id;
const youngerSibling = store.addHero({ name: 'Leo', gameDifficulty: 'easy', coins: 50, points: 0 });
state = store.getState();
assert.strictEqual(youngerSibling.hasCompletedOnboarding, true, 'Parent-created sibling sets hasCompletedOnboarding=true');
assert.strictEqual(youngerSibling.onboardingStage, 'first_quest', 'Parent-created sibling starts in first_quest');
assert.strictEqual(youngerSibling.hasChosenStarterPet, false, 'Parent-created sibling keeps hasChosenStarterPet=false');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Adding sibling in Parent Portal does not open OnboardingWizardModal');
assert.strictEqual(state.selectedHero.id, youngerSibling.id, 'Active hero switches to new sibling');
assert.strictEqual(store.isOnboardingFirstQuest(), true, 'New sibling sees starter dashboard');
const olderRecord = state.heroes.find((h) => h.id === olderHeroId);
assert.strictEqual(olderRecord.onboardingStage, 'completed', 'Older sibling keeps completed onboardingStage');

// Switching back and forth between siblings preserves independent stages
state.activeView = 'dashboard';
assert.ok(renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Younger sibling renders starter dashboard');
store.switchHero(olderHeroId);
assert.strictEqual(store.getOnboardingStage(), 'completed', 'Switching back to older sibling restores completed stage');
assert.ok(!renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Older sibling renders full dashboard');
store.switchHero(youngerSibling.id);
assert.strictEqual(store.getOnboardingStage(), 'first_quest', 'Switching back to younger sibling restores first_quest stage');
assert.ok(renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Younger sibling still renders starter dashboard');
console.log('  ✅ PASS: Acceptance Criterion 3 — Persistence & multi-child Parent Portal sibling flow verified');

// 4. Skip flow keeps hasChosenStarterPet=false and onboardingStage='first_quest'
localStorage.clear();
store.loadState();
store.skipOnboarding({ name: 'Sam' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Sam', 'Skipped wizard preserves entered name');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped wizard marks onboarding complete');
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'Skipped wizard keeps onboardingStage=first_quest');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'Skipped wizard keeps hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'Skipped wizard keeps unlockedPetIds empty');
assert.strictEqual(state.selectedHero.activePetId, null, 'Skipped wizard keeps activePetId=null');

// Reload after skip still preserves hasChosenStarterPet=false and onboardingStage='first_quest'
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped onboarding stays completed after reload');
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'Skipped onboardingStage stays first_quest after reload');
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
    { id: 'hero_cloud_old', name: 'Maya', activePetId: '2', unlockedPetIds: ['2'], hasChosenStarterPet: true, gameDifficulty: 'hard', points: 30 },
    { id: 'hero_cloud_new', name: 'Little Hero', unlockedPetIds: [], hasCompletedOnboarding: false }
  ]
});
state = store.getState();
const cloudOld = state.heroes.find((h) => h.id === 'hero_cloud_old');
const cloudNew = state.heroes.find((h) => h.id === 'hero_cloud_new');
assert.ok(cloudOld, 'cloud hero is merged in');
assert.strictEqual(cloudOld.hasCompletedOnboarding, true, 'established cloud hero without the field counts as onboarded');
assert.strictEqual(cloudOld.onboardingStage, 'completed', 'established cloud hero with earned progress migrates to completed');
assert.strictEqual(cloudNew?.hasCompletedOnboarding, false, 'a cloud hero explicitly not onboarded keeps the wizard');
assert.strictEqual(cloudNew?.onboardingStage, 'first_quest', 'a fresh cloud hero without progress migrates to first_quest');
console.log('  ✅ PASS: Requirement 9 — Cloud heroes from before onboarding skip the wizard and migrate onboardingStage on a new device');

console.log('\n🎉 ALL ONBOARDING & INLINE PROFILE EDITING TESTS PASSED!\n');
