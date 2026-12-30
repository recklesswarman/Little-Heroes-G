import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { EXCLUDED_FILES, GEMMA_COPY, GEMMA_SOURCE } from '../scripts/sync-story-engine.mjs';

const src = 'shared/storyEngine';
const dest = 'functions/src/storyEngine';

const allSrcFiles = readdirSync(src).sort();
const allSrcSet = new Set(allSrcFiles);
const destFiles = readdirSync(dest).sort();
const destSet = new Set(destFiles);

for (const excluded of EXCLUDED_FILES) {
  assert.ok(allSrcSet.has(excluded),
    `excluded file ${excluded} is missing from ${src}; update EXCLUDED_FILES in scripts/sync-story-engine.mjs`);
  assert.ok(!destSet.has(excluded),
    `excluded file ${excluded} should not exist in ${dest}; run: node scripts/sync-story-engine.mjs`);
}

const srcFiles = allSrcFiles.filter((f) => !EXCLUDED_FILES.has(f));

assert.deepStrictEqual(destFiles, srcFiles,
  `functions copy has different files; run: node scripts/sync-story-engine.mjs`);
for (const f of srcFiles) {
  assert.strictEqual(readFileSync(`${dest}/${f}`, 'utf8'), readFileSync(`${src}/${f}`, 'utf8'),
    `${f} drifted; run: node scripts/sync-story-engine.mjs`);
}
console.log(`story engine copies in sync (${srcFiles.length} file(s), ${EXCLUDED_FILES.size} excluded)`);
assert.strictEqual(readFileSync(GEMMA_COPY, 'utf8'), readFileSync(GEMMA_SOURCE, 'utf8'),
  'functions/src/ai/gemma.js drifted; run: node scripts/sync-story-engine.mjs');
