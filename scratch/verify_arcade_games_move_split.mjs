/**
 * verify_arcade_games_move_split.mjs
 *
 * Verifies the Arcade Games / Move two-segment split and Dino Workout routing:
 * 1. Opening /arcade defaults to Games segment with ARCADE GAMES pill (sports_esports).
 * 2. Starlight Games & Original Classics render with plain-language kid-friendly labels
 *    and zero technical developer jargon (60 FPS, Parallax Runner, Match-3 Shooter, Path Labyrinth).
 * 3. Switching to Move segment shows MOVEMENT & DANCE pill (fitness_center), Pet Dance Partner,
 *    featured Dino Workout Studio card, and all 4 Guided Movement Quests.
 * 4. routeManifest binds dino_workout (/workout) activeNav to dance_party (Arcade tab).
 * 5. Launching Dino Workout from Move segment highlights Arcade tab and returns to Move segment on exit.
 * 6. Launching Dino Workout from Pet Sanctuary or Daily Journey (dashboard) returns to the originating view.
 * 7. Returning to /arcade fresh from another view defaults back to Games segment.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderDancePartyView,
  attachDancePartyEvents,
  abandonDancePartyIfRunning,
  getArcadeSegment
} from '../src/views/DancePartyView.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners
} from '../src/views/DinoWorkoutView.js';
import { getActiveNavTarget, resolveRouteFromLocation } from '../src/routing/routeManifest.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { MOVEMENT_ROUTINES } from '../src/data/movementRoutinesData.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('🎮 Verifying Arcade Games / Move Split & Dino Workout Return Context...\n');

// Setup authenticated onboarded hero
store.completeOnboarding({ save: false });
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.householdSetupStep = 'ready';
store.state.isPreviewMode = false;
store.state.selectedHero = {
  ...store.state.selectedHero,
  id: 'hero_arcade_split',
  name: 'Sunny',
  coins: 120,
  unlockedPetIds: ['2'],
  activePetId: '2',
  gameDifficulty: 'medium'
};

check('Opening /arcade defaults to Games segment with ARCADE GAMES pill and plain-language badges', () => {
  abandonDancePartyIfRunning();
  store.navigate('dance_party');
  assert.equal(getArcadeSegment(), 'games');

  const html = renderDancePartyView();
  assert.ok(html.includes('ARCADE GAMES'), 'Header pill should say ARCADE GAMES');
  assert.ok(html.includes('sports_esports'), 'Header pill should use sports_esports icon');
  assert.ok(html.includes('id="arcade-tab-games"') && html.includes('aria-selected="true"'), 'Games tab must be active');
  assert.ok(html.includes('id="arcade-tab-move"') && html.includes('aria-selected="false"'), 'Move tab must be inactive');
  assert.ok(html.includes('Starlight Games'), 'Must show Starlight Games section');
  assert.ok(html.includes('Featured Games'), 'Must show plain-language Featured Games subtitle');
  assert.ok(html.includes('Jump &amp; Run') || html.includes('Jump & Run'), 'Must show Jump & Run badge');
  assert.ok(html.includes('Reflex Bop'), 'Must show Reflex Bop badge');
  assert.ok(html.includes('Bubble Pop'), 'Must show Bubble Pop badge');
  assert.ok(html.includes('Treasure Maze'), 'Must show Treasure Maze badge');
  assert.ok(html.includes('Original Classics'), 'Must show Original Classics section');
  assert.ok(html.includes('id="arcade-switch-to-move-prompt"'), 'Must show Move tab prompt card');

  // Verify zero technical jargon
  for (const jargon of ['60 FPS', 'Parallax Runner', 'Match-3 Shooter', 'Path Labyrinth']) {
    assert.ok(!html.includes(jargon), `Technical jargon "${jargon}" must not appear in Arcade view`);
  }
});

check('Clicking Move tab switches to Move segment with MOVEMENT & DANCE pill, Dino Workout Studio, warmup, and 4 quests', () => {
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();

  const moveTab = document.getElementById('arcade-tab-move');
  assert.ok(moveTab, 'Move tab button must exist');
  moveTab.click();
  assert.equal(getArcadeSegment(), 'move');

  const moveHtml = renderDancePartyView();
  assert.ok(moveHtml.includes('MOVEMENT &amp; DANCE'), 'Header pill should say MOVEMENT & DANCE on Move');
  assert.ok(moveHtml.includes('fitness_center'), 'Header pill should use fitness_center icon on Move');
  assert.ok(moveHtml.includes('Tap to Warm Up!'), 'Move segment must render Pet Dance Partner warmup');
  assert.ok(moveHtml.includes('Dino Workout Studio'), 'Move segment must render featured Dino Workout Studio card');
  assert.ok(moveHtml.includes('id="arcade-launch-dino-workout-btn"'), 'Move segment must render Dino Workout launch button');
  assert.ok(moveHtml.includes('Guided Movement Quests'), 'Move segment must render Guided Movement Quests');
  for (const routine of MOVEMENT_ROUTINES) {
    assert.ok(moveHtml.includes(routine.title), `Move segment must render routine "${routine.title}"`);
  }
});

check('Clicking the bottom Move prompt card from Games switches to Move segment', () => {
  abandonDancePartyIfRunning();
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
  assert.equal(getArcadeSegment(), 'games');

  const promptBtn = document.getElementById('arcade-switch-to-move-prompt');
  assert.ok(promptBtn, 'Move prompt button must exist on Games tab');
  promptBtn.click();
  assert.equal(getArcadeSegment(), 'move');
});

check('routeManifest maps dino_workout (/workout) activeNav to dance_party and highlights Arcade tab', () => {
  assert.equal(resolveRouteFromLocation('/workout', ''), 'dino_workout');
  assert.equal(resolveRouteFromLocation('/arcade', ''), 'dance_party');
  const activeNav = getActiveNavTarget('dino_workout');
  assert.deepEqual(activeNav, { region: 'bottom', id: 'dance_party' });

  store.state.activeView = 'dino_workout';
  const navHtml = renderBottomNav();
  assert.match(navHtml, /data-nav-id="dance_party"[^>]*aria-current="page"/, 'Arcade tab must be highlighted on dino_workout');
});

check('Launching Dino Workout from Move segment returns to dance_party Move segment on exit', () => {
  abandonDancePartyIfRunning();
  store.navigate('dance_party');
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
  document.getElementById('arcade-tab-move').click();

  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
  const launchBtn = document.getElementById('arcade-launch-dino-workout-btn');
  assert.ok(launchBtn, 'Dino Workout launch button must exist');
  launchBtn.click();
  assert.equal(store.state.activeView, 'dino_workout');

  // Simulate main.js abandoning outgoing dance_party view on route change
  abandonDancePartyIfRunning();
  assert.equal(getArcadeSegment(), 'games');

  // Render DinoWorkoutView and click close
  document.body.setMockHtml(renderDinoWorkoutView());
  attachDinoWorkoutListeners();
  const closeBtn = document.getElementById('btn-close-workout');
  assert.ok(closeBtn, 'Dino Workout close button must exist');
  closeBtn.click();

  assert.equal(store.state.activeView, 'dance_party', 'Exiting Dino Workout must return to dance_party');
  const returnedHtml = renderDancePartyView();
  assert.equal(getArcadeSegment(), 'move', 'Returning from Dino Workout must restore Move segment');
  assert.ok(returnedHtml.includes('MOVEMENT &amp; DANCE'), 'Returned view must render Move header pill');
});

check('Launching Dino Workout from Pet Sanctuary returns to pet_sanctuary on exit', () => {
  store.navigate('pet_sanctuary');
  store.navigate('dino_workout');
  assert.equal(store.state.activeView, 'dino_workout');

  document.body.setMockHtml(renderDinoWorkoutView());
  attachDinoWorkoutListeners();
  document.getElementById('btn-close-workout').click();

  assert.equal(store.state.activeView, 'pet_sanctuary', 'Exiting Dino Workout from Pet Sanctuary must return to pet_sanctuary');
});

check('Launching Dino Workout from Daily Journey (dashboard) returns to dashboard on exit', () => {
  store.navigate('dashboard');
  store.navigate('dino_workout');
  assert.equal(store.state.activeView, 'dino_workout');

  document.body.setMockHtml(renderDinoWorkoutView());
  attachDinoWorkoutListeners();
  document.getElementById('btn-close-workout').click();

  assert.equal(store.state.activeView, 'dashboard', 'Exiting Dino Workout from Daily Journey must return to dashboard');
});

check('Opening /arcade fresh after navigating away defaults back to Games segment', () => {
  store.navigate('dashboard');
  abandonDancePartyIfRunning();
  store.navigate('dance_party');
  const html = renderDancePartyView();
  assert.equal(getArcadeSegment(), 'games');
  assert.ok(html.includes('ARCADE GAMES'));
});

console.log(`\n=============================================`);
console.log(`ARCADE GAMES / MOVE SPLIT: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
process.exit(failed > 0 ? 1 : 0);
