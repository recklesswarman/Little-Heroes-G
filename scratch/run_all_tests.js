import { spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const SCRATCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEST_FILE_PATTERN = /^(?:verify_|test_|adversarial_).*\.(?:js|mjs|cjs)$/;

// Scripts in scratch/ that match TEST_FILE_PATTERN but must NOT run in the
// default plain-Node `npm test` suite because they require Firestore/Storage
// emulators, Playwright/CDP browsers, live deployed endpoints, or long-running
// adversarial stress loops.
export const EXCLUDED_TESTS = new Set([
  // Firestore & Storage emulator suites (run by CI `ledger-emulator` job):
  'verify_domain_split_emulator.mjs',
  'verify_household_admin_reader.mjs',
  'verify_household_copy_emulator.mjs',
  'verify_ledger_backfill_rollback.mjs',
  'verify_ledger_bridge_contract.mjs',
  'verify_ledger_emulator.mjs',
  'verify_ledger_practice_flows.mjs',
  'verify_ledger_read_batching.mjs',
  'verify_ledger_reconcile_nightly.mjs',
  'verify_ledger_restore_snapshot.mjs',
  'verify_ledger_security.mjs',
  'verify_ledger_seed.mjs',
  'verify_ledger_switch_gaps_emulator.mjs',
  'verify_phase5_subcollections_and_hardening.mjs',
  'verify_storage_rules_emulator.mjs',

  // Playwright / Chrome CDP browser suites:
  'verify_aria_playwright.mjs',
  'verify_toothbrush_cdp_e2e.mjs',

  // Live deployed endpoint / live Firestore / live image-gen probes:
  'test_db_comparison.js',
  'test_endpoints.cjs',
  'test_live_deployed_endpoints.mjs',
  'test_live_firestore.js',
  'verify_image_gen_and_storybook.mjs',

  // Standalone adversarial / heavy stress / manual audit harnesses:
  'adversarial_3d_kinematics_test.mjs',
  'adversarial_audio_cadence_stress_test.mjs',
  'adversarial_rewards_stress_test.mjs',
  'adversarial_story_engine_stress.mjs',
  'test_adversarial_challenger_1.mjs',
  'test_adversarial_challenger_2.mjs',
  'test_hero_shop_audit_and_filtering.mjs',
  'test_m1_combinatorial_and_routes.mjs',
  'test_worker_m2_rewards_revamp_fixes.mjs',
  'verify_challenger_edge_cases.mjs',
  'verify_parent_analytics_and_assistant.mjs'
]);

export function discoverTestFiles(scratchDir = SCRATCH_DIR) {
  return readdirSync(scratchDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && TEST_FILE_PATTERN.test(entry.name) && !EXCLUDED_TESTS.has(entry.name))
    .map((entry) => `scratch/${entry.name}`)
    .sort();
}

export function runAllTests({ failFast = process.argv.includes('--fail-fast') } = {}) {
  const testFiles = discoverTestFiles();

  console.log(
    `🚀 Running Full Little Hero Adventures Test Suite (${testFiles.length} discovered scripts)${failFast ? ' (--fail-fast)' : ''}...\n`
  );

  const TIMEOUT_MS = 180000;
  const formatDuration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`);

  let passedCount = 0;
  const failedTests = [];
  const timedOutTests = [];
  const suiteStartMs = Date.now();

  for (const file of testFiles) {
    console.log(`\n▶️  Executing: ${file}`);
    const startMs = Date.now();
    const result = spawnSync('node', [file], { stdio: 'inherit', timeout: TIMEOUT_MS });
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

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runAllTests();
}
