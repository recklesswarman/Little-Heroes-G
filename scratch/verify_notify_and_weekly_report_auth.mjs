// Verifies Firebase household authentication, parent session authorization, ops-kind
// restrictions, fail-closed 503 behavior, UID-keyed rate limiting (ignoring X-Forwarded-For),
// CORS Authorization header support, and client auth header attachment on POST /api/notify
// and POST /api/report/weekly.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createNotifyHandler } from '../server/ntfyService.js';
import { createWeeklyReportHandler } from '../server/weeklyReportService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { getVerifiedRateLimitKey } from '../server/requestRateLimit.js';
import { sendParentAlert } from '../src/services/parentNotifyService.js';
import { sendWeeklyReportNow } from '../src/views/WeeklyReportCard.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const NOW = 1_800_000_000_000;

function createMockDb({ households = {}, members = {}, parentSessions = {} } = {}) {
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
              if (sub === 'members') {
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
              if (sub === 'parent_sessions') {
                return {
                  doc(uid) {
                    return {
                      async get() {
                        const data = parentSessions[`${code}/${uid}`];
                        return data ? { exists: true, data: () => data } : { exists: false, data: () => undefined };
                      }
                    };
                  }
                };
              }
              throw new Error(`Unexpected subcollection: ${sub}`);
            }
          };
        }
      };
    }
  };
}

function buildTestHarness({
  db,
  verifyIdTokenImpl,
  env = {},
  now = () => NOW,
  rateLimitImpl,
  ipRateLimitImpl = () => false
} = {}) {
  const ntfyCalls = [];
  const reportCalls = [];
  const app = express();
  app.use('/api', createApiCors({ env }));
  app.use(express.json({ limit: '2mb' }));

  const notifyHandler = createNotifyHandler({
    env,
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl,
    rateLimitImpl,
    send: async (kind, data) => {
      ntfyCalls.push({ kind, data });
      return { sent: true, status: 200, channel: kind === 'task_submitted' ? 'family' : 'ops' };
    }
  });
  const weeklyHandler = createWeeklyReportHandler({
    env,
    now,
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl,
    rateLimitImpl,
    ipRateLimitImpl,
    send: async (report) => {
      reportCalls.push(report);
      return { sent: true, status: 200 };
    }
  });

  // Rate-limited with express-rate-limit so route handlers performing authorization
  // have Express-level rate limiting while each handler enforces its own stricter UID limit.
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });

  app.post('/api/notify', limiter, notifyHandler);
  app.post('/api/report/weekly', limiter, weeklyHandler);

  return { app, ntfyCalls, reportCalls };
}

async function withServer(app, fn) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const baseDb = createMockDb({
  households: {
    FAM12345: { parentUids: ['parent-uid'], revokedUids: ['revoked-uid'] },
    'HERO-8842': { parentUids: [] }
  },
  members: {
    'FAM12345/kid-uid': { role: 'device' },
    'FAM12345/anon-pin-parent-uid': { role: 'device' },
    'FAM12345/parent-uid': { role: 'parent' },
    'FAM12345/expired-parent-uid': { role: 'parent' },
    'FAM12345/operator-uid': { role: 'parent' },
    'FAM12345/revoked-uid': { role: 'parent' },
    'HERO-8842/kid-uid': { role: 'device' }
  },
  parentSessions: {
    'FAM12345/parent-uid': { expiresAt: NOW + 10 * 60 * 1000 },
    'FAM12345/anon-pin-parent-uid': { expiresAt: NOW + 10 * 60 * 1000 },
    'FAM12345/expired-parent-uid': { expiresAt: NOW - 1000 }
  }
});

const tokenMap = {
  'tok-kid': { uid: 'kid-uid', firebase: { sign_in_provider: 'anonymous' } },
  'tok-anon-pin-parent': { uid: 'anon-pin-parent-uid', firebase: { sign_in_provider: 'anonymous' } },
  'tok-parent': { uid: 'parent-uid', email: 'parent@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } },
  'tok-expired-parent': { uid: 'expired-parent-uid', firebase: { sign_in_provider: 'google.com' } },
  'tok-outsider': { uid: 'outsider-uid', firebase: { sign_in_provider: 'anonymous' } },
  'tok-revoked': { uid: 'revoked-uid', firebase: { sign_in_provider: 'google.com' } },
  'tok-operator-claim': { uid: 'operator-uid', operator: true, firebase: { sign_in_provider: 'google.com' } }
};

async function verifyToken(token) {
  if (!tokenMap[token]) {
    const err = new Error('invalid token');
    err.code = 'auth/id-token-expired';
    throw err;
  }
  return tokenMap[token];
}

console.log('🧪 Notification & Weekly Report Firebase Household Auth');

await test('POST /api/notify rejects unauthenticated, invalid token, non-member, revoked, and retired household callers with 0 ntfy calls', async () => {
  const { app, ntfyCalls } = buildTestHarness({ db: baseDb, verifyIdTokenImpl: verifyToken });
  await withServer(app, async (baseUrl) => {
    // 1. Unauthenticated family + ops requests -> 401
    for (const kind of ['task_submitted', 'ai_quota_warning']) {
      const r = await fetch(`${baseUrl}/api/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, kidName: 'CANARY', title: 'CANARY_ALERT' })
      });
      assert.equal(r.status, 401, `unauthenticated ${kind} must return 401`);
    }

    // 2. Invalid/expired token -> 401
    const badTok = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token',
        'X-Household-Code': 'FAM12345'
      },
      body: JSON.stringify({ kind: 'task_submitted', kidName: 'Mia', title: 'Bed' })
    });
    assert.equal(badTok.status, 401);

    // 3. Non-member, revoked, missing household code, retired HERO-8842 -> 403
    const forbidden = [
      { label: 'outsider', headers: { Authorization: 'Bearer tok-outsider', 'X-Household-Code': 'FAM12345' } },
      { label: 'revoked', headers: { Authorization: 'Bearer tok-revoked', 'X-Household-Code': 'FAM12345' } },
      { label: 'missing code', headers: { Authorization: 'Bearer tok-kid' } },
      { label: 'retired code', headers: { Authorization: 'Bearer tok-kid', 'X-Household-Code': 'HERO-8842' } }
    ];
    for (const c of forbidden) {
      const r = await fetch(`${baseUrl}/api/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...c.headers },
        body: JSON.stringify({ kind: 'task_submitted', kidName: 'Mia', title: 'Bed' })
      });
      assert.equal(r.status, 403, `${c.label} must return 403`);
    }

    assert.equal(ntfyCalls.length, 0, 'rejected requests must emit zero ntfy calls');
  });
});

await test('POST /api/notify allows verified household members for family and whitelisted ops events; the ingest token is ops-only', async () => {
  const OPS_TOKEN = 'ops-ingest-secret-token-123456';
  const { app, ntfyCalls } = buildTestHarness({
    db: baseDb,
    verifyIdTokenImpl: verifyToken,
    env: { NTFY_OPS_INGEST_TOKEN: OPS_TOKEN }
  });
  await withServer(app, async (baseUrl) => {
    // Verified anonymous kid device (role: 'device') -> family alerts allowed (200)
    for (const familyKind of ['task_submitted', 'reward_requested', 'boss_defeated']) {
      const famRes = await fetch(`${baseUrl}/api/notify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-kid',
          'X-Household-Code': 'FAM12345'
        },
        body: JSON.stringify({ kind: familyKind, kidName: 'Mia', title: 'Make bed' })
      });
      assert.equal(famRes.status, 200, `anonymous kid device must be allowed to send ${familyKind}`);
    }
    assert.equal(ntfyCalls.length, 3);

    // Verified household member (including anonymous kid devices) -> whitelisted ops alert allowed
    // (devices raise firestore_quota_cooldown etc. via sendThrottledOpsAlert; text is server-built)
    const opsMember = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-kid',
        'X-Household-Code': 'FAM12345'
      },
      body: JSON.stringify({ kind: 'ai_quota_warning', kidName: 'Worker', title: '90/100' })
    });
    assert.equal(opsMember.status, 200);
    assert.equal(ntfyCalls.length, 4);

    // Operator custom claim -> ops alert allowed (200)
    const opsClaimRes = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-operator-claim',
        'X-Household-Code': 'FAM12345'
      },
      body: JSON.stringify({ kind: 'firestore_quota_warning', kidName: 'Sync', title: '80%' })
    });
    assert.equal(opsClaimRes.status, 200);
    assert.equal(ntfyCalls.length, 5);

    // Server-side operator ingest token -> ops alert allowed (200), family alert blocked (403)
    const opsTokRes = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPS_TOKEN}`
      },
      body: JSON.stringify({ kind: 'ai_quota_warning', kidName: 'Worker', title: '90/100' })
    });
    assert.equal(opsTokRes.status, 200);
    assert.equal(ntfyCalls.length, 6);

    const opsTokFamBlocked = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPS_TOKEN}`
      },
      body: JSON.stringify({ kind: 'task_submitted', kidName: 'Mia', title: 'Bed' })
    });
    assert.equal(opsTokFamBlocked.status, 403);
    assert.equal(ntfyCalls.length, 6);
  });
});

await test('POST /api/report/weekly requires verified household membership AND active parent session', async () => {
  const { app, reportCalls } = buildTestHarness({ db: baseDb, verifyIdTokenImpl: verifyToken });
  await withServer(app, async (baseUrl) => {
    const sampleBody = JSON.stringify({
      householdCode: 'FAM12345',
      heroes: [{ name: 'Mia', choresDone: 3, activeDays: 2, pointsEarned: 50, streak: 4 }]
    });

    // Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: sampleBody
    });
    assert.equal(unauth.status, 401);

    // Invalid token -> 401
    const invalid = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer nope' },
      body: sampleBody
    });
    assert.equal(invalid.status, 401);

    // Non-parent kid member -> 403
    const kidRes = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-kid' },
      body: sampleBody
    });
    assert.equal(kidRes.status, 403);

    // Expired parent session -> 403
    const expiredRes = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-expired-parent' },
      body: sampleBody
    });
    assert.equal(expiredRes.status, 403);

    // Non-member outsider -> 403
    const outsiderRes = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-outsider' },
      body: sampleBody
    });
    assert.equal(outsiderRes.status, 403);
    assert.equal(reportCalls.length, 0);

    // Active parent session (signed-in parent account) -> 200
    const okRes = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent' },
      body: sampleBody
    });
    assert.equal(okRes.status, 200);
    assert.equal(reportCalls.length, 1);

    // Active PIN-unlocked parent session on an anonymous device -> 200
    const anonPinRes = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-anon-pin-parent' },
      body: sampleBody
    });
    assert.equal(anonPinRes.status, 200);
    assert.equal(reportCalls.length, 2);
  });
});

await test('both routes fail closed with HTTP 503 when Firebase Admin SDK is unavailable', async () => {
  const { app, ntfyCalls, reportCalls } = buildTestHarness({ db: null, verifyIdTokenImpl: verifyToken });
  await withServer(app, async (baseUrl) => {
    const r1 = await fetch(`${baseUrl}/api/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-kid',
        'X-Household-Code': 'FAM12345'
      },
      body: JSON.stringify({ kind: 'task_submitted', kidName: 'Mia', title: 'Bed' })
    });
    assert.equal(r1.status, 503);

    const r2 = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-parent',
        'X-Household-Code': 'FAM12345'
      },
      body: JSON.stringify({ heroes: [{ name: 'Mia', choresDone: 1 }] })
    });
    assert.equal(r2.status, 503);
    assert.equal(ntfyCalls.length, 0);
    assert.equal(reportCalls.length, 0);
  });
});

await test('rate limits key on verified Firebase UID (ignoring spoofed X-Forwarded-For) with socket IP fallback', async () => {
  assert.equal(
    getVerifiedRateLimitKey('ntfy', { uid: 'user-123', req: { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '127.0.0.1' } } }),
    'ntfy:uid:user-123'
  );
  assert.equal(
    getVerifiedRateLimitKey('ntfy', { uid: '', req: { headers: { 'x-forwarded-for': '9.9.9.9' }, socket: { remoteAddress: '10.0.0.5' } } }),
    'ntfy:ip:10.0.0.5'
  );

  const seenNotifyKeys = [];
  const notifyHits = new Map();
  const customRateLimit = (key, maxHits) => {
    seenNotifyKeys.push(key);
    const count = (notifyHits.get(key) || 0) + 1;
    notifyHits.set(key, count);
    return count > maxHits;
  };
  const { app } = buildTestHarness({
    db: baseDb,
    verifyIdTokenImpl: verifyToken,
    rateLimitImpl: customRateLimit
  });

  await withServer(app, async (baseUrl) => {
    // 4 calls to /api/report/weekly with rotating X-Forwarded-For must still trip the 3/min limit for parent-uid
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${baseUrl}/api/report/weekly`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-parent',
          'X-Household-Code': 'FAM12345',
          'X-Forwarded-For': `198.51.100.${i + 1}`
        },
        body: JSON.stringify({ heroes: [{ name: 'Mia', choresDone: 1 }] })
      });
      assert.equal(res.status, i < 3 ? 200 : 429, `request #${i + 1} expected ${i < 3 ? 200 : 429}`);
    }
    assert.ok(seenNotifyKeys.every((k) => k === 'weekly-report:uid:parent-uid'));
  });
});

await test('POST /api/report/weekly applies the per-IP limit before any token or membership lookup', async () => {
  let verifyCalls = 0;
  const ipKeys = [];
  const { app, reportCalls } = buildTestHarness({
    db: baseDb,
    verifyIdTokenImpl: async (token) => { verifyCalls += 1; return verifyToken(token); },
    ipRateLimitImpl: (key) => { ipKeys.push(key); return true; }
  });
  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/report/weekly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-parent', 'X-Household-Code': 'FAM12345' },
      body: JSON.stringify({ heroes: [{ name: 'Mia', choresDone: 1 }] })
    });
    assert.equal(res.status, 429);
    assert.equal(verifyCalls, 0, 'rate-limited requests must not reach token verification');
    assert.equal(reportCalls.length, 0);
    assert.equal(ipKeys.length, 1);
    assert.match(ipKeys[0], /^weekly-report:ip:/);
  });
});

await test('CORS allows Authorization and X-Household-Code on /notify and /report/weekly for allowed origins only', () => {
  const cors = createApiCors({ env: {} });
  const runCors = (req) => {
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      end() { return this; }
    };
    let nexted = false;
    cors(req, res, () => { nexted = true; });
    return { res, nexted };
  };

  for (const path of ['/notify', '/report/weekly']) {
    const allowed = runCors({
      method: 'OPTIONS',
      path,
      headers: { origin: 'https://little-heroes-quest-8842.web.app' }
    });
    assert.equal(allowed.res.statusCode, 204);
    const allowedHeaders = allowed.res.headers['access-control-allow-headers'] || '';
    assert.ok(allowedHeaders.includes('Authorization'), `${path} must allow Authorization header`);
    assert.ok(allowedHeaders.includes('X-Household-Code'), `${path} must allow X-Household-Code header`);

    const blocked = runCors({
      method: 'OPTIONS',
      path,
      headers: { origin: 'https://attacker.example' }
    });
    assert.equal(blocked.res.statusCode, 403);
    assert.equal(blocked.res.headers['access-control-allow-origin'], undefined);
  }
});

await test('client sendParentAlert and sendWeeklyReportNow attach Firebase ID token (including anonymous kid sessions) and household code', async () => {
  const mockAnonAuth = {
    currentUser: {
      uid: 'kid-uid',
      isAnonymous: true,
      getIdToken: async () => 'client-anon-firebase-token'
    }
  };
  const notifyRequests = [];
  const notifyFetch = async (url, init) => {
    notifyRequests.push({ url, init });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, sent: true }) };
  };

  const sentVia = await sendParentAlert(
    { kind: 'task_submitted', kidName: 'Mia', title: 'Make bed' },
    { fetchImpl: notifyFetch, authImpl: mockAnonAuth, householdCode: 'FAM12345', directConfig: null }
  );
  assert.equal(sentVia, 'server');
  assert.equal(notifyRequests.length, 1);
  assert.equal(notifyRequests[0].init.headers.Authorization, 'Bearer client-anon-firebase-token');
  assert.equal(notifyRequests[0].init.headers['X-Household-Code'], 'FAM12345');
  assert.equal(JSON.parse(notifyRequests[0].init.body).householdCode, 'FAM12345');

  const mockParentAuth = {
    currentUser: {
      uid: 'parent-uid',
      isAnonymous: false,
      getIdToken: async () => 'client-firebase-token'
    }
  };
  const reportRequests = [];
  const reportFetch = async (url, init) => {
    reportRequests.push({ url, init });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, sent: true }) };
  };
  const reportRes = await sendWeeklyReportNow({
    fetchImpl: reportFetch,
    authImpl: mockParentAuth,
    state: { household: { syncCode: 'FAM12345' }, heroes: [{ id: 'k1', name: 'Mia', points: 20 }] }
  });
  assert.equal(reportRes.ok, true);
  assert.equal(reportRequests.length, 1);
  assert.equal(reportRequests[0].init.headers.Authorization, 'Bearer client-firebase-token');
  assert.equal(reportRequests[0].init.headers['X-Household-Code'], 'FAM12345');
  assert.equal(JSON.parse(reportRequests[0].init.body).householdCode, 'FAM12345');
});

console.log(`\nRESULTS: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);
