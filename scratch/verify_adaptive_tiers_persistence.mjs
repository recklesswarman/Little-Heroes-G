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
import { renderLetterSoundsView, attachLetterSoundsListeners } from '../src/views/LetterSoundsView.js';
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
    // Wait for the 450ms quizAdvanceTimeout lock to clear before answering the next question
    await new Promise((resolve) => setTimeout(resolve, 470));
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
  assert(Boolean(sims[0]._focusDescription) && !/\bK\.OA\./.test(sims[0]._focusDescription), 'Ranked sim carries plain-language _focusDescription');

  const mathHtml = renderMathLabView();
  assert(mathHtml.includes('data-math-lab-recommended="true"'), 'MathLabView marks top sim with data-math-lab-recommended');
  assert(mathHtml.includes('Recommended'), 'MathLabView renders visible Recommended badge');
  assert(mathHtml.includes('Practice Again'), 'MathLabView renders kid-friendly Practice Again badge for due sims');
  assert(!mathHtml.includes('MATH TIER') && !mathHtml.includes('Due Review'), 'MathLabView omits MATH TIER and Due Review jargon');
  assert(!/\b(K\.CC|K\.OA|2\.OA|2\.NBT)\./.test(mathHtml), 'MathLabView omits raw Common Core codes');
}

console.log('\n--- 4. Letter Sounds reads phonics mastery, shows kid-friendly banner, Home button & locks A-Z order ---');
{
  store.state.heroes[0].practicedLetters = ['A', 'B'];
  store.state.selectedHero.practicedLetters = ['A', 'B'];
  store.recordSkillAttempt({ skillKey: 'RF.K.1.d', firstTryCorrect: false, missedCount: 1, heroId: 'kid_tier_test', now: Date.now() - 100_000_000 });

  const letterHtml = renderLetterSoundsView();
  assert(letterHtml.includes('data-phonics-focus-banner'), 'LetterSoundsView renders phonics focus banner for due skills');
  assert(letterHtml.includes('Ready for a Sound Quiz?'), 'Phonics focus banner uses kid-friendly heading');
  assert(letterHtml.includes('Play Sound Quiz'), 'Phonics focus banner links directly to sound quiz with kid-friendly CTA');
  assert(!letterHtml.includes('RF.K.1.d') && !letterHtml.includes('RF.K.3.a') && !letterHtml.includes('READING TIER'), 'LetterSoundsView hides raw Common Core codes and READING TIER badge');
  assert(letterHtml.includes('id="letter-sounds-back-btn"') && letterHtml.includes('Daily Quests'), 'LetterSoundsView displays destination-aware Daily Quests back button');

  const letterOrder = Array.from(letterHtml.matchAll(/data-letter="([A-Z])"/g), (m) => m[1]).join('');
  assert(letterOrder === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', `All 26 letter cards remain locked in fixed A-Z order (got ${letterOrder})`);
  assert(letterHtml.includes('data-letter-practiced="A"') && letterHtml.includes('data-letter-practiced="B"'), 'Practiced letters A and B display green checkmarks in place');

  // Verify ← Home button navigates back to dashboard
  store.state.activeView = 'letters';
  document.body.setMockHtml(letterHtml);
  attachLetterSoundsListeners();
  document.getElementById('letter-sounds-back-btn')?.click();
  assert(store.state.activeView === 'dashboard', 'Clicking ← Home navigates back to dashboard');
}

console.log('\n--- 5. Story Library derives default reading level from persisted reading tier ---');
{
  __resetStoryLibraryStateForTests();
  store.recordDomainTierShift('kid_tier_test', 'reading', 'hard');
  const adaptivePrefs = store.getPictureBookLibrary('kid_tier_test');
  assert(adaptivePrefs.preferredLevel === '3' && adaptivePrefs.readAlongOnly === false, 'store.getPictureBookLibrary resolves adaptive Level 3 and readAlongOnly=false');
  const storyHtml = renderStoryLibraryView();
  assert(storyHtml.includes('Picked for Sam · Level 3'), 'StoryLibraryView derives Level 3 from persisted reading tier (hard)');
  assert(storyHtml.includes('data-level="3" aria-pressed="true"'), 'Level 3 chip is active when no manual filter is set');

  store.toggleSavedPictureBook('10118-ammachi-s-amazing-machines', 'kid_tier_test');
  assert(store.getPictureBookLibrary('kid_tier_test').preferredLevel === '3', 'Bookmarking preserves adaptive Level 3 without snapping to static Level 1');

  store.setPictureBookLibraryPrefs('kid_tier_test', { preferredLevel: '1', readAlongOnly: true });
  assert(store.getPictureBookLibrary('kid_tier_test').preferredLevel === '1', 'Manual Level 1 filter overrides adaptive default');
  store.resetPictureBookLibraryPrefs('kid_tier_test');
  const resetPrefs = store.getPictureBookLibrary('kid_tier_test');
  assert(resetPrefs.preferredLevel === '3' && resetPrefs.readAlongOnly === false, 'resetPictureBookLibraryPrefs restores adaptive Level 3 defaults');
  assert(resetPrefs.savedSlugs.includes('10118-ammachi-s-amazing-machines'), 'resetPictureBookLibraryPrefs preserves savedSlugs');
}

console.log('\n--- 6. Adaptive recommendation engine stays active while DashboardView omits duplicate Next Learning Quest launcher ---');
{
  const expectedRec = store.getRecommendedQuestForHero('kid_tier_test').recommended;
  assert(Boolean(expectedRec && expectedRec.gameId), 'store.getRecommendedQuestForHero still computes a recommended quest');
  const dashHtml = renderDashboardView();
  assert(!dashHtml.includes('data-purpose="dashboard-next-learning-quest"'), 'DashboardView omits duplicate Next Learning Quest card');
  assert(!dashHtml.includes('id="dash-next-quest-play-btn"'), 'DashboardView omits duplicate #dash-next-quest-play-btn');
}

console.log('\n--- 7. World Adventure Map keeps persisted tiers under the hood while showing kid-friendly hub & Matched Practice Labs ---');
{
  store.recordDomainTierShift('kid_tier_test', 'math', 'medium');
  assert(store.getEffectiveDifficulty('kid_tier_test', 'math') === 'medium', 'Persisted math tier remains medium under the hood');
  const mapHtml = renderWorldAdventureMapView();
  assert(!mapHtml.includes('data-domain-tier-badge') && !mapHtml.includes('MATH TIER'), 'WorldAdventureMapView hides educator tier badges from kids');
  assert(!mapHtml.includes('AUTO-ADAPTIVE') && !mapHtml.includes('MANUAL LEVEL'), 'WorldAdventureMapView hides adaptive-mode pills from kids');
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
