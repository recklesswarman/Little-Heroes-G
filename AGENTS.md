# Agent Instructions

Before pushing changes or opening a pull request, run the same lint, test, and build checks enforced by CI (`.github/workflows/ci.yml` and `.github/workflows/deploy-worker.yml`).

## Local Lint Commands

All root and Cloudflare Worker linting is configured in the shared ESLint flat config at `eslint.config.js` and fails with a non-zero exit code on any static error.

- **Root app (`src/`, `server/`, `shared/`, `server.js`)** — matches `.github/workflows/ci.yml`:
  ```bash
  npm run lint
  ```
- **Cloudflare Worker (`cloudflare-worker/worker.js`)** — matches `.github/workflows/deploy-worker.yml`:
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

## Additional Verification Commands

- **Root test suite**:
  ```bash
  npm test
  ```
- **Root production build**:
  ```bash
  npm run build
  ```
- **Firebase Functions builds**:
  ```bash
  cd functions && npm run build
  cd functions-ledger && npm run build
  ```
- **Cloudflare Worker checks & dry-run build**:
  ```bash
  cd cloudflare-worker && npx wrangler deploy --dry-run --outdir dist
  node scratch/verify_worker_hardening.mjs
  node scratch/verify_worker_contract.mjs
  node scratch/verify_cloudflare_worker_origin.mjs
  ```

See `CLAUDE.md` for additional project conventions, deployment targets, and store migration guidelines.
