/**
 * scratch/verify_domain_task_logs_bound.mjs
 *
 * Regression & benchmark verification for bounding the task_logs onSnapshot listener to the
 * newest LOG_LIMIT (300) entries, backfilling missing completedAt from timestamp on write,
 * and isolating per-subcollection error retry timers.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import {
  LOG_LIMIT,
  planDomainWrites,
  mergeRemoteDomain,
  contentKey
} from '../shared/domainSync.js';
import * as domainSync from '../src/services/domainSyncService.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function buildFixtureLogs(count = 1000) {
  const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
  // Deliberately unsorted input order to prove orderBy('completedAt', 'desc') is applied.
  const logs = [];
  for (let i = 0; i < count; i++) {
    const idx = (i * 37) % count;
    const ms = baseMs + idx * 60_000;
    logs.push({
      id: `log_${String(idx).padStart(4, '0')}`,
      taskId: 'clean_room',
      status: idx % 5 === 0 ? 'approved' : 'pending',
      timestamp: ms,
      completedAt: new Date(ms).toISOString()
    });
  }
  return logs;
}

function makeFakeFirestore(collectionsData, { includeQueryHelpers = true } = {}) {
  const calls = [];
  const activeListeners = [];

  const api = {
    collection(_db, ...segments) {
      return { kind: 'collection', path: segments.join('/'), sub: segments[segments.length - 1] };
    },
    onSnapshot(target, onNext, onError) {
      const sub = target.kind === 'query' ? target.col.sub : target.sub;
      const allDocs = collectionsData[sub] || [];
      let docs = [...allDocs];

      if (target.kind === 'query') {
        for (const c of target.constraints) {
          if (c.kind === 'orderBy') {
            docs = docs.filter((d) => d[c.field] !== undefined && d[c.field] !== null);
            docs.sort((a, b) => {
              const av = String(a[c.field]);
              const bv = String(b[c.field]);
              const cmp = av < bv ? -1 : av > bv ? 1 : 0;
              return c.dir === 'desc' ? -cmp : cmp;
            });
          }
        }
        for (const c of target.constraints) {
          if (c.kind === 'limit') {
            docs = docs.slice(0, c.n);
          }
        }
      }

      const record = {
        sub,
        target,
        docsRead: docs.length,
        unsubscribed: false,
        onNext,
        onError,
        emitSnapshot(customDocs = docs) {
          onNext({
            size: customDocs.length,
            forEach(cb) {
              for (const d of customDocs) cb({ id: d.id, data: () => ({ ...d }) });
            }
          });
        },
        emitError(err) {
          onError(err);
        }
      };
      calls.push(record);
      activeListeners.push(record);
      // Deliver initial snapshot synchronously like local mock / cached snapshot
      record.emitSnapshot(docs);
      return () => {
        record.unsubscribed = true;
      };
    }
  };

  if (includeQueryHelpers) {
    api.query = (col, ...constraints) => ({ kind: 'query', col, constraints });
    api.orderBy = (field, dir = 'asc') => ({ kind: 'orderBy', field, dir });
    api.limit = (n) => ({ kind: 'limit', n });
  }

  return { api, calls, activeListeners };
}

async function run() {
  console.log('🧪 Running bounded task_logs listener & retry isolation suite...');

  // 1. LOG_LIMIT single source of truth export
  assert.equal(LOG_LIMIT, 300, 'shared/domainSync.js exports LOG_LIMIT === 300');
  assert.equal(domainSync.LOG_LIMIT, 300, 'domainSyncService.js re-exports LOG_LIMIT === 300');
  assert.equal(domainSync.domainSyncService.LOG_LIMIT, 300, 'domainSyncService object exposes LOG_LIMIT === 300');
  console.log('  ✅ LOG_LIMIT (300) exported from shared/domainSync.js and domainSyncService.js');

  // 2. planDomainWrites backfills missing completedAt from timestamp and never deletes task_logs
  const tsEpoch = Date.parse('2026-11-29T15:30:00.000Z');
  const rawLogs = [
    { id: 'log_num_ts', timestamp: tsEpoch, status: 'pending' },
    { id: 'log_str_ts', timestamp: '2026-11-29T16:00:00.000Z', status: 'pending' },
    { id: 'log_has_ca', completedAt: '2026-11-29T17:00:00.000Z', timestamp: tsEpoch, status: 'approved' }
  ];
  const writePlan = planDomainWrites('task_logs', rawLogs, { synced: new Map([['old_log', 'k']]) });
  assert.deepEqual(writePlan.deletes, [], 'planDomainWrites never emits remote deletes for task_logs');
  assert.equal(writePlan.upserts.length, 3);
  assert.equal(writePlan.upserts[0].data.completedAt, '2026-11-29T15:30:00.000Z', 'numeric timestamp converted to ISO-8601 completedAt');
  assert.equal(writePlan.upserts[1].data.completedAt, '2026-11-29T16:00:00.000Z', 'string timestamp converted to ISO-8601 completedAt');
  assert.equal(writePlan.upserts[2].data.completedAt, '2026-11-29T17:00:00.000Z', 'existing completedAt preserved');
  assert.equal(rawLogs[0].completedAt, undefined, 'planDomainWrites does not mutate input log objects');

  // Idempotency: once synced with the returned key, echoing back the written doc matches contentKey
  const syncedAfterWrite = new Map(writePlan.upserts.map((u) => [u.id, u.key]));
  for (const u of writePlan.upserts) {
    assert.equal(contentKey('task_logs', u.data), u.key, `contentKey matches written doc for ${u.id}`);
  }
  const secondPlan = planDomainWrites('task_logs', rawLogs, { synced: syncedAfterWrite });
  assert.deepEqual(secondPlan, { upserts: [], deletes: [] }, 'subsequent planDomainWrites is a no-op once synced');
  console.log('  ✅ planDomainWrites fills missing completedAt from timestamp and never deletes task_logs');

  // 3. Bounded query construction & 1,000-document before/after read count + parity
  const fixture1000 = buildFixtureLogs(1000);
  const unboundedMerge = mergeRemoteDomain('task_logs', [], fixture1000, { synced: new Map(), firstSnapshot: true });
  assert.equal(unboundedMerge.items.length, LOG_LIMIT);

  const mockFull = makeFakeFirestore({
    tasks: [{ id: 't1', title: 'Chore' }],
    habits: [{ id: 'h1', title: 'Habit' }],
    task_logs: fixture1000,
    bedtime_stories: [{ id: 's1', title: 'Story' }]
  }, { includeQueryHelpers: true });

  const state = { taskForest: [], habitIslands: [], taskCompletionLogs: [], bedtimeStoryLibrary: [] };
  const unsubSub = domainSync.subscribe(({ stateKey, items }) => { state[stateKey] = items; });
  try {
    const started = domainSync.start('BOUNDTEST1', { fake: true }, {
      getState: () => state,
      firestoreApi: mockFull.api,
      retryDelayMs: 25
    });
    assert.equal(started, true);

    const logCall = mockFull.calls.find((c) => c.sub === 'task_logs');
    assert.ok(logCall, 'task_logs listener attached');
    assert.equal(logCall.target.kind, 'query', 'task_logs must use firestore query(...)');
    assert.deepEqual(
      logCall.target.constraints,
      [
        { kind: 'orderBy', field: 'completedAt', dir: 'desc' },
        { kind: 'limit', n: LOG_LIMIT }
      ],
      'task_logs query must specify orderBy("completedAt", "desc") and limit(LOG_LIMIT)'
    );
    assert.equal(logCall.docsRead, LOG_LIMIT, `initial connect reads ${LOG_LIMIT} task_logs instead of ${fixture1000.length}`);
    assert.equal(state.taskCompletionLogs.length, LOG_LIMIT);
    assert.deepEqual(
      state.taskCompletionLogs.map((l) => l.id),
      unboundedMerge.items.map((l) => l.id),
      'bounded query returns the exact same newest 300 items in exact order as unbounded merge'
    );

    // Non-bounded eager subcollections stay raw collection refs; bedtime_stories is deferred until requested
    for (const sub of ['tasks', 'habits']) {
      const call = mockFull.calls.find((c) => c.sub === sub);
      assert.equal(call.target.kind, 'collection', `${sub} uses raw collection reference`);
    }
    assert.equal(
      mockFull.calls.find((c) => c.sub === 'bedtime_stories'),
      undefined,
      'bedtime_stories is deferred on boot until ensureDomainAttached is called'
    );
    assert.equal(domainSync.ensureDomainAttached('bedtime_stories'), true, 'ensureDomainAttached attaches bedtime_stories on demand');
    const storyCall = mockFull.calls.find((c) => c.sub === 'bedtime_stories');
    assert.ok(storyCall, 'bedtime_stories listener attached on demand');
    assert.equal(storyCall.target.kind, 'query', 'bedtime_stories uses bounded firestore query(...)');
    console.log(`  ✅ bounded query: 1,000-doc fixture reads ${logCall.docsRead} docs (70% reduction) with 100% parity`);

    // 4. Offline parent approval preserved with bounded snapshots
    const newestLog = state.taskCompletionLogs[0];
    state.taskCompletionLogs = state.taskCompletionLogs.map((l) =>
      l.id === newestLog.id ? { ...l, status: 'approved' } : l
    );
    // Remote sends stale pending version of newestLog within the newest 300 window
    logCall.emitSnapshot(
      fixture1000
        .slice()
        .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
        .slice(0, LOG_LIMIT)
        .map((l) => (l.id === newestLog.id ? { ...l, status: 'pending' } : l))
    );
    assert.equal(
      state.taskCompletionLogs.find((l) => l.id === newestLog.id)?.status,
      'approved',
      'keepResolved preserves approved status across bounded snapshots'
    );
    console.log('  ✅ offline approval resolution preserved across bounded snapshots');

    // 5. Per-domain error reconnect isolation
    const initialLogReads = mockFull.calls.filter((c) => c.sub === 'task_logs').length;
    assert.equal(initialLogReads, 1);

    for (const failingSub of ['tasks', 'habits', 'bedtime_stories']) {
      const beforeCount = mockFull.calls.filter((c) => c.sub === failingSub).length;
      const listener = mockFull.calls.findLast((c) => c.sub === failingSub);
      listener.emitError({ code: 'permission-denied', message: 'transient error' });
      assert.equal(listener.unsubscribed, true, `${failingSub} unsubscribed on error`);
      assert.equal(logCall.unsubscribed, false, `task_logs listener stays attached when ${failingSub} errors`);

      await wait(60);
      const afterCount = mockFull.calls.filter((c) => c.sub === failingSub).length;
      assert.equal(afterCount, beforeCount + 1, `${failingSub} restarted exactly once after retry delay`);
      assert.equal(
        mockFull.calls.filter((c) => c.sub === 'task_logs').length,
        initialLogReads,
        `task_logs was NOT re-read when ${failingSub} retried`
      );
    }

    // Cancelling retry timer on stop()
    const tasksListener = mockFull.calls.findLast((c) => c.sub === 'tasks');
    const tasksCountBeforeStop = mockFull.calls.filter((c) => c.sub === 'tasks').length;
    tasksListener.emitError({ code: 'unavailable', message: 'offline' });
    domainSync.stop();
    await wait(60);
    assert.equal(
      mockFull.calls.filter((c) => c.sub === 'tasks').length,
      tasksCountBeforeStop,
      'stop() cancels pending per-domain retry timers'
    );
    console.log('  ✅ per-domain retry isolation: errors on tasks/habits/bedtime_stories never re-read task_logs');

    // 6. Safe fallback to raw collection ref when query/orderBy/limit are absent in minimal mocks
    const mockMinimal = makeFakeFirestore({
      tasks: [],
      habits: [],
      task_logs: fixture1000.slice(0, 10),
      bedtime_stories: []
    }, { includeQueryHelpers: false });
    assert.equal(
      domainSync.start('MINMOCK1', { fake: true }, {
        getState: () => state,
        firestoreApi: mockMinimal.api
      }),
      true
    );
    const minimalLogCall = mockMinimal.calls.find((c) => c.sub === 'task_logs');
    assert.equal(minimalLogCall.target.kind, 'collection', 'falls back to raw collection when query helpers are absent');
    assert.equal(minimalLogCall.docsRead, 10);
    console.log('  ✅ safe fallback to raw collection reference when query/orderBy/limit are absent');
  } finally {
    domainSync.stop();
    unsubSub();
  }

  console.log('🎉 Bounded task_logs listener & retry isolation suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Bounded task_logs listener suite failed:', err);
  process.exit(1);
});
