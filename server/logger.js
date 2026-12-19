// Zero-dependency structured JSON logger for the Express backend (Cloud Logging compatible).
// Uses Node.js built-ins only (node:crypto, node:async_hooks) and writes single-line JSON
// directly to stdout/stderr with automatic request correlation and secret/privacy redaction.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getTraceContext as getW3cTraceContext } from './traceContext.js';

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

const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|childmessage|child_message|messagetext|message_text|prompt|email|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key|usermessage|user_message|text|transcripttext|reply|audiobase64|audio_base64|code|householdcode|household_code|synccode|sync_code|householdsynccode)$/i;

export const requestContext = new AsyncLocalStorage();

export function getRequestContext() {
  const store = requestContext.getStore();
  if (store) return store;
  const w3c = getW3cTraceContext();
  if (w3c) {
    return {
      requestId: w3c.requestId,
      traceContext: w3c.traceId,
      trace: w3c.gcpTrace
    };
  }
  return null;
}

export function getRequestId() {
  return requestContext.getStore()?.requestId || null;
}

export function getTraceContext() {
  return requestContext.getStore()?.traceContext || null;
}

export function sanitizeHeaderId(value, maxLen = 128) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const clean = trimmed.replace(/[\r\n\t\u0000-\u001f]/g, '').slice(0, maxLen);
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

export function formatLogEntry(level, message, fields = {}) {
  const severity = SEVERITY_MAP[String(level || 'info').toLowerCase()] || 'INFO';
  const ctx = getRequestContext();
  const safeFields = fields && typeof fields === 'object' ? redactFields(fields) : {};
  const requestId = safeFields.requestId !== undefined
    ? safeFields.requestId
    : (ctx?.requestId ?? null);
  const status = safeFields.status !== undefined ? safeFields.status : null;
  const latencyMs = safeFields.latencyMs !== undefined ? safeFields.latencyMs : null;
  const event = typeof safeFields.event === 'string' && safeFields.event ? safeFields.event : 'log';
  const service = typeof safeFields.service === 'string' && safeFields.service ? safeFields.service : SERVICE_NAME;

  const entry = {
    severity,
    message: String(message ?? ''),
    service,
    event,
    requestId,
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

  const trace = ctx?.trace || formatCloudTrace(safeFields.traceContext || ctx?.traceContext);
  if (trace && !entry['logging.googleapis.com/trace']) {
    entry['logging.googleapis.com/trace'] = trace;
  }
  delete entry.traceContext;

  return entry;
}

export function writeLog(level, message, fields = {}, streams = { stdout: process.stdout, stderr: process.stderr }) {
  const entry = formatLogEntry(level, message, fields);
  const line = `${JSON.stringify(entry)}\n`;
  const isErr = entry.severity === 'WARNING' || entry.severity === 'ERROR' || entry.severity === 'CRITICAL';
  const stream = isErr ? streams.stderr : streams.stdout;
  if (stream && typeof stream.write === 'function') {
    stream.write(line);
  }
  return entry;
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

export function createRequestLoggerMiddleware({ service = SERVICE_NAME, logFn = writeLog } = {}) {
  return function requestLoggerMiddleware(req, res, next) {
    const requestId = extractRequestId(req);
    const traceContext = extractTraceContext(req);
    const trace = formatCloudTrace(traceContext);
    req.requestId = requestId;
    req.traceContext = traceContext;

    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Request-Id', requestId);
    }

    const startNs = process.hrtime.bigint();
    const rawUrl = String(req.originalUrl || req.url || req.path || '/');
    const pathOnly = rawUrl.split('?')[0] || '/';
    let logged = false;

    const emitCompletion = () => {
      if (logged) return;
      logged = true;
      const status = Number(res.statusCode) || 200;
      const latencyMs = Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
      const severity = status >= 500 ? 'ERROR' : status >= 400 ? 'WARNING' : 'INFO';
      logFn(severity, `${req.method || 'GET'} ${pathOnly} ${status}`, {
        service,
        event: 'http_request',
        requestId,
        status,
        latencyMs,
        method: req.method || 'GET',
        path: pathOnly,
        traceContext
      });
    };

    if (typeof res.on === 'function') {
      res.on('finish', emitCompletion);
      res.on('close', emitCompletion);
    }

    requestContext.run({ requestId, traceContext, trace }, () => next());
  };
}
