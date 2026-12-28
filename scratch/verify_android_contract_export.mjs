// The Android build reads web data and rules through scripts/android/export-contract.mjs.
// This runs with the web tests, so a web change that would break that export shows up here too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertPlainJson, buildData, buildFixtures, buildTheme, DATASETS } from '../scripts/android/export-contract.mjs';

const data = await buildData();
assert.deepEqual(Object.keys(data), [...Object.keys(DATASETS), 'school_skills', 'story_voices', 'story_lessons', 'story_places', 'story_looks', 'story_avatars', 'kid_choices', 'story_outfits', 'story_plot_types', 'battle', 'quiz_safety', 'extra_quests', 'blocked_words', 'studio_looks']);
assert.equal(data.story_voices.pets.length, data.pets.length);
// The app plays the web's battle: every villain has its lines, sounds and picture.
assert.ok(data.battle.VILLAINS.every((v, i) => v.pic && data.battle.SOUNDS[`v${i}`]));
for (const [name, value] of Object.entries(data)) {
  assert.ok(typeof value === 'number' ? value > 0 : Object.keys(value).length > 0, `${name} is empty`);
}

const fixtures = await buildFixtures();
for (const name of ['ids', 'curves']) {
  assert.ok(fixtures[name].some((c) => 'result' in c), `${name} has no accepted input`);
  assert.ok(fixtures[name].some((c) => c.error), `${name} has no refused input`);
}

const theme = buildTheme(fs.readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8'));
assert.match(theme, /val primary = Color\(0xFF[0-9A-F]{6}\)/);
assert.throws(() => buildTheme('  --color-primary: rgb(1 2 3);\n'), /not #rrggbb/);

for (const bad of [{ a: undefined }, { a: () => 1 }, [new Set([1])], { a: NaN }, new Date(0)]) {
  assert.throws(() => assertPlainJson(bad, 'sample'), /not plain JSON/);
}

console.log('Android contract export checks passed.');
