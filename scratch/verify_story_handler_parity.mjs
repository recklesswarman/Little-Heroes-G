// Verifies runtime and static parity between server/geminiService.js (App Hosting Express)
// and functions/src/voiceApi.ts (Firebase Cloud Functions) via shared/storyEngine/httpHandlers.js.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

// Ensure offline mode for deterministic parity checks.
const prevGeminiKey = process.env.GEMINI_API_KEY;
const prevViteKey = process.env.VITE_GEMINI_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.VITE_GEMINI_API_KEY;

const {
  handleBedtimeStoryRequest,
  handlePictureCheckRequest,
  offlineBedtimeResponse
} = await import('../server/geminiService.js');
const {
  createBedtimeStoryHandler,
  createPictureCheckHandler
} = await import('../shared/storyEngine/httpHandlers.js');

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
    json(o) { this.body = o; return this; }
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

function captureStructuredLogs(fn) {
  const entries = [];
  const origStdout = process.stdout.write.bind(process.stdout);
  const origStderr = process.stderr.write.bind(process.stderr);
  const hook = (chunk) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try { entries.push(JSON.parse(trimmed)); } catch { /* ignore non-JSON */ }
    }
    return true;
  };
  process.stdout.write = hook;
  process.stderr.write = hook;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      process.stdout.write = origStdout;
      process.stderr.write = origStderr;
    })
    .then((result) => ({ result, entries }));
}

console.log('🧪 Story handler parity (Express vs Cloud Functions)\n');

await test('static guard: voiceApi.ts delegates to ./storyEngine/httpHandlers and removes duplicated code', () => {
  const voiceSrc = readFileSync(path.resolve('functions/src/voiceApi.ts'), 'utf8');
  assert.ok(voiceSrc.includes('./storyEngine/httpHandlers'), 'voiceApi.ts must import ./storyEngine/httpHandlers');
  assert.ok(voiceSrc.includes('createPictureCheckHandler'), 'voiceApi.ts must use createPictureCheckHandler');
  assert.ok(voiceSrc.includes('createBedtimeStoryHandler'), 'voiceApi.ts must use createBedtimeStoryHandler');
  assert.ok(!voiceSrc.includes('function isRateLimited'), 'voiceApi.ts must not define isRateLimited');
  assert.ok(!voiceSrc.includes('function getRequestIp'), 'voiceApi.ts must not define getRequestIp');
  assert.ok(!voiceSrc.includes('function buildFallbackChapters'), 'voiceApi.ts must not define buildFallbackChapters');
  assert.ok(!voiceSrc.includes('subBiomes: []'), 'voiceApi.ts must not construct stub realm objects');
  assert.ok(!voiceSrc.includes('moralGuidance: ""'), 'voiceApi.ts must not construct stub moral objects');

  const rateLimitSrc = readFileSync(path.resolve('server/requestRateLimit.js'), 'utf8');
  assert.ok(rateLimitSrc.includes('../shared/storyEngine/requestRateLimit.js'), 'server/requestRateLimit.js must re-export from shared');

  const catalogReexport = readFileSync(path.resolve('src/data/bedtimeStoryData.js'), 'utf8');
  assert.ok(catalogReexport.includes('../../shared/storyEngine/bedtimeCatalog.js'), 'src/data/bedtimeStoryData.js must re-export from shared');
});

await test('uncaught error in createBedtimeStoryHandler returns offline story (HTTP 200) and logs structured error', async () => {
  const errors = [];
  const handler = createBedtimeStoryHandler({
    getClient: async () => { throw new Error('synthetic client crash'); },
    getLogger: () => ({
      warn: () => {},
      error: (msg, fields) => errors.push({ msg, fields })
    })
  });
  const req = {
    body: {
      heroName: 'Zephyrina',
      petName: 'Rex',
      realmId: 'whispering_woods',
      moralId: 'kindness_sharing',
      actNumber: 2,
      userChoices: ['Glowing Pine Cone']
    },
    ip: '10.200.0.1',
    headers: {},
    socket: { remoteAddress: '10.200.0.1' }
  };
  const res = mockRes();
  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.heroName, 'Zephyrina');
  assert.equal(res.body.realmId, 'whispering_woods');
  assert.equal(res.body.realmName, 'Whispering Woods');
  assert.equal(res.body.moralId, 'kindness_sharing');
  assert.equal(res.body.chapterIndex, 1);
  assert.equal(res.body.generationSource, 'procedural');
  assert.ok(res.body.chapterText.includes('Zephyrina'));
  assert.ok(res.body.chapterText.includes('Glowing Pine Cone'), 'offline error fallback must apply userChoices');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].fields.event, 'bedtime_story_error');
});

await test('picture-check error path returns { verdict: null, reason: "error" } and logs warning', async () => {
  const warnings = [];
  const handler = createPictureCheckHandler({
    getClient: async () => { throw new Error('vision init boom'); },
    getLogger: () => ({
      warn: (msg, fields) => warnings.push({ msg, fields }),
      error: () => {}
    })
  });
  const req = {
    body: { image: 'data:image/png;base64,AAAA' },
    ip: '10.200.0.2',
    headers: {},
    socket: { remoteAddress: '10.200.0.2' }
  };
  const res = mockRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { verdict: null, reason: 'error' });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].fields.event, 'picture_check_error');
});

// Build a unified caller for the Cloud Functions runtime:
// Uses the real compiled voiceApiApp when functions/lib/voiceApi.js exists, or falls back
// to the synced functions/src/storyEngine/httpHandlers.js if functions hasn't been compiled yet.
const compiledVoiceApiPath = path.resolve('functions/lib/voiceApi.js');
let fnServer = null;
let loadedVoiceApiApp = null;
let prevFnTrustProxy;
let callFnBedtime;
let callFnPictureCheck;

if (existsSync(compiledVoiceApiPath)) {
  const require = createRequire(import.meta.url);
  const { createVoiceApiApp } = require(compiledVoiceApiPath);
  const voiceApiApp = createVoiceApiApp({
    env: { ...process.env, TRUST_PROXY_HOPS: '1' },
    verifyMember: async (req) => ({
      ok: true,
      uid: `fn-user-${req.headers['x-forwarded-for'] || 'default'}`,
      householdCode: 'TEST-1234'
    })
  });
  loadedVoiceApiApp = voiceApiApp;
  prevFnTrustProxy = voiceApiApp.get('trust proxy');
  fnServer = await listenApp(voiceApiApp);
  callFnBedtime = async (body, ip) => {
    const r = await fetch(`${fnServer.baseUrl}/api/gemini/bedtime-story`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  };
  callFnPictureCheck = async (body, ip) => {
    const r = await fetch(`${fnServer.baseUrl}/api/gemini/picture-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  };
} else {
  const synced = await import('../functions/src/storyEngine/httpHandlers.js');
  const fnBedtime = synced.createBedtimeStoryHandler({ getClient: async () => null });
  const fnPic = synced.createPictureCheckHandler({ getClient: async () => null });
  callFnBedtime = async (body, ip) => {
    const req = { body, ip, headers: {}, socket: { remoteAddress: ip } };
    const res = mockRes();
    await fnBedtime(req, res, {
      verifyMember: async () => ({ ok: true, uid: `fn-user-${ip}`, householdCode: 'TEST-1234' })
    });
    return { status: res.statusCode, body: res.body };
  };
  callFnPictureCheck = async (body, ip) => {
    const req = { body, ip, headers: {}, socket: { remoteAddress: ip } };
    const res = mockRes();
    await fnPic(req, res, {
      verifyMember: async () => ({ ok: true, uid: `fn-user-${ip}`, householdCode: 'TEST-1234' })
    });
    return { status: res.statusCode, body: res.body };
  };
}

async function callExpressBedtime(body, ip) {
  const req = { body, ip, headers: {}, socket: { remoteAddress: ip } };
  const res = mockRes();
  await handleBedtimeStoryRequest(req, res, {
    verifyMember: async () => ({ ok: true, uid: `exp-user-${ip}`, householdCode: 'TEST-1234' })
  });
  return { status: res.statusCode, body: res.body };
}

async function callExpressPictureCheck(body, ip) {
  const req = { body, ip, headers: {}, socket: { remoteAddress: ip } };
  const res = mockRes();
  await handlePictureCheckRequest(req, res, {
    verifyMember: async () => ({ ok: true, uid: `exp-user-${ip}`, householdCode: 'TEST-1234' })
  });
  return { status: res.statusCode, body: res.body };
}

try {
  await test('single-chapter parity: Express and Cloud Functions resolve real realm/moral, apply userChoices, and log fallback warning', async () => {
    const payload = {
      heroName: 'Zephyrina',
      petName: 'Rex',
      realmId: 'whispering_woods',
      moralId: 'kindness_sharing',
      actNumber: 2,
      userChoices: ['Glowing Pine Cone']
    };

    const exp = await captureStructuredLogs(() => callExpressBedtime(payload, '10.201.0.1'));
    const fn = await captureStructuredLogs(() => callFnBedtime(payload, '10.201.0.2'));

    assert.equal(exp.result.status, 200);
    assert.equal(fn.result.status, 200);
    assert.equal(exp.result.body.realmId, 'whispering_woods');
    assert.equal(fn.result.body.realmId, 'whispering_woods');
    assert.equal(exp.result.body.realmName, 'Whispering Woods');
    assert.equal(fn.result.body.realmName, 'Whispering Woods');
    assert.equal(exp.result.body.moralId, 'kindness_sharing');
    assert.equal(fn.result.body.moralId, 'kindness_sharing');
    assert.equal(exp.result.body.chapterIndex, 1);
    assert.equal(fn.result.body.chapterIndex, 1);
    assert.equal(exp.result.body.generationSource, 'procedural');
    assert.equal(fn.result.body.generationSource, 'procedural');
    assert.ok(exp.result.body.chapterText.includes('Glowing Pine Cone'), 'Express must apply userChoices');
    assert.ok(fn.result.body.chapterText.includes('Glowing Pine Cone'), 'Functions must apply userChoices');
    assert.deepEqual(exp.result.body.choices, fn.result.body.choices);

    assert.ok(
      exp.entries.some((e) => e.event === 'bedtime_chapter_procedural_fallback' && e.realmId === 'whispering_woods' && e.moralId === 'kindness_sharing'),
      'Express must emit bedtime_chapter_procedural_fallback warning'
    );
    assert.ok(
      fn.entries.some((e) => e.event === 'bedtime_chapter_procedural_fallback' && e.realmId === 'whispering_woods' && e.moralId === 'kindness_sharing'),
      'Functions must emit bedtime_chapter_procedural_fallback warning'
    );
  });

  await test('full-story parity: Express and Cloud Functions return 4 chapters with real metadata and emit full-story fallback warning', async () => {
    const payload = {
      heroName: 'Zephyrina',
      petName: 'Rex',
      realmId: 'starlight_cove',
      moralId: 'calm_feelings',
      userChoices: ['Moon Shell']
    };

    const exp = await captureStructuredLogs(() => callExpressBedtime(payload, '10.201.0.3'));
    const fn = await captureStructuredLogs(() => callFnBedtime(payload, '10.201.0.4'));

    assert.equal(exp.result.status, 200);
    assert.equal(fn.result.status, 200);
    assert.equal(exp.result.body.realmName, 'Starlight Cove');
    assert.equal(fn.result.body.realmName, 'Starlight Cove');
    assert.equal(exp.result.body.chapters.length, 4);
    assert.equal(fn.result.body.chapters.length, 4);
    assert.ok(exp.result.body.chapters[1].chapterText.includes('Moon Shell'));
    assert.ok(fn.result.body.chapters[1].chapterText.includes('Moon Shell'));

    assert.ok(
      exp.entries.some((e) => e.event === 'bedtime_full_story_procedural_fallback' && e.proceduralChapters === 4),
      'Express must emit bedtime_full_story_procedural_fallback warning'
    );
    assert.ok(
      fn.entries.some((e) => e.event === 'bedtime_full_story_procedural_fallback' && e.proceduralChapters === 4),
      'Functions must emit bedtime_full_story_procedural_fallback warning'
    );
  });

  await test('picture-check parity: no-key response and 90/min 429 rate limiting match across Express and Cloud Functions', async () => {
    const expIp = '10.202.0.1';
    const fnIp = '10.202.0.2';

    const firstExp = await callExpressPictureCheck({ image: 'data:image/png;base64,AA==' }, expIp);
    const firstFn = await callFnPictureCheck({ image: 'data:image/png;base64,AA==' }, fnIp);
    assert.equal(firstExp.status, 200);
    assert.equal(firstFn.status, 200);
    assert.deepEqual(firstExp.body, { verdict: null, reason: 'no-key' });
    assert.deepEqual(firstFn.body, { verdict: null, reason: 'no-key' });

    for (let i = 1; i < 90; i++) {
      const rE = await callExpressPictureCheck({}, expIp);
      const rF = await callFnPictureCheck({}, fnIp);
      assert.equal(rE.status, 200);
      assert.equal(rF.status, 200);
    }

    const limitedExp = await callExpressPictureCheck({}, expIp);
    const limitedFn = await callFnPictureCheck({}, fnIp);
    assert.equal(limitedExp.status, 429);
    assert.equal(limitedFn.status, 429);
    assert.deepEqual(limitedExp.body, { error: 'Too many requests, please slow down.', verdict: null });
    assert.deepEqual(limitedFn.body, { error: 'Too many requests, please slow down.', verdict: null });
  });

  await test('bedtime-story rate-limit parity: 20/min 429 limit matches across Express and Cloud Functions', async () => {
    const expIp = '10.203.0.1';
    const fnIp = '10.203.0.2';
    const body = { heroName: 'Zephyrina', realmId: 'space', moralId: 'brave_dark', actNumber: 1 };

    const { result: expLimited } = await captureStructuredLogs(async () => {
      for (let i = 0; i < 20; i++) {
        const r = await callExpressBedtime(body, expIp);
        assert.equal(r.status, 200);
      }
      return callExpressBedtime(body, expIp);
    });

    const { result: fnLimited } = await captureStructuredLogs(async () => {
      for (let i = 0; i < 20; i++) {
        const r = await callFnBedtime(body, fnIp);
        assert.equal(r.status, 200);
      }
      return callFnBedtime(body, fnIp);
    });

    assert.equal(expLimited.status, 429);
    assert.equal(fnLimited.status, 429);
    assert.deepEqual(expLimited.body, { error: 'Too many requests, please slow down.' });
    assert.deepEqual(fnLimited.body, { error: 'Too many requests, please slow down.' });
  });

  await test('offlineBedtimeResponse preserves hero name, real realm/moral, and userChoices', async () => {
    const out = await offlineBedtimeResponse({
      heroName: 'Zephyrina',
      petName: 'Rex',
      realmId: 'whispering_woods',
      moralId: 'kindness_sharing',
      actNumber: 2,
      userChoices: ['Starlight Compass']
    });
    assert.equal(out.realmName, 'Whispering Woods');
    assert.equal(out.moralId, 'kindness_sharing');
    assert.ok(out.chapterText.includes('Zephyrina'));
    assert.ok(out.chapterText.includes('Starlight Compass'));
  });
} finally {
  if (loadedVoiceApiApp) loadedVoiceApiApp.set('trust proxy', prevFnTrustProxy);
  if (fnServer) await fnServer.close();
  if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
  if (prevViteKey !== undefined) process.env.VITE_GEMINI_API_KEY = prevViteKey;
}

if (failures) {
  console.error(`\n❌ ${failures} story handler parity test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All story handler parity tests passed');
