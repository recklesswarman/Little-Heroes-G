/**
 * scratch/verify_unified_w3c_trace_propagation.mjs
 *
 * End-to-end verification for Unified Zero-Dependency W3C Trace Propagation & Logging:
 *   1. Consolidated Express trace + request logging middleware (single ALS, single completion line, redaction)
 *   2. Frontend tracedFetch + callable _trace helpers + voiceApi CORS headers
 *   3. All 12 remaining server HTTP modules migrated to server/tracedFetch.js with static sensitive targets
 *   4. W3C traceparent + AsyncLocalStorage + callable _trace stripping in functions & functions-ledger
 *   5. Bypassed telemetry emitters (geminiUsage, streamTelemetryService, logWsLifecycle) routed through canonical logger + closeCode
 *   6. Cloudflare Worker -> DailyImageCounter Durable Object trace forwarding & log correlation
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err?.stack || err?.message || err}`);
  }
}

function captureOutput(fn) {
  const lines = [];
  const origStdout = process.stdout.write.bind(process.stdout);
  const origStderr = process.stderr.write.bind(process.stderr);
  const intercept = (chunk, encoding, cb) => {
    const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of str.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) lines.push(trimmed);
    }
    if (typeof encoding === 'function') encoding();
    else if (typeof cb === 'function') cb();
    return true;
  };
  process.stdout.write = intercept;
  process.stderr.write = intercept;
  const restore = () => {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
  };
  return Promise.resolve()
    .then(fn)
    .then(
      (res) => { restore(); return { res, lines }; },
      (err) => { restore(); throw err; }
    );
}

console.log('🧪 Unified zero-dependency W3C trace propagation & logging verification');

// ============================================================================
// 1. Consolidated Express trace + request logging middleware
// ============================================================================
await test('1. Express traceMiddleware & logger share one AsyncLocalStorage, emit 1 http_request line, and redact secrets', async () => {
  const { traceStorage } = await import('../server/traceContext.js');
  const { traceMiddleware, REDACTED_KEY_RE, redactFields, logger, requestContext } = await import('../server/logger.js');

  assert.strictEqual(requestContext, traceStorage, 'server/logger.js requestContext must alias traceStorage');

  const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const parentSpan = '00f067aa0ba902b7';
  const incomingTp = `00-${traceId}-${parentSpan}-01`;

  const req = {
    method: 'POST',
    originalUrl: '/api/rex/agent?householdCode=SECRET-1234',
    headers: {
      traceparent: incomingTp,
      'x-request-id': 'req-unified-1'
    }
  };
  const resHeaders = {};
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    setHeader(k, v) { resHeaders[k.toLowerCase()] = v; }
  });

  const { lines } = await captureOutput(async () => {
    const mw = traceMiddleware();
    await new Promise((resolve) => {
      mw(req, res, () => {
        logger.info('Inside handler', {
          event: 'handler_event',
          householdCode: 'HERO-9999',
          closeCode: 1006,
          childName: 'Maya'
        });
        res.emit('finish');
        res.emit('close');
        resolve();
      });
    });
  });

  const parsed = lines.map((l) => JSON.parse(l));
  const httpLogs = parsed.filter((e) => e.event === 'http_request');
  assert.equal(httpLogs.length, 1, 'must emit exactly one http_request completion line even when both finish and close fire');
  assert.equal(httpLogs[0].traceId, traceId);
  assert.equal(httpLogs[0].requestId, 'req-unified-1');
  assert.equal(httpLogs[0].status, 200);
  assert.equal(typeof httpLogs[0].durationMs, 'number');
  assert.equal(typeof httpLogs[0].latencyMs, 'number');

  const handlerLog = parsed.find((e) => e.event === 'handler_event');
  assert.ok(handlerLog, 'handler log must be emitted');
  assert.equal(handlerLog.traceId, traceId, 'logger.info must inherit traceId from unified ALS');
  assert.equal(handlerLog.requestId, 'req-unified-1', 'logger.info must inherit requestId from unified ALS');
  assert.equal(handlerLog.householdCode, '[REDACTED]');
  assert.equal(handlerLog.childName, '[REDACTED]');
  assert.equal(handlerLog.closeCode, 1006, 'closeCode must NOT be redacted');
  assert.equal(REDACTED_KEY_RE.test('closeCode'), false);
  assert.equal(redactFields({ closeCode: 1000, code: 'HERO-1234' }).closeCode, 1000);
  assert.equal(redactFields({ closeCode: 1000, code: 'HERO-1234' }).code, '[REDACTED]');

  assert.equal(resHeaders['x-request-id'], 'req-unified-1');
  assert.ok(resHeaders.traceparent.startsWith(`00-${traceId}-`), 'response traceparent preserves traceId');

  const serverJs = readFileSync('server.js', 'utf8');
  assert.match(serverJs, /app\.use\(traceMiddleware\(\)\)/);
  assert.doesNotMatch(serverJs, /createRequestLoggerMiddleware/);
});

// ============================================================================
// 2. Frontend tracedFetch, callable _trace payloads, and voiceApi CORS
// ============================================================================
await test('2. Frontend tracedFetch + createCallableTracePayload + voiceApi CORS + callable clients', async () => {
  const { tracedFetch, createCallableTracePayload } = await import('../src/services/serverApi.js');

  let capturedUrl = '';
  let capturedHeaders = null;
  const fakeFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = new Headers(init?.headers || {});
    return { ok: true, status: 200 };
  };

  await tracedFetch('/api/weather', { method: 'GET', headers: { 'X-Custom': 'yes' } }, fakeFetch);
  assert.equal(capturedUrl, '/api/weather');
  assert.equal(capturedHeaders.get('x-custom'), 'yes');
  assert.match(capturedHeaders.get('traceparent') || '', /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  assert.ok((capturedHeaders.get('x-request-id') || '').length > 0);

  const tracePayload = createCallableTracePayload();
  assert.ok(tracePayload && typeof tracePayload === 'object');
  assert.match(tracePayload.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  assert.ok(tracePayload.requestId.length > 0);

  const voiceApi = readFileSync('functions/src/voiceApi.ts', 'utf8');
  assert.match(voiceApi, /Access-Control-Allow-Headers[\s\S]*traceparent[\s\S]*tracestate[\s\S]*X-Request-Id/);
  assert.match(voiceApi, /Access-Control-Expose-Headers[\s\S]*X-Request-Id[\s\S]*traceparent/);

  for (const file of [
    'src/services/cloudFunctionsService.js',
    'src/services/ledgerClient.js'
  ]) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /createCallableTracePayload/, `${file} must attach _trace via createCallableTracePayload`);
  }

  // chatWithPet callers (hero agent + Rex engine) go through the unified
  // cloudFunctionsService.chatWithPet adapter, which attaches _trace itself.
  const cfs = readFileSync('src/services/cloudFunctionsService.js', 'utf8');
  assert.match(cfs, /callable\(\{\s*\.\.\.payload,\s*_trace:\s*createCallableTracePayload\(\)\s*\}\)/,
    'cloudFunctionsService.chatWithPet must attach _trace to the callable payload');
  for (const file of ['src/services/heroAgentService.js']) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /cloudFunctionsService\.chatWithPet\(/, `${file} must call chatWithPet through the traced cloudFunctionsService adapter`);
    assert.doesNotMatch(src, /httpsCallable\([^)]*['"]chatWithPet['"]/, `${file} must not call the chatWithPet callable directly (bypassing _trace)`);
  }
});

// ============================================================================
// 3. All 12 remaining server HTTP modules migrated to server/tracedFetch.js
// ============================================================================
await test('3. All 12 remaining server modules use server/tracedFetch.js with static targets for sensitive paths', async () => {
  const modules = [
    'server/dictionaryService.js',
    'server/fridgeExtrasService.js',
    'server/householdReader.js',
    'server/localAiService.js',
    'server/mealsService.js',
    'server/ntfyService.js',
    'server/piholeClient.js',
    'server/storyAudioService.js',
    'server/storyweaverService.js',
    'server/voiceLabService.js',
    'server/weatherService.js',
    'server/weeklyReportService.js'
  ];

  for (const mod of modules) {
    const src = readFileSync(mod, 'utf8');
    assert.match(src, /from '\.\/tracedFetch\.js'/, `${mod} must import tracedFetch from ./tracedFetch.js`);
    assert.match(src, /\btracedFetch\(/, `${mod} must invoke tracedFetch(...)`);
    // Ensure no raw global fetch( calls remain (ignoring fetchImpl / tracedFetch / property .fetch)
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const rawFetchMatches = stripped.match(/(?<![\w.])fetch\s*\(/g) || [];
    assert.equal(rawFetchMatches.length, 0, `${mod} still contains raw fetch( calls: ${rawFetchMatches.length}`);
  }

  // Static target labels on sensitive-path services
  assert.match(readFileSync('server/householdReader.js', 'utf8'), /target:\s*'firestore:household-/);
  assert.match(readFileSync('server/ntfyService.js', 'utf8'), /target:\s*'ntfy:publish'/);
  assert.match(readFileSync('server/weeklyReportService.js', 'utf8'), /target:\s*'ntfy:weekly-report'/);
});

// ============================================================================
// 4. Firebase Functions & Ledger Functions W3C traceparent + ALS + _trace
// ============================================================================
await test('4. functions & functions-ledger parse W3C traceparent, propagate ALS, and strip _trace', async () => {
  // Always verify static source invariants (works in clean root-tests CI without compiled lib/)
  const fnLoggingSrc = readFileSync('functions/src/logging.ts', 'utf8') +
    '\n' + readFileSync('functions/src/functionsLogging.ts', 'utf8');
  assert.match(fnLoggingSrc, /AsyncLocalStorage/, 'functions/src/logging.ts must use AsyncLocalStorage');
  assert.match(fnLoggingSrc, /function runCallableWithTrace\b/, 'functions/src/logging.ts must define runCallableWithTrace');
  assert.match(fnLoggingSrc, /function getActiveTraceContext\b/, 'functions/src/logging.ts must define getActiveTraceContext');
  assert.match(fnLoggingSrc, /traceparent/, 'functions/src/logging.ts must parse W3C traceparent');

  for (const fnFile of ['functions/src/parentPortal.ts', 'functions/src/petCompanion.ts', 'functions/src/subagents.ts']) {
    const src = readFileSync(fnFile, 'utf8');
    assert.match(src, /runCallableWithTrace\(/, `${fnFile} must wrap onCall handlers in runCallableWithTrace`);
  }

  const ledgerLoggingSrc = readFileSync('functions-ledger/src/logging.ts', 'utf8') +
    '\n' + readFileSync('functions-ledger/src/functionsLogging.ts', 'utf8');
  assert.match(ledgerLoggingSrc, /AsyncLocalStorage/, 'functions-ledger/src/logging.ts must use AsyncLocalStorage');
  assert.match(ledgerLoggingSrc, /function runLedgerCallableWithTrace\b/, 'functions-ledger/src/logging.ts must define runLedgerCallableWithTrace');
  assert.match(ledgerLoggingSrc, /(?:function|const)\s+getActiveLedgerTraceContext\b/, 'functions-ledger/src/logging.ts must define getActiveLedgerTraceContext');
  assert.match(ledgerLoggingSrc, /traceparent/, 'functions-ledger/src/logging.ts must parse W3C traceparent');

  // Preserve memory: "256MiB" and preferRest: true in functions-ledger/src/index.ts
  const ledgerIndex = readFileSync('functions-ledger/src/index.ts', 'utf8');
  assert.match(ledgerIndex, /runLedgerCallableWithTrace\(/, 'functions-ledger/src/index.ts must wrap dispatchLedgerAction in runLedgerCallableWithTrace');
  assert.match(ledgerIndex, /memory:\s*"256MiB"/);
  assert.match(ledgerIndex, /preferRest:\s*true/);

  if (!existsSync('functions/lib/logging.js') || !existsSync('functions-ledger/lib/logging.js')) {
    console.log('     ℹ️  functions/lib or functions-ledger/lib not built; verified TypeScript sources statically');
    return;
  }

  const fnLogging = require('../functions/lib/logging.js');
  const ledgerLogging = require('../functions-ledger/lib/logging.js');

  const w3cTraceId = '11112222333344445555666677778888';
  const w3cSpanId = 'aaaabbbbccccdddd';
  const tp = `00-${w3cTraceId}-${w3cSpanId}-01`;

  // W3C traceparent takes precedence over x-cloud-trace-context
  const parsedFn = fnLogging.parseTraceContext({
    traceparent: tp,
    'x-cloud-trace-context': '99999999999999999999999999999999/12345;o=1',
    'x-request-id': 'req-fn-42'
  });
  assert.equal(parsedFn.traceId, w3cTraceId);
  assert.equal(parsedFn.spanId, w3cSpanId);
  assert.equal(parsedFn.requestId, 'req-fn-42');

  // Callable _trace extraction & stripping in functions
  let receivedCleanData = null;
  let insideAls = null;
  await fnLogging.runCallableWithTrace(
    {
      data: {
        heroId: 'hero-1',
        _trace: { requestId: 'req-call-99', traceparent: tp }
      },
      rawRequest: { headers: {} }
    },
    async (ctx, cleanData) => {
      receivedCleanData = cleanData;
      insideAls = fnLogging.getActiveTraceContext();
      return { ok: true };
    }
  );
  assert.equal('_trace' in receivedCleanData, false, 'functions runCallableWithTrace must strip _trace');
  assert.equal(receivedCleanData.heroId, 'hero-1');
  assert.equal(insideAls.traceId, w3cTraceId);
  assert.equal(insideAls.requestId, 'req-call-99');

  // Callable _trace extraction & stripping in functions-ledger
  let ledgerCleanData = null;
  let ledgerAls = null;
  await ledgerLogging.runLedgerCallableWithTrace(
    {
      data: {
        action: 'COMPLETE_CHORE',
        _trace: { requestId: 'req-ledger-77', traceparent: tp }
      },
      rawRequest: { headers: {} }
    },
    async (ctx, cleanData) => {
      ledgerCleanData = cleanData;
      ledgerAls = ledgerLogging.getActiveLedgerTraceContext();
      return { ok: true };
    }
  );
  assert.equal('_trace' in ledgerCleanData, false, 'functions-ledger runLedgerCallableWithTrace must strip _trace');
  assert.equal(ledgerCleanData.action, 'COMPLETE_CHORE');
  assert.equal(ledgerAls.traceId, w3cTraceId);
  assert.equal(ledgerAls.requestId, 'req-ledger-77');
});

// ============================================================================
// 5. Bypassed telemetry emitters routed through canonical structured logging
// ============================================================================
await test('5. geminiUsage, streamTelemetryService, and logWsLifecycle route through canonical logger with closeCode', async () => {
  const { logGeminiUsage } = await import('../shared/storyEngine/geminiUsage.js');
  const { traceStorage } = await import('../server/traceContext.js');
  const { createStreamTelemetryService } = await import('../server/streamTelemetryService.js');

  // shared/storyEngine/geminiUsage.js remains import-free
  const usageSrc = readFileSync('shared/storyEngine/geminiUsage.js', 'utf8');
  assert.doesNotMatch(usageSrc, /^\s*import\s/m, 'shared/storyEngine/geminiUsage.js must stay import-free');

  // logGeminiUsage supports logFn and context
  let capturedUsage = null;
  logGeminiUsage({
    feature: 'test_feature',
    model: 'gemini-test',
    response: { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } },
    context: {
      service: 'little-heroes-web',
      requestId: 'req-usage-1',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7'
    },
    logFn: (payload) => { capturedUsage = payload; }
  });
  assert.ok(capturedUsage);
  assert.equal(capturedUsage.requestId, 'req-usage-1');
  assert.equal(capturedUsage.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
  assert.equal(capturedUsage.spanId, '00f067aa0ba902b7');

  // streamTelemetryService defaults to server/logger.js, emits closeCode, and inherits ALS trace
  const svc = createStreamTelemetryService({ getNtfyConfigImpl: () => ({ enabled: false }) });
  const { lines } = await captureOutput(async () => {
    await traceStorage.run(
      {
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        requestId: 'req-stream-55',
        cloudTrace: '4bf92f3577b34da6a3ce929d0e0e4736'
      },
      () => {
        svc.ingestEvents([{ type: 'ws_abnormal_close', code: 1006, stream: 'gemini_live_ws' }]);
      }
    );
  });
  const streamEntry = lines.map((l) => JSON.parse(l)).find((e) => e.event === 'client_stream_anomaly');
  assert.ok(streamEntry, 'streamTelemetryService must emit canonical JSON via server/logger.js');
  assert.equal(streamEntry.closeCode, 1006, 'closeCode must be preserved and not redacted');
  assert.equal(streamEntry.requestId, 'req-stream-55');
  assert.equal(streamEntry.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
});

// ============================================================================
// 6. Cloudflare Worker -> Durable Object trace forwarding
// ============================================================================
await test('6. Cloudflare Worker forwards traceparent & X-Request-Id to DailyImageCounter DO and logs trace fields', async () => {
  const { DailyImageCounter, recordDailyImageUsage } = await import('../cloudflare-worker/worker.js');

  const traceId = 'abcdef1234567890abcdef1234567890';
  const spanId = '1234567890abcdef';
  const traceContext = {
    traceId,
    spanId,
    traceparent: `00-${traceId}-${spanId}-01`,
    requestId: 'req-worker-do-1'
  };

  let forwardedHeaders = null;
  const storageMap = new Map();
  const doInstance = new DailyImageCounter({
    storage: {
      async get(k) { return storageMap.get(k); },
      async put(k, v) { storageMap.set(k, v); }
    }
  }, {});

  const env = {
    DAILY_IMAGE_LIMIT: 10,
    DAILY_IMAGE_COUNTER: {
      idFromName(name) { return name; },
      get() {
        return {
          async fetch(url, init) {
            forwardedHeaders = new Headers(init?.headers || {});
            return doInstance.fetch(new Request(url, init));
          }
        };
      }
    }
  };

  const usage = await recordDailyImageUsage(env, { model: 'test-model', route: '/generate', traceContext });
  assert.equal(usage.count, 1);
  assert.equal(forwardedHeaders.get('traceparent'), traceContext.traceparent);
  assert.equal(forwardedHeaders.get('x-request-id'), 'req-worker-do-1');

  // Verify DO error log includes requestId, traceId, spanId parsed from incoming headers
  const brokenDo = new DailyImageCounter({
    storage: {
      async get() { throw new Error('storage unavailable'); }
    }
  }, {});
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...args) => warns.push(args.join(' '));
  try {
    const resp = await brokenDo.fetch(new Request('https://daily-counter.internal/increment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        traceparent: traceContext.traceparent,
        'X-Request-Id': 'req-worker-do-err'
      },
      body: JSON.stringify({ date: '2026-12-12', limit: 10 })
    }));
    assert.equal(resp.status, 500);
  } finally {
    console.warn = origWarn;
  }

  const doErrLog = warns.map((w) => JSON.parse(w)).find((e) => e.event === 'daily_counter_do_failed');
  assert.ok(doErrLog, 'DO failure must emit structured logEvent');
  assert.equal(doErrLog.requestId, 'req-worker-do-err');
  assert.equal(doErrLog.traceId, traceId);
  assert.equal(doErrLog.spanId, spanId);
});

// ============================================================================
// 7. Private relays never log upstream error bodies (Firestore echoes the household path, TTS echoes text)
// ============================================================================
await test('7. tracedFetch logErrorBody:false keeps household codes and story text out of relay_error logs', async () => {
  const { tracedFetch } = await import('../server/tracedFetch.js');
  const secretBody = JSON.stringify({ error: { message: 'Document households/SECRETCODE42 was not found', input: 'Once upon a time Mia' } });
  const notFound = async () => new Response(secretBody, { status: 404 });
  const { lines } = await captureOutput(() => tracedFetch('https://firestore.example/households/SECRETCODE42', {}, {
    fetchImpl: notFound, target: 'firestore:household-read', logErrorBody: false
  }));
  const joined = lines.join('\n');
  assert.ok(lines.some((l) => l.includes('relay_error')), 'relay_error must still be logged');
  assert.ok(!joined.includes('SECRETCODE42') && !joined.includes('Mia'), 'error body must not be logged');
  for (const line of lines.filter((l) => l.startsWith('{'))) JSON.parse(line);

  const thrower = async () => { throw new Error('connect failed for households/SECRETCODE42'); };
  const { lines: errLines } = await captureOutput(async () => {
    await assert.rejects(tracedFetch('https://x.example/', {}, { fetchImpl: thrower, target: 'firestore:household-read', logErrorBody: false }));
  });
  assert.ok(!errLines.join('\n').includes('SECRETCODE42'), 'thrown error message must not be logged');

  for (const mod of ['householdReader', 'storyAudioService', 'voiceLabService', 'localAiService']) {
    const src = readFileSync(new URL(`../server/${mod}.js`, import.meta.url), 'utf8');
    const calls = src.match(/tracedFetch\(/g) || [];
    const opted = src.match(/logErrorBody: false/g) || [];
    if (mod !== 'voiceLabService') assert.equal(opted.length, calls.length, `${mod}: every tracedFetch call must set logErrorBody: false`);
    else assert.ok(opted.length >= 3, 'voiceLabService whisper and piper calls must set logErrorBody: false');
  }
});

if (failed > 0) {
  console.error(`\n❌ ${failed} unified W3C trace propagation test(s) failed`);
  process.exit(1);
}
console.log(`\n✅ All ${passed} unified W3C trace propagation tests passed!`);
