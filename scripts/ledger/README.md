# Authoritative Ledger Backfill & Cutover Runbook

This directory contains the Phase 4 migration scripts for switching a household from `ledgerMode: 'legacy'` to `ledgerMode: 'authoritative'`.

## Prerequisites

1. Deploy `functions-ledger`, `firestore.rules`, and `firestore.indexes.json` to production (`firebase-functions-deploy.yml` runs automatically on merge to `main`).
2. Confirm all 4 composite indexes are **Enabled** in Firebase Console → Firestore → Indexes:
   - `approval_requests`: `(status ASC, createdAt DESC)`
   - `holds`: `(heroId ASC, status ASC)`
   - `ledger_transactions`: `(heroId ASC, createdAt DESC)`
   - `ledger_transactions`: `(heroId ASC, walletVersionAfter ASC)`
3. Authenticate with Google Application Default Credentials (`gcloud auth application-default login` or `GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json`).

## Practice Run on a Copy (do this first)

Copy the household to a new test code and run Steps 0 to 3 on the copy. The real
household is only read; it stays in legacy mode.

```bash
node scripts/ledger/copy_household.mjs --from <HOUSEHOLD_CODE> --to <TEST_CODE>           # dry run: counts only
node scripts/ledger/copy_household.mjs --from <HOUSEHOLD_CODE> --to <TEST_CODE> --apply
```

The copy gets the household document (in legacy mode, with its own code), the chore,
habit, log, story and Studio lists, the joined devices and the parent PIN. It gets no
wallets or other ledger data, kid profiles or private backups. The script refuses a
test code that already exists.

Open the copy on a device that is not used for the real household (a spare tablet,
or a private browser window), so the test never saves into the real one. When done,
close that window or clear the app's data on that device.

## Step 0: Seed Reward Rules, Catalog & Time Zone

The ledger only pays and charges what it finds in `reward_rules` and `catalog`.
Seed them from the household's own habit/chore settings and the app's data files
(today's amounts and prices). Safe to rerun; anything a parent turned off stays off.

```bash
node scripts/ledger/seed_ledger.mjs --code <HOUSEHOLD_CODE>          # dry run: counts only
node scripts/ledger/seed_ledger.mjs --code <HOUSEHOLD_CODE> --apply
```

Habits and chores get one rule each (`habit:<id>`, `task:<id>`); bosses, games,
routines, waypoints, shrines, chests and expedition biomes get a rule per item
(`<activityType>:<itemId>`), and every activity type has a fallback rule.
Each item pays the fixed amount in its rule. The app sends what it would have paid
(streak, score and gear bonuses included), and the server pays the extra as a
bonus percentage on top, capped by the rule's `maxBuffPercent` (50% unless set).

Quick games, big arcade games, map quizzes and Dino exercises are the exception: their
amounts and daily limits are in `shared/ledger/playRewards.js`, so they need no seeding.
Quick games and arcade games share one pot of 50 coins per kid per day (`game_coins` in the
wallet's `activityCounts`).
A rule a parent sets for one of them wins, and one that is turned off stays off.

## Step 1: Dry Run & Joined-Device Check

```bash
node scripts/ledger/backfill.mjs --code <HOUSEHOLD_CODE> --dry-run
```

Inspect `joinedMembers` in the JSON output. Wait until every family tablet/phone has opened the updated app at least once (so `joinHouseholdOnStart` has registered its member doc).

### Step 1b: Archive an Earlier Attempt (only if the dry run finds one)

If `previousAttempt.found` is `true`, the household still has wallets, profiles,
transactions or a `preCutoverSnapshot` from an earlier cutover. `--freeze` refuses
until they are moved aside, because the cutover would otherwise keep the old wallets:

```bash
node scripts/ledger/backfill.mjs --code <HOUSEHOLD_CODE> --archive-previous
```

It only runs on a legacy household. Every document is copied to
`ledger_archive/<stamp>/<collection>/<id>` (the old snapshot to
`private/archivedPreCutover_<stamp>`) before the originals are deleted. Catalog,
reward rules and settings stay.

## Step 2: Freeze Legacy Writes & Capture Snapshot

```bash
node scripts/ledger/backfill.mjs --code <HOUSEHOLD_CODE> --freeze
```

This copies the current household doc to `households/<CODE>/private/preCutoverSnapshot` and sets `ledgerMode: 'migrating'` so no legacy device can overwrite balances during backfill.

## Step 3: Execute Idempotent Cutover

```bash
node scripts/ledger/backfill.mjs --code <HOUSEHOLD_CODE> --cutover
```

This creates:
- `wallets/{heroId}` + `ledger_transactions/backfill_v1_{heroId}`
- `heroes/{heroId}` (non-currency profiles + per-kid HQ filtered by `furnitureOwners`)
- `inventory/{heroId}__{itemId}`
- `approval_requests/{id}` (preserving `metadata.legacyAward` and `holds/{id}`)
- `daily_claims/{heroId}__{task}__{day}` for habits and chores already paid today (from the `task_logs` subcollection and the household doc), so they don't pay again on cutover day; a rejected one (Needs Redo) can still be redone
- `private/parentAuth` (scrypt hash of today's PIN, replacing any older hash) and deletes plain-text `pin` from `parentSettings` & `stateSnapshot.parentSettings`
- `public/walletSummary` (for Pi fridge display / weekly reports)
- Flips `ledgerMode: 'authoritative'`

## Rollback (Zero Data Loss)

If anything needs to revert to `legacy` mode after cutover:

```bash
node scripts/ledger/rollback.mjs --code <HOUSEHOLD_CODE>
```

Projects all post-cutover wallet balances, purchases, avatar changes, and pending approvals back onto `households/<CODE>` and sets `ledgerMode: 'legacy'`.

## Restore From the Pre-Cutover Snapshot

Use this instead of `rollback.mjs` when the ledger wallets themselves are wrong
(for example a backfill that lost levels or pets). It puts the ledger-owned keys
back exactly as `--freeze` captured them in `private/preCutoverSnapshot`,
restores the parent PIN for the legacy lock, stamps the restored fields so
stale tablets lose the merge, and sets `ledgerMode: 'legacy'`.

```bash
# Dry run: per-hero snapshot values vs current wallets, post-cutover ledger activity. No writes.
node scripts/ledger/restore_from_snapshot.mjs --code <HOUSEHOLD_CODE> --report restore-report.json
# Apply (backs up the current doc to private/preRestoreBackup_<time> first)
node scripts/ledger/restore_from_snapshot.mjs --code <HOUSEHOLD_CODE> --apply
```

Non-ledger keys (tasks, settings, meals...) keep their current values, and the
ledger subcollections are left in place for audit. Do not run
`cleanup_snapshot.mjs` or `strip_legacy_fields.mjs` before this.

## Post-Cutover Cleanup

Once production has run smoothly on `authoritative` mode:

```bash
node scripts/ledger/cleanup_snapshot.mjs --code <HOUSEHOLD_CODE>
```

## Phase 5: Move Chores, Habits, Task Logs & Stories Into Subcollections

`split_domains.mjs` moves `taskForest`, `habitIslands`, `taskCompletionLogs` and
`bedtimeStoryLibrary` out of the household document into `tasks`, `habits`, `task_logs`
and `bedtime_stories` (one document per item), then sets `domainSyncMode: 'subcollections'`.
The app then syncs each list per item (`src/services/domainSyncService.js`), and each
device's next save removes the old copies from the household document. It doesn't touch
balances, approvals, `ledgerMode` or the PIN, and it works in legacy mode. Studio items are
not moved yet.

Before applying, put the Pi on a service account (`GOOGLE_APPLICATION_CREDENTIALS` in
`~/apps/little-heroes.env`, see `scripts/pi/little-heroes.env.example`). The public REST
read can't see subcollections, so the fridge and weekly report would show no chores.

```bash
node scripts/ledger/split_domains.mjs --code <HOUSEHOLD_CODE>            # dry run: counts only
node scripts/ledger/split_domains.mjs --code <HOUSEHOLD_CODE> --apply    # back up, copy, switch
node scripts/ledger/split_domains.mjs --code <HOUSEHOLD_CODE> --rollback # copy back, switch off
```

`--apply` saves the lists first to `private/preSplitDomains`. `--rollback` saves the
subcollections to `private/preRollbackDomains`, writes them back into the household doc,
clears `domainSyncMode` and deletes the subcollection documents.

Don't use `strip_legacy_fields.mjs` for this on a real household: it also strips the ledger
fields and the PIN.

## Monitoring & Alerting

`ledgerReconcileNightly` and `ledgerMirrorWalletSummary` emit structured JSON logs via `firebase-functions/logger` (with no child names, email addresses, or PIN hashes) and support two independent alert channels:

### 1. Optional ntfy Webhook (Primary)

Configure the following environment variables on `ledgerReconcileNightly` (matching `server/ntfyService.js`):

- `NTFY_URL`: Base URL of the ntfy server (e.g. `https://ntfy.example.com`). If unset, ntfy delivery is skipped cleanly.
- `NTFY_OPS_TOPIC`: Operator topic to publish to (default `little-heroes-ops`; never defaults to the parent-facing `little-heroes` topic).
- `NTFY_OPS_TOKEN`: Optional bearer token for the ops topic (falls back to `NTFY_TOKEN` if unset).
- `NTFY_ENABLED`: Set to `false` to disable ntfy alerts.

Whenever `driftsFound > 0` or `errorsFound > 0`, `ledgerReconcileNightly` sends a POST alert with a 5-second timeout and includes `consecutiveDriftDays` when drift persists across nights. If ntfy is unreachable or times out, it logs a structured `ledger_alert_delivery_error` without aborting the job.

### 2. Cloud Monitoring Log-Based Alert Policy (Backup)

This alert policy is provisioned declaratively via Terraform in `infra/monitoring/log_alerts.tf` (`google_monitoring_alert_policy.ledger_drift_and_mirror_errors`). The standalone policy JSON is also kept in `scripts/ledger/monitoring/ledger-alert-policy.json` for reference. It matches:

```
jsonPayload.event="reconcile_drift" OR jsonPayload.event="ledger_reconcile_error" OR jsonPayload.event="ledger_mirror_error"
```

Deploy it to the Firebase/GCP project (attach your notification channel IDs via `--notification-channels`):

```bash
gcloud monitoring policies create \
  --project=little-heroes-quest-8842 \
  --policy-from-file=scripts/ledger/monitoring/ledger-alert-policy.json \
  --notification-channels="<CHANNEL_RESOURCE_NAME>"
```

Verify the alert policy with a test structured log entry:

```bash
gcloud logging write ledger-reconcile-test \
  '{"event":"ledger_reconcile_error","householdCode":"hh_test000000","heroId":"hero_test","errorsFound":1}' \
  --payload-type=json \
  --severity=ERROR \
  --project=little-heroes-quest-8842
```

