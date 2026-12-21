# Little-Heroes-G PR Merger (`eve` Hybrid Agent)

Hybrid durable agent built with [eve](https://eve.dev/docs) that reviews open pull requests on `recklesswarman/Little-Heroes-G` (prioritizing Stitch Loop `stitch/*` PRs oldest-first), holds high-risk PRs for human review, dispatches GitHub Actions workflows for rebase/merge/1-retry patches, squash-merges approved green PRs in non-overlapping batches of up to 5, verifies live deployments, and maintains a rolling GitHub status Issue.

## Architecture

- **Orchestrator (`agents/pr-merger/`)**: Vercel-hosted `eve` agent running on a 30-minute schedule (`agent/schedules/sweep-prs.ts`) plus on-demand HTTP triggers.
- **Execution Workflows (`.github/workflows/`)**:
  - `pr-agent-update.yml`: Safe same-repo `rebase`, `merge`, `patch` (1-retry unified diff), and `ci_only` dispatcher (all inputs passed via `env:`, all actions pinned to 40-char SHAs).
  - `pr-agent-verify-deploy.yml`:
    - `mode=batch`: waits for the `firebase-app-hosting` rollout check on `main` + HTTP 2xx/3xx smoke check.
    - `mode=full`: waits for (or dispatches if missing) `deploy.yml`, `firebase-hosting-deploy.yml`, `deploy-pi.yml`, conditional `firebase-functions-deploy.yml` / `deploy-worker.yml`, and runs `PARITY_LIVE=1 node scratch/verify_multi_host_parity.mjs`.

## CI Gate & Holdback Policy

See `agent/lib/policy.ts` (enforced deterministically in code, including inside `merge_pr`):
- **Holdbacks (labeled `pr-agent:hold`, never auto-merged unless `pr-agent:override-approve` is added)**: `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `apphosting.yaml`, `functions/`, `functions-ledger/`, `.github/workflows/`, `server/`, `cloudflare-worker/`, auth/billing/secret paths, and major dependency bumps.
- **CI Gate**: Requires `root-tests`, `root-lint-build`, `functions`, `ledger-emulator`, `agy-service`, `test` (plus `workflow-lint` and legacy `functions-ledger` when present) and CodeQL `actions` / `javascript-typescript` / `python`. Ignores `Analyze (swift):CANCELLED` and opt-in `preview` / `Deploy Preview` failures. Zero check runs (`missing_ci`) dispatches `ci.yml` instead of treating the PR as green.

## Setup & Deployment (Vercel)

```bash
cd agents/pr-merger
npm install
npm run typecheck
npm run build
```

Link and deploy to Vercel with `eve`:

```bash
npx eve link --non-interactive --project little-heroes-pr-merger
vercel env add GITHUB_TOKEN production
npx eve deploy --non-interactive --yes
```

Trigger a sweep manually on Vercel:

```bash
vercel schedules invoke eve.sweep-prs
```

Or run the local dev server/REPL:

```bash
npm exec -- eve dev
```

## Policy Verification

```bash
node --experimental-strip-types tests/policy.test.ts
```
