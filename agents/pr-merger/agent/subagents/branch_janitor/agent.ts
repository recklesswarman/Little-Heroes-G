import { defineAgent } from "eve";
import {
  createGatewayWithGeminiFallback,
  SHARED_CONTEXT_WINDOW_TOKENS,
} from "../../lib/model.js";

export default defineAgent({
  description:
    "Audit and resolve all remote branches not currently handled by open PRs: clean up merged leftover branches, inspect closed-unmerged PR branches against main, and open review PRs for valid orphan branches so the PR-merger agent can run CI and merge them in unison.",
  model: createGatewayWithGeminiFallback(),
  modelContextWindowTokens: SHARED_CONTEXT_WINDOW_TOKENS,
  reasoning: "medium",
});
