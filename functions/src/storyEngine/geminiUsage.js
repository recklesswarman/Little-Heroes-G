// Shared structured Gemini token-usage logger.
// Kept free of imports so it works identically from Express (shared/storyEngine),
// Cloud Functions (synced to functions/src/storyEngine), and unit tests.
// Never logs prompts, child text, image data, or PII.

/**
 * Extract numeric token counts and stop metadata from a @google/genai response.
 * @param {any} response
 * @returns {{
 *   promptTokenCount: number | null,
 *   candidatesTokenCount: number | null,
 *   thoughtsTokenCount: number | null,
 *   totalTokenCount: number | null,
 *   finishReason: string | null,
 *   blockReason: string | null
 * }}
 */
export function extractGeminiUsage(response) {
  const usage = response && typeof response === 'object' ? (response.usageMetadata || null) : null;
  const toCount = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const firstCandidate = Array.isArray(response?.candidates) ? response.candidates[0] : null;
  const finishReason = typeof firstCandidate?.finishReason === 'string' ? firstCandidate.finishReason : null;
  const blockReason = typeof response?.promptFeedback?.blockReason === 'string'
    ? response.promptFeedback.blockReason
    : null;
  return {
    promptTokenCount: toCount(usage?.promptTokenCount),
    candidatesTokenCount: toCount(usage?.candidatesTokenCount),
    thoughtsTokenCount: toCount(usage?.thoughtsTokenCount),
    totalTokenCount: toCount(usage?.totalTokenCount),
    finishReason,
    blockReason
  };
}

/**
 * Emit one structured JSON log line for a Gemini API call.
 * Non-blocking and silent on any serialization error so telemetry never disrupts callers.
 * @param {{
 *   feature: string,
 *   model: string,
 *   response: any,
 *   extra?: Record<string, string | number | boolean | null | undefined>,
 *   logFn?: ((payload: Record<string, any>) => void) | null,
 *   context?: {
 *     service?: string,
 *     requestId?: string | null,
 *     traceId?: string | null,
 *     spanId?: string | null,
 *     cloudTrace?: string | null
 *   } | null
 * }} [params]
 * @returns {Record<string, any> | null}
 */
export function logGeminiUsage({ feature, model, response, extra, logFn, context } = { feature: 'unknown', model: 'unknown', response: null }) {
  try {
    const usage = extractGeminiUsage(response);
    /** @type {Record<string, any>} */
    const payload = {
      severity: 'INFO',
      event: 'gemini_usage',
      feature: String(feature || 'unknown'),
      model: String(model || 'unknown'),
      ...usage
    };
    if (context && typeof context === 'object') {
      if (typeof context.service === 'string' && context.service) {
        payload.service = context.service.slice(0, 64);
      }
      if (typeof context.requestId === 'string' && context.requestId) {
        payload.requestId = context.requestId.slice(0, 64);
      }
      if (typeof context.traceId === 'string' && context.traceId) {
        payload.traceId = context.traceId.slice(0, 64);
      }
      if (typeof context.spanId === 'string' && context.spanId) {
        payload.spanId = context.spanId.slice(0, 64);
      }
      if (typeof context.cloudTrace === 'string' && context.cloudTrace) {
        payload['logging.googleapis.com/trace'] = context.cloudTrace.slice(0, 128);
      }
    }
    if (extra && typeof extra === 'object') {
      for (const [key, val] of Object.entries(extra)) {
        if (val === undefined) continue;
        if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
          payload[key] = val;
        } else if (typeof val === 'string') {
          payload[key] = val.slice(0, 64);
        }
      }
    }
    if (typeof logFn === 'function') {
      logFn(payload);
    } else {
      console.log(JSON.stringify(payload));
    }
    return payload;
  } catch {
    return null;
  }
}
