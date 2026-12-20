/**
 * Resilient model provider wrapper for Little-Heroes-G agents:
 *   1. Primary: Vercel AI Gateway free model (`nvidia/nemotron-3.5-lightning-free`,
 *      overrideable via `AI_GATEWAY_MODEL`) — $0 input/output, tool-use + reasoning.
 *   2. Automatic fallback: Google Gemini (`@ai-sdk/google`, default `gemini-3.1-flash-lite-preview`) — kicks in
 *      automatically when AI Gateway returns 402 (out of credit), 403 (`customer_verification_required`
 *      or exhausted credit), or 429 (rate limit), provided `GEMINI_API_KEY` or
 *      `GOOGLE_GENERATIVE_AI_API_KEY` is configured in the environment.
 *
 * Uses dynamic imports inside the wrapper so the fallback SDK stays lazy until needed.
 */

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGateway } from "ai";
import type { EveLanguageModel } from "eve";

export const PRIMARY_GATEWAY_MODEL_ID = "nvidia/nemotron-3.5-lightning-free";
export const DEFAULT_GEMINI_FALLBACK_MODEL_ID = "gemini-3.1-flash-lite-preview";
export const SHARED_CONTEXT_WINDOW_TOKENS = 128_000;

export function getPrimaryGatewayModelId(): string {
  return process.env.AI_GATEWAY_MODEL?.trim() || PRIMARY_GATEWAY_MODEL_ID;
}

export function getGeminiApiKey(): string | undefined {
  const key =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  return key || undefined;
}

export function getGeminiFallbackModelId(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_FALLBACK_MODEL_ID;
}

/**
 * Determine whether a primary AI Gateway error should trigger fallback to Google Gemini.
 */
export function shouldFallbackToGemini(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as Record<string, unknown>;
  const cause = (err.cause && typeof err.cause === "object"
    ? err.cause
    : undefined) as Record<string, unknown> | undefined;

  const statusCode = Number(err.statusCode ?? cause?.statusCode ?? 0);
  if (statusCode === 402 || statusCode === 403 || statusCode === 429) {
    return true;
  }

  const haystack = [
    typeof err.message === "string" ? err.message : "",
    typeof err.name === "string" ? err.name : "",
    typeof cause?.message === "string" ? cause.message : "",
    typeof cause?.responseBody === "string" ? cause.responseBody : "",
  ]
    .join(" ")
    .toLowerCase();

  return (
    haystack.includes("customer_verification_required") ||
    haystack.includes("add a credit card") ||
    haystack.includes("insufficient") ||
    haystack.includes("out of credit") ||
    haystack.includes("credit") ||
    haystack.includes("quota") ||
    haystack.includes("billing") ||
    haystack.includes("payment required") ||
    haystack.includes("rate limit")
  );
}

/**
 * Build an AI SDK LanguageModel that tries Vercel AI Gateway first and
 * automatically falls back to Google Gemini on credit/quota/verification errors.
 */
export function createGatewayWithGeminiFallback(
  gatewayModelId = getPrimaryGatewayModelId(),
): EveLanguageModel {
  const gateway = createGateway({});
  const primary = gateway(gatewayModelId);

  const getFallback = () => {
    const apiKey = getGeminiApiKey();
    if (!apiKey) return undefined;
    const google = createGoogleGenerativeAI({ apiKey });
    return google(getGeminiFallbackModelId());
  };

  // Preserve the primary LanguageModelV4 contract while intercepting doGenerate/doStream.
  const wrapped = Object.create(Object.getPrototypeOf(primary)) as typeof primary;
  Object.assign(wrapped, primary, {
    async doGenerate(
      options: Parameters<typeof primary.doGenerate>[0],
    ) {
      try {
        return await primary.doGenerate(options);
      } catch (err) {
        const fallback = getFallback();
        if (fallback && shouldFallbackToGemini(err)) {
          console.warn(
            `[pr-agent:model] AI Gateway unavailable (${err instanceof Error ? err.message.slice(0, 120) : "error"}); falling back to Gemini (${getGeminiFallbackModelId()}).`,
          );
          return await fallback.doGenerate(options);
        }
        throw err;
      }
    },
    async doStream(
      options: Parameters<typeof primary.doStream>[0],
    ) {
      try {
        return await primary.doStream(options);
      } catch (err) {
        const fallback = getFallback();
        if (fallback && shouldFallbackToGemini(err)) {
          console.warn(
            `[pr-agent:model] AI Gateway unavailable (${err instanceof Error ? err.message.slice(0, 120) : "error"}); falling back to Gemini (${getGeminiFallbackModelId()}).`,
          );
          return await fallback.doStream(options);
        }
        throw err;
      }
    },
  });

  return wrapped as unknown as EveLanguageModel;
}
