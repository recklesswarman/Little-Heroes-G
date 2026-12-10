// Verification suite for first-party error telemetry beacon, reportError helper,
// server /api/telemetry/errors ingestion, index.html boot error hooks,
// ledgerStoreBridge error reporting, and silent-catch lint enforcement.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

import {
  reportError,
  flushQueuedErrors,
  ignoreExpectedError,
  buildErrorPayload,
  sanitizeTelemetryString,
  resetTelemetryState,
  MAX_EVENTS_PER_MINUTE
} from '../src/services/telemetryService.js';
import {
  handleTelemetryErrorRequest,
  sanitizeServerTelemetryEvent,
  resetTelemetryServerState,
  MAX_TELEMETRY_BYTES
} from '../server/telemetryService.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { scanSilentCatches } from '../scripts/check_silent_catches.mjs';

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
    headers: {},
    body: null,
    ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(data) { this.body = data; this.ended = true; return this; },
    end() { this.ended = true; return this; }
  };
}

console.log('🧪 First-Party Error Telemetry Beacon & reportError Suite');

// ---------------------------------------------------------------------------
// 1. Client telemetryService: payload, PII stripping, dedupe, rate limit, transport
// ---------------------------------------------------------------------------
await test('reportError attaches version, route, service, op, error name, message, and stack', () => {
  const sent = [];
  const prevWin = globalThis.window;
  globalThis.window = {
    __LITTLE_HEROES_VERSION__: 'v1.0.0-abc1234',
    location: { pathname: '/quest', hash: '#/battle?token=secret123' }
  };
  try {
    resetTelemetryState({ transport: (url, payload) => sent.push({ url, payload }) });
    const err = new TypeError('Cannot read properties of undefined');
    const res = reportError(err, { service: 'main', op: 'renderApp', fatal: true });
    assert.equal(res.sent, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, '/api/telemetry/errors');
    assert.equal(sent[0].payload.version, 'v1.0.0-abc1234');
    assert.equal(sent[0].payload.route, '/quest#/battle');
    assert.equal(sent[0].payload.service, 'main');
    assert.equal(sent[0].payload.op, 'renderApp');
    assert.equal(sent[0].payload.severity, 'fatal');
    assert.equal(sent[0].payload.fatal, true);
    assert.equal(sent[0].payload.name, 'TypeError');
    assert.match(sent[0].payload.message, /Cannot read properties/);
    assert.ok(sent[0].payload.stack.length > 0);
  } finally {
    globalThis.window = prevWin;
    resetTelemetryState();
  }
});

await test('strips child PII, household sync codes, parent PINs, and auth tokens from payloads', () => {
  const dirty = new Error(
    'Sync failed for syncCode=HERO-8842 pin=4321 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.abcdefg email=parent@example.com kidName=Leo https://example.com/api?token=abc'
  );
  const payload = buildErrorPayload(dirty, {
    service: 'firestoreSyncService',
    op: 'pushState',
    kidName: 'Leo', // must be dropped (not in allowlist)
    syncCode: 'HERO-8842', // must be dropped
    parentPin: '4321' // must be dropped
  });
  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes('HERO-8842'), 'sync code must be stripped');
  assert.ok(!serialized.includes('4321'), 'PIN must be stripped');
  assert.ok(!serialized.includes('parent@example.com'), 'email must be stripped');
  assert.ok(!serialized.includes('eyJhbGci'), 'JWT must be stripped');
  assert.ok(!serialized.includes('token=abc'), 'URL query secret must be stripped');
  assert.ok(!serialized.includes('Leo'), 'kidName must be stripped');
  assert.equal(payload.kidName, undefined);
  assert.equal(payload.syncCode, undefined);
  assert.equal(payload.parentPin, undefined);
});

await test('deduplicates identical signatures within 60 seconds and caps at 10 events/minute', () => {
  const sent = [];
  resetTelemetryState({ transport: (url, payload) => sent.push(payload) });

  const first = reportError(new Error('Duplicate boom'), { service: 'test', op: 'dup' });
  const second = reportError(new Error('Duplicate boom'), { service: 'test', op: 'dup' });
  assert.equal(first.sent, true);
  assert.equal(second.sent, false);
  assert.equal(second.reason, 'deduplicated');

  // Fill up to 10 unique events total (1 already sent)
  for (let i = 1; i < MAX_EVENTS_PER_MINUTE; i++) {
    const r = reportError(new Error(`Unique error #${i}`), { service: 'test', op: `op_${i}` });
    assert.equal(r.sent, true);
  }
  const eleventh = reportError(new Error('Overflow error'), { service: 'test', op: 'op_11' });
  assert.equal(eleventh.sent, false);
  assert.equal(eleventh.reason, 'rate_limited');
  assert.equal(sent.length, MAX_EVENTS_PER_MINUTE);
  resetTelemetryState();
});

await test('reportError never throws when sendBeacon and fetch fail (offline resilience)', () => {
  resetTelemetryState();
  const prevNav = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { sendBeacon() { throw new Error('offline beacon fail'); } }
    });
    globalThis.fetch = () => Promise.reject(new Error('ERR_INTERNET_DISCONNECTED'));
    const result = reportError(new Error('Offline error'), { service: 'offlineTest', op: 'sync' });
    assert.equal(result.sent, true);
  } finally {
    if (prevNav === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
    globalThis.fetch = prevFetch;
    resetTelemetryState();
  }
});

await test('flushQueuedErrors drains unsent window.__lhErrorQueue entries and skips already-sent boot beacons', () => {
  const sent = [];
  const prevWin = globalThis.window;
  globalThis.window = {
    __LITTLE_HEROES_VERSION__: 'v1.0.0-test',
    location: { pathname: '/' },
    __lhErrorQueue: [
      { name: 'BootError', message: 'Already beaconed', fatal: true, sent: true, source: 'window.error' },
      { name: 'QueuedError', message: 'Needs flush', fatal: false, sent: false, source: 'unhandledrejection' }
    ]
  };
  try {
    resetTelemetryState({ transport: (url, payload) => sent.push(payload) });
    const count = flushQueuedErrors();
    assert.equal(count, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].name, 'QueuedError');
    assert.equal(sent[0].version, 'v1.0.0-test');
    assert.equal(globalThis.window.__lhErrorQueue.length, 0);
    assert.equal(typeof globalThis.window.__lhReportError, 'function');
  } finally {
    globalThis.window = prevWin;
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 2. Server POST /api/telemetry/errors: size cap, structured JSON logging, ntfy alerts
// ---------------------------------------------------------------------------
await test('server handler logs structured JSON without PII and returns 204', () => {
  resetTelemetryServerState();
  const logs = [];
  const res = makeMockRes();
  handleTelemetryErrorRequest(
    {
      body: JSON.stringify({
        version: 'v1.0.0-abc',
        route: '/shop?pin=1234',
        service: 'firestoreSyncService',
        op: 'pushState',
        name: 'FirebaseError',
        message: 'Write failed for HERO-9999 parent@test.com',
        kidName: 'SecretKid'
      })
    },
    res,
    { logger: (line) => logs.push(line), ntfyConfig: { enabled: false } }
  );
  assert.equal(res.statusCode, 204);
  assert.equal(logs.length, 1);
  const parsed = JSON.parse(logs[0]);
  assert.equal(parsed.severity, 'ERROR');
  assert.equal(parsed.event, 'client_error');
  assert.equal(parsed.release, 'v1.0.0-abc');
  assert.equal(parsed.component, 'firestoreSyncService');
  assert.equal(parsed.operation, 'pushState');
  assert.equal(parsed.route, '/shop');
  assert.ok(!logs[0].includes('HERO-9999'));
  assert.ok(!logs[0].includes('parent@test.com'));
  assert.ok(!logs[0].includes('SecretKid'));
  assert.ok(!logs[0].includes('1234'));
});

await test('server handler rejects payloads over 8 KB with 413 and invalid JSON with 400', () => {
  resetTelemetryServerState();
  const oversized = JSON.stringify({ message: 'x'.repeat(MAX_TELEMETRY_BYTES + 100) });
  const res413 = makeMockRes();
  handleTelemetryErrorRequest({ body: oversized }, res413, { logger: () => {}, ntfyConfig: { enabled: false } });
  assert.equal(res413.statusCode, 413);

  const res400 = makeMockRes();
  handleTelemetryErrorRequest({ body: '{not-valid-json' }, res400, { logger: () => {}, ntfyConfig: { enabled: false } });
  assert.equal(res400.statusCode, 400);
});

await test('server handler forwards deduplicated and rate-limited ntfy ops alerts for fatal and ledger errors', () => {
  resetTelemetryServerState();
  const alerts = [];
  const deps = {
    logger: () => {},
    ntfyConfig: { enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' },
    sendOpsAlert: async (alert) => { alerts.push(alert); return { sent: true }; }
  };

  // Non-fatal non-ledger error should NOT trigger ntfy alert
  handleTelemetryErrorRequest({ body: { service: 'voiceService', message: 'TTS hiccup', severity: 'warning' } }, makeMockRes(), deps);
  assert.equal(alerts.length, 0);

  // Fatal crash triggers alert once; duplicate is deduplicated
  handleTelemetryErrorRequest({ body: { service: 'main', op: 'renderApp', fatal: true, message: 'Crash A', version: 'v1.0.0-1' } }, makeMockRes(), deps);
  handleTelemetryErrorRequest({ body: { service: 'main', op: 'renderApp', fatal: true, message: 'Crash A', version: 'v1.0.0-1' } }, makeMockRes(), deps);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Fatal client crash/);

  // Ledger failure triggers alert
  handleTelemetryErrorRequest({ body: { service: 'ledgerStoreBridge', op: 'upsertCatalog', message: 'Ledger down', version: 'v1.0.0-1' } }, makeMockRes(), deps);
  assert.equal(alerts.length, 2);
  assert.match(alerts[0].title, /Fatal/);
  assert.match(alerts[1].title, /Ledger failure/);

  // Global alert cap (max 5 per window) prevents notification storms
  for (let i = 0; i < 6; i++) {
    handleTelemetryErrorRequest({ body: { service: 'ledgerStoreBridge', op: `storm_${i}`, message: `Storm error ${i}` } }, makeMockRes(), deps);
  }
  assert.equal(alerts.length, 5, 'ntfy ops alerts must be rate-limited to 5 per window');
});

// ---------------------------------------------------------------------------
// 3. index.html boot error hook & non-chunk diagnostic card
// ---------------------------------------------------------------------------
await test('index.html captures non-chunk boot errors, sends immediate beacon, and shows diagnostic card instead of cache-purge copy', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const openTag = '<script>';
  const closeTag = '</script>';
  const scriptStart = html.indexOf(openTag);
  const scriptEnd = scriptStart !== -1 ? html.indexOf(closeTag, scriptStart + openTag.length) : -1;
  assert.ok(scriptStart !== -1 && scriptEnd !== -1, 'inline bootstrap script must exist in index.html');
  const inlineScript = html.slice(scriptStart + openTag.length, scriptEnd);

  const beacons = [];
  const listeners = {};
  const scheduledTimers = [];
  const appended = [];

  const mockAppEl = {
    innerHTML: '<div><p>Loading your hero headquarters...</p></div>',
    firstElementChild: { appendChild(el) { appended.push(el); } }
  };

  const sandbox = {
    console: { warn() {}, error() {}, log() {} },
    Blob: class MockBlob { constructor(parts) { this.text = parts.join(''); } },
    URL,
    Date,
    Number,
    String,
    Boolean,
    navigator: {
      sendBeacon(url, blob) { beacons.push({ url, body: JSON.parse(blob.text) }); return true; }
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      getElementById(id) { return id === 'app' ? mockAppEl : null; },
      createElement() { return { id: '', style: { cssText: '' }, innerHTML: '' }; }
    },
    setTimeout(fn, ms) { scheduledTimers.push({ fn, ms }); return 1; },
    window: null
  };
  sandbox.window = {
    location: { href: 'https://littleheroes-g1.hosted.app/', pathname: '/quests', replace() {} },
    addEventListener(type, fn) { listeners[type] = fn; }
  };

  vm.runInNewContext(inlineScript, sandbox);

  // Simulate a non-chunk runtime error during boot
  listeners.error({
    type: 'error',
    error: new ReferenceError('bootConfig is not defined'),
    message: 'bootConfig is not defined'
  });

  assert.equal(sandbox.window.__lhErrorQueue.length, 1);
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].url, '/api/telemetry/errors');
  assert.equal(beacons[0].body.version, '%VITE_APP_BUILD_VERSION%');
  assert.equal(beacons[0].body.fatal, true);
  assert.equal(beacons[0].body.name, 'ReferenceError');

  // Fire the 3.5s diagnostic stall timer
  assert.equal(scheduledTimers.length, 1);
  assert.equal(scheduledTimers[0].ms, 3500);
  scheduledTimers[0].fn();

  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'lh-startup-err');
  assert.ok(!appended[0].innerHTML.includes('New update detected! Purging old data...'), 'non-chunk stall must NOT show stale-cache copy');
  assert.ok(appended[0].innerHTML.includes('Startup ran into a problem'), 'non-chunk stall must show diagnostic card');
  assert.ok(appended[0].innerHTML.includes('ReferenceError'), 'diagnostic card must include error name');
});

// ---------------------------------------------------------------------------
// 4. ledgerStoreBridge rejected ledgerClient.run triggers reportError with operation name
// ---------------------------------------------------------------------------
await test('rejected ledgerClient.run in ledgerStoreBridge triggers reportError with operation name', async () => {
  const reported = [];
  resetTelemetryState({ transport: (url, payload) => reported.push(payload) });

  const prevMode = walletService.getLedgerMode();
  const prevRun = ledgerClient.run;
  try {
    walletService.setLedgerMode('authoritative');
    ledgerClient.run = async (action) => {
      throw new Error(`Simulated ledger failure for ${action}`);
    };
    const mockStore = {
      state: { heroes: [{ id: 'hero_1' }] },
      deleteRealLifeReward(id) { return { deleted: id }; }
    };
    attachLedgerBridge(mockStore);
    mockStore.deleteRealLifeReward('reward_ice_cream');

    // Allow microtask rejection handler to run
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(reported.length, 1);
    assert.equal(reported[0].service, 'ledgerStoreBridge');
    assert.equal(reported[0].op, 'upsertCatalog.deleteRealLifeReward');
    assert.match(reported[0].message, /Simulated ledger failure/);
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient.run = prevRun;
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 5. Static lint check passes on src/services/ and fails on a test silent catch
// ---------------------------------------------------------------------------
await test('check_silent_catches passes on src/services/ and flags new silent catches', () => {
  const currentViolations = scanSilentCatches(path.resolve('src/services'));
  assert.equal(currentViolations.length, 0, `Expected 0 silent catches in src/services, found: ${JSON.stringify(currentViolations)}`);

  // Create a temp file in src/services/ with a silent catch and verify npm run lint fails
  const tmpFile = path.resolve('src/services/__tmp_silent_catch_lint_test.js');
  try {
    fs.writeFileSync(tmpFile, 'export function bad() { Promise.resolve().catch(() => {}); try { x(); } catch {} }\n', 'utf8');
    const res = spawnSync('node', ['scripts/check_silent_catches.mjs'], { encoding: 'utf8' });
    assert.notEqual(res.status, 0, 'check_silent_catches.mjs must fail when a silent catch is added');
    assert.match(res.stderr, /__tmp_silent_catch_lint_test\.js/);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

// ---------------------------------------------------------------------------
// 6. server.js and vite.config.js wire POST /api/telemetry/errors
// ---------------------------------------------------------------------------
await test('server.js and vite.config.js both mount POST /api/telemetry/errors with rate limiting and 8KB cap', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  assert.ok(serverSrc.includes("'/api/telemetry/errors'"), 'server.js must mount /api/telemetry/errors');
  assert.ok(serverSrc.includes('telemetryLimiter'), 'server.js must rate-limit /api/telemetry/errors');
  assert.ok(serverSrc.includes('MAX_TELEMETRY_BYTES'), 'server.js must enforce MAX_TELEMETRY_BYTES');

  const viteSrc = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
  assert.ok(viteSrc.includes("'/api/telemetry/errors'"), 'vite.config.js must mirror /api/telemetry/errors');
});

if (failures) {
  console.error(`\n❌ ${failures} error telemetry check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All error telemetry checks passed');
