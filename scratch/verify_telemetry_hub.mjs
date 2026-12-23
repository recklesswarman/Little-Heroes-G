/**
 * scratch/verify_telemetry_hub.mjs
 *
 * Comprehensive verification for the Firestore telemetry hub with dynamic health
 * and proactive daily quota budgets:
 *  1. Multi-instance & restart persistence of anomaly counters, WebSocket deltas,
 *     and atomic Firestore cooldown leases in the `ops_telemetry` collection.
 *  2. Dynamic GET /api/health/streams returning HTTP 503 + ok: false when
 *     websocket.available is false or active storms exceed thresholds, plus
 *     sliding-window recovery and operator bearer token gating.
 *  3. POST /api/telemetry/streams returning HTTP 401 for unauthenticated requests
 *     and HTTP 400 for non-allowlisted stream names without mutating state.
 *  4. Client flushTelemetry peek + re-queue on fetch failure and HTML static-host
 *     response, severity-prioritized queue trimming, and capped backoff.
 *  5. Client firestoreSyncService read/write delta tracking + server daily UTC
 *     aggregation emitting one deduplicated firestore_quota_warning ntfy alert
 *     at 70% and 85% of daily read/write limits without PII.
 *  6. Clean fallback to local in-memory state when getAdminDb returns null.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'node:fs';
import http from 'node:http';
import {
  adminReaderEnabled,
  getTelemetryAdminDb,
  telemetryAdminEnabled
} from '../server/adminFirestore.js';
import {
  createStreamTelemetryService,
  ALLOWED_TELEMETRY_STREAMS,
  MAX_SINGLE_QUOTA_DELTA,
  SUMMARY_DOC_ID,
  TELEMETRY_COLLECTION
} from '../server/streamTelemetryService.js';
import { createApiCors } from '../server/corsPolicy.js';
import { buildNtfyRequest, NTFY_EVENT_KINDS } from '../src/services/ntfyEvents.js';
import { buildNtfyRequest as serverBuildNtfyRequest } from '../server/ntfyService.js';
import { createStreamLifecycleMonitor, streamLifecycleMonitor } from '../src/services/streamLifecycleMonitor.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function mockRes() {
  const r = { statusCode: 200, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

/**
 * In-memory Firestore fake supporting collection().doc().get/set({merge:true}),
 * FieldValue.increment, FieldValue.arrayUnion, and serialized runTransaction.
 */
function createFakeFirestore() {
  const store = new Map();
  let txChain = Promise.resolve();

  const FakeFieldValue = {
    increment: (n) => ({ __op: 'increment', value: n }),
    arrayUnion: (...items) => ({ __op: 'arrayUnion', items })
  };

  function isTimestampLike(v) {
    return v instanceof Date || (v && typeof v === 'object' && typeof v.toMillis === 'function');
  }

  function cloneValue(val) {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (val instanceof Date) return new Date(val.getTime());
    if (typeof val.toMillis === 'function') return val;
    if (Array.isArray(val)) return val.map(cloneValue);
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = cloneValue(v);
    }
    return out;
  }

  function applyMerge(target, patch) {
    const out = target && typeof target === 'object' ? cloneValue(target) : {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (v && typeof v === 'object' && v.__op === 'increment') {
        out[k] = Number(out[k] || 0) + Number(v.value || 0);
      } else if (v && typeof v === 'object' && v.__op === 'arrayUnion') {
        const existing = Array.isArray(out[k]) ? out[k] : [];
        for (const item of v.items) {
          const serialized = JSON.stringify(item);
          if (!existing.some((e) => JSON.stringify(e) === serialized)) {
            existing.push(cloneValue(item));
          }
        }
        out[k] = existing;
      } else if (isTimestampLike(v)) {
        out[k] = cloneValue(v);
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        out[k] = applyMerge(out[k], v);
      } else {
        out[k] = cloneValue(v);
      }
    }
    return out;
  }

  function makeDocRef(col, id) {
    const key = `${col}/${id}`;
    return {
      key,
      collection(subCol) {
        return {
          doc(subId) {
            return makeDocRef(`${key}/${subCol}`, subId);
          }
        };
      },
      async get() {
        const val = store.get(key);
        return {
          exists: val !== undefined,
          data: () => (val !== undefined ? cloneValue(val) : undefined)
        };
      },
      async set(data, opts = {}) {
        if (opts.merge) {
          store.set(key, applyMerge(store.get(key), data));
        } else {
          store.set(key, cloneValue(data));
        }
      }
    };
  }

  const db = {
    collection(col) {
      return {
        doc(id) {
          return makeDocRef(col, id);
        }
      };
    },
    async runTransaction(fn) {
      const result = txChain.then(async () => {
        const writes = [];
        const tx = {
          async get(ref) {
            return ref.get();
          },
          set(ref, data, opts = {}) {
            writes.push(() => ref.set(data, opts));
          }
        };
        const out = await fn(tx);
        for (const w of writes) await w();
        return out;
      });
      txChain = result.catch(() => {});
      return result;
    },
    _dump: () => store
  };

  return { db, FieldValue: FakeFieldValue };
}

async function seedHouseholdMember(db, householdCode, uid, { revoked = false } = {}) {
  await db.collection('households').doc(householdCode).set(
    revoked ? { revokedUids: [uid] } : { revokedUids: [] },
    { merge: true }
  );
  await db.collection('households').doc(householdCode).collection('members').doc(uid).set({
    uid,
    role: 'member'
  });
}

const TEST_HOUSEHOLD = 'HERO-TEST1234';

console.log('🧪 Running Firestore Telemetry Hub, Dynamic Health & Budget Tests...\n');

// -----------------------------------------------------------------------------
// 1. Multi-instance & restart persistence + atomic cooldown leases
// -----------------------------------------------------------------------------
await test('two concurrent instances and a restarted instance share ops_telemetry counts, WS deltas, and atomic cooldown leases', async () => {
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'u1');
  let virtualNow = Date.UTC(2026, 11, 12, 18, 0, 0);
  const ntfyCalls = [];
  const wsA = { available: true, activeConnections: 1, totalConnections: 4, totalClosed: 3, totalMessagesIn: 10, totalMessagesOut: 12 };
  const wsB = { available: true, activeConnections: 2, totalConnections: 6, totalClosed: 4, totalMessagesIn: 20, totalMessagesOut: 25 };

  const makeInstance = (wsGetter) => createStreamTelemetryService({
    getWsStats: wsGetter,
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async (tok) => (tok === 'valid-token' ? { uid: 'u1' } : null),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-token' },
    now: () => virtualNow,
    logger: { warn() {} },
    alertCooldownMs: 5 * 60 * 1000,
    autoStartFlushTimer: false
  });

  const instanceA = makeInstance(() => wsA);
  const instanceB = makeInstance(() => wsB);

  // Both instances concurrently receive the same high-severity storm on 'household'
  const resA = mockRes();
  const resB = mockRes();
  await Promise.all([
    instanceA.handleIngest({
      headers: { authorization: 'Bearer valid-token', 'x-household-code': TEST_HOUSEHOLD },
      body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 12, windowMs: 10000 }] }
    }, resA),
    instanceB.handleIngest({
      headers: { authorization: 'Bearer valid-token', 'x-household-code': TEST_HOUSEHOLD },
      body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
    }, resB)
  ]);

  assert.equal(resA.statusCode, 202);
  assert.equal(resB.statusCode, 202);
  await Promise.all([instanceA.drain(), instanceB.drain()]);
  assert.equal(ntfyCalls.length, 1, 'atomic Firestore cooldown lease must allow at most 1 ntfy alert across instances');

  await instanceA.flush();
  await instanceB.flush();

  // Simulate Cloud Run scale-to-zero restart: brand new instance C with empty local memory
  const instanceC = makeInstance(() => ({ available: true, activeConnections: 0, totalConnections: 0, totalClosed: 0, totalMessagesIn: 0, totalMessagesOut: 0 }));
  const healthRes = mockRes();
  await instanceC.handleHealth({ headers: { authorization: 'Bearer op-token' } }, healthRes);

  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.persistence, 'firestore');
  assert.equal(healthRes.body.anomalies.total, 2, 'aggregated anomaly count survives restart');
  assert.equal(healthRes.body.anomalies.byType.sync_churn_detected, 2);
  assert.equal(healthRes.body.anomalies.byStream.household, 2);
  assert.equal(healthRes.body.websocket.totalConnections, 10, 'WebSocket connection deltas aggregated across instances');
  assert.equal(healthRes.body.websocket.totalMessagesIn, 30);
  assert.equal(healthRes.body.alerts.sent, 1);
  assert.equal(healthRes.body.alerts.suppressed, 1);

  // Another event on restarted instance C within cooldown is still suppressed
  await instanceC.handleIngest({
    headers: { authorization: 'Bearer valid-token', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 15, windowMs: 10000 }] }
  }, mockRes());
  await instanceC.drain();
  assert.equal(ntfyCalls.length, 1, 'restarted instance respects persisted cooldown lease');

  assert.ok(db._dump().has(`${TELEMETRY_COLLECTION}/stream_summary`), 'writes to ops_telemetry/stream_summary');
  instanceA.stop();
  instanceB.stop();
  instanceC.stop();
});

// -----------------------------------------------------------------------------
// 2. Dynamic health status (503 on WS down or active storm) & operator gating
// -----------------------------------------------------------------------------
await test('GET /api/health/streams returns 503 on WS unavailable or active storm, recovers after window, and gates diagnostics', async () => {
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'u1');
  let virtualNow = Date.UTC(2026, 11, 12, 19, 0, 0);
  let wsAvailable = true;

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: wsAvailable, activeConnections: 0 }),
    sendNtfyImpl: async () => ({ sent: true, status: 200 }),
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async () => ({ uid: 'u1' }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'operator-secret-123' },
    now: () => virtualNow,
    logger: { warn() {} },
    degradedChurnThreshold: 2,
    degradedStuckThreshold: 2,
    healthWindowMs: 5 * 60 * 1000,
    autoStartFlushTimer: false
  });

  // Unauthenticated uptime probe gets minimal payload (no anomalies/websocket/quota details)
  const probeOk = mockRes();
  await svc.handleHealth({ headers: {} }, probeOk);
  assert.equal(probeOk.statusCode, 200);
  assert.equal(probeOk.body.ok, true);
  assert.equal(probeOk.body.status, 'ok');
  assert.equal('anomalies' in probeOk.body, false, 'minimal probe must not leak anomalies');
  assert.equal('websocket' in probeOk.body, false, 'minimal probe must not leak websocket stats');
  assert.equal('quota' in probeOk.body, false, 'minimal probe must not leak quota stats');

  // WebSocket unavailable -> 503 + ok: false for both probe and operator
  wsAvailable = false;
  const probeWsDown = mockRes();
  await svc.handleHealth({ headers: {} }, probeWsDown);
  assert.equal(probeWsDown.statusCode, 503);
  assert.equal(probeWsDown.body.ok, false);
  assert.equal(probeWsDown.body.status, 'degraded');

  const opWsDown = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer operator-secret-123' } }, opWsDown);
  assert.equal(opWsDown.statusCode, 503);
  assert.equal(opWsDown.body.ok, false);
  assert.ok(opWsDown.body.degradedReasons.includes('websocket_unavailable'));

  // Restore WebSocket -> 200 again
  wsAvailable = true;
  const opWsUp = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer operator-secret-123' } }, opWsUp);
  assert.equal(opWsUp.statusCode, 200);
  assert.equal(opWsUp.body.ok, true);

  // Trigger active storm exceeding degradedChurnThreshold (2)
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: {
      events: [
        { type: 'sync_churn_detected', severity: 'high', stream: 'wallets', count: 12, windowMs: 10000 },
        { type: 'sync_churn_detected', severity: 'high', stream: 'wallets', count: 15, windowMs: 10000 }
      ]
    }
  }, mockRes());

  const opStorm = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer operator-secret-123' } }, opStorm);
  assert.equal(opStorm.statusCode, 503);
  assert.equal(opStorm.body.ok, false);
  assert.ok(opStorm.body.degradedReasons.includes('active_sync_churn'));
  assert.equal(opStorm.body.anomalies.activeWindow.sync_churn_detected, 2);

  // Advance clock past sliding window (6 minutes) -> recovers to 200
  virtualNow += 6 * 60 * 1000;
  const opRecovered = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer operator-secret-123' } }, opRecovered);
  assert.equal(opRecovered.statusCode, 200);
  assert.equal(opRecovered.body.ok, true);
  assert.equal(opRecovered.body.anomalies.activeWindow.sync_churn_detected, 0);

  svc.stop();
});

// -----------------------------------------------------------------------------
// 3. POST /api/telemetry/streams auth (401) and stream allowlist (400)
// -----------------------------------------------------------------------------
await test('POST /api/telemetry/streams enforces Firebase ID token auth (401), household membership (403), and stream allowlist (400)', async () => {
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'uid-123');
  let ntfySent = 0;
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => { ntfySent += 1; },
    getNtfyConfigImpl: () => ({ enabled: true }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async (tok) => (tok === 'good-firebase-id-token' ? { uid: 'uid-123' } : null),
    fieldValueImpl: FieldValue,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Missing Authorization header -> 401
  const noAuthRes = mockRes();
  await svc.handleIngest({
    headers: { 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'stream_stuck', stream: 'household' }] }
  }, noAuthRes);
  assert.equal(noAuthRes.statusCode, 401);
  assert.equal(ntfySent, 0);

  // Invalid token -> 401
  const badAuthRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer forged-token', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'stream_stuck', stream: 'household' }] }
  }, badAuthRes);
  assert.equal(badAuthRes.statusCode, 401);
  assert.equal(ntfySent, 0);

  // Valid token + non-allowlisted stream -> 400, zero mutations
  const badStreamRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer good-firebase-id-token', 'x-household-code': TEST_HOUSEHOLD },
    body: {
      events: [
        { type: 'stream_stuck', stream: 'household' },
        { type: 'stream_stuck', stream: 'injected_evil_stream' }
      ]
    }
  }, badStreamRes);
  assert.equal(badStreamRes.statusCode, 400);
  assert.equal(ntfySent, 0);
  assert.equal((await svc.getHealthSnapshot()).anomalies.total, 0);

  // Verify allowlist includes WATCHED_CHURN_STREAMS + gemini_live_ws + firestore_quota
  for (const s of ['wallets', 'heroes', 'household', 'approval_requests', 'inventory', 'members', 'tasks', 'habits', 'task_logs', 'bedtime_stories', 'gemini_live_ws', 'firestore_quota']) {
    assert.ok(ALLOWED_TELEMETRY_STREAMS.has(s), `${s} must be in ALLOWED_TELEMETRY_STREAMS`);
  }

  svc.stop();
});

// -----------------------------------------------------------------------------
// 4. Client flushTelemetry peek + re-queue, priority trimming, capped backoff
// -----------------------------------------------------------------------------
await test('client flushTelemetry preserves batches on fetch error & HTML response, trims low-severity first, and delivers on recovery', async () => {
  let virtualNow = 1_700_000_000_000;
  let mode = 'network_error';
  const delivered = [];
  const seenAuthHeaders = [];
  const seenHouseholdHeaders = [];

  const monitor = createStreamLifecycleMonitor({
    now: () => virtualNow,
    autoBindBrowserEvents: false,
    getAuthToken: async () => 'client-id-token-xyz',
    getHouseholdCode: () => TEST_HOUSEHOLD,
    config: {
      maxBatchSize: 2,
      flushDebounceMs: 60_000,
      flushBackoffBaseMs: 1000,
      backendCooldownMs: 4000
    },
    fetchImpl: async (_url, init) => {
      seenAuthHeaders.push(init?.headers?.Authorization || '');
      seenHouseholdHeaders.push(init?.headers?.['X-Household-Code'] || '');
      if (mode === 'network_error') {
        throw new Error('offline');
      }
      if (mode === 'html_static') {
        return { ok: true, status: 200, headers: { get: () => 'text/html' } };
      }
      const parsed = JSON.parse(init.body);
      delivered.push(...parsed.events);
      return { ok: true, status: 202, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
    }
  });

  monitor.recordEvent({ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 12 });
  monitor.recordEvent({ type: 'ws_error', severity: 'warn', stream: 'gemini_live_ws' });

  // Attempt 1: network error -> batch stays queued, backoff = 1000ms
  const r1 = await monitor.flushTelemetry();
  assert.equal(r1.degraded, true);
  assert.equal(r1.backoffMs, 1000);
  assert.equal(monitor.getPendingQueue().length, 2, 'events must remain in pendingQueue after network error');
  assert.equal(seenAuthHeaders[0], 'Bearer client-id-token-xyz', 'Authorization header must be sent');
  assert.equal(seenHouseholdHeaders[0], TEST_HOUSEHOLD, 'X-Household-Code header must be sent');

  // Attempt 2 before backoff expires -> skipped cleanly
  const rSkip = await monitor.flushTelemetry();
  assert.equal(rSkip.degraded, true);
  assert.equal(seenAuthHeaders.length, 1, 'must not spam fetch during backoff');

  // Attempt 2 after backoff: HTML static-host response -> batch stays queued, backoff doubles to 2000ms
  virtualNow += 1001;
  mode = 'html_static';
  const r2 = await monitor.flushTelemetry();
  assert.equal(r2.degraded, true);
  assert.equal(r2.backoffMs, 2000);
  assert.equal(monitor.getPendingQueue().length, 2, 'events must remain queued after HTML response');

  // Overflow queue (maxQueued = maxBatchSize * 3 = 6) with warn events -> high-severity event survives trimming
  for (let i = 0; i < 8; i += 1) {
    monitor.recordEvent({ type: 'ws_error', severity: 'warn', stream: 'gemini_live_ws', count: i });
  }
  assert.equal(monitor.getPendingQueue().length, 6, 'queue must stay capped at maxBatchSize * 3');
  assert.ok(
    monitor.getPendingQueue().some((e) => e.type === 'sync_churn_detected' && e.severity === 'high'),
    'high-severity event must be preserved when trimming low-severity events'
  );

  // Recover network after backoff -> queued events deliver cleanly
  virtualNow += 2001;
  mode = 'ok';
  while (monitor.getPendingQueue().length > 0) {
    const res = await monitor.flushTelemetry();
    assert.equal(res.degraded, false);
  }
  assert.ok(delivered.some((e) => e.type === 'sync_churn_detected'), 'preserved storm event delivered on recovery');
  monitor.destroy();
});

// -----------------------------------------------------------------------------
// 5. Proactive daily Firestore quota tracking & deduplicated 70% / 85% alerts
// -----------------------------------------------------------------------------
await test('read/write quota deltas aggregate per UTC day and emit one deduplicated firestore_quota_warning at 70% and 85%', async () => {
  assert.ok(NTFY_EVENT_KINDS.includes('firestore_quota_warning'), 'firestore_quota_warning must be in NTFY_EVENT_KINDS');
  const sampleNtfy = buildNtfyRequest('firestore_quota_warning', { title: '70% of daily writes (14000/20000, 2026-12-12)', kidName: 'HERO-SECRET' }, { url: 'http://pi:8090', topic: 'little-heroes', opsTopic: 'little-heroes-ops' });
  const serverSampleNtfy = serverBuildNtfyRequest('firestore_quota_warning', { title: '70% of daily writes (14000/20000, 2026-12-12)', kidName: 'HERO-SECRET' }, { url: 'http://pi:8090', topic: 'little-heroes', opsTopic: 'little-heroes-ops' });
  assert.deepEqual(serverSampleNtfy, sampleNtfy);
  assert.equal(sampleNtfy.url, 'http://pi:8090/little-heroes-ops', 'quota warning must route to ops topic');
  assert.ok(!sampleNtfy.init.body.includes('HERO-SECRET'), 'quota warning must never include household codes or names');

  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'u1');
  let virtualNow = Date.UTC(2026, 11, 12, 14, 0, 0);
  const ntfyCalls = [];

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async () => ({ uid: 'u1' }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-token' },
    dailyReadLimit: 1000,
    dailyWriteLimit: 1000,
    now: () => virtualNow,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Submit 600 writes (60%) -> no alert yet
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 100, writes: 600 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 0, 'below 70% must not alert');

  // Submit 120 more writes (72% total) -> triggers one 70% warning
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 50, writes: 120 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 1, 'crossing 70% triggers one firestore_quota_warning');
  assert.equal(ntfyCalls[0].kind, 'firestore_quota_warning');
  assert.equal(ntfyCalls[0].data.threshold, 70);
  assert.equal(ntfyCalls[0].data.metric, 'writes');

  // Submit 30 more writes (75% total) -> still deduplicated, no second 70% alert
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 0, writes: 30 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 1, '70% warning must be deduplicated for the UTC day');

  // Submit 150 more writes (90% total) -> triggers one 85% warning
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 0, writes: 150 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 2, 'crossing 85% triggers one firestore_quota_warning');
  assert.equal(ntfyCalls[1].data.threshold, 85);

  const health = await svc.getHealthSnapshot();
  assert.equal(health.quota.writes, 900);
  assert.equal(health.quota.reads, 150);
  assert.equal(health.quota.writePct, 90);
  assert.equal(health.quota.status, 'critical');
  assert.equal(health.anomalies.total, 0, 'quota deltas must not inflate anomaly counters');

  // Client firestoreSyncService records reads/writes and coalesces them into pendingQueue
  streamLifecycleMonitor.reset();
  const before = firestoreSync.getFirestoreOpCounts();
  firestoreSync.recordFirestoreOps({ reads: 3, writes: 2 });
  firestoreSync.recordFirestoreOps({ reads: 4, writes: 1 });
  const after = firestoreSync.getFirestoreOpCounts();
  assert.equal(after.reads - before.reads, 7);
  assert.equal(after.writes - before.writes, 3);
  const queuedQuota = streamLifecycleMonitor.getPendingQueue().filter((e) => e.type === 'firestore_quota_delta');
  assert.equal(queuedQuota.length, 1, 'client coalesces quota deltas into one queued event');
  assert.equal(queuedQuota[0].reads, 7);
  assert.equal(queuedQuota[0].writes, 3);
  streamLifecycleMonitor.reset();
  svc.stop();
});

// -----------------------------------------------------------------------------
// 6. Clean in-memory persistence fallback (App Hosting NETGUARD_ADMIN_AUTH=1) & fail-closed 503
// -----------------------------------------------------------------------------
await test('fails closed with 503 when Admin Firestore is unavailable, and falls back to in-memory persistence when membership DB is configured separately', async () => {
  const ntfyCalls = [];
  const unavailableSvc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => null,
    verifyIdTokenImpl: async () => ({ uid: 'u1', firebase: { sign_in_provider: 'anonymous' } }),
    dailyReadLimit: 100,
    dailyWriteLimit: 100,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  const failClosedRes = mockRes();
  await unavailableSvc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 75, writes: 0 }] }
  }, failClosedRes);
  assert.equal(failClosedRes.statusCode, 503, 'handleIngest must fail closed with 503 when Admin Firestore is unavailable');
  assert.equal(ntfyCalls.length, 0, 'fail-closed 503 must not trigger alerts');
  unavailableSvc.stop();

  // When persistence DB is null (e.g. App Hosting REST reader) but membership DB is available (NETGUARD_ADMIN_AUTH=1)
  const { db: memberDb } = createFakeFirestore();
  await seedHouseholdMember(memberDb, TEST_HOUSEHOLD, 'u1');
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => null,
    getMemberCheckAdminDbImpl: async () => memberDb,
    verifyIdTokenImpl: async () => ({ uid: 'u1' }),
    dailyReadLimit: 100,
    dailyWriteLimit: 100,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  const okRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 75, writes: 0 }] }
  }, okRes);
  assert.equal(okRes.statusCode, 202);

  const flushRes = await svc.flush();
  await svc.drain();
  assert.equal(flushRes.persistence, 'memory');
  assert.equal(ntfyCalls.length, 1, 'in-memory fallback still triggers 70% quota warning');
  assert.equal(ntfyCalls[0].kind, 'firestore_quota_warning');

  const health = await svc.getHealthSnapshot();
  assert.equal(health.persistence, 'memory');
  assert.equal(health.quota.reads, 75);
  assert.equal(health.quota.status, 'warning');
  svc.stop();
});

// -----------------------------------------------------------------------------
// 7. Household membership authorization: reject anonymous unassociated callers,
//    revoked members, and retired shared codes; allow joined anonymous tablets
// -----------------------------------------------------------------------------
await test('Express POST /api/telemetry/streams rejects unassociated anonymous callers (403) with zero writes/alerts while allowing joined anonymous tablets (202)', async () => {
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'anon-joined-tablet');
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'revoked-device', { revoked: true });
  await seedHouseholdMember(db, 'HERO-8842', 'retired-code-user');

  const ntfyCalls = [];
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async (tok) => {
      if (tok === 'anon-canary-token') return { uid: 'anon-canary-user', firebase: { sign_in_provider: 'anonymous' } };
      if (tok === 'joined-tablet-token') return { uid: 'anon-joined-tablet', firebase: { sign_in_provider: 'anonymous' } };
      if (tok === 'revoked-token') return { uid: 'revoked-device', firebase: { sign_in_provider: 'anonymous' } };
      if (tok === 'retired-token') return { uid: 'retired-code-user', firebase: { sign_in_provider: 'anonymous' } };
      return null;
    },
    fieldValueImpl: FieldValue,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  const app = express();
  app.use(express.json());
  // Rate-limited like server.js (streamTelemetryLimiter).
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false }
  });
  app.post('/api/telemetry/streams', limiter, svc.handleIngest);
  app.get('/api/health/streams', limiter, svc.handleHealth);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const stormBody = JSON.stringify({
      events: [
        { type: 'sync_churn_detected', stream: 'household' },
        { type: 'sync_churn_detected', stream: 'household' },
        { type: 'sync_churn_detected', stream: 'household' }
      ]
    });

    // 1. Unassociated anonymous token with no household code -> 403
    const rNoCode = await fetch(`${baseUrl}/api/telemetry/streams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer anon-canary-token' },
      body: stormBody
    });
    assert.equal(rNoCode.status, 403, 'unassociated anonymous token without household code must get 403');

    // 2. Unassociated anonymous token guessing a real household code -> 403
    const rOutsider = await fetch(`${baseUrl}/api/telemetry/streams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer anon-canary-token',
        'X-Household-Code': TEST_HOUSEHOLD
      },
      body: stormBody
    });
    assert.equal(rOutsider.status, 403, 'non-member anonymous token must get 403');

    // 3. Revoked household member -> 403
    const rRevoked = await fetch(`${baseUrl}/api/telemetry/streams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer revoked-token',
        'X-Household-Code': TEST_HOUSEHOLD
      },
      body: stormBody
    });
    assert.equal(rRevoked.status, 403, 'revoked member must get 403');

    // 4. Retired shared code HERO-8842 -> 403
    const rRetired = await fetch(`${baseUrl}/api/telemetry/streams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer retired-token',
        'X-Household-Code': 'HERO-8842'
      },
      body: stormBody
    });
    assert.equal(rRetired.status, 403, 'retired shared household code must get 403');

    // Zero Firestore ops_telemetry writes, zero ntfy alerts, GET /api/health/streams stays 200
    assert.equal(db._dump().has(`${TELEMETRY_COLLECTION}/stream_summary`), false, 'rejected callers must not write ops_telemetry');
    assert.equal(ntfyCalls.length, 0, 'rejected callers must not trigger ntfy alerts');
    const healthBefore = await fetch(`${baseUrl}/api/health/streams`);
    assert.equal(healthBefore.status, 200, 'GET /api/health/streams must remain HTTP 200 after rejected calls');

    // 5. Verified joined anonymous tablet -> 202
    const rJoined = await fetch(`${baseUrl}/api/telemetry/streams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer joined-tablet-token',
        'X-Household-Code': TEST_HOUSEHOLD
      },
      body: JSON.stringify({
        events: [{ type: 'ws_error', stream: 'gemini_live_ws', errorCode: 'timeout' }]
      })
    });
    assert.equal(rJoined.status, 202, 'verified joined anonymous tablet must receive HTTP 202');
    const joinedBody = await rJoined.json();
    assert.equal(joinedBody.ok, true);
    assert.equal(joinedBody.accepted, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    svc.stop();
  }
});

// -----------------------------------------------------------------------------
// 8. Per-UID rate limit (429), lowered MAX_SINGLE_QUOTA_DELTA, and per-UID quota/storm caps
// -----------------------------------------------------------------------------
await test('enforces per-UID request rate limit (429), lowered MAX_SINGLE_QUOTA_DELTA, and per-UID quota/storm caps', async () => {
  assert.ok(MAX_SINGLE_QUOTA_DELTA <= 2_000, `MAX_SINGLE_QUOTA_DELTA must be realistic (got ${MAX_SINGLE_QUOTA_DELTA})`);
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'u-noisy');
  let virtualNow = Date.UTC(2026, 11, 12, 20, 0, 0);

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => ({ sent: true, status: 200 }),
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async () => ({ uid: 'u-noisy' }),
    fieldValueImpl: FieldValue,
    now: () => virtualNow,
    logger: { warn() {} },
    maxRequestsPerUidPerWindow: 3,
    maxQuotaReadsPerUidPerWindow: 1_500,
    maxQuotaWritesPerUidPerWindow: 500,
    maxHighSeverityPerUidPerWindow: 2,
    autoStartFlushTimer: false
  });

  // 1. Single forged 100,000-read event is clamped to MAX_SINGLE_QUOTA_DELTA (1000) and per-UID write cap (500)
  const r1 = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 100_000, writes: 100_000 }] }
  }, r1);
  assert.equal(r1.statusCode, 202);
  let health = await svc.getHealthSnapshot();
  assert.equal(health.quota.reads, MAX_SINGLE_QUOTA_DELTA, 'single quota read delta clamped to MAX_SINGLE_QUOTA_DELTA');
  assert.equal(health.quota.writes, 500, 'single quota write delta clamped to per-UID window cap');

  // 2. Second request from same UID only gets remaining 500 reads (1500 - 1000) and 0 writes
  const r2 = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 1_000, writes: 500 }] }
  }, r2);
  assert.equal(r2.statusCode, 202);
  health = await svc.getHealthSnapshot();
  assert.equal(health.quota.reads, 1_500, 'per-UID rolling read cap enforced');
  assert.equal(health.quota.writes, 500, 'per-UID rolling write cap enforced');

  // 3. Third request with 4 high-severity storm events only accepts 2 (per-UID high-severity cap)
  const r3 = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: {
      events: [
        { type: 'sync_churn_detected', stream: 'household' },
        { type: 'sync_churn_detected', stream: 'household' },
        { type: 'sync_churn_detected', stream: 'household' },
        { type: 'sync_churn_detected', stream: 'household' }
      ]
    }
  }, r3);
  assert.equal(r3.statusCode, 202);
  assert.equal(r3.body.accepted, 2);
  assert.equal(r3.body.dropped, 2);

  // 4. Fourth request within same minute triggers HTTP 429
  const r4 = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'ws_error', stream: 'gemini_live_ws' }] }
  }, r4);
  assert.equal(r4.statusCode, 429, 'exceeding per-UID request rate limit must return 429');

  // 5. After rate window elapses, requests are accepted again
  virtualNow += 61_000;
  const r5 = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: [{ type: 'ws_error', stream: 'gemini_live_ws' }] }
  }, r5);
  assert.equal(r5.statusCode, 202);
  svc.stop();
});

// -----------------------------------------------------------------------------
// 9. Client skips flushing before joining a household & CORS allows X-Household-Code
// -----------------------------------------------------------------------------
await test('client streamLifecycleMonitor skips flushing without a joined household and CORS allows X-Household-Code on /telemetry/streams', async () => {
  let activeCode = '';
  let fetchCount = 0;
  let lastHeaders = null;

  const monitor = createStreamLifecycleMonitor({
    autoBindBrowserEvents: false,
    getAuthToken: async () => 'client-token',
    getHouseholdCode: () => activeCode,
    config: { flushDebounceMs: 60_000 },
    fetchImpl: async (_url, init) => {
      fetchCount += 1;
      lastHeaders = init?.headers || {};
      return { ok: true, status: 202, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
    }
  });

  monitor.recordEvent({ type: 'ws_error', stream: 'gemini_live_ws' });
  const skipRes = await monitor.flushTelemetry();
  assert.equal(skipRes.sent, 0);
  assert.equal(skipRes.degraded, false);
  assert.equal(skipRes.skipped, 'no_household');
  assert.equal(fetchCount, 0, 'must not call fetch before a household is joined');

  // Retired shared code counts as no household
  activeCode = 'HERO-8842';
  const retiredRes = await monitor.flushTelemetry();
  assert.equal(retiredRes.skipped, 'no_household');
  assert.equal(fetchCount, 0, 'must not call fetch for retired shared household code');

  // Joining a valid household enables flushing with X-Household-Code header
  activeCode = 'hero-join9999';
  const okRes = await monitor.flushTelemetry();
  assert.equal(okRes.sent, 1);
  assert.equal(okRes.degraded, false);
  assert.equal(fetchCount, 1);
  assert.equal(lastHeaders['X-Household-Code'], 'HERO-JOIN9999');
  assert.equal(lastHeaders.Authorization, 'Bearer client-token');
  monitor.destroy();

  // Verify CORS preflight on /telemetry/streams allows Authorization and X-Household-Code
  const cors = createApiCors();
  const corsRes = mockRes();
  corsRes.end = () => corsRes;
  cors(
    {
      method: 'OPTIONS',
      path: '/telemetry/streams',
      headers: { origin: 'https://recklesswarman.github.io' }
    },
    corsRes,
    () => {}
  );
  assert.equal(corsRes.statusCode, 204);
  assert.ok(corsRes.headers['access-control-allow-headers'].includes('Authorization'), 'CORS must allow Authorization on /telemetry/streams');
  assert.ok(corsRes.headers['access-control-allow-headers'].includes('X-Household-Code'), 'CORS must allow X-Household-Code on /telemetry/streams');
});

// -----------------------------------------------------------------------------
// 10. App Hosting telemetry Admin SDK gate (NETGUARD_ADMIN_AUTH=1) & apphosting.yaml secret
// -----------------------------------------------------------------------------
await test('NETGUARD_ADMIN_AUTH=1 enables telemetryAdminEnabled while keeping adminReaderEnabled false, apphosting.yaml documents the optional TELEMETRY_HEALTH_TOKEN binding, and firestore.indexes.json enables ops_telemetry TTL', async () => {
  const appHostingEnv = { NETGUARD_ADMIN_AUTH: '1', TELEMETRY_HEALTH_TOKEN: 'op-runtime-secret' };
  assert.equal(adminReaderEnabled(appHostingEnv), false, 'household reads must remain on REST when only NETGUARD_ADMIN_AUTH=1 is set');
  assert.equal(telemetryAdminEnabled(appHostingEnv), true, 'telemetryAdminEnabled must be true when NETGUARD_ADMIN_AUTH=1');
  assert.equal(telemetryAdminEnabled({ HOUSEHOLD_READER: 'rest', NETGUARD_ADMIN_AUTH: '1' }), true, 'telemetryAdminEnabled stays true even when HOUSEHOLD_READER=rest');
  assert.equal(adminReaderEnabled({ HOUSEHOLD_READER: 'rest', NETGUARD_ADMIN_AUTH: '1' }), false);
  assert.equal(telemetryAdminEnabled({ HOUSEHOLD_READER: 'admin' }), true, 'telemetryAdminEnabled is true when adminReaderEnabled is true');
  assert.equal(telemetryAdminEnabled({}), false, 'telemetryAdminEnabled is false with no Admin opt-in');
  assert.equal(await getTelemetryAdminDb({}), null, 'getTelemetryAdminDb returns null when disabled');

  const apphosting = fs.readFileSync('apphosting.yaml', 'utf8');
  assert.match(
    apphosting,
    /#\s+-\s+variable:\s+TELEMETRY_HEALTH_TOKEN\s+#\s+secret:\s+TELEMETRY_HEALTH_TOKEN\s+#\s+availability:\s+#\s+-\s+RUNTIME/,
    'apphosting.yaml must keep the TELEMETRY_HEALTH_TOKEN binding commented until the secret exists'
  );

  const indexesConfig = JSON.parse(fs.readFileSync('firestore.indexes.json', 'utf8'));
  const opsTelemetryTtl = (indexesConfig.fieldOverrides || []).find(
    (entry) => entry.collectionGroup === 'ops_telemetry' && entry.fieldPath === 'expireAt'
  );
  assert.ok(opsTelemetryTtl, 'firestore.indexes.json must include a fieldOverrides entry for ops_telemetry.expireAt');
  assert.equal(opsTelemetryTtl.ttl, true, 'ops_telemetry.expireAt fieldOverride must enable ttl: true');
  assert.deepEqual(opsTelemetryTtl.indexes, [], 'ops_telemetry.expireAt fieldOverride must declare indexes: []');

  const { db, FieldValue } = createFakeFirestore();
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    getAdminDbImpl: async (e) => (telemetryAdminEnabled(e) ? db : null),
    fieldValueImpl: FieldValue,
    env: appHostingEnv,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Unauthenticated caller still gets minimal response with Cache-Control: no-store
  const unauthRes = mockRes();
  await svc.handleHealth({ headers: {} }, unauthRes);
  assert.equal(unauthRes.statusCode, 200);
  assert.equal(unauthRes.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(unauthRes.body).sort(), ['ok', 'status', 'timestamp']);

  // Authenticated operator gets full Firestore-backed snapshot
  const opRes = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer op-runtime-secret' } }, opRes);
  assert.equal(opRes.statusCode, 200);
  assert.equal(opRes.headers['cache-control'], 'no-store');
  assert.equal(opRes.body.persistence, 'firestore');
  assert.ok(opRes.body.anomalies && opRes.body.quota && opRes.body.alerts);

  svc.stop();
});

// -----------------------------------------------------------------------------
// 11. Bounded transactional ops_telemetry/stream_summary flush & TTL expireAt
// -----------------------------------------------------------------------------
await test('transactional flush caps recentAnomalies at 50, prunes stale windowBuckets, and sets expireAt Timestamp on daily_quota_* and cooldown_* docs', async () => {
  const { db, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(db, TEST_HOUSEHOLD, 'u-bound');
  const healthWindowMs = 5 * 60 * 1000;
  const alertCooldownMs = 5 * 60 * 1000;
  const quotaTtlMs = 30 * 24 * 60 * 60 * 1000;
  let virtualNow = Date.UTC(2026, 11, 15, 10, 0, 0);

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1, totalConnections: 2 }),
    sendNtfyImpl: async () => ({ sent: true, status: 200 }),
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async () => ({ uid: 'u-bound' }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-token' },
    now: () => virtualNow,
    logger: { warn() {} },
    healthWindowMs,
    alertCooldownMs,
    quotaTtlMs,
    maxRequestsPerUidPerWindow: 200,
    maxHighSeverityPerUidPerWindow: 200,
    autoStartFlushTimer: false
  });

  // Ingest 65 distinct anomalies across 65 minutes (well past 2 * healthWindowMs = 10 minutes)
  for (let i = 0; i < 65; i += 1) {
    virtualNow += 60_000;
    await svc.ingestEvents([
      {
        type: 'sync_churn_detected',
        severity: 'high',
        stream: 'household',
        count: i + 1,
        windowMs: 10_000
      }
    ], { uid: 'u-bound' });
  }

  // Also ingest a quota delta so daily_quota_* is written
  await svc.ingestEvents([
    { type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 120, writes: 40 }
  ], { uid: 'u-bound' });
  await svc.drain();
  await svc.flush();

  const summaryDoc = db._dump().get(`${TELEMETRY_COLLECTION}/${SUMMARY_DOC_ID}`);
  assert.ok(summaryDoc, 'ops_telemetry/stream_summary must exist');
  assert.equal(summaryDoc.totalEvents, 65, 'totalEvents tracks all 65 events');
  assert.equal(summaryDoc.recentAnomalies.length, 50, 'recentAnomalies must be capped at maxRecentEvents (50)');
  assert.equal(summaryDoc.recentAnomalies[0].count, 16, 'oldest retained anomaly must be #16 (newest 50 kept)');
  assert.equal(summaryDoc.recentAnomalies[49].count, 65, 'newest retained anomaly must be #65');

  const cutoffMin = Math.floor((virtualNow - healthWindowMs * 2) / 60_000);
  const bucketKeys = Object.keys(summaryDoc.windowBuckets).map(Number);
  assert.ok(bucketKeys.length > 0 && bucketKeys.length <= 12, `windowBuckets should be pruned to recent minutes (got ${bucketKeys.length})`);
  for (const minute of bucketKeys) {
    assert.ok(minute >= cutoffMin, `stale bucket ${minute} < cutoff ${cutoffMin} must be pruned`);
  }

  // Verify expireAt Firestore Timestamp on daily_quota_* document
  const dateKey = new Date(virtualNow).toISOString().slice(0, 10);
  const quotaDoc = db._dump().get(`${TELEMETRY_COLLECTION}/daily_quota_${dateKey}`);
  assert.ok(quotaDoc, 'daily_quota_* doc must exist');
  assert.ok(quotaDoc.expireAt && typeof quotaDoc.expireAt.toMillis === 'function', 'daily_quota_* must have an expireAt Firestore Timestamp');
  assert.equal(quotaDoc.expireAt.toMillis(), virtualNow + quotaTtlMs);

  // Verify expireAt Firestore Timestamp on cooldown_* document
  const cooldownDoc = db._dump().get(`${TELEMETRY_COLLECTION}/cooldown_sync_churn_detected_household`);
  assert.ok(cooldownDoc, 'cooldown_* doc must exist');
  assert.ok(cooldownDoc.expireAt && typeof cooldownDoc.expireAt.toMillis === 'function', 'cooldown_* must have an expireAt Firestore Timestamp');
  assert.equal(cooldownDoc.expireAt.toMillis(), cooldownDoc.expiresAtMs);

  svc.stop();
});

// -----------------------------------------------------------------------------
// 12. Bounded retry buffering in mergePendingBack()
// -----------------------------------------------------------------------------
await test('mergePendingBack stops re-queueing after maxConsecutiveFlushFailures and drops immediately on non-retryable payload errors', async () => {
  let virtualNow = Date.UTC(2026, 11, 16, 12, 0, 0);
  let txError = new Error('DEADLINE_EXCEEDED: transient outage');
  let txCalls = 0;
  const warnings = [];

  const failingDb = {
    collection() {
      return {
        doc() {
          return {
            async get() { return { exists: false, data: () => undefined }; },
            async set() { throw txError; }
          };
        }
      };
    },
    async runTransaction() {
      txCalls += 1;
      throw txError;
    }
  };

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => failingDb,
    now: () => virtualNow,
    logger: { warn: (msg) => warnings.push(JSON.parse(msg)) },
    maxConsecutiveFlushFailures: 2,
    autoStartFlushTimer: false
  });

  await svc.ingestEvents([{ type: 'ws_error', stream: 'gemini_live_ws', errorCode: 'e1' }]);

  // 1st failure: re-queued (consecutiveFailures = 1 < 2)
  const r1 = await svc.flush();
  assert.equal(r1.error, true);
  assert.equal(r1.dropped, false, 'first transient failure should re-queue pending deltas');

  // 2nd consecutive failure: reaches retry cap (2) -> drops deltas and logs structured warning
  const r2 = await svc.flush();
  assert.equal(r2.error, true);
  assert.equal(r2.dropped, true, 'hitting maxConsecutiveFlushFailures must drop pending deltas');
  assert.ok(
    warnings.some((w) => w.event === 'telemetry_flush_deltas_dropped' && w.reason === 'retry_cap_exceeded'),
    'must log structured warning when retry cap drops deltas'
  );

  // 3rd flush has no pending deltas left, so it does not loop on Firestore
  const txCallsBefore = txCalls;
  const r3 = await svc.flush();
  assert.equal(r3.flushed, false);
  assert.equal(txCalls, txCallsBefore, 'no further Firestore flush retries after deltas are dropped');

  // Non-retryable payload error drops on the very first failure
  warnings.length = 0;
  txError = Object.assign(new Error('Document exceeds the maximum size of 1 MiB'), { code: 3 });
  await svc.ingestEvents([{ type: 'ws_error', stream: 'gemini_live_ws', errorCode: 'e2' }]);
  const r4 = await svc.flush();
  assert.equal(r4.error, true);
  assert.equal(r4.dropped, true, 'non-retryable payload error must drop deltas immediately');
  assert.ok(
    warnings.some((w) => w.event === 'telemetry_flush_deltas_dropped' && w.reason === 'non_retryable_error'),
    'must log structured warning when non-retryable error drops deltas'
  );

  svc.stop();
});

// -----------------------------------------------------------------------------
// 13. Accurate ntfy alert result accounting (storm alerts & quota warnings)
// -----------------------------------------------------------------------------
await test('maybeForwardStormAlert and evaluateQuotaWarnings only increment alerts.sent on { sent: true } and track deduplicated/failed results', async () => {
  const { db, FieldValue } = createFakeFirestore();
  let virtualNow = Date.UTC(2026, 11, 17, 9, 0, 0);
  const warnings = [];
  let nextNtfyOutcome = async () => ({ sent: false, reason: 'disabled' });

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async (kind, data, opts) => nextNtfyOutcome(kind, data, opts),
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => db,
    fieldValueImpl: FieldValue,
    dailyReadLimit: 100,
    dailyWriteLimit: 100,
    now: () => virtualNow,
    logger: { warn: (msg) => warnings.push(JSON.parse(msg)) },
    alertCooldownMs: 60_000,
    autoStartFlushTimer: false
  });

  // 1. Storm alert returns { sent: false, reason: 'disabled' } -> alerts.sent unchanged
  nextNtfyOutcome = async () => ({ sent: false, reason: 'disabled' });
  await svc.ingestEvents([{ type: 'sync_churn_detected', severity: 'high', stream: 'wallets', count: 10 }]);
  await svc.drain();
  let snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 0, 'disabled ntfy result must not increment alerts.sent');
  assert.equal(snap.alerts.suppressed, 0);

  // 2. Storm alert returns { sent: false, status: 500 } -> alerts.sent unchanged
  nextNtfyOutcome = async () => ({ sent: false, status: 500 });
  await svc.ingestEvents([{ type: 'sync_churn_detected', severity: 'high', stream: 'heroes', count: 10 }]);
  await svc.drain();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 0, 'HTTP 500 ntfy result must not increment alerts.sent');
  assert.equal(snap.alerts.suppressed, 0);

  // 3. Storm alert throws -> alerts.sent unchanged
  nextNtfyOutcome = async () => { throw new Error('network down'); };
  await svc.ingestEvents([{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 10 }]);
  await svc.drain();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 0, 'thrown ntfy error must not increment alerts.sent');
  assert.equal(snap.alerts.suppressed, 0);

  // 4. Storm alert returns { sent: false, deduplicated: true, reason: 'cooldown' } -> alerts.suppressed increments, alerts.sent unchanged
  nextNtfyOutcome = async () => ({ sent: false, deduplicated: true, reason: 'cooldown' });
  await svc.ingestEvents([{ type: 'sync_churn_detected', severity: 'high', stream: 'inventory', count: 10 }]);
  await svc.drain();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 0, 'deduplicated ntfy result must not increment alerts.sent');
  assert.equal(snap.alerts.suppressed, 1, 'deduplicated ntfy result must increment alerts.suppressed');

  // 5. Storm alert returns { sent: true, status: 200 } -> alerts.sent increments
  nextNtfyOutcome = async () => ({ sent: true, status: 200 });
  await svc.ingestEvents([{ type: 'sync_churn_detected', severity: 'high', stream: 'tasks', count: 10 }]);
  await svc.drain();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 1, 'confirmed ntfy delivery increments alerts.sent');
  assert.equal(snap.alerts.suppressed, 1);

  // 6. Quota warning returns { sent: false, status: 500 } -> alerts.sent unchanged; { deduplicated: true } -> alerts.suppressed increments
  nextNtfyOutcome = async () => ({ sent: false, status: 500 });
  await svc.ingestEvents([{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 75, writes: 0 }]);
  await svc.drain();
  await svc.flush();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 1, 'failed quota warning must not increment alerts.sent');
  assert.ok(warnings.some((w) => w.event === 'ntfy_quota_warning_not_sent'), 'failed quota warning must log a warning');

  nextNtfyOutcome = async () => ({ sent: false, deduplicated: true, reason: 'cooldown' });
  await svc.ingestEvents([{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 0, writes: 75 }]);
  await svc.drain();
  await svc.flush();
  snap = await svc.getHealthSnapshot();
  assert.equal(snap.alerts.sent, 1, 'deduplicated quota warning must not increment alerts.sent');
  // +1 from existing reads:70 cooldown lease, +1 from writes:70 ntfy { deduplicated: true } result
  assert.equal(snap.alerts.suppressed, 3, 'deduplicated quota warning must increment alerts.suppressed');

  svc.stop();
});

// -----------------------------------------------------------------------------
// Multi-day retention: transactional flush prunes windowBuckets & caps recentAnomalies
// -----------------------------------------------------------------------------
await test('30 days of moderate traffic keeps ops_telemetry/stream_summary bounded with no expired windowBuckets and <= maxRecentEvents anomalies', async () => {
  const { db, FieldValue } = createFakeFirestore();
  let virtualNow = Date.UTC(2026, 0, 1, 0, 0, 0);
  const ws = { available: true, activeConnections: 1, totalConnections: 0, totalClosed: 0, totalMessagesIn: 0, totalMessagesOut: 0 };
  const healthWindowMs = 5 * 60 * 1000;
  const maxRecentEvents = 50;

  const svc = createStreamTelemetryService({
    getWsStats: () => ws,
    sendNtfyImpl: async () => ({ sent: true, status: 200 }),
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => db,
    authorizeMember: async () => ({ ok: true, uid: 'u-sim' }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-token' },
    now: () => virtualNow,
    logger: { warn() {} },
    healthWindowMs,
    maxRecentEvents,
    maxHighSeverityPerUidPerWindow: 1000,
    autoStartFlushTimer: false
  });

  const streams = ['household', 'wallets', 'heroes', 'tasks', 'habits', 'inventory'];
  const days = 30;
  const eventsPerDay = 200;
  const highSeverityPerDay = 30;
  const stepMs = Math.floor((24 * 60 * 60 * 1000) / eventsPerDay);
  let maxObservedRecent = 0;

  for (let day = 0; day < days; day += 1) {
    for (let i = 0; i < eventsPerDay; i += 1) {
      virtualNow += stepMs;
      ws.totalConnections += 1;
      const isHigh = i < highSeverityPerDay;
      const stream = streams[i % streams.length];
      const evt = isHigh
        ? { type: i % 2 === 0 ? 'sync_churn_detected' : 'stream_stuck', severity: 'high', stream, count: 10, windowMs: 10000, sessionId: 'secret-sess', reason: 'private-reason' }
        : { type: 'ws_error', severity: 'warn', stream: 'gemini_live_ws', errorCode: 'timeout', sessionId: 'secret-sess', reason: 'private-reason' };
      await svc.ingestEvents([evt], { uid: `u-${i % 10}` });
      if (!isHigh && i % 20 === 0) {
        await svc.flush();
      }
    }
    await svc.flush();
    const doc = db._dump().get(`${TELEMETRY_COLLECTION}/stream_summary`);
    assert.ok(doc, 'stream_summary must exist after flush');
    maxObservedRecent = Math.max(maxObservedRecent, (doc.recentAnomalies || []).length);
    assert.ok(
      (doc.recentAnomalies || []).length <= maxRecentEvents,
      `recentAnomalies must never exceed ${maxRecentEvents} (got ${(doc.recentAnomalies || []).length} on day ${day + 1})`
    );
  }

  // Emit one final active high-severity event within the current window and flush
  virtualNow += 1000;
  await svc.ingestEvents([
    { type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 12, windowMs: 10000 }
  ], { uid: 'u-final' });
  await svc.flush();

  const summaryDoc = db._dump().get(`${TELEMETRY_COLLECTION}/stream_summary`);
  const cutoffMin = Math.floor((virtualNow - healthWindowMs * 2) / 60_000);
  const bucketKeys = Object.keys(summaryDoc.windowBuckets || {});
  assert.ok(bucketKeys.length >= 1, 'active window bucket must be retained');
  for (const key of bucketKeys) {
    assert.ok(
      Number(key) >= cutoffMin,
      `expired windowBucket key ${key} must be pruned (cutoff ${cutoffMin})`
    );
  }

  assert.equal(summaryDoc.recentAnomalies.length, maxRecentEvents, 'recentAnomalies must be capped at maxRecentEvents');
  assert.equal(maxObservedRecent, maxRecentEvents);
  for (const item of summaryDoc.recentAnomalies) {
    assert.equal('sessionId' in item, false, 'persisted anomalies must not contain sessionId');
    assert.equal('reason' in item, false, 'persisted anomalies must not contain reason');
  }

  const expectedTotal = days * eventsPerDay + 1;
  assert.equal(summaryDoc.totalEvents, expectedTotal, 'totalEvents must preserve exact monotonic count across 30 days');
  assert.equal(summaryDoc.websocket.totalConnections, days * eventsPerDay, 'websocket counters must preserve exact monotonic count');
  const serializedBytes = Buffer.byteLength(JSON.stringify(summaryDoc), 'utf8');
  assert.ok(serializedBytes <= 16 * 1024, `stream_summary must stay <= 16 KiB after 30 days (got ${serializedBytes} bytes)`);

  svc.stop();
});

// -----------------------------------------------------------------------------
// Fast unauthenticated health probe & transactional flush failure fallback
// -----------------------------------------------------------------------------
await test('unauthenticated handleHealth performs zero Firestore reads when WS is unavailable, skips full anomaly cloning when healthy, and flush restores pending deltas on tx failure', async () => {
  const { db: baseDb, FieldValue } = createFakeFirestore();
  let virtualNow = Date.UTC(2026, 11, 15, 12, 0, 0);
  let wsAvailable = false;
  let firestoreGets = 0;
  let failNextTx = false;
  const accessedDiagnosticFields = [];
  const loggedEvents = [];

  const spiedDb = {
    collection(col) {
      const baseCol = baseDb.collection(col);
      return {
        doc(id) {
          const baseRef = baseCol.doc(id);
          return {
            ...baseRef,
            async get() {
              firestoreGets += 1;
              const snap = await baseRef.get();
              if (col === TELEMETRY_COLLECTION && id === 'stream_summary' && snap.exists) {
                const raw = snap.data();
                const proxied = {
                  windowBuckets: raw.windowBuckets,
                  updatedAt: raw.updatedAt
                };
                for (const field of ['byType', 'byStream', 'recentAnomalies', 'websocket', 'totalEvents', 'alertsSent', 'alertsSuppressed']) {
                  Object.defineProperty(proxied, field, {
                    enumerable: true,
                    get() {
                      accessedDiagnosticFields.push(field);
                      return raw[field];
                    }
                  });
                }
                return { exists: true, data: () => proxied };
              }
              return snap;
            }
          };
        }
      };
    },
    async runTransaction(fn) {
      if (failNextTx) {
        failNextTx = false;
        throw new Error('simulated_tx_conflict');
      }
      return baseDb.runTransaction(fn);
    }
  };

  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: wsAvailable, activeConnections: wsAvailable ? 1 : 0, totalConnections: 5 }),
    sendNtfyImpl: async () => ({ sent: true, status: 200 }),
    getNtfyConfigImpl: () => ({ enabled: false }),
    getAdminDbImpl: async () => spiedDb,
    authorizeMember: async () => ({ ok: true, uid: 'u1' }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-secret' },
    now: () => virtualNow,
    logger: {
      warn(msg) {
        try {
          loggedEvents.push(JSON.parse(msg));
        } catch {
          loggedEvents.push({ event: String(msg) });
        }
      }
    },
    degradedChurnThreshold: 2,
    autoStartFlushTimer: false
  });

  // 1. Unauthenticated probe with WS unavailable -> HTTP 503 and ZERO Firestore reads
  const wsDownRes = mockRes();
  await svc.handleHealth({ headers: {} }, wsDownRes);
  assert.equal(wsDownRes.statusCode, 503);
  assert.equal(wsDownRes.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(wsDownRes.body).sort(), ['ok', 'status', 'timestamp']);
  assert.equal(wsDownRes.body.ok, false);
  assert.equal(wsDownRes.body.status, 'degraded');
  assert.equal(firestoreGets, 0, 'unauthenticated handleHealth must perform zero Firestore reads when websocket.available is false');

  // 2. Flush transaction failure restores pending deltas via mergePendingBack and logs telemetry_flush_failed
  wsAvailable = true;
  failNextTx = true;
  await svc.ingestEvents([{ type: 'ws_error', severity: 'warn', stream: 'gemini_live_ws', errorCode: 'timeout' }], { uid: 'u1' });
  const failedFlush = await svc.flush();
  assert.equal(failedFlush.flushed, false);
  assert.equal(failedFlush.error, true);
  assert.ok(loggedEvents.some((e) => e.event === 'telemetry_flush_failed'), 'failed tx must log telemetry_flush_failed');

  // Retry flush succeeds with restored pending deltas
  const retryFlush = await svc.flush();
  assert.equal(retryFlush.flushed, true);
  const storedSummary = baseDb._dump().get(`${TELEMETRY_COLLECTION}/stream_summary`);
  assert.equal(storedSummary.totalEvents, 1, 'pending totalEvents restored after tx failure');
  assert.equal(storedSummary.websocket.totalConnections, 5, 'pending wsDeltas restored after tx failure');

  // 3. Unauthenticated probe when healthy -> skips accessing/cloning byType, byStream, recentAnomalies, websocket
  firestoreGets = 0;
  accessedDiagnosticFields.length = 0;
  const healthyProbeRes = mockRes();
  await svc.handleHealth({ headers: {} }, healthyProbeRes);
  assert.equal(healthyProbeRes.statusCode, 200);
  assert.equal(healthyProbeRes.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(healthyProbeRes.body).sort(), ['ok', 'status', 'timestamp']);
  assert.equal(healthyProbeRes.body.ok, true);
  assert.equal(healthyProbeRes.body.status, 'ok');
  assert.equal(firestoreGets, 2, 'healthy minimal probe reads only stream_summary and daily_quota');
  assert.deepEqual(accessedDiagnosticFields, [], 'minimal probe must skip cloning byType, byStream, recentAnomalies, and websocket counters');

  // 4. Operator request still reads full diagnostics
  const opRes = mockRes();
  await svc.handleHealth({ headers: { authorization: 'Bearer op-secret' } }, opRes);
  assert.equal(opRes.statusCode, 200);
  assert.equal(opRes.body.anomalies.total, 1);
  assert.equal(opRes.body.websocket.totalConnections, 5);
  assert.ok(accessedDiagnosticFields.includes('recentAnomalies'), 'operator health check still reads full diagnostics');

  svc.stop();
});

// -----------------------------------------------------------------------------
// 14. Async ingest dispatch, intra-batch dedupe, local cooldown cache,
//     coalesced background flushes, parallel quota checks, and drain/benchmark
// -----------------------------------------------------------------------------
await test('handleIngest returns 202 before delayed Firestore/ntfy settle, dedupes burst alerts, coalesces flushes, parallelizes quota checks, and records latency/tx benchmark', async () => {
  const { db: baseDb, FieldValue } = createFakeFirestore();
  await seedHouseholdMember(baseDb, TEST_HOUSEHOLD, 'u-storm');
  let virtualNow = Date.UTC(2026, 11, 20, 12, 0, 0);

  let cooldownTxCount = 0;
  let summaryTxCount = 0;
  let txStarted = 0;
  let txSettled = 0;
  let ntfyStarted = 0;
  let ntfySettled = 0;
  let summaryTxGate = null;

  const instrumentedDb = {
    collection(col) {
      return baseDb.collection(col);
    },
    async runTransaction(fn) {
      txStarted += 1;
      let isCooldown = false;
      let isSummary = false;
      const wrappedFn = async (tx) => {
        const trackedTx = {
          async get(ref) {
            if (ref?.key?.includes('/cooldown_')) isCooldown = true;
            if (ref?.key?.endsWith(`/${SUMMARY_DOC_ID}`)) isSummary = true;
            return tx.get(ref);
          },
          set(ref, data, opts) {
            if (ref?.key?.includes('/cooldown_')) isCooldown = true;
            if (ref?.key?.endsWith(`/${SUMMARY_DOC_ID}`)) isSummary = true;
            return tx.set(ref, data, opts);
          }
        };
        const out = await fn(trackedTx);
        if (isCooldown) cooldownTxCount += 1;
        if (isSummary) summaryTxCount += 1;
        if (isSummary && summaryTxGate) {
          await summaryTxGate;
        } else {
          await new Promise((r) => setTimeout(r, 25));
        }
        return out;
      };
      const out = await baseDb.runTransaction(wrappedFn);
      txSettled += 1;
      return out;
    }
  };

  const NTFY_DELAY_MS = 500;
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    sendNtfyImpl: async () => {
      ntfyStarted += 1;
      await new Promise((r) => setTimeout(r, NTFY_DELAY_MS));
      ntfySettled += 1;
      return { sent: true, status: 200 };
    },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => instrumentedDb,
    authorizeMember: async () => ({ ok: true, uid: 'u-storm', householdCode: TEST_HOUSEHOLD }),
    fieldValueImpl: FieldValue,
    env: { TELEMETRY_HEALTH_TOKEN: 'op-secret' },
    now: () => virtualNow,
    logger: { warn() {} },
    alertCooldownMs: 5 * 60 * 1000,
    maxRequestsPerUidPerWindow: 100,
    maxHighSeverityPerUidPerWindow: 100,
    autoStartFlushTimer: false
  });

  // 1. 10 identical high-severity events in one batch with 500ms ntfy delay
  const stormBatch = Array.from({ length: 10 }, (_, idx) => ({
    type: 'sync_churn_detected',
    severity: 'high',
    stream: 'household',
    count: 10 + idx,
    windowMs: 10_000
  }));

  let countsAt202 = null;
  const res = mockRes();
  const origJson = res.json;
  res.json = (payload) => {
    countsAt202 = { txStarted, txSettled, cooldownTxCount, summaryTxCount, ntfyStarted, ntfySettled };
    return origJson(payload);
  };

  const t0 = performance.now();
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: stormBatch }
  }, res);
  const asyncLatencyMs = performance.now() - t0;

  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.body, { ok: true, accepted: 10, dropped: 0 });
  assert.equal(countsAt202.txStarted, 0, 'zero Firestore transactions before 202 Accepted');
  assert.equal(countsAt202.ntfyStarted, 0, 'zero ntfy calls before 202 Accepted');
  assert.equal(countsAt202.summaryTxCount, 0, 'zero stream_summary flushes before 202 Accepted');
  assert.equal(txSettled, 0, 'handleIngest must return before any Firestore transaction settles');
  assert.equal(ntfySettled, 0, 'handleIngest must return before sendNtfyImpl settles');
  assert.ok(asyncLatencyMs < 100, `handleIngest must not await 500ms ntfy or flush inline (took ${asyncLatencyMs.toFixed(2)}ms)`);

  // Drain background alert & flush work
  const drainResult = await svc.drain();
  assert.equal(drainResult.drained, true);
  assert.equal(cooldownTxCount, 1, '10 identical storm events must run at most 1 cooldown_* transaction');
  assert.equal(ntfySettled, 1, '10 identical storm events must publish at most 1 ntfy alert');
  assert.equal(summaryTxCount, 1, 'batch triggers 1 background stream_summary flush');

  // 2. Second identical batch within cooldown hits in-memory lastAlertByKey cache -> 0 new cooldown txs
  const cooldownTxBeforeSecondBatch = cooldownTxCount;
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
    body: { events: stormBatch }
  }, mockRes());
  await svc.drain();
  assert.equal(cooldownTxCount, cooldownTxBeforeSecondBatch, 'repeated storm batch within cooldown must skip Firestore cooldown transaction via local cache');
  assert.equal(ntfySettled, 1, 'no duplicate ntfy alert within cooldown');

  // 3. Second instance sees rejected Firestore cooldown once and caches expiration locally
  const instanceB = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => { ntfySettled += 1; return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => instrumentedDb,
    authorizeMember: async () => ({ ok: true, uid: 'u-storm-b', householdCode: TEST_HOUSEHOLD }),
    fieldValueImpl: FieldValue,
    now: () => virtualNow,
    logger: { warn() {} },
    alertCooldownMs: 5 * 60 * 1000,
    autoStartFlushTimer: false
  });
  const cooldownTxBeforeB = cooldownTxCount;
  await instanceB.ingestEvents([stormBatch[0]], { uid: 'u-storm-b' });
  await instanceB.drain();
  assert.equal(cooldownTxCount, cooldownTxBeforeB + 1, 'cold instance checks Firestore lease once');
  await instanceB.ingestEvents([stormBatch[0]], { uid: 'u-storm-b' });
  await instanceB.drain();
  assert.equal(cooldownTxCount, cooldownTxBeforeB + 1, 'rejected Firestore cooldown expiration is cached locally to skip repeat transactions');
  await instanceB.stop();

  // 4. Concurrent ingestEvents calls coalesce into 1 in-flight + at most 1 trailing stream_summary transaction
  let releaseSummaryGate;
  summaryTxGate = new Promise((resolve) => { releaseSummaryGate = resolve; });
  const summaryTxBeforeBurst = summaryTxCount;

  svc.ingestEvents([{ type: 'stream_stuck', severity: 'high', stream: 'wallets', retries: 3 }], { uid: 'u-storm' });
  // Yield until first background flush enters runTransaction and blocks on summaryTxGate
  while (summaryTxCount === summaryTxBeforeBurst) {
    await new Promise((r) => setTimeout(r, 5));
  }
  // Fire 4 more overlapping high-severity ingests while Pass 1 is in-flight
  for (let i = 0; i < 4; i += 1) {
    svc.ingestEvents([{ type: 'stream_stuck', severity: 'high', stream: 'wallets', retries: 4 + i }], { uid: 'u-storm' });
  }
  assert.equal(summaryTxCount, summaryTxBeforeBurst + 1, 'overlapping flushes must share the active in-flight flush');
  releaseSummaryGate();
  summaryTxGate = null;
  await svc.drain();
  const burstSummaryTxs = summaryTxCount - summaryTxBeforeBurst;
  assert.ok(burstSummaryTxs <= 2, `5 overlapping high-severity ingests must coalesce to <= 2 stream_summary transactions (got ${burstSummaryTxs})`);

  // 5. Parallel quota warning threshold checks (4 thresholds run concurrently, not sequentially)
  let quotaInFlight = 0;
  let maxQuotaConcurrency = 0;
  const { db: quotaDb, FieldValue: quotaFv } = createFakeFirestore();
  const quotaSvc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => {
      quotaInFlight += 1;
      maxQuotaConcurrency = Math.max(maxQuotaConcurrency, quotaInFlight);
      await new Promise((r) => setTimeout(r, 40));
      quotaInFlight -= 1;
      return { sent: true, status: 200 };
    },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => quotaDb,
    fieldValueImpl: quotaFv,
    dailyReadLimit: 100,
    dailyWriteLimit: 100,
    now: () => virtualNow,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });
  quotaSvc.ingestEvents([{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 90, writes: 90 }], { uid: 'u-q' });
  await quotaSvc.drain();
  assert.ok(maxQuotaConcurrency > 1, `quota warning checks must run in parallel with bounded concurrency (max observed=${maxQuotaConcurrency})`);
  await quotaSvc.stop();

  // 6. Benchmark summary: 10-event high-severity batch with 500ms ntfy delay
  const samplesMs = [];
  for (let i = 0; i < 10; i += 1) {
    const bStart = performance.now();
    await svc.handleIngest({
      headers: { authorization: 'Bearer tok', 'x-household-code': TEST_HOUSEHOLD },
      body: { events: stormBatch }
    }, mockRes());
    samplesMs.push(performance.now() - bStart);
  }
  await svc.stop();
  samplesMs.sort((a, b) => a - b);
  const p95Ms = samplesMs[Math.min(samplesMs.length - 1, Math.ceil(samplesMs.length * 0.95) - 1)];
  const inlineBaselineEstimateMs = NTFY_DELAY_MS + 10 * 25 + 25; // 10 sequential cooldown txs + 500ms ntfy + inline flush
  assert.ok(p95Ms < 10, `async handleIngest p95 latency must be single-digit ms (got ${p95Ms.toFixed(2)}ms)`);
  console.log(`     📊 Benchmark (10-event storm, ${NTFY_DELAY_MS}ms ntfy): inline baseline ~${inlineBaselineEstimateMs}ms (10 cooldown txs) -> async p95=${p95Ms.toFixed(2)}ms (1 cooldown tx on first burst, 0 on cached repeats)`);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} telemetry hub test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All Firestore telemetry hub, dynamic health & budget tests passed!');
process.exit(0);
