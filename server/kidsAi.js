/**
 * Which model writes the texts children read on this server: Google's, or Gemma through the Worker. One setting,
 * KIDS_TEXT_AI=gemma, so it can be set back. With Gemma on there is no fall back to Google: a client that is not set
 * up, or a day's texts used up, is answered with the caller's own friendly line or word list.
 */
import { createGemmaClient } from '../shared/ai/gemma.js';
import { ensureGeminiClient } from './geminiService.js';

export const kidsUseGemma = (env = process.env) => String(env.KIDS_TEXT_AI || '').trim().toLowerCase() === 'gemma';

/** A client like GoogleGenAI's, or null. A parent's own Google key is not used while Gemma writes. */
export async function ensureKidsAiClient(overrideKey = null, env = process.env) {
  return kidsUseGemma(env) ? createGemmaClient({ env, timeoutMs: 90_000 }) : ensureGeminiClient(overrideKey);
}

/** Whether there is a model to ask at all. */
export function hasKidsAi(env = process.env, ownKey = null) {
  if (kidsUseGemma(env)) return Boolean(String(env.TEXT_API_SECRET || '').trim());
  return Boolean(ownKey || env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY);
}
