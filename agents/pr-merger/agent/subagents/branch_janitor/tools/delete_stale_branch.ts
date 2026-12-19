import { defineTool } from "eve/tools";
import { z } from "zod";
import { getRepoRef, githubPaginate, githubRequest, type GithubPrListItem } from "../../../lib/github.js";
import { PROTECTED_BRANCHES } from "../../../lib/policy.js";

interface GithubBranchDetail {
  name: string;
  commit: { sha: string };
}

export default defineTool({
  description:
    "Safely delete a stale remote branch after re-verifying in code that it is NOT protected (main, master, gh-pages, stitch/pr-assets), has NO open PR, and still matches expectedSha.",
  inputSchema: z.object({
    branchName: z.string().min(1),
    expectedSha: z.string().min(7),
    reason: z.string().min(1),
  }),
  async execute({ branchName, expectedSha, reason }) {
    if (PROTECTED_BRANCHES.has(branchName)) {
      return { deleted: false, branchName, reason: `Blocked: ${branchName} is a protected branch.` };
    }

    const { owner, repo } = getRepoRef();
    const openPrs = await githubPaginate<GithubPrListItem>(`/repos/${owner}/${repo}/pulls?state=open`, 5);
    if (openPrs.some((p) => p.head.ref === branchName)) {
      return { deleted: false, branchName, reason: `Blocked: ${branchName} has an open pull request.` };
    }

    const encoded = encodeURIComponent(branchName).replace(/%2F/g, "/");
    const branch = await githubRequest<GithubBranchDetail>(`/repos/${owner}/${repo}/branches/${encoded}`);
    if (branch.commit.sha !== expectedSha) {
      return {
        deleted: false,
        branchName,
        reason: `Blocked: branch SHA moved (expected ${expectedSha}, actual ${branch.commit.sha}).`,
      };
    }

    await githubRequest<void>(`/repos/${owner}/${repo}/git/refs/heads/${encoded}`, {
      method: "DELETE",
    });

    return {
      deleted: true,
      branchName,
      deletedSha: expectedSha,
      reason,
    };
  },
});
