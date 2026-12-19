/**
 * src/services/streamLifecycleMonitor.js
 *
 * Unified client stream lifecycle supervisor for Firestore onSnapshot listeners
 * and Gemini Live WebSocket telemetry:
 *  - Wraps all 10 Firestore onSnapshot listeners (wallets, approval_requests,
 *    inventory, heroes, members, tasks, habits, task_logs, bedtime_stories, household).
 *  - Enforces capped exponential backoff with jitter and a circuit breaker.
 *  - Recovers circuit-open / degraded streams automatically on browser online
 *    and document visibilitychange events.
 *  - Tracks per-stream snapshot counts in a 10-second sliding window to detect
 *    sync-churn storms (e.g. 0.7s cross-device ping-pong loops).
 *  - Buffers sanitized diagnostics locally and batches telemetry beacons to
 *    POST /api/telemetry/streams, degrading gracefully on static hosts.
 */

import { serverApiUrl } from './serverApi.js';
import { DOMAIN_SUBCOLLECTIONS } from '../../shared/domainSync.js';
import { ignoreExpectedError } from './telemetryService.js';

export const WATCHED_CHURN_STREAMS = Object.freeze([
  'wallets',
  'heroes',
  'household',
  'approval_requests',
  'inventory',
  'members',
  ...DOMAIN_SUBCOLLECTIONS
]);

export const DEFAULT_SUPERVISOR_CONFIG = Object.freeze({
  maxRetries: 5,
  baseDelayMs: 1500,
  maxDelayMs: 30_000,
  churnWindowMs: 10_000,
  churnThreshold: 10,
  churnCooldownMs: 15_000,
  maxBatchSize: 20,
  maxDiagnostics: 100,
  flushDebounceMs: 2000,
  backendCooldownMs: 60_000
});

const ALLOWED_CLIENT_EVENT_TYPES = new Set([
  'ws_error',
  'ws_abnormal_close',
  'stream_error',
  'stream_stuck',
  'sync_churn_detected',
  'stream_recovered'
]);

function cleanShort(value, maxLen = 64) {
  if (typeof value !== 'string') return '';
  const stripped = Array.from(value, (ch) => {
    const code = ch.charCodeAt(0);
    return (code <= 0x1f || code === 0x7f) ? ' ' : ch;
  }).join('');
  return stripped.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function extractErrorCode(err) {
  if (!err) return 'unknown';
  if (typeof err === 'string') return cleanShort(err, 48) || 'unknown';
  return cleanShort(String(err.code || err.name || 'error'), 48) || 'error';
}

/**
 * Classify a WebSocket close code into normal vs abnormal.
 * Normal: 1000 (Normal Closure), 1001 (Going Away), or explicit manual disconnect.
 */
export function classifyWsCloseCode(code, { manual = false } = {}) {
  const numericCode = typeof code === 'number' && Number.isFinite(code) ? code : 1006;
  const isNormal = Boolean(manual) || numericCode === 1000 || numericCode === 1001;
  return {
    code: numericCode,
    isNormal,
    classification: isNormal ? 'normal' : 'abnormal'
  };
}

/**
 * Strict allowlist sanitizer: strips child names, transcripts, and household secrets.
 */
export function sanitizeClientTelemetryEvent(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const type = cleanShort(raw.type, 40);
  if (!ALLOWED_CLIENT_EVENT_TYPES.has(type)) return null;

  const severityRaw = cleanShort(raw.severity, 16).toLowerCase();
  const severity = (severityRaw === 'high' || severityRaw === 'warn' || severityRaw === 'info')
    ? severityRaw
    : (type === 'sync_churn_detected' || type === 'stream_stuck' ? 'high' : 'warn');

  const out = {
    type,
    severity,
    stream: cleanShort(raw.stream || (type.startsWith('ws_') ? 'gemini_live_ws' : 'unknown'), 48) || 'unknown',
    ts: new Date(nowMs).toISOString()
  };

  const sessionId = cleanShort(raw.sessionId, 64);
  if (sessionId) out.sessionId = sessionId;

  const errorCode = cleanShort(raw.errorCode, 48);
  if (errorCode) out.errorCode = errorCode;

  const reason = cleanShort(raw.reason, 120);
  if (reason) out.reason = reason;

  const phase = cleanShort(raw.phase, 24);
  if (phase) out.phase = phase;

  if (typeof raw.code === 'number' && Number.isFinite(raw.code)) out.code = raw.code;
  if (typeof raw.count === 'number' && Number.isFinite(raw.count)) out.count = raw.count;
  if (typeof raw.windowMs === 'number' && Number.isFinite(raw.windowMs)) out.windowMs = raw.windowMs;
  if (typeof raw.ratePerSec === 'number' && Number.isFinite(raw.ratePerSec)) out.ratePerSec = raw.ratePerSec;
  if (typeof raw.retries === 'number' && Number.isFinite(raw.retries)) out.retries = raw.retries;
  if (typeof raw.wasConnected === 'boolean') out.wasConnected = raw.wasConnected;

  return out;
}

export function createStreamLifecycleMonitor({
  now = () => Date.now(),
  random = () => Math.random(),
  fetchImpl = (...args) => (typeof globalThis.fetch === 'function' ? globalThis.fetch(...args) : Promise.reject(new Error('fetch unavailable'))),
  endpointUrl = () => serverApiUrl('/api/telemetry/streams'),
  config = {},
  autoBindBrowserEvents = true
} = {}) {
  const cfg = { ...DEFAULT_SUPERVISOR_CONFIG, ...config };
  const diagnostics = [];
  const pendingQueue = [];
  const activeHandles = new Set();
  const streamStates = new Map();

  let flushTimer = null;
  let flushing = false;
  let backendUnavailableUntil = 0;
  let browserEventsBound = false;
  let onlineListener = null;
  let visibilityListener = null;

  function recordDiagnostic(event) {
    diagnostics.push(event);
    if (diagnostics.length > cfg.maxDiagnostics) {
      diagnostics.splice(0, diagnostics.length - cfg.maxDiagnostics);
    }
  }

  function scheduleFlush() {
    if (flushTimer || pendingQueue.length === 0) return;
    if (pendingQueue.length >= cfg.maxBatchSize) {
      flushTelemetry().catch((err) => ignoreExpectedError('stream_telemetry_flush_batch', err));
      return;
    }
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushTelemetry().catch((err) => ignoreExpectedError('stream_telemetry_flush_timer', err));
    }, cfg.flushDebounceMs);
    if (typeof flushTimer?.unref === 'function') {
      flushTimer.unref();
    }
  }

  function recordEvent(rawEvent, { enqueue = true } = {}) {
    const clean = sanitizeClientTelemetryEvent(rawEvent, now());
    if (!clean) return null;
    recordDiagnostic(clean);
    if (enqueue) {
      pendingQueue.push(clean);
      // Cap local queue so offline/static clients never grow unbounded
      const maxQueued = cfg.maxBatchSize * 3;
      if (pendingQueue.length > maxQueued) {
        pendingQueue.splice(0, pendingQueue.length - maxQueued);
      }
      scheduleFlush();
    }
    return clean;
  }

  function recordWsEvent(type, details = {}) {
    return recordEvent({
      ...details,
      type,
      stream: 'gemini_live_ws'
    });
  }

  async function flushTelemetry() {
    if (flushing || pendingQueue.length === 0) {
      return { sent: 0, degraded: false };
    }
    const currentNow = now();
    if (currentNow < backendUnavailableUntil) {
      return { sent: 0, degraded: true };
    }

    flushing = true;
    const batch = pendingQueue.splice(0, cfg.maxBatchSize);
    try {
      const url = typeof endpointUrl === 'function' ? endpointUrl() : String(endpointUrl);
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        keepalive: true
      });
      const contentType = res?.headers?.get?.('content-type') || '';
      if (!res?.ok || (contentType && !contentType.includes('json'))) {
        // Static host fallback (e.g. HTML 200 or 404/405) or server error: degrade gracefully
        backendUnavailableUntil = now() + cfg.backendCooldownMs;
        return { sent: 0, degraded: true, status: res?.status || 0 };
      }
      return { sent: batch.length, degraded: false, status: res.status };
    } catch {
      backendUnavailableUntil = now() + cfg.backendCooldownMs;
      return { sent: 0, degraded: true };
    } finally {
      flushing = false;
      if (pendingQueue.length > 0 && now() >= backendUnavailableUntil) {
        scheduleFlush();
      }
    }
  }

  function bindBrowserRecoveryEvents() {
    if (!autoBindBrowserEvents || browserEventsBound) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    browserEventsBound = true;
    onlineListener = () => {
      recoverDegradedStreams('online');
    };
    visibilityListener = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        recoverDegradedStreams('visibilitychange');
      }
    };
    window.addEventListener('online', onlineListener);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', visibilityListener);
    }
  }

  function recoverDegradedStreams(trigger = 'manual') {
    let recovered = 0;
    for (const handle of activeHandles) {
      const st = handle.getState();
      if (st.status === 'circuit_open' || st.status === 'reconnecting') {
        handle.reconnectNow({ resetCircuit: true, trigger });
        recovered += 1;
      }
    }
    return recovered;
  }

  function computeBackoffMs(attempt, baseDelayMs, maxDelayMs) {
    const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
    const jitterFactor = 0.75 + random() * 0.5;
    const minFloor = Math.min(50, Math.max(0, baseDelayMs));
    return Math.min(maxDelayMs, Math.max(minFloor, Math.round(exp * jitterFactor)));
  }

  /**
   * Supervise a Firestore onSnapshot listener with capped exponential backoff,
   * jitter, circuit breaking, online/visibility recovery, and 10s sliding-window
   * sync-churn detection.
   */
  function superviseSnapshot(streamName, {
    attach,
    onSnapshot,
    onError,
    onStateChange,
    beforeReconnect,
    immediateFirstPermissionDenied = false,
    maxRetries = cfg.maxRetries,
    baseDelayMs = cfg.baseDelayMs,
    maxDelayMs = cfg.maxDelayMs,
    churnWindowMs = cfg.churnWindowMs,
    churnThreshold = cfg.churnThreshold,
    churnCooldownMs = cfg.churnCooldownMs
  } = {}) {
    bindBrowserRecoveryEvents();

    const name = cleanShort(String(streamName || 'unknown'), 48) || 'unknown';
    let stopped = false;
    let status = 'connecting';
    let consecutiveErrors = 0;
    let totalSnapshots = 0;
    let totalErrors = 0;
    let generation = 0;
    let unsub = null;
    let retryTimer = null;
    let reconnectingInFlight = false;
    let lastChurnAlertAt = 0;
    let lastErrorCode = null;
    let wasCircuitOpen = false;
    const snapshotTimestamps = [];

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const detachCurrent = () => {
      if (typeof unsub === 'function') {
        try { unsub(); } catch (err) { ignoreExpectedError('stream_supervisor_unsub', err); }
      }
      unsub = null;
    };

    const syncStateMap = () => {
      streamStates.set(name, {
        stream: name,
        status,
        consecutiveErrors,
        totalSnapshots,
        totalErrors,
        lastErrorCode
      });
    };

    const setStatus = (nextStatus, detail) => {
      if (status !== nextStatus) {
        status = nextStatus;
        syncStateMap();
        try {
          onStateChange?.(nextStatus, detail);
        } catch (err) { ignoreExpectedError('stream_supervisor_state_callback', err); }
      } else {
        syncStateMap();
      }
    };

    const checkChurn = () => {
      const currentNow = now();
      snapshotTimestamps.push(currentNow);
      const cutoff = currentNow - churnWindowMs;
      while (snapshotTimestamps.length > 0 && snapshotTimestamps[0] < cutoff) {
        snapshotTimestamps.shift();
      }
      if (snapshotTimestamps.length >= churnThreshold && (lastChurnAlertAt === 0 || currentNow - lastChurnAlertAt >= churnCooldownMs)) {
        lastChurnAlertAt = currentNow;
        const ratePerSec = Number((snapshotTimestamps.length / (churnWindowMs / 1000)).toFixed(2));
        recordEvent({
          type: 'sync_churn_detected',
          severity: 'high',
          stream: name,
          count: snapshotTimestamps.length,
          windowMs: churnWindowMs,
          ratePerSec
        });
      }
    };

    const attachNow = () => {
      if (stopped) return;
      clearRetry();
      detachCurrent();
      generation += 1;
      const myGen = generation;

      const handleData = (snap) => {
        if (stopped || myGen !== generation) return;
        const recoveredFromCircuit = wasCircuitOpen;
        wasCircuitOpen = false;
        consecutiveErrors = 0;
        lastErrorCode = null;
        totalSnapshots += 1;
        clearRetry();
        setStatus('active');
        if (recoveredFromCircuit) {
          recordEvent({
            type: 'stream_recovered',
            severity: 'info',
            stream: name
          }, { enqueue: false });
        }
        checkChurn();
        onSnapshot?.(snap);
      };

      const handleErr = (err) => {
        if (stopped || myGen !== generation) return;
        detachCurrent();
        totalErrors += 1;
        consecutiveErrors += 1;
        const errorCode = extractErrorCode(err);
        lastErrorCode = errorCode;

        try {
          onError?.(err);
        } catch (cbErr) { ignoreExpectedError('stream_supervisor_error_callback', cbErr); }

        if (consecutiveErrors <= maxRetries) {
          setStatus('reconnecting', { err, errorCode, attempt: consecutiveErrors });
          recordEvent({
            type: 'stream_error',
            severity: 'warn',
            stream: name,
            errorCode,
            retries: consecutiveErrors
          }, { enqueue: false });

          if (
            immediateFirstPermissionDenied &&
            errorCode === 'permission-denied' &&
            consecutiveErrors === 1 &&
            typeof beforeReconnect === 'function'
          ) {
            clearRetry();
            reconnectNow({ resetCircuit: false, trigger: 'permission_denied_immediate' }).catch((reconnectErr) => ignoreExpectedError('stream_supervisor_immediate_reconnect', reconnectErr));
          } else {
            const delayMs = computeBackoffMs(consecutiveErrors, baseDelayMs, maxDelayMs);
            clearRetry();
            retryTimer = setTimeout(() => {
              retryTimer = null;
              reconnectNow({ resetCircuit: false, trigger: 'backoff' });
            }, delayMs);
            if (typeof retryTimer?.unref === 'function') {
              retryTimer.unref();
            }
          }
        } else {
          clearRetry();
          wasCircuitOpen = true;
          setStatus('circuit_open', { err, errorCode, retries: consecutiveErrors });
          recordEvent({
            type: 'stream_stuck',
            severity: 'high',
            stream: name,
            errorCode,
            retries: consecutiveErrors
          });
        }
      };

      try {
        unsub = typeof attach === 'function' ? attach(handleData, handleErr) : null;
      } catch (syncErr) {
        handleErr(syncErr);
      }
    };

    const reconnectNow = async ({ resetCircuit = false } = {}) => {
      if (stopped || reconnectingInFlight) return;
      clearRetry();
      if (resetCircuit) {
        consecutiveErrors = 0;
        setStatus('connecting');
      }
      if (typeof beforeReconnect === 'function') {
        reconnectingInFlight = true;
        try {
          await beforeReconnect();
        } catch (err) {
          // Proceed to attach attempt; if still unauthorized, handleErr tracks retries
          ignoreExpectedError('stream_supervisor_before_reconnect', err);
        } finally {
          reconnectingInFlight = false;
        }
        if (stopped) return;
      }
      attachNow();
    };

    const stop = () => {
      if (stopped) return;
      stopped = true;
      generation += 1;
      clearRetry();
      detachCurrent();
      activeHandles.delete(handle);
      setStatus('stopped');
    };

    const getState = () => ({
      stream: name,
      status,
      consecutiveErrors,
      totalSnapshots,
      totalErrors,
      lastErrorCode,
      windowCount: snapshotTimestamps.length
    });

    const handle = {
      stream: name,
      stop,
      reconnectNow,
      getState
    };

    activeHandles.add(handle);
    syncStateMap();
    attachNow();
    return handle;
  }

  function getDiagnostics() {
    return diagnostics.slice();
  }

  function getPendingQueue() {
    return pendingQueue.slice();
  }

  function getStreamStates() {
    return Object.fromEntries(streamStates.entries());
  }

  function reset() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    for (const handle of [...activeHandles]) {
      handle.stop();
    }
    activeHandles.clear();
    streamStates.clear();
    diagnostics.length = 0;
    pendingQueue.length = 0;
    backendUnavailableUntil = 0;
    flushing = false;
  }

  function destroy() {
    reset();
    if (browserEventsBound && typeof window !== 'undefined') {
      if (onlineListener) window.removeEventListener('online', onlineListener);
      if (visibilityListener && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', visibilityListener);
      }
      browserEventsBound = false;
      onlineListener = null;
      visibilityListener = null;
    }
  }

  return {
    superviseSnapshot,
    recordEvent,
    recordWsEvent,
    flushTelemetry,
    recoverDegradedStreams,
    getDiagnostics,
    getPendingQueue,
    getStreamStates,
    reset,
    destroy
  };
}

export const streamLifecycleMonitor = createStreamLifecycleMonitor();
