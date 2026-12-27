// Verifies that:
// 1. shared/storyEngine/picturePose.js has zero static imports and exports all browser-safe pose helpers.
// 2. shared/storyEngine/pictureQualityCheck.js exports checkPictureWithGemini.
// 3. vite.config.js fails the build when Rolldown emits an INEFFECTIVE_CHUNK_OPTIMIZATION warning.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import viteConfig from '../vite.config.js';
import * as picturePose from '../shared/storyEngine/picturePose.js';
import { checkPictureWithGemini } from '../shared/storyEngine/pictureQualityCheck.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err?.stack || err?.message || err}`);
  }
}

await test('shared/storyEngine/picturePose.js has zero static import statements and preserves browser-safe exports', () => {
  const src = readFileSync('shared/storyEngine/picturePose.js', 'utf8');
  assert.doesNotMatch(src, /^\s*import\s+/m, 'picturePose.js must not contain static import statements');
  for (const name of [
    'POSE_CHECK_PROMPT',
    'POSE_RETRY_LINE',
    'DEFAULT_PICTURE_CHECK_MODEL',
    'MAX_CHECK_IMAGE_CHARS',
    'PET_COLOURS',
    'parsePoseVerdict',
    'skinFamily',
    'petColourMismatch',
    'petColourLock',
    'shouldRedrawForPose',
    'sheetMissingPet',
    'sheetRejected',
    'redrawLine',
    'splitPictureDataUri'
  ]) {
    assert.ok(name in picturePose, `picturePose.js must export ${name}`);
  }
  assert.equal('checkPictureWithGemini' in picturePose, false, 'checkPictureWithGemini must live in pictureQualityCheck.js');
  assert.equal(typeof checkPictureWithGemini, 'function');
});

await test('vite.config.js build.rolldownOptions.onwarn throws on INEFFECTIVE_CHUNK_OPTIMIZATION code', () => {
  const onwarn = viteConfig?.build?.rolldownOptions?.onwarn;
  assert.equal(typeof onwarn, 'function', 'build.rolldownOptions.onwarn must be configured');
  let forwarded = false;
  assert.throws(
    () => onwarn({ code: 'INEFFECTIVE_CHUNK_OPTIMIZATION', message: 'chunk graph has 1 import cycle(s)' }, () => { forwarded = true; }),
    /INEFFECTIVE_CHUNK_OPTIMIZATION/
  );
  assert.equal(forwarded, false, 'defaultHandler must not be called when throwing on chunk cycle');
});

await test('vite.config.js build.rolldownOptions.onwarn throws when warning message contains [INEFFECTIVE_CHUNK_OPTIMIZATION]', () => {
  const onwarn = viteConfig?.build?.rolldownOptions?.onwarn;
  assert.throws(
    () => onwarn({ code: 'PLUGIN_WARNING', message: '[INEFFECTIVE_CHUNK_OPTIMIZATION] avoidRedundantChunkLoads aborted' }, () => {}),
    /INEFFECTIVE_CHUNK_OPTIMIZATION/
  );
});

await test('vite.config.js build.rolldownOptions.onwarn forwards unrelated warnings to defaultHandler', () => {
  const onwarn = viteConfig?.build?.rolldownOptions?.onwarn;
  const seen = [];
  const warning = { code: 'CIRCULAR_DEPENDENCY', message: 'unrelated warning' };
  onwarn(warning, (w) => seen.push(w));
  assert.deepEqual(seen, [warning]);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} chunk-cycle guard test(s) failed`);
  process.exit(1);
}
console.log('✅ Chunk-cycle guard tests passed');
