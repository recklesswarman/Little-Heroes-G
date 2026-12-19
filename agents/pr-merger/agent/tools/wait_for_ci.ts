import { defineTool } from "eve/tools";
import { z } from "zod";
import { fetchCheckRunsForRef } from "../lib/github.js";
import { evaluateCheckRuns } from "../lib/policy.js";

export default defineTool({
  description:
    "Poll CI and CodeQL check runs for a specific commit SHA until the Little-Heroes-G gate policy evaluates to green or failed (ignores Analyze (swift):CANCELLED and opt-in preview failures).",
  inputSchema: z.object({
    headSha: z.string().min(7),
    timeoutMinutes: z.number().int().min(1).max(30).default(15),
    pollSeconds: z.number().int().min(10).max(120).default(30),
  }),
  async execute({ headSha, timeoutMinutes, pollSeconds }) {
    const deadline = Date.now() + timeoutMinutes * 60 * 1000;
    let lastEval = evaluateCheckRuns(await fetchCheckRunsForRef(headSha));

    while (
      (lastEval.classification === "pending" || lastEval.classification === "missing_ci") &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, pollSeconds * 1000));
      lastEval = evaluateCheckRuns(await fetchCheckRunsForRef(headSha));
    }

    return {
      headSha,
      timedOut:
        lastEval.classification === "pending" || lastEval.classification === "missing_ci",
      ...lastEval,
    };
  },
});
