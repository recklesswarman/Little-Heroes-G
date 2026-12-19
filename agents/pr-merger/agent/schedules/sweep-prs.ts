import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "*/30 * * * *",
  timezone: "UTC",
  content:
    "Run a scheduled PR sweep for recklesswarman/Little-Heroes-G: inspect open non-draft PRs (stitch/* first, oldest-first), hold high-risk PRs for human review, attempt 1-retry branch update/fix where safe, merge approved green PRs in non-overlapping batches of up to 5, verify Firebase App Hosting after each batch, run full multi-host verification if the backlog drain finishes or new merges completed, and update the rolling GitHub status Issue.",
});
