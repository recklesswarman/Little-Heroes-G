import { getRexRelayConfig } from './rexAgyRelay.js';
import { getPiRelayConfig } from './piRelayService.js';
import { logger as defaultLogger } from './logger.js';

export const DEFAULT_READINESS_TIMEOUT_MS = 2500;
export const DEFAULT_DRAIN_TIMEOUT_MS = 5000;

async function probeUrl(url, { headers = {}, timeoutMs = DEFAULT_READINESS_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    return { ok: false, error: timedOut ? 'timeout' : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function probePiRelayStatus(url, { headers = {}, timeoutMs = DEFAULT_READINESS_TIMEOUT_MS, fetchImpl = globalThis.fetch, logger = defaultLogger } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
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
    const timedOut = err?.name === 'AbortError';
    const errorText = timedOut ? 'timeout' : String(err?.message || err);
    logger?.warn?.('Pi relay readiness probe threw error', {
      event: 'readiness_pi_relay_failed',
      reason: timedOut ? 'timeout' : 'network_error',
      errorMessage: errorText.slice(0, 200)
    });
    return { ok: false, error: errorText };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluates readiness of core dependencies for GET /readyz:
 *  - GEMINI_API_KEY must be configured
 *  - Configured relays (Rex AGY relay and/or Pi voice relay) must respond OK within timeoutMs
 */
export async function checkServerReadiness({
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
  logger = defaultLogger
} = {}) {
  const geminiConfigured = Boolean(String(env.GEMINI_API_KEY || '').trim());
  const checks = {
    gemini: { ok: geminiConfigured, ...(geminiConfigured ? {} : { error: 'GEMINI_API_KEY is not configured' }) }
  };

  const probes = [];
  const rexCfg = getRexRelayConfig(env);
  if (rexCfg) {
    probes.push(
      probeUrl(`${rexCfg.url}/api/rex/health`, { timeoutMs, fetchImpl }).then((result) => {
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
        logger
      }).then((result) => {
        checks.piRelay = result;
      })
    );
  } else {
    checks.piRelay = { ok: true, skipped: true };
  }

  await Promise.all(probes);

  const ok = Object.values(checks).every((c) => c.ok === true);
  return { ok, status: ok ? 'ok' : 'degraded', checks };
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
 * Logs structured JSON errors and returns JSON HTTP 400 or 500 without leaking stack traces.
 */
export function createErrorMiddleware({ logger = console } = {}) {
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

    logger.error(JSON.stringify({
      level: 'error',
      event: 'express_error',
      method: req?.method,
      path: req?.originalUrl || req?.path,
      status,
      message: String(err?.message || err),
      ...(status >= 500 && err?.stack ? { stack: err.stack } : {})
    }));

    return res.status(status).json({
      error: status === 400 ? 'Invalid request payload' : 'Internal server error'
    });
  };
}

/**
 * Registers SIGTERM, uncaughtException, and unhandledRejection handlers with
 * duplicate-signal protection, cleanup hook (e.g. netGuardService.stop()), and bounded drain timeout.
 */
export function registerProcessHandlers({
  server,
  onShutdown = () => {},
  processRef = process,
  drainTimeoutMs = DEFAULT_DRAIN_TIMEOUT_MS,
  logger = console
} = {}) {
  let shuttingDown = false;

  function shutdown(signal, exitCode, detail) {
    if (shuttingDown) {
      logger.warn(JSON.stringify({ level: 'warn', event: 'shutdown_duplicate_ignored', signal }));
      return;
    }
    shuttingDown = true;

    logger.error(JSON.stringify({
      level: exitCode === 0 ? 'info' : 'error',
      event: 'process_shutdown',
      signal,
      exitCode,
      ...(detail ? { detail } : {})
    }));

    try {
      onShutdown();
    } catch (err) {
      logger.error(JSON.stringify({
        level: 'error',
        event: 'shutdown_hook_failed',
        message: String(err?.message || err)
      }));
    }

    const forceTimer = setTimeout(() => {
      logger.error(JSON.stringify({
        level: 'error',
        event: 'shutdown_drain_timeout',
        signal,
        drainTimeoutMs
      }));
      processRef.exit(exitCode);
    }, drainTimeoutMs);
    forceTimer.unref?.();

    if (server && typeof server.close === 'function') {
      try {
        server.close(() => {
          clearTimeout(forceTimer);
          processRef.exit(exitCode);
        });
      } catch (err) {
        clearTimeout(forceTimer);
        logger.error(JSON.stringify({
          level: 'error',
          event: 'server_close_failed',
          message: String(err?.message || err)
        }));
        processRef.exit(exitCode);
      }
    } else {
      clearTimeout(forceTimer);
      processRef.exit(exitCode);
    }
  }

  const onSigterm = () => shutdown('SIGTERM', 0);
  const onUncaughtException = (err) => {
    shutdown('uncaughtException', 1, {
      message: String(err?.message || err),
      stack: err?.stack
    });
  };
  const onUnhandledRejection = (reason) => {
    shutdown('unhandledRejection', 1, {
      message: String(reason?.message || reason),
      stack: reason?.stack
    });
  };

  processRef.on('SIGTERM', onSigterm);
  processRef.on('uncaughtException', onUncaughtException);
  processRef.on('unhandledRejection', onUnhandledRejection);

  return {
    shutdown,
    dispose() {
      processRef.off?.('SIGTERM', onSigterm);
      processRef.off?.('uncaughtException', onUncaughtException);
      processRef.off?.('unhandledRejection', onUnhandledRejection);
    }
  };
}
