// Regression tests for image proxy household membership auth, household-keyed rate limiting,
// CORS X-Household-Code/Authorization allowance, client household header attachment, and fallback SVG XML escaping.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  clearImageGenCache,
  createRequireImageAuthMiddleware,
  createStoryIllustrationHandler,
  generateStorybookSvgDataUri
} from '../server/imageGenService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { resetSecurityLogThrottleForTest } from '../server/securityLogger.js';
import { getBearerAuthHeaders, getHouseholdAuthHeaders } from '../src/services/serverApi.js';
import { RETIRED_SHARED_HOUSEHOLD_CODES } from '../src/utils/householdHeuristics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RETIRED_CODE = RETIRED_SHARED_HOUSEHOLD_CODES[0];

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

function createMockAdminDb(households = {}) {
  const makeDocRef = (kind, code, uid = null) => ({
    kind,
    code,
    uid,
    collection(sub) {
      if (kind === 'household' && sub === 'members') {
        return {
          doc(memberUid) {
            return makeDocRef('member', code, memberUid);
          }
        };
      }
      throw new Error(`Unexpected subcollection: ${sub}`);
    },
    async get() {
      const hh = households[code];
      if (kind === 'household') {
        return hh
          ? { exists: true, data: () => ({ revokedUids: hh.revokedUids || [] }) }
          : { exists: false, data: () => undefined };
      }
      if (kind === 'member') {
        const isMember = Boolean(hh && Array.isArray(hh.members) && hh.members.includes(uid));
        return isMember
          ? { exists: true, data: () => ({ role: 'member' }) }
          : { exists: false, data: () => undefined };
      }
      return { exists: false, data: () => undefined };
    }
  });

  return {
    collection(name) {
      if (name !== 'households') throw new Error(`Unexpected collection: ${name}`);
      return {
        doc(code) {
          return makeDocRef('household', code);
        }
      };
    },
    async getAll(...args) {
      const refs = args.filter((a) => a && typeof a.get === 'function');
      return Promise.all(refs.map((ref) => ref.get()));
    }
  };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

console.log('🧪 Image proxy household auth, rate limiting, CORS, and SVG escaping');

await test('server.js mounts requireImageAuth before handleStoryIllustrationRequest on both routes', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(src, /app\.post\('\/api\/story\/illustration',\s*requireImageAuth,\s*handleStoryIllustrationRequest\)/);
  assert.match(src, /app\.post\('\/api\/ai\/image',\s*requireImageAuth,\s*handleStoryIllustrationRequest\)/);
});

await test('unauthenticated, invalid-household, non-member anonymous, and revoked-member POSTs return 401/403 with zero upstream fetches', async () => {
  resetSecurityLogThrottleForTest();
  clearImageGenCache();
  let workerCalls = 0;

  const mockDb = createMockAdminDb({
    FAM12345: {
      members: ['uid-valid-1', 'uid-revoked-1'],
      revokedUids: ['uid-revoked-1']
    }
  });
  const getAdminDbImpl = async () => mockDb;
  const verifyIdTokenImpl = async (token) => {
    if (token === 'valid-token-1') return { uid: 'uid-valid-1' };
    if (token === 'revoked-token-1') return { uid: 'uid-revoked-1' };
    if (token.startsWith('anon-token-')) {
      return {
        uid: `anon-probe-uid-${token}`,
        firebase: { sign_in_provider: 'anonymous' }
      };
    }
    const err = new Error('invalid');
    err.code = 'auth/argument-error';
    throw err;
  };
  const env = { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' };
  const requireAuth = createRequireImageAuthMiddleware({ env, getAdminDbImpl, verifyIdTokenImpl });
  const handler = createStoryIllustrationHandler({
    env,
    getAdminDbImpl,
    verifyIdTokenImpl,
    fetchImpl: async () => {
      workerCalls++;
      return new Response(JSON.stringify({ dataUri: 'data:image/jpeg;base64,AAAA' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  const app = express();
  app.use(express.json());
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });
  app.post('/api/story/illustration', limiter, requireAuth, handler);
  app.post('/api/ai/image', limiter, requireAuth, handler);

  await withServer(app, async (baseUrl) => {
    for (const route of ['/api/story/illustration', '/api/ai/image']) {
      // Missing Authorization header -> 401
      const resMissing = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Household-Code': 'FAM12345' },
        body: JSON.stringify({ sessionId: 'verify-unauth-1', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resMissing.status, 401, `${route} without token must return 401`);
      assert.equal(resMissing.headers.get('cache-control'), 'no-store');
      const bodyMissing = await resMissing.json();
      assert.equal(bodyMissing.success, false);

      // Invalid Bearer token with household code -> 401
      const resBad = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bad-token',
          'X-Household-Code': 'FAM12345'
        },
        body: JSON.stringify({ sessionId: 'verify-unauth-2', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resBad.status, 401, `${route} with invalid token must return 401`);

      // Missing household code -> 403
      const resNoHousehold = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token-1' },
        body: JSON.stringify({ sessionId: 'verify-no-hh', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resNoHousehold.status, 403, `${route} without household code must return 403`);

      // Malformed household code -> 403
      const resBadHousehold = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token-1',
          'X-Household-Code': '!!'
        },
        body: JSON.stringify({ sessionId: 'verify-bad-hh', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resBadHousehold.status, 403, `${route} with malformed household code must return 403`);

      // Retired shared household code -> 403
      const resRetiredHousehold = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token-1',
          'X-Household-Code': RETIRED_CODE
        },
        body: JSON.stringify({ sessionId: 'verify-retired-hh', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resRetiredHousehold.status, 403, `${route} with retired household code must return 403`);

      // Non-member anonymous token without household code -> 403 (exact proof check)
      const resAnonNoHh = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer anon-token-1' },
        body: JSON.stringify({ sessionId: 'probe-ai-1', prompt: 'probe-image-auth-ai' })
      });
      assert.equal(resAnonNoHh.status, 403, `${route} with anonymous non-member token without household code must return 403`);

      // Non-member anonymous token targeting an existing household -> 403
      const resAnonOutsider = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer anon-token-2',
          'X-Household-Code': 'FAM12345'
        },
        body: JSON.stringify({ sessionId: 'probe-ai-2', prompt: 'probe-image-auth-outsider' })
      });
      assert.equal(resAnonOutsider.status, 403, `${route} with non-member anonymous token must return 403`);

      // Revoked household member -> 403
      const resRevoked = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer revoked-token-1',
          'X-Household-Code': 'FAM12345'
        },
        body: JSON.stringify({ sessionId: 'verify-revoked', prompt: 'revoked member request' })
      });
      assert.equal(resRevoked.status, 403, `${route} with revoked household member must return 403`);
    }

    assert.equal(workerCalls, 0, 'unauthorized requests must never reach CLOUDFLARE_IMAGE_API_URL');

    // Valid household member via X-Household-Code header -> 200 and forwards to Worker
    for (const [idx, route] of ['/api/story/illustration', '/api/ai/image'].entries()) {
      const resOk = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token-1',
          'X-Household-Code': 'FAM12345'
        },
        body: JSON.stringify({ sessionId: `verify-auth-${idx}`, prompt: `a glowing lantern ${idx}` })
      });
      assert.equal(resOk.status, 200, `${route} with verified household member must return 200`);
      const bodyOk = await resOk.json();
      assert.equal(bodyOk.success, true);
      assert.equal(bodyOk.provider, 'cloudflare-workers-ai');
    }

    // Valid household member via req.body.householdCode fallback -> 200
    const resBodyHh = await fetch(`${baseUrl}/api/story/illustration`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-1'
      },
      body: JSON.stringify({
        householdCode: 'FAM12345',
        sessionId: 'verify-auth-body-hh',
        prompt: 'a glowing lantern via body householdCode'
      })
    });
    assert.equal(resBodyHh.status, 200, 'body.householdCode fallback must succeed for verified member');
    assert.equal(workerCalls, 3);
  });
});

await test('direct handler invocation without middleware also fails closed with 401 and 503 when Admin Auth or Admin Firestore is unavailable', async () => {
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  const mockDb = createMockAdminDb({ FAM12345: { members: ['uid-1'] } });

  const handlerNoAdminAuth = createStoryIllustrationHandler({
    env: {},
    getAdminDbImpl: async () => mockDb,
    getAdminAuthImpl: async () => null
  });

  // Missing token -> 401
  const res1 = makeRes();
  await handlerNoAdminAuth({ headers: {}, socket: { remoteAddress: '127.0.0.1' }, body: { prompt: 'hello' } }, res1);
  assert.equal(res1.statusCode, 401);

  // Token + household supplied but Admin Auth unavailable -> 503 fail closed
  const res2 = makeRes();
  await handlerNoAdminAuth({
    headers: { authorization: 'Bearer some-token', 'x-household-code': 'FAM12345' },
    socket: { remoteAddress: '127.0.0.1' },
    body: { prompt: 'hello' }
  }, res2);
  assert.equal(res2.statusCode, 503);

  // Token + household supplied but Admin Firestore unavailable -> 503 fail closed
  const handlerNoAdminDb = createStoryIllustrationHandler({
    env: {},
    getAdminDbImpl: async () => null,
    verifyIdTokenImpl: async () => ({ uid: 'uid-1' })
  });
  const res3 = makeRes();
  await handlerNoAdminDb({
    headers: { authorization: 'Bearer some-token', 'x-household-code': 'FAM12345' },
    socket: { remoteAddress: '127.0.0.1' },
    body: { prompt: 'hello' }
  }, res3);
  assert.equal(res3.statusCode, 503);
});

await test('explicit ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY=1 works on local loopback only and is ignored on Cloud Run or public IPs', async () => {
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  const mockFetch = async () => new Response(JSON.stringify({ dataUri: 'data:image/jpeg;base64,BBBB' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });

  // Local Pi/dev loopback with explicit flag -> allowed
  const localHandler = createStoryIllustrationHandler({
    env: { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    fetchImpl: mockFetch
  });
  const resLocal = makeRes();
  await localHandler({ headers: {}, socket: { remoteAddress: '127.0.0.1' }, body: { sessionId: 'local-1', prompt: 'moon' } }, resLocal);
  assert.equal(resLocal.statusCode, 200);
  assert.equal(resLocal.body.success, true);

  // Public IP with explicit flag -> rejected with 401
  const resPublic = makeRes();
  await localHandler({ headers: {}, socket: { remoteAddress: '203.0.113.55' }, body: { sessionId: 'pub-1', prompt: 'moon' } }, resPublic);
  assert.equal(resPublic.statusCode, 401);

  // Hosted Cloud Run (K_SERVICE set) even with flag + loopback -> rejected with 401
  const hostedHandler = createStoryIllustrationHandler({
    env: { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', K_SERVICE: 'little-heroes-web', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    fetchImpl: mockFetch
  });
  const resHosted = makeRes();
  await hostedHandler({ headers: {}, socket: { remoteAddress: '127.0.0.1' }, body: { sessionId: 'hosted-1', prompt: 'moon' } }, resHosted);
  assert.equal(resHosted.statusCode, 401);

  // Tunnelled/proxied request (cloudflared on the Pi arrives from loopback) with flag -> rejected with 401
  for (const fwd of [{ 'cf-connecting-ip': '198.51.100.7' }, { 'x-forwarded-for': '198.51.100.7' }]) {
    const resProxied = makeRes();
    await localHandler({ headers: fwd, socket: { remoteAddress: '127.0.0.1' }, body: { sessionId: 'proxied-1', prompt: 'moon' } }, resProxied);
    assert.equal(resProxied.statusCode, 401);
  }
});

await test('rate limiting is keyed by verified household and cannot be bypassed by rotating X-Forwarded-For or member UIDs', async () => {
  clearImageGenCache();
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  const mockDb = createMockAdminDb({
    FAMRL001: { members: ['uid-rate-limit-a1', 'uid-rate-limit-a2'] },
    FAMRL002: { members: ['uid-rate-limit-b'] }
  });
  const handler = createStoryIllustrationHandler({
    env: { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    getAdminDbImpl: async () => mockDb,
    verifyIdTokenImpl: async (token) => {
      if (token === 'tok-a1') return { uid: 'uid-rate-limit-a1' };
      if (token === 'tok-a2') return { uid: 'uid-rate-limit-a2' };
      return { uid: 'uid-rate-limit-b' };
    },
    fetchImpl: async () => new Response(JSON.stringify({ dataUri: 'data:image/jpeg;base64,CCCC' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  });

  // 30 requests for FAMRL001 rotating both X-Forwarded-For and member UIDs
  for (let i = 0; i < 30; i++) {
    const res = makeRes();
    await handler({
      headers: {
        authorization: i % 2 === 0 ? 'Bearer tok-a1' : 'Bearer tok-a2',
        'x-household-code': 'FAMRL001',
        'x-forwarded-for': `198.51.100.${i + 1}`
      },
      socket: { remoteAddress: '127.0.0.1' },
      body: { sessionId: `rl-a-${i}`, prompt: `prompt ${i}` }
    }, res);
    assert.equal(res.statusCode, 200, `request ${i + 1} should succeed`);
  }

  // 31st request for FAMRL001 with rotated UID and X-Forwarded-For must be rate limited (429)
  const res31 = makeRes();
  await handler({
    headers: {
      authorization: 'Bearer tok-a2',
      'x-household-code': 'FAMRL001',
      'x-forwarded-for': '203.0.113.250'
    },
    socket: { remoteAddress: '127.0.0.1' },
    body: { sessionId: 'rl-a-31', prompt: 'prompt 31' }
  }, res31);
  assert.equal(res31.statusCode, 429, 'rotating X-Forwarded-For or member UIDs must not bypass household rate limit');

  // Different verified household FAMRL002 still succeeds
  const resOtherHousehold = makeRes();
  await handler({
    headers: {
      authorization: 'Bearer tok-b',
      'x-household-code': 'FAMRL002',
      'x-forwarded-for': '203.0.113.250'
    },
    socket: { remoteAddress: '127.0.0.1' },
    body: { sessionId: 'rl-b-1', prompt: 'prompt other household' }
  }, resOtherHousehold);
  assert.equal(resOtherHousehold.statusCode, 200);
});

await test('fallback SVG escapes XML special characters across all interpolated fields and bounds lengths', async () => {
  const canaryMarker = '<desc data-canary="1">x</desc>';
  const payload = `CANARY</text>${canaryMarker}<text>`;

  // 1) Direct unit check of generateStorybookSvgDataUri
  const uri = generateStorybookSvgDataUri({
    realmId: 'toString', // prototype key must safely fall back to space palette
    heroName: payload,
    petName: `Rex's "Buddy" <script>`,
    chapterNumber: `2 & <tag>`,
    realmName: `Woods > "Sky" & 'Stars'`
  });
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'));
  const decoded = Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
  assert.ok(!decoded.includes(canaryMarker), 'raw canary SVG element must not appear');
  assert.ok(decoded.includes('&lt;desc data-canary=&quot;1&quot;&gt;x&lt;/desc&gt;'), 'canary must be XML-escaped');
  assert.ok(!decoded.includes('<script>'), 'script tag must not appear unescaped');
  assert.ok(decoded.includes('Rex&#39;s &quot;Buddy&quot; &lt;script&gt;'));
  assert.ok(decoded.includes('Chapter 2 &amp; &lt;tag&gt;'));
  assert.ok(decoded.includes('Woods &gt; &quot;Sky&quot; &amp; &#39;Stars&#39;'));
  assert.ok(decoded.includes('stop-color="#07131d"'), 'prototype realmId must fall back to space colors');

  // 2) Non-string / null coercion, control-character stripping, and length bounding
  const uriCoerced = generateStorybookSvgDataUri({
    realmId: null,
    heroName: null,
    petName: 12345,
    chapterNumber: undefined,
    realmName: `Star\x00\x07\x1f\x7f${'A'.repeat(500)}`
  });
  const decodedCoerced = Buffer.from(uriCoerced.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
  assert.ok(decodedCoerced.includes('Little Hero &amp; 12345 • Chapter 1'));
  assert.ok(decodedCoerced.includes('Star    AAAA'), 'control characters must be normalized to spaces');
  assert.ok(!decodedCoerced.includes('A'.repeat(100)), 'overlong realmName must be bounded');

  // 3) End-to-end Express fallback when Worker fails
  clearImageGenCache();
  const mockDb = createMockAdminDb({ FAMSVG01: { members: ['uid-svg-fallback'] } });
  const getAdminDbImpl = async () => mockDb;
  const verifyIdTokenImpl = async () => ({ uid: 'uid-svg-fallback' });
  const env = { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' };
  const app = express();
  app.use(express.json());
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });
  app.post(
    '/api/story/illustration',
    limiter,
    createRequireImageAuthMiddleware({ env, getAdminDbImpl, verifyIdTokenImpl }),
    createStoryIllustrationHandler({
      env,
      getAdminDbImpl,
      verifyIdTokenImpl,
      fetchImpl: async () => new Response('upstream down', { status: 502 })
    })
  );

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/story/illustration`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-svg-token',
        'X-Household-Code': 'FAMSVG01'
      },
      body: JSON.stringify({
        sessionId: 'svg-escape-e2e',
        heroName: payload,
        petName: 'Rex',
        chapterNumber: 1,
        realmName: 'Starlight Woods',
        prompt: 'starlight forest'
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.isFallback, true);
    assert.ok(body.imageUrl.startsWith('data:image/svg+xml;base64,'));
    const svgDecoded = Buffer.from(body.imageUrl.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
    assert.ok(!svgDecoded.includes(canaryMarker), 'e2e fallback SVG must not contain raw canary element');
    assert.ok(svgDecoded.includes('&lt;desc data-canary='), 'e2e fallback SVG must escape canary element');
  });
});

await test('CORS allows Authorization and X-Household-Code headers on /story/illustration and /ai/image for allowlisted origins', () => {
  const cors = createApiCors({ env: {} });
  const runCors = (reqPath) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      end() { return this; }
    };
    cors({ method: 'OPTIONS', path: reqPath, headers: { origin: 'https://little-heroes-quest-8842.web.app' } }, res, () => {});
    return res;
  };

  for (const route of ['/story/illustration', '/ai/image']) {
    const res = runCors(route);
    assert.equal(res.statusCode, 204);
    const allowedHeaders = String(res.headers['access-control-allow-headers'] || '');
    assert.ok(allowedHeaders.includes('Authorization'), `CORS for ${route} must allow Authorization header`);
    assert.ok(allowedHeaders.includes('X-Household-Code'), `CORS for ${route} must allow X-Household-Code header`);
  }
});

await test('joined anonymous child-tablet household members are accepted on both routes while non-member anonymous tokens are rejected with 403', async () => {
  clearImageGenCache();
  let workerCalls = 0;

  const mockDb = createMockAdminDb({
    FAMKID01: { members: ['anon-kid-uid-1'] }
  });
  const getAdminDbImpl = async () => mockDb;
  const verifyIdTokenImpl = async (token) => {
    if (token === 'anon-kid-token-1') {
      return {
        uid: 'anon-kid-uid-1',
        firebase: { sign_in_provider: 'anonymous' }
      };
    }
    if (token === 'anon-stranger-token-1') {
      return {
        uid: 'anon-stranger-uid-1',
        firebase: { sign_in_provider: 'anonymous' }
      };
    }
    const err = new Error('invalid');
    err.code = 'auth/argument-error';
    throw err;
  };
  const env = { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' };
  const requireAuth = createRequireImageAuthMiddleware({ env, getAdminDbImpl, verifyIdTokenImpl });
  const handler = createStoryIllustrationHandler({
    env,
    getAdminDbImpl,
    verifyIdTokenImpl,
    fetchImpl: async () => {
      workerCalls++;
      return new Response(JSON.stringify({ dataUri: 'data:image/jpeg;base64,DDDD' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  // Non-member anonymous token -> 403
  for (const route of ['/api/story/illustration', '/api/ai/image']) {
    const reqStranger = {
      method: 'POST',
      originalUrl: route,
      headers: {
        authorization: 'Bearer anon-stranger-token-1',
        'x-household-code': 'FAMKID01'
      },
      socket: { remoteAddress: '127.0.0.1' },
      body: { sessionId: 'anon-stranger-1', prompt: 'unauthorized prompt' }
    };
    const resStranger = makeRes();
    let nextCalled = false;
    await requireAuth(reqStranger, resStranger, () => { nextCalled = true; });
    assert.equal(nextCalled, false, `${route} middleware must reject non-member anonymous token`);
    assert.equal(resStranger.statusCode, 403);
  }
  assert.equal(workerCalls, 0);

  // Joined anonymous child-tablet household member -> 200
  for (const [idx, route] of ['/api/story/illustration', '/api/ai/image'].entries()) {
    const req = {
      method: 'POST',
      originalUrl: route,
      headers: {
        authorization: 'Bearer anon-kid-token-1',
        'x-household-code': 'FAMKID01'
      },
      socket: { remoteAddress: '127.0.0.1' },
      body: { sessionId: `anon-kid-${idx}`, prompt: `a cozy bedtime lantern ${idx}` }
    };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true, `${route} middleware must accept joined anonymous household member`);
    assert.equal(req.imageAuth?.uid, 'anon-kid-uid-1');
    assert.equal(req.imageAuth?.householdCode, 'FAMKID01');

    await handler(req, res);
    assert.equal(res.statusCode, 200, `${route} handler must allow joined anonymous household member`);
    assert.equal(res.body?.success, true);
  }
  assert.equal(workerCalls, 2);
});

await test('getBearerAuthHeaders and getHouseholdAuthHeaders attach expected headers when signed in or offline', async () => {
  const signedIn = await getBearerAuthHeaders({
    authImpl: { currentUser: { getIdToken: async () => 'firebase-id-token-123' } }
  });
  assert.deepEqual(signedIn, { Authorization: 'Bearer firebase-id-token-123' });

  let ensureCalls = 0;
  const lazyAnonymous = await getBearerAuthHeaders({
    authImpl: { currentUser: null, authStateReady: async () => {} },
    ensureAuthImpl: async () => {
      ensureCalls += 1;
      return { isAnonymous: true, getIdToken: async () => 'anon-lazy-id-token-456' };
    }
  });
  assert.equal(ensureCalls, 1, 'lazy anonymous auth helper must be invoked when currentUser is null');
  assert.deepEqual(lazyAnonymous, { Authorization: 'Bearer anon-lazy-id-token-456' });

  const signedOut = await getBearerAuthHeaders({ authImpl: { currentUser: null } });
  assert.deepEqual(signedOut, {});

  const householdHeaders = await getHouseholdAuthHeaders({
    authImpl: { currentUser: { getIdToken: async () => 'firebase-id-token-789' } },
    householdCode: 'FAM77777'
  });
  assert.deepEqual(householdHeaders, {
    Authorization: 'Bearer firebase-id-token-789',
    'X-Household-Code': 'FAM77777'
  });
});

await test('browser callers bedtimeIllustrationService and firebaseAILogicService attach Authorization Bearer token and X-Household-Code on proxy fallback', async () => {
  const { auth } = await import('../src/config/firebase.js');
  const { BedtimeIllustrationService } = await import('../src/services/bedtimeIllustrationService.js');
  const { firebaseAI } = await import('../src/services/firebaseAILogicService.js');

  const originalCurrentUserDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const originalFetch = globalThis.fetch;
  const originalStoredState = globalThis.localStorage.getItem('little_heroes_adventure_master_v10');
  const seenProxyHeaders = [];

  try {
    globalThis.localStorage.setItem(
      'little_heroes_adventure_master_v10',
      JSON.stringify({ household: { syncCode: 'FAM98765' } })
    );
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'client-test-id-token' })
    });

    globalThis.fetch = async (url, init) => {
      const parsed = new URL(String(url), 'http://127.0.0.1');
      if (parsed.pathname === '/api/story/illustration') {
        seenProxyHeaders.push(init?.headers || {});
        return {
          ok: true,
          json: async () => ({ success: true, imageUrl: 'data:image/jpeg;base64,AAAA' })
        };
      }
      throw new Error('direct worker unreachable in test');
    };

    const bedtimeSvc = new BedtimeIllustrationService();
    bedtimeSvc.poseChecker = async () => null;
    await bedtimeSvc.generateChapterIllustration({
      sessionId: `auth-header-test-${Date.now()}`,
      chapterIndex: 0,
      chapterNumber: 1,
      chapterText: 'Milo and Rex found a glowing lantern in the starlight woods.',
      heroName: 'Milo',
      petName: 'Rex',
      poseCheck: false
    });

    await firebaseAI.generateCloudflareImage({
      prompt: 'a friendly toy lantern',
      seed: 424242
    });

    assert.equal(seenProxyHeaders.length, 2, 'both bedtime and Parent Studio callers must invoke the proxy');
    for (const headers of seenProxyHeaders) {
      assert.equal(headers.Authorization, 'Bearer client-test-id-token');
      assert.equal(headers['X-Household-Code'], 'FAM98765');
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStoredState === null) {
      globalThis.localStorage.removeItem('little_heroes_adventure_master_v10');
    } else {
      globalThis.localStorage.setItem('little_heroes_adventure_master_v10', originalStoredState);
    }
    if (originalCurrentUserDesc) {
      Object.defineProperty(auth, 'currentUser', originalCurrentUserDesc);
    } else {
      delete auth.currentUser;
    }
  }
});

if (failures) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All image proxy household auth and SVG escaping checks passed');
process.exit(0);
