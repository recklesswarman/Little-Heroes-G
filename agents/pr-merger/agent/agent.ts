import { defineAgent } from "eve";
import {
  createGatewayWithGeminiFallback,
  SHARED_CONTEXT_WINDOW_TOKENS,
} from "./lib/model.js";

export default defineAgent({
  model: createGatewayWithGeminiFallback(),
  modelContextWindowTokens: SHARED_CONTEXT_WINDOW_TOKENS,
  reasoning: "medium",
});
