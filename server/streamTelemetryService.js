/**
 * server/streamTelemetryService.js
 *
 * Fleet-wide Firestore-backed stream telemetry hub (POST /api/telemetry/streams),
 * dynamic stream health reporting (GET /api/health/streams), atomic multi-instance
 * ntfy storm alert cooldown leases, and proactive daily Firestore quota warnings.
 *
 * Privacy guardrail: only allowlisted structural telemetry fields are retained,
 * persisted, or logged; child names, transcripts, and household codes are stripped.
 */

import { timingSafeEqual } from 'node:crypto';
import { DOMAIN_SUBCOLLECTIONS } from '../shared/domainSync.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb, getTelemetryAdminDb } from './adminFirestore.js';
import { extractHouseholdCode, verifyHouseholdMemberRequest } from './householdMemberAuth.js';
import { ensureWebSocketLoaded, getGeminiLiveStreamStats } from './geminiService.js';
import { sendNtfy, getNtfyConfig } from './ntfyService.js';
import { logger as serverLogger } from './logger.js';

export const TELEMETRY_COLLECTION = 'ops_telemetry';
export const SUMMARY_DOC_ID = 'stream_summary';

export const ALLOWED_TELEMETRY_TYPES = new Set([
  'ws_error',
  'ws_abnormal_close',
  'stream_error',
  'stream_stuck',
  'sync_churn_detected',
  'stream_recovered',
  'firestore_quota_delta'
]);

export const ALLOWED_TELEMETRY_STREAMS = new Set([
  'wallets',
  'heroes',
  'household',
  'approval_requests',
  'inventory',
  'members',
  ...DOMAIN_SUBCOLLECTIONS,
  'gemini_live_ws',
  'firestore_quota'
]);

const HIGH_SEVERITY_ALERT_TYPES = new Set([
  'sync_churn_detected',
  'stream_stuck'
]);

const WS_MONOTONIC_FIELDS = [
  'totalConnections',
  'totalClosed',
  'totalHeartbeatTimeouts',
  'totalPreReadyFailures',
  'totalUpstreamErrors',
  'totalMessagesIn',
  'totalMessagesOut'
];

const QUOTA_WARNING_THRESHOLDS = [70, 85];

const DEFAULT_MAX_BATCH_SIZE = 20;
const DEFAULT_MAX_RECENT_EVENTS = 50;
const DEFAULT_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const DEFAULT_QUOTA_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DEFAULT_QUOTA_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_CONSECUTIVE_FLUSH_FAILURES = 3;
const DEFAULT_FLUSH_INTERVAL_MS = 30 * 1000;
const DEFAULT_HEALTH_WINDOW_MS = 5 * 60 * 1000;

const NON_RETRYABLE_FLUSH_ERROR_CODES = new Set([
  3, '3', 'invalid-argument',
  7, '7', 'permission-denied',
  9, '9', 'failed-precondition',
  11, '11', 'out-of-range'
]);
const NON_RETRYABLE_FLUSH_ERROR_PATTERN = /maximum\s+size|exceeds\s+the\s+maximum|too\s+large|1\s*mib|1048576|invalid\s+argument|invalid\s+document/i;

function isNonRetryableFlushError(err) {
  if (!err) return false;
  const code = err.code;
  if (code !== undefined) {
    if (NON_RETRYABLE_FLUSH_ERROR_CODES.has(code)) return true;
    if (typeof code === 'string' && NON_RETRYABLE_FLUSH_ERROR_CODES.has(code.toLowerCase())) return true;
  }
  return NON_RETRYABLE_FLUSH_ERROR_PATTERN.test(String(err.message || err));
}
const DEFAULT_DEGRADED_CHURN_THRESHOLD = 3;
const DEFAULT_DEGRADED_STUCK_THRESHOLD = 3;
const DEFAULT_DAILY_READ_LIMIT = 50_000;
const DEFAULT_DAILY_WRITE_LIMIT = 20_000;
const MAX_ALERTS_PER_WINDOW = 5;
const DEFAULT_MAX_ALERT_QUEUE_SIZE = 100;
const DEFAULT_ALERT_DISPATCH_CONCURRENCY = 4;
const DEFAULT_QUOTA_CHECK_CONCURRENCY = 4;
const DEFAULT_STOP_DRAIN_TIMEOUT_MS = 4_000;
export const MAX_SINGLE_QUOTA_DELTA = 1_000;
const DEFAULT_UID_RATE_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX_REQUESTS_PER_UID_PER_WINDOW = 20;
const DEFAULT_MAX_QUOTA_READS_PER_UID_PER_WINDOW = 2_000;
const DEFAULT_MAX_QUOTA_WRITES_PER_UID_PER_WINDOW = 1_000;
const DEFAULT_MAX_HIGH_SEVERITY_PER_UID_PER_WINDOW = 10;
const MAX_TRACKED_UIDS = 1_000;

function cleanShortString(value, maxLen = 64) {
  if (typeof value !== 'string') return '';
  const stripped = Array.from(value, (ch) => {
    const code = ch.charCodeAt(0);
    return (code <= 0x1f || code === 0x7f) ? ' ' : ch;
  }).join('');
  return stripped.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function cleanNonNegativeInt(value, max = MAX_SINGLE_QUOTA_DELTA) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(max, Math.floor(num));
}

function utcDateKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function minuteBucketKey(nowMs) {
  return String(Math.floor(nowMs / 60_000));
}

function safeDocIdPart(value) {
  return String(value || '')
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 96) || 'unknown';
}

/**
 * Linear-time Bearer token extractor (avoids polynomial regexes).
 */
export function readBearerToken(req) {
  const raw = req?.headers?.authorization;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.length < 8) return '';
  if (trimmed.slice(0, 7).toLowerCase() !== 'bearer ') return '';
  return trimmed.slice(7).trim();
}

function tokenMatches(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function defaultStreamForType(type) {
  if (typeof type === 'string' && type.startsWith('ws_')) return 'gemini_live_ws';
  if (type === 'firestore_quota_delta') return 'firestore_quota';
  return '';
}

function resolveRawStream(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const type = cleanShortString(raw.type, 40);
  const explicit = cleanShortString(raw.stream, 48);
  return explicit || defaultStreamForType(type);
}

/**
 * Sanitize a single incoming client telemetry event using a strict field and stream allowlist.
 * Drops any PII/secrets (child names, transcripts, household codes, tokens).
 */
export function sanitizeStreamTelemetryEvent(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = cleanShortString(raw.type, 40);
  if (!ALLOWED_TELEMETRY_TYPES.has(type)) return null;

  const stream = resolveRawStream(raw);
  if (!ALLOWED_TELEMETRY_STREAMS.has(stream)) return null;

  const severityRaw = cleanShortString(raw.severity, 16).toLowerCase();
  const severity = (severityRaw === 'high' || severityRaw === 'warn' || severityRaw === 'info')
    ? severityRaw
    : (HIGH_SEVERITY_ALERT_TYPES.has(type) ? 'high' : (type === 'firestore_quota_delta' ? 'info' : 'warn'));

  const out = {
    type,
    severity,
    stream,
    receivedAt: new Date(nowMs).toISOString()
  };

  if (type === 'firestore_quota_delta') {
    out.reads = cleanNonNegativeInt(raw.reads);
    out.writes = cleanNonNegativeInt(raw.writes);
    return out;
  }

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

function toPublicAnomaly(event) {
  const publicEvent = { ...event };
  delete publicEvent.sessionId;
  delete publicEvent.reason;
  return publicEvent;
}

function parsePositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function emptyPendingDeltas() {
  return {
    totalEvents: 0,
    alertsSent: 0,
    alertsSuppressed: 0,
    byType: {},
    byStream: {},
    windowBuckets: {},
    recentAnomalies: [],
    quotaByDate: {}
  };
}

function createZeroWsCounters() {
  const out = {};
  for (const field of WS_MONOTONIC_FIELDS) out[field] = 0;
  return out;
}

async function runWithConcurrency(items, concurrency, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createStreamTelemetryService({
  getWsStats = getGeminiLiveStreamStats,
  sendNtfyImpl = sendNtfy,
  getNtfyConfigImpl = getNtfyConfig,
  getAdminDbImpl,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getMemberCheckAdminDbImpl = null,
  verifyIdTokenImpl = null,
  authorizeMember = null,
  fieldValueImpl = null,
  timestampImpl = null,
  env = process.env,
  now = () => Date.now(),
  logger = serverLogger,
  collectionName = TELEMETRY_COLLECTION,
  maxBatchSize = DEFAULT_MAX_BATCH_SIZE,
  maxRecentEvents = DEFAULT_MAX_RECENT_EVENTS,
  alertCooldownMs = DEFAULT_ALERT_COOLDOWN_MS,
  quotaAlertCooldownMs = DEFAULT_QUOTA_ALERT_COOLDOWN_MS,
  quotaTtlMs = DEFAULT_QUOTA_TTL_MS,
  maxConsecutiveFlushFailures = DEFAULT_MAX_CONSECUTIVE_FLUSH_FAILURES,
  flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
  healthWindowMs = DEFAULT_HEALTH_WINDOW_MS,
  degradedChurnThreshold = parsePositiveInt(env?.STREAM_HEALTH_CHURN_THRESHOLD, DEFAULT_DEGRADED_CHURN_THRESHOLD),
  degradedStuckThreshold = parsePositiveInt(env?.STREAM_HEALTH_STUCK_THRESHOLD, DEFAULT_DEGRADED_STUCK_THRESHOLD),
  dailyReadLimit = parsePositiveInt(env?.FIRESTORE_DAILY_READ_LIMIT, DEFAULT_DAILY_READ_LIMIT),
  dailyWriteLimit = parsePositiveInt(env?.FIRESTORE_DAILY_WRITE_LIMIT, DEFAULT_DAILY_WRITE_LIMIT),
  uidRateWindowMs = DEFAULT_UID_RATE_WINDOW_MS,
  maxRequestsPerUidPerWindow = DEFAULT_MAX_REQUESTS_PER_UID_PER_WINDOW,
  maxQuotaReadsPerUidPerWindow = DEFAULT_MAX_QUOTA_READS_PER_UID_PER_WINDOW,
  maxQuotaWritesPerUidPerWindow = DEFAULT_MAX_QUOTA_WRITES_PER_UID_PER_WINDOW,
  maxHighSeverityPerUidPerWindow = DEFAULT_MAX_HIGH_SEVERITY_PER_UID_PER_WINDOW,
  maxAlertQueueSize = DEFAULT_MAX_ALERT_QUEUE_SIZE,
  alertDispatchConcurrency = DEFAULT_ALERT_DISPATCH_CONCURRENCY,
  quotaCheckConcurrency = DEFAULT_QUOTA_CHECK_CONCURRENCY,
  stopDrainTimeoutMs = DEFAULT_STOP_DRAIN_TIMEOUT_MS,
  autoStartFlushTimer = true
} = {}) {
  const resolveDb = async () => {
    try {
      return typeof getAdminDbImpl === 'function'
        ? await getAdminDbImpl(env)
        : await getTelemetryAdminDb(env);
    } catch {
      return null;
    }
  };

  const resolveMemberCheckDb = typeof getMemberCheckAdminDbImpl === 'function'
    ? getMemberCheckAdminDbImpl
    : (typeof getAdminDbImpl === 'function' ? getAdminDbImpl : getMemberCheckAdminDb);

  let cachedFieldValue = fieldValueImpl;
  const resolveFieldValue = async () => {
    if (cachedFieldValue) return cachedFieldValue;
    try {
      const mod = await import('firebase-admin/firestore');
      cachedFieldValue = mod.FieldValue || null;
      return cachedFieldValue;
    } catch {
      return null;
    }
  };

  let cachedTimestamp = timestampImpl;
  const resolveTimestamp = async () => {
    if (cachedTimestamp) return cachedTimestamp;
    try {
      const mod = await import('firebase-admin/firestore');
      cachedTimestamp = mod.Timestamp || null;
      return cachedTimestamp;
    } catch {
      return null;
    }
  };

  async function makeExpireAt(ms) {
    const Ts = await resolveTimestamp();
    if (Ts && typeof Ts.fromMillis === 'function') {
      return Ts.fromMillis(ms);
    }
    return new Date(ms);
  }

  async function checkMember(req, rawHouseholdCode) {
    if (typeof authorizeMember === 'function') {
      return authorizeMember(req, rawHouseholdCode);
    }
    return verifyHouseholdMemberRequest(req, rawHouseholdCode, {
      env,
      getAdminAuthImpl,
      getAdminDbImpl: resolveMemberCheckDb,
      verifyIdTokenImpl,
      eventPrefix: 'stream_telemetry_auth',
      serviceName: 'Stream telemetry'
    });
  }

  // Per-UID rolling window state (in-memory only; never persisted or exposed)
  const uidWindows = new Map();

  function getOrCreateUidWindow(uid, currentNow) {
    if (uidWindows.size >= MAX_TRACKED_UIDS && !uidWindows.has(uid)) {
      const cutoff = currentNow - Math.max(uidRateWindowMs, healthWindowMs);
      for (const [key, entry] of uidWindows) {
        if (entry.lastSeenAt < cutoff) uidWindows.delete(key);
      }
      if (uidWindows.size >= MAX_TRACKED_UIDS) {
        const oldestKey = uidWindows.keys().next().value;
        if (oldestKey !== undefined) uidWindows.delete(oldestKey);
      }
    }
    let entry = uidWindows.get(uid);
    if (!entry) {
      entry = {
        rateWindowStart: currentNow,
        requests: 0,
        quotaReads: 0,
        quotaWrites: 0,
        stormWindowStart: currentNow,
        highSeverityCount: 0,
        lastSeenAt: currentNow
      };
      uidWindows.set(uid, entry);
    }
    if (currentNow - entry.rateWindowStart >= uidRateWindowMs) {
      entry.rateWindowStart = currentNow;
      entry.requests = 0;
      entry.quotaReads = 0;
      entry.quotaWrites = 0;
    }
    if (currentNow - entry.stormWindowStart >= healthWindowMs) {
      entry.stormWindowStart = currentNow;
      entry.highSeverityCount = 0;
    }
    entry.lastSeenAt = currentNow;
    return entry;
  }

  function consumeUidRequestSlot(uid, currentNow) {
    if (!uid || maxRequestsPerUidPerWindow <= 0) return true;
    const entry = getOrCreateUidWindow(uid, currentNow);
    if (entry.requests >= maxRequestsPerUidPerWindow) {
      return false;
    }
    entry.requests += 1;
    return true;
  }

  function clampUidQuotaDelta(uid, reads, writes, currentNow) {
    if (!uid) return { reads, writes };
    const entry = getOrCreateUidWindow(uid, currentNow);
    const remainingReads = Math.max(0, maxQuotaReadsPerUidPerWindow - entry.quotaReads);
    const remainingWrites = Math.max(0, maxQuotaWritesPerUidPerWindow - entry.quotaWrites);
    const allowedReads = Math.min(reads, remainingReads);
    const allowedWrites = Math.min(writes, remainingWrites);
    entry.quotaReads += allowedReads;
    entry.quotaWrites += allowedWrites;
    return { reads: allowedReads, writes: allowedWrites };
  }

  function consumeUidHighSeveritySlot(uid, currentNow) {
    if (!uid || maxHighSeverityPerUidPerWindow <= 0) return true;
    const entry = getOrCreateUidWindow(uid, currentNow);
    if (entry.highSeverityCount >= maxHighSeverityPerUidPerWindow) {
      return false;
    }
    entry.highSeverityCount += 1;
    return true;
  }

  // Process-local state (also serves as fallback when Admin Firestore is unavailable)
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
  const localWindowBuckets = {};
  const localQuotaByDate = {};
  const lastAlertByKey = new Map();

  // Unflushed delta buffer for periodic/immediate Firestore persistence
  let pending = emptyPendingDeltas();
  let inFlightSnapshot = null;
  let inFlightWsDeltas = null;
  let lastFlushedWs = createZeroWsCounters();
  let consecutiveFlushFailures = 0;
  let flushTimer = null;
  let flushInFlight = null;
  let trailingFlushScheduled = false;
  let flushMicrotaskScheduled = false;

  // Bounded background alert dispatcher & async task tracking
  const alertQueue = [];
  const queuedAlertKeys = new Set();
  let activeAlertWorkers = 0;
  let alertPumpScheduled = false;
  const activeBackgroundTasks = new Set();
  const drainWaiters = new Set();

  function hasActiveBackgroundWork() {
    return (
      alertQueue.length > 0 ||
      activeAlertWorkers > 0 ||
      alertPumpScheduled ||
      activeBackgroundTasks.size > 0 ||
      flushInFlight !== null ||
      trailingFlushScheduled ||
      flushMicrotaskScheduled
    );
  }

  function notifyDrainWaitersIfIdle() {
    if (!hasActiveBackgroundWork() && drainWaiters.size > 0) {
      for (const resolve of drainWaiters) {
        resolve();
      }
      drainWaiters.clear();
    }
  }

  function trackBackgroundTask(promise) {
    activeBackgroundTasks.add(promise);
    promise.finally(() => {
      activeBackgroundTasks.delete(promise);
      notifyDrainWaitersIfIdle();
    });
    return promise;
  }

  function isStormAlertDispatchEnabled() {
    if (String(env?.STREAM_ALERTS_NTFY ?? 'true').toLowerCase() === 'false') {
      return false;
    }
    const config = getNtfyConfigImpl(env);
    return Boolean(config?.enabled);
  }

  function pumpAlertWorkers() {
    const maxWorkers = Math.max(1, Math.floor(alertDispatchConcurrency) || 1);
    while (activeAlertWorkers < maxWorkers && alertQueue.length > 0) {
      const item = alertQueue.shift();
      queuedAlertKeys.delete(item.dedupeKey);
      activeAlertWorkers += 1;
      Promise.resolve()
        .then(() => maybeForwardStormAlert(item.event, item.currentNow))
        .catch((err) => {
          logWarn('ntfy_background_dispatch_failed', {
            error: cleanShortString(err?.message || String(err), 120)
          });
        })
        .finally(() => {
          activeAlertWorkers -= 1;
          if (alertQueue.length > 0) {
            pumpAlertWorkers();
          } else {
            notifyDrainWaitersIfIdle();
          }
        });
    }
    notifyDrainWaitersIfIdle();
  }

  function enqueueStormAlert(dedupeKey, event, currentNow) {
    if (!isStormAlertDispatchEnabled()) return false;
    if (queuedAlertKeys.has(dedupeKey)) {
      alertsSuppressed += 1;
      pending.alertsSuppressed += 1;
      return false;
    }
    const maxQueue = Math.max(1, Math.floor(maxAlertQueueSize) || DEFAULT_MAX_ALERT_QUEUE_SIZE);
    if (alertQueue.length >= maxQueue) {
      alertsSuppressed += 1;
      pending.alertsSuppressed += 1;
      logWarn('alert_dispatch_queue_full', {
        dedupeKey,
        queueSize: alertQueue.length,
        maxAlertQueueSize: maxQueue
      });
      return false;
    }
    queuedAlertKeys.add(dedupeKey);
    alertQueue.push({ dedupeKey, event, currentNow });
    if (!alertPumpScheduled) {
      alertPumpScheduled = true;
      queueMicrotask(() => {
        alertPumpScheduled = false;
        pumpAlertWorkers();
      });
    }
    return true;
  }

  function logWarn(event, details = {}) {
    if (typeof logger?.warn === 'function') {
      if (logger === serverLogger) {
        logger.warn(event, { component: 'stream_telemetry', event, ...details });
      } else {
        logger.warn(JSON.stringify({
          ts: new Date(now()).toISOString(),
          component: 'stream_telemetry',
          event,
          ...details
        }));
      }
    }
  }

  function ensureFlushTimer() {
    if (!autoStartFlushTimer || flushTimer || flushIntervalMs <= 0) return;
    flushTimer = setInterval(() => {
      flush().catch((err) => {
        logWarn('stream_telemetry_flush_failed', {
          error: String(err?.message || err).slice(0, 300)
        });
      });
    }, flushIntervalMs);
    if (typeof flushTimer?.unref === 'function') {
      flushTimer.unref();
    }
  }

  function computeWsDeltas(currentWs) {
    const deltas = {};
    let hasAny = false;
    for (const field of WS_MONOTONIC_FIELDS) {
      const current = Number(currentWs?.[field] || 0);
      if (!Number.isFinite(current) || current < 0) continue;
      const prev = lastFlushedWs[field] || 0;
      const delta = current >= prev ? current - prev : current;
      if (delta > 0) {
        deltas[field] = delta;
        hasAny = true;
      }
    }
    return { deltas, hasAny };
  }

  function hasPendingDeltas(wsHasDelta) {
    return (
      wsHasDelta ||
      pending.totalEvents > 0 ||
      pending.alertsSent > 0 ||
      pending.alertsSuppressed > 0 ||
      pending.recentAnomalies.length > 0 ||
      Object.keys(pending.windowBuckets).length > 0 ||
      Object.keys(pending.quotaByDate).length > 0
    );
  }

  function mergePendingBack(snapshot, wsDeltas, err = null, currentNow = now()) {
    consecutiveFlushFailures += 1;
    const nonRetryable = isNonRetryableFlushError(err);
    const retryCapExceeded = maxConsecutiveFlushFailures > 0 && consecutiveFlushFailures >= maxConsecutiveFlushFailures;

    if (nonRetryable || retryCapExceeded) {
      logWarn('telemetry_flush_deltas_dropped', {
        reason: nonRetryable ? 'non_retryable_error' : 'retry_cap_exceeded',
        consecutiveFailures: consecutiveFlushFailures,
        droppedEvents: snapshot.totalEvents,
        droppedAnomalies: snapshot.recentAnomalies.length,
        error: cleanShortString(err?.message || String(err || ''), 120)
      });
      return false;
    }

    pending.totalEvents += snapshot.totalEvents;
    pending.alertsSent += snapshot.alertsSent;
    pending.alertsSuppressed += snapshot.alertsSuppressed;
    for (const [k, v] of Object.entries(snapshot.byType)) {
      pending.byType[k] = (pending.byType[k] || 0) + v;
    }
    for (const [k, v] of Object.entries(snapshot.byStream)) {
      pending.byStream[k] = (pending.byStream[k] || 0) + v;
    }
    const cutoffMin = Math.floor((currentNow - healthWindowMs * 2) / 60_000);
    for (const [bucket, counts] of Object.entries(snapshot.windowBuckets)) {
      const minuteNum = Number(bucket);
      if (!Number.isFinite(minuteNum) || minuteNum < cutoffMin) continue;
      if (!pending.windowBuckets[bucket]) pending.windowBuckets[bucket] = {};
      for (const [type, count] of Object.entries(counts)) {
        pending.windowBuckets[bucket][type] = (pending.windowBuckets[bucket][type] || 0) + count;
      }
    }
    if (snapshot.recentAnomalies.length > 0) {
      pending.recentAnomalies = [...snapshot.recentAnomalies, ...pending.recentAnomalies].slice(-maxRecentEvents);
    }
    for (const [date, q] of Object.entries(snapshot.quotaByDate)) {
      if (!pending.quotaByDate[date]) pending.quotaByDate[date] = { reads: 0, writes: 0 };
      pending.quotaByDate[date].reads += q.reads;
      pending.quotaByDate[date].writes += q.writes;
    }
    for (const [field, delta] of Object.entries(wsDeltas)) {
      lastFlushedWs[field] = Math.max(0, (lastFlushedWs[field] || 0) - delta);
    }
    return true;
  }

  async function acquireCooldownLease(dedupeKey, cooldownMs, currentNow, { enforceWindowCap = false } = {}) {
    const cachedExpiresAtMs = lastAlertByKey.get(dedupeKey) || 0;
    if (cachedExpiresAtMs > currentNow) {
      return false;
    }

    const db = await resolveDb();
    if (db) {
      const leaseDocId = `cooldown_${safeDocIdPart(dedupeKey)}`;
      const leaseRef = db.collection(collectionName).doc(leaseDocId);
      const expiresAtMs = currentNow + cooldownMs;
      const expireAt = await makeExpireAt(expiresAtMs);
      try {
        const result = await db.runTransaction(async (tx) => {
          const snap = await tx.get(leaseRef);
          const data = snap?.exists ? snap.data() : null;
          const existingExpiresAtMs = Number(data?.expiresAtMs || 0);
          if (existingExpiresAtMs > currentNow) {
            return { acquired: false, expiresAtMs: existingExpiresAtMs };
          }
          tx.set(leaseRef, {
            key: dedupeKey,
            acquiredAtMs: currentNow,
            expiresAtMs,
            expireAt,
            updatedAt: new Date(currentNow).toISOString()
          }, { merge: true });
          return { acquired: true, expiresAtMs };
        });
        if (result?.acquired) {
          lastAlertByKey.set(dedupeKey, expiresAtMs);
          return true;
        }
        const rejectedExpiresAtMs = Number(result?.expiresAtMs || 0);
        if (rejectedExpiresAtMs > currentNow) {
          lastAlertByKey.set(dedupeKey, rejectedExpiresAtMs);
        }
        return false;
      } catch (err) {
        logWarn('cooldown_lease_tx_failed', {
          key: dedupeKey,
          error: cleanShortString(err?.message || String(err), 120)
        });
        // Fall through to in-memory dedupe on transient transaction error
      }
    }

    const postDbCachedExpiresAtMs = lastAlertByKey.get(dedupeKey) || 0;
    if (postDbCachedExpiresAtMs > currentNow) {
      return false;
    }
    if (enforceWindowCap) {
      let activeStormAlerts = 0;
      for (const [key, exp] of lastAlertByKey) {
        if (exp <= currentNow) {
          lastAlertByKey.delete(key);
        } else if (!key.startsWith('firestore_quota_warning:')) {
          activeStormAlerts += 1;
        }
      }
      if (activeStormAlerts >= MAX_ALERTS_PER_WINDOW) {
        return false;
      }
    }
    lastAlertByKey.set(dedupeKey, currentNow + cooldownMs);
    return true;
  }

  async function maybeForwardStormAlert(event, currentNow) {
    if (!HIGH_SEVERITY_ALERT_TYPES.has(event.type) || event.severity !== 'high') {
      return false;
    }
    if (String(env?.STREAM_ALERTS_NTFY ?? 'true').toLowerCase() === 'false') {
      return false;
    }
    const config = getNtfyConfigImpl(env);
    if (!config?.enabled) return false;

    const dedupeKey = `${event.type}:${event.stream}`;
    const acquired = await acquireCooldownLease(dedupeKey, alertCooldownMs, currentNow, { enforceWindowCap: true });
    if (!acquired) {
      alertsSuppressed += 1;
      pending.alertsSuppressed += 1;
      return false;
    }

    const detail = event.type === 'sync_churn_detected'
      ? `${event.count ?? '?'} snapshots in ${Math.round((event.windowMs || 10_000) / 1000)}s`
      : `circuit open after ${event.retries ?? '?'} retries (${event.errorCode || 'error'})`;

    try {
      const result = await sendNtfyImpl('stream_alert', {
        alertType: event.type,
        stream: event.stream,
        detail
      }, { config });

      if (result?.sent === true) {
        alertsSent += 1;
        pending.alertsSent += 1;
        return true;
      }
      if (result?.deduplicated === true) {
        alertsSuppressed += 1;
        pending.alertsSuppressed += 1;
        return false;
      }
      logWarn('ntfy_forward_not_sent', {
        alertType: event.type,
        stream: event.stream,
        reason: cleanShortString(result?.reason || '', 48) || undefined,
        status: cleanNumber(result?.status)
      });
      return false;
    } catch (err) {
      logWarn('ntfy_forward_failed', {
        error: cleanShortString(err?.message || String(err), 120)
      });
      return false;
    }
  }

  async function evaluateQuotaWarnings(dateKey, reads, writes, currentNow) {
    if (String(env?.STREAM_ALERTS_NTFY ?? 'true').toLowerCase() === 'false') {
      return;
    }
    const config = getNtfyConfigImpl(env);
    if (!config?.enabled) return;

    const checks = [
      { metric: 'reads', used: reads, limit: dailyReadLimit },
      { metric: 'writes', used: writes, limit: dailyWriteLimit }
    ];

    const thresholdTasks = [];
    for (const { metric, used, limit } of checks) {
      if (!limit || limit <= 0 || used <= 0) continue;
      const pct = (used / limit) * 100;
      // Trigger each crossed threshold, deduplicated per threshold/day
      for (const threshold of QUOTA_WARNING_THRESHOLDS) {
        if (pct >= threshold) {
          thresholdTasks.push({ metric, used, limit, pct, threshold });
        }
      }
    }

    await runWithConcurrency(thresholdTasks, quotaCheckConcurrency, async ({ metric, used, limit, pct, threshold }) => {
      const dedupeKey = `firestore_quota_warning:${metric}:${threshold}:${dateKey}`;
      const acquired = await acquireCooldownLease(dedupeKey, quotaAlertCooldownMs, currentNow);
      if (!acquired) {
        alertsSuppressed += 1;
        pending.alertsSuppressed += 1;
        return;
      }
      const roundedPct = Math.round(pct);
      const title = `${roundedPct}% of daily ${metric} (${used}/${limit}, ${dateKey})`;
      try {
        const result = await sendNtfyImpl('firestore_quota_warning', {
          title,
          metric,
          threshold,
          pct: roundedPct,
          used,
          limit,
          date: dateKey
        }, { config });

        if (result?.sent === true) {
          alertsSent += 1;
          pending.alertsSent += 1;
        } else if (result?.deduplicated === true) {
          alertsSuppressed += 1;
          pending.alertsSuppressed += 1;
        } else {
          logWarn('ntfy_quota_warning_not_sent', {
            metric,
            threshold,
            reason: cleanShortString(result?.reason || '', 48) || undefined,
            status: cleanNumber(result?.status)
          });
        }
      } catch (err) {
        logWarn('ntfy_quota_warning_failed', {
          error: cleanShortString(err?.message || String(err), 120)
        });
      }
    });
  }

  function buildBoundedSummaryDoc(existing, snapshot, wsDeltas, currentNow) {
    const nextByType = {};
    for (const [k, v] of Object.entries(existing?.byType || {})) {
      const n = Number(v || 0);
      if (Number.isFinite(n) && n > 0) nextByType[k] = n;
    }
    for (const [k, v] of Object.entries(snapshot.byType || {})) {
      const n = Number(v || 0);
      if (Number.isFinite(n) && n > 0) nextByType[k] = (nextByType[k] || 0) + n;
    }

    const nextByStream = {};
    for (const [k, v] of Object.entries(existing?.byStream || {})) {
      const n = Number(v || 0);
      if (Number.isFinite(n) && n > 0) nextByStream[k] = n;
    }
    for (const [k, v] of Object.entries(snapshot.byStream || {})) {
      const n = Number(v || 0);
      if (Number.isFinite(n) && n > 0) nextByStream[k] = (nextByStream[k] || 0) + n;
    }

    const nextWebsocket = {};
    for (const [k, v] of Object.entries(existing?.websocket || {})) {
      const n = Number(v || 0);
      if (Number.isFinite(n) && n > 0) nextWebsocket[k] = n;
    }
    for (const [field, delta] of Object.entries(wsDeltas || {})) {
      if (delta > 0) nextWebsocket[field] = (nextWebsocket[field] || 0) + delta;
    }

    const cutoffMin = Math.floor((currentNow - healthWindowMs * 2) / 60_000);
    const nextWindowBuckets = {};
    const mergeBuckets = (src) => {
      if (!src || typeof src !== 'object') return;
      for (const [bucketKey, counts] of Object.entries(src)) {
        const minuteNum = Number(bucketKey);
        if (!Number.isFinite(minuteNum) || minuteNum < cutoffMin) continue;
        if (!counts || typeof counts !== 'object') continue;
        for (const [type, count] of Object.entries(counts)) {
          const n = Number(count || 0);
          if (!Number.isFinite(n) || n <= 0) continue;
          if (!nextWindowBuckets[bucketKey]) nextWindowBuckets[bucketKey] = {};
          nextWindowBuckets[bucketKey][type] = (nextWindowBuckets[bucketKey][type] || 0) + n;
        }
      }
    };
    mergeBuckets(existing?.windowBuckets);
    mergeBuckets(snapshot.windowBuckets);

    const existingRecent = Array.isArray(existing?.recentAnomalies) ? existing.recentAnomalies : [];
    const combinedRecent = [...existingRecent, ...snapshot.recentAnomalies];
    combinedRecent.sort((a, b) => {
      const tsA = String(a?.receivedAt || '');
      const tsB = String(b?.receivedAt || '');
      return tsA < tsB ? -1 : tsA > tsB ? 1 : 0;
    });
    const nextRecentAnomalies = combinedRecent.slice(-maxRecentEvents);

    return {
      updatedAt: new Date(currentNow).toISOString(),
      totalEvents: Number(existing?.totalEvents || 0) + snapshot.totalEvents,
      alertsSent: Number(existing?.alertsSent || 0) + snapshot.alertsSent,
      alertsSuppressed: Number(existing?.alertsSuppressed || 0) + snapshot.alertsSuppressed,
      byType: nextByType,
      byStream: nextByStream,
      windowBuckets: nextWindowBuckets,
      websocket: nextWebsocket,
      recentAnomalies: nextRecentAnomalies
    };
  }

  async function executeSingleFlush() {
    const db = await resolveDb();
    if (!db) return { flushed: false, persistence: 'memory' };

    const currentNow = now();
    const currentWs = getWsStats() || {};
    const { deltas: wsDeltas, hasAny: wsHasDelta } = computeWsDeltas(currentWs);
    if (!hasPendingDeltas(wsHasDelta)) {
      return { flushed: false, persistence: 'firestore' };
    }

    const hasQuotaDelta = Object.values(pending.quotaByDate).some((q) => q.reads > 0 || q.writes > 0);
    const FieldValue = hasQuotaDelta ? await resolveFieldValue() : null;
    if (hasQuotaDelta && (!FieldValue || typeof FieldValue.increment !== 'function')) {
      return { flushed: false, persistence: 'memory' };
    }

    const snapshot = pending;
    pending = emptyPendingDeltas();
    inFlightSnapshot = snapshot;
    inFlightWsDeltas = wsDeltas;
    for (const [field, delta] of Object.entries(wsDeltas)) {
      lastFlushedWs[field] = (lastFlushedWs[field] || 0) + delta;
    }

    try {
      const writes = [];
      const hasSummaryDelta =
        wsHasDelta ||
        snapshot.totalEvents > 0 ||
        snapshot.alertsSent > 0 ||
        snapshot.alertsSuppressed > 0 ||
        snapshot.recentAnomalies.length > 0 ||
        Object.keys(snapshot.windowBuckets).length > 0;

      if (hasSummaryDelta) {
        const summaryRef = db.collection(collectionName).doc(SUMMARY_DOC_ID);
        writes.push(
          db.runTransaction(async (tx) => {
            const snap = await tx.get(summaryRef);
            const existing = snap?.exists ? snap.data() : null;
            const nextSummary = buildBoundedSummaryDoc(existing, snapshot, wsDeltas, currentNow);
            tx.set(summaryRef, nextSummary);
          })
        );
      }

      const quotaUpdates = [];
      const quotaEntries = Object.entries(snapshot.quotaByDate).filter(([, q]) => q.reads > 0 || q.writes > 0);
      if (quotaEntries.length > 0) {
        const quotaExpireAt = await makeExpireAt(currentNow + quotaTtlMs);
        for (const [dateKey, q] of quotaEntries) {
          const quotaRef = db.collection(collectionName).doc(`daily_quota_${dateKey}`);
          const quotaPayload = {
            date: dateKey,
            expireAt: quotaExpireAt,
            updatedAt: new Date(currentNow).toISOString()
          };
          if (q.reads > 0) quotaPayload.reads = FieldValue.increment(q.reads);
          if (q.writes > 0) quotaPayload.writes = FieldValue.increment(q.writes);
          writes.push(quotaRef.set(quotaPayload, { merge: true }));
          quotaUpdates.push({ dateKey, quotaRef });
        }
      }

      await Promise.all(writes);
      inFlightSnapshot = null;
      inFlightWsDeltas = null;
      consecutiveFlushFailures = 0;

      // Evaluate fleet-wide quota thresholds in parallel (bounded concurrency) after persisting daily quota deltas
      await runWithConcurrency(quotaUpdates, quotaCheckConcurrency, async ({ dateKey, quotaRef }) => {
        try {
          const snap = await quotaRef.get();
          const data = snap?.exists ? snap.data() : null;
          const fleetReads = Number(data?.reads || 0);
          const fleetWrites = Number(data?.writes || 0);
          await evaluateQuotaWarnings(dateKey, fleetReads, fleetWrites, currentNow);
        } catch (err) {
          logWarn('quota_threshold_read_failed', {
            error: cleanShortString(err?.message || String(err), 120)
          });
        }
      });

      return { flushed: true, persistence: 'firestore' };
    } catch (err) {
      inFlightSnapshot = null;
      inFlightWsDeltas = null;
      const requeued = mergePendingBack(snapshot, wsDeltas, err, currentNow);
      logWarn('telemetry_flush_failed', {
        error: cleanShortString(err?.message || String(err), 120),
        dropped: !requeued
      });
      return { flushed: false, persistence: 'firestore', error: true, dropped: !requeued };
    }
  }

  function hasAnyPendingOrWsDeltas() {
    const currentWs = getWsStats() || {};
    const { hasAny: wsHasDelta } = computeWsDeltas(currentWs);
    return hasPendingDeltas(wsHasDelta);
  }

  function startFlushCycle() {
    if (flushInFlight) {
      trailingFlushScheduled = true;
      return flushInFlight;
    }

    const run = (async () => {
      let lastResult;
      try {
        do {
          trailingFlushScheduled = false;
          lastResult = await executeSingleFlush();
          if (lastResult?.error) break;
        } while (trailingFlushScheduled && hasAnyPendingOrWsDeltas());
        return lastResult;
      } finally {
        trailingFlushScheduled = false;
      }
    })();

    flushInFlight = run;
    run.finally(() => {
      if (flushInFlight === run) flushInFlight = null;
      notifyDrainWaitersIfIdle();
    });
    return run;
  }

  function scheduleBackgroundFlush() {
    if (flushInFlight) {
      trailingFlushScheduled = true;
      return flushInFlight;
    }
    if (flushMicrotaskScheduled) {
      trailingFlushScheduled = true;
      return null;
    }
    flushMicrotaskScheduled = true;
    queueMicrotask(() => {
      flushMicrotaskScheduled = false;
      startFlushCycle().catch((err) => {
        logWarn('stream_telemetry_flush_failed', {
          error: String(err?.message || err).slice(0, 300)
        });
      });
    });
    return null;
  }

  async function flush() {
    if (flushInFlight) {
      trailingFlushScheduled = true;
      return await flushInFlight;
    }
    flushMicrotaskScheduled = false;
    return await startFlushCycle();
  }

  function pruneOldLocalBuckets(currentNow) {
    const cutoffMin = Math.floor((currentNow - healthWindowMs * 2) / 60_000);
    for (const key of Object.keys(localWindowBuckets)) {
      if (Number(key) < cutoffMin) delete localWindowBuckets[key];
    }
  }

  function scheduleBackgroundQuotaOrFlush(todayKey, currentNow, { quotaDeltaSeen, hasHighSeverity }) {
    if (quotaDeltaSeen) {
      const localQ = localQuotaByDate[todayKey] || { reads: 0, writes: 0 };
      const readPct = dailyReadLimit > 0 ? (localQ.reads / dailyReadLimit) * 100 : 0;
      const writePct = dailyWriteLimit > 0 ? (localQ.writes / dailyWriteLimit) * 100 : 0;
      const reachedQuotaThreshold = readPct >= 70 || writePct >= 70;
      if (reachedQuotaThreshold || hasHighSeverity) {
        const snapshotReads = localQ.reads;
        const snapshotWrites = localQ.writes;
        const task = new Promise((resolve) => {
          queueMicrotask(() => {
            Promise.resolve()
              .then(async () => {
                const db = await resolveDb();
                if (!db) {
                  if (reachedQuotaThreshold) {
                    await evaluateQuotaWarnings(todayKey, snapshotReads, snapshotWrites, currentNow);
                  }
                } else {
                  scheduleBackgroundFlush();
                }
              })
              .catch((err) => {
                logWarn('background_quota_dispatch_failed', {
                  error: cleanShortString(err?.message || String(err), 120)
                });
              })
              .finally(resolve);
          });
        });
        trackBackgroundTask(task);
      }
    } else if (hasHighSeverity) {
      scheduleBackgroundFlush();
    }
  }

  function ingestEventsSync(rawEvents, { uid = '' } = {}) {
    ensureFlushTimer();
    const currentNow = now();
    const capped = rawEvents.slice(0, maxBatchSize);
    let dropped = Math.max(0, rawEvents.length - capped.length);
    const accepted = [];
    const todayKey = utcDateKey(currentNow);
    const bucketKey = minuteBucketKey(currentNow);
    let hasHighSeverity = false;
    let quotaDeltaSeen = false;
    const batchAlertCandidates = new Map();
    const alertsEnabled = isStormAlertDispatchEnabled();

    pruneOldLocalBuckets(currentNow);

    for (const raw of capped) {
      const clean = sanitizeStreamTelemetryEvent(raw, currentNow);
      if (!clean) continue;

      if (clean.type === 'firestore_quota_delta') {
        const clamped = clampUidQuotaDelta(uid, clean.reads, clean.writes, currentNow);
        if (clamped.reads === 0 && clamped.writes === 0 && (clean.reads > 0 || clean.writes > 0)) {
          dropped += 1;
          continue;
        }
        clean.reads = clamped.reads;
        clean.writes = clamped.writes;
        accepted.push(clean);
        if (clean.reads > 0 || clean.writes > 0) {
          quotaDeltaSeen = true;
          if (!localQuotaByDate[todayKey]) localQuotaByDate[todayKey] = { reads: 0, writes: 0 };
          localQuotaByDate[todayKey].reads += clean.reads;
          localQuotaByDate[todayKey].writes += clean.writes;

          if (!pending.quotaByDate[todayKey]) pending.quotaByDate[todayKey] = { reads: 0, writes: 0 };
          pending.quotaByDate[todayKey].reads += clean.reads;
          pending.quotaByDate[todayKey].writes += clean.writes;
        }
        continue;
      }

      if (HIGH_SEVERITY_ALERT_TYPES.has(clean.type) && !consumeUidHighSeveritySlot(uid, currentNow)) {
        dropped += 1;
        continue;
      }

      accepted.push(clean);

      totalEvents += 1;
      byType[clean.type] = (byType[clean.type] || 0) + 1;
      byStream[clean.stream] = (byStream[clean.stream] || 0) + 1;
      recentAnomalies.push(clean);
      if (recentAnomalies.length > maxRecentEvents) {
        recentAnomalies.splice(0, recentAnomalies.length - maxRecentEvents);
      }

      pending.totalEvents += 1;
      pending.byType[clean.type] = (pending.byType[clean.type] || 0) + 1;
      pending.byStream[clean.stream] = (pending.byStream[clean.stream] || 0) + 1;
      pending.recentAnomalies.push(toPublicAnomaly(clean));
      if (pending.recentAnomalies.length > maxRecentEvents) {
        pending.recentAnomalies.splice(0, pending.recentAnomalies.length - maxRecentEvents);
      }

      if (HIGH_SEVERITY_ALERT_TYPES.has(clean.type)) {
        hasHighSeverity = true;
        if (!localWindowBuckets[bucketKey]) localWindowBuckets[bucketKey] = {};
        localWindowBuckets[bucketKey][clean.type] = (localWindowBuckets[bucketKey][clean.type] || 0) + 1;

        if (!pending.windowBuckets[bucketKey]) pending.windowBuckets[bucketKey] = {};
        pending.windowBuckets[bucketKey][clean.type] = (pending.windowBuckets[bucketKey][clean.type] || 0) + 1;

        if (clean.severity === 'high' && alertsEnabled) {
          const dedupeKey = `${clean.type}:${clean.stream}`;
          if (!batchAlertCandidates.has(dedupeKey)) {
            batchAlertCandidates.set(dedupeKey, clean);
          } else {
            alertsSuppressed += 1;
            pending.alertsSuppressed += 1;
          }
        }
      }

      logWarn('client_stream_anomaly', clean);
    }

    return {
      accepted: accepted.length,
      dropped,
      currentNow,
      todayKey,
      hasHighSeverity,
      quotaDeltaSeen,
      batchAlertCandidates
    };
  }

  function dispatchIngestBackground({ currentNow, todayKey, hasHighSeverity, quotaDeltaSeen, batchAlertCandidates }) {
    for (const [dedupeKey, event] of batchAlertCandidates) {
      enqueueStormAlert(dedupeKey, event, currentNow);
    }
    scheduleBackgroundQuotaOrFlush(todayKey, currentNow, { quotaDeltaSeen, hasHighSeverity });
  }

  function ingestEvents(rawEvents, { uid = '' } = {}) {
    const ingested = ingestEventsSync(rawEvents, { uid });
    dispatchIngestBackground(ingested);
    return { accepted: ingested.accepted, dropped: ingested.dropped };
  }

  async function handleIngest(req, res) {
    const rawHouseholdCode = extractHouseholdCode(req);
    const authResult = await checkMember(req, rawHouseholdCode);
    if (!authResult?.ok) {
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(authResult?.status || 403).json({
        ok: false,
        error: authResult?.error || 'Authorization required.'
      });
    }

    const uid = String(authResult.uid || '').trim();
    if (!consumeUidRequestSlot(uid, now())) {
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(429).json({ ok: false, error: 'Too many telemetry requests.' });
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
    if (!body || !Array.isArray(body.events)) {
      return res.status(400).json({ ok: false, error: 'Expected JSON body with an events array.' });
    }
    if (body.events.length === 0) {
      return res.status(200).json({ ok: true, accepted: 0, dropped: 0 });
    }

    const capped = body.events.slice(0, maxBatchSize);
    for (const raw of capped) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return res.status(400).json({ ok: false, error: 'Invalid telemetry event payload.' });
      }
      const stream = resolveRawStream(raw);
      if (!ALLOWED_TELEMETRY_STREAMS.has(stream)) {
        return res.status(400).json({ ok: false, error: 'Non-allowlisted stream name.' });
      }
    }

    const result = ingestEvents(body.events, { uid });
    return res.status(202).json({ ok: true, ...result });
  }

  function sumWindowBuckets(bucketsMap, currentNow) {
    const cutoffMin = Math.floor((currentNow - healthWindowMs) / 60_000);
    let activeChurn = 0;
    let activeStuck = 0;
    if (bucketsMap && typeof bucketsMap === 'object') {
      for (const [bucketKey, counts] of Object.entries(bucketsMap)) {
        const minuteNum = Number(bucketKey);
        if (!Number.isFinite(minuteNum) || minuteNum < cutoffMin) continue;
        if (counts && typeof counts === 'object') {
          activeChurn += Number(counts.sync_churn_detected || 0);
          activeStuck += Number(counts.stream_stuck || 0);
        }
      }
    }
    return {
      windowMs: healthWindowMs,
      sync_churn_detected: activeChurn,
      stream_stuck: activeStuck,
      totalHighSeverity: activeChurn + activeStuck
    };
  }

  async function getHealthSnapshot({ minimal = false } = {}) {
    ensureFlushTimer();
    const currentNow = now();
    if (getWsStats === getGeminiLiveStreamStats) {
      await ensureWebSocketLoaded();
    }
    const liveWs = getWsStats() || {};

    if (minimal && liveWs.available === false) {
      return {
        ok: false,
        status: 'degraded',
        timestamp: new Date(currentNow).toISOString()
      };
    }

    const todayKey = utcDateKey(currentNow);
    const db = await resolveDb();

    let persistence = 'memory';
    let fleetTotalEvents = totalEvents;
    let fleetAlertsSent = alertsSent;
    let fleetAlertsSuppressed = alertsSuppressed;
    let fleetByType = minimal ? null : { ...byType };
    let fleetByStream = minimal ? null : { ...byStream };
    let fleetRecent = minimal ? null : recentAnomalies.slice(-20).map(toPublicAnomaly);
    let fleetWs = minimal ? { available: liveWs.available } : { ...liveWs };
    let activeWindow = sumWindowBuckets(localWindowBuckets, currentNow);
    let reads = Number(localQuotaByDate[todayKey]?.reads || 0);
    let writes = Number(localQuotaByDate[todayKey]?.writes || 0);

    if (db) {
      try {
        const [summarySnap, quotaSnap] = await Promise.all([
          db.collection(collectionName).doc(SUMMARY_DOC_ID).get(),
          db.collection(collectionName).doc(`daily_quota_${todayKey}`).get()
        ]);
        persistence = 'firestore';

        const summaryData = summarySnap?.exists ? summarySnap.data() : {};
        const quotaData = quotaSnap?.exists ? quotaSnap.data() : {};
        const activeInFlight = inFlightSnapshot;
        const activeInFlightWs = inFlightWsDeltas;

        const remoteWindow = sumWindowBuckets(summaryData?.windowBuckets, currentNow);
        const inFlightWindow = activeInFlight
          ? sumWindowBuckets(activeInFlight.windowBuckets, currentNow)
          : { sync_churn_detected: 0, stream_stuck: 0, totalHighSeverity: 0 };
        const pendingWindow = sumWindowBuckets(pending.windowBuckets, currentNow);
        activeWindow = {
          windowMs: healthWindowMs,
          sync_churn_detected: remoteWindow.sync_churn_detected + inFlightWindow.sync_churn_detected + pendingWindow.sync_churn_detected,
          stream_stuck: remoteWindow.stream_stuck + inFlightWindow.stream_stuck + pendingWindow.stream_stuck,
          totalHighSeverity: remoteWindow.totalHighSeverity + inFlightWindow.totalHighSeverity + pendingWindow.totalHighSeverity
        };

        const inFlightQuota = activeInFlight?.quotaByDate?.[todayKey] || { reads: 0, writes: 0 };
        const pendingQuota = pending.quotaByDate[todayKey] || { reads: 0, writes: 0 };
        reads = Number(quotaData?.reads || 0) + inFlightQuota.reads + pendingQuota.reads;
        writes = Number(quotaData?.writes || 0) + inFlightQuota.writes + pendingQuota.writes;

        if (!minimal) {
          fleetTotalEvents = Number(summaryData?.totalEvents || 0) + Number(activeInFlight?.totalEvents || 0) + pending.totalEvents;
          fleetAlertsSent = Number(summaryData?.alertsSent || 0) + Number(activeInFlight?.alertsSent || 0) + pending.alertsSent;
          fleetAlertsSuppressed = Number(summaryData?.alertsSuppressed || 0) + Number(activeInFlight?.alertsSuppressed || 0) + pending.alertsSuppressed;

          fleetByType = {
            sync_churn_detected: 0,
            stream_stuck: 0,
            ws_abnormal_close: 0,
            ws_error: 0,
            stream_error: 0,
            stream_recovered: 0
          };
          for (const [k, v] of Object.entries(summaryData?.byType || {})) {
            fleetByType[k] = (fleetByType[k] || 0) + Number(v || 0);
          }
          for (const [k, v] of Object.entries(activeInFlight?.byType || {})) {
            fleetByType[k] = (fleetByType[k] || 0) + Number(v || 0);
          }
          for (const [k, v] of Object.entries(pending.byType)) {
            fleetByType[k] = (fleetByType[k] || 0) + Number(v || 0);
          }

          fleetByStream = {};
          for (const [k, v] of Object.entries(summaryData?.byStream || {})) {
            fleetByStream[k] = (fleetByStream[k] || 0) + Number(v || 0);
          }
          for (const [k, v] of Object.entries(activeInFlight?.byStream || {})) {
            fleetByStream[k] = (fleetByStream[k] || 0) + Number(v || 0);
          }
          for (const [k, v] of Object.entries(pending.byStream)) {
            fleetByStream[k] = (fleetByStream[k] || 0) + Number(v || 0);
          }

          const remoteRecent = Array.isArray(summaryData?.recentAnomalies) ? summaryData.recentAnomalies : [];
          const inFlightRecent = Array.isArray(activeInFlight?.recentAnomalies) ? activeInFlight.recentAnomalies : [];
          fleetRecent = [...remoteRecent, ...inFlightRecent, ...pending.recentAnomalies]
            .slice(-20)
            .map(toPublicAnomaly);

          const { deltas: unflushedWs } = computeWsDeltas(liveWs);
          fleetWs = {
            available: liveWs.available,
            activeConnections: Number(liveWs.activeConnections || 0)
          };
          for (const field of WS_MONOTONIC_FIELDS) {
            fleetWs[field] =
              Number(summaryData?.websocket?.[field] || 0) +
              Number(activeInFlightWs?.[field] || 0) +
              Number(unflushedWs[field] || 0);
          }
        }
      } catch (err) {
        logWarn('health_firestore_read_failed', {
          error: cleanShortString(err?.message || String(err), 120)
        });
      }
    }

    const readPct = dailyReadLimit > 0 ? Math.round((reads / dailyReadLimit) * 1000) / 10 : 0;
    const writePct = dailyWriteLimit > 0 ? Math.round((writes / dailyWriteLimit) * 1000) / 10 : 0;
    const maxQuotaPct = Math.max(readPct, writePct);
    const quotaStatus = maxQuotaPct >= 100
      ? 'exhausted'
      : maxQuotaPct >= 85
        ? 'critical'
        : maxQuotaPct >= 70
          ? 'warning'
          : 'ok';

    const degradedReasons = [];
    if (fleetWs.available === false) degradedReasons.push('websocket_unavailable');
    if (activeWindow.sync_churn_detected >= degradedChurnThreshold) degradedReasons.push('active_sync_churn');
    if (activeWindow.stream_stuck >= degradedStuckThreshold) degradedReasons.push('active_stream_stuck');
    if (quotaStatus === 'exhausted') degradedReasons.push('firestore_quota_exhausted');

    const ok = degradedReasons.length === 0;
    const status = ok ? (quotaStatus === 'warning' || quotaStatus === 'critical' ? 'warning' : 'ok') : 'degraded';
    const timestamp = new Date(currentNow).toISOString();

    if (minimal) {
      return {
        ok,
        status,
        timestamp
      };
    }

    return {
      ok,
      status,
      degradedReasons,
      persistence,
      timestamp,
      websocket: fleetWs,
      anomalies: {
        total: fleetTotalEvents,
        byType: fleetByType,
        byStream: fleetByStream,
        activeWindow,
        recentCount: fleetRecent.length,
        recent: fleetRecent
      },
      alerts: {
        sent: fleetAlertsSent,
        suppressed: fleetAlertsSuppressed
      },
      quota: {
        date: todayKey,
        reads,
        writes,
        readLimit: dailyReadLimit,
        writeLimit: dailyWriteLimit,
        readPct,
        writePct,
        status: quotaStatus
      }
    };
  }

  function isOperatorAuthorized(req) {
    const expected = String(env?.TELEMETRY_HEALTH_TOKEN || env?.STREAM_HEALTH_TOKEN || '').trim();
    if (!expected) return false;
    const given = readBearerToken(req);
    return tokenMatches(given, expected);
  }

  async function handleHealth(req, res) {
    res.setHeader?.('Cache-Control', 'no-store');
    const isOperator = isOperatorAuthorized(req);
    const snapshot = await getHealthSnapshot({ minimal: !isOperator });
    const httpStatus = snapshot.ok ? 200 : 503;

    if (!isOperator) {
      return res.status(httpStatus).json({
        ok: snapshot.ok,
        status: snapshot.status,
        timestamp: snapshot.timestamp
      });
    }

    return res.status(httpStatus).json(snapshot);
  }

  async function drain({ timeoutMs = 0 } = {}) {
    if (!hasActiveBackgroundWork()) return { drained: true, timedOut: false };

    let timer = null;
    let waiter = null;
    let timedOut = false;

    try {
      const waitIdle = new Promise((resolve) => {
        waiter = resolve;
        drainWaiters.add(resolve);
        notifyDrainWaitersIfIdle();
      });

      if (timeoutMs > 0) {
        const timeoutPromise = new Promise((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve();
          }, timeoutMs);
          timer.unref?.();
        });
        await Promise.race([waitIdle, timeoutPromise]);
      } else {
        await waitIdle;
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (waiter) drainWaiters.delete(waiter);
    }

    return { drained: !timedOut && !hasActiveBackgroundWork(), timedOut };
  }

  function stop({ timeoutMs = stopDrainTimeoutMs } = {}) {
    if (flushTimer) {
      clearInterval(flushTimer);
      flushTimer = null;
    }
    return drain({ timeoutMs }).catch((err) => {
      logWarn('stream_telemetry_drain_failed', {
        error: cleanShortString(err?.message || String(err), 120)
      });
      return { drained: false, timedOut: false, error: true };
    });
  }

  function reset() {
    if (flushTimer) {
      clearInterval(flushTimer);
      flushTimer = null;
    }
    totalEvents = 0;
    alertsSent = 0;
    alertsSuppressed = 0;
    for (const key of Object.keys(byType)) byType[key] = 0;
    for (const key of Object.keys(byStream)) delete byStream[key];
    recentAnomalies.length = 0;
    for (const key of Object.keys(localWindowBuckets)) delete localWindowBuckets[key];
    for (const key of Object.keys(localQuotaByDate)) delete localQuotaByDate[key];
    lastAlertByKey.clear();
    uidWindows.clear();
    alertQueue.length = 0;
    queuedAlertKeys.clear();
    trailingFlushScheduled = false;
    inFlightSnapshot = null;
    inFlightWsDeltas = null;
    pending = emptyPendingDeltas();
    lastFlushedWs = createZeroWsCounters();
    consecutiveFlushFailures = 0;
  }

  ensureFlushTimer();

  return {
    ingestEvents,
    handleIngest,
    handleHealth,
    getHealthSnapshot,
    flush,
    drain,
    stop,
    reset
  };
}

export const streamTelemetryService = createStreamTelemetryService();
