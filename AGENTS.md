# Agent Guidelines & Verification Guide

For general repository conventions, deployment architecture, PWA caching, store migration conventions, and Node/Firebase workflows, see `CLAUDE.md`.

This repository enforces local parity with GitHub Actions CI (`.github/workflows/ci.yml` and `.github/workflows/deploy-worker.yml`) so changes are verified before pushing.

**Android app:** several agents work on it at once, Antigravity included. Before you touch `android/` or anything for the app, read [`docs/ANDROID_TASKS.md`](docs/ANDROID_TASKS.md) on `origin/main`: it says who owns what, and holds each agent's task list.

## Prerequisites

- **Node.js 24** (`>=24.12.0 <25`, as in the root `package.json` `engines`, which App Hosting also reads; required for the root app and `cloudflare-worker/`. The family Pi runs `/usr/bin/node`, which is upgraded separately) and **Node.js 22** (required for `functions/` and `functions-ledger/` Cloud Functions Gen 2)
- **Python 3.12 with `numpy`** (required by `scratch/fixtures/check_voice_extras.py`, executed during `npm test`, and for `little-heroes-agy-service/`):
  ```bash
  python -m pip install --quiet -r scratch/requirements-test.txt
  ```
- **Java 25 (Temurin / OpenJDK 25)** (required for the Firebase Firestore emulator suite)

## Pre-Commit Hooks (Husky + lint-staged)

Running `npm install` / `npm ci` at the repository root installs the Git hook via Husky (`prepare` runs `scripts/install-git-hooks.mjs`). That script does nothing, and never fails the install, in CI (`CI` set), with `HUSKY=0`, without a `.git` directory (Firebase App Hosting's Cloud Build) or without husky (`npm ci --omit=dev`). On every `git commit`, `.husky/pre-commit` runs `npx --no -- lint-staged` (any non-zero exit code aborts the commit) with path-scoped checks defined in `lint-staged.config.js`.

- **Root JavaScript files (`*.{js,mjs,cjs}`, excluding sub-packages and `.agents/`)**: `node --check <file>` on each staged file, root ESLint (`npx --no -- eslint`) on staged files covered by `eslint.config.js` (`src/**/*.js`, `server/**/*.js`, `shared/**/*.js`, `server.js`, `redirect/**/*.js`, `scripts/**/*.{js,mjs}`, `.github/scripts/**/*.{js,mjs}`), plus all six offline root lint scripts (`scripts/check_silent_catches.mjs`, `scripts/check_reduced_motion.mjs`, `scripts/check_tailwind_sources.mjs`, `scripts/check_file_inputs.mjs`, `scripts/check_aria_controls.mjs`, `scratch/verify_user_copy_hygiene.mjs`)
- **Root CSS files (`src/styles/**/*.css`)**: `node scripts/check_tailwind_sources.mjs`
- **Root HTML files (`index.html`, `voice-lab.html`)**: `node scripts/check_file_inputs.mjs`
- **GitHub Actions workflows and composite actions (`.github/workflows/*.{yml,yaml}`, `.github/actions/**/*.{yml,yaml}`)**: `node scripts/verify-workflow-action-pins.mjs` (blocks unpinned remote `uses:` references; run `npm run lint:workflows` locally before pushing to also run `actionlint`/`shellcheck`)
- **Python files (`*.py`, excluding `.agents/`)**: `python3 -m py_compile <file>` on each staged file (verifies `python3` is on `PATH` and fails closed if missing). For staged files under `little-heroes-agy-service/`, also runs `ruff check`, `ruff format --check`, and `mypy` using `little-heroes-agy-service/pyproject.toml` when those binaries are on `PATH`; if either tool is missing locally, the hook prints a warning with `python -m pip install -r little-heroes-agy-service/requirements-dev.txt` while still enforcing `py_compile`.
- **Shell scripts (`*.sh`, excluding `.agents/`)**: `bash -n <file>` on each staged file (verifies `bash` is on `PATH` and fails closed if missing), plus `shellcheck --severity=style` when `shellcheck` is on `PATH`; if `shellcheck` is missing locally, the hook prints a warning with the ShellCheck `0.12.0` install instructions below (`npm run lint:shell`) while still enforcing `bash -n`.
- **`functions/**/*.{js,mjs,ts}`**: `npm --prefix functions run lint` and `npm --prefix functions run typecheck` (`tsc --noEmit`, without emitting files into `functions/lib/`), plus `node scripts/check_silent_catches.mjs` when staging files under `functions/src/`
- **`functions-ledger/**/*.{js,ts}`**: `npm --prefix functions-ledger run lint` and `npm --prefix functions-ledger run typecheck` (`tsc --noEmit`, without emitting files into `functions-ledger/lib/`), plus `node scripts/check_silent_catches.mjs` when staging files under `functions-ledger/src/`
- **`cloudflare-worker/**/*`**: runs Worker ESLint (`npm run lint:worker`), the three Worker verification scripts (`scratch/verify_worker_hardening.mjs`, `scratch/verify_worker_contract.mjs`, `scratch/verify_cloudflare_worker_origin.mjs`), and `node scripts/check_silent_catches.mjs`

If you stage changes in `functions/` or `functions-ledger/` without its `node_modules` installed, stage Python files without `python3` on `PATH`, or stage shell scripts without `bash` on `PATH`, the hook fails closed with an explicit setup error instead of silently skipping checks. Install sub-package dependencies (`npm --prefix functions ci` or `npm --prefix functions-ledger ci`), Python 3.12, or Bash first.

To run these checks manually before committing: `node scripts/verify-workflow-action-pins.mjs`, `python3 -m py_compile <file>`, `bash -n <file>`, `npm run lint:shell`, `npm --prefix functions run typecheck`, `npm --prefix functions-ledger run typecheck`, or `npx --no -- lint-staged` on staged files.

The pre-commit hook intentionally stays fast by running only staged lint/syntax/typecheck/unit checks. Run the full verification commands below before pushing or opening a PR.

## Local Lint Commands

All root and Cloudflare Worker linting is configured in the shared ESLint flat config at `eslint.config.js` and fails with a non-zero exit code on any static error.

- **Root app (`src/`, `server/`, `shared/`, `server.js`, `redirect/`, `scripts/`, `.github/scripts/`)** — matches `.github/workflows/ci.yml`:
  ```bash
  npm run lint
  ```
- **Cloudflare Worker (`cloudflare-worker/worker.js`)** — matches `.github/workflows/ci.yml` (`worker`) and `.github/workflows/deploy-worker.yml`:
  ```bash
  cd cloudflare-worker && npm run lint
  ```
  (Or equivalently from the repository root: `npm run lint:worker`.)
- **Firebase Functions (`functions/`)** — matches `.github/workflows/ci.yml`:
  ```bash
  cd functions && npm run lint
  ```
- **Firebase Ledger Functions (`functions-ledger/`)** — matches `.github/workflows/ci.yml`:
  ```bash
  cd functions-ledger && npm run lint
  ```

## Local CI Verification Commands

All pull requests targeting `main` run `.github/workflows/ci.yml` without branch-name exclusions (no job skips on `github.head_ref`, and `test` uses `if: always()`), executing `workflow-lint`, `root-tests`, `root-lint-build`, `functions`, `worker`, `terraform-monitoring`, `android`, `ledger-emulator`, and `agy-service` in parallel and aggregating all of them (including path-filtered `worker`, `terraform-monitoring`, `android`, and `ledger-emulator`) under `test`, the single required status check enforced by the `main` branch ruleset (`.github/rulesets/main-merge-queue.json`), so a failure in any executed job blocks the merge without deadlocking unrelated pull requests. Pull requests that modify `functions/`, `functions-ledger/`, or `little-heroes-agy-service/` also set `root=true`, executing `root-lint-build` (including `scripts/check_silent_catches.mjs`) and `root-tests` (including cross-package contract tests in `scratch/`) in parallel with the sub-package job — run root `npm run lint` and `npm test` locally alongside the sub-package checks below. Live GitHub ruleset parity is checked daily and on `main` ruleset pushes by `.github/workflows/verify-main-ruleset.yml` (read-only `contents: read`, alerting via `.github/actions/notify-ntfy` on drift); verify locally with `GITHUB_TOKEN="$(gh auth token)" node scripts/verify-main-branch-ruleset.mjs` (offline unit tests: `node scratch/verify_main_branch_ruleset.mjs`) and apply updates with repository admin credentials via `./scripts/apply-main-merge-queue-ruleset.sh recklesswarman/Little-Heroes-G`.

Run the equivalent checks locally from the repository root before opening or updating a pull request:

### 0. Workflow & Shell Lint (`workflow-lint`)
```bash
npm run lint:workflows
npm run lint:shell
node scratch/verify_bot_pr_app_token.mjs
node scratch/verify_ci_path_filters.mjs
npm test
```
- `npm run lint:workflows` runs `node scripts/verify-workflow-action-pins.mjs` (scanning both `.github/workflows/*.{yml,yaml}` and `.github/actions/**/*.{yml,yaml}`) and `actionlint` (with `.github/actionlint.yaml` and `shellcheck` integration when `shellcheck` is installed) across all files in `.github/workflows/`.
- `npm run lint:shell` runs `bash -n` and `shellcheck --severity=style` across all tracked `*.sh` files outside `.agents/`, matching the shell-script lint step in `workflow-lint` (which triggers on `.github/*`, `scripts/verify-workflow-action-pins.mjs`, and `*.sh` changes).
- CI uses actionlint `1.7.12` and shellcheck `0.12.0`, downloaded from their GitHub releases and checked against the SHA-256s pinned in the `workflow-lint` job (`ACTIONLINT_*` / `SHELLCHECK_*` env). Use the same versions locally so results match:
  - Prebuilt binary: download `v1.7.12` from [rhysd/actionlint releases](https://github.com/rhysd/actionlint/releases/tag/v1.7.12) and check it against that release's `actionlint_1.7.12_checksums.txt`; shellcheck `v0.12.0` from [koalaman/shellcheck releases](https://github.com/koalaman/shellcheck/releases/tag/v0.12.0).
  - Go: `go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12`

### 1. Root Tests (`root-tests`)
- **Full suite (default, parallel continue-and-summarize)**:
  ```bash
  npm test
  ```
  Automatically discovers all offline test scripts in `scratch/` matching `scratch/{verify_,test_,adversarial_}*.{js,mjs,cjs}` (sorted deterministically) and runs each in an isolated Node child process using a bounded worker pool (default concurrency: `Math.min(os.availableParallelism(), 4)`, 180s timeout per script). Scripts that build or inspect `dist/` (`verify_bundle_budget.mjs`, `verify_pwa_shell_precache.mjs`, `verify_perf_revalidation_and_hydration.mjs`) are serialized automatically. Prints a consolidated summary of passed, failed, and timed-out scripts (with full captured logs for any failures) and exits with status `1` if any script fails or times out.
- **Fail-fast mode (stop scheduling new scripts on first failure for rapid local debugging)**:
  ```bash
  npm test -- --fail-fast
  ```
  (Equivalently: `node scratch/run_all_tests.js --fail-fast`.)
- **Concurrency & discovery inspection flags**:
  - `npm test -- --concurrency=1` — run scripts sequentially (or pass any positive integer `--concurrency=<n>`).
  - `node scratch/run_all_tests.js --list` — print the sorted list of auto-discovered offline scripts without executing them.
- **Automatic exclusions**:
  - Scripts importing `scratch/_require_firestore_emulator.mjs` (the Firestore/Storage emulator suites run in `ledger-emulator`) or `scratch/_require_live_firebase_opt_in.mjs` (manual live-Firebase tools) are excluded automatically.
  - Non-offline scripts live in subdirectories outside top-level discovery: live-endpoint probes in `scratch/live/` and browser E2E scripts in `scratch/e2e/`.
- **Python prerequisite**: `scratch/verify_pi_voice_extras.mjs` invokes `python3 scratch/fixtures/check_voice_extras.py`, which requires Python 3.12 with `numpy` (`python -m pip install --quiet -r scratch/requirements-test.txt`). The same pinned file is installed by the `root-tests` job in `.github/workflows/ci.yml` and by the pre-PR test gate in `.github/workflows/refresh-story-seeds.yml`.

### 2. Root Lint & Build (`root-lint-build`)
```bash
npm ci
npm run lint
npm run build
```
`npm run lint` runs `eslint src server shared server.js redirect scripts .github/scripts` followed by six offline static guardrail scripts:
- `node scripts/check_silent_catches.mjs`: fails on empty `catch` blocks (comment-only included), `.catch(() => {})`, and `ignoreExpectedError(...)` calls without a specific string-literal reason across `src/`, `server/`, `server.js`, `redirect/`, `cloudflare-worker/`, `functions-ledger/src/`, and `functions/src/`. Report real failures with `reportError(err, { service, op })` (client), `logger.warn(...)` (server), or `logEvent('warn', ...)` (worker), and mark benign expected fallbacks with `ignoreExpectedError('why this failure is expected', err)`.
- `node scripts/check_reduced_motion.mjs`: flags direct `canvas-confetti` imports outside `src/utils/safeConfetti.js` and `src/utils/itemConfetti.js`, `window.confetti` / `globalThis.confetti` usage, and hardcoded `behavior: 'smooth'` scroll options under `src/`.
- `node scripts/check_tailwind_sources.mjs`: verifies strict Tailwind v4 `source(none)` stylesheets under `src/styles/` declare `@source` directives for every transitively imported UI module.
- `node scripts/check_file_inputs.mjs`: checks `src/`, `index.html`, and `voice-lab.html` for hidden `<input type="file">` elements missing a `data-file-trigger-for` button and prohibited `<label aria-label=...>` attributes.
- `node scripts/check_aria_controls.mjs`: checks `src/` for raw `<button data-*-tab>` markup bypassing `renderTabList`, click-only `querySelectorAll('[data-*-tab]')` listeners without `bindTabList`/`attachTabListKeyboard`, and imperative toggle icon glyph swaps without ARIA state synchronization.
- `node scratch/verify_user_copy_hygiene.mjs`: enforces user-facing copy hygiene across `src/views/`, `src/components/`, and `src/arcade/` (blocking engineering jargon, AI model names, RFC citations, server paths, hardcoded LAN IPs, and competing currency labels) and runs `src/utils/userCopy.js` unit checks.

### 3. Firebase Functions (`functions`)
```bash
(cd functions && npm ci && npm run lint && npm run build && npm run test:unit)
```
Pull requests editing `functions/` also run `root-lint-build` and `root-tests` in CI, so also run root `npm run lint` and `npm test` locally. Pull requests editing `firestore.rules` also trigger `functions` (so `functions/test/petCompanion.test.mjs` verifies rule expectations) in addition to `ledger-emulator`.

`npm run test:unit` in `functions/` runs `test/updateCompanionSettings.test.mjs`, `test/getParentInsights.test.mjs`, `test/petCompanion.test.mjs`, `test/verifyChoreSubmission.test.mjs`, `test/securityLogging.test.mjs`, `test/voiceApiRateLimit.test.mjs`, `test/callableLifecycleLogging.test.mjs`, `test/telemetryCorrelation.test.mjs`, `test/gemmaSwitch.test.mjs`, and `scratch/verify_subagents_auth_cooldown.mjs` against an in-memory Firestore (requiring a prior `npm run build`); local `npm test` runs `npm run build && npm run test:unit`. Neither needs secrets or an emulator.

### 4. Ledger Functions & Firestore Emulator Suite (`ledger-emulator`, requires Java 25)
Pull requests editing `functions-ledger/`, `shared/`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `scripts/ledger/`, Admin SDK readers (`server/householdReader.js`, `server/adminFirestore.js`), client ledger services (`src/services/walletService.js`, `src/services/ledgerClient.js`, `src/services/domainSyncService.js`, `src/state/store.js`), `src/data/worldMapData.js`, `scratch/setup_mock_env.js`, or any module transitively imported by the emulator test suite trigger `ledger-emulator` in `.github/workflows/ci.yml` (enforced by `scratch/verify_ci_path_filters.mjs`) and require running the local emulator suite below before pushing.

The `ledger-emulator` job first installs, lints, builds, and unit-tests `functions-ledger` (pull requests editing `functions-ledger/` also run `root-lint-build` and `root-tests` in CI, so also run root `npm run lint` and `npm test` locally):
```bash
(cd functions-ledger && npm ci && npm run lint && npm run build && npm test)
```

It then runs the Firestore emulator suite using the `firebase-tools` version pinned in the root `devDependencies` (run `npm ci` at the root first); `--no-install` stops npx from fetching a different, unpinned copy.
```bash
npx --no-install firebase emulators:exec --only firestore --project little-heroes-quest-8842 "node scripts/run-firestore-emulator-tests.mjs"
```

The same job then checks the Storage security rules (`storage.rules`) against the Firestore and Storage emulators:
```bash
npx --no-install firebase emulators:exec --only firestore,storage --project little-heroes-quest-8842 "node scratch/verify_storage_rules_emulator.mjs"
```

Every test that uses `firebase-admin` or `@firebase/rules-unit-testing` imports `scratch/_require_firestore_emulator.mjs` as its **first** import. It stops the test unless `FIRESTORE_EMULATOR_HOST` points at a local emulator (`emulators:exec` sets it). Without it, a machine with Google Cloud application-default credentials would let these tests write into the live `little-heroes-quest-8842` project. Always run them through `emulators:exec` as above, and add the same first import to any new emulator test; `scratch/verify_emulator_guard.mjs` (part of `npm test`) fails if one is missing.

A browser on `localhost`/`127.0.0.1`, or one driven by automation (`navigator.webdriver`), is wired offline the same way, so local previews and browser tests never create accounts or households in the live project; start the dev server with `VITE_USE_PRODUCTION_FIREBASE=1` to sign in for real. Any test that must sign up should use an `@example.com` address: the nightly `testDataCleanupNightly` function (`functions-ledger/src/testDataCleanup.ts`) deletes households whose every email is a reserved test address after a day idle, and anonymous accounts in no household after a week idle.

The Firebase **web** SDK (`firebase/*`, used through `src/config/firebase.js`) ignores `FIRESTORE_EMULATOR_HOST`, so a Node test that imports `src/config/firebase.js` (directly or through any service or `src/state/store.js`) would sign in anonymously and write households to the live project. Under Node, `src/config/firebase.js` therefore wires Auth, Firestore, Storage and Functions to emulators on an unreachable local port (`127.0.0.1:1`) and keeps Firebase AI Logic (which has no emulator) off: the SDK objects exist, so tests that stub SDK calls keep working, but every real call (anonymous sign-in, a household write, a callable such as `createHousehold`) fails locally and nothing reaches Google. An unstubbed Firestore write waits forever offline, so stub it in the test rather than letting it hang. This is the default for any Node process (including `node scratch/x.mjs` run by hand), and `scratch/run_all_tests.js` also sets `LITTLE_HEROES_OFFLINE_TESTS=1` for every test, which always wins. Browsers have no Node `process`, so the deployed app is unaffected. Write tests against the offline fallbacks (or stub the service), never against the live project. The only exceptions are hand-run live tools (`scratch/test_live_firestore.js`, `scratch/test_db_comparison.js`): they import `scratch/_require_live_firebase_opt_in.mjs` first, refuse to run unless you set `LITTLE_HEROES_LIVE_FIREBASE=1` on purpose, and are automatically excluded by `scratch/run_all_tests.js`. `scratch/verify_no_live_firebase_in_tests.mjs` (part of `npm test`) checks this and runs representative tests with all outbound network blocked; it fails if any of them signs in, writes, creates a household, or otherwise reaches Google/Firebase.

### 5. AGY Python Microservice (`agy-service`, `little-heroes-agy-service/`)

Pull requests targeting `main` that modify `little-heroes-agy-service/` run the `agy-service` job along with `root-lint-build` and `root-tests` in `.github/workflows/ci.yml` on Python 3.12 (also run root `npm run lint` and `npm test` locally for cross-package contract checks). Keep every package entry in `little-heroes-agy-service/requirements.txt` pinned to an exact `==` version compatible with Python 3.12 (preserving extras such as `uvicorn[standard]==...`) so local, CI, and Docker builds stay reproducible and `.github/scripts/security-remediate.mjs` can patch non-breaking vulnerabilities automatically (via Dependabot alerts or its `pip-audit` fallback). Run these exact commands from the repository root to reproduce the CI and remediation checks locally before pushing:

1. **Compile Python bytecode** (catches syntax errors across all Python files):
   ```bash
   python -m compileall -q little-heroes-agy-service
   ```

2. **Install Python runtime and dev dependencies** (ideally inside a Python 3.12 virtual environment):
   ```bash
   python -m pip install -r little-heroes-agy-service/requirements.txt pytest
   python -m pip install -r little-heroes-agy-service/requirements-dev.txt
   ```

3. **Run Ruff lint, Ruff format check, and mypy type check**:
   ```bash
   ruff check --config little-heroes-agy-service/pyproject.toml little-heroes-agy-service
   ruff format --config little-heroes-agy-service/pyproject.toml --check little-heroes-agy-service
   mypy --config-file little-heroes-agy-service/pyproject.toml little-heroes-agy-service
   ```

4. **Run FastAPI import and `/health` route smoke check** (runs without `GOOGLE_APPLICATION_CREDENTIALS`, Firestore connectivity, or API keys):
   ```bash
   PYTHONPATH=little-heroes-agy-service python -c "from fastapi import FastAPI; from main import app; assert isinstance(app, FastAPI); routes = {r.path for r in app.routes}; assert '/health' in routes, f'/health missing from {sorted(routes)}'"
   ```

5. **Run Python unit tests** (auto-discovers all `test_*.py` files in `little-heroes-agy-service/` and `little-heroes-agy-service/tests/`, running each via `python -m pytest -v` in an isolated subprocess):
   ```bash
   (cd little-heroes-agy-service && python run_tests.py)
   ```

6. **Build the Docker image** (validates `little-heroes-agy-service/Dockerfile` without pushing):
   ```bash
   docker build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```
   To mirror the CI Buildx invocation locally:
   ```bash
   docker buildx build -f little-heroes-agy-service/Dockerfile little-heroes-agy-service
   ```

7. **Automated Cloud Run deployment & post-deploy smoke checks (`.github/workflows/deploy-agy-service.yml`)**:
   - Triggered on pushes to `main` touching `little-heroes-agy-service/**` or `.github/workflows/deploy-agy-service.yml`, on `workflow_dispatch`, and by `.github/workflows/nightly-security-fix.yml` when `little-heroes-agy-service/` changes.
   - Runs three serialized jobs (`concurrency.group: deploy-agy-service`, `cancel-in-progress: false`): `verify` (Python compile, Ruff lint & format check, mypy type check, FastAPI `/health` import check, and all auto-discovered `pytest` suites via `python run_tests.py` — read-only, before GCP auth) → `deploy` (authenticates via `FIREBASE_SERVICE_ACCOUNT`, builds/pushes `linux/amd64` to `us-central1-docker.pkg.dev/little-heroes-quest-8842/cloud-run-source-deploy/little-heroes-rex-agy`, deploys the immutable `@sha256` digest to `little-heroes-rex-agy` in `us-central1` without overwriting existing env vars or mounted secrets) → `smoke-check` (read-only live verification).
   - Required GCP IAM roles for `FIREBASE_SERVICE_ACCOUNT`: `roles/artifactregistry.writer` (push container images to Artifact Registry), `roles/run.admin` (deploy new revisions to `little-heroes-rex-agy`), and `roles/iam.serviceAccountUser` on the Cloud Run runtime service account.
   - Local read-only smoke-check equivalents (never spend Gemini quota or write to Firestore):
     ```bash
     # Expect HTTP 200 with {"status":"ok",...}
     curl -sS https://little-heroes-rex-agy-bnocc5pgdq-uc.a.run.app/health

     # Expect HTTP 401 or 403 (unauthenticated request rejected)
     curl -sS -o /dev/null -w '%{http_code}\n' -X POST \
       -H 'Content-Type: application/json' \
       -d '{"message":"ping"}' \
       https://little-heroes-rex-agy-bnocc5pgdq-uc.a.run.app/api/rex/chat
     ```

8. **Verify nightly security remediation logic** (offline unit tests for npm audit, Python `==`/`>=` pinning, and `pip-audit` fallback parsing; also part of `npm test`):
   ```bash
   node scratch/verify_security_remediate_audit.mjs
   ```

### 6. Cloudflare Image Worker (`worker`, `cloudflare-worker/`, `.github/workflows/ci.yml` & `.github/workflows/deploy-worker.yml`)

Pull requests touching `cloudflare-worker/`, `.github/workflows/deploy-worker.yml`, or `eslint.config.js` run the path-filtered `worker` job in `.github/workflows/ci.yml` (aggregated under the required `test` status check), executing `npm run lint:worker` and `npx wrangler deploy --dry-run --outdir dist` without secrets. When modifying the Cloudflare image Worker (`cloudflare-worker/`), run:
```bash
# Lint the Worker from repository root
npm run lint:worker

# Install Wrangler and run dry-run build without deploying
npm --prefix cloudflare-worker ci
(cd cloudflare-worker && npx wrangler deploy --dry-run --outdir dist)

# Run Worker unit checks from repository root
node scratch/verify_worker_hardening.mjs
node scratch/verify_worker_contract.mjs
node scratch/verify_cloudflare_worker_origin.mjs
```

*(Note: Pull requests run Worker lint, the dry-run build, and Worker unit checks without secrets in `.github/workflows/ci.yml` and `.github/workflows/deploy-worker.yml`; CI validates the `CLOUDFLARE_API_TOKEN` secret in the `cloudflare-production` environment against the Cloudflare API in the `main`-only `deploy` job of `.github/workflows/deploy-worker.yml` before deploying, so that check is CI-only and does not need to be run locally.)*

### 7. Android App (`android`, `android/`, requires Java 21 and Node)
```bash
cd android && ./gradlew test lintDebug assembleDebug assembleRelease
```
- Set `ANDROID_HOME` to an Android SDK with `platforms;android-37.1` and `build-tools;37.0.0`. The plan is in `docs/ANDROID_APP_PLAN.md`. `android/README.md` says how the modules fit together and how to fill an area of the kids' side.
- The build runs `scripts/android/export-contract.mjs` to read web data, shared rules and `src/styles/theme.css` colors. Edit those on the web side only; nothing generated is committed. Edits to them also run the `android` job.
- `shared/ledger/ids.js` and `shared/ledger/curves.js` have Kotlin ports in `android/core/contract`. Change both together: the Kotlin tests compare every function with the web's own results, and the export stops if a function is added without a test case. The song list rules of `src/data/battleVideos.js`, the learning level from `shared/heroPersonalization.js` and the story settings rules of `shared/storyEngine/controls.js` and `memory.js` are ported and compared the same way.
- Tests run on Robolectric (Android 16 and 17), with no Android emulator. `WelcomeScreenTest` also saves pictures to `android/app/build/screenshots/`.
- `android/core/pictures` copies pictures from `public/assets` into the app at build time. Show one with `WebPicture` and its web path.
- Release builds are unsigned in CI. Never commit a signing key or `google-services.json`.

## Pull Request Previews (opt-in)

- `.github/workflows/pr-preview.yml` deploys a Firebase Hosting preview channel only for pull requests that carry the `preview` label (Firebase allows 50 preview channels per site, so previewing every pull request ran out of channels).
- Add the `preview` label to get a preview link; it is redeployed on each push while the label stays on. Removing the `preview` label (`unlabeled`) or merging/closing a pull request that carries the `preview` label (`closed`) deletes the channel (`cleanup` job); `cleanup` sets `cancel-in-progress: false` so it never cancels in-progress runs. Channels also expire after 3 days.
- Pull requests without the label show the `preview` (and on close, `cleanup`) jobs as skipped; that is expected and is not a failing check.
- The `preview` job runs `npm run lint` before building, and after deploying it checks that the preview URL answers HTTP 200 (failing the job otherwise).
- Local check: `node scratch/verify_pr_preview_opt_in.mjs`.

## Firebase Functions Deploy Checks

- `.github/workflows/firebase-functions-deploy.yml` splits verification and deployment into two read-only-token jobs (`verify` → `deploy`) and includes itself in `on.push.paths`, with concurrency scoped to `firebase-functions-${{ github.ref }}` (`cancel-in-progress: false`):
  - **`verify`** runs lint, build, and unit tests (`npm run test:unit` in `functions/`, `npm test` in `functions-ledger/`), plus Java 21 setup and the full 16-script shared Firestore rules/ledger emulator suite (`scripts/run-firestore-emulator-tests.mjs`) and Storage rules emulator suite (`scratch/verify_storage_rules_emulator.mjs`), **without** accessing `FIREBASE_SERVICE_ACCOUNT` or authenticating to Google Cloud. A failing unit or emulator check stops the workflow before deployment.
  - **`deploy`** (`needs: verify`, `environment: firebase-production`) is gated to `github.ref == 'refs/heads/main'` on `push` or `workflow_dispatch`. Manual dispatches from non-`main` branches run `verify` only and skip `deploy`, so production is never mutated from a feature branch.
- After the deploy it runs read-only smoke checks and fails the workflow if either is wrong: `GET https://us-central1-little-heroes-quest-8842.cloudfunctions.net/api/health` must return HTTP 200 with `"status": "ok"`, and an unauthenticated `POST` to the `ledger` callable must be rejected with HTTP 401 or 403. Neither spends Gemini quota or writes to Firestore.
- Local equivalent: `curl -sS https://us-central1-little-heroes-quest-8842.cloudfunctions.net/api/health` and `curl -sS -X POST -H 'Content-Type: application/json' -d '{"data":{}}' https://us-central1-little-heroes-quest-8842.cloudfunctions.net/ledger`.

## Pull Request Labels

- `.github/workflows/label.yml` runs `actions/labeler` on `pull_request` (not `pull_request_target`) and applies the labels in `.github/labeler.yml` (v5+ schema: `changed-files` / `any-glob-to-any-file`) by the paths a pull request changes.
- Pull requests from forks and from Dependabot get a read-only token, so the `label` job is skipped for them; that is expected and is not a failing check.
- Local check: `node scratch/verify_labeler_config.mjs` (every pattern must point at a real path).

## Post-Deploy Live Checks (strict)

- After deploying, the `verify` jobs in `.github/workflows/deploy.yml` (GitHub Pages) and `.github/workflows/firebase-hosting-deploy.yml` (classic Firebase Hosting) run `PARITY_LIVE=1 node scratch/verify_multi_host_parity.mjs` and **fail the workflow** if a host is still wrong. They run only on pushes to `main` and manual dispatch, never on pull requests, and use no secrets.
- `.github/workflows/verify-apphosting.yml` triggers only on pushes to `main` and `workflow_dispatch` (never on pull requests or global `check_run` events), and is dispatched explicitly on `main` by `.github/workflows/nightly-security-fix.yml` after `GITHUB_TOKEN` merges (which do not fire `push` events). It keeps workflow-level read-only permissions (`contents: read`, `checks: read`) and `concurrency.group: verify-apphosting` (`cancel-in-progress: true`), polls `repos/${GITHUB_REPOSITORY}/commits/${GITHUB_SHA}/check-runs?per_page=100` for `app.slug == "firebase-app-hosting"` until `completed success` (failing on non-success conclusions or timeout), then probes `/api/health/live` for HTTP 200 `OK`, runs `PARITY_LIVE=1 node scratch/verify_multi_host_parity.mjs`, and alerts via `./.github/actions/notify-ntfy` on failure.
- Local workflow verification commands (also run in CI):
  ```bash
  npm run lint:workflows
  node scratch/verify_workflow_permissions.mjs
  node scratch/verify_cicd_alerts_and_verify_jobs.mjs
  ```
- `PARITY_LIVE_HOSTS` picks the hosts each workflow answers for (`pages,app-hosting` and `classic,rex,app-hosting`; ids: `app-hosting`, `rex`, `pages`, `classic`). Every failure (HTTP error, wrong content, timeout, no route) is retried with backoff until `PARITY_LIVE_DEADLINE_SECONDS` (300), which must fit inside the job's `timeout-minutes` with the initial `sleep`.
- The checks compare content (redirect target, title, bundle), not which commit is live, so App Hosting rollout lag or a newer push being live never fails them.
- Local check against the live sites (read-only GETs): `PARITY_LIVE=1 PARITY_LIVE_HOSTS=pages,app-hosting node scratch/verify_multi_host_parity.mjs`. Without `PARITY_LIVE=1` (as in `npm test`) only the offline workflow checks run.

## GitHub Actions Pinning & Linting Policy

- Every remote `uses:` reference in `.github/workflows/*.{yml,yaml}` and `.github/actions/**/*.{yml,yaml}` **must** be pinned to an exact 40-character lowercase hexadecimal commit SHA with a trailing version comment (for example, `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`).
- The `workflow-lint` job in `.github/workflows/ci.yml` runs `node scripts/verify-workflow-action-pins.mjs` and a pinned, checksum-verified `actionlint` (with a pinned `shellcheck` and `.github/actionlint.yaml` for the self-hosted `pi` runner label) on every pull request targeting `main` (without branch-name exclusions), and is required by the `test` aggregator check.
- Run `npm run lint:workflows`, `node scratch/verify_bot_pr_app_token.mjs`, `node scratch/verify_ci_path_filters.mjs`, and `npm test` locally before pushing any workflow edits.
- Weekly dependency and GitHub Actions SHA updates are automated via `.github/dependabot.yml`.

## GitHub Actions Token Permissions

- Every workflow sets a read-only default (`permissions: contents: read`, or `{}`); only the job that publishes asks for write access. Pages: `build` (`contents: read`, `pages: read` for `configure-pages`) → `deploy` (`pages: write`, `id-token: write`) → `verify` (read-only). Story seeds: `prepare` (read-only) uploads an artifact → `open-pr` / `commit` downloads it and pushes.
- Self-hosted (Pi) jobs never run for pull requests.
- Local check (also part of `npm test`): `node scratch/verify_workflow_permissions.mjs`.

## Dependabot Auto-Rebase

- `.github/workflows/dependabot-rebase.yml` runs `scripts/dependabot-rebase.mjs` after `CI` succeeds on `main` (`workflow_run`) and on manual `workflow_dispatch` (with an optional `dry_run` input). It keeps workflow-level `permissions: contents: read`, keeps `contents: read` on the `rebase-dependabot-prs` job, and never auto-merges PRs.
- **Supported repository secrets (in precedence order)**: `DEPENDABOT_REBASE_TOKEN`, then `PR_AGENT_PUSH_TOKEN`, and then a short-lived repository-scoped GitHub App token minted via pinned `actions/create-github-app-token` when `BOT_APP_CLIENT_ID` and `BOT_APP_PRIVATE_KEY` are configured (`permission-contents: write`, `permission-pull-requests: write`). `GITHUB_TOKEN` is used strictly for read-only repository API calls and is never wired as a fallback for `DEPENDABOT_REBASE_TOKEN` because `dependabot[bot]` rejects `@dependabot rebase` comments posted by `github-actions[bot]`.
- In non-dry-run mode, `scripts/dependabot-rebase.mjs` performs the read-only candidate discovery sweep with `GITHUB_TOKEN` first:
  - When zero open Dependabot PRs qualify for rebasing, the script exits cleanly with status `0` even if no write secret is configured.
  - When one or more Dependabot PRs qualify and no write secret is configured, the script emits a GitHub Actions `::warning::` annotation listing the un-rebased PR numbers and accepted secrets, writes a step summary with manual `@dependabot rebase` commands, and exits with status `0`.
  - When a write token is configured and at least one PR qualifies, the script runs the preflight identity and repository push-access check before posting comments, polls for `dependabot[bot]` push-access rejection replies (exiting non-zero on invalid, expired, non-push, or rejected tokens), and stops suppressing retries when a prior `@dependabot rebase` comment was rejected by `dependabot[bot]`.
- Local verification:
  ```bash
  node scratch/verify_dependabot_config_and_rebase.mjs
  node scratch/verify_workflow_permissions.mjs
  npm run lint:workflows
  ```

## Raspberry Pi Atomic Releases, Rollback & Voice Pinning

- `.github/workflows/deploy-pi.yml` runs nightly (09:17 UTC) and by hand, not on push, so the Pi rebuilds at most once a day by itself; `concurrency.group: deploy-pi` with `cancel-in-progress: false` lets an active `deploy` run finish.
- Screen checks (`scripts/pi/screens/`) run on a GitHub-hosted runner for every push to `main` (`.github/workflows/screen-checks.yml`), comparing with the `screens-baseline` artifact of the last run on `main`.
- **Required repository secret (`PI_RUNNER_STATUS_TOKEN`)**: Configure `PI_RUNNER_STATUS_TOKEN` with a fine-grained personal access token granting read-only repository `Administration` permission so the hosted `preflight` job queries the GitHub Actions runners API and skips `deploy` immediately when no `[self-hosted, pi]` runner is online. If the token is unset or the API fails, `.github/workflows/deploy-pi-watchdog.yml` remains the safety net, cancelling any run queued past 20 minutes (`1200s`) and opening a deduplicated `pi-deploy-watchdog` alert issue.
- `.github/workflows/deploy-pi.yml` passes `DEPLOY_SHA: ${{ github.sha }}` and runs `scripts/pi/update-little-heroes.sh` directly from `${{ github.sha }}` via `git show`. Releases are built in isolated `~/apps/little-heroes/releases/<sha>` directories (migrating legacy in-place checkouts to `~/apps/little-heroes/repo` on first run), swapped atomically onto `~/apps/little-heroes/current` via `mv -Tf`, health-checked on `/healthz` with automatic rollback + ntfy alerting on failure, and pruned to the 3 most recent releases.
- `scripts/pi/setup-voice-extras.sh` installs pinned Python packages (`scripts/pi/voice-extras/requirements.txt`), a SHA-pinned `useful-moonshine-onnx` commit, verifies Kokoro model files against `scripts/pi/voice-extras/SHA256SUMS`, and writes progress/exit status to `~/apps/voice-extras/setup.status` (with ntfy failure alerts from `scripts/pi/install-extras.sh`).
- Local checks (also part of `npm test`): `node scratch/verify_pi_deploy_preflight_and_lock.mjs`, `node scratch/verify_pi_atomic_releases.mjs`, and `node scratch/verify_pi_deploy_pinning.mjs`.

## Household Codes (no shared default)

- A device with no household code has **no household**: it never gets a default code and never joins, syncs to or links to one. With local heroes/progress it runs local-only (`syncCode` is `''`); otherwise it shows the sign-in wall, or the create-or-join choice for a signed-in parent. It reaches the cloud only after the parent creates a household (fresh `HERO-XXXXXXXX` from `generateHouseholdCode()`) or joins one by code.
- Parent invites for new devices are built but off: a device joins with the household code alone. To require a parent-issued invite, deploy the ledger Function with `LEDGER_REQUIRE_INVITES=1` (`functions-ledger/src/auth.ts`) and set `PARENT_INVITES_ENABLED` to `true` in `src/config/parentInvites.js`, which shows the invite boxes. Removed devices are refused either way. Failed `joinHousehold` attempts are rate-limited per UID and per IP (`join_rate_limits`, server-only); a lockout never blocks existing members or verified parents from re-joining.
- `HERO-8842` was once that shared default and put unrelated families in one household. It is listed in `RETIRED_SHARED_HOUSEHOLD_CODES` (`src/utils/householdHeuristics.js`, and the ledger's copy in `functions-ledger/src/auth.ts`). A stored copy counts as no household (`usableHouseholdCode()` returns `''`); the ledger refuses new members, invites and creation for it, while existing member docs stay.
- Never write `|| 'HERO-…'` or similar literal fallbacks for a household code. `scratch/verify_no_shared_household_fallback.mjs` fails on them.

## Icons (Material Symbols)

- Render icons only through `src/utils/icon.js`: `renderIcon()` / `createIconElement()` for decorative icons (always `aria-hidden="true"`) and `renderIconButton({ icon, label })` for icon-only buttons (the `label` becomes the required `aria-label`; buttons in a list name their item, e.g. `` `Delete task: ${t.title}` ``). Pass static icon names as quoted literals so `scripts/build-icon-subset.mjs` finds them, and rerun it when icons change.
- `scratch/verify_icon_accessibility.mjs` fails on the raw `material-symbols-outlined` class outside the helper, icon-only buttons without a name, list-item icon buttons with a generic name, and icon names missing from `src/data/materialIconSubset.js`.

## Testing Conventions

- Name any new offline verification script `scratch/verify_*.{js,mjs,cjs}`, `scratch/test_*.{js,mjs,cjs}`, or `scratch/adversarial_*.{js,mjs,cjs}`; `scratch/run_all_tests.js` discovers and executes it automatically without editing the runner.
- Place live-endpoint probes in `scratch/live/` and browser E2E scripts in `scratch/e2e/` so they stay out of the offline root test suite; scripts importing `_require_firestore_emulator.mjs` or `_require_live_firebase_opt_in.mjs` are also excluded automatically.
- Use `scratch/setup_mock_env.js` when writing view-rendering tests that need a mock DOM/`document`/`localStorage` under plain Node.
- Keep `CLAUDE.md` aligned whenever CI or local testing commands change.
