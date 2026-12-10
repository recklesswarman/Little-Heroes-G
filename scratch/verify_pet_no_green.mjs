// The 24-story evaluation of 2026-12-10 found two colour slips left after the pet light lock:
//  - an amber orange velociraptor kept green in 2 of 8 pictures (warm gold light, also after its redraw): the word
//    green in the palette pulls a dinosaur green, so a pet that is not green gets a palette without green;
//  - a yellow unicorn drawn the right colour but facing the viewer came back blue from its pose redraw: a pose-only
//    redraw now repeats the pet's colour.
// Still exactly one redraw per picture.
import assert from 'node:assert/strict';
import { buildDetailedPrompt, detailedPalette, petLightLock } from '../shared/storyEngine/scenes.js';
import { redrawLine, POSE_RETRY_LINE } from '../shared/storyEngine/picturePose.js';
import { readFileSync } from 'node:fs';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
const pose = { characters: 2, standingFacingViewer: true, hasLettering: false, hasPinkOrPurple: false, petColour: 'yellow' };
const parts = (lock, petDesc) => ({ moment: 'the toddler and the velociraptor tiptoe past a glowing geode', heroDesc: 'a cheerful toddler in a blue hoodie', petDesc, setting: 'the Crystal Caverns, warm golden crystals', chapterIndex: 0, realmId: 'crystal_caverns', sceneType: 'scene_b', petLock: lock });

await test('a pet that is not green gets a palette without green', () => {
  for (const skin of ['warm amber orange', 'sunny golden yellow', 'warm honey brown']) {
    assert.ok(!/green/i.test(detailedPalette({ skin })), skin);
    assert.ok(/no pink|cyan/.test(detailedPalette({ skin })), 'still a fixed, on-palette palette');
  }
  assert.ok(/emerald green/.test(detailedPalette({ skin: 'soft emerald green' })), 'a green pet keeps the green palette');
  assert.ok(/emerald green/.test(detailedPalette(null)), 'no known colour: the usual palette');
});

await test('the picture prompt for an orange raptor names green only to rule it out', () => {
  const lock = { skin: 'warm amber orange', noun: 'baby velociraptor', avoid: 'green' };
  const text = buildDetailedPrompt(parts(lock, 'a cute baby velociraptor with warm amber orange skin, never green, and a soft cream belly'));
  assert.ok(text.includes('every glow is cyan, amber or gold'), text);
  assert.ok(text.endsWith(petLightLock(lock)));
  assert.ok(text.includes('warm amber orange from head to tail'));
  const greens = text.match(/[^.:,]*green[^.:,]*/gi) || [];
  assert.ok(greens.every(g => /never green/.test(g)), greens.join(' | '));
  const noPet = buildDetailedPrompt(parts(lock, ''));
  assert.ok(noPet.includes('emerald green'), 'a picture without the pet keeps the usual palette');
});

await test('a pose-only redraw repeats the colour; a colour redraw and an unknown colour are unchanged', () => {
  assert.equal(redrawLine(pose, { petSkin: 'sunny golden yellow', petNoun: 'unicorn' }), `${POSE_RETRY_LINE} The baby unicorn stays sunny golden yellow, exactly like the reference picture.`);
  assert.equal(redrawLine(pose), POSE_RETRY_LINE);
  assert.ok(redrawLine({ ...pose, petColour: 'blue' }, { petSkin: 'sunny golden yellow', petNoun: 'unicorn' }).includes('never blue: the coloured glow of the place does not touch the unicorn'));
});

await test('the pink/purple redraw palette leaves out green for a pet that is not green', () => {
  const pink = { ...pose, standingFacingViewer: false, hasPinkOrPurple: true };
  assert.ok(redrawLine(pink, { petSkin: 'warm amber orange', petNoun: 'velociraptor' }).includes('Use only blue, teal, amber and gold tones'));
  assert.ok(redrawLine(pink, { petSkin: 'soft emerald green', petNoun: 'stegosaurus' }).includes('Use only blue, teal, green, amber and gold tones'));
  assert.ok(redrawLine(pink).includes('green'), 'no known colour: unchanged');
});

await test('still exactly one redraw per picture, and the functions copy is in sync', () => {
  const app = readFileSync(new URL('../src/services/bedtimeIllustrationService.js', import.meta.url), 'utf8');
  assert.equal((app.match(/redrawLine\(/g) || []).length, 1);
  for (const f of ['scenes.js', 'picturePose.js']) {
    assert.equal(readFileSync(new URL(`../functions/src/storyEngine/${f}`, import.meta.url), 'utf8'), readFileSync(new URL(`../shared/storyEngine/${f}`, import.meta.url), 'utf8'), f);
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
if (failures) process.exit(1);
