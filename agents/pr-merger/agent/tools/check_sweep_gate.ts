import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  getRepoRef,
  githubPaginate,
  githubRequest,
  type GithubPrListItem,
} from "../lib/github.js";
import { AGENT_LABELS, STATUS_ISSUE_LABEL } from "../lib/policy.js";

interface GithubIssueMinimal {
  number: number;
  updated_at: string;
}

const STEADY_INTERVAL_MS = 12 * 60 * 60 * 1000;

export default defineTool({
  description:
    "Check whether this scheduled sweep should proceed now or skip. While un-held open PRs remain (backlog drain), returns shouldRun=true on every 30-min tick. Once the initial backlog is cleared (zero un-held open PRs), throttles automatically so full sweeps run only once every 12 hours unless new PRs arrive.",
  inputSchema: z.object({
    force: z.boolean().default(false),
  }),
  async execute({ force }) {
    if (force) {
      return { shouldRun: true, mode: "forced", reason: "Forced run requested." };
    }

    const { owner, repo } = getRepoRef();
    const [openPrs, statusIssues] = await Promise.all([
      githubPaginate<GithubPrListItem>(
        `/repos/${owner}/${repo}/pulls?state=open&base=main`,
        5,
      ),
      githubRequest<GithubIssueMinimal[]>(
        `/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(STATUS_ISSUE_LABEL)}&per_page=5`,
      ),
    ]);

    const nonDraft = openPrs.filter((pr) => !pr.draft);
    const unheld = nonDraft.filter(
      (pr) => !pr.labels.some((l) => l.name === AGENT_LABELS.hold),
    );

    if (unheld.length > 0) {
      return {
        shouldRun: true,
        mode: "drain",
        openNonDraftPrs: nonDraft.length,
        unheldPrs: unheld.length,
        reason: `${unheld.length} un-held open PR(s) remain — running active backlog drain.`,
      };
    }

    // Backlog cleared: throttle to once every 12 hours.
    const latestUpdate = statusIssues
      .map((i) => Date.parse(i.updated_at))
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => b - a)[0];

    if (!latestUpdate || Date.now() - latestUpdate >= STEADY_INTERVAL_MS) {
      return {
        shouldRun: true,
        mode: "steady-12h",
        openNonDraftPrs: nonDraft.length,
        unheldPrs: 0,
        reason: "Backlog cleared and >= 12 hours since last sweep — running 12-hour check.",
      };
    }

    const nextInMinutes = Math.ceil(
      (STEADY_INTERVAL_MS - (Date.now() - latestUpdate)) / 60_000,
    );
    return {
      shouldRun: false,
      mode: "steady-12h-skip",
      openNonDraftPrs: nonDraft.length,
      unheldPrs: 0,
      nextRunInMinutes: nextInMinutes,
      reason: `Backlog cleared (0 un-held open PRs). Next steady-state sweep due in ~${nextInMinutes} minutes (12-hour cadence).`,
    };
  },
});
