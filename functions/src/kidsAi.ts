// Which model writes the texts children read in these functions: Google's, or Gemma through the image Worker.
// One setting, KIDS_TEXT_AI=gemma, off unless set, the same one the web server has. With Gemma on, Google is never
// asked instead: a client that is not set up, or a day's texts used up, ends in the caller's own friendly line or
// fallback. The parent's own reports stay where they were.
import type { GoogleGenAI } from "@google/genai";
import { createGemmaClient } from "./ai/gemma";

export const GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it";
// A child is waiting. Only a whole story is given longer.
export const KIDS_TIMEOUT_MS = 20_000;
export const STORY_TIMEOUT_MS = 90_000;

export const kidsUseGemma = (env: NodeJS.ProcessEnv = process.env): boolean =>
  String(env.KIDS_TEXT_AI || "").trim().toLowerCase() === "gemma";

/** A function may only name a secret that exists, so the Worker's is asked for once Gemma is on. */
export const kidsAiSecrets = (env: NodeJS.ProcessEnv = process.env): string[] =>
  kidsUseGemma(env) ? ["GEMINI_API_KEY", "TEXT_API_SECRET"] : ["GEMINI_API_KEY"];

/** The Gemma client, shaped like Google's. Null when TEXT_API_SECRET is not set. */
export function gemmaClient(timeoutMs = KIDS_TIMEOUT_MS): GoogleGenAI | null {
  return createGemmaClient({ timeoutMs }) as unknown as GoogleGenAI | null;
}

/** For callers that expect a client: without the secret, every call fails as "text is off". */
export function gemmaClientOrOff(timeoutMs = KIDS_TIMEOUT_MS): GoogleGenAI {
  return gemmaClient(timeoutMs) ?? ({
    models: {
      generateContent: async () => {
        throw Object.assign(new Error("TEXT_API_SECRET is not set"), { status: 503 });
      },
    },
  } as unknown as GoogleGenAI);
}
