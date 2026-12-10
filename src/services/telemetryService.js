// First-party client error telemetry beacon & reportError helper.
// Routes client exceptions to POST /api/telemetry/errors (App Hosting, Pi, or static mirrors
// via serverApiUrl) without third-party crash SDKs or child PII exposure.

import { serverApiUrl } from './serverApi.js';

export const TELEMETRY_ENDPOINT = '/api/telemetry/errors';
export const MAX_EVENTS_PER_MINUTE = 10;
export const DEDUPE_WINDOW_MS = 60 * 1000;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_STACK_LENGTH = 1500;
export const MAX_PAYLOAD_BYTES = 8 * 1024;

const ALLOWED_CONTEXT_KEYS = new Set([
  'service',
  'component',
  'op',
  'operation',
  'severity',
  'route',
  'fatal',
  'source',
  'code',
  'status',
  'trigger'
]);

const recentTimestamps = [];
const recentSignatures = new Map();
let customTransport = null;

/**
 * Named no-op helper for benign, expected browser fallbacks (e.g., private-mode storage,
 * audio autoplay blocks, already-stopped media) so silent catches stay explicit and auditable.
 */
export function ignoreExpectedError(_reason, _error) {
  // Intentionally ignored expected fallback.
}

/**
 * Redacts potential secrets, tokens, PINs, emails, and household sync codes from strings.
 */
export function sanitizeTelemetryString(value, maxLen = MAX_MESSAGE_LENGTH) {
  if (value === undefined || value === null) return '';
  let str = String(value);
  // Strip control chars except newlines/tabs in stacks
  str = str.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  // Redact Bearer / JWT / Google API keys / publish tokens
  str = str.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  str = str.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, '[REDACTED_JWT]');
  str = str.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]');
  str = str.replace(/\btk_[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_TOKEN]');
  // Redact key=value / key:value secrets (pin, syncCode, token, auth, password, secret, email, kidName, childName)
  str = str.replace(/\b(sync[_-]?code|household[_-]?code|parent[_-]?pin|pin|token|auth(?:orization)?|api[_-]?key|password|secret|kid[_-]?name|child[_-]?name)\s*([:=])\s*['"]?[^\s,'"&;)}\]]+['"]?/gi, '$1$2[REDACTED]');
  // Redact typical household sync codes like HERO-1234, SYNC-ABCD, FAM-1234
  str = str.replace(/\b(?:HERO|SYNC|FAM|LH)-[A-Z0-9]{4,12}\b/gi, '[REDACTED_SYNC_CODE]');
  // Redact email addresses
  str = str.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]');
  // Redact query strings on URLs
  str = str.replace(/(https?:\/\/[^\s?#]+)\?[^\s#)]+/gi, '$1?[REDACTED]');
  if (str.length > maxLen) {
    return `${str.slice(0, Math.max(0, maxLen - 3))}...`;
  }
  return str;
}

function getSafeRoute(overrideRoute) {
  if (typeof overrideRoute === 'string' && overrideRoute.trim()) {
    const clean = overrideRoute.split('?')[0].trim();
    return sanitizeTelemetryString(clean, 160) || '/';
  }
  if (typeof window === 'undefined' || !window.location) return '/';
  const pathname = String(window.location.pathname || '/').split('?')[0];
  const rawHash = String(window.location.hash || '').split('?')[0];
  const combined = rawHash ? `${pathname}${rawHash}` : pathname;
  return sanitizeTelemetryString(combined, 160) || '/';
}

function getReleaseVersion() {
  if (typeof window !== 'undefined' && typeof window.__LITTLE_HEROES_VERSION__ === 'string' && window.__LITTLE_HEROES_VERSION__.trim()) {
    return sanitizeTelemetryString(window.__LITTLE_HEROES_VERSION__.trim(), 64);
  }
  return 'unknown';
}

function normalizeError(error) {
  if (error instanceof Error) {
    return {
      name: sanitizeTelemetryString(error.name || 'Error', 80) || 'Error',
      message: sanitizeTelemetryString(error.message || String(error), MAX_MESSAGE_LENGTH) || 'Unknown error',
      stack: sanitizeTelemetryString(error.stack || '', MAX_STACK_LENGTH)
    };
  }
  if (error && typeof error === 'object') {
    const name = typeof error.name === 'string' ? error.name : 'Error';
    const msg = typeof error.message === 'string'
      ? error.message
      : (typeof error.reason === 'string' ? error.reason : String(error));
    const stack = typeof error.stack === 'string' ? error.stack : '';
    return {
      name: sanitizeTelemetryString(name, 80) || 'Error',
      message: sanitizeTelemetryString(msg, MAX_MESSAGE_LENGTH) || 'Unknown error',
      stack: sanitizeTelemetryString(stack, MAX_STACK_LENGTH)
    };
  }
  return {
    name: 'Error',
    message: sanitizeTelemetryString(error || 'Unknown error', MAX_MESSAGE_LENGTH) || 'Unknown error',
    stack: ''
  };
}

/**
 * Builds a sanitized, PII-free telemetry payload for an error and context.
 */
export function buildErrorPayload(error, context = {}) {
  const ctx = context && typeof context === 'object' ? context : {};
  const normalized = normalizeError(error);
  const service = sanitizeTelemetryString(ctx.service || ctx.component || 'app', 80) || 'app';
  const op = sanitizeTelemetryString(ctx.op || ctx.operation || '', 120);
  const fatal = Boolean(ctx.fatal || ctx.severity === 'fatal');
  const rawSeverity = String(ctx.severity || (fatal ? 'fatal' : 'error')).toLowerCase();
  const severity = (rawSeverity === 'fatal' || rawSeverity === 'warning' || rawSeverity === 'error')
    ? rawSeverity
    : 'error';

  const payload = {
    version: sanitizeTelemetryString(ctx.version || getReleaseVersion(), 64) || 'unknown',
    route: getSafeRoute(ctx.route),
    service,
    severity,
    fatal,
    name: normalized.name,
    message: normalized.message,
    stack: normalized.stack,
    timestamp: typeof ctx.timestamp === 'string' ? ctx.timestamp : new Date().toISOString()
  };

  if (op) payload.op = op;
  for (const key of ALLOWED_CONTEXT_KEYS) {
    if (key in payload || ctx[key] === undefined || ctx[key] === null) continue;
    if (key === 'component' || key === 'operation') continue;
    const val = ctx[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      payload[key] = typeof val === 'string' ? sanitizeTelemetryString(val, 120) : val;
    }
  }
  return payload;
}

function pruneRateAndDedupe(now) {
  const cutoff = now - DEDUPE_WINDOW_MS;
  while (recentTimestamps.length > 0 && recentTimestamps[0] < cutoff) {
    recentTimestamps.shift();
  }
  for (const [sig, ts] of recentSignatures.entries()) {
    if (ts < cutoff) recentSignatures.delete(sig);
  }
}

function makeSignature(payload) {
  return `${payload.service}|${payload.op || ''}|${payload.name}|${payload.message.slice(0, 120)}`;
}

function sendPayload(payload) {
  let json = JSON.stringify(payload);
  // Keep well under the 8 KB server payload limit
  if (json.length > MAX_PAYLOAD_BYTES - 256) {
    const trimmed = { ...payload, stack: payload.stack ? payload.stack.slice(0, 512) : '' };
    json = JSON.stringify(trimmed);
  }

  const url = serverApiUrl(TELEMETRY_ENDPOINT);

  if (typeof customTransport === 'function') {
    customTransport(url, payload, json);
    return true;
  }

  // Prefer navigator.sendBeacon when available (non-blocking, survives page unload)
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const body = typeof Blob !== 'undefined'
        ? new Blob([json], { type: 'application/json' })
        : json;
      if (navigator.sendBeacon(url, body)) {
        return true;
      }
    } catch (err) {
      ignoreExpectedError('telemetry_send_beacon_fallback', err);
    }
  }

  // Fallback to fetch with keepalive
  if (typeof globalThis.fetch === 'function') {
    try {
      const req = globalThis.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
        keepalive: true
      });
      if (req && typeof req.catch === 'function') {
        req.catch((err) => ignoreExpectedError('telemetry_fetch_offline', err));
      }
      return true;
    } catch (err) {
      ignoreExpectedError('telemetry_fetch_sync_throw', err);
    }
  }

  return false;
}

/**
 * Reports an error to the first-party telemetry endpoint.
 * Rate-limited to 10 events/minute and deduplicated by signature within 60 seconds.
 * Guaranteed never to throw, even when offline or in headless/Node environments.
 */
export function reportError(error, context = {}) {
  try {
    const now = Date.now();
    pruneRateAndDedupe(now);

    const payload = buildErrorPayload(error, context);
    const sig = makeSignature(payload);

    if (recentSignatures.has(sig)) {
      return { sent: false, reason: 'deduplicated', payload };
    }
    if (recentTimestamps.length >= MAX_EVENTS_PER_MINUTE) {
      return { sent: false, reason: 'rate_limited', payload };
    }

    recentSignatures.set(sig, now);
    recentTimestamps.push(now);

    const sent = sendPayload(payload);
    return { sent, reason: sent ? 'sent' : 'no_transport', payload };
  } catch (err) {
    ignoreExpectedError('telemetry_report_internal', err);
    return { sent: false, reason: 'internal_error' };
  }
}

/**
 * Drains early errors captured in window.__lhErrorQueue by index.html before module boot,
 * and registers window.__lhReportError so subsequent global errors route through reportError().
 */
export function flushQueuedErrors() {
  try {
    if (typeof window === 'undefined') return 0;
    window.__lhReportError = reportError;
    const queue = Array.isArray(window.__lhErrorQueue) ? window.__lhErrorQueue : [];
    if (queue.length === 0) return 0;
    const items = queue.splice(0, queue.length);
    let flushed = 0;
    for (const item of items) {
      if (!item || item.sent) continue;
      const errObj = {
        name: item.name || 'Error',
        message: item.message || 'Boot error',
        stack: item.stack || ''
      };
      const result = reportError(errObj, {
        service: item.service || 'bootstrap',
        op: item.source || 'window.error',
        route: item.route,
        version: item.version,
        fatal: Boolean(item.fatal),
        severity: item.fatal ? 'fatal' : 'error',
        timestamp: item.timestamp
      });
      if (result.sent) flushed++;
    }
    return flushed;
  } catch (err) {
    ignoreExpectedError('telemetry_flush_queue', err);
    return 0;
  }
}

/** Test-only hook to reset rate-limit / dedupe state and optionally override transport. */
export function resetTelemetryState({ transport = null } = {}) {
  recentTimestamps.length = 0;
  recentSignatures.clear();
  customTransport = transport;
}
