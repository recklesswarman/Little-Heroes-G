// First-party client error telemetry ingestion endpoint: POST /api/telemetry/errors.
//
// The body (<= 8 KB, JSON sent as text/plain or application/json) is re-validated against the
// shared allowlist schema in src/utils/telemetrySchema.js: unknown fields are dropped, the
// error message is reduced to a `kind`, the stack to `fn@file.js:line:col` frames and the
// route to a canonical manifest path. Nothing free-text (messages, hero names, household
// codes, uids, emails, tokens, URL queries or hashes) is ever logged, and nothing is
// forwarded to any third party: the record goes only to this server's structured log
// (Cloud Logging on App Hosting, journald on the Pi). Rate limiting lives in server.js.
import { writeLog } from './logger.js';
import { buildTelemetryRecord } from '../src/utils/telemetrySchema.js';

export const MAX_TELEMETRY_BYTES = 8 * 1024;

const LOG_LEVEL_BY_SEVERITY = { fatal: 'critical', error: 'error', warning: 'warning' };

function parseRawBody(body) {
  if (body == null || Array.isArray(body)) return { errorStatus: 400 };
  let text = null;
  if (Buffer.isBuffer(body)) {
    if (body.byteLength > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    text = body.toString('utf8');
  } else if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    text = body;
  } else if (typeof body === 'object') {
    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    return { data: body };
  } else {
    return { errorStatus: 400 };
  }
  if (!text.trim()) return { errorStatus: 400 };
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { errorStatus: 400 };
  }
}

/**
 * Express / Vite middleware handler for POST /api/telemetry/errors.
 * `deps.log(level, message, fields)` replaces server/logger.js writeLog in tests.
 */
export function handleTelemetryErrorRequest(req, res, deps = {}) {
  const log = typeof deps.log === 'function' ? deps.log : writeLog;
  const parsed = parseRawBody(req.body);
  if (parsed.errorStatus === 413) {
    return res.status(413).json({ ok: false, error: 'Telemetry payload exceeds 8 KB limit.' });
  }
  if (parsed.errorStatus) {
    return res.status(400).json({ ok: false, error: 'Invalid telemetry payload.' });
  }
  const record = buildTelemetryRecord(parsed.data);
  if (!record) {
    return res.status(400).json({ ok: false, error: 'Invalid telemetry payload.' });
  }
  log(LOG_LEVEL_BY_SEVERITY[record.severity] || 'error', 'client_error', { event: 'client_error', ...record });
  return res.status(204).end();
}
