// Verification suite for consolidated first-run setup & starter quest state
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { renderOnboardingWizardModal, resetOnboardingWizardDraft, setOnboardingWizardStepForTest } from '../src/components/OnboardingWizardModal.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';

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

console.log('🧪 Consolidated First-Run Setup & Starter Quest State Verification\n');

await test('LandingAuthModal Create New Household renders 3-option Learning Tier selector with Medium selected by default', () => {
  localStorage.clear();
  store.reloadState();
  store.setHouseholdSetupStep('create');
  const html = renderLandingAuthModal();
  assert.ok(html.includes('data-tier-id="easy"'), 'Renders Easy tier option');
  assert.ok(html.includes('data-tier-id="medium"'), 'Renders Medium tier option');
  assert.ok(html.includes('data-tier-id="hard"'), 'Renders Hard tier option');
  assert.ok(html.includes('data-tier-id="medium"'), 'Medium tier exists');
  assert.match(html, /data-tier-id="medium"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-tier-id="medium"/, 'Medium tier is selected by default');
});

await test('initNewHousehold sets hasCompletedOnboarding=true, onboardingStage=first_quest, gameDifficulty, Rex active, and skips OnboardingWizardModal', async () => {
  localStorage.clear();
  store.reloadState();

  const res = await store.initNewHousehold({
    familyName: 'The Explorer Family',
    childName: 'Leo',
    gameDifficulty: 'easy'
  });

  assert.equal(res.success, true, 'initNewHousehold succeeds');
  const state = store.getState();
  assert.equal(state.selectedHero.name, 'Leo');
  assert.equal(state.selectedHero.gameDifficulty, 'easy');
  assert.equal(state.selectedHero.readingLevel, 'pre_reader');
  assert.equal(state.selectedHero.hasCompletedOnboarding, true);
  assert.equal(state.selectedHero.activePetId, '1');
  assert.equal(state.household.onboardingStage, 'first_quest');
  assert.equal(store.isOnboardingFirstQuest(), true);
  assert.equal(renderOnboardingWizardModal(), '', 'OnboardingWizardModal stays closed after initNewHousehold');

  // Starter Dashboard renders mobile Gold Points chip and accurate seeded tokens
  const starterHtml = renderDashboardView();
  assert.ok(starterHtml.includes('data-purpose="compact-hero-greeting"'), 'Renders Starter Dashboard view');
  assert.ok(starterHtml.includes('id="dash-mobile-points"'), 'Starter Dashboard renders #dash-mobile-points Gold Points chip');
  assert.ok(starterHtml.includes('Gold Points:'), 'Starter Dashboard displays Gold Points label');
  assert.ok(starterHtml.includes('+10 Tokens'), 'Hero Hydration Power-Up shows +10 Tokens');
  assert.ok(starterHtml.includes('+20 Tokens'), 'Tidy Toys & Hero Base shows +20 Tokens');
  assert.ok(starterHtml.includes('+15 Tokens'), 'Morning Toothbrush Quest shows +15 Tokens');

  // BottomNav has 3 tabs and TopHeader hides Hero HQ during first_quest
  const navHtml = renderBottomNav();
  assert.equal((navHtml.match(/class="nav-tab-btn/g) || []).length, 3);
  const headerHtml = renderTopHeader();
  assert.ok(!headerHtml.includes('id="header-hero-hq-btn"'));
});

await test('All four starter habits display exact seeded token values on full dashboard and pay exact amounts with numeric coinsAwarded', async () => {
  localStorage.clear();
  store.reloadState();
  await store.initNewHousehold({ familyName: 'The Hero Family', childName: 'Leo', gameDifficulty: 'medium' });

  const state = store.getState();
  const expectedCoins = {
    brush_teeth_am: 15,
    brush_teeth_pm: 15,
    clean_toys: 20,
    drink_water: 10
  };
  for (const [id, coins] of Object.entries(expectedCoins)) {
    const habit = state.habitIslands.find((h) => h.id === id);
    assert.ok(habit, `Starter habit ${id} exists`);
    assert.equal(habit.coins, coins, `Starter habit ${id} seeded with coins=${coins}`);
    assert.ok(Number.isFinite(habit.xp), `Starter habit ${id} seeded with numeric xp`);
    assert.ok(Number.isFinite(habit.sparks), `Starter habit ${id} seeded with numeric sparks`);
  }

  // Unlock full dashboard to inspect all 4 starter habits
  store.completeOnboarding({ save: false });
  const fullDashHtml = renderDashboardView();
  assert.ok(fullDashHtml.includes('+15 Tokens'), 'Full dashboard shows +15 Tokens');
  assert.ok(fullDashHtml.includes('+20 Tokens'), 'Full dashboard shows +20 Tokens');
  assert.ok(fullDashHtml.includes('+10 Tokens'), 'Full dashboard shows +10 Tokens');
  assert.ok(!fullDashHtml.includes('+0 Tokens'), 'Full dashboard never shows +0 Tokens for starter habits');

  // Complete clean_toys (+20) and verify exact base payout + pet gear buff & numeric coinsAwarded in taskCompletionLogs
  const stateBefore = store.getState();
  const beforeCoins = stateBefore.selectedHero.coins;
  const petBuffs = store.getActivePetGearBuffs(stateBefore.selectedHero.activePetId);
  const expectedBonus = petBuffs.coin_boost > 0 ? Math.ceil(20 * (petBuffs.coin_boost / 100)) : 0;
  store.toggleHabitIsland('clean_toys');
  const afterCoins = store.getState().selectedHero.coins;
  assert.equal(afterCoins - beforeCoins, 20 + expectedBonus, `Completing clean_toys awards 20 base tokens (+${expectedBonus} pet gear buff)`);
  const latestLog = store.getState().taskCompletionLogs[0];
  assert.equal(latestLog.taskId, 'clean_toys');
  assert.equal(latestLog.coinsAwarded, 20 + expectedBonus, `taskCompletionLogs records numeric coinsAwarded=${20 + expectedBonus}`);
  assert.equal(typeof latestLog.coinsAwarded, 'number');

  // Completing drink_water (+10) awards 10 base tokens (+ pet gear buff) and logs numeric coinsAwarded
  const waterBuffs = store.getActivePetGearBuffs(store.getState().selectedHero.activePetId);
  const expectedWaterBonus = waterBuffs.coin_boost > 0 ? Math.ceil(10 * (waterBuffs.coin_boost / 100)) : 0;
  const beforeWater = store.getState().selectedHero.coins;
  store.toggleHabitIsland('drink_water');
  assert.equal(store.getState().selectedHero.coins - beforeWater, 10 + expectedWaterBonus, `Completing drink_water awards 10 base tokens (+${expectedWaterBonus} pet gear buff)`);
  assert.equal(store.getState().taskCompletionLogs[0].coinsAwarded, 10 + expectedWaterBonus, `taskCompletionLogs records numeric coinsAwarded=${10 + expectedWaterBonus}`);
});

await test('Legacy saved habits with tokens instead of coins normalize on loadState and toggleHabitIsland', () => {
  localStorage.clear();
  const legacySave = {
    household: { syncCode: 'HERO-LEG12345', name: 'Legacy Family', onboardingStage: 'completed' },
    selectedHero: { id: 'hero_1', name: 'Leo', coins: 0, tokens: 0, points: 0, xp: 0, level: 1, hasCompletedOnboarding: true, activePetId: '1', unlockedPetIds: ['1'] },
    heroes: [{ id: 'hero_1', name: 'Leo', coins: 0, tokens: 0, points: 0, xp: 0, level: 1, hasCompletedOnboarding: true, activePetId: '1', unlockedPetIds: ['1'] }],
    habitIslands: [
      { id: 'clean_toys', title: 'Tidy Toys & Hero Base', subtitle: 'Put toys away', icon: 'toys', points: 2, tokens: 20 }
    ]
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacySave));
  store.reloadState();

  const normalized = store.getState().habitIslands.find((h) => h.id === 'clean_toys');
  assert.equal(normalized.coins, 20, 'loadState normalizes legacy tokens->coins');

  store.toggleHabitIsland('clean_toys');
  assert.equal(store.getState().selectedHero.coins, 20, 'toggleHabitIsland pays normalized 20 tokens');
  assert.equal(store.getState().taskCompletionLogs[0].coinsAwarded, 20, 'coinsAwarded is numeric 20, not undefined');
});

await test('OnboardingWizardModal omits the 14 optional interest/focus chips and does not bypass household first_quest stage', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');

  resetOnboardingWizardDraft();
  setOnboardingWizardStepForTest(2);
  const step2Html = renderOnboardingWizardModal();
  assert.ok(!step2Html.includes('onboarding-interest-chip'), 'Wizard Step 2 omits interest chips');
  assert.ok(!step2Html.includes('onboarding-habit-chip'), 'Wizard Step 2 omits focus habit chips');

  // Completing wizard for a hero marks hero complete without bypassing first_quest
  store.completeOnboarding({ name: 'Milo', gameDifficulty: 'medium', petId: '1' });
  assert.equal(store.getState().selectedHero.hasCompletedOnboarding, true);
  assert.equal(store.getOnboardingStage(), 'first_quest', 'Wizard completion preserves active first_quest stage');
});

await test('skipOnboarding explicitly transitions household.onboardingStage to completed and unlocks 5 tabs + Hero HQ', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');

  store.skipOnboarding({ name: 'Sam' });
  assert.equal(store.getState().selectedHero.hasCompletedOnboarding, true);
  assert.equal(store.getOnboardingStage(), 'completed');

  const navHtml = renderBottomNav();
  assert.equal((navHtml.match(/class="nav-tab-btn/g) || []).length, 5, 'BottomNav unlocks all 5 tabs after skipOnboarding');
  const headerHtml = renderTopHeader();
  assert.ok(headerHtml.includes('id="header-hero-hq-btn"'), 'TopHeader unlocks Hero HQ button after skipOnboarding');
});

await test('hydrateFromCloud syncs onboardingStage and defaults existing cloud households with heroes/history to completed', () => {
  localStorage.clear();
  store.reloadState();
  assert.equal(store.getOnboardingStage(), 'first_quest');

  store.hydrateFromCloud({
    householdName: 'Synced Family',
    syncCode: 'HERO-SYNC9999',
    heroes: [
      { id: 'hero_1', name: 'Maya', coins: 25, activePetId: '1', unlockedPetIds: ['1'], hasChosenStarterPet: true, gameDifficulty: 'medium' }
    ]
  });

  assert.equal(store.getOnboardingStage(), 'completed', 'Hydrated existing household defaults to completed');
  const navHtml = renderBottomNav();
  assert.equal((navHtml.match(/class="nav-tab-btn/g) || []).length, 5, 'Linked device immediately receives all 5 BottomNav tabs');
  const headerHtml = renderTopHeader();
  assert.ok(headerHtml.includes('id="header-hero-hq-btn"'), 'Linked device immediately receives Hero HQ shortcut');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} first-run setup & starter quest check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All first-run setup & starter quest checks passed');
process.exit(0);
