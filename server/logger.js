// Zero-dependency structured JSON logger for the Express backend (Cloud Logging compatible).
// Uses Node.js built-ins only (node:crypto, node:async_hooks) and writes single-line JSON
// directly to stdout/stderr with automatic request correlation and secret/privacy redaction.
import crypto from 'node:crypto';
import {
  traceStorage,
  getTraceContext as getW3cTraceContext,
  traceMiddleware,
  redactFields
} from './traceContext.js';

export { redactFields };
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

export function getRequestContext() {
  const w3c = getW3cTraceContext();
  if (!w3c) return null;
  return {
    ...w3c,
    traceContext: w3c.cloudTraceContext || w3c.traceContext || w3c.traceId || null,
    trace: w3c.gcpTrace || w3c.trace || null
  };
}

export function getRequestId() {
  return getW3cTraceContext()?.requestId || null;
}

export function getTraceContext() {
  const w3c = getW3cTraceContext();
  if (!w3c) return null;
  return w3c.cloudTraceContext || w3c.traceContext || w3c.traceId || null;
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

export function createRequestLoggerMiddleware({ service = SERVICE_NAME, logFn = writeLog, env = process.env, now = () => Date.now() } = {}) {
  return traceMiddleware({ env, service, logFn, now });
}
