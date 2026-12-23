import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { registerCatalog } from '../src/state/storeCatalogs.js';
import * as dynamicWaypointsMod from '../src/utils/dynamicWaypoints.js';
import {
  buildAiMicroQuestPayload,
  generateOfflineMicroQuests
} from '../src/services/journeyCoordinator.js';
import { buildFallbackMicroQuests } from '../shared/fallbackMicroQuests.js';
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';

registerCatalog('dynamicWaypoints', dynamicWaypointsMod);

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

console.log('\n🧪 Shared Hero Context Across Micro-Quest Client, Cloud & Fallbacks Verification\n');

// --- 1. Multi-sibling & single-hero buildAiMicroQuestPayload ---
await test('1. buildAiMicroQuestPayload resolves non-selected sibling personalization, avoids hero.age/isEasyMode/state.gameMasteryMap leakage, and keeps full interests separate', () => {
  const olderSibling = {
    id: 'hero_maya',
    name: 'Maya',
    readingLevel: 'independent',
    gameDifficulty: 'hard',
    activePetId: '2',
    interests: ['Coding', 'Space'],
    focusHabits: ['reading_homework']
  };
  const youngerSibling = {
    id: 'hero_leo',
    name: 'Leo\x00!',
    age: 99, // Must be ignored (nonexistent schema field)
    readingLevel: 'pre_reader',
    gameDifficulty: 'easy',
    activePetId: '1',
    interests: ['Dinosaurs\x00!', 'Trains', 'Painting', 'Music', 'Robots', 'Space'],
    focusHabits: ['drinking_water', 'brushing_teeth']
  };

  store.state.heroes = [olderSibling, youngerSibling];
  // Select older sibling so store.isEasyMode() === false
  store.state.selectedHero = olderSibling;
  store.state.parentSettings = {
    ...(store.state.parentSettings || {}),
    tone: 'gentle',
    restrictedTopics: ['spiders'],
    storyControls: { avoidTopics: ['scary monsters', 'spiders'] },
    focusAreas: ['cleaning_toys']
  };
  // Pollute legacy top-level gameMasteryMap with 3 stars on every game to prove it is NOT read
  store.state.gameMasteryMap = {
    phonics_forest: { stars: 3 },
    number_galaxy: { stars: 3 },
    shape_kingdom: { stars: 3 },
    emotion_safari: { stars: 3 },
    science_lab: { stars: 3 },
    counting_castle: { stars: 3 },
    shape_shifter: { stars: 3 },
    rex_reading_rocket: { stars: 3 },
    rex_math_mountain: { stars: 3 },
    rex_read_along: { stars: 3 },
    rex_word_wall: { stars: 3 },
    rex_number_dash: { stars: 3 }
  };
  // Per-hero mastery: Maya mastered phonics_forest & rex_reading_rocket; Leo mastered number_galaxy & counting_castle
  store.state.gameProgress = {
    hero_maya: {
      games: {
        phonics_forest: { stars: 3 },
        rex_reading_rocket: { stars: 3 }
      }
    },
    hero_leo: {
      games: {
        number_galaxy: { stars: 3 },
        counting_castle: { stars: 3 },
        rex_math_mountain: { stars: 3 },
        rex_number_dash: { stars: 3 }
      }
    }
  };
  store.state.taskCompletionLogs = [];
  store.state.dailyJourneyByHero = {};

  assert.equal(store.isEasyMode(), false, 'Sanity check: selectedHero (Maya) is not easy mode');

  const leoPayload = buildAiMicroQuestPayload(store, {
    heroId: 'hero_leo',
    now: new Date(2026, 4, 10, 14, 0)
  });

  assert.equal(leoPayload.heroId, 'hero_leo');
  assert.equal(leoPayload.childName, 'Leo', 'childName sanitized via buildHeroContextPayload');
  assert.equal(leoPayload.readingLevel, 'pre_reader', 'Resolved non-selected sibling readingLevel');
  assert.equal(leoPayload.gameDifficulty, 'easy', 'Resolved non-selected sibling gameDifficulty');
  assert.equal(leoPayload.ageTier, 'toddler', 'ageTier derived from readingLevel/gameDifficulty, not isEasyMode()');
  assert.equal(leoPayload.childAge, 3, 'childAge derived from readingLevel, ignoring hero.age=99');
  assert.deepEqual(
    leoPayload.interests,
    ['Dinosaurs', 'Trains', 'Painting', 'Music', 'Robots', 'Space'],
    'Full sanitized interests preserved in dedicated field without waypoint truncation'
  );
  assert.deepEqual(leoPayload.focusHabits, ['drinking_water', 'brushing_teeth']);
  assert.equal(leoPayload.tone, 'gentle');
  assert.ok(leoPayload.avoidTopics.includes('scary monsters'), 'Includes storyControls avoidTopics');
  assert.ok(leoPayload.avoidTopics.includes('spiders'), 'Includes restrictedTopics');
  assert.ok(
    !leoPayload.focusAreas.includes('Dinosaurs') && !leoPayload.focusAreas.includes('Robots'),
    'Interests are not mixed into focusAreas'
  );
  assert.ok(
    leoPayload.focusAreas.includes('drinking_water') || leoPayload.focusAreas.includes('brushing_teeth'),
    'focusAreas incorporates hero focusHabits'
  );
  assert.ok(
    leoPayload.learningGaps.includes('Phonics & Reading'),
    'Leo keeps Phonics & Reading gap (not leaked from Maya or legacy state.gameMasteryMap)'
  );
  assert.ok(
    !leoPayload.learningGaps.includes('Math & Numbers'),
    'Leo mastered Math & Numbers in per-hero gameProgress so it is not listed as a gap'
  );
});

// --- 2. Offline micro-quests: avoidTopics filtering, scoring, readingLevel tiers ---
await test('2. generateOfflineMicroQuests excludes avoidTopics, scores by focusHabits/learningGaps/interests, and differentiates reading tiers', () => {
  const preReaderRes = generateOfflineMicroQuests({
    heroName: 'Leo',
    readingLevel: 'pre_reader',
    gameDifficulty: 'easy',
    petName: 'Rex',
    petArchetype: 'dino',
    timePhase: 'afternoon',
    focusHabits: ['healthy_meals'],
    learningGaps: ['Math & Numbers'],
    interests: ['Space'],
    avoidTopics: ['dino', 'toys']
  });
  const earlyRes = generateOfflineMicroQuests({
    heroName: 'Sam',
    readingLevel: 'early',
    gameDifficulty: 'medium',
    petName: 'Rex',
    petArchetype: 'dino',
    timePhase: 'afternoon',
    focusHabits: ['healthy_meals'],
    learningGaps: ['Math & Numbers']
  });
  const independentRes = generateOfflineMicroQuests({
    heroName: 'Maya',
    readingLevel: 'independent',
    gameDifficulty: 'hard',
    petName: 'Rex',
    petArchetype: 'dino',
    timePhase: 'afternoon',
    focusHabits: ['healthy_meals'],
    learningGaps: ['Math & Numbers']
  });

  assert.equal(preReaderRes.quests.length, 3);
  assert.equal(earlyRes.quests.length, 3);
  assert.equal(independentRes.quests.length, 3);

  for (const q of preReaderRes.quests) {
    const text = `${q.title} ${q.description} ${q.targetAction} ${q.petCheer}`.toLowerCase();
    assert.ok(!text.includes('dino'), `Blocked topic "dino" leaked into offline quest: ${text}`);
    assert.ok(!text.includes('toys'), `Blocked topic "toys" leaked into offline quest: ${text}`);
  }
  assert.ok(
    preReaderRes.quests.some((q) => q.choreKey === 'healthy_snack'),
    'Prioritizes healthy_meals focusHabit'
  );
  assert.ok(
    preReaderRes.quests.some((q) => q.choreKey === 'math_practice'),
    'Prioritizes Math learningGap'
  );
  assert.ok(
    preReaderRes.quests.some((q) => q.description.includes('Space')),
    'Weaves safe interest into quest description'
  );

  // Differentiated copy across all three reading tiers
  const preTitles = preReaderRes.quests.map((q) => q.title).join('|');
  const earlyTitles = earlyRes.quests.map((q) => q.title).join('|');
  const indTitles = independentRes.quests.map((q) => q.title).join('|');
  assert.notEqual(preTitles, earlyTitles, 'pre_reader and early copy must differ');
  assert.notEqual(earlyTitles, indTitles, 'early and independent copy must differ');
  assert.notEqual(preTitles, indTitles, 'pre_reader and independent copy must differ');
});

// --- 3. Shared buildFallbackMicroQuests: avoidTopics, scoring, readingLevel tiers ---
await test('3. buildFallbackMicroQuests excludes avoidTopics, scores by focusHabits/learningGaps/interests, and differentiates reading tiers', () => {
  const pre = buildFallbackMicroQuests({
    readingLevel: 'pre_reader',
    focusHabits: ['brushing_teeth'],
    learningGaps: ['Math & Numbers'],
    interests: ['Dinosaurs'],
    avoidTopics: ['toys', 'book']
  });
  const early = buildFallbackMicroQuests({
    readingLevel: 'early',
    focusHabits: ['brushing_teeth'],
    learningGaps: ['Math & Numbers']
  });
  const ind = buildFallbackMicroQuests({
    readingLevel: 'independent',
    focusHabits: ['brushing_teeth'],
    learningGaps: ['Math & Numbers']
  });

  assert.equal(pre.quests.length, 3);
  for (const q of pre.quests) {
    const text = `${q.title} ${q.description} ${q.targetAction} ${q.petCheer}`.toLowerCase();
    assert.ok(!text.includes('toys'), `Blocked topic "toys" leaked into fallback quest: ${text}`);
    assert.ok(!text.includes('book'), `Blocked topic "book" leaked into fallback quest: ${text}`);
  }
  assert.ok(pre.quests.some((q) => q.targetAction === 'Brush teeth'), 'Prioritizes brushing_teeth focusHabit');
  assert.ok(pre.quests.some((q) => q.targetAction === 'Practice numbers'), 'Prioritizes Math learningGap');
  assert.ok(pre.quests.some((q) => q.description.includes('Dinosaurs')), 'Weaves child interest');

  assert.notEqual(pre.quests[0].title, early.quests[0].title, 'pre_reader vs early title differs');
  assert.notEqual(early.quests[0].title, ind.quests[0].title, 'early vs independent title differs');
});

// --- 4. Client cloudFunctionsService offline fallback with full buildAiMicroQuestPayload ---
await test('4. cloudFunctionsService.generateDailyMicroQuests falls back cleanly offline using shared hero context payload and respects avoidTopics', async () => {
  const hero = {
    id: 'hero_toddler_offline',
    name: 'Pip',
    readingLevel: 'pre_reader',
    gameDifficulty: 'easy',
    activePetId: '1',
    interests: ['Space'],
    focusHabits: ['healthy_meals']
  };
  store.state.heroes = [hero];
  store.state.selectedHero = hero;
  store.state.parentSettings = {
    ...(store.state.parentSettings || {}),
    restrictedTopics: ['toys', 'dino'],
    storyControls: { avoidTopics: ['toys', 'dino'] }
  };
  const payload = buildAiMicroQuestPayload(store, {
    heroId: hero.id,
    now: new Date(2026, 4, 10, 14, 0)
  });

  const res = await cloudFunctionsService.generateDailyMicroQuests(payload, {
    callableFn: async () => {
      throw new Error('Offline network error');
    }
  });
  assert.equal(res.success, true);
  assert.equal(res.source, 'offline');
  assert.equal(res.quests.length, 3);
  for (const q of res.quests) {
    const text = `${q.title} ${q.description} ${q.targetAction} ${q.petCheer}`.toLowerCase();
    assert.ok(!text.includes('toys'), `Offline fallback must not include blocked topic "toys": ${text}`);
    assert.ok(!text.includes('dino'), `Offline fallback must not include blocked topic "dino": ${text}`);
  }
});

console.log(`\n=============================================`);
console.log(`MICRO-QUEST SHARED HERO CONTEXT RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
