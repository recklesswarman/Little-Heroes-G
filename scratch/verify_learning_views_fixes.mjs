// Regression checks for learning views personalization, direct quiz routing,
// persisted letter practice, strict Explorer Palette, and zero-star rendering.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { orderedSims, renderMathLabView } from '../src/views/MathLabView.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { GRADE_LEVEL_GAMES } from '../src/data/gradeLevelSkillsData.js';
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

console.log('\n🧪 Learning Views Personalization, Routing & Palette');

await test('Math Lab sorts Kindergarten sims first for gameDifficulty === easy', () => {
  const easySims = orderedSims({ gameDifficulty: 'easy' });
  const kIndices = easySims.map((s, i) => (s.grade.startsWith('K') ? i : -1)).filter((i) => i >= 0);
  const nonKIndices = easySims.map((s, i) => (!s.grade.startsWith('K') ? i : -1)).filter((i) => i >= 0);
  assert.ok(kIndices.length > 0 && nonKIndices.length > 0);
  assert.ok(Math.max(...kIndices) < Math.min(...nonKIndices), 'all K sims precede non-K sims');

  const mathLabSrc = fs.readFileSync(new URL('../src/views/MathLabView.js', import.meta.url), 'utf8');
  assert.ok(mathLabSrc.includes("hero?.gameDifficulty === 'easy'"), 'reads hero.gameDifficulty');
  assert.ok(!mathLabSrc.includes('hero?.difficulty'), 'does not read nonexistent hero.difficulty');
  assert.ok(!mathLabSrc.includes('hero?.age'), 'does not read nonexistent hero.age');
  assert.ok(mathLabSrc.includes("store.navigate('world_map', { gameId: 'rex_number_dash' })"), 'routes to rex_number_dash');

  store.state.selectedHero.gameDifficulty = 'easy';
  const html = renderMathLabView();
  assert.ok(PHET_SIMS.every((s) => html.includes(`data-math-lab-sim="${s.id}"`)));
});

await test('Letter Sounds uses Explorer Palette (zero pink/purple) and routes to rex_word_wall', () => {
  const src = fs.readFileSync(new URL('../src/views/LetterSoundsView.js', import.meta.url), 'utf8');
  assert.ok(!/#ff7eb6/i.test(src), 'no pink #ff7eb6');
  assert.ok(!/#a78bfa/i.test(src), 'no purple #a78bfa');
  assert.ok(src.includes("store.navigate('world_map', { gameId: 'rex_word_wall' })"), 'routes to rex_word_wall');
  assert.ok(src.includes('store.recordLetterPractice('), 'persists practiced letters via store');

  const wordWall = GRADE_LEVEL_GAMES.find((g) => g.id === 'rex_word_wall');
  assert.ok(wordWall, 'rex_word_wall exists');
  assert.equal(wordWall.color, '#00d2ff', 'rex_word_wall uses Explorer Palette cyan');
});

await test('practicedLetters persists per hero across hero switches and handles legacy profiles', () => {
  const hero1 = store.state.heroes[0];
  assert.ok(Array.isArray(hero1.practicedLetters), 'heroes[0] initializes practicedLetters');
  assert.equal(hero1.stars, 0, 'heroes[0] initializes stars to 0');

  // Simulate legacy profile lacking practicedLetters
  delete store.state.selectedHero.practicedLetters;
  assert.equal(store.recordLetterPractice('m'), true);
  assert.equal(store.recordLetterPractice('M'), false, 'duplicate letter is ignored');
  assert.equal(store.recordLetterPractice('a'), true);
  assert.deepEqual(store.state.selectedHero.practicedLetters, ['M', 'A']);

  let html = renderLetterSoundsView();
  assert.ok(html.includes('2 / 26 practiced'), 'shows 2 / 26 practiced');
  assert.ok(html.includes('data-letter-practiced="M"') && html.includes('data-letter-practiced="A"'));

  // Add second hero and verify isolation
  const hero2 = store.addHero({ name: 'Milo', gameDifficulty: 'easy' });
  assert.deepEqual(hero2.practicedLetters, []);
  assert.equal(hero2.stars, 0);
  assert.deepEqual(store.state.selectedHero.practicedLetters, []);

  html = renderLetterSoundsView();
  assert.ok(html.includes('0 / 26 practiced'), 'new hero starts at 0 / 26 practiced');

  store.recordLetterPractice('s');
  assert.deepEqual(store.state.selectedHero.practicedLetters, ['S']);

  // Switch back to hero 1 and verify hero 1's letters survived
  store.switchHero(hero1.id);
  assert.deepEqual(store.state.selectedHero.practicedLetters, ['M', 'A']);

  // Switch back to hero 2 and verify hero 2's letters survived
  store.switchHero(hero2.id);
  assert.deepEqual(store.state.selectedHero.practicedLetters, ['S']);
});

await test('World Adventure Map defaults selectedAdventureGameId to null and renders 0 Stars', () => {
  store.state.selectedAdventureGameId = null;
  store.state.selectedHero.stars = 0;
  let html = renderWorldAdventureMapView();
  assert.ok(html.includes('0 Stars'), 'renders 0 Stars for zero-star hero');
  assert.ok(!html.includes('14 Stars'), 'does not fall back to 14 Stars');

  // Legacy hero with undefined stars also renders 0 Stars
  delete store.state.selectedHero.stars;
  html = renderWorldAdventureMapView();
  assert.ok(html.includes('0 Stars'), 'renders 0 Stars when hero.stars is undefined');
});

await test('World Adventure Map consumes selectedAdventureGameId for rex_number_dash and rex_word_wall and clears it', () => {
  // Direct launch of Rex's Number Dash from Math Lab
  store.navigate('math_lab');
  store.navigate('world_map', { gameId: 'rex_number_dash' });
  assert.equal(store.state.selectedAdventureGameId, 'rex_number_dash');
  let html = renderWorldAdventureMapView();
  assert.ok(html.includes("Rex's Number Dash"), 'launches Rex Number Dash directly');
  assert.equal(store.state.selectedAdventureGameId, null, 'clears selectedAdventureGameId after launch');

  // Direct launch of Rex's Word Wall from Letter Sounds
  store.navigate('letters');
  store.navigate('world_map', { gameId: 'rex_word_wall' });
  assert.equal(store.state.selectedAdventureGameId, 'rex_word_wall');
  html = renderWorldAdventureMapView();
  assert.ok(html.includes("Rex's Word Wall"), 'launches Rex Word Wall directly');
  assert.ok(html.includes('#00d2ff'), 'Word Wall header uses Explorer Palette cyan');
  assert.equal(store.state.selectedAdventureGameId, null, 'clears selectedAdventureGameId after launch');
});

if (failures) {
  console.error(`\n❌ ${failures} learning views check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Learning views checks passed');
process.exit(0);
