// Verifies Firebase ID token and household membership authentication on all nine hosted
// Pi voice relay routes (/api/voice/* and /api/local/*), handleStoryAudio slot/per-household
// caps, CORS header allowance, throttled security logging, frontend auth header attachment
// (including kokoroAudioClient authenticated fetch -> object URL), and an end-to-end local
// Pi + Funnel + hosted relay harness.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createRequireHouseholdMemberMiddleware,
  extractHouseholdCode,
  verifyHouseholdMemberRequest
} from '../server/householdMemberAuth.js';
import { createPiRelayHandlers, RELAY_MAX_AUDIO_BYTES } from '../server/piRelayService.js';
import { createLocalAiHandlers } from '../server/localAiService.js';
import { createStoryAudioService } from '../server/storyAudioService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { resetSecurityLogThrottleForTest } from '../server/securityLogger.js';
import { getVoiceAuthHeaders, readStoredHouseholdCode } from '../src/services/serverApi.js';
import {
  fetchLocalSpeechUrl,
  getLocalAiStatus,
  resetLocalAiStatusCache,
  transcribeWithLocalWhisper
} from '../src/services/localVoiceService.js';
import { createKokoroAudioClient } from '../src/services/kokoroAudioClient.js';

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

function createMockDb({ households = {}, members = {}, userHouseholds = {} } = {}) {
  return {
    collection(colName) {
      if (colName === 'households') {
        return {
          doc(code) {
            return {
              async get() {
                const data = households[code];
                return data ? { exists: true, data: () => data } : { exists: false, data: () => undefined };
              },
              collection(sub) {
                assert.equal(sub, 'members');
                return {
                  doc(uid) {
                    return {
                      async get() {
                        const data = members[`${code}/${uid}`];
                        return data ? { exists: true, data: () => data } : { exists: false, data: () => undefined };
                      }
                    };
                  }
                };
              }
            };
          }
        };
      }
      if (colName === 'user_households') {
        return {
          doc(uid) {
            return {
              async get() {
                const data = userHouseholds[uid];
                return data ? { exists: true, data: () => data } : { exists: false, data: () => undefined };
              }
            };
          }
        };
      }
      throw new Error(`Unexpected collection: ${colName}`);
    }
  };
}

function mockRes() {
  const r = { statusCode: 200, headers: {}, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
}

const RELAY_TOKEN = 'r'.repeat(40);
const RELAY_ENV = {
  PI_RELAY_URL: 'https://meshlink.example.ts.net/pi-voice',
  PI_RELAY_TOKEN: RELAY_TOKEN
};
const VALID_STORY_ID = 'a'.repeat(24);
const WAV_BYTES = Buffer.concat([Buffer.from('RIFF\x24\x08\x00\x00WAVE'), Buffer.alloc(1200)]);

const ALL_NINE_ROUTES = [
  { method: 'GET', path: '/api/voice/status' },
  { method: 'POST', path: '/api/voice/stt', raw: Buffer.from('RIFFwav'), contentType: 'audio/wav' },
  { method: 'POST', path: '/api/voice/tts', json: { text: 'Hello Rex' } },
  { method: 'GET', path: '/api/local/status' },
  { method: 'POST', path: '/api/local/tts', json: { text: 'Hello Rex' } },
  { method: 'POST', path: '/api/local/stt', raw: Buffer.from('audio-bytes'), contentType: 'audio/webm' },
  { method: 'POST', path: '/api/local/stt-fast', raw: Buffer.from('audio-bytes'), contentType: 'audio/webm' },
  { method: 'POST', path: '/api/local/story-audio', json: { text: 'Once upon a time.' } },
  { method: 'GET', path: `/api/local/story-audio/${VALID_STORY_ID}.wav` }
];

function buildHostedRelayApp({ db, verifyIdTokenImpl, fetchImpl, env = RELAY_ENV }) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const rawAudio = (limit) => express.raw({ type: ['audio/*', 'video/webm', 'application/octet-stream'], limit });
  const relay = createPiRelayHandlers({ env, fetchImpl });
  const requirePiRelayAuth = createRequireHouseholdMemberMiddleware({
    env,
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl,
    eventPrefix: 'pi_relay_auth',
    serviceName: 'Pi voice relay'
  });

  // Rate-limited like server.js (voiceLimiter).
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });

  app.get('/api/voice/status', limiter, requirePiRelayAuth, relay.handleVoiceStatus);
  app.post('/api/voice/stt', limiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleVoiceStt);
  app.post('/api/voice/tts', limiter, requirePiRelayAuth, relay.handleVoiceTts);
  app.get('/api/local/status', limiter, requirePiRelayAuth, relay.handleLocalStatus);
  app.post('/api/local/tts', limiter, requirePiRelayAuth, relay.handleLocalTts);
  app.post('/api/local/stt', limiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalStt);
  app.post('/api/local/stt-fast', limiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalSttFast);
  app.post('/api/local/story-audio', limiter, requirePiRelayAuth, relay.handleStoryAudio);
  app.get('/api/local/story-audio/:id.wav', limiter, requirePiRelayAuth, relay.handleStoryAudioFile);
  return app;
}

async function sendRoute(baseUrl, route, headers = {}) {
  const init = {
    method: route.method,
    headers: { 'X-Forwarded-For': '198.51.100.7', ...headers }
  };
  if (route.json) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(route.json);
  } else if (route.raw) {
    init.headers['Content-Type'] = route.contentType || 'application/octet-stream';
    init.body = route.raw;
  }
  return fetch(`${baseUrl}${route.path}`, init);
}

console.log('🧪 Pi Voice Relay Firebase Household Auth');

await test('extractHouseholdCode reads X-Household-Code header first, then JSON body', () => {
  assert.equal(extractHouseholdCode({ headers: { 'x-household-code': ' HERO-ABCD1234 ' } }), 'HERO-ABCD1234');
  assert.equal(extractHouseholdCode({ headers: { 'x-household-code': ['TEST1234', 'OTHER'] } }), 'TEST1234');
  assert.equal(extractHouseholdCode({ headers: {}, body: { householdCode: 'TEST1234' } }), 'TEST1234');
  assert.equal(extractHouseholdCode({ headers: {}, body: Buffer.from('raw') }), '');
});

await test('all nine hosted relay routes reject unauthenticated, invalid, non-member, revoked, and retired-code callers without calling Pi, and allow verified members', async () => {
  const db = createMockDb({
    households: {
      TEST1234: { parentUids: ['parent-only-uid'], revokedUids: ['revoked-uid'] },
      'HERO-8842': { parentUids: [] }
    },
    members: {
      'TEST1234/member-uid': { role: 'parent' },
      'TEST1234/revoked-uid': { role: 'parent' },
      'HERO-8842/member-uid': { role: 'parent' }
    },
    userHouseholds: {
      'self-linked-uid': { userId: 'self-linked-uid', householdCode: 'TEST1234' }
    }
  });
  const tokens = {
    'tok-member': { uid: 'member-uid' },
    'tok-outsider': { uid: 'outsider-uid' },
    'tok-revoked': { uid: 'revoked-uid' },
    'tok-parent-only': { uid: 'parent-only-uid' },
    'tok-self-linked': { uid: 'self-linked-uid' }
  };
  const verifyIdTokenImpl = async (tok) => {
    if (!tokens[tok]) {
      const err = new Error('invalid token');
      err.code = 'auth/id-token-expired';
      throw err;
    }
    return tokens[tok];
  };

  let upstreamCalls = 0;
  const seenUpstreamAuth = [];
  const fetchImpl = async (url, init) => {
    upstreamCalls++;
    seenUpstreamAuth.push(init?.headers?.Authorization);
    if (url.endsWith('/status')) return { ok: true, status: 200, json: async () => ({ tts: true, stt: true }) };
    if (url.endsWith('/tts') || url.endsWith('.wav')) return { ok: true, status: 200, arrayBuffer: async () => WAV_BYTES.buffer.slice(WAV_BYTES.byteOffset, WAV_BYTES.byteOffset + WAV_BYTES.byteLength) };
    if (url.endsWith('/stt') || url.endsWith('/stt-fast')) return { ok: true, status: 200, json: async () => ({ text: 'hello rex' }) };
    if (url.endsWith('/story-audio')) return { ok: true, status: 200, json: async () => ({ status: 'ready', id: VALID_STORY_ID, words: [['Once', 0, 0.3]], duration: 1.0 }) };
    return { ok: false, status: 404 };
  };

  const app = buildHostedRelayApp({ db, verifyIdTokenImpl, fetchImpl });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Unauthenticated -> 401 on all 9 routes, 0 upstream calls
    for (const route of ALL_NINE_ROUTES) {
      const res = await sendRoute(baseUrl, route, { 'X-Household-Code': 'TEST1234' });
      assert.equal(res.status, 401, `${route.method} ${route.path} unauthenticated must be 401`);
    }
    assert.equal(upstreamCalls, 0, 'unauthenticated requests must never reach the Pi');

    // 2. Invalid/expired token -> 401 on all 9 routes, 0 upstream calls
    for (const route of ALL_NINE_ROUTES) {
      const res = await sendRoute(baseUrl, route, { Authorization: 'Bearer bad-token', 'X-Household-Code': 'TEST1234' });
      assert.equal(res.status, 401, `${route.method} ${route.path} bad token must be 401`);
    }
    assert.equal(upstreamCalls, 0);

    // 3. Non-member, revoked, parentUids-only, user_households-only, missing code, retired HERO-8842 -> 403
    const forbiddenCases = [
      { label: 'outsider', headers: { Authorization: 'Bearer tok-outsider', 'X-Household-Code': 'TEST1234' } },
      { label: 'revoked', headers: { Authorization: 'Bearer tok-revoked', 'X-Household-Code': 'TEST1234' } },
      { label: 'parentUids-only', headers: { Authorization: 'Bearer tok-parent-only', 'X-Household-Code': 'TEST1234' } },
      { label: 'self-linked user_households', headers: { Authorization: 'Bearer tok-self-linked', 'X-Household-Code': 'TEST1234' } },
      { label: 'missing household header', headers: { Authorization: 'Bearer tok-member' } },
      { label: 'retired shared HERO-8842', headers: { Authorization: 'Bearer tok-member', 'X-Household-Code': 'HERO-8842' } }
    ];
    for (const c of forbiddenCases) {
      const res = await sendRoute(baseUrl, ALL_NINE_ROUTES[4], c.headers); // POST /api/local/tts
      assert.equal(res.status, 403, `${c.label} must get 403`);
    }
    assert.equal(upstreamCalls, 0, 'forbidden callers must never reach the Pi');

    // 4. Verified household member -> 200 on all 9 routes with PI_RELAY_TOKEN attached upstream
    for (const route of ALL_NINE_ROUTES) {
      const res = await sendRoute(baseUrl, route, { Authorization: 'Bearer tok-member', 'X-Household-Code': 'test1234' });
      assert.equal(res.status, 200, `${route.method} ${route.path} verified member must succeed`);
    }
    assert.equal(upstreamCalls, 9, 'all nine routes relayed for verified member');
    assert.ok(seenUpstreamAuth.every((a) => a === `Bearer ${RELAY_TOKEN}`), 'PI_RELAY_TOKEN attached only after auth');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

await test('fails closed with 503 when Firebase Admin SDK is unavailable', async () => {
  let upstreamCalls = 0;
  const app = buildHostedRelayApp({
    db: null,
    verifyIdTokenImpl: async () => ({ uid: 'member-uid' }),
    fetchImpl: async () => { upstreamCalls++; return { ok: true, status: 200, json: async () => ({}) }; }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await sendRoute(baseUrl, ALL_NINE_ROUTES[4], {
      Authorization: 'Bearer tok-member',
      'X-Household-Code': 'TEST1234'
    });
    assert.equal(res.status, 503);
    assert.equal(upstreamCalls, 0);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

await test('handleStoryAudio enforces takeSlot() concurrency cap and per-household hourly cap', async () => {
  let release;
  const blocker = new Promise((r) => { release = r; });
  let t = 1000;
  const h = createPiRelayHandlers({
    env: RELAY_ENV,
    now: () => t,
    fetchImpl: async () => {
      await blocker;
      return { ok: true, status: 200, json: async () => ({ status: 'rendering', id: VALID_STORY_ID }) };
    }
  });
  const a = mockRes(); const b = mockRes(); const c = mockRes();
  const pa = h.handleStoryAudio({ body: { text: 'Chapter 1' }, householdAuth: { householdCode: 'TEST1234' } }, a);
  const pb = h.handleStoryAudio({ body: { text: 'Chapter 2' }, householdAuth: { householdCode: 'TEST1234' } }, b);
  await h.handleStoryAudio({ body: { text: 'Chapter 3' }, householdAuth: { householdCode: 'TEST1234' } }, c);
  assert.equal(c.statusCode, 429, '3rd concurrent handleStoryAudio request must be rejected with 429');
  release();
  await pa;
  await pb;
  assert.equal(a.statusCode, 202);
  assert.equal(b.statusCode, 202);

  // Per-household hourly cap (120/hr): one household cannot exhaust the 300/hr instance budget
  const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };
  const fast = createPiRelayHandlers({
    env: RELAY_ENV,
    now: () => t,
    logger: quietLogger,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ready', id: VALID_STORY_ID }) })
  });
  for (let i = 0; i < 120; i++) {
    const r = mockRes();
    await fast.handleStoryAudio({ body: { text: `Line ${i}` }, householdAuth: { householdCode: 'HOUSE1' } }, r);
    assert.equal(r.statusCode, 200);
  }
  const capped = mockRes();
  await fast.handleStoryAudio({ body: { text: 'Line 121' }, householdAuth: { householdCode: 'HOUSE1' } }, capped);
  assert.equal(capped.statusCode, 429, 'household hitting 120/hr cap gets 429');
  const otherHouse = mockRes();
  await fast.handleStoryAudio({ body: { text: 'Other line' }, householdAuth: { householdCode: 'HOUSE2' } }, otherHouse);
  assert.equal(otherHouse.statusCode, 200, 'another household is unaffected by HOUSE1 cap');
});

await test('server.js mounts requirePiRelayAuth on all nine hosted relay routes and keeps Pi LAN else-branch intact', () => {
  const serverSrc = fs.readFileSync('server.js', 'utf8');
  for (const line of [
    "app.get('/api/voice/status', voiceLimiter, requirePiRelayAuth, relay.handleVoiceStatus)",
    "app.post('/api/voice/stt', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleVoiceStt)",
    "app.post('/api/voice/tts', voiceLimiter, requirePiRelayAuth, relay.handleVoiceTts)",
    "app.get('/api/local/status', voiceLimiter, requirePiRelayAuth, relay.handleLocalStatus)",
    "app.post('/api/local/tts', voiceLimiter, requirePiRelayAuth, relay.handleLocalTts)",
    "app.post('/api/local/stt', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalStt)",
    "app.post('/api/local/stt-fast', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalSttFast)",
    "app.post('/api/local/story-audio', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudio)",
    "app.post('/api/local/story-audio/batch', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudioBatch)",
    "app.get('/api/local/story-audio/:id.wav', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudioFile)"
  ]) {
    assert.ok(serverSrc.includes(line), `server.js missing: ${line}`);
  }
  assert.ok(serverSrc.includes('app.post(\'/api/local/tts\', voiceLimiter, localAi.handleTts)'), 'Pi LAN branch preserved');
});

await test('CORS preflight on /local/* and /voice/* allows Authorization and X-Household-Code for family origins', () => {
  const cors = createApiCors({ env: {} });
  for (const p of ['/local/tts', '/local/story-audio', '/voice/status']) {
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      end() { return this; }
    };
    cors({ method: 'OPTIONS', path: p, headers: { origin: 'https://little-heroes-quest-8842.web.app' } }, res, () => {});
    assert.equal(res.statusCode, 204);
    assert.ok(headers['access-control-allow-headers'].includes('Authorization'), `${p} must allow Authorization`);
    assert.ok(headers['access-control-allow-headers'].includes('X-Household-Code'), `${p} must allow X-Household-Code`);
  }
});

await test('throttled security logs emit pi_relay_auth_rejected with hashed IP and never leak tokens', async () => {
  resetSecurityLogThrottleForTest();
  const lines = [];
  const origWrite = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => {
    const text = String(chunk);
    if (text.includes('pi_relay_auth_rejected')) { lines.push(text); return true; }
    return origWrite.call(process.stderr, chunk, ...rest);
  };
  try {
    const db = createMockDb({ households: { TEST1234: {} } });
    for (let i = 0; i < 4; i++) {
      const r = await verifyHouseholdMemberRequest(
        { method: 'POST', originalUrl: '/api/local/tts', ip: '198.51.100.7', socket: { remoteAddress: '198.51.100.7' }, headers: { authorization: 'Bearer super-secret-id-token' } },
        'TEST1234',
        {
          getAdminDbImpl: async () => db,
          verifyIdTokenImpl: async () => { const e = new Error('expired'); e.code = 'auth/id-token-expired'; throw e; },
          eventPrefix: 'pi_relay_auth',
          serviceName: 'Pi voice relay'
        }
      );
      assert.equal(r.status, 401);
    }
  } finally {
    process.stderr.write = origWrite;
  }
  assert.equal(lines.length, 1, 'repeated rejections are throttled');
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.event, 'pi_relay_auth_rejected');
  assert.equal(entry.statusCode, 401);
  assert.match(entry.callerIpHash, /^ip_[0-9a-f]{16}$/);
  assert.ok(!lines[0].includes('super-secret-id-token'));
  assert.ok(!lines[0].includes('198.51.100.7'));
});

await test('frontend clients attach Authorization + X-Household-Code and fall back cleanly on 401/403', async () => {
  const fakeStorage = {
    data: { little_heroes_adventure_master_v10: JSON.stringify({ household: { syncCode: 'HERO-ABCD1234' } }) },
    getItem(k) { return this.data[k] ?? null; }
  };
  assert.equal(readStoredHouseholdCode(fakeStorage), 'HERO-ABCD1234');
  const retiredStorage = { getItem: () => JSON.stringify({ household: { syncCode: 'HERO-8842' } }) };
  assert.equal(readStoredHouseholdCode(retiredStorage), '', 'retired shared code never sent');

  const fakeAuth = { currentUser: { getIdToken: async () => 'fb-token-123' } };
  const hdrs = await getVoiceAuthHeaders({ authImpl: fakeAuth, storage: fakeStorage });
  assert.equal(hdrs.Authorization, 'Bearer fb-token-123');
  assert.equal(hdrs['X-Household-Code'], 'HERO-ABCD1234');

  // localVoiceService attaches headers and falls back cleanly on 401
  const origFetch = globalThis.fetch;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  const origAudio = globalThis.Audio;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, headers: init?.headers || {} });
    if (String(url).includes('/status')) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ tts: true, stt: true }) };
    }
    if (String(url).includes('/tts')) {
      return { ok: false, status: 401, blob: async () => new Blob([]) };
    }
    if (String(url).includes('/stt')) {
      return { ok: false, status: 403, json: async () => ({ error: 'Not a member' }) };
    }
    return { ok: true, status: 200, blob: async () => new Blob([WAV_BYTES], { type: 'audio/wav' }) };
  };
  URL.createObjectURL = () => 'blob:voice-auth-test';
  URL.revokeObjectURL = () => {};
  try {
    resetLocalAiStatusCache();
    const st = await getLocalAiStatus({ force: true, authImpl: fakeAuth, householdCode: 'HERO-ABCD1234' });
    assert.deepEqual(st, { tts: true, stt: true });
    assert.equal(seen[0].headers.Authorization, 'Bearer fb-token-123');
    assert.equal(seen[0].headers['X-Household-Code'], 'HERO-ABCD1234');

    const ttsUrl = await fetchLocalSpeechUrl('Hi Rex', { authImpl: fakeAuth, householdCode: 'HERO-ABCD1234' });
    assert.equal(ttsUrl, null, '401 falls back to null (Web Speech)');
    assert.equal(seen[1].headers.Authorization, 'Bearer fb-token-123');
    assert.equal(seen[1].headers['X-Household-Code'], 'HERO-ABCD1234');

    const transcript = await transcribeWithLocalWhisper(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }), {
      fast: true,
      authImpl: fakeAuth,
      householdCode: 'HERO-ABCD1234'
    });
    assert.equal(transcript, null, '403 falls back to null');
    assert.equal(seen[2].headers.Authorization, 'Bearer fb-token-123');
    assert.equal(seen[2].headers['X-Household-Code'], 'HERO-ABCD1234');

    // kokoroAudioClient sends auth headers on POST /story-audio AND GET /story-audio/:id.wav (no query token)
    const kokoroSeen = [];
    const kokoroFetch = async (url, init) => {
      kokoroSeen.push({ url, headers: init?.headers || {} });
      if (String(url).endsWith('.wav')) {
        return { ok: true, status: 200, blob: async () => new Blob([WAV_BYTES], { type: 'audio/wav' }) };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id: VALID_STORY_ID, words: [] }) };
    };
    const audioSrcs = [];
    globalThis.Audio = class {
      constructor(src) { audioSrcs.push(src); }
      addEventListener() {}
      play() { return Promise.resolve(); }
      pause() {}
    };
    const client = createKokoroAudioClient();
    await client.prepare('Bedtime story line', { fetchImpl: kokoroFetch, authImpl: fakeAuth, householdCode: 'HERO-ABCD1234' });
    assert.equal(kokoroSeen[0].headers.Authorization, 'Bearer fb-token-123');
    assert.equal(kokoroSeen[0].headers['X-Household-Code'], 'HERO-ABCD1234');
    assert.equal(client.play('Bedtime story line', { fetchImpl: kokoroFetch, authImpl: fakeAuth, householdCode: 'HERO-ABCD1234' }), true);
    for (let t = 0; t < 200 && (kokoroSeen.length < 2 || audioSrcs.length < 1); t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(kokoroSeen.length, 2);
    assert.ok(kokoroSeen[1].url.endsWith(`/api/local/story-audio/${VALID_STORY_ID}.wav`));
    assert.ok(!kokoroSeen[1].url.includes('?'), 'never puts token in query string');
    assert.equal(kokoroSeen[1].headers.Authorization, 'Bearer fb-token-123');
    assert.equal(kokoroSeen[1].headers['X-Household-Code'], 'HERO-ABCD1234');
    assert.equal(audioSrcs[0], 'blob:voice-auth-test');
    client.stop();
  } finally {
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    globalThis.Audio = origAudio;
  }

  // voiceLab/main.js imports and uses getVoiceAuthHeaders on all 3 /api/voice/* calls
  const voiceLabSrc = fs.readFileSync('src/voiceLab/main.js', 'utf8');
  assert.ok(voiceLabSrc.includes('getVoiceAuthHeaders'));
  assert.ok((voiceLabSrc.match(/await getVoiceAuthHeaders\(\)/g) || []).length >= 3);
});

await test('end-to-end Pi + hosted relay harness: unauthenticated /api/local/tts and /api/local/story-audio return 401 and write 0 .wav files', async () => {
  const storyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-auth-story-'));
  let piHits = 0;
  const piApp = express();
  piApp.use(express.json());
  const piEnv = {
    PIPER_URL: 'http://127.0.0.1:5000',
    KOKORO_URL: 'http://127.0.0.1:5010',
    LOCAL_AI_RELAY_TOKEN: RELAY_TOKEN,
    STORY_AUDIO_DIR: storyDir
  };
  const localAi = createLocalAiHandlers({
    env: piEnv,
    fetchImpl: async () => {
      piHits++;
      return { ok: true, status: 200, arrayBuffer: async () => WAV_BYTES.buffer.slice(WAV_BYTES.byteOffset, WAV_BYTES.byteOffset + WAV_BYTES.byteLength) };
    }
  });
  const storyAudio = createStoryAudioService({
    env: piEnv,
    fetchImpl: async () => {
      piHits++;
      return { ok: true, status: 200, json: async () => ({ wav: WAV_BYTES.toString('base64'), words: [], duration: 1 }) };
    }
  });
  const piLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });
  piApp.post('/api/local/tts', piLimiter, localAi.handleTts);
  piApp.post('/api/local/story-audio', piLimiter, storyAudio.handleRequest);
  const piServer = piApp.listen(0, '127.0.0.1');
  await new Promise((resolve) => piServer.once('listening', resolve));
  const piPort = piServer.address().port;

  // Hosted relay app pointing at the Pi via a custom fetch that adds Tailscale-Funnel-Request: 1
  const db = createMockDb({
    households: { TEST1234: {} },
    members: { 'TEST1234/member-uid': { role: 'parent' } }
  });
  const relayApp = buildHostedRelayApp({
    db,
    verifyIdTokenImpl: async (tok) => {
      if (tok === 'valid-member') return { uid: 'member-uid' };
      throw new Error('bad token');
    },
    fetchImpl: (url, init) => {
      const localPath = String(url).replace(RELAY_ENV.PI_RELAY_URL, '');
      return fetch(`http://127.0.0.1:${piPort}/api/local${localPath}`, {
        ...init,
        headers: { ...(init?.headers || {}), 'Tailscale-Funnel-Request': '1' }
      });
    }
  });
  const relayServer = relayApp.listen(0, '127.0.0.1');
  await new Promise((resolve) => relayServer.once('listening', resolve));
  const relayBase = `http://127.0.0.1:${relayServer.address().port}`;

  try {
    const ttsRes = await fetch(`${relayBase}/api/local/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.7' },
      body: JSON.stringify({ text: 'hello canary' })
    });
    const storyRes = await fetch(`${relayBase}/api/local/story-audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.7' },
      body: JSON.stringify({ text: 'canary story chapter' })
    });
    assert.equal(ttsRes.status, 401);
    assert.equal(storyRes.status, 401);
    assert.equal(piHits, 0, 'Pi must not be contacted');
    const wavs = fs.readdirSync(storyDir).filter((f) => f.endsWith('.wav'));
    assert.equal(wavs.length, 0, '0 .wav files written to STORY_AUDIO_DIR');

    // Verified member succeeds end-to-end through the relay to the Pi
    const okTts = await fetch(`${relayBase}/api/local/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.7',
        Authorization: 'Bearer valid-member',
        'X-Household-Code': 'TEST1234'
      },
      body: JSON.stringify({ text: 'hello family' })
    });
    assert.equal(okTts.status, 200);
    assert.equal(okTts.headers.get('content-type'), 'audio/wav');
    assert.equal(piHits, 1);
  } finally {
    relayServer.closeAllConnections?.();
    piServer.closeAllConnections?.();
    await new Promise((resolve) => relayServer.close(resolve));
    await new Promise((resolve) => piServer.close(resolve));
    fs.rmSync(storyDir, { recursive: true, force: true });
  }
});

if (failures) {
  console.error(`\n❌ ${failures} Pi voice relay auth check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\n✅ All Pi voice relay auth checks passed');
}
