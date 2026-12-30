// The Android app draws the "Design your hero" faces from files that scripts/android/export-faces.mjs wrote,
// and has its own list of ready-made pictures. This fails when either no longer matches the web.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KID_AVATARS } from '../src/data/kidAvatars.js';
import { buildFaces, buildSamples, FACES_DIR, SAMPLES_FILE } from '../scripts/android/export-faces.mjs';

const again = 'Run: node scripts/android/export-faces.mjs';
const files = await buildFaces();
assert.deepEqual(fs.readdirSync(FACES_DIR).sort(), Object.keys(files).sort(), again);
for (const [name, text] of Object.entries(files)) {
  assert.ok(fs.readFileSync(path.join(FACES_DIR, name), 'utf8') === `${text}\n`, `${name} is out of date. ${again}`);
}
assert.ok(fs.readFileSync(SAMPLES_FILE, 'utf8') === `${await buildSamples()}\n`, `The sample faces are out of date. ${again}`);

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const web = KID_AVATARS.map(({ label, url }) => [label, url]);
const kotlin = read('android/core/kid/src/main/kotlin/com/littleheroes/core/kid/HeroPictures.kt')
  .replace(/" \+\s+"/g, '')
  .replaceAll('$EMOJI', 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72');
const app = [...kotlin.matchAll(/HeroPictureChoice\(\s*"([^"]+)",\s*"([^"]+)"/g)].map(([, name, url]) => [name, url]);
assert.deepEqual(app, web, 'readyMadePictures in HeroPictures.kt no longer matches KID_AVATARS');

console.log('Android hero pictures match the web.');
