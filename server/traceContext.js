// Zero-dependency W3C Trace Context middleware, AsyncLocalStorage store, and structured JSON logger.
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

export const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|childmessage|child_message|messagetext|message_text|prompt|email|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key|usermessage|user_message|text|transcripttext|reply|audiobase64|audio_base64|code|householdcode|household_code|synccode|sync_code|householdsynccode)$/i;

export function redactFields(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[Truncated]';
  if (value instanceof Error) {
    return {
      name: value.name || 'Error',
      message: String(value.message || '').slice(0, 300)
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactFields(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (REDACTED_KEY_RE.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactFields(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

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

  let traceId = '';
  let spanId = '';
  let traceFlags = '01';
  let traceparent = '';

  const tpMatch = W3C_TRACEPARENT_RE.exec(rawTraceparent);
  if (tpMatch && tpMatch[1] !== ZERO_TRACE_ID && tpMatch[2] !== ZERO_SPAN_ID) {
    traceId = tpMatch[1];
    spanId = tpMatch[2];
    traceFlags = tpMatch[3];
    traceparent = rawTraceparent;
  } else {
    const gcpMatch = CLOUD_TRACE_CONTEXT_RE.exec(rawCloudTrace);
    if (gcpMatch && gcpMatch[1].toLowerCase() !== ZERO_TRACE_ID) {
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
  const cloudTraceContext = CLOUD_TRACE_CONTEXT_RE.test(rawCloudTrace) ? rawCloudTrace : '';

  return {
    traceId,
    spanId,
    traceFlags,
    traceparent,
    tracestate,
    requestId,
    gcpTrace: formatGcpTrace(traceId, env),
    ...(cloudTraceContext ? { cloudTraceContext } : {})
  };
}

export function getTraceContext() {
  return traceStorage.getStore() || null;
}

export function runWithTraceContext(ctx, fn) {
  return traceStorage.run(ctx, fn);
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

function defaultEmit(severity, line) {
  const isErr = severity === 'WARNING' || severity === 'ERROR' || severity === 'CRITICAL';
  const stream = isErr ? process.stderr : process.stdout;
  if (stream && typeof stream.write === 'function') {
    stream.write(`${line}\n`);
  }
}

export function structuredLog(severity, event, fields = {}, { ctx = null, env = process.env, logger = null, service = '' } = {}) {
  const active = ctx || getTraceContext();
  const level = String(severity || 'INFO').toUpperCase();
  const safeFields = fields && typeof fields === 'object' ? redactFields(fields) : {};
  const resolvedService = (typeof service === 'string' && service)
    || (typeof safeFields.service === 'string' && safeFields.service)
    || env?.K_SERVICE
    || 'little-heroes-web';
  const payload = {
    severity: level,
    message: typeof safeFields.message === 'string' && safeFields.message ? safeFields.message : String(event || 'log'),
    service: resolvedService,
    event,
    ...(active ? {
      traceId: active.traceId,
      spanId: active.spanId,
      requestId: active.requestId,
      'logging.googleapis.com/trace': active.gcpTrace || formatGcpTrace(active.traceId, env)
    } : { requestId: null }),
    status: safeFields.status !== undefined ? safeFields.status : null,
    latencyMs: safeFields.latencyMs !== undefined ? safeFields.latencyMs : (safeFields.durationMs !== undefined ? safeFields.durationMs : null),
    ...safeFields
  };
  payload.severity = level;
  payload.service = resolvedService;
  payload.event = event;
  const line = JSON.stringify(payload);
  if (typeof logger === 'function') {
    logger(payload, line);
  } else {
    defaultEmit(level, line);
  }
  return payload;
}

/**
 * Unified Express middleware: parses/generates W3C trace context, stores it in AsyncLocalStorage,
 * echoes X-Request-Id and traceparent on responses, and emits exactly one structured http_request
 * completion log per request with REDACTED_KEY_RE redaction.
 */
export function traceMiddleware({ env = process.env, service = '', logger = null, logFn = null, now = () => Date.now() } = {}) {
  return function w3cTraceMiddleware(req, res, next) {
    const ctx = parseTraceContext(req.headers, env);
    req.traceContext = ctx;
    req.requestId = ctx.requestId;
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Request-Id', ctx.requestId);
      res.setHeader('traceparent', ctx.traceparent);
    }

    const startMs = now();
    const method = req.method || 'GET';
    const rawUrl = String(req.originalUrl || req.url || req.path || '/');
    const pathOnly = rawUrl.split('?')[0] || '/';
    let logged = false;

    const emitCompletion = () => {
      if (logged) return;
      logged = true;
      const durationMs = Math.max(0, now() - startMs);
      const status = Number(res.statusCode) || 200;
      const severity = status >= 500 ? 'ERROR' : status >= 400 ? 'WARNING' : 'INFO';
      const resolvedService = (typeof service === 'string' && service) || env?.K_SERVICE || 'little-heroes-web';
      const msg = `${method} ${pathOnly} ${status}`;
      if (typeof logFn === 'function') {
        traceStorage.run(ctx, () => {
          logFn(severity, msg, {
            service: resolvedService,
            event: 'http_request',
            requestId: ctx.requestId,
            traceId: ctx.traceId,
            spanId: ctx.spanId,
            status,
            latencyMs: durationMs,
            durationMs,
            method,
            path: pathOnly,
            'logging.googleapis.com/trace': ctx.gcpTrace
          });
        });
      } else {
        structuredLog(severity, 'http_request', {
          message: msg,
          method,
          path: pathOnly,
          status,
          latencyMs: durationMs,
          durationMs
        }, { ctx, env, logger, service: resolvedService });
      }
    };

    if (typeof res.on === 'function') {
      res.on('finish', emitCompletion);
      res.on('close', emitCompletion);
    }

    return traceStorage.run(ctx, () => next());
  };
}
