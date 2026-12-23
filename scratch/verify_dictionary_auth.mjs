// Verifies household member authentication, user-ID rate limiting, Cache-Control headers,
// CORS header allowlist, and client auth header attachment for GET /api/dictionary/define.
import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  handleDictionaryRequest,
  clearDictionaryCache
} from '../server/dictionaryService.js';
import { resetRateLimitStoreForTest } from '../server/requestRateLimit.js';
import { createApiCors } from '../server/corsPolicy.js';
import { lookupWord } from '../src/services/wordHelperService.js';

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

function createAuthOptions() {
  const db = createMockDb({
    households: { FAM12345: { revokedUids: ['revoked-1'] } },
    members: {
      'FAM12345/member-1': { role: 'parent' },
      'FAM12345/member-2': { role: 'parent' },
      'FAM12345/revoked-1': { role: 'parent' }
    }
  });
  const verifyIdTokenImpl = async (tok) => {
    if (tok === 'member-1-token') return { uid: 'member-1' };
    if (tok === 'member-2-token') return { uid: 'member-2' };
    if (tok === 'revoked-token') return { uid: 'revoked-1' };
    if (tok === 'outsider-token') return { uid: 'outsider-1' };
    throw new Error('invalid token');
  };
  return { getAdminDbImpl: async () => db, verifyIdTokenImpl };
}

console.log('🧪 Dictionary Endpoint Household Authentication & Rate Limiting');

await test('rejects unauthenticated and invalid-token requests with 401, Cache-Control: no-store, and zero Gemini calls', async () => {
  clearDictionaryCache();
  resetRateLimitStoreForTest();
  let defineCalls = 0;
  const authOptions = createAuthOptions();
  const defineWordImpl = async () => {
    defineCalls++;
    return { status: 200, entry: { word: 'turtle', phonetic: '', source: '', meanings: [{ partOfSpeech: '', definition: 'slow' }] } };
  };

  for (const headers of [
    {},
    { 'x-household-code': 'FAM12345' },
    { authorization: 'Bearer bad-token', 'x-household-code': 'FAM12345' }
  ]) {
    const res = mockRes();
    await handleDictionaryRequest(
      { method: 'GET', url: '/api/dictionary/define?word=turtle', query: { word: 'turtle' }, headers, socket: { remoteAddress: '127.0.0.1' } },
      res,
      { authOptions, defineWordImpl }
    );
    assert.equal(res.code, 401);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body?.ok, false);
  }
  assert.equal(defineCalls, 0, 'defineWord/Gemini must never run for unauthenticated requests');
});

await test('rejects non-member, revoked member, and missing household code with 403, Cache-Control: no-store, and zero Gemini calls', async () => {
  clearDictionaryCache();
  resetRateLimitStoreForTest();
  let defineCalls = 0;
  const authOptions = createAuthOptions();
  const defineWordImpl = async () => {
    defineCalls++;
    return { status: 200, entry: { word: 'turtle', phonetic: '', source: '', meanings: [{ partOfSpeech: '', definition: 'slow' }] } };
  };

  for (const headers of [
    { authorization: 'Bearer member-1-token' },
    { authorization: 'Bearer outsider-token', 'x-household-code': 'FAM12345' },
    { authorization: 'Bearer revoked-token', 'x-household-code': 'FAM12345' },
    { authorization: 'Bearer member-1-token', 'x-household-code': 'HERO-8842' }
  ]) {
    const res = mockRes();
    await handleDictionaryRequest(
      { method: 'GET', url: '/api/dictionary/define?word=turtle', query: { word: 'turtle' }, headers, socket: { remoteAddress: '127.0.0.1' } },
      res,
      { authOptions, defineWordImpl }
    );
    assert.equal(res.code, 403);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body?.ok, false);
  }
  assert.equal(defineCalls, 0, 'defineWord/Gemini must never run for non-members');
});

await test('fails closed with 503 and Cache-Control: no-store when Firebase Admin SDK is unavailable', async () => {
  clearDictionaryCache();
  resetRateLimitStoreForTest();
  let defineCalls = 0;
  const res = mockRes();
  await handleDictionaryRequest(
    {
      method: 'GET',
      url: '/api/dictionary/define?word=turtle',
      query: { word: 'turtle' },
      headers: { authorization: 'Bearer member-1-token', 'x-household-code': 'FAM12345' },
      socket: { remoteAddress: '127.0.0.1' }
    },
    res,
    {
      authOptions: {
        getAdminDbImpl: async () => null,
        verifyIdTokenImpl: async () => ({ uid: 'member-1' })
      },
      defineWordImpl: async () => {
        defineCalls++;
        return { status: 200, entry: { word: 'turtle', phonetic: '', source: '', meanings: [] } };
      }
    }
  );
  assert.equal(res.code, 503);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body?.ok, false);
  assert.equal(defineCalls, 0);
});

await test('serves 200 with Cache-Control: private, max-age=86400 for verified household members', async () => {
  clearDictionaryCache();
  resetRateLimitStoreForTest();
  const authOptions = createAuthOptions();
  let defineCalls = 0;
  const res = mockRes();
  await handleDictionaryRequest(
    {
      method: 'GET',
      url: '/api/dictionary/define?word=turtle',
      query: { word: 'turtle' },
      headers: { authorization: 'Bearer member-1-token', 'x-household-code': 'FAM12345' },
      socket: { remoteAddress: '127.0.0.1' }
    },
    res,
    {
      authOptions,
      defineWordImpl: async (word) => {
        defineCalls++;
        return {
          status: 200,
          entry: {
            word,
            phonetic: '',
            source: '',
            meanings: [{ partOfSpeech: '', definition: 'A slow animal with a hard shell.' }]
          }
        };
      }
    }
  );
  assert.equal(res.code, 200);
  assert.equal(res.headers['cache-control'], 'private, max-age=86400');
  assert.equal(res.body?.ok, true);
  assert.equal(res.body?.word, 'turtle');
  assert.equal(res.body?.meanings?.[0]?.definition, 'A slow animal with a hard shell.');
  assert.equal(defineCalls, 1);
});

await test('keys dictionary rate limiting on verified auth.uid across rotating IPs', async () => {
  clearDictionaryCache();
  resetRateLimitStoreForTest();
  const authOptions = createAuthOptions();
  const defineWordImpl = async (word) => ({
    status: 200,
    entry: { word, phonetic: '', source: '', meanings: [{ partOfSpeech: '', definition: 'A word.' }] }
  });

  for (let i = 0; i < 60; i++) {
    const res = mockRes();
    await handleDictionaryRequest(
      {
        method: 'GET',
        url: '/api/dictionary/define?word=turtle',
        query: { word: 'turtle' },
        headers: { authorization: 'Bearer member-1-token', 'x-household-code': 'FAM12345' },
        socket: { remoteAddress: `10.0.0.${(i % 250) + 1}` }
      },
      res,
      { authOptions, defineWordImpl }
    );
    assert.equal(res.code, 200, `request ${i + 1} should succeed`);
  }

  const limitedRes = mockRes();
  await handleDictionaryRequest(
    {
      method: 'GET',
      url: '/api/dictionary/define?word=turtle',
      query: { word: 'turtle' },
      headers: { authorization: 'Bearer member-1-token', 'x-household-code': 'FAM12345' },
      socket: { remoteAddress: '198.51.100.77' }
    },
    limitedRes,
    { authOptions, defineWordImpl }
  );
  assert.equal(limitedRes.code, 429, '61st request for same uid must be rate limited even from a new IP');

  // Different authenticated member from the same IP should still be allowed
  const otherMemberRes = mockRes();
  await handleDictionaryRequest(
    {
      method: 'GET',
      url: '/api/dictionary/define?word=turtle',
      query: { word: 'turtle' },
      headers: { authorization: 'Bearer member-2-token', 'x-household-code': 'FAM12345' },
      socket: { remoteAddress: '198.51.100.77' }
    },
    otherMemberRes,
    { authOptions, defineWordImpl }
  );
  assert.equal(otherMemberRes.code, 200, 'a different verified uid should not share the rate limit bucket');
});

await test('server/corsPolicy.js allows Authorization and X-Household-Code on /dictionary/define for allowed origins', () => {
  const cors = createApiCors({ env: {} });
  const res = mockRes();
  let nexted = false;
  cors(
    {
      method: 'OPTIONS',
      path: '/dictionary/define',
      headers: { origin: 'https://recklesswarman.github.io' }
    },
    res,
    () => { nexted = true; }
  );
  assert.equal(res.code, 204);
  assert.equal(nexted, false);
  assert.ok(res.headers['access-control-allow-headers']?.includes('Authorization'));
  assert.ok(res.headers['access-control-allow-headers']?.includes('X-Household-Code'));
});

await test('lookupWord skips fetch when signed out or missing household code, and attaches auth headers when signed in', async () => {
  let fetchCalls = 0;
  const noFetch = async () => {
    fetchCalls++;
    throw new Error('fetch should not be called without auth');
  };

  const noToken = await lookupWord('dolphin', noFetch, {
    getAuthHeaders: async () => ({ headers: {}, token: '', householdCode: 'FAM12345' })
  });
  assert.equal(noToken, null);

  const noCode = await lookupWord('dolphin', noFetch, {
    getAuthHeaders: async () => ({ headers: { Authorization: 'Bearer tok' }, token: 'tok', householdCode: '' })
  });
  assert.equal(noCode, null);
  assert.equal(fetchCalls, 0, 'signed-out or household-less taps must not hit /api/dictionary/define');

  let capturedUrl = '';
  let capturedHeaders = null;
  const authedFetch = async (url, init) => {
    fetchCalls++;
    capturedUrl = String(url);
    capturedHeaders = init?.headers || null;
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => ({
        ok: true,
        word: 'dolphin',
        phonetic: '',
        source: '',
        meanings: [{ partOfSpeech: '', definition: 'A smart ocean animal that swims and leaps.' }]
      })
    };
  };

  const result = await lookupWord('dolphin', authedFetch, {
    getAuthHeaders: async () => ({
      headers: { Authorization: 'Bearer member-tok-123', 'X-Household-Code': 'FAM12345' },
      token: 'member-tok-123',
      householdCode: 'FAM12345'
    })
  });
  assert.equal(fetchCalls, 1);
  assert.ok(capturedUrl.includes('/api/dictionary/define?word=dolphin'));
  assert.equal(capturedHeaders?.Authorization, 'Bearer member-tok-123');
  assert.equal(capturedHeaders?.['X-Household-Code'], 'FAM12345');
  assert.equal(result?.word, 'dolphin');
  assert.equal(result?.meanings?.[0]?.definition, 'A smart ocean animal that swims and leaps.');
});

if (failures) {
  console.error(`\n❌ ${failures} dictionary auth check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All dictionary auth checks passed');
process.exit(0);
