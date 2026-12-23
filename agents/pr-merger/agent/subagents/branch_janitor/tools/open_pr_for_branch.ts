import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  dispatchWorkflow,
  ensureLabelExists,
  getRepoRef,
  githubPaginate,
  githubRequest,
  type GithubPrListItem,
} from "../../../lib/github.js";
import { resolveNetDiffAgainstMain } from "../../../lib/net_diff.js";
import { AGENT_LABELS, evaluateHoldback, PROTECTED_BRANCHES } from "../../../lib/policy.js";

interface GithubBranchDetail {
  name: string;
  commit: { sha: string };
}

interface GithubClosedPrItem {
  number: number;
  merged_at: string | null;
  head: { ref: string; sha: string };
}

interface GithubCompareFiles {
  ahead_by: number;
  files?: Array<{
    filename: string;
    status: string;
    sha?: string;
    previous_filename?: string;
    patch?: string;
  }>;
}

interface CreatedPr {
  number: number;
  html_url: string;
  head: { sha: string };
}

export default defineTool({
  description:
    "Open a pull request targeting main for a valid orphan branch so the PR-merger agent can review, run CI, enforce holdbacks, and merge it automatically. Never opens PRs for protected branches, branches that already have an open or merged PR (by name or SHA), or branches with zero net diff against main.",
  inputSchema: z.object({
    branchName: z.string().min(1),
    title: z.string().min(1).max(200),
    body: z.string().min(1),
  }),
  async execute({ branchName, title, body }) {
    if (PROTECTED_BRANCHES.has(branchName)) {
      return { opened: false, reason: `Blocked: ${branchName} is a protected branch.` };
    }

    const { owner, repo } = getRepoRef();
    const encoded = encodeURIComponent(branchName).replace(/%2F/g, "/");
    const [branch, openPrs, closedPrs] = await Promise.all([
      githubRequest<GithubBranchDetail>(`/repos/${owner}/${repo}/branches/${encoded}`),
      githubPaginate<GithubPrListItem>(`/repos/${owner}/${repo}/pulls?state=open`, 5),
      githubPaginate<GithubClosedPrItem>(`/repos/${owner}/${repo}/pulls?state=closed&sort=updated&direction=desc`, 5),
    ]);

    const existing = openPrs.find((p) => p.head.ref === branchName);
    if (existing) {
      return { opened: false, reason: `Branch ${branchName} already has open PR #${existing.number}.`, prNumber: existing.number };
    }

    const branchSha = branch.commit.sha;
    const existingOpenBySha = openPrs.find((p) => p.head.sha === branchSha);
    if (existingOpenBySha) {
      return {
        opened: false,
        reason: `Branch ${branchName} tip SHA (${branchSha.slice(0, 8)}) already has open PR #${existingOpenBySha.number}.`,
        prNumber: existingOpenBySha.number,
      };
    }

    const mergedBySha = closedPrs.find((p) => Boolean(p.merged_at) && p.head.sha === branchSha);
    if (mergedBySha) {
      return {
        opened: false,
        reason: `Branch ${branchName} tip SHA (${branchSha.slice(0, 8)}) was already merged in PR #${mergedBySha.number}.`,
        prNumber: mergedBySha.number,
      };
    }

    const cmp = await githubRequest<GithubCompareFiles>(`/repos/${owner}/${repo}/compare/main...${encoded}`);
    if (cmp.ahead_by === 0) {
      return { opened: false, reason: `Branch ${branchName} has 0 commits ahead of main.` };
    }

    const files = cmp.files ?? [];
    const netDiff = await resolveNetDiffAgainstMain({
      owner,
      repo,
      aheadBy: cmp.ahead_by,
      files,
    });
    if (netDiff.supersededOrEmpty) {
      return {
        opened: false,
        reason: `Branch ${branchName} has 0 net changed files relative to main (all changes are already landed on main).`,
      };
    }

    const changedFiles = netDiff.netFiles.map((f) => f.filename);
    const packageJsonPatch = netDiff.netFiles
      .filter((f) => f.filename === "package.json" || f.filename.endsWith("/package.json"))
      .map((f) => f.patch ?? "")
      .join("\n");

    const holdback = evaluateHoldback({
      title,
      labels: [],
      changedFiles,
      packageJsonPatch: packageJsonPatch || undefined,
    });

    const pr = await githubRequest<CreatedPr>(`/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: {
        title,
        head: branchName,
        base: "main",
        body,
      },
    });

    const labels: string[] = [AGENT_LABELS.fromOrphan];
    await ensureLabelExists(
      AGENT_LABELS.fromOrphan,
      "0E8A16",
      "Opened from an orphan branch by the branch_janitor subagent",
    );
    if (holdback.hold) {
      labels.push(AGENT_LABELS.hold);
      await ensureLabelExists(
        AGENT_LABELS.hold,
        "D93F0B",
        "Held for human review by PR Agent",
      );
    }

    await githubRequest(`/repos/${owner}/${repo}/issues/${pr.number}/labels`, {
      method: "POST",
      body: { labels },
    });

    // Dispatch CI on the new PR branch so pr-merger can evaluate it on the next cycle.
    await dispatchWorkflow(
      "pr-agent-update.yml",
      {
        pr_number: String(pr.number),
        mode: "ci_only",
        expected_head_sha: pr.head.sha,
        run_ci: "true",
      },
      "main",
    ).catch(() => {
      // Non-fatal: pr-merger will also detect missing_ci and dispatch CI itself.
    });

    return {
      opened: true,
      prNumber: pr.number,
      prUrl: pr.html_url,
      labels,
      holdback,
    };
  },
});
