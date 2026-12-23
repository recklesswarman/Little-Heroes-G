// Verifies:
// 1. storyAudioService per-job AsyncLocalStorage trace isolation across concurrent single & batch requests
// 2. voice_extras.py W3C traceparent/tracestate validation, structured JSON log correlation, and response echo
// 3. serverHealth.js tiered Pi readiness checks (critical Piper/Whisper vs non-critical voiceExtras & storyAudio)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createStoryAudioService } from '../server/storyAudioService.js';
import { runWithTraceContext, parseTraceContext } from '../server/traceContext.js';
import { writeLog } from '../server/logger.js';
import {
  checkServerReadiness,
  createReadinessHandler,
  DEFAULT_VOICE_EXTRAS_ERROR_THRESHOLD,
  DEFAULT_STORY_AUDIO_MAX_QUEUE_WAIT_MS
} from '../server/serverHealth.js';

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
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(o) { this.body = o; return this; },
    send(b) { this.body = b; return this; }
  };
}

function createCapturingLogger() {
  const entries = [];
  const streams = {
    stdout: { write: (line) => entries.push(JSON.parse(line)) },
    stderr: { write: (line) => entries.push(JSON.parse(line)) }
  };
  return {
    entries,
    logger: {
      info: (m, f) => writeLog('INFO', m, f, streams),
      warn: (m, f) => writeLog('WARNING', m, f, streams),
      error: (m, f) => writeLog('ERROR', m, f, streams)
    }
  };
}

const wavB64 = () => Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(1500)]).toString('base64');

console.log('🧪 Trace context propagation & tiered Pi readiness checks\n');

// ── 1. storyAudioService per-job trace context isolation ─────────────────────

await test('storyAudioService isolates traceId, requestId, and child spanId across concurrent requests in one drain loop', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-audio-trace-'));
  const { entries, logger } = createCapturingLogger();
  const outboundCalls = [];
  let releaseFirst;
  const firstGate = new Promise((r) => { releaseFirst = r; });

  const svc = createStoryAudioService({
    env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: dir, GOOGLE_CLOUD_PROJECT: 'test-proj' },
    logger,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      outboundCalls.push({
        url,
        text: body.text,
        traceparent: init.headers.traceparent,
        tracestate: init.headers.tracestate || '',
        requestId: init.headers['X-Request-Id']
      });
      if (outboundCalls.length === 1) {
        await firstGate;
      }
      return { ok: true, status: 200, json: async () => ({ wav: wavB64(), words: [['Hello', 0, 0.2]], duration: 0.4 }) };
    }
  });

  const traceA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const spanA = '1111111111111111';
  const reqIdA = 'req-story-A';
  const ctxA = parseTraceContext({
    traceparent: `00-${traceA}-${spanA}-01`,
    tracestate: 'vendor=a',
    'x-request-id': reqIdA
  }, { GOOGLE_CLOUD_PROJECT: 'test-proj' });

  const traceB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const spanB = '2222222222222222';
  const reqIdB = 'req-story-B';
  const ctxB = parseTraceContext({
    traceparent: `00-${traceB}-${spanB}-01`,
    tracestate: 'vendor=b',
    'x-request-id': reqIdB
  }, { GOOGLE_CLOUD_PROJECT: 'test-proj' });

  try {
    // Request A starts the shared drain() loop
    const resA = await runWithTraceContext(ctxA, () => svc.request('Chapter A secret text.'));
    assert.equal(resA.status, 'rendering');

    // Request B enqueues while drain() is already running inside A's first fetch
    const resB = await runWithTraceContext(ctxB, () => svc.request('Chapter B secret text.'));
    assert.equal(resB.status, 'rendering');

    // Request C enqueues with NO active AsyncLocalStorage context while drain() is running
    const resC = await runWithTraceContext(null, () => svc.request('Chapter C secret text.'));
    assert.equal(resC.status, 'rendering');

    releaseFirst();
    for (let i = 0; i < 40 && svc.getStatus().pendingCount > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(outboundCalls.length, 3, 'all 3 jobs must render');

    const [callA, callB, callC] = outboundCalls;
    const matchA = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(callA.traceparent);
    const matchB = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(callB.traceparent);
    const matchC = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(callC.traceparent);
    assert.ok(matchA && matchB && matchC, 'all outbound calls must send valid W3C traceparent');

    // Job A preserves traceA & reqIdA with a fresh child spanId
    assert.equal(matchA[1], traceA);
    assert.notEqual(matchA[2], spanA, 'Job A must derive a unique child spanId');
    assert.equal(callA.requestId, reqIdA);
    assert.equal(callA.tracestate, 'vendor=a');

    // Job B preserves traceB & reqIdB with a fresh child spanId (no bleed from A)
    assert.equal(matchB[1], traceB);
    assert.notEqual(matchB[2], spanB, 'Job B must derive a unique child spanId');
    assert.notEqual(matchB[2], matchA[2], 'Job B spanId must differ from Job A');
    assert.equal(callB.requestId, reqIdB);
    assert.equal(callB.tracestate, 'vendor=b');

    // Job C (enqueued without trace context) must NOT inherit A or B's context
    assert.notEqual(matchC[1], traceA, 'Job C must not inherit Request A traceId');
    assert.notEqual(matchC[1], traceB, 'Job C must not inherit Request B traceId');
    assert.notEqual(callC.requestId, reqIdA, 'Job C must not inherit Request A requestId');
    assert.notEqual(callC.requestId, reqIdB, 'Job C must not inherit Request B requestId');

    // Verify structured completion logs match each job's isolated context
    const completed = entries.filter((e) => e.event === 'story_audio_completed');
    assert.equal(completed.length, 3);
    const logA = completed.find((e) => e.audioId === resA.id);
    const logB = completed.find((e) => e.audioId === resB.id);
    const logC = completed.find((e) => e.audioId === resC.id);

    assert.equal(logA.traceId, traceA);
    assert.equal(logA.spanId, matchA[2]);
    assert.equal(logA.requestId, reqIdA);

    assert.equal(logB.traceId, traceB);
    assert.equal(logB.spanId, matchB[2]);
    assert.equal(logB.requestId, reqIdB);

    assert.equal(logC.traceId, matchC[1]);
    assert.equal(logC.spanId, matchC[2]);
    assert.equal(logC.requestId, callC.requestId);

    // Never log story text
    const serialized = JSON.stringify(entries);
    assert.ok(!serialized.includes('Chapter A secret text'));
    assert.ok(!serialized.includes('Chapter B secret text'));
    assert.ok(!serialized.includes('Chapter C secret text'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('storyAudioService requestBatch propagates originating traceId/requestId with unique child spanIds per clip', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-audio-batch-trace-'));
  const { entries, logger } = createCapturingLogger();
  const outbound = [];

  const svc = createStoryAudioService({
    env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: dir },
    logger,
    fetchImpl: async (_url, init) => {
      outbound.push({
        traceparent: init.headers.traceparent,
        requestId: init.headers['X-Request-Id']
      });
      return { ok: true, status: 200, json: async () => ({ wav: wavB64(), words: [], duration: 0.3 }) };
    }
  });

  const traceBatch = 'cccccccccccccccccccccccccccccccc';
  const spanBatch = '3333333333333333';
  const reqIdBatch = 'req-batch-1';
  const ctxBatch = parseTraceContext({
    traceparent: `00-${traceBatch}-${spanBatch}-01`,
    'x-request-id': reqIdBatch
  });

  try {
    const out = await runWithTraceContext(ctxBatch, () => svc.requestBatch(['Nice move!', 'Great job!'], 'am_adam'));
    assert.equal(out.status, 'rendering');
    for (let i = 0; i < 40 && svc.getStatus().pendingCount > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(outbound.length, 2);
    const m1 = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(outbound[0].traceparent);
    const m2 = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(outbound[1].traceparent);
    assert.ok(m1 && m2);
    assert.equal(m1[1], traceBatch);
    assert.equal(m2[1], traceBatch);
    assert.notEqual(m1[2], spanBatch);
    assert.notEqual(m2[2], spanBatch);
    assert.notEqual(m1[2], m2[2], 'each batch clip must get its own distinct child spanId');
    assert.equal(outbound[0].requestId, reqIdBatch);
    assert.equal(outbound[1].requestId, reqIdBatch);

    const completed = entries.filter((e) => e.event === 'story_audio_completed');
    assert.equal(completed.length, 2);
    assert.ok(completed.every((e) => e.traceId === traceBatch && e.requestId === reqIdBatch));
    assert.notEqual(completed[0].spanId, completed[1].spanId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── 2. voice_extras.py W3C traceparent/tracestate parsing, logs & echo ───────

await test('voice_extras.py parses W3C traceparent/tracestate, logs traceId/spanId on all events, echoes traceparent, and rejects malformed headers safely', () => {
  const pyCheck = `
import io, json, os, re, sys, tempfile, threading
import urllib.request, urllib.error
from http.server import ThreadingHTTPServer

root = os.getcwd()
sys.path.insert(0, os.path.join(root, "scratch", "fixtures", "voice_extras_stubs"))
sys.path.insert(0, os.path.join(root, "scripts", "pi", "voice-extras"))

tmp_dir = tempfile.mkdtemp(prefix="ve-trace-")
fake_alert = os.path.join(tmp_dir, "notify-pi-alert.sh")
with open(fake_alert, "w") as f:
    f.write("#!/usr/bin/env bash\\nexit 0\\n")
os.chmod(fake_alert, 0o755)
os.environ["PI_ALERT_HELPER"] = fake_alert

import voice_extras as v

# Unit-level validation of extract_trace_context with valid & malformed headers
valid_tid = "4bf92f3577b34da6a3ce929d0e0e4736"
valid_sid = "00f067aa0ba902b7"
valid_tp = f"00-{valid_tid}-{valid_sid}-01"
ctx = v.extract_trace_context({
    "traceparent": valid_tp,
    "tracestate": "rojo=00f067aa0ba902b7",
    "X-Request-Id": "req-unit-1",
})
assert ctx["traceId"] == valid_tid, ctx
assert ctx["spanId"] == valid_sid, ctx
assert ctx["traceparent"] == valid_tp, ctx
assert ctx["tracestate"] == "rojo=00f067aa0ba902b7", ctx
assert ctx["requestId"] == "req-unit-1", ctx

# Malformed / injection headers must be rejected and replaced with valid fallback IDs
bad_cases = [
    {"traceparent": "00-" + "0" * 32 + "-" + valid_sid + "-01", "X-Request-Id": "bad id with spaces"},
    {"traceparent": "00-" + valid_tid + "-" + "0" * 16 + "-01", "X-Request-Id": "req\\r\\nX-Injected: 1"},
    {"traceparent": valid_tp + "\\r\\nX-Evil: 1", "tracestate": "bad\\nstate"},
    {"traceparent": "00-" + valid_tid.upper() + "-" + valid_sid + "-01"},
    {"traceparent": "not-a-traceparent"},
]
for hdrs in bad_cases:
    c = v.extract_trace_context(hdrs)
    assert re.fullmatch(r"\\A[0-9a-f]{32}\\Z", c["traceId"]) and c["traceId"] != "0" * 32, c
    assert re.fullmatch(r"\\A[0-9a-f]{16}\\Z", c["spanId"]) and c["spanId"] != "0" * 16, c
    assert v.TRACEPARENT_RE.fullmatch(c["traceparent"]), c
    assert v.REQUEST_ID_RE.fullmatch(c["requestId"]), c
    assert "\\r" not in c["traceparent"] and "\\n" not in c["traceparent"]
    assert c["tracestate"] == "", c

# End-to-end HTTP server checks
stdout_buf = io.StringIO()
stderr_buf = io.StringIO()
orig_stdout, orig_stderr = sys.stdout, sys.stderr
sys.stdout, sys.stderr = stdout_buf, stderr_buf

server = ThreadingHTTPServer(("127.0.0.1", 0), v.Handler)
port = server.server_address[1]
t = threading.Thread(target=server.serve_forever, daemon=True)
t.start()

def req(method, path, body=None, headers=None):
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, headers=dict(headers or {}), method=method)
    try:
        with urllib.request.urlopen(r, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8")), {k.lower(): val for k, val in resp.headers.items()}
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8")), {k.lower(): val for k, val in e.headers.items()}

try:
    # 1. GET /health with valid traceparent echoes traceparent and logs traceId/spanId
    tp_health = "00-11111111111111111111111111111111-aaaaaaaaaaaaaaaa-01"
    st, _, hdrs = req("GET", "/health", headers={"traceparent": tp_health, "X-Request-Id": "req-health-tp"})
    assert st == 200
    assert hdrs.get("traceparent") == tp_health, hdrs
    assert hdrs.get("x-request-id") == "req-health-tp", hdrs

    # 2. POST /kokoro with valid traceparent
    tp_kokoro = "00-22222222222222222222222222222222-bbbbbbbbbbbbbbbb-01"
    st, _, hdrs = req(
        "POST",
        "/kokoro",
        body=json.dumps({"text": "SECRET_BEDTIME_TEXT"}).encode("utf-8"),
        headers={"Content-Type": "application/json", "traceparent": tp_kokoro, "X-Request-Id": "req-kokoro-tp"},
    )
    assert st == 200
    assert hdrs.get("traceparent") == tp_kokoro, hdrs

    # 3. POST /kokoro with invalid traceparent falls back safely without crashing
    st, _, hdrs = req(
        "POST",
        "/kokoro",
        body=json.dumps({"text": "Hello."}).encode("utf-8"),
        headers={"Content-Type": "application/json", "traceparent": "invalid-header-value", "X-Request-Id": "bad id!"},
    )
    assert st == 200
    assert v.TRACEPARENT_RE.fullmatch(hdrs.get("traceparent", "")), hdrs
    assert hdrs.get("traceparent") != "invalid-header-value"
    assert v.REQUEST_ID_RE.fullmatch(hdrs.get("x-request-id", "")), hdrs
    assert hdrs.get("x-request-id") != "bad id!"

    # 4. 3 consecutive 500s log traceId/spanId in voice_extras_error AND voice_extras_alert_sent
    def boom(_raw):
        raise RuntimeError("SYNTH_BOOM")
    v.transcribe = boom
    tp_err3 = "00-33333333333333333333333333333333-cccccccccccccccc-01"
    for i in range(1, 4):
        tp = tp_err3 if i == 3 else f"00-3333333333333333333333333333333{i}-ddddddddddddddd{i}-01"
        st, _, hdrs = req(
            "POST",
            "/moonshine",
            body=b"RAW_SECRET_AUDIO",
            headers={"Content-Type": "audio/webm", "traceparent": tp, "X-Request-Id": f"req-err-{i}"},
        )
        assert st == 500
        assert hdrs.get("traceparent") == tp
finally:
    server.shutdown()
    server.server_close()
    sys.stdout, sys.stderr = orig_stdout, orig_stderr

all_logs = [
    json.loads(line)
    for line in (stdout_buf.getvalue() + "\\n" + stderr_buf.getvalue()).splitlines()
    if line.strip()
]

# Every single structured log line must have valid traceId and spanId
assert len(all_logs) > 0
for entry in all_logs:
    assert re.fullmatch(r"\\A[0-9a-f]{32}\\Z", str(entry.get("traceId", ""))), f"missing/invalid traceId in {entry}"
    assert re.fullmatch(r"\\A[0-9a-f]{16}\\Z", str(entry.get("spanId", ""))), f"missing/invalid spanId in {entry}"

health_access = [e for e in all_logs if e.get("event") == "http_access" and e.get("requestId") == "req-health-tp"]
assert len(health_access) == 1
assert health_access[0]["traceId"] == "11111111111111111111111111111111"
assert health_access[0]["spanId"] == "aaaaaaaaaaaaaaaa"

kokoro_req = [e for e in all_logs if e.get("event") == "voice_extras_request" and e.get("requestId") == "req-kokoro-tp"]
assert len(kokoro_req) == 1
assert kokoro_req[0]["traceId"] == "22222222222222222222222222222222"
assert kokoro_req[0]["spanId"] == "bbbbbbbbbbbbbbbb"

err3 = [e for e in all_logs if e.get("event") == "voice_extras_error" and e.get("requestId") == "req-err-3"]
assert len(err3) == 1
assert err3[0]["traceId"] == "33333333333333333333333333333333"
assert err3[0]["spanId"] == "cccccccccccccccc"

alert_log = [e for e in all_logs if e.get("event") == "voice_extras_alert_sent"]
assert len(alert_log) == 1
assert alert_log[0]["traceId"] == "33333333333333333333333333333333"
assert alert_log[0]["spanId"] == "cccccccccccccccc"

raw_output = stdout_buf.getvalue() + stderr_buf.getvalue()
assert "SECRET_BEDTIME_TEXT" not in raw_output
assert "RAW_SECRET_AUDIO" not in raw_output
print("PY_TRACE_OK")
`;
  const res = spawnSync('python3', ['-I', '-c', pyCheck], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout.includes('PY_TRACE_OK')) {
    throw new Error(`Python voice_extras trace check failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  }
});

// ── 3. serverHealth.js tiered Pi readiness checks ────────────────────────────

const RELAY_TOKEN = 'z'.repeat(40);
const PI_ENV = {
  GEMINI_API_KEY: 'test-key',
  AGY_REX_SERVICE_URL: 'off',
  PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice',
  PI_RELAY_TOKEN: RELAY_TOKEN
};

await test('/readyz returns HTTP 503 when both Piper and Whisper are down', async () => {
  const { entries, logger } = createCapturingLogger();
  let fetchCalls = 0;
  const handler = createReadinessHandler({
    env: PI_ENV,
    logger,
    fetchImpl: async () => {
      fetchCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tts: false,
          stt: false,
          kokoro: true,
          moonshine: true,
          voiceExtras: { configured: true, reachable: true, consecutiveErrors: 0 },
          storyAudio: { configured: true, queueDepth: 0, pendingCount: 0, failedCount: 0, oldestQueuedMs: 0, running: false }
        })
      };
    }
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(fetchCalls, 1, 'must not add extra network probes');
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, 'degraded');
  assert.equal(res.body.checks.piRelay.ok, false);
  assert.ok(!JSON.stringify(entries).includes(RELAY_TOKEN));
});

await test('/readyz returns HTTP 200 status degraded when voiceExtras is unreachable, both engines unavailable, or consecutiveErrors >= threshold', async () => {
  const scenarios = [
    {
      name: 'voiceExtras unreachable',
      payload: {
        tts: true,
        stt: true,
        kokoro: false,
        moonshine: false,
        voiceExtras: { configured: true, reachable: false, consecutiveErrors: 0 },
        storyAudio: { configured: true, queueDepth: 0, pendingCount: 0, failedCount: 0, oldestQueuedMs: 0, running: false }
      },
      expectedReason: 'unreachable'
    },
    {
      name: 'both kokoro and moonshine unavailable',
      payload: {
        tts: true,
        stt: false,
        kokoro: false,
        moonshine: false,
        voiceExtras: { configured: true, reachable: true, consecutiveErrors: 0 },
        storyAudio: { configured: true, queueDepth: 0, pendingCount: 0, failedCount: 0, oldestQueuedMs: 0, running: false }
      },
      expectedReason: 'engines_unavailable'
    },
    {
      name: 'consecutiveErrors meets threshold',
      payload: {
        tts: false,
        stt: true,
        kokoro: true,
        moonshine: true,
        voiceExtras: { configured: true, reachable: true, consecutiveErrors: DEFAULT_VOICE_EXTRAS_ERROR_THRESHOLD },
        storyAudio: { configured: true, queueDepth: 0, pendingCount: 0, failedCount: 0, oldestQueuedMs: 0, running: false }
      },
      expectedReason: 'consecutive_errors'
    }
  ];

  for (const s of scenarios) {
    const { entries, logger } = createCapturingLogger();
    let fetchCalls = 0;
    const handler = createReadinessHandler({
      env: PI_ENV,
      logger,
      fetchImpl: async () => {
        fetchCalls++;
        return { ok: true, status: 200, json: async () => s.payload };
      }
    });
    const res = mockRes();
    await handler({}, res);
    assert.equal(fetchCalls, 1, `${s.name}: must reuse single /status probe`);
    assert.equal(res.statusCode, 200, `${s.name}: must stay HTTP 200`);
    assert.equal(res.body.status, 'degraded', `${s.name}: must report status degraded`);
    assert.equal(res.body.checks.piRelay.ok, true, `${s.name}: critical piRelay remains ok`);
    assert.equal(res.body.checks.voiceExtras.ok, false, `${s.name}: voiceExtras check must be false`);
    assert.equal(res.body.checks.storyAudio.ok, true, `${s.name}: healthy storyAudio remains ok`);
    assert.equal(entries.filter((e) => e.severity === 'ERROR').length, 0, `${s.name}: non-critical degradation must log WARNING, never ERROR`);
    const veWarn = entries.find((e) => e.event === 'readiness_voice_extras_degraded');
    assert.equal(veWarn?.reason, s.expectedReason, `${s.name}: warning reason`);
    const summaryWarn = entries.find((e) => e.event === 'readiness_check_degraded');
    assert.equal(summaryWarn?.criticalFailure, false);
    assert.ok(summaryWarn?.failedChecks?.includes('voiceExtras'));
    assert.ok(!JSON.stringify(entries).includes(RELAY_TOKEN));
  }
});

await test('/readyz returns HTTP 200 status degraded when storyAudio has failed jobs or stalled queue wait', async () => {
  const scenarios = [
    {
      name: 'storyAudio failedCount > 0',
      storyAudio: { configured: true, queueDepth: 0, pendingCount: 0, failedCount: 2, oldestQueuedMs: 0, running: false },
      expectedReason: 'failed_jobs'
    },
    {
      name: 'storyAudio oldestQueuedMs exceeds threshold',
      storyAudio: { configured: true, queueDepth: 3, pendingCount: 4, failedCount: 0, oldestQueuedMs: DEFAULT_STORY_AUDIO_MAX_QUEUE_WAIT_MS + 1000, running: true },
      expectedReason: 'queue_stalled'
    }
  ];

  for (const s of scenarios) {
    const { entries, logger } = createCapturingLogger();
    let fetchCalls = 0;
    const handler = createReadinessHandler({
      env: PI_ENV,
      logger,
      fetchImpl: async () => {
        fetchCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tts: true,
            stt: true,
            kokoro: true,
            moonshine: true,
            voiceExtras: { configured: true, reachable: true, consecutiveErrors: 0 },
            storyAudio: s.storyAudio
          })
        };
      }
    });
    const res = mockRes();
    await handler({}, res);
    assert.equal(fetchCalls, 1, `${s.name}: must reuse single /status probe`);
    assert.equal(res.statusCode, 200, `${s.name}: must stay HTTP 200`);
    assert.equal(res.body.status, 'degraded', `${s.name}: must report status degraded`);
    assert.equal(res.body.checks.piRelay.ok, true);
    assert.equal(res.body.checks.voiceExtras.ok, true);
    assert.equal(res.body.checks.storyAudio.ok, false);
    assert.equal(entries.filter((e) => e.severity === 'ERROR').length, 0);
    const saWarn = entries.find((e) => e.event === 'readiness_story_audio_degraded');
    assert.equal(saWarn?.reason, s.expectedReason);
    const summaryWarn = entries.find((e) => e.event === 'readiness_check_degraded');
    assert.equal(summaryWarn?.criticalFailure, false);
    assert.ok(summaryWarn?.failedChecks?.includes('storyAudio'));
  }
});

await test('/readyz returns HTTP 200 status ok when all configured Pi services are healthy or sidecars are unconfigured', async () => {
  // 1. All configured and healthy (even with only one of kokoro/moonshine enabled)
  const healthyRes = await checkServerReadiness({
    env: PI_ENV,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tts: true,
        stt: true,
        kokoro: true,
        moonshine: false,
        voiceExtras: { configured: true, reachable: true, consecutiveErrors: 0 },
        storyAudio: { configured: true, queueDepth: 1, pendingCount: 2, failedCount: 0, oldestQueuedMs: 12000, running: true }
      })
    })
  });
  assert.equal(healthyRes.ok, true);
  assert.equal(healthyRes.status, 'ok');
  assert.equal(healthyRes.checks.piRelay.ok, true);
  assert.equal(healthyRes.checks.voiceExtras.ok, true);
  assert.equal(healthyRes.checks.storyAudio.ok, true);

  // 2. Existing Pi deployment where voiceExtras & storyAudio are configured: false
  const { entries: unconfLogs, logger: unconfLogger } = createCapturingLogger();
  const unconfHandler = createReadinessHandler({
    env: PI_ENV,
    logger: unconfLogger,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tts: true,
        stt: false,
        kokoro: false,
        moonshine: false,
        voiceExtras: { configured: false, reachable: false, consecutiveErrors: 99 },
        storyAudio: { configured: false, queueDepth: 5, pendingCount: 5, failedCount: 3, oldestQueuedMs: 999999, running: false }
      })
    })
  });
  const unconfRes = mockRes();
  await unconfHandler({}, unconfRes);
  assert.equal(unconfRes.statusCode, 200);
  assert.equal(unconfRes.body.status, 'ok');
  assert.equal(unconfRes.body.checks.voiceExtras.skipped, true);
  assert.equal(unconfRes.body.checks.storyAudio.skipped, true);
  assert.equal(unconfLogs.filter((e) => e.severity === 'WARNING' || e.severity === 'ERROR').length, 0, 'unconfigured sidecars must not trigger false degradation warnings');
});

if (failures) {
  console.error(`\n❌ ${failures} trace context / Pi readiness check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All trace context propagation and tiered Pi readiness checks passed');
