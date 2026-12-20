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
  sortCandidatePrs,
  type CandidatePrSummary,
} from "../lib/policy.js";

export default defineTool({
  description:
    "List open non-draft pull requests in the repository, prioritized with stitch/* branches first (oldest-first), along with their CI status, mergeability, changed files, and holdback evaluation.",
  inputSchema: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(150)
      .default(100)
      .describe("Maximum number of prioritized PRs to inspect in detail."),
    onlyStitch: z
      .boolean()
      .default(false)
      .describe("If true, only return stitch/* pull requests."),
    skipNumbers: z
      .array(z.number().int())
      .default([])
      .describe("Optional PR numbers already processed or skipped in this run."),
  }),
  async execute({ limit, onlyStitch, skipNumbers }) {
    const { owner, repo } = getRepoRef();
    const skipSet = new Set(skipNumbers);
    const list = await githubPaginate<GithubPrListItem>(
      `/repos/${owner}/${repo}/pulls?state=open&base=main`,
      5,
    );

    const eligible = list
      .filter((pr) => !pr.draft && !skipSet.has(pr.number))
      .map((pr) => ({
        item: pr,
        isStitch: pr.head.ref.startsWith("stitch/"),
        number: pr.number,
      }))
      .filter((entry) => (!onlyStitch ? true : entry.isStitch));

    const prioritized = sortCandidatePrs(eligible);
    const selected = prioritized.slice(0, limit);

    const summaries: CandidatePrSummary[] = [];
    // Fetch details in small chunks to stay gentle on GitHub secondary rate limits.
    for (let i = 0; i < selected.length; i += 5) {
      const chunk = selected.slice(i, i + 5);
      const results = await Promise.all(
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
          const holdback = evaluateHoldback({
            title: detail.title,
            labels,
            changedFiles,
            packageJsonPatch: packageJsonPatch || undefined,
          });
          const ci = evaluateCheckRuns(checks);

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
            holdback,
            ci,
          } satisfies CandidatePrSummary;
        }),
      );
      summaries.push(...results);
    }

    const counts = {
      totalOpenNonDraft: eligible.length,
      inspected: summaries.length,
      greenReady: summaries.filter((p) => !p.holdback.hold && p.ci.classification === "green" && p.mergeable !== false).length,
      heldBack: summaries.filter((p) => p.holdback.hold).length,
      conflicting: summaries.filter((p) => p.mergeable === false || p.mergeableState === "dirty").length,
      failedCi: summaries.filter((p) => p.ci.classification === "failed").length,
      pendingCi: summaries.filter((p) => p.ci.classification === "pending").length,
      missingCi: summaries.filter((p) => p.ci.classification === "missing_ci").length,
    };

    return { counts, prs: summaries };
  },
});
