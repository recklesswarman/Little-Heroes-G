import { defineSchedule } from "eve/schedules";

// Runs offset 15 minutes from sweep-prs during the initial backlog drain.
// `check_sweep_gate` automatically throttles sweeps to once every 12 hours once
// zero un-held open PRs remain. After the backlog is permanently cleared, you can
// also switch `cron` below to "30 */12 * * *".
export default defineSchedule({
  cron: "15,45 * * * *",
  timezone: "UTC",
  content:
    "First call check_sweep_gate. If shouldRun is false, reply briefly with its reason and stop immediately. Otherwise delegate to the branch_janitor subagent to audit all remote branches not owned by open PRs on recklesswarman/Little-Heroes-G (skip protected branches main, master, gh-pages, and stitch/pr-assets). Clean up merged leftover branches, compare closed-unmerged PR branches against main, and open review PRs (labeled pr-agent:from-orphan) for valid orphan branches so the PR-merger sweep processes them. Then append the branch hygiene summary to the rolling GitHub status Issue with update_status_issue.",
});
