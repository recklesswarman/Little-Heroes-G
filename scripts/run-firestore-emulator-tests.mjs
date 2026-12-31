// Shared sequential runner for the Firestore emulator test suite.
// Invoked inside `firebase emulators:exec --only firestore` by both
// .github/workflows/ci.yml and .github/workflows/firebase-functions-deploy.yml,
// as well as local developer commands documented in AGENTS.md.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIRESTORE_EMULATOR_SCRIPTS = [
  'scratch/verify_household_auth_rules_emulator.mjs',
  'scratch/verify_ledger_emulator.mjs',
  'scratch/verify_ledger_backfill_rollback.mjs',
  'scratch/verify_ledger_restore_snapshot.mjs',
  'scratch/verify_ledger_bridge_contract.mjs',
  'scratch/verify_ledger_security.mjs',
  'scratch/verify_ledger_security_audit_emulator.mjs',
  'scratch/verify_ledger_seed.mjs',
  'scratch/verify_household_admin_reader.mjs',
  'scratch/verify_domain_split_emulator.mjs',
  'scratch/verify_phase5_subcollections_and_hardening.mjs',
  'scratch/verify_household_copy_emulator.mjs',
  'scratch/verify_ledger_switch_gaps_emulator.mjs',
  'scratch/verify_ledger_practice_flows.mjs',
  'scratch/verify_ledger_read_batching.mjs',
  'scratch/verify_ledger_reconcile_nightly.mjs',
  'scratch/verify_family_actions_emulator.mjs',
  'scratch/verify_parent_settings_emulator.mjs',
  'scratch/verify_spelling_emulator.mjs',
  'scratch/verify_screen_minutes_emulator.mjs',
  'scratch/verify_chores_emulator.mjs',
  'scratch/verify_starter_chores_emulator.mjs',
  'scratch/verify_habit_goals_emulator.mjs',
  'scratch/verify_push_alerts_emulator.mjs',
  'scratch/verify_voice_messages_emulator.mjs',
  'scratch/verify_ledger_missed_chores_emulator.mjs',
  'scratch/verify_weekly_items_emulator.mjs',
];

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..');

export function runFirestoreEmulatorTests(scripts = FIRESTORE_EMULATOR_SCRIPTS) {
  const total = scripts.length;
  for (let i = 0; i < total; i += 1) {
    const script = scripts[i];
    console.log(`\n[${i + 1}/${total}] Running ${script}...`);
    const result = spawnSync(process.execPath, [script], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: process.env,
    });

    if (result.error) {
      console.error(`Failed to launch ${script}: ${result.error.message}`);
      process.exit(1);
    }
    if (result.signal) {
      console.error(`${script} terminated by signal ${result.signal}`);
      process.exit(1);
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
  console.log(`\nAll ${total} Firestore emulator test scripts passed.`);
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(SCRIPT_PATH);
  } catch {
    return path.resolve(process.argv[1]) === SCRIPT_PATH;
  }
}

if (isDirectExecution()) {
  runFirestoreEmulatorTests();
}
