// Verifies Firebase ID token and household membership enforcement on POST /api/calendar/plan,
// Pi-side relay isolation on POST /api/local/calendar, CORS Authorization allowance, and
// client ID token attachment / quiet hosted unsigned skip in src/services/familyCalendarService.js.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  createCalendarService,
  extractBearerToken,
  isVerifiedHouseholdMember,
  verifyCalendarMemberRequest
} from '../server/calendarService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { resetSecurityLogThrottleForTest } from '../server/securityLogger.js';
import { store } from '../src/state/store.js';
import { refreshFamilyCalendar, isLocalCalendarOrigin } from '../src/services/familyCalendarService.js';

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

const mockRes = () => {
  const r = { code: 200, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
};

const lanReq = (body = {}, headers = {}) => ({
  body,
  headers,
  socket: { remoteAddress: '192.168.1.50' }
});

const netReq = (body = {}, headers = {}) => ({
  body,
  headers: { 'x-forwarded-for': '198.51.100.42', ...headers },
  socket: { remoteAddress: '127.0.0.1' }
});

function projectFields(data, fieldMask) {
  if (!Array.isArray(fieldMask)) return { ...data };
  const out = {};
  for (const field of fieldMask) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      out[field] = data[field];
    }
  }
  return out;
}

function createMockDb({ households = {}, members = {}, userHouseholds = {}, includeGetAll = true } = {}) {
  const getCalls = [];
  const getAllCalls = [];
  let projectedPayloadBytes = 0;

  function resolvePath(docPath) {
    const parts = docPath.split('/');
    if (parts[0] === 'households' && parts.length === 2) {
      return households[parts[1]];
    }
    if (parts[0] === 'households' && parts.length === 4 && parts[2] === 'members') {
      return members[`${parts[1]}/${parts[3]}`];
    }
    if (parts[0] === 'user_households' && parts.length === 2) {
      return userHouseholds[parts[1]];
    }
    throw new Error(`Unexpected path: ${docPath}`);
  }

  function makeSnap(docPath, fieldMask) {
    const raw = resolvePath(docPath);
    if (!raw) return { exists: false, data: () => undefined };
    const projected = projectFields(raw, fieldMask);
    projectedPayloadBytes += JSON.stringify(projected).length;
    return { exists: true, data: () => projected };
  }

  const db = {
    getCalls,
    getAllCalls,
    getProjectedPayloadBytes: () => projectedPayloadBytes,
    collection(colName) {
      if (colName === 'households') {
        return {
          doc(code) {
            return {
              path: `households/${code}`,
              async get() {
                getCalls.push(`households/${code}`);
                return makeSnap(`households/${code}`);
              },
              collection(sub) {
                assert.equal(sub, 'members');
                return {
                  doc(uid) {
                    const docPath = `households/${code}/members/${uid}`;
                    return {
                      path: docPath,
                      async get() {
                        getCalls.push(docPath);
                        return makeSnap(docPath);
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
            const docPath = `user_households/${uid}`;
            return {
              path: docPath,
              async get() {
                getCalls.push(docPath);
                return makeSnap(docPath);
              }
            };
          }
        };
      }
      throw new Error(`Unexpected collection: ${colName}`);
    }
  };

  if (includeGetAll) {
    db.getAll = async (...args) => {
      let fieldMask;
      let refs = args;
      const last = args[args.length - 1];
      if (last && typeof last === 'object' && !('path' in last)) {
        fieldMask = last.fieldMask;
        refs = args.slice(0, -1);
      }
      getAllCalls.push({
        paths: refs.map((r) => r.path),
        fieldMask: Array.isArray(fieldMask) ? [...fieldMask] : undefined
      });
      return refs.map((r) => makeSnap(r.path, fieldMask));
    };
  }

  return db;
}

const NOW = Date.parse('2026-11-24T00:00:00Z');
const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'UID:canary@x',
  'DTSTART;VALUE=DATE:20261124',
  'SUMMARY:CANARY_PRIVATE_CALENDAR_EVENT',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

console.log('🧪 Calendar Plan Auth & Household Membership');

await test('extractBearerToken parses Bearer tokens safely without regex backtracking', () => {
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer abc.def.ghi' } }), 'abc.def.ghi');
  assert.equal(extractBearerToken({ headers: { authorization: 'bearer   xyz123  ' } }), 'xyz123');
  assert.equal(extractBearerToken({ headers: { authorization: 'Basic abc' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer ' } }), '');
  assert.equal(extractBearerToken({ headers: {} }), '');
});

await test('isVerifiedHouseholdMember trusts only households/{code}/members/{uid} (minus revokedUids), never parentUids, user_households or retired codes', async () => {
  const db = createMockDb({
    households: {
      TEST1234: { parentUids: ['parent-only-uid'], revokedUids: ['revoked-uid'] },
      'HERO-8842': { parentUids: [] }
    },
    members: {
      'TEST1234/member-uid': { role: 'parent' },
      'TEST1234/revoked-uid': { role: 'parent' },
      'GHOST404/ghost-uid': { role: 'parent' },
      'HERO-8842/shared-uid': { role: 'parent' }
    },
    // A client may write its own user_households link to ANY household code (firestore.rules
    // only checks userId == auth.uid), so such a link must never grant membership.
    userHouseholds: { 'self-linked-uid': { userId: 'self-linked-uid', householdCode: 'TEST1234' } }
  });
  assert.equal(await isVerifiedHouseholdMember(db, 'test1234', 'member-uid'), true, 'members subcollection allowed');
  assert.equal(await isVerifiedHouseholdMember(db, 'TEST1234', 'parent-only-uid'), false, 'parentUids alone (claimable) is not membership');
  assert.equal(await isVerifiedHouseholdMember(db, 'TEST1234', 'self-linked-uid'), false, 'self-written user_households link is not membership');
  assert.equal(await isVerifiedHouseholdMember(db, 'TEST1234', 'revoked-uid'), false, 'revoked UID denied even with a member doc');
  assert.equal(await isVerifiedHouseholdMember(db, 'TEST1234', 'outsider-uid'), false, 'non-member denied');
  assert.equal(await isVerifiedHouseholdMember(db, 'GHOST404', 'ghost-uid'), false, 'non-existent household denied');
  assert.equal(await isVerifiedHouseholdMember(db, 'HERO-8842', 'shared-uid'), false, 'retired shared HERO-8842 denied');
  assert.equal(await isVerifiedHouseholdMember(db, ' hero-8842 ', 'shared-uid'), false, 'retired code denied in any case/spacing');
});

await test('POST /api/calendar/plan on hosted server: 401 unauthenticated/expired, 403 non-member, 503 no Admin SDK, 200 member', async () => {
  const db = createMockDb({
    households: { TEST1234: { parentUids: ['parent-1'] } },
    members: { 'TEST1234/member-1': { role: 'parent' } }
  });
  const tokens = {
    'valid-member': { uid: 'member-1' },
    'valid-parent': { uid: 'parent-1' },
    'valid-outsider': { uid: 'outsider-1' }
  };
  const verifyIdTokenImpl = async (tok) => {
    if (tok === 'expired-token') {
      const err = new Error('Firebase ID token has expired.');
      err.code = 'auth/id-token-expired';
      throw err;
    }
    if (!tokens[tok]) throw new Error('Invalid token');
    return tokens[tok];
  };

  let relayCalls = 0;
  const hostEnv = {
    PI_RELAY_URL: 'https://meshlink.example.ts.net/pi-voice',
    PI_RELAY_TOKEN: 'secret-relay-token-0123456789abcdef'
  };
  const svc = createCalendarService({
    env: hostEnv,
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl,
    fetchImpl: async (url, init) => {
      relayCalls++;
      assert.equal(url, `${hostEnv.PI_RELAY_URL}/calendar`);
      assert.equal(init.headers.Authorization, `Bearer ${hostEnv.PI_RELAY_TOKEN}`);
      return {
        ok: true,
        json: async () => ({ configured: true, events: [{ title: 'CANARY_PRIVATE_CALENDAR_EVENT' }], prepTasks: [] })
      };
    }
  });

  // 1. Unauthenticated request -> 401, no relay
  let res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234', days: 7, month: true }), res);
  assert.equal(res.code, 401);
  assert.equal(relayCalls, 0);
  assert.ok(!JSON.stringify(res.body).includes('CANARY_PRIVATE_CALENDAR_EVENT'));

  // 2. Expired token -> 401, no relay
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer expired-token' }), res);
  assert.equal(res.code, 401);
  assert.equal(relayCalls, 0);

  // 3. Authenticated non-member -> 403, no relay
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer valid-outsider' }), res);
  assert.equal(res.code, 403);
  assert.equal(relayCalls, 0);
  assert.ok(!JSON.stringify(res.body).includes('CANARY_PRIVATE_CALENDAR_EVENT'));

  // 4. Even a direct-looking 127.0.0.1 request on a hosted relay server requires auth before attaching PI_RELAY_TOKEN
  res = mockRes();
  await svc.handlePlanRequest(lanReq({ householdCode: 'TEST1234' }), res);
  assert.equal(res.code, 401);
  assert.equal(relayCalls, 0);

  // 4b. parentUids alone is not membership -> 403, no relay
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer valid-parent' }), res);
  assert.equal(res.code, 403);
  assert.equal(relayCalls, 0);

  // 4c. Retired shared household code -> 403 before any membership lookup, no relay
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'HERO-8842' }, { authorization: 'Bearer valid-member' }), res);
  assert.equal(res.code, 403);
  assert.equal(relayCalls, 0);

  // 5. Authenticated household member -> 200 and relays to Pi
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'test1234' }, { authorization: 'Bearer valid-member' }), res);
  assert.equal(res.code, 200);
  assert.equal(relayCalls, 1);
  assert.equal(res.body.configured, true);

  // 6. Fail closed (503) when Admin SDK is unavailable on App Hosting
  const failClosedSvc = createCalendarService({
    env: hostEnv,
    getAdminDbImpl: async () => null,
    fetchImpl: async () => { throw new Error('must not relay when Admin SDK is unavailable'); }
  });
  res = mockRes();
  await failClosedSvc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer valid-member' }), res);
  assert.equal(res.code, 503);
  assert.equal(res.body.configured, false);
});

await test('Pi-side routes: /api/calendar/plan allows direct LAN or verified member; /api/local/calendar allows LAN or relay token only', async () => {
  const db = createMockDb({
    households: { TEST1234: { parentUids: ['parent-1'] } },
    members: { 'TEST1234/parent-1': { role: 'parent' } }
  });
  const piEnv = {
    GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/calendar/ical/x/private/basic.ics',
    HOUSEHOLD_CODES: 'TEST1234',
    LOCAL_AI_RELAY_TOKEN: 'r'.repeat(32)
  };
  const svc = createCalendarService({
    env: piEnv,
    now: () => NOW,
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async (tok) => {
      if (tok === 'parent-tok') return { uid: 'parent-1' };
      if (tok === 'outsider-tok') return { uid: 'outsider-1' };
      throw new Error('bad token');
    },
    fetchImpl: async () => ({ ok: true, text: async () => ICS })
  });

  // Direct family-network LAN request -> 200 without Firebase token
  let res = mockRes();
  await svc.handlePlanRequest(lanReq({ householdCode: 'TEST1234' }), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.configured, true);

  // External unauthenticated request to /api/calendar/plan -> 401
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }), res);
  assert.equal(res.code, 401);

  // External non-member to /api/calendar/plan -> 403
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer outsider-tok' }), res);
  assert.equal(res.code, 403);

  // External verified member to /api/calendar/plan -> 200
  res = mockRes();
  await svc.handlePlanRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer parent-tok' }), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.configured, true);

  // The Pi never serves the retired shared code, even if an old HOUSEHOLD_CODES still lists it
  const retiredSvc = createCalendarService({
    env: { ...piEnv, HOUSEHOLD_CODES: 'TEST1234,HERO-8842' },
    now: () => NOW,
    fetchImpl: async () => ({ ok: true, text: async () => ICS })
  });
  res = mockRes();
  await retiredSvc.handlePlanRequest(lanReq({ householdCode: 'HERO-8842' }), res);
  assert.equal(res.code, 403);
  assert.ok(!JSON.stringify(res.body).includes('CANARY_PRIVATE_CALENDAR_EVENT'));
  res = mockRes();
  await retiredSvc.handleLocalRelayRequest(netReq({ householdCode: 'HERO-8842' }, { authorization: `Bearer ${'r'.repeat(32)}` }), res);
  assert.equal(res.code, 403);

  // /api/local/calendar rejects external requests without relay token (403)
  res = mockRes();
  await svc.handleLocalRelayRequest(netReq({ householdCode: 'TEST1234' }, { authorization: 'Bearer parent-tok' }), res);
  assert.equal(res.code, 403);

  // /api/local/calendar accepts valid LOCAL_AI_RELAY_TOKEN (200)
  res = mockRes();
  await svc.handleLocalRelayRequest(netReq({ householdCode: 'TEST1234' }, { authorization: `Bearer ${'r'.repeat(32)}` }), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.configured, true);

  // /api/local/calendar on hosted server (no icsUrl) never relays
  let hostedRelayCalled = false;
  const hostedSvc = createCalendarService({
    env: { PI_RELAY_URL: 'https://meshlink.example.ts.net/pi-voice', PI_RELAY_TOKEN: 't'.repeat(32) },
    fetchImpl: async () => { hostedRelayCalled = true; return { ok: true, json: async () => ({}) }; }
  });
  res = mockRes();
  await hostedSvc.handleLocalRelayRequest(lanReq({ householdCode: 'TEST1234' }), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.configured, false);
  assert.equal(hostedRelayCalled, false);
});

await test('server.js mounts /api/local/calendar separately from /api/calendar/plan and CORS allows Authorization on /calendar', () => {
  const serverSrc = readFileSync('server.js', 'utf8');
  assert.ok(serverSrc.includes("app.post('/api/calendar/plan', voiceLimiter, calendarService.handlePlanRequest)"));
  assert.ok(serverSrc.includes("app.post('/api/local/calendar', voiceLimiter, calendarService.handleLocalRelayRequest)"));

  const cors = createApiCors({ env: {} });
  const headers = {};
  const res = {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    end() { return this; }
  };
  cors({
    method: 'OPTIONS',
    path: '/calendar/plan',
    headers: { origin: 'https://little-heroes-quest-8842.web.app' }
  }, res, () => {});
  assert.equal(res.statusCode, 204);
  assert.ok(headers['access-control-allow-headers'].includes('Authorization'), 'CORS must allow Authorization on /calendar/plan');
});

await test('familyCalendarService attaches Firebase ID token and skips remote call on hosted origin when unsigned', async () => {
  const prevSync = store.state.household?.syncCode;
  store.state.household = { ...(store.state.household || {}), syncCode: 'TEST1234' };
  try {
    assert.equal(isLocalCalendarOrigin({ apiBase: '', locationObj: { hostname: '192.168.1.25' } }), true);
    assert.equal(isLocalCalendarOrigin({ apiBase: '', locationObj: { hostname: 'localhost' } }), true);
    assert.equal(isLocalCalendarOrigin({ apiBase: '', locationObj: { hostname: 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app' } }), false);
    assert.equal(isLocalCalendarOrigin({ apiBase: 'https://littleheroes-g1.hosted.app', locationObj: { hostname: 'localhost' } }), false);

    // Retired shared code (HERO-8842) -> no request at all, even when signed in
    store.state.household.syncCode = 'HERO-8842';
    let retiredCalls = 0;
    const retired = await refreshFamilyCalendar({
      authImpl: { currentUser: { getIdToken: async () => 'fb-id-token-xyz' } },
      apiBase: '',
      locationObj: { hostname: '192.168.1.10' },
      fetchImpl: async () => { retiredCalls++; return { ok: true, json: async () => ({ configured: true }) }; }
    });
    assert.equal(retired, null);
    assert.equal(retiredCalls, 0, 'retired shared household code must not be sent');
    store.state.household.syncCode = 'TEST1234';

    // Unsigned on hosted origin -> skips fetch quietly
    let calls = 0;
    const skipped = await refreshFamilyCalendar({
      authImpl: { currentUser: null, authStateReady: async () => {} },
      apiBase: '',
      locationObj: { hostname: 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app' },
      fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ configured: true }) }; }
    });
    assert.equal(skipped, null);
    assert.equal(calls, 0, 'unsigned hosted origin must skip /api/calendar/plan fetch');

    // Signed-in on hosted origin -> sends Authorization: Bearer <token>
    let seenHeaders = null;
    const plan = await refreshFamilyCalendar({
      authImpl: { currentUser: { getIdToken: async () => 'fb-id-token-xyz' } },
      apiBase: '',
      locationObj: { hostname: 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app' },
      fetchImpl: async (_url, init) => {
        seenHeaders = init.headers;
        return { ok: true, json: async () => ({ configured: true, today: '2026-11-23', events: [], prepTasks: [] }) };
      }
    });
    assert.equal(plan.configured, true);
    assert.equal(seenHeaders.Authorization, 'Bearer fb-id-token-xyz');

    // Unsigned on local Pi LAN origin -> still fetches without Authorization header
    seenHeaders = null;
    const localPlan = await refreshFamilyCalendar({
      authImpl: { currentUser: null, authStateReady: async () => {} },
      apiBase: '',
      locationObj: { hostname: '192.168.1.10' },
      fetchImpl: async (_url, init) => {
        seenHeaders = init.headers;
        return { ok: true, json: async () => ({ configured: true, today: '2026-11-23', events: [], prepTasks: [] }) };
      }
    });
    assert.equal(localPlan.configured, true);
    assert.equal(seenHeaders.Authorization, undefined);
  } finally {
    if (prevSync !== undefined) store.state.household.syncCode = prevSync;
  }
});

await test('end-to-end HTTP integration: unauthenticated X-Forwarded-For request to /api/calendar/plan returns 401 and does not leak canary', async () => {
  const relayToken = 'test-relay-secret-0123456789abcdef';
  let piHitCount = 0;

  const svc = createCalendarService({
    env: {
      PI_RELAY_URL: 'https://pi-relay.example.ts.net/pi-voice',
      PI_RELAY_TOKEN: relayToken
    },
    getAdminDbImpl: async () => null,
    fetchImpl: async () => {
      piHitCount++;
      return new Response(JSON.stringify({ configured: true, events: [{ title: 'CANARY_PRIVATE_CALENDAR_EVENT' }], prepTasks: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  const appServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', async () => {
      req.body = raw ? JSON.parse(raw) : {};
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (payload) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
        return res;
      };
      if (req.url === '/api/calendar/plan') return svc.handlePlanRequest(req, res);
      if (req.url === '/api/local/calendar') return svc.handleLocalRelayRequest(req, res);
      res.status(404).json({ error: 'not found' });
    });
  });
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appPort = appServer.address().port;

  try {
    const resp = await fetch(`http://127.0.0.1:${appPort}/api/calendar/plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.42'
      },
      body: JSON.stringify({ householdCode: 'TEST1234', days: 7, month: true })
    });
    const text = await resp.text();
    assert.equal(resp.status, 401);
    assert.ok(!text.includes('CANARY_PRIVATE_CALENDAR_EVENT'), 'private event must not leak');
    assert.equal(piHitCount, 0, 'mock Pi relay must never be contacted');

    // Direct call to /api/local/calendar with X-Forwarded-For must return 403
    const localResp = await fetch(`http://127.0.0.1:${appPort}/api/local/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.42'
      },
      body: JSON.stringify({ householdCode: 'TEST1234', days: 7, month: true })
    });
    assert.equal(localResp.status, 403);
    assert.equal(piHitCount, 0);
  } finally {
    await new Promise((resolve) => appServer.close(resolve));
  }
});

// Verify verifyCalendarMemberRequest fails closed when Admin Auth is unavailable
await test('verifyCalendarMemberRequest fails closed with 503 when Admin Auth is unavailable', async () => {
  const db = createMockDb({ households: { TEST1234: { parentUids: ['u1'] } } });
  const r = await verifyCalendarMemberRequest(
    netReq({}, { authorization: 'Bearer some-token' }),
    'TEST1234',
    { getAdminDbImpl: async () => db, getAdminAuthImpl: async () => null }
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 503);
});

await test('default Admin accessors are the member-check ones App Hosting enables (NETGUARD_ADMIN_AUTH), not the household reader', async () => {
  const { adminReaderEnabled, netGuardAdminEnabled } = await import('../server/adminFirestore.js');
  // App Hosting sets only NETGUARD_ADMIN_AUTH=1: the household reader (getAdminDb) is off there,
  // so defaulting to it would answer every hosted calendar request with 503.
  const appHostingEnv = { NETGUARD_ADMIN_AUTH: '1' };
  assert.equal(adminReaderEnabled(appHostingEnv), false);
  assert.equal(netGuardAdminEnabled(appHostingEnv), true);
  assert.match(readFileSync('apphosting.yaml', 'utf8'), /variable: NETGUARD_ADMIN_AUTH\s+value: "1"/);
  const src = readFileSync('server/calendarService.js', 'utf8');
  assert.ok(src.includes('getAdminAuthImpl = getMemberCheckAdminAuth, getAdminDbImpl = getMemberCheckAdminDb'));
  assert.ok(!/\bgetAdminDb\b|\bgetAdminAuth\b/.test(src), 'calendar auth must not use the household-reader accessors');
});

await test('auth rejections go to the throttled security log with a hashed IP and never the token', async () => {
  resetSecurityLogThrottleForTest();
  const lines = [];
  const origWrite = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => {
    const text = String(chunk);
    if (text.includes('calendar_auth_rejected')) { lines.push(text); return true; }
    return origWrite.call(process.stderr, chunk, ...rest);
  };
  try {
    const db = createMockDb({ households: { TEST1234: {} } });
    for (let i = 0; i < 5; i++) {
      const r = await verifyCalendarMemberRequest(
        netReq({}, { authorization: 'Bearer secret-token-value-abc' }),
        'TEST1234',
        { getAdminDbImpl: async () => db, verifyIdTokenImpl: async () => { const e = new Error('bad'); e.code = 'auth/argument-error'; throw e; } }
      );
      assert.equal(r.status, 401);
    }
  } finally {
    process.stderr.write = origWrite;
  }
  assert.equal(lines.length, 1, 'repeated rejections from one caller are throttled to one line');
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.category, 'security');
  assert.equal(entry.statusCode, 401);
  assert.equal(entry.reason, 'auth/argument-error');
  assert.match(entry.callerIpHash, /^ip_[0-9a-f]{16}$/);
  assert.ok(!lines[0].includes('secret-token-value-abc'), 'token must never be logged');
  assert.ok(!lines[0].includes('198.51.100.42'), 'raw IP must never be logged');
});

await test('isVerifiedHouseholdMember uses a single db.getAll with fieldMask [revokedUids], preserves snap.exists when revokedUids is absent, and falls back when db.getAll is missing', async () => {
  const bloatedHousehold = {
    parentUids: ['p1'],
    heroes: Array.from({ length: 100 }, (_, i) => ({ id: `hero_${i}`, history: 'x'.repeat(80) }))
  };
  const db = createMockDb({
    households: { TEST1234: bloatedHousehold },
    members: { 'TEST1234/member-uid': { role: 'parent', extra: 'y'.repeat(80) } }
  });

  const allowed = await isVerifiedHouseholdMember(db, 'TEST1234', 'member-uid');
  assert.equal(allowed, true, 'valid member allowed even when revokedUids field is absent');
  assert.deepEqual(db.getCalls, [], 'must not call unprojected docRef.get() when db.getAll exists');
  assert.equal(db.getAllCalls.length, 1);
  assert.deepEqual(db.getAllCalls[0], {
    paths: ['households/TEST1234', 'households/TEST1234/members/member-uid'],
    fieldMask: ['revokedUids']
  });
  const fullBytes = JSON.stringify(bloatedHousehold).length;
  assert.ok(
    db.getProjectedPayloadBytes() < fullBytes / 20,
    `expected projected payload (${db.getProjectedPayloadBytes()}B) << full household (${fullBytes}B)`
  );

  // Fallback for test doubles that omit db.getAll
  const fallbackDb = createMockDb({
    households: { TEST1234: { revokedUids: ['revoked-uid'] } },
    members: { 'TEST1234/member-uid': { role: 'parent' }, 'TEST1234/revoked-uid': { role: 'parent' } },
    includeGetAll: false
  });
  assert.equal(await isVerifiedHouseholdMember(fallbackDb, 'TEST1234', 'member-uid'), true);
  assert.equal(await isVerifiedHouseholdMember(fallbackDb, 'TEST1234', 'revoked-uid'), false);
  assert.equal(fallbackDb.getCalls.length, 4);
});

if (failures) {
  console.error(`\n❌ ${failures} calendar auth check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\n✅ All calendar plan auth & membership checks passed');
}
// No process.exit(): exiting while the test HTTP server's sockets are still closing aborts
// Node on Windows (libuv UV_HANDLE_CLOSING assertion, exit 127) even when every check passed.
