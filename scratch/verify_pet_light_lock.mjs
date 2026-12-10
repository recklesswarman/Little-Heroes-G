// The pet keeps its colour in strongly lit scenes. The 24-story evaluation of 2026-12-07 found a yellow unicorn drawn
// green in 3 of 8 moonlit water scenes, also after its one redraw: the palette's teal and green glow tinted it. Every
// detailed prompt with the pet now ends with a sentence that keeps the glow off the pet. No extra redraw is added.
import assert from 'node:assert/strict';
import { buildDetailedPrompt, buildScenePlan, petLightLock, DETAILED_MAX_WORDS } from '../shared/storyEngine/scenes.js';
import { redrawLine } from '../shared/storyEngine/picturePose.js';
import { readFileSync } from 'node:fs';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
const words = (t) => t.split(/\s+/).filter(Boolean).length;
const lock = { skin: 'sunny golden yellow', noun: 'baby unicorn', avoid: 'green' };

await test('the sentence names the colour, the colour to avoid, and keeps the glow off the pet', () => {
  assert.equal(petLightLock(lock), 'The baby unicorn stays sunny golden yellow from head to tail in every light, never green: the glow of the place lights the background, never the baby unicorn, and a soft warm light falls on the baby unicorn.');
  assert.equal(petLightLock(null), '');
  assert.equal(petLightLock({ skin: '' }), '');
  assert.ok(!petLightLock({ skin: 'yellow<script>', noun: '"x"{}' }).match(/[<>{}"]/), 'cleaned');
});

const long = 'the hero and the unicorn wade through the shimmering moonlit tide pools past glowing shells and crystal rocks while a silver lantern bobs on the water '.repeat(3);
const parts = (extra = {}) => ({ moment: long, heroDesc: 'a cheerful toddler with short wavy brown hair in a navy wizard robe and a starry pointed hat '.repeat(2), petDesc: 'a cute baby unicorn with sunny golden yellow skin, never green, and a soft cream belly', setting: 'Starlight Cove, a moonlit lagoon of glowing tide pools', centralObject: 'a tide-bell shell', chapterIndex: 2, realmId: 'starlight_cove', sceneType: 'scene_a', petLock: lock, ...extra });

await test('it comes last, after the palette, and survives the word budget even for a long scene', () => {
  const text = buildDetailedPrompt(parts());
  assert.ok(text.endsWith(petLightLock(lock)), text.slice(-260));
  assert.ok(text.indexOf('Color palette:') < text.indexOf('stays sunny golden yellow'));
  assert.ok(words(text) <= DETAILED_MAX_WORDS + words(petLightLock(lock)), `${words(text)} words`);
});

await test('no pet in the picture, or no known pet colour: no sentence', () => {
  assert.ok(!buildDetailedPrompt(parts({ petDesc: '' })).includes('in every light'));
  assert.ok(!buildDetailedPrompt(parts({ petLock: null })).includes('in every light'));
});

await test('the scene plan passes the kid\'s sheet colour through to both pictures', () => {
  const bible = {
    title: 'The Tide-Bell', characters: [{ name: 'Mia', role: 'hero' }, { name: 'Luna', role: 'companion', visualSheet: 'a small unicorn' }],
    plotDNA: { setting: 'Starlight Cove', centralObject: 'a tide-bell shell', locations: [] },
    beats: [{ summary: 'Mia and Luna find the shell.' }, {}, {}, {}]
  };
  const plan = buildScenePlan({ chapterText: 'Mia and Luna splashed in the moonlit pools. Luna found a shell.', bible, request: { petSpecies: 'Unicorn', petSkin: 'sunny golden yellow', realm: { id: 'starlight_cove' } }, chapterIndex: 1 });
  for (const sc of plan.scenes) {
    if (sc.detailedPrompt.includes('unicorn with sunny golden yellow')) assert.ok(sc.detailedPrompt.includes('The baby unicorn stays sunny golden yellow from head to tail in every light, never green'));
  }
  assert.ok(plan.scenes.some((sc) => sc.detailedPrompt.includes('in every light')));
});

await test('the one redraw for a wrong colour says where the light goes; no extra redraw exists', () => {
  const line = redrawLine({ characters: 2, standingFacingViewer: false, hasLettering: false, hasPinkOrPurple: false, petColour: 'green' }, { petSkin: 'sunny golden yellow', petNoun: 'unicorn' });
  assert.ok(line.includes('never green: the coloured glow of the place does not touch the unicorn, a soft warm light falls on it.'));
  const src = readFileSync(new URL('../src/services/bedtimeIllustrationService.js', import.meta.url), 'utf8');
  assert.equal((src.match(/redrawLine\(/g) || []).length, 1, 'still exactly one redraw call per picture');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
