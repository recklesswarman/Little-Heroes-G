// Verifies centralized sub-view return-target metadata in routeManifest.js,
// shared return-target resolution/navigation helpers in store.js, and
// destination-aware top-left back pills in MathLabView, LetterSoundsView, and StoryLibraryView.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  ROUTE_MANIFEST,
  getViewBackLabel,
  getDefaultReturnView,
  resolveCanonicalView
} from '../src/routing/routeManifest.js';
import { store } from '../src/state/store.js';
import {
  renderMathLabView,
  attachMathLabListeners,
  abandonSession as abandonMathSession
} from '../src/views/MathLabView.js';
import {
  renderLetterSoundsView,
  attachLetterSoundsListeners,
  abandonSession as abandonLetterSession
} from '../src/views/LetterSoundsView.js';
import {
  renderStoryLibraryView,
  attachStoryLibraryListeners,
  __resetStoryLibraryStateForTests
} from '../src/views/StoryLibraryView.js';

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

function stripHtmlTags(markup) {
  let out = '';
  let insideTag = false;
  for (let i = 0; i < markup.length; i++) {
    const ch = markup[i];
    if (ch === '<') insideTag = true;
    else if (ch === '>') insideTag = false;
    else if (!insideTag) out += ch;
  }
  return out;
}

function getButtonLabel(html, id) {
  const re = new RegExp(`<button[^>]*id="${id}"[^>]*>([\\s\\S]*?)</button>`);
  const match = html.match(re);
  assert.ok(match, `Expected button #${id} in rendered HTML`);
  return stripHtmlTags(match[1]).replace(/\s+/g, ' ').trim();
}

// Configure an authenticated household + hero so navigation is unrestricted
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.heroes = [
  {
    id: 'hero_sky',
    name: 'Sky',
    age: 6,
    points: 200,
    coins: 120,
    practicedLetters: [],
    hasChosenStarterPet: true,
    unlockedPetIds: ['rex']
  }
];
store.state.selectedHero = store.state.heroes[0];

console.log('🧭 Verifying Centralized Sub-View Return Targets...\n');

check('routeManifest defines backLabel and defaultReturnView for canonical routes', () => {
  for (const entry of ROUTE_MANIFEST) {
    assert.equal(typeof entry.backLabel, 'string', `${entry.id} must define string backLabel`);
    assert.ok(entry.backLabel.trim().length > 0, `${entry.id} backLabel must be non-empty`);
    assert.ok('defaultReturnView' in entry, `${entry.id} must define defaultReturnView`);
  }
  assert.equal(getDefaultReturnView('math_lab'), 'world_map');
  assert.equal(getDefaultReturnView('letter_sounds'), 'world_map');
  assert.equal(getDefaultReturnView('story_library'), 'world_map');
  assert.equal(getDefaultReturnView('dino_workout'), 'pet_sanctuary');
  assert.equal(getViewBackLabel('world_map'), 'Map');
  assert.equal(getViewBackLabel('dashboard'), 'Daily Quests');
  assert.equal(getViewBackLabel('bedtime_story'), 'Bedtime Stories');
});

check('Opening math_lab, letter_sounds, or story_library from world_map shows ← Map and returns to world_map', () => {
  const labs = [
    { view: 'math_lab', btnId: 'math-lab-back-btn', render: renderMathLabView, attach: attachMathLabListeners },
    { view: 'letter_sounds', btnId: 'letter-sounds-back-btn', render: renderLetterSoundsView, attach: attachLetterSoundsListeners },
    { view: 'story_library', btnId: 'story-library-back-btn', render: renderStoryLibraryView, attach: attachStoryLibraryListeners }
  ];

  for (const lab of labs) {
    __resetStoryLibraryStateForTests();
    abandonMathSession();
    abandonLetterSession();

    store.navigate('world_map');
    store.navigate(lab.view);

    const resolved = store.getSubViewReturnTarget(lab.view);
    assert.deepEqual(resolved, { view: 'world_map', label: 'Map' }, `${lab.view} resolves world_map target`);

    const html = lab.render();
    assert.equal(getButtonLabel(html, lab.btnId), '← Map', `${lab.view} renders ← Map back pill`);
    assert.ok(html.includes('min-h-[44px]'), `${lab.view} back pill preserves 44px minimum touch target`);

    document.body.innerHTML = html;
    lab.attach();
    document.getElementById(lab.btnId)?.click();

    assert.equal(resolveCanonicalView(store.state.activeView), 'world_map', `${lab.view} back click returns to world_map`);
  }
});

check('Opening story_library from bedtime_story shows ← Bedtime Stories and returns to bedtime_story', () => {
  __resetStoryLibraryStateForTests();
  store.navigate('bedtime_story');
  store.navigate('story_library');

  const resolved = store.getSubViewReturnTarget('story_library');
  assert.deepEqual(resolved, { view: 'bedtime_story', label: 'Bedtime Stories' });

  const html = renderStoryLibraryView();
  assert.equal(getButtonLabel(html, 'story-library-back-btn'), '← Bedtime Stories');

  document.body.innerHTML = html;
  attachStoryLibraryListeners();
  document.getElementById('story-library-back-btn')?.click();

  assert.equal(resolveCanonicalView(store.state.activeView), 'bedtime_story');
});

check('Opening math_lab or letter_sounds from dashboard shows ← Daily Quests and returns to dashboard', () => {
  store.navigate('dashboard');
  store.navigate('math_lab');
  let html = renderMathLabView();
  assert.equal(getButtonLabel(html, 'math-lab-back-btn'), '← Daily Quests');
  document.body.innerHTML = html;
  attachMathLabListeners();
  document.getElementById('math-lab-back-btn')?.click();
  assert.equal(resolveCanonicalView(store.state.activeView), 'dashboard');

  store.navigate('dashboard');
  store.navigate('letters');
  html = renderLetterSoundsView();
  assert.equal(getButtonLabel(html, 'letter-sounds-back-btn'), '← Daily Quests');
  document.body.innerHTML = html;
  attachLetterSoundsListeners();
  document.getElementById('letter-sounds-back-btn')?.click();
  assert.equal(resolveCanonicalView(store.state.activeView), 'dashboard');
});

check('MathLabView preserves two-step back behavior (← All games -> simulation list -> ← Map)', () => {
  abandonMathSession();
  store.navigate('world_map');
  store.navigate('math_lab');

  let html = renderMathLabView();
  assert.equal(getButtonLabel(html, 'math-lab-back-btn'), '← Map');
  document.body.innerHTML = html;
  attachMathLabListeners();

  // Open a simulation
  document.querySelector('[data-math-lab-sim="number-play"]')?.click();
  html = renderMathLabView();
  assert.ok(html.includes('data-math-lab-stage'), 'Simulation stage rendered');
  assert.equal(getButtonLabel(html, 'math-lab-back-btn'), '← All games');

  // Step 1: back closes simulation and stays in math_lab
  document.body.innerHTML = html;
  attachMathLabListeners();
  document.getElementById('math-lab-back-btn')?.click();
  assert.equal(resolveCanonicalView(store.state.activeView), 'math_lab', 'Step 1 stays in math_lab');
  html = renderMathLabView();
  assert.ok(!html.includes('data-math-lab-stage'), 'Step 1 closes active simulation');
  assert.equal(getButtonLabel(html, 'math-lab-back-btn'), '← Map', 'List screen restores resolved ← Map label');

  // Step 2: back exits math_lab to world_map
  document.body.innerHTML = html;
  attachMathLabListeners();
  document.getElementById('math-lab-back-btn')?.click();
  assert.equal(resolveCanonicalView(store.state.activeView), 'world_map', 'Step 2 exits math_lab to world_map');
});

check('Direct URL entry / reload (historyMode replace) on labs falls back to world_map (← Map)', () => {
  for (const [view, render, btnId] of [
    ['math_lab', renderMathLabView, 'math-lab-back-btn'],
    ['letter_sounds', renderLetterSoundsView, 'letter-sounds-back-btn'],
    ['story_library', renderStoryLibraryView, 'story-library-back-btn']
  ]) {
    // Simulate fresh boot where defaultState starts on dashboard and main.js calls navigate(initialRoute, { historyMode: 'replace' })
    store.state.activeView = 'dashboard';
    store.state.previousView = 'dashboard';
    store.navigate(view, { historyMode: 'replace' });

    assert.deepEqual(
      store.getSubViewReturnTarget(view),
      { view: 'world_map', label: 'Map' },
      `Fresh direct URL load on ${view} falls back to world_map`
    );
    assert.equal(getButtonLabel(render(), btnId), '← Map');

    // Simulate reload when persisted activeView is already the lab and previousView was stale 'dashboard'
    store.state.activeView = view;
    store.state.previousView = 'dashboard';
    store.navigate(view, { historyMode: 'replace' });

    assert.deepEqual(
      store.getSubViewReturnTarget(view),
      { view: 'world_map', label: 'Map' },
      `Reload on ${view} falls back to world_map`
    );
  }
});

check('Explicit returnTo override, self-loop guard, and dino_workout compatibility work', () => {
  store.navigate('world_map');
  store.navigate('math_lab', { returnTo: 'bedtime_story' });
  assert.deepEqual(store.getSubViewReturnTarget('math_lab'), {
    view: 'bedtime_story',
    label: 'Bedtime Stories'
  });

  // Self-loop guard: previousView equal to activeView must fall back to defaultReturnView
  store.clearSubViewReturnView('math_lab');
  store.state.activeView = 'math_lab';
  store.state.previousView = 'math_lab';
  assert.deepEqual(store.getSubViewReturnTarget('math_lab'), {
    view: 'world_map',
    label: 'Map'
  });

  // Dino workout return compatibility
  store.navigate('dance_party');
  store.navigate('dino_workout');
  assert.equal(store.getDinoWorkoutReturnView(), 'dance_party');
  store.clearDinoWorkoutReturnView();
  store.state.previousView = 'dino_workout';
  assert.equal(store.getDinoWorkoutReturnView(), 'pet_sanctuary');
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
