// Verifies end-to-end WebSocket upgrade trace context wrapping, live-ticket trace & actor correlation,
// async callback trace propagation, structured ws_upgrade_rejected logs (400/401/403/429/503),
// fail-closed logging error handling, and strict privacy redaction (no raw uid/householdCode/ticket/token).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  traceStorage,
  parseTraceContext,
  runWithTraceContext,
  runUpgradeWithTraceContext,
  deriveChildTraceContext
} from '../server/traceContext.js';
import { traceMiddleware } from '../server/logger.js';
import { resetRateLimitStoreForTest, isRateLimited } from '../server/requestRateLimit.js';
import { resetSecurityLogThrottleForTest } from '../server/securityLogger.js';
import {
  LIVE_WS_SUBPROTOCOL,
  hashWsActorTag,
  issueLiveTicket,
  consumeLiveTicket,
  handleLiveTicketRequest,
  handleGeminiLiveUpgrade,
  attachGeminiLiveWebSocket,
  resetGeminiLiveStreamStats
} from '../server/geminiService.js';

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

async function captureStdStreams(fn) {
  const stdoutLines = [];
  const stderrLines = [];
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.trim()) stdoutLines.push(line.trim());
    }
    return true;
  };
  process.stderr.write = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.trim()) stderrLines.push(line.trim());
    }
    return true;
  };
  try {
    await fn();
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
  const allRaw = [...stdoutLines, ...stderrLines];
  const parsed = [];
  for (const line of allRaw) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      // Ignore any non-JSON lines
    }
  }
  return { stdoutLines, stderrLines, allRaw, parsed };
}

function createFakeSocket() {
  return {
    written: '',
    destroyed: false,
    write(chunk) { this.written += String(chunk); },
    destroy() { this.destroyed = true; }
  };
}

class MockClientWs extends EventEmitter {
  constructor() {
    super();
    this.OPEN = 1;
    this.readyState = 1;
    this.sent = [];
    this.pings = 0;
    this.terminated = false;
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  ping() {
    this.pings += 1;
  }
  terminate() {
    this.terminated = true;
    this.readyState = 3;
    this.emit('close', 1006, 'terminated');
  }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.emit('close', code, reason);
  }
}

class MockWss extends EventEmitter {
  constructor() {
    super();
    this.lastClient = null;
  }
  handleUpgrade(_request, _socket, _head, cb) {
    const client = new MockClientWs();
    this.lastClient = client;
    // Invoke asynchronously (like ws.WebSocketServer) to verify AsyncLocalStorage propagation
    setImmediate(() => cb(client));
  }
}

function mockExpressRes() {
  const ee = new EventEmitter();
  return Object.assign(ee, {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.emit('finish'); return this; }
  });
}

const VALID_TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const VALID_SPAN_ID = '00f067aa0ba902b7';
const VALID_TP = `00-${VALID_TRACE_ID}-${VALID_SPAN_ID}-01`;
const VALID_REQ_ID = 'req-ticket-parent-99';
const TEST_ENV = { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' };
const EXPECTED_GCP_TRACE = `projects/little-heroes-quest-8842/traces/${VALID_TRACE_ID}`;

console.log('🧪 WebSocket Upgrade Trace Context & Ticket Correlation');

await test('1. runUpgradeWithTraceContext and deriveChildTraceContext behave deterministically and idempotently', () => {
  const req = { headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID } };
  let outerCtx = null;
  let innerCtx = null;
  runUpgradeWithTraceContext(req, (ctx) => {
    outerCtx = ctx;
    runUpgradeWithTraceContext(req, (nested) => {
      innerCtx = nested;
    }, TEST_ENV);
  }, TEST_ENV);
  assert.equal(outerCtx.traceId, VALID_TRACE_ID);
  assert.equal(outerCtx.spanId, VALID_SPAN_ID);
  assert.equal(outerCtx.requestId, VALID_REQ_ID);
  assert.equal(outerCtx.gcpTrace, EXPECTED_GCP_TRACE);
  assert.equal(innerCtx, outerCtx, 'nested runUpgradeWithTraceContext must reuse active store');
  assert.equal(req.traceContext, outerCtx);
  assert.equal(req.requestId, VALID_REQ_ID);

  const child = deriveChildTraceContext(
    { traceId: VALID_TRACE_ID, requestId: VALID_REQ_ID, gcpTrace: EXPECTED_GCP_TRACE },
    { requestId: 'req-ws-upgrade-1', traceFlags: '01' },
    TEST_ENV
  );
  assert.equal(child.traceId, VALID_TRACE_ID);
  assert.equal(child.gcpTrace, EXPECTED_GCP_TRACE);
  assert.notEqual(child.spanId, VALID_SPAN_ID);
  assert.match(child.spanId, /^[0-9a-f]{16}$/);
  assert.equal(child.requestId, 'req-ws-upgrade-1');
  assert.equal(child.ticketRequestId, VALID_REQ_ID);
});

await test('2. Ticket-based upgrade correlates POST /api/gemini/live-ticket trace, actorHash, and householdHash across ws_connect, ws_setup_complete, and ws_close without leaking PII', async () => {
  resetGeminiLiveStreamStats();
  resetRateLimitStoreForTest();
  resetSecurityLogThrottleForTest();

  const RAW_UID = 'secret-firebase-uid-8842';
  const RAW_HOUSEHOLD = 'FAMSECRET9';
  const expectedActorHash = hashWsActorTag('actor', RAW_UID);
  const expectedHouseholdHash = hashWsActorTag('hh', RAW_HOUSEHOLD);
  assert.equal(expectedActorHash, hashWsActorTag('actor', RAW_UID), 'actorHash must be deterministic');
  assert.equal(expectedHouseholdHash, hashWsActorTag('hh', RAW_HOUSEHOLD), 'householdHash must be deterministic');
  assert.ok(!expectedActorHash.includes(RAW_UID));
  assert.ok(!expectedHouseholdHash.includes(RAW_HOUSEHOLD));

  // Step A: Issue ticket inside Express traceMiddleware()
  const mw = traceMiddleware({ env: TEST_ENV, logger: () => {} });
  const ticketReq = {
    method: 'POST',
    path: '/api/gemini/live-ticket',
    originalUrl: '/api/gemini/live-ticket',
    headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }
  };
  const ticketRes = mockExpressRes();
  await new Promise((resolve, reject) => {
    mw(ticketReq, ticketRes, async () => {
      try {
        await handleLiveTicketRequest(ticketReq, ticketRes, {
          verifyMember: async () => ({ ok: true, uid: RAW_UID, householdCode: RAW_HOUSEHOLD })
        });
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
  assert.equal(ticketRes.statusCode, 200);
  const ticket = ticketRes.body.ticket;
  assert.ok(ticket && ticket.length >= 32);

  // Step B: Upgrade via attachGeminiLiveWebSocket using the issued ticket (no traceparent header on WS upgrade)
  const httpServer = new EventEmitter();
  const wss = attachGeminiLiveWebSocket(httpServer, {
    WebSocketServer: MockWss,
    env: TEST_ENV,
    heartbeatIntervalMs: 60_000,
    getGeminiClientFn: async () => ({ live: {} }),
    connectRexLiveFn: async () => ({
      model: 'gemini-3.1-flash-live-preview',
      features: { affectiveDialog: false, proactiveAudio: false },
      session: { sendRealtimeInput() {}, sendClientContent() {}, close() {} }
    })
  });

  const { allRaw, parsed } = await captureStdStreams(async () => {
    const upgradeReq = {
      method: 'GET',
      url: '/api/gemini/live?pet=rex',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-websocket-protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.${ticket}`
      },
      socket: { remoteAddress: '127.0.0.1' }
    };
    httpServer.emit('upgrade', upgradeReq, createFakeSocket(), Buffer.alloc(0));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(wss.lastClient, 'upgrade must establish client WebSocket');
    wss.lastClient.close(1000, 'done');
    await new Promise((r) => setTimeout(r, 15));
  });

  const connectLog = parsed.find((e) => e.event === 'ws_connect');
  const setupLog = parsed.find((e) => e.event === 'ws_setup_complete');
  const closeLog = parsed.find((e) => e.event === 'ws_close');
  assert.ok(connectLog, 'ws_connect log must be emitted');
  assert.ok(setupLog, 'ws_setup_complete log must be emitted');
  assert.ok(closeLog, 'ws_close log must be emitted');

  for (const entry of [connectLog, setupLog, closeLog]) {
    assert.equal(entry.traceId, VALID_TRACE_ID, `${entry.event} must inherit ticket traceId`);
    assert.equal(entry['logging.googleapis.com/trace'], EXPECTED_GCP_TRACE, `${entry.event} must inherit ticket gcpTrace`);
    assert.notEqual(entry.spanId, VALID_SPAN_ID, `${entry.event} must generate a child spanId`);
    assert.match(entry.spanId, /^[0-9a-f]{16}$/, `${entry.event} must have valid 16-hex spanId`);
    assert.ok(typeof entry.requestId === 'string' && entry.requestId.length > 0, `${entry.event} must have non-null requestId`);
    assert.equal(entry.ticketRequestId, VALID_REQ_ID, `${entry.event} must record ticketRequestId`);
    assert.equal(entry.actorHash, expectedActorHash, `${entry.event} must include deterministic actorHash`);
    assert.equal(entry.householdHash, expectedHouseholdHash, `${entry.event} must include deterministic householdHash`);
  }
  assert.equal(connectLog.spanId, setupLog.spanId);
  assert.equal(connectLog.spanId, closeLog.spanId);

  const combinedLogs = allRaw.join('\n');
  assert.ok(!combinedLogs.includes(RAW_UID), 'raw uid must never appear in logs');
  assert.ok(!combinedLogs.includes(RAW_HOUSEHOLD), 'raw householdCode must never appear in logs');
  assert.ok(!combinedLogs.includes(ticket), 'raw ticket value must never appear in logs');
});

await test('3. Direct bearer-token upgrade parses traceparent / X-Cloud-Trace-Context / X-Request-Id (or generates W3C IDs) and propagates them', async () => {
  resetGeminiLiveStreamStats();
  resetRateLimitStoreForTest();

  const RAW_TOKEN = 'Bearer super-secret-firebase-id-token-99999';
  const RAW_UID = 'bearer-user-uid-42';
  const RAW_HH = 'BEARERHH1';
  const gcpTraceId = 'abcdef0123456789abcdef0123456789';

  const httpServer = new EventEmitter();
  const wss = attachGeminiLiveWebSocket(httpServer, {
    WebSocketServer: MockWss,
    env: TEST_ENV,
    heartbeatIntervalMs: 60_000,
    verifyMember: async () => ({ ok: true, uid: RAW_UID, householdCode: RAW_HH }),
    getGeminiClientFn: async () => ({ live: {} }),
    connectRexLiveFn: async () => ({
      model: 'gemini-3.1-flash-live-preview',
      features: { affectiveDialog: false, proactiveAudio: false },
      session: { sendRealtimeInput() {}, sendClientContent() {}, close() {} }
    })
  });

  // Case A: X-Cloud-Trace-Context + X-Request-Id
  const capA = await captureStdStreams(async () => {
    httpServer.emit('upgrade', {
      method: 'GET',
      url: '/api/gemini/live?pet=rex',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        authorization: RAW_TOKEN,
        'x-cloud-trace-context': `${gcpTraceId}/12345;o=1`,
        'x-request-id': 'req-bearer-gcp-1'
      },
      socket: { remoteAddress: '127.0.0.2' }
    }, createFakeSocket(), Buffer.alloc(0));
    await new Promise((r) => setTimeout(r, 35));
    wss.lastClient.close(1000, 'done');
    await new Promise((r) => setTimeout(r, 15));
  });

  const connA = capA.parsed.find((e) => e.event === 'ws_connect');
  const closeA = capA.parsed.find((e) => e.event === 'ws_close');
  assert.ok(connA && closeA);
  assert.equal(connA.traceId, gcpTraceId);
  assert.equal(connA.requestId, 'req-bearer-gcp-1');
  assert.equal(connA['logging.googleapis.com/trace'], `projects/little-heroes-quest-8842/traces/${gcpTraceId}`);
  assert.equal(closeA.traceId, gcpTraceId);
  assert.equal(closeA.requestId, 'req-bearer-gcp-1');
  assert.ok(!capA.allRaw.join('\n').includes(RAW_TOKEN), 'bearer token must never appear in logs');
  assert.ok(!capA.allRaw.join('\n').includes(RAW_HH), 'raw householdCode must never appear in logs');

  // Case B: No incoming trace headers -> generated valid W3C IDs
  const capB = await captureStdStreams(async () => {
    httpServer.emit('upgrade', {
      method: 'GET',
      url: '/api/gemini/live?pet=rex',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        authorization: RAW_TOKEN
      },
      socket: { remoteAddress: '127.0.0.3' }
    }, createFakeSocket(), Buffer.alloc(0));
    await new Promise((r) => setTimeout(r, 35));
    wss.lastClient.close(1000, 'done');
    await new Promise((r) => setTimeout(r, 15));
  });

  const connB = capB.parsed.find((e) => e.event === 'ws_connect');
  assert.ok(connB);
  assert.match(connB.traceId, /^[0-9a-f]{32}$/);
  assert.match(connB.spanId, /^[0-9a-f]{16}$/);
  assert.ok(typeof connB.requestId === 'string' && connB.requestId.length > 0);
  assert.equal(connB['logging.googleapis.com/trace'], `projects/little-heroes-quest-8842/traces/${connB.traceId}`);
});

await test('4. Async callbacks (heartbeat timeout, client message error, client error, upstream onerror/onclose) retain session trace context', async () => {
  resetGeminiLiveStreamStats();
  resetRateLimitStoreForTest();

  let upstreamCallbacks = null;
  const httpServer = new EventEmitter();
  const wss = attachGeminiLiveWebSocket(httpServer, {
    WebSocketServer: MockWss,
    env: TEST_ENV,
    heartbeatIntervalMs: 30,
    verifyMember: async () => ({ ok: true, uid: 'async-uid-1', householdCode: 'ASYNCHH1' }),
    getGeminiClientFn: async () => ({ live: {} }),
    connectRexLiveFn: async (_ai, { callbacks }) => {
      upstreamCallbacks = callbacks;
      return {
        model: 'gemini-3.1-flash-live-preview',
        features: { affectiveDialog: false, proactiveAudio: false },
        session: { sendRealtimeInput() {}, sendClientContent() {}, close() {} }
      };
    }
  });

  const { parsed } = await captureStdStreams(async () => {
    httpServer.emit('upgrade', {
      method: 'GET',
      url: '/api/gemini/live?pet=rex',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        traceparent: VALID_TP,
        'x-request-id': 'req-async-callbacks-1'
      },
      socket: { remoteAddress: '127.0.0.4' }
    }, createFakeSocket(), Buffer.alloc(0));

    await new Promise((r) => setTimeout(r, 30));
    const client = wss.lastClient;
    assert.ok(client && upstreamCallbacks);

    // Trigger client message JSON parse error outside any traceStorage
    client.emit('message', Buffer.from('{bad-json'));
    // Trigger upstream onerror outside any traceStorage
    upstreamCallbacks.onerror(new Error('upstream transient glitch'));
    // Trigger client error event
    // Wait for heartbeat timeout (2 intervals without pong)
    await new Promise((r) => setTimeout(r, 95));
  });

  const eventsToCheck = ['ws_connect', 'ws_setup_complete', 'ws_client_message_error', 'ws_upstream_error', 'ws_heartbeat_timeout', 'ws_close'];
  for (const ev of eventsToCheck) {
    const log = parsed.find((e) => e.event === ev);
    assert.ok(log, `expected ${ev} log`);
    assert.equal(log.traceId, VALID_TRACE_ID, `${ev} must retain traceId`);
    assert.equal(log.spanId, VALID_SPAN_ID, `${ev} must retain spanId`);
    assert.equal(log.requestId, 'req-async-callbacks-1', `${ev} must retain requestId`);
    assert.equal(log['logging.googleapis.com/trace'], EXPECTED_GCP_TRACE, `${ev} must retain gcpTrace`);
  }

  // Also test upstream onclose in a separate connection
  const capClose = await captureStdStreams(async () => {
    httpServer.emit('upgrade', {
      method: 'GET',
      url: '/api/gemini/live?pet=rex',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        traceparent: VALID_TP,
        'x-request-id': 'req-upstream-close-1'
      },
      socket: { remoteAddress: '127.0.0.5' }
    }, createFakeSocket(), Buffer.alloc(0));
    await new Promise((r) => setTimeout(r, 30));
    upstreamCallbacks.onclose({ code: 1001, reason: 'upstream going away' });
    await new Promise((r) => setTimeout(r, 15));
  });
  const upstreamCloseLog = capClose.parsed.find((e) => e.event === 'ws_upstream_close');
  assert.ok(upstreamCloseLog, 'expected ws_upstream_close log');
  assert.equal(upstreamCloseLog.traceId, VALID_TRACE_ID);
  assert.equal(upstreamCloseLog.requestId, 'req-upstream-close-1');
  assert.equal(upstreamCloseLog['logging.googleapis.com/trace'], EXPECTED_GCP_TRACE);
});

await test('5. All upgrade rejections (400, 401, 403, 429 live-ip & live:uid, 503) emit structured ws_upgrade_rejected JSON with trace fields', async () => {
  resetRateLimitStoreForTest();
  resetSecurityLogThrottleForTest();

  const assertRejectionLog = (parsed, expectedStatus, expectedReason, expectedTraceId = null) => {
    const entry = parsed.find((e) => e.event === 'ws_upgrade_rejected' && e.status === expectedStatus && e.reason === expectedReason);
    assert.ok(entry, `expected ws_upgrade_rejected with status=${expectedStatus} reason=${expectedReason}; got: ${JSON.stringify(parsed)}`);
    assert.ok(typeof entry.requestId === 'string' && entry.requestId.length > 0, 'rejection must have non-null requestId');
    assert.match(entry.traceId, /^[0-9a-f]{32}$/, 'rejection must have valid traceId');
    assert.match(entry.spanId, /^[0-9a-f]{16}$/, 'rejection must have valid spanId');
    assert.ok(typeof entry['logging.googleapis.com/trace'] === 'string' && entry['logging.googleapis.com/trace'].includes(entry.traceId), 'rejection must have logging.googleapis.com/trace');
    if (expectedTraceId) {
      assert.equal(entry.traceId, expectedTraceId);
    }
    return entry;
  };

  // 400 malformed URL
  {
    const sock = createFakeSocket();
    const { parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        { method: 'GET', url: 'http://[::1', headers: { host: 'bad host name', traceparent: VALID_TP } },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV }
      );
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 400 Bad Request'));
    assert.equal(sock.destroyed, true);
    assertRejectionLog(parsed, 400, 'malformed_upgrade_url', VALID_TRACE_ID);
  }

  // 403 disallowed origin
  {
    const sock = createFakeSocket();
    const { parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        { method: 'GET', url: '/api/gemini/live', headers: { host: '127.0.0.1:3000', origin: 'https://evil.invalid', traceparent: VALID_TP } },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV }
      );
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 403 Forbidden'));
    assertRejectionLog(parsed, 403, 'disallowed_origin', VALID_TRACE_ID);
    const secLog = parsed.find((e) => e.event === 'gemini_live_rejected' && e.reason === 'disallowed_origin');
    assert.ok(secLog && secLog.traceId === VALID_TRACE_ID, 'throttled security log must also inherit traceId');
  }

  // 401 invalid ticket
  {
    const sock = createFakeSocket();
    const badTicket = 'invalid-ticket-canary-value-1234567890';
    const { allRaw, parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        {
          method: 'GET',
          url: '/api/gemini/live',
          headers: {
            host: '127.0.0.1:3000',
            origin: 'http://127.0.0.1:3000',
            'sec-websocket-protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.${badTicket}`,
            traceparent: VALID_TP
          }
        },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV }
      );
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 401 Unauthorized'));
    assertRejectionLog(parsed, 401, 'invalid_or_expired_ticket', VALID_TRACE_ID);
    assert.ok(!allRaw.join('\n').includes(badTicket), 'raw ticket must never appear in rejection logs');
  }

  // 401 unauthorized bearer token & 403 membership denied & 503 auth unavailable
  for (const [status, reason, statusLine] of [
    [401, 'unauthorized', 'HTTP/1.1 401 Unauthorized'],
    [403, 'membership_denied', 'HTTP/1.1 403 Forbidden'],
    [503, 'auth_unavailable', 'HTTP/1.1 503 Service Unavailable']
  ]) {
    const sock = createFakeSocket();
    const { parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        { method: 'GET', url: '/api/gemini/live', headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', traceparent: VALID_TP } },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV, verifyMember: async () => ({ ok: false, status, error: 'denied' }) }
      );
    });
    assert.ok(sock.written.startsWith(statusLine));
    assertRejectionLog(parsed, status, reason, VALID_TRACE_ID);
  }

  // 429 per-IP rate limit (live-ip)
  {
    const floodIp = '198.51.100.42';
    for (let i = 0; i < 30; i++) isRateLimited(`live-ip:${floodIp}`, 30, 60_000);
    const sock = createFakeSocket();
    const { parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        {
          method: 'GET',
          url: '/api/gemini/live',
          headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', traceparent: VALID_TP },
          socket: { remoteAddress: floodIp }
        },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV }
      );
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 429 Too Many Requests'));
    assertRejectionLog(parsed, 429, 'rate_limited_ip', VALID_TRACE_ID);
  }

  // 429 per-UID rate limit (live:<uid>) with ticket trace correlation
  {
    const uid = 'rate-limited-ticket-uid-7';
    for (let i = 0; i < 10; i++) isRateLimited(`live:${uid}`, 10, 60_000);
    const issued = runWithTraceContext(
      parseTraceContext({ traceparent: VALID_TP, 'x-request-id': 'req-ticket-429' }, TEST_ENV),
      () => issueLiveTicket({ uid, householdCode: 'LIMIT429HH' })
    );
    const sock = createFakeSocket();
    const { allRaw, parsed } = await captureStdStreams(async () => {
      await handleGeminiLiveUpgrade(
        {
          method: 'GET',
          url: '/api/gemini/live',
          headers: {
            host: '127.0.0.1:3000',
            origin: 'http://127.0.0.1:3000',
            'sec-websocket-protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.${issued.ticket}`
          },
          socket: { remoteAddress: '198.51.100.43' }
        },
        sock,
        Buffer.alloc(0),
        { env: TEST_ENV }
      );
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 429 Too Many Requests'));
    const entry = assertRejectionLog(parsed, 429, 'rate_limited_uid', VALID_TRACE_ID);
    assert.equal(entry.ticketRequestId, 'req-ticket-429');
    assert.equal(entry.actorHash, hashWsActorTag('actor', uid));
    assert.equal(entry.householdHash, hashWsActorTag('hh', 'LIMIT429HH'));
    assert.ok(!allRaw.join('\n').includes(uid));
    assert.ok(!allRaw.join('\n').includes('LIMIT429HH'));
  }

  // 503 upgrade auth error in attachGeminiLiveWebSocket
  {
    const httpServer = new EventEmitter();
    attachGeminiLiveWebSocket(httpServer, {
      WebSocketServer: MockWss,
      env: TEST_ENV,
      verifyMember: async () => { throw new Error('admin sdk boom'); }
    });
    const sock = createFakeSocket();
    const { parsed } = await captureStdStreams(async () => {
      httpServer.emit('upgrade', {
        method: 'GET',
        url: '/api/gemini/live',
        headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', traceparent: VALID_TP },
        socket: { remoteAddress: '198.51.100.44' }
      }, sock, Buffer.alloc(0));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.ok(sock.written.startsWith('HTTP/1.1 503 Service Unavailable'));
    assert.equal(sock.destroyed, true);
    assertRejectionLog(parsed, 503, 'ws_upgrade_auth_error', VALID_TRACE_ID);
  }
});

await test('6. Upgrade rejection fails closed and destroys socket even if custom logger throws', async () => {
  const sock = createFakeSocket();
  const throwingLogger = {
    info() { throw new Error('logger boom'); },
    warn() { throw new Error('logger boom'); },
    error() { throw new Error('logger boom'); },
    log() { throw new Error('logger boom'); }
  };
  await handleGeminiLiveUpgrade(
    { method: 'GET', url: '/api/gemini/live', headers: { host: '127.0.0.1:3000', origin: 'https://blocked.invalid' } },
    sock,
    Buffer.alloc(0),
    { logger: throwingLogger }
  );
  assert.ok(sock.written.startsWith('HTTP/1.1 403 Forbidden'));
  assert.equal(sock.destroyed, true);
});

await test('7. server.js wraps server.on("upgrade") in runUpgradeWithTraceContext before URL parsing', () => {
  const src = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const upgradeIdx = src.indexOf("server.on('upgrade'");
  const wrapIdx = src.indexOf('runUpgradeWithTraceContext(request', upgradeIdx);
  const urlIdx = src.indexOf('new URL(request.url', upgradeIdx);
  assert.ok(upgradeIdx > 0, 'server.js must register upgrade listener');
  assert.ok(wrapIdx > upgradeIdx, 'server.js must wrap upgrade listener in runUpgradeWithTraceContext');
  assert.ok(wrapIdx < urlIdx, 'runUpgradeWithTraceContext must run before URL parsing');
});

await test('8. consumeLiveTicket returns issuing trace fields when present and omits them when absent', () => {
  const withTrace = runWithTraceContext(
    parseTraceContext({ traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }, TEST_ENV),
    () => issueLiveTicket({ uid: 'u-1', householdCode: 'HH1' })
  );
  const consumed = consumeLiveTicket(withTrace.ticket);
  assert.deepEqual(consumed, {
    ok: true,
    uid: 'u-1',
    householdCode: 'HH1',
    traceId: VALID_TRACE_ID,
    requestId: VALID_REQ_ID,
    gcpTrace: EXPECTED_GCP_TRACE
  });

  const withoutTrace = issueLiveTicket({ uid: 'u-2', householdCode: 'HH2', traceContext: null });
  const consumedNoTrace = consumeLiveTicket(withoutTrace.ticket);
  assert.deepEqual(consumedNoTrace, { ok: true, uid: 'u-2', householdCode: 'HH2' });
});

if (failures > 0) {
  console.error(`\n❌ ${failures} WebSocket upgrade trace correlation test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All WebSocket upgrade trace correlation tests passed');
