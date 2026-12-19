import { defineSchedule } from "eve/schedules";

// Runs every 30 minutes while draining the initial backlog.
// `check_sweep_gate` automatically throttles full sweeps to once every 12 hours once
// zero un-held open PRs remain. After the backlog is permanently cleared, you can
// also switch `cron` below to "0 */12 * * *" to eliminate skipped ticks altogether.
export default defineSchedule({
  cron: "*/30 * * * *",
  timezone: "UTC",
  content:
    "First call check_sweep_gate. If shouldRun is false, reply briefly with its reason and stop immediately. Otherwise run a scheduled PR sweep for recklesswarman/Little-Heroes-G: inspect open non-draft PRs (stitch/* first, oldest-first), hold high-risk PRs for human review, attempt 1-retry branch update/fix where safe, merge approved green PRs in non-overlapping batches of up to 5, verify Firebase App Hosting after each batch, run full multi-host verification if the backlog drain finishes or new merges completed, delegate to branch_janitor, and update the rolling GitHub status Issue.",
});
