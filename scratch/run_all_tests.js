import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRATCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRATCH_DIR, '..');
const TIMEOUT_MS = 180000;
const KILL_GRACE_MS = 5000;

const TEST_FILE_RE = /^(verify_|test_|adversarial_).*\.(js|mjs|cjs)$/;
const EXCLUDED_GUARD_RE =
  /^\s*(?:import\s+(?:[^'"]*\s+from\s+)?|require\s*\(\s*)['"][^'"]*_(?:require_firestore_emulator|require_live_firebase_opt_in)\.mjs['"]/m;

// Scripts that build or inspect dist/ must run serially in this exact order so
// verify_bundle_budget.mjs completes its Vite build before dist/ readers inspect it.
const DIST_SERIAL_GROUP = [
  'scratch/verify_bundle_budget.mjs',
  'scratch/verify_pwa_shell_precache.mjs',
  'scratch/verify_perf_revalidation_and_hydration.mjs',
  'scratch/verify_page_weight.mjs',
  'scratch/verify_touch_targets.mjs',
  'scratch/verify_onboarding_touch_targets.mjs',
  'scratch/verify_welcome_auth_shell_split.mjs',
  'scratch/verify_bedtime_catalog_split.mjs',
];

function parseArgs(argv, env = process.env) {
  const defaultConcurrency = Math.max(1, Math.min(os.availableParallelism(), 4));
  let failFast = false;
  let listOnly = false;
  let concurrency = defaultConcurrency;
  let cliConcurrencySet = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--fail-fast') {
      failFast = true;
    } else if (arg === '--list') {
      listOnly = true;
    } else if (arg.startsWith('--concurrency=')) {
      const raw = arg.slice('--concurrency='.length);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        console.error(`Invalid --concurrency value: "${raw}". Expected a positive integer.`);
        process.exit(1);
      }
      concurrency = parsed;
      cliConcurrencySet = true;
    } else if (arg === '--concurrency') {
      const raw = argv[i + 1];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        console.error(`Invalid --concurrency value: "${raw ?? ''}". Expected a positive integer.`);
        process.exit(1);
      }
      concurrency = parsed;
      cliConcurrencySet = true;
      i += 1;
    }
  }

  if (!cliConcurrencySet && env.TEST_CONCURRENCY !== undefined && env.TEST_CONCURRENCY !== '') {
    const parsed = Number(env.TEST_CONCURRENCY);
    if (!Number.isInteger(parsed) || parsed < 1) {
      console.error(`Invalid TEST_CONCURRENCY value: "${env.TEST_CONCURRENCY}". Expected a positive integer.`);
      process.exit(1);
    }
    concurrency = parsed;
  }

  return { failFast, listOnly, concurrency };
}

function discoverTestFiles() {
  const entries = fs
    .readdirSync(SCRATCH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && TEST_FILE_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const discovered = [];
  for (const name of entries) {
    const fullPath = path.join(SCRATCH_DIR, name);
    const src = fs.readFileSync(fullPath, 'utf8');
    if (EXCLUDED_GUARD_RE.test(src)) {
      continue;
    }
    discovered.push(`scratch/${name}`);
  }
  return discovered;
}

const { failFast, listOnly, concurrency } = parseArgs(process.argv.slice(2));
const testFiles = discoverTestFiles();

if (listOnly) {
  if (testFiles.length > 0) {
    await new Promise((resolve) => process.stdout.write(`${testFiles.join('\n')}\n`, resolve));
  }
  process.exit(0);
}

// No test may reach the live Firebase project: src/config/firebase.js skips the web SDK
// when this is set (it ignores FIRESTORE_EMULATOR_HOST otherwise). The live opt-in is
// dropped so a developer's shell setting can't leak into the suite.
const childEnv = { ...process.env, LITTLE_HEROES_OFFLINE_TESTS: '1' };
delete childEnv.LITTLE_HEROES_LIVE_FIREBASE;
// Nor the rest of the internet: the guard refuses every connection that leaves this computer.
const offlineGuard = pathToFileURL(path.join(SCRATCH_DIR, '_offline_guard.mjs')).href;
childEnv.NODE_OPTIONS = `${childEnv.NODE_OPTIONS || ''} --import ${offlineGuard}`.trim();
const formatDuration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

function runScript(file) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    const chunks = [];
    let timedOut = false;
    let settled = false;
    let killTimer = null;

    const child = spawn(process.execPath, [file], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });

    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    child.stderr?.on('data', (chunk) => chunks.push(chunk));

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      const output = Buffer.concat(chunks).toString('utf8');
      resolve({
        file,
        durationMs: Date.now() - startMs,
        output,
        ...result,
      });
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (!settled) {
          child.kill('SIGKILL');
        }
      }, KILL_GRACE_MS);
      killTimer.unref();
    }, TIMEOUT_MS);
    timeoutTimer.unref();

    child.on('error', (err) => {
      finish({
        status: 'error',
        exitCode: null,
        signal: null,
        error: err.code || err.message,
      });
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        finish({
          status: 'timeout',
          exitCode: code,
          signal,
          error: 'ETIMEDOUT',
        });
      } else if (code !== 0) {
        finish({
          status: 'failed',
          exitCode: code,
          signal,
          error: null,
        });
      } else {
        finish({
          status: 'passed',
          exitCode: 0,
          signal: null,
          error: null,
        });
      }
    });
  });
}

const totalCount = testFiles.length;
const discoveredSet = new Set(testFiles);
const distChain = DIST_SERIAL_GROUP.filter((file) => discoveredSet.has(file));
const distSet = new Set(distChain);

const tasks = [];
if (distChain.length > 0) {
  tasks.push(distChain);
}
for (const file of testFiles) {
  if (!distSet.has(file)) {
    tasks.push([file]);
  }
}

console.log(
  `🚀 Running Full Little Hero Adventures Test Suite (${totalCount} scripts, concurrency=${concurrency}${failFast ? ', --fail-fast' : ''})...\n`
);

let passedCount = 0;
let completedCount = 0;
let nextTaskIdx = 0;
let stopScheduling = false;
const failedTests = [];
const timedOutTests = [];
const suiteStartMs = Date.now();

async function worker() {
  while (!stopScheduling) {
    const taskIdx = nextTaskIdx;
    if (taskIdx >= tasks.length) {
      return;
    }
    nextTaskIdx += 1;

    const scriptGroup = tasks[taskIdx];
    for (const file of scriptGroup) {
      if (stopScheduling) {
        return;
      }

      const result = await runScript(file);
      completedCount += 1;
      const progress = `[${completedCount}/${totalCount}]`;

      if (result.status === 'passed') {
        passedCount += 1;
        console.log(`✅ ${progress} ${file} (${formatDuration(result.durationMs)})`);
      } else if (result.status === 'timeout') {
        timedOutTests.push(result);
        console.error(
          `⏱️  ${progress} ${file} (ETIMEDOUT after ${TIMEOUT_MS / 1000}s, ${formatDuration(result.durationMs)})`
        );
        if (failFast) {
          stopScheduling = true;
          return;
        }
      } else {
        failedTests.push(result);
        const detail = result.error
          ? `error ${result.error}`
          : result.signal
            ? `signal ${result.signal}`
            : `exit code ${result.exitCode}`;
        console.error(`❌ ${progress} ${file} (${detail}, ${formatDuration(result.durationMs)})`);
        if (failFast) {
          stopScheduling = true;
          return;
        }
      }
    }
  }
}

const workerCount = Math.min(concurrency, tasks.length);
await Promise.all(Array.from({ length: workerCount }, () => worker()));

const problemTests = [...failedTests, ...timedOutTests];
if (problemTests.length > 0) {
  console.error('\n============================================================');
  console.error('📋 Captured Output for Failed / Timed-Out Scripts');
  console.error('============================================================');
  for (const entry of problemTests) {
    const detail = entry.error
      ? `error ${entry.error}`
      : entry.signal
        ? `signal ${entry.signal}`
        : `exit code ${entry.exitCode}`;
    console.error(`\n--- ${entry.file} (${detail}, ${formatDuration(entry.durationMs)}) ---`);
    const trimmed = entry.output.trimEnd();
    if (trimmed) {
      console.error(trimmed);
    } else {
      console.error('(no output captured)');
    }
  }
}

const executedCount = passedCount + failedTests.length + timedOutTests.length;
const skippedCount = totalCount - executedCount;
const totalDurationMs = Date.now() - suiteStartMs;

console.log('\n============================================================');
console.log('📊 Test Suite Summary');
console.log('============================================================');
console.log(`Total:       ${totalCount}`);
console.log(`Passed:      ${passedCount}`);
console.log(`Failed:      ${failedTests.length}`);
console.log(`Timed out:   ${timedOutTests.length}`);
if (skippedCount > 0) {
  console.log(`Skipped:     ${skippedCount} (--fail-fast)`);
}
console.log(`Concurrency: ${concurrency}`);
console.log(`Duration:    ${formatDuration(totalDurationMs)}`);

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
