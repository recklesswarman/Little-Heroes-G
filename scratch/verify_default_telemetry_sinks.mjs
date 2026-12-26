// Verifies default runtime telemetry sink registration, Express AsyncLocalStorage trace correlation,
// picturePose logger wiring, redaction, and console.log fallback without a registered sink.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  logGeminiUsage,
  setDefaultGeminiUsageLogFn,
  getDefaultGeminiUsageLogFn
} from '../shared/storyEngine/geminiUsage.js';
import { checkPictureWithGemini } from '../shared/storyEngine/pictureQualityCheck.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err?.stack || err?.message || err}`);
  }
}

function captureStreams(fn) {
  const stdoutLines = [];
  const stderrLines = [];
  const origStdout = process.stdout.write.bind(process.stdout);
  const origStderr = process.stderr.write.bind(process.stderr);
  const makeWriter = (bucket) => (chunk, encoding, cb) => {
    const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of str.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) bucket.push(trimmed);
    }
    if (typeof encoding === 'function') encoding();
    else if (typeof cb === 'function') cb();
    return true;
  };
  process.stdout.write = makeWriter(stdoutLines);
  process.stderr.write = makeWriter(stderrLines);
  const restore = () => {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
  };
  return Promise.resolve()
    .then(fn)
    .then(
      (res) => { restore(); return { res, stdoutLines, stderrLines }; },
      (err) => { restore(); throw err; }
    );
}

console.log('🧪 Default runtime telemetry sinks & Express trace correlation');

await test('shared/storyEngine/geminiUsage.js remains import-free and falls back to console.log when no sink is registered', () => {
  const src = readFileSync('shared/storyEngine/geminiUsage.js', 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m, 'shared/storyEngine/geminiUsage.js must stay import-free');
  assert.equal(getDefaultGeminiUsageLogFn(), null, 'no default sink before runtime logger is imported');

  const captured = [];
  const origLog = console.log;
  console.log = (...args) => captured.push(args.join(' '));
  try {
    const payload = logGeminiUsage({
      feature: 'isolated_unit_test',
      model: 'gemini-3.7-flash',
      response: { usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 }, candidates: [{ finishReason: 'STOP' }] },
      latencyMs: 25,
      outcome: 'ok'
    });
    assert.ok(payload);
    assert.equal(captured.length, 1);
    const parsed = JSON.parse(captured[0]);
    assert.equal(parsed.event, 'gemini_usage');
    assert.equal(parsed.feature, 'isolated_unit_test');
    assert.equal(parsed.totalTokenCount, 18);
  } finally {
    console.log = origLog;
  }
});

await test('setDefaultGeminiUsageLogFn supports default sink, explicit logFn override, and silent error isolation', () => {
  const defaultCalls = [];
  const explicitCalls = [];
  const prev = getDefaultGeminiUsageLogFn();
  try {
    setDefaultGeminiUsageLogFn((payload) => defaultCalls.push(payload));
    logGeminiUsage({
      feature: 'default_sink_test',
      model: 'gemini-3.7-flash',
      response: { usageMetadata: { totalTokenCount: 5 }, candidates: [{ finishReason: 'STOP' }] }
    });
    assert.equal(defaultCalls.length, 1);
    assert.equal(defaultCalls[0].feature, 'default_sink_test');

    logGeminiUsage({
      feature: 'explicit_override_test',
      model: 'gemini-3.7-flash',
      response: { usageMetadata: { totalTokenCount: 9 }, candidates: [{ finishReason: 'STOP' }] },
      logFn: (payload) => explicitCalls.push(payload)
    });
    assert.equal(defaultCalls.length, 1, 'explicit logFn must bypass default sink');
    assert.equal(explicitCalls.length, 1);
    assert.equal(explicitCalls[0].feature, 'explicit_override_test');

    setDefaultGeminiUsageLogFn(() => {
      throw new Error('sink exploded');
    });
    const result = logGeminiUsage({
      feature: 'throwing_sink_test',
      model: 'gemini-3.7-flash',
      response: null,
      outcome: 'error'
    });
    assert.equal(result, null, 'throwing sink must be caught silently');
  } finally {
    setDefaultGeminiUsageLogFn(prev);
  }
});

await test('server/logger.js registers AsyncLocalStorage-aware default sink for Express success and error paths with redaction', async () => {
  const { traceStorage } = await import('../server/traceContext.js');
  await import('../server/logger.js');
  assert.equal(typeof getDefaultGeminiUsageLogFn(), 'function', 'server/logger.js must register default sink');

  const ctx = {
    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
    spanId: '00f067aa0ba902b7',
    requestId: 'req-express-sink-1',
    gcpTrace: 'projects/little-heroes-quest-8842/traces/4bf92f3577b34da6a3ce929d0e0e4736'
  };

  const { stdoutLines, stderrLines } = await captureStreams(() => {
    traceStorage.run(ctx, () => {
      // Success path without logFn (with an accidental secret key in extra to verify redaction)
      logGeminiUsage({
        feature: 'dictionary_define',
        model: 'gemini-3.7-flash',
        response: { usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 }, candidates: [{ finishReason: 'STOP' }] },
        latencyMs: 41,
        outcome: 'ok',
        extra: { prompt: 'super-secret-prompt', childName: 'LeoSecret' }
      });
      // Error/fallback path without logFn -> WARNING on stderr
      logGeminiUsage({
        feature: 'express_chat',
        model: 'gemini-3.7-flash',
        response: null,
        latencyMs: 88,
        outcome: 'error',
        fallbackUsed: true,
        errorCode: 503,
        extra: { apiKey: 'AIza-secret-key' }
      });
    });
  });

  const okEntry = stdoutLines.map((l) => JSON.parse(l)).find((e) => e.event === 'gemini_usage' && e.feature === 'dictionary_define');
  assert.ok(okEntry, 'INFO gemini_usage entry must be emitted to stdout via server/logger.js');
  assert.equal(okEntry.severity, 'INFO');
  assert.equal(okEntry.service, 'little-heroes-web');
  assert.equal(okEntry.requestId, ctx.requestId);
  assert.equal(okEntry.traceId, ctx.traceId);
  assert.equal(okEntry.spanId, ctx.spanId);
  assert.equal(okEntry['logging.googleapis.com/trace'], ctx.gcpTrace);
  assert.equal(okEntry.prompt, '[REDACTED]');
  assert.equal(okEntry.childName, '[REDACTED]');

  const errEntry = stderrLines.map((l) => JSON.parse(l)).find((e) => e.event === 'gemini_usage' && e.feature === 'express_chat');
  assert.ok(errEntry, 'WARNING gemini_usage entry must be emitted to stderr via server/logger.js');
  assert.equal(errEntry.severity, 'WARNING');
  assert.equal(errEntry.service, 'little-heroes-web');
  assert.equal(errEntry.requestId, ctx.requestId);
  assert.equal(errEntry.traceId, ctx.traceId);
  assert.equal(errEntry.spanId, ctx.spanId);
  assert.equal(errEntry['logging.googleapis.com/trace'], ctx.gcpTrace);
  assert.equal(errEntry.errorCode, '503');
  assert.equal(errEntry.apiKey, '[REDACTED]');
});

await test('shared/storyEngine/picturePose.js honors explicit logger and falls back to default sink across ok, unreadable, and error paths', async () => {
  const tinyPng = 'data:image/png;base64,' + Buffer.from('tiny-img').toString('base64');
  const logged = [];
  const customLogger = {
    info: (msg, payload) => logged.push({ level: 'info', msg, payload }),
    warn: (msg, payload) => logged.push({ level: 'warn', msg, payload })
  };

  await checkPictureWithGemini(
    {
      models: {
        generateContent: async () => ({
          text: '{"characters":2,"standingFacingViewer":false,"hasLettering":false,"hasPinkOrPurple":false,"petColour":"green","hasAnimal":true}',
          usageMetadata: { totalTokenCount: 99 },
          candidates: [{ finishReason: 'STOP' }]
        })
      }
    },
    tinyPng,
    { logger: customLogger }
  );

  await checkPictureWithGemini(
    {
      models: {
        generateContent: async () => ({
          text: 'not valid json',
          usageMetadata: { totalTokenCount: 55 },
          candidates: [{ finishReason: 'MAX_TOKENS' }]
        })
      }
    },
    tinyPng,
    { logger: customLogger }
  );

  await checkPictureWithGemini(
    {
      models: {
        generateContent: async () => {
          const e = new Error('boom');
          e.status = 502;
          throw e;
        }
      }
    },
    tinyPng,
    { logger: customLogger }
  );

  const usageLogs = logged.filter((l) => l.payload?.event === 'gemini_usage');
  assert.equal(usageLogs.length, 3, 'all 3 picturePose outcomes must route through explicit logger');
  assert.equal(usageLogs[0].level, 'info');
  assert.equal(usageLogs[0].payload.outcome, 'ok');
  assert.equal(usageLogs[1].level, 'warn');
  assert.equal(usageLogs[1].payload.outcome, 'unreadable');
  assert.equal(usageLogs[2].level, 'warn');
  assert.equal(usageLogs[2].payload.outcome, 'error');
  assert.equal(usageLogs[2].payload.errorCode, 'model-error:502');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} test(s) failed`);
  process.exit(1);
}
console.log('✅ All default telemetry sink tests passed');
