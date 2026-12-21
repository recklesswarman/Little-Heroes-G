// Shared traced fetch helper for all server-to-server HTTP relays.
// Injects W3C traceparent, tracestate, and X-Request-Id, measures outbound latency,
// and emits structured JSON logs with bounded error snippets on non-OK responses or timeouts.
// Never logs Authorization headers, relay tokens, audio bytes, or base64 image payloads.
import {
  getTraceContext,
  parseTraceContext,
  truncateErrorBody,
  redactTargetUrl,
  MAX_ERROR_BODY_CHARS
} from './traceContext.js';
import { ignoreExpectedError, structuredLog } from './logger.js';

function normalizeHeaders(input) {
  const out = {};
  if (!input) return out;
  if (typeof input.forEach === 'function') {
    input.forEach((v, k) => { out[k] = v; });
    return out;
  }
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function isResponseOk(res) {
  if (typeof res?.ok === 'boolean') return res.ok;
  const code = Number(res?.status);
  return Number.isFinite(code) && code >= 200 && code < 300;
}

async function readErrorSnippet(res, maxChars = MAX_ERROR_BODY_CHARS) {
  if (!res) return { errorBody: '', details: '' };
  let raw = '';
  try {
    if (typeof res.clone === 'function') {
      raw = await res.clone().text();
    } else if (typeof res.text === 'function') {
      raw = await res.text();
      // Preserve body readability for callers (e.g. rexAgyRelay / netGuardService) using mock responses without .clone().
      res.text = async () => raw;
      res.json = async () => JSON.parse(raw);
    } else if (typeof res.json === 'function') {
      const parsed = await res.json();
      raw = JSON.stringify(parsed);
      res.json = async () => parsed;
    }
  } catch {
    raw = '';
  }

  let details = '';
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.details === 'string' && parsed.details) {
        details = truncateErrorBody(parsed.details, maxChars);
      }
    } catch (err) {
      ignoreExpectedError('upstream error body is plain text rather than JSON', err);
    }
  }

  return {
    errorBody: truncateErrorBody(raw, maxChars),
    details
  };
}

/**
 * Wraps fetch with trace header injection, timeout handling, latency measurement,
 * and structured JSON logging for relay boundaries.
 */
export async function tracedFetch(url, init = {}, options = {}) {
  const {
    fetchImpl = null,
    timeoutMs = 0,
    target = '',
    env = process.env,
    logger = null,
    traceContext = null,
    now = () => Date.now(),
    maxErrorChars = MAX_ERROR_BODY_CHARS,
    // Set false when the upstream may echo private input back in its error body
    // (Firestore echoes the household document path, TTS/LLM servers echo the text).
    logErrorBody = true
  } = options;
  const fetchFn = fetchImpl || globalThis.fetch;

  const ctx = traceContext || getTraceContext() || parseTraceContext({}, env);
  const headers = normalizeHeaders(init.headers);
  if (!hasHeader(headers, 'traceparent')) headers.traceparent = ctx.traceparent;
  if (!hasHeader(headers, 'x-request-id')) headers['X-Request-Id'] = ctx.requestId;
  if (ctx.tracestate && !hasHeader(headers, 'tracestate')) headers.tracestate = ctx.tracestate;

  const method = String(init.method || 'GET').toUpperCase();
  const targetLabel = target || redactTargetUrl(url);
  const startMs = now();

  let controller = null;
  let timer = null;
  let bodyPending = false;
  let signal = init.signal;

  if (timeoutMs > 0) {
    controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    if (init.signal && typeof AbortSignal.any === 'function') {
      signal = AbortSignal.any([init.signal, controller.signal]);
    } else if (!init.signal) {
      signal = controller.signal;
    }
  }

  try {
    const res = await fetchFn(url, {
      ...init,
      headers,
      ...(signal ? { signal } : {})
    });
    const durationMs = Math.max(0, now() - startMs);
    const status = Number(res?.status) || 0;

    if (isResponseOk(res)) {
      // fetch resolves at the headers; the caller still has the body to read, so the timeout stays armed
      // (a relay that stalls mid-body must not hang the request). Aborting after the body is read does nothing.
      bodyPending = true;
      structuredLog('INFO', 'relay_request', {
        target: targetLabel,
        method,
        status,
        durationMs
      }, { ctx, env, logger });
    } else {
      const { errorBody, details } = logErrorBody
        ? await readErrorSnippet(res, maxErrorChars)
        : { errorBody: '', details: '' };
      structuredLog(status >= 500 ? 'ERROR' : 'WARNING', 'relay_error', {
        target: targetLabel,
        method,
        status,
        durationMs,
        errorBody,
        ...(details ? { details } : {})
      }, { ctx, env, logger });
    }

    return res;
  } catch (err) {
    const durationMs = Math.max(0, now() - startMs);
    const timedOut = err?.name === 'AbortError' || err?.name === 'TimeoutError';
    structuredLog('ERROR', 'relay_error', {
      target: targetLabel,
      method,
      status: timedOut ? 504 : 0,
      timedOut,
      durationMs,
      errorBody: logErrorBody ? truncateErrorBody(err?.message || String(err), maxErrorChars) : (err?.name || 'Error')
    }, { ctx, env, logger });
    throw err;
  } finally {
    if (timer && !bodyPending) clearTimeout(timer);
    else timer?.unref?.();
  }
}
