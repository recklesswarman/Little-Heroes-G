import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import express from 'express';

import {
  checkServerReadiness,
  createReadinessHandler,
  createErrorMiddleware,
  registerProcessHandlers
} from '../server/serverHealth.js';
import { writeLog } from '../server/logger.js';
import { traceStorage } from '../server/traceContext.js';
import { createVoiceStatusHandler } from '../server/voiceLabService.js';
import worker from '../cloudflare-worker/worker.js';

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

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    headersSent: false,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(o) { this.body = o; this.headersSent = true; return this; },
    send(b) { this.body = b; this.headersSent = true; return this; }
  };
}

function listenApp(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

console.log('🧪 Backend health probes & global error boundaries\n');

// ── 1. server.js / serverHealth.js ───────────────────────────────────────────

await test('/readyz returns 200 when GEMINI_API_KEY is set and relays are off', async () => {
  const handler = createReadinessHandler({
    env: { GEMINI_API_KEY: 'test-key', AGY_REX_SERVICE_URL: 'off' },
    fetchImpl: async () => assert.fail('should not probe disabled relays')
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.checks.gemini.ok, true);
  assert.equal(res.body.checks.rexRelay.skipped, true);
  assert.equal(res.body.checks.piRelay.skipped, true);
  assert.equal(res.body.checks.firestore.skipped, true);
  assert.equal(res.body.checks.imageWorker.skipped, true);
  assert.equal(res.body.checks.netGuard.skipped, true);
  assert.equal(res.headers['cache-control'], 'no-store');
});

await test('/readyz returns 200 when configured Rex (/api/rex/ready), Pi, and imageWorker probes respond OK with trace headers', async () => {
  const seen = [];
  const res = await checkServerReadiness({
    env: {
      GEMINI_API_KEY: 'test-key',
      AGY_REX_SERVICE_URL: 'https://rex.example.run.app',
      PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice',
      PI_RELAY_TOKEN: 'a'.repeat(32),
      CLOUDFLARE_IMAGE_API_URL: 'https://img.example.workers.dev'
    },
    fetchImpl: async (url, init) => {
      seen.push({
        url,
        auth: init?.headers?.Authorization,
        traceparent: init?.headers?.traceparent,
        requestId: init?.headers?.['X-Request-Id']
      });
      return { ok: true, status: 200 };
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'ok');
  const rexProbe = seen.find((s) => s.url === 'https://rex.example.run.app/api/rex/ready');
  const piProbe = seen.find((s) => s.url === 'https://pi.example.ts.net/pi-voice/status');
  const imgProbe = seen.find((s) => s.url === 'https://img.example.workers.dev/health');
  assert.ok(rexProbe, 'must probe Rex relay');
  assert.ok(piProbe && piProbe.auth === `Bearer ${'a'.repeat(32)}`, 'must probe Pi relay with auth header');
  assert.ok(imgProbe, 'must probe Cloudflare image worker');
  for (const probe of [rexProbe, piProbe, imgProbe]) {
    assert.match(String(probe.traceparent || ''), /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/, `${probe.url} must send W3C traceparent`);
    assert.ok(typeof probe.requestId === 'string' && probe.requestId.length > 0, `${probe.url} must send X-Request-Id`);
  }
});

await test('/readyz checks Firestore Admin (_health/ping) critically when adminReaderEnabled or netGuardAdminEnabled', async () => {
  let pingCount = 0;
  const okDb = {
    collection(name) {
      assert.equal(name, '_health');
      return {
        doc(id) {
          assert.equal(id, 'ping');
          return {
            async get() {
              pingCount++;
              return { exists: false };
            }
          };
        }
      };
    }
  };

  const okRes = await checkServerReadiness({
    env: { GEMINI_API_KEY: 'test-key', AGY_REX_SERVICE_URL: 'off', NETGUARD_ADMIN_AUTH: '1' },
    getNetGuardAdminDbImpl: async () => okDb
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 'ok');
  assert.equal(okRes.checks.firestore.ok, true);
  assert.equal(pingCount, 1);

  const firestoreLogs = [];
  const firestoreStreams = {
    stdout: { write: (line) => firestoreLogs.push(JSON.parse(line)) },
    stderr: { write: (line) => firestoreLogs.push(JSON.parse(line)) }
  };
  const firestoreLogger = {
    info: (m, f) => writeLog('INFO', m, f, firestoreStreams),
    warn: (m, f) => writeLog('WARNING', m, f, firestoreStreams),
    error: (m, f) => writeLog('ERROR', m, f, firestoreStreams)
  };
  const failHandler = createReadinessHandler({
    env: { GEMINI_API_KEY: 'test-key', AGY_REX_SERVICE_URL: 'off', HOUSEHOLD_READER: 'admin' },
    logger: firestoreLogger,
    getAdminDbImpl: async () => ({
      collection: () => ({ doc: () => ({ get: async () => { throw new Error('Firestore failed at https://fs.example/doc?token=secret-sa-key-leak Bearer topsecretjwt'); } }) })
    })
  });
  const res503 = mockRes();
  await failHandler({}, res503);
  assert.equal(res503.statusCode, 503);
  assert.equal(res503.body.status, 'degraded');
  assert.equal(res503.body.checks.firestore.ok, false);
  assert.equal(res503.body.checks.firestore.error, 'unavailable');
  assert.ok(!JSON.stringify(res503.body).includes('secret-sa-key-leak'));
  const fsWarn = firestoreLogs.find((e) => e.event === 'readiness_firestore_failed');
  assert.equal(fsWarn?.severity, 'WARNING');
  assert.equal(fsWarn?.reason, 'unavailable');
  assert.ok(!JSON.stringify(fsWarn).includes('secret-sa-key-leak'), 'Firestore warning log must strip query string secrets');
  assert.ok(!JSON.stringify(fsWarn).includes('topsecretjwt'), 'Firestore warning log must redact Bearer tokens');
  const summaryLog = firestoreLogs.find((e) => e.event === 'readiness_check_degraded');
  assert.ok(summaryLog, 'critical readiness failure must emit summary log');
  assert.equal(summaryLog.criticalFailure, true);
  assert.ok(Array.isArray(summaryLog.failedChecks) && summaryLog.failedChecks.includes('firestore'));
  assert.equal(typeof summaryLog.durationMs, 'number');

  const timeoutRes = await checkServerReadiness({
    env: { GEMINI_API_KEY: 'test-key', AGY_REX_SERVICE_URL: 'off', NETGUARD_ADMIN_AUTH: '1' },
    timeoutMs: 30,
    getNetGuardAdminDbImpl: async () => ({
      collection: () => ({ doc: () => ({ get: () => new Promise(() => {}) }) })
    })
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.checks.firestore.ok, false);
  assert.equal(timeoutRes.checks.firestore.error, 'timeout');
});

await test('/readyz returns HTTP 200 status degraded when only non-critical imageWorker or netGuard fails and logs WARNING (never ERROR)', async () => {
  const probed = [];
  const degradedLogs = [];
  const degradedStreams = {
    stdout: { write: (line) => degradedLogs.push(JSON.parse(line)) },
    stderr: { write: (line) => degradedLogs.push(JSON.parse(line)) }
  };
  const degradedLogger = {
    info: (m, f) => writeLog('INFO', m, f, degradedStreams),
    warn: (m, f) => writeLog('WARNING', m, f, degradedStreams),
    error: (m, f) => writeLog('ERROR', m, f, degradedStreams)
  };
  const handler = createReadinessHandler({
    env: {
      GEMINI_API_KEY: 'test-key',
      AGY_REX_SERVICE_URL: 'off',
      CLOUDFLARE_IMAGE_API_URL: 'https://img.example.workers.dev/'
    },
    logger: degradedLogger,
    fetchImpl: async (url) => {
      probed.push(url);
      return { ok: false, status: 503 };
    },
    netGuardService: {
      config: { local: true },
      async status({ includeDevices } = {}) {
        assert.equal(includeDevices, false, 'readiness must not trigger Pi-hole device network fetch');
        return { piholeOk: false, error: 'Pi-hole connection refused token=pihole-secret-123' };
      }
    }
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'degraded');
  assert.deepEqual(probed, ['https://img.example.workers.dev/health']);
  assert.equal(res.body.checks.imageWorker.ok, false);
  assert.equal(res.body.checks.netGuard.ok, false);
  assert.equal(res.body.checks.gemini.ok, true);
  assert.equal(degradedLogs.filter((e) => e.severity === 'ERROR').length, 0, 'non-critical /readyz failures must never log at ERROR severity');
  const ngWarn = degradedLogs.find((e) => e.event === 'readiness_netguard_failed');
  assert.equal(ngWarn?.severity, 'WARNING');
  assert.ok(!JSON.stringify(ngWarn).includes('pihole-secret-123'), 'NetGuard warning log must redact secret patterns');
  const summaryWarn = degradedLogs.find((e) => e.event === 'readiness_check_degraded');
  assert.equal(summaryWarn?.severity, 'WARNING');
  assert.equal(summaryWarn?.criticalFailure, false);
  assert.deepEqual(summaryWarn?.failedChecks?.slice().sort(), ['imageWorker', 'netGuard']);
});

await test('/readyz shares one upstream check across rapid requests (no fan-out on floods)', async () => {
  let probes = 0;
  const handler = createReadinessHandler({
    env: { GEMINI_API_KEY: 'test-key', AGY_REX_SERVICE_URL: 'https://rex.example.run.app' },
    fetchImpl: async () => { probes++; await new Promise((r) => setTimeout(r, 5)); return { ok: true, status: 200 }; }
  });
  await Promise.all(Array.from({ length: 20 }, () => handler({}, mockRes())));
  await handler({}, mockRes());
  assert.equal(probes, 1, `20 concurrent + 1 follow-up /readyz hits must probe upstream once (got ${probes})`);
});

await test('AGY service never sends model or Firestore error text to the client', () => {
  const py = readFileSync(path.resolve('little-heroes-agy-service/main.py'), 'utf8');
  assert.ok(!/detail=f?"[^"]*\{(str\(exc\)|result\.parent_note)/.test(py), 'HTTP error details must be generic');
  assert.ok(!/"detail": f"AI agent service unavailable: \{/.test(py), 'agent-unavailable detail must be generic');
  assert.ok(!/checks\["firestore"\] = \{"ok": False, "error": str\(exc\)/.test(py), 'readiness must not echo Firestore errors');
  assert.ok(!/traceback\.print_exc\(\)/.test(py), 'no plain-text tracebacks on stderr');
  assert.ok(/_READY_TTL_SECONDS/.test(py), 'AGY readiness is cached');
});

await test('/readyz returns 503 when GEMINI_API_KEY is missing', async () => {
  const handler = createReadinessHandler({
    env: { AGY_REX_SERVICE_URL: 'off' },
    fetchImpl: async () => ({ ok: true, status: 200 })
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, 'degraded');
  assert.equal(res.body.checks.gemini.ok, false);
});

await test('/readyz returns 503 when Rex relay fails or Pi relay times out', async () => {
  const res = await checkServerReadiness({
    env: {
      GEMINI_API_KEY: 'test-key',
      AGY_REX_SERVICE_URL: 'https://rex.example.run.app',
      PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice',
      PI_RELAY_TOKEN: 'b'.repeat(32)
    },
    timeoutMs: 40,
    fetchImpl: (url, init) => {
      if (url.includes('rex.example')) {
        return Promise.resolve({ ok: false, status: 503 });
      }
      return new Promise((_, reject) => {
        const keepAlive = setInterval(() => {}, 50);
        init.signal.addEventListener('abort', () => {
          clearInterval(keepAlive);
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        }, { once: true });
      });
    }
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'degraded');
  assert.equal(res.checks.rexRelay.ok, false);
  assert.equal(res.checks.piRelay.ok, false);
  assert.equal(res.checks.piRelay.error, 'timeout');
});

await test('Express 4-arg error middleware logs 4xx as WARNING, 5xx as ERROR with bounded redacted stackTrace, and no level key', async () => {
  const captured = [];
  const captureStreams = {
    stdout: { write: (line) => captured.push(JSON.parse(line)) },
    stderr: { write: (line) => captured.push(JSON.parse(line)) }
  };
  const cloudLogger = {
    info: (m, f) => writeLog('INFO', m, f, captureStreams),
    warn: (m, f) => writeLog('WARNING', m, f, captureStreams),
    error: (m, f) => writeLog('ERROR', m, f, captureStreams)
  };
  const app = express();
  app.use((req, res, next) => {
    traceStorage.run({
      requestId: 'req-err-1',
      traceId: 'abc123',
      spanId: '0000000000000001',
      gcpTrace: 'projects/test/traces/abc123'
    }, () => next());
  });
  app.use(express.json());
  app.post('/echo', (req, res) => res.json(req.body));
  app.get('/boom', () => {
    const err = new Error('secret database password=dbpass123');
    const frames = [
      '    at handler (file:///app/server.js?token=leak123:42:10)',
      '    at authCheck (/app/server/auth.js:18:5) Bearer superSecretToken999',
      ...Array.from({ length: 12 }, (_, i) => `    at frame${i} (/app/server/frame${i}.js:${i + 1}:1 ${'x'.repeat(120)})`)
    ];
    err.stack = `Error: secret database password=dbpass123\n${frames.join('\n')}`;
    throw err;
  });
  app.use(createErrorMiddleware({ logger: cloudLogger }));

  const srv = await listenApp(app);
  try {
    // 5 malformed JSON requests must all emit WARNING logs and zero ERROR logs
    for (let i = 0; i < 5; i++) {
      const badJson = await fetch(`${srv.baseUrl}/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json'
      });
      assert.equal(badJson.status, 400);
      const badBody = await badJson.json();
      assert.equal(badBody.error, 'Invalid request payload');
    }

    assert.equal(captured.length, 5);
    assert.equal(captured.filter((e) => e.severity === 'WARNING' && e.event === 'express_error').length, 5);
    assert.equal(captured.filter((e) => e.severity === 'ERROR').length, 0);
    assert.equal('stackTrace' in captured[0], false, '4xx errors must not attach stackTrace');

    const boom = await fetch(`${srv.baseUrl}/boom?token=topsecret`);
    assert.equal(boom.status, 500);
    const boomBody = await boom.json();
    assert.equal(boomBody.error, 'Internal server error');
    assert.ok(!JSON.stringify(boomBody).includes('secret database password'));
    assert.equal(captured.length, 6);
    const errEntry = captured[5];
    assert.equal(errEntry.severity, 'ERROR');
    assert.equal(errEntry.event, 'express_error');
    assert.equal(errEntry.path, '/boom');
    assert.equal(errEntry.requestId, 'req-err-1');
    assert.equal(errEntry['logging.googleapis.com/trace'], 'projects/test/traces/abc123');
    assert.equal('level' in errEntry, false, 'Cloud Logging entries must not contain a level key');
    assert.equal('stack' in errEntry, false, 'unredacted stack trace must not be logged');
    assert.equal(typeof errEntry.stackTrace, 'string');
    assert.ok(errEntry.stackTrace.length > 0 && errEntry.stackTrace.length <= 1024, 'stackTrace must be capped at 1024 chars');
    assert.ok(errEntry.stackTrace.split('\n').length <= 8, 'stackTrace must be capped at 8 frames');
    assert.ok(!errEntry.stackTrace.includes('leak123'), 'stackTrace must strip query strings');
    assert.ok(!errEntry.stackTrace.includes('superSecretToken999'), 'stackTrace must redact Bearer secrets');
    assert.ok(!errEntry.message.includes('dbpass123'), 'error message must redact secret patterns');
  } finally {
    await srv.close();
  }
});

await test('Express error middleware delegates to next(err) when res.headersSent is true', () => {
  const mw = createErrorMiddleware({ logger: { error: () => {} } });
  const res = mockRes();
  res.headersSent = true;
  let forwarded = null;
  const err = new Error('late failure');
  mw(err, { method: 'GET', path: '/x' }, res, (e) => { forwarded = e; });
  assert.equal(forwarded, err);
});

await test('process handlers deduplicate SIGTERM/SIGINT, await async onShutdown and server.close, enforce drain timeout, and emit Cloud Logging severity', async () => {
  const captured = [];
  const captureStreams = {
    stdout: { write: (line) => captured.push(JSON.parse(line)) },
    stderr: { write: (line) => captured.push(JSON.parse(line)) }
  };
  const cloudLogger = {
    info: (m, f) => writeLog('INFO', m, f, captureStreams),
    warn: (m, f) => writeLog('WARNING', m, f, captureStreams),
    error: (m, f) => writeLog('ERROR', m, f, captureStreams)
  };

  const fakeProc = new EventEmitter();
  const exits = [];
  fakeProc.exit = (code) => exits.push(code);

  let stopCalls = 0;
  let flushResolved = false;
  let resolveFlush;
  const flushPromise = new Promise((resolve) => { resolveFlush = resolve; });
  let closeCalls = 0;
  const fakeServer = {
    close(cb) {
      closeCalls++;
      cb();
    }
  };
  const h1 = registerProcessHandlers({
    server: fakeServer,
    onShutdown: async () => {
      stopCalls++;
      await flushPromise;
      flushResolved = true;
    },
    processRef: fakeProc,
    drainTimeoutMs: 200,
    logger: cloudLogger
  });
  fakeProc.emit('SIGTERM');
  fakeProc.emit('SIGTERM');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(stopCalls, 1);
  assert.equal(closeCalls, 1);
  assert.deepEqual(exits, [], 'must not exit before async onShutdown finishes');
  resolveFlush();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(flushResolved, true);
  assert.deepEqual(exits, [0]);
  h1.dispose();

  assert.equal(captured[0].severity, 'INFO');
  assert.equal(captured[0].event, 'process_shutdown');
  assert.equal('level' in captured[0], false);
  assert.equal(captured[1].severity, 'WARNING');
  assert.equal(captured[1].event, 'shutdown_duplicate_ignored');
  assert.equal('level' in captured[1], false);

  // SIGINT triggers clean shutdown and dispose() removes SIGINT listener
  const fakeProcInt = new EventEmitter();
  const exitsInt = [];
  fakeProcInt.exit = (code) => exitsInt.push(code);
  let sigintFlushed = false;
  const hInt = registerProcessHandlers({
    server: { close(cb) { setTimeout(cb, 10); } },
    onShutdown: async () => {
      await new Promise((r) => setTimeout(r, 15));
      sigintFlushed = true;
    },
    processRef: fakeProcInt,
    drainTimeoutMs: 200,
    logger: cloudLogger
  });
  assert.equal(fakeProcInt.listenerCount('SIGINT'), 1);
  fakeProcInt.emit('SIGINT');
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(sigintFlushed, true);
  assert.deepEqual(exitsInt, [0]);
  hInt.dispose();
  assert.equal(fakeProcInt.listenerCount('SIGINT'), 0, 'dispose() must remove SIGINT listener');

  // Drain timeout forces exit when server.close never completes (e.g. open WebSockets)
  const fakeProc2 = new EventEmitter();
  const exits2 = [];
  fakeProc2.exit = (code) => exits2.push(code);
  const hangingServer = { close() { /* never calls callback */ } };
  const h2 = registerProcessHandlers({
    server: hangingServer,
    onShutdown: () => {},
    processRef: fakeProc2,
    drainTimeoutMs: 30,
    logger: cloudLogger
  });
  fakeProc2.emit('uncaughtException', new Error('fatal'));
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(exits2, [1]);
  h2.dispose();

  // Drain timeout also forces exit when onShutdown hangs past drainTimeoutMs
  const fakeProc3 = new EventEmitter();
  const exits3 = [];
  fakeProc3.exit = (code) => exits3.push(code);
  const h3 = registerProcessHandlers({
    server: { close(cb) { cb(); } },
    onShutdown: () => new Promise(() => {}),
    processRef: fakeProc3,
    drainTimeoutMs: 30,
    logger: cloudLogger
  });
  fakeProc3.emit('SIGTERM');
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(exits3, [0]);
  h3.dispose();

  const crashEntry = captured.find((e) => e.event === 'process_shutdown' && e.signal === 'uncaughtException');
  const timeoutEntry = captured.find((e) => e.event === 'shutdown_drain_timeout');
  assert.equal(crashEntry?.severity, 'ERROR');
  assert.equal('level' in crashEntry, false);
  assert.equal(timeoutEntry?.severity, 'ERROR');
  assert.equal('level' in timeoutEntry, false);
});

await test('server.js wires /readyz with netGuardService, redirect exemption, error middleware with logger, and async shutdown flush', () => {
  const src = readFileSync(path.resolve('server.js'), 'utf8');
  assert.ok(src.includes("app.get('/readyz', createReadinessHandler({ netGuardService }))"), 'server.js must pass netGuardService to createReadinessHandler');
  assert.ok(src.includes("p === '/healthz' || p === '/readyz'"), 'redirect middleware must exempt /readyz');
  assert.ok(src.includes('createErrorMiddleware({ logger })'), 'server.js must pass logger to createErrorMiddleware');
  assert.ok(src.includes('return loadStreamTelemetryService()'), 'streamTelemetryService.stop() must return the flush promise');
  assert.ok(src.includes('registerProcessHandlers') && src.includes('netGuardService.stop()') && src.includes('return streamTelemetryService.stop()') && src.includes('logger'), 'server.js must return streamTelemetryService.stop() from onShutdown and pass logger to registerProcessHandlers');
});

// ── 2. server/voiceLabService.js ─────────────────────────────────────────────

await test('handleVoiceStatusRequest returns 200 when both whisper & piper are reachable and 503 otherwise', async () => {
  const localReq = { socket: { remoteAddress: '127.0.0.1' } };
  const okHandler = createVoiceStatusHandler({
    fetchImpl: async () => ({ status: 200 })
  });
  const resOk = mockRes();
  await okHandler(localReq, resOk);
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.ok, true);
  assert.equal(resOk.body.whisper.reachable, true);
  assert.equal(resOk.body.piper.reachable, true);

  const partialHandler = createVoiceStatusHandler({
    fetchImpl: async (url) => {
      if (url.includes('5000')) throw new Error('ECONNREFUSED');
      return { status: 200 };
    }
  });
  const resPartial = mockRes();
  await partialHandler(localReq, resPartial);
  assert.equal(resPartial.statusCode, 503);
  assert.equal(resPartial.body.ok, false);
  assert.equal(resPartial.body.whisper.reachable, true);
  assert.equal(resPartial.body.piper.reachable, false);

  const downHandler = createVoiceStatusHandler({
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
  });
  const resDown = mockRes();
  await downHandler(localReq, resDown);
  assert.equal(resDown.statusCode, 503);
  assert.equal(resDown.body.ok, false);
});

// ── 3. cloudflare-worker/worker.js ───────────────────────────────────────────

const ALLOWED_ORIGIN = 'https://little-heroes-quest-8842.web.app';

await test('worker.js GET /health and GET / verify AI, RATE_LIMITER, and DAILY_IMAGE_COUNTER bindings without DO writes', async () => {
  let doWrites = 0;
  const goodEnv = {
    AI: { run: async () => new Uint8Array(0) },
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    DAILY_IMAGE_COUNTER: {
      idFromName: () => 'id',
      get: () => ({ fetch: async () => { doWrites++; return new Response('{}'); } })
    }
  };
  for (const p of ['/health', '/']) {
    const rOk = await worker.fetch(new Request(`https://w.test${p}`, { headers: { Origin: ALLOWED_ORIGIN } }), goodEnv);
    assert.equal(rOk.status, 200);
    const bOk = await rOk.json();
    assert.equal(bOk.status, 'ok');
    assert.deepEqual(bOk.checks, { AI: true, RATE_LIMITER: true, DAILY_IMAGE_COUNTER: true });
    assert.equal(doWrites, 0, 'GET /health must never write to DAILY_IMAGE_COUNTER');

    for (const missingKey of ['AI', 'RATE_LIMITER', 'DAILY_IMAGE_COUNTER']) {
      const partialEnv = { ...goodEnv };
      delete partialEnv[missingKey];
      const rBad = await worker.fetch(new Request(`https://w.test${p}`, { headers: { Origin: ALLOWED_ORIGIN } }), partialEnv);
      assert.equal(rBad.status, 503, `${p} must return 503 when ${missingKey} is missing`);
      const bBad = await rBad.json();
      assert.equal(bBad.status, 'degraded');
      assert.equal(bBad.checks[missingKey], false);
      assert.ok(Array.isArray(bBad.features));
    }
  }
});

await test('worker.js catches RATE_LIMITER and /cutout errors with structured logEvent and 500 + CORS headers', async () => {
  const origError = console.error;
  const logged = [];
  console.error = (line) => logged.push(line);
  try {
    const brokenLimiterEnv = {
      AI: { run: async () => new Uint8Array(0) },
      RATE_LIMITER: { limit: async () => { throw new Error('rate limiter KV down'); } }
    };
    const r1 = await worker.fetch(new Request('https://w.test/generate', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'a happy dino' })
    }), brokenLimiterEnv);
    assert.equal(r1.status, 500);
    assert.equal(r1.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
    assert.ok((await r1.json()).error);

    // Force an unhandled error inside /cutout by providing a throwing body stream
    const throwingBody = new ReadableStream({
      pull() { throw new Error('cutout stream explosion'); }
    });
    const r2 = await worker.fetch(new Request('https://w.test/cutout', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: throwingBody,
      duplex: 'half'
    }), { AI: { run: async () => new Uint8Array(0) } });
    assert.equal(r2.status, 500);
    assert.equal(r2.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
    assert.ok((await r2.json()).error);
  } finally {
    console.error = origError;
  }

  assert.equal(logged.length, 2);
  assert.equal(JSON.parse(logged[0]).event, 'request_failed');
  assert.equal(JSON.parse(logged[1]).event, 'request_failed');
});

// ── 4. functions/src/voiceApi.ts ─────────────────────────────────────────────

await test('functions/src/voiceApi.ts exposes /health, /api/gemini/health, and 4-arg error middleware', async () => {
  const compiledPath = path.resolve('functions/lib/voiceApi.js');
  if (!existsSync(compiledPath)) {
    const src = readFileSync(path.resolve('functions/src/voiceApi.ts'), 'utf8');
    assert.ok(src.includes('"/health"') && src.includes('"/api/gemini/health"'), 'voiceApi.ts must define /health and /api/gemini/health');
    assert.ok(src.includes('err: unknown, req: Request, res: Response, next: NextFunction'), 'voiceApi.ts must register 4-arg Express error middleware');
    console.log('     (functions/lib/voiceApi.js not built yet; verified TypeScript source)');
    return;
  }

  const req = createRequire(import.meta.url);
  const {
    voiceApiApp,
    setVoiceHealthFetchForTests,
    resetVoiceHealthCacheForTests
  } = req(compiledPath);
  const srv = await listenApp(voiceApiApp);
  const prevKey = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    resetVoiceHealthCacheForTests();
    for (const p of ['/health', '/api/gemini/health']) {
      const r503 = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r503.status, 503);
      const b503 = await r503.json();
      assert.equal(b503.status, 'degraded');
      assert.equal(b503.checks.gemini, false);
    }

    let geminiProbes = 0;
    setVoiceHealthFetchForTests(async (url, init) => {
      geminiProbes++;
      const parsedUrl = new URL(String(url));
      assert.equal(parsedUrl.protocol, 'https:');
      assert.equal(parsedUrl.hostname, 'generativelanguage.googleapis.com');
      assert.equal(parsedUrl.pathname, '/v1beta/models');
      assert.equal(init?.headers?.['x-goog-api-key'], 'test-gemini-key');
      return { ok: true, status: 200 };
    });
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    for (const p of ['/health', '/api/gemini/health']) {
      const r200 = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r200.status, 200);
      const b200 = await r200.json();
      assert.equal(b200.status, 'ok');
      assert.equal(b200.checks.gemini, true);
    }
    assert.equal(geminiProbes, 1, 'voiceApi /health must cache Gemini reachability for 10 seconds');

    // Failing Gemini upstream -> 503
    setVoiceHealthFetchForTests(async () => ({ ok: false, status: 503 }));
    const rFail = await fetch(`${srv.baseUrl}/health`);
    assert.equal(rFail.status, 503);
    const bFail = await rFail.json();
    assert.equal(bFail.status, 'degraded');
    assert.equal(bFail.checks.gemini, false);

    // Timed out Gemini upstream -> 503
    setVoiceHealthFetchForTests(
      (_url, init) => new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
      { timeoutMs: 30 }
    );
    const rTimeout = await fetch(`${srv.baseUrl}/health`);
    assert.equal(rTimeout.status, 503);
    const bTimeout = await rTimeout.json();
    assert.equal(bTimeout.status, 'degraded');
    assert.equal(bTimeout.checks.gemini, false);

    const rBad = await fetch(`${srv.baseUrl}/api/gemini/bedtime-story`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json'
    });
    assert.equal(rBad.status, 400);
    const bBad = await rBad.json();
    assert.equal(bBad.error, 'Invalid request payload');
  } finally {
    setVoiceHealthFetchForTests(null);
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await srv.close();
  }
});

if (failures) {
  console.error(`\n❌ ${failures} backend health/error test(s) failed`);
  process.exit(1);
}
console.log('\n✅ Backend health probes & global error boundary tests passed');
