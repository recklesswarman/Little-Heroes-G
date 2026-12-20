// Verifies deep health validation, queue snapshots, structured relay/story logging,
// and Pi voice_extras.py telemetry & consecutive-500 ntfy alerting.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkServerReadiness, createReadinessHandler } from '../server/serverHealth.js';
import { createLocalAiHandlers } from '../server/localAiService.js';
import { checkVoiceLabStatus } from '../server/voiceLabService.js';
import { createPiRelayHandlers } from '../server/piRelayService.js';
import { createStoryAudioService } from '../server/storyAudioService.js';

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

const LAN = { remoteAddress: '192.168.1.42' };
const TOKEN = 'x'.repeat(40);
const RELAY_ENV = {
  GEMINI_API_KEY: 'test-key',
  AGY_REX_SERVICE_URL: 'off',
  PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice',
  PI_RELAY_TOKEN: TOKEN
};

console.log('🧪 Deep health validation, queue snapshots, and Pi telemetry\n');

// ── Requirement 1: /readyz deep Pi status validation ─────────────────────────

await test('/readyz returns 503 when Pi returns HTTP 200 { tts: false, stt: false }', async () => {
  const warnings = [];
  const handler = createReadinessHandler({
    env: RELAY_ENV,
    logger: { warn: (msg, meta) => warnings.push({ msg, meta }) },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tts: false, stt: false })
    })
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, 'degraded');
  assert.equal(res.body.checks.piRelay.ok, false);
  assert.equal(res.body.checks.piRelay.tts, false);
  assert.equal(res.body.checks.piRelay.stt, false);
  assert.ok(warnings.some((w) => w.meta?.event === 'readiness_pi_relay_failed' && w.meta?.reason === 'voice_services_down'));
  assert.ok(!JSON.stringify(warnings).includes(TOKEN), 'relay token must never appear in logs');
});

await test('/readyz returns 503 with token mismatch reason when Pi returns HTTP 403', async () => {
  const warnings = [];
  const handler = createReadinessHandler({
    env: RELAY_ENV,
    logger: { warn: (msg, meta) => warnings.push({ msg, meta }) },
    fetchImpl: async () => ({ ok: false, status: 403 })
  });
  const res = mockRes();
  await handler({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.checks.piRelay.ok, false);
  assert.equal(res.body.checks.piRelay.status, 403);
  assert.match(res.body.checks.piRelay.error, /token mismatch|unauthorized/i);
  assert.ok(warnings.some((w) => w.meta?.event === 'readiness_pi_relay_failed' && w.meta?.reason === 'token_mismatch'));
  assert.ok(!JSON.stringify(warnings).includes(TOKEN), 'relay token must never appear in logs');
});

await test('/readyz returns 200 when Pi returns HTTP 200 with tts=true or stt=true, and preserves 10s cache', async () => {
  let calls = 0;
  const handler = createReadinessHandler({
    env: RELAY_ENV,
    fetchImpl: async () => {
      calls++;
      return { ok: true, status: 200, json: async () => ({ tts: true, stt: false }) };
    }
  });
  const r1 = mockRes();
  const r2 = mockRes();
  await handler({}, r1);
  await handler({}, r2);
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.checks.piRelay.ok, true);
  assert.equal(r1.body.checks.piRelay.tts, true);
  assert.equal(r2.statusCode, 200);
  assert.equal(calls, 1, '10s readiness cache must deduplicate follow-up probes');
});

await test('checkServerReadiness marks piRelay unhealthy on invalid JSON body', async () => {
  const warnings = [];
  const result = await checkServerReadiness({
    env: RELAY_ENV,
    logger: { warn: (msg, meta) => warnings.push({ msg, meta }) },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => { throw new SyntaxError('Unexpected token <'); }
    })
  });
  assert.equal(result.ok, false);
  assert.equal(result.checks.piRelay.ok, false);
  assert.ok(warnings.some((w) => w.meta?.reason === 'invalid_json'));
});

// ── Requirement 2: /api/local/status auth, voice_extras, storyAudio, 503 ────

await test('/api/local/status returns HTTP 403 for unauthorized callers', async () => {
  const h = createLocalAiHandlers({
    env: { PIPER_URL: 'http://pi:5000', WHISPER_CPP_URL: 'http://pi:8178' },
    fetchImpl: async () => { throw new Error('must not probe upstream'); }
  });
  const res = mockRes();
  await h.handleStatus({ socket: { remoteAddress: '203.0.113.99' }, headers: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.tts, false);
  assert.equal(res.body.stt, false);
});

await test('/api/local/status probes Piper, Whisper, voice_extras /health, attaches storyAudio snapshot, and returns 503 when all fail', async () => {
  const seenUrls = [];
  const mockStoryStatus = () => ({
    configured: true,
    queueDepth: 2,
    pendingCount: 3,
    failedCount: 1,
    oldestQueuedMs: 4200,
    running: true,
    recentRenderMs: { last: 1800, avg: 1500, max: 2100, samples: 3 }
  });

  const hUp = createLocalAiHandlers({
    env: { PIPER_URL: 'http://pi:5000', WHISPER_CPP_URL: 'http://pi:8178', MOONSHINE_URL: 'http://pi:5010' },
    getStoryAudioStatus: mockStoryStatus,
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url === 'http://pi:5010/health') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            kokoro: true,
            moonshine: true,
            ffmpeg: true,
            modelsLoaded: { kokoro: true, moonshine: false },
            consecutiveErrors: 0,
            lockWaitMs: { last: 1.5, max: 4.2, avg: 2.1, samples: 5 }
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });

  const rUp = mockRes();
  await hUp.handleStatus({ socket: LAN }, rUp);
  assert.equal(rUp.statusCode, 200);
  assert.equal(rUp.body.tts, true);
  assert.equal(rUp.body.stt, true);
  assert.equal(rUp.body.kokoro, true);
  assert.equal(rUp.body.moonshine, true);
  assert.equal(rUp.body.piper.ok, true);
  assert.equal(rUp.body.whisper.ok, true);
  assert.equal(rUp.body.voiceExtras.ffmpeg, true);
  assert.deepEqual(rUp.body.storyAudio, mockStoryStatus());
  assert.ok(seenUrls.includes('http://pi:5010/health'));

  const hDown = createLocalAiHandlers({
    env: { PIPER_URL: 'http://pi:5000', WHISPER_CPP_URL: 'http://pi:8178', MOONSHINE_URL: 'http://pi:5010' },
    logger: { warn: () => {} },
    getStoryAudioStatus: mockStoryStatus,
    fetchImpl: async () => ({ ok: false, status: 503 })
  });
  const rDown = mockRes();
  await hDown.handleStatus({ socket: LAN }, rDown);
  assert.equal(rDown.statusCode, 503);
  assert.equal(rDown.body.tts, false);
  assert.equal(rDown.body.stt, false);
  assert.equal(rDown.body.kokoro, false);
  assert.equal(rDown.body.moonshine, false);
});

// ── Requirement 3: voiceLabService & piRelayService handleVoiceStatus ───────

await test('checkVoiceLabStatus requires r.ok or HTTP < 400 to mark Whisper/Piper reachable', async () => {
  const s500 = await checkVoiceLabStatus({
    fetchImpl: async (url) => (url.includes('5000') ? { ok: false, status: 500 } : { ok: false, status: 503 })
  });
  assert.equal(s500.whisper.reachable, false);
  assert.equal(s500.whisper.status, 503);
  assert.equal(s500.piper.reachable, false);
  assert.equal(s500.piper.status, 500);

  const s404 = await checkVoiceLabStatus({
    fetchImpl: async () => ({ status: 404 })
  });
  assert.equal(s404.whisper.reachable, false);
  assert.equal(s404.piper.reachable, false);

  const s200 = await checkVoiceLabStatus({
    fetchImpl: async () => ({ ok: true, status: 200 })
  });
  assert.equal(s200.whisper.reachable, true);
  assert.equal(s200.piper.reachable, true);
});

await test('piRelayService handleVoiceStatus returns HTTP 503 and ok: false when both tts and stt are false', async () => {
  const h = createPiRelayHandlers({
    env: RELAY_ENV,
    logger: { warn: () => {} },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ tts: false, stt: false }) })
  });
  const res = mockRes();
  await h.handleVoiceStatus({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.whisper.reachable, false);
  assert.equal(res.body.piper.reachable, false);
});

// ── Requirement 7: storyAudioService getStatus() & structured logging ───────

await test('storyAudioService exposes getStatus() and logs enqueue, completion, failure, and prune() errors', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-audio-telemetry-'));
  const events = [];
  const mockLogger = {
    info: (msg, meta) => events.push({ level: 'info', msg, meta }),
    warn: (msg, meta) => events.push({ level: 'warn', msg, meta })
  };
  let clock = 10000;
  let releaseFirst;
  const firstHold = new Promise((r) => { releaseFirst = r; });
  const wavB64 = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(1500)]).toString('base64');

  let callNum = 0;
  const svc = createStoryAudioService({
    env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: dir },
    now: () => clock,
    logger: mockLogger,
    fetchImpl: async () => {
      callNum++;
      if (callNum === 1) {
        await firstHold;
        clock += 250;
        return { ok: true, json: async () => ({ wav: wavB64, words: [['Star', 0, 0.2]], duration: 0.5 }) };
      }
      clock += 100;
      return { ok: false, status: 500 };
    }
  });

  try {
    const r1 = await svc.request('First secret bedtime chapter.');
    assert.equal(r1.status, 'rendering');
    clock += 1200;
    const r2 = await svc.request('Second secret bedtime chapter.');
    assert.equal(r2.status, 'rendering');
    clock += 800;

    // While first render is in flight, second is queued
    const mid = svc.getStatus();
    assert.equal(mid.configured, true);
    assert.equal(mid.queueDepth, 1);
    assert.equal(mid.pendingCount, 2);
    assert.equal(mid.oldestQueuedMs, 800);
    assert.equal(mid.running, true);

    releaseFirst();
    await new Promise((r) => setTimeout(r, 80));

    const after = svc.getStatus();
    assert.equal(after.queueDepth, 0);
    assert.equal(after.pendingCount, 0);
    assert.equal(after.failedCount, 1);
    assert.equal(after.oldestQueuedMs, 0);
    assert.equal(after.recentRenderMs.last, 2250);
    assert.equal(after.recentRenderMs.samples, 1);

    assert.ok(events.some((e) => e.meta?.event === 'story_audio_enqueued'));
    assert.ok(events.some((e) => e.meta?.event === 'story_audio_completed' && e.meta?.renderMs === 2250));
    assert.ok(events.some((e) => e.meta?.event === 'story_audio_error'));
    assert.ok(!JSON.stringify(events).includes('First secret bedtime chapter'), 'story text must never be logged');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('storyAudioService prune() logs structured warning on simulated filesystem error', async () => {
  const warnings = [];
  const svc = createStoryAudioService({
    env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: '/nonexistent-dir' },
    logger: {
      info: () => {},
      warn: (msg, meta) => warnings.push({ msg, meta })
    },
    fsImpl: {
      readdir: async () => { throw new Error('EACCES: permission denied'); }
    }
  });
  await svc._prune();
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].meta.event, 'story_audio_prune_error');
  assert.match(warnings[0].meta.error, /EACCES/);
});

// ── Requirement 8: piRelayService 429 & storyAudio logging + server.js wiring ─

await test('piRelayService logs structured warnings on max_concurrent and hourly_budget 429 rejections', async () => {
  const warnings = [];
  const mockLogger = { warn: (msg, meta) => warnings.push({ msg, meta }) };
  let release;
  const gate = new Promise((r) => { release = r; });

  // 1. max_concurrent
  const hConc = createPiRelayHandlers({
    env: RELAY_ENV,
    logger: mockLogger,
    fetchImpl: async () => {
      await gate;
      return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('RIFF').buffer };
    }
  });
  const p1 = hConc.handleLocalTts({ body: { text: 'one' } }, mockRes());
  const p2 = hConc.handleLocalTts({ body: { text: 'two' } }, mockRes());
  const r3 = mockRes();
  await hConc.handleLocalTts({ body: { text: 'three' } }, r3);
  assert.equal(r3.statusCode, 429);
  release();
  await Promise.all([p1, p2]);
  assert.ok(warnings.some((w) =>
    w.meta?.event === 'pi_relay_rate_limited'
    && w.meta?.reason === 'max_concurrent'
    && w.meta?.inFlight === 2
    && w.meta?.usedThisHour === 2
  ));

  // 2. hourly_budget
  const budgetWarnings = [];
  const hBudget = createPiRelayHandlers({
    env: RELAY_ENV,
    logger: (payload) => { if (payload.severity === 'WARNING') budgetWarnings.push(payload); },
    now: () => 50000,
    fetchImpl: async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('RIFF').buffer })
  });
  for (let i = 0; i < 300; i++) {
    const r = mockRes();
    await hBudget.handleLocalTts({ body: { text: 'ok' } }, r);
    assert.equal(r.statusCode, 200);
  }
  const over = mockRes();
  await hBudget.handleLocalTts({ body: { text: 'over budget' } }, over);
  assert.equal(over.statusCode, 429);
  assert.ok(budgetWarnings.some((w) =>
    w.event === 'pi_relay_rate_limited'
    && w.reason === 'hourly_budget'
    && w.usedThisHour === 300
    && w.inFlight === 0
  ));
});

await test('piRelayService handleStoryAudio logs structured warnings on upstream errors without leaking text or token', async () => {
  const warnings = [];
  const mockLogger = { warn: (msg, meta) => warnings.push({ msg, meta }) };

  const h502 = createPiRelayHandlers({
    env: RELAY_ENV,
    logger: mockLogger,
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => 'bad gateway' })
  });
  const r1 = mockRes();
  await h502.handleStoryAudio({ body: { text: 'SECRET_STORY_CONTENT_XYZ' } }, r1);
  assert.deepEqual(r1.body, { status: 'off' });
  assert.ok(warnings.some((w) => w.meta?.event === 'pi_relay_story_audio_error' && w.meta?.status === 502 && w.meta?.reason === 'upstream_status'));

  const hThrow = createPiRelayHandlers({
    env: RELAY_ENV,
    logger: mockLogger,
    fetchImpl: async () => { throw new Error('connect ECONNREFUSED'); }
  });
  const r2 = mockRes();
  await hThrow.handleStoryAudio({ body: { text: 'SECRET_STORY_CONTENT_ABC' } }, r2);
  assert.deepEqual(r2.body, { status: 'off' });
  assert.ok(warnings.some((w) => w.meta?.event === 'pi_relay_story_audio_error' && w.meta?.reason === 'request_error'));

  const serialized = JSON.stringify(warnings);
  assert.ok(!serialized.includes('SECRET_STORY_CONTENT_XYZ'));
  assert.ok(!serialized.includes('SECRET_STORY_CONTENT_ABC'));
  assert.ok(!serialized.includes(TOKEN));

  // Verify server.js passes logger to createPiRelayHandlers and wires storyAudio.getStatus()
  const serverSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  assert.ok(serverSrc.includes('createPiRelayHandlers({ logger })'), 'server.js must pass logger to createPiRelayHandlers');
  assert.ok(serverSrc.includes('getStoryAudioStatus: () => storyAudio.getStatus()'), 'server.js must wire storyAudio.getStatus() into createLocalAiHandlers');
});

// ── Requirements 4, 5, 6: voice_extras.py telemetry, /health, & 500 alerts ──

await test('voice_extras.py emits structured JSON logs with lockWaitMs/renderMs, reports deep /health, logs 500 tracebacks, and alerts on 3 consecutive 500s', () => {
  const pyCheck = `
import io, json, os, stat, sys, tempfile, threading, time
import urllib.request, urllib.error
from http.server import ThreadingHTTPServer

root = os.getcwd()
sys.path.insert(0, os.path.join(root, "scratch", "fixtures", "voice_extras_stubs"))
sys.path.insert(0, os.path.join(root, "scripts", "pi", "voice-extras"))

tmp_dir = tempfile.mkdtemp(prefix="ve-telemetry-")
alert_log = os.path.join(tmp_dir, "alerts.log")
fake_alert = os.path.join(tmp_dir, "notify-pi-alert.sh")
with open(fake_alert, "w") as f:
    f.write("#!/usr/bin/env bash\\necho \\"$@\\" >> " + json.dumps(alert_log) + "\\nexit 0\\n")
os.chmod(fake_alert, 0o755)
os.environ["PI_ALERT_HELPER"] = fake_alert

import voice_extras as v

stdout_buf = io.StringIO()
stderr_buf = io.StringIO()
orig_stdout, orig_stderr = sys.stdout, sys.stderr
sys.stdout, sys.stderr = stdout_buf, stderr_buf

server = ThreadingHTTPServer(("127.0.0.1", 0), v.Handler)
port = server.server_address[1]
t = threading.Thread(target=server.serve_forever, daemon=True)
t.start()

def req(method, path, body=None, headers=None):
    hdrs = dict(headers or {})
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(r, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8")), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8")), dict(e.headers)

try:
    # 1. GET /health checks ffmpeg, modelsLoaded, consecutiveErrors, lockWaitMs
    st, h1, _ = req("GET", "/health", headers={"X-Request-Id": "req-health-1"})
    assert st == 200, st
    assert isinstance(h1["ffmpeg"], bool)
    assert isinstance(h1["modelsLoaded"], dict) and "kokoro" in h1["modelsLoaded"] and "moonshine" in h1["modelsLoaded"]
    assert h1["consecutiveErrors"] == 0
    assert "lockWaitMs" in h1 and "last" in h1["lockWaitMs"]

    # 2. POST /kokoro logs lockWaitMs, renderMs, requestId without logging spoken text
    st, k1, _ = req(
        "POST",
        "/kokoro",
        body=json.dumps({"text": "SECRET_SPOKEN_STORY_TEXT"}).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Request-Id": "req-kokoro-42"},
    )
    assert st == 200, st

    # 3. POST /moonshine (stubbed transcribe) logs lockWaitMs, renderMs, requestId
    orig_transcribe = v.transcribe
    v.transcribe = lambda raw: "SECRET_TRANSCRIPT_TEXT"
    st, m1, _ = req(
        "POST",
        "/moonshine",
        body=b"RAW_AUDIO_BYTES_SECRET",
        headers={"Content-Type": "audio/webm", "X-Request-Id": "req-moon-99"},
    )
    assert st == 200 and m1["text"] == "SECRET_TRANSCRIPT_TEXT"

    # 4. Three consecutive 500s log tracebacks, hide traceback in HTTP body, and trigger alert on 3rd
    def boom(_raw):
        raise RuntimeError("ONNX_LOAD_BOOM")
    v.transcribe = boom
    for i in range(1, 4):
        st, err_body, _ = req(
            "POST",
            "/moonshine",
            body=b"audio",
            headers={"Content-Type": "audio/webm", "X-Request-Id": f"req-err-{i}"},
        )
        assert st == 500, st
        assert "Traceback" not in json.dumps(err_body), "traceback must not leak in HTTP response"
        assert "ONNX_LOAD_BOOM" not in json.dumps(err_body), "raw exception must not leak in HTTP response"

    # 5. /health reflects consecutiveErrors == 3 and modelsLoaded.kokoro == True
    st, h2, _ = req("GET", "/health")
    assert h2["consecutiveErrors"] == 3, h2
    assert h2["modelsLoaded"]["kokoro"] is True, h2
    assert h2["lockWaitMs"]["samples"] >= 2, h2

    # 6. Subsequent success resets consecutiveErrors to 0
    v.transcribe = lambda raw: "ok"
    st, _, _ = req("POST", "/moonshine", body=b"audio", headers={"Content-Type": "audio/webm"})
    assert st == 200
    st, h3, _ = req("GET", "/health")
    assert h3["consecutiveErrors"] == 0, h3
finally:
    server.shutdown()
    server.server_close()
    sys.stdout, sys.stderr = orig_stdout, orig_stderr

stdout_lines = [json.loads(line) for line in stdout_buf.getvalue().splitlines() if line.strip()]
stderr_lines = [json.loads(line) for line in stderr_buf.getvalue().splitlines() if line.strip()]

kokoro_log = [e for e in stdout_lines if e.get("event") == "voice_extras_request" and e.get("path") == "/kokoro"]
assert len(kokoro_log) == 1 and kokoro_log[0]["requestId"] == "req-kokoro-42"
assert isinstance(kokoro_log[0]["lockWaitMs"], (int, float))
assert isinstance(kokoro_log[0]["renderMs"], (int, float))

moon_log = [e for e in stdout_lines if e.get("event") == "voice_extras_request" and e.get("path") == "/moonshine" and e.get("requestId") == "req-moon-99"]
assert len(moon_log) == 1
assert isinstance(moon_log[0]["lockWaitMs"], (int, float))
assert isinstance(moon_log[0]["renderMs"], (int, float))

err_logs = [e for e in stderr_lines if e.get("event") == "voice_extras_error"]
assert len(err_logs) == 3, len(err_logs)
assert all("Traceback" in e.get("traceback", "") and "ONNX_LOAD_BOOM" in e.get("traceback", "") for e in err_logs)

all_log_text = stdout_buf.getvalue() + stderr_buf.getvalue()
assert "SECRET_SPOKEN_STORY_TEXT" not in all_log_text
assert "SECRET_TRANSCRIPT_TEXT" not in all_log_text
assert "RAW_AUDIO_BYTES_SECRET" not in all_log_text

assert os.path.exists(alert_log), "notify-pi-alert.sh was not invoked after 3 consecutive 500s"
alert_invocations = [l for l in open(alert_log).read().splitlines() if l.strip()]
assert len(alert_invocations) == 1, f"expected 1 alert invocation, got {alert_invocations}"
assert "--key voice-extras-500" in alert_invocations[0]
assert "--cooldown" in alert_invocations[0]
print("PY_TELEMETRY_OK")
`;
  const res = spawnSync('python3', ['-I', '-c', pyCheck], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout.includes('PY_TELEMETRY_OK')) {
    throw new Error(`Python voice_extras telemetry check failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  }
});

if (failures) {
  console.error(`\n❌ ${failures} deep health / queue / Pi telemetry check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All deep health validation, queue snapshot, and Pi telemetry checks passed');
