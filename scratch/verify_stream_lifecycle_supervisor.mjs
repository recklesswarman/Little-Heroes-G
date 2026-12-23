/**
 * scratch/verify_stream_lifecycle_supervisor.mjs
 *
 * Unit tests for:
 *  - Server Gemini Live WebSocket dependency errors, session IDs, heartbeats,
 *    pre-ready upstream close/error logging, and close telemetry.
 *  - WebSocket close code classification (1000/1001 vs 1006/1011).
 *  - Shared streamLifecycleMonitor: bounded exponential backoff + jitter,
 *    circuit breaker cap, stream_stuck telemetry, online/visibility recovery,
 *    0.7s snapshot burst churn detection (<15s), privacy sanitization, and
 *    graceful static-host degradation.
 *  - Express server telemetry & health endpoints (POST /api/telemetry/streams,
 *    GET /api/health/streams) + deduplicated ntfy storm alert forwarding.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  loadDependencies,
  attachGeminiLiveWebSocket,
  getGeminiLiveStreamStats,
  resetGeminiLiveStreamStats
} from '../server/geminiService.js';
import { createStreamTelemetryService, sanitizeStreamTelemetryEvent } from '../server/streamTelemetryService.js';
import {
  createStreamLifecycleMonitor,
  classifyWsCloseCode,
  WATCHED_CHURN_STREAMS
} from '../src/services/streamLifecycleMonitor.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function makeCapturingLogger() {
  const logs = [];
  const push = (level) => (msg) => {
    try {
      logs.push({ level, data: JSON.parse(msg) });
    } catch {
      logs.push({ level, raw: String(msg) });
    }
  };
  return {
    logs,
    log: push('log'),
    warn: push('warn'),
    error: push('error')
  };
}

class MockClientWs extends EventEmitter {
  constructor() {
    super();
    this.OPEN = 1;
    this.CLOSED = 3;
    this.readyState = this.OPEN;
    this.sent = [];
    this.pings = 0;
    this.terminated = false;
    this.closedWith = null;
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  ping() {
    this.pings += 1;
  }
  terminate() {
    this.terminated = true;
    this.readyState = this.CLOSED;
    this.emit('close', 1006, Buffer.from('heartbeat_timeout'));
  }
  close(code = 1000, reason = '') {
    this.closedWith = { code, reason };
    this.readyState = this.CLOSED;
    this.emit('close', code, Buffer.from(String(reason)));
  }
}

class MockWss extends EventEmitter {
  handleUpgrade(_req, _socket, _head, cb) {
    cb(new MockClientWs());
  }
}

function mockRes() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

console.log('🧪 Running Unified Stream Lifecycle Supervisor & Telemetry Test Suite...\n');

// -----------------------------------------------------------------------------
// 1. Server missing ws dependency & null WebSocketServer error logging
// -----------------------------------------------------------------------------
await test('loadDependencies logs explicit structured error when ws fails to load', async () => {
  const logger = makeCapturingLogger();
  const result = await loadDependencies({
    force: true,
    logger,
    importFn: async (spec) => {
      if (spec === 'ws') throw new Error('Cannot find package ws');
      return {};
    }
  });
  assert.equal(result.hasWebSocketServer, false);
  const errLog = logger.logs.find((l) => l.level === 'error' && l.data?.event === 'ws_dependency_load_failed');
  assert.ok(errLog, 'must emit ws_dependency_load_failed error log');
  assert.match(errLog.data.error, /Cannot find package ws/);

  // Restore real ws dependency for subsequent tests
  await loadDependencies({ force: true, logger: makeCapturingLogger() });
});

await test('attachGeminiLiveWebSocket logs explicit error when WebSocketServer is null', () => {
  const logger = makeCapturingLogger();
  const httpServer = new EventEmitter();
  const res = attachGeminiLiveWebSocket(httpServer, { WebSocketServer: null, logger });
  assert.equal(res, null);
  const errLog = logger.logs.find((l) => l.level === 'error' && l.data?.event === 'ws_server_unavailable');
  assert.ok(errLog, 'must emit ws_server_unavailable error log');
});

// -----------------------------------------------------------------------------
// 2. Server WebSocket lifecycle: UUID sessionId, pre-ready errors, heartbeat timeout, close log
// -----------------------------------------------------------------------------
await test('server WebSocket assigns UUID sessionId, logs pre-ready upstream events, and logs close with code & duration', async () => {
  resetGeminiLiveStreamStats();
  const logger = makeCapturingLogger();
  const httpServer = new EventEmitter();
  let upstreamClosed = false;

  const wss = attachGeminiLiveWebSocket(httpServer, {
    WebSocketServer: MockWss,
    logger,
    heartbeatIntervalMs: 60_000,
    getGeminiClientFn: () => ({ live: {} }),
    connectRexLiveFn: async (_ai, { callbacks }) => {
      // Simulate pre-ready upstream close & error before returning ready session
      callbacks.onclose({ code: 1008, reason: 'model fallback' });
      callbacks.onerror(new Error('transient setup error'));
      return {
        model: 'gemini-3.1-flash-live-preview',
        features: { affectiveDialog: false, proactiveAudio: false },
        session: {
          sendRealtimeInput() {},
          sendClientContent() {},
          close() { upstreamClosed = true; }
        }
      };
    }
  });

  const clientWs = new MockClientWs();
  wss.emit('connection', clientWs, { url: '/api/gemini/live?pet=rex', headers: { host: 'localhost:3000' } });
  await new Promise((r) => setTimeout(r, 20));

  const readyMsg = clientWs.sent.find((m) => m.status === 'ready');
  assert.ok(readyMsg, 'ready handshake must be sent');
  assert.match(readyMsg.sessionId, /^[0-9a-f-]{36}$/i, 'sessionId must be a UUID');

  // Verify pre-ready upstream close & error were logged with sessionId
  const preClose = logger.logs.find((l) => l.data?.event === 'ws_pre_ready_upstream_close');
  const preErr = logger.logs.find((l) => l.data?.event === 'ws_pre_ready_upstream_error');
  assert.ok(preClose && preClose.data.sessionId === readyMsg.sessionId);
  assert.ok(preErr && preErr.data.sessionId === readyMsg.sessionId);

  // Send a client message and verify stats
  clientWs.emit('message', Buffer.from(JSON.stringify({ text: 'Hello Rex' })));
  const activeStats = getGeminiLiveStreamStats();
  assert.equal(activeStats.activeConnections, 1);
  assert.equal(activeStats.totalMessagesIn, 1);
  assert.ok(activeStats.totalMessagesOut >= 1);

  // Close client socket and verify close log
  clientWs.close(1000, 'child finished');
  assert.equal(upstreamClosed, true);
  const closeLog = logger.logs.find((l) => l.data?.event === 'ws_close');
  assert.ok(closeLog, 'ws_close must be logged');
  assert.equal(closeLog.data.sessionId, readyMsg.sessionId);
  assert.equal(closeLog.data.closeCode, 1000);
  assert.equal(typeof closeLog.data.durationMs, 'number');
  assert.equal(getGeminiLiveStreamStats().activeConnections, 0);
});

await test('server WebSocket heartbeat terminates unresponsive client and logs ws_heartbeat_timeout', async () => {
  resetGeminiLiveStreamStats();
  const logger = makeCapturingLogger();
  const httpServer = new EventEmitter();

  const wss = attachGeminiLiveWebSocket(httpServer, {
    WebSocketServer: MockWss,
    logger,
    heartbeatIntervalMs: 25,
    getGeminiClientFn: () => ({ live: {} }),
    connectRexLiveFn: async () => ({
      model: 'gemini-3.1-flash-live-preview',
      features: { affectiveDialog: false, proactiveAudio: false },
      session: { sendRealtimeInput() {}, close() {} }
    })
  });

  const clientWs = new MockClientWs();
  wss.emit('connection', clientWs, { url: '/api/gemini/live?pet=rex', headers: { host: 'localhost:3000' } });

  // Wait > 2 heartbeat intervals without responding with 'pong'
  await new Promise((r) => setTimeout(r, 95));

  assert.ok(clientWs.pings >= 1, 'server must send ping frames');
  assert.equal(clientWs.terminated, true, 'unresponsive client must be terminated');
  const hbLog = logger.logs.find((l) => l.data?.event === 'ws_heartbeat_timeout');
  assert.ok(hbLog, 'ws_heartbeat_timeout must be logged');
  assert.equal(hbLog.data.closeCode, 1006);
  assert.equal(getGeminiLiveStreamStats().totalHeartbeatTimeouts, 1);
  assert.equal(getGeminiLiveStreamStats().activeConnections, 0);
});

// -----------------------------------------------------------------------------
// 3. WebSocket close code classification
// -----------------------------------------------------------------------------
await test('classifyWsCloseCode classifies 1000/1001 and manual closes as normal vs 1006/1011 as abnormal', () => {
  assert.equal(classifyWsCloseCode(1000).isNormal, true);
  assert.equal(classifyWsCloseCode(1001).isNormal, true);
  assert.equal(classifyWsCloseCode(1006).isNormal, false);
  assert.equal(classifyWsCloseCode(1011).isNormal, false);
  assert.equal(classifyWsCloseCode(1006, { manual: true }).isNormal, true);
});

// -----------------------------------------------------------------------------
// 4. Shared streamLifecycleMonitor: backoff, circuit breaker, recovery across all 10 streams
// -----------------------------------------------------------------------------
await test('supervisor caps retries with jitter, opens circuit breaker, emits stream_stuck, and recovers on online/visibility', async () => {
  const monitor = createStreamLifecycleMonitor({
    random: () => 0.5,
    autoBindBrowserEvents: false,
    config: { maxRetries: 2, baseDelayMs: 15, maxDelayMs: 40, flushDebounceMs: 60_000 }
  });

  // Verify all 10 required Firestore streams are supervised across the 3 services
  const expectedStreams = [
    'wallets', 'approval_requests', 'inventory', 'heroes', 'members',
    'tasks', 'habits', 'task_logs', 'bedtime_stories', 'household'
  ];
  for (const s of expectedStreams) {
    assert.ok(WATCHED_CHURN_STREAMS.includes(s), `${s} must be in WATCHED_CHURN_STREAMS`);
  }

  let attachCount = 0;
  let lastOnData = null;
  let lastOnErr = null;
  const states = [];

  const handle = monitor.superviseSnapshot('wallets', {
    attach: (onData, onErr) => {
      attachCount += 1;
      lastOnData = onData;
      lastOnErr = onErr;
      return () => {};
    },
    onStateChange: (st) => states.push(st)
  });

  assert.equal(attachCount, 1);

  // Trigger 3 consecutive errors (exceeds maxRetries=2)
  lastOnErr({ code: 'permission-denied', message: 'Denied' });
  assert.equal(handle.getState().status, 'reconnecting');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(attachCount, 2, 'first backoff retry reattached');

  lastOnErr({ code: 'permission-denied', message: 'Denied' });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(attachCount, 3, 'second backoff retry reattached');

  lastOnErr({ code: 'permission-denied', message: 'Denied' });
  assert.equal(handle.getState().status, 'circuit_open', 'must enter circuit_open after cap');

  // Wait and confirm NO further automatic retries occur while circuit is open
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(attachCount, 3, 'must stop retrying while circuit is open');

  const stuckEvt = monitor.getPendingQueue().find((e) => e.type === 'stream_stuck');
  assert.ok(stuckEvt, 'must emit stream_stuck telemetry event');
  assert.equal(stuckEvt.stream, 'wallets');
  assert.equal(stuckEvt.errorCode, 'permission-denied');

  // Recover via online event
  const recoveredCount = monitor.recoverDegradedStreams('online');
  assert.equal(recoveredCount, 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(attachCount, 4, 'online recovery must reattach circuit-open stream');

  // Deliver snapshot -> active again
  lastOnData({ docs: [] });
  assert.equal(handle.getState().status, 'active');

  handle.stop();
  monitor.destroy();
});

// -----------------------------------------------------------------------------
// 5. 0.7s snapshot burst -> sync_churn_detected within 15s + server telemetry/health + ntfy dedupe
// -----------------------------------------------------------------------------
await test('0.7s snapshot burst triggers sync_churn_detected within 15s and increments GET /api/health/streams + ntfy cooldown', async () => {
  let virtualNow = 1_700_000_000_000;
  const ntfyCalls = [];
  const serverLogger = makeCapturingLogger();

  const telemetrySvc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 2, totalConnections: 5 }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => null,
    authorizeMember: async (req, code) => (
      req?.headers?.authorization === 'Bearer valid-id-token' && code === 'HERO-TEST1234'
        ? { ok: true, uid: 'test-user', householdCode: code }
        : { ok: false, status: 403, error: 'Not a member' }
    ),
    env: { TELEMETRY_HEALTH_TOKEN: 'op-secret' },
    now: () => virtualNow,
    logger: serverLogger,
    alertCooldownMs: 60_000,
    autoStartFlushTimer: false
  });

  const monitor = createStreamLifecycleMonitor({
    now: () => virtualNow,
    autoBindBrowserEvents: false,
    getAuthToken: async () => 'valid-id-token',
    getHouseholdCode: () => 'HERO-TEST1234',
    config: { flushDebounceMs: 60_000 },
    fetchImpl: async (_url, init) => {
      const req = {
        headers: {
          authorization: init?.headers?.Authorization || '',
          'x-household-code': init?.headers?.['X-Household-Code'] || ''
        },
        body: JSON.parse(init.body)
      };
      const res = mockRes();
      await telemetrySvc.handleIngest(req, res);
      return {
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        headers: { get: () => 'application/json' },
        json: async () => res.body
      };
    }
  });

  let emitSnapshot = null;
  const handle = monitor.superviseSnapshot('household', {
    attach: (onData) => { emitSnapshot = onData; return () => {}; }
  });

  // Replay 15 snapshots spaced 0.7s apart (10.5s total, well under 15s)
  let detectedAtMs = null;
  const startMs = virtualNow;
  for (let i = 0; i < 15; i += 1) {
    emitSnapshot({ id: 'household', seq: i });
    if (detectedAtMs === null && monitor.getPendingQueue().some((e) => e.type === 'sync_churn_detected')) {
      detectedAtMs = virtualNow - startMs;
    }
    virtualNow += 700;
  }

  assert.ok(detectedAtMs !== null && detectedAtMs < 15_000, `sync_churn_detected must fire within 15s (fired at ${detectedAtMs}ms)`);

  // Flush to server telemetry endpoint
  const flushResult = await monitor.flushTelemetry();
  assert.equal(flushResult.degraded, false);
  assert.ok(flushResult.sent >= 1);
  await telemetrySvc.drain();

  // Check GET /api/health/streams (operator token gets full diagnostics)
  const healthRes = mockRes();
  await telemetrySvc.handleHealth({ headers: { authorization: 'Bearer op-secret' } }, healthRes);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.websocket.activeConnections, 2);
  assert.equal(healthRes.body.anomalies.byType.sync_churn_detected, 1);
  assert.equal(healthRes.body.anomalies.byStream.household, 1);
  assert.equal(ntfyCalls.length, 1, 'high-severity churn storm forwarded to ntfy');
  assert.equal(ntfyCalls[0].kind, 'stream_alert');

  // Second churn event within cooldown must be deduplicated
  const dupRes = mockRes();
  await telemetrySvc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
  }, dupRes);
  await telemetrySvc.drain();
  assert.equal(ntfyCalls.length, 1, 'second storm alert within cooldown must be suppressed');
  assert.equal((await telemetrySvc.getHealthSnapshot()).alerts.suppressed, 1);

  // After cooldown expires, alert forwards again
  virtualNow += 61_000;
  await telemetrySvc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
  }, mockRes());
  await telemetrySvc.drain();
  assert.equal(ntfyCalls.length, 2, 'alert forwards again after cooldown');

  handle.stop();
  monitor.destroy();
  telemetrySvc.stop();
});

await test('telemetry rejects non-allowlisted stream names, caps alerts per window, and hides private fields', async () => {
  let sent = 0;
  let clock = 1_000_000;
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => { sent += 1; },
    getNtfyConfigImpl: () => ({ enabled: true }),
    getAdminDbImpl: async () => null,
    authorizeMember: async (req, code) => (
      req?.headers?.authorization === 'Bearer valid-id-token' && code === 'HERO-TEST1234'
        ? { ok: true, uid: 'u1', householdCode: code }
        : { ok: false, status: 403, error: 'Not a member' }
    ),
    now: () => clock,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Made-up stream name is rejected with HTTP 400 and does not increment counters or send alerts
  const badRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: [{ type: 'stream_stuck', stream: 'fake-made-up-stream', sessionId: 'secret-session', reason: 'free text' }] }
  }, badRes);
  assert.equal(badRes.statusCode, 400, 'non-allowlisted stream must return 400');
  assert.equal(sent, 0, 'rejected stream must not trigger ntfy');
  assert.equal((await svc.getHealthSnapshot()).anomalies.total, 0, 'rejected stream must not increment counters');

  // Allowlisted streams still enforce per-window alert cap and strip sessionId/reason from health
  const allowlisted = ['wallets', 'heroes', 'household', 'approval_requests', 'inventory', 'members', 'tasks', 'habits'];
  const goodRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: allowlisted.map((stream) => ({ type: 'stream_stuck', stream, sessionId: 'secret-session', reason: 'free text' })) }
  }, goodRes);
  assert.equal(goodRes.statusCode, 202);
  await svc.drain();
  assert.equal(sent, 5, 'pushes are capped per cooldown window');
  const health = await svc.getHealthSnapshot();
  assert.equal(health.anomalies.total, allowlisted.length);
  assert.ok(!/secret-session|free text/.test(JSON.stringify(health)), 'session ids and reasons are not exposed in health');
  clock += 5 * 60 * 1000;
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: allowlisted.map((stream) => ({ type: 'stream_stuck', stream })) }
  }, mockRes());
  await svc.drain();
  assert.equal(sent, 10, 'real alerts go out again after the cooldown');
  svc.stop();
});

// -----------------------------------------------------------------------------
// 6. Privacy sanitization, batch size capping, and static-host graceful degradation
// -----------------------------------------------------------------------------
await test('telemetry strips PII/secrets, caps batch size at 20, and degrades gracefully on static hosts', async () => {
  const sanitized = sanitizeStreamTelemetryEvent({
    type: 'ws_abnormal_close',
    code: 1006,
    sessionId: 'abc-123',
    childName: 'Nova',
    transcript: 'secret bedtime talk',
    householdCode: 'HERO-4321',
    pin: '1234',
    token: 'secret-token'
  });
  assert.equal(sanitized.closeCode, 1006);
  assert.equal(sanitized.sessionId, 'abc-123');
  assert.equal('childName' in sanitized, false);
  assert.equal('transcript' in sanitized, false);
  assert.equal('householdCode' in sanitized, false);
  assert.equal('pin' in sanitized, false);
  assert.equal('token' in sanitized, false);

  // Batch cap at 20
  const svc = createStreamTelemetryService({
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => null,
    authorizeMember: async (req, code) => (
      req?.headers?.authorization === 'Bearer valid-id-token' && code === 'HERO-TEST1234'
        ? { ok: true, uid: 'u1', householdCode: code }
        : { ok: false, status: 403, error: 'Not a member' }
    ),
    logger: makeCapturingLogger(),
    autoStartFlushTimer: false
  });
  const bigBatch = Array.from({ length: 30 }, () => ({ type: 'ws_error', stream: 'gemini_live_ws' }));
  const res = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token', 'x-household-code': 'HERO-TEST1234' },
    body: { events: bigBatch }
  }, res);
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.accepted, 20);
  assert.equal(res.body.dropped, 10);
  svc.stop();

  // Static host degradation (returns HTML instead of JSON) preserves pendingQueue
  const staticMonitor = createStreamLifecycleMonitor({
    autoBindBrowserEvents: false,
    getHouseholdCode: () => 'HERO-TEST1234',
    config: { flushDebounceMs: 60_000 },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/html' }
    })
  });
  staticMonitor.recordWsEvent('ws_abnormal_close', { code: 1006 });
  const flush = await staticMonitor.flushTelemetry();
  assert.equal(flush.degraded, true, 'HTML response must trigger graceful static-host degradation');
  assert.equal(staticMonitor.getDiagnostics().length, 1, 'local ring buffer stays active on static host');
  assert.equal(staticMonitor.getPendingQueue().length, 1, 'unsent anomaly remains queued after HTML response');
  staticMonitor.destroy();
});

// -----------------------------------------------------------------------------
// 7. Wiring verification across walletService, domainSyncService, firestoreSyncService, server.js
// -----------------------------------------------------------------------------
await test('all 10 Firestore listeners and Express routes are wired to the supervisor and telemetry service', () => {
  const walletSrc = readFileSync('src/services/walletService.js', 'utf8');
  for (const name of ['wallets', 'approval_requests', 'inventory', 'heroes', 'members']) {
    assert.ok(walletSrc.includes(`superviseSnapshot('${name}'`), `walletService must supervise ${name}`);
  }
  const domainSrc = readFileSync('src/services/domainSyncService.js', 'utf8');
  assert.ok(domainSrc.includes('streamLifecycleMonitor.superviseSnapshot(sub'), 'domainSyncService must supervise all 4 subcollections');
  const fsSyncSrc = readFileSync('src/services/firestoreSyncService.js', 'utf8');
  assert.ok(fsSyncSrc.includes("superviseSnapshot('household'"), 'firestoreSyncService must supervise household');
  const serverSrc = readFileSync('server.js', 'utf8');
  assert.ok(serverSrc.includes("'/api/telemetry/streams'") && serverSrc.includes("'/api/health/streams'"), 'server.js must mount telemetry and health endpoints');
  assert.ok(serverSrc.includes('streamTelemetryLimiter'), 'server.js must rate-limit /api/telemetry/streams');
});

// -----------------------------------------------------------------------------
// 8. Cold-start health check resolves ws & auto-start flush timer persists WS deltas
// -----------------------------------------------------------------------------
await test('cold-start process resolves ws on handleHealth without pre-calling loadDependencies or stubbing getWsStats', () => {
  const script = `
    import assert from 'node:assert/strict';
    import { createStreamTelemetryService } from './server/streamTelemetryService.js';

    const svc = createStreamTelemetryService({
      getAdminDbImpl: async () => null,
      env: { TELEMETRY_HEALTH_TOKEN: 'cold-start-token' },
      logger: { warn() {} },
      autoStartFlushTimer: false
    });

    const makeRes = () => {
      const r = { statusCode: 200, body: null };
      r.status = (c) => { r.statusCode = c; return r; };
      r.json = (b) => { r.body = b; return r; };
      return r;
    };

    const probeRes = makeRes();
    await svc.handleHealth({ headers: {} }, probeRes);
    assert.equal(probeRes.statusCode, 200, 'cold-start public health probe must return 200');
    assert.equal(probeRes.body.ok, true, 'cold-start public health probe must report ok: true');

    const opRes = makeRes();
    await svc.handleHealth({ headers: { authorization: 'Bearer cold-start-token' } }, opRes);
    assert.equal(opRes.statusCode, 200, 'cold-start operator health check must return 200');
    assert.equal(opRes.body.ok, true);
    assert.equal(opRes.body.websocket.available, true, 'cold-start health check must resolve ws');
    assert.deepEqual(opRes.body.degradedReasons, []);
    svc.stop();
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    stdio: 'pipe'
  });
});

await test('autoStartFlushTimer flushes WebSocket counter deltas without calling ingestEvents', async () => {
  const writes = [];
  const fakeFieldValue = {
    increment: (n) => ({ __op: 'increment', value: n }),
    arrayUnion: (...items) => ({ __op: 'arrayUnion', items })
  };
  const fakeDb = {
    collection(col) {
      return {
        doc(id) {
          return {
            async get() {
              return { exists: false, data: () => undefined };
            },
            async set(data, opts) {
              writes.push({ col, id, data: structuredClone(data), opts });
            }
          };
        }
      };
    },
    async runTransaction(fn) {
      return fn({
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts)
      });
    }
  };

  const wsCounters = {
    available: true,
    activeConnections: 0,
    totalConnections: 0,
    totalClosed: 0,
    totalMessagesIn: 0,
    totalMessagesOut: 0
  };

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ ...wsCounters }),
    getAdminDbImpl: async () => fakeDb,
    fieldValueImpl: fakeFieldValue,
    logger: { warn() {} },
    flushIntervalMs: 25,
    autoStartFlushTimer: true
  });

  try {
    // Idle instance with zero deltas must not write to Firestore
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(writes.length, 0, 'idle instance with zero WS deltas must not write to Firestore');

    // Accumulate WS traffic without calling ingestEvents()
    wsCounters.activeConnections = 1;
    wsCounters.totalConnections = 3;
    wsCounters.totalMessagesIn = 7;

    // Wait for auto-started flush timer to persist the WS delta
    const deadline = Date.now() + 1000;
    while (writes.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.ok(writes.length >= 1, 'auto-started flush timer must flush WS deltas without ingestEvents()');
    const summaryWrite = writes.find((w) => w.id === 'stream_summary');
    assert.ok(summaryWrite, 'must write to stream_summary document');
    // Holds whether the summary is written as increments or as transactional totals.
    const written = (v) => v?.value ?? v;
    assert.equal(written(summaryWrite.data.websocket.totalConnections), 3);
    assert.equal(written(summaryWrite.data.websocket.totalMessagesIn), 7);
  } finally {
    svc.stop();
  }
});

if (failures > 0) {
  console.error(`\n❌ ${failures} stream lifecycle test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All stream lifecycle supervisor & telemetry tests passed!');
process.exit(0);
