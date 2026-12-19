// Verifies persisted per-domain adaptive tiers, 20% practice familiarity cap,
// and mastery wiring across WorldAdventureMapView, MathLabView, LetterSoundsView,
// StoryLibraryView, and DashboardView (including Auto-Adaptive off fallback).
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { ADVENTURE_GAMES } from '../src/data/learningGamesData.js';
import {
  MATH_SIM_STANDARDS,
  LETTER_SOUNDS_STANDARDS,
  PRACTICE_FAMILIARITY_FLOOR,
  createEmptyHeroProgress,
  normalizeHeroProgress,
  recordPracticeExposure,
  getDomainForGame
} from '../src/services/adaptiveMasteryEngine.js';
import { renderWorldAdventureMapView, attachWorldAdventureMapListeners } from '../src/views/WorldAdventureMapView.js';
import { orderedSims, renderMathLabView } from '../src/views/MathLabView.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import { renderStoryLibraryView, __resetStoryLibraryStateForTests } from '../src/views/StoryLibraryView.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

// Seed clean two-hero state
store.state.gameProgress = {};
store.state.gameMasteryMap = {};
store.state.heroes = [
  {
    id: 'kid_tier_test',
    name: 'Sam',
    role: 'Hero',
    avatar: '',
    level: 2,
    coins: 50,
    xp: 0,
    gameDifficulty: 'easy',
    activePetId: '1',
    unlockedPetIds: ['1'],
    practicedLetters: []
  }
];
store.state.selectedHero = { ...store.state.heroes[0] };
store.state.selectedKidId = 'kid_tier_test';
store.completeOnboarding({ save: false });

console.log('\n--- 1. Persisted per-domain adaptive tiers: promotion & step-down across launches ---');
{
  const empty = createEmptyHeroProgress();
  assert(
    empty.tiers && empty.tiers.math === null && empty.tiers.reading === null && empty.tiers.general === null,
    'createEmptyHeroProgress initializes tiers for math, reading, and general'
  );
  const norm = normalizeHeroProgress({ tiers: { math: 'medium', reading: 'invalid', general: 'hard' } });
  assert(
    norm.tiers.math === 'medium' && norm.tiers.reading === null && norm.tiers.general === 'hard',
    'normalizeHeroProgress keeps valid tiers and nulls invalid values'
  );

  // Verify initial effective difficulty comes from hero.gameDifficulty ('easy')
  assert(store.getEffectiveDifficulty('kid_tier_test', 'math') === 'easy', 'Initial math difficulty starts at hero.gameDifficulty (easy)');

  // Launch Math Mountain in WorldAdventureMapView and earn 3 consecutive first-try correct answers
  store.state.activeView = 'quest_map';
  store.setWorldMapTab('path');
  const mathGame = ADVENTURE_GAMES.find((g) => g.id === 'rex_math_mountain');
  assert(getDomainForGame(mathGame) === 'math', 'Math Mountain maps to math domain');

  // Start quiz via selectedAdventureGameId
  store.state.selectedAdventureGameId = 'rex_math_mountain';
  let quizHtml = renderWorldAdventureMapView();
  for (let q = 0; q < 3; q++) {
    document.body.setMockHtml(quizHtml);
    attachWorldAdventureMapListeners();
    const btns = Array.from(document.querySelectorAll('.world-game-opt-btn'));
    // Find the correct option by matching the current question from the easy pool
    const allPool = [...mathGame.challengesByDifficulty.easy, ...mathGame.challengesByDifficulty.medium];
    const match = allPool.find((c) => quizHtml.includes(escapeHtml(c.question)));
    const rightIdx = match ? match.answer : 0;
    btns[rightIdx].click();
    // Wait for 450ms timer or re-render after synchronous recordCorrectAnswer
    quizHtml = renderWorldAdventureMapView();
  }

  assert(
    store.getHeroGameProgress('kid_tier_test').tiers.math === 'medium',
    '3 consecutive first-try correct answers persist promoted math tier (medium) in state.gameProgress'
  );
  assert(
    store.getEffectiveDifficulty('kid_tier_test', 'math') === 'medium',
    'Next launch in math domain resolves persisted promoted tier (medium)'
  );
  assert(
    store.getEffectiveDifficulty('kid_tier_test', 'reading') === 'easy',
    'Reading domain remains independent at easy'
  );

  // Exit quiz cleanly
  document.body.setMockHtml(quizHtml);
  attachWorldAdventureMapListeners();
  document.getElementById('world-game-exit-btn')?.click();

  // Re-launch Math Mountain -> should start at medium; miss the same skill twice -> steps down to easy and persists
  store.state.selectedAdventureGameId = 'rex_math_mountain';
  let mediumQuizHtml = renderWorldAdventureMapView();
  const mediumMatch = mathGame.challengesByDifficulty.medium.find((c) => mediumQuizHtml.includes(escapeHtml(c.question)));
  assert(Boolean(mediumMatch), 'Re-launched Math Mountain starts with a medium-tier challenge');

  const wrongIdx = mediumMatch ? (mediumMatch.answer + 1) % mediumMatch.options.length : 1;
  document.body.setMockHtml(mediumQuizHtml);
  attachWorldAdventureMapListeners();
  document.querySelectorAll('.world-game-opt-btn')[wrongIdx].click();

  mediumQuizHtml = renderWorldAdventureMapView();
  document.body.setMockHtml(mediumQuizHtml);
  attachWorldAdventureMapListeners();
  document.querySelectorAll('.world-game-opt-btn')[wrongIdx].click();

  assert(
    store.getHeroGameProgress('kid_tier_test').tiers.math === 'easy',
    '2 misses on the same skill step down and persist support tier (easy)'
  );
  assert(
    store.getEffectiveDifficulty('kid_tier_test', 'math') === 'easy',
    'Next launch keeps support tier (easy) until promoted again'
  );

  // Exit quiz cleanly
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();
  document.getElementById('world-game-exit-btn')?.click();
}

console.log('\n--- 2. Practice lab exposure capped at 20% familiarity floor ---');
{
  let profile = createEmptyHeroProgress();
  for (let i = 0; i < 15; i++) {
    profile = recordPracticeExposure(profile, {
      skillKeys: MATH_SIM_STANDARDS['make-a-ten'],
      kind: 'math_sim',
      itemId: 'make-a-ten'
    });
  }
  for (let i = 0; i < 25; i++) {
    profile = recordPracticeExposure(profile, {
      skillKeys: LETTER_SOUNDS_STANDARDS,
      kind: 'letter',
      itemId: String.fromCharCode(65 + (i % 26))
    });
  }
  assert(profile.labs.mathSims['make-a-ten'].count === 15, '15 Math Lab interactions recorded under profile.labs.mathSims');
  assert(profile.skills['K.OA.A.4'].m <= PRACTICE_FAMILIARITY_FLOOR, `15 Math Lab taps never exceed 20% mastery (got ${profile.skills['K.OA.A.4'].m}%)`);
  assert(profile.skills['RF.K.1.d'].m <= PRACTICE_FAMILIARITY_FLOOR, `25 Letter Sounds taps never exceed 20% mastery (got ${profile.skills['RF.K.1.d'].m}%)`);

  // Verify via store.getStandardsBreakdownForHero too
  store.state.gameProgress['kid_tier_test'] = createEmptyHeroProgress();
  for (let i = 0; i < 15; i++) {
    store.recordPracticeExposure({ skillKeys: MATH_SIM_STANDARDS['make-a-ten'], kind: 'math_sim', itemId: 'make-a-ten', heroId: 'kid_tier_test' });
  }
  for (let i = 0; i < 25; i++) {
    store.recordPracticeExposure({ skillKeys: LETTER_SOUNDS_STANDARDS, kind: 'letter', itemId: 'A', heroId: 'kid_tier_test' });
  }
  const breakdown = store.getStandardsBreakdownForHero('kid_tier_test');
  const kOa4 = breakdown.math.find((s) => s.code === 'K.OA.A.4');
  const rfK1d = breakdown.reading.find((s) => s.code === 'RF.K.1.d');
  assert(kOa4.mastery <= 20, `store.getStandardsBreakdownForHero caps Math Lab mastery at <= 20% (got ${kOa4.mastery}%)`);
  assert(rfK1d.mastery <= 20, `store.getStandardsBreakdownForHero caps Letter Sounds mastery at <= 20% (got ${rfK1d.mastery}%)`);
}

console.log('\n--- 3. Math Lab ranks by due/lowest mastery & renders Recommended badge ---');
{
  store.state.gameProgress['kid_tier_test'] = createEmptyHeroProgress();
  // Make K.OA.A.4 (make-a-ten) due & struggling, while other standards are mastered
  store.recordSkillAttempt({ skillKey: 'K.CC.B.5', firstTryCorrect: true, heroId: 'kid_tier_test' });
  store.recordSkillAttempt({ skillKey: 'K.CC.A.3', firstTryCorrect: true, heroId: 'kid_tier_test' });
  store.recordSkillAttempt({ skillKey: 'K.OA.A.4', firstTryCorrect: false, missedCount: 2, heroId: 'kid_tier_test', now: Date.now() - 100_000_000 });

  const sims = orderedSims(store.state.selectedHero);
  assert(sims[0].id === 'make-a-ten', `Due/lowest-mastery sim (make-a-ten) ranked first (got ${sims[0].id})`);
  assert(sims[0]._recommended === true, 'Top ranked sim is flagged _recommended');

  const mathHtml = renderMathLabView();
  assert(mathHtml.includes('data-math-lab-recommended="true"'), 'MathLabView marks top sim with data-math-lab-recommended');
  assert(mathHtml.includes('Recommended'), 'MathLabView renders visible Recommended badge');
}

console.log('\n--- 4. Letter Sounds reads phonics mastery, shows focus banner & prioritizes unpracticed letters ---');
{
  store.state.heroes[0].practicedLetters = ['A', 'B'];
  store.state.selectedHero.practicedLetters = ['A', 'B'];
  store.recordSkillAttempt({ skillKey: 'RF.K.1.d', firstTryCorrect: false, missedCount: 1, heroId: 'kid_tier_test', now: Date.now() - 100_000_000 });

  const letterHtml = renderLetterSoundsView();
  assert(letterHtml.includes('data-phonics-focus-banner'), 'LetterSoundsView renders phonics focus banner for due skills');
  assert(letterHtml.includes('RF.K.1.d'), 'Phonics focus banner references RF.K.1.d');
  assert(letterHtml.includes('Targeted Phonics Quiz'), 'Phonics focus banner links directly to phonics quiz');

  const firstCardMatch = letterHtml.match(/data-letter="([A-Z])"/);
  assert(firstCardMatch && firstCardMatch[1] === 'C', `Unpracticed letter C is surfaced before practiced A/B (first card: ${firstCardMatch?.[1]})`);
}

console.log('\n--- 5. Story Library derives default reading level from persisted reading tier ---');
{
  __resetStoryLibraryStateForTests();
  store.recordDomainTierShift('kid_tier_test', 'reading', 'hard');
  const storyHtml = renderStoryLibraryView();
  assert(storyHtml.includes('Picked for Sam · Level 3'), 'StoryLibraryView derives Level 3 from persisted reading tier (hard)');
  assert(storyHtml.includes('data-level="3" aria-pressed="true"'), 'Level 3 chip is active when no manual filter is set');
}

console.log('\n--- 6. Dashboard renders Next Learning Quest card & launches directly into realm ---');
{
  const expectedRec = store.getRecommendedQuestForHero('kid_tier_test').recommended;
  const dashHtml = renderDashboardView();
  assert(dashHtml.includes('data-purpose="dashboard-next-learning-quest"'), 'DashboardView renders compact Next Learning Quest card');
  assert(
    dashHtml.includes(expectedRec.title) || dashHtml.includes(expectedRec.title.replace(/'/g, '&#39;')),
    `Dashboard card displays recommended quest title (${expectedRec.title})`
  );
  assert(dashHtml.includes('id="dash-next-quest-play-btn"'), 'Dashboard card renders one-tap Play button');

  document.body.setMockHtml(dashHtml);
  attachDashboardListeners();
  let navigated = null;
  const origNav = store.navigate.bind(store);
  store.navigate = (view, params) => { navigated = { view, params }; };
  document.getElementById('dash-next-quest-play-btn').click();
  store.navigate = origNav;
  assert(
    navigated && navigated.view === 'world_map' && navigated.params?.gameId === expectedRec.gameId,
    `Clicking Dashboard Play launches directly into ${expectedRec.gameId}`
  );
}

console.log('\n--- 7. World Adventure Map displays persisted tier badge & Matched Practice Labs row ---');
{
  store.recordDomainTierShift('kid_tier_test', 'math', 'medium');
  const mapHtml = renderWorldAdventureMapView();
  assert(mapHtml.includes('data-domain-tier-badge'), 'WorldAdventureMapView displays domain tier badge');
  assert(mapHtml.includes('data-purpose="matched-practice-labs"'), 'WorldAdventureMapView displays Matched Practice Labs & Reading row');
  assert(mapHtml.includes('data-open-view="math_lab"'), 'Matched Practice Labs row links to Math Lab');
  assert(mapHtml.includes('data-open-view="letter_sounds"'), 'Matched Practice Labs row links to Letter Sounds');
  assert(mapHtml.includes('data-open-view="story_library"'), 'Matched Practice Labs row links to Picture Book Library');
}

console.log('\n--- 8. Turning off Auto-Adaptive restores static hero.gameDifficulty everywhere ---');
{
  store.setHeroAutoAdaptive('kid_tier_test', false);
  assert(store.getEffectiveDifficulty('kid_tier_test', 'math') === 'easy', 'Math difficulty reverts to static hero.gameDifficulty (easy)');
  assert(store.getEffectiveDifficulty('kid_tier_test', 'reading') === 'easy', 'Reading difficulty reverts to static hero.gameDifficulty (easy)');

  const manualSims = orderedSims(store.state.selectedHero);
  assert(manualSims[0].id === 'number-play', `Math Lab reverts to static easy ordering when Auto-Adaptive is off (got ${manualSims[0].id})`);

  const manualLettersHtml = renderLetterSoundsView();
  assert(!manualLettersHtml.includes('data-phonics-focus-banner'), 'Letter Sounds hides adaptive focus banner when Auto-Adaptive is off');
  const manualFirstLetter = manualLettersHtml.match(/data-letter="([A-Z])"/);
  assert(manualFirstLetter && manualFirstLetter[1] === 'A', 'Letter Sounds reverts to A-Z order when Auto-Adaptive is off');

  const manualStoryHtml = renderStoryLibraryView();
  assert(manualStoryHtml.includes('Picked for Sam · Level 1'), 'Story Library reverts to static Level 1 when Auto-Adaptive is off');
}

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
