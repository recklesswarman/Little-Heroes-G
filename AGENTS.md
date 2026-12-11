# Agent & Contributor Guide

This repository enforces local parity with GitHub Actions CI so changes are verified before pushing.
See `CLAUDE.md` for deployment architecture, PWA caching, and store migration conventions.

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

## GitHub Actions Pinning Policy

- Every remote `uses:` reference in `.github/workflows/*.yml` **must** be pinned to an exact 40-character lowercase hexadecimal commit SHA with a trailing version comment (for example, `uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`).
- The `test` job in `.github/workflows/ci.yml` runs `node scripts/verify-workflow-action-pins.mjs` on every pull request targeting `main` and fails fast if any unpinned tag is introduced.
- Weekly dependency and GitHub Actions SHA updates are automated via `.github/dependabot.yml`.
