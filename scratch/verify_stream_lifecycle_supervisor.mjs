/**
 * scratch/verify_stream_lifecycle_supervisor.mjs
 *
 * Unit tests for:
 *  - Server Gemini Live WebSocket dependency errors, session IDs, heartbeats,
 *    pre-ready upstream close/error logging, and close telemetry.
 *  - Client geminiLiveService close code classification (1000/1001 vs 1006/1011)
 *    and abnormal drop telemetry queueing.
 *  - Shared streamLifecycleMonitor: bounded exponential backoff + jitter,
 *    circuit breaker cap, stream_stuck telemetry, online/visibility recovery,
 *    0.7s snapshot burst churn detection (<15s), privacy sanitization, and
 *    graceful static-host degradation.
 *  - Express server telemetry & health endpoints (POST /api/telemetry/streams,
 *    GET /api/health/streams) + deduplicated ntfy storm alert forwarding.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  loadDependencies,
  attachGeminiLiveWebSocket,
  getGeminiLiveStreamStats,
  resetGeminiLiveStreamStats
} from '../server/geminiService.js';
import { createStreamTelemetryService, sanitizeStreamTelemetryEvent } from '../server/streamTelemetryService.js';
import { auth } from '../src/config/firebase.js';
import {
  createStreamLifecycleMonitor,
  streamLifecycleMonitor,
  classifyWsCloseCode,
  WATCHED_CHURN_STREAMS
} from '../src/services/streamLifecycleMonitor.js';
import { geminiLiveService } from '../src/services/geminiLiveService.js';
import { store } from '../src/state/store.js';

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
// 3. Client geminiLiveService close code classification & telemetry
// -----------------------------------------------------------------------------
await test('geminiLiveService classifies 1006/1011 as abnormal reconnectable error and queues drop telemetry', async () => {
  assert.equal(classifyWsCloseCode(1000).isNormal, true);
  assert.equal(classifyWsCloseCode(1001).isNormal, true);
  assert.equal(classifyWsCloseCode(1006).isNormal, false);
  assert.equal(classifyWsCloseCode(1011).isNormal, false);
  assert.equal(classifyWsCloseCode(1006, { manual: true }).isNormal, true);

  streamLifecycleMonitor.reset();
  const prevWs = globalThis.WebSocket;
  const prevFetch = globalThis.fetch;
  const prevCurrentUserDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const prevSyncCode = store.state.household?.syncCode;
  const prevGetHours = Date.prototype.getHours;
  const createdSockets = [];
  Date.prototype.getHours = () => 12;

  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    value: { uid: 'test-live-uid', getIdToken: async () => 'test-live-id-token' }
  });
  store.state.household = { ...(store.state.household || {}), syncCode: 'TEST1234' };
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/gemini/live-ticket')) {
      return { ok: true, status: 200, json: async () => ({ ticket: 'test-short-lived-ticket-1234567890', protocol: 'little-heroes-live' }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const waitForSocketCount = async (expected) => {
    for (let i = 0; i < 30 && createdSockets.length < expected; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  class FakeBrowserWs {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 1;
      createdSockets.push(this);
    }
    send() {}
    close() { this.readyState = 3; }
  }
  FakeBrowserWs.OPEN = 1;
  globalThis.WebSocket = FakeBrowserWs;
  // connect() checks the parent's Rex rules first, and Rex sleeps from the bedtime hour (20:00 by default) until 06:00.
  // CI runs on UTC, so pin new Date() to midday: this test must not depend on when the suite runs.
  const RealDate = globalThis.Date;
  const noon = new RealDate();
  noon.setHours(12, 0, 0, 0);
  const noonMs = noon.getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [noonMs])); }
  };

  const statuses = [];
  const prevCb = geminiLiveService.onStatusCallback;
  geminiLiveService.onStatusCallback = (status, msg) => statuses.push({ status, msg });

  try {
    // Abnormal close (1006)
    const connectPromise = geminiLiveService.connect('rex').catch(() => {});
    await waitForSocketCount(1);
    assert.equal(createdSockets.length, 1);
    const sock1 = createdSockets[0];
    assert.ok(!sock1.url.includes('test-live-id-token'), 'ID token must never appear in WS URL');
    assert.deepEqual(sock1.protocols, ['little-heroes-live', 'ticket.test-short-lived-ticket-1234567890']);
    sock1.onmessage({ data: JSON.stringify({ status: 'ready', sessionId: 'sess-uuid-1006', model: 'test' }) });
    await connectPromise;

    sock1.onclose({ code: 1006, reason: 'abnormal drop' });
    const lastAbnormal = statuses[statuses.length - 1];
    assert.equal(lastAbnormal.status, 'error', 'code 1006 must set error status, not idle');
    assert.match(lastAbnormal.msg, /reconnect/i, 'must prompt tap to reconnect');
    assert.ok(!/resting/i.test(lastAbnormal.msg), 'must not show resting message on abnormal close');

    const queued = streamLifecycleMonitor.getPendingQueue();
    const dropEvt = queued.find((e) => e.type === 'ws_abnormal_close');
    assert.ok(dropEvt, 'abnormal close must queue ws_abnormal_close telemetry');
    assert.equal(dropEvt.code, 1006);
    assert.equal(dropEvt.sessionId, 'sess-uuid-1006');

    // Normal close (1000)
    streamLifecycleMonitor.reset();
    const connectPromise2 = geminiLiveService.connect('rex').catch(() => {});
    await waitForSocketCount(2);
    const sock2 = createdSockets[1];
    sock2.onmessage({ data: JSON.stringify({ status: 'ready', sessionId: 'sess-uuid-1000', model: 'test' }) });
    await connectPromise2;

    sock2.onclose({ code: 1000, reason: 'normal' });
    const lastNormal = statuses[statuses.length - 1];
    assert.equal(lastNormal.status, 'idle', 'code 1000 must set idle resting status');
    assert.match(lastNormal.msg, /resting/i);
    assert.equal(streamLifecycleMonitor.getPendingQueue().filter((e) => e.type === 'ws_abnormal_close').length, 0);

    // The user ends the chat and the browser reports the close later as 1005/1006: not a dropped link
    for (const code of [1005, 1006]) {
      streamLifecycleMonitor.reset();
      const targetLen = createdSockets.length + 1;
      const connecting = geminiLiveService.connect('rex').catch(() => {});
      await waitForSocketCount(targetLen);
      const sock = createdSockets[createdSockets.length - 1];
      sock.onmessage({ data: JSON.stringify({ status: 'ready', sessionId: 'sess-manual', model: 'test' }) });
      await connecting;
      geminiLiveService.disconnect();
      sock.onclose({ code, reason: '' });
      assert.equal(statuses[statuses.length - 1].status, 'idle', `ending the chat (code ${code}) must not show an error`);
      assert.equal(streamLifecycleMonitor.getPendingQueue().filter((e) => e.type === 'ws_abnormal_close').length, 0);
    }
  } finally {
    Date.prototype.getHours = prevGetHours;
    geminiLiveService.onStatusCallback = prevCb;
    geminiLiveService.cleanup();
    globalThis.WebSocket = prevWs;
    globalThis.fetch = prevFetch;
    if (prevCurrentUserDesc) Object.defineProperty(auth, 'currentUser', prevCurrentUserDesc);
    else delete auth.currentUser;
    if (store.state.household) store.state.household.syncCode = prevSyncCode;
    globalThis.Date = RealDate;
    streamLifecycleMonitor.reset();
  }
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
    verifyIdTokenImpl: async (tok) => (tok === 'valid-id-token' ? { uid: 'test-user' } : null),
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
    config: { flushDebounceMs: 60_000 },
    fetchImpl: async (_url, init) => {
      const req = {
        headers: { authorization: init?.headers?.Authorization || '' },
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
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
  }, dupRes);
  assert.equal(ntfyCalls.length, 1, 'second storm alert within cooldown must be suppressed');
  assert.equal((await telemetrySvc.getHealthSnapshot()).alerts.suppressed, 1);

  // After cooldown expires, alert forwards again
  virtualNow += 61_000;
  await telemetrySvc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
  }, mockRes());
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
    verifyIdTokenImpl: async (tok) => (tok === 'valid-id-token' ? { uid: 'u1' } : null),
    now: () => clock,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Made-up stream name is rejected with HTTP 400 and does not increment counters or send alerts
  const badRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: [{ type: 'stream_stuck', stream: 'fake-made-up-stream', sessionId: 'secret-session', reason: 'free text' }] }
  }, badRes);
  assert.equal(badRes.statusCode, 400, 'non-allowlisted stream must return 400');
  assert.equal(sent, 0, 'rejected stream must not trigger ntfy');
  assert.equal((await svc.getHealthSnapshot()).anomalies.total, 0, 'rejected stream must not increment counters');

  // Allowlisted streams still enforce per-window alert cap and strip sessionId/reason from health
  const allowlisted = ['wallets', 'heroes', 'household', 'approval_requests', 'inventory', 'members', 'tasks', 'habits'];
  const goodRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: allowlisted.map((stream) => ({ type: 'stream_stuck', stream, sessionId: 'secret-session', reason: 'free text' })) }
  }, goodRes);
  assert.equal(goodRes.statusCode, 202);
  assert.equal(sent, 5, 'pushes are capped per cooldown window');
  const health = await svc.getHealthSnapshot();
  assert.equal(health.anomalies.total, allowlisted.length);
  assert.ok(!/secret-session|free text/.test(JSON.stringify(health)), 'session ids and reasons are not exposed in health');
  clock += 5 * 60 * 1000;
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: allowlisted.map((stream) => ({ type: 'stream_stuck', stream })) }
  }, mockRes());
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
    verifyIdTokenImpl: async (tok) => (tok === 'valid-id-token' ? { uid: 'u1' } : null),
    logger: makeCapturingLogger(),
    autoStartFlushTimer: false
  });
  const bigBatch = Array.from({ length: 30 }, () => ({ type: 'ws_error', stream: 'gemini_live_ws' }));
  const res = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer valid-id-token' },
    body: { events: bigBatch }
  }, res);
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.accepted, 20);
  assert.equal(res.body.dropped, 10);
  svc.stop();

  // Static host degradation (returns HTML instead of JSON) preserves pendingQueue
  const staticMonitor = createStreamLifecycleMonitor({
    autoBindBrowserEvents: false,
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

if (failures > 0) {
  console.error(`\n❌ ${failures} stream lifecycle test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All stream lifecycle supervisor & telemetry tests passed!');
process.exit(0);
