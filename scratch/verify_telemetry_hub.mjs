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
import {
  createStreamTelemetryService,
  ALLOWED_TELEMETRY_STREAMS,
  TELEMETRY_COLLECTION
} from '../server/streamTelemetryService.js';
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

  function applyMerge(target, patch) {
    const out = target && typeof target === 'object' ? structuredClone(target) : {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (v && typeof v === 'object' && v.__op === 'increment') {
        out[k] = Number(out[k] || 0) + Number(v.value || 0);
      } else if (v && typeof v === 'object' && v.__op === 'arrayUnion') {
        const existing = Array.isArray(out[k]) ? out[k] : [];
        for (const item of v.items) {
          const serialized = JSON.stringify(item);
          if (!existing.some((e) => JSON.stringify(e) === serialized)) {
            existing.push(structuredClone(item));
          }
        }
        out[k] = existing;
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        out[k] = applyMerge(out[k], v);
      } else {
        out[k] = structuredClone(v);
      }
    }
    return out;
  }

  function makeDocRef(col, id) {
    const key = `${col}/${id}`;
    return {
      key,
      async get() {
        const val = store.get(key);
        return {
          exists: val !== undefined,
          data: () => (val !== undefined ? structuredClone(val) : undefined)
        };
      },
      async set(data, opts = {}) {
        if (opts.merge) {
          store.set(key, applyMerge(store.get(key), data));
        } else {
          store.set(key, structuredClone(data));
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

console.log('🧪 Running Firestore Telemetry Hub, Dynamic Health & Budget Tests...\n');

// -----------------------------------------------------------------------------
// 1. Multi-instance & restart persistence + atomic cooldown leases
// -----------------------------------------------------------------------------
await test('two concurrent instances and a restarted instance share ops_telemetry counts, WS deltas, and atomic cooldown leases', async () => {
  const { db, FieldValue } = createFakeFirestore();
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
      headers: { authorization: 'Bearer valid-token' },
      body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 12, windowMs: 10000 }] }
    }, resA),
    instanceB.handleIngest({
      headers: { authorization: 'Bearer valid-token' },
      body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 14, windowMs: 10000 }] }
    }, resB)
  ]);

  assert.equal(resA.statusCode, 202);
  assert.equal(resB.statusCode, 202);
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
    headers: { authorization: 'Bearer valid-token' },
    body: { events: [{ type: 'sync_churn_detected', severity: 'high', stream: 'household', count: 15, windowMs: 10000 }] }
  }, mockRes());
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
    headers: { authorization: 'Bearer tok' },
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
await test('POST /api/telemetry/streams enforces Firebase ID token auth (401) and stream allowlist (400)', async () => {
  let ntfySent = 0;
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true }),
    sendNtfyImpl: async () => { ntfySent += 1; },
    getNtfyConfigImpl: () => ({ enabled: true }),
    getAdminDbImpl: async () => null,
    verifyIdTokenImpl: async (tok) => (tok === 'good-firebase-id-token' ? { uid: 'uid-123' } : null),
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  // Missing Authorization header -> 401
  const noAuthRes = mockRes();
  await svc.handleIngest({
    headers: {},
    body: { events: [{ type: 'stream_stuck', stream: 'household' }] }
  }, noAuthRes);
  assert.equal(noAuthRes.statusCode, 401);
  assert.equal(ntfySent, 0);

  // Invalid token -> 401
  const badAuthRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer forged-token' },
    body: { events: [{ type: 'stream_stuck', stream: 'household' }] }
  }, badAuthRes);
  assert.equal(badAuthRes.statusCode, 401);
  assert.equal(ntfySent, 0);

  // Valid token + non-allowlisted stream -> 400, zero mutations
  const badStreamRes = mockRes();
  await svc.handleIngest({
    headers: { authorization: 'Bearer good-firebase-id-token' },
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

  const monitor = createStreamLifecycleMonitor({
    now: () => virtualNow,
    autoBindBrowserEvents: false,
    getAuthToken: async () => 'client-id-token-xyz',
    config: {
      maxBatchSize: 2,
      flushDebounceMs: 60_000,
      flushBackoffBaseMs: 1000,
      backendCooldownMs: 4000
    },
    fetchImpl: async (_url, init) => {
      seenAuthHeaders.push(init?.headers?.Authorization || '');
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
    headers: { authorization: 'Bearer tok' },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 100, writes: 600 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 0, 'below 70% must not alert');

  // Submit 120 more writes (72% total) -> triggers one 70% warning
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok' },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 50, writes: 120 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 1, 'crossing 70% triggers one firestore_quota_warning');
  assert.equal(ntfyCalls[0].kind, 'firestore_quota_warning');
  assert.equal(ntfyCalls[0].data.threshold, 70);
  assert.equal(ntfyCalls[0].data.metric, 'writes');

  // Submit 30 more writes (75% total) -> still deduplicated, no second 70% alert
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok' },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 0, writes: 30 }] }
  }, mockRes());
  await svc.flush();
  assert.equal(ntfyCalls.length, 1, '70% warning must be deduplicated for the UTC day');

  // Submit 150 more writes (90% total) -> triggers one 85% warning
  await svc.handleIngest({
    headers: { authorization: 'Bearer tok' },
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
// 6. Clean in-memory fallback when getAdminDb returns null
// -----------------------------------------------------------------------------
await test('falls back cleanly to in-memory state when getAdminDb returns null', async () => {
  const ntfyCalls = [];
  const svc = createStreamTelemetryService({
    getWsStats: () => ({ available: true, activeConnections: 1 }),
    sendNtfyImpl: async (kind, data) => { ntfyCalls.push({ kind, data }); return { sent: true, status: 200 }; },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'http://127.0.0.1:8090', topic: 'little-heroes', token: '' }),
    getAdminDbImpl: async () => null,
    verifyIdTokenImpl: async () => ({ uid: 'u1' }),
    dailyReadLimit: 100,
    dailyWriteLimit: 100,
    logger: { warn() {} },
    autoStartFlushTimer: false
  });

  await svc.handleIngest({
    headers: { authorization: 'Bearer tok' },
    body: { events: [{ type: 'firestore_quota_delta', stream: 'firestore_quota', reads: 75, writes: 0 }] }
  }, mockRes());

  const flushRes = await svc.flush();
  assert.equal(flushRes.persistence, 'memory');
  assert.equal(ntfyCalls.length, 1, 'in-memory fallback still triggers 70% quota warning');
  assert.equal(ntfyCalls[0].kind, 'firestore_quota_warning');

  const health = await svc.getHealthSnapshot();
  assert.equal(health.persistence, 'memory');
  assert.equal(health.quota.reads, 75);
  assert.equal(health.quota.status, 'warning');
  svc.stop();
});

if (failures > 0) {
  console.error(`\n❌ ${failures} telemetry hub test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All Firestore telemetry hub, dynamic health & budget tests passed!');
process.exit(0);
