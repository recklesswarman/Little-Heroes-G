import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { ADVENTURE_GAMES, selectAdaptiveGameChallenges, createAdaptiveGameSession } from '../src/data/learningGamesData.js';
import { STANDARD_DESCRIPTIONS } from '../src/data/gradeLevelSkillsData.js';
import {
  recordSkillAttempt,
  getAllStandardsMastery,
  createEmptyHeroProgress
} from '../src/services/adaptiveMasteryEngine.js';
import { renderWorldAdventureMapView, attachWorldAdventureMapListeners } from '../src/views/WorldAdventureMapView.js';
import { renderMathLabView, attachMathLabListeners } from '../src/views/MathLabView.js';
import { renderLetterSoundsView, attachLetterSoundsListeners } from '../src/views/LetterSoundsView.js';
import { renderParentPortalView, attachParentPortalListeners, setActiveAdminTab } from '../src/views/ParentPortalView.js';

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

console.log('\n--- 1. Adaptive mastery engine: weighting, stretch promotion, step-down & re-queue ---');
{
  const readingRocket = ADVENTURE_GAMES.find((g) => g.id === 'rex_reading_rocket');
  const now = 1_750_000_000_000;
  let profile = createEmptyHeroProgress();
  // Make RF.K.2.b struggling and due, RF.K.1.d mastered & not due
  profile = recordSkillAttempt(profile, { skillKey: 'RF.K.2.b', firstTryCorrect: false, missedCount: 2, now: now - 86_400_000 });
  profile = recordSkillAttempt(profile, { skillKey: 'RF.K.1.d', firstTryCorrect: true, now });
  profile = recordSkillAttempt(profile, { skillKey: 'RF.K.1.d', firstTryCorrect: true, now });
  profile = recordSkillAttempt(profile, { skillKey: 'RF.K.1.d', firstTryCorrect: true, now });

  assert(profile.skills['RF.K.2.b'].m < 65, 'Missed standard has low mastery (< 65%)');
  assert(profile.skills['RF.K.1.d'].m >= 80, 'Repeated first-try correct standard reaches mastered (>= 80%)');
  assert(profile.skills['RF.K.1.d'].nr > now, 'Spaced-repetition nextReviewAt is scheduled in the future');

  const selected = selectAdaptiveGameChallenges(readingRocket, 'easy', profile, { now, rng: () => 0.5 });
  assert(selected.length === readingRocket.challengesByDifficulty.easy.length, 'Adaptive selector preserves full session length');
  assert(selected[0].standard === 'RF.K.2.b', 'Struggling/due standard is prioritized first in adaptive queue');
  assert(selected.some((c) => c.standard === 'RF.K.1.d'), 'Mastered review items are still included (~20% review mix)');

  // Test in-session promotion after 3 first-try correct answers
  const session = createAdaptiveGameSession(readingRocket, 'easy', profile, { autoAdaptive: true, now, rng: () => 0.5 });
  const initialLen = session.queue.length;
  session.recordCorrectAnswer();
  session.recordCorrectAnswer();
  const third = session.recordCorrectAnswer();
  assert(third.promoted === true, '3 consecutive first-try correct answers promote a stretch challenge');
  assert(session.getCurrentChallenge()._isStretch === true && session.getCurrentChallenge()._tier === 'medium', 'Promoted item comes from the next tier up (medium)');

  // Test wrong answer hint, re-queue, and step-down after 2 misses
  const miss1 = session.recordWrongAnswer();
  assert(Boolean(miss1.hint), 'Wrong answer reveals challenge.hint');
  assert(miss1.requeued === true && session.queue.length === initialLen + 1, 'First miss re-queues the missed concept before session completion');
  const miss2 = session.recordWrongAnswer();
  assert(miss2.steppedDown === true && session.currentTier === 'easy', '2 misses on the same standard step down to the lower tier');

  // Compact payload size check
  const allStandards = Object.keys(STANDARD_DESCRIPTIONS);
  assert(allStandards.length >= 35, `STANDARD_DESCRIPTIONS defines all Common Core standards (${allStandards.length} >= 35)`);
  let fullProfile = createEmptyHeroProgress();
  for (const code of allStandards) {
    fullProfile = recordSkillAttempt(fullProfile, { skillKey: code, firstTryCorrect: true, now });
  }
  const bytes = JSON.stringify(fullProfile).length;
  assert(bytes < 10_000, `Full standards hero progress payload stays compact (${bytes} bytes < 10 KB)`);
}

console.log('\n--- 2. Sibling isolation across store.switchHero & legacy gameMasteryMap backwards-compatibility ---');
{
  store.state.gameProgress = {};
  store.state.gameMasteryMap = { phonics_forest: { stars: 3, completedCount: 2, highScore: 12 } };
  store.state.heroes = [
    { id: 'kid_alpha', name: 'Alpha', role: 'Hero', avatar: '', level: 2, coins: 50, xp: 0, gameDifficulty: 'easy', activePetId: '1', unlockedPetIds: ['1'] },
    { id: 'kid_beta', name: 'Beta', role: 'Hero', avatar: '', level: 4, coins: 50, xp: 0, gameDifficulty: 'hard', activePetId: '1', unlockedPetIds: ['1'] }
  ];
  store.state.selectedHero = { ...store.state.heroes[0] };
  store.state.selectedKidId = 'kid_alpha';

  // Legacy fallback works before per-hero gameProgress is populated
  assert(store.getGameMastery('phonics_forest').stars === 3, 'Legacy gameMasteryMap stars are preserved on upgrade');

  // Record progress only for kid_alpha
  store.recordSkillAttempt({ skillKey: 'RF.K.2.b', firstTryCorrect: false, missedCount: 2, heroId: 'kid_alpha', now: Date.now() - 100_000_000 });
  store.recordAdventureGameMastery('rex_reading_rocket', 10, 12, 'kid_alpha');

  const alphaRec = store.getRecommendedQuestForHero('kid_alpha');
  assert(store.getGameMastery('rex_reading_rocket', 'kid_alpha').stars === 2, 'Alpha earned 2 stars for 10/12 first-try score');
  assert(alphaRec.recommended.gameId === 'rex_reading_rocket', 'Alpha is recommended Reading Rocket due to weak/due RF.K.2.b');
  assert(
    alphaRec.recommended.kidFocusLabel && !alphaRec.recommended.kidFocusLabel.includes('(RF.'),
    'kidFocusLabel omits raw standard code in parentheses'
  );
  assert(
    alphaRec.recommended.focusLabel && alphaRec.recommended.focusLabel.includes('(RF.'),
    'focusLabel still retains standard code for parent-facing callers'
  );

  // Switch to kid_beta
  store.switchHero('kid_beta');
  assert(store.getGameMastery('rex_reading_rocket').stars === 0, 'Beta sees 0 stars for Reading Rocket (isolated from Alpha)');
  store.recordSkillAttempt({ skillKey: '2.NBT.A.1', firstTryCorrect: false, missedCount: 2, heroId: 'kid_beta', now: Date.now() - 100_000_000 });
  const betaRec = store.getRecommendedQuestForHero('kid_beta');
  assert(betaRec.recommended.gameId === 'rex_math_mountain', 'Beta gets independent recommendation (Math Mountain for 2.NBT.A.1)');
  assert(store.getStandardsBreakdownForHero('kid_beta').reading.every((s) => s.attempts === 0), 'Beta reading standards are unaffected by Alpha');
}

console.log('\n--- 3. WorldAdventureMapView: Recommended Next Quest, Mastery Realms, Explorer Palette & Inline Hint ---');
{
  store.switchHero('kid_alpha');
  store.state.activeView = 'quest_map';
  store.setWorldMapTab('path');
  const html = renderWorldAdventureMapView();
  assert(html.includes('data-purpose="recommended-next-quest"'), 'WorldAdventureMapView renders Recommended Next Quest hero card');
  assert(html.includes('data-purpose="mastery-realms-section"'), 'WorldAdventureMapView renders Your Mastery Realms grid');
  assert(html.includes('Play Quest'), 'Hero card includes kid-friendly Play Quest CTA');
  assert(html.includes('Practice Again'), 'Hero card highlights Practice Again badge when a standard is due');
  assert(!html.includes('DUE FOR REVIEW') && !html.includes('AUTO-ADAPTIVE') && !html.includes('MATH TIER') && !html.includes('READING TIER'), 'Adaptive Mastery Hub hides educator tier and adaptive jargon');
  assert(!/\b(RF\.K|RF\.1|RF\.2|K\.CC|K\.OA|2\.OA|2\.NBT)\./.test(html), 'WorldAdventureMapView hub renders zero raw Common Core codes');

  // Verify strict Explorer Palette on adaptive hub (no pink/purple classes or hex)
  const hubStart = html.indexOf('data-purpose="recommended-next-quest"');
  const hubEnd = html.indexOf('NEXT UP BANNER');
  const hubHtml = html.slice(hubStart, hubEnd > hubStart ? hubEnd : html.length).toLowerCase();
  const hasForbidden = /pink|purple|fuchsia|violet|#ff7eb6|#a78bfa|#9b59b6|#ec4899|#a855f7/.test(hubHtml);
  assert(!hasForbidden, 'Adaptive mastery hub uses strict Explorer Palette (zero pink or purple)');

  // Launch a quiz and answer incorrectly -> inline hint banner appears and miss is logged
  document.body.setMockHtml(html);
  attachWorldAdventureMapListeners();
  const launchBtn = document.querySelector('[data-launch-game="rex_reading_rocket"]');
  assert(Boolean(launchBtn), 'Reading Rocket launch button is present');
  launchBtn.click();

  const quizHtml = renderWorldAdventureMapView();
  assert(!/\b(RF\.K|RF\.1|RF\.2|K\.CC|K\.OA|2\.OA|2\.NBT)\./.test(quizHtml), 'Active mini-game header renders zero raw Common Core codes');
  document.body.setMockHtml(quizHtml);
  attachWorldAdventureMapListeners();
  const optBtns = Array.from(document.querySelectorAll('.world-game-opt-btn'));
  assert(optBtns.length >= 2, 'Quiz renders option buttons');

  // Find a wrong option by testing misses
  const beforeMisses = Object.values(store.getHeroGameProgress('kid_alpha').skills).reduce((sum, s) => sum + (s.ms || 0), 0);
  // Click option 0; if it happened to be right, we still check after clicking wrong on next
  let sawHint = false;
  for (let attempt = 0; attempt < 3 && !sawHint; attempt++) {
    const btns = Array.from(document.querySelectorAll('.world-game-opt-btn'));
    const pick = btns[attempt % btns.length];
    if (!pick) break;
    pick.click();
    const afterHtml = renderWorldAdventureMapView();
    if (afterHtml.includes('data-quiz-hint-banner')) {
      sawHint = true;
    } else {
      document.body.setMockHtml(afterHtml);
      attachWorldAdventureMapListeners();
    }
  }
  const afterMisses = Object.values(store.getHeroGameProgress('kid_alpha').skills).reduce((sum, s) => sum + (s.ms || 0), 0);
  assert(sawHint, 'Wrong answer in WorldAdventureMapView reveals inline hint remediation banner');
  assert(afterMisses > beforeMisses, 'Wrong answer logs miss into active hero gameProgress');

  // Exit quiz cleanly
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();
  document.getElementById('world-game-exit-btn')?.click();
}

console.log('\n--- 4. MathLabView & LetterSoundsView log practice exposure ---');
{
  store.switchHero('kid_beta');
  const mathHtml = renderMathLabView();
  document.body.setMockHtml(mathHtml);
  attachMathLabListeners();
  const simBtn = document.querySelector('[data-math-lab-sim="make-a-ten"]');
  assert(Boolean(simBtn), 'MathLabView renders Make a Ten sim button');
  simBtn.click();
  const betaProg = store.getHeroGameProgress('kid_beta');
  assert((betaProg.labs.mathSims['make-a-ten']?.count || 0) >= 1, 'MathLabView logs sim practice session to hero gameProgress');
  assert((betaProg.skills['K.OA.A.4']?.m || 0) > 0, 'MathLabView boosts mapped Common Core standard exposure');

  const letterHtml = renderLetterSoundsView();
  document.body.setMockHtml(letterHtml);
  attachLetterSoundsListeners();
  const letterBtn = document.querySelector('[data-letter="M"]');
  assert(Boolean(letterBtn), 'LetterSoundsView renders letter M button');
  letterBtn.click();
  const betaProg2 = store.getHeroGameProgress('kid_beta');
  assert((betaProg2.labs.letters['M'] || 0) >= 1, 'LetterSoundsView logs tapped letter exposure to hero gameProgress');
  assert((betaProg2.skills['RF.K.1.d']?.m || 0) > 0, 'LetterSoundsView updates RF.K.1.d exposure');

  // Verify passive exposure stays capped at 20%, while Quick Mastery Check-ins advance mastery past 20%
  for (let i = 0; i < 6; i++) {
    store.recordPracticeExposure({ skillKeys: ['K.OA.A.4'], kind: 'math_sim', itemId: 'make-a-ten', heroId: 'kid_beta' });
  }
  assert(
    (store.getHeroGameProgress('kid_beta').skills['K.OA.A.4']?.m || 0) <= 20,
    'Passive MathLabView recordPracticeExposure stays capped at 20% familiarity floor'
  );

  const mathCheckHtml = renderMathLabView();
  document.body.setMockHtml(mathCheckHtml);
  attachMathLabListeners();
  assert(mathCheckHtml.includes('data-math-lab-check'), 'MathLabView renders Quick Mastery Check card');
  // Click the correct answer for make-a-ten (index 1: '4')
  const mathCorrectBtn = document.querySelector('[data-math-check-option="1"]');
  assert(Boolean(mathCorrectBtn), 'MathLabView quick check renders answer options');
  const mathStandard = mathCorrectBtn?.getAttribute('data-check-standard') || 'K.OA.A.4';
  mathCorrectBtn.click();
  const betaAfterMathCheck = store.getHeroGameProgress('kid_beta');
  assert(
    (betaAfterMathCheck.skills[mathStandard]?.a || 0) >= 1 && (betaAfterMathCheck.skills[mathStandard]?.m || 0) > 20,
    `MathLabView quick check calls recordSkillAttempt and advances ${mathStandard} mastery past 20%`
  );

  // Verify LetterSoundsView Sound-Match Check advances RF.K.3.a past 20%
  for (let i = 0; i < 10; i++) {
    store.recordPracticeExposure({ skillKeys: ['RF.K.3.a'], kind: 'letter', itemId: 'A', heroId: 'kid_beta' });
  }
  assert(
    (store.getHeroGameProgress('kid_beta').skills['RF.K.3.a']?.m || 0) <= 20,
    'Passive LetterSoundsView recordPracticeExposure stays capped at 20% familiarity floor'
  );
  const letterCheckHtml = renderLetterSoundsView();
  document.body.setMockHtml(letterCheckHtml);
  attachLetterSoundsListeners();
  assert(letterCheckHtml.includes('data-letter-sound-check'), 'LetterSoundsView renders Sound-Match Check card');
  const firstLetterOpt = document.querySelector('[data-letter-check-option]');
  const targetLetter = firstLetterOpt?.getAttribute('data-check-target');
  const letterStd = firstLetterOpt?.getAttribute('data-check-standard') || 'RF.K.3.a';
  const letterCorrectBtn = document.querySelector(`[data-letter-check-option="${targetLetter}"]`);
  assert(Boolean(letterCorrectBtn), 'LetterSoundsView Sound-Match Check renders target option button');
  letterCorrectBtn.click();
  const betaAfterLetterCheck = store.getHeroGameProgress('kid_beta');
  assert(
    (betaAfterLetterCheck.skills[letterStd]?.a || 0) >= 1 && (betaAfterLetterCheck.skills[letterStd]?.m || 0) > 20,
    `LetterSoundsView Sound-Match Check calls recordSkillAttempt and advances ${letterStd} mastery past 20%`
  );
}

console.log('\n--- 5. ParentPortalView: Auto-Adaptive toggle in Kids & Household & all 35 Common Core standards in Insights ---');
{
  store.state.activeView = 'parent_portal';
  setActiveAdminTab('kids');
  const kidsHtml = renderParentPortalView();
  assert(kidsHtml.includes('Auto-Adaptive Mode'), 'Kids & Household renders Auto-Adaptive Mode section');
  assert(kidsHtml.includes('kid-adaptive-toggle-btn'), 'Kids & Household renders per-child Auto-Adaptive toggle button');

  // Toggle Auto-Adaptive off and back on via DOM click
  document.body.setMockHtml(kidsHtml);
  attachParentPortalListeners();
  const toggleBtn = document.querySelector('.kid-adaptive-toggle-btn[data-kid-id="kid_alpha"]');
  assert(Boolean(toggleBtn), 'Found Auto-Adaptive toggle button for kid_alpha');
  const beforeAdaptive = store.isHeroAutoAdaptive('kid_alpha');
  toggleBtn.click();
  assert(store.isHeroAutoAdaptive('kid_alpha') === !beforeAdaptive, 'Clicking Auto-Adaptive toggle flips per-child state');

  setActiveAdminTab('standards');
  const insightsHtml = renderParentPortalView();
  assert(insightsHtml.includes('Reading Foundations'), 'Insights groups standards under Reading Foundations');
  assert(insightsHtml.includes('Math &amp; Operations'), 'Insights groups standards under Math & Operations');

  let missingStd = null;
  for (const code of Object.keys(STANDARD_DESCRIPTIONS)) {
    if (!insightsHtml.includes(`data-standard-code="${code}"`)) {
      missingStd = code;
      break;
    }
  }
  assert(!missingStd, `Insights displays all 35 Common Core standards${missingStd ? ` (missing ${missingStd})` : ''}`);
}

console.log('\n--- 6. WorldAdventureMapView: renders Reading Rocket stop and uses real-score completeAdventureGame ---');
{
  store.switchHero('kid_alpha');
  store.setWorldMapTab('path');
  const mapHtml = renderWorldAdventureMapView();
  assert(mapHtml.includes('data-launch-game="rex_reading_rocket"'), 'WorldAdventureMapView renders Reading Rocket stop');
  const beforeStars = store.getGameMastery('phonics_forest', 'kid_alpha');
  store.completeAdventureGame('phonics_forest', 7, 12);
  const afterStars = store.getGameMastery('phonics_forest', 'kid_alpha');
  assert(afterStars.lastScore === 7 && afterStars.lastMaxScore === 12, 'completeAdventureGame persists actual score (7/12) instead of hardcoded 3/3');
  assert(afterStars.stars <= 2 || beforeStars.stars >= 2, '7/12 score does not award unearned 3 stars');
}

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
