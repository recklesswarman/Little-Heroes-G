import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  dispatchWorkflow,
  fetchPrUpdateResult,
  getRepoRef,
  githubRequest,
  waitForWorkflowRun,
  type GithubPrDetail,
} from "../lib/github.js";

export default defineTool({
  description:
    "Dispatch `.github/workflows/pr-agent-update.yml` to rebase a PR onto main, merge main into it, apply a 1-retry unified diff patch, or trigger ci.yml on a PR with missing checks, then wait for the workflow run and return the updated PR state along with structured `updateStatus` (such as `updated`, `ci_dispatched`, `ci_already_exists`, `conflict`, `workflow_permission_denied`, or `push_failed`) and `updateMessage`. When `updateStatus` is `ci_already_exists`, a `ci.yml` run already exists for that commit SHA and `mode='ci_only'` must not be retried for the same SHA.",
  inputSchema: z.object({
    prNumber: z.number().int().positive(),
    mode: z.enum(["rebase", "merge", "patch", "ci_only"]),
    expectedHeadSha: z.string().min(7),
    patchUnifiedDiff: z
      .string()
      .optional()
      .describe("Unified diff patch to apply (mode=patch only). Will be base64-encoded before dispatch."),
    commitMessage: z
      .string()
      .optional()
      .describe("Commit message when mode=patch."),
    runCi: z
      .boolean()
      .default(true)
      .describe("Whether to dispatch ci.yml after updating the branch."),
  }),
  async execute({ prNumber, mode, expectedHeadSha, patchUnifiedDiff, commitMessage, runCi }) {
    const patchB64 =
      mode === "patch" && patchUnifiedDiff
        ? Buffer.from(patchUnifiedDiff, "utf8").toString("base64")
        : "";

    if (mode === "patch" && !patchB64) {
      throw new Error("mode='patch' requires a non-empty patchUnifiedDiff.");
    }
    if (patchB64.length > 60_000) {
      throw new Error(`Encoded patch is too large (${patchB64.length} chars; max 60000).`);
    }

    const dispatchedAt = await dispatchWorkflow("pr-agent-update.yml", {
      pr_number: String(prNumber),
      mode,
      expected_head_sha: expectedHeadSha,
      patch_b64: patchB64,
      commit_message: commitMessage ?? "chore(pr-agent): apply automated conflict/CI fix",
      run_ci: String(runCi),
    });

    const { run, jobs } = await waitForWorkflowRun("pr-agent-update.yml", dispatchedAt, {
      branch: "main",
      timeoutMs: 180_000,
      pollMs: 15_000,
    });

    const { owner, repo } = getRepoRef();
    const [updatedPr, updateResult] = await Promise.all([
      githubRequest<GithubPrDetail>(`/repos/${owner}/${repo}/pulls/${prNumber}`),
      fetchPrUpdateResult(run.id, prNumber),
    ]);

    return {
      workflowConclusion: run.conclusion,
      workflowUrl: run.html_url,
      previousHeadSha: expectedHeadSha,
      newHeadSha: updatedPr.head.sha,
      headChanged: updatedPr.head.sha !== expectedHeadSha,
      updateStatus: updateResult?.status ?? null,
      updateMessage: updateResult?.message ?? null,
      ciAlreadyExists: updateResult?.status === "ci_already_exists",
      mergeable: updatedPr.mergeable,
      mergeableState: updatedPr.mergeable_state,
      steps: jobs.flatMap((j) =>
        j.steps.map((s) => ({ name: s.name, status: s.status, conclusion: s.conclusion })),
      ),
    };
  },
});
