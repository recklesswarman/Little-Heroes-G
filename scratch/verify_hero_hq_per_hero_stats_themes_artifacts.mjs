// Verifies per-hero HQ progression stats selector, deterministic interest/profile theme
// defaults, zero fabricated starter trophies, strict sibling isolation, learning & movement
// milestone/trophy unlocks, and Expedition Relics shelf in All Trophies Showcase modal.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { registerCatalog } from '../src/state/storeCatalogs.js';
import * as heroHQMod from '../src/data/heroHQData.js';
import * as petExpeditionsMod from '../src/data/petExpeditionsData.js';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import {
  resolveDefaultHQThemeId,
  createDefaultHeroHQ,
  getTrophiesForDisplay
} from '../src/data/heroHQData.js';
import { EXPEDITION_ARTIFACTS } from '../src/data/petExpeditionsData.js';
import {
  renderHeroHQView,
  attachHeroHQListeners,
  teardownHeroHQView
} from '../src/views/HeroHQView.js';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';

registerCatalog('heroHQ', heroHQMod);
registerCatalog('petExpeditions', petExpeditionsMod);

let passed = 0;
let failed = 0;

function check(desc, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${desc}`);
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${desc}\n     ${err.message}`);
  }
}

function mountHQ() {
  const html = renderHeroHQView();
  document.body.setMockHtml(html);
  attachHeroHQListeners();
  return html;
}

console.log('🧪 Verifying per-hero HQ stats selector, interest theme defaults, and Expedition Relics shelf...\n');

// ---------------------------------------------------------------------------
// 1. Deterministic theme resolver & starter theme initialization
// ---------------------------------------------------------------------------
check('resolveDefaultHQThemeId maps space, ocean, magic, superhero, dino interests and profile themes deterministically', () => {
  assert.equal(resolveDefaultHQThemeId({ interests: ['Space'] }), 'galactic_starship');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Robots'] }), 'galactic_starship');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Ocean Animals'] }), 'coral_grotto');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Magic', 'Dinosaurs'] }), 'wizard_spire');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Superheroes'] }), 'superhero_neon');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Dinosaurs'] }), 'dino_treehouse');
  assert.equal(resolveDefaultHQThemeId({ interests: ['Soccer'] }), 'dino_treehouse');
  assert.equal(resolveDefaultHQThemeId({ interests: [], equippedProfileTheme: 'theme_cosmic_blaster' }), 'galactic_starship');
  assert.equal(resolveDefaultHQThemeId({ interests: [], equippedProfileTheme: 'theme_deep_sea_diver' }), 'coral_grotto');
  assert.equal(resolveDefaultHQThemeId({ interests: [], equippedProfileTheme: 'theme_cyber_knight' }), 'superhero_neon');
  assert.equal(resolveDefaultHQThemeId({ interests: [], equippedProfileTheme: 'theme_dragon_emerald' }), 'dino_treehouse');
  assert.equal(resolveDefaultHQThemeId(null), 'dino_treehouse');

  const spaceHQ = createDefaultHeroHQ({ interests: ['Space'] });
  assert.equal(spaceHQ.themeId, 'galactic_starship');
});

check('addHero initializes hero.heroHQ.themeId to matched ROOM_THEMES ID and preserves saved themeId on existing heroes', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];
  store.state.taskCompletionLogs = [];
  store.state.movementSessionHistory = [];

  const spaceHero = store.addHero({ name: 'Nova', interests: ['Space'], switchToHero: true });
  const oceanHero = store.addHero({ name: 'Marina', interests: ['Ocean'], switchToHero: false });
  const magicHero = store.addHero({ name: 'Merlin', interests: ['Magic'], switchToHero: false });
  const superHero = store.addHero({ name: 'Bolt', interests: ['Superhero'], switchToHero: false });
  const defaultHero = store.addHero({ name: 'Sam', interests: ['Soccer'], switchToHero: false });

  assert.equal(spaceHero.heroHQ.themeId, 'galactic_starship', 'Space hero starts in galactic_starship');
  assert.equal(oceanHero.heroHQ.themeId, 'coral_grotto', 'Ocean hero starts in coral_grotto');
  assert.equal(magicHero.heroHQ.themeId, 'wizard_spire', 'Magic hero starts in wizard_spire');
  assert.equal(superHero.heroHQ.themeId, 'superhero_neon', 'Superhero hero starts in superhero_neon');
  assert.equal(defaultHero.heroHQ.themeId, 'dino_treehouse', 'Unmatched interest defaults to dino_treehouse');

  // Changing theme in Redecorate is preserved across normalization
  store.switchHero(spaceHero.id);
  spaceHero.heroHQ.themeId = 'wizard_spire';
  const normalized = store._normalizeHeroHQRecord(spaceHero.heroHQ, null, spaceHero.featuredTrophyIds, null, spaceHero);
  assert.equal(normalized.themeId, 'wizard_spire', 'Existing saved heroHQ.themeId is preserved');
});

// ---------------------------------------------------------------------------
// 2. Brand-new hero gets zero fabricated streak or chore trophies
// ---------------------------------------------------------------------------
check('Brand-new hero with zero activity receives only rookie_hero_crest (no fabricated streak or chore trophies)', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];
  store.state.taskCompletionLogs = [];
  store.state.movementSessionHistory = [];
  delete store.state.brushStreak;
  delete store.state.habitStreak;
  delete store.state.choresCompletedCount;
  delete store.state.completedTasksCount;

  const rookie = store.addHero({ name: 'Rookie', interests: ['Space'], switchToHero: true });
  const stats = store.getHeroHQProgressionStats(rookie.id);
  assert.equal(stats.brushStreak, 0, 'Brand-new hero has 0 brushStreak');
  assert.equal(stats.choreCount, 0, 'Brand-new hero has 0 choreCount');
  assert.equal(stats.movementSessions, 0, 'Brand-new hero has 0 movementSessions');
  assert.equal(stats.learningStars, 0, 'Brand-new hero has 0 learningStars');

  const trophies = getTrophiesForDisplay(store.state, stats);
  const trophyIds = trophies.map((t) => t.id);
  assert.deepEqual(trophyIds, ['rookie_hero_crest'], `Expected only rookie_hero_crest, got: ${trophyIds.join(', ')}`);
  assert.equal(trophyIds.includes('trophy_habit_flame'), false, 'Must not fabricate trophy_habit_flame');
  assert.equal(trophyIds.includes('trophy_chore_shield'), false, 'Must not fabricate trophy_chore_shield');
});

// ---------------------------------------------------------------------------
// 3. Two-hero isolation: HUD, trophies, and milestone unlocks
// ---------------------------------------------------------------------------
check('In a two-hero household, Hero A chores & brushing streak update Hero A only while Hero B stays at 0/0/0', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];
  store.state.taskCompletionLogs = [];
  store.state.movementSessionHistory = [];

  const heroA = store.addHero({ name: 'Hero A', interests: ['Space'], switchToHero: true });
  const heroB = store.addHero({ name: 'Hero B', interests: ['Ocean'], switchToHero: false });

  // Hero A completes 5 chores and builds a 3-day brushing streak
  for (let i = 0; i < 5; i++) {
    store.state.taskCompletionLogs.push({
      id: `log_a_${i}`,
      taskId: `chore_${i}`,
      heroId: heroA.id,
      completedAt: new Date().toISOString()
    });
  }
  const activeA = store.getSelectedHero();
  activeA.brushStreakData = { count: 3, lastDate: '2026-12-22', morningDate: '2026-12-22', eveningDate: null };
  activeA.brushStreak = 3;
  store.syncSelectedHeroToArray?.();

  // Check Hero A
  const statsA = store.getHeroHQProgressionStats(heroA.id);
  assert.equal(statsA.brushStreak, 3, 'Hero A brushStreak is 3');
  assert.equal(statsA.choreCount, 5, 'Hero A choreCount is 5');

  const unlockedA = store.checkHQMilestoneUnlocks();
  const unlockedReqsA = unlockedA.map((item) => item.milestoneRequirement);
  assert.ok(unlockedReqsA.includes('3_day_brush_streak'), 'Hero A unlocks 3_day_brush_streak furniture');
  assert.ok(unlockedReqsA.includes('5_chores_completed'), 'Hero A unlocks 5_chores_completed furniture');

  const trophiesA = getTrophiesForDisplay(store.state, statsA).map((t) => t.id);
  assert.ok(trophiesA.includes('trophy_habit_flame'), 'Hero A earns trophy_habit_flame');
  assert.ok(trophiesA.includes('trophy_chore_shield'), 'Hero A earns trophy_chore_shield');

  // Open Mission Desk Hologram HUD for Hero A
  teardownHeroHQView();
  mountHQ();
  const deskBtnA = document.getElementById('hq-slot-desk');
  assert.ok(deskBtnA, 'Mission desk button exists');
  deskBtnA.click();
  const hudHtmlA = mountHQ();
  assert.ok(hudHtmlA.includes('3 Days'), 'Hero A HUD shows 3 Days brushing streak');
  assert.ok(hudHtmlA.includes('5 Done'), 'Hero A HUD shows 5 Done chores');

  // Switch to Hero B -> strictly 0 chores, 0 streak, 0 milestone unlocks
  store.switchHero(heroB.id);
  const statsB = store.getHeroHQProgressionStats(heroB.id);
  assert.equal(statsB.brushStreak, 0, 'Hero B brushStreak remains 0');
  assert.equal(statsB.choreCount, 0, 'Hero B choreCount remains 0');

  const unlockedB = store.checkHQMilestoneUnlocks();
  assert.equal(unlockedB.length, 0, 'Hero B gets 0 milestone unlocks');

  const trophiesB = getTrophiesForDisplay(store.state, statsB).map((t) => t.id);
  assert.deepEqual(trophiesB, ['rookie_hero_crest'], 'Hero B only has rookie_hero_crest');

  // Switching heroes closes Hero A's hologram HUD; reopen for Hero B to verify isolated stats
  const switchedHtmlB = mountHQ();
  assert.equal(switchedHtmlB.includes('id="hq-close-hologram-btn"'), false, 'Hologram HUD closes on hero switch');
  const deskBtnB = document.getElementById('hq-slot-desk');
  assert.ok(deskBtnB, 'Mission desk button exists for Hero B');
  deskBtnB.click();
  const hudHtmlB = mountHQ();
  assert.ok(hudHtmlB.includes('0 Days'), 'Hero B HUD shows 0 Days brushing streak');
  assert.ok(hudHtmlB.includes('0 Done'), 'Hero B HUD shows 0 Done chores');

  // Close hologram HUD
  const closeHudBtn = document.getElementById('hq-close-hologram-btn');
  if (closeHudBtn) closeHudBtn.click();
});

// ---------------------------------------------------------------------------
// 4. Learning stars (3 & 5) & Movement session unlocks
// ---------------------------------------------------------------------------
check('Earning 3 and 5 stars in hero.gameMasteryMap unlocks learning_streak_3, learning_streak_5, and trophy_scholar_owl', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];
  store.state.taskCompletionLogs = [];
  store.state.movementSessionHistory = [];

  const scholar = store.addHero({ name: 'Scholar', interests: ['Magic'], switchToHero: true });
  const sibling = store.addHero({ name: 'Sibling', interests: ['Dinosaurs'], switchToHero: false });

  // 3 stars -> unlocks learning_streak_3 & trophy_scholar_owl, not learning_streak_5 yet
  const activeScholar = store.getSelectedHero();
  activeScholar.gameMasteryMap = {
    phonics_forest: { stars: 3, completedCount: 1, highScore: 3 }
  };
  const stats3 = store.getHeroHQProgressionStats(scholar.id);
  assert.equal(stats3.learningStars, 3);
  const unlocked3 = store.checkHQMilestoneUnlocks().map((i) => i.milestoneRequirement);
  assert.ok(unlocked3.includes('learning_streak_3'), '3 stars unlocks learning_streak_3');
  assert.equal(unlocked3.includes('learning_streak_5'), false, '3 stars does not yet unlock learning_streak_5');
  assert.ok(
    getTrophiesForDisplay(store.state, stats3).some((t) => t.id === 'trophy_scholar_owl'),
    '3 stars unlocks trophy_scholar_owl'
  );

  // 5 stars -> unlocks learning_streak_5
  activeScholar.gameMasteryMap.number_galaxy = { stars: 2, completedCount: 1, highScore: 2 };
  const stats5 = store.getHeroHQProgressionStats(scholar.id);
  assert.equal(stats5.learningStars, 5);
  const unlocked5 = store.checkHQMilestoneUnlocks().map((i) => i.milestoneRequirement);
  assert.ok(unlocked5.includes('learning_streak_5'), '5 stars unlocks learning_streak_5');
  assert.ok(unlocked5.includes('learning_math_1'), 'number_galaxy mastery unlocks learning_math_1');

  // Cleaning up the Cavity Knight (a villain kids can battle) unlocks the Skyline Signal Spotlight
  assert.ok(HYGIENE_BOSSES.some((b) => b.id === 'cavity_knight'), 'cavity_knight is a current villain');
  assert.equal(unlocked5.includes('boss_cavity_knight'), false, 'spotlight stays locked before the battle');
  activeScholar.colosseumBossesDefeated = ['cavity_knight'];
  assert.ok(
    store.checkHQMilestoneUnlocks().some((i) => i.id === 'superhero_signal_beacon'),
    'cavity_knight unlocks superhero_signal_beacon'
  );

  // Sibling stays unaffected
  store.switchHero(sibling.id);
  const siblingStats = store.getHeroHQProgressionStats(sibling.id);
  assert.equal(siblingStats.learningStars, 0);
  assert.equal(
    getTrophiesForDisplay(store.state, siblingStats).some((t) => t.id === 'trophy_scholar_owl'),
    false,
    'Sibling does not receive trophy_scholar_owl'
  );
});

check('Completing a movement session tracked by getMovementStats(hero.id) unlocks trophy_dance_star for that hero only', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];
  store.state.movementSessionHistory = [];

  const dancer = store.addHero({ name: 'Dancer', interests: ['Superhero'], switchToHero: true });
  const watcher = store.addHero({ name: 'Watcher', interests: ['Ocean'], switchToHero: false });

  store.state.movementSessionHistory.push({
    id: 'move_1',
    heroId: dancer.id,
    routineId: 'freestyle_disco',
    durationMinutes: 5,
    completedAt: new Date().toISOString()
  });

  store.switchHero(dancer.id);
  const dancerStats = store.getHeroHQProgressionStats(dancer.id);
  assert.equal(dancerStats.movementSessions, 1);
  assert.ok(
    getTrophiesForDisplay(store.state, dancerStats).some((t) => t.id === 'trophy_dance_star'),
    'Dancer earns trophy_dance_star'
  );

  store.switchHero(watcher.id);
  const watcherStats = store.getHeroHQProgressionStats(watcher.id);
  assert.equal(watcherStats.movementSessions, 0);
  assert.equal(
    getTrophiesForDisplay(store.state, watcherStats).some((t) => t.id === 'trophy_dance_star'),
    false,
    'Watcher does not earn trophy_dance_star'
  );
});

// ---------------------------------------------------------------------------
// 5. Expedition Relics shelf in All Trophies Showcase modal
// ---------------------------------------------------------------------------
check('Claimed Pet Expedition artifact displays in Expedition Relics shelf for earning hero only, with inspection details', () => {
  store.init();
  walletService._resetForTest();
  store.state.heroes = [];

  const explorer = store.addHero({ name: 'Explorer', interests: ['Ocean'], switchToHero: true });
  const stayHome = store.addHero({ name: 'Homebody', interests: ['Dinosaurs'], switchToHero: false });

  const droppedRelic = EXPEDITION_ARTIFACTS.find((a) => a.id === 'star_coral');
  assert.ok(droppedRelic, 'star_coral exists in EXPEDITION_ARTIFACTS');
  const activeExplorer = store.getSelectedHero();
  activeExplorer.unlockedArtifacts = [droppedRelic];
  store.syncActiveHeroMirrorsToState();

  // Open All Trophies Showcase modal as Explorer
  teardownHeroHQView();
  mountHQ();
  const viewAllBtn = document.getElementById('hq-view-all-trophies-btn');
  assert.ok(viewAllBtn, 'All Trophies button exists');
  viewAllBtn.click();

  let modalHtml = mountHQ();
  assert.ok(modalHtml.includes('id="hq-expedition-relics-shelf"'), 'Expedition Relics shelf renders inside modal');
  assert.ok(modalHtml.includes('1/4 Discovered'), 'Explorer sees 1/4 Discovered relics');
  assert.ok(modalHtml.includes(droppedRelic.name), 'Earned relic name displays for Explorer');
  assert.ok(modalHtml.includes('data-inspect-artifact-id="star_coral"'), 'Earned relic button has data-inspect-artifact-id');
  assert.ok(modalHtml.includes('data-artifact-unlocked="true"'), 'Earned relic is marked unlocked');
  assert.ok(modalHtml.includes('Undiscovered Relic'), 'Locked silhouettes render for unearned relics');

  // Tap earned relic to inspect details
  const relicBtn = document.querySelector('[data-inspect-artifact-id="star_coral"]');
  assert.ok(relicBtn, 'star_coral inspect button exists');
  relicBtn.click();
  modalHtml = mountHQ();
  assert.ok(modalHtml.includes('id="hq-artifact-inspect-panel"'), 'Artifact inspection detail panel opens');
  assert.ok(modalHtml.includes(droppedRelic.desc), 'Artifact inspection panel displays relic description');
  assert.ok(modalHtml.includes('Starlight Coral Reef'), 'Artifact inspection panel displays biome name');

  // Switch to StayHome sibling -> modal closes on hero switch; reopen to verify 0/4 Discovered, no star_coral leaked
  store.switchHero(stayHome.id);
  const switchedSiblingHtml = mountHQ();
  assert.equal(switchedSiblingHtml.includes('id="hq-expedition-relics-shelf"'), false, 'All Trophies modal closes on hero switch');
  const siblingViewAllBtn = document.getElementById('hq-view-all-trophies-btn');
  assert.ok(siblingViewAllBtn, 'All Trophies button exists for sibling');
  siblingViewAllBtn.click();
  const siblingModalHtml = mountHQ();
  assert.ok(siblingModalHtml.includes('0/4 Discovered'), 'Sibling sees 0/4 Discovered relics');
  assert.equal(siblingModalHtml.includes(droppedRelic.name), false, 'Sibling does not see Explorer earned relic');

  // Close modal cleanly
  const closeBtn = document.getElementById('hq-close-all-trophies-btn');
  if (closeBtn) closeBtn.click();
});

console.log('\n=============================================');
console.log(`PER-HERO HQ VERIFICATION: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');

if (failed > 0) {
  process.exit(1);
}
process.exit(0);
