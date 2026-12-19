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

    const { run, jobs } = await waitForWorkflowRun("pr-agent-verify-deploy.yml", dispatchedAt, {
      branch: "main",
      timeoutMs: mode === "full" ? 55 * 60 * 1000 : 35 * 60 * 1000,
      pollMs: 20_000,
    });

    return {
      mode,
      mergeSha,
      ok: run.conclusion === "success",
      conclusion: run.conclusion,
      workflowUrl: run.html_url,
      steps: jobs.flatMap((j) =>
        j.steps.map((s) => ({ name: s.name, status: s.status, conclusion: s.conclusion })),
      ),
    };
  },
});
