// Verifies centralized hero-switch & leave-view lifecycle teardown across
// WorldAdventureMapView, DancePartyView, MathLabView, LetterSoundsView,
// hero-locked reward/mastery attribution in store.js, and MathLabView's
// active-hero pill, loading state, and Explorer-palette offline recovery UI.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { loadView, abandonViewSession, resetAllViewSessions } from '../src/views/viewRegistry.js';
import { PHET_SIMS } from '../shared/phetSims.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🛡️ Hero-Switch & Leave-View Lifecycle + Hero-Locked Rewards');

// Load all four affected views through viewRegistry so resetAllViewSessions / abandonViewSession track them
const [worldMapMod, dancePartyMod, mathLabMod, letterSoundsMod] = await Promise.all([
  loadView('world_map'),
  loadView('dance_party'),
  loadView('math_lab'),
  loadView('letter_sounds')
]);

// Ensure two distinct heroes exist for sibling switching tests
const heroA = store.state.heroes[0];
store.editHero(heroA.id, { name: 'Leo', gameDifficulty: 'hard' });
const heroB = store.addHero({ name: 'Maya', gameDifficulty: 'easy' });
store.switchHero(heroA.id);

await test('store.switchHero() broadcasts teardown to registered listeners synchronously', () => {
  const events = [];
  const unsub = store.onHeroSwitch((payload) => events.push(payload));
  store.switchHero(heroB.id);
  assert.equal(events.length, 1);
  assert.equal(events[0].prevHeroId, heroA.id);
  assert.equal(events[0].nextHeroId, heroB.id);
  assert.equal(events[0].reason, 'hero_switch');
  unsub();
  store.switchHero(heroA.id);
  assert.equal(events.length, 1, 'unsubscribed listener is not called');
});

await test('WorldAdventureMapView resets mid-quiz on switchHero and leave-view, and drops pending setTimeout', () => {
  // Launch a quiz for Hero A via selectedAdventureGameId
  store.switchHero(heroA.id);
  store.navigate('world_map', { gameId: 'rex_number_dash' });
  let html = worldMapMod.renderWorldAdventureMapView();
  assert.ok(html.includes('world-game-exit-btn'), 'quiz arena is open for Hero A');

  // Switch sibling mid-quiz -> must reset immediately
  store.switchHero(heroB.id);
  html = worldMapMod.renderWorldAdventureMapView();
  assert.ok(!html.includes('world-game-exit-btn'), 'WorldAdventureMapView resets to map on hero switch');
  assert.equal(store.state.selectedAdventureGameId, null);

  // Open quiz again and leave view via abandonViewSession('world_map')
  store.navigate('dashboard');
  store.navigate('world_map', { gameId: 'rex_word_wall' });
  html = worldMapMod.renderWorldAdventureMapView();
  assert.ok(html.includes('world-game-exit-btn'), 'quiz arena is open for Hero B');
  assert.equal(abandonViewSession('world_map'), true);
  html = worldMapMod.renderWorldAdventureMapView();
  assert.ok(!html.includes('world-game-exit-btn'), 'abandonViewSession resets WorldAdventureMapView');
});

await test('DancePartyView resets arcadeMode to hub on hero switch and leave-view', () => {
  // No bedtime, so the games open at whatever hour the test runs.
  for (const h of [store.state.selectedHero, ...store.state.heroes]) h.bedtimeCurfew = '';
  store.switchHero(heroA.id);
  document.body.innerHTML = dancePartyMod.renderDancePartyView();
  dancePartyMod.attachDancePartyListeners();

  // Enter Color Dash sub-game
  const launchColorDash = document.getElementById('launch-color-dash-btn');
  assert.ok(launchColorDash, 'hub renders Color Dash button');
  launchColorDash.click();
  let html = dancePartyMod.renderDancePartyView();
  assert.ok(!html.includes('launch-color-dash-btn'), 'entered Color Dash sub-view');

  // Switch hero -> resets arcadeMode back to hub
  store.switchHero(heroB.id);
  html = dancePartyMod.renderDancePartyView();
  assert.ok(html.includes('launch-color-dash-btn'), 'hero switch resets DancePartyView to hub');

  // Re-enter Color Dash and leave view via abandonViewSession('dance_party')
  document.body.innerHTML = html;
  dancePartyMod.attachDancePartyListeners();
  document.getElementById('launch-color-dash-btn').click();
  assert.ok(!dancePartyMod.renderDancePartyView().includes('launch-color-dash-btn'));
  assert.equal(abandonViewSession('dance_party'), true);
  assert.ok(dancePartyMod.renderDancePartyView().includes('launch-color-dash-btn'), 'leave-view resets DancePartyView to hub');
});

await test('MathLabView clears open sim on hero switch and leave-view, returning orderedSims(hero)', () => {
  store.switchHero(heroA.id);
  document.body.innerHTML = mathLabMod.renderMathLabView();
  mathLabMod.attachMathLabListeners();

  // Open a sim for Hero A
  const simBtn = document.querySelector(`[data-math-lab-sim="${PHET_SIMS[0].id}"]`);
  assert.ok(simBtn, 'sim card rendered in picker');
  simBtn.click();
  let html = mathLabMod.renderMathLabView();
  assert.ok(html.includes('data-math-lab-stage'), 'sim stage is open');
  assert.ok(html.includes('Playing as Leo'), 'active-hero pill shows Hero A name');
  assert.ok(html.includes('← All games'), 'header back button says ← All games');
  assert.ok(html.includes('aria-live="polite"'), 'loading state uses aria-live="polite"');

  // Switch to Hero B (easy difficulty) -> picker resets and Kindergarten sims come first
  store.switchHero(heroB.id);
  html = mathLabMod.renderMathLabView();
  assert.ok(!html.includes('data-math-lab-stage'), 'sim stage closed on hero switch');
  assert.ok(html.includes('Playing as Maya'), 'active-hero pill updates to Hero B');
  assert.ok(!html.includes('← All games') && html.includes(store.getSubViewReturnTarget('math_lab').label), 'back button returns to resolved exit label in picker');
  const firstExpectedId = mathLabMod.orderedSims(heroB)[0].id;
  const firstRenderedMatch = html.match(/data-math-lab-sim="([^"]+)"/);
  assert.equal(firstRenderedMatch?.[1], firstExpectedId, 'picker renders orderedSims(hero) for new hero');

  // Open a sim for Hero B, then leave via abandonViewSession('math_lab')
  document.body.innerHTML = html;
  mathLabMod.attachMathLabListeners();
  document.querySelector(`[data-math-lab-sim="${firstExpectedId}"]`).click();
  assert.ok(mathLabMod.renderMathLabView().includes('data-math-lab-stage'));
  assert.equal(abandonViewSession('math_lab'), true);
  assert.ok(!mathLabMod.renderMathLabView().includes('data-math-lab-stage'), 'leave-view resets MathLabView to picker');
});

await test('MathLabView offline recovery card renders Explorer palette with working Try again, All games, and Number Dash', () => {
  store.switchHero(heroA.id);
  store.navigate('math_lab');
  const origOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  try {
    document.body.innerHTML = mathLabMod.renderMathLabView();
    mathLabMod.attachMathLabListeners();
    document.querySelector('[data-math-lab-sim="fractions-intro"]').click();
    const html = mathLabMod.renderMathLabView();
    assert.ok(html.includes('data-math-lab-error'), 'offline state renders recovery card');
    assert.ok(html.includes("Fractions: Intro couldn't load") || html.includes("couldn't load"), 'headline shown');
    assert.ok(html.includes('Try again'), 'Try again button rendered');
    assert.ok(html.includes('Race in Number Dash'), 'Race in Number Dash button rendered');
    assert.ok(html.includes('← All games'), 'All games button rendered');
    assert.ok(html.includes('#0b1f3a') && html.includes('#34d399') && html.includes('#00d2ff'), 'uses Explorer palette');
    assert.ok(!/#(?:ff7eb6|ec4899|a855f7|a78bfa|9b59b6)/i.test(html), 'zero pink or purple in MathLabView markup');

    // Verify Try again, All games, and Race in Number Dash wiring
    document.body.innerHTML = html;
    mathLabMod.attachMathLabListeners();
    document.getElementById('math-lab-retry-btn').click();
    assert.ok(mathLabMod.renderMathLabView().includes('data-math-lab-error'), 'Try again stays in recovery while offline');

    document.getElementById('math-lab-dash-btn').click();
    assert.equal(store.state.activeView, 'world_map', 'Race in Number Dash navigates to world_map');
    assert.equal(store.state.selectedAdventureGameId, 'rex_number_dash', 'Race in Number Dash launches rex_number_dash');
    assert.ok(!mathLabMod.renderMathLabView().includes('data-math-lab-stage'), 'MathLabView resets after launching Number Dash');

    // Re-open offline and test ← All games button
    document.body.innerHTML = mathLabMod.renderMathLabView();
    mathLabMod.attachMathLabListeners();
    document.querySelector('[data-math-lab-sim="fractions-intro"]').click();
    document.body.innerHTML = mathLabMod.renderMathLabView();
    mathLabMod.attachMathLabListeners();
    document.getElementById('math-lab-back-btn').click();
    assert.ok(!mathLabMod.renderMathLabView().includes('data-math-lab-stage'), '← All games returns to picker');
  } finally {
    if (origOnLine) {
      Object.defineProperty(navigator, 'onLine', origOnLine);
    } else {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    }
    mathLabMod.abandonSession();
  }
});

await test('LetterSoundsView clears selected focus banner on hero switch and leave-view', () => {
  store.switchHero(heroA.id);
  document.body.innerHTML = letterSoundsMod.renderLetterSoundsView();
  letterSoundsMod.attachLetterSoundsListeners();

  const letterM = document.querySelector('[data-letter="M"]');
  assert.ok(letterM, 'letter M card exists');
  letterM.click();
  let html = letterSoundsMod.renderLetterSoundsView();
  assert.ok(html.includes('data-letter-focus="M"'), 'focus banner shown for selected letter M');

  // Switch sibling -> focus banner must clear
  store.switchHero(heroB.id);
  html = letterSoundsMod.renderLetterSoundsView();
  assert.ok(!html.includes('data-letter-focus='), 'focus banner cleared on hero switch');

  // Select letter A, then leave view via abandonViewSession('letters') alias
  document.body.innerHTML = html;
  letterSoundsMod.attachLetterSoundsListeners();
  document.querySelector('[data-letter="A"]').click();
  assert.ok(letterSoundsMod.renderLetterSoundsView().includes('data-letter-focus="A"'));
  assert.equal(abandonViewSession('letters'), true, 'canonical alias resolves to letter_sounds');
  assert.ok(!letterSoundsMod.renderLetterSoundsView().includes('data-letter-focus='), 'focus banner cleared on leave-view');
});

await test('store reward & mastery methods reject stale heroId callbacks while preserving backward compatibility', () => {
  store.switchHero(heroB.id);
  const startCoinsB = store.state.selectedHero.coins || 0;
  const startXpB = store.state.selectedHero.xp || 0;
  const activePetId = store.getActivePet()?.id || '1';
  const startPetXpB = store.getPetXp(activePetId);
  const startHistoryLen = (store.state.movementSessionHistory || []).length;

  // Stale callbacks carrying heroA.id while heroB is active must all be rejected
  assert.equal(store.awardWorldMapRewards(25, 20, 'world_quiz_stale', heroA.id), null);
  assert.equal(store.awardDancePartyRewards(30, 'color_dash_stale', heroA.id), null);
  assert.equal(store.completeMovementRoutine('morning_wake_up', 2, 4, 1, heroA.id), null);
  assert.equal(store.addPetTrainingXp(activePetId, 25, true, heroA.id), null);

  assert.equal(store.state.selectedHero.coins || 0, startCoinsB, 'Hero B coins untouched by stale callbacks');
  assert.equal(store.state.selectedHero.xp || 0, startXpB, 'Hero B XP untouched by stale callbacks');
  assert.equal(store.getPetXp(activePetId), startPetXpB, 'Hero B pet XP untouched by stale callback');
  assert.equal((store.state.movementSessionHistory || []).length, startHistoryLen, 'no stale movement session logged');

  // Matching heroId and omitted heroId (backward compatibility) still succeed
  const resWithId = store.awardWorldMapRewards(10, 5, 'world_quiz_matching', heroB.id);
  assert.notEqual(resWithId, null, 'matching heroId succeeds');
  const resOmitted = store.awardDancePartyRewards(10, 'treat_catcher_compat');
  assert.notEqual(resOmitted, null, 'omitted heroId remains backward compatible');
});

await test('main.js uses single canonical view tracker instead of four lastActiveViewFor*Cleanup globals', () => {
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(!mainSrc.includes('lastActiveViewForBattleCleanup'), 'removed lastActiveViewForBattleCleanup');
  assert.ok(!mainSrc.includes('lastActiveViewForDancePartyCleanup'), 'removed lastActiveViewForDancePartyCleanup');
  assert.ok(!mainSrc.includes('lastActiveViewForDinoWorkoutCleanup'), 'removed lastActiveViewForDinoWorkoutCleanup');
  assert.ok(!mainSrc.includes('lastActiveViewForPetSanctuaryCleanup'), 'removed lastActiveViewForPetSanctuaryCleanup');
  assert.ok(mainSrc.includes('abandonViewSession(lastCanonicalView)'), 'calls abandonViewSession(lastCanonicalView)');
});

// Clean up any loaded sessions before exiting
resetAllViewSessions('test_cleanup');

if (failures) {
  console.error(`\n❌ ${failures} hero-switch & view lifecycle check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Hero-switch, leave-view lifecycle, and hero-locked reward checks passed');
process.exit(0);
