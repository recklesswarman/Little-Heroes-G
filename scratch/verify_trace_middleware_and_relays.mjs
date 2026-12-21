// W3C Trace Context middleware, tracedFetch wrapper across all five server relays,
// CORS allow/expose headers, Cloudflare Worker trace correlation, and frontend tracedHeaders helper.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import {
  parseTraceContext,
  getTraceContext,
  isValidTraceparent,
  isValidRequestId,
  W3C_TRACEPARENT_RE,
  MAX_ERROR_BODY_CHARS
} from '../server/traceContext.js';
import { traceMiddleware } from '../server/logger.js';
import { createApiCors } from '../server/corsPolicy.js';
import { createRexRelay } from '../server/rexAgyRelay.js';
import { createStoryIllustrationHandler } from '../server/imageGenService.js';
import { createPiRelayHandlers } from '../server/piRelayService.js';
import { createCalendarService } from '../server/calendarService.js';
import { createNetGuardService } from '../server/netGuardService.js';
import { tracedFetch } from '../server/tracedFetch.js';
import worker from '../cloudflare-worker/worker.js';
import { tracedHeaders, createTraceparent, createRequestId } from '../src/services/serverApi.js';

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

const VALID_TP = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const VALID_TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const VALID_REQ_ID = 'req-little-heroes-42';
const PI_TOKEN = 'super-secret-pi-relay-token-0123456789abcdef';
const PI_ENV = {
  PI_RELAY_URL: 'https://meshlink.example.ts.net/pi-voice',
  PI_RELAY_TOKEN: PI_TOKEN,
  GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842'
};

function mockRes() {
  const ee = new EventEmitter();
  return Object.assign(ee, {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; this.emit('finish'); return this; },
    send(b) { this.body = b; this.emit('finish'); return this; },
    end() { this.emit('finish'); return this; }
  });
}

function mockStreamReq(method, path, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  return Object.assign(req, {
    method,
    path,
    originalUrl: path,
    headers: { 'content-type': 'application/json', ...headers },
    socket: { remoteAddress: '127.0.0.1' }
  });
}

async function runWithMiddleware(mw, req, res, handler) {
  let errOut = null;
  await new Promise((resolve) => {
    mw(req, res, async () => {
      try {
        await handler();
      } catch (e) {
        errOut = e;
      } finally {
        resolve();
      }
    });
  });
  if (errOut) throw errOut;
}

function abortError() {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

console.log('🧪 W3C Trace Middleware & Traced Relays');

await test('traceContext parses valid traceparent/X-Request-Id, X-Cloud-Trace-Context, and rejects header injection', () => {
  const valid = parseTraceContext(
    { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID, tracestate: 'vendor=1' },
    { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' }
  );
  assert.equal(valid.traceparent, VALID_TP);
  assert.equal(valid.traceId, VALID_TRACE_ID);
  assert.equal(valid.requestId, VALID_REQ_ID);
  assert.equal(valid.tracestate, 'vendor=1');
  assert.equal(valid.gcpTrace, `projects/little-heroes-quest-8842/traces/${VALID_TRACE_ID}`);

  const gcp = parseTraceContext(
    { 'x-cloud-trace-context': `${VALID_TRACE_ID}/1234567890123456789;o=1` },
    { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' }
  );
  assert.equal(gcp.traceId, VALID_TRACE_ID);
  assert.equal(gcp.cloudTraceContext, `${VALID_TRACE_ID}/1234567890123456789;o=1`);
  assert.ok(isValidTraceparent(gcp.traceparent));

  const injected = parseTraceContext({
    traceparent: `${VALID_TP}\r\nX-Evil: 1`,
    'x-cloud-trace-context': `${VALID_TRACE_ID}/1;o=1\r\nX-Evil: 1`,
    'x-request-id': 'bad id\r\nInjected: true',
    tracestate: 'ok\r\nevil: 1'
  });
  assert.notEqual(injected.traceparent, `${VALID_TP}\r\nX-Evil: 1`);
  assert.ok(isValidTraceparent(injected.traceparent));
  assert.ok(isValidRequestId(injected.requestId));
  assert.equal(injected.tracestate, '');
  assert.equal(injected.cloudTraceContext, null);

  const zeroTrace = parseTraceContext({
    traceparent: `00-${'0'.repeat(32)}-${'0'.repeat(16)}-01`
  });
  assert.ok(isValidTraceparent(zeroTrace.traceparent));
  assert.notEqual(zeroTrace.traceId, '0'.repeat(32));
});

await test('traceMiddleware stores AsyncLocalStorage context, echoes headers, and logs request duration', async () => {
  const logs = [];
  let t = 1000;
  const mw = traceMiddleware({
    env: { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' },
    logger: (payload) => logs.push(payload),
    now: () => t
  });

  // With valid headers
  const req1 = { method: 'GET', path: '/healthz', originalUrl: '/healthz', headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID } };
  const res1 = mockRes();
  let seenCtx = null;
  await runWithMiddleware(mw, req1, res1, () => {
    seenCtx = getTraceContext();
    t += 42;
    res1.status(200).send('OK');
  });
  assert.equal(seenCtx.traceparent, VALID_TP);
  assert.equal(seenCtx.requestId, VALID_REQ_ID);
  assert.equal(res1.headers['x-request-id'], VALID_REQ_ID);
  assert.equal(res1.headers.traceparent, VALID_TP);
  assert.equal(logs[0].event, 'http_request');
  assert.equal(logs[0].durationMs, 42);
  assert.equal(logs[0].traceId, VALID_TRACE_ID);
  assert.equal(logs[0].requestId, VALID_REQ_ID);
  assert.equal(logs[0]['logging.googleapis.com/trace'], `projects/little-heroes-quest-8842/traces/${VALID_TRACE_ID}`);

  // Without incoming trace headers
  const req2 = { method: 'POST', path: '/api/rex/chat', originalUrl: '/api/rex/chat', headers: {} };
  const res2 = mockRes();
  await runWithMiddleware(mw, req2, res2, () => {
    res2.status(200).json({ ok: true });
  });
  assert.ok(isValidTraceparent(res2.headers.traceparent));
  assert.ok(isValidRequestId(res2.headers['x-request-id']));
});

await test('server.js mounts traceMiddleware before CORS, /api/rex relay, and express.json', () => {
  const src = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const traceIdx = src.indexOf('app.use(traceMiddleware())');
  const corsIdx = src.indexOf("app.use('/api', createApiCors())");
  const rexIdx = src.indexOf("app.use('/api/rex'");
  const jsonIdx = src.indexOf('app.use(express.json');
  assert.ok(traceIdx > 0, 'traceMiddleware must be mounted in server.js');
  assert.ok(traceIdx < corsIdx, 'traceMiddleware must mount before CORS');
  assert.ok(corsIdx < rexIdx, 'CORS must mount before /api/rex');
  assert.ok(rexIdx < jsonIdx, '/api/rex must stay mounted before express.json for multipart audio');
});

await test('rexAgyRelay propagates traceparent/X-Request-Id and logs HTTP 500, 502, and timeout errors', async () => {
  const logs = [];
  const mw = traceMiddleware({ env: PI_ENV, logger: () => {} });

  // Valid propagation
  let seenHeaders = null;
  const okRelay = createRexRelay({
    env: PI_ENV,
    logger: (p) => logs.push(p),
    fetchImpl: async (_url, init) => {
      seenHeaders = init.headers;
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => '{"reply":"Rawr!"}' };
    }
  });
  const req1 = mockStreamReq('POST', '/chat', '{"message":"hi"}', { authorization: 'Bearer test-token', traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID });
  const res1 = mockRes();
  await runWithMiddleware(mw, req1, res1, () => okRelay(req1, res1, () => assert.fail('next called')));
  assert.equal(seenHeaders.traceparent, VALID_TP);
  assert.equal(seenHeaders['X-Request-Id'], VALID_REQ_ID);
  assert.equal(res1.statusCode, 200);

  // Generated headers when absent + HTTP 500 error body truncated to 512 chars
  const bigErr = 'E'.repeat(900);
  let genHeaders = null;
  const err500Relay = createRexRelay({
    env: PI_ENV,
    logger: (p) => logs.push(p),
    fetchImpl: async (_url, init) => {
      genHeaders = init.headers;
      return { ok: false, status: 500, headers: { get: () => 'text/plain' }, text: async () => bigErr };
    }
  });
  const req2 = mockStreamReq('POST', '/chat', '{"message":"hi"}', { authorization: 'Bearer test-token' });
  const res2 = mockRes();
  await runWithMiddleware(mw, req2, res2, () => err500Relay(req2, res2, () => assert.fail('next called')));
  assert.ok(isValidTraceparent(genHeaders.traceparent));
  assert.ok(isValidRequestId(genHeaders['X-Request-Id']));
  assert.equal(res2.statusCode, 500);
  assert.equal(res2.body, bigErr, 'rexAgyRelay still forwards full upstream response text');
  const errLog = logs.find((l) => l.event === 'relay_error' && l.status === 500);
  assert.ok(errLog);
  assert.equal(errLog.target, 'agy-rex:/chat');
  assert.equal(errLog.errorBody.length, MAX_ERROR_BODY_CHARS);
  assert.equal(typeof errLog.durationMs, 'number');

  // Timeout -> 504 + logged
  const timeoutRelay = createRexRelay({
    env: PI_ENV,
    logger: (p) => logs.push(p),
    fetchImpl: async () => { throw abortError(); }
  });
  const req3 = mockStreamReq('POST', '/chat', '{"message":"hi"}', { authorization: 'Bearer test-token', traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID });
  const res3 = mockRes();
  await runWithMiddleware(mw, req3, res3, () => timeoutRelay(req3, res3, () => assert.fail('next called')));
  assert.equal(res3.statusCode, 504);
  const toLog = logs.find((l) => l.event === 'relay_error' && l.timedOut === true);
  assert.ok(toLog);
  assert.equal(toLog.traceId, VALID_TRACE_ID);
  assert.equal(toLog.requestId, VALID_REQ_ID);
});

await test('imageGenService propagates trace headers, logs Worker HTTP 502 details and timeouts, and preserves HTTP 200 fallback', async () => {
  const logs = [];
  const mw = traceMiddleware({ env: PI_ENV, logger: () => {} });
  let seenHeaders = null;

  const handler502 = createStoryIllustrationHandler({
    env: { ...PI_ENV, CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    logger: (p) => logs.push(p),
    fetchImpl: async (_url, init) => {
      seenHeaders = init.headers;
      return new Response(JSON.stringify({
        error: 'Failed to generate image',
        details: '@cf/black-forest-labs/flux-1-schnell: quota exceeded'
      }), { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
  });

  const req1 = {
    method: 'POST',
    path: '/api/story/illustration',
    headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID },
    imageAuth: { uid: 'trace-test-user-1' },
    socket: { remoteAddress: '10.0.0.1' },
    body: { sessionId: 'trace-img-502', chapterText: 'A starlight adventure', prompt: 'cozy dino in starlight' }
  };
  const res1 = mockRes();
  await runWithMiddleware(mw, req1, res1, () => handler502(req1, res1));
  assert.equal(seenHeaders.traceparent, VALID_TP);
  assert.equal(seenHeaders['X-Request-Id'], VALID_REQ_ID);
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.isFallback, true);
  const log502 = logs.find((l) => l.event === 'relay_error' && l.status === 502);
  assert.ok(log502);
  assert.equal(log502.traceId, VALID_TRACE_ID);
  assert.equal(log502.requestId, VALID_REQ_ID);
  assert.equal(log502.target, 'cloudflare-image-worker');
  assert.ok(log502.details.includes('quota exceeded'));
  assert.ok(log502.errorBody.includes('quota exceeded'));

  // Timeout -> HTTP 200 fallback + logged
  const handlerTimeout = createStoryIllustrationHandler({
    env: { ...PI_ENV, CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    logger: (p) => logs.push(p),
    fetchImpl: async () => { throw abortError(); }
  });
  const req2 = {
    method: 'POST',
    path: '/api/story/illustration',
    headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID },
    imageAuth: { uid: 'trace-test-user-2' },
    socket: { remoteAddress: '10.0.0.2' },
    body: { sessionId: 'trace-img-timeout', chapterText: 'Another chapter', prompt: 'sleepy moon' }
  };
  const res2 = mockRes();
  await runWithMiddleware(mw, req2, res2, () => handlerTimeout(req2, res2));
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.isFallback, true);
  assert.ok(logs.some((l) => l.event === 'relay_error' && l.timedOut === true && l.target === 'cloudflare-image-worker'));
});

await test('piRelayService propagates trace headers, logs non-OK bodies & timeouts, preserves fallbacks, and never logs token', async () => {
  const logs = [];
  const rawLines = [];
  const mw = traceMiddleware({ env: PI_ENV, logger: () => {} });
  let seenHeaders = null;

  const handlers502 = createPiRelayHandlers({
    env: PI_ENV,
    logger: (p, line) => { logs.push(p); rawLines.push(line); },
    fetchImpl: async (_url, init) => {
      seenHeaders = init.headers;
      return new Response('Piper daemon crashed: OOM', { status: 502 });
    }
  });

  // handleStoryAudio returns HTTP 200 { status: 'off' } on failure
  const req1 = { method: 'POST', path: '/api/local/story-audio', headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }, body: { text: 'Once upon a time' } };
  const res1 = mockRes();
  await runWithMiddleware(mw, req1, res1, () => handlers502.handleStoryAudio(req1, res1));
  assert.equal(seenHeaders.traceparent, VALID_TP);
  assert.equal(seenHeaders['X-Request-Id'], VALID_REQ_ID);
  assert.equal(res1.statusCode, 200);
  assert.deepEqual(res1.body, { status: 'off' });

  const errLog = logs.find((l) => l.event === 'relay_error' && l.target === 'pi-relay:/story-audio');
  assert.ok(errLog);
  assert.equal(errLog.status, 502);
  assert.equal(errLog.traceId, VALID_TRACE_ID);
  assert.equal(errLog.requestId, VALID_REQ_ID);
  assert.ok(errLog.errorBody.includes('Piper daemon crashed: OOM'));
  assert.ok(rawLines.every((line) => !line.includes(PI_TOKEN)), 'PI_RELAY_TOKEN must never be logged');

  // Timeout on TTS -> 502 web-speech fallback + logged
  const handlersTimeout = createPiRelayHandlers({
    env: PI_ENV,
    logger: (p, line) => { logs.push(p); rawLines.push(line); },
    fetchImpl: async () => { throw abortError(); }
  });
  const req2 = { method: 'POST', path: '/api/local/tts', headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }, body: { text: 'Roar!' } };
  const res2 = mockRes();
  await runWithMiddleware(mw, req2, res2, () => handlersTimeout.handleLocalTts(req2, res2));
  assert.equal(res2.statusCode, 502);
  assert.equal(res2.body.fallback, 'web-speech');
  assert.ok(logs.some((l) => l.event === 'relay_error' && l.timedOut === true && l.target === 'pi-relay:/tts'));
});

await test('calendarService and netGuardService relays propagate trace headers and log upstream 500/502/timeouts without leaking tokens', async () => {
  const logs = [];
  const rawLines = [];
  const mw = traceMiddleware({ env: PI_ENV, logger: () => {} });

  // Calendar relay 500
  let calHeaders = null;
  const calSvc = createCalendarService({
    env: PI_ENV,
    logger: (p, line) => { logs.push(p); rawLines.push(line); },
    authorizeMember: async (_req, code) => ({ ok: true, uid: 'trace-user', householdCode: code }),
    fetchImpl: async (_url, init) => {
      calHeaders = init.headers;
      return new Response('ICS upstream error 500', { status: 500 });
    }
  });
  const calReq = { method: 'POST', path: '/api/calendar/plan', headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }, body: { householdCode: 'HERO42', heroes: [] } };
  const calRes = mockRes();
  await runWithMiddleware(mw, calReq, calRes, () => calSvc.handlePlanRequest(calReq, calRes));
  assert.equal(calHeaders.traceparent, VALID_TP);
  assert.equal(calHeaders['X-Request-Id'], VALID_REQ_ID);
  assert.equal(calRes.statusCode, 502);
  assert.equal(calRes.body.configured, false);
  const calLog = logs.find((l) => l.target === 'pi-calendar-relay' && l.status === 500);
  assert.ok(calLog);
  assert.equal(calLog.traceId, VALID_TRACE_ID);
  assert.ok(calLog.errorBody.includes('ICS upstream error 500'));

  // NetGuard relay 502 + timeout
  let ngHeaders = null;
  const ngSvc = createNetGuardService({
    env: { ...PI_ENV, PIHOLE_URL: '' },
    logger: (p, line) => { logs.push(p); rawLines.push(line); },
    verifyParent: async () => ({ ok: true, uid: 'trace-user', token: 'trace-token' }),
    fetchImpl: async (_url, init) => {
      ngHeaders = init.headers;
      return new Response(JSON.stringify({ configured: false, error: 'Pi-hole API unreachable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  const ngReq = { method: 'POST', path: '/api/netguard', headers: { traceparent: VALID_TP, 'x-request-id': VALID_REQ_ID }, body: { householdCode: 'HERO42', action: 'status' } };
  const ngRes = mockRes();
  await runWithMiddleware(mw, ngReq, ngRes, () => ngSvc.handleRequest(ngReq, ngRes));
  assert.equal(ngHeaders.traceparent, VALID_TP);
  assert.equal(ngHeaders['X-Request-Id'], VALID_REQ_ID);
  assert.equal(ngRes.statusCode, 502);
  assert.equal(ngRes.body.error, 'Pi-hole API unreachable');
  const ngLog = logs.find((l) => l.target === 'pi-netguard-relay' && l.status === 502);
  assert.ok(ngLog);
  assert.equal(ngLog.traceId, VALID_TRACE_ID);
  assert.ok(ngLog.errorBody.includes('Pi-hole API unreachable'));

  const ngTimeoutSvc = createNetGuardService({
    env: { ...PI_ENV, PIHOLE_URL: '' },
    logger: (p, line) => { logs.push(p); rawLines.push(line); },
    verifyParent: async () => ({ ok: true, uid: 'trace-user', token: 'trace-token' }),
    fetchImpl: async () => { throw abortError(); }
  });
  const ngRes2 = mockRes();
  await runWithMiddleware(mw, ngReq, ngRes2, () => ngTimeoutSvc.handleRequest(ngReq, ngRes2));
  assert.equal(ngRes2.statusCode, 502);
  assert.ok(logs.some((l) => l.target === 'pi-netguard-relay' && l.timedOut === true));
  assert.ok(rawLines.every((line) => !line.includes(PI_TOKEN)), 'PI_RELAY_TOKEN must never be logged');
});

await test('CORS preflight OPTIONS allows traceparent, tracestate, and X-Request-Id and exposes X-Request-Id', async () => {
  const origin = 'https://little-heroes-quest-8842.web.app';
  const cors = createApiCors({ env: {} });
  const res = mockRes();
  let nexted = false;
  cors({
    method: 'OPTIONS',
    path: '/rex/chat',
    headers: { origin, 'access-control-request-headers': 'content-type, traceparent, x-request-id' }
  }, res, () => { nexted = true; });
  assert.equal(res.statusCode, 204);
  assert.equal(nexted, false);
  assert.ok(res.headers['access-control-allow-headers'].includes('traceparent'));
  assert.ok(res.headers['access-control-allow-headers'].includes('tracestate'));
  assert.ok(res.headers['access-control-allow-headers'].includes('X-Request-Id'));
  assert.ok(res.headers['access-control-expose-headers'].includes('X-Request-Id'));

  const workerPre = await worker.fetch(new Request('https://w.example/', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Headers': 'content-type, traceparent, x-request-id',
      traceparent: VALID_TP,
      'X-Request-Id': VALID_REQ_ID
    }
  }), {});
  assert.equal(workerPre.status, 204);
  assert.ok(workerPre.headers.get('Access-Control-Allow-Headers').includes('traceparent'));
  assert.ok(workerPre.headers.get('Access-Control-Allow-Headers').includes('tracestate'));
  assert.ok(workerPre.headers.get('Access-Control-Allow-Headers').includes('X-Request-Id'));
  assert.ok(workerPre.headers.get('Access-Control-Expose-Headers').includes('X-Request-Id'));
  assert.equal(workerPre.headers.get('X-Request-Id'), VALID_REQ_ID);
  assert.equal(workerPre.headers.get('traceparent'), VALID_TP);
});

await test('Cloudflare Worker echoes X-Request-Id and includes traceId/requestId in logEvent JSON', async () => {
  const captured = [];
  const origWarn = console.warn;
  const origLog = console.log;
  console.warn = (msg) => captured.push(msg);
  console.log = (msg) => captured.push(msg);
  try {
    const failEnv = { AI: { run: async () => { throw new Error('model retired'); } } };
    const res = await worker.fetch(new Request('https://w.example/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://little-heroes-quest-8842.web.app',
        traceparent: VALID_TP,
        'X-Request-Id': VALID_REQ_ID
      },
      body: JSON.stringify({ prompt: 'a cozy star' })
    }), failEnv);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('X-Request-Id'), VALID_REQ_ID);
    assert.equal(res.headers.get('traceparent'), VALID_TP);

    const parsedLogs = captured.map((line) => JSON.parse(line));
    const modelFailed = parsedLogs.find((l) => l.event === 'model_failed');
    assert.ok(modelFailed, 'expected model_failed log');
    assert.equal(modelFailed.traceId, VALID_TRACE_ID);
    assert.equal(modelFailed.requestId, VALID_REQ_ID);
  } finally {
    console.warn = origWarn;
    console.log = origLog;
  }
});

await test('frontend serverApi.tracedHeaders attaches valid W3C traceparent and X-Request-Id', () => {
  const h = tracedHeaders({ 'Content-Type': 'application/json' });
  assert.equal(h['Content-Type'], 'application/json');
  assert.match(h.traceparent, W3C_TRACEPARENT_RE);
  assert.ok(isValidTraceparent(h.traceparent));
  assert.ok(isValidRequestId(h['X-Request-Id']));
  assert.ok(isValidTraceparent(createTraceparent()));
  assert.ok(isValidRequestId(createRequestId()));

  const preserved = tracedHeaders({ traceparent: VALID_TP, 'X-Request-Id': VALID_REQ_ID });
  assert.equal(preserved.traceparent, VALID_TP);
  assert.equal(preserved['X-Request-Id'], VALID_REQ_ID);
});

await test('tracedFetch timeout also covers a response body that stalls after the headers', async () => {
  const alive = setInterval(() => {}, 50);
  try {
    const res = await tracedFetch('https://relay.example/slow', {}, {
      timeoutMs: 60,
      logger: { log() {}, info() {}, warn() {}, error() {} },
      fetchImpl: async (_url, init) => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial'));
          init.signal.addEventListener('abort', () => controller.error(init.signal.reason), { once: true });
        }
      }), { status: 200 })
    });
    const outcome = await Promise.race([
      res.text().then(() => 'finished', (err) => err.name),
      new Promise((resolve) => setTimeout(() => resolve('still hanging'), 1000))
    ]);
    assert.equal(outcome, 'TimeoutError');
  } finally {
    clearInterval(alive);
  }
});

if (failures) {
  console.error(`\n❌ ${failures} trace middleware/relay test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All W3C trace middleware and relay tests passed');
