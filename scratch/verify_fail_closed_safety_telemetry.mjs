// Verifies fail-closed safety moderation and structured fallback telemetry across all 5 modules:
//   1. functions/src/subagents.ts
//   2. little-heroes-agy-service/triggers/proactive.py
//   3. functions/src/parentPortal.ts
//   4. server/geminiService.js
//   5. server/localAiService.js

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Ensure offline mode for geminiService handler tests.
delete process.env.GEMINI_API_KEY;
delete process.env.VITE_GEMINI_API_KEY;

const { offlineBedtimeResponse, handleBedtimeStoryRequest } = await import('../server/geminiService.js');
const { createLocalAiHandlers } = await import('../server/localAiService.js');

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
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(obj) { this.body = obj; return this; },
    send(buf) { this.body = buf; return this; }
  };
}

function okResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => new TextEncoder().encode(String(body)).buffer,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
  };
}

console.log('🧪 Fail-Closed Safety Moderation & Structured Fallback Telemetry');

// ---------------------------------------------------------------------------
// 1. server/localAiService.js
// ---------------------------------------------------------------------------
const LAN = { remoteAddress: '::ffff:192.168.1.50' };
const PI_ENV = {
  PIPER_URL: 'http://pi:5000',
  WHISPER_CPP_URL: 'http://pi:8178',
  MOONSHINE_URL: 'http://pi:5010'
};

await test('localAiService: probe logs structured warnings on HTTP 500 and thrown errors', async () => {
  const warnings = [];
  const logger = { warn: (msg, meta) => warnings.push({ msg, meta }) };
  const h = createLocalAiHandlers({
    env: PI_ENV,
    logger,
    fetchImpl: async (url) => {
      if (url.includes(':5000')) return okResponse('', { status: 503 });
      throw new Error('ECONNREFUSED');
    }
  });
  const res = mockRes();
  await h.handleStatus({ socket: LAN }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.tts, false);
  assert.equal(res.body.stt, false);
  assert.equal(res.body.kokoro, false);
  assert.equal(res.body.moonshine, false);
  assert.equal(warnings.length, 3);
  assert.ok(warnings.some(w => w.meta?.event === 'local_ai_probe_failed' && w.meta?.service === 'piper' && w.meta?.status === 503));
  assert.ok(warnings.some(w => w.meta?.event === 'local_ai_probe_failed' && w.meta?.service === 'whisper' && w.meta?.errorMessage === 'ECONNREFUSED'));
  assert.ok(warnings.some(w => w.meta?.event === 'local_ai_probe_failed' && w.meta?.service === 'voice_extras' && w.meta?.errorMessage === 'ECONNREFUSED'));
});

await test('localAiService: handleTts logs structured warnings on non-OK and thrown errors without leaking child text', async () => {
  const warnings = [];
  const logger = { warn: (msg, meta) => warnings.push({ msg, meta }) };

  const hStatus = createLocalAiHandlers({
    env: PI_ENV,
    logger,
    fetchImpl: async () => okResponse('', { status: 500 })
  });
  const res1 = mockRes();
  await hStatus.handleTts({ socket: LAN, body: { text: 'SECRET_CHILD_PHRASE_123' } }, res1);
  assert.equal(res1.statusCode, 502);
  assert.equal(res1.body.fallback, 'web-speech');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].meta.event, 'local_tts_fallback');
  assert.equal(warnings[0].meta.status, 500);
  assert.ok(!JSON.stringify(warnings[0]).includes('SECRET_CHILD_PHRASE_123'));

  const hThrow = createLocalAiHandlers({
    env: PI_ENV,
    logger,
    fetchImpl: async () => { throw new Error('piper socket hang up'); }
  });
  const res2 = mockRes();
  await hThrow.handleTts({ socket: LAN, body: { text: 'SECRET_CHILD_PHRASE_456' } }, res2);
  assert.equal(res2.statusCode, 502);
  assert.equal(res2.body.fallback, 'web-speech');
  assert.equal(warnings.length, 2);
  assert.equal(warnings[1].meta.event, 'local_tts_fallback');
  assert.equal(warnings[1].meta.errorMessage, 'piper socket hang up');
  assert.ok(!JSON.stringify(warnings[1]).includes('SECRET_CHILD_PHRASE_456'));
});

await test('localAiService: handleSttFast logs Moonshine -> Whisper and Whisper -> web-speech transitions without audio leakage', async () => {
  const warnings = [];
  const logger = { warn: (msg, meta) => warnings.push({ msg, meta }) };
  const secretAudio = Buffer.from('RAW_CHILD_AUDIO_BYTES_SECRET');

  // Case A: Moonshine returns 503, Whisper succeeds
  const h1 = createLocalAiHandlers({
    env: PI_ENV,
    logger,
    fetchImpl: async (url) => {
      if (url.includes('/moonshine')) return okResponse({}, { status: 503 });
      return okResponse({ text: 'hello rex' });
    }
  });
  const r1 = mockRes();
  await h1.handleSttFast({ socket: LAN, body: secretAudio, headers: { 'content-type': 'audio/webm' } }, r1);
  assert.equal(r1.statusCode, 200);
  assert.deepEqual(r1.body, { text: 'hello rex' });
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_moonshine_failed' && w.meta?.status === 503));
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_fallback' && w.meta?.from === 'moonshine' && w.meta?.to === 'whisper'));

  // Case B: Moonshine throws, Whisper returns 500 -> web-speech
  warnings.length = 0;
  const h2 = createLocalAiHandlers({
    env: PI_ENV,
    logger,
    fetchImpl: async (url) => {
      if (url.includes('/moonshine')) throw new Error('moonshine down');
      return okResponse({}, { status: 500 });
    }
  });
  const r2 = mockRes();
  await h2.handleSttFast({ socket: LAN, body: secretAudio, headers: { 'content-type': 'audio/webm' } }, r2);
  assert.equal(r2.statusCode, 502);
  assert.equal(r2.body.fallback, 'web-speech');
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_moonshine_failed' && w.meta?.errorMessage === 'moonshine down'));
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_fallback' && w.meta?.from === 'moonshine' && w.meta?.to === 'whisper'));
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_fallback' && w.meta?.from === 'whisper' && w.meta?.to === 'web-speech' && w.meta?.status === 500));
  assert.ok(!JSON.stringify(warnings).includes('RAW_CHILD_AUDIO_BYTES_SECRET'));

  // Case C: Moonshine returns invalid payload and Whisper is unconfigured -> web-speech
  warnings.length = 0;
  const h3 = createLocalAiHandlers({
    env: { MOONSHINE_URL: 'http://pi:5010' },
    logger,
    fetchImpl: async () => okResponse({ unexpected: true }, { status: 200 })
  });
  const r3 = mockRes();
  await h3.handleSttFast({ socket: LAN, body: secretAudio, headers: { 'content-type': 'audio/webm' } }, r3);
  assert.equal(r3.statusCode, 502);
  assert.equal(r3.body.fallback, 'web-speech');
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_moonshine_failed' && w.meta?.reason === 'invalid_payload'));
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_fallback' && w.meta?.from === 'moonshine' && w.meta?.to === 'web-speech'));

  // Case D: Whisper throws -> web-speech
  warnings.length = 0;
  const h4 = createLocalAiHandlers({
    env: { WHISPER_CPP_URL: 'http://pi:8178' },
    logger,
    fetchImpl: async () => { throw new Error('whisper timeout'); }
  });
  const r4 = mockRes();
  await h4.handleStt({ socket: LAN, body: secretAudio, headers: { 'content-type': 'audio/webm' } }, r4);
  assert.equal(r4.statusCode, 502);
  assert.equal(r4.body.fallback, 'web-speech');
  assert.ok(warnings.some(w => w.meta?.event === 'local_stt_fallback' && w.meta?.from === 'whisper' && w.meta?.to === 'web-speech' && w.meta?.errorMessage === 'whisper timeout'));
});

// ---------------------------------------------------------------------------
// 2. server/geminiService.js
// ---------------------------------------------------------------------------
await test('geminiService: offlineBedtimeResponse logs structured warning with realmId, moralId, errorMessage on catch', async () => {
  const warnings = [];
  const logger = { warn: (msg, meta) => warnings.push({ msg, meta }) };
  const result = await offlineBedtimeResponse(
    { heroName: 'Aria', petName: 'Rex', realmId: 'space', moralId: 'brave_dark', actNumber: 1 },
    {
      generateChapter: async () => { throw new Error('synthetic chapter failure'); },
      logger
    }
  );
  assert.ok(result && result.title);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].meta.event, 'bedtime_story_offline_fallback_error');
  assert.equal(warnings[0].meta.realmId, 'space');
  assert.equal(warnings[0].meta.moralId, 'brave_dark');
  assert.equal(warnings[0].meta.errorMessage, 'synthetic chapter failure');
});

await test('geminiService: handleBedtimeStoryRequest logs structured warnings for chapter and full-story procedural fallbacks', async () => {
  const warnings = [];
  const origWrite = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        warnings.push({ msg: parsed.message, meta: parsed });
      } catch {
        // ignore non-JSON lines
      }
    }
    return true;
  };
  try {
    const testAuth = { verifyMember: async () => ({ ok: true, uid: 'safety-telemetry-uid', householdCode: 'TEST1234' }) };
    const req1 = {
      body: { heroName: 'Aria', petName: 'Rex', realmId: 'space', moralId: 'brave_dark', actNumber: 1 },
      headers: { 'x-forwarded-for': '10.99.0.1' },
      socket: { remoteAddress: '127.0.0.1' }
    };
    const res1 = mockRes();
    await handleBedtimeStoryRequest(req1, res1, testAuth);
    assert.equal(res1.body.generationSource, 'procedural');
    assert.ok(warnings.some(w => w.meta?.event === 'bedtime_chapter_procedural_fallback' && w.meta?.realmId === 'space' && w.meta?.moralId === 'brave_dark'));

    warnings.length = 0;
    const req2 = {
      body: { heroName: 'Aria', petName: 'Rex', realmId: 'space', moralId: 'brave_dark' },
      headers: { 'x-forwarded-for': '10.99.0.2' },
      socket: { remoteAddress: '127.0.0.1' }
    };
    const res2 = mockRes();
    await handleBedtimeStoryRequest(req2, res2, testAuth);
    assert.equal(res2.body.chapters.length, 4);
    assert.ok(warnings.some(w =>
      w.meta?.event === 'bedtime_full_story_procedural_fallback'
      && w.meta?.realmId === 'space'
      && w.meta?.moralId === 'brave_dark'
      && w.meta?.proceduralChapters === 4
    ));
  } finally {
    process.stderr.write = origWrite;
  }
});

// ---------------------------------------------------------------------------
// 3. little-heroes-agy-service/triggers/proactive.py
// ---------------------------------------------------------------------------
await test('proactive.py: logs warnings with exc_info/trigger_type/model_name and sets degraded metadata on fallbacks', async () => {
  const pyScript = path.join(ROOT, 'scratch', 'fixtures', 'check_proactive_telemetry.py');
  const res = spawnSync('python3', [pyScript], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`Python check failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
});

// ---------------------------------------------------------------------------
// 4 & 5. functions/src/subagents.ts and functions/src/parentPortal.ts
// ---------------------------------------------------------------------------
const subagentsLib = path.join(ROOT, 'functions', 'lib', 'subagents.js');
const parentPortalLib = path.join(ROOT, 'functions', 'lib', 'parentPortal.js');

// Always verify source invariants (runs even in CI before functions/ is built).
await test('functions/src: subagents.ts and parentPortal.ts import firebase-functions/logger and never fail open', () => {
  const subagentsSrc = fs.readFileSync(path.join(ROOT, 'functions', 'src', 'subagents.ts'), 'utf8');
  assert.ok(subagentsSrc.includes('firebase-functions/logger'), 'subagents.ts must import firebase-functions/logger');
  assert.ok(!subagentsSrc.includes('defaulting to safe'), 'evaluateChoreSubmission must not default to safe');
  assert.ok(!subagentsSrc.includes('console.warn'), 'subagents.ts should use structured logger.warn instead of console.warn');

  const parentSrc = fs.readFileSync(path.join(ROOT, 'functions', 'src', 'parentPortal.ts'), 'utf8');
  assert.ok(parentSrc.includes('firebase-functions/logger'), 'parentPortal.ts must import firebase-functions/logger');
  assert.ok(parentSrc.includes('degraded: true'), 'parentPortal.ts must mark static fallback responses as degraded');
});

if (fs.existsSync(subagentsLib) && fs.existsSync(parentPortalLib)) {
  const fnRequire = createRequire(subagentsLib);
  const logEvents = { error: [], warn: [] };
  let nextGenerateContent = async () => ({ text: '{}' });
  let generateContentCalls = 0;

  const mockLogger = {
    error: (msg, meta) => logEvents.error.push({ msg, meta }),
    warn: (msg, meta) => logEvents.warn.push({ msg, meta }),
    info: () => {},
    debug: () => {}
  };

  class MockGoogleGenAI {
    constructor() {
      this.models = {
        generateContent: async (args) => {
          generateContentCalls++;
          return nextGenerateContent(args);
        }
      };
    }
  }

  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'firebase-functions/logger') return mockLogger;
    if (request === '@google/genai') {
      return {
        GoogleGenAI: MockGoogleGenAI,
        Type: { OBJECT: 'OBJECT', BOOLEAN: 'BOOLEAN', STRING: 'STRING', INTEGER: 'INTEGER', ARRAY: 'ARRAY' }
      };
    }
    if (request === 'firebase-admin/app') {
      return { getApps: () => [{}], initializeApp: () => ({}) };
    }
    if (request === 'firebase-admin/firestore') {
      const mockDocSnap = (exists, data) => ({
        exists,
        data: () => (exists ? data : undefined)
      });
      const makeMockRef = (coll, id) => ({
        path: `${coll}/${id}`,
        collection: (sub) => ({
          doc: (subId) => makeMockRef(`${coll}/${id}/${sub}`, subId || 'auto')
        }),
        get: async () => {
          if (coll === 'heroes' && id === 'hero-1') {
            return mockDocSnap(true, { parentUid: 'parent-1', xp: 0, coins: 0, streak: 0 });
          }
          if (coll === 'households' && id === 'FAM-1234') {
            return mockDocSnap(true, { parentUids: ['parent-1'] });
          }
          return mockDocSnap(false, undefined);
        }
      });
      return {
        FieldValue: { serverTimestamp: () => 'TS', increment: (n) => n, delete: () => 'DEL' },
        Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }) },
        getFirestore: () => ({
          collection: (coll) => ({ doc: (id) => makeMockRef(coll, id || 'auto') }),
          batch: () => ({
            set() { return this; },
            update() { return this; },
            delete() { return this; },
            commit: async () => {}
          }),
          runTransaction: async (fn) => {
            const tx = {
              get: async (ref) => ref.get(),
              getAll: async (...refs) => Promise.all(refs.map((ref) => ref.get())),
              set: () => {},
              update: () => {},
              delete: () => {}
            };
            return fn(tx);
          }
        })
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let subagentsMod;
  let parentPortalMod;
  try {
    delete fnRequire.cache[fnRequire.resolve(subagentsLib)];
    delete fnRequire.cache[fnRequire.resolve(parentPortalLib)];
    subagentsMod = fnRequire(subagentsLib);
    parentPortalMod = fnRequire(parentPortalLib);
  } finally {
    Module._load = origLoad;
  }

  await test('subagents.ts: evaluateChoreSubmission fails closed on API error, parse error, and empty response with structured logger.error', async () => {
    const ai = new MockGoogleGenAI();

    // API error with photo
    logEvents.error.length = 0;
    nextGenerateContent = async () => { throw new Error('Gemini 503 unavailable'); };
    const rApi = await subagentsMod.evaluateChoreSubmission(ai, {
      title: 'Brush Teeth',
      hero: 'Leo',
      notes: 'SECRET_CHILD_NOTE_1',
      photo: 'data:image/jpeg;base64,SECRET_PHOTO_BYTES'
    });
    assert.equal(rApi.isSafe, false);
    assert.equal(rApi.status, 'error');
    assert.equal(logEvents.error.length, 1);
    assert.equal(logEvents.error[0].meta.event, 'safety_moderation_fallback');
    assert.equal(logEvents.error[0].meta.reason, 'api_error');
    assert.equal(logEvents.error[0].meta.errorMessage, 'Gemini 503 unavailable');
    assert.equal(logEvents.error[0].meta.hasPhoto, true);
    assert.ok(!JSON.stringify(logEvents.error[0]).includes('SECRET_CHILD_NOTE_1'));
    assert.ok(!JSON.stringify(logEvents.error[0]).includes('SECRET_PHOTO_BYTES'));

    // Parse error without photo
    logEvents.error.length = 0;
    nextGenerateContent = async () => ({ text: '{not valid json' });
    const rParse = await subagentsMod.evaluateChoreSubmission(ai, {
      title: 'Brush Teeth',
      hero: 'Leo',
      notes: 'SECRET_CHILD_NOTE_2'
    });
    assert.equal(rParse.isSafe, false);
    assert.equal(rParse.status, 'error');
    assert.equal(logEvents.error.length, 1);
    assert.equal(logEvents.error[0].meta.reason, 'parse_error');
    assert.equal(logEvents.error[0].meta.hasPhoto, false);

    // Empty res.text
    logEvents.error.length = 0;
    nextGenerateContent = async () => ({ text: '' });
    const rEmpty = await subagentsMod.evaluateChoreSubmission(ai, {
      title: 'Brush Teeth',
      hero: 'Leo',
      notes: 'SECRET_CHILD_NOTE_3'
    });
    assert.equal(rEmpty.isSafe, false);
    assert.equal(rEmpty.status, 'error');
    assert.equal(logEvents.error.length, 1);
    assert.equal(logEvents.error[0].meta.reason, 'empty_response');

    // Safe happy path
    logEvents.error.length = 0;
    nextGenerateContent = async () => ({
      text: JSON.stringify({
        isSafe: true,
        feedback: 'Looks great!',
        verified: true,
        confidenceScore: 95,
        reasoning: 'Sparkling clean!',
        xpEarned: 25,
        coinsEarned: 15,
        petReaction: 'ROAR! Great job!',
        parentRecommendation: 'Approve'
      })
    });
    const rSafe = await subagentsMod.evaluateChoreSubmission(ai, {
      title: 'Brush Teeth',
      hero: 'Leo',
      notes: 'Brushed my teeth!'
    });
    assert.equal(rSafe.isSafe, true);
    assert.equal(rSafe.status, 'safe');
    assert.equal(logEvents.error.length, 0);

    // Unsafe happy path
    nextGenerateContent = async () => ({ text: JSON.stringify({ isSafe: false, feedback: 'Unsafe activity' }) });
    const rUnsafe = await subagentsMod.evaluateChoreSubmission(ai, {
      title: 'Brush Teeth',
      hero: 'Leo',
      notes: 'Unsafe'
    });
    assert.equal(rUnsafe.isSafe, false);
    assert.equal(rUnsafe.status, 'unsafe');
    assert.equal(logEvents.error.length, 0);
  });

  await test('subagents.ts: verifyChoreSubmission routes to manual parent review with zero rewards on moderation error', async () => {
    logEvents.error.length = 0;
    generateContentCalls = 0;
    nextGenerateContent = async () => { throw new Error('Gemini outage'); };

    const result = await subagentsMod.verifyChoreSubmission.run({
      auth: { uid: 'parent-1' },
      data: {
        heroId: 'hero-1',
        taskTitle: 'Clean Toys',
        evidenceText: 'Put away blocks'
      }
    });
    assert.equal(generateContentCalls, 1, 'must stop after moderation failure and not call habit/reward subagents');
    assert.equal(result.verified, false);
    assert.equal(result.xpEarned, 0);
    assert.equal(result.coinsEarned, 0);
    assert.match(result.parentRecommendation, /review manually/i);
    assert.equal(logEvents.error.length, 1);
  });

  await test('subagents.ts: verifyChoreSubmission still serves app versions cached from before the contract was unified', async () => {
    const prompts = [];
    nextGenerateContent = async (args) => {
      prompts.push(JSON.stringify(args.contents));
      return { text: JSON.stringify({ isSafe: true, feedback: 'ok', verified: true, approved: true, confidenceScore: 0.9, reasoning: 'Teeth are clean', xpEarned: 20, coinsEarned: 12, petReaction: 'ROAR', parentRecommendation: 'Approve' }) };
    };
    const result = await subagentsMod.verifyChoreSubmission.run({
      auth: { uid: 'parent-1' },
      data: { householdCode: 'FAM-1234', heroName: 'Little Hero', questTitle: 'Brush the dragon teeth', childNotes: 'I did all of them', photoBase64: null }
    });
    const sent = prompts.join(' ');
    assert.ok(sent.includes('Brush the dragon teeth'), 'the old questTitle reaches the check');
    assert.ok(sent.includes('I did all of them'), 'the old childNotes reach the check');
    assert.equal(result.approved, result.verified);
    assert.equal(result.petReaction, result.feedbackForKid);
    assert.equal(typeof result.reasoning, 'string');
  });

  await test('subagents.ts: generateDailyMicroQuests emits structured logger.warn on fallback', async () => {
    logEvents.warn.length = 0;
    nextGenerateContent = async () => { throw new Error('quest API fail'); };
    const qRes = await subagentsMod.generateDailyMicroQuests.run({
      auth: { uid: 'parent-1' },
      data: { heroId: 'hero-1', ageTier: 'toddler', petId: 'rex' }
    });
    assert.equal(qRes.success, true);
    assert.equal(qRes.quests.length, 3);
    const fallbackWarns = logEvents.warn.filter((w) => w.meta.event === 'micro_quest_generation_fallback');
    assert.equal(fallbackWarns.length, 1);
    assert.equal(fallbackWarns[0].meta.reason, 'api_error');
    const usageWarns = logEvents.warn.filter((w) => w.meta.event === 'gemini_usage');
    assert.equal(usageWarns.length, 1);
    assert.equal(usageWarns[0].meta.outcome, 'error');
  });

  await test('parentPortal.ts: getParentInsights logs structured logger.warn and returns degraded: true on JSON parse fallback', async () => {
    logEvents.warn.length = 0;
    nextGenerateContent = async () => ({ text: 'not-valid-json-response' });

    const degradedRes = await parentPortalMod.getParentInsights.run({
      auth: { uid: 'parent-1', token: { firebase: { sign_in_provider: 'google.com' } } },
      data: { householdCode: 'FAM-1234', householdName: 'The Heroes' }
    });
    assert.equal(degradedRes.degraded, true);
    assert.ok(degradedRes.insights.executiveSummary);
    assert.equal(logEvents.warn.length, 1);
    assert.equal(logEvents.warn[0].meta.event, 'parent_insights_parse_fallback');
    assert.equal(logEvents.warn[0].meta.responseLength, 'not-valid-json-response'.length);
    assert.ok(logEvents.warn[0].meta.errorMessage);

    // Valid JSON should not be degraded or emit warning
    logEvents.warn.length = 0;
    nextGenerateContent = async () => ({
      text: JSON.stringify({
        executiveSummary: 'Awesome week!',
        praiseHighlights: ['Great job'],
        habitFocusAreas: ['Reading'],
        parentTips: ['Keep praising'],
        recommendedReward: 'Park trip'
      })
    });
    const okRes = await parentPortalMod.getParentInsights.run({
      auth: { uid: 'parent-1', token: { firebase: { sign_in_provider: 'google.com' } } },
      data: { householdCode: 'FAM-1234', householdName: 'The Heroes' }
    });
    assert.equal(okRes.degraded, undefined);
    assert.equal(okRes.insights.executiveSummary, 'Awesome week!');
    assert.equal(logEvents.warn.length, 0);
  });
} else {
  console.log('  ℹ️  functions/lib not built yet; skipping compiled Cloud Functions runtime tests (build functions/ to run them)');
}

if (failures > 0) {
  console.error(`\n❌ ${failures} test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All fail-closed safety & fallback telemetry tests passed!');
