import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_MANIFEST_PATH = path.join(__dirname, 'test-manifest.txt');

export function loadTestManifest({
  manifestPath = DEFAULT_MANIFEST_PATH,
  repoRoot = REPO_ROOT,
} = {}) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Test manifest not found: ${manifestPath}`);
  }

  const raw = fs.readFileSync(manifestPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const seen = new Set();
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
      throw new Error(
        `Invalid comment in ${path.relative(repoRoot, manifestPath) || manifestPath} at line ${i + 1}: "${trimmed}". ` +
          'Keep scratch/test-manifest.txt comment-free (one script path per line) so git merge=union works cleanly.'
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      entries.push(trimmed);
    }
  }

  if (entries.length === 0) {
    throw new Error(`Test manifest is empty: ${manifestPath}`);
  }

  for (let i = 1; i < entries.length; i++) {
    if (entries[i - 1] > entries[i]) {
      throw new Error(
        `Test manifest is not sorted alphabetically: "${entries[i]}" appears after "${entries[i - 1]}".\n` +
          'Sort it with: LC_ALL=C sort -u -o scratch/test-manifest.txt scratch/test-manifest.txt'
      );
    }
  }

  const missing = entries.filter((entry) => !fs.existsSync(path.resolve(repoRoot, entry)));
  if (missing.length > 0) {
    throw new Error(
      `Test manifest lists ${missing.length} missing file(s):\n` +
        missing.map((f) => `  - ${f}`).join('\n')
    );
  }

  return entries;
}

function runSuite() {
  const failFast = process.argv.includes('--fail-fast');

  console.log(
    `🚀 Running Full Little Hero Adventures Test Suite${failFast ? ' (--fail-fast)' : ''}...\n`
  );

  let testFiles;
  try {
    testFiles = loadTestManifest();
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }

  const TIMEOUT_MS = 180000;
  const formatDuration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

  let passedCount = 0;
  const failedTests = [];
  const timedOutTests = [];
  const suiteStartMs = Date.now();

  for (const file of testFiles) {
    console.log(`\n▶️  Executing: ${file}`);
    const startMs = Date.now();
    const result = spawnSync('node', [file], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      timeout: TIMEOUT_MS,
    });
    const durationMs = Date.now() - startMs;

    if (result.error?.code === 'ETIMEDOUT') {
      console.error(`❌ Test timed out after 180s: ${file} (${formatDuration(durationMs)})`);
      timedOutTests.push({ file, error: 'ETIMEDOUT', durationMs });
      if (failFast) {
        break;
      }
      continue;
    }

    if (result.error) {
      const errorCode = result.error.code || result.error.message;
      console.error(`❌ Test failed to execute: ${file} (Error: ${errorCode}, ${formatDuration(durationMs)})`);
      failedTests.push({ file, exitCode: result.status, error: errorCode, durationMs });
      if (failFast) {
        break;
      }
      continue;
    }

    if (result.status !== 0) {
      const reason = result.signal ? `Signal: ${result.signal}` : `Exit code: ${result.status}`;
      console.error(`❌ Test failed: ${file} (${reason}, ${formatDuration(durationMs)})`);
      failedTests.push({ file, exitCode: result.status, signal: result.signal, durationMs });
      if (failFast) {
        break;
      }
      continue;
    }

    passedCount += 1;
  }

  const totalCount = testFiles.length;
  const executedCount = passedCount + failedTests.length + timedOutTests.length;
  const skippedCount = totalCount - executedCount;
  const totalDurationMs = Date.now() - suiteStartMs;

  console.log('\n============================================================');
  console.log('📊 Test Suite Summary');
  console.log('============================================================');
  console.log(`Total:     ${totalCount}`);
  console.log(`Passed:    ${passedCount}`);
  console.log(`Failed:    ${failedTests.length}`);
  console.log(`Timed out: ${timedOutTests.length}`);
  if (skippedCount > 0) {
    console.log(`Skipped:   ${skippedCount} (--fail-fast)`);
  }
  console.log(`Duration:  ${formatDuration(totalDurationMs)}`);

  if (failedTests.length > 0) {
    console.error('\nFailed scripts:');
    for (const entry of failedTests) {
      const detail = entry.error
        ? `error ${entry.error}`
        : entry.signal
          ? `signal ${entry.signal}`
          : `exit code ${entry.exitCode}`;
      console.error(`  - ${entry.file} (${detail}, ${formatDuration(entry.durationMs)})`);
    }
  }

  if (timedOutTests.length > 0) {
    console.error('\nTimed out scripts:');
    for (const entry of timedOutTests) {
      console.error(`  - ${entry.file} (${entry.error}, ${formatDuration(entry.durationMs)})`);
    }
  }

  if (failedTests.length > 0 || timedOutTests.length > 0 || passedCount !== totalCount) {
    console.error('\n❌ Test suite failed.');
    process.exit(1);
  } else {
    console.log('\n🎉 ALL TEST SUITES PASSED SUCCESSFULLY!');
    process.exit(0);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runSuite();
}
