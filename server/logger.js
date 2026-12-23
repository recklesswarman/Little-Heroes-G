// Zero-dependency structured JSON logger and unified request tracing middleware for Express (Cloud Logging compatible).
// Uses Node.js built-ins only (node:crypto) plus the leaf server/traceContext.js store, writing single-line JSON
// directly to stdout/stderr with automatic request correlation and secret/privacy redaction.
import crypto from 'node:crypto';
import {
  traceStorage,
  parseTraceContext,
  getTraceContext as getW3cTraceContext,
  formatGcpTrace
} from './traceContext.js';
import { setDefaultGeminiUsageLogFn } from '../shared/storyEngine/geminiUsage.js';

export const SERVICE_NAME = process.env.K_SERVICE || 'little-heroes-web';

const SEVERITY_MAP = Object.freeze({
  debug: 'DEBUG',
  info: 'INFO',
  log: 'INFO',
  warn: 'WARNING',
  warning: 'WARNING',
  error: 'ERROR',
  critical: 'CRITICAL'
});

// Alias to the single W3C traceStorage AsyncLocalStorage so logger and tracedFetch share one store.
export const requestContext = traceStorage;

export const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|childmessage|child_message|messagetext|message_text|prompt|email|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key|usermessage|user_message|text|transcripttext|reply|audiobase64|audio_base64|code|householdcode|household_code|synccode|sync_code|householdsynccode)$/i;

export function getRequestContext() {
  const w3c = getW3cTraceContext();
  if (!w3c) return null;
  return {
    requestId: w3c.requestId,
    traceId: w3c.traceId,
    spanId: w3c.spanId,
    traceContext: w3c.cloudTraceContext || w3c.traceId,
    cloudTraceContext: w3c.cloudTraceContext || null,
    trace: w3c.gcpTrace
  };
}

export function getRequestId() {
  return getW3cTraceContext()?.requestId || null;
}

export function getTraceContext() {
  return getW3cTraceContext();
}

export function sanitizeHeaderId(value, maxLen = 128) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  let clean = '';
  for (let i = 0; i < trimmed.length && clean.length < maxLen; i += 1) {
    if (trimmed.charCodeAt(i) > 0x1f) clean += trimmed[i];
  }
  return clean || null;
}

export function extractRequestId(req) {
  const fromReq = sanitizeHeaderId(req?.requestId);
  if (fromReq) return fromReq;
  const header = req?.headers?.['x-request-id'];
  const fromHeader = sanitizeHeaderId(Array.isArray(header) ? header[0] : header);
  if (fromHeader) return fromHeader;
  return crypto.randomUUID();
}

export function extractTraceContext(req) {
  const header = req?.headers?.['x-cloud-trace-context'];
  return sanitizeHeaderId(Array.isArray(header) ? header[0] : header, 256);
}

export function formatCloudTrace(traceContext, projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || '') {
  if (!traceContext || typeof traceContext !== 'string') return null;
  const traceId = traceContext.split('/')[0]?.trim();
  if (!traceId) return null;
  const proj = String(projectId || '').trim();
  return proj ? `projects/${proj}/traces/${traceId}` : traceId;
}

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

export function formatLogEntry(level, message, fields = {}, { ctx = null, env = process.env } = {}) {
  const severity = SEVERITY_MAP[String(level || 'info').toLowerCase()] || 'INFO';
  const active = ctx || getW3cTraceContext();
  const safeFields = fields && typeof fields === 'object' ? redactFields(fields) : {};
  const requestId = safeFields.requestId !== undefined
    ? safeFields.requestId
    : (active?.requestId ?? null);
  const status = safeFields.status !== undefined ? safeFields.status : null;
  const latencyMs = safeFields.latencyMs !== undefined
    ? safeFields.latencyMs
    : (safeFields.durationMs !== undefined ? safeFields.durationMs : null);
  const event = typeof safeFields.event === 'string' && safeFields.event ? safeFields.event : 'log';
  const service = typeof safeFields.service === 'string' && safeFields.service
    ? safeFields.service
    : (env?.K_SERVICE || SERVICE_NAME);

  const entry = {
    severity,
    message: String(message ?? ''),
    service,
    event,
    ...(active ? {
      traceId: active.traceId,
      spanId: active.spanId
    } : {}),
    requestId,
    ...(ctx?.traceId ? { traceId: ctx.traceId } : {}),
    ...(ctx?.spanId ? { spanId: ctx.spanId } : {}),
    status,
    latencyMs,
    ...safeFields
  };
  // Ensure canonical keys cannot be overwritten to undefined or non-canonical severity.
  entry.severity = severity;
  entry.message = String(message ?? '');
  entry.service = service;
  entry.event = event;
  entry.requestId = requestId;
  entry.status = status;
  entry.latencyMs = latencyMs;

  const trace = (active ? (active.gcpTrace || formatGcpTrace(active.traceId, env)) : null)
    || formatCloudTrace(
      safeFields.traceContext,
      env?.GOOGLE_CLOUD_PROJECT || env?.GCLOUD_PROJECT || env?.GCP_PROJECT || env?.VITE_FIREBASE_PROJECT_ID || ''
    );
  if (trace && !entry['logging.googleapis.com/trace']) {
    entry['logging.googleapis.com/trace'] = trace;
  }
  delete entry.traceContext;

  return entry;
}

export function writeLog(level, message, fields = {}, streams = { stdout: process.stdout, stderr: process.stderr }, options = {}) {
  const entry = formatLogEntry(level, message, fields, options);
  const line = `${JSON.stringify(entry)}\n`;
  const isErr = entry.severity === 'WARNING' || entry.severity === 'ERROR' || entry.severity === 'CRITICAL';
  const stream = isErr ? streams.stderr : streams.stdout;
  if (stream && typeof stream.write === 'function') {
    stream.write(line);
  }
  return entry;
}

export function structuredLog(severity, event, fields = {}, { ctx = null, env = process.env, logger: customLogger = null, streams } = {}) {
  const message = typeof fields?.message === 'string' && fields.message ? fields.message : String(event || 'log');
  const service = typeof fields?.service === 'string' && fields.service
    ? fields.service
    : (env?.K_SERVICE || SERVICE_NAME);
  const enrichedFields = {
    ...fields,
    service,
    event
  };
  if (typeof customLogger === 'function') {
    const entry = formatLogEntry(severity, message, enrichedFields, { ctx, env });
    customLogger(entry, JSON.stringify(entry));
    return entry;
  }
  return writeLog(severity, message, enrichedFields, streams, { ctx, env });
}

export const logger = {
  debug(message, fields = {}) {
    return writeLog('DEBUG', message, fields);
  },
  info(message, fields = {}) {
    return writeLog('INFO', message, fields);
  },
  warn(message, fields = {}) {
    return writeLog('WARNING', message, fields);
  },
  error(message, fields = {}) {
    return writeLog('ERROR', message, fields);
  }
};

// Route shared geminiUsage telemetry through the AsyncLocalStorage-aware Express logger by default.
setDefaultGeminiUsageLogFn((payload) => {
  const level = payload?.severity === 'WARNING' ? 'warn' : 'info';
  logger[level]('Gemini API usage', payload);
});

/**
 * Marks a caught backend error as an intentional, expected best-effort fallback
 * (e.g. already-closed socket destroy, best-effort logger guard, plain-text body parse).
 * scripts/check_silent_catches.mjs enforces a specific string-literal reason.
 * Never throws.
 */
export function ignoreExpectedError(reason, error) {
  void reason;
  void error;
}

export const ROUTE_TIERS = Object.freeze({
  FAST: 'fast',
  AI_VOICE: 'ai_voice',
  RELAY: 'relay',
  HEALTH: 'health',
  STATIC: 'static'
});

export const AI_VOICE_ROUTE_PREFIXES = Object.freeze([
  '/api/rex',
  '/api/gemini/chat',
  '/api/gemini/bedtime-story',
  '/api/gemini/picture-check',
  '/api/story/illustration',
  '/api/ai/image',
  '/api/voice/stt',
  '/api/voice/tts',
  '/api/local/tts',
  '/api/local/stt',
  '/api/local/stt-fast',
  '/api/local/story-audio'
]);

export const RELAY_ROUTE_PREFIXES = Object.freeze([
  '/api/calendar/plan',
  '/api/local/calendar',
  '/api/netguard',
  '/api/local/netguard'
]);

export const HEALTH_ROUTE_PREFIXES = Object.freeze([
  '/healthz',
  '/readyz',
  '/api/health/live',
  '/api/health/streams'
]);

function matchesRoutePrefix(normalized, prefixes) {
  for (const prefix of prefixes) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * Classifies an Express HTTP request path into a strictly bounded, low-cardinality
 * route tier ('fast', 'ai_voice', 'relay', 'health', or 'static') so Cloud Logging
 * SLO metrics stay low-cardinality and scoped to interactive APIs.
 */
export function classifyRouteTier(pathname) {
  if (typeof pathname !== 'string' || !pathname) return ROUTE_TIERS.STATIC;
  const normalized = pathname.split('?')[0].trim().toLowerCase();
  if (!normalized) return ROUTE_TIERS.STATIC;
  if (matchesRoutePrefix(normalized, AI_VOICE_ROUTE_PREFIXES)) {
    return ROUTE_TIERS.AI_VOICE;
  }
  if (matchesRoutePrefix(normalized, RELAY_ROUTE_PREFIXES)) {
    return ROUTE_TIERS.RELAY;
  }
  if (matchesRoutePrefix(normalized, HEALTH_ROUTE_PREFIXES)) {
    return ROUTE_TIERS.HEALTH;
  }
  if (normalized.startsWith('/api/')) {
    return ROUTE_TIERS.FAST;
  }
  return ROUTE_TIERS.STATIC;
}

/**
 * Unified Express middleware: parses/generates W3C trace context, stores it in traceStorage
 * (AsyncLocalStorage), attaches req.traceContext (object) and req.requestId (string), echoes
 * X-Request-Id and traceparent once, and emits one structured http_request completion log.
 */
export function createRequestLoggerMiddleware({
  service = null,
  env = process.env,
  logFn = null,
  logger: customLogger = null,
  now = null
} = {}) {
  const resolvedService = service || env?.K_SERVICE || SERVICE_NAME;
  return function requestTraceMiddleware(req, res, next) {
    const ctx = parseTraceContext(req.headers, env);
    req.traceContext = ctx;
    req.requestId = ctx.requestId;

    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Request-Id', ctx.requestId);
      res.setHeader('traceparent', ctx.traceparent);
    }

    const startMs = typeof now === 'function' ? now() : null;
    const startNs = startMs === null ? process.hrtime.bigint() : null;
    const rawUrl = String(req.originalUrl || req.url || req.path || '/');
    const pathOnly = rawUrl.split('?')[0] || '/';
    const routeTier = classifyRouteTier(pathOnly);
    let logged = false;

    const emitCompletion = () => {
      if (logged) return;
      logged = true;
      const status = Number(res.statusCode) || 200;
      const durationMs = startMs !== null
        ? Math.max(0, now() - startMs)
        : Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
      const severity = status >= 500 ? 'ERROR' : status >= 400 ? 'WARNING' : 'INFO';
      const method = req.method || 'GET';
      const fields = {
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
        routeTier
      };
      if (typeof logFn === 'function') {
        traceStorage.run(ctx, () => {
          logFn(severity, `${method} ${pathOnly} ${status}`, fields);
        });
      } else {
        structuredLog(severity, 'http_request', {
          ...fields,
          message: `${method} ${pathOnly} ${status}`
        }, { ctx, env, logger: customLogger });
      }
    };

    if (typeof res.on === 'function') {
      res.on('finish', emitCompletion);
      res.on('close', emitCompletion);
    }

    return traceStorage.run(ctx, () => next());
  };
}

export const traceMiddleware = createRequestLoggerMiddleware;
