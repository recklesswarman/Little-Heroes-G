/**
 * server/streamTelemetryService.js
 *
 * Structured telemetry ingestion (POST /api/telemetry/streams), live stream health
 * reporting (GET /api/health/streams), and optional deduplicated ntfy storm alerts.
 *
 * Privacy guardrail: only allowlisted structural telemetry fields are retained or
 * logged; child names, transcripts, and household secrets are stripped.
 */

import { getGeminiLiveStreamStats } from './geminiService.js';
import { sendNtfy, getNtfyConfig } from './ntfyService.js';
import { logger as canonicalLogger } from './logger.js';

export const ALLOWED_TELEMETRY_TYPES = new Set([
  'ws_error',
  'ws_abnormal_close',
  'stream_error',
  'stream_stuck',
  'sync_churn_detected',
  'stream_recovered'
]);

const HIGH_SEVERITY_ALERT_TYPES = new Set([
  'sync_churn_detected',
  'stream_stuck'
]);

const DEFAULT_MAX_BATCH_SIZE = 20;
const DEFAULT_MAX_RECENT_EVENTS = 50;
const DEFAULT_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
// Anyone can post telemetry and the stream name is theirs to choose, so the per-stream cooldown alone
// can't stop a flood of pushes: cap the total per cooldown window, and the number of names counted.
const MAX_ALERTS_PER_WINDOW = 5;
const MAX_TRACKED_STREAMS = 50;

function cleanShortString(value, maxLen = 64) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * Sanitize a single incoming client telemetry event using a strict field allowlist.
 * Drops any PII/secrets (child names, transcripts, household codes, tokens).
 */
export function sanitizeStreamTelemetryEvent(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = cleanShortString(raw.type, 40);
  if (!ALLOWED_TELEMETRY_TYPES.has(type)) return null;

  const severityRaw = cleanShortString(raw.severity, 16).toLowerCase();
  const severity = (severityRaw === 'high' || severityRaw === 'warn' || severityRaw === 'info')
    ? severityRaw
    : (HIGH_SEVERITY_ALERT_TYPES.has(type) ? 'high' : 'warn');

  const out = {
    type,
    severity,
    stream: cleanShortString(raw.stream || (type.startsWith('ws_') ? 'gemini_live_ws' : 'unknown'), 48) || 'unknown',
    receivedAt: new Date(nowMs).toISOString()
  };

  const sessionId = cleanShortString(raw.sessionId, 64);
  if (sessionId) out.sessionId = sessionId;

  const errorCode = cleanShortString(raw.errorCode, 48);
  if (errorCode) out.errorCode = errorCode;

  const reason = cleanShortString(raw.reason, 120);
  if (reason) out.reason = reason;

  const phase = cleanShortString(raw.phase, 24);
  if (phase) out.phase = phase;

  const closeCode = cleanNumber(raw.closeCode ?? raw.code);
  if (closeCode !== undefined) out.closeCode = closeCode;

  const count = cleanNumber(raw.count);
  if (count !== undefined) out.count = count;

  const windowMs = cleanNumber(raw.windowMs);
  if (windowMs !== undefined) out.windowMs = windowMs;

  const ratePerSec = cleanNumber(raw.ratePerSec);
  if (ratePerSec !== undefined) out.ratePerSec = ratePerSec;

  const retries = cleanNumber(raw.retries);
  if (retries !== undefined) out.retries = retries;

  if (typeof raw.wasConnected === 'boolean') {
    out.wasConnected = raw.wasConnected;
  }

  return out;
}

export function createStreamTelemetryService({
  getWsStats = getGeminiLiveStreamStats,
  sendNtfyImpl = sendNtfy,
  getNtfyConfigImpl = getNtfyConfig,
  env = process.env,
  now = () => Date.now(),
  logger = canonicalLogger,
  maxBatchSize = DEFAULT_MAX_BATCH_SIZE,
  maxRecentEvents = DEFAULT_MAX_RECENT_EVENTS,
  alertCooldownMs = DEFAULT_ALERT_COOLDOWN_MS
} = {}) {
  let totalEvents = 0;
  let alertsSent = 0;
  let alertsSuppressed = 0;
  const byType = {
    sync_churn_detected: 0,
    stream_stuck: 0,
    ws_abnormal_close: 0,
    ws_error: 0,
    stream_error: 0,
    stream_recovered: 0
  };
  const byStream = {};
  const recentAnomalies = [];
  const lastAlertByKey = new Map();

  function maybeForwardStormAlert(event, currentNow) {
    if (!HIGH_SEVERITY_ALERT_TYPES.has(event.type) || event.severity !== 'high') {
      return;
    }
    if (String(env?.STREAM_ALERTS_NTFY ?? 'true').toLowerCase() === 'false') {
      return;
    }
    const config = getNtfyConfigImpl(env);
    if (!config?.enabled) return;

    const dedupeKey = `${event.type}:${event.stream}`;
    const lastSent = lastAlertByKey.get(dedupeKey) || 0;
    if (lastSent > 0 && currentNow - lastSent < alertCooldownMs) {
      alertsSuppressed += 1;
      return;
    }

    for (const [key, at] of lastAlertByKey) {
      if (currentNow - at >= alertCooldownMs) lastAlertByKey.delete(key);
    }
    if (lastAlertByKey.size >= MAX_ALERTS_PER_WINDOW) {
      alertsSuppressed += 1;
      return;
    }

    lastAlertByKey.set(dedupeKey, currentNow);
    alertsSent += 1;

    const detail = event.type === 'sync_churn_detected'
      ? `${event.count ?? '?'} snapshots in ${Math.round((event.windowMs || 10_000) / 1000)}s`
      : `circuit open after ${event.retries ?? '?'} retries (${event.errorCode || 'error'})`;

    Promise.resolve(
      sendNtfyImpl('stream_alert', {
        alertType: event.type,
        stream: event.stream,
        detail
      }, { config })
    ).catch((err) => {
      const fields = {
        component: 'stream_telemetry',
        event: 'ntfy_forward_failed',
        error: cleanShortString(err?.message || String(err), 120)
      };
      if (logger === canonicalLogger || typeof logger?.child === 'function') {
        logger.warn('Stream telemetry ntfy forward failed', fields);
      } else {
        logger?.warn?.(JSON.stringify({
          ts: new Date(now()).toISOString(),
          ...fields
        }));
      }
    });
  }

  function ingestEvents(rawEvents) {
    const currentNow = now();
    const capped = rawEvents.slice(0, maxBatchSize);
    const dropped = Math.max(0, rawEvents.length - capped.length);
    const accepted = [];

    for (const raw of capped) {
      const clean = sanitizeStreamTelemetryEvent(raw, currentNow);
      if (!clean) continue;

      totalEvents += 1;
      byType[clean.type] = (byType[clean.type] || 0) + 1;
      const streamKey = Object.hasOwn(byStream, clean.stream) || Object.keys(byStream).length < MAX_TRACKED_STREAMS
        ? clean.stream
        : 'other';
      byStream[streamKey] = (byStream[streamKey] || 0) + 1;
      recentAnomalies.push(clean);
      if (recentAnomalies.length > maxRecentEvents) {
        recentAnomalies.splice(0, recentAnomalies.length - maxRecentEvents);
      }
      accepted.push(clean);

      const fields = {
        component: 'stream_telemetry',
        event: 'client_stream_anomaly',
        ...clean
      };
      if (logger === canonicalLogger || typeof logger?.child === 'function') {
        logger.warn('Client stream anomaly', fields);
      } else {
        logger?.warn?.(JSON.stringify({
          ts: clean.receivedAt,
          ...fields
        }));
      }

      maybeForwardStormAlert(clean, currentNow);
    }

    return { accepted: accepted.length, dropped };
  }

  function handleIngest(req, res) {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!body || !Array.isArray(body.events)) {
      return res.status(400).json({ ok: false, error: 'Expected JSON body with an events array.' });
    }
    if (body.events.length === 0) {
      return res.status(200).json({ ok: true, accepted: 0, dropped: 0 });
    }
    const result = ingestEvents(body.events);
    return res.status(202).json({ ok: true, ...result });
  }

  function getHealthSnapshot() {
    return {
      ok: true,
      timestamp: new Date(now()).toISOString(),
      websocket: getWsStats(),
      anomalies: {
        total: totalEvents,
        byType: { ...byType },
        byStream: { ...byStream },
        recentCount: recentAnomalies.length,
        // This endpoint is public: session ids and free-text reasons stay in the server log.
        recent: recentAnomalies.slice(-20).map(({ sessionId, reason, ...event }) => event)
      },
      alerts: {
        sent: alertsSent,
        suppressed: alertsSuppressed
      }
    };
  }

  function handleHealth(req, res) {
    return res.status(200).json(getHealthSnapshot());
  }

  function reset() {
    totalEvents = 0;
    alertsSent = 0;
    alertsSuppressed = 0;
    for (const key of Object.keys(byType)) byType[key] = 0;
    for (const key of Object.keys(byStream)) delete byStream[key];
    recentAnomalies.length = 0;
    lastAlertByKey.clear();
  }

  return {
    ingestEvents,
    handleIngest,
    handleHealth,
    getHealthSnapshot,
    reset
  };
}

export const streamTelemetryService = createStreamTelemetryService();
