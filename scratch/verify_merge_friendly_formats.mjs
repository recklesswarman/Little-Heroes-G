import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTestManifest } from './run_all_tests.js';

let passed = 0;
let failures = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

test('src/data/materialIconSubset.js formats one sorted icon per line with trailing commas', () => {
  const src = fs.readFileSync('src/data/materialIconSubset.js', 'utf8');
  const match = src.match(/export const MATERIAL_ICON_NAMES = Object\.freeze\(\[\n([\s\S]*?)\n\]\);/);
  assert.ok(match, 'MATERIAL_ICON_NAMES must be serialized as a multiline array');
  const lines = match[1].split('\n');
  assert.ok(lines.length > 100, `expected >100 icon lines, got ${lines.length}`);
  const parsed = lines.map((line) => {
    const m = line.match(/^  "([a-z0-9_]+)",$/);
    assert.ok(m, `unexpected icon line format: ${line}`);
    return m[1];
  });
  const sorted = [...parsed].sort();
  assert.deepEqual(parsed, sorted, 'icon lines must be sorted alphabetically');
});

test('.gitattributes configures merge=union for scratch/test-manifest.txt', () => {
  const attrs = fs.readFileSync('.gitattributes', 'utf8');
  assert.match(attrs, /^scratch\/test-manifest\.txt\s+merge=union$/m);
});

test('scratch/test-manifest.txt loads cleanly, is sorted, and all scripts exist', () => {
  const entries = loadTestManifest();
  assert.ok(entries.length >= 200, `expected >= 200 entries, got ${entries.length}`);
  assert.ok(entries.includes('scratch/verify_merge_friendly_formats.mjs'));
});

test('loadTestManifest deduplicates entries, rejects unsorted manifests, comments, and missing files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-manifest-test-'));
  try {
    const a = path.join(tmpDir, 'a.mjs');
    const b = path.join(tmpDir, 'b.mjs');
    fs.writeFileSync(a, '');
    fs.writeFileSync(b, '');

    // Deduplication
    const dupManifest = path.join(tmpDir, 'dup.txt');
    fs.writeFileSync(dupManifest, 'a.mjs\na.mjs\nb.mjs\n');
    assert.deepEqual(loadTestManifest({ manifestPath: dupManifest, repoRoot: tmpDir }), ['a.mjs', 'b.mjs']);

    // Unsorted rejection
    const unsortedManifest = path.join(tmpDir, 'unsorted.txt');
    fs.writeFileSync(unsortedManifest, 'b.mjs\na.mjs\n');
    assert.throws(
      () => loadTestManifest({ manifestPath: unsortedManifest, repoRoot: tmpDir }),
      /not sorted alphabetically/
    );

    // Comment rejection
    const commentManifest = path.join(tmpDir, 'comment.txt');
    fs.writeFileSync(commentManifest, '# comment\na.mjs\n');
    assert.throws(
      () => loadTestManifest({ manifestPath: commentManifest, repoRoot: tmpDir }),
      /Invalid comment/
    );

    // Missing file rejection
    const missingManifest = path.join(tmpDir, 'missing.txt');
    fs.writeFileSync(missingManifest, 'a.mjs\nmissing.mjs\n');
    assert.throws(
      () => loadTestManifest({ manifestPath: missingManifest, repoRoot: tmpDir }),
      /missing file\(s\)/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('package.json defines icons:sync and icons:check scripts', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.scripts['icons:sync'], 'node scripts/build-icon-subset.mjs');
  assert.equal(pkg.scripts['icons:check'], 'node scripts/build-icon-subset.mjs --check');
});

console.log(`\nMerge-friendly format checks: ${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
