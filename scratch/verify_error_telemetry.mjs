// Verification suite for the first-party error telemetry beacon (src/services/telemetryService.js),
// its shared allowlist schema (src/utils/telemetrySchema.js), the server ingestion endpoint
// (server/telemetryService.js, POST /api/telemetry/errors), index.html boot error hooks,
// reportError wiring for real failures, and the silent-catch lint guard.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import express from 'express';

import {
  reportError,
  flushQueuedErrors,
  ignoreExpectedError,
  buildErrorPayload,
  resetTelemetryState,
  MAX_EVENTS_PER_MINUTE
} from '../src/services/telemetryService.js';
import {
  buildTelemetryRecord,
  classifyErrorMessage,
  normalizeTelemetryRoute,
  parseStackFrames,
  safeErrorName,
  TELEMETRY_ERROR_KINDS
} from '../src/utils/telemetrySchema.js';
import { handleTelemetryErrorRequest, MAX_TELEMETRY_BYTES } from '../server/telemetryService.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { scanSilentCatches, checkIgnoreReason } from '../scripts/check_silent_catches.mjs';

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

// Values that must never reach the server log, whichever field they are smuggled into.
const SECRETS = ['Leo Smith', 'HERO-8842', 'K7Q2ZP', 'parent@example.com', 'uid_9f8e7d6c5b4a',
  'eyJhbGciOiJIUzI1NiJ9', 'token=abc123', 'sync=K7Q2ZP', 'AIzaSyD-not-a-real-key-000000'];

function leakyStack() {
  return [
    'TypeError: Cannot read properties of undefined (reading \'coins\') for Leo Smith HERO-8842',
    '    at renderHero (https://littleheroes.example/assets/index-abc123.js:12:345)',
    '    at https://littleheroes.example/assets/views/ShopView-9f.js?token=abc123#sync=K7Q2ZP:7:9',
    '    at handler@blob:https://littleheroes.example/uid_9f8e7d6c5b4a:1:2',
    '    at Leo Smith (parent@example.com:3:4)',
    'helper@https://evil.example/path/K7Q2ZP/x.js:5:6'
  ].join('\n');
}

function leakyRaw() {
  return {
    version: 'v1.0.0-abc1234',
    route: '/shop/HERO-8842?code=K7Q2ZP#sync=K7Q2ZP',
    service: 'firestoreSyncService',
    op: 'pushState',
    severity: 'error',
    name: 'TypeError',
    message: 'Cannot read properties of undefined for Leo Smith parent@example.com HERO-8842 uid_9f8e7d6c5b4a',
    stack: leakyStack(),
    kidName: 'Leo Smith',
    syncCode: 'K7Q2ZP',
    email: 'parent@example.com',
    uid: 'uid_9f8e7d6c5b4a',
    token: 'eyJhbGciOiJIUzI1NiJ9.abc.def',
    apiKey: 'AIzaSyD-not-a-real-key-000000',
    extra: { nested: 'Leo Smith' },
    timestamp: 'Leo Smith'
  };
}

function assertNoSecrets(serialized, where) {
  for (const s of SECRETS) {
    assert.ok(!serialized.includes(s), `${where} must not contain "${s}": ${serialized}`);
  }
}

console.log('🧪 First-Party Error Telemetry Beacon & reportError Suite');

// ---------------------------------------------------------------------------
// 1. Shared schema: allowlist, no free text, route/frames/name normalization
// ---------------------------------------------------------------------------
await test('schema keeps only allowlisted identifier fields and never free text', () => {
  const rec = buildTelemetryRecord(leakyRaw());
  assert.deepEqual(Object.keys(rec).sort(), ['component', 'errorName', 'fatal', 'frames', 'kind', 'op', 'release', 'route', 'schema', 'severity', 'source'].sort());
  assert.equal(rec.component, 'firestoreSyncService');
  assert.equal(rec.op, 'pushState');
  assert.equal(rec.route, '/shop');
  assert.equal(rec.errorName, 'TypeError');
  assert.equal(rec.kind, 'undefined_access');
  assert.equal(rec.release, 'v1.0.0-abc1234');
  assertNoSecrets(JSON.stringify(rec), 'schema record');
});

await test('schema reduces stacks to fn@file:line:col frames without hosts, queries, hashes or blob URLs', () => {
  const frames = parseStackFrames(leakyStack());
  assert.deepEqual(frames, [
    'renderHero@index-abc123.js:12:345',
    '?@ShopView-9f.js:7:9',
    '?@<external>:1:2',
    '?@<external>:3:4',
    'helper@x.js:5:6'
  ]);
  // Client-supplied frames are re-validated, not trusted.
  const rec = buildTelemetryRecord({ frames: ['ok@a.js:1:2', 'Leo Smith@a.js:1:2', 'x@HERO-8842/a.js:1:2', 'a'.repeat(300)] });
  assert.deepEqual(rec.frames, ['ok@a.js:1:2']);
});

await test('schema rejects identifiers that are not code (spaces, emails, long values, control chars)', () => {
  const rec = buildTelemetryRecord({
    service: 'Leo Smith', op: 'parent@example.com', trigger: 'x'.repeat(200),
    code: 'bad\ncode', name: 'Leo', version: 'v1\r\nINJECTED', status: 99999
  });
  assert.equal(rec.component, 'app');
  assert.equal(rec.op, undefined);
  assert.equal(rec.trigger, undefined);
  assert.equal(rec.errorCode, undefined);
  assert.equal(rec.errorName, 'Error');
  assert.equal(rec.release, 'unknown');
  assert.equal(rec.httpStatus, undefined);
  assert.equal(safeErrorName('NotAllowedError'), 'NotAllowedError');
  assert.equal(safeErrorName('FirebaseError'), 'FirebaseError');
  assert.equal(buildTelemetryRecord({ code: 'auth/network-request-failed', status: 503 }).errorCode, 'auth/network-request-failed');
  assert.equal(buildTelemetryRecord(null), null);
  assert.equal(buildTelemetryRecord([1, 2]), null);
});

await test('schema maps routes onto manifest paths and drops params, queries and hashes', () => {
  assert.equal(normalizeTelemetryRoute('/shop'), '/shop');
  assert.equal(normalizeTelemetryRoute('/shop///'), '/shop');
  assert.equal(normalizeTelemetryRoute('///'), '/');
  assert.equal(normalizeTelemetryRoute('/Little-Heroes-G/shop/HERO-8842?x=1#y'), '/shop');
  assert.equal(normalizeTelemetryRoute('https://host.example/map?code=K7Q2ZP'), '/map');
  assert.equal(normalizeTelemetryRoute('/join/K7Q2ZP'), '/other');
  assert.equal(normalizeTelemetryRoute('/leo-smith'), '/other');
  assert.equal(normalizeTelemetryRoute(''), '/');
  assert.equal(normalizeTelemetryRoute({}), '/');
  const t0 = performance.now();
  assert.equal(normalizeTelemetryRoute(`${'/'.repeat(60000)}a`), '/other');
  assert.equal(normalizeTelemetryRoute('/'.repeat(60000)), '/');
  assert.ok(performance.now() - t0 < 250, 'normalizeTelemetryRoute must run in linear time on slash-heavy inputs');
});

await test('schema classifies messages into a fixed kind enum', () => {
  assert.equal(classifyErrorMessage('Failed to fetch dynamically imported module: /assets/x.js'), 'chunk_load');
  assert.equal(classifyErrorMessage('TypeError: Failed to fetch'), 'network');
  assert.equal(classifyErrorMessage('Script error.'), 'cross_origin_script');
  assert.equal(classifyErrorMessage("QuotaExceededError: The quota has been exceeded"), 'quota');
  assert.equal(classifyErrorMessage('Missing or insufficient permissions.'), 'permission');
  assert.equal(classifyErrorMessage('Hero Leo Smith is grumpy'), 'other');
  for (const kind of TELEMETRY_ERROR_KINDS) assert.match(kind, /^[a-z_]+$/);
  assert.equal(buildTelemetryRecord({ kind: 'Leo Smith', message: 'Failed to fetch' }).kind, 'network');
});

// ---------------------------------------------------------------------------
// 2. Client telemetryService: payload, dedupe, rate limit, offline, never throws
// ---------------------------------------------------------------------------
await test('reportError sends the allowlisted payload (no message/stack text) to the first-party endpoint', () => {
  const sent = [];
  const prevWin = globalThis.window;
  globalThis.window = { __LITTLE_HEROES_VERSION__: 'v1.0.0-abc1234', location: { pathname: '/battle', hash: '#token=abc123' } };
  resetTelemetryState({ transport: (url, payload, json) => sent.push({ url, payload, json }) });
  try {
    const err = new TypeError('Cannot read properties of undefined for Leo Smith HERO-8842');
    err.stack = leakyStack();
    const res = reportError(err, { service: 'main', op: 'renderApp', fatal: true, kidName: 'Leo Smith', syncCode: 'K7Q2ZP' });
    assert.equal(res.sent, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, '/api/telemetry/errors');
    const p = sent[0].payload;
    assert.equal(p.release, 'v1.0.0-abc1234');
    assert.equal(p.route, '/battle');
    assert.equal(p.component, 'main');
    assert.equal(p.op, 'renderApp');
    assert.equal(p.severity, 'fatal');
    assert.equal(p.fatal, true);
    assert.equal(p.errorName, 'TypeError');
    assert.equal(p.kind, 'undefined_access');
    assert.equal(p.message, undefined, 'error message text must not leave the device');
    assert.equal(p.stack, undefined, 'raw stack must not leave the device');
    assert.equal(p.frames[0], 'renderHero@index-abc123.js:12:345');
    assertNoSecrets(sent[0].json, 'client beacon');
  } finally {
    globalThis.window = prevWin;
    resetTelemetryState();
  }
});

await test('reportError dedupes identical signatures and rate-limits to 10 events/minute', () => {
  const sent = [];
  resetTelemetryState({ transport: (url, payload) => sent.push(payload) });
  try {
    const makeErr = () => new Error('dup');
    assert.equal(reportError(makeErr(), { service: 'svc', op: 'same' }).sent, true);
    const second = reportError(makeErr(), { service: 'svc', op: 'same' });
    assert.equal(second.sent, false);
    assert.equal(second.reason, 'deduplicated');
    resetTelemetryState({ transport: (url, payload) => sent.push(payload) });
    sent.length = 0;
    for (let i = 0; i < MAX_EVENTS_PER_MINUTE; i++) {
      assert.equal(reportError(new Error('x'), { service: 'svc', op: `op${i}` }).sent, true);
    }
    const eleventh = reportError(new Error('x'), { service: 'svc', op: 'op_over' });
    assert.equal(eleventh.sent, false);
    assert.equal(eleventh.reason, 'rate_limited');
    assert.equal(sent.length, MAX_EVENTS_PER_MINUTE);
  } finally {
    resetTelemetryState();
  }
});

await test('reportError emits separate beacons for distinct errorCode values on the same service and op', () => {
  const sent = [];
  resetTelemetryState({ transport: (url, payload) => sent.push(payload) });
  try {
    const errA = Object.assign(new Error('sync failed'), { code: 'permission-denied' });
    const errB = Object.assign(new Error('sync failed'), { code: 'unavailable' });
    errA.stack = 'Error: sync failed\n    at pushState (https://app.example/assets/sync.js:10:5)';
    errB.stack = errA.stack;
    const resA = reportError(errA, { service: 'firestoreSyncService', op: 'pushStateToCloud' });
    const resB = reportError(errB, { service: 'firestoreSyncService', op: 'pushStateToCloud' });
    const resADup = reportError(errA, { service: 'firestoreSyncService', op: 'pushStateToCloud' });
    assert.equal(resA.sent, true);
    assert.equal(resB.sent, true);
    assert.equal(resADup.sent, false);
    assert.equal(resADup.reason, 'deduplicated');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].errorCode, 'permission-denied');
    assert.equal(sent[1].errorCode, 'unavailable');
  } finally {
    resetTelemetryState();
  }
});

await test('reportError skips silently when offline and never throws (bad transport, hostile inputs)', () => {
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const sent = [];
  resetTelemetryState({ transport: (url, payload) => sent.push(payload) });
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
    const off = reportError(new Error('offline'), { service: 'svc' });
    assert.equal(off.sent, false);
    assert.equal(off.reason, 'offline');
    assert.equal(sent.length, 0);
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete globalThis.navigator;
  }
  resetTelemetryState({ transport: () => { throw new Error('transport exploded'); } });
  try {
    const hostile = { get message() { throw new Error('getter'); } };
    assert.doesNotThrow(() => reportError(hostile, { service: 'svc', op: 'hostile' }));
    assert.doesNotThrow(() => reportError(new Error('t'), { service: 'svc', op: 'boom' }));
    assert.equal(reportError(new Error('t2'), { service: 'svc', op: 'boom2' }).reason, 'internal_error');
    assert.doesNotThrow(() => reportError(undefined, null));
    assert.doesNotThrow(() => ignoreExpectedError('a specific expected reason', new Error('x')));
  } finally {
    resetTelemetryState();
  }
});

await test('buildErrorPayload works for strings, plain objects and Firebase-style codes', () => {
  assert.equal(buildErrorPayload('Failed to fetch', { service: 'svc' }).kind, 'network');
  const fb = buildErrorPayload({ name: 'FirebaseError', message: 'Missing or insufficient permissions.', code: 'permission-denied' }, { service: 'svc' });
  assert.equal(fb.errorName, 'FirebaseError');
  assert.equal(fb.errorCode, 'permission-denied');
  assert.equal(fb.kind, 'permission');
});

await test('flushQueuedErrors drains window.__lhErrorQueue through the same allowlist and registers __lhReportError', () => {
  const sent = [];
  const prevWin = globalThis.window;
  globalThis.window = {
    location: { pathname: '/' },
    __lhErrorQueue: [
      { name: 'ReferenceError', message: 'Leo Smith is not defined', stack: leakyStack(), source: 'window.error', route: '/map?code=K7Q2ZP', version: 'v1.0.0-test', fatal: false, sent: false },
      { name: 'Error', message: 'already sent', source: 'window.error', sent: true }
    ]
  };
  resetTelemetryState({ transport: (url, payload, json) => sent.push(json) });
  try {
    assert.equal(flushQueuedErrors(), 1);
    assert.equal(sent.length, 1);
    const p = JSON.parse(sent[0]);
    assert.equal(p.component, 'bootstrap');
    assert.equal(p.source, 'window.error');
    assert.equal(p.route, '/map');
    assert.equal(p.release, 'v1.0.0-test');
    assert.equal(p.kind, 'undefined_access');
    assertNoSecrets(sent[0], 'flushed queue beacon');
    assert.equal(globalThis.window.__lhErrorQueue.length, 0);
    assert.equal(typeof globalThis.window.__lhReportError, 'function');
  } finally {
    globalThis.window = prevWin;
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 3. Server ingestion: allowlist re-validation, structured log only, size cap, no third party
// ---------------------------------------------------------------------------
await test('server logs only the allowlisted record (raw message/stack/PII are dropped) at WARNING level and returns 204', () => {
  const logs = [];
  const res = makeMockRes();
  handleTelemetryErrorRequest({ body: JSON.stringify(leakyRaw()) }, res, { log: (level, message, fields) => logs.push({ level, message, fields }) });
  assert.equal(res.statusCode, 204);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].level, 'warning');
  assert.equal(logs[0].message, 'client_error');
  const f = logs[0].fields;
  assert.equal(f.event, 'client_error');
  assert.equal(f.severity, 'error');
  assert.equal(f.clientSeverity, 'error');
  assert.equal(f.component, 'firestoreSyncService');
  assert.equal(f.route, '/shop');
  assert.equal(f.kind, 'undefined_access');
  for (const k of ['message', 'stack', 'kidName', 'syncCode', 'email', 'uid', 'token', 'apiKey', 'extra', 'timestamp']) {
    assert.equal(f[k], undefined, `server log must not carry "${k}"`);
  }
  assertNoSecrets(JSON.stringify(logs[0]), 'server log');
});

await test('server log line goes through server/logger.js at WARNING with original clientSeverity preserved and control chars neutralized', async () => {
  const { formatLogEntry } = await import('../server/logger.js');
  const logs = [];
  handleTelemetryErrorRequest({ body: { name: 'Error\n{"severity":"CRITICAL"}', service: 'svc\r\nINJECT', message: 'x\u0000y', fatal: true } },
    makeMockRes(), { log: (level, message, fields) => logs.push(formatLogEntry(level, message, fields)) });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].severity, 'WARNING');
  assert.equal(logs[0].clientSeverity, 'fatal');
  assert.equal(logs[0].fatal, true);
  assert.equal(logs[0].errorName, 'Error');
  assert.equal(logs[0].component, 'app');
  assert.ok(!JSON.stringify(logs[0]).includes('INJECT'));
  assert.ok(!/[\u0000-\u001f]/.test(Object.values(logs[0]).filter((v) => typeof v === 'string').join('')));
});

await test('10 fatal payloads produce zero matches for server error metric and 10 matches for client_error metric', async () => {
  const { formatLogEntry } = await import('../server/logger.js');
  const entries = [];
  for (let i = 0; i < 10; i++) {
    const res = makeMockRes();
    handleTelemetryErrorRequest(
      { body: JSON.stringify({ severity: 'fatal', fatal: true, name: 'TypeError', route: '/shop', service: 'bootstrap' }) },
      res,
      { log: (level, message, fields) => entries.push(formatLogEntry(level, message, fields)) }
    );
    assert.equal(res.statusCode, 204);
  }
  assert.equal(entries.length, 10);
  const serverErrorMatches = entries.filter((e) => (e.severity === 'ERROR' || e.severity === 'CRITICAL') && e.event !== 'client_error');
  const clientErrorMatches = entries.filter((e) => e.event === 'client_error' && e.clientSeverity === 'fatal');
  assert.equal(serverErrorMatches.length, 0, 'fatal browser errors must never match server error metric');
  assert.equal(clientErrorMatches.length, 10, 'all 10 fatal browser errors must match client_error metric');
});

await test('server rejects oversize, malformed and non-object bodies without logging', () => {
  const logs = [];
  const deps = { log: (...a) => logs.push(a) };
  const big = makeMockRes();
  handleTelemetryErrorRequest({ body: Buffer.alloc(MAX_TELEMETRY_BYTES + 1, 0x61) }, big, deps);
  assert.equal(big.statusCode, 413);
  for (const body of ['not json', '', '[1,2]', '"str"', undefined, [1], 42]) {
    const r = makeMockRes();
    handleTelemetryErrorRequest({ body }, r, deps);
    assert.equal(r.statusCode, 400, `body ${JSON.stringify(body)} must be rejected`);
  }
  assert.equal(logs.length, 0);
});

await test('server telemetry creates no third-party flow (no ntfy/fetch) and ntfyService has no client-reachable ops alert', () => {
  const src = fs.readFileSync(path.resolve('server/telemetryService.js'), 'utf8');
  assert.ok(!/ntfy|fetch\(|sendOpsAlert|https?:\/\//i.test(src.replace(/^\/\/.*$/gm, '')), 'telemetry ingestion must only write the local structured log');
  const ntfySrc = fs.readFileSync(path.resolve('server/ntfyService.js'), 'utf8');
  assert.ok(!ntfySrc.includes('sendOpsAlert'), 'client errors must not be forwarded to ntfy');
});

await test('express wiring: text/plain beacon accepted, >8 KB rejected with 413 before the handler', async () => {
  const app = express();
  const logs = [];
  app.post('/api/telemetry/errors', express.text({ type: ['application/json', 'text/plain'], limit: MAX_TELEMETRY_BYTES }),
    (err, req, res, next) => (err ? res.status(err.status === 413 || err.type === 'entity.too.large' ? 413 : 400).end() : next()),
    (req, res) => handleTelemetryErrorRequest(req, res, { log: (...a) => logs.push(a) }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/telemetry/errors`;
    const ok = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ name: 'TypeError', service: 'svc' }) });
    assert.equal(ok.status, 204);
    const big = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x'.repeat(MAX_TELEMETRY_BYTES + 10) });
    assert.equal(big.status, 413);
    assert.equal(logs.length, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

await test('server.js mounts the endpoint rate-limited with the shared security-logging 429 handler, before express.json', () => {
  const src = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const limiter = src.match(/const telemetryLimiter = rateLimit\(\{([\s\S]*?)\}\);/);
  assert.ok(limiter, 'telemetryLimiter must exist');
  assert.match(limiter[1], /handler:\s*createRateLimitHandler\('telemetryLimiter'/);
  assert.match(limiter[1], /keyGenerator:\s*\(req\) => ipKeyGenerator\(getRequestIp\(req\)\)/);
  const route = src.indexOf("'/api/telemetry/errors'");
  assert.ok(route > 0 && route < src.indexOf("app.use(express.json({ limit: '2mb' }))"));
  assert.match(src.slice(route, route + 200), /telemetryLimiter,\s*telemetryBodyParser/);
  const viteSrc = fs.readFileSync(path.resolve('vite.config.js'), 'utf8');
  assert.ok(viteSrc.includes("'/api/telemetry/errors'"), 'vite dev server must mirror the endpoint');
});

// ---------------------------------------------------------------------------
// 4. index.html boot error hook & non-chunk diagnostic card
// ---------------------------------------------------------------------------
function runInlineBootScript() {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const openTag = '<script>';
  const scriptStart = html.indexOf(openTag);
  const scriptEnd = html.indexOf('</script>', scriptStart + openTag.length);
  assert.ok(scriptStart !== -1 && scriptEnd !== -1, 'inline bootstrap script must exist in index.html');
  const beacons = [];
  const listeners = {};
  const timers = [];
  const appended = [];
  const appEl = { innerHTML: '<div><p>Loading your hero headquarters...</p></div>', firstElementChild: { appendChild(el) { appended.push(el); } } };
  const sandbox = {
    console: { warn() {}, error() {}, log() {} },
    Blob: class MockBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = opts?.type; } },
    URL, Date, Number, String, Boolean, JSON,
    navigator: { sendBeacon(url, blob) { beacons.push({ url, type: blob.type, body: JSON.parse(blob.text) }); return true; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: (id) => (id === 'app' ? appEl : null), createElement: () => ({ id: '', style: { cssText: '' }, innerHTML: '' }) },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return 1; },
    window: null
  };
  sandbox.window = { location: { href: 'https://app.example/', pathname: '/map', replace() {} }, addEventListener(type, fn) { listeners[type] = fn; } };
  vm.runInNewContext(html.slice(scriptStart + openTag.length, scriptEnd), sandbox);
  return { sandbox, listeners, beacons, timers, appended };
}

await test('index.html sends one same-origin text/plain boot beacon and shows the diagnostic card for non-chunk stalls', () => {
  const { sandbox, listeners, beacons, timers, appended } = runInlineBootScript();
  listeners.error({ type: 'error', error: new ReferenceError('bootConfig is not defined'), message: 'bootConfig is not defined' });
  assert.equal(sandbox.window.__lhErrorQueue.length, 1);
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].url, '/api/telemetry/errors');
  assert.equal(beacons[0].type, 'text/plain');
  assert.equal(beacons[0].body.fatal, true);
  assert.equal(beacons[0].body.source, 'window.error');
  // Whatever the inline script sends, the server reduces it to the allowlist.
  const rec = buildTelemetryRecord(beacons[0].body);
  assert.equal(rec.errorName, 'ReferenceError');
  assert.equal(rec.kind, 'undefined_access');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 3500);
  timers[0].fn();
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'lh-startup-err');
  assert.ok(!appended[0].innerHTML.includes('New update detected! Purging old data...'));
  assert.ok(appended[0].innerHTML.includes('Startup ran into a problem'));
});

await test('index.html escapes the error text it shows and caps boot beacons at 3', () => {
  const { listeners, beacons, timers, appended } = runInlineBootScript();
  for (let i = 0; i < 5; i++) listeners.error({ type: 'error', error: new Error(`<img src=x onerror=alert(${i})>`) });
  assert.equal(beacons.length, 3);
  timers[0].fn();
  assert.ok(!appended[0].innerHTML.includes('<img'));
  assert.ok(appended[0].innerHTML.includes('&lt;img'));
});

// ---------------------------------------------------------------------------
// 5. Real failures are reported (not swallowed)
// ---------------------------------------------------------------------------
await test('rejected ledgerClient.run in ledgerStoreBridge triggers reportError with operation name', async () => {
  const reported = [];
  resetTelemetryState({ transport: (url, payload) => reported.push(payload) });
  const prevMode = walletService.getLedgerMode();
  const prevRun = ledgerClient.run;
  try {
    walletService.setLedgerMode('authoritative');
    ledgerClient.run = async (action) => { throw new Error(`Simulated ledger failure for ${action}`); };
    const mockStore = { state: { heroes: [{ id: 'hero_1' }] }, deleteRealLifeReward(id) { return { deleted: id }; } };
    attachLedgerBridge(mockStore);
    mockStore.deleteRealLifeReward('reward_ice_cream');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(reported.length, 1);
    assert.equal(reported[0].component, 'ledgerStoreBridge');
    assert.equal(reported[0].op, 'upsertCatalog.deleteRealLifeReward');
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient.run = prevRun;
    resetTelemetryState();
  }
});

await test('safety-critical failures (turn cap counting, safety log, story autosave) report instead of being ignored', () => {
  const expectations = [
    ['src/services/companionSafety.js', "op: 'countCompanionTurn'"],
    ['src/services/companionSafety.js', "op: 'logStorySafetyEvent'"],
    ['src/services/bedtimeStoryService.js', "op: 'saveBedtimeStory.start'"],
    ['src/services/bedtimeStoryService.js', "op: 'saveBedtimeStory.chapter'"],
    ['src/services/bedtimeStoryService.js', "op: 'logStorySafetyEvent.wishBlocked'"],
    ['src/services/bedtimeStoryService.js', "op: 'logStorySafetyEvent.server'"]
  ];
  for (const [file, needle] of expectations) {
    const src = fs.readFileSync(path.resolve(file), 'utf8');
    const idx = src.indexOf(needle);
    assert.ok(idx > 0, `${file} must report ${needle}`);
    assert.match(src.slice(Math.max(0, idx - 60), idx), /reportError\(/, `${needle} must go through reportError`);
  }
});

await test('countCompanionTurn failure reaches telemetry at runtime', async () => {
  const reported = [];
  resetTelemetryState({ transport: (url, payload) => reported.push(payload) });
  const { store } = await import('../src/state/store.js');
  const { admitCompanionTurn } = await import('../src/services/companionSafety.js');
  const prevCount = store.countCompanionTurn;
  const prevLog = store.logStorySafetyEvent;
  try {
    store.countCompanionTurn = () => { throw new Error('quota exceeded'); };
    store.logStorySafetyEvent = () => {};
    const midday = new Date();
    midday.setHours(12, 0, 0, 0);
    const gate = admitCompanionTurn({ heroId: 'hero_1', now: midday });
    assert.equal(gate.ok, true, `gate must admit the turn at midday: ${JSON.stringify(gate)}`);
    assert.equal(reported.length, 1);
    assert.equal(reported[0].op, 'countCompanionTurn');
  } finally {
    store.countCompanionTurn = prevCount;
    store.logStorySafetyEvent = prevLog;
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 6. Silent-catch guard: passes on src/services, fails on silent catches and vague reasons
// ---------------------------------------------------------------------------
await test('check_silent_catches passes on src/services/ and flags silent catches and vague ignore reasons', () => {
  const current = scanSilentCatches(path.resolve('src/services'));
  assert.equal(current.length, 0, `Expected 0 violations in src/services, found: ${JSON.stringify(current)}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-silent-catch-'));
  try {
    const cases = {
      'empty.js': 'try { x(); } catch {}\n',
      'comment.js': 'try { x(); } catch (e) { /* ignore */ }\n',
      'promise.js': 'p.catch(() => {});\n',
      'fn.js': 'p.catch(function () {});\n',
      'generic.js': "try { x(); } catch (e) { ignoreExpectedError('voiceService_fallback', e); }\n",
      'variable.js': 'try { x(); } catch (e) { ignoreExpectedError(reason, e); }\n',
      'short.js': "try { x(); } catch (e) { ignoreExpectedError('x', e); }\n"
    };
    for (const [name, body] of Object.entries(cases)) fs.writeFileSync(path.join(tmpDir, name), body, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'good.js'), [
      "try { x(); } catch (e) { ignoreExpectedError('audio element already stopped', e); }",
      "p.catch((e) => ignoreExpectedError('AudioContext resume blocked (until a user gesture)', e));",
      "try { x(); } catch { return null; }",
      'export function ignoreExpectedError(reason, error) { return [reason, error]; }',
      ''
    ].join('\n'), 'utf8');
    const flagged = new Set(scanSilentCatches(tmpDir).map((v) => path.basename(v.file)));
    for (const name of Object.keys(cases)) assert.ok(flagged.has(name), `${name} must be flagged`);
    assert.ok(!flagged.has('good.js'), 'specific reasons and explicit fallbacks must pass');

    const res = spawnSync(process.execPath, ['scripts/check_silent_catches.mjs', tmpDir], { encoding: 'utf8' });
    assert.notEqual(res.status, 0, 'the CLI must exit non-zero on violations');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  assert.equal(checkIgnoreReason("'storage blocked in private mode'"), '');
  assert.notEqual(checkIgnoreReason("'geminiLiveService_fallback'"), '');
});

await test('npm run lint runs the silent-catch guard (so CI enforces it)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.match(pkg.scripts.lint, /node scripts\/check_silent_catches\.mjs/);
  const ci = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /npm run lint/);
});

if (failures) {
  console.error(`\n❌ ${failures} error telemetry check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All error telemetry checks passed');
