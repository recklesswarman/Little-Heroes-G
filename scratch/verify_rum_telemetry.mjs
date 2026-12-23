// Verification suite for the first-party RUM beacon and Web Vitals pipeline:
// - Shared zero-PII allowlist schema (src/utils/rumSchema.js)
// - Server ingestion & bounded p50/p95 rollups (server/rumTelemetryService.js)
// - Express & Vite route wiring (POST /api/telemetry/rum, GET /api/health/rum)
// - Unconditional cold-start boot watchdog in index.html
// - Deferred client RUM collector, Web Vitals observers, startup marks, and PWA lifecycle hooks

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import express from 'express';

import {
  buildRumBatch,
  clampRumMetricValue,
  rateWebVital,
  sanitizeRumEvent,
  sanitizeRumMetric,
  RUM_METRIC_NAMES,
  RUM_EVENT_NAMES
} from '../src/utils/rumSchema.js';
import {
  markPerformance,
  measurePerformance,
  queueRumEvent,
  queueRumMetric
} from '../src/utils/rumQueue.js';
import {
  initRum,
  flushRum,
  recordRumMetric,
  recordRumEvent,
  resetRumState,
  MAX_BEACONS_PER_SESSION
} from '../src/services/rumService.js';
import {
  createRumTelemetryService,
  extractRumLogSummary,
  MAX_RUM_BYTES
} from '../server/rumTelemetryService.js';
import { formatLogEntry } from '../server/logger.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    ended: false,
    status(c) { this.statusCode = c; return this; },
    json(data) { this.body = data; this.ended = true; return this; },
    end() { this.ended = true; return this; }
  };
}

const SECRETS = [
  'Leo Smith', 'HERO-8842', 'K7Q2ZP', 'parent@example.com', 'uid_9f8e7d6c5b4a',
  'eyJhbGciOiJIUzI1NiJ9', 'token=abc123', 'Mozilla/5.0', '192.168.1.42'
];

function assertNoSecrets(serialized, where) {
  for (const s of SECRETS) {
    assert.ok(!serialized.includes(s), `${where} must not contain "${s}": ${serialized}`);
  }
}

console.log('🧪 First-Party RUM Beacon & Web Vitals Pipeline Suite');

// ---------------------------------------------------------------------------
// 1. Shared schema: allowlist, route normalization, numeric clamping, zero PII
// ---------------------------------------------------------------------------
await test('rumSchema strips unknown keys, blocks PII, normalizes routes, and validates enums', () => {
  const raw = {
    release: 'v1.0.0-abc1234',
    route: '/Little-Heroes-G/shop/HERO-8842?token=abc123#sync=K7Q2ZP',
    navigationType: 'navigate',
    displayMode: 'standalone',
    connectionType: '4g',
    kidName: 'Leo Smith',
    heroName: 'Leo Smith',
    email: 'parent@example.com',
    uid: 'uid_9f8e7d6c5b4a',
    syncCode: 'K7Q2ZP',
    token: 'eyJhbGciOiJIUzI1NiJ9.abc.def',
    userAgent: 'Mozilla/5.0 (iPad)',
    ip: '192.168.1.42',
    message: 'free text must be dropped',
    metrics: [
      { name: 'LCP', value: 1842.34, extra: 'Leo Smith' },
      { name: 'CLS', value: 0.04215, kidName: 'Leo Smith' },
      { name: 'INP', value: 260, rating: 'invalid_rating' },
      { name: 'unknown_metric', value: 100 },
      { name: 'FCP', value: NaN },
      { name: 'TTFB', value: Infinity }
    ],
    events: [
      { name: 'sw_offline_ready', outcome: 'success', note: 'Leo Smith' },
      { name: 'evil_event', outcome: 'success' }
    ]
  };
  const batch = buildRumBatch(raw);
  assert.ok(batch, 'valid batch must be returned');
  assert.deepEqual(
    Object.keys(batch).sort(),
    ['connectionType', 'displayMode', 'events', 'metrics', 'navigationType', 'release', 'route', 'schema'].sort()
  );
  assert.equal(batch.route, '/shop');
  assert.equal(batch.release, 'v1.0.0-abc1234');
  assert.equal(batch.metrics.length, 3);
  assert.deepEqual(batch.metrics[0], { name: 'LCP', value: 1842.3, rating: 'good' });
  assert.deepEqual(batch.metrics[1], { name: 'CLS', value: 0.0422, rating: 'good' });
  assert.deepEqual(batch.metrics[2], { name: 'INP', value: 260, rating: 'needs-improvement' });
  assert.deepEqual(batch.events, [{ name: 'sw_offline_ready', outcome: 'success' }]);
  assertNoSecrets(JSON.stringify(batch), 'rumSchema batch');
});

await test('rumSchema rejects non-finite numbers and clamps extreme values', () => {
  assert.equal(clampRumMetricValue('LCP', NaN), null);
  assert.equal(clampRumMetricValue('LCP', Infinity), null);
  assert.equal(clampRumMetricValue('LCP', -Infinity), null);
  assert.equal(clampRumMetricValue('LCP', '1200'), null);
  assert.equal(clampRumMetricValue('LCP', -50), 0);
  assert.equal(clampRumMetricValue('LCP', 999_999), 300_000);
  assert.equal(clampRumMetricValue('CLS', 500), 100);
  assert.equal(sanitizeRumMetric({ name: 'LCP', value: 'bad' }), null);
  assert.equal(sanitizeRumEvent({ name: 'not_allowed' }), null);
  assert.equal(buildRumBatch(null), null);
  assert.equal(buildRumBatch([]), null);
  assert.equal(buildRumBatch({ route: '/', metrics: [{ name: 'bad', value: 1 }] }), null);
  assert.equal(rateWebVital('LCP', 4500), 'poor');
  assert.equal(rateWebVital('TTFB', 500), 'good');
  assert.equal(rateWebVital('CLS', 0.2), 'needs-improvement');
});

await test('rumSchema normalizes compact index.html boot_stall watchdog beacons', () => {
  const batch = buildRumBatch({
    schema: 1,
    type: 'boot_stall',
    release: 'v1.0.0-test',
    route: '/map?pin=1234#secret',
    durationMs: 6012,
    extra: 'Leo Smith'
  });
  assert.ok(batch);
  assert.equal(batch.route, '/map');
  assert.deepEqual(batch.events, [{ name: 'boot_stall', outcome: 'timeout' }]);
  assert.deepEqual(batch.metrics, [{ name: 'boot_stall_ms', value: 6012, outcome: 'timeout' }]);
  assertNoSecrets(JSON.stringify(batch), 'boot_stall batch');

  const unknownRouteBatch = buildRumBatch({ type: 'boot_stall', route: '/leo-private-page', durationMs: 6000 });
  assert.equal(unknownRouteBatch.route, '/other');
});

// ---------------------------------------------------------------------------
// 2. Server ingestion, size cap, structured logging, bounded p50/p95 rollups
// ---------------------------------------------------------------------------
await test('server rejects >8 KB with 413 and malformed/empty payloads with 400 without logging', () => {
  const logs = [];
  const svc = createRumTelemetryService({ log: (...a) => logs.push(a) });

  const bigRes = makeMockRes();
  svc.handleIngest({ body: Buffer.alloc(MAX_RUM_BYTES + 1, 0x61) }, bigRes);
  assert.equal(bigRes.statusCode, 413);

  for (const body of ['not json', '', '[1,2]', '"str"', undefined, null, 42, {}, { metrics: [] }]) {
    const r = makeMockRes();
    svc.handleIngest({ body }, r);
    assert.equal(r.statusCode, 400, `body ${JSON.stringify(body)} must return 400`);
  }
  assert.equal(logs.length, 0);
});

await test('server returns 204, emits structured client_rum logs via writeLog, and computes bounded p50/p95 rollups', () => {
  const logs = [];
  const svc = createRumTelemetryService({
    log: (level, message, fields) => logs.push(formatLogEntry(level, message, fields)),
    maxSamplesPerMetric: 5,
    maxTrackedRoutes: 2,
    maxTrackedReleases: 2
  });

  // Push 7 batches (exceeds ring buffer capacity of 5 to verify strict bounding)
  const lcpValues = [1000, 1200, 1500, 2000, 2500, 3000, 4000];
  for (let i = 0; i < lcpValues.length; i++) {
    const res = makeMockRes();
    svc.handleIngest({
      body: JSON.stringify({
        release: `v1.0.${i}`,
        route: i === 0 ? '/shop?code=K7Q2ZP' : (i === 1 ? '/map' : '/battle'),
        kidName: 'Leo Smith',
        metrics: [{ name: 'LCP', value: lcpValues[i] }],
        events: i === 0 ? [{ name: 'sw_offline_ready', outcome: 'success' }] : []
      })
    }, res);
    assert.equal(res.statusCode, 204);
  }

  // Push a boot_stall beacon (should log at WARNING level and increment bootStalls)
  const stallRes = makeMockRes();
  svc.handleIngest({
    body: JSON.stringify({ type: 'boot_stall', release: 'v1.0.0', route: '/', durationMs: 6100 })
  }, stallRes);
  assert.equal(stallRes.statusCode, 204);

  assert.equal(logs.length, 8);
  assert.equal(logs[0].severity, 'INFO');
  assert.equal(logs[0].event, 'client_rum');
  assert.equal(logs[0].message, 'client_rum');
  assert.equal(logs[0].route, '/shop');
  assert.equal(logs[0].hasBootStall, false);
  assert.equal(logs[0].lcpMs, 1000);
  assert.equal(logs[7].severity, 'WARNING');
  assert.equal(logs[7].event, 'client_rum');
  assert.equal(logs[7].hasBootStall, true);
  assert.equal(logs[7].bootStallMs, 6100);
  assertNoSecrets(JSON.stringify(logs), 'server client_rum logs');

  const healthRes = makeMockRes();
  svc.handleHealth({}, healthRes);
  assert.equal(healthRes.statusCode, 200);
  const snap = healthRes.body;
  assert.equal(snap.ok, true);
  assert.equal(snap.scope, 'instance');
  assert.equal(snap.totalBatches, 8);
  assert.equal(snap.bootStalls, 1);
  // Last 5 LCP samples are [1500, 2000, 2500, 3000, 4000] -> p50=2500, p95=4000
  assert.deepEqual(snap.metrics.LCP, { count: 5, p50: 2500, p95: 4000 });
  assert.deepEqual(snap.metrics.boot_stall_ms, { count: 1, p50: 6100, p95: 6100 });
  assert.equal(snap.events.sw_offline_ready, 1);
  assert.equal(snap.events.boot_stall, 1);
  assert.ok(Object.keys(snap.byRoute).length <= 3, 'byRoute map must stay bounded (+other)');
  assert.ok(Object.keys(snap.byRelease).length <= 3, 'byRelease map must stay bounded (+other)');
});

await test('server emits flat numeric Web Vitals & boot_stall fields for Cloud Logging distribution metrics', () => {
  const logs = [];
  const svc = createRumTelemetryService({
    log: (level, message, fields) => logs.push(formatLogEntry(level, message, fields))
  });
  const res = makeMockRes();
  svc.handleIngest({
    body: JSON.stringify({
      release: 'v1.0.0-abc',
      route: '/battle',
      metrics: [
        { name: 'LCP', value: 1920.5 },
        { name: 'INP', value: 145 },
        { name: 'CLS', value: 0.04 },
        { name: 'FCP', value: 640 },
        { name: 'TTFB', value: 120 },
        { name: 'stage1_mount_ms', value: 310 }
      ],
      events: [{ name: 'boot_stall', outcome: 'timeout', durationMs: 6420 }]
    })
  }, res);
  assert.equal(res.statusCode, 204);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].severity, 'WARNING');
  assert.equal(logs[0].event, 'client_rum');
  assert.equal(logs[0].hasBootStall, true);
  assert.equal(logs[0].bootStallMs, 6420);
  assert.equal(logs[0].lcpMs, 1920.5);
  assert.equal(logs[0].inpMs, 145);
  assert.equal(logs[0].clsScore, 0.04);
  assert.equal(logs[0].fcpMs, 640);
  assert.equal(logs[0].ttfbMs, 120);
  assert.equal(logs[0].stage1MountMs, 310);

  const summary = extractRumLogSummary({
    metrics: [{ name: 'CLS', value: 0 }],
    events: []
  });
  assert.deepEqual(summary, { hasBootStall: false, clsScore: 0 });
});

await test('express wiring: text/plain beacon -> 204, >8 KB -> 413, GET /api/health/rum -> 200', async () => {
  const app = express();
  const logs = [];
  const svc = createRumTelemetryService({ log: (...a) => logs.push(a) });
  app.post(
    '/api/telemetry/rum',
    express.text({ type: ['application/json', 'text/plain'], limit: MAX_RUM_BYTES }),
    (err, req, res, next) => (err ? res.status(err.status === 413 || err.type === 'entity.too.large' ? 413 : 400).end() : next()),
    (req, res) => svc.handleIngest(req, res)
  );
  app.get('/api/health/rum', (req, res) => svc.handleHealth(req, res));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const ok = await fetch(`${base}/api/telemetry/rum`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ release: 'v1.0.0', route: '/shop', metrics: [{ name: 'FCP', value: 900 }] })
    });
    assert.equal(ok.status, 204);

    const big = await fetch(`${base}/api/telemetry/rum`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'x'.repeat(MAX_RUM_BYTES + 10)
    });
    assert.equal(big.status, 413);

    const health = await fetch(`${base}/api/health/rum`);
    assert.equal(health.status, 200);
    const json = await health.json();
    assert.equal(json.totalBatches, 1);
    assert.equal(json.metrics.FCP.p50, 900);
    assert.equal(logs.length, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

await test('server.js mounts POST /api/telemetry/rum before express.json with rate limiter, and vite.config.js mirrors it', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const limiter = serverSrc.match(/const rumTelemetryLimiter = rateLimit\(\{([\s\S]*?)\}\);/);
  assert.ok(limiter, 'rumTelemetryLimiter must exist in server.js');
  assert.match(limiter[1], /handler:\s*createRateLimitHandler\('rumTelemetryLimiter'/);
  assert.match(limiter[1], /keyGenerator:\s*\(req\) => ipKeyGenerator\(getRequestIp\(req\)\)/);
  const rumRouteIdx = serverSrc.indexOf("'/api/telemetry/rum'");
  const jsonIdx = serverSrc.indexOf("app.use(express.json({ limit: '2mb' }))");
  assert.ok(rumRouteIdx > 0 && rumRouteIdx < jsonIdx, '/api/telemetry/rum must be mounted before express.json');
  assert.ok(serverSrc.includes("'/api/health/rum'"), '/api/health/rum must be mounted in server.js');

  const viteSrc = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
  assert.ok(viteSrc.includes("'/api/telemetry/rum'"), 'vite.config.js must mirror /api/telemetry/rum');
  assert.ok(viteSrc.includes("'/api/health/rum'"), 'vite.config.js must mirror /api/health/rum');

  const rumSrvSrc = fs.readFileSync(path.resolve('server/rumTelemetryService.js'), 'utf8');
  assert.ok(!/ntfy|fetch\(|https?:\/\//i.test(rumSrvSrc.replace(/^\/\/.*$/gm, '')), 'server/rumTelemetryService.js must not forward to third parties');
});

// ---------------------------------------------------------------------------
// 3. index.html unconditional boot-stall watchdog (zero thrown errors)
// ---------------------------------------------------------------------------
function runWatchdogScript({ onLine = true, hasSendBeacon = true, sendBeaconResult = true } = {}) {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const marker = '<script id="lh-rum-watchdog">';
  const start = html.indexOf(marker);
  const end = html.indexOf('</script>', start + marker.length);
  assert.ok(start !== -1 && end !== -1, 'index.html must contain <script id="lh-rum-watchdog">');

  const beacons = [];
  const fetches = [];
  const timers = [];
  const appended = [];
  const marks = [];
  const appEl = {
    innerHTML: '<div><p>Loading your hero headquarters...</p></div>',
    firstElementChild: { appendChild(el) { appended.push(el); } }
  };
  const nav = { onLine };
  if (hasSendBeacon) {
    nav.sendBeacon = (url, blob) => {
      beacons.push({ url, type: blob.type, body: JSON.parse(blob.text) });
      return sendBeaconResult;
    };
  }
  const sandbox = {
    Date, Math, String, JSON,
    Blob: class MockBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = opts?.type; } },
    navigator: nav,
    fetch: (url, opts) => { fetches.push({ url, opts, body: JSON.parse(opts.body) }); return Promise.resolve({ ok: true }); },
    performance: { mark: (name) => marks.push(name) },
    document: {
      getElementById: (id) => (id === 'app' ? appEl : null),
      createElement: () => ({ id: '', style: { cssText: '' }, innerHTML: '' })
    },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return 1; },
    window: {
      __LITTLE_HEROES_VERSION__: 'v1.0.0-watchdog',
      __lhAppMounted: false,
      location: { pathname: '/map' }
    }
  };
  vm.runInNewContext(html.slice(start + marker.length, end), sandbox);
  return { sandbox, beacons, fetches, timers, appended, marks };
}

await test('index.html boot watchdog fires on silent stall (zero errors) and emits boot_stall beacon', () => {
  const { sandbox, beacons, timers, appended, marks } = runWatchdogScript();
  assert.ok(marks.includes('lh:boot_start'), 'watchdog must record lh:boot_start mark');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 6000);

  // Fire timer while __lhAppMounted is still false (silent stall, zero errors thrown)
  timers[0].fn();
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].url, '/api/telemetry/rum');
  assert.equal(beacons[0].type, 'text/plain');
  const validated = buildRumBatch(beacons[0].body);
  assert.ok(validated, 'watchdog beacon must pass rumSchema validation');
  assert.equal(validated.route, '/map');
  assert.equal(validated.release, 'v1.0.0-watchdog');
  assert.equal(validated.events[0].name, 'boot_stall');
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'lh-startup-err');
  assert.equal(sandbox.window.__lhBootStallSent, true);
});

await test('index.html boot watchdog stays silent when app mounts before threshold, and falls back to fetch / skips offline', () => {
  const mounted = runWatchdogScript();
  mounted.sandbox.window.__lhAppMounted = true;
  mounted.timers[0].fn();
  assert.equal(mounted.beacons.length, 0);
  assert.equal(mounted.appended.length, 0);

  const fallback = runWatchdogScript({ hasSendBeacon: false });
  fallback.timers[0].fn();
  assert.equal(fallback.fetches.length, 1);
  assert.equal(fallback.fetches[0].url, '/api/telemetry/rum');
  assert.equal(fallback.fetches[0].opts.keepalive, true);
  assert.equal(fallback.fetches[0].opts.credentials, 'omit');

  const offline = runWatchdogScript({ onLine: false });
  offline.timers[0].fn();
  assert.equal(offline.beacons.length, 0);
  assert.equal(offline.fetches.length, 0);
});

// ---------------------------------------------------------------------------
// 4. Client rumService: Web Vitals, early queue drain, batching, flush, offline, cap
// ---------------------------------------------------------------------------
await test('rumService drains early queue, observes Web Vitals, and flushes once on visibilitychange / pagehide', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevPerf = globalThis.performance;
  const prevPO = globalThis.PerformanceObserver;

  const sent = [];
  const docListeners = {};
  const winListeners = {};
  const observerCallbacks = {};

  globalThis.window = {
    __LITTLE_HEROES_VERSION__: 'v1.0.0-client',
    location: { pathname: '/shop' },
    matchMedia: (q) => ({ matches: q.includes('standalone') }),
    addEventListener: (type, fn) => { winListeners[type] = fn; },
    removeEventListener: (type) => { delete winListeners[type]; }
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => { docListeners[type] = fn; },
    removeEventListener: (type) => { delete docListeners[type]; }
  };
  globalThis.performance = {
    mark: () => {},
    measure: () => ({ duration: 123.4 }),
    getEntriesByType: (t) => (t === 'navigation' ? [{ type: 'navigate', responseStart: 145 }] : [])
  };
  globalThis.PerformanceObserver = class MockPO {
    constructor(cb) { this.cb = cb; }
    observe(opts) { observerCallbacks[opts.type] = this.cb; }
    disconnect() {}
  };

  resetRumState({ transport: (url, payload, json) => sent.push({ url, payload, json }) });
  try {
    // Queue early startup + PWA milestones before initRum()
    markPerformance('lh:boot_start');
    const dur = measurePerformance('lh:stage1_mount', 'lh:boot_start');
    assert.equal(dur, 123.4);
    queueRumMetric('stage1_mount_ms', 123.4, { outcome: 'success' });
    queueRumMetric('stage2_cloud_bootstrap_ms', 410.2, { outcome: 'success' });
    queueRumEvent('sw_offline_ready', { outcome: 'success' });
    queueRumEvent('pwa_installed', { outcome: 'success' });

    initRum();

    // Deliver Web Vitals via mock PerformanceObservers
    observerCallbacks.paint({ getEntries: () => [{ name: 'first-contentful-paint', startTime: 420 }] });
    observerCallbacks['largest-contentful-paint']({ getEntries: () => [{ startTime: 1150 }] });
    observerCallbacks['layout-shift']({
      getEntries: () => [
        { value: 0.03, startTime: 100, hadRecentInput: false },
        { value: 0.50, startTime: 200, hadRecentInput: true }, // must be ignored
        { value: 0.02, startTime: 300, hadRecentInput: false }
      ]
    });
    observerCallbacks.event({
      getEntries: () => [
        { interactionId: 1, duration: 88 },
        { interactionId: 2, duration: 164 }
      ]
    });

    // Not flushed yet while visible
    assert.equal(sent.length, 0);

    // Trigger visibilitychange -> hidden
    globalThis.document.visibilityState = 'hidden';
    docListeners.visibilitychange();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, '/api/telemetry/rum');
    const p = sent[0].payload;
    assert.equal(p.release, 'v1.0.0-client');
    assert.equal(p.route, '/shop');
    assert.equal(p.displayMode, 'standalone');
    assert.equal(p.navigationType, 'navigate');

    const byName = Object.fromEntries(p.metrics.map((m) => [m.name, m]));
    assert.equal(byName.stage1_mount_ms.value, 123.4);
    assert.equal(byName.stage2_cloud_bootstrap_ms.value, 410.2);
    assert.equal(byName.TTFB.value, 145);
    assert.equal(byName.FCP.value, 420);
    assert.equal(byName.LCP.value, 1150);
    assert.equal(byName.CLS.value, 0.05);
    assert.equal(byName.INP.value, 164);
    assert.deepEqual(p.events.map((e) => e.name), ['sw_offline_ready', 'pwa_installed']);

    // Subsequent pagehide with no new data must NOT send a duplicate beacon
    winListeners.pagehide();
    assert.equal(sent.length, 1);
  } finally {
    resetRumState();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.performance = prevPerf;
    globalThis.PerformanceObserver = prevPO;
  }
});

await test('rumService skips offline, enforces per-session beacon cap, and never throws', () => {
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const sent = [];
  resetRumState({ transport: (url, payload) => sent.push(payload) });
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
    recordRumEvent('network_offline');
    const off = flushRum();
    assert.equal(off.sent, false);
    assert.equal(off.reason, 'offline');
    assert.equal(sent.length, 0);

    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
    for (let i = 0; i < MAX_BEACONS_PER_SESSION; i++) {
      recordRumEvent('sw_update_check');
      assert.equal(flushRum().sent, true);
    }
    recordRumEvent('sw_update_check');
    const capped = flushRum();
    assert.equal(capped.sent, false);
    assert.equal(capped.reason, 'session_cap');
    assert.equal(sent.length, MAX_BEACONS_PER_SESSION);
  } finally {
    resetRumState();
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete globalThis.navigator;
  }

  resetRumState({ transport: () => { throw new Error('transport exploded'); } });
  try {
    recordRumEvent('network_online');
    assert.doesNotThrow(() => flushRum());
  } finally {
    resetRumState();
  }
});

// ---------------------------------------------------------------------------
// 5. Static instrumentation & deferred bundle budget (< 3 KB gzipped)
// ---------------------------------------------------------------------------
await test('startup & PWA files wire all required marks/events and rumService stays deferred under 3 KB gzipped', () => {
  const mainSrc = fs.readFileSync(path.resolve('src/main.js'), 'utf8');
  assert.ok(!/^import [^;]*from '\.\/services\/rumService\.js'/m.test(mainSrc), 'rumService must not be statically imported in main.js');
  assert.ok(mainSrc.includes("import('./services/rumService.js')"), 'main.js must lazy-import rumService post-paint');
  assert.ok(mainSrc.includes('stage1_mount_ms'), 'main.js must record stage1_mount_ms');
  assert.ok(mainSrc.includes('auth_ready_ms'), 'main.js must record auth_ready_ms');
  assert.ok(mainSrc.includes('auth_timeout_hit'), 'main.js must record auth_timeout_hit');

  const cloudSrc = fs.readFileSync(path.resolve('src/services/cloudBootstrap.js'), 'utf8');
  assert.ok(cloudSrc.includes('stage2_cloud_bootstrap_ms'), 'cloudBootstrap.js must record stage2_cloud_bootstrap_ms');
  assert.ok(cloudSrc.includes('cloud_local_first_fallback'), 'cloudBootstrap.js must record cloud_local_first_fallback');
  assert.ok(cloudSrc.includes('network_online') && cloudSrc.includes('network_offline'), 'cloudBootstrap.js must record connectivity transitions');

  const swSrc = fs.readFileSync(path.resolve('src/pwa/registerServiceWorker.js'), 'utf8');
  assert.ok(swSrc.includes('sw_offline_ready'), 'registerServiceWorker.js must record sw_offline_ready');
  assert.ok(swSrc.includes('sw_update_found'), 'registerServiceWorker.js must record sw_update_found');
  assert.ok(swSrc.includes('pwa_install_prompt'), 'registerServiceWorker.js must record pwa_install_prompt');
  assert.ok(swSrc.includes('pwa_installed'), 'registerServiceWorker.js must record pwa_installed');

  // Verify deferred rumService chunk in dist/assets (if built) is <= 3 KB gzipped
  const distAssets = path.resolve('dist/assets');
  if (fs.existsSync(distAssets)) {
    const rumChunks = fs.readdirSync(distAssets).filter((f) => /^rumService-[A-Za-z0-9_-]+\.js$/.test(f));
    assert.ok(rumChunks.length >= 1, 'dist/assets must emit a separate deferred rumService-*.js chunk');
    const gzBytes = gzipSync(fs.readFileSync(path.join(distAssets, rumChunks[0]))).length;
    assert.ok(gzBytes <= 3072, `Deferred rumService chunk (${gzBytes} B gzip) must stay under 3 KB (3072 B)`);
  }

  for (const name of RUM_METRIC_NAMES) assert.match(name, /^[A-Za-z0-9_]+$/);
  for (const name of RUM_EVENT_NAMES) assert.match(name, /^[a-z0-9_]+$/);
});

if (failures) {
  console.error(`\n❌ ${failures} RUM telemetry check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All RUM telemetry checks passed');
