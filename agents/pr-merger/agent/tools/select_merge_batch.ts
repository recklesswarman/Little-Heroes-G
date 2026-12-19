import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  fetchCheckRunsForRef,
  fetchPrFiles,
  getRepoRef,
  githubPaginate,
  githubRequest,
  type GithubPrDetail,
  type GithubPrListItem,
} from "../lib/github.js";
import {
  evaluateCheckRuns,
  evaluateHoldback,
  selectNonOverlappingBatch,
  sortCandidatePrs,
  type CandidatePrSummary,
} from "../lib/policy.js";

export default defineTool({
  description:
    "Deterministically select a batch of up to 5 non-overlapping open PRs that are green, mergeable, and not held back for human review (prioritizing stitch/* oldest-first).",
  inputSchema: z.object({
    maxBatchSize: z.number().int().min(1).max(5).default(5),
    skipNumbers: z.array(z.number().int()).default([]),
  }),
  async execute({ maxBatchSize, skipNumbers }) {
    const { owner, repo } = getRepoRef();
    const skipSet = new Set(skipNumbers);
    const list = await githubPaginate<GithubPrListItem>(
      `/repos/${owner}/${repo}/pulls?state=open&base=main`,
      5,
    );

    const eligible = sortCandidatePrs(
      list
        .filter((pr) => !pr.draft && !skipSet.has(pr.number))
        .map((pr) => ({
          item: pr,
          isStitch: pr.head.ref.startsWith("stitch/"),
          number: pr.number,
        })),
    );

    const candidates: CandidatePrSummary[] = [];
    for (let i = 0; i < eligible.length; i += 5) {
      const chunk = eligible.slice(i, i + 5);
      const batchDetails = await Promise.all(
        chunk.map(async ({ item, isStitch }) => {
          const [detail, files, checks] = await Promise.all([
            githubRequest<GithubPrDetail>(`/repos/${owner}/${repo}/pulls/${item.number}`),
            fetchPrFiles(item.number),
            fetchCheckRunsForRef(item.head.sha),
          ]);
          const changedFiles = files.map((f) => f.filename);
          const packageJsonPatch = files
            .filter((f) => f.filename === "package.json" || f.filename.endsWith("/package.json"))
            .map((f) => f.patch ?? "")
            .join("\n");
          const labels = detail.labels.map((l) => l.name);
          return {
            number: detail.number,
            title: detail.title,
            headRefName: detail.head.ref,
            headSha: detail.head.sha,
            author: detail.user?.login ?? "unknown",
            isStitch,
            createdAt: detail.created_at,
            mergeable: detail.mergeable,
            mergeableState: detail.mergeable_state,
            labels,
            changedFiles,
            holdback: evaluateHoldback({
              title: detail.title,
              labels,
              changedFiles,
              packageJsonPatch: packageJsonPatch || undefined,
            }),
            ci: evaluateCheckRuns(checks),
          } satisfies CandidatePrSummary;
        }),
      );
      candidates.push(...batchDetails);
    }

    const { batch, deferredForOverlap } = selectNonOverlappingBatch(candidates, maxBatchSize);
    return {
      batchSize: batch.length,
      batch: batch.map((pr) => ({
        number: pr.number,
        title: pr.title,
        headRefName: pr.headRefName,
        headSha: pr.headSha,
        changedFiles: pr.changedFiles,
        ignoredNonBlocking: pr.ci.ignoredNonBlocking,
      })),
      deferredForOverlap,
      heldBack: candidates
        .filter((p) => p.holdback.hold)
        .map((p) => ({ number: p.number, title: p.title, reasons: p.holdback.reasons })),
      needsCiDispatch: candidates
        .filter((p) => !p.holdback.hold && p.ci.classification === "missing_ci")
        .map((p) => ({ number: p.number, headSha: p.headSha, missingRequired: p.ci.missingRequired })),
      failedCi: candidates
        .filter((p) => !p.holdback.hold && p.ci.classification === "failed")
        .map((p) => ({ number: p.number, headSha: p.headSha, failedChecks: p.ci.failedChecks })),
      conflicting: candidates
        .filter((p) => !p.holdback.hold && (p.mergeable === false || p.mergeableState === "dirty"))
        .map((p) => ({ number: p.number, headSha: p.headSha })),
    };
  },
});
