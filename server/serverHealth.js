import { getRexRelayConfig } from './rexAgyRelay.js';
import { getPiRelayConfig } from './piRelayService.js';
import {
  adminReaderEnabled,
  netGuardAdminEnabled,
  getAdminDb,
  getNetGuardAdminDb
} from './adminFirestore.js';
import { logger as defaultLogger, ignoreExpectedError } from './logger.js';
import { tracedFetch } from './tracedFetch.js';

export const DEFAULT_READINESS_TIMEOUT_MS = 2500;
export const DEFAULT_DRAIN_TIMEOUT_MS = 5000;

const MAX_STACK_FRAMES = 8;
const MAX_STACK_CHARS = 1024;

function sanitizeLogString(value, maxLen = 200) {
  if (value === undefined || value === null) return '';
  let text = String(value);
  // Strip query strings from URLs and paths
  text = text.replace(/(\b(?:https?|file):\/\/[^\s?)'"\]]+)\?[^\s)'"\]]+/gi, '$1');
  text = text.replace(/([A-Za-z0-9._/~:-]+\/[A-Za-z0-9._/~:-]*)\?[^\s)'"\],;]+/g, '$1');
  // Redact private keys, bearer/basic auth, JWTs, known API key prefixes, and key=value secrets
  text = text.replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED]');
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]');
  text = text.replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]');
  text = text.replace(
    /\b(authorization|api[_-]?key|token|secret|password|passcode|credential|cookie|pin|private[_-]?key)\s*[:=]\s*(['"]?)[^\s,;'"&)]+\2/gi,
    '$1=[REDACTED]'
  );
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function formatSanitizedStackTrace(err, { maxFrames = MAX_STACK_FRAMES, maxChars = MAX_STACK_CHARS } = {}) {
  const rawStack = typeof err?.stack === 'string' ? err.stack : '';
  if (!rawStack) return '';
  const lines = rawStack
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return '';
  const frameLines = lines.filter((line) => /^\s*at\s+/.test(line));
  const selected = (frameLines.length > 0 ? frameLines : lines).slice(0, maxFrames);
  const sanitized = selected.map((line) => sanitizeLogString(line, maxChars)).join('\n');
  return sanitized.length > maxChars ? sanitized.slice(0, maxChars) : sanitized;
}

function createProbeTraceLogger(logger, { capSeverityAtWarn = true } = {}) {
  return (entry) => {
    const severity = entry?.severity || 'INFO';
    const message = entry?.message || entry?.event || 'relay_request';
    const fields = { ...entry };
    delete fields.severity;
    delete fields.message;
    if (severity === 'ERROR' && !capSeverityAtWarn) {
      logger?.error?.(message, fields);
    } else if (severity === 'WARNING' || (severity === 'ERROR' && capSeverityAtWarn)) {
      logger?.warn?.(message, fields);
    } else {
      logger?.info?.(message, fields);
    }
  };
}

async function probeUrl(url, {
  headers = {},
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  logger = defaultLogger,
  target = ''
} = {}) {
  try {
    const res = await tracedFetch(
      url,
      { method: 'GET', headers },
      {
        fetchImpl,
        timeoutMs,
        target,
        logger: createProbeTraceLogger(logger, { capSeverityAtWarn: true }),
        logErrorBody: false
      }
    );
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (err) {
    const timedOut = err?.name === 'AbortError' || err?.name === 'TimeoutError';
    return { ok: false, error: timedOut ? 'timeout' : 'unreachable' };
  }
}

async function runWithTimeout(promise, timeoutMs) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('timeout');
      err.name = 'AbortError';
      reject(err);
    }, timeoutMs);
  });
  // Prevent late rejections after timeout from becoming unhandled rejections.
  promise.catch((err) => ignoreExpectedError('late readiness probe rejection after timeout', err));
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

async function probePiRelayStatus(url, { headers = {}, timeoutMs = DEFAULT_READINESS_TIMEOUT_MS, fetchImpl = globalThis.fetch, logger = defaultLogger, target = 'pi-relay-ready' } = {}) {
  try {
    const res = await tracedFetch(
      url,
      { method: 'GET', headers },
      {
        fetchImpl,
        timeoutMs,
        target,
        logger: createProbeTraceLogger(logger, { capSeverityAtWarn: true }),
        logErrorBody: false
      }
    );
    if (!res.ok) {
      const reason = (res.status === 401 || res.status === 403)
        ? `HTTP ${res.status} (relay token mismatch or unauthorized)`
        : `HTTP ${res.status}`;
      logger?.warn?.('Pi relay readiness check failed', {
        event: 'readiness_pi_relay_failed',
        status: res.status,
        reason: (res.status === 401 || res.status === 403) ? 'token_mismatch' : 'upstream_status'
      });
      return { ok: false, status: res.status, error: reason };
    }
    if (typeof res.json === 'function') {
      let data;
      try {
        data = await res.json();
      } catch (parseErr) {
        logger?.warn?.('Pi relay readiness check returned invalid JSON', {
          event: 'readiness_pi_relay_failed',
          status: res.status,
          reason: 'invalid_json',
          errorMessage: String(parseErr?.message || parseErr).slice(0, 200)
        });
        return { ok: false, status: res.status, error: 'Invalid Pi status JSON response' };
      }
      if (!data || typeof data !== 'object') {
        logger?.warn?.('Pi relay readiness check returned non-object payload', {
          event: 'readiness_pi_relay_failed',
          status: res.status,
          reason: 'invalid_payload'
        });
        return { ok: false, status: res.status, error: 'Invalid Pi status payload' };
      }
      const tts = data.tts === true;
      const stt = data.stt === true;
      if (!tts && !stt) {
        logger?.warn?.('Pi relay reports all voice services unavailable', {
          event: 'readiness_pi_relay_failed',
          status: res.status,
          reason: 'voice_services_down',
          tts: false,
          stt: false
        });
        return { ok: false, status: res.status, tts: false, stt: false, error: 'Pi voice services unavailable (tts=false, stt=false)' };
      }
      return { ok: true, status: res.status, tts, stt };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const timedOut = err?.name === 'AbortError' || err?.name === 'TimeoutError';
    const errorText = timedOut ? 'timeout' : String(err?.message || err);
    logger?.warn?.('Pi relay readiness probe threw error', {
      event: 'readiness_pi_relay_failed',
      reason: timedOut ? 'timeout' : 'network_error',
      errorMessage: errorText.slice(0, 200)
    });
    return { ok: false, error: errorText };
  }
}

async function probeFirestore({
  env,
  timeoutMs,
  getAdminDbImpl,
  getNetGuardAdminDbImpl,
  logger = defaultLogger
}) {
  const useAdminReader = adminReaderEnabled(env);
  const useNetGuardAdmin = netGuardAdminEnabled(env);
  if (!useAdminReader && !useNetGuardAdmin) {
    return { ok: true, skipped: true };
  }

  try {
    const db = await runWithTimeout(
      Promise.resolve().then(() => (useAdminReader ? getAdminDbImpl(env) : getNetGuardAdminDbImpl(env))),
      timeoutMs
    );
    if (!db || typeof db.collection !== 'function') {
      logger?.warn?.('Firestore readiness check failed: admin client unavailable', {
        event: 'readiness_firestore_failed',
        reason: 'unavailable'
      });
      return { ok: false, error: 'unavailable' };
    }
    await runWithTimeout(
      Promise.resolve().then(() => db.collection('_health').doc('ping').get()),
      timeoutMs
    );
    return { ok: true };
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    const reason = timedOut ? 'timeout' : 'unavailable';
    logger?.warn?.('Firestore readiness probe failed', {
      event: 'readiness_firestore_failed',
      reason,
      errorName: err?.name || 'Error',
      errorMessage: sanitizeLogString(err?.message || err, 200)
    });
    return { ok: false, error: reason };
  }
}

function resolveImageWorkerUrl(env = process.env) {
  const raw = String(
    env.CLOUDFLARE_IMAGE_API_URL ||
    env.CLOUDFLARE_WORKER_URL ||
    env.FREE_IMAGE_API_URL ||
    ''
  ).trim();
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

async function inspectNetGuard(netGuardService, timeoutMs, { logger = defaultLogger } = {}) {
  if (!netGuardService || !netGuardService.config?.local) {
    return { ok: true, skipped: true };
  }
  try {
    if (typeof netGuardService.status === 'function') {
      const st = await runWithTimeout(
        Promise.resolve().then(() => netGuardService.status({ includeDevices: false })),
        timeoutMs
      );
      const healthy = st?.piholeOk !== false && !st?.error;
      if (!healthy) {
        logger?.warn?.('NetGuard readiness check reported unhealthy Pi-hole state', {
          event: 'readiness_netguard_failed',
          reason: 'pihole_unavailable',
          ...(st?.error ? { errorMessage: sanitizeLogString(st.error, 200) } : {})
        });
        return { ok: false, error: 'pihole_unavailable' };
      }
      return { ok: true };
    }
    const healthy = netGuardService.piholeOk !== false && !netGuardService.lastError;
    if (!healthy) {
      logger?.warn?.('NetGuard readiness check reported unhealthy Pi-hole state', {
        event: 'readiness_netguard_failed',
        reason: 'pihole_unavailable',
        ...(netGuardService.lastError ? { errorMessage: sanitizeLogString(netGuardService.lastError, 200) } : {})
      });
      return { ok: false, error: 'pihole_unavailable' };
    }
    return { ok: true };
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    logger?.warn?.('NetGuard readiness check threw error', {
      event: 'readiness_netguard_failed',
      reason: timedOut ? 'timeout' : 'exception',
      errorName: err?.name || 'Error',
      errorMessage: sanitizeLogString(err?.message || err, 200)
    });
    return { ok: false, error: 'pihole_unavailable' };
  }
}
/**
 * Evaluates tiered readiness of dependencies for GET /readyz:
 *  - Critical (failure -> HTTP 503):
 *      - GEMINI_API_KEY configured
 *      - Configured Rex AGY relay (/api/rex/ready)
 *      - Configured Pi voice relay (/status)
 *      - Firestore Admin (_health/ping) when adminReaderEnabled or netGuardAdminEnabled
 *  - Non-critical (failure -> HTTP 200 with status: "degraded"):
 *      - Configured Cloudflare Image Worker (/health)
 *      - Local NetGuard Pi-hole in-memory health state (no extra Pi-hole network call)
 */
export async function checkServerReadiness({
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
  netGuardService = null,
  getAdminDbImpl = getAdminDb,
  getNetGuardAdminDbImpl = getNetGuardAdminDb,
  logger = defaultLogger
} = {}) {
  const startedAt = Date.now();
  const geminiConfigured = Boolean(String(env.GEMINI_API_KEY || '').trim());
  const checks = {
    gemini: { ok: geminiConfigured, ...(geminiConfigured ? {} : { error: 'GEMINI_API_KEY is not configured' }) }
  };

  const probes = [];
  const rexCfg = getRexRelayConfig(env);
  if (rexCfg) {
    probes.push(
      probeUrl(`${rexCfg.url}/api/rex/ready`, {
        timeoutMs,
        fetchImpl,
        logger,
        target: 'rex-relay-ready'
      }).then((result) => {
        checks.rexRelay = result;
      })
    );
  } else {
    checks.rexRelay = { ok: true, skipped: true };
  }

  const piCfg = getPiRelayConfig(env);
  if (piCfg) {
    probes.push(
      probePiRelayStatus(`${piCfg.url}/status`, {
        headers: { Authorization: `Bearer ${piCfg.token}` },
        timeoutMs,
        fetchImpl,
        logger,
        target: 'pi-relay-ready'
      }).then((result) => {
        checks.piRelay = result;
      })
    );
  } else {
    checks.piRelay = { ok: true, skipped: true };
  }

  probes.push(
    probeFirestore({ env, timeoutMs, getAdminDbImpl, getNetGuardAdminDbImpl, logger }).then((result) => {
      checks.firestore = result;
    })
  );

  const workerUrl = resolveImageWorkerUrl(env);
  if (workerUrl) {
    probes.push(
      probeUrl(`${workerUrl}/health`, {
        timeoutMs,
        fetchImpl,
        logger,
        target: 'image-worker-health'
      }).then((result) => {
        checks.imageWorker = result;
      })
    );
  } else {
    checks.imageWorker = { ok: true, skipped: true };
  }

  probes.push(
    inspectNetGuard(netGuardService, timeoutMs, { logger }).then((result) => {
      checks.netGuard = result;
    })
  );

  await Promise.all(probes);

  const criticalChecks = [checks.gemini, checks.rexRelay, checks.piRelay, checks.firestore];
  const criticalOk = criticalChecks.every((c) => c?.ok === true);
  const allOk = Object.values(checks).every((c) => c?.ok === true);
  const readinessStatus = allOk ? 'ok' : 'degraded';

  if (!criticalOk || readinessStatus === 'degraded') {
    const failedChecks = Object.entries(checks)
      .filter(([, result]) => result?.ok !== true)
      .map(([name]) => name);
    const durationMs = Math.max(0, Date.now() - startedAt);
    const summaryFields = {
      event: 'readiness_check_degraded',
      status: criticalOk ? 200 : 503,
      readinessStatus,
      ok: criticalOk,
      criticalFailure: !criticalOk,
      failedChecks,
      durationMs
    };
    if (!criticalOk && typeof logger?.error === 'function') {
      logger.error(`Readiness check failed: ${failedChecks.join(', ')}`, summaryFields);
    } else {
      logger?.warn?.(`Readiness check degraded: ${failedChecks.join(', ')}`, summaryFields);
    }
  }

  return { ok: criticalOk, status: readinessStatus, checks };
}

export function createReadinessHandler(options = {}) {
  // /readyz is public and each check calls Cloud Run and the Pi: share one result for a few
  // seconds (and one in-flight check), so hammering it cannot fan out upstream traffic.
  const ttlMs = Number.isFinite(options.cacheMs) ? options.cacheMs : 10000;
  let cached = null;
  let cachedAt = 0;
  let inFlight = null;
  return async function handleReadinessRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    let result;
    if (cached && Date.now() - cachedAt < ttlMs) {
      result = cached;
    } else {
      if (!inFlight) {
        inFlight = checkServerReadiness(options).finally(() => { inFlight = null; });
      }
      result = await inFlight;
      cached = result;
      cachedAt = Date.now();
    }
    return res.status(result.ok ? 200 : 503).json({
      status: result.status,
      checks: result.checks
    });
  };
}

/**
 * 4-argument Express global error boundary.
 * Logs structured Cloud Logging JSON errors and returns JSON HTTP 400 or 500 without leaking stack traces.
 */
export function createErrorMiddleware({ logger = defaultLogger } = {}) {
  return function expressErrorHandler(err, req, res, next) {
    if (res.headersSent) {
      return next(err);
    }

    const isBadRequest =
      err?.type === 'entity.parse.failed' ||
      err?.status === 400 ||
      err?.statusCode === 400;
    const explicitStatus = Number(err?.status || err?.statusCode);
    const status = isBadRequest
      ? 400
      : (Number.isInteger(explicitStatus) && explicitStatus >= 400 && explicitStatus < 600 ? explicitStatus : 500);

    const rawUrl = String(req?.originalUrl || req?.path || '/');
    const pathOnly = rawUrl.split('?')[0] || '/';
    const message = sanitizeLogString(err?.message || err, 300) || 'Express request error';
    const fields = {
      event: 'express_error',
      method: req?.method,
      path: pathOnly,
      status,
      errorName: err?.name || 'Error'
    };

    if (status >= 500) {
      const stackTrace = formatSanitizedStackTrace(err);
      if (stackTrace) {
        fields.stackTrace = stackTrace;
      }
      logger.error(message, fields);
    } else if (typeof logger.warn === 'function') {
      logger.warn(message, fields);
    } else {
      logger.error(message, fields);
    }

    return res.status(status).json({
      error: status === 400 ? 'Invalid request payload' : 'Internal server error'
    });
  };
}

/**
 * Registers SIGTERM, SIGINT, uncaughtException, and unhandledRejection handlers with
 * duplicate-signal protection, async cleanup hook (e.g. netGuardService.stop() + streamTelemetryService.stop()),
 * and bounded drain timeout.
 */
export function registerProcessHandlers({
  server,
  onShutdown = () => {},
  processRef = process,
  drainTimeoutMs = DEFAULT_DRAIN_TIMEOUT_MS,
  logger = defaultLogger
} = {}) {
  let shuttingDown = false;
  const logInfo = typeof logger.info === 'function' ? logger.info.bind(logger) : logger.error.bind(logger);
  const logWarn = typeof logger.warn === 'function' ? logger.warn.bind(logger) : logger.error.bind(logger);
  const logError = logger.error.bind(logger);

  function shutdown(signal, exitCode, detail) {
    if (shuttingDown) {
      logWarn(`Duplicate shutdown signal ignored: ${signal}`, {
        event: 'shutdown_duplicate_ignored',
        signal
      });
      return;
    }
    shuttingDown = true;

    const shutdownFields = {
      event: 'process_shutdown',
      signal,
      exitCode,
      ...(detail ? { detail } : {})
    };
    if (exitCode === 0) {
      logInfo(`Process shutting down (${signal})`, shutdownFields);
    } else {
      logError(`Process shutting down due to ${signal}`, shutdownFields);
    }

    let exited = false;
    const finishExit = () => {
      if (exited) return;
      exited = true;
      clearTimeout(forceTimer);
      processRef.exit(exitCode);
    };

    const forceTimer = setTimeout(() => {
      if (exited) return;
      logError(`Shutdown drain timeout exceeded (${drainTimeoutMs}ms)`, {
        event: 'shutdown_drain_timeout',
        signal,
        drainTimeoutMs
      });
      finishExit();
    }, drainTimeoutMs);
    forceTimer.unref?.();

    const shutdownHookPromise = Promise.resolve()
      .then(() => onShutdown())
      .catch((err) => {
        logError(`Shutdown hook failed: ${String(err?.message || err).slice(0, 300)}`, {
          event: 'shutdown_hook_failed',
          errorName: err?.name || 'Error'
        });
      });

    const serverClosePromise = (server && typeof server.close === 'function')
      ? new Promise((resolve) => {
          try {
            server.close((err) => {
              if (err) {
                logError(`Server close failed: ${String(err?.message || err).slice(0, 300)}`, {
                  event: 'server_close_failed',
                  errorName: err?.name || 'Error'
                });
              }
              resolve();
            });
          } catch (err) {
            logError(`Server close failed: ${String(err?.message || err).slice(0, 300)}`, {
              event: 'server_close_failed',
              errorName: err?.name || 'Error'
            });
            resolve();
          }
        })
      : Promise.resolve();

    return Promise.allSettled([serverClosePromise, shutdownHookPromise]).then(() => {
      finishExit();
    });
  }

  const onSigterm = () => shutdown('SIGTERM', 0);
  const onSigint = () => shutdown('SIGINT', 0);
  const onUncaughtException = (err) => {
    shutdown('uncaughtException', 1, {
      name: err?.name || 'Error',
      message: String(err?.message || err).slice(0, 300)
    });
  };
  const onUnhandledRejection = (reason) => {
    shutdown('unhandledRejection', 1, {
      name: reason?.name || 'Error',
      message: String(reason?.message || reason).slice(0, 300)
    });
  };

  processRef.on('SIGTERM', onSigterm);
  processRef.on('SIGINT', onSigint);
  processRef.on('uncaughtException', onUncaughtException);
  processRef.on('unhandledRejection', onUnhandledRejection);

  return {
    shutdown,
    dispose() {
      processRef.off?.('SIGTERM', onSigterm);
      processRef.off?.('SIGINT', onSigint);
      processRef.off?.('uncaughtException', onUncaughtException);
      processRef.off?.('unhandledRejection', onUnhandledRejection);
    }
  };
}
