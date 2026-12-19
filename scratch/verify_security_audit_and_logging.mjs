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
  assert.equal(logs.length, 1);
  const parsed = JSON.parse(logs[0]);
  assert.equal(parsed.event, 'rate_limit_exceeded');
  assert.equal(parsed.route, 'live');
  assert.equal(parsed.statusCode, 429);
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
    handler({ method: 'GET', originalUrl: '/x', headers: { 'x-forwarded-for': '198.51.100.9' } }, makeMockRes(), () => {}, { statusCode: 429 });
  }
  handler({ method: 'GET', originalUrl: '/x', headers: { 'x-forwarded-for': '192.0.2.77' } }, makeMockRes(), () => {}, { statusCode: 429 });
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

if (failed > 0) {
  console.error(`\n❌ ${failed} security logging check(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All unified security logging unit tests passed!');
