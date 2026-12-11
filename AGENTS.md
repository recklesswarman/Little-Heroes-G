# Agent Guidelines & Verification Guide

For general repository conventions, deployment architecture, and Node/Firebase workflows, see `CLAUDE.md`.

## Local CI Verification Commands

Pull requests targeting `main` run `.github/workflows/ci.yml`, which executes `root-tests`, `root-lint-build`, `functions`, `functions-ledger`, `ledger-emulator`, and `agy-service` in parallel and aggregates the first four under the required `test` status check.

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

### 6. AGY Python Microservice (`agy-service`, `little-heroes-agy-service/`)

Pull requests targeting `main` run the `agy-service` job in `.github/workflows/ci.yml` on Python 3.12. Run these exact commands from the repository root to reproduce the CI checks locally before pushing:

1. **Compile Python bytecode** (catches syntax errors across all Python files):
   ```bash
   python -m compileall -q little-heroes-agy-service
   ```

2. **Install Python dependencies** (ideally inside a Python 3.12 virtual environment):
   ```bash
   python -m pip install -r little-heroes-agy-service/requirements.txt
   ```

3. **Run FastAPI import and `/health` route smoke check** (runs without `GOOGLE_APPLICATION_CREDENTIALS`, Firestore connectivity, or API keys):
   ```bash
   PYTHONPATH=little-heroes-agy-service python -c "from fastapi import FastAPI; from main import app; assert isinstance(app, FastAPI); routes = {r.path for r in app.routes}; assert '/health' in routes, f'/health missing from {sorted(routes)}'"
   ```

4. **Build the Docker image** (validates `little-heroes-agy-service/Dockerfile` without pushing):
   ```bash
   docker build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```
   To mirror the CI Buildx invocation locally:
   ```bash
   docker buildx build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```

## Testing Conventions

- Register any new `scratch/verify_*.js`, `scratch/verify_*.mjs`, or `scratch/test_*.cjs` script in `scratch/run_all_tests.js`.
- Use `scratch/setup_mock_env.js` when writing view-rendering tests that need a mock DOM/`document`/`localStorage` under plain Node.
- Keep `CLAUDE.md` aligned whenever CI or local testing commands change.
