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
  attachOnboardingWizardModalListeners,
  resetOnboardingWizardDraft,
  getOnboardingWizardSteps,
  isOnboardingWizardAllowedView
} = await import('../src/components/OnboardingWizardModal.js');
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
assert.ok(dashHtml.includes('id="dash-voice-welcome-btn"') && dashHtml.includes('Hear Raptor!'), 'DashboardView must show compact Hear companion voice button in Easy Mode');
assert.ok(dashHtml.includes('id="dashboard-quest-tabs"') && !dashHtml.includes('id="dashboard-goto-letters-btn"'), 'DashboardView renders segmented quest tabs without duplicate Letter Sounds shortcut');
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
const youngerSibling = store.addHero({ name: 'Leo', gameDifficulty: 'easy', coins: 50, points: 0, switchToHero: false });
state = store.getState();
assert.strictEqual(youngerSibling.hasCompletedOnboarding, false, 'Parent-created sibling keeps hasCompletedOnboarding=false for single-step companion picker');
assert.strictEqual(youngerSibling.onboardingStage, 'first_quest', 'Parent-created sibling starts in first_quest');
assert.strictEqual(youngerSibling.hasChosenStarterPet, false, 'Parent-created sibling keeps hasChosenStarterPet=false');
assert.strictEqual(renderOnboardingWizardModal(), '', 'Adding sibling in Parent Portal does not open OnboardingWizardModal');
assert.strictEqual(state.selectedHero.id, olderHeroId, 'Parent Portal addHero with switchToHero:false keeps current hero active');
const olderRecord = state.heroes.find((h) => h.id === olderHeroId);
assert.strictEqual(olderRecord.onboardingStage, 'completed', 'Older sibling keeps completed onboardingStage');

// Switching to sibling on dashboard shows single-step companion picker, then starter dashboard
state.activeView = 'dashboard';
store.switchHero(youngerSibling.id);
assert.strictEqual(store.isOnboardingFirstQuest(), true, 'New sibling starts in first_quest starter dashboard mode');
store.completeOnboarding({ petId: '3' });
assert.strictEqual(store.getOnboardingStage(), 'first_quest', 'Completing sibling companion picker hands off to starter dashboard');
assert.ok(renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Younger sibling renders starter dashboard');
store.switchHero(olderHeroId);
assert.strictEqual(store.getOnboardingStage(), 'completed', 'Switching back to older sibling restores completed stage');
assert.ok(!renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Older sibling renders full dashboard');
store.switchHero(youngerSibling.id);
assert.strictEqual(store.getOnboardingStage(), 'first_quest', 'Switching back to younger sibling restores first_quest stage');
assert.ok(renderDashboardView().includes('data-purpose="starter-quests-section"'), 'Younger sibling still renders starter dashboard');
console.log('  ✅ PASS: Acceptance Criterion 3 — Persistence & multi-child Parent Portal sibling flow verified');

// 4. Skip flow keeps hasChosenStarterPet=false and unlocks onboardingStage='completed'
localStorage.clear();
store.loadState();
store.skipOnboarding({ name: 'Sam' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Sam', 'Skipped wizard preserves entered name');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped wizard marks onboarding complete');
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'Skipped wizard transitions onboardingStage to completed');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'Skipped wizard keeps hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'Skipped wizard keeps unlockedPetIds empty');
assert.strictEqual(state.selectedHero.activePetId, null, 'Skipped wizard keeps activePetId=null');

// Reload after skip still preserves hasChosenStarterPet=false and onboardingStage='completed'
store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'Skipped onboarding stays completed after reload');
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'Skipped onboardingStage stays completed after reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'hasChosenStarterPet remains false after reload');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'unlockedPetIds remains empty after reload');

// Navigating to pet_sanctuary opens starter PetSelectionModal
store.navigate('pet_sanctuary');
await new Promise((r) => setTimeout(r, 400));
assert.strictEqual(store.getState().petSelectionModal.isOpen, true, 'Sanctuary opens PetSelectionModal when hasChosenStarterPet is false');
assert.strictEqual(store.getState().petSelectionModal.type, 'starter', 'Sanctuary PetSelectionModal opens in starter mode');
console.log('  ✅ PASS: Requirement 6 — Skip for now enters dashboard and Sanctuary still prompts starter pet');

// 5. Kid-only ProfileView omits ungated hero name & learning tier controls while store.editHero still syncs
const profileHtml = renderProfileView();
assert.ok(!profileHtml.includes('id="profile-hero-name-input"'), 'Kid-only ProfileView omits ungated hero name input');
assert.ok(!profileHtml.includes('data-profile-difficulty='), 'Kid-only ProfileView omits ungated difficulty tier buttons');
assert.ok(profileHtml.includes('id="profile-parent-portal-btn"'), 'ProfileView renders Parents & Settings button');

store.editHero(state.selectedHero.id, { name: 'Oliver', gameDifficulty: 'hard' });
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Oliver', 'editHero updates selectedHero.name immediately');
assert.strictEqual(state.heroes[0].name, 'Oliver', 'editHero updates heroes[0].name immediately');
assert.strictEqual(state.selectedHero.gameDifficulty, 'hard', 'editHero updates selectedHero.gameDifficulty immediately');
assert.strictEqual(state.heroes[0].gameDifficulty, 'hard', 'editHero updates heroes[0].gameDifficulty immediately');
console.log('  ✅ PASS: Requirement 7 — Kid-only ProfileView & store.editHero synchronization verified');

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
assert.deepStrictEqual(cloudNew?.unlockedPetIds, [], 'a cloud hero with no starter pet keeps unlockedPetIds empty');
console.log('  ✅ PASS: Requirement 9 — Cloud heroes from before onboarding skip the wizard and migrate onboardingStage on a new device');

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

// 12. Shared profile sync across skipOnboarding and completeOnboarding with all 6 profile fields
localStorage.clear();
store.loadState();
const skipAvatar = KID_AVATARS[3];
store.skipOnboarding({
  name: '  Nova  ',
  avatar: skipAvatar.url,
  interests: ['Dinosaurs', 'Space'],
  focusHabits: ['brushing_teeth', 'cleaning_toys'],
  gameDifficulty: 'hard',
  readingLevel: 'independent'
});
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Nova', 'skipOnboarding trims and syncs selectedHero.name');
assert.strictEqual(state.heroes[0].name, 'Nova', 'skipOnboarding trims and syncs heroes[0].name');
assert.strictEqual(state.selectedHero.avatar, skipAvatar.url, 'skipOnboarding syncs selectedHero.avatar');
assert.strictEqual(state.heroes[0].avatar, skipAvatar.url, 'skipOnboarding syncs heroes[0].avatar');
assert.deepStrictEqual(state.selectedHero.interests, ['Dinosaurs', 'Space'], 'skipOnboarding syncs selectedHero.interests');
assert.deepStrictEqual(state.heroes[0].interests, ['Dinosaurs', 'Space'], 'skipOnboarding syncs heroes[0].interests');
assert.notStrictEqual(state.selectedHero.interests, state.heroes[0].interests, 'skipOnboarding clones interests array onto selectedHero');
assert.deepStrictEqual(state.selectedHero.focusHabits, ['brushing_teeth', 'cleaning_toys'], 'skipOnboarding syncs selectedHero.focusHabits');
assert.deepStrictEqual(state.heroes[0].focusHabits, ['brushing_teeth', 'cleaning_toys'], 'skipOnboarding syncs heroes[0].focusHabits');
assert.notStrictEqual(state.selectedHero.focusHabits, state.heroes[0].focusHabits, 'skipOnboarding clones focusHabits array onto selectedHero');
assert.strictEqual(state.selectedHero.gameDifficulty, 'hard', 'skipOnboarding syncs selectedHero.gameDifficulty');
assert.strictEqual(state.heroes[0].gameDifficulty, 'hard', 'skipOnboarding syncs heroes[0].gameDifficulty');
assert.strictEqual(state.selectedHero.readingLevel, 'independent', 'skipOnboarding syncs selectedHero.readingLevel');
assert.strictEqual(state.heroes[0].readingLevel, 'independent', 'skipOnboarding syncs heroes[0].readingLevel');
assert.strictEqual(state.selectedHero.storyProfile.ageBand, '7-8', 'skipOnboarding updates selectedHero.storyProfile.ageBand');
assert.strictEqual(state.heroes[0].storyProfile.ageBand, '7-8', 'skipOnboarding updates heroes[0].storyProfile.ageBand');
assert.strictEqual(state.selectedHero.storyAgeBandOverride, false, 'skipOnboarding clears selectedHero.storyAgeBandOverride');
assert.strictEqual(state.heroes[0].storyAgeBandOverride, false, 'skipOnboarding clears heroes[0].storyAgeBandOverride');
assert.strictEqual(state.selectedHero.pictureBookLibrary.preferredLevel, '3', 'skipOnboarding updates selectedHero.pictureBookLibrary.preferredLevel');
assert.strictEqual(state.selectedHero.pictureBookLibrary.readAlongOnly, false, 'skipOnboarding updates selectedHero.pictureBookLibrary.readAlongOnly');
assert.strictEqual(state.heroes[0].pictureBookLibrary.preferredLevel, '3', 'skipOnboarding updates heroes[0].pictureBookLibrary.preferredLevel');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'skipOnboarding sets selectedHero.hasCompletedOnboarding=true');
assert.strictEqual(state.heroes[0].hasCompletedOnboarding, true, 'skipOnboarding sets heroes[0].hasCompletedOnboarding=true');
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'skipOnboarding sets selectedHero.onboardingStage=completed');
assert.strictEqual(state.heroes[0].onboardingStage, 'completed', 'skipOnboarding sets heroes[0].onboardingStage=completed');
assert.strictEqual(state.household.onboardingStage, 'completed', 'skipOnboarding sets household.onboardingStage=completed');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'skipOnboarding keeps hasChosenStarterPet=false');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, [], 'skipOnboarding keeps unlockedPetIds empty');
assert.strictEqual(state.selectedHero.activePetId, null, 'skipOnboarding keeps activePetId=null');

store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Nova', 'skipOnboarding full profile persists name across reload');
assert.strictEqual(state.selectedHero.avatar, skipAvatar.url, 'skipOnboarding full profile persists avatar across reload');
assert.deepStrictEqual(state.selectedHero.interests, ['Dinosaurs', 'Space'], 'skipOnboarding full profile persists interests across reload');
assert.deepStrictEqual(state.selectedHero.focusHabits, ['brushing_teeth', 'cleaning_toys'], 'skipOnboarding full profile persists focusHabits across reload');
assert.strictEqual(state.selectedHero.gameDifficulty, 'hard', 'skipOnboarding full profile persists gameDifficulty across reload');
assert.strictEqual(state.selectedHero.readingLevel, 'independent', 'skipOnboarding full profile persists readingLevel across reload');
assert.strictEqual(state.selectedHero.onboardingStage, 'completed', 'skipOnboarding full profile persists onboardingStage=completed across reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, false, 'skipOnboarding full profile persists hasChosenStarterPet=false across reload');

localStorage.clear();
store.loadState();
const completeAvatar = KID_AVATARS[4];
store.completeOnboarding({
  name: '  Aria  ',
  avatar: completeAvatar.url,
  interests: ['Drawing', 'Music'],
  focusHabits: ['drinking_water', 'reading_homework'],
  gameDifficulty: 'easy',
  readingLevel: 'pre_reader',
  petId: '2'
});
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Aria', 'completeOnboarding trims and syncs selectedHero.name');
assert.strictEqual(state.heroes[0].name, 'Aria', 'completeOnboarding trims and syncs heroes[0].name');
assert.strictEqual(state.selectedHero.avatar, completeAvatar.url, 'completeOnboarding syncs selectedHero.avatar');
assert.strictEqual(state.heroes[0].avatar, completeAvatar.url, 'completeOnboarding syncs heroes[0].avatar');
assert.deepStrictEqual(state.selectedHero.interests, ['Drawing', 'Music'], 'completeOnboarding syncs selectedHero.interests');
assert.deepStrictEqual(state.heroes[0].interests, ['Drawing', 'Music'], 'completeOnboarding syncs heroes[0].interests');
assert.notStrictEqual(state.selectedHero.interests, state.heroes[0].interests, 'completeOnboarding clones interests array onto selectedHero');
assert.deepStrictEqual(state.selectedHero.focusHabits, ['drinking_water', 'reading_homework'], 'completeOnboarding syncs selectedHero.focusHabits');
assert.deepStrictEqual(state.heroes[0].focusHabits, ['drinking_water', 'reading_homework'], 'completeOnboarding syncs heroes[0].focusHabits');
assert.notStrictEqual(state.selectedHero.focusHabits, state.heroes[0].focusHabits, 'completeOnboarding clones focusHabits array onto selectedHero');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'completeOnboarding syncs selectedHero.gameDifficulty');
assert.strictEqual(state.heroes[0].gameDifficulty, 'easy', 'completeOnboarding syncs heroes[0].gameDifficulty');
assert.strictEqual(state.selectedHero.readingLevel, 'pre_reader', 'completeOnboarding syncs selectedHero.readingLevel');
assert.strictEqual(state.heroes[0].readingLevel, 'pre_reader', 'completeOnboarding syncs heroes[0].readingLevel');
assert.strictEqual(state.selectedHero.storyProfile.ageBand, '3-4', 'completeOnboarding updates selectedHero.storyProfile.ageBand');
assert.strictEqual(state.heroes[0].storyProfile.ageBand, '3-4', 'completeOnboarding updates heroes[0].storyProfile.ageBand');
assert.strictEqual(state.selectedHero.storyAgeBandOverride, false, 'completeOnboarding clears selectedHero.storyAgeBandOverride');
assert.strictEqual(state.heroes[0].storyAgeBandOverride, false, 'completeOnboarding clears heroes[0].storyAgeBandOverride');
assert.strictEqual(state.selectedHero.pictureBookLibrary.preferredLevel, '1', 'completeOnboarding updates selectedHero.pictureBookLibrary.preferredLevel');
assert.strictEqual(state.selectedHero.pictureBookLibrary.readAlongOnly, true, 'completeOnboarding sets readAlongOnly=true for level 1');
assert.strictEqual(state.heroes[0].pictureBookLibrary.preferredLevel, '1', 'completeOnboarding updates heroes[0].pictureBookLibrary.preferredLevel');
assert.strictEqual(state.selectedHero.hasCompletedOnboarding, true, 'completeOnboarding sets selectedHero.hasCompletedOnboarding=true');
assert.strictEqual(state.heroes[0].hasCompletedOnboarding, true, 'completeOnboarding sets heroes[0].hasCompletedOnboarding=true');
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'completeOnboarding with wizard payload keeps selectedHero.onboardingStage=first_quest');
assert.strictEqual(state.heroes[0].onboardingStage, 'first_quest', 'completeOnboarding with wizard payload keeps heroes[0].onboardingStage=first_quest');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'completeOnboarding with petId sets hasChosenStarterPet=true');
assert.strictEqual(state.selectedHero.activePetId, '2', 'completeOnboarding with petId sets activePetId=2');
assert.deepStrictEqual(state.selectedHero.unlockedPetIds, ['2'], 'completeOnboarding with petId unlocks chosen starter pet');

store.loadState();
state = store.getState();
assert.strictEqual(state.selectedHero.name, 'Aria', 'completeOnboarding full profile persists name across reload');
assert.strictEqual(state.selectedHero.avatar, completeAvatar.url, 'completeOnboarding full profile persists avatar across reload');
assert.deepStrictEqual(state.selectedHero.interests, ['Drawing', 'Music'], 'completeOnboarding full profile persists interests across reload');
assert.deepStrictEqual(state.selectedHero.focusHabits, ['drinking_water', 'reading_homework'], 'completeOnboarding full profile persists focusHabits across reload');
assert.strictEqual(state.selectedHero.gameDifficulty, 'easy', 'completeOnboarding full profile persists gameDifficulty across reload');
assert.strictEqual(state.selectedHero.readingLevel, 'pre_reader', 'completeOnboarding full profile persists readingLevel across reload');
assert.strictEqual(state.selectedHero.onboardingStage, 'first_quest', 'completeOnboarding full profile persists onboardingStage=first_quest across reload');
assert.strictEqual(state.selectedHero.hasChosenStarterPet, true, 'completeOnboarding full profile persists hasChosenStarterPet=true across reload');
console.log('  ✅ PASS: Shared onboarding profile sync verified across skipOnboarding and completeOnboarding');

// 13. Regression tests: inline profile edit Back (#onboarding-edit-cancel-btn) restores draft snapshot,
// while Save & Continue (#onboarding-next-btn) and Enter commit edits from both tier and companion steps.
function createWizardDomHarness() {
  const originalDocument = global.document;
  let currentHtml = '';
  let byId = new Map();
  let avatarButtons = [];

  function makeElement(attrs = {}) {
    const listeners = new Map();
    const el = {
      value: attrs.value ?? '',
      attrs,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
      },
      trigger(type, event = {}) {
        const fns = listeners.get(type) || [];
        for (const fn of fns) {
          fn({ target: el, preventDefault: () => {}, ...event });
        }
      },
      click() {
        el.trigger('click');
      },
      input(val) {
        el.value = val;
        el.trigger('input', { target: el });
      }
    };
    return el;
  }

  function decodeHtmlAttr(raw) {
    return raw
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function mount() {
    currentHtml = renderOnboardingWizardModal();
    byId = new Map();
    avatarButtons = [];
    if (!currentHtml) return currentHtml;

    const ids = [
      'onboarding-wizard-modal',
      'onboarding-edit-hero-btn',
      'onboarding-edit-cancel-btn',
      'onboarding-hero-name-input',
      'onboarding-next-btn',
      'onboarding-skip-btn',
      'onboarding-complete-btn'
    ];
    for (const id of ids) {
      if (currentHtml.includes(`id="${id}"`)) {
        const attrs = { id };
        if (id === 'onboarding-hero-name-input') {
          const valMatch = currentHtml.match(/id="onboarding-hero-name-input"[\s\S]*?value="([^"]*)"/);
          attrs.value = valMatch ? decodeHtmlAttr(valMatch[1]) : '';
        }
        byId.set(id, makeElement(attrs));
      }
    }

    const avatarMatches = currentHtml.matchAll(/data-onboarding-avatar="([^"]+)"/g);
    for (const m of avatarMatches) {
      avatarButtons.push(makeElement({ 'data-onboarding-avatar': decodeHtmlAttr(m[1]) }));
    }

    attachOnboardingWizardModalListeners();
    return currentHtml;
  }

  global.document = {
    ...originalDocument,
    getElementById: (id) => byId.get(id) || null,
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === '.onboarding-avatar-btn') return avatarButtons;
      return [];
    }
  };

  const unsubscribe = store.subscribe(() => {
    mount();
  });

  return {
    mount,
    html: () => currentHtml,
    get: (id) => byId.get(id),
    avatarBtn: (url) => avatarButtons.find((b) => b.getAttribute('data-onboarding-avatar') === url),
    cleanup: () => {
      unsubscribe();
      global.document = originalDocument;
    }
  };
}

function setupUnonboardedHero({ name, avatar, tierConfigured }) {
  localStorage.clear();
  store.loadState();
  const s = store.getState();
  s.activeView = 'dashboard';
  s.hasCompletedOnboarding = false;
  for (const h of [s.selectedHero, s.heroes[0]]) {
    h.name = name;
    h.avatar = avatar;
    h.gameDifficulty = 'medium';
    h.hasCompletedOnboarding = false;
    h.hasChosenStarterPet = false;
    h.unlockedPetIds = [];
    h.activePetId = null;
    h.onboardingProfileConfigured = true;
    h.onboardingTierConfigured = tierConfigured;
  }
  store.saveState();
  resetOnboardingWizardDraft();
}

const origAvatar = KID_AVATARS[1];
const unsavedAvatar = KID_AVATARS[4];
const savedAvatar = KID_AVATARS[6];

// 13a. Tier step: edit name + avatar -> Back restores summary and skipOnboarding persists original profile
{
  setupUnonboardedHero({ name: 'Maya', avatar: origAvatar.url, tierConfigured: false });
  const harness = createWizardDomHarness();
  try {
    harness.mount();
    assert.ok(harness.html().includes('data-onboarding-step="tier"'), 'Starts on tier step');
    harness.get('onboarding-edit-hero-btn').click();
    assert.ok(harness.html().includes('data-onboarding-step="profile"'), 'Enters inline profile edit');
    harness.get('onboarding-hero-name-input').input('Unsaved Name');
    harness.avatarBtn(unsavedAvatar.url).click();
    harness.get('onboarding-edit-cancel-btn').click();

    assert.ok(harness.html().includes('data-onboarding-step="tier"'), 'Back returns to tier step');
    assert.ok(harness.html().includes('Maya'), 'Summary strip restores original hero name');
    assert.ok(!harness.html().includes('Unsaved Name'), 'Summary strip discards unsaved hero name');
    assert.ok(harness.html().includes(origAvatar.label), 'Summary strip restores original avatar');
    assert.ok(!harness.html().includes(unsavedAvatar.label), 'Summary strip discards unsaved avatar');

    harness.get('onboarding-skip-btn').click();
    const afterSkip = store.getState().selectedHero;
    assert.strictEqual(afterSkip.name, 'Maya', 'skipOnboarding from tier persists original name after Back');
    assert.strictEqual(afterSkip.avatar, origAvatar.url, 'skipOnboarding from tier persists original avatar after Back');
  } finally {
    harness.cleanup();
  }
}

// 13b. Tier step: edit name + avatar -> Back -> advance to companion -> completeOnboarding persists original profile
{
  setupUnonboardedHero({ name: 'Maya', avatar: origAvatar.url, tierConfigured: false });
  const harness = createWizardDomHarness();
  try {
    harness.mount();
    harness.get('onboarding-edit-hero-btn').click();
    harness.get('onboarding-hero-name-input').input('Unsaved Tier Edit');
    harness.avatarBtn(unsavedAvatar.url).click();
    harness.get('onboarding-edit-cancel-btn').click();

    harness.get('onboarding-next-btn').click();
    assert.ok(harness.html().includes('data-onboarding-step="companion"'), 'Advances to companion step');
    assert.ok(harness.html().includes('Maya'), 'Companion step summary shows original name');
    assert.ok(harness.html().includes(origAvatar.label), 'Companion step summary shows original avatar');

    harness.get('onboarding-complete-btn').click();
    const afterComplete = store.getState().selectedHero;
    assert.strictEqual(afterComplete.name, 'Maya', 'completeOnboarding persists original name after tier Back');
    assert.strictEqual(afterComplete.avatar, origAvatar.url, 'completeOnboarding persists original avatar after tier Back');
  } finally {
    harness.cleanup();
  }
}

// 13c. Companion step: edit name + avatar -> Back restores summary and both skip and complete persist original profile
for (const action of ['skip', 'complete']) {
  setupUnonboardedHero({ name: 'Leo', avatar: origAvatar.url, tierConfigured: true });
  const harness = createWizardDomHarness();
  try {
    harness.mount();
    assert.ok(harness.html().includes('data-onboarding-step="companion"'), 'Starts on companion step');
    harness.get('onboarding-edit-hero-btn').click();
    assert.ok(harness.html().includes('data-onboarding-step="profile"'), 'Enters inline profile edit from companion');
    harness.get('onboarding-hero-name-input').input('Unsaved Companion Edit');
    harness.avatarBtn(unsavedAvatar.url).click();
    harness.get('onboarding-edit-cancel-btn').click();

    assert.ok(harness.html().includes('data-onboarding-step="companion"'), 'Back returns to companion step');
    assert.ok(harness.html().includes('Leo'), 'Companion summary strip restores original name');
    assert.ok(!harness.html().includes('Unsaved Companion Edit'), 'Companion summary strip discards unsaved name');
    assert.ok(harness.html().includes(origAvatar.label), 'Companion summary strip restores original avatar');

    harness.get(action === 'skip' ? 'onboarding-skip-btn' : 'onboarding-complete-btn').click();
    const persisted = store.getState().selectedHero;
    assert.strictEqual(persisted.name, 'Leo', `${action} from companion persists original name after Back`);
    assert.strictEqual(persisted.avatar, origAvatar.url, `${action} from companion persists original avatar after Back`);
  } finally {
    harness.cleanup();
  }
}

// 13d. Save & Continue commits edits; subsequent edit + Back restores newly saved values (not pre-save values)
{
  setupUnonboardedHero({ name: 'Maya', avatar: origAvatar.url, tierConfigured: true });
  const harness = createWizardDomHarness();
  try {
    harness.mount();
    // First edit: Save & Continue
    harness.get('onboarding-edit-hero-btn').click();
    harness.get('onboarding-hero-name-input').input('Zoe');
    harness.avatarBtn(savedAvatar.url).click();
    harness.get('onboarding-next-btn').click();

    assert.ok(harness.html().includes('data-onboarding-step="companion"'), 'Save & Continue returns to companion step');
    assert.ok(harness.html().includes('Zoe'), 'Summary reflects saved name');
    assert.ok(harness.html().includes(savedAvatar.label), 'Summary reflects saved avatar');

    // Second edit: Back should restore Zoe + savedAvatar, not Maya + origAvatar
    harness.get('onboarding-edit-hero-btn').click();
    harness.get('onboarding-hero-name-input').input('Discarded Second Edit');
    harness.avatarBtn(unsavedAvatar.url).click();
    harness.get('onboarding-edit-cancel-btn').click();

    assert.ok(harness.html().includes('Zoe'), 'Second Back restores confirmed name Zoe');
    assert.ok(harness.html().includes(savedAvatar.label), 'Second Back restores confirmed avatar');

    harness.get('onboarding-complete-btn').click();
    const persisted = store.getState().selectedHero;
    assert.strictEqual(persisted.name, 'Zoe', 'completeOnboarding persists confirmed name Zoe');
    assert.strictEqual(persisted.avatar, savedAvatar.url, 'completeOnboarding persists confirmed avatar');
  } finally {
    harness.cleanup();
  }
}

// 13e. Edge case: empty-string name snapshot restores cleanly on Back, and Enter commits edits
{
  setupUnonboardedHero({ name: 'Little Hero', avatar: origAvatar.url, tierConfigured: false });
  const harness = createWizardDomHarness();
  try {
    harness.mount();
    // wizardDraft.name starts as '' when hero.name === 'Little Hero'
    harness.get('onboarding-edit-hero-btn').click();
    assert.strictEqual(harness.get('onboarding-hero-name-input').value, '', 'Empty name starts empty in edit input');
    harness.get('onboarding-hero-name-input').input('Temporary');
    harness.avatarBtn(unsavedAvatar.url).click();
    harness.get('onboarding-edit-cancel-btn').click();

    assert.ok(harness.html().includes('Little Hero'), 'Back restores empty-string name snapshot (displays Little Hero)');
    assert.ok(!harness.html().includes('Temporary'), 'Temporary name discarded');
    assert.ok(harness.html().includes(origAvatar.label), 'Original avatar restored');

    // Now edit and press Enter to commit
    harness.get('onboarding-edit-hero-btn').click();
    const input = harness.get('onboarding-hero-name-input');
    input.input('Nova');
    input.trigger('keydown', { key: 'Enter' });
    assert.ok(harness.html().includes('data-onboarding-step="tier"'), 'Enter commits and returns to tier step');
    assert.ok(harness.html().includes('Nova'), 'Summary reflects Enter-committed name');
  } finally {
    harness.cleanup();
  }
}
console.log('  ✅ PASS: Requirement 13 — Inline profile edit Back restores draft snapshot on tier/companion for complete & skip; Save & Continue / Enter commit edits');

console.log('\n🎉 ALL ONBOARDING & INLINE PROFILE EDITING TESTS PASSED!\n');
