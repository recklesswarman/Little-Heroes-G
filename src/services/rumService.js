// Deferred first-party RUM & Core Web Vitals collector (loaded after Stage-1 render).
import { serverApiUrl } from './serverApi.js';
import { ignoreExpectedError } from './telemetryService.js';
import { buildRumBatch, MAX_RUM_BATCH_ITEMS, rateWebVital } from '../utils/rumSchema.js';

export const RUM_ENDPOINT = '/api/telemetry/rum';
export const MAX_RUM_PAYLOAD_BYTES = 8 * 1024;
export const MAX_BEACONS_PER_SESSION = 20;

const CUMULATIVE_VITALS = new Set(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']);

let initialized = false;
let beaconsSent = 0;
let customTransport = null;
let queuedMetrics = [];
let queuedEvents = [];
let activeObservers = [];
let lifecycleListeners = [];
let lcpValue = null;
let clsValue = 0;
let clsSeen = false;
let clsSessionValue = 0;
let clsSessionEntries = [];
let inpWorst = 0;
let inpSeen = false;

function getNavEntry() {
  try {
    return typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
      ? performance.getEntriesByType('navigation')[0]
      : null;
  } catch (err) {
    ignoreExpectedError('navigation timing unavailable', err);
    return null;
  }
}

function getDisplayMode() {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    for (const mode of ['fullscreen', 'standalone', 'minimal-ui']) {
      if (window.matchMedia(`(display-mode: ${mode})`).matches) return mode;
    }
    return typeof navigator !== 'undefined' && navigator.standalone === true ? 'standalone' : 'browser';
  } catch (err) {
    ignoreExpectedError('display-mode media query unsupported', err);
    return undefined;
  }
}

export function recordRumMetric(name, value, extra = {}) {
  if (typeof name !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) return;
  const entry = { name, value };
  const rating = extra.rating || rateWebVital(name, value);
  if (rating) entry.rating = rating;
  if (extra.outcome) entry.outcome = extra.outcome;

  if (CUMULATIVE_VITALS.has(name)) {
    const idx = queuedMetrics.findIndex((m) => m.name === name);
    if (idx >= 0) {
      queuedMetrics[idx] = entry;
      return;
    }
  }
  if (queuedMetrics.length < MAX_RUM_BATCH_ITEMS) queuedMetrics.push(entry);
}

export function recordRumEvent(name, extra = {}) {
  if (typeof name !== 'string' || queuedEvents.length >= MAX_RUM_BATCH_ITEMS) return;
  const entry = { name };
  if (extra.outcome) entry.outcome = extra.outcome;
  if (typeof extra.durationMs === 'number' && Number.isFinite(extra.durationMs)) entry.durationMs = extra.durationMs;
  queuedEvents.push(entry);
}

function ingestQueuedItem(item) {
  if (!item || typeof item !== 'object') return;
  if (item.kind === 'metric') recordRumMetric(item.name, item.value, item);
  else if (item.kind === 'event') recordRumEvent(item.name, item);
}

function drainEarlyQueue() {
  if (typeof window === 'undefined') return;
  window.__lhRumSink = ingestQueuedItem;
  const early = Array.isArray(window.__lhRumQueue) ? window.__lhRumQueue : [];
  if (early.length) early.splice(0, early.length).forEach(ingestQueuedItem);
}

function observe(options, onEntries) {
  if (typeof PerformanceObserver !== 'function') return;
  try {
    const obs = new PerformanceObserver((list) => {
      try {
        onEntries(list.getEntries());
      } catch (err) {
        ignoreExpectedError('observer callback failed', err);
      }
    });
    obs.observe(options);
    activeObservers.push(obs);
  } catch (err) {
    ignoreExpectedError('PerformanceObserver type unsupported', err);
  }
}

function startWebVitalsObservers() {
  const nav = getNavEntry();
  if (nav && typeof nav.responseStart === 'number' && Number.isFinite(nav.responseStart) && nav.responseStart >= 0) {
    recordRumMetric('TTFB', nav.responseStart);
  }
  observe({ type: 'paint', buffered: true }, (entries) => {
    for (const e of entries) {
      if (e.name === 'first-contentful-paint' && typeof e.startTime === 'number') recordRumMetric('FCP', e.startTime);
    }
  });
  observe({ type: 'largest-contentful-paint', buffered: true }, (entries) => {
    const last = entries[entries.length - 1];
    if (last && typeof last.startTime === 'number') lcpValue = last.startTime;
  });
  observe({ type: 'layout-shift', buffered: true }, (entries) => {
    for (const e of entries) {
      if (e.hadRecentInput || typeof e.value !== 'number') continue;
      clsSeen = true;
      const first = clsSessionEntries[0];
      const prev = clsSessionEntries[clsSessionEntries.length - 1];
      if (clsSessionValue && first && prev && e.startTime - prev.startTime < 1000 && e.startTime - first.startTime < 5000) {
        clsSessionValue += e.value;
        clsSessionEntries.push(e);
      } else {
        clsSessionValue = e.value;
        clsSessionEntries = [e];
      }
      if (clsSessionValue > clsValue) clsValue = clsSessionValue;
    }
  });
  observe({ type: 'event', buffered: true, durationThreshold: 40 }, (entries) => {
    for (const e of entries) {
      if (!e.interactionId || typeof e.duration !== 'number') continue;
      inpSeen = true;
      if (e.duration > inpWorst) inpWorst = e.duration;
    }
  });
}

function sendRumPayload(payload) {
  const json = JSON.stringify(payload);
  if (json.length > MAX_RUM_PAYLOAD_BYTES) return false;
  const url = serverApiUrl(RUM_ENDPOINT);
  if (typeof customTransport === 'function') {
    customTransport(url, payload, json);
    return true;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const body = typeof Blob !== 'undefined' ? new Blob([json], { type: 'text/plain' }) : json;
      if (navigator.sendBeacon(url, body)) return true;
    } catch (err) {
      ignoreExpectedError('sendBeacon blocked in WebView', err);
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
        req.catch((err) => ignoreExpectedError('RUM beacon POST failed', err));
      }
      return true;
    } catch (err) {
      ignoreExpectedError('fetch blocked by browser', err);
    }
  }
  return false;
}

export function flushRum() {
  try {
    drainEarlyQueue();
    if (lcpValue !== null) { recordRumMetric('LCP', lcpValue); lcpValue = null; }
    if (clsSeen) { recordRumMetric('CLS', clsValue); clsSeen = false; }
    if (inpSeen) { recordRumMetric('INP', inpWorst); inpSeen = false; }
    if (!queuedMetrics.length && !queuedEvents.length) return { sent: false, reason: 'empty' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { sent: false, reason: 'offline' };
    if (beaconsSent >= MAX_BEACONS_PER_SESSION) {
      queuedMetrics = [];
      queuedEvents = [];
      return { sent: false, reason: 'session_cap' };
    }
    const nav = getNavEntry();
    const navType = nav?.type === 'back_forward' ? 'back-forward' : nav?.type;
    const payload = buildRumBatch({
      release: typeof window !== 'undefined' ? window.__LITTLE_HEROES_VERSION__ : 'unknown',
      route: typeof window !== 'undefined' && window.location ? window.location.pathname : '/',
      navigationType: navType,
      displayMode: getDisplayMode(),
      connectionType: typeof navigator !== 'undefined' ? navigator.connection?.effectiveType : undefined,
      metrics: queuedMetrics.splice(0, MAX_RUM_BATCH_ITEMS),
      events: queuedEvents.splice(0, MAX_RUM_BATCH_ITEMS)
    });
    if (!payload) return { sent: false, reason: 'invalid' };
    const sent = sendRumPayload(payload);
    if (sent) beaconsSent += 1;
    return { sent, reason: sent ? 'sent' : 'no_transport', payload };
  } catch (err) {
    ignoreExpectedError('RUM flush must never throw', err);
    return { sent: false, reason: 'internal_error' };
  }
}

function addManagedListener(target, type, handler) {
  if (!target || typeof target.addEventListener !== 'function') return;
  target.addEventListener(type, handler);
  lifecycleListeners.push({ target, type, handler });
}

export function initRum() {
  if (initialized) return;
  initialized = true;
  try {
    drainEarlyQueue();
    startWebVitalsObservers();
    if (typeof document !== 'undefined') {
      addManagedListener(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushRum();
      });
    }
    if (typeof window !== 'undefined') {
      addManagedListener(window, 'pagehide', () => flushRum());
    }
  } catch (err) {
    ignoreExpectedError('RUM init unsupported environment', err);
  }
}

export function resetRumState({ transport = null } = {}) {
  for (const obs of activeObservers) {
    try { obs.disconnect(); } catch (err) { ignoreExpectedError('observer disconnect during reset', err); }
  }
  activeObservers = [];
  for (const { target, type, handler } of lifecycleListeners) {
    try { target.removeEventListener(type, handler); } catch (err) { ignoreExpectedError('listener cleanup during reset', err); }
  }
  lifecycleListeners = [];
  initialized = false;
  beaconsSent = 0;
  customTransport = transport;
  queuedMetrics = [];
  queuedEvents = [];
  lcpValue = null;
  clsValue = 0;
  clsSeen = false;
  clsSessionValue = 0;
  clsSessionEntries = [];
  inpWorst = 0;
  inpSeen = false;
  if (typeof window !== 'undefined' && window.__lhRumSink === ingestQueuedItem) delete window.__lhRumSink;
}
