/**
 * verify_inline_child_pickers_and_habit_cap.mjs
 * Verifies:
 * 1. Multi-child Story Controls renders inline child selector pills in Bedtime Storybook Narrator Voice,
 *    updates displayed voice + custom companions per child without mutating state.selectedHero,
 *    and saves each child's narrator voice independently.
 * 2. Multi-child AI Coaching & Reports under All Kids renders inline target-child pills and live
 *    active focus-habit count out of 6, updating applied states per child without mutating state.selectedHero.
 * 3. At 6 focus habits, unapplied Recommended Focus Habits buttons are disabled with an inline limit notice,
 *    and invoking the click handler at cap surfaces inline feedback without silently truncating focusHabits.
 * 4. Single-child households hide both multi-child pill bars while keeping the 6-habit cap indicator & notice.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store } from '../src/state/store.js';
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  setSelectedAnalyticsKidIdForTest,
  resetParentAnalyticsErrorStateForTest
} from '../src/views/ParentPortalView.js';

console.log('🧪 Running Inline Child Pickers & Focus-Habit Cap Verification...\n');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(`     ${err?.stack || err}`);
    failed++;
  }
}

const flushMicrotasks = async (ticks = 6) => {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
};

function renderAndBind() {
  const html = renderParentPortalView();
  document.body.setMockHtml(html);
  attachParentPortalListeners();
  return html;
}

const origGetParentInsights = cloudFunctionsService.getParentInsights;
const origUpdateCompanionSettings = cloudFunctionsService.updateCompanionSettings;

async function run() {
  cloudFunctionsService.updateCompanionSettings = async () => ({ status: 'local' });

  // Setup multi-child household: Sky (active in Kid Mode) & Maya
  store.state.heroes = [
    {
      id: 'hero_sky',
      name: 'Sky',
      age: 6,
      avatar: 'dino',
      coins: 40,
      focusHabits: ['brushing_teeth', 'cleaning_toys'],
      equippedPetId: 'rex'
    },
    {
      id: 'hero_maya',
      name: 'Maya',
      age: 8,
      avatar: 'astronaut',
      coins: 55,
      focusHabits: ['brushing_teeth', 'reading_homework', 'bedtime_rest', 'cleaning_toys', 'healthy_meals', 'extra_kindness'],
      equippedPetId: 'stego'
    }
  ];
  store.state.selectedHero = store.state.heroes[0];
  store.state.customPets = [
    {
      id: 'custom_sky_pet',
      name: 'Sky Rocket',
      shortName: 'Sky Rocket',
      archetype: 'mech',
      emoji: '🤖',
      isCustom: true,
      targetChildProfile: 'hero_sky'
    },
    {
      id: 'custom_maya_pet',
      name: 'Maya Star',
      shortName: 'Maya Star',
      archetype: 'mystic',
      emoji: '🦄',
      isCustom: true,
      targetChildProfile: 'hero_maya'
    }
  ];
  store.state.parentSettings = {
    ...(store.state.parentSettings || {}),
    bedtimeNarratorPetIdByHero: {
      hero_sky: 'stego',
      hero_maya: 'rex'
    }
  };

  // 1. Story Controls inline child picker & per-child voice isolation
  await test('Story Controls renders inline child pills, switches narrator voice & custom pets locally, and never mutates state.selectedHero', async () => {
    setActiveAdminTab('story');
    let html = renderAndBind();

    assert.ok(html.includes('id="bedtime-narrator-kid-pill-bar"'), 'Multi-child household must render narrator child pill bar');
    assert.ok(html.includes("Sky's stories aloud"), 'Initially defaults to active child Sky');
    assert.ok(html.includes('data-bedtime-voice-pet-id="custom_sky_pet"'), 'Shows Sky custom companion initially');
    assert.ok(!html.includes('data-bedtime-voice-pet-id="custom_maya_pet"'), 'Does not show Maya custom companion while Sky is selected');

    // Switch inline pill to Maya
    const mayaPill = Array.from(document.querySelectorAll('.bedtime-narrator-kid-pill'))
      .find((el) => el.getAttribute('data-bedtime-narrator-hero-id') === 'hero_maya');
    assert.ok(mayaPill, 'Must find Maya narrator pill');
    assert.ok(mayaPill.className.includes('min-h-[44px]'), 'Narrator child pill must maintain >=44px touch target');
    mayaPill.click();

    // Kid Mode active hero must remain Sky
    assert.strictEqual(store.state.selectedHero.id, 'hero_sky', 'Switching narrator child pill must NOT mutate state.selectedHero');

    html = renderAndBind();
    assert.ok(html.includes("Maya's stories aloud"), 'Subtitle updates to Maya after clicking Maya pill');
    assert.ok(html.includes('data-bedtime-voice-hero-id="hero_maya"'), 'Voice buttons bind to Maya heroId');
    assert.ok(html.includes('data-bedtime-voice-pet-id="custom_maya_pet"'), 'Shows Maya custom companion after switching');
    assert.ok(!html.includes('data-bedtime-voice-pet-id="custom_sky_pet"'), 'Hides Sky custom companion after switching to Maya');

    // Pick built-in pet id '2' voice for Maya
    const pet2Btn = Array.from(document.querySelectorAll('.bedtime-voice-select-btn'))
      .find((el) => el.getAttribute('data-bedtime-voice-pet-id') === '2');
    assert.ok(pet2Btn, 'Must find built-in pet id 2 voice button');
    pet2Btn.click();

    assert.strictEqual(store.getBedtimeNarratorPetId('hero_maya'), '2', 'Maya narrator voice saved independently');
    assert.strictEqual(store.getBedtimeNarratorPetId('hero_sky'), 'stego', 'Sky narrator voice remains untouched');
    assert.strictEqual(store.state.selectedHero.id, 'hero_sky', 'Kid Mode selectedHero remains Sky after saving Maya voice');
  });

  // 2. AI Coaching Recommended Focus Habits under All Kids: inline child pills + count + applying + 6-habit cap
  await test('Recommended Focus Habits under All Kids renders inline child pills, updates applied states, and enforces 6-habit cap', async () => {
    resetParentAnalyticsErrorStateForTest();
    setActiveAdminTab('reports');
    setSelectedAnalyticsKidIdForTest('all');

    cloudFunctionsService.getParentInsights = async () => ({
      insights: {
        executiveSummary: 'Strong week across the family.',
        praiseHighlights: ['Consistent brushing'],
        habitFocusAreas: ['Brushing Teeth', 'Drinking Water'],
        parentTips: ['Celebrate small wins'],
        recommendedReward: 'Family picnic'
      }
    });

    renderAndBind();
    const genBtn = document.getElementById('admin-generate-insights-btn');
    assert.ok(genBtn, 'Generate AI Insights button should be present');
    genBtn.click();
    await flushMicrotasks();

    let html = renderAndBind();
    assert.ok(html.includes('id="insights-focus-kid-pill-bar"'), 'All Kids multi-child insights must render inline focus child pills');
    assert.ok(html.includes('2 / 6 focus habits'), 'Shows Sky active habit count (2 / 6 focus habits)');
    assert.ok(!html.includes('id="insights-focus-habit-limit-notice"'), 'Must not show limit notice when child has 2 / 6 habits');

    // Switch inline pill to Maya (who has 6 / 6 focus habits, missing drinking_water)
    const mayaFocusPill = Array.from(document.querySelectorAll('.insights-focus-kid-pill'))
      .find((el) => el.getAttribute('data-insights-focus-hero-id') === 'hero_maya');
    assert.ok(mayaFocusPill, 'Must find Maya inline focus pill');
    assert.ok(mayaFocusPill.className.includes('min-h-[44px]'), 'Focus child pill must maintain >=44px touch target');
    mayaFocusPill.click();

    assert.strictEqual(store.state.selectedHero.id, 'hero_sky', 'Switching insights focus child pill must NOT mutate state.selectedHero');

    html = renderAndBind();
    assert.ok(html.includes('6 / 6 focus habits'), 'Shows Maya active habit count (6 / 6 focus habits)');
    assert.ok(html.includes('id="insights-focus-habit-limit-notice"'), 'Must render inline 6-habit limit notice for Maya');
    assert.ok(html.includes('Family &amp; Habits') || html.includes('Family & Habits'), 'Limit notice explains how to free a slot in Family & Habits');

    const waterBtn = Array.from(document.querySelectorAll('.insights-apply-habit-btn'))
      .find((el) => el.getAttribute('data-habit-slug') === 'drinking_water');
    const brushBtn = Array.from(document.querySelectorAll('.insights-apply-habit-btn'))
      .find((el) => el.getAttribute('data-habit-slug') === 'brushing_teeth');
    assert.ok(waterBtn, 'Must find Drinking Water habit button');
    assert.ok(brushBtn, 'Must find Brushing Teeth habit button');
    assert.strictEqual(waterBtn.getAttribute('data-hero-id'), 'hero_maya', 'Habit button targets Maya');
    assert.ok(waterBtn.disabled || waterBtn.getAttribute('aria-disabled') === 'true', 'Unapplied habit button must be disabled at 6-habit cap');
    assert.ok(!brushBtn.disabled && brushBtn.getAttribute('aria-disabled') !== 'true', 'Already-applied habit button remains non-disabled');

    // Even if click handler is invoked programmatically at cap, focusHabits must not be mutated or silently truncated
    const mayaBefore = [...store.state.heroes[1].focusHabits];
    waterBtn.click();
    await flushMicrotasks();
    assert.deepStrictEqual(store.state.heroes[1].focusHabits, mayaBefore, 'Click handler at 6-habit cap must not mutate or silently truncate focusHabits');

    // Switch back to Sky and apply Drinking Water (2 -> 3)
    const skyFocusPill = Array.from(document.querySelectorAll('.insights-focus-kid-pill'))
      .find((el) => el.getAttribute('data-insights-focus-hero-id') === 'hero_sky');
    assert.ok(skyFocusPill, 'Must find Sky inline focus pill');
    skyFocusPill.click();

    html = renderAndBind();
    const skyWaterBtn = Array.from(document.querySelectorAll('.insights-apply-habit-btn'))
      .find((el) => el.getAttribute('data-habit-slug') === 'drinking_water');
    assert.ok(skyWaterBtn && !skyWaterBtn.disabled && skyWaterBtn.getAttribute('aria-disabled') !== 'true', 'Unapplied habit button for Sky (2/6) must be enabled');
    skyWaterBtn.click();
    await flushMicrotasks();

    assert.ok(store.state.heroes[0].focusHabits.includes('drinking_water'), 'Drinking Water applied to Sky');
    assert.strictEqual(store.state.heroes[0].focusHabits.length, 3, 'Sky now has 3 focus habits');
    html = renderAndBind();
    assert.ok(html.includes('3 / 6 focus habits'), 'Habit count updates to 3 / 6 focus habits');
  });

  // 3. Single-child household hides redundant multi-child pills, keeps 6-habit cap indicator
  await test('Single-child household hides both multi-child pill bars while keeping 6-habit cap indicator & notice', async () => {
    store.state.heroes = [
      {
        id: 'hero_maya',
        name: 'Maya',
        age: 8,
        avatar: 'astronaut',
        coins: 55,
        focusHabits: ['brushing_teeth', 'reading_homework', 'bedtime_rest', 'cleaning_toys', 'healthy_meals', 'extra_kindness'],
        equippedPetId: 'stego'
      }
    ];
    store.state.selectedHero = store.state.heroes[0];

    setActiveAdminTab('story');
    const storyHtml = renderAndBind();
    assert.ok(!storyHtml.includes('id="bedtime-narrator-kid-pill-bar"'), 'Single-child Story Controls must hide narrator child pill bar');
    assert.ok(storyHtml.includes("Maya's stories aloud"), 'Single-child Story Controls still references Maya');

    setActiveAdminTab('reports');
    setSelectedAnalyticsKidIdForTest('all');
    const reportsHtml = renderAndBind();
    assert.ok(!reportsHtml.includes('id="insights-focus-kid-pill-bar"'), 'Single-child AI Coaching must hide inline focus child pill bar');
    assert.ok(reportsHtml.includes('6 / 6 focus habits'), 'Single-child AI Coaching still displays 6 / 6 focus habits');
    assert.ok(reportsHtml.includes('id="insights-focus-habit-limit-notice"'), 'Single-child AI Coaching still displays 6-habit limit notice');
  });

  // Restore stubs
  cloudFunctionsService.getParentInsights = origGetParentInsights;
  cloudFunctionsService.updateCompanionSettings = origUpdateCompanionSettings;

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
  process.exit(process.exitCode || 0);
}

run().catch((err) => {
  console.error('❌ Test suite crashed:', err);
  process.exit(1);
});
