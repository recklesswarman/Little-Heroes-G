// First-party client error telemetry ingestion endpoint: POST /api/telemetry/errors.
// Validates payload size (<= 8 KB), strips PII/secrets, writes structured JSON to stdout
// for Cloud Logging on Firebase App Hosting, and forwards deduplicated/rate-limited
// fatal crash and ledger failure alerts via server/ntfyService.js.

import { getNtfyConfig, sendOpsAlert } from './ntfyService.js';

export const MAX_TELEMETRY_BYTES = 8 * 1024;
const ALERT_DEDUPE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes per unique signature
const ALERT_RATE_WINDOW_MS = 10 * 60 * 1000;   // 10 minutes global alert window
const ALERT_MAX_PER_WINDOW = 5;

const LEDGER_COMPONENTS = new Set(['ledgerStoreBridge', 'ledgerClient', 'ledger']);

const recentAlertSignatures = new Map();
const recentAlertTimestamps = [];

function cleanString(value, maxLen) {
  if (value === undefined || value === null) return '';
  let str = String(value);
  str = str.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  // Defense-in-depth PII / secret redaction on server
  str = str.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  str = str.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, '[REDACTED_JWT]');
  str = str.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]');
  str = str.replace(/\btk_[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_TOKEN]');
  str = str.replace(/\b(sync[_-]?code|household[_-]?code|parent[_-]?pin|pin|token|auth(?:orization)?|api[_-]?key|password|secret|kid[_-]?name|child[_-]?name)\s*([:=])\s*['"]?[^\s,'"&;)}\]]+['"]?/gi, '$1$2[REDACTED]');
  str = str.replace(/\b(?:HERO|SYNC|FAM|LH)-[A-Z0-9]{4,12}\b/gi, '[REDACTED_SYNC_CODE]');
  str = str.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]');
  str = str.replace(/(https?:\/\/[^\s?#]+)\?[^\s#)]+/gi, '$1?[REDACTED]');
  str = str.trim();
  if (str.length > maxLen) {
    return `${str.slice(0, Math.max(0, maxLen - 3))}...`;
  }
  return str;
}

function mapCloudLoggingSeverity(rawSeverity, fatal) {
  if (fatal) return 'CRITICAL';
  const s = String(rawSeverity || 'error').toLowerCase();
  if (s === 'fatal' || s === 'critical') return 'CRITICAL';
  if (s === 'warning' || s === 'warn') return 'WARNING';
  return 'ERROR';
}

/**
 * Validates and normalizes an incoming client telemetry event into a PII-free
 * Cloud Logging structured record. Returns null if the payload is not a valid object
 * or lacks a message/name.
 */
export function sanitizeServerTelemetryEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const message = cleanString(raw.message, 500);
  const errorName = cleanString(raw.name || raw.errorName || 'Error', 80) || 'Error';
  if (!message && !raw.name && !raw.errorName) return null;

  const fatal = Boolean(raw.fatal || String(raw.severity || '').toLowerCase() === 'fatal');
  const component = cleanString(raw.service || raw.component || 'app', 80) || 'app';
  const operation = cleanString(raw.op || raw.operation || '', 120);
  const release = cleanString(raw.version || raw.release || 'unknown', 64) || 'unknown';
  const route = cleanString(String(raw.route || '/').split('?')[0], 160) || '/';
  const stack = cleanString(raw.stack || '', 1500);
  const code = cleanString(raw.code || '', 64);

  const record = {
    severity: mapCloudLoggingSeverity(raw.severity, fatal),
    event: 'client_error',
    release,
    component,
    route,
    errorName,
    message: message || errorName,
    fatal,
    timestamp: new Date().toISOString()
  };

  if (operation) record.operation = operation;
  if (stack) record.stack = stack;
  if (code) record.code = code;

  return record;
}

function shouldForwardToNtfy(record, now) {
  const isFatal = record.fatal || record.severity === 'CRITICAL';
  const isLedger = LEDGER_COMPONENTS.has(record.component);
  if (!isFatal && !isLedger) return { forward: false, reason: 'non_alertable' };

  // Prune expired entries
  const dedupeCutoff = now - ALERT_DEDUPE_WINDOW_MS;
  for (const [sig, ts] of recentAlertSignatures.entries()) {
    if (ts < dedupeCutoff) recentAlertSignatures.delete(sig);
  }
  const rateCutoff = now - ALERT_RATE_WINDOW_MS;
  while (recentAlertTimestamps.length > 0 && recentAlertTimestamps[0] < rateCutoff) {
    recentAlertTimestamps.shift();
  }

  const sig = `${record.component}|${record.operation || ''}|${record.errorName}|${record.message.slice(0, 100)}`;
  if (recentAlertSignatures.has(sig)) {
    return { forward: false, reason: 'deduplicated' };
  }
  if (recentAlertTimestamps.length >= ALERT_MAX_PER_WINDOW) {
    return { forward: false, reason: 'rate_limited' };
  }

  recentAlertSignatures.set(sig, now);
  recentAlertTimestamps.push(now);
  return { forward: true, isFatal, isLedger };
}

function parseRawBody(body) {
  if (body == null || Array.isArray(body)) {
    return { errorStatus: 400 };
  }
  if (Buffer.isBuffer(body)) {
    if (body.byteLength > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    const text = body.toString('utf8').trim();
    if (!text) return { errorStatus: 400 };
    try {
      return { data: JSON.parse(text) };
    } catch {
      return { errorStatus: 400 };
    }
  }
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    if (!body.trim()) return { errorStatus: 400 };
    try {
      return { data: JSON.parse(body) };
    } catch {
      return { errorStatus: 400 };
    }
  }
  if (typeof body === 'object') {
    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_TELEMETRY_BYTES) return { errorStatus: 413 };
    return { data: body };
  }
  return { errorStatus: 400 };
}

/**
 * Express / Vite middleware handler for POST /api/telemetry/errors.
 */
export function handleTelemetryErrorRequest(req, res, deps = {}) {
  const logger = deps.logger || console.log;
  const ntfyConfig = deps.ntfyConfig || getNtfyConfig();
  const sendAlertImpl = deps.sendOpsAlert || sendOpsAlert;
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();

  const parsed = parseRawBody(req.body);
  if (parsed.errorStatus === 413) {
    return res.status(413).json({ ok: false, error: 'Telemetry payload exceeds 8 KB limit.' });
  }
  if (parsed.errorStatus === 400) {
    return res.status(400).json({ ok: false, error: 'Invalid telemetry JSON payload.' });
  }

  const record = sanitizeServerTelemetryEvent(parsed.data);
  if (!record) {
    return res.status(400).json({ ok: false, error: 'Invalid telemetry event fields.' });
  }

  // Emit structured JSON to stdout for Cloud Logging indexing on Firebase App Hosting
  logger(JSON.stringify(record));

  // Forward deduplicated, rate-limited fatal crash & ledger failure alerts via ntfy (non-blocking)
  if (ntfyConfig.enabled) {
    const decision = shouldForwardToNtfy(record, now);
    if (decision.forward) {
      const title = decision.isFatal
        ? `Fatal client crash (${record.release})`
        : `Ledger failure (${record.release})`;
      const opPart = record.operation ? `.${record.operation}` : '';
      const msg = `[${record.component}${opPart}] ${record.errorName}: ${record.message} (route: ${record.route})`;
      Promise.resolve(
        sendAlertImpl(
          { title, message: msg, priority: decision.isFatal ? '5' : '4', tags: decision.isFatal ? 'rotating_light' : 'warning' },
          { config: ntfyConfig, fetchImpl: deps.fetchImpl }
        )
      ).catch(() => {
        // Alert delivery is best-effort and must never fail telemetry ingestion
      });
    }
  }

  return res.status(204).end();
}

/** Test-only helper to clear alert deduplication and rate-limit state. */
export function resetTelemetryServerState() {
  recentAlertSignatures.clear();
  recentAlertTimestamps.length = 0;
}
