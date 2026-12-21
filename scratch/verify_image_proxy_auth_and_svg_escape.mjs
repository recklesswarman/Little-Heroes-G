// Regression tests for image proxy authentication, UID/socket-IP rate limiting,
// CORS Authorization allowance, client Bearer token attachment, and fallback SVG XML escaping.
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
import { getBearerAuthHeaders } from '../src/services/serverApi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

console.log('🧪 Image proxy auth, rate limiting, CORS, and SVG escaping');

await test('server.js mounts requireImageAuth before handleStoryIllustrationRequest on both routes', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(src, /app\.post\('\/api\/story\/illustration',\s*requireImageAuth,\s*handleStoryIllustrationRequest\)/);
  assert.match(src, /app\.post\('\/api\/ai\/image',\s*requireImageAuth,\s*handleStoryIllustrationRequest\)/);
});

await test('unauthenticated POST to /api/story/illustration and /api/ai/image returns 401 with zero upstream Worker fetches', async () => {
  resetSecurityLogThrottleForTest();
  clearImageGenCache();
  let workerCalls = 0;

  const verifyIdTokenImpl = async (token) => {
    if (token === 'valid-token-1') return { uid: 'uid-valid-1' };
    const err = new Error('invalid');
    err.code = 'auth/argument-error';
    throw err;
  };
  const env = { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' };
  const requireAuth = createRequireImageAuthMiddleware({ env, verifyIdTokenImpl });
  const handler = createStoryIllustrationHandler({
    env,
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'verify-unauth-1', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resMissing.status, 401, `${route} without token must return 401`);
      assert.equal(resMissing.headers.get('cache-control'), 'no-store');
      const bodyMissing = await resMissing.json();
      assert.equal(bodyMissing.success, false);

      // Invalid Bearer token -> 401
      const resBad = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer bad-token' },
        body: JSON.stringify({ sessionId: 'verify-unauth-2', prompt: 'a cozy starlight lantern' })
      });
      assert.equal(resBad.status, 401, `${route} with invalid token must return 401`);
    }

    assert.equal(workerCalls, 0, 'unauthenticated requests must never reach CLOUDFLARE_IMAGE_API_URL');

    // Valid Bearer token -> 200 and forwards to Worker
    for (const [idx, route] of ['/api/story/illustration', '/api/ai/image'].entries()) {
      const resOk = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token-1' },
        body: JSON.stringify({ sessionId: `verify-auth-${idx}`, prompt: `a glowing lantern ${idx}` })
      });
      assert.equal(resOk.status, 200, `${route} with valid token must return 200`);
      const bodyOk = await resOk.json();
      assert.equal(bodyOk.success, true);
      assert.equal(bodyOk.provider, 'cloudflare-workers-ai');
    }
    assert.equal(workerCalls, 2);
  });
});

await test('direct handler invocation without middleware also fails closed with 401 and 503 when Admin Auth is unavailable', async () => {
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  const handlerNoAdmin = createStoryIllustrationHandler({
    env: {},
    getAdminAuthImpl: async () => null
  });

  // Missing token -> 401
  const res1 = makeRes();
  await handlerNoAdmin({ headers: {}, socket: { remoteAddress: '127.0.0.1' }, body: { prompt: 'hello' } }, res1);
  assert.equal(res1.statusCode, 401);

  // Token supplied but Admin Auth unavailable -> 503 fail closed
  const res2 = makeRes();
  await handlerNoAdmin({
    headers: { authorization: 'Bearer some-token' },
    socket: { remoteAddress: '127.0.0.1' },
    body: { prompt: 'hello' }
  }, res2);
  assert.equal(res2.statusCode, 503);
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

await test('rate limiting is keyed by verified Firebase UID and cannot be bypassed by rotating X-Forwarded-For', async () => {
  clearImageGenCache();
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  });

  const handler = createStoryIllustrationHandler({
    env: { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
    verifyIdTokenImpl: async (token) => ({ uid: token === 'tok-a' ? 'uid-rate-limit-a' : 'uid-rate-limit-b' }),
    fetchImpl: async () => new Response(JSON.stringify({ dataUri: 'data:image/jpeg;base64,CCCC' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  });

  // 30 requests for uid-rate-limit-a with a different spoofed X-Forwarded-For on every call
  for (let i = 0; i < 30; i++) {
    const res = makeRes();
    await handler({
      headers: { authorization: 'Bearer tok-a', 'x-forwarded-for': `198.51.100.${i + 1}` },
      socket: { remoteAddress: '127.0.0.1' },
      body: { sessionId: `rl-a-${i}`, prompt: `prompt ${i}` }
    }, res);
    assert.equal(res.statusCode, 200, `request ${i + 1} should succeed`);
  }

  // 31st request for uid-rate-limit-a with yet another X-Forwarded-For must be rate limited (429)
  const res31 = makeRes();
  await handler({
    headers: { authorization: 'Bearer tok-a', 'x-forwarded-for': '203.0.113.250' },
    socket: { remoteAddress: '127.0.0.1' },
    body: { sessionId: 'rl-a-31', prompt: 'prompt 31' }
  }, res31);
  assert.equal(res31.statusCode, 429, 'rotating X-Forwarded-For must not bypass per-UID rate limit');

  // Different authenticated user uid-rate-limit-b still succeeds
  const resOtherUser = makeRes();
  await handler({
    headers: { authorization: 'Bearer tok-b', 'x-forwarded-for': '203.0.113.250' },
    socket: { remoteAddress: '127.0.0.1' },
    body: { sessionId: 'rl-b-1', prompt: 'prompt other user' }
  }, resOtherUser);
  assert.equal(resOtherUser.statusCode, 200);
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
    createRequireImageAuthMiddleware({ env, verifyIdTokenImpl }),
    createStoryIllustrationHandler({
      env,
      verifyIdTokenImpl,
      fetchImpl: async () => new Response('upstream down', { status: 502 })
    })
  );

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/story/illustration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-svg-token' },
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

await test('CORS allows Authorization header on /story/illustration and /ai/image for allowlisted origins', () => {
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
    assert.ok(
      String(res.headers['access-control-allow-headers'] || '').includes('Authorization'),
      `CORS for ${route} must allow Authorization header`
    );
  }
});

await test('anonymous Firebase ID tokens (kids devices) are accepted on both image proxy routes without X-Household-Code', async () => {
  clearImageGenCache();
  let workerCalls = 0;

  const verifyIdTokenImpl = async (token) => {
    if (token === 'anon-kid-token-1') {
      return {
        uid: 'anon-kid-uid-1',
        firebase: { sign_in_provider: 'anonymous' }
      };
    }
    const err = new Error('invalid');
    err.code = 'auth/argument-error';
    throw err;
  };
  const env = { CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' };
  const requireAuth = createRequireImageAuthMiddleware({ env, verifyIdTokenImpl });
  const handler = createStoryIllustrationHandler({
    env,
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

  for (const [idx, route] of ['/api/story/illustration', '/api/ai/image'].entries()) {
    const req = {
      method: 'POST',
      originalUrl: route,
      headers: { authorization: 'Bearer anon-kid-token-1' },
      socket: { remoteAddress: '127.0.0.1' },
      body: { sessionId: `anon-kid-${idx}`, prompt: `a cozy bedtime lantern ${idx}` }
    };
    const res = makeRes();
    let nextCalled = false;
    await requireAuth(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true, `${route} middleware must accept anonymous Firebase ID token`);
    assert.equal(req.imageAuth?.uid, 'anon-kid-uid-1');

    await handler(req, res);
    assert.equal(res.statusCode, 200, `${route} handler must allow anonymous Firebase ID token without X-Household-Code`);
    assert.equal(res.body?.success, true);
  }
  assert.equal(workerCalls, 2);
});

await test('getBearerAuthHeaders returns Bearer header when signed in, triggers lazy ensureAuthImpl for anonymous devices, and returns {} when offline', async () => {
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
});

await test('browser callers bedtimeIllustrationService and firebaseAILogicService attach Authorization Bearer token on proxy fallback', async () => {
  const { auth } = await import('../src/config/firebase.js');
  const { BedtimeIllustrationService } = await import('../src/services/bedtimeIllustrationService.js');
  const { firebaseAI } = await import('../src/services/firebaseAILogicService.js');

  const originalCurrentUserDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const originalFetch = globalThis.fetch;
  const seenProxyHeaders = [];

  try {
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'client-test-id-token' })
    });

    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/api/story/illustration')) {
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
    }
  } finally {
    globalThis.fetch = originalFetch;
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
console.log('\n✅ All image proxy auth and SVG escaping checks passed');
process.exit(0);
