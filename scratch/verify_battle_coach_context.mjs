import './setup_mock_env.js';
import assert from 'assert';
import fs from 'fs';
import { store } from '../src/state/store.js';
import { getBattleCoachAdvice } from '../src/services/heroAgentService.js';

console.log('🧪 Verifying Battle Coach Companion, Hero, and Boss Context...\n');

// 1. Verify BattleView passes resolved boss from getBattleBoss(selectedBossId)
const battleViewSrc = fs.readFileSync('src/views/BattleView.js', 'utf8');
assert.ok(
  battleViewSrc.includes('const activeBoss = getBattleBoss(selectedBossId);'),
  'BattleView must resolve activeBoss via getBattleBoss(selectedBossId)'
);
assert.ok(
  battleViewSrc.includes(
    'getBattleCoachAdvice(selectedBossId, hpPercent, activeQuad.number, micCadenceScore, getActiveCombatWeapon().id, null, activeBoss)'
  ),
  'BattleView must pass resolved activeBoss to getBattleCoachAdvice'
);
console.log('  ✅ PASS: BattleView resolves and passes activeBoss to getBattleCoachAdvice');

// Save original store state and fetch
const originalFetch = globalThis.fetch;
const originalState = structuredClone(store.state);
const originalGetActivePet = store.getActivePet;
const originalGetCompanionRules = store.getCompanionRules;
const originalGetStoryControls = store.getStoryControls;

try {
  // Set up an 8-year-old independent reader with a non-Rex companion and parent rules
  store.state.household = { id: 'HOUSE_TEST_COACH', syncCode: 'HOUSE_TEST_COACH' };
  store.state.selectedHero = {
    ...store.state.selectedHero,
    id: 'hero_maya',
    name: 'Maya',
    activePetId: '5',
    gameDifficulty: 'hard',
    readingLevel: 'independent',
    interests: ['Space', 'Robotics'],
    focusHabits: ['brushing_teeth'],
  };
  store.state.parentSettings = {
    ...(store.state.parentSettings || {}),
    companionTone: 'focused',
    storyAvoidTopics: ['spiders'],
  };
  store.getStoryControls = () => ({ avoidTopics: ['spiders'] });
  store.getCompanionRules = () => ({
    companionEnabled: true,
    bedtimeHour: 23,
    maxDailyTurns: 999,
    tone: 'focused',
    focusAreas: ['brushing_teeth'],
    restrictedTopics: ['clowns'],
  });
  store.getActivePet = () => ({
    id: '5',
    name: 'Luna the Moon Owl',
    shortName: 'Luna',
    species: 'Owl',
    isCustom: false,
  });

  const customBoss = {
    id: 'ai_boss_frosty',
    name: 'Frosty Soda Wizard',
    title: 'Fizzy Ice Sorcerer',
    shieldName: 'Root Beer Frost Wall',
    attackName: 'Carbonated Slush Storm',
    weakness: 'Turbo Circle Scrub',
    description: 'Freezes molars with fizzy soda spells.',
    isParentCrafted: true,
    isCustomAI: true,
  };

  let capturedBody = null;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/api/rex/battle-coach')) {
      capturedBody = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          coach_text: 'Luna says: Counter Frosty Soda Wizard with rapid circles, Maya!',
          suggested_move: 'foam_blast',
          target_quadrant: 2,
          urgency: 'normal',
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const res = await getBattleCoachAdvice(
    customBoss.id,
    45,
    2,
    92,
    'sonic_foam_cannon',
    null,
    customBoss
  );

  assert.ok(capturedBody, 'Expected POST /api/rex/battle-coach request body');
  assert.strictEqual(capturedBody.petId, '5');
  assert.strictEqual(capturedBody.activePet, undefined, 'Built-in pet should keep payload compact');
  assert.strictEqual(capturedBody.heroContext.gameDifficulty, 'hard');
  assert.strictEqual(capturedBody.heroContext.readingLevel, 'independent');
  assert.deepStrictEqual(capturedBody.heroContext.interests, ['Space', 'Robotics']);
  assert.deepStrictEqual(capturedBody.heroContext.focusHabits, ['brushing_teeth']);
  assert.strictEqual(capturedBody.heroContext.tone, 'focused');
  assert.ok(capturedBody.heroContext.avoidTopics.includes('spiders'));
  assert.ok(capturedBody.heroContext.avoidTopics.includes('clowns'));
  assert.strictEqual(capturedBody.bossMeta.name, 'Frosty Soda Wizard');
  assert.strictEqual(capturedBody.bossMeta.attackName, 'Carbonated Slush Storm');
  assert.strictEqual(capturedBody.bossMeta.shieldName, 'Root Beer Frost Wall');
  assert.strictEqual(capturedBody.bossMeta.isCustom, true);
  assert.ok(res.coach_text.includes('Luna'));
  console.log('  ✅ PASS: getBattleCoachAdvice sends companion, hero personalization, and custom bossMeta');

  // 2. Verify custom pet fields are attached when activePet.isCustom === true
  store.getActivePet = () => ({
    id: 'custom_pet_star',
    name: 'Starlight Dragon',
    shortName: 'Starlight',
    archetype: 'dragon',
    backstory: 'Guards shiny smiles in orbit',
    assignedHabit: 'Brushing Teeth',
    customVoiceLines: ['Sparkle boost!', 'Shine bright!', 'Third line trimmed'],
    isCustom: true,
  });
  capturedBody = null;
  await getBattleCoachAdvice(customBoss.id, 60, 1, 88, 'laser_toothbrush', null, customBoss);
  assert.strictEqual(capturedBody.petId, 'custom_pet_star');
  assert.strictEqual(capturedBody.activePet.isCustom, true);
  assert.strictEqual(capturedBody.activePet.name, 'Starlight Dragon');
  assert.strictEqual(capturedBody.activePet.shortName, 'Starlight');
  assert.strictEqual(capturedBody.activePet.customVoiceLines.length, 2);
  console.log('  ✅ PASS: getBattleCoachAdvice attaches compact custom pet fields');

  // 3. Verify guardTextField uses active companion name instead of hardcoded 'Rex'
  store.getActivePet = () => ({
    id: '5',
    name: 'Luna the Moon Owl',
    shortName: 'Luna',
    isCustom: false,
  });
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      coach_text: 'Watch out for spiders and zombies!',
      suggested_move: 'bubble_shield',
      target_quadrant: 3,
      urgency: 'normal',
    }),
  });
  // Run across multiple seeds/timestamps until a pet-named line is picked or assert no Rex ever appears
  const RealDateNow = Date.now;
  let sawLuna = false;
  try {
    for (const seed of [0, 1, 2, 3]) {
      Date.now = () => seed;
      const blocked = await getBattleCoachAdvice('sugar_bandit', 50, 3, 75, 'laser_toothbrush');
      assert.ok(!/spiders|zombies/i.test(blocked.coach_text), 'Blocked topic must not appear');
      assert.ok(!/\bRex\b/i.test(blocked.coach_text), `Must not hardcode Rex: got "${blocked.coach_text}"`);
      if (blocked.coach_text.includes('Luna')) sawLuna = true;
    }
  } finally {
    Date.now = RealDateNow;
  }
  assert.ok(sawLuna, 'guardTextField must pass active companion name (Luna) to safeCompanionLine');
  console.log('  ✅ PASS: guardTextField receives active companion name instead of Rex');

  // 4. Verify offline fallback uses active companion name, under 15 words, no Rex
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  const offline = await getBattleCoachAdvice('fizz_serpent', 40, 4, 70, 'laser_toothbrush');
  assert.ok(offline.coach_text.includes('Luna'), `Fallback must include Luna: "${offline.coach_text}"`);
  assert.ok(offline.coach_text.includes('Maya'), `Fallback must include Maya: "${offline.coach_text}"`);
  assert.ok(!/\bRex\b/i.test(offline.coach_text), `Fallback must not mention Rex: "${offline.coach_text}"`);
  assert.ok(
    offline.coach_text.trim().split(/\s+/).length < 15,
    `Fallback must be under 15 words: "${offline.coach_text}"`
  );
  console.log(`  ✅ PASS: Offline fallback uses active companion (${offline.coach_text})`);
} finally {
  globalThis.fetch = originalFetch;
  store.state = originalState;
  store.getActivePet = originalGetActivePet;
  store.getCompanionRules = originalGetCompanionRules;
  store.getStoryControls = originalGetStoryControls;
}

console.log('\n🎉 ALL BATTLE COACH CONTEXT VERIFICATIONS PASSED!\n');
