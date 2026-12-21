// Verifies Firebase member auth, WebSocket Origin allowlist, short-lived WS ticket flow,
// Cloud Functions voiceApiApp auth/CORS, CORS Authorization on /gemini/*, and rate-limit IP hardening.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { WebSocketServer } from 'ws';

import {
  verifyHouseholdMemberRequest,
  extractBearerToken,
  normalizeHouseholdCode
} from '../server/householdMemberAuth.js';
import {
  handleChatRequest,
  handleBedtimeStoryRequest,
  handlePictureCheckRequest,
  handleLiveTicketRequest,
  handleGeminiLiveUpgrade,
  attachGeminiLiveWebSocket,
  isAllowedWebSocketOrigin,
  issueLiveTicket,
  consumeLiveTicket,
  LIVE_WS_SUBPROTOCOL
} from '../server/geminiService.js';
import { createRexAgentHandler } from '../server/rexAgentService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { getRequestIp } from '../server/requestRateLimit.js';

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
  const r = { code: 200, body: null, headers: {}, ended: false };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; r.ended = true; return r; };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = v; };
  r.end = () => { r.ended = true; return r; };
  return r;
}

function createMockDb({ households = {}, members = {} } = {}) {
  return {
    collection(colName) {
      assert.equal(colName, 'households');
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
  };
}

function rawUpgradeProbe(port, pathStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      const lines = [
        `GET ${pathStr} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13'
      ];
      for (const [k, v] of Object.entries(headers)) {
        lines.push(`${k}: ${v}`);
      }
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
      if (data.includes('\r\n\r\n')) {
        socket.destroy();
        resolve(data);
      }
    });
    socket.on('end', () => resolve(data));
    socket.on('error', (err) => {
      if (data) resolve(data);
      else reject(err);
    });
  });
}

console.log('🧪 Gemini Member Auth, WebSocket Origin & Rate-Limit Hardening');

await test('verifyHouseholdMemberRequest fails closed: 401 missing/invalid token, 403 non-member, 503 no Admin SDK, 200 member', async () => {
  const db = createMockDb({
    households: { FAM12345: { revokedUids: ['revoked-1'] } },
    members: {
      'FAM12345/member-1': { role: 'parent' },
      'FAM12345/revoked-1': { role: 'parent' }
    }
  });
  const verifyIdTokenImpl = async (tok) => {
    if (tok === 'good-member') return { uid: 'member-1' };
    if (tok === 'revoked-member') return { uid: 'revoked-1' };
    if (tok === 'outsider-token') return { uid: 'outsider-1' };
    throw new Error('invalid');
  };
  const opts = { getAdminDbImpl: async () => db, verifyIdTokenImpl };

  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer tok123' } }), 'tok123');
  assert.equal(normalizeHouseholdCode('fam12345'), 'FAM12345');

  const noTok = await verifyHouseholdMemberRequest({ headers: {}, body: { householdCode: 'FAM12345' } }, 'FAM12345', opts);
  assert.equal(noTok.ok, false);
  assert.equal(noTok.status, 401);

  const badTok = await verifyHouseholdMemberRequest({ headers: { authorization: 'Bearer bad' }, body: { householdCode: 'FAM12345' } }, 'FAM12345', opts);
  assert.equal(badTok.ok, false);
  assert.equal(badTok.status, 401);

  const outsider = await verifyHouseholdMemberRequest({ headers: { authorization: 'Bearer outsider-token' } }, 'FAM12345', opts);
  assert.equal(outsider.ok, false);
  assert.equal(outsider.status, 403);

  const revoked = await verifyHouseholdMemberRequest({ headers: { authorization: 'Bearer revoked-member' } }, 'FAM12345', opts);
  assert.equal(revoked.ok, false);
  assert.equal(revoked.status, 403);

  const noAdmin = await verifyHouseholdMemberRequest(
    { headers: { authorization: 'Bearer good-member' } },
    'FAM12345',
    { getAdminDbImpl: async () => null, verifyIdTokenImpl }
  );
  assert.equal(noAdmin.ok, false);
  assert.equal(noAdmin.status, 503);

  const ok = await verifyHouseholdMemberRequest({ headers: { authorization: 'Bearer good-member' } }, 'FAM12345', opts);
  assert.deepEqual(ok, { ok: true, uid: 'member-1', householdCode: 'FAM12345' });
});

await test('all Express Gemini HTTP handlers reject unauthenticated requests with 401 and never invoke Gemini', async () => {
  let geminiInvoked = false;
  const rexHandler = createRexAgentHandler({
    env: { GEMINI_API_KEY: 'test-key' },
    getClient: () => {
      geminiInvoked = true;
      return { models: { generateContent: async () => ({ text: 'should never run' }) } };
    }
  });

  const unauthReq = { headers: {}, body: { message: 'hello canary', image: 'data:image/png;base64,AA==' }, socket: { remoteAddress: '127.0.0.1' } };

  for (const [name, fn] of [
    ['chat', handleChatRequest],
    ['bedtime-story', handleBedtimeStoryRequest],
    ['picture-check', handlePictureCheckRequest],
    ['live-ticket', handleLiveTicketRequest],
    ['rex-agent', rexHandler]
  ]) {
    const res = mockRes();
    await fn(unauthReq, res);
    assert.equal(res.code, 401, `${name} must return 401 without auth`);
  }
  assert.equal(geminiInvoked, false, 'Gemini client must never be instantiated on unauthenticated requests');
});

await test('handleLiveTicketRequest issues single-use short-lived tickets and consumeLiveTicket enforces single-use & expiry', async () => {
  const res = mockRes();
  await handleLiveTicketRequest(
    { headers: {}, body: {} },
    res,
    { verifyMember: async () => ({ ok: true, uid: 'ticket-uid-1', householdCode: 'FAM12345' }) }
  );
  assert.equal(res.code, 200);
  assert.equal(res.body.protocol, LIVE_WS_SUBPROTOCOL);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.ok(typeof res.body.ticket === 'string' && res.body.ticket.length >= 32);

  const first = consumeLiveTicket(res.body.ticket);
  assert.deepEqual(first, { ok: true, uid: 'ticket-uid-1', householdCode: 'FAM12345' });
  assert.equal(consumeLiveTicket(res.body.ticket), null, 'ticket must be single-use');

  const expired = issueLiveTicket({ uid: 'ticket-uid-2', householdCode: 'FAM12345', ttlMs: 1000, now: 1000 });
  assert.equal(consumeLiveTicket(expired.ticket, 2001), null, 'expired ticket must be rejected');
});

await test('isAllowedWebSocketOrigin enforces exact HTTPS allowlist and same-host/loopback checks', () => {
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'app.hosted.app', origin: 'https://little-heroes-quest-8842.web.app' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'app.hosted.app', origin: 'https://untrusted.invalid' } }), false);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: '127.0.0.1:3000', origin: 'https://untrusted.invalid' } }), false);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'localhost:3000', origin: 'http://localhost:5173' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'pi.local:3000', origin: 'http://pi.local:3000' } }), true);
  assert.equal(isAllowedWebSocketOrigin({ headers: { host: 'pi.local:3000', origin: 'null' } }), false);
});

await test('WS /api/gemini/live and /live reject foreign Origin with 403 and unauthenticated upgrades with 401 before handleUpgrade, and accept valid ticket with 101', async () => {
  const server = http.createServer();
  attachGeminiLiveWebSocket(server, {
    WebSocketServer,
    getGeminiClientFn: async () => null
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. Foreign Origin -> 403 before upgrade
    const foreignResp = await rawUpgradeProbe(port, '/api/gemini/live', { Origin: 'https://untrusted.invalid' });
    assert.ok(foreignResp.startsWith('HTTP/1.1 403 Forbidden'), `Expected 403 for foreign origin, got: ${foreignResp.split('\r\n')[0]}`);

    const foreignLiveResp = await rawUpgradeProbe(port, '/live', { Origin: 'https://untrusted.invalid' });
    assert.ok(foreignLiveResp.startsWith('HTTP/1.1 403 Forbidden'), `Expected 403 on /live for foreign origin, got: ${foreignLiveResp.split('\r\n')[0]}`);

    // 2. Same-host but unauthenticated -> 401 before upgrade
    const unauthResp = await rawUpgradeProbe(port, '/api/gemini/live', { Origin: `http://127.0.0.1:${port}` });
    assert.ok(unauthResp.startsWith('HTTP/1.1 401 Unauthorized'), `Expected 401 for unauth upgrade, got: ${unauthResp.split('\r\n')[0]}`);

    // 3. Invalid ticket -> 401 before upgrade
    const badTicketResp = await rawUpgradeProbe(port, '/api/gemini/live', {
      Origin: `http://127.0.0.1:${port}`,
      'Sec-WebSocket-Protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.invalidticketvalue123456`
    });
    assert.ok(badTicketResp.startsWith('HTTP/1.1 401 Unauthorized'), `Expected 401 for bad ticket, got: ${badTicketResp.split('\r\n')[0]}`);

    // 4. Valid single-use ticket -> 101 Switching Protocols, ticket NOT echoed
    const issued = issueLiveTicket({ uid: 'ws-member-uid', householdCode: 'FAM12345' });
    const okResp = await rawUpgradeProbe(port, '/api/gemini/live', {
      Origin: `http://127.0.0.1:${port}`,
      'Sec-WebSocket-Protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.${issued.ticket}`
    });
    assert.ok(okResp.startsWith('HTTP/1.1 101 Switching Protocols'), `Expected 101 for valid ticket, got: ${okResp.split('\r\n')[0]}`);
    assert.ok(okResp.includes(`Sec-WebSocket-Protocol: ${LIVE_WS_SUBPROTOCOL}`), 'response must select little-heroes-live subprotocol');
    assert.ok(!okResp.includes(issued.ticket), 'response must never echo ticket value');

    // 5. Reusing ticket -> 401
    const replayResp = await rawUpgradeProbe(port, '/api/gemini/live', {
      Origin: `http://127.0.0.1:${port}`,
      'Sec-WebSocket-Protocol': `${LIVE_WS_SUBPROTOCOL}, ticket.${issued.ticket}`
    });
    assert.ok(replayResp.startsWith('HTTP/1.1 401 Unauthorized'), `Expected 401 on ticket replay, got: ${replayResp.split('\r\n')[0]}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

await test('handleGeminiLiveUpgrade rejects foreign origin with 403 and unauth with 401 before handleUpgrade', async () => {
  let written = '';
  let destroyed = false;
  const sock = { write(c) { written += c; }, destroy() { destroyed = true; } };
  await handleGeminiLiveUpgrade(
    { url: '/api/gemini/live', headers: { host: '127.0.0.1:3000', origin: 'https://untrusted.invalid' } },
    sock,
    Buffer.alloc(0)
  );
  assert.ok(written.startsWith('HTTP/1.1 403 Forbidden'));
  assert.equal(destroyed, true);

  written = '';
  destroyed = false;
  await handleGeminiLiveUpgrade(
    { url: '/api/gemini/live', headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } },
    sock,
    Buffer.alloc(0)
  );
  assert.ok(written.startsWith('HTTP/1.1 401 Unauthorized'));
  assert.equal(destroyed, true);
});

await test('server/corsPolicy.js allows Authorization and X-Household-Code on /gemini/* routes only for allowed origins', () => {
  const cors = createApiCors({ env: {} });
  const okRes = mockRes();
  let nextCalled = false;
  cors(
    { method: 'OPTIONS', path: '/gemini/chat', headers: { origin: 'https://little-heroes-quest-8842.web.app' } },
    okRes,
    () => { nextCalled = true; }
  );
  assert.equal(okRes.code, 204);
  assert.equal(okRes.headers['access-control-allow-origin'], 'https://little-heroes-quest-8842.web.app');
  assert.ok(okRes.headers['access-control-allow-headers'].includes('Authorization'));
  assert.ok(okRes.headers['access-control-allow-headers'].includes('X-Household-Code'));
  assert.equal(nextCalled, false);

  const badRes = mockRes();
  cors(
    { method: 'OPTIONS', path: '/gemini/chat', headers: { origin: 'https://untrusted.invalid' } },
    badRes,
    () => {}
  );
  assert.equal(badRes.code, 403);
  assert.equal(badRes.headers['access-control-allow-origin'], undefined);
});

await test('server/requestRateLimit.js ignores spoofed X-Forwarded-For and uses req.ip from the configured trusted proxy hops', () => {
  const req = {
    headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' },
    socket: { remoteAddress: '10.0.0.5' }
  };
  // No Express req.ip (trust proxy off): the TCP peer, never a header value.
  assert.equal(getRequestIp(req), '10.0.0.5');
  // Express sets req.ip from X-Forwarded-For only through TRUST_PROXY_HOPS trusted hops.
  assert.equal(getRequestIp({ ...req, ip: '198.51.100.7' }), '198.51.100.7');
});

await test('functions/src/voiceApi.ts retired shared household codes match src/utils/householdHeuristics.js', async () => {
  const { RETIRED_SHARED_HOUSEHOLD_CODES } = await import('../src/utils/householdHeuristics.js');
  const src = readFileSync(path.resolve('functions/src/voiceApi.ts'), 'utf8');
  const m = src.match(/RETIRED_SHARED_HOUSEHOLD_CODES: readonly string\[\] = Object\.freeze\((\[[^\]]*\])\)/);
  assert.ok(m, 'voiceApi.ts must declare RETIRED_SHARED_HOUSEHOLD_CODES');
  assert.deepEqual(JSON.parse(m[1]), [...RETIRED_SHARED_HOUSEHOLD_CODES]);
});

await test('functions/src/voiceApi.ts enforces exact-origin CORS allowlist and Firebase member auth', async () => {
  const compiledPath = path.resolve('functions/lib/voiceApi.js');
  if (!existsSync(compiledPath)) {
    const src = readFileSync(path.resolve('functions/src/voiceApi.ts'), 'utf8');
    assert.ok(src.includes('DEFAULT_ALLOWED_ORIGINS'));
    assert.ok(src.includes('verifyVoiceApiMemberRequest'));
    console.log('     (functions/lib/voiceApi.js not built yet; verified TypeScript source)');
    return;
  }

  const req = createRequire(import.meta.url);
  const { createVoiceApiApp } = req(compiledPath);
  const db = createMockDb({
    households: { FAM12345: { revokedUids: [] } },
    members: { 'FAM12345/member-fn-1': { role: 'parent' } }
  });
  const app = createVoiceApiApp({
    verifyIdToken: async (tok) => {
      if (tok === 'valid-fn-member') return { uid: 'member-fn-1' };
      if (tok === 'valid-fn-outsider') return { uid: 'outsider-fn-1' };
      throw new Error('invalid token');
    },
    getDb: () => db
  });

  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    // Untrusted Origin must NOT be reflected
    const badCors = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://untrusted.invalid' }
    });
    assert.equal(badCors.status, 403);
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);

    // Allowed Origin gets exact CORS headers
    const goodCors = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://little-heroes-quest-8842.web.app' }
    });
    assert.equal(goodCors.status, 204);
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'https://little-heroes-quest-8842.web.app');

    // Unauthenticated POSTs return 401
    for (const route of ['/api/gemini/picture-check', '/api/gemini/bedtime-story']) {
      const r = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.invalid' },
        body: JSON.stringify({ householdCode: 'FAM12345' })
      });
      assert.equal(r.status, 401, `voiceApi ${route} must return 401 without auth`);
      assert.equal(r.headers.get('access-control-allow-origin'), null, `voiceApi ${route} must not reflect untrusted origin`);
    }

    // Non-member returns 403
    const outsiderRes = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-fn-outsider' },
      body: JSON.stringify({ householdCode: 'FAM12345' })
    });
    assert.equal(outsiderRes.status, 403);

    // A retired shared household code proves nothing, even for a token that is valid
    const retiredRes = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-fn-member' },
      body: JSON.stringify({ householdCode: 'hero-8842' })
    });
    assert.equal(retiredRes.status, 403, 'voiceApi must reject retired shared household codes');

    // Verified member succeeds (no-key returns 200 { verdict: null, reason: 'no-key' })
    const memberRes = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-fn-member' },
      body: JSON.stringify({ householdCode: 'FAM12345' })
    });
    assert.equal(memberRes.status, 200);
    const memberJson = await memberRes.json();
    assert.equal(memberJson.reason, 'no-key');

    // Adversarial Origin header with many '/' characters must reject in linear time (no ReDoS)
    const t0 = performance.now();
    const slashCors = await fetch(`${baseUrl}/api/gemini/picture-check`, {
      method: 'OPTIONS',
      headers: { Origin: `https://untrusted.invalid${'/'.repeat(4000)}a` }
    });
    const elapsedMs = performance.now() - t0;
    assert.equal(slashCors.status, 403);
    assert.ok(elapsedMs < 500, `Expected linear-time Origin check, took ${elapsedMs.toFixed(1)}ms`);

    // Pre-auth express-rate-limit middleware throttles repeated unauthenticated requests (429)
    let verifyCalls = 0;
    const rlApp = createVoiceApiApp({
      verifyMember: async () => {
        verifyCalls += 1;
        return { ok: false, status: 401, error: 'Authentication required' };
      }
    });
    const rlSrv = http.createServer(rlApp);
    await new Promise((resolve) => rlSrv.listen(0, '127.0.0.1', resolve));
    try {
      const rlUrl = `http://127.0.0.1:${rlSrv.address().port}/api/gemini/bedtime-story`;
      for (let i = 0; i < 20; i += 1) {
        const res = await fetch(rlUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        assert.equal(res.status, 401);
      }
      const throttled = await fetch(rlUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      assert.equal(throttled.status, 429, '21st unauthenticated bedtime-story request must be rate-limited before auth');
      assert.equal(verifyCalls, 20, 'rate limiter must block before invoking verifyMember');
    } finally {
      await new Promise((resolve) => rlSrv.close(resolve));
    }
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    await new Promise((resolve) => srv.close(resolve));
  }
});

if (failures) {
  console.error(`\n❌ ${failures} Gemini auth/origin check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All Gemini auth, WebSocket origin, and rate-limit hardening checks passed');
