/**
 * Which model writes the texts children read on this server: Google's, or Gemma through the Worker. One setting,
 * KIDS_TEXT_AI=gemma, so it can be set back. With Gemma on there is no fall back to Google: a client that is not set
 * up, or a day's texts used up, is answered with the caller's own friendly line or word list.
 */
import { createGemmaClient } from '../shared/ai/gemma.js';
import { ensureGeminiClient } from './geminiService.js';

export const kidsUseGemma = (env = process.env) => String(env.KIDS_TEXT_AI || '').trim().toLowerCase() === 'gemma';

/**
 * A client like GoogleGenAI's, or null. A parent's own Google key is not used while Gemma writes. A child waits for
 * most answers, so a call gives up after 20 seconds; only a whole story is given longer.
 */
export async function ensureKidsAiClient(overrideKey = null, env = process.env, { timeoutMs = 20_000 } = {}) {
  return kidsUseGemma(env) ? createGemmaClient({ env, timeoutMs }) : ensureGeminiClient(overrideKey);
}

/** Whether there is a model to ask at all. */
export function hasKidsAi(env = process.env, ownKey = null) {
  if (kidsUseGemma(env)) return Boolean(String(env.TEXT_API_SECRET || '').trim());
  return Boolean(ownKey || env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY);
}
