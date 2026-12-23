// Unit tests for server/authTokenUtils.js and parameterized checkHouseholdMemberAccess.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  extractBearerToken,
  parseExpiresAtMs,
  timingSafeTokenEqual
} from '../server/authTokenUtils.js';
import {
  checkHouseholdMemberAccess,
  extractBearerToken as reExportedExtractBearerToken
} from '../server/householdMemberAuth.js';
import { hasValidRelayToken } from '../server/localAiService.js';
import { readBearer } from '../server/mealsService.js';
import { readBearerToken } from '../server/streamTelemetryService.js';
import { extractParentIdToken } from '../server/netGuardService.js';
import { createRexRelay } from '../server/rexAgyRelay.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err?.stack || err}`);
  }
}

console.log('🧪 Shared auth token utilities & membership checks');

await test('householdMemberAuth re-exports extractBearerToken from authTokenUtils', () => {
  assert.equal(reExportedExtractBearerToken, extractBearerToken);
});

await test('extractBearerToken default options match standard Bearer parsing', () => {
  assert.equal(extractBearerToken(null), '');
  assert.equal(extractBearerToken({}), '');
  assert.equal(extractBearerToken({ headers: {} }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Basic abc' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer ' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer   ' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'BearerToken' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer abc.def.ghi' } }), 'abc.def.ghi');
  assert.equal(extractBearerToken({ headers: { authorization: 'bearer   xyz123  ' } }), 'xyz123');
  assert.equal(extractBearerToken({ headers: { Authorization: 'Bearer upper-header' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: ['Bearer array-tok'] } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: '  Bearer lead-space' } }), '');
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer\ttab-tok' } }), '');
});

await test('extractBearerToken supports explicit header, array, tab, trim, prefix-casing, and internal-whitespace options', () => {
  // caseInsensitiveHeader
  assert.equal(
    extractBearerToken({ headers: { Authorization: 'Bearer upper-tok' } }, { caseInsensitiveHeader: true }),
    'upper-tok'
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: '', Authorization: 'Bearer fallback-tok' } }, { caseInsensitiveHeader: true }),
    'fallback-tok'
  );

  // allowArrayHeader
  assert.equal(
    extractBearerToken({ headers: { authorization: ['Bearer arr-1', 'Bearer arr-2'] } }, { allowArrayHeader: true }),
    'arr-1'
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: [] } }, { allowArrayHeader: true }),
    ''
  );

  // allowTabSeparator
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer\ttab-tok' } }, { allowTabSeparator: true }),
    'tab-tok'
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'bearer\t  tab-space-tok  ' } }, { allowTabSeparator: true }),
    'tab-space-tok'
  );

  // trimLeading
  assert.equal(
    extractBearerToken({ headers: { authorization: '   Bearer lead-tok  ' } }, { trimLeading: true }),
    'lead-tok'
  );

  // caseSensitivePrefix + trimToken: false
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer exact-tok' } }, { caseSensitivePrefix: true, trimToken: false }),
    'exact-tok'
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'bearer lower-tok' } }, { caseSensitivePrefix: true, trimToken: false }),
    ''
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer  spaced-tok ' } }, { caseSensitivePrefix: true, trimToken: false }),
    ' spaced-tok '
  );

  // rejectInternalWhitespace
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer   clean-tok  ' } }, { rejectInternalWhitespace: true }),
    'clean-tok'
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer two tokens' } }, { rejectInternalWhitespace: true }),
    ''
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer tab\tinside' } }, { rejectInternalWhitespace: true }),
    ''
  );
  assert.equal(
    extractBearerToken({ headers: { authorization: 'Bearer line\nbreak' } }, { rejectInternalWhitespace: true }),
    ''
  );
});

await test('extractBearerToken runs in linear time on whitespace-heavy inputs', () => {
  const hugeSpaces = `bearer ${' '.repeat(80_000)}\n`;
  const start = performance.now();
  assert.equal(extractBearerToken({ headers: { authorization: hugeSpaces } }), '');
  assert.equal(
    extractBearerToken({ headers: { authorization: hugeSpaces } }, {
      caseInsensitiveHeader: true,
      allowArrayHeader: true,
      trimLeading: true,
      allowTabSeparator: true,
      rejectInternalWhitespace: true
    }),
    ''
  );
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 250, `expected linear-time parsing (<250ms), got ${elapsedMs.toFixed(1)}ms`);
});

await test('timingSafeTokenEqual handles empty strings, non-strings, and mismatched UTF-8 byte lengths', () => {
  assert.equal(timingSafeTokenEqual('secret-token-123', 'secret-token-123'), true);
  assert.equal(timingSafeTokenEqual('secret-token-123', 'secret-token-124'), false);
  assert.equal(timingSafeTokenEqual('short', 'longer-token'), false);

  // Rejects empty strings by default
  assert.equal(timingSafeTokenEqual('', ''), false);
  assert.equal(timingSafeTokenEqual('', 'non-empty'), false);
  assert.equal(timingSafeTokenEqual('non-empty', ''), false);
  assert.equal(timingSafeTokenEqual('', '', { allowEmpty: true }), true);
  assert.equal(timingSafeTokenEqual('', 'a', { allowEmpty: true }), false);

  // Rejects non-strings
  assert.equal(timingSafeTokenEqual(null, 'null'), false);
  assert.equal(timingSafeTokenEqual(undefined, 'undefined'), false);
  assert.equal(timingSafeTokenEqual(12345, '12345'), false);

  // Mismatched UTF-8 byte lengths (same JS .length, different byte lengths) must not throw
  assert.equal('é'.length, 'a'.length);
  assert.equal(timingSafeTokenEqual('é', 'a'), false);
  assert.equal(timingSafeTokenEqual('é', 'é'), true);
  assert.equal(timingSafeTokenEqual('🚀', 'ab'), false);
  assert.equal(timingSafeTokenEqual('éa', 'abc'), false);
});

await test('parseExpiresAtMs handles Firestore Timestamps, epoch numbers, ISO strings, and invalid values', () => {
  assert.equal(parseExpiresAtMs({ toMillis: () => 1_700_000_000_000 }), 1_700_000_000_000);
  assert.equal(parseExpiresAtMs(1_700_000_000_000), 1_700_000_000_000);
  assert.equal(parseExpiresAtMs(0), 0);
  assert.equal(parseExpiresAtMs('2026-12-23T00:00:00.000Z'), Date.parse('2026-12-23T00:00:00.000Z'));
  assert.ok(Number.isNaN(parseExpiresAtMs('')));
  assert.ok(Number.isNaN(parseExpiresAtMs('   ')));
  assert.ok(Number.isNaN(parseExpiresAtMs('not-a-date')));
  assert.ok(Number.isNaN(parseExpiresAtMs(null)));
  assert.ok(Number.isNaN(parseExpiresAtMs(undefined)));
  assert.ok(Number.isNaN(parseExpiresAtMs({})));
});

await test('migrated module wrappers preserve exact edge-case contracts', async () => {
  // localAiService: case-sensitive 'Bearer ' and untrimmed token
  const relaySecret = 'relay-secret-token-with-24-plus-chars';
  const relayEnv = { LOCAL_AI_RELAY_TOKEN: relaySecret };
  assert.equal(hasValidRelayToken({ headers: { authorization: `Bearer ${relaySecret}` } }, relayEnv), true);
  assert.equal(hasValidRelayToken({ headers: { authorization: `bearer ${relaySecret}` } }, relayEnv), false);
  assert.equal(hasValidRelayToken({ headers: { authorization: `Bearer  ${relaySecret}` } }, relayEnv), false);
  assert.equal(hasValidRelayToken({ headers: { authorization: `Bearer ${relaySecret} ` } }, relayEnv), false);

  // mealsService: readBearer supports tabs and trims
  assert.equal(readBearer({ headers: { authorization: 'Bearer\tmeals-tok  ' } }), 'meals-tok');
  assert.equal(readBearer({ headers: { authorization: 'bearer  meals-tok' } }), 'meals-tok');

  // streamTelemetryService: readBearerToken trims leading spaces
  assert.equal(readBearerToken({ headers: { authorization: '  Bearer tele-tok  ' } }), 'tele-tok');

  // netGuardService: extractParentIdToken supports array Authorization and tabs, excludes /api/local/netguard
  assert.equal(
    extractParentIdToken({ path: '/api/netguard', headers: { Authorization: ['Bearer\tng-tok  '] } }, {}),
    'ng-tok'
  );
  assert.equal(
    extractParentIdToken({ path: '/api/local/netguard', headers: { authorization: 'Bearer ng-tok' } }, {}),
    ''
  );

  // rexAgyRelay: rejects internal whitespace and forwards trimmed Authorization header
  let forwardedAuth = null;
  const relay = createRexRelay({
    env: {},
    fetchImpl: async (_url, init) => {
      forwardedAuth = init.headers.Authorization;
      return { status: 200, headers: { get: () => 'application/json' }, text: async () => '{"ok":true}' };
    }
  });
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(o) { this.body = o; return this; },
    send(b) { this.body = b; return this; }
  });

  const badRes = makeRes();
  await relay({ method: 'POST', path: '/chat', headers: { authorization: 'Bearer tok1 tok2', 'content-type': 'application/json' }, body: {} }, badRes, () => {});
  assert.equal(badRes.statusCode, 401);

  const okRes = makeRes();
  await relay({ method: 'POST', path: '/chat', headers: { Authorization: '  Bearer   rex-tok  ', 'content-type': 'application/json' }, body: {} }, okRes, () => {});
  assert.equal(okRes.statusCode, 200);
  assert.equal(forwardedAuth, 'Bearer   rex-tok');
});

await test('checkHouseholdMemberAccess supports detailedReasons, db.getAll batching, and fallback', async () => {
  const makeDb = ({ useGetAll = true, householdExists = true, revokedUids = [], memberExists = true, sessionSnap = { exists: false } } = {}) => {
    const getAllCalls = [];
    const getCalls = [];
    const makeDocRef = (path) => ({
      path,
      async get() {
        getCalls.push(path);
        if (path.includes('/members/')) return { exists: memberExists };
        if (path.includes('/parent_sessions/')) return sessionSnap;
        return { exists: householdExists, data: () => ({ revokedUids }) };
      },
      collection(sub) {
        return { doc: (id) => makeDocRef(`${path}/${sub}/${id}`) };
      }
    });
    const db = {
      collection: (name) => ({ doc: (id) => makeDocRef(`${name}/${id}`) })
    };
    if (useGetAll) {
      db.getAll = async (...args) => {
        const opts = args[args.length - 1];
        const refs = args.slice(0, -1);
        getAllCalls.push({ paths: refs.map((r) => r.path), fieldMask: opts?.fieldMask });
        return refs.map((r) => {
          if (r.path.includes('/members/')) return { exists: memberExists };
          if (r.path.includes('/parent_sessions/')) return sessionSnap;
          return { exists: householdExists, data: () => ({ revokedUids }) };
        });
      };
    }
    return { db, getAllCalls, getCalls };
  };

  // Unknown household
  const missing = makeDb({ householdExists: false });
  assert.deepEqual(
    await checkHouseholdMemberAccess(missing.db, 'FAM01', 'u1', { detailedReasons: true, notMemberError: 'Not authorized for this household' }),
    { ok: false, reason: 'unknown_household', error: 'Not authorized for this household' }
  );
  assert.deepEqual(missing.getAllCalls[0].fieldMask, ['revokedUids']);

  // Revoked UID
  const revoked = makeDb({ revokedUids: ['u1'] });
  assert.deepEqual(
    await checkHouseholdMemberAccess(revoked.db, 'FAM01', 'u1', { detailedReasons: true }),
    { ok: false, reason: 'revoked_uid', error: 'Not a member of this household' }
  );

  // Default detailedReasons: false collapses missing/revoked to not_household_member
  assert.deepEqual(
    await checkHouseholdMemberAccess(revoked.db, 'FAM01', 'u1'),
    { ok: false, reason: 'not_household_member', error: 'Not a member of this household' }
  );

  // Parent session valid with db.getAll fieldMask ['revokedUids', 'expiresAt']
  const active = makeDb({ sessionSnap: { exists: true, data: () => ({ expiresAt: 20_000 }) } });
  assert.deepEqual(
    await checkHouseholdMemberAccess(active.db, 'FAM01', 'u1', { requireParentSession: true, now: () => 10_000 }),
    { ok: true, via: 'parent_session' }
  );
  assert.deepEqual(active.getAllCalls[0].fieldMask, ['revokedUids', 'expiresAt']);

  // Fallback without db.getAll
  const fallback = makeDb({ useGetAll: false, sessionSnap: { exists: true, data: () => ({ expiresAt: 5_000 }) } });
  assert.deepEqual(
    await checkHouseholdMemberAccess(fallback.db, 'FAM01', 'u1', { requireParentSession: true, now: () => 10_000 }),
    { ok: false, reason: 'parent_session_expired', error: 'Parent session expired. Please re-enter your PIN.' }
  );
  assert.equal(fallback.getCalls.length, 3);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All auth token utility checks passed');
