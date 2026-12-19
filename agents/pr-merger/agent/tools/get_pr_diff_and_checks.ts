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

const MAX_DIFF_CHARS = 35_000;

export default defineTool({
  description:
    "Fetch detailed PR metadata, changed files, bounded unified diff, holdback analysis, and CI check-run evaluation for AI code review before merging or attempting a 1-retry fix.",
  inputSchema: z.object({
    prNumber: z.number().int().positive(),
    includeDiff: z.boolean().default(true),
  }),
  async execute({ prNumber, includeDiff }) {
    const { owner, repo } = getRepoRef();
    const detail = await githubRequest<GithubPrDetail>(`/repos/${owner}/${repo}/pulls/${prNumber}`);
    const [files, checks, diffText] = await Promise.all([
      fetchPrFiles(prNumber),
      fetchCheckRunsForRef(detail.head.sha),
      includeDiff
        ? githubRequest<string>(`/repos/${owner}/${repo}/pulls/${prNumber}`, {
            accept: "application/vnd.github.v3.diff",
          })
        : Promise.resolve(""),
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

    const diffTruncated = diffText.length > MAX_DIFF_CHARS;
    const boundedDiff = diffTruncated
      ? `${diffText.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncated at ${MAX_DIFF_CHARS} chars]`
      : diffText;

    return {
      number: detail.number,
      title: detail.title,
      body: (detail.body ?? "").slice(0, 3_000),
      author: detail.user?.login ?? "unknown",
      headRefName: detail.head.ref,
      headSha: detail.head.sha,
      baseRefName: detail.base.ref,
      mergeable: detail.mergeable,
      mergeableState: detail.mergeable_state,
      labels,
      changedFiles: files.map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
      })),
      holdback,
      ci,
      failedCheckDetails: checks
        .filter((c) => c.conclusion === "failure" || c.conclusion === "timed_out")
        .map((c) => ({ name: c.name, conclusion: c.conclusion, url: c.detailsUrl })),
      diffTruncated,
      diff: boundedDiff,
    };
  },
});
