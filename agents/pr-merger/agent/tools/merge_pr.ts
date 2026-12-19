import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  fetchCheckRunsForRef,
  fetchPrFiles,
  getRepoRef,
  githubRequest,
  type GithubPrDetail,
} from "../lib/github.js";
import { evaluateCheckRuns, evaluateHoldback } from "../lib/policy.js";

export default defineTool({
  description:
    "Squash-merge an approved, green, non-held-back pull request into main using an exact head SHA guard, then delete its remote branch. Re-verifies holdback rules and CI checks in code before merging.",
  inputSchema: z.object({
    prNumber: z.number().int().positive(),
    expectedHeadSha: z.string().min(7),
    commitTitle: z.string().optional(),
  }),
  async execute({ prNumber, expectedHeadSha, commitTitle }) {
    const { owner, repo, fullName } = getRepoRef();
    const detail = await githubRequest<GithubPrDetail>(`/repos/${owner}/${repo}/pulls/${prNumber}`);

    if (detail.state !== "open") {
      return { merged: false, reason: `PR #${prNumber} is ${detail.state}, not open.` };
    }
    if (detail.draft) {
      return { merged: false, reason: `PR #${prNumber} is a draft.` };
    }
    if (detail.head.sha !== expectedHeadSha) {
      return {
        merged: false,
        reason: `HEAD SHA changed on PR #${prNumber} (expected ${expectedHeadSha}, actual ${detail.head.sha}).`,
      };
    }

    const [files, checks] = await Promise.all([
      fetchPrFiles(prNumber),
      fetchCheckRunsForRef(detail.head.sha),
    ]);
    const changedFiles = files.map((f) => f.filename);
    const packageJsonPatch = files
      .filter((f) => f.filename === "package.json" || f.filename.endsWith("/package.json"))
      .map((f) => f.patch ?? "")
      .join("\n");
    const labels = detail.labels.map((l) => l.name);

    const holdback = evaluateHoldback({
      title: detail.title,
      labels,
      changedFiles,
      packageJsonPatch: packageJsonPatch || undefined,
    });
    if (holdback.hold) {
      return {
        merged: false,
        reason: `Blocked by holdback policy: ${holdback.reasons.join("; ")}`,
        holdback,
      };
    }

    const ci = evaluateCheckRuns(checks);
    if (ci.classification !== "green") {
      return {
        merged: false,
        reason: `Blocked by CI gate (${ci.classification}): failed=[${ci.failedChecks.join(", ")}] pending=[${ci.pendingChecks.join(", ")}] missing=[${ci.missingRequired.join(", ")}]`,
        ci,
      };
    }

    const mergeRes = await githubRequest<{ sha: string; merged: boolean; message: string }>(
      `/repos/${owner}/${repo}/pulls/${prNumber}/merge`,
      {
        method: "PUT",
        body: {
          merge_method: "squash",
          sha: expectedHeadSha,
          commit_title: commitTitle ?? `${detail.title} (#${prNumber})`,
        },
      },
    );

    let branchDeleted = false;
    // Only delete same-repo branches (never forks).
    if (mergeRes.merged && detail.head.repo?.full_name === fullName) {
      try {
        await githubRequest<void>(
          `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(detail.head.ref).replace(/%2F/g, "/")}`,
          { method: "DELETE" },
        );
        branchDeleted = true;
      } catch {
        branchDeleted = false;
      }
    }

    return {
      merged: mergeRes.merged,
      mergeSha: mergeRes.sha,
      message: mergeRes.message,
      headRefName: detail.head.ref,
      branchDeleted,
      changedFiles,
    };
  },
});
