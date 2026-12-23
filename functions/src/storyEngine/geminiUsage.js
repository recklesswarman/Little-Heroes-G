// Shared structured Gemini token-usage logger.
// Kept free of imports so it works identically from Express (shared/storyEngine),
// Cloud Functions (synced to functions/src/storyEngine), and unit tests.
// Never logs prompts, child text, image data, or PII.

const WARNING_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'MAX_TOKENS'
]);

/** @type {((payload: Record<string, any>) => void) | null} */
let defaultGeminiUsageLogFn = null;

/**
 * Register (or clear with null) a process-wide default log sink used whenever
 * `logGeminiUsage` is called without an explicit `logFn`.
 * @param {((payload: Record<string, any>) => void) | null} fn
 */
export function setDefaultGeminiUsageLogFn(fn) {
  defaultGeminiUsageLogFn = typeof fn === 'function' ? fn : null;
}

/**
 * Return the currently registered default log sink, or null if none is set.
 * @returns {((payload: Record<string, any>) => void) | null}
 */
export function getDefaultGeminiUsageLogFn() {
  return defaultGeminiUsageLogFn;
}

/**
 * Create a lightweight timer closure returning elapsed milliseconds.
 * Never throws so callers can safely measure latency across success and error paths.
 * @param {() => number} [nowFn]
 * @returns {() => number}
 */
export function startGeminiTimer(nowFn = Date.now) {
  let startedAt = 0;
  try {
    startedAt = nowFn();
  } catch {
    startedAt = Date.now();
  }
  return function elapsedMs() {
    try {
      const now = nowFn();
      const delta = now - startedAt;
      return typeof delta === 'number' && Number.isFinite(delta) ? Math.max(0, Math.round(delta)) : 0;
    } catch {
      return 0;
    }
  };
}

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
 *   latencyMs?: number | null,
 *   outcome?: string | null,
 *   fallbackUsed?: boolean,
 *   errorCode?: string | number | null,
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
export function logGeminiUsage(
  { feature, model, response, latencyMs, outcome, fallbackUsed, errorCode, extra, logFn, context } = {
    feature: 'unknown',
    model: 'unknown',
    response: null
  }
) {
  try {
    const usage = extractGeminiUsage(response);
    const normalizedLatency = typeof latencyMs === 'number' && Number.isFinite(latencyMs)
      ? Math.max(0, Math.round(latencyMs))
      : null;
    const extraObj = extra && typeof extra === 'object' ? extra : null;
    const budgetExceeded = Boolean(extraObj && extraObj.budgetExceeded === true);
    const isFallback = fallbackUsed === true || Boolean(extraObj && extraObj.fallbackUsed === true);
    const isWarningFinish = typeof usage.finishReason === 'string'
      && WARNING_FINISH_REASONS.has(usage.finishReason.toUpperCase());
    const severity = (Boolean(usage.blockReason) || isWarningFinish || budgetExceeded || isFallback)
      ? 'WARNING'
      : 'INFO';

    /** @type {Record<string, any>} */
    const payload = {
      severity,
      event: 'gemini_usage',
      feature: String(feature || 'unknown'),
      model: String(model || 'unknown'),
      ...usage,
      latencyMs: normalizedLatency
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
    if (typeof outcome === 'string' && outcome) {
      payload.outcome = outcome.slice(0, 64);
    }
    if (typeof fallbackUsed === 'boolean') {
      payload.fallbackUsed = fallbackUsed;
    }
    if (errorCode !== undefined && errorCode !== null && errorCode !== '') {
      payload.errorCode = String(errorCode).slice(0, 64);
    }
    if (extraObj) {
      for (const [key, val] of Object.entries(extraObj)) {
        if (val === undefined || key === 'event' || key === 'severity') continue;
        if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
          payload[key] = val;
        } else if (typeof val === 'string') {
          payload[key] = val.slice(0, 64);
        }
      }
    }
    const sink = typeof logFn === 'function' ? logFn : defaultGeminiUsageLogFn;
    if (typeof sink === 'function') {
      sink(payload);
    } else {
      console.log(JSON.stringify(payload));
    }
    return payload;
  } catch {
    return null;
  }
}
