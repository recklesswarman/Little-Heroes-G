// End-to-end verification for structured usage logs and threshold ntfy alerts across all 5 runtimes:
// 1. Shared Gemini usage logger (storyEngine, Express chat, Rex multi-round agent, Cloud Functions sources)
// 2. Python AGY rex_companion.py per-turn usage + budget stop-reason structured logs
// 3. Cloudflare Worker HTTP 429 rate_limited logs, daily UTC counter, remaining headers, 70%/90% warnings + alerts
// 4. Firestore sync 750 KB / 850 KB size guard + resource-exhausted quota cooldown logs & throttled ntfy alerts
// 5. Firebase Storage upload failure telemetry & throttled ntfy alerts (15-min cooldown, closed whitelist, no PII)

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { makeGeminiGenerate } from '../shared/storyEngine/gemini.js';
import { logGeminiUsage, extractGeminiUsage, startGeminiTimer } from '../shared/storyEngine/geminiUsage.js';
import { checkPictureWithGemini } from '../shared/storyEngine/picturePose.js';
import { runRexAgentTurn } from '../server/rexAgentService.js';
import { geminiKidFact } from '../server/fridgeExtrasService.js';
import { geminiMeaning } from '../server/dictionaryService.js';
import { attachGeminiLiveWebSocket, getGeminiLiveStreamStats, resetGeminiLiveStreamStats } from '../server/geminiService.js';
import { createStoryIllustrationHandler, getImageGenStats, resetImageGenStats, clearImageGenCache } from '../server/imageGenService.js';
import { buildNtfyRequest, NTFY_EVENT_KINDS } from '../src/services/ntfyEvents.js';
import { createNotifyHandler, handleNotifyRequest } from '../server/ntfyService.js';
import { sendThrottledOpsAlert, resetOpsAlertCooldowns } from '../src/services/parentNotifyService.js';
import worker, { DailyImageCounter, recordDailyImageUsage, dispatchWorkerQuotaAlert } from '../cloudflare-worker/worker.js';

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

function captureConsole(fn) {
  const logs = [];
  const warns = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  console.log = (...args) => logs.push(args.map(String).join(' '));
  console.warn = (...args) => warns.push(args.map(String).join(' '));
  const captureWrite = (chunk, encoding, cb) => {
    const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of str.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) logs.push(trimmed);
    }
    if (typeof encoding === 'function') encoding();
    else if (typeof cb === 'function') cb();
    return true;
  };
  process.stdout.write = captureWrite;
  process.stderr.write = captureWrite;
  const restore = () => {
    console.log = origLog;
    console.warn = origWarn;
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
  };
  return Promise.resolve()
    .then(fn)
    .then(
      (res) => { restore(); return { res, logs, warns }; },
      (err) => { restore(); throw err; }
    );
}

function parseJsonLines(lines) {
  const out = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object') out.push(obj);
    } catch {
      // ignore non-JSON log lines
    }
  }
  return out;
}

console.log('🧪 Structured usage logs & threshold ntfy alerts');

// ── 1. Shared Gemini usage logger & storyEngine / Express / Rex agent ────────
await test('shared/storyEngine/geminiUsage logs token counts without PII or prompt text', async () => {
  const sampleResponse = {
    text: 'Secret child conversation text that must never be logged',
    usageMetadata: {
      promptTokenCount: 120,
      candidatesTokenCount: 45,
      thoughtsTokenCount: 12,
      totalTokenCount: 177
    },
    candidates: [{ finishReason: 'STOP' }]
  };
  const extracted = extractGeminiUsage(sampleResponse);
  assert.equal(extracted.promptTokenCount, 120);
  assert.equal(extracted.candidatesTokenCount, 45);
  assert.equal(extracted.thoughtsTokenCount, 12);
  assert.equal(extracted.totalTokenCount, 177);
  assert.equal(extracted.finishReason, 'STOP');

  const { logs } = await captureConsole(() => {
    logGeminiUsage({ feature: 'story_engine', model: 'gemini-3.7-flash', response: sampleResponse, extra: { json: true } });
  });
  const parsed = parseJsonLines(logs);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].event, 'gemini_usage');
  assert.equal(parsed[0].feature, 'story_engine');
  assert.equal(parsed[0].model, 'gemini-3.7-flash');
  assert.equal(parsed[0].promptTokenCount, 120);
  assert.equal(parsed[0].candidatesTokenCount, 45);
  assert.equal(parsed[0].thoughtsTokenCount, 12);
  assert.ok(!logs[0].includes('Secret child conversation'), 'reply text must not appear in usage log');
});

await test('shared/storyEngine/gemini.js emits structured usage log on story chapter generation', async () => {
  const fakeAi = {
    models: {
      generateContent: async () => ({
        text: '{"chapter":"Once upon a time"}',
        usageMetadata: { promptTokenCount: 310, candidatesTokenCount: 220, thoughtsTokenCount: 0, totalTokenCount: 530 },
        candidates: [{ finishReason: 'STOP' }]
      })
    }
  };
  const generate = makeGeminiGenerate(fakeAi, { model: 'gemini-3.7-flash' });
  const { logs } = await captureConsole(() => generate('Write a bedtime story about Leo', { json: true }));
  const events = parseJsonLines(logs).filter((e) => e.event === 'gemini_usage');
  assert.equal(events.length, 1);
  assert.equal(events[0].feature, 'story_engine');
  assert.equal(events[0].model, 'gemini-3.7-flash');
  assert.equal(events[0].promptTokenCount, 310);
  assert.equal(events[0].candidatesTokenCount, 220);
  assert.equal(events[0].thoughtsTokenCount, 0);
  assert.ok(!logs.join('\n').includes('Leo'), 'prompt text must not appear in usage log');
});

await test('server/rexAgentService.js emits structured usage log for every round of a multi-round turn', async () => {
  let callIndex = 0;
  const fakeAi = {
    models: {
      generateContent: async () => {
        callIndex++;
        if (callIndex === 1) {
          return {
            functionCalls: [{ id: 'c1', name: 'get_hero_status', args: {} }],
            candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { name: 'get_hero_status', args: {} } }] } }],
            usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 30, thoughtsTokenCount: 15, totalTokenCount: 245 }
          };
        }
        return {
          text: 'Great job brushing your teeth!',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 260, candidatesTokenCount: 40, thoughtsTokenCount: 10, totalTokenCount: 310 }
        };
      }
    }
  };
  const { res, logs } = await captureConsole(() => runRexAgentTurn({
    ai: fakeAi,
    model: 'gemini-3.7-flash',
    systemInstruction: 'You are Rex',
    message: 'How many stars do I have?',
    context: { hero: { name: 'Maya', points: 50 } }
  }));
  assert.equal(res.reply, 'Great job brushing your teeth!');
  const events = parseJsonLines(logs).filter((e) => e.event === 'gemini_usage');
  assert.equal(events.length, 2, 'each round must emit a structured usage log');
  assert.equal(events[0].feature, 'rex_agent');
  assert.equal(events[0].round, 0);
  assert.equal(events[0].promptTokenCount, 200);
  assert.equal(events[0].thoughtsTokenCount, 15);
  assert.equal(events[1].round, 1);
  assert.equal(events[1].candidatesTokenCount, 40);
  assert.ok(!logs.join('\n').includes('How many stars'), 'child message must not appear in logs');
});

await test('server/geminiService.js and functions/src/{subagents,parentPortal,petCompanion}.ts wire logGeminiUsage and latencyMs', () => {
  const expressChat = readFileSync('server/geminiService.js', 'utf8');
  const subagents = readFileSync('functions/src/subagents.ts', 'utf8');
  const parentPortal = readFileSync('functions/src/parentPortal.ts', 'utf8');
  const petCompanion = readFileSync('functions/src/petCompanion.ts', 'utf8');
  assert.ok(expressChat.includes("feature: 'express_chat'"), 'express_chat usage log wired');
  assert.ok(expressChat.includes('startGeminiTimer'), 'express_chat records latencyMs');
  assert.ok(subagents.includes('feature: "subagent_chore_verification"'), 'subagent_chore_verification wired');
  assert.ok(subagents.includes('feature: "subagent_micro_quests"'), 'subagent_micro_quests wired');
  assert.ok(subagents.includes('startGeminiTimer'), 'subagents record latencyMs');
  assert.ok(parentPortal.includes('feature: "parent_insights"'), 'parent_insights wired');
  assert.ok(parentPortal.includes('startGeminiTimer'), 'parent_insights records latencyMs');
  assert.ok(petCompanion.includes('feature: "pet_companion"'), 'petCompanion emits canonical gemini_usage');
  assert.ok(petCompanion.includes('guardReason:'), 'petCompanion includes guardReason');
  assert.ok(petCompanion.includes('logInfo("chat_reply_diagnostics"'), 'petCompanion preserves chat_reply_diagnostics');
});

await test('logGeminiUsage elevates severity to WARNING on safety blocks, truncation, budget breaches, and fallbacks', async () => {
  let tick = 1000;
  const elapsed = startGeminiTimer(() => {
    const val = tick;
    tick += 47;
    return val;
  });
  assert.equal(elapsed(), 47);

  const { logs } = await captureConsole(() => {
    logGeminiUsage({
      feature: 'test_ok',
      model: 'gemini-3.7-flash',
      response: { usageMetadata: { totalTokenCount: 10 }, candidates: [{ finishReason: 'STOP' }] },
      latencyMs: 47,
      outcome: 'ok',
      fallbackUsed: false
    });
    logGeminiUsage({
      feature: 'test_block',
      model: 'gemini-3.7-flash',
      response: { promptFeedback: { blockReason: 'SAFETY' } },
      latencyMs: 12
    });
    for (const finishReason of ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'MAX_TOKENS']) {
      logGeminiUsage({
        feature: 'test_finish',
        model: 'gemini-3.7-flash',
        response: { candidates: [{ finishReason }] },
        latencyMs: 15
      });
    }
    logGeminiUsage({
      feature: 'test_budget',
      model: 'gemini-3.7-flash',
      response: { candidates: [{ finishReason: 'STOP' }] },
      latencyMs: 20,
      extra: { budgetExceeded: true }
    });
    logGeminiUsage({
      feature: 'test_fallback',
      model: 'gemini-3.7-flash',
      response: null,
      latencyMs: 30,
      outcome: 'error',
      fallbackUsed: true,
      errorCode: 503
    });
  });

  const events = parseJsonLines(logs);
  assert.equal(events.length, 10);
  assert.equal(events[0].severity, 'INFO');
  assert.equal(events[0].latencyMs, 47);
  assert.equal(events[0].outcome, 'ok');
  assert.equal(events[0].fallbackUsed, false);
  for (let i = 1; i < events.length; i += 1) {
    assert.equal(events[i].severity, 'WARNING', `event #${i} (${events[i].feature}/${events[i].finishReason || events[i].blockReason}) must be WARNING`);
  }
  assert.equal(events[9].errorCode, '503');
  assert.equal(events[9].fallbackUsed, true);
});

await test('fridgeExtrasService, dictionaryService, and picturePose emit canonical gemini_usage with latencyMs and fallback WARNINGs without PII', async () => {
  const fakeAiOk = {
    models: {
      generateContent: async () => ({
        text: 'On this day in 1969, astronauts took their first steps on the Moon!',
        usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 14, thoughtsTokenCount: 0, totalTokenCount: 54 },
        candidates: [{ finishReason: 'STOP' }]
      })
    }
  };
  const fakeAiEmpty = {
    models: {
      generateContent: async () => ({
        text: 'NONE',
        usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 2, thoughtsTokenCount: 0, totalTokenCount: 32 },
        candidates: [{ finishReason: 'STOP' }]
      })
    }
  };
  const fakeAiPose = {
    models: {
      generateContent: async () => ({
        text: '{"characters":2,"standingFacingViewer":false,"hasLettering":false,"hasPinkOrPurple":false,"petColour":"green","hasAnimal":true}',
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 28, thoughtsTokenCount: 0, totalTokenCount: 178 },
        candidates: [{ finishReason: 'STOP' }]
      })
    }
  };
  const fakeAiPoseErr = {
    models: {
      generateContent: async () => {
        const e = new Error('Quota exceeded');
        e.status = 429;
        throw e;
      }
    }
  };
  const tinyPng = 'data:image/png;base64,' + Buffer.from('SECRET_IMAGE_BYTES_XYZ').toString('base64');

  const { logs } = await captureConsole(async () => {
    await geminiKidFact([{ year: 1969, text: 'Apollo 11 landed on the Moon with SecretKidName' }], {
      getClient: async () => fakeAiOk,
      env: { GEMINI_API_KEY: 'test-key' }
    });
    await geminiKidFact([{ year: 1969, text: 'Apollo 11' }], {
      getClient: async () => fakeAiEmpty,
      env: { GEMINI_API_KEY: 'test-key' }
    });
    await geminiMeaning('turtle', {
      getClient: async () => ({
        models: {
          generateContent: async () => ({
            text: 'A gentle animal with a hard shell on its back.',
            usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 12, thoughtsTokenCount: 0, totalTokenCount: 37 },
            candidates: [{ finishReason: 'STOP' }]
          })
        }
      }),
      env: { GEMINI_API_KEY: 'test-key' }
    });
    await geminiMeaning('secretword', {
      getClient: async () => fakeAiEmpty,
      env: { GEMINI_API_KEY: 'test-key' }
    });
    await checkPictureWithGemini(fakeAiPose, tinyPng);
    await checkPictureWithGemini(fakeAiPoseErr, tinyPng);
  });

  const events = parseJsonLines(logs).filter((e) => e.event === 'gemini_usage');
  assert.equal(events.length, 6);
  assert.equal(events[0].feature, 'fridge_extras');
  assert.equal(events[0].severity, 'INFO');
  assert.equal(typeof events[0].latencyMs, 'number');
  assert.equal(events[1].feature, 'fridge_extras');
  assert.equal(events[1].severity, 'WARNING');
  assert.equal(events[1].fallbackUsed, true);

  assert.equal(events[2].feature, 'dictionary_define');
  assert.equal(events[2].severity, 'INFO');
  assert.equal(events[2].fallbackUsed, false);
  assert.equal(events[3].feature, 'dictionary_define');
  assert.equal(events[3].severity, 'WARNING');
  assert.equal(events[3].fallbackUsed, true);

  assert.equal(events[4].feature, 'picture_pose_check');
  assert.equal(events[4].severity, 'INFO');
  assert.equal(events[4].totalTokenCount, 178);
  assert.equal(events[5].feature, 'picture_pose_check');
  assert.equal(events[5].severity, 'WARNING');
  assert.equal(events[5].fallbackUsed, true);
  assert.equal(events[5].errorCode, 'model-error:429');

  const rawJoined = logs.join('\n');
  for (const secret of ['SecretKidName', 'secretword', 'SECRET_IMAGE_BYTES_XYZ', 'hard shell']) {
    assert.ok(!rawJoined.includes(secret), `PII/content leaked into telemetry: ${secret}`);
  }
});

await test('Gemini Live WebSocket accumulates tokens and audio bytes on ws_close and wsStreamStats without logging audio', async () => {
  resetGeminiLiveStreamStats();
  const wsLogs = [];
  const customLogger = {
    log: (line) => wsLogs.push(line),
    warn: (line) => wsLogs.push(line),
    error: (line) => wsLogs.push(line)
  };
  let capturedCallbacks = null;
  const fakeHttpServer = new EventEmitter();
  class FakeWss extends EventEmitter {
    handleUpgrade(_req, _sock, _head, cb) { cb(); }
  }
  const wss = attachGeminiLiveWebSocket(fakeHttpServer, {
    WebSocketServer: FakeWss,
    logger: customLogger,
    heartbeatIntervalMs: 60_000,
    getGeminiClientFn: async () => ({ live: {} }),
    connectRexLiveFn: async (_ai, { callbacks }) => {
      capturedCallbacks = callbacks;
      return {
        model: 'gemini-live-2.5-flash-native-audio',
        features: { affectiveDialog: true, proactiveAudio: true },
        session: {
          sendRealtimeInput: () => {},
          close: () => {}
        }
      };
    }
  });

  const clientWs = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    send: () => {},
    close: () => {}
  });
  wss.emit('connection', clientWs, { url: '/api/gemini/live?pet=rex', headers: { host: 'localhost' } });
  await new Promise((r) => setTimeout(r, 20));

  // Stream 32,000 bytes (1.00s at 16kHz 16-bit mono) input PCM and 48,000 bytes (1.00s at 24kHz 16-bit mono) output PCM
  const inAudioB64 = Buffer.alloc(32_000, 0x11).toString('base64');
  const outAudioB64 = Buffer.alloc(48_000, 0x22).toString('base64');
  clientWs.emit('message', Buffer.from(JSON.stringify({ audio: inAudioB64 })));
  capturedCallbacks.onmessage({
    usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 60, totalTokenCount: 210 },
    serverContent: { modelTurn: { parts: [{ inlineData: { data: outAudioB64 } }] } }
  });
  capturedCallbacks.onmessage({
    usageMetadata: { promptTokenCount: 50, responseTokenCount: 40, totalTokenCount: 90 }
  });
  clientWs.emit('close', 1000, 'done');

  const closeEvent = parseJsonLines(wsLogs).find((e) => e.event === 'ws_close');
  assert.ok(closeEvent, 'ws_close event emitted');
  assert.equal(closeEvent.promptTokenCount, 200);
  assert.equal(closeEvent.candidatesTokenCount, 100);
  assert.equal(closeEvent.totalTokenCount, 300);
  assert.equal(closeEvent.audioInputBytes, 32_000);
  assert.equal(closeEvent.audioOutputBytes, 48_000);
  assert.equal(closeEvent.estimatedAudioSeconds, 2);
  assert.ok(!wsLogs.join('\n').includes(inAudioB64.slice(0, 32)), 'raw audio payload must never appear in ws logs');

  const stats = getGeminiLiveStreamStats();
  assert.equal(stats.totalPromptTokens, 200);
  assert.equal(stats.totalCandidatesTokens, 100);
  assert.equal(stats.totalTokens, 300);
  assert.equal(stats.totalAudioInputBytes, 32_000);
  assert.equal(stats.totalAudioOutputBytes, 48_000);
  assert.equal(stats.totalEstimatedAudioSeconds, 2);
});

await test('imageGenService emits image_generation_outcome for worker_success, cache_hit, and svg_fallback (WARNING) without PII', async () => {
  resetImageGenStats();
  clearImageGenCache();
  const emitted = [];
  const spyLogger = {
    info: (msg, fields) => emitted.push({ severity: 'INFO', msg, ...fields }),
    warn: (msg, fields) => emitted.push({ severity: 'WARNING', msg, ...fields }),
    error: (msg, fields) => emitted.push({ severity: 'ERROR', msg, ...fields })
  };
  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  // 1. Worker success
  const okHandler = createStoryIllustrationHandler({
    env: { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    logger: spyLogger,
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ dataUri: 'data:image/png;base64,SECRET_WORKER_PNG' })
    })
  });
  const reqBase = {
    ip: '127.0.0.99',
    headers: {},
    imageAuth: { uid: 'usage-log-test-user' },
    body: {
      sessionId: 'sess_img_1',
      chapterNumber: 1,
      chapterText: 'SecretHeroName walked through the forest.',
      heroName: 'SecretHeroName',
      prompt: 'Super secret child illustration prompt'
    }
  };
  await okHandler(reqBase, makeRes());
  // 2. Cache hit on identical request
  await okHandler(reqBase, makeRes());

  // 3. SVG fallback when worker fails
  const fbHandler = createStoryIllustrationHandler({
    env: { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    logger: spyLogger,
    fetchImpl: async () => ({ ok: false, status: 503, headers: { get: () => '' } })
  });
  await fbHandler({
    ...reqBase,
    body: { ...reqBase.body, sessionId: 'sess_img_2' }
  }, makeRes());

  const outcomes = emitted.filter((e) => e.event === 'image_generation_outcome');
  assert.equal(outcomes.length, 3);
  assert.equal(outcomes[0].outcome, 'worker_success');
  assert.equal(outcomes[0].severity, 'INFO');
  assert.equal(outcomes[0].fallbackUsed, false);
  assert.equal(typeof outcomes[0].latencyMs, 'number');

  assert.equal(outcomes[1].outcome, 'cache_hit');
  assert.equal(outcomes[1].severity, 'INFO');
  assert.equal(outcomes[1].fallbackUsed, false);

  assert.equal(outcomes[2].outcome, 'svg_fallback');
  assert.equal(outcomes[2].severity, 'WARNING');
  assert.equal(outcomes[2].fallbackUsed, true);
  assert.equal(outcomes[2].provider, 'storybook-procedural-fallback');

  const stats = getImageGenStats();
  assert.equal(stats.worker_success, 1);
  assert.equal(stats.cache_hit, 1);
  assert.equal(stats.svg_fallback, 1);

  const raw = JSON.stringify(outcomes);
  for (const secret of ['SecretHeroName', 'Super secret child illustration prompt', 'SECRET_WORKER_PNG']) {
    assert.ok(!raw.includes(secret), `Sensitive field leaked in image_generation_outcome: ${secret}`);
  }
});

// ── 2. Python AGY per-turn token usage & budget stop-reason logs ─────────────
await test('little-heroes-agy-service/agents/rex_companion.py emits JSON usage & budget stop-reason logs', () => {
  const pyCode = `
import asyncio, enum, json, sys, types
sys.path.insert(0, 'little-heroes-agy-service')

# Stub external dependencies not installed in CI sandbox
class StopReason(enum.Enum):
    END_TURN = 'END_TURN'
    MAX_MODEL_CALLS_EXCEEDED = 'MAX_MODEL_CALLS_EXCEEDED'
    MAX_TOOL_CALLS_EXCEEDED = 'MAX_TOOL_CALLS_EXCEEDED'
    MAX_INPUT_TOKENS_EXCEEDED = 'MAX_INPUT_TOKENS_EXCEEDED'
    MAX_OUTPUT_TOKENS_EXCEEDED = 'MAX_OUTPUT_TOKENS_EXCEEDED'
    MAX_TOTAL_TOKENS_EXCEEDED = 'MAX_TOTAL_TOKENS_EXCEEDED'

class FakeUsage:
    def __init__(self, p, c, t, tot):
        self.prompt_token_count = p
        self.candidates_token_count = c
        self.thoughts_token_count = t
        self.total_token_count = tot

class FakeResponse:
    def __init__(self, stop_reason, usage):
        self.stop_reason = stop_reason
        self.usage = usage
    async def structured_output(self):
        return {'reply': 'Rawr!', 'emotion': 'happy', 'voice_tone': 'energetic'}
    async def text(self):
        return 'Rawr!'

responses = [
    FakeResponse(StopReason.END_TURN, FakeUsage(111, 22, 5, 138)),
    FakeResponse(StopReason.MAX_TOTAL_TOKENS_EXCEEDED, FakeUsage(500, 100, 50, 650)),
]

class FakeAgent:
    def __init__(self, cfg):
        self.conversation_id = 'conv_1'
    async def __aenter__(self):
        return self
    async def __aexit__(self, *a):
        return False
    async def chat(self, inp):
        return responses.pop(0)

class FakeConfig:
    def __init__(self, **kw):
        self.model = kw.get('model', 'gemini-3.8-flash')

class FakeTypes:
    StopReason = StopReason
    def __getattr__(self, name):
        return lambda *a, **kw: kw

google_mod = types.ModuleType('google')
agy_mod = types.ModuleType('google.antigravity')
agy_types = FakeTypes()
agy_mod.Agent = FakeAgent
agy_mod.LocalAgentConfig = FakeConfig
agy_mod.types = agy_types
google_mod.antigravity = agy_mod
sys.modules['google'] = google_mod
sys.modules['google.antigravity'] = agy_mod

# Stub agents package + subagent modules so rex_companion imports cleanly without triggering agents/__init__.py
agents_pkg = types.ModuleType('agents')
agents_pkg.__path__ = ['little-heroes-agy-service/agents']
sys.modules['agents'] = agents_pkg
for name in ['agents.battle_coach', 'agents.quest_guide', 'agents.bedtime_narrator']:
    m = types.ModuleType(name)
    setattr(m, 'subagent_' + name.split('.')[-1], object())
    sys.modules[name] = m

async def _noop_async(*a, **k):
    return None

async def _empty_dict_async(*a, **k):
    return {}

async def _run_exec(fn, *a, **k):
    return fn(*a, **k)

pers = types.ModuleType('persistence')
pers.load_conversation_id = lambda *a, **k: None
pers.load_conversation_id_async = _noop_async
pers.save_conversation_id = lambda *a, **k: None
pers.save_conversation_id_async = _noop_async
pers.load_rex_memory = lambda *a, **k: {}
pers.load_rex_memory_async = _empty_dict_async
async def _empty_state_async(*a, **k):
    return None, {}
pers.load_rex_state = lambda *a, **k: (None, {})
pers.load_rex_state_async = _empty_state_async
pers.save_rex_fact = lambda *a, **k: None
pers.save_rex_fact_async = _noop_async
pers.run_in_persistence_executor = _run_exec
pers.get_persistence_executor = lambda: None
pers.firestore_store = types.SimpleNamespace(
    save_conversation_id=pers.save_conversation_id,
    save_rex_fact=pers.save_rex_fact,
)
pers.validate_hero_id = lambda h: h
pers.validate_household_id = lambda h: h
pers.validate_uid = lambda u: u
sys.modules['persistence'] = pers

tools_mod = types.ModuleType('tools')
tools_mod.ALL_REX_TOOLS = []
tools_mod.request_state = types.SimpleNamespace(seed=lambda *a, **k: None, clear=lambda *a, **k: None)
sys.modules['tools'] = tools_mod

class FakeRexAgentResponse:
    def __init__(self, reply='', emotion='excited', voice_tone='energetic', parent_note=None, **kw):
        self.reply = reply
        self.emotion = emotion
        self.voice_tone = voice_tone
        self.parent_note = parent_note
        for k, v in kw.items():
            setattr(self, k, v)
    def model_copy(self):
        return FakeRexAgentResponse(**self.__dict__)

schemas_mod = types.ModuleType('schemas')
schemas_mod.RexAgentResponse = FakeRexAgentResponse
sys.modules['schemas'] = schemas_mod

import importlib
rc = importlib.import_module('agents.rex_companion')

async def main():
    await rc._run_rex_turn('My secret child message', 'hero_1', 'HH1', {}, {}, None)
    await rc._run_rex_turn('Another secret message', 'hero_1', 'HH1', {}, {}, None)

asyncio.run(main())
`;
  const proc = spawnSync('python3', ['-c', pyCode], { encoding: 'utf8' });
  assert.equal(proc.status, 0, `Python AGY test failed: ${proc.stderr}`);
  const events = parseJsonLines(proc.stdout.split('\n')).filter((e) => e.event === 'gemini_usage');
  assert.equal(events.length, 2, 'both normal and budget-stop turns must log usage');
  assert.equal(events[0].runtime, 'python_agy');
  assert.equal(events[0].feature, 'rex_companion_agy');
  assert.equal(events[0].promptTokenCount, 111);
  assert.equal(events[0].candidatesTokenCount, 22);
  assert.equal(events[0].thoughtsTokenCount, 5);
  assert.equal(events[0].stopReason, 'END_TURN');
  assert.equal(events[0].budgetExceeded, false);
  assert.equal(events[0].severity, 'INFO');
  assert.equal(typeof events[0].latencyMs, 'number');
  assert.equal(events[0].fallbackUsed, false);
  assert.equal(events[1].stopReason, 'MAX_TOTAL_TOKENS_EXCEEDED');
  assert.equal(events[1].budgetExceeded, true);
  assert.equal(events[1].severity, 'WARNING');
  assert.equal(events[1].fallbackUsed, true);
  assert.equal(typeof events[1].latencyMs, 'number');
  assert.equal(events[1].totalTokenCount, 650);
  assert.ok(!proc.stdout.includes('secret child message'), 'child text must never be logged');
});

// ── 3. Cloudflare Worker 429 logging + daily UTC counter + 70%/90% warnings ─
await test('Cloudflare Worker logs rate_limited on HTTP 429 without logging IP', async () => {
  const env = {
    RATE_LIMITER: { limit: async () => ({ success: false }) }
  };
  const req = new Request('https://w.example/generate', {
    method: 'POST',
    headers: {
      Origin: 'https://little-heroes-quest-8842.web.app',
      'CF-Connecting-IP': '203.0.113.42',
      'X-Image-Model': '@cf/black-forest-labs/flux-1-schnell'
    },
    body: '{}'
  });
  const { res, warns } = await captureConsole(() => worker.fetch(req, env));
  assert.equal(res.status, 429);
  const events = parseJsonLines(warns).filter((e) => e.event === 'rate_limited');
  assert.equal(events.length, 1);
  assert.equal(events[0].route, '/generate');
  assert.equal(events[0].model, '@cf/black-forest-labs/flux-1-schnell');
  assert.ok(!warns.join('\n').includes('203.0.113.42'), 'raw IP must not appear in logs');
});

await test('Cloudflare Worker increments daily UTC counter, exposes quota headers, and warns/alerts at 70% & 90%', async () => {
  const storageMap = new Map();
  const fakeState = {
    storage: {
      get: async (k) => storageMap.get(k),
      put: async (k, v) => { storageMap.set(k, v); }
    }
  };
  const counterInstance = new DailyImageCounter(fakeState, {});
  const counterNamespace = {
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => counterInstance.fetch(new Request(url, init)) })
  };

  // Pre-seed count at 69 for today UTC so the next image crosses 70% (70/100)
  const today = new Date().toISOString().slice(0, 10);
  storageMap.set(`count:${today}`, 69);

  const png = new Uint8Array(4000);
  png[0] = 0x89; png[1] = 0x50;
  const b64 = Buffer.from(png).toString('base64');
  const fakeAI = { run: async () => ({ image: b64 }) };

  const alertCalls = [];
  const env = {
    AI: fakeAI,
    DAILY_IMAGE_COUNTER: counterNamespace,
    NTFY_URL: 'https://ntfy.example.ts.net',
    NTFY_TOPIC: 'little-heroes',
    NTFY_TOKEN: 'tk_test'
  };

  const makeReq = () => new Request('https://w.example/generate?syncQuota=1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://little-heroes-quest-8842.web.app' },
    body: JSON.stringify({ prompt: 'a friendly dinosaur in a sunny garden', format: 'json' })
  });

  // 70th image -> crosses 70%
  const { res: res70, logs: logs70, warns: warns70 } = await captureConsole(async () => {
    const u = await worker.fetch(makeReq(), env);
    return u;
  });
  assert.equal(res70.status, 200);
  assert.equal(res70.headers.get('X-Daily-Image-Limit'), '100');
  assert.equal(res70.headers.get('X-Daily-Image-Count'), '70');
  assert.equal(res70.headers.get('X-Daily-Image-Remaining'), '30');

  const genEvents70 = parseJsonLines(logs70).filter((e) => e.event === 'image_generated');
  assert.equal(genEvents70.length, 1);
  assert.equal(genEvents70[0].dailyCount, 70);
  assert.equal(genEvents70[0].dailyRemaining, 30);

  const warnEvents70 = parseJsonLines(warns70).filter((e) => e.event === 'daily_image_quota_warning');
  assert.equal(warnEvents70.length, 1);
  assert.equal(warnEvents70[0].thresholdPct, 70);

  // Verify dispatchWorkerQuotaAlert sends whitelisted payload without prompt/image data
  const usage90 = await (async () => {
    storageMap.set(`count:${today}`, 89);
    const { res: u, warns: w90 } = await captureConsole(() => recordDailyImageUsage(env, { model: 'flux', route: '/generate' }));
    const warnEvents90 = parseJsonLines(w90).filter((e) => e.event === 'daily_image_quota_warning');
    assert.equal(warnEvents90.length, 1);
    assert.equal(warnEvents90[0].thresholdPct, 90);
    assert.equal(u.count, 90);
    assert.equal(u.remaining, 10);
    return u;
  })();

  const dispatched = await dispatchWorkerQuotaAlert(env, usage90, {
    fetchImpl: async (url, init) => {
      alertCalls.push({ url, init });
      return { ok: true, status: 200 };
    }
  });
  assert.equal(dispatched, true);
  assert.equal(alertCalls.length, 1);
  assert.equal(alertCalls[0].url, 'https://ntfy.example.ts.net/little-heroes-ops');
  assert.ok(alertCalls[0].init.body.includes('90/100 daily images (90%)'));
  assert.ok(!alertCalls[0].init.body.includes('dinosaur'), 'prompt text must never be in alert');
});

await test('Cloudflare Worker offloads daily quota writes and alerts to ctx.waitUntil on generate and edit routes', async () => {
  const DO_DELAY_MS = 120;
  const storageMap = new Map();
  const fakeState = {
    storage: {
      get: async (k) => storageMap.get(k),
      put: async (k, v) => { storageMap.set(k, v); }
    }
  };
  const counterInstance = new DailyImageCounter(fakeState, {});
  let doCompleted = false;
  let shouldFailDo = false;
  const delayedCounterNamespace = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (url, init) => {
        await new Promise((r) => setTimeout(r, DO_DELAY_MS));
        if (shouldFailDo) {
          doCompleted = true;
          throw new Error('simulated DO failure');
        }
        const resp = await counterInstance.fetch(new Request(url, init));
        doCompleted = true;
        return resp;
      }
    })
  };

  const today = new Date().toISOString().slice(0, 10);
  const png = new Uint8Array(4000);
  png[0] = 0x89; png[1] = 0x50;
  const b64 = Buffer.from(png).toString('base64');
  const fakeAI = { run: async () => ({ image: b64 }) };

  const env = {
    AI: fakeAI,
    DAILY_IMAGE_COUNTER: delayedCounterNamespace,
    NTFY_URL: 'https://ntfy.example.ts.net',
    NTFY_TOPIC: 'little-heroes',
    NTFY_TOKEN: 'tk_test'
  };

  const origFetch = globalThis.fetch;
  const alertCalls = [];
  globalThis.fetch = async (url, init) => {
    alertCalls.push({ url: String(url), init });
    return { ok: true, status: 200 };
  };

  try {
    // 1. Generation route crossing 70%: resolves before DO finishes, then waitUntil completes count + warning + alert
    storageMap.set(`count:${today}`, 69);
    doCompleted = false;
    const genPromises = [];
    const genCtx = { waitUntil: (p) => genPromises.push(p) };
    const genReq = new Request('https://w.example/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://little-heroes-quest-8842.web.app',
        'X-Request-Id': 'req-gen-async-70'
      },
      body: JSON.stringify({ prompt: 'a happy dragon reading a book', format: 'json' })
    });

    const genStart = performance.now();
    const { res: genRes, logs: genLogs, warns: genWarns } = await captureConsole(async () => {
      const r = await worker.fetch(genReq, env, genCtx);
      const genLatencyMs = performance.now() - genStart;
      assert.equal(r.status, 200);
      assert.equal(doCompleted, false, 'generation route must return before delayed DO write completes');
      assert.ok(genLatencyMs < DO_DELAY_MS * 0.75, `expected async generation latency (${genLatencyMs.toFixed(1)}ms) < ${DO_DELAY_MS * 0.75}ms`);
      assert.equal(r.headers.get('X-Daily-Image-Count'), null, 'default async response omits X-Daily-Image-Count');
      assert.equal(genPromises.length, 1, 'generation route must schedule one waitUntil task');
      await Promise.all(genPromises);
      return { r, genLatencyMs };
    });

    assert.equal(doCompleted, true, 'DO write completes once waitUntil promise settles');
    assert.equal(storageMap.get(`count:${today}`), 70);
    const genQuotaLogs = parseJsonLines(genLogs).filter((e) => e.event === 'daily_image_quota_recorded');
    assert.equal(genQuotaLogs.length, 1);
    assert.equal(genQuotaLogs[0].requestId, 'req-gen-async-70');
    assert.ok(typeof genQuotaLogs[0].traceId === 'string' && genQuotaLogs[0].traceId.length === 32);
    assert.equal(genQuotaLogs[0].dailyCount, 70);
    assert.equal(genQuotaLogs[0].dailyLimit, 100);
    assert.equal(genQuotaLogs[0].dailyRemaining, 30);
    assert.equal(genQuotaLogs[0].utcDate, today);
    const genWarnEvents = parseJsonLines(genWarns).filter((e) => e.event === 'daily_image_quota_warning');
    assert.equal(genWarnEvents.length, 1);
    assert.equal(genWarnEvents[0].thresholdPct, 70);
    assert.equal(alertCalls.length, 1, '70% threshold alert must be dispatched inside waitUntil');
    assert.ok(alertCalls[0].init.body.includes('70/100 daily images (70%)'));

    // 2. Edit route crossing 90%: resolves before DO finishes, then waitUntil completes count + warning + alert
    storageMap.set(`count:${today}`, 89);
    doCompleted = false;
    const editPromises = [];
    const editCtx = { waitUntil: (p) => editPromises.push(p) };
    const editReq = new Request('https://w.example/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://little-heroes-quest-8842.web.app',
        'X-Request-Id': 'req-edit-async-90'
      },
      body: JSON.stringify({
        mode: 'edit',
        prompt: 'add a golden star hat',
        image: `data:image/png;base64,${b64}`,
        format: 'json'
      })
    });

    const editStart = performance.now();
    const { res: editRes, logs: editLogs, warns: editWarns } = await captureConsole(async () => {
      const r = await worker.fetch(editReq, env, editCtx);
      const editLatencyMs = performance.now() - editStart;
      assert.equal(r.status, 200);
      assert.equal(doCompleted, false, 'edit route must return before delayed DO write completes');
      assert.ok(editLatencyMs < DO_DELAY_MS * 0.75, `expected async edit latency (${editLatencyMs.toFixed(1)}ms) < ${DO_DELAY_MS * 0.75}ms`);
      assert.equal(r.headers.get('X-Daily-Image-Count'), null, 'default async edit response omits X-Daily-Image-Count');
      assert.equal(editPromises.length, 1, 'edit route must schedule one waitUntil task');
      await Promise.all(editPromises);
      return { r, editLatencyMs };
    });

    assert.equal(doCompleted, true, 'edit DO write completes once waitUntil promise settles');
    assert.equal(storageMap.get(`count:${today}`), 90);
    const editQuotaLogs = parseJsonLines(editLogs).filter((e) => e.event === 'daily_image_quota_recorded');
    assert.equal(editQuotaLogs.length, 1);
    assert.equal(editQuotaLogs[0].requestId, 'req-edit-async-90');
    assert.equal(editQuotaLogs[0].dailyCount, 90);
    assert.equal(editQuotaLogs[0].dailyRemaining, 10);
    const editWarnEvents = parseJsonLines(editWarns).filter((e) => e.event === 'daily_image_quota_warning');
    assert.equal(editWarnEvents.length, 1);
    assert.equal(editWarnEvents[0].thresholdPct, 90);
    assert.equal(alertCalls.length, 2, '90% threshold alert must be dispatched inside waitUntil');
    assert.ok(alertCalls[1].init.body.includes('90/100 daily images (90%)'));

    // 3. Opt-in synchronous mode via X-Quota-Sync: 1 header awaits the DO write (before-vs-after latency check)
    doCompleted = false;
    const syncStart = performance.now();
    const syncReq = new Request('https://w.example/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://little-heroes-quest-8842.web.app',
        'X-Quota-Sync': '1'
      },
      body: JSON.stringify({ prompt: 'a starry night sky', format: 'json' })
    });
    const { res: syncRes } = await captureConsole(() => worker.fetch(syncReq, env, { waitUntil: () => {} }));
    const syncLatencyMs = performance.now() - syncStart;
    assert.equal(syncRes.status, 200);
    assert.equal(doCompleted, true, 'X-Quota-Sync: 1 must await DO write');
    assert.equal(syncRes.headers.get('X-Daily-Image-Count'), '91');
    assert.ok(syncLatencyMs >= DO_DELAY_MS * 0.8, `expected sync latency (${syncLatencyMs.toFixed(1)}ms) >= ${DO_DELAY_MS * 0.8}ms`);
    assert.ok(genRes.genLatencyMs < syncLatencyMs && editRes.editLatencyMs < syncLatencyMs, 'async routes must be faster than sync quota write');

    // 4. Edge cases: omitted ctx and failing DO still return HTTP 200 immediately and log daily_counter_failed
    shouldFailDo = true;
    doCompleted = false;
    const failPromises = [];
    const { res: failRes, warns: failWarns } = await captureConsole(async () => {
      const r = await worker.fetch(
        new Request('https://w.example/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://little-heroes-quest-8842.web.app' },
          body: JSON.stringify({ prompt: 'a cheerful robot', format: 'json' })
        }),
        env,
        { waitUntil: (p) => failPromises.push(p) }
      );
      assert.equal(r.status, 200);
      assert.equal(doCompleted, false);
      await Promise.all(failPromises);
      return r;
    });
    assert.equal(failRes.status, 200);
    assert.ok(parseJsonLines(failWarns).some((e) => e.event === 'daily_counter_failed'), 'failing DO logs daily_counter_failed in background');

    // Omitted ctx without ?syncQuota=1 attaches .catch(() => {}) and returns 200 cleanly
    const { res: noCtxRes, warns: noCtxWarns } = await captureConsole(async () => {
      const r = await worker.fetch(
        new Request('https://w.example/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://little-heroes-quest-8842.web.app' },
          body: JSON.stringify({ prompt: 'a friendly whale', format: 'json' })
        }),
        env
      );
      await new Promise((resolve) => setTimeout(resolve, DO_DELAY_MS + 30));
      return r;
    });
    assert.equal(noCtxRes.status, 200);
    assert.ok(parseJsonLines(noCtxWarns).some((e) => e.event === 'daily_counter_failed'), 'omitted ctx background failure is handled cleanly');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ── 4. Closed NTFY_EVENTS whitelist & 15-minute cooldown throttling ──────────
await test('NTFY_EVENTS stays closed to arbitrary text and enforces >= 15-minute cooldown', async () => {
  for (const kind of ['firestore_size_warning', 'firestore_quota_cooldown', 'firebase_storage_fallback', 'ai_quota_warning']) {
    assert.ok(NTFY_EVENT_KINDS.includes(kind), `${kind} is whitelisted`);
    const built = buildNtfyRequest(kind, { kidName: 'HERO-1234', title: '860 KB (trimmed)' }, { url: 'https://ntfy.test', topic: 'ops' });
    // Household-level alerts never echo the sync code (the join credential), even if a caller passes it.
    const householdKind = kind.startsWith('firestore_');
    assert.ok(built && built.init.body.includes('HERO-1234') === !householdKind, `${kind}: ${built?.init.body}`);
  }
  assert.equal(buildNtfyRequest('arbitrary_custom_text', { title: 'spam' }, { url: 'https://ntfy.test', topic: 'ops' }), null);

  // Server /api/notify rejects unauthenticated callers (401) and unknown kinds for authenticated callers (400)
  let statusCode = 0;
  let bodyOut = null;
  await handleNotifyRequest(
    { body: { kind: 'not_whitelisted', title: 'hi' }, headers: {} },
    { status: (c) => ({ json: (b) => { statusCode = c; bodyOut = b; } }) }
  );
  assert.equal(statusCode, 401);
  assert.equal(bodyOut.ok, false);

  statusCode = 0;
  bodyOut = null;
  const authedNotify = createNotifyHandler({
    authorizeMember: async () => ({ ok: true, uid: 'member-uid', householdCode: 'TEST1234' })
  });
  await authedNotify(
    { body: { kind: 'not_whitelisted', title: 'hi' }, headers: {} },
    { status: (c) => ({ json: (b) => { statusCode = c; bodyOut = b; } }) }
  );
  assert.equal(statusCode, 400);
  assert.equal(bodyOut.ok, false);

  // Cooldown enforcement: even if caller passes cooldownMs=1000, minimum 15 min is enforced
  resetOpsAlertCooldowns();
  let sendCount = 0;
  const fakeSend = async () => { sendCount++; return 'server'; };
  const t0 = 1_700_000_000_000;
  const r1 = await sendThrottledOpsAlert('firestore_size_warning', { kidName: 'HH1', title: '860 KB' }, { now: t0, cooldownMs: 1000, sendImpl: fakeSend });
  const r2 = await sendThrottledOpsAlert('firestore_size_warning', { kidName: 'HH1', title: '860 KB' }, { now: t0 + 14 * 60 * 1000, cooldownMs: 1000, sendImpl: fakeSend });
  const r3 = await sendThrottledOpsAlert('firestore_size_warning', { kidName: 'HH1', title: '860 KB' }, { now: t0 + 15 * 60 * 1000 + 1, cooldownMs: 1000, sendImpl: fakeSend });
  assert.equal(r1.sent, true);
  assert.equal(r2.sent, false);
  assert.equal(r2.reason, 'cooldown');
  assert.equal(r3.sent, true);
  assert.equal(sendCount, 2);
});

// ── 5. Firestore sync 860 KB payload & resource-exhausted + Storage fallback ─
await test('firestoreSyncService logs 860 KB trim & resource-exhausted and sends one throttled ntfy alert each', async () => {
  // Stub global fetch so sendThrottledOpsAlert captures /api/notify dispatches cleanly
  const origFetch = globalThis.fetch;
  const ntfyCalls = [];
  globalThis.fetch = async (url, init) => {
    ntfyCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, sent: true }) };
  };

  try {
    resetOpsAlertCooldowns();
    const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
    firestoreSync.currentCode = 'HERO-TEST';

    // Simulate quota exhaustion twice within cooldown -> 2 structured logs, 1 ntfy alert
    const { warns: quotaWarns } = await captureConsole(async () => {
      firestoreSync.markQuotaExhausted({ code: 'resource-exhausted', message: 'Quota exceeded' }, 60_000);
      firestoreSync.markQuotaExhausted({ code: 'resource-exhausted', message: 'Quota exceeded' }, 60_000);
      await new Promise((r) => setTimeout(r, 20));
    });
    const quotaEvents = parseJsonLines(quotaWarns).filter((e) => e.event === 'firestore_quota_cooldown');
    assert.equal(quotaEvents.length, 2);
    assert.equal(quotaEvents[0].errorCode, 'resource-exhausted');
    assert.equal(quotaEvents[0].householdCode, 'HERO-TEST');
    const quotaAlerts = ntfyCalls.filter((c) => c.body?.kind === 'firestore_quota_cooldown');
    assert.equal(quotaAlerts.length, 1, 'only one quota alert within 15-min cooldown');

    // Simulate an 860 KB household payload through _doPush -> logs exact byte size, trims, sends 1 ntfy alert
    const origSetDoc = firestoreSync._setDoc;
    const origEnsureAuth = firestoreSync._ensureAuthReady;
    const origCurrentCode = firestoreSync.currentCode;
    const origIsQuota = firestoreSync.isQuotaExhausted;
    let writtenPayload = null;
    firestoreSync._setDoc = async (_ref, data) => { writtenPayload = data; };
    firestoreSync._ensureAuthReady = async () => {};
    firestoreSync.isQuotaExhausted = () => false;
    firestoreSync.currentCode = 'HERO-BIG';
    const { store } = await import('../src/state/store.js');
    const st = store.getState();
    const origSyncCode = st.household?.syncCode;
    const origCards = st.savedHeroCards;
    if (st.household) st.household.syncCode = 'HERO-BIG';
    st.savedHeroCards = [{ id: 'card_1', imageData: 'data:image/png;base64,' + 'A'.repeat(865_000) }];
    const { warns: sizeWarns } = await captureConsole(async () => {
      await firestoreSync._doPush();
      await firestoreSync._doPush();
      await new Promise((r) => setTimeout(r, 20));
    });
    if (st.household) st.household.syncCode = origSyncCode;
    st.savedHeroCards = origCards;
    firestoreSync._setDoc = origSetDoc;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync.currentCode = origCurrentCode;
    firestoreSync.isQuotaExhausted = origIsQuota;

    const sizeEvents = parseJsonLines(sizeWarns).filter((e) => e.event === 'firestore_payload_size_warning');
    assert.ok(sizeEvents.length >= 1, '860 KB payload emits structured size warning');
    assert.ok(sizeEvents[0].approxBytes > 850_000, 'approxBytes records > 850 KB');
    assert.equal(sizeEvents[0].trimmed, true, 'payload > 850 KB is trimmed');
    assert.ok(sizeEvents[0].trimmedBytes < sizeEvents[0].approxBytes, 'trimmedBytes is smaller than approxBytes');
    assert.equal(writtenPayload?.savedHeroCards?.[0]?.imageData, undefined, 'inline base64 image was stripped');
    const sizeAlerts = ntfyCalls.filter((c) => c.body?.kind === 'firestore_size_warning');
    assert.equal(sizeAlerts.length, 1, 'only one size alert within 15-min cooldown');
  } finally {
    globalThis.fetch = origFetch;
  }
});

await test('firebaseStorageService records fallback reason and sends one throttled ntfy alert on upload failure', async () => {
  const origFetch = globalThis.fetch;
  const ntfyCalls = [];
  globalThis.fetch = async (url, init) => {
    ntfyCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, sent: true }) };
  };

  try {
    resetOpsAlertCooldowns();
    const { firebaseStorageService } = await import('../src/services/firebaseStorageService.js');
    const origStorage = firebaseStorageService.storage;
    firebaseStorageService.storage = null; // triggers storage-unavailable fallback path

    const { warns } = await captureConsole(async () => {
      const r1 = await firebaseStorageService.uploadDataUrl('bedtime/HH1/story_1.webp', 'data:image/webp;base64,AAAA');
      const r2 = await firebaseStorageService.uploadDataUrl('bedtime/HH1/story_2.webp', 'data:image/webp;base64,BBBB');
      assert.equal(r1.isFallback, true);
      assert.equal(r2.isFallback, true);
      await new Promise((r) => setTimeout(r, 20));
    });
    firebaseStorageService.storage = origStorage;

    const fbEvents = parseJsonLines(warns).filter((e) => e.event === 'firebase_storage_fallback');
    assert.equal(fbEvents.length, 2, 'each fallback emits structured telemetry');
    assert.equal(fbEvents[0].operation, 'uploadDataUrl');
    assert.equal(fbEvents[0].errorCode, 'storage-unavailable');
    assert.ok(!warns.join('\n').includes('base64,AAAA'), 'image data must never be logged');
    const storageAlerts = ntfyCalls.filter((c) => c.body?.kind === 'firebase_storage_fallback');
    assert.equal(storageAlerts.length, 1, 'only one storage fallback alert within 15-min cooldown');
  } finally {
    globalThis.fetch = origFetch;
  }
});

await test('Firestore ops alerts never carry the household sync code (it is the join credential)', () => {
  const sync = readFileSync('src/services/firestoreSyncService.js', 'utf8');
  assert.ok(!/kidName:\s*householdCode/.test(sync), 'firestoreSyncService must not pass householdCode into an alert');
  for (const kind of ['firestore_size_warning', 'firestore_quota_cooldown']) {
    const req = buildNtfyRequest(kind, { title: '812 KB' }, { url: 'https://ntfy.example', topic: 't', appUrl: '' });
    assert.ok(req && !/HERO-|Your hero/.test(req.init.body), `${kind} message reads as a household-level alert: ${req?.init.body}`);
  }
});

if (failures) {
  console.error(`\n❌ ${failures} usage-log/ntfy check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All usage-log & threshold ntfy alert checks passed');
process.exit(0);
