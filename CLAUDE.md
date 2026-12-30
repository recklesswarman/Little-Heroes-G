# Project Conventions & Deployment Life-Cycle

## PR, CI & Multi-Deployment Workflow

- **Branch Check & PR Completion**: After making or pushing updates:
  - Check for open branches (`git branch -a`, `git fetch --prune origin`).
  - If a feature/fix branch or PR exists, verify CI checks pass (`ci.yml`: lint, test, build). All pull requests targeting `main` run `.github/workflows/ci.yml` without branch-name exclusions, and the `main` branch ruleset (`.github/rulesets/main-merge-queue.json`, applied with admin credentials via `./scripts/apply-main-merge-queue-ruleset.sh recklesswarman/Little-Heroes-G`) enforces pull requests, up-to-date branches, and `test` as the single required status check (aggregating all nine `ci.yml` jobs, including path-filtered `worker`, `terraform-monitoring`, `android`, and `ledger-emulator`). Live ruleset drift is monitored daily and on `main` ruleset changes by `.github/workflows/verify-main-ruleset.yml` (read-only; local check: `GITHUB_TOKEN="$(gh auth token)" node scripts/verify-main-branch-ruleset.mjs`, offline unit tests: `node scratch/verify_main_branch_ruleset.mjs`).
  - Complete the pull request and merge into `main`.
  - Always clean up merged branches.
- **One Canonical Link & Deployment Verification**:
  - The whole app is served from one canonical URL: **Firebase App Hosting** (`littleheroes-g1` → `https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app`, auto-deployed from `main`; manual rollout: `npx firebase apphosting:rollouts:create littleheroes-g1 --git-branch main --force`).
  - Retired static hosts publish lightweight redirects (`redirect/`) to the canonical App Hosting link (preserving path, query, and hash, and unregistering old Service Workers):
    1. **GitHub Pages** (`https://recklesswarman.github.io/Little-Heroes-G/`): Deployed via `.github/workflows/deploy.yml` (publishes `./redirect`).
    2. **Classic Firebase Hosting** (`https://little-heroes-quest-8842.web.app`): Deployed via `.github/workflows/firebase-hosting-deploy.yml` (publishes `./redirect` + 301 `hosting.redirects` in `firebase.json`; preserves `/api/rex/**` and `/api/gemini/**` rewrites).
  - **Family Raspberry Pi**: Stays a back-end (voice relay, Pi-hole, meals, weekly report, calendar prep) deployed via `.github/workflows/deploy-pi.yml` once a night (run it by hand to update the Pi sooner; not on every push, which overloaded the Pi); the screen checks run on GitHub for every push to `main` (`.github/workflows/screen-checks.yml`, `scripts/pi/screens/`); the Fridge Display kiosk (`scripts/pi/fridge-display.sh`) opens the canonical App Hosting URL.
  - **Cloudflare image Worker** (`cloudflare-worker/`, `little-heroes-free-image-api`): verified on pull requests by the path-filtered `worker` job in `.github/workflows/ci.yml` (aggregated under the required `test` status check) and deployed by `.github/workflows/deploy-worker.yml` when a change to it reaches `main` (pull requests run Worker lint, the dry-run build, and Worker unit checks without secrets; the `main`-only `deploy` job in `environment: cloudflare-production` verifies the `CLOUDFLARE_API_TOKEN` environment secret against Cloudflare before deploying). Manual deploy if ever needed: `cd cloudflare-worker && npx wrangler deploy`.
  - **Firebase Functions, Firestore & Storage Rules** (`functions/`, `functions-ledger/`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`): deployed via `.github/workflows/firebase-functions-deploy.yml` (`verify` → `deploy`). The `verify` job runs lint, build, unit tests, and the Firestore and Storage security rules emulator suites without Google Cloud credentials; `deploy` (`needs: verify`, `environment: firebase-production`) is gated to `refs/heads/main` (pushes to `main` or `workflow_dispatch` on `main`, so manual dispatches from other branches run `verify` only) and deploys `--only functions,firestore:rules,firestore:indexes,storage` to `little-heroes-quest-8842` with `--non-interactive --force` (needed for functions with a retry policy, such as `ledgerMirrorWalletSummary`; it also deletes deployed functions that are no longer in `functions/` or `functions-ledger/`). Local Storage rules validation/dry-run: `npx firebase-tools deploy --only storage --project little-heroes-quest-8842 --dry-run`.
  - Confirm GitHub Actions deploy workflows finish successfully against the merge commit before concluding the task.
- **Nightly security fix** (`.github/workflows/nightly-security-fix.yml`, 07:23 UTC + manual dispatch): reads open Dependabot alerts, applies non-breaking fixes with `.github/scripts/security-remediate.mjs` (same-major direct bumps, `npm update` for transitive deps, `npm audit fix` without `--force`, `==`/`>=` pip pins with `pip-audit` fallback and post-edit verification), pushes `bot/nightly-security-fix`, watches the triggered `pull_request` run of `ci.yml` when GitHub App secrets (`BOT_APP_CLIENT_ID` / `BOT_APP_PRIVATE_KEY`) are configured (or falls back to `github.token` + `workflow_dispatch` + pre-merge `force-cancel` when App secrets are absent or after an in-place branch update; the dispatched run's passing `test` job is then reported as a `test` commit status, because the `main` ruleset does not count dispatched checks), squash-merges, dispatches the deploy workflows and waits for them plus the App Hosting rollout check. Major upgrades are only listed in the PR body. Run the fixer locally: `gh api --paginate "repos/recklesswarman/Little-Heroes-G/dependabot/alerts?state=open&per_page=100" > alerts.json && node .github/scripts/security-remediate.mjs alerts.json`.
- **Standalone Python microservice (automated Cloud Run CD)**:
  `little-heroes-agy-service/` (AI companion agents, Cloud Run service
  `little-heroes-rex-agy` in `us-central1`) is verified on pull requests by the
  `agy-service` job alongside `root-lint-build` and `root-tests` in
  `.github/workflows/ci.yml` (Python compilation, dependency
  installation, FastAPI import/route smoke check, Python unit tests, Docker
  image build, plus root lint and cross-package contract tests; see `AGENTS.md`
  for the matching local commands) and deployed
  automatically on merges to `main` (or manually via `workflow_dispatch` on `main`)
  by `.github/workflows/deploy-agy-service.yml` (`verify` → `deploy` → `smoke-check`).
  The workflow reuses `FIREBASE_SERVICE_ACCOUNT` (requires `roles/artifactregistry.writer`,
  `roles/run.admin`, and `roles/iam.serviceAccountUser` on the Cloud Run runtime
  service account), pushes a digest-pinned image to Artifact Registry
  (`us-central1-docker.pkg.dev/little-heroes-quest-8842/cloud-run-source-deploy/little-heroes-rex-agy`),
  updates `little-heroes-rex-agy` while preserving existing runtime env vars and
  mounted secrets, and runs read-only `/health`, `/ready` (Gemini and Firestore
  checks ok), and unauthenticated `POST /api/rex/chat` auth-rejection smoke checks.
  `.github/workflows/nightly-security-fix.yml` also dispatches `deploy-agy-service.yml`
  when `little-heroes-agy-service/` changes. Manual deploy fallback if ever needed:
  `gcloud run deploy`. The client calls `/api/rex/*` on the app's own server
  (`rexUrl()` in `src/services/serverApi.js`), and `server.js` relays it to Cloud
  Run server-side (`server/rexAgyRelay.js`, `AGY_REX_SERVICE_URL` to override), so
  it works on the Pi, App Hosting and both static sites. `VITE_AGY_REX_URL` is for
  local dev only. Voice narration is handled entirely on the client via the Web
  Speech API.

## Cache Sync, Store Migrations & Multi-Host Base Path

- **Service Worker via vite-plugin-pwa (no manual cache bumping)**: The PWA
  service worker is generated by `vite-plugin-pwa` (Workbox `generateSW`,
  configured in `vite.config.js`) and registered from
  `src/pwa/registerServiceWorker.js`. Don't hand-edit or re-add `public/sw.js`,
  and don't bump a `CACHE_NAME`: the precache manifest is content-hashed, so any
  changed file ships a new worker, which deletes outdated caches
  (`cleanupOutdatedCaches`), activates immediately (`skipWaiting` +
  `clientsClaim`) and reloads open tabs at a quiet moment (`src/pwa/quietReload.js`, `registerType: 'autoUpdate'`).
  `APP_BUILD_VERSION` in `index.html` is stamped at build time from
  `%VITE_APP_BUILD_VERSION%` (package version + git commit, see
  `computeBuildVersion` in `vite.config.js`). Keep the defensive diagnostic
  prompt if the initial app mount placeholder stays stuck for more than 3.5 seconds.
  Only the initial app shell (`index.html`, `manifest.json`, icons, entry
  JS/CSS, and `workbox-window`) is precached after `load` + idle;
  lazy JS/CSS chunks (`CacheFirst`), optional self-hosted `.woff2` fonts
  (`CacheFirst`), Lottie reward animations (`StaleWhileRevalidate`), and big
  media in `public/` are runtime-cached on first use rather than precached.
- **Non-Destructive Catalog & Store Merging**: Never guard catalog
  synchronization behind a one-time boolean flag in `localStorage` that
  prevents future items from appearing on existing devices. Always perform
  reconciliation in `store.init()` by iterating:
  `CATALOG.forEach(item => { if (!store.items.some(i => i.id === item.id)) store.items.push(item); });`
- **Multi-Host Adaptive Base Path**: `vite.config.js` must account for the
  execution context:
  `base: process.env.VITE_BASE_PATH || (process.env.GITHUB_ACTIONS === 'true' ? '/Little-Heroes-G/' : '/')`.
  `firebase.json` and `server.js` headers must require origin revalidation for
  HTML and JSON (`public, no-cache`, enabling ETag `304` and bfcache without
  serving stale HTML), keep `sw.js` strictly uncached
  (`no-cache, no-store, must-revalidate`), and cache immutable versioned
  assets (`public, max-age=31536000, immutable`).

## Testing & Verification

- A root `npm install` / `npm ci` on a developer checkout installs a Husky pre-commit hook (`.husky/pre-commit`, `lint-staged.config.js`) that runs quick fail-closed checks on staged files only: root JS `node --check`, root ESLint (`npx --no -- eslint` on staged `src/**/*.js`, `server/**/*.js`, `shared/**/*.js`, `server.js`, `redirect/**/*.js`, `scripts/**/*.{js,mjs}`, and `.github/scripts/**/*.{js,mjs}`), plus all six root static lint scripts (`scripts/check_silent_catches.mjs`, `scripts/check_reduced_motion.mjs`, `scripts/check_tailwind_sources.mjs`, `scripts/check_file_inputs.mjs`, `scripts/check_aria_controls.mjs`, `scratch/verify_user_copy_hygiene.mjs`), root CSS (`src/styles/**/*.css`) Tailwind source checks, root HTML (`index.html`, `voice-lab.html`) file-input checks, `.github/workflows/*.{yml,yaml}` and `.github/actions/**/*.{yml,yaml}` action-pin checks (`node scripts/verify-workflow-action-pins.mjs`), first-party `*.py` syntax checks (`python3 -m py_compile`, excluding `.agents/`, plus `ruff check`, `ruff format --check`, and `mypy` with `little-heroes-agy-service/pyproject.toml` for `little-heroes-agy-service/` files when installed, or a warning with `python -m pip install -r little-heroes-agy-service/requirements-dev.txt` when absent), first-party `*.sh` syntax checks (`bash -n`, excluding `.agents/`, plus `shellcheck --severity=style` when installed, or a warning with ShellCheck `0.12.0` install instructions when absent), `functions/` and `functions-ledger/` ESLint + `tsc --noEmit` (`npm --prefix <pkg> run typecheck`, plus `check_silent_catches.mjs` for `src/` edits), and `cloudflare-worker/` Worker ESLint (`npm run lint:worker`) + unit checks + `check_silent_catches.mjs`. It is skipped in CI and when `.git` or husky is missing (see `AGENTS.md`).
- The regression suite lives in `scratch/` and is driven by `scratch/run_all_tests.js`, which auto-discovers top-level `scratch/{verify_,test_,adversarial_}*.{js,mjs,cjs}` offline scripts (automatically excluding scripts that import `_require_firestore_emulator.mjs` or `_require_live_firebase_opt_in.mjs`, as well as non-offline scripts placed in `scratch/live/` or `scratch/e2e/`) and runs them in parallel isolated Node child processes (`npm test`; use `npm test -- --fail-fast`, `npm test -- --concurrency=<n>`, or `node scratch/run_all_tests.js --list` locally). New offline test scripts are picked up automatically with no edits to `scratch/run_all_tests.js`. Note that `scratch/verify_pi_voice_extras.mjs` requires Python 3.12 with `numpy`.
- `scratch/setup_mock_env.js` provides a mock DOM/`document`/`localStorage` for running view-rendering tests under plain Node.
- Always run the checks matching `.github/workflows/ci.yml` and `.github/workflows/deploy-worker.yml` (see `AGENTS.md` for full local commands) prior to pushing — note that pull requests touching `functions/`, `functions-ledger/`, or `little-heroes-agy-service/` also trigger `root-lint-build` and `root-tests`, so run root `npm run lint` and `npm test` locally for sub-package edits too:
  - Workflows, composite actions & shell scripts: `npm run lint:workflows` (runs `scripts/verify-workflow-action-pins.mjs` across `.github/workflows/` and `.github/actions/`, plus `actionlint`) and `npm run lint:shell` (runs `bash -n` and `shellcheck --severity=style` across all tracked `*.sh` files outside `.agents/`), plus `node scratch/verify_bot_pr_app_token.mjs`, `node scratch/verify_ci_path_filters.mjs`, and `npm test`
  - Root: `npm run lint` (`eslint` + `scripts/check_silent_catches.mjs`, `scripts/check_reduced_motion.mjs`, `scripts/check_tailwind_sources.mjs`, `scripts/check_file_inputs.mjs`, `scripts/check_aria_controls.mjs`, `scratch/verify_user_copy_hygiene.mjs`), `npm test` (including `node scratch/verify_pi_atomic_releases.mjs` and `node scratch/verify_pi_deploy_pinning.mjs` for Pi atomic releases, rollback & SHA/checksum pinning), and `npm run build`
  - Functions: `cd functions && npm ci && npm run lint && npm run build && npm test` (plus root `npm run lint` and `npm test`; also triggered on PRs editing `firestore.rules`)
  - Ledger functions: `cd functions-ledger && npm ci && npm run lint && npm run build && npm test` (plus root `npm run lint` and `npm test`)
  - Ledger emulator (`ledger-emulator`, requires Java 25): triggered on PRs editing `functions-ledger/`, `scripts/ledger/`, Admin SDK readers (`server/householdReader.js`, `server/adminFirestore.js`), client ledger services (`src/services/walletService.js`, `src/services/ledgerClient.js`, `src/services/domainSyncService.js`, `src/state/store.js`), `firestore.rules`, `storage.rules`, or any module imported by the emulator tests (enforced by `scratch/verify_ci_path_filters.mjs`) — run the Firestore and Storage emulator suites documented in `AGENTS.md` before pushing
  - AGY Python microservice (`agy-service`, `little-heroes-agy-service/`): run Python bytecode compile, FastAPI `/health` smoke check, unit tests, and Docker build documented in `AGENTS.md` (plus root `npm run lint` and `npm test`)
  - Android app (`android`, requires Java 21 and an Android SDK): triggered on PRs editing `android/`, `scripts/android/`, `shared/`, `src/data/`, `src/constants/`, `src/routing/`, `src/utils/`, `public/assets/` or `src/styles/theme.css` — run `cd android && ./gradlew test lintDebug assembleDebug assembleRelease`. The Android build reads web data and rules at build time; see `AGENTS.md` before changing `shared/ledger/`
  - Cloudflare image Worker (`worker` in `.github/workflows/ci.yml`, `cloudflare-worker/`, `.github/workflows/deploy-worker.yml`): run `npm run lint:worker`, `wrangler deploy --dry-run --outdir dist`, and the Worker verification scripts documented in `AGENTS.md`
