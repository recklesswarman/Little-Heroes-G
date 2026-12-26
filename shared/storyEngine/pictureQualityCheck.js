// Server-only Gemini vision quality check for story pictures, shared by the Express server and Cloud Functions.
// Kept separate from picturePose.js so browser bundles do not pull server logging/usage modules into client chunks.
import { emitStoryWarning } from './log.js';
import { logGeminiUsage, startGeminiTimer } from './geminiUsage.js';
import {
  POSE_CHECK_PROMPT,
  DEFAULT_PICTURE_CHECK_MODEL,
  parsePoseVerdict,
  splitPictureDataUri
} from './picturePose.js';

/**
 * Looks at one picture with a @google/genai client. Resolves to { verdict, reason }: `verdict` is null whenever there is
 * nothing to say, and `reason` is then a short code (never message text) so a failure can be diagnosed from outside:
 * 'no-client', 'bad-picture', 'model-error:<http status>' or 'unreadable[:<finish reason>]'. Never throws.
 * @param {any} ai
 * @param {any} imageUrl
 * @param {{ model?: string, logger?: any }} [opts]
 */
export async function checkPictureWithGemini(ai, imageUrl, { model = DEFAULT_PICTURE_CHECK_MODEL, logger } = {}) {
  const part = splitPictureDataUri(imageUrl);
  if (!part) return { verdict: null, reason: 'bad-picture' };
  if (!ai || !ai.models || typeof ai.models.generateContent !== 'function') return { verdict: null, reason: 'no-client' };
  const logFn = typeof logger?.info === 'function'
    ? (payload) => logger[payload.severity === 'WARNING' && typeof logger.warn === 'function' ? 'warn' : 'info']('Gemini API usage', payload)
    : null;
  const elapsed = startGeminiTimer();
  try {
    const response = await ai.models.generateContent({
      model,
      contents: [{ parts: [{ text: POSE_CHECK_PROMPT }, { inlineData: part }] }],
      // The JSON answer is about 25 tokens, but newer models count hidden reasoning against this limit: a small cap cut the answer off.
      config: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } }
    });
    const verdict = parsePoseVerdict(response?.text || '');
    if (verdict) {
      logGeminiUsage({
        feature: 'picture_pose_check',
        model,
        response,
        latencyMs: elapsed(),
        outcome: 'ok',
        fallbackUsed: false,
        logFn
      });
      return { verdict, reason: '' };
    }
    // finishReason is an enum (STOP, MAX_TOKENS, SAFETY...), never text from the model.
    const finish = String(response?.candidates?.[0]?.finishReason || '').replace(/[^A-Z_]/g, '').slice(0, 24);
    const reason = finish ? `unreadable:${finish}` : 'unreadable';
    logGeminiUsage({
      feature: 'picture_pose_check',
      model,
      response,
      latencyMs: elapsed(),
      outcome: 'unreadable',
      fallbackUsed: true,
      errorCode: reason,
      logFn
    });
    return { verdict: null, reason };
  } catch (err) {
    const status = Number(err?.status ?? err?.code);
    const reason = `model-error:${Number.isInteger(status) ? status : 'unknown'}`;
    logGeminiUsage({
      feature: 'picture_pose_check',
      model,
      response: null,
      latencyMs: elapsed(),
      outcome: 'error',
      fallbackUsed: true,
      errorCode: reason,
      logFn
    });
    emitStoryWarning(logger, 'picture_check_model_error', `Picture check failed (${model})`, {
      model,
      error: String(err?.message || err).slice(0, 300)
    });
    return { verdict: null, reason };
  }
}
