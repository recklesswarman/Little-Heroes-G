import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { ADVENTURE_GAMES, selectAdaptiveGameChallenges, createAdaptiveGameSession } from '../src/data/learningGamesData.js';
import { GRADE_LEVEL_GAMES, STANDARD_DESCRIPTIONS } from '../src/data/gradeLevelSkillsData.js';
import { READ_ALONG_CHALLENGES } from '../src/data/readAlongData.js';
import {
  createEmptyHeroProgress,
  recordSkillAttempt,
  selectAdaptiveChallenges,
  createAdaptiveSession,
  getRecommendedNextQuest,
  MATH_SIM_STANDARDS
} from '../src/services/adaptiveMasteryEngine.js';
import {
  formatCompanionText,
  formatCompanionHtml,
  personalizeChallenge,
  resolveOfflinePersonalization,
  resolveOfflinePersonalizationFromStore,
  isChallengeSafe
} from '../src/services/offlinePersonalization.js';
import { renderWorldAdventureMapView, attachWorldAdventureMapListeners, resetSession as resetWorldMapSession } from '../src/views/WorldAdventureMapView.js';
import { MATH_QUICK_CHECKS } from '../src/data/mathQuickChecks.js';
import { getActiveMathCheckPrompt, renderMathLabView, resetSession as resetMathLabSession } from '../src/views/MathLabView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

const LUNA_PET = { id: 'custom_luna', name: 'Luna the Moon Bunny', shortName: 'Luna', emoji: '🐰', isCustom: true };
const COSMOS_PET = { id: '12', name: 'Cosmos the Star Dragon', shortName: 'Cosmos', emoji: '🌌' };
const NOW = 1_760_000_000_000;

console.log('\n--- 1. Companion token resolution & zero hardcoded Sparky/Rex leaks ---');

test('static data banks contain zero hardcoded Sparky or Rex strings', () => {
  for (const game of ADVENTURE_GAMES) {
    assert.ok(!/\b(Sparky|Rex)\b/.test(game.title || ''), `Game title should not hardcode Sparky/Rex: ${game.title}`);
    assert.ok(!/\b(Sparky|Rex)\b/.test(game.desc || ''), `Game desc should not hardcode Sparky/Rex: ${game.desc}`);
    for (const tier of ['easy', 'medium', 'hard']) {
      for (const ch of (game.challengesByDifficulty?.[tier] || [])) {
        const combined = [ch.question, ch.hint, ch.sentence, ...(ch.options || [])].filter(Boolean).join(' ');
        assert.ok(!/\b(Sparky|Rex)\b/.test(combined), `Challenge in ${game.id}/${tier} should not hardcode Sparky/Rex: ${combined}`);
      }
    }
  }
});

test('formatCompanionText & formatCompanionHtml handle standard pets, s-ending possessives, and XSS escaping', () => {
  assert.equal(formatCompanionText('{{companionPossessive}} Reading Rocket', LUNA_PET), "Luna's Reading Rocket");
  assert.equal(formatCompanionText('{{companionPossessive}} Reading Rocket', COSMOS_PET), "Cosmos' Reading Rocket");
  assert.equal(formatCompanionText('Read to {{companion}}! {{companionEmoji}}', LUNA_PET), 'Read to Luna! 🐰');

  const xssPet = { name: '<script>alert(1)</script>', shortName: '<script>alert(1)</script>', emoji: '🐾' };
  const html = formatCompanionHtml('{{companionPossessive}} Number Dash', xssPet);
  assert.ok(!html.includes('<script>'), 'formatCompanionHtml escapes script tags');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;\'s Number Dash'));
});

test('all rendered challenges, hints, sentences, and quest titles replace companion tokens without Sparky/Rex when Luna is active', () => {
  const rec = getRecommendedNextQuest(ADVENTURE_GAMES, 'medium', createEmptyHeroProgress(), {}, {
    now: NOW,
    activePet: LUNA_PET
  });
  for (const realm of rec.realms) {
    assert.ok(!realm.title.includes('{{'), `Realm title has unresolved token: ${realm.title}`);
    assert.ok(!/\b(Sparky|Rex)\b/.test(realm.title), `Realm title leaks Sparky/Rex: ${realm.title}`);
  }
  const readingRocket = rec.realms.find((r) => r.gameId === 'rex_reading_rocket');
  assert.equal(readingRocket.title, "Luna's Reading Rocket");

  for (const game of ADVENTURE_GAMES) {
    for (const tier of ['easy', 'medium', 'hard']) {
      const selected = selectAdaptiveChallenges(game, tier, createEmptyHeroProgress(), {
        now: NOW,
        rng: () => 0.4,
        activePet: LUNA_PET
      });
      for (const ch of selected) {
        const text = [ch.question, ch.hint, ch.sentence, ...(ch.options || [])].filter(Boolean).join(' ');
        assert.ok(!text.includes('{{'), `Unresolved token in ${game.id}/${tier}: ${text}`);
        assert.ok(!/\b(Sparky|Rex)\b/.test(text), `Leaked Sparky/Rex in ${game.id}/${tier}: ${text}`);
      }
    }
  }
});

test('static challenge arrays are never mutated in place by selectAdaptiveChallenges or personalizeChallenge', () => {
  const phonics = ADVENTURE_GAMES.find((g) => g.id === 'phonics_forest');
  const snapshotBefore = JSON.stringify(phonics.challengesByDifficulty.easy);
  const readAlongBefore = JSON.stringify(READ_ALONG_CHALLENGES.medium);

  selectAdaptiveGameChallenges(phonics, 'easy', createEmptyHeroProgress(), {
    now: NOW,
    avoidTopics: ['dragons', 'animals'],
    interests: ['space'],
    activePet: LUNA_PET
  });
  personalizeChallenge(READ_ALONG_CHALLENGES.medium[2], LUNA_PET);

  assert.equal(JSON.stringify(phonics.challengesByDifficulty.easy), snapshotBefore, 'phonics_forest static array must not be mutated');
  assert.equal(JSON.stringify(READ_ALONG_CHALLENGES.medium), readAlongBefore, 'READ_ALONG_CHALLENGES static array must not be mutated');
});

console.log('\n--- 2. Blocked topics filtering & non-destructive interest boosting ---');

test('selectAdaptiveChallenges excludes prompts matching avoidTopics (dragons, dinosaurs, bugs)', () => {
  const phonics = ADVENTURE_GAMES.find((g) => g.id === 'phonics_forest');
  const readAlong = GRADE_LEVEL_GAMES.find((g) => g.id === 'rex_read_along');
  const blocked = ['dragons', 'dinosaurs', 'bugs'];

  for (const tier of ['easy', 'medium', 'hard']) {
    const phonicsSelected = selectAdaptiveChallenges(phonics, tier, createEmptyHeroProgress(), {
      now: NOW,
      avoidTopics: blocked,
      activePet: LUNA_PET
    });
    assert.ok(phonicsSelected.length > 0, `phonics/${tier} returns safe challenges`);
    for (const ch of phonicsSelected) {
      assert.ok(isChallengeSafe(ch, blocked), `phonics/${tier} excluded blocked topic: ${ch.question}`);
    }

    const raSelected = selectAdaptiveChallenges(readAlong, tier, createEmptyHeroProgress(), {
      now: NOW,
      avoidTopics: blocked,
      activePet: LUNA_PET
    });
    assert.ok(raSelected.length > 0, `read_along/${tier} returns safe challenges`);
    for (const ch of raSelected) {
      assert.ok(isChallengeSafe(ch, blocked), `read_along/${tier} excluded blocked topic: ${ch.sentence}`);
    }
  }
});

test('createAdaptiveSession excludes avoidTopics during stretch promotion and step-down', () => {
  const customGame = {
    id: 'test_safety_stretch',
    title: '{{companionPossessive}} Test Quest',
    subject: 'Reading',
    challengesByDifficulty: {
      easy: [
        { standard: 'RF.K.1.d', question: 'Easy safe 1 with {{companion}}', options: ['A', 'B', 'C'], answer: 0, hint: 'Hint 1' },
        { standard: 'RF.K.1.d', question: 'Easy safe 2', options: ['A', 'B', 'C'], answer: 0, hint: 'Hint 2' },
        { standard: 'RF.K.1.d', question: 'Easy safe 3', options: ['A', 'B', 'C'], answer: 0, hint: 'Hint 3' },
        { standard: 'RF.K.1.d', question: 'Easy safe 4', options: ['A', 'B', 'C'], answer: 0, hint: 'Hint 4' }
      ],
      medium: [
        { standard: 'RF.K.2.a', question: 'Dragon flame stretch question', options: ['Dragon', 'Apple', 'Star'], answer: 0, hint: 'Dragon hint' },
        { standard: 'RF.K.2.a', question: 'Safe rocket stretch for {{companion}}', options: ['Rocket', 'Hat', 'Cup'], answer: 0, hint: 'Rocket hint' }
      ],
      hard: [
        { standard: 'RF.2.3.a', question: 'Dinosaur hard question', options: ['Dino', 'Map', 'Pen'], answer: 0, hint: 'Dino hint' }
      ]
    }
  };

  const session = createAdaptiveSession(customGame, 'easy', createEmptyHeroProgress(), {
    autoAdaptive: true,
    now: NOW,
    rng: () => 0.5,
    avoidTopics: ['dragons', 'dinosaurs'],
    interests: ['space'],
    activePet: LUNA_PET
  });

  // 3 consecutive correct answers trigger stretch promotion to medium
  session.recordCorrectAnswer();
  session.recordCorrectAnswer();
  const third = session.recordCorrectAnswer();
  assert.equal(third.promoted, true, '3 consecutive correct answers trigger stretch promotion');
  const promoted = session.getCurrentChallenge();
  assert.equal(promoted._isStretch, true);
  assert.ok(!/dragon/i.test(promoted.question), `Stretch item skipped dragon prompt: ${promoted.question}`);
  assert.ok(promoted.question.includes('Luna'), `Stretch item resolved companion token: ${promoted.question}`);
});

test('selectAdaptiveChallenges prefers interest matches on tied mastery without overriding struggling or due standards', () => {
  const customGame = {
    id: 'test_interest_rank',
    title: 'Interest Test',
    subject: 'Math & Numbers',
    challengesByDifficulty: {
      medium: [
        { standard: 'K.CC.B.5', question: 'Count the hats on the table', options: ['2', '3', '4'], answer: 1, hint: 'Count hats' },
        { standard: 'K.CC.A.3', question: 'Count the rockets flying in space', options: ['2', '3', '4'], answer: 1, hint: 'Count rockets' },
        { standard: 'K.OA.A.4', question: 'Make 10 with blocks', options: ['3', '4', '5'], answer: 1, hint: 'Make 10' }
      ]
    }
  };

  // All unseen (tied mastery) -> space-themed item ranks first
  const tiedSelection = selectAdaptiveChallenges(customGame, 'medium', createEmptyHeroProgress(), {
    now: NOW,
    rng: () => 0.5,
    interests: ['space']
  });
  assert.ok(tiedSelection[0].question.includes('rockets'), `Space prompt ranked first on tied mastery: ${tiedSelection[0].question}`);

  // Make K.OA.A.4 (non-space) struggling -> struggling standard MUST still come before space unseen item
  let profile = createEmptyHeroProgress();
  profile = recordSkillAttempt(profile, { skillKey: 'K.OA.A.4', firstTryCorrect: false, missedCount: 2, now: NOW - 86_400_000 });
  const strugglingSelection = selectAdaptiveChallenges(customGame, 'medium', profile, {
    now: NOW,
    rng: () => 0.5,
    interests: ['space']
  });
  assert.equal(strugglingSelection[0].standard, 'K.OA.A.4', 'Struggling standard stays #1 ahead of interest-matched unseen item');
});

test('getRecommendedNextQuest breaks ties toward interest-matching realms without overriding due/struggling realms', () => {
  // Unstarted hero who likes space -> space-themed realm (Number Galaxy or Reading Rocket) ranks ahead of Emotion Safari / Word Wall
  const spaceRec = getRecommendedNextQuest(ADVENTURE_GAMES, 'medium', createEmptyHeroProgress(), {}, {
    now: NOW,
    interests: ['space'],
    activePet: LUNA_PET
  });
  assert.ok(
    (spaceRec.recommended?.interestScore || 0) > 0,
    `Recommended quest for space lover has positive interestScore (${spaceRec.recommended?.gameId}: ${spaceRec.recommended?.interestScore})`
  );

  // Now make rex_word_wall due/struggling -> MUST override space tie-breaker
  let profile = createEmptyHeroProgress();
  profile = recordSkillAttempt(profile, { skillKey: 'RF.K.3.d', firstTryCorrect: false, missedCount: 2, now: NOW - 86_400_000 });
  const dueRec = getRecommendedNextQuest(ADVENTURE_GAMES, 'medium', profile, {}, {
    now: NOW,
    interests: ['space'],
    activePet: LUNA_PET
  });
  assert.equal(dueRec.recommended.isDue, true, 'Due realm overrides interest tie-breaker');
});

console.log('\n--- 3. Tiered Math Lab Quick Mastery Checks ---');

test('getActiveMathCheckPrompt returns tier-appropriate prompts for easy, medium, and hard heroes and respects avoidTopics', () => {
  const sims = ['number-play', 'make-a-ten', 'number-compare', 'fractions-intro'];
  for (const simId of sims) {
    const allowedStds = MATH_SIM_STANDARDS[simId];
    for (const tier of ['easy', 'medium', 'hard']) {
      assert.ok(Array.isArray(MATH_QUICK_CHECKS[simId]?.[tier]) && MATH_QUICK_CHECKS[simId][tier].length >= 3, `${simId}/${tier} has >= 3 prompts`);
      const prompt = getActiveMathCheckPrompt(simId, {
        difficulty: tier,
        progress: createEmptyHeroProgress(),
        interests: ['space'],
        avoidTopics: ['dragons', 'dinosaurs', 'bugs'],
        activePet: COSMOS_PET,
        checkIndex: 0,
        now: NOW
      });
      assert.equal(prompt.tier, tier, `${simId} returns requested tier ${tier}`);
      assert.ok(allowedStds.includes(prompt.standard), `${simId}/${tier} standard ${prompt.standard} is in MATH_SIM_STANDARDS`);
      assert.ok(isChallengeSafe(prompt, ['dragons', 'dinosaurs', 'bugs']), `${simId}/${tier} prompt respects avoidTopics`);
      assert.ok(!prompt.question.includes('{{') && !prompt.hint.includes('{{'), `${simId}/${tier} resolves companion tokens`);
      assert.ok(!/\b(Sparky|Rex)\b/.test(`${prompt.question} ${prompt.hint}`), `${simId}/${tier} does not leak Sparky/Rex`);
    }
  }

  // Verify easy vs hard prompts actually differ for the same simulation
  const easyPrompt = getActiveMathCheckPrompt('make-a-ten', { difficulty: 'easy', progress: createEmptyHeroProgress(), activePet: LUNA_PET, checkIndex: 0 });
  const hardPrompt = getActiveMathCheckPrompt('make-a-ten', { difficulty: 'hard', progress: createEmptyHeroProgress(), activePet: LUNA_PET, checkIndex: 0 });
  assert.notEqual(easyPrompt.question, hardPrompt.question, 'Easy and hard Math Lab prompts are distinct');
});

console.log('\n--- 4. Empty-pool fallback guarantees ---');

test('strict broad avoidTopics (animals, dragons, dinosaurs, bugs) never produce an empty session or Math Lab check', () => {
  const broadBlocked = ['animals', 'dragons', 'dinosaurs', 'bugs'];

  for (const game of ADVENTURE_GAMES) {
    for (const tier of ['easy', 'medium', 'hard']) {
      const session = createAdaptiveSession(game, tier, createEmptyHeroProgress(), {
        now: NOW,
        avoidTopics: broadBlocked,
        activePet: LUNA_PET
      });
      assert.ok(session.queue.length > 0, `${game.id}/${tier} delivers non-empty queue under broad avoidTopics`);
      for (const ch of session.queue) {
        assert.ok(isChallengeSafe(ch, broadBlocked), `${game.id}/${tier} delivered item avoids blocked topics: ${ch.question || ch.sentence}`);
      }
    }
  }

  // Even an artificially 100%-blocked custom game falls back to valid neutral questions
  const allBlockedGame = {
    id: 'all_blocked_test',
    title: 'Blocked Test',
    subject: 'Reading',
    challengesByDifficulty: {
      easy: [
        { standard: 'RF.K.1.d', question: 'Dragon 1', options: ['Dragon', 'Dino', 'Bug'], answer: 0, hint: 'Dragon' },
        { standard: 'RF.K.1.d', question: 'Dinosaur 2', options: ['Dino', 'Dragon', 'Cat'], answer: 0, hint: 'Dino' }
      ]
    }
  };
  const fallbackSession = createAdaptiveSession(allBlockedGame, 'easy', createEmptyHeroProgress(), {
    now: NOW,
    avoidTopics: broadBlocked,
    activePet: LUNA_PET
  });
  assert.ok(fallbackSession.queue.length > 0, 'All-blocked custom game falls back to safe neutral challenges');
  assert.ok(isChallengeSafe(fallbackSession.getCurrentChallenge(), broadBlocked), 'Fallback challenge is safe');

  // Math Lab quick check also survives ultra-strict avoidTopics
  const mathFallback = getActiveMathCheckPrompt('number-play', {
    difficulty: 'easy',
    progress: createEmptyHeroProgress(),
    avoidTopics: ['blocks', 'stars', 'dinos', 'animals', 'dragons', 'number'],
    activePet: LUNA_PET,
    checkIndex: 0
  });
  assert.ok(Boolean(mathFallback && mathFallback.question && mathFallback.options.length >= 2), 'Math Lab quick check never returns empty under extreme avoidTopics');
  assert.ok(STANDARD_DESCRIPTIONS[mathFallback.standard], 'Math Lab fallback keeps valid Common Core standard');
});

console.log('\n--- 5. End-to-end Store + WorldAdventureMapView & MathLabView integration ---');

test('WorldAdventureMapView and MathLabView honor store interests, custom companion, and unified blocked topics', () => {
  resetWorldMapSession();
  resetMathLabSession();

  store.state.heroes = [
    {
      id: 'hero_space_luna',
      name: 'Nova',
      role: 'Hero',
      avatar: '',
      level: 2,
      coins: 50,
      xp: 0,
      gameDifficulty: 'medium',
      interests: ['space'],
      activePetId: 'custom_luna',
      unlockedPetIds: ['1', 'custom_luna']
    }
  ];
  store.state.customPets = [LUNA_PET];
  store.state.selectedHero = store.state.heroes[0];
  store.state.selectedKidId = 'hero_space_luna';
  store.state.gameProgress = {};
  store.setUnifiedBlockedTopics(['dragons', 'dinosaurs']);
  store.state.activeView = 'quest_map';
  store.setWorldMapTab('path');

  const resolved = resolveOfflinePersonalizationFromStore(store, 'hero_space_luna');
  assert.deepEqual(resolved.interests, ['space']);
  assert.ok(resolved.avoidTopics.includes('dragons') && resolved.avoidTopics.includes('dinosaurs'));
  assert.equal(resolved.companion.shortName, 'Luna');

  const directResolved = resolveOfflinePersonalization({
    hero: store.state.selectedHero,
    activePet: LUNA_PET,
    store
  });
  assert.equal(directResolved.companion.possessive, "Luna's");

  const mapHtml = renderWorldAdventureMapView();
  assert.ok(mapHtml.includes("Luna's Reading Rocket") || mapHtml.includes("Luna&#39;s Reading Rocket"), 'World Adventure Map renders Luna companion quest title');
  assert.ok(!mapHtml.includes("Rex's Reading Rocket") && !mapHtml.includes('Rex&#39;s Reading Rocket'), 'World Adventure Map does not leak hardcoded Rex title when Luna is active');

  // Launch Phonics Forest and verify first rendered card has no dragon/dinosaur/Sparky/Rex
  document.body.setMockHtml(mapHtml);
  attachWorldAdventureMapListeners();
  const phonicsBtn = document.querySelector('[data-launch-game="phonics_forest"]');
  assert.ok(Boolean(phonicsBtn), 'Phonics Forest launch button exists');
  phonicsBtn.click();
  const quizHtml = renderWorldAdventureMapView();
  assert.ok(!/\b(Sparky|Dragon|Dinosaur)\b/i.test(quizHtml), 'Phonics Forest rendered card skips Sparky, dragon, and dinosaur prompts');

  // Clean up quiz session and check MathLabView
  resetWorldMapSession();
  const mathHtml = renderMathLabView();
  assert.ok(mathHtml.includes("Luna's Number Dash"), 'MathLabView subtitle uses active companion Luna');
  assert.ok(!/\b(Sparky|Rex|Dragon|Dinosaur)\b/i.test(mathHtml), 'MathLabView rendered quick check avoids blocked topics and hardcoded names');
});

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);
