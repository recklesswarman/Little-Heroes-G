import { defineTool } from "eve/tools";
import { z } from "zod";
import { ensureLabelExists, getRepoRef, githubRequest } from "../lib/github.js";
import { STATUS_ISSUE_LABEL, STATUS_ISSUE_TITLE } from "../lib/policy.js";

interface GithubIssue {
  number: number;
  title: string;
  html_url: string;
  body: string | null;
}

export default defineTool({
  description:
    "Create or update the rolling GitHub status Issue summarizing merged batches, held high-risk PRs, retries, skipped failures/conflicts, and live deploy verification outcomes.",
  inputSchema: z.object({
    summaryMarkdown: z
      .string()
      .min(1)
      .describe("Updated body markdown for the rolling status issue."),
    appendComment: z
      .string()
      .optional()
      .describe("Optional short run-log comment to append to the status issue."),
  }),
  async execute({ summaryMarkdown, appendComment }) {
    const { owner, repo } = getRepoRef();
    await ensureLabelExists(
      STATUS_ISSUE_LABEL,
      "1D76DB",
      "Rolling status report maintained by the PR Agent",
    );

    const existing = await githubRequest<GithubIssue[]>(
      `/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(STATUS_ISSUE_LABEL)}&per_page=10`,
    );

    let issue = existing.find((i) => i.title === STATUS_ISSUE_TITLE) ?? existing[0];
    if (!issue) {
      issue = await githubRequest<GithubIssue>(`/repos/${owner}/${repo}/issues`, {
        method: "POST",
        body: {
          title: STATUS_ISSUE_TITLE,
          body: summaryMarkdown,
          labels: [STATUS_ISSUE_LABEL],
        },
      });
    } else {
      issue = await githubRequest<GithubIssue>(`/repos/${owner}/${repo}/issues/${issue.number}`, {
        method: "PATCH",
        body: {
          body: summaryMarkdown,
        },
      });
    }

    if (appendComment) {
      await githubRequest(`/repos/${owner}/${repo}/issues/${issue.number}/comments`, {
        method: "POST",
        body: { body: appendComment },
      });
    }

    return {
      issueNumber: issue.number,
      issueUrl: issue.html_url,
    };
  },
});
