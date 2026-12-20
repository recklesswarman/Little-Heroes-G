// Shared, dependency-free allowlist schema for first-party RUM & Web Vitals telemetry.
// Used by browser (src/services/rumService.js) and Express (server/rumTelemetryService.js).
import { normalizeTelemetryRoute, safeRelease } from './telemetrySchema.js';

export const RUM_SCHEMA_VERSION = 1;
export const MAX_RUM_BATCH_ITEMS = 30;
export const MAX_RUM_LATENCY_MS = 300_000;
export const MAX_RUM_CLS = 100;

export const RUM_METRIC_NAMES = Object.freeze([
  'LCP', 'INP', 'CLS', 'FCP', 'TTFB',
  'stage1_mount_ms', 'auth_ready_ms', 'stage2_cloud_bootstrap_ms', 'boot_stall_ms'
]);

export const RUM_EVENT_NAMES = Object.freeze([
  'boot_stall', 'auth_timeout_hit', 'cloud_local_first_fallback',
  'sw_offline_ready', 'sw_update_found', 'sw_update_check',
  'pwa_install_prompt', 'pwa_installed', 'network_offline', 'network_online'
]);

export const RUM_RATINGS = Object.freeze(['good', 'needs-improvement', 'poor']);
export const RUM_NAVIGATION_TYPES = Object.freeze(['navigate', 'reload', 'back-forward', 'prerender']);
export const RUM_DISPLAY_MODES = Object.freeze(['browser', 'standalone', 'minimal-ui', 'fullscreen']);
export const RUM_CONNECTION_TYPES = Object.freeze(['slow-2g', '2g', '3g', '4g', 'unknown']);
export const RUM_OUTCOMES = Object.freeze(['success', 'fallback', 'timeout', 'error']);

const METRIC_SET = new Set(RUM_METRIC_NAMES);
const EVENT_SET = new Set(RUM_EVENT_NAMES);
const RATING_SET = new Set(RUM_RATINGS);
const NAV_SET = new Set(RUM_NAVIGATION_TYPES);
const DISPLAY_SET = new Set(RUM_DISPLAY_MODES);
const CONN_SET = new Set(RUM_CONNECTION_TYPES);
const OUTCOME_SET = new Set(RUM_OUTCOMES);

const THRESHOLDS = { LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] };

const pickEnum = (v, set) => (typeof v === 'string' && set.has(v) ? v : undefined);

export function rateWebVital(name, value) {
  const t = THRESHOLDS[name];
  if (!t || typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value <= t[0] ? 'good' : (value <= t[1] ? 'needs-improvement' : 'poor');
}

export function clampRumMetricValue(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (name === 'CLS') return Math.round(Math.min(MAX_RUM_CLS, Math.max(0, value)) * 1e4) / 1e4;
  return Math.round(Math.min(MAX_RUM_LATENCY_MS, Math.max(0, value)) * 10) / 10;
}

export function sanitizeRumMetric(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = pickEnum(raw.name, METRIC_SET);
  if (!name) return null;
  const value = clampRumMetricValue(name, raw.value);
  if (value === null) return null;
  const out = { name, value };
  const rating = pickEnum(raw.rating, RATING_SET) || rateWebVital(name, value);
  if (rating) out.rating = rating;
  const outcome = pickEnum(raw.outcome, OUTCOME_SET);
  if (outcome) out.outcome = outcome;
  return out;
}

export function sanitizeRumEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = pickEnum(raw.name, EVENT_SET);
  if (!name) return null;
  const out = { name };
  const outcome = pickEnum(raw.outcome, OUTCOME_SET);
  if (outcome) out.outcome = outcome;
  if (raw.durationMs !== undefined) {
    const durationMs = clampRumMetricValue('boot_stall_ms', raw.durationMs);
    if (durationMs !== null) out.durationMs = durationMs;
  }
  return out;
}

export function buildRumBatch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawMetrics = Array.isArray(raw.metrics) ? raw.metrics.slice(0, MAX_RUM_BATCH_ITEMS) : [];
  const rawEvents = Array.isArray(raw.events) ? raw.events.slice(0, MAX_RUM_BATCH_ITEMS) : [];

  if (raw.type === 'boot_stall' && rawEvents.length === 0) {
    rawEvents.push({ name: 'boot_stall', outcome: 'timeout' });
    if (typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs)) {
      rawMetrics.push({ name: 'boot_stall_ms', value: raw.durationMs, outcome: 'timeout' });
    }
  }

  const metrics = rawMetrics.map(sanitizeRumMetric).filter(Boolean).slice(0, MAX_RUM_BATCH_ITEMS);
  const events = rawEvents.map(sanitizeRumEvent).filter(Boolean).slice(0, MAX_RUM_BATCH_ITEMS);
  if (!metrics.length && !events.length) return null;

  const record = {
    schema: RUM_SCHEMA_VERSION,
    release: safeRelease(raw.release ?? raw.version),
    route: normalizeTelemetryRoute(raw.route)
  };
  const navigationType = pickEnum(raw.navigationType, NAV_SET);
  if (navigationType) record.navigationType = navigationType;
  const displayMode = pickEnum(raw.displayMode, DISPLAY_SET);
  if (displayMode) record.displayMode = displayMode;
  const connectionType = pickEnum(raw.connectionType, CONN_SET);
  if (connectionType) record.connectionType = connectionType;
  if (metrics.length) record.metrics = metrics;
  if (events.length) record.events = events;
  return record;
}
