// Zero-dependency W3C Trace Context parser and AsyncLocalStorage store.
// Uses only Node built-ins (node:async_hooks, node:crypto) to stay within App Hosting's 512 MiB budget.
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

export const traceStorage = new AsyncLocalStorage();

// Strict validation patterns to prevent header injection before echoing or forwarding.
export const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
export const CLOUD_TRACE_CONTEXT_RE = /^([0-9a-f]{32})(?:\/(\d{1,20}))?(?:;o=([01]))?$/i;
export const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
export const TRACESTATE_RE = /^[\x20-\x7e]{1,512}$/;

const ZERO_TRACE_ID = '0'.repeat(32);
const ZERO_SPAN_ID = '0'.repeat(16);
export const MAX_ERROR_BODY_CHARS = 512;

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    const v = headers.get(name);
    return typeof v === 'string' ? v.trim() : '';
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      const first = Array.isArray(v) ? v[0] : v;
      return typeof first === 'string' ? first.trim() : '';
    }
  }
  return '';
}

export function generateTraceId() {
  return crypto.randomBytes(16).toString('hex');
}

export function generateSpanId() {
  return crypto.randomBytes(8).toString('hex');
}

export function generateRequestId() {
  return crypto.randomUUID();
}

export function isValidTraceparent(value) {
  if (typeof value !== 'string') return false;
  const m = W3C_TRACEPARENT_RE.exec(value);
  if (!m) return false;
  return m[1] !== ZERO_TRACE_ID && m[2] !== ZERO_SPAN_ID;
}

export function isValidRequestId(value) {
  return typeof value === 'string' && REQUEST_ID_RE.test(value);
}

export function isValidTracestate(value) {
  return typeof value === 'string' && TRACESTATE_RE.test(value);
}

export function formatGcpTrace(traceId, env = process.env) {
  const project = String(
    env?.GOOGLE_CLOUD_PROJECT ||
    env?.GCLOUD_PROJECT ||
    env?.GCP_PROJECT ||
    env?.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  return project ? `projects/${project}/traces/${traceId}` : traceId;
}

/**
 * Extracts and validates W3C traceparent, X-Cloud-Trace-Context, X-Request-Id, and tracestate.
 * Generates valid W3C IDs whenever incoming headers are absent or invalid.
 */
export function parseTraceContext(headers = {}, env = process.env) {
  const rawTraceparent = readHeader(headers, 'traceparent');
  const rawCloudTrace = readHeader(headers, 'x-cloud-trace-context');
  const rawRequestId = readHeader(headers, 'x-request-id');
  const rawTracestate = readHeader(headers, 'tracestate');

  let traceId;
  let spanId;
  let traceFlags;
  let traceparent;

  const gcpMatch = CLOUD_TRACE_CONTEXT_RE.exec(rawCloudTrace);
  const cloudTraceContext = gcpMatch && gcpMatch[1].toLowerCase() !== ZERO_TRACE_ID ? rawCloudTrace : null;

  const tpMatch = W3C_TRACEPARENT_RE.exec(rawTraceparent);
  if (tpMatch && tpMatch[1] !== ZERO_TRACE_ID && tpMatch[2] !== ZERO_SPAN_ID) {
    traceId = tpMatch[1];
    spanId = tpMatch[2];
    traceFlags = tpMatch[3];
    traceparent = rawTraceparent;
  } else {
    if (cloudTraceContext && gcpMatch) {
      traceId = gcpMatch[1].toLowerCase();
      if (gcpMatch[2]) {
        try {
          const dec = BigInt(gcpMatch[2]);
          const hex = dec > 0n ? dec.toString(16).padStart(16, '0').slice(-16) : '';
          spanId = hex && hex !== ZERO_SPAN_ID ? hex : generateSpanId();
        } catch {
          spanId = generateSpanId();
        }
      } else {
        spanId = generateSpanId();
      }
      traceFlags = gcpMatch[3] === '0' ? '00' : '01';
      traceparent = `00-${traceId}-${spanId}-${traceFlags}`;
    } else {
      traceId = generateTraceId();
      spanId = generateSpanId();
      traceFlags = '01';
      traceparent = `00-${traceId}-${spanId}-${traceFlags}`;
    }
  }

  const requestId = isValidRequestId(rawRequestId) ? rawRequestId : generateRequestId();
  const tracestate = isValidTracestate(rawTracestate) ? rawTracestate : '';

  return {
    traceId,
    spanId,
    traceFlags,
    traceparent,
    tracestate,
    requestId,
    cloudTraceContext,
    gcpTrace: formatGcpTrace(traceId, env)
  };
}

export function getTraceContext() {
  return traceStorage.getStore() || null;
}

export function runWithTraceContext(ctx, fn) {
  return traceStorage.run(ctx, fn);
}

/**
 * Wraps a raw Node http.Server `upgrade` handler in AsyncLocalStorage trace context
 * before URL parsing or authorization. Reuses an already-active store or request.traceContext
 * if present so nested callers (e.g. server.js -> handleGeminiLiveUpgrade) share one context.
 */
export function runUpgradeWithTraceContext(request, fn, env = process.env) {
  const existing = traceStorage.getStore();
  if (existing) {
    if (request && typeof request === 'object') {
      if (!request.traceContext) request.traceContext = existing;
      if (!request.requestId) request.requestId = existing.requestId;
    }
    return fn(existing);
  }
  const ctx = (request && request.traceContext && request.traceContext.traceId)
    ? request.traceContext
    : parseTraceContext(request?.headers || {}, env);
  if (request && typeof request === 'object') {
    request.traceContext = ctx;
    request.requestId = ctx.requestId;
  }
  return traceStorage.run(ctx, () => fn(ctx));
}

/**
 * Derives a child trace context for a WebSocket session redeemed from a live ticket,
 * preserving the issuing ticket's traceId and gcpTrace, generating a new spanId, and
 * recording ticketRequestId so session logs correlate to POST /api/gemini/live-ticket.
 */
export function deriveChildTraceContext(parentCtx, baseCtx = null, env = process.env) {
  const traceId = (typeof parentCtx?.traceId === 'string' && parentCtx.traceId)
    ? parentCtx.traceId
    : (baseCtx?.traceId || generateTraceId());
  const spanId = generateSpanId();
  const traceFlags = (typeof baseCtx?.traceFlags === 'string' && /^[0-9a-f]{2}$/.test(baseCtx.traceFlags))
    ? baseCtx.traceFlags
    : '01';
  const requestId = (typeof baseCtx?.requestId === 'string' && baseCtx.requestId)
    ? baseCtx.requestId
    : generateRequestId();
  const gcpTrace = (typeof parentCtx?.gcpTrace === 'string' && parentCtx.gcpTrace)
    ? parentCtx.gcpTrace
    : formatGcpTrace(traceId, env);

  const child = {
    traceId,
    spanId,
    traceFlags,
    traceparent: `00-${traceId}-${spanId}-${traceFlags}`,
    tracestate: typeof baseCtx?.tracestate === 'string' ? baseCtx.tracestate : '',
    requestId,
    cloudTraceContext: baseCtx?.cloudTraceContext || null,
    gcpTrace
  };
  if (typeof parentCtx?.requestId === 'string' && parentCtx.requestId) {
    child.ticketRequestId = parentCtx.requestId;
  }
  return child;
}

export function truncateErrorBody(value, maxChars = MAX_ERROR_BODY_CHARS) {
  if (value === undefined || value === null) return '';
  const text = String(value);
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

export function redactTargetUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(rawUrl || '').split('?')[0].slice(0, 200);
  }
}
