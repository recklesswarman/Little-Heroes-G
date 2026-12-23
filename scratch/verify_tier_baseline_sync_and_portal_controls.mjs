// Verifies unified tier baseline updates, static floor enforcement,
// timestamped gameProgress cloud hydration merge, and Parent Portal Settings
// active domain-tier visibility + reset controls.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store, mergeHeroGameProgress } from '../src/state/store.js';
import {
  createEmptyHeroProgress,
  normalizeHeroProgress,
  recordDomainTier
} from '../src/services/adaptiveMasteryEngine.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { renderMathLabView } from '../src/views/MathLabView.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import {
  resolveAdaptiveReadingLevel,
  renderStoryLibraryView,
  __resetStoryLibraryStateForTests
} from '../src/views/StoryLibraryView.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderKidLearningControls } from '../src/views/SettingsTabPanel.js';
import { attachParentPortalListeners } from '../src/views/ParentPortalView.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✅ PASS: ${name}`);
}

function seedHero(overrides = {}) {
  const hero = {
    id: 'kid_sync_1',
    name: 'Nova',
    role: 'Explorer',
    avatar: '',
    level: 2,
    coins: 40,
    tokens: 40,
    points: 40,
    xp: 0,
    gameDifficulty: 'easy',
    readingLevel: 'pre_reader',
    storyProfile: { ageBand: '3-4' },
    storyAgeBandOverride: false,
    pictureBookLibrary: { preferredLevel: '1', readAlongOnly: true, savedSlugs: [], recentlyOpened: [] },
    activePetId: '1',
    unlockedPetIds: ['1'],
    practicedLetters: [],
    ...overrides
  };
  store.state.heroes = [hero];
  store.state.selectedHero = { ...hero };
  store.state.selectedKidId = hero.id;
  store.state.gameProgress = {};
  store.state.gameMasteryMap = {};
  store.completeOnboarding({ save: false });
  return hero;
}

console.log('\n=== Verifying Unified Tier Baseline, Timestamped Sync Merge & Portal Controls ===\n');

// 1. Store key count invariant (78 top-level keys)
test('store.getState() preserves the exact 78 top-level keys invariant', () => {
  assert.equal(Object.keys(store.getState()).length, 78);
});

// 2. Hero progress schema backward compatibility
test('createEmptyHeroProgress, normalizeHeroProgress, and recordDomainTier handle timestamp fields', () => {
  const empty = createEmptyHeroProgress();
  assert.equal(empty.autoAdaptive, true);
  assert.equal(empty.autoAdaptiveUpdatedAt, 0);
  assert.deepEqual(empty.tiers, { math: null, reading: null, general: null });
  assert.deepEqual(empty.tierStamps, { math: 0, reading: 0, general: 0 });
  assert.equal(empty.tiersResetAt, 0);

  // Older legacy object without timestamp fields normalizes cleanly
  const legacy = normalizeHeroProgress({
    autoAdaptive: true,
    tiers: { math: 'medium', reading: null, general: 'hard' },
    skills: { 'K.CC.A.1': { m: 80, a: 2, lp: 1000 } }
  });
  assert.deepEqual(legacy.tierStamps, { math: 0, reading: 0, general: 0 });
  assert.equal(legacy.tiersResetAt, 0);
  assert.equal(legacy.autoAdaptiveUpdatedAt, 0);

  const stamped = recordDomainTier(legacy, 'reading', 'medium', 5555);
  assert.equal(stamped.tiers.reading, 'medium');
  assert.equal(stamped.tierStamps.reading, 5555);
});

// 3. setKidDifficulty syncs all tier fields and clears adaptive tiers with tiersResetAt
test('setKidDifficulty updates gameDifficulty, readingLevel, storyProfile.ageBand, pictureBookLibrary and clears tiers', () => {
  seedHero();
  store.recordDomainTierShift('kid_sync_1', 'math', 'hard', 1000);
  store.recordDomainTierShift('kid_sync_1', 'reading', 'medium', 1000);
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'hard');

  store.setKidDifficulty('kid_sync_1', 'medium');
  const hero = store.state.heroes[0];
  assert.equal(hero.gameDifficulty, 'medium');
  assert.equal(hero.readingLevel, 'early');
  assert.equal(hero.storyProfile.ageBand, '5-6');
  assert.equal(hero.pictureBookLibrary.preferredLevel, '2');
  assert.equal(hero.pictureBookLibrary.readAlongOnly, false);

  // selectedHero stays mirrored
  assert.equal(store.state.selectedHero.gameDifficulty, 'medium');
  assert.equal(store.state.selectedHero.readingLevel, 'early');
  assert.equal(store.state.selectedHero.storyProfile.ageBand, '5-6');
  assert.equal(store.state.selectedHero.pictureBookLibrary.preferredLevel, '2');

  const prog = store.getHeroGameProgress('kid_sync_1');
  assert.deepEqual(prog.tiers, { math: null, reading: null, general: null });
  assert.ok(prog.tiersResetAt > 0, 'tiersResetAt stamped');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'medium');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'medium');
});

// 4. setGameDifficulty routes through shared helper & respects storyAgeBandOverride
test('setGameDifficulty syncs tier fields, respects storyAgeBandOverride, and clears adaptive tiers', () => {
  seedHero({ storyAgeBandOverride: true, storyProfile: { ageBand: '7-8' } });
  store.recordDomainTierShift('kid_sync_1', 'reading', 'hard', 1000);

  store.setGameDifficulty('hard');
  const hero = store.state.heroes[0];
  assert.equal(hero.gameDifficulty, 'hard');
  assert.equal(hero.readingLevel, 'independent');
  assert.equal(hero.storyProfile.ageBand, '7-8');
  assert.equal(hero.pictureBookLibrary.preferredLevel, '3');

  // Now lower to easy while storyAgeBandOverride is true -> ageBand stays '7-8'
  store.setGameDifficulty('easy');
  assert.equal(hero.gameDifficulty, 'easy');
  assert.equal(hero.readingLevel, 'pre_reader');
  assert.equal(hero.storyProfile.ageBand, '7-8', 'storyAgeBandOverride preserves manual ageBand');
  assert.equal(hero.pictureBookLibrary.preferredLevel, '1');
  assert.equal(hero.pictureBookLibrary.readAlongOnly, true);
  assert.deepEqual(store.getHeroGameProgress('kid_sync_1').tiers, { math: null, reading: null, general: null });
  assert.ok(store.getHeroGameProgress('kid_sync_1').tiersResetAt > 0);
});

// 5. editHero clears adaptive tiers on difficulty/readingLevel change, but preserves them on unrelated edits
test('editHero syncs tier fields & clears tiers on level change without clearing on name-only edit', () => {
  seedHero();
  store.recordDomainTierShift('kid_sync_1', 'math', 'medium', 2000);

  // Name-only edit should NOT clear adaptive tiers
  store.editHero('kid_sync_1', { name: 'Nova Star' });
  assert.equal(store.getHeroGameProgress('kid_sync_1').tiers.math, 'medium');

  // Reading level edit SHOULD sync all tier fields and clear adaptive tiers
  store.editHero('kid_sync_1', { readingLevel: 'independent' });
  const hero = store.state.heroes[0];
  assert.equal(hero.gameDifficulty, 'hard');
  assert.equal(hero.readingLevel, 'independent');
  assert.equal(hero.storyProfile.ageBand, '7-8');
  assert.equal(hero.pictureBookLibrary.preferredLevel, '3');
  assert.deepEqual(store.getHeroGameProgress('kid_sync_1').tiers, { math: null, reading: null, general: null });
  assert.ok(store.getHeroGameProgress('kid_sync_1').tiersResetAt > 0);
});

// 6. getEffectiveDifficulty uses resolveHeroPersonalization & enforces parent floor across all 5 views
test('getEffectiveDifficulty resolves via resolveHeroPersonalization and enforces manual floor across all 5 views', () => {
  // Hero with readingLevel only (no explicit gameDifficulty)
  seedHero({
    gameDifficulty: undefined,
    readingLevel: 'independent',
    storyProfile: undefined,
    pictureBookLibrary: undefined
  });
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'hard');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'hard');
  assert.equal(resolveAdaptiveReadingLevel(store.state.heroes[0]), 3);

  // Hero with storyProfile.ageBand only (no explicit gameDifficulty or readingLevel)
  seedHero({
    gameDifficulty: undefined,
    readingLevel: undefined,
    storyProfile: { ageBand: '3-4' },
    pictureBookLibrary: undefined
  });
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'general'), 'easy');
  assert.equal(resolveAdaptiveReadingLevel(store.state.heroes[0]), 1);

  // Floor enforcement: parent baseline is 'hard', persisted lower tier 'easy' must NOT drop effective difficulty below 'hard'
  seedHero({ gameDifficulty: 'hard', readingLevel: 'independent', storyProfile: { ageBand: '7-8' } });
  store.state.gameProgress.kid_sync_1 = {
    ...createEmptyHeroProgress(),
    autoAdaptive: true,
    tiers: { math: 'easy', reading: 'medium', general: 'easy' },
    tierStamps: { math: 5000, reading: 5000, general: 5000 }
  };
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'hard');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'hard');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'general'), 'hard');
  assert.equal(resolveAdaptiveReadingLevel(store.state.heroes[0]), 3);

  // Manual mode returns resolved static baseline with no adaptive override
  seedHero({ gameDifficulty: 'easy', readingLevel: 'pre_reader', storyProfile: { ageBand: '3-4' }, pictureBookLibrary: undefined });
  store.recordDomainTierShift('kid_sync_1', 'reading', 'hard', 5000);
  assert.equal(resolveAdaptiveReadingLevel(store.state.heroes[0]), 3);
  store.setHeroAutoAdaptive('kid_sync_1', false);
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'easy');
  assert.equal(resolveAdaptiveReadingLevel(store.state.heroes[0]), 1);

  // Verify all 5 views render cleanly with updated difficulty
  store.setHeroAutoAdaptive('kid_sync_1', true);
  store.setKidDifficulty('kid_sync_1', 'hard');
  __resetStoryLibraryStateForTests();
  const mapHtml = renderWorldAdventureMapView();
  const mathHtml = renderMathLabView();
  const letterHtml = renderLetterSoundsView();
  const storyHtml = renderStoryLibraryView();
  const dashHtml = renderDashboardView();
  assert.ok(mapHtml.length > 0 && mathHtml.length > 0 && letterHtml.length > 0 && dashHtml.length > 0);
  assert.ok(storyHtml.includes('Picked for Nova · Level 3'), 'StoryLibraryView reflects Level 3 immediately after setKidDifficulty("hard")');
});

// 7. mergeHeroGameProgress & hydrateFromCloud: preserve promoted tiers over null remote defaults & trigger repairPushNeeded
test('hydrateFromCloud preserves locally promoted domain tier over null remote defaults and triggers repair push', () => {
  seedHero();
  store.recordDomainTierShift('kid_sync_1', 'math', 'medium', 4000);

  let repairPushes = 0;
  const origSync = store.syncService;
  store.syncService = { pushStateToCloud: () => { repairPushes += 1; } };

  try {
    store.hydrateFromCloud({
      gameProgress: {
        kid_sync_1: {
          autoAdaptive: true,
          tiers: { math: null, reading: null, general: null },
          skills: {},
          games: {},
          labs: { mathSims: {}, letters: {} }
        }
      }
    });
  } finally {
    store.syncService = origSync;
  }

  assert.equal(store.getHeroGameProgress('kid_sync_1').tiers.math, 'medium', 'Locally promoted math tier preserved');
  assert.equal(store.getHeroGameProgress('kid_sync_1').tierStamps.math, 4000, 'Local tierStamp preserved');
  assert.equal(repairPushes, 1, 'repairPushNeeded triggered pushStateToCloud');
});

// 8. hydrateFromCloud: newer remote tiersResetAt clears older local domain tiers
test('hydrateFromCloud clears older local domain tiers when remote snapshot has newer tiersResetAt', () => {
  seedHero();
  store.recordDomainTierShift('kid_sync_1', 'math', 'hard', 3000);
  store.recordDomainTierShift('kid_sync_1', 'reading', 'medium', 3500);

  let repairPushes = 0;
  const origSync = store.syncService;
  store.syncService = { pushStateToCloud: () => { repairPushes += 1; } };

  try {
    store.hydrateFromCloud({
      gameProgress: {
        kid_sync_1: {
          autoAdaptive: true,
          tiers: { math: null, reading: null, general: null },
          tierStamps: { math: 0, reading: 0, general: 0 },
          tiersResetAt: 5000,
          skills: {},
          games: {},
          labs: { mathSims: {}, letters: {} }
        }
      }
    });
  } finally {
    store.syncService = origSync;
  }

  const prog = store.getHeroGameProgress('kid_sync_1');
  assert.deepEqual(prog.tiers, { math: null, reading: null, general: null });
  assert.equal(prog.tiersResetAt, 5000);
  assert.equal(repairPushes, 0, 'No repair push needed when remote reset was newer');
});

// 9. mergeHeroGameProgress: skills, games, labs, and autoAdaptiveUpdatedAt merge rules
test('mergeHeroGameProgress preserves newer skills, max games/labs, and autoAdaptiveUpdatedAt', () => {
  const local = {
    autoAdaptive: false,
    autoAdaptiveUpdatedAt: 9000,
    tiers: { math: 'hard', reading: null, general: null },
    tierStamps: { math: 8000, reading: 0, general: 0 },
    tiersResetAt: 2000,
    skills: {
      'K.OA.A.1': { m: 90, a: 4, c: 4, ms: 0, s: 4, iv: 7, nr: 99999, lp: 8500 },
      'RF.K.1.d': { m: 75, a: 1, c: 1, ms: 0, s: 1, iv: 1, nr: 50000, lp: 4000 }
    },
    games: {
      rex_math_mountain: { stars: 3, completedCount: 5, highScore: 10, lastPlayed: '2026-12-19T12:00:00.000Z' }
    },
    labs: {
      mathSims: { 'make-a-ten': { count: 9, lp: 8600 } },
      letters: { A: 7, B: 2 }
    }
  };
  const remote = {
    autoAdaptive: true,
    autoAdaptiveUpdatedAt: 5000,
    tiers: { math: 'medium', reading: 'medium', general: null },
    tierStamps: { math: 6000, reading: 7000, general: 0 },
    tiersResetAt: 1000,
    skills: {
      'K.OA.A.1': { m: 70, a: 2, c: 2, ms: 0, s: 2, iv: 2, nr: 40000, lp: 6000 },
      'RF.K.1.d': { m: 85, a: 3, c: 3, ms: 0, s: 3, iv: 4, nr: 70000, lp: 7500 }
    },
    games: {
      rex_math_mountain: { stars: 2, completedCount: 3, highScore: 8, lastPlayed: '2026-12-18T12:00:00.000Z' }
    },
    labs: {
      mathSims: { 'make-a-ten': { count: 4, lp: 5000 }, 'number-play': { count: 3, lp: 7000 } },
      letters: { A: 3, C: 5 }
    }
  };

  const { merged, localRetainedNewer } = mergeHeroGameProgress(local, remote);
  assert.equal(localRetainedNewer, true);
  assert.equal(merged.autoAdaptive, false, 'Newer local autoAdaptiveUpdatedAt wins');
  assert.equal(merged.autoAdaptiveUpdatedAt, 9000);
  assert.equal(merged.tiers.math, 'hard', 'Newer local math tier wins');
  assert.equal(merged.tiers.reading, 'medium', 'Remote reading tier newer than reset is kept');
  assert.equal(merged.tiersResetAt, 2000);
  assert.equal(merged.skills['K.OA.A.1'].lp, 8500);
  assert.equal(merged.skills['K.OA.A.1'].a, 4);
  assert.equal(merged.skills['RF.K.1.d'].lp, 7500);
  assert.equal(merged.skills['RF.K.1.d'].a, 3);
  assert.equal(merged.games.rex_math_mountain.stars, 3);
  assert.equal(merged.games.rex_math_mountain.completedCount, 5);
  assert.equal(merged.games.rex_math_mountain.highScore, 10);
  assert.equal(merged.labs.mathSims['make-a-ten'].count, 9);
  assert.equal(merged.labs.mathSims['make-a-ten'].lp, 8600);
  assert.equal(merged.labs.mathSims['number-play'].count, 3);
  assert.equal(merged.labs.letters.A, 7);
  assert.equal(merged.labs.letters.B, 2);
  assert.equal(merged.labs.letters.C, 5);
});

// 10. Parent Portal Settings displays active Math/Reading/General tiers and resets them cleanly
test('Parent Portal Settings renders active domain tiers when Auto-Adaptive is on and resets them on button click', () => {
  seedHero({ gameDifficulty: 'easy', readingLevel: 'pre_reader', storyProfile: { ageBand: '3-4' } });
  store.recordDomainTierShift('kid_sync_1', 'math', 'hard', 6000);
  store.recordDomainTierShift('kid_sync_1', 'reading', 'medium', 6000);

  const htmlOn = renderKidLearningControls(store.state.heroes[0], store.state.parentSettings);
  assert.ok(htmlOn.includes('data-kid-active-tiers="kid_sync_1"'), 'Renders active tiers summary row');
  assert.ok(htmlOn.includes('Math: Hard'), 'Shows Math: Hard');
  assert.ok(htmlOn.includes('Reading: Medium'), 'Shows Reading: Medium');
  assert.ok(htmlOn.includes('General: Easy'), 'Shows General: Easy');
  assert.ok(htmlOn.includes('Reset adaptive tiers'), 'Shows Reset adaptive tiers button');

  // Click the reset button via ParentPortalView listener wiring (two-tap confirmation)
  document.body.setMockHtml(htmlOn);
  attachParentPortalListeners();
  const resetBtn = document.querySelector('.kid-reset-adaptive-tiers-btn');
  assert.ok(resetBtn, 'Reset button found in DOM');
  resetBtn.click();
  assert.equal(resetBtn.dataset.confirmArmed, '1', 'First tap arms adaptive tier reset confirmation');
  assert.equal(
    store.getHeroGameProgress('kid_sync_1').tiers.math,
    'hard',
    'First tap does not clear persisted domain tiers'
  );
  resetBtn.click();

  const afterReset = store.getHeroGameProgress('kid_sync_1');
  assert.deepEqual(afterReset.tiers, { math: null, reading: null, general: null }, 'Reset clears persisted domain tiers');
  assert.ok(afterReset.tiersResetAt > 0, 'Reset stamps tiersResetAt');
  assert.equal(store.state.heroes[0].gameDifficulty, 'easy', 'Baseline difficulty remains unchanged');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'easy');

  const htmlAfterReset = renderKidLearningControls(store.state.heroes[0], store.state.parentSettings);
  assert.ok(htmlAfterReset.includes('Math: Easy'), 'Re-rendered Settings shows Math: Easy after reset');
  assert.ok(htmlAfterReset.includes('Reading: Easy'), 'Re-rendered Settings shows Reading: Easy after reset');

  // Turning off Auto-Adaptive hides active adaptive tiers row
  store.setHeroAutoAdaptive('kid_sync_1', false);
  const htmlOff = renderKidLearningControls(store.state.heroes[0], store.state.parentSettings);
  assert.ok(!htmlOff.includes('data-kid-active-tiers="kid_sync_1"'), 'Hides active tiers row when Auto-Adaptive is off');
});

// 11. Divergent gameDifficulty & readingLevel baselines resolve per domain across all reading surfaces
test('getEffectiveDifficulty honors readingLevel for reading domain while preserving gameDifficulty for math/general across views', () => {
  seedHero({ gameDifficulty: 'medium', readingLevel: 'early', storyProfile: { ageBand: '5-6' } });

  // Hard games + Pre-Reader reading level
  store.editHero('kid_sync_1', { gameDifficulty: 'hard', readingLevel: 'pre_reader' });
  const hero = store.state.heroes[0];
  assert.equal(hero.gameDifficulty, 'hard');
  assert.equal(hero.readingLevel, 'pre_reader');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'hard');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'general'), 'hard');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'easy');
  assert.equal(resolveAdaptiveReadingLevel(hero), 1);

  __resetStoryLibraryStateForTests();
  const storyHtml1 = renderStoryLibraryView();
  const letterHtml1 = renderLetterSoundsView();
  const settingsHtml1 = renderKidLearningControls(hero, store.state.parentSettings);
  assert.ok(storyHtml1.includes('Picked for Nova · Level 1'), 'StoryLibraryView displays Level 1 for pre_reader with hard gameDifficulty');
  assert.ok(!letterHtml1.includes('READING TIER'), 'LetterSoundsView keeps tier jargon off the kid screen for pre_reader');
  assert.ok(settingsHtml1.includes('Math: Hard'), 'SettingsTabPanel shows Math: Hard');
  assert.ok(settingsHtml1.includes('Reading: Easy'), 'SettingsTabPanel shows Reading: Easy');
  assert.ok(settingsHtml1.includes('General: Hard'), 'SettingsTabPanel shows General: Hard');

  // Easy games + Independent reading level
  store.editHero('kid_sync_1', { gameDifficulty: 'easy', readingLevel: 'independent' });
  assert.equal(hero.gameDifficulty, 'easy');
  assert.equal(hero.readingLevel, 'independent');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'general'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'hard');
  assert.equal(resolveAdaptiveReadingLevel(hero), 3);

  __resetStoryLibraryStateForTests();
  const storyHtml3 = renderStoryLibraryView();
  const letterHtml3 = renderLetterSoundsView();
  const settingsHtml3 = renderKidLearningControls(hero, store.state.parentSettings);
  assert.ok(storyHtml3.includes('Picked for Nova · Level 3'), 'StoryLibraryView displays Level 3 for independent reader with easy gameDifficulty');
  assert.ok(!letterHtml3.includes('READING TIER'), 'LetterSoundsView keeps tier jargon off the kid screen for independent reader');
  assert.ok(settingsHtml3.includes('Math: Easy'), 'SettingsTabPanel shows Math: Easy');
  assert.ok(settingsHtml3.includes('Reading: Hard'), 'SettingsTabPanel shows Reading: Hard');

  // Manual mode preserves divergent baselines as well
  store.setHeroAutoAdaptive('kid_sync_1', false);
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'general'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'hard');
});

// 12. setStoryProfile ageBand updates reading fields & clears only reading adaptive tier without clobbering gameDifficulty
test('setStoryProfile updates reading fields and clears reading adaptive tier while preserving gameDifficulty and math tier', () => {
  seedHero({ gameDifficulty: 'hard', readingLevel: 'independent', storyProfile: { ageBand: '7-8' } });
  store.recordDomainTierShift('kid_sync_1', 'math', 'hard', 2000);
  store.recordDomainTierShift('kid_sync_1', 'reading', 'hard', 2000);
  store.recordDomainTierShift('kid_sync_1', 'general', 'medium', 2000);

  // Tone-only update does NOT clear reading adaptive tier
  store.setStoryProfile('kid_sync_1', { tone: 'silly' });
  assert.equal(store.getHeroGameProgress('kid_sync_1').tiers.reading, 'hard', 'Non-ageBand story profile update preserves adaptive tiers');

  // Lowering ageBand to '3-4' clears reading tier, updates readingLevel & pictureBookLibrary, preserves gameDifficulty & math/general tiers
  store.setStoryProfile('kid_sync_1', { ageBand: '3-4' });
  const hero = store.state.heroes[0];
  assert.equal(hero.gameDifficulty, 'hard', 'Custom gameDifficulty preserved');
  assert.equal(store.state.selectedHero.gameDifficulty, 'hard', 'selectedHero.gameDifficulty preserved');
  assert.equal(hero.storyAgeBandOverride, true);
  assert.equal(hero.readingLevel, 'pre_reader');
  assert.equal(hero.pictureBookLibrary.preferredLevel, '1');
  assert.equal(hero.pictureBookLibrary.readAlongOnly, true);

  const prog = store.getHeroGameProgress('kid_sync_1');
  assert.equal(prog.tiers.reading, null, 'Stale reading adaptive tier cleared');
  assert.ok(prog.tierStamps.reading > 0, 'Domain-scoped reading reset tombstone stamped');
  assert.equal(prog.tiers.math, 'hard', 'Math adaptive tier preserved');
  assert.equal(prog.tiers.general, 'medium', 'General adaptive tier preserved');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'reading'), 'easy');
  assert.equal(store.getEffectiveDifficulty('kid_sync_1', 'math'), 'hard');
});

// 13. Cloud-merge safety for domain-scoped reading reset
test('hydrateFromCloud with domain-scoped reading reset blocks stale remote reading tiers and keeps newer remote math promotions', () => {
  seedHero({ gameDifficulty: 'medium', readingLevel: 'early', storyProfile: { ageBand: '5-6' } });
  store.recordDomainTierShift('kid_sync_1', 'math', 'medium', 1000);
  store.recordDomainTierShift('kid_sync_1', 'reading', 'hard', 1000);
  store._clearHeroAdaptiveTiers('kid_sync_1', 3000, ['reading']);

  let repairPushes = 0;
  const origSync = store.syncService;
  store.syncService = { pushStateToCloud: () => { repairPushes += 1; } };

  try {
    store.hydrateFromCloud({
      gameProgress: {
        kid_sync_1: {
          autoAdaptive: true,
          tiers: { math: 'hard', reading: 'hard', general: null },
          tierStamps: { math: 2000, reading: 1500, general: 0 },
          tiersResetAt: 0,
          skills: {},
          games: {},
          labs: { mathSims: {}, letters: {} }
        }
      }
    });
  } finally {
    store.syncService = origSync;
  }

  const prog = store.getHeroGameProgress('kid_sync_1');
  assert.equal(prog.tiers.reading, null, 'Stale remote reading tier is NOT resurrected');
  assert.equal(prog.tierStamps.reading, 3000, 'Domain-scoped reading reset tombstone retained');
  assert.equal(prog.tiers.math, 'hard', 'Newer remote math promotion is preserved');
  assert.equal(prog.tierStamps.math, 2000);
  assert.equal(repairPushes, 1, 'Repair push triggered to propagate domain-scoped reading reset');

  // A genuinely newer remote reading promotion (after the 3000 reset) is accepted
  const { merged } = mergeHeroGameProgress(prog, {
    autoAdaptive: true,
    tiers: { math: 'hard', reading: 'medium', general: null },
    tierStamps: { math: 2000, reading: 4500, general: 0 },
    tiersResetAt: 0
  });
  assert.equal(merged.tiers.reading, 'medium', 'Newer remote reading promotion after reset wins');
  assert.equal(merged.tierStamps.reading, 4500);
  assert.equal(merged.tiers.math, 'hard');
});

console.log(`\n🎉 All ${passed} checks passed!\n`);
process.exit(0);
