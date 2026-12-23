import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  dispatchWorkflow,
  fetchPrUpdateResult,
  getRepoRef,
  githubRequest,
  waitForWorkflowRun,
  type GithubPrDetail,
  type PrUpdateResultStatus,
} from "../lib/github.js";

export default defineTool({
  description:
    "Verify live PR state (open, non-draft, same-repo, base=main, matching expectedHeadSha) and, if valid, dispatch `.github/workflows/pr-agent-update.yml` to rebase a PR onto main, merge main into it, apply a 1-retry unified diff patch, or trigger ci.yml on a PR with missing checks, then wait for the workflow run and return the updated PR state along with structured `updateStatus` (such as `updated`, `ci_dispatched`, `ci_already_exists`, `conflict`, `workflow_permission_denied`, `push_failed`, or pre-dispatch/workflow skip codes `pr_not_open`, `pr_is_draft`, `fork_pr`, `wrong_base`, `sha_mismatch`) and `updateMessage`. When a pre-dispatch check fails, no workflow is dispatched (`workflowConclusion: 'skipped'`, `workflowUrl: null`). When `updateStatus` is `ci_already_exists`, a `ci.yml` run already exists for that commit SHA and `mode='ci_only'` must not be retried for the same SHA.",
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

    const { owner, repo, fullName } = getRepoRef();
    const livePr = await githubRequest<GithubPrDetail>(`/repos/${owner}/${repo}/pulls/${prNumber}`);

    const buildSkipResult = (updateStatus: PrUpdateResultStatus, updateMessage: string) => ({
      workflowConclusion: "skipped" as const,
      workflowUrl: null,
      previousHeadSha: expectedHeadSha,
      newHeadSha: livePr.head.sha,
      headChanged: livePr.head.sha !== expectedHeadSha,
      updateStatus,
      updateMessage,
      ciAlreadyExists: false,
      mergeable: livePr.mergeable,
      mergeableState: livePr.mergeable_state,
      steps: [] as Array<{ name: string; status: string; conclusion: string | null }>,
    });

    if (livePr.state !== "open") {
      return buildSkipResult("pr_not_open", `PR #${prNumber} is ${livePr.state}, not open.`);
    }
    if (livePr.draft) {
      return buildSkipResult("pr_is_draft", `PR #${prNumber} is a draft.`);
    }
    if (livePr.head.repo?.full_name !== fullName) {
      return buildSkipResult(
        "fork_pr",
        `Refusing to modify fork PR #${prNumber} (${livePr.head.repo?.full_name ?? "unknown"} != ${fullName}).`,
      );
    }
    if (livePr.base.ref !== "main") {
      return buildSkipResult(
        "wrong_base",
        `PR #${prNumber} targets ${livePr.base.ref} instead of main.`,
      );
    }
    if (livePr.head.sha !== expectedHeadSha) {
      return buildSkipResult(
        "sha_mismatch",
        `HEAD SHA changed on PR #${prNumber} (expected ${expectedHeadSha}, actual ${livePr.head.sha}).`,
      );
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
