// First-party RUM & Web Vitals ingestion service (POST /api/telemetry/rum)
// and lightweight per-instance diagnostic summary (GET /api/health/rum).
//
// Every incoming payload (<= 8 KB, JSON sent as text/plain or application/json) is
// re-validated through the shared zero-PII allowlist in src/utils/rumSchema.js.
// Structured `client_rum` records are emitted via server/logger.js writeLog with flat
// numeric top-level summary fields (`bootStallMs`, `lcpMs`, `inpMs`, `clsScore`, etc.)
// so Cloud Monitoring log-based counter and distribution metrics aggregate across all
// scaled Cloud Run instances. The in-memory ring buffers backing GET /api/health/rum
// are intentionally instance-local diagnostics (reset on deploy or instance recycle).

import { writeLog } from './logger.js';
import {
  buildRumBatch,
  RUM_METRIC_NAMES,
  RUM_EVENT_NAMES
} from '../src/utils/rumSchema.js';

export const MAX_RUM_BYTES = 8 * 1024;
const DEFAULT_MAX_SAMPLES_PER_METRIC = 200;
const DEFAULT_MAX_TRACKED_ROUTES = 32;
const DEFAULT_MAX_TRACKED_RELEASES = 20;

const FLAT_METRIC_FIELD_BY_NAME = Object.freeze({
  boot_stall_ms: 'bootStallMs',
  LCP: 'lcpMs',
  INP: 'inpMs',
  CLS: 'clsScore',
  FCP: 'fcpMs',
  TTFB: 'ttfbMs',
  stage1_mount_ms: 'stage1MountMs',
  auth_ready_ms: 'authReadyMs',
  stage2_cloud_bootstrap_ms: 'stage2CloudBootstrapMs'
});

/**
 * Extracts flat top-level numeric summary fields and boot-stall flag from a
 * validated `buildRumBatch` record so Cloud Logging counter and distribution
 * metrics can filter/extract values without nested array queries.
 */
export function extractRumLogSummary(record) {
  const summary = {
    hasBootStall: false
  };
  if (Array.isArray(record?.metrics)) {
    for (const m of record.metrics) {
      const field = FLAT_METRIC_FIELD_BY_NAME[m?.name];
      if (!field || typeof m.value !== 'number' || !Number.isFinite(m.value)) continue;
      summary[field] = summary[field] === undefined ? m.value : Math.max(summary[field], m.value);
    }
  }
  if (Array.isArray(record?.events)) {
    for (const ev of record.events) {
      if (ev?.name === 'boot_stall') {
        summary.hasBootStall = true;
        if (typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)) {
          summary.bootStallMs = summary.bootStallMs === undefined
            ? ev.durationMs
            : Math.max(summary.bootStallMs, ev.durationMs);
        }
      }
    }
  }
  return summary;
}

function parseRawBody(body) {
  if (body == null || Array.isArray(body)) return { errorStatus: 400 };
  let text;
  if (Buffer.isBuffer(body)) {
    if (body.byteLength > MAX_RUM_BYTES) return { errorStatus: 413 };
    text = body.toString('utf8');
  } else if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_RUM_BYTES) return { errorStatus: 413 };
    text = body;
  } else if (typeof body === 'object') {
    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_RUM_BYTES) return { errorStatus: 413 };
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

function createRingBuffer(capacity) {
  const buf = new Float64Array(capacity);
  let count = 0;
  let index = 0;

  return {
    push(value) {
      buf[index] = value;
      index = (index + 1) % capacity;
      if (count < capacity) count += 1;
    },
    stats() {
      if (count === 0) return { count: 0, p50: null, p95: null };
      const sorted = Array.from(buf.subarray(0, count)).sort((a, b) => a - b);
      const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
      return {
        count,
        p50: pick(0.5),
        p95: pick(0.95)
      };
    },
    reset() {
      count = 0;
      index = 0;
    }
  };
}

export function createRumTelemetryService({
  log = writeLog,
  now = () => Date.now(),
  maxSamplesPerMetric = DEFAULT_MAX_SAMPLES_PER_METRIC,
  maxTrackedRoutes = DEFAULT_MAX_TRACKED_ROUTES,
  maxTrackedReleases = DEFAULT_MAX_TRACKED_RELEASES
} = {}) {
  let totalBatches = 0;
  let bootStalls = 0;
  const metricBuffers = Object.fromEntries(
    RUM_METRIC_NAMES.map((name) => [name, createRingBuffer(maxSamplesPerMetric)])
  );
  const eventCounts = Object.fromEntries(RUM_EVENT_NAMES.map((name) => [name, 0]));
  const byRoute = {};
  const byRelease = {};

  function incrementBoundedMap(map, key, maxKeys) {
    const targetKey = Object.hasOwn(map, key) || Object.keys(map).length < maxKeys ? key : 'other';
    map[targetKey] = (map[targetKey] || 0) + 1;
  }

  function recordBatch(record) {
    totalBatches += 1;
    incrementBoundedMap(byRoute, record.route, maxTrackedRoutes);
    incrementBoundedMap(byRelease, record.release, maxTrackedReleases);

    if (Array.isArray(record.metrics)) {
      for (const m of record.metrics) {
        metricBuffers[m.name]?.push(m.value);
      }
    }
    if (Array.isArray(record.events)) {
      for (const ev of record.events) {
        if (Object.hasOwn(eventCounts, ev.name)) {
          eventCounts[ev.name] += 1;
        }
        if (ev.name === 'boot_stall') {
          bootStalls += 1;
        }
      }
    }
  }

  function handleIngest(req, res, deps = {}) {
    const logFn = typeof deps.log === 'function' ? deps.log : log;
    const parsed = parseRawBody(req.body);
    if (parsed.errorStatus === 413) {
      return res.status(413).json({ ok: false, error: 'RUM payload exceeds 8 KB limit.' });
    }
    if (parsed.errorStatus) {
      return res.status(400).json({ ok: false, error: 'Invalid RUM payload.' });
    }
    const record = buildRumBatch(parsed.data);
    if (!record) {
      return res.status(400).json({ ok: false, error: 'Invalid RUM payload.' });
    }

    recordBatch(record);

    const summary = extractRumLogSummary(record);
    const level = summary.hasBootStall ? 'warning' : 'info';
    logFn(level, 'client_rum', { event: 'client_rum', ...record, ...summary });
    return res.status(204).end();
  }

  /**
   * Returns a lightweight, instance-local diagnostic snapshot from this process's
   * in-memory ring buffers. For fleet-wide rollups across Cloud Run instances,
   * query the Cloud Monitoring `little_heroes_apphosting_rum_*` log-based metrics.
   */
  function getHealthSnapshot() {
    const metrics = {};
    for (const name of RUM_METRIC_NAMES) {
      metrics[name] = metricBuffers[name].stats();
    }
    return {
      ok: true,
      scope: 'instance',
      timestamp: new Date(now()).toISOString(),
      totalBatches,
      bootStalls,
      metrics,
      events: { ...eventCounts },
      byRoute: { ...byRoute },
      byRelease: { ...byRelease }
    };
  }

  function handleHealth(req, res) {
    return res.status(200).json(getHealthSnapshot());
  }

  function reset() {
    totalBatches = 0;
    bootStalls = 0;
    for (const name of RUM_METRIC_NAMES) metricBuffers[name].reset();
    for (const name of RUM_EVENT_NAMES) eventCounts[name] = 0;
    for (const key of Object.keys(byRoute)) delete byRoute[key];
    for (const key of Object.keys(byRelease)) delete byRelease[key];
  }

  return {
    handleIngest,
    handleHealth,
    getHealthSnapshot,
    reset
  };
}

export const rumTelemetryService = createRumTelemetryService();
export const handleRumTelemetryRequest = (req, res, deps) => rumTelemetryService.handleIngest(req, res, deps);
export const handleRumHealthRequest = (req, res) => rumTelemetryService.handleHealth(req, res);
