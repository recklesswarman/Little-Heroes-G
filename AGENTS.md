# AGENTS.md — Local CI Parity & Verification Guide

This file is the canonical reference for developers and coding agents to run every pull request check locally before opening or updating a PR. It mirrors `.github/workflows/ci.yml` and `.github/workflows/deploy-worker.yml`.

## Prerequisites

- **Node.js 22** (required for root app, `functions/`, `functions-ledger/`, and `cloudflare-worker/`)
- **Python 3.12 with `numpy`** (required by `scratch/fixtures/check_voice_extras.py`, executed during `npm test`):
  ```bash
  python -m pip install --quiet numpy
  ```
- **Java 21 (Temurin / OpenJDK 21)** (required for the Firebase Firestore emulator suite)

## Pre-Commit Hooks (Husky + lint-staged)

Running `npm install` at the repository root automatically installs Git hooks via Husky (`prepare` script in `package.json`). On every `git commit`, `.husky/pre-commit` runs `npx lint-staged` in strict mode (any non-zero exit code aborts the commit) with path-scoped checks defined in `lint-staged.config.js`:

- **Root JavaScript files (`*.{js,mjs,cjs}`, excluding sub-packages)**: `node --check <file>` on each staged file
- **`functions/**/*.{js,ts}`**: `npm --prefix functions run lint`
- **`functions-ledger/**/*.{js,ts}`**: `npm --prefix functions-ledger run lint`
- **`cloudflare-worker/**/*`**: runs the three Worker verification scripts (`scratch/verify_worker_hardening.mjs`, `scratch/verify_worker_contract.mjs`, `scratch/verify_cloudflare_worker_origin.mjs`)

If you stage changes in `functions/` or `functions-ledger/` without its `node_modules` installed, the hook fails with an explicit setup error instead of silently skipping ESLint. Install sub-package dependencies first (`npm --prefix functions ci` or `npm --prefix functions-ledger ci`).

The pre-commit hook intentionally stays fast by running only staged lint/syntax/unit checks. Run the full verification commands below before pushing or opening a PR.

## Full Local CI Checks

### 1. Root App (`.github/workflows/ci.yml` — `test` job)

```bash
npm ci
npm run lint
npm test
npm run build
```

- `npm run lint` runs `node --check src/main.js`.
- `npm test` runs `node scratch/run_all_tests.js` (requires Python 3.12 with `numpy`).
- `npm run build` runs `vite build`.

### 2. Firebase Functions — `functions/` (`.github/workflows/ci.yml` — `test` job)

```bash
npm --prefix functions ci
npm --prefix functions run lint
npm --prefix functions run build
```

### 3. Firebase Ledger Functions — `functions-ledger/` (`.github/workflows/ci.yml` — `test` job)

```bash
npm --prefix functions-ledger ci
npm --prefix functions-ledger run lint
npm --prefix functions-ledger run build
```

### 4. Firestore Emulator Suite (`.github/workflows/ci.yml` — `ledger-emulator` job)

Requires **Java 21**, root `npm ci`, and built `functions-ledger` (`npm --prefix functions-ledger ci && npm --prefix functions-ledger run build`). Runs all 12 emulator verification scripts:

```bash
npx firebase-tools emulators:exec --only firestore --project little-heroes-quest-8842 "node scratch/verify_ledger_emulator.mjs && node scratch/verify_ledger_backfill_rollback.mjs && node scratch/verify_ledger_restore_snapshot.mjs && node scratch/verify_ledger_bridge_contract.mjs && node scratch/verify_ledger_security.mjs && node scratch/verify_ledger_seed.mjs && node scratch/verify_household_admin_reader.mjs && node scratch/verify_domain_split_emulator.mjs && node scratch/verify_phase5_subcollections_and_hardening.mjs && node scratch/verify_household_copy_emulator.mjs && node scratch/verify_ledger_switch_gaps_emulator.mjs && node scratch/verify_ledger_practice_flows.mjs"
```

### 5. Cloudflare Image Worker — `cloudflare-worker/` (`.github/workflows/deploy-worker.yml` — `check` job)

Run whenever changes touch `cloudflare-worker/`:

```bash
# Install Wrangler and run dry-run build without deploying
npm --prefix cloudflare-worker ci
(cd cloudflare-worker && npx wrangler deploy --dry-run --outdir dist)

# Run Worker unit checks from repository root
node scratch/verify_worker_hardening.mjs
node scratch/verify_worker_contract.mjs
node scratch/verify_cloudflare_worker_origin.mjs
```

*(Note: CI also validates the `CLOUDFLARE_API_TOKEN` repository secret against the Cloudflare API on non-fork pull requests; that check is CI-only and does not need to be run locally.)*
