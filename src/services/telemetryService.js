// First-party client error telemetry beacon & reportError helper.
// Sends allowlisted, free-text-free error records (see src/utils/telemetrySchema.js) to this
// app's own server (POST /api/telemetry/errors via serverApiUrl). No third-party crash SDK,
// no error messages, hero names, household codes, uids, emails, tokens, queries or hashes.

import { serverApiUrl } from './serverApi.js';
import { buildTelemetryRecord, classifyErrorMessage, parseStackFrames } from '../utils/telemetrySchema.js';

export const TELEMETRY_ENDPOINT = '/api/telemetry/errors';
export const MAX_EVENTS_PER_MINUTE = 10;
export const DEDUPE_WINDOW_MS = 60 * 1000;
export const MAX_PAYLOAD_BYTES = 8 * 1024;

const recentTimestamps = [];
const recentSignatures = new Map();
let customTransport = null;

function isDevBuild() {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
}

/**
 * Marks a caught error as an expected, benign browser fallback (private-mode storage,
 * autoplay blocks, already-stopped media, ...). The reason must say WHY it is expected
 * (scripts/check_silent_catches.mjs enforces a specific string literal). Nothing is sent;
 * in dev builds the error is logged at debug level so swallowed failures stay visible.
 */
export function ignoreExpectedError(reason, error) {
  if (!isDevBuild() || typeof console === 'undefined') return;
  console.debug(`[expected] ${reason}:`, error);
}

function getReleaseVersion() {
  if (typeof window !== 'undefined' && typeof window.__LITTLE_HEROES_VERSION__ === 'string') {
    return window.__LITTLE_HEROES_VERSION__;
  }
  return 'unknown';
}

function getCurrentPath() {
  if (typeof window === 'undefined' || !window.location) return '/';
  return String(window.location.pathname || '/');
}

function describeError(error) {
  if (error && typeof error === 'object') {
    const message = typeof error.message === 'string'
      ? error.message
      : (typeof error.reason === 'string' ? error.reason : '');
    return {
      name: typeof error.name === 'string' ? error.name : 'Error',
      message,
      stack: typeof error.stack === 'string' ? error.stack : '',
      code: typeof error.code === 'string' ? error.code : undefined,
      status: Number.isInteger(error.status) ? error.status : undefined
    };
  }
  return { name: 'Error', message: typeof error === 'string' ? error : '', stack: '' };
}

/**
 * Builds the allowlisted telemetry payload for an error and context. Only code identifiers
 * survive (component/op/trigger/errorCode); the message becomes a `kind` and the stack
 * becomes file:line:col frames.
 */
export function buildErrorPayload(error, context = {}) {
  const ctx = context && typeof context === 'object' ? context : {};
  const info = describeError(error);
  return buildTelemetryRecord({
    release: ctx.version || getReleaseVersion(),
    route: ctx.route || getCurrentPath(),
    component: ctx.service || ctx.component,
    op: ctx.op || ctx.operation,
    severity: ctx.severity,
    fatal: ctx.fatal === true,
    errorName: info.name,
    kind: classifyErrorMessage(info.message),
    frames: parseStackFrames(info.stack),
    source: ctx.source,
    trigger: ctx.trigger,
    errorCode: ctx.code ?? info.code,
    httpStatus: ctx.status ?? info.status
  });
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
  return [payload.component, payload.op || '', payload.errorName, payload.kind, (payload.frames || [])[0] || ''].join('|');
}

function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function sendPayload(payload) {
  const json = JSON.stringify(payload);
  if (json.length > MAX_PAYLOAD_BYTES) return false;
  const url = serverApiUrl(TELEMETRY_ENDPOINT);

  if (typeof customTransport === 'function') {
    customTransport(url, payload, json);
    return true;
  }

  // text/plain keeps the beacon a CORS "simple" request; the server parses it as JSON.
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const body = typeof Blob !== 'undefined' ? new Blob([json], { type: 'text/plain' }) : json;
      if (navigator.sendBeacon(url, body)) return true;
    } catch (err) {
      ignoreExpectedError('sendBeacon throws in some WebViews; fall back to fetch', err);
    }
  }

  if (typeof globalThis.fetch === 'function') {
    try {
      const req = globalThis.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: json,
        keepalive: true,
        credentials: 'omit'
      });
      if (req && typeof req.catch === 'function') {
        req.catch((err) => ignoreExpectedError('telemetry POST failed (offline or server down)', err));
      }
      return true;
    } catch (err) {
      ignoreExpectedError('fetch threw synchronously (blocked by the browser)', err);
    }
  }
  return false;
}

/**
 * Reports an error to the first-party telemetry endpoint.
 * Rate-limited to 10 events/minute, deduplicated by signature for 60 seconds, skipped while
 * offline. Never throws, even offline or under Node.
 */
export function reportError(error, context = {}) {
  try {
    if (isOffline()) return { sent: false, reason: 'offline' };
    const now = Date.now();
    pruneRateAndDedupe(now);

    const payload = buildErrorPayload(error, context);
    if (!payload) return { sent: false, reason: 'invalid' };
    const sig = makeSignature(payload);

    if (recentSignatures.has(sig)) return { sent: false, reason: 'deduplicated', payload };
    if (recentTimestamps.length >= MAX_EVENTS_PER_MINUTE) return { sent: false, reason: 'rate_limited', payload };

    recentSignatures.set(sig, now);
    recentTimestamps.push(now);

    const sent = sendPayload(payload);
    return { sent, reason: sent ? 'sent' : 'no_transport', payload };
  } catch (err) {
    ignoreExpectedError('telemetry must never break the app', err);
    return { sent: false, reason: 'internal_error' };
  }
}

/**
 * Drains early errors captured in window.__lhErrorQueue by index.html before module boot,
 * and registers window.__lhReportError so later global errors route through reportError().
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
      const result = reportError(
        { name: item.name, message: item.message, stack: item.stack },
        {
          service: 'bootstrap',
          source: item.source,
          route: item.route,
          version: item.version,
          fatal: item.fatal === true
        }
      );
      if (result.sent) flushed++;
    }
    return flushed;
  } catch (err) {
    ignoreExpectedError('telemetry must never break the app', err);
    return 0;
  }
}

/** Test-only hook to reset rate-limit / dedupe state and optionally override transport. */
export function resetTelemetryState({ transport = null } = {}) {
  recentTimestamps.length = 0;
  recentSignatures.clear();
  customTransport = transport;
}
