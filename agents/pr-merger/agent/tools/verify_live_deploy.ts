import { defineTool } from "eve/tools";
import { z } from "zod";
import { dispatchWorkflow, waitForWorkflowRun } from "../lib/github.js";

export default defineTool({
  description:
    "Dispatch `.github/workflows/pr-agent-verify-deploy.yml` after merging a batch (`mode='batch'` checks Firebase App Hosting rollout + smoke HTTP) or at the end of a backlog drain (`mode='full'` verifies all deploy workflows + PARITY_LIVE=1 multi-host parity).",
  inputSchema: z.object({
    mode: z.enum(["batch", "full"]),
    mergeSha: z.string().regex(/^[0-9a-fA-F]{7,40}$/),
    changedFiles: z
      .array(z.string())
      .default([])
      .describe("Changed file paths across the merged batch (used in full mode to include Functions/Worker deploys)."),
  }),
  async execute({ mode, mergeSha, changedFiles }) {
    const joinedFiles = Array.from(new Set(changedFiles)).join(" ").slice(0, 60_000);
    const dispatchedAt = await dispatchWorkflow("pr-agent-verify-deploy.yml", {
      mode,
      merge_sha: mergeSha,
      changed_files: joinedFiles,
    });

    // Cap per-call wait to 180s to stay safely within Vercel's 300s function ceiling.
    const { run, jobs } = await waitForWorkflowRun("pr-agent-verify-deploy.yml", dispatchedAt, {
      branch: "main",
      timeoutMs: 180_000,
      pollMs: 15_000,
    });

    const inProgress = run.status !== "completed";
    return {
      mode,
      mergeSha,
      inProgress,
      ok: inProgress || run.conclusion === "success",
      status: run.status,
      conclusion: run.conclusion,
      workflowUrl: run.html_url,
      steps: jobs.flatMap((j) =>
        j.steps.map((s) => ({ name: s.name, status: s.status, conclusion: s.conclusion })),
      ),
    };
  },
});
