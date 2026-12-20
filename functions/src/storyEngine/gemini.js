// Adapter: wraps a @google/genai client as the engine's generate(prompt, opts) -> text function.
// Kept free of external imports so it works from Express and from Cloud Functions alike.
import { emitStoryWarning } from './log.js';

import { logGeminiUsage, startGeminiTimer } from './geminiUsage.js';

const SAFETY_SETTINGS = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT'
].map(category => ({ category, threshold: 'BLOCK_LOW_AND_ABOVE' }));

// Same general-purpose model the chat route uses (see server/geminiService.js). Override per
// deployment with GEMINI_STORY_MODEL (set by the callers) when a model is retired or renamed.
export const DEFAULT_STORY_MODEL = 'gemini-3.7-flash';

/**
 * @param {any} ai
 * @param {{ model?: string, feature?: string, logger?: any }} [options]
 */
export function makeGeminiGenerate(ai, { model = DEFAULT_STORY_MODEL, feature = 'story_engine', logger } = {}) {
  if (!ai) return null;
  return async function generate(prompt, { json = false, temperature = 0.8, maxOutputTokens = 1400, grounded = false } = {}) {
    const base = { temperature, maxOutputTokens, safetySettings: SAFETY_SETTINGS };
    // Google Search grounding (used only by the offline seed-refresh job, never while a child waits).
    // The API does not allow JSON mode together with tools, so grounded replies are parsed from text.
    const call = async (config, attempt = 'first') => {
      const elapsed = startGeminiTimer();
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ parts: [{ text: prompt }] }],
          config
        });
        logGeminiUsage({
          feature,
          model,
          response,
          latencyMs: elapsed(),
          outcome: 'ok',
          extra: { json: Boolean(json), grounded: Boolean(grounded), attempt },
          logFn: typeof logger?.info === 'function' ? (payload) => logger[payload.severity === 'WARNING' && typeof logger.warn === 'function' ? 'warn' : 'info']('Gemini API usage', payload) : null
        });
        return response.text || '';
      } catch (err) {
        logGeminiUsage({
          feature,
          model,
          response: null,
          latencyMs: elapsed(),
          outcome: 'error',
          errorCode: err?.status ?? err?.code ?? err?.name ?? 'error',
          extra: { json: Boolean(json), grounded: Boolean(grounded), attempt },
          logFn: typeof logger?.info === 'function' ? (payload) => logger[payload.severity === 'WARNING' && typeof logger.warn === 'function' ? 'warn' : 'info']('Gemini API usage', payload) : null
        });
        throw err;
      }
    };
    if (grounded) return call({ ...base, tools: [{ googleSearch: {} }] }, 'grounded');
    try {
      return await call({
        ...base,
        // Thinking tokens count against maxOutputTokens and truncate long JSON; story text needs none.
        thinkingConfig: { thinkingBudget: 0 },
        ...(json ? { responseMimeType: 'application/json' } : {})
      }, 'first');
    } catch (err) {
      // If the API rejected an optional setting, retry once with plain options (safety settings stay).
      emitStoryWarning(logger, 'story_model_retry', `Story model call failed (${model}); retrying with plain options`, {
        model,
        error: String(err?.message || err).slice(0, 300)
      });
      try {
        return await call(base, 'retry');
      } catch (err2) {
        emitStoryWarning(logger, 'story_model_failed', `Story model call failed again (${model})`, {
          model,
          error: String(err2?.message || err2).slice(0, 300)
        });
        throw err2;
      }
    }
  };
}
