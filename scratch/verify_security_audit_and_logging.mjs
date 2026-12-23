/**
 * scratch/verify_security_audit_and_logging.mjs
 *
 * Unit tests for unified structured security logging across:
 *  - server/securityLogger.js (IP hashing, secret stripping, rate limit handler)
 *  - server/mealsService.js (401 rejections on missing/wrong MEALS_API_TOKEN without leaking token)
 *  - server/geminiService.js (429 rejections in isRateLimited across routes, chat, and live WebSocket upgrade)
 *  - server.js (staticRequestLimiter, rexLimiter, voiceLimiter wired to createRateLimitHandler)
 *  - cloudflare-worker/worker.js (403 disallowed-origin blocks and 429 RATE_LIMITER rejections)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logSecurityEvent, createRateLimitHandler, hashIp, sanitizeDetails, resetSecurityLogThrottleForTest } from '../server/securityLogger.js';
import { createMealsHandlers } from '../server/mealsService.js';
import { isRateLimited, handleChatRequest, handleGeminiLiveUpgrade } from '../server/geminiService.js';
import { verifyParentAuthorization, createNetGuardService } from '../server/netGuardService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { createRexRelay } from '../server/rexAgyRelay.js';
import { verifyCalendarMemberRequest, createCalendarService } from '../server/calendarService.js';
import { createFridgeHandler } from '../server/fridgeService.js';
import { createLocalAiHandlers } from '../server/localAiService.js';
import { handleVoiceSttRequest } from '../server/voiceLabService.js';
import { createStoryAudioService } from '../server/storyAudioService.js';
import worker from '../cloudflare-worker/worker.js';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}: ${err?.stack || err}`);
  }
}

function captureStderr(fn) {
  const lines = [];
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk) => {
    const text = String(chunk);
    for (const line of text.split('\n')) {
      if (line.trim()) lines.push(line.trim());
    }
    return true;
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      process.stderr.write = origWrite;
    })
    .then(() => lines);
}

function captureConsoleWarn(fn) {
  const lines = [];
  const origWarn = console.warn;
  console.warn = (...args) => {
    lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.warn = origWarn;
    })
    .then(() => lines);
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; }
  };
  return res;
}

console.log('🧪 Running unified security logging unit tests...');

await check('securityLogger hashes IPs and strips sensitive keys from details', async () => {
  const h = hashIp('203.0.113.42');
  assert.match(h, /^ip_[0-9a-f]{16}$/);
  assert.notEqual(h, '203.0.113.42');
  assert.equal(hashIp(''), 'unknown');
  assert.equal(hashIp('unknown'), 'unknown');

  const cleaned = sanitizeDetails({
    route: 'chat',
    pin: '7391',
    newPin: '8420',
    token: 'super-secret-bearer',
    authorization: 'Bearer abc',
    signature: 'sig123',
    safeCount: 5
  });
  assert.deepEqual(cleaned, { route: 'chat', safeCount: 5 });

  const emitted = [];
  logSecurityEvent(
    {
      service: 'test-svc',
      event: 'test_event',
      route: '/api/test?secret=123',
      method: 'post',
      statusCode: 401,
      ip: '198.51.100.7',
      reason: 'bad_auth',
      details: { token: 'MUST_NOT_LEAK', attempt: 1 }
    },
    { writer: (line) => emitted.push(line) }
  );
  assert.equal(emitted.length, 1);
  assert.ok(!emitted[0].includes('MUST_NOT_LEAK'));
  assert.ok(!emitted[0].includes('198.51.100.7'));
  assert.ok(!emitted[0].includes('secret=123'));
  const parsed = JSON.parse(emitted[0]);
  assert.equal(parsed.category, 'security');
  assert.equal(parsed.service, 'test-svc');
  assert.equal(parsed.event, 'test_event');
  assert.equal(parsed.route, '/api/test');
  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.statusCode, 401);
  assert.match(parsed.callerIpHash, /^ip_[0-9a-f]{16}$/);
  assert.deepEqual(parsed.details, { attempt: 1 });
});

await check('mealsService requireToken emits structured 401 JSON log without leaking MEALS_API_TOKEN', async () => {
  const SECRET_TOKEN = 'meals-secret-token-2026-abcdef0123456789';
  const WRONG_TOKEN = 'wrong-caller-token-99999999999999999999';
  const handlers = createMealsHandlers({
    env: { MEALS_API_TOKEN: SECRET_TOKEN, HOUSEHOLD_CODES: 'TEST01' }
  });

  // Missing token
  const resMissing = makeMockRes();
  let nextCalled = false;
  const missingLogs = await captureStderr(() => {
    handlers.requireToken(
      {
        method: 'GET',
        originalUrl: '/api/meals/v1/plan?from=2026-12-11',
        headers: { 'x-forwarded-for': '198.51.100.11' }
      },
      resMissing,
      () => { nextCalled = true; }
    );
  });
  assert.equal(nextCalled, false);
  assert.equal(resMissing.statusCode, 401);
  assert.equal(missingLogs.length, 1);
  assert.ok(!missingLogs[0].includes(SECRET_TOKEN), 'log must never contain MEALS_API_TOKEN');
  assert.ok(!missingLogs[0].includes('198.51.100.11'), 'log must mask raw IP');
  const parsedMissing = JSON.parse(missingLogs[0]);
  assert.equal(parsedMissing.service, 'meals-api');
  assert.equal(parsedMissing.event, 'auth_failed');
  assert.equal(parsedMissing.statusCode, 401);
  assert.equal(parsedMissing.reason, 'missing_token');
  assert.equal(parsedMissing.route, '/api/meals/v1/plan');

  // Wrong token
  const resWrong = makeMockRes();
  const wrongLogs = await captureStderr(() => {
    handlers.requireToken(
      {
        method: 'POST',
        originalUrl: '/api/meals/v1/entries',
        headers: {
          authorization: `Bearer ${WRONG_TOKEN}`,
          'x-forwarded-for': '198.51.100.12'
        }
      },
      resWrong,
      () => { nextCalled = true; }
    );
  });
  assert.equal(resWrong.statusCode, 401);
  assert.equal(wrongLogs.length, 1);
  assert.ok(!wrongLogs[0].includes(SECRET_TOKEN), 'log must never contain MEALS_API_TOKEN');
  assert.ok(!wrongLogs[0].includes(WRONG_TOKEN), 'log must never contain caller bearer token');
  const parsedWrong = JSON.parse(wrongLogs[0]);
  assert.equal(parsedWrong.event, 'auth_failed');
  assert.equal(parsedWrong.statusCode, 401);
  assert.equal(parsedWrong.reason, 'invalid_token');
});

await check('geminiService isRateLimited emits structured 429 JSON log for routes', async () => {
  const ip = '203.0.113.77';
  const key = `dict:${ip}`;
  const logs = await captureStderr(() => {
    assert.equal(isRateLimited(key, 2, 60_000), false);
    assert.equal(isRateLimited(key, 2, 60_000), false);
    assert.equal(isRateLimited(key, 2, 60_000), true);
  });
  assert.equal(logs.length, 1);
  assert.ok(!logs[0].includes(ip), 'raw IP must not appear in log');
  const parsed = JSON.parse(logs[0]);
  assert.equal(parsed.category, 'security');
  assert.equal(parsed.service, 'little-heroes-server');
  assert.equal(parsed.event, 'rate_limit_exceeded');
  assert.equal(parsed.route, 'dict');
  assert.equal(parsed.statusCode, 429);
  assert.match(parsed.callerIpHash, /^ip_[0-9a-f]{16}$/);
});

await check('geminiService handleChatRequest logs structured 429 when chat rate limit is exceeded', async () => {
  const uid = 'rate-limit-chat-uid';
  // Exhaust 30 hits for chat:<uid>
  for (let i = 0; i < 30; i++) {
    isRateLimited(`chat:${uid}`, 30, 60_000);
  }
  const res = makeMockRes();
  const logs = await captureStderr(async () => {
    await handleChatRequest(
      { headers: {}, body: { message: 'hello' } },
      res,
      { verifyMember: async () => ({ ok: true, uid, householdCode: 'TEST1234' }) }
    );
  });
  assert.equal(res.statusCode, 429);
  assert.equal(logs.length, 1);
  const parsed = JSON.parse(logs[0]);
  assert.equal(parsed.event, 'rate_limit_exceeded');
  assert.equal(parsed.route, 'chat');
  assert.equal(parsed.statusCode, 429);
});

await check('geminiService handleGeminiLiveUpgrade logs structured 429 on rate-limited upgrade', async () => {
  const uid = 'rate-limit-live-uid';
  for (let i = 0; i < 10; i++) {
    isRateLimited(`live:${uid}`, 10, 60_000);
  }

  let written = '';
  let destroyed = false;
  const fakeSocket = {
    write(chunk) { written += chunk; },
    destroy() { destroyed = true; }
  };

  const logs = await captureStderr(async () => {
    await handleGeminiLiveUpgrade(
      { url: '/api/gemini/live?pet=rex', headers: { host: 'localhost:3000' } },
      fakeSocket,
      Buffer.alloc(0),
      { verifyMember: async () => ({ ok: true, uid, householdCode: 'TEST1234' }) }
    );
  });
  assert.ok(written.startsWith('HTTP/1.1 429 Too Many Requests'));
  assert.equal(destroyed, true);
  const parsedLogs = logs.map((line) => JSON.parse(line));
  const rateLimitLog = parsedLogs.find((e) => e.event === 'rate_limit_exceeded');
  assert.ok(rateLimitLog, 'expected rate_limit_exceeded security log');
  assert.equal(rateLimitLog.route, 'live');
  assert.equal(rateLimitLog.statusCode, 429);
  const upgradeRejectLog = parsedLogs.find((e) => e.event === 'ws_upgrade_rejected');
  assert.ok(upgradeRejectLog, 'expected ws_upgrade_rejected structured log');
  assert.equal(upgradeRejectLog.status, 429);
  assert.equal(upgradeRejectLog.reason, 'rate_limited_uid');
  assert.ok(upgradeRejectLog.traceId && upgradeRejectLog.requestId, 'ws_upgrade_rejected must include traceId and requestId');
});

await check('server.js wires createRateLimitHandler into staticRequestLimiter, rexLimiter, and voiceLimiter', async () => {
  const serverSrc = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(serverSrc, /createRateLimitHandler\('staticRequestLimiter'/);
  assert.match(serverSrc, /createRateLimitHandler\('rexLimiter'/);
  assert.match(serverSrc, /createRateLimitHandler\('voiceLimiter'/);

  const emitted = [];
  const handler = createRateLimitHandler('rexLimiter', { writer: (line) => emitted.push(line) });
  const res = makeMockRes();
  handler(
    { method: 'POST', originalUrl: '/api/rex/chat?foo=bar', headers: { 'x-forwarded-for': '203.0.113.88' } },
    res,
    () => {},
    { statusCode: 429, message: 'Too many requests' }
  );
  assert.equal(res.statusCode, 429);
  assert.equal(res.body, 'Too many requests');
  assert.equal(emitted.length, 1);
  assert.ok(!emitted[0].includes('203.0.113.88'));
  const parsed = JSON.parse(emitted[0]);
  assert.equal(parsed.event, 'rate_limit_exceeded');
  assert.equal(parsed.route, '/api/rex/chat');
  assert.equal(parsed.statusCode, 429);
  assert.equal(parsed.reason, 'rexLimiter');
  assert.deepEqual(parsed.details, { limiter: 'rexLimiter' });
});

await check('a flood of rejected requests logs once per caller per window, and IPs hash by network', async () => {
  resetSecurityLogThrottleForTest();
  const emitted = [];
  const handler = createRateLimitHandler('floodLimiter', { writer: (line) => emitted.push(line) });
  for (let i = 0; i < 50; i++) {
    handler({ method: 'GET', originalUrl: '/x', ip: '198.51.100.9', headers: {} }, makeMockRes(), () => {}, { statusCode: 429 });
  }
  handler({ method: 'GET', originalUrl: '/x', ip: '192.0.2.77', headers: {} }, makeMockRes(), () => {}, { statusCode: 429 });
  assert.equal(emitted.length, 2, `expected 2 log lines, got ${emitted.length}`);
  // A single address can't be recovered from the hash by trying every IPv4 address.
  assert.equal(hashIp('203.0.113.42'), hashIp('203.0.113.7'));
  assert.notEqual(hashIp('203.0.113.42'), hashIp('203.0.114.42'));
  assert.equal(hashIp('::ffff:203.0.113.42'), hashIp('203.0.113.42'));
});

await check('cloudflare-worker/worker.js emits structured JSON via console.warn on 403 origin blocks and 429 rate limits', async () => {
  const ALLOWED = 'https://little-heroes-quest-8842.web.app';
  const baseEnv = {
    AI: { run: async () => new Uint8Array(2000) }
  };

  // 403 disallowed origin on POST
  let res403;
  const logs403 = await captureConsoleWarn(async () => {
    res403 = await worker.fetch(new Request('https://w.example/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'CF-Connecting-IP': '203.0.113.55'
      },
      body: JSON.stringify({ prompt: 'a friendly dinosaur' })
    }), baseEnv);
  });
  assert.equal(res403.status, 403);
  assert.equal(logs403.length, 1);
  assert.ok(!logs403[0].includes('203.0.113.55'), 'worker log must mask raw client IP');
  assert.ok(!logs403[0].includes('a friendly dinosaur'), 'worker log must not include request body');
  const parsed403 = JSON.parse(logs403[0]);
  assert.equal(parsed403.category, 'security');
  assert.equal(parsed403.service, 'little-heroes-image-worker');
  assert.equal(parsed403.event, 'origin_blocked');
  assert.equal(parsed403.statusCode, 403);
  assert.equal(parsed403.route, '/generate');
  assert.equal(parsed403.origin, 'https://evil.example');
  assert.equal(parsed403.callerIpMasked, '203.0.x.x');
  assert.equal(parsed403.reason, 'disallowed_origin');

  // 403 disallowed origin on OPTIONS preflight
  let resOpt;
  const logsOpt = await captureConsoleWarn(async () => {
    resOpt = await worker.fetch(new Request('https://w.example/', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'CF-Connecting-IP': '203.0.113.55' }
    }), baseEnv);
  });
  assert.equal(resOpt.status, 403);
  assert.equal(logsOpt.length, 1);
  assert.equal(JSON.parse(logsOpt[0]).method, 'OPTIONS');

  // 429 RATE_LIMITER rejection
  let res429;
  const limitedEnv = { ...baseEnv, RATE_LIMITER: { limit: async () => ({ success: false }) } };
  const logs429 = await captureConsoleWarn(async () => {
    res429 = await worker.fetch(new Request('https://w.example/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: ALLOWED,
        'CF-Connecting-IP': '203.0.113.99'
      },
      body: JSON.stringify({ prompt: 'a cozy star' })
    }), limitedEnv);
  });
  assert.equal(res429.status, 429);
  assert.equal(logs429.length, 1);
  assert.ok(!logs429[0].includes('203.0.113.99'));
  const parsed429 = JSON.parse(logs429[0]);
  assert.equal(parsed429.category, 'security');
  assert.equal(parsed429.event, 'rate_limited');
  assert.equal(parsed429.statusCode, 429);
  assert.equal(parsed429.reason, 'worker_rate_limit');
  assert.equal(parsed429.callerIpMasked, '203.0.x.x');
});

await check('netGuardService emits throttled security logs for all 401 and 403 paths without leaking secrets', async () => {
  resetSecurityLogThrottleForTest();
  const SECRET_TOKEN = 'netguard-secret-jwt-999999999999';
  const PUBLIC_IP = '203.0.113.88';
  const makeReq = (headers = {}) => ({
    method: 'POST',
    originalUrl: '/api/netguard',
    headers: { 'x-forwarded-for': PUBLIC_IP, ...headers },
    socket: { remoteAddress: '127.0.0.1' }
  });

  const logs = await captureStderr(async () => {
    // 1. Invalid household code -> 403
    let r = await verifyParentAuthorization({ req: makeReq(), householdCode: 'x' });
    assert.equal(r.status, 403);
    // Repeat immediately -> throttled
    await verifyParentAuthorization({ req: makeReq(), householdCode: 'x' });

    // 2. Missing Admin SDK -> 403
    r = await verifyParentAuthorization({
      req: makeReq(),
      householdCode: 'FAM01',
      getAdminAuthImpl: () => null,
      getAdminDbImpl: () => null
    });
    assert.equal(r.status, 403);

    const mockDb = (opts = {}) => ({
      collection: () => ({
        doc: () => ({
          get: async () => (opts.missingHousehold ? { exists: false } : { exists: true, data: () => ({ revokedUids: opts.revoked ? ['u1'] : [] }) }),
          collection: (sub) => ({
            doc: () => ({
              get: async () => {
                if (sub === 'members') return { exists: opts.member !== false };
                if (sub === 'parent_sessions') {
                  if (opts.expiredSession) return { exists: true, data: () => ({ expiresAt: 1000 }) };
                  return { exists: false };
                }
                return { exists: false };
              }
            })
          })
        })
      })
    });

    // 3. Missing parent token -> 401
    r = await verifyParentAuthorization({
      req: makeReq(),
      householdCode: 'FAM01',
      getAdminAuthImpl: () => ({ verifyIdToken: async () => ({ uid: 'u1' }) }),
      getAdminDbImpl: () => mockDb()
    });
    assert.equal(r.status, 401);

    // 4. Invalid parent token -> 401
    r = await verifyParentAuthorization({
      req: makeReq({ authorization: `Bearer ${SECRET_TOKEN}` }),
      householdCode: 'FAM01',
      getAdminAuthImpl: () => ({ verifyIdToken: async () => { throw new Error('bad'); } }),
      getAdminDbImpl: () => mockDb()
    });
    assert.equal(r.status, 401);

    // 5. Empty token uid -> 401
    r = await verifyParentAuthorization({
      req: makeReq({ authorization: `Bearer ${SECRET_TOKEN}` }),
      householdCode: 'FAM01',
      getAdminAuthImpl: () => ({ verifyIdToken: async () => ({ uid: '' }) }),
      getAdminDbImpl: () => mockDb()
    });
    assert.equal(r.status, 401);

    // 6. Revoked uid / non-member -> 403
    r = await verifyParentAuthorization({
      req: makeReq({ authorization: `Bearer ${SECRET_TOKEN}` }),
      householdCode: 'FAM01',
      getAdminAuthImpl: () => ({ verifyIdToken: async () => ({ uid: 'u1' }) }),
      getAdminDbImpl: () => mockDb({ revoked: true })
    });
    assert.equal(r.status, 403);

    // 7. Missing / expired parent session -> 403
    r = await verifyParentAuthorization({
      req: makeReq({ authorization: `Bearer ${SECRET_TOKEN}` }),
      householdCode: 'FAM01',
      now: () => 5000,
      getAdminAuthImpl: () => ({ verifyIdToken: async () => ({ uid: 'u1' }) }),
      getAdminDbImpl: () => mockDb({ expiredSession: true })
    });
    assert.equal(r.status, 403);

    // 8 & 9. handleRequest off-network and unknown household -> 403
    const svc = createNetGuardService({
      env: { PIHOLE_URL: 'http://127.0.0.1:8080', HOUSEHOLD_CODES: 'FAM01' }
    });
    const resOffNet = makeMockRes();
    await svc.handleRequest(
      { ...makeReq(), body: { action: 'status', householdCode: 'FAM01' } },
      resOffNet
    );
    assert.equal(resOffNet.statusCode, 403);

    const resUnknownHh = makeMockRes();
    await svc.handleRequest(
      { method: 'POST', originalUrl: '/api/netguard', headers: {}, socket: { remoteAddress: '192.168.1.50' }, body: { action: 'status', householdCode: 'OTHER99' } },
      resUnknownHh
    );
    assert.equal(resUnknownHh.statusCode, 403);
  });

  const parsed = logs.map((l) => JSON.parse(l)).filter((e) => e.category === 'security');
  const reasons = new Set(parsed.map((e) => e.reason));
  for (const expected of [
    'invalid_household_code',
    'admin_sdk_unavailable',
    'missing_parent_token',
    'invalid_parent_token',
    'empty_token_uid',
    'revoked_uid',
    'parent_session_expired',
    'off_family_network',
    'unknown_household'
  ]) {
    assert.ok(reasons.has(expected), `expected netguard security log reason ${expected}`);
  }
  assert.equal(
    parsed.filter((e) => e.reason === 'invalid_household_code').length,
    1,
    'repeated invalid_household_code from same IP must be throttled'
  );
  const combined = logs.join('\n');
  assert.ok(!combined.includes(SECRET_TOKEN), 'netguard logs must never leak bearer token');
  assert.ok(!combined.includes(PUBLIC_IP), 'netguard logs must never leak raw IP');
});

await check('corsPolicy, rexAgyRelay, calendarService, fridgeService, localAiService, voiceLabService, and storyAudioService emit throttled security logs', async () => {
  resetSecurityLogThrottleForTest();
  const IP = '198.51.100.201';
  const makeMockResWithEnd = () => {
    const r = makeMockRes();
    r.end = () => r;
    return r;
  };
  const offNetReq = (url, method = 'POST', extraHeaders = {}, body = {}) => ({
    method,
    url,
    originalUrl: url,
    path: url.replace(/^\/api/, ''),
    headers: { 'x-forwarded-for': IP, ...extraHeaders },
    socket: { remoteAddress: '127.0.0.1' },
    body,
    params: { id: 'abc123' }
  });

  const logs = await captureStderr(async () => {
    // 1. corsPolicy disallowed OPTIONS preflight + throttle
    const cors = createApiCors({ env: {} });
    const rCors1 = makeMockResWithEnd();
    cors(offNetReq('/api/netguard', 'OPTIONS', { origin: 'https://evil.example' }), rCors1, () => {});
    assert.equal(rCors1.statusCode, 403);
    const rCors2 = makeMockResWithEnd();
    cors(offNetReq('/api/netguard', 'OPTIONS', { origin: 'https://evil.example' }), rCors2, () => {});
    assert.equal(rCors2.statusCode, 403);

    // 2. rexAgyRelay 401 missing auth + throttle
    const relay = createRexRelay({ env: {} });
    const rRex1 = makeMockRes();
    await relay(offNetReq('/chat', 'POST'), rRex1, () => {});
    assert.equal(rRex1.statusCode, 401);
    const rRex2 = makeMockRes();
    await relay(offNetReq('/chat', 'POST'), rRex2, () => {});
    assert.equal(rRex2.statusCode, 401);

    // 3. calendarService empty_token_uid (401), off_family_network (403), unknown_household (403)
    const calEmpty = await verifyCalendarMemberRequest(
      offNetReq('/api/calendar/plan', 'POST', { authorization: 'Bearer tok' }),
      'FAM01',
      { getAdminDbImpl: async () => ({}), verifyIdTokenImpl: async () => ({ uid: '' }) }
    );
    assert.equal(calEmpty.status, 401);
    const calSvc = createCalendarService({
      env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/basic.ics', HOUSEHOLD_CODES: 'FAM01' }
    });
    const rCalOff = makeMockRes();
    await calSvc.handleLocalRelayRequest(offNetReq('/api/local/calendar', 'POST'), rCalOff);
    assert.equal(rCalOff.statusCode, 403);
    const rCalUnknown = makeMockRes();
    await calSvc.handleLocalRelayRequest(
      { method: 'POST', originalUrl: '/api/local/calendar', headers: {}, socket: { remoteAddress: '192.168.1.50' }, body: { householdCode: 'BAD99' } },
      rCalUnknown
    );
    assert.equal(rCalUnknown.statusCode, 403);

    // 4. fridgeService 403 off-network
    const fridge = createFridgeHandler({ env: { HOUSEHOLD_CODES: 'FAM01' } });
    const rFridge = makeMockRes();
    await fridge(offNetReq('/api/fridge/snapshot', 'GET'), rFridge);
    assert.equal(rFridge.statusCode, 403);

    // 5. localAiService 403 off-network
    const localAi = createLocalAiHandlers({ env: {} });
    const rLocalAi = makeMockRes();
    await localAi.handleTts(offNetReq('/api/local/tts', 'POST', {}, { text: 'hello' }), rLocalAi);
    assert.equal(rLocalAi.statusCode, 403);

    // 6. voiceLabService 403 off-network
    const rVoice = makeMockRes();
    await handleVoiceSttRequest(offNetReq('/api/voice/stt', 'POST'), rVoice, { env: {} });
    assert.equal(rVoice.statusCode, 403);

    // 7. storyAudioService 403 on handleRequest and handleAudio
    const storyAudio = createStoryAudioService({ env: {} });
    const rStory1 = makeMockRes();
    await storyAudio.handleRequest(offNetReq('/api/local/story-audio', 'POST', {}, { text: 'hi' }), rStory1);
    assert.equal(rStory1.statusCode, 403);
    const rStory2 = makeMockRes();
    await storyAudio.handleAudio(offNetReq('/api/local/story-audio/abc.wav', 'GET'), rStory2);
    assert.equal(rStory2.statusCode, 403);
  });

  const events = logs.map((l) => JSON.parse(l)).filter((e) => e.category === 'security');
  assert.equal(events.filter((e) => e.event === 'origin_blocked').length, 1, 'cors origin_blocked must be emitted once and throttled');
  assert.equal(events.find((e) => e.event === 'origin_blocked').reason, 'disallowed_origin');
  assert.equal(events.filter((e) => e.event === 'rex_relay_auth_rejected').length, 1, 'rex_relay_auth_rejected must be emitted once and throttled');
  assert.ok(events.some((e) => e.event === 'calendar_auth_rejected' && e.reason === 'empty_token_uid'));
  assert.ok(events.some((e) => e.event === 'calendar_auth_rejected' && e.reason === 'off_family_network'));
  assert.ok(events.some((e) => e.event === 'calendar_auth_rejected' && e.reason === 'unknown_household'));
  assert.ok(events.some((e) => e.event === 'fridge_access_rejected' && e.statusCode === 403));
  assert.ok(events.some((e) => e.event === 'local_ai_access_rejected' && e.statusCode === 403));
  assert.ok(events.some((e) => e.event === 'voice_lab_access_rejected' && e.statusCode === 403));
  assert.equal(events.filter((e) => e.event === 'story_audio_access_rejected').length, 1, 'story_audio_access_rejected must be throttled across handleRequest & handleAudio');
  assert.ok(!logs.join('\n').includes(IP), 'no raw IP may appear in any Express security log');
});

await check('scripts/ledger/monitoring/security-alert-policy.json validates cleanly and covers critical security alerts', async () => {
  const raw = readFileSync('scripts/ledger/monitoring/security-alert-policy.json', 'utf8');
  const policy = JSON.parse(raw);
  assert.ok(policy.displayName && typeof policy.displayName === 'string');
  assert.equal(policy.enabled, true);
  assert.equal(policy.combiner, 'OR');
  assert.equal(policy.documentation?.mimeType, 'text/markdown');
  assert.ok(policy.documentation?.content?.includes('Operator Triage'), 'policy must include operator triage runbook');
  assert.ok(Array.isArray(policy.conditions) && policy.conditions.length >= 1);
  const filter = policy.conditions[0]?.conditionMatchedLog?.filter || '';
  assert.ok(filter.includes('passkey_clone_detected'), 'filter must cover passkey_clone_detected');
  assert.ok(filter.includes('security_audit_write_failed'), 'filter must cover security_audit_write_failed');
  assert.ok(filter.includes('just_locked'), 'filter must cover PIN/passkey lockouts');
  assert.ok(filter.includes('category="security"'), 'filter must scope to category="security"');
  assert.ok(policy.alertStrategy?.notificationRateLimit?.period, 'policy must set notificationRateLimit');
  assert.ok(policy.alertStrategy?.autoClose, 'policy must set autoClose');
});

if (failed > 0) {
  console.error(`\n❌ ${failed} security logging check(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All unified security logging unit tests passed!');
