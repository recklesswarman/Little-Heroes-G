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
  assert.equal(res.headers['cache-control'], 'no-store');
});

await test('/readyz returns 200 when configured Rex and Pi relays respond OK', async () => {
  const seen = [];
  const res = await checkServerReadiness({
    env: {
      GEMINI_API_KEY: 'test-key',
      AGY_REX_SERVICE_URL: 'https://rex.example.run.app',
      PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice',
      PI_RELAY_TOKEN: 'a'.repeat(32)
    },
    fetchImpl: async (url, init) => {
      seen.push({ url, auth: init?.headers?.Authorization });
      return { ok: true, status: 200 };
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'ok');
  assert.ok(seen.some((s) => s.url === 'https://rex.example.run.app/api/rex/health'));
  assert.ok(seen.some((s) => s.url === 'https://pi.example.ts.net/pi-voice/status' && s.auth === `Bearer ${'a'.repeat(32)}`));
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

await test('AGY service never sends model or Firestore error text to the client and keeps the voice fallback', () => {
  const py = readFileSync(path.resolve('little-heroes-agy-service/main.py'), 'utf8');
  assert.ok(!/detail=f?"[^"]*\{(str\(exc\)|result\.parent_note)/.test(py), 'HTTP error details must be generic');
  assert.ok(!/"detail": f"AI agent service unavailable: \{/.test(py), 'agent-unavailable detail must be generic');
  assert.ok(!/checks\["firestore"\] = \{"ok": False, "error": str\(exc\)/.test(py), 'readiness must not echo Firestore errors');
  assert.ok(!/traceback\.print_exc\(\)/.test(py), 'no plain-text tracebacks on stderr');
  assert.ok(/(?:Rex|\{pet\['shortName'\]\}) heard your super voice/.test(py), 'the audio route keeps its friendly fallback reply');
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
        init.signal.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });
    }
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'degraded');
  assert.equal(res.checks.rexRelay.ok, false);
  assert.equal(res.checks.piRelay.ok, false);
  assert.equal(res.checks.piRelay.error, 'timeout');
});

await test('Express 4-arg error middleware returns 400 on malformed JSON and 500 on unhandled error', async () => {
  const logs = [];
  const app = express();
  app.use(express.json());
  app.post('/echo', (req, res) => res.json(req.body));
  app.get('/boom', () => { throw new Error('secret database password'); });
  app.use(createErrorMiddleware({ logger: { error: (m) => logs.push(m) } }));

  const srv = await listenApp(app);
  try {
    const badJson = await fetch(`${srv.baseUrl}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(badJson.status, 400);
    const badBody = await badJson.json();
    assert.equal(badBody.error, 'Invalid request payload');

    const boom = await fetch(`${srv.baseUrl}/boom`);
    assert.equal(boom.status, 500);
    const boomBody = await boom.json();
    assert.equal(boomBody.error, 'Internal server error');
    assert.ok(!JSON.stringify(boomBody).includes('secret database password'));
    assert.equal(logs.length, 2);
    assert.equal(JSON.parse(logs[1]).event, 'express_error');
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

await test('process handlers deduplicate SIGTERM, call onShutdown, and enforce drain timeout', async () => {
  const fakeProc = new EventEmitter();
  const exits = [];
  fakeProc.exit = (code) => exits.push(code);

  let stopCalls = 0;
  let closeCalls = 0;
  const fakeServer = {
    close(cb) {
      closeCalls++;
      cb();
    }
  };
  const h1 = registerProcessHandlers({
    server: fakeServer,
    onShutdown: () => { stopCalls++; },
    processRef: fakeProc,
    drainTimeoutMs: 50,
    logger: { error: () => {}, warn: () => {} }
  });
  fakeProc.emit('SIGTERM');
  fakeProc.emit('SIGTERM');
  assert.equal(stopCalls, 1);
  assert.equal(closeCalls, 1);
  assert.deepEqual(exits, [0]);
  h1.dispose();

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
    logger: { error: () => {}, warn: () => {} }
  });
  fakeProc2.emit('uncaughtException', new Error('fatal'));
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(exits2, [1]);
  h2.dispose();
});

await test('server.js wires /readyz, redirect exemption, error middleware, and netGuardService.stop()', () => {
  const src = readFileSync(path.resolve('server.js'), 'utf8');
  assert.ok(src.includes("app.get('/readyz'"), 'server.js must mount GET /readyz');
  assert.ok(src.includes("p === '/healthz' || p === '/readyz'"), 'redirect middleware must exempt /readyz');
  assert.ok(src.includes('createErrorMiddleware'), 'server.js must mount 4-arg error middleware');
  assert.ok(src.includes('registerProcessHandlers') && src.includes('netGuardService.stop()'), 'server.js must register process handlers calling netGuardService.stop()');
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

await test('worker.js GET /health and GET / return 200 when env.AI.run exists and 503 degraded when missing', async () => {
  const goodEnv = { AI: { run: async () => new Uint8Array(0) } };
  for (const p of ['/health', '/']) {
    const rOk = await worker.fetch(new Request(`https://w.test${p}`, { headers: { Origin: ALLOWED_ORIGIN } }), goodEnv);
    assert.equal(rOk.status, 200);
    const bOk = await rOk.json();
    assert.equal(bOk.status, 'ok');

    const rBad = await worker.fetch(new Request(`https://w.test${p}`, { headers: { Origin: ALLOWED_ORIGIN } }), {});
    assert.equal(rBad.status, 503);
    const bBad = await rBad.json();
    assert.equal(bBad.status, 'degraded');
    assert.ok(Array.isArray(bBad.features));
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
  const { voiceApiApp } = req(compiledPath);
  const srv = await listenApp(voiceApiApp);
  const prevKey = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    for (const p of ['/health', '/api/gemini/health']) {
      const r503 = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r503.status, 503);
      const b503 = await r503.json();
      assert.equal(b503.status, 'degraded');
      assert.equal(b503.checks.gemini, false);
    }

    process.env.GEMINI_API_KEY = 'test-gemini-key';
    for (const p of ['/health', '/api/gemini/health']) {
      const r200 = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r200.status, 200);
      const b200 = await r200.json();
      assert.equal(b200.status, 'ok');
      assert.equal(b200.checks.gemini, true);
    }

    const rBad = await fetch(`${srv.baseUrl}/api/gemini/bedtime-story`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json'
    });
    assert.equal(rBad.status, 400);
    const bBad = await rBad.json();
    assert.equal(bBad.error, 'Invalid request payload');
  } finally {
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
