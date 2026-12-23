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

export interface UpdatePrBranchInput {
  prNumber: number;
  mode: "rebase" | "merge" | "patch" | "ci_only";
  expectedHeadSha: string;
  patchUnifiedDiff?: string;
  commitMessage?: string;
  runCi?: boolean;
}

export interface UpdatePrBranchResult {
  workflowConclusion: string | null;
  workflowUrl: string | null;
  previousHeadSha: string;
  newHeadSha: string;
  headChanged: boolean;
  updateStatus: PrUpdateResultStatus | null;
  updateMessage: string | null;
  ciAlreadyExists: boolean;
  mergeable: boolean | null;
  mergeableState: string;
  steps: Array<{ name: string; status: string; conclusion: string | null }>;
}

function buildSkippedResult(
  livePr: GithubPrDetail,
  expectedHeadSha: string,
  updateStatus: PrUpdateResultStatus,
  updateMessage: string,
): UpdatePrBranchResult {
  return {
    workflowConclusion: "skipped",
    workflowUrl: null,
    previousHeadSha: expectedHeadSha,
    newHeadSha: livePr.head.sha,
    headChanged: livePr.head.sha !== expectedHeadSha,
    updateStatus,
    updateMessage,
    ciAlreadyExists: false,
    mergeable: livePr.mergeable,
    mergeableState: livePr.mergeable_state,
    steps: [],
  };
}

export async function executeUpdatePrBranch({
  prNumber,
  mode,
  expectedHeadSha,
  patchUnifiedDiff,
  commitMessage,
  runCi = true,
}: UpdatePrBranchInput): Promise<UpdatePrBranchResult> {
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

  if (livePr.state !== "open") {
    return buildSkippedResult(
      livePr,
      expectedHeadSha,
      "pr_not_open",
      `PR #${prNumber} is ${livePr.state}, not open.`,
    );
  }
  if (livePr.draft) {
    return buildSkippedResult(
      livePr,
      expectedHeadSha,
      "pr_is_draft",
      `PR #${prNumber} is a draft.`,
    );
  }
  if (livePr.head.repo?.full_name !== fullName) {
    return buildSkippedResult(
      livePr,
      expectedHeadSha,
      "fork_pr",
      `Refusing to modify fork PR #${prNumber} (${livePr.head.repo?.full_name ?? "unknown"} != ${fullName}).`,
    );
  }
  if (livePr.base.ref !== "main") {
    return buildSkippedResult(
      livePr,
      expectedHeadSha,
      "wrong_base",
      `PR #${prNumber} targets ${livePr.base.ref} instead of main.`,
    );
  }
  if (livePr.head.sha !== expectedHeadSha) {
    return buildSkippedResult(
      livePr,
      expectedHeadSha,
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
}

export default defineTool({
  description:
    "Verify live PR state (open, non-draft, same-repo, targeting main, matching expectedHeadSha) and, if valid, dispatch `.github/workflows/pr-agent-update.yml` to rebase a PR onto main, merge main into it, apply a 1-retry unified diff patch, or trigger ci.yml on a PR with missing checks, then wait for the workflow run and return the updated PR state along with structured `updateStatus` (such as `updated`, `ci_dispatched`, `ci_already_exists`, `conflict`, `pr_not_open`, `pr_is_draft`, `fork_pr`, `wrong_base`, `sha_mismatch`, `workflow_permission_denied`, or `push_failed`) and `updateMessage`. Skips workflow dispatch with `workflowConclusion: 'skipped'` when pre-dispatch checks detect a stale or ineligible PR. When `updateStatus` is `ci_already_exists`, a `ci.yml` run already exists for that commit SHA and `mode='ci_only'` must not be retried for the same SHA.",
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
  execute: executeUpdatePrBranch,
});
