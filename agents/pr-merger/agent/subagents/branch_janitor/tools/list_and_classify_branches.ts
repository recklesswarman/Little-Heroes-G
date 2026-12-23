import { defineTool } from "eve/tools";
import { z } from "zod";
import { getRepoRef, githubPaginate, type GithubPrListItem } from "../../../lib/github.js";
import { classifyBranch, type BranchClassification } from "../../../lib/policy.js";

interface GithubBranch {
  name: string;
  commit: { sha: string };
}

interface GithubClosedPrItem {
  number: number;
  merged_at: string | null;
  head: { ref: string; sha: string };
}

export default defineTool({
  description:
    "List all remote branches in the repository and deterministically classify each one as protected, open_pr, merged_leftover, closed_unmerged_pr, or orphan_no_pr.",
  inputSchema: z.object({
    includeOpenPrBranches: z
      .boolean()
      .default(false)
      .describe("If true, include full entries for open_pr branches (otherwise only their count is returned to keep output compact)."),
  }),
  async execute({ includeOpenPrBranches }) {
    const { owner, repo } = getRepoRef();

    const [branches, openPrs, closedPrs] = await Promise.all([
      githubPaginate<GithubBranch>(`/repos/${owner}/${repo}/branches`, 5),
      githubPaginate<GithubPrListItem>(`/repos/${owner}/${repo}/pulls?state=open`, 5),
      githubPaginate<GithubClosedPrItem>(`/repos/${owner}/${repo}/pulls?state=closed&sort=updated&direction=desc`, 5),
    ]);

    const openPrBranches = new Set(openPrs.map((p) => p.head.ref));
    const openPrBySha = new Map<string, number>();
    for (const pr of openPrs) {
      if (pr.head.sha && !openPrBySha.has(pr.head.sha)) {
        openPrBySha.set(pr.head.sha, pr.number);
      }
    }

    const mergedPrByBranch = new Map<string, number>();
    const mergedPrBySha = new Map<string, number>();
    const closedUnmergedPrByBranch = new Map<string, number>();

    for (const pr of closedPrs) {
      if (pr.merged_at) {
        if (!mergedPrByBranch.has(pr.head.ref)) mergedPrByBranch.set(pr.head.ref, pr.number);
        if (pr.head.sha && !mergedPrBySha.has(pr.head.sha)) {
          mergedPrBySha.set(pr.head.sha, pr.number);
        }
      } else {
        if (!closedUnmergedPrByBranch.has(pr.head.ref)) {
          closedUnmergedPrByBranch.set(pr.head.ref, pr.number);
        }
      }
    }

    const classifications: BranchClassification[] = branches.map((b) =>
      classifyBranch({
        name: b.name,
        sha: b.commit.sha,
        openPrBranches,
        mergedPrByBranch,
        closedUnmergedPrByBranch,
        openPrBySha,
        mergedPrBySha,
      }),
    );

    const counts = {
      totalBranches: classifications.length,
      protected: classifications.filter((c) => c.category === "protected").length,
      open_pr: classifications.filter((c) => c.category === "open_pr").length,
      merged_leftover: classifications.filter((c) => c.category === "merged_leftover").length,
      closed_unmerged_pr: classifications.filter((c) => c.category === "closed_unmerged_pr").length,
      orphan_no_pr: classifications.filter((c) => c.category === "orphan_no_pr").length,
    };

    const filtered = includeOpenPrBranches
      ? classifications
      : classifications.filter((c) => c.category !== "open_pr");

    return {
      counts,
      actionableBranches: filtered,
    };
  },
});
