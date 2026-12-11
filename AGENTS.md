# Agent Guidelines

## Local CI Verification Commands

Pull requests targeting `main` run `.github/workflows/ci.yml`, which executes `root-tests`, `root-lint-build`, `functions`, `functions-ledger`, and `ledger-emulator` in parallel and aggregates the first four under the required `test` status check.

Run the equivalent checks locally before pushing:

### 1. Root Tests (`root-tests`)
- **Full suite (default, continue-and-summarize)**:
  ```bash
  npm test
  ```
  Runs all scripts registered in `scratch/run_all_tests.js` (180s timeout per script), prints a consolidated summary of passed, failed, and timed-out scripts, and exits with status `1` if any script fails or times out.
- **Fail-fast mode (stop on first failure for rapid local debugging)**:
  ```bash
  npm test -- --fail-fast
  ```
  (Equivalently: `node scratch/run_all_tests.js --fail-fast`.)
- **Python prerequisite**: `scratch/verify_pi_voice_extras.mjs` invokes `python3 scratch/fixtures/check_voice_extras.py`, which requires Python 3.12 with `numpy` (`python -m pip install --quiet numpy`).

### 2. Root Lint & Build (`root-lint-build`)
```bash
npm ci
npm run lint
npm run build
```

### 3. Firebase Functions (`functions`)
```bash
cd functions
npm ci
npm run lint
npm run build
```

### 4. Firebase Ledger Functions (`functions-ledger`)
```bash
cd functions-ledger
npm ci
npm run lint
npm run build
```

### 5. Ledger Firestore Emulator Suite (`ledger-emulator`, requires Java 21)
```bash
npx firebase-tools emulators:exec --only firestore --project little-heroes-quest-8842 "node scratch/verify_ledger_emulator.mjs && node scratch/verify_ledger_backfill_rollback.mjs && node scratch/verify_ledger_restore_snapshot.mjs && node scratch/verify_ledger_bridge_contract.mjs && node scratch/verify_ledger_security.mjs && node scratch/verify_ledger_seed.mjs && node scratch/verify_household_admin_reader.mjs && node scratch/verify_domain_split_emulator.mjs && node scratch/verify_phase5_subcollections_and_hardening.mjs && node scratch/verify_household_copy_emulator.mjs && node scratch/verify_ledger_switch_gaps_emulator.mjs && node scratch/verify_ledger_practice_flows.mjs"
```

## Testing Conventions

- Register any new `scratch/verify_*.js`, `scratch/verify_*.mjs`, or `scratch/test_*.cjs` script in `scratch/run_all_tests.js`.
- Use `scratch/setup_mock_env.js` when writing view-rendering tests that need a mock DOM/`document`/`localStorage` under plain Node.
- Keep `CLAUDE.md` aligned whenever CI or local testing commands change.
