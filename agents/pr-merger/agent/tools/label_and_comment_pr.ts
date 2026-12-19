import { defineTool } from "eve/tools";
import { z } from "zod";
import { ensureLabelExists, getRepoRef, githubRequest } from "../lib/github.js";
import { AGENT_LABELS } from "../lib/policy.js";

const LABEL_META: Record<string, { color: string; description: string }> = {
  [AGENT_LABELS.hold]: { color: "D93F0B", description: "Held for human review by PR Agent" },
  [AGENT_LABELS.needsReview]: { color: "FBCA04", description: "AI review flagged concerns for human check" },
  [AGENT_LABELS.conflict]: { color: "B60205", description: "Merge conflict remains after automated retry" },
  [AGENT_LABELS.failed]: { color: "E11D48", description: "CI failure remains after automated retry" },
  [AGENT_LABELS.autoFixed]: { color: "0E8A16", description: "PR Agent applied a targeted 1-retry fix" },
};

export default defineTool({
  description:
    "Apply pr-agent:* triage labels (creating them if needed), optionally remove stale pr-agent:* labels, and post a structured status/review comment on a pull request.",
  inputSchema: z.object({
    prNumber: z.number().int().positive(),
    addLabels: z.array(z.string()).default([]),
    removeLabels: z.array(z.string()).default([]),
    comment: z.string().min(1).optional(),
  }),
  async execute({ prNumber, addLabels, removeLabels, comment }) {
    const { owner, repo } = getRepoRef();

    for (const label of addLabels) {
      const meta = LABEL_META[label] ?? { color: "5319E7", description: "Managed by PR Agent" };
      await ensureLabelExists(label, meta.color, meta.description);
    }

    if (addLabels.length > 0) {
      await githubRequest(`/repos/${owner}/${repo}/issues/${prNumber}/labels`, {
        method: "POST",
        body: { labels: addLabels },
      });
    }

    for (const label of removeLabels) {
      await githubRequest(
        `/repos/${owner}/${repo}/issues/${prNumber}/labels/${encodeURIComponent(label)}`,
        { method: "DELETE" },
      ).catch(() => {});
    }

    let commentUrl: string | undefined;
    if (comment) {
      const posted = await githubRequest<{ html_url: string }>(
        `/repos/${owner}/${repo}/issues/${prNumber}/comments`,
        {
          method: "POST",
          body: { body: comment },
        },
      );
      commentUrl = posted.html_url;
    }

    return {
      prNumber,
      addedLabels: addLabels,
      removedLabels: removeLabels,
      commentUrl,
    };
  },
});
