import { defineTool } from "eve/tools";
import { z } from "zod";
import { getRepoRef, githubRequest } from "../../../lib/github.js";
import { evaluateHoldback } from "../../../lib/policy.js";

interface GithubCompareResponse {
  status: string;
  ahead_by: number;
  behind_by: number;
  total_commits: number;
  commits: Array<{ sha: string; commit: { message: string; author?: { date?: string } } }>;
  files?: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    patch?: string;
  }>;
}

export default defineTool({
  description:
    "Compare a remote branch against main to see whether it is already superseded, how far ahead/behind it is, which files it touches, and whether those files trigger holdback rules.",
  inputSchema: z.object({
    branchName: z.string().min(1),
  }),
  async execute({ branchName }) {
    const { owner, repo } = getRepoRef();
    const encoded = encodeURIComponent(branchName).replace(/%2F/g, "/");
    const cmp = await githubRequest<GithubCompareResponse>(
      `/repos/${owner}/${repo}/compare/main...${encoded}`,
    );

    const files = cmp.files ?? [];
    const changedFiles = files.map((f) => f.filename);
    const packageJsonPatch = files
      .filter((f) => f.filename === "package.json" || f.filename.endsWith("/package.json"))
      .map((f) => f.patch ?? "")
      .join("\n");

    const latestCommit = cmp.commits.at(-1);
    const holdback = evaluateHoldback({
      title: latestCommit?.commit.message.split("\n")[0] ?? branchName,
      labels: [],
      changedFiles,
      packageJsonPatch: packageJsonPatch || undefined,
    });

    return {
      branchName,
      status: cmp.status,
      aheadBy: cmp.ahead_by,
      behindBy: cmp.behind_by,
      totalCommits: cmp.total_commits,
      commitMessages: cmp.commits.slice(-10).map((c) => c.commit.message.split("\n")[0]),
      latestCommitDate: latestCommit?.commit.author?.date ?? null,
      files: files.slice(0, 50).map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
      })),
      totalFiles: files.length,
      holdback,
      supersededOrEmpty: cmp.ahead_by === 0 || files.length === 0,
    };
  },
});
