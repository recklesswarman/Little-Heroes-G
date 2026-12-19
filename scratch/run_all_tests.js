import { spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const TEST_FILE_PATTERN = /^(?:verify_|test_|adversarial_).*\.(?:js|mjs|cjs)$/;

// Explicit exclusion list for non-default scripts in scratch/ that require
// Firebase emulators, a live browser (Playwright/CDP), live deployed endpoints,
// or are standalone stress/challenger/retired scripts.
export const EXCLUDED_TEST_FILES = new Set([
  // Firestore & Storage emulator suites (run by .github/workflows/ci.yml `ledger-emulator` job)
  'scratch/verify_domain_split_emulator.mjs',
  'scratch/verify_household_admin_reader.mjs',
  'scratch/verify_household_auth_rules_emulator.mjs',
  'scratch/verify_household_copy_emulator.mjs',
  'scratch/verify_ledger_backfill_rollback.mjs',
  'scratch/verify_ledger_bridge_contract.mjs',
  'scratch/verify_ledger_emulator.mjs',
  'scratch/verify_ledger_practice_flows.mjs',
  'scratch/verify_ledger_read_batching.mjs',
  'scratch/verify_ledger_reconcile_nightly.mjs',
  'scratch/verify_ledger_restore_snapshot.mjs',
  'scratch/verify_ledger_security.mjs',
  'scratch/verify_ledger_security_audit_emulator.mjs',
  'scratch/verify_ledger_seed.mjs',
  'scratch/verify_ledger_switch_gaps_emulator.mjs',
  'scratch/verify_phase5_subcollections_and_hardening.mjs',
  'scratch/verify_storage_rules_emulator.mjs',

  // Playwright / CDP browser tests
  'scratch/verify_aria_playwright.mjs',
  'scratch/verify_reflow_320px.mjs',
  'scratch/verify_toothbrush_cdp_e2e.mjs',

  // Live-endpoint / deployed environment checks
  'scratch/test_db_comparison.js',
  'scratch/test_endpoints.cjs',
  'scratch/test_live_deployed_endpoints.mjs',
  'scratch/test_live_firestore.js',
  'scratch/verify_image_gen_and_storybook.mjs',

  // Standalone adversarial, stress, audit, and retired scripts
  'scratch/adversarial_3d_kinematics_test.mjs',
  'scratch/adversarial_audio_cadence_stress_test.mjs',
  'scratch/adversarial_rewards_stress_test.mjs',
  'scratch/adversarial_story_engine_stress.mjs',
  'scratch/test_adversarial_challenger_1.mjs',
  'scratch/test_adversarial_challenger_2.mjs',
  'scratch/test_hero_shop_audit_and_filtering.mjs',
  'scratch/test_m1_combinatorial_and_routes.mjs',
  'scratch/test_worker_m2_rewards_revamp_fixes.mjs',
  'scratch/verify_challenger_edge_cases.mjs',
  'scratch/verify_parent_analytics_and_assistant.mjs'
]);

const SCRATCH_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Discovers default test scripts in scratch/ matching verify_*, test_*, or
 * adversarial_* with .js, .mjs, or .cjs extensions, excluding EXCLUDED_TEST_FILES,
 * in deterministic sorted order.
 */
export function discoverTestFiles(scratchDir = SCRATCH_DIR) {
  return readdirSync(scratchDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && TEST_FILE_PATTERN.test(entry.name))
    .map((entry) => `scratch/${entry.name}`)
    .filter((relPath) => !EXCLUDED_TEST_FILES.has(relPath))
    .sort();
}

const isMain = Boolean(
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
);

if (isMain) {
  const failFast = process.argv.includes('--fail-fast');
  const testFiles = discoverTestFiles();

  console.log(
    `🚀 Running Full Little Hero Adventures Test Suite (${testFiles.length} discovered scripts)${failFast ? ' (--fail-fast)' : ''}...\n`
  );

  const TIMEOUT_MS = 180000;

  // No test may reach the live Firebase project: src/config/firebase.js skips the web SDK
  // when this is set (it ignores FIRESTORE_EMULATOR_HOST otherwise). The live opt-in is
  // dropped so a developer's shell setting can't leak into the suite.
  const childEnv = { ...process.env, LITTLE_HEROES_OFFLINE_TESTS: '1' };
  delete childEnv.LITTLE_HEROES_LIVE_FIREBASE;
  const formatDuration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

  let passedCount = 0;
  const failedTests = [];
  const timedOutTests = [];
  const suiteStartMs = Date.now();

  for (const file of testFiles) {
    console.log(`\n▶️  Executing: ${file}`);
    const startMs = Date.now();
    const result = spawnSync('node', [file], { stdio: 'inherit', timeout: TIMEOUT_MS, env: childEnv });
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
