# Agent & Contributor Guide

This repository enforces local parity with GitHub Actions CI so changes are verified before pushing.
For general repository conventions, deployment architecture, PWA caching, store migration conventions, and Node/Firebase workflows, see `CLAUDE.md`.

## Local CI Checks

Run these checks locally from the repository root before opening or updating a pull request:

```bash
# 1. Verify all remote GitHub Actions uses: statements are pinned to 40-char commit SHAs
node scripts/verify-workflow-action-pins.mjs

# 2. Root app lint, unit/regression tests, and production build
npm run lint
npm test
npm run build
```

When modifying Firebase Functions or Ledger Functions, also run their CI checks:

```bash
(cd functions && npm ci && npm run lint && npm run build)
(cd functions-ledger && npm ci && npm run lint && npm run build)
```

When modifying the Cloudflare image Worker (`cloudflare-worker/`), also run:

```bash
node scratch/verify_worker_hardening.mjs
node scratch/verify_worker_contract.mjs
node scratch/verify_cloudflare_worker_origin.mjs
```

## AGY Python Microservice (`little-heroes-agy-service/`)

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

## GitHub Actions Pinning Policy

- Every remote `uses:` reference in `.github/workflows/*.yml` **must** be pinned to an exact 40-character lowercase hexadecimal commit SHA with a trailing version comment (for example, `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`).
- The `test` job in `.github/workflows/ci.yml` runs `node scripts/verify-workflow-action-pins.mjs` on every pull request targeting `main` and fails fast if any unpinned tag is introduced.
- Weekly dependency and GitHub Actions SHA updates are automated via `.github/dependabot.yml`.
