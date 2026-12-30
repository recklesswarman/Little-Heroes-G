// A new release of the website must not reload the page in the middle of a battle, a story or a form.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mock } from 'node:test';
import { isQuiet, reloadWhenQuiet } from '../src/pwa/quietReload.js';

const calm = { view: 'dashboard', hasDialog: false, isHidden: false, isOnline: true, untouchedMs: 60_000 };
assert.equal(isQuiet(calm), true);
assert.equal(isQuiet({ ...calm, view: 'fridge' }), true, 'the fridge screen has to update by itself');
for (const view of ['battle', 'bedtime_story', 'dino_workout', 'dance_party', 'letter_sounds', 'spelling_words', 'math_lab', 'story_library', 'parent_portal', 'parent_studio']) {
  assert.equal(isQuiet({ ...calm, view }), false, view);
  assert.equal(isQuiet({ ...calm, view, isHidden: true }), false, `${view}, out of sight for a moment`);
}
assert.equal(isQuiet({ ...calm, hasDialog: true }), false);
assert.equal(isQuiet({ ...calm, isOnline: false }), false, 'offline the new files may not be there');
assert.equal(isQuiet({ ...calm, untouchedMs: 1_000 }), false, 'somebody is using it');
assert.equal(isQuiet({ ...calm, untouchedMs: 1_000, isHidden: true }), true);

mock.timers.enable({ apis: ['setInterval', 'Date'] });
document.querySelector = () => null;
let view = 'battle';
let reloads = 0;
const options = { getView: () => view, reload: () => { reloads += 1; } };
reloadWhenQuiet(options);
reloadWhenQuiet(options);
mock.timers.tick(10 * 60_000);
assert.equal(reloads, 0, 'not during the battle');
view = 'dashboard';
mock.timers.tick(5_000);
assert.equal(reloads, 1, 'once, when the battle is over');
mock.timers.tick(60_000);
assert.equal(reloads, 1);

assert.match(fs.readFileSync(new URL('../src/pwa/registerServiceWorker.js', import.meta.url), 'utf8'), /onNeedReload\(\)[\s\S]*reloadWhenQuiet/);
console.log('✅ A new release waits for a quiet moment');
process.exit(0);
