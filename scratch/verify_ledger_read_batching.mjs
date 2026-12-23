/**
 * scratch/verify_ledger_read_batching.mjs
 *
 * Automated regression test and latency benchmark for batched Firestore reads
 * in functions-ledger.
 *
 * Wraps db.getAll, docRef.get, tx.get, and tx.getAll to count sequential read
 * round-trips (waves) per action, verifies read-before-write transaction ordering,
 * verifies error precedence & idempotency, and fails if any money-moving action
 * exceeds its wave budget (or exceeds 3 total read round-trips).
 *
 * Run inside `firebase emulators:exec --only firestore`:
 *   node scratch/verify_ledger_read_batching.mjs
 *   node scratch/verify_ledger_read_batching.mjs --baseline   (report only, no wave assertions)
 *   node scratch/verify_ledger_read_batching.mjs --benchmark  (also run latency benchmark)
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, deleteApp } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
const { requireLedgerAccess } = ledgerRequire('./lib/auth.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const HOST_PORT = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const EMULATOR_HOST = HOST_PORT[0];
const EMULATOR_PORT = Number(HOST_PORT[1] || 8080);

const BASELINE_MODE = process.argv.includes('--baseline');
const BENCHMARK_MODE = process.argv.includes('--benchmark') || BASELINE_MODE;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps a Firestore instance to track sequential read round-trip waves:
 * - Pre-tx waves: db.getAll(...) and docRef.get() / query.get() outside transactions
 * - Tx waves: tx.get(...) and tx.getAll(...) inside db.runTransaction(...)
 * - Concurrent calls started in the same synchronous turn (e.g. Promise.all) count as 1 wave.
 * - Also verifies no transaction read occurs after a transaction write.
 * - Optional simulatedRttMs injects per-RPC delay to model REST transport RTT.
 */
function buildLargeHouseholdPayload() {
  return {
    heroes: Array.from({ length: 4 }, (_, i) => ({
      id: `hero_${i + 1}`,
      name: `Hero ${i + 1}`,
      avatar: 'astronaut',
      bio: 'A'.repeat(2048),
      badges: Array.from({ length: 20 }, (__, b) => `badge_${b}`)
    })),
    selectedHero: 'hero_1',
    digitalGear: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`gear_${i}`, { owned: true, desc: 'G'.repeat(512) }])),
    pets: Array.from({ length: 12 }, (_, i) => ({ id: `pet_${i}`, name: `Pet ${i}`, traits: 'P'.repeat(512) })),
    profileThemes: Array.from({ length: 10 }, (_, i) => ({ id: `theme_${i}`, css: 'T'.repeat(512) })),
    realLifeRewards: Array.from({ length: 20 }, (_, i) => ({ id: `rew_${i}`, title: `Reward ${i}`, notes: 'R'.repeat(256) })),
    heroHQ: { rooms: Array.from({ length: 6 }, (_, i) => ({ id: `room_${i}`, layout: 'H'.repeat(1024) })) },
    savedHeroCards: Array.from({ length: 10 }, (_, i) => ({ id: `card_${i}`, payload: 'C'.repeat(1024) })),
    taskCompletionLogs: Array.from({ length: 50 }, (_, i) => ({ id: `tcl_${i}`, ts: '2026-12-01T00:00:00.000Z', note: 'L'.repeat(256) })),
    taskLedgerLogs: Array.from({ length: 50 }, (_, i) => ({ id: `tll_${i}`, ts: '2026-12-01T00:00:00.000Z', note: 'X'.repeat(256) })),
    resolvedApprovals: Array.from({ length: 40 }, (_, i) => ({ id: `ra_${i}`, summary: 'S'.repeat(256) })),
    pendingApprovals: Array.from({ length: 10 }, (_, i) => ({ id: `pa_${i}`, summary: 'Q'.repeat(256) })),
    inventory: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`inv_${i}`, { qty: i + 1, meta: 'I'.repeat(256) }])),
    expeditionHistory: Array.from({ length: 25 }, (_, i) => ({ id: `exp_${i}`, log: 'E'.repeat(512) }))
  };
}

function createInstrumentedDb(rawDb, { simulatedRttMs = 0 } = {}) {
  const stats = {
    preTxWaves: 0,
    txWaves: 0,
    preTxCalls: 0,
    txCalls: 0,
    readPaths: [],
    preTxWritePaths: [],
    txWritePaths: [],
    readAfterWrite: false,
    householdSnapReads: 0,
    householdSnapBytes: 0,
    householdSnapKeys: [],
    reset() {
      this.preTxWaves = 0;
      this.txWaves = 0;
      this.preTxCalls = 0;
      this.txCalls = 0;
      this.readPaths = [];
      this.preTxWritePaths = [];
      this.txWritePaths = [];
      this.readAfterWrite = false;
      this.householdSnapReads = 0;
      this.householdSnapBytes = 0;
      this.householdSnapKeys = [];
    }
  };

  function recordHouseholdSnapshot(snap) {
    const p = String(snap?.ref?.path || '');
    if (/^households\/[^/]+$/.test(p)) {
      const data = snap.data() || {};
      stats.householdSnapReads += 1;
      stats.householdSnapBytes += Buffer.byteLength(JSON.stringify(data), 'utf8');
      stats.householdSnapKeys.push(Object.keys(data).sort());
    }
  }

  let preTxInFlight = 0;

  async function trackPreTxRead(fn) {
    if (preTxInFlight === 0) stats.preTxWaves += 1;
    stats.preTxCalls += 1;
    preTxInFlight += 1;
    try {
      if (simulatedRttMs > 0) await sleep(simulatedRttMs);
      return await fn();
    } finally {
      preTxInFlight -= 1;
    }
  }

  // Keep a WeakMap from wrapped objects back to raw objects so Firestore SDK
  // methods like db.getAll(...refs) and tx.getAll(...refs) receive native DocumentReferences.
  const unwrapMap = new WeakMap();
  const unwrap = (v) => (v && typeof v === 'object' && unwrapMap.has(v) ? unwrapMap.get(v) : v);

  function wrapRefOrQuery(target) {
    if (!target || typeof target !== 'object') return target;
    const proxy = new Proxy(target, {
      get(obj, prop, receiver) {
        if (prop === 'get') {
          return (...args) => {
            if (typeof obj.path === 'string') stats.readPaths.push(obj.path);
            return trackPreTxRead(async () => {
              const snap = await obj.get(...args);
              recordHouseholdSnapshot(snap);
              return snap;
            });
          };
        }
        if (prop === 'set' || prop === 'create' || prop === 'update' || prop === 'delete') {
          return (...args) => {
            if (typeof obj.path === 'string') stats.preTxWritePaths.push(obj.path);
            return obj[prop](...args);
          };
        }
        if (prop === 'collection' || prop === 'doc' || prop === 'where' || prop === 'orderBy' || prop === 'limit') {
          return (...args) => wrapRefOrQuery(obj[prop](...args));
        }
        const value = Reflect.get(obj, prop, obj);
        return typeof value === 'function' ? value.bind(obj) : value;
      }
    });
    unwrapMap.set(proxy, target);
    return proxy;
  }

  function wrapTransaction(tx) {
    let txInFlight = 0;
    let sawWrite = false;

    async function trackTxRead(fn) {
      if (sawWrite) stats.readAfterWrite = true;
      if (txInFlight === 0) stats.txWaves += 1;
      stats.txCalls += 1;
      txInFlight += 1;
      try {
        if (simulatedRttMs > 0) await sleep(simulatedRttMs);
        return await fn();
      } finally {
        txInFlight -= 1;
      }
    }

    return new Proxy(tx, {
      get(obj, prop) {
        if (prop === 'get') {
          return (refOrQuery) => {
            const raw = unwrap(refOrQuery);
            if (raw && typeof raw.path === 'string') stats.readPaths.push(raw.path);
            return trackTxRead(() => obj.get(raw));
          };
        }
        if (prop === 'getAll') {
          return (...refs) => {
            const rawRefs = refs.map(unwrap);
            for (const r of rawRefs) {
              if (r && typeof r.path === 'string') stats.readPaths.push(r.path);
            }
            return trackTxRead(() => obj.getAll(...rawRefs));
          };
        }
        if (prop === 'create' || prop === 'set' || prop === 'update' || prop === 'delete') {
          return (...args) => {
            sawWrite = true;
            const rawArgs = args.map(unwrap);
            if (rawArgs[0] && typeof rawArgs[0].path === 'string') {
              stats.txWritePaths.push(rawArgs[0].path);
            }
            return obj[prop](...rawArgs);
          };
        }
        const value = Reflect.get(obj, prop, obj);
        return typeof value === 'function' ? value.bind(obj) : value;
      }
    });
  }

  const wrappedDb = new Proxy(rawDb, {
    get(obj, prop) {
      if (prop === 'getAll') {
        return (...refs) => {
          const rawRefs = refs.map(unwrap);
          for (const r of rawRefs) {
            if (r && typeof r.path === 'string') stats.readPaths.push(r.path);
          }
          return trackPreTxRead(async () => {
            const snaps = await obj.getAll(...rawRefs);
            for (const snap of snaps) recordHouseholdSnapshot(snap);
            return snaps;
          });
        };
      }
      if (prop === 'collection' || prop === 'doc') {
        return (...args) => wrapRefOrQuery(obj[prop](...args));
      }
      if (prop === 'runTransaction') {
        return (updateFunction, options) =>
          obj.runTransaction((tx) => updateFunction(wrapTransaction(tx)), options);
      }
      const value = Reflect.get(obj, prop, obj);
      return typeof value === 'function' ? value.bind(obj) : value;
    }
  });

  return { db: wrappedDb, stats };
}

async function expectError(promise, expectedCode, expectedMessageRe, label) {
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected error for: ${label}`);
  if (expectedCode) {
    assert.equal(caught.code, expectedCode, `${label}: expected code ${expectedCode}, got ${caught.code} (${caught.message})`);
  }
  if (expectedMessageRe) {
    assert.match(String(caught.message || ''), expectedMessageRe, `${label}: unexpected message "${caught.message}"`);
  }
  return caught;
}

async function run() {
  console.log(`🧪 Running Ledger Read-Batching Verification (${BASELINE_MODE ? 'BASELINE' : 'ENFORCED'}) against ${EMULATOR_HOST}:${EMULATOR_PORT}...`);

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: EMULATOR_HOST,
      port: EMULATOR_PORT,
      rules: readFileSync('firestore.rules', 'utf8')
    }
  });
  await testEnv.clearFirestore();

  const adminApp = initializeApp({ projectId: PROJECT_ID }, 'ledger-batching-admin');
  const rawDb = getFirestore(adminApp);

  const CODE = 'BATCH01';
  const PARENT_AUTH = { uid: 'uid_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
  const KID_AUTH = { uid: 'uid_kid', email: null, emailVerified: false, signInProvider: 'anonymous' };
  const OUTSIDER_AUTH = { uid: 'uid_outsider', email: null, emailVerified: false, signInProvider: 'anonymous' };
  const BASE_NOW = Date.parse('2026-12-01T15:00:00.000Z');

  const { db, stats } = createInstrumentedDb(rawDb);
  const recorded = [];

  async function measure(label, expected, auth, action, args, nowMs = BASE_NOW, opts = {}) {
    stats.reset();
    const res = await dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs, ...opts });
    const total = stats.preTxWaves + stats.txWaves;
    recorded.push({ label, action, preTxWaves: stats.preTxWaves, txWaves: stats.txWaves, totalWaves: total, readAfterWrite: stats.readAfterWrite });
    if (!BASELINE_MODE) {
      assert.equal(stats.readAfterWrite, false, `${label}: read occurred after write inside transaction`);
      assert.ok(stats.preTxWaves <= expected.preTx, `${label}: expected <= ${expected.preTx} pre-tx waves, got ${stats.preTxWaves}`);
      assert.ok(stats.txWaves <= expected.tx, `${label}: expected <= ${expected.tx} tx waves, got ${stats.txWaves}`);
      assert.ok(total <= expected.total, `${label}: expected <= ${expected.total} total waves, got ${total}`);
      if (expected.isMoney !== false) {
        assert.ok(total <= 3, `${label}: money-moving action exceeded 3 total read round-trips (${total})`);
      }
    }
    return res;
  }

  try {
    // --- Setup household, members, parent session, rules, and catalog ---
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'createHousehold',
      code: CODE,
      args: {
        name: 'Batch Family',
        timeZone: 'America/New_York',
        firstHero: { id: 'hero_1', name: 'Hero One', coins: 500, points: 200, level: 1 }
      }
    }, { nowMs: BASE_NOW });
    const kidInvite = await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'createInviteToken',
      code: CODE,
      args: {}
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, KID_AUTH, {
      action: 'joinHousehold',
      code: CODE,
      args: { deviceId: 'kid_tablet', deviceLabel: 'Kid Tablet', inviteToken: kidInvite.inviteToken }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'setParentPin',
      code: CODE,
      args: { newPin: '2468' }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'verifyParentPin',
      code: CODE,
      args: { pin: '2468' }
    }, { nowMs: BASE_NOW });

    // Seed realistic large top-level household state fields (matching firestoreSyncService.js)
    await rawDb.collection('households').doc(CODE).set(buildLargeHouseholdPayload(), { merge: true });

    // Verify requireLedgerAccess projection (both requireParent branches), preTxWaves === 1,
    // and intact memData + expiresAt.
    {
      stats.reset();
      const kidMemData = await requireLedgerAccess(db, CODE, KID_AUTH, { requireParent: false, nowMs: BASE_NOW });
      assert.equal(stats.preTxWaves, 1, 'requireLedgerAccess(requireParent=false) must run in 1 pre-tx wave');
      assert.equal(kidMemData.uid, KID_AUTH.uid, 'requireLedgerAccess(requireParent=false) must preserve memData.uid');
      assert.equal(kidMemData.deviceId, 'kid_tablet', 'requireLedgerAccess(requireParent=false) must preserve memData.deviceId');
      assert.equal(kidMemData.deviceLabel, 'Kid Tablet', 'requireLedgerAccess(requireParent=false) must preserve memData.deviceLabel');
      if (!BASELINE_MODE) {
        assert.equal(stats.householdSnapReads, 1, 'requireLedgerAccess(requireParent=false) must read household once');
        assert.deepEqual(stats.householdSnapKeys[0], ['ledgerMode'], 'requireLedgerAccess(requireParent=false) must project only ledgerMode');
      }

      stats.reset();
      const parentMemData = await requireLedgerAccess(db, CODE, PARENT_AUTH, { requireParent: true, nowMs: BASE_NOW });
      assert.equal(stats.preTxWaves, 1, 'requireLedgerAccess(requireParent=true) must run in 1 pre-tx wave');
      assert.equal(parentMemData.uid, PARENT_AUTH.uid, 'requireLedgerAccess(requireParent=true) must preserve memData.uid');
      assert.equal(parentMemData.role, 'parent', 'requireLedgerAccess(requireParent=true) must preserve memData.role');
      const sessSnap = await rawDb.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).get();
      assert.ok(sessSnap.data()?.expiresAt, 'parent session expiresAt must remain intact');
      if (!BASELINE_MODE) {
        assert.equal(stats.householdSnapReads, 1, 'requireLedgerAccess(requireParent=true) must read household once');
        assert.deepEqual(stats.householdSnapKeys[0], ['ledgerMode'], 'requireLedgerAccess(requireParent=true) must project only ledgerMode');
      }
      console.log(`  📦 requireLedgerAccess household snapshot bytes: ${stats.householdSnapBytes} B (keys: ${JSON.stringify(stats.householdSnapKeys[0])})`);
    }

    // Non-money parent action: upsertCatalog should use 1 pre-tx read wave via requireParentSession
    await measure(
      'upsertCatalog (non-money parent)',
      { preTx: 1, tx: 0, total: 1, isMoney: false },
      PARENT_AUTH,
      'upsertCatalog',
      { kind: 'reward', itemId: 'ice_cream', title: 'Ice Cream', costPoints: 20 }
    );

    // Seed remaining rules & catalog items
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'hq_furniture', itemId: 'dino_bed', title: 'Dino Bed', costCoins: 50 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'pet', itemId: 'pet_2', title: 'Rexy', costCoins: 60 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'consumable', itemId: 'pet_treat', title: 'Pet Treat', costCoins: 10, servingsPerPurchase: 3 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'consumable', itemId: 'mystery_egg', title: 'Mystery Egg', costCoins: 15, servingsPerPurchase: 2 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'habit', activityId: 'morning_brush', tokens: 20, xp: 30, sparks: 5, points: 10, dailyCap: 5 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'task', activityId: 'clean_room', tokens: 15, xp: 20, points: 25, approvalGated: true, dailyCap: 50 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'math_game', tokens: 12, xp: 18, sparks: 2, points: 0, dailyCap: 10 }
    }, { nowMs: BASE_NOW });

    // --- Test all 14 money-moving actions ---

    // 1. openWallet (1 pre-tx + 1 tx = 2)
    const openRes = await measure(
      'openWallet',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'openWallet',
      { heroId: 'hero_2', starting: { coins: 100, points: 50, level: 1 } }
    );
    assert.equal(openRes.alreadyDone, false);
    const openRetry = await measure(
      'openWallet (idempotent retry)',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'openWallet',
      { heroId: 'hero_2', starting: { coins: 100, points: 50, level: 1 } }
    );
    assert.equal(openRetry.alreadyDone, true);
    assert.equal(openRetry.txnId, openRes.txnId);

    // 2. closeWallet (1 pre-tx + 1 tx = 2)
    const closeRes = await measure(
      'closeWallet',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'closeWallet',
      { heroId: 'hero_2', clientUuid: 'close_1' }
    );
    assert.equal(closeRes.alreadyDone, false);
    const closeRetry = await measure(
      'closeWallet (idempotent retry)',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'closeWallet',
      { heroId: 'hero_2', clientUuid: 'close_1' }
    );
    assert.equal(closeRetry.alreadyDone, true);
    assert.equal(closeRetry.txnId, closeRes.txnId);

    // 3a. recordActivity (non-habit, non-task -> 1 pre-tx + 1 tx = 2)
    const mathRes = await measure(
      'recordActivity (non-habit/non-task)',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'recordActivity',
      { heroId: 'hero_1', activityType: 'math_game', activityId: 'math_game', cycleId: 'round_1', petId: 'pet_1' }
    );
    assert.equal(mathRes.alreadyDone, false);

    // 3b. recordActivity (habit -> 1 pre-tx + 2 tx = 3)
    const habitRes = await measure(
      'recordActivity (habit)',
      { preTx: 1, tx: 2, total: 3 },
      KID_AUTH,
      'recordActivity',
      { heroId: 'hero_1', activityType: 'habit', activityId: 'morning_brush', petId: 'pet_1' }
    );
    assert.equal(habitRes.alreadyDone, false);
    const habitDup = await measure(
      'recordActivity (habit idempotent)',
      { preTx: 1, tx: 2, total: 3 },
      KID_AUTH,
      'recordActivity',
      { heroId: 'hero_1', activityType: 'habit', activityId: 'morning_brush', petId: 'pet_1' }
    );
    assert.equal(habitDup.alreadyDone, true);

    async function findPendingRequestId(heroId, taskId) {
      const snap = await rawDb.collection(`households/${CODE}/approval_requests`)
        .where('heroId', '==', heroId)
        .where('taskId', '==', taskId)
        .where('status', '==', 'pending')
        .get();
      assert.ok(snap.size >= 1, `Expected pending approval_request for ${heroId}/${taskId}`);
      return snap.docs[0].id;
    }

    // 3c. recordActivity (approval-gated task for approveTaskPoints)
    const taskRes1 = await measure(
      'recordActivity (task)',
      { preTx: 1, tx: 2, total: 3 },
      KID_AUTH,
      'recordActivity',
      { heroId: 'hero_1', activityType: 'task', activityId: 'clean_room', cycleId: 'task_run_1' }
    );
    assert.equal(taskRes1.alreadyDone, false);
    const reqId1 = await findPendingRequestId('hero_1', 'clean_room');

    // 4. approveTaskPoints (1 pre-tx + 2 tx = 3)
    const approveTaskRes = await measure(
      'approveTaskPoints',
      { preTx: 1, tx: 2, total: 3 },
      PARENT_AUTH,
      'approveTaskPoints',
      { requestId: reqId1 }
    );
    assert.equal(approveTaskRes.alreadyDone, false);

    // Submit another task for rejectTask
    await dispatchLedgerAction(rawDb, KID_AUTH, {
      action: 'recordActivity',
      code: CODE,
      args: { heroId: 'hero_1', activityType: 'task', activityId: 'clean_room', cycleId: 'task_run_2' }
    }, { nowMs: BASE_NOW });
    const reqId2 = await findPendingRequestId('hero_1', 'clean_room');

    // 5. rejectTask (1 pre-tx + 2 tx = 3)
    const rejectTaskRes = await measure(
      'rejectTask',
      { preTx: 1, tx: 2, total: 3 },
      PARENT_AUTH,
      'rejectTask',
      { requestId: reqId2 }
    );
    assert.equal(rejectTaskRes.alreadyDone, false);

    // 6. requestReward (1 pre-tx + 1 tx = 2)
    const reqReward1 = await measure(
      'requestReward',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'requestReward',
      { heroId: 'hero_1', rewardId: 'ice_cream', requestId: 'rew_req_1' }
    );
    assert.equal(reqReward1.alreadyDone, false);

    // 7. approveReward (1 pre-tx + 2 tx = 3)
    const approveRewardRes = await measure(
      'approveReward',
      { preTx: 1, tx: 2, total: 3 },
      PARENT_AUTH,
      'approveReward',
      { requestId: 'rew_req_1' }
    );
    assert.equal(approveRewardRes.alreadyDone, false);

    // Second reward request for rejectReward
    await dispatchLedgerAction(rawDb, KID_AUTH, {
      action: 'requestReward',
      code: CODE,
      args: { heroId: 'hero_1', rewardId: 'ice_cream', requestId: 'rew_req_2' }
    }, { nowMs: BASE_NOW });

    // 8. rejectReward (1 pre-tx + 2 tx = 3)
    const rejectRewardRes = await measure(
      'rejectReward',
      { preTx: 1, tx: 2, total: 3 },
      PARENT_AUTH,
      'rejectReward',
      { requestId: 'rew_req_2' }
    );
    assert.equal(rejectRewardRes.alreadyDone, false);

    // 9a. purchase (furniture -> 1 pre-tx + 1 tx = 2)
    const purchaseFurn = await measure(
      'purchase (hq_furniture)',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'purchase',
      { heroId: 'hero_1', kind: 'hq_furniture', itemId: 'dino_bed', clientUuid: 'buy_furn_1' }
    );
    assert.equal(purchaseFurn.alreadyDone, false);

    // 9b. purchase (pet with parallel inventory query -> 1 pre-tx + 1 tx = 2)
    const purchasePet = await measure(
      'purchase (pet)',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'purchase',
      { heroId: 'hero_1', kind: 'pet', itemId: 'pet_2', clientUuid: 'buy_pet_1' }
    );
    assert.equal(purchasePet.alreadyDone, false);

    // Purchase consumables for consume & egg_hatch
    await dispatchLedgerAction(rawDb, KID_AUTH, {
      action: 'purchase',
      code: CODE,
      args: { heroId: 'hero_1', kind: 'consumable', itemId: 'pet_treat', clientUuid: 'buy_treat_1' }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(rawDb, KID_AUTH, {
      action: 'purchase',
      code: CODE,
      args: { heroId: 'hero_1', kind: 'consumable', itemId: 'mystery_egg', clientUuid: 'buy_egg_1' }
    }, { nowMs: BASE_NOW });

    // Give extra habitat slots so pet purchases and egg hatches succeed
    await rawDb.doc(`households/${CODE}/inventory/hero_1__extra_slots`).set({
      ownerId: 'hero_1',
      itemId: 'extra_slots',
      kind: 'habitat_slot',
      qty: 30
    });

    // 10a. grantItem (non-parent egg_hatch pet -> 1 pre-tx + 1 tx = 2)
    const grantEggPet = await measure(
      'grantItem (egg_hatch pet)',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'grantItem',
      { heroId: 'hero_1', kind: 'pet', itemId: 'pet_3', reason: 'egg_hatch', eggItemId: 'mystery_egg', uniqueSuffix: 'hatch_1' }
    );
    assert.equal(grantEggPet.alreadyDone, false);

    // 10b. grantItem (parent_gift -> 1 pre-tx + 1 tx = 2)
    const grantParent = await measure(
      'grantItem (parent_gift)',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'grantItem',
      { heroId: 'hero_1', kind: 'badge', itemId: 'star_badge', reason: 'parent_gift', uniqueSuffix: 'gift_1' }
    );
    assert.equal(grantParent.alreadyDone, false);

    // 11. revokeItem (1 pre-tx + 1 tx = 2)
    const revokeRes = await measure(
      'revokeItem',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'revokeItem',
      { heroId: 'hero_1', itemId: 'star_badge', clientUuid: 'rev_1' }
    );
    assert.equal(revokeRes.alreadyDone, false);

    // 12. consume (1 pre-tx + 1 tx = 2)
    const consumeRes = await measure(
      'consume',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'consume',
      { heroId: 'hero_1', itemId: 'pet_treat', clientUuid: 'eat_1' }
    );
    assert.equal(consumeRes.alreadyDone, false);

    // 13. spend (1 pre-tx + 1 tx = 2)
    // First give hero_1 some pet sparks on pet_2 via parent adjust
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'adjust',
      code: CODE,
      args: { heroId: 'hero_1', currency: 'PET_SPARKS', amount: 50, petId: 'pet_2', clientUuid: 'seed_sparks_1', memo: 'seed' }
    }, { nowMs: BASE_NOW });
    const spendRes = await measure(
      'spend',
      { preTx: 1, tx: 1, total: 2 },
      KID_AUTH,
      'spend',
      { heroId: 'hero_1', currency: 'PET_SPARKS', amount: 10, petId: 'pet_2', reason: 'shop_spark_spend', clientUuid: 'spend_1' }
    );
    assert.equal(spendRes.alreadyDone, false);

    // 14. adjust (1 pre-tx + 1 tx = 2)
    const adjustRes = await measure(
      'adjust',
      { preTx: 1, tx: 1, total: 2 },
      PARENT_AUTH,
      'adjust',
      { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 25, clientUuid: 'adj_1', memo: 'bonus' }
    );
    assert.equal(adjustRes.alreadyDone, false);

    // --- Shared transaction helper contract (runIdempotentLedgerTransaction) ---
    const walletDoc = (heroId) => rawDb.doc(`households/${CODE}/wallets/${heroId}`);
    const txnCount = async () => (await rawDb.collection(`households/${CODE}/ledger_transactions`).get()).size;

    // Replays of money moves return the original txnId and never charge or pay twice.
    const replays = [
      ['spend', KID_AUTH, { heroId: 'hero_1', currency: 'PET_SPARKS', amount: 10, petId: 'pet_2', reason: 'shop_spark_spend', clientUuid: 'spend_1' }, spendRes],
      ['adjust', PARENT_AUTH, { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 25, clientUuid: 'adj_1', memo: 'bonus' }, adjustRes],
      ['purchase', KID_AUTH, { heroId: 'hero_1', kind: 'hq_furniture', itemId: 'dino_bed', clientUuid: 'buy_furn_1' }, purchaseFurn],
      ['consume', KID_AUTH, { heroId: 'hero_1', itemId: 'pet_treat', clientUuid: 'eat_1' }, consumeRes]
    ];
    for (const [action, auth, args, firstRes] of replays) {
      const walletBefore = (await walletDoc('hero_1').get()).data();
      const countBefore = await txnCount();
      const again = await measure(`${action} (idempotent retry)`, { preTx: 1, tx: 1, total: 2 }, auth, action, args);
      assert.equal(again.alreadyDone, true, `${action} retry: alreadyDone`);
      assert.equal(again.txnId, firstRes.txnId, `${action} retry: same txnId`);
      assert.equal(again.txnDoc, undefined, `${action} retry: no txnDoc`);
      assert.deepEqual((await walletDoc('hero_1').get()).data(), walletBefore, `${action} retry: wallet unchanged`);
      assert.equal(await txnCount(), countBefore, `${action} retry: no new ledger transaction`);
    }

    // A missing wallet is reported before a missing catalog/inventory doc.
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'purchase', code: CODE, args: { heroId: 'hero_nobody', kind: 'hq_furniture', itemId: 'no_such_item', clientUuid: 'p_missing' } }, { nowMs: BASE_NOW }),
      'not-found', /Wallet not found/, 'purchase: wallet checked before catalog'
    );
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'purchase', code: CODE, args: { heroId: 'hero_1', kind: 'hq_furniture', itemId: 'no_such_item', clientUuid: 'p_missing' } }, { nowMs: BASE_NOW }),
      'not-found', /Catalog item not found/, 'purchase: missing catalog item'
    );
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'requestReward', code: CODE, args: { heroId: 'hero_nobody', rewardId: 'no_such_reward', requestId: 'rr_missing' } }, { nowMs: BASE_NOW }),
      'not-found', /Wallet not found/, 'requestReward: wallet checked before catalog'
    );
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'consume', code: CODE, args: { heroId: 'hero_1', itemId: 'no_such_treat', clientUuid: 'c_missing' } }, { nowMs: BASE_NOW }),
      'not-found', /Consumable not found/, 'consume: missing inventory'
    );

    // A rejected plan surfaces as failed-precondition and writes nothing.
    {
      const walletBefore = (await walletDoc('hero_1').get()).data();
      const countBefore = await txnCount();
      await expectError(
        dispatchLedgerAction(db, KID_AUTH, { action: 'spend', code: CODE, args: { heroId: 'hero_1', currency: 'PET_SPARKS', amount: 99999, petId: 'pet_2', reason: 'shop_spark_spend', clientUuid: 'spend_too_much' } }, { nowMs: BASE_NOW }),
        'failed-precondition', /Not enough Pet Sparks/, 'spend: overdraft rejected'
      );
      assert.deepEqual((await walletDoc('hero_1').get()).data(), walletBefore, 'overdraft: wallet unchanged');
      assert.equal(await txnCount(), countBefore, 'overdraft: no ledger transaction written');
    }

    // --- Error precedence checks: ledgerMode -> members/{uid} -> parent_sessions/{uid} ---
    const hRef = rawDb.collection('households').doc(CODE);
    await hRef.update({ ledgerMode: 'migrating' });
    // Even an outsider without a parent session gets the ledgerMode error first
    await expectError(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: 'adjust', code: CODE, args: { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 1, clientUuid: 'e1' } }, { nowMs: BASE_NOW }),
      'failed-precondition',
      /updating/,
      'ledgerMode checked before membership/parent session (migrating)'
    );
    await hRef.update({ ledgerMode: 'legacy' });
    await expectError(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: 'grantItem', code: CODE, args: { heroId: 'hero_1', kind: 'badge', itemId: 'b', reason: 'parent_gift' } }, { nowMs: BASE_NOW }),
      'failed-precondition',
      /not using the ledger/,
      'ledgerMode checked before membership/parent session (legacy)'
    );
    await hRef.update({ ledgerMode: 'authoritative' });

    // Non-member calling parent-gated action gets membership error before parent session error
    await expectError(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: 'adjust', code: CODE, args: { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 1, clientUuid: 'e2' } }, { nowMs: BASE_NOW }),
      'permission-denied',
      /not a household member/,
      'membership checked before parent session'
    );

    // Member without parent session gets Parent session required
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'grantItem', code: CODE, args: { heroId: 'hero_1', kind: 'badge', itemId: 'b', reason: 'parent_gift' } }, { nowMs: BASE_NOW }),
      'permission-denied',
      /Parent session required/,
      'parent session required for parent_gift'
    );

    // Member with expired parent session gets Parent session expired
    await expectError(
      dispatchLedgerAction(db, PARENT_AUTH, { action: 'adjust', code: CODE, args: { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 1, clientUuid: 'e3' } }, { nowMs: BASE_NOW + 25 * 60 * 1000 }),
      'permission-denied',
      /Parent session expired/,
      'expired parent session rejected'
    );

    // --- Parent unlock & joinHousehold batching regressions ---
    // 1. joinHousehold: 0 pre-tx + 1 tx = 1 wave
    await measure(
      'joinHousehold (existing member)',
      { preTx: 0, tx: 1, total: 1, isMoney: false },
      KID_AUTH,
      'joinHousehold',
      { deviceId: 'kid_tablet', deviceLabel: 'Kid Tablet' },
      BASE_NOW
    );

    // 2. verifyParentPin (anonymous): 1 pre-tx + 1 tx = 2 waves (scrypt runs outside tx), zero households/{code} reads, session written in tx
    const anonPinRes = await measure(
      'verifyParentPin (anonymous)',
      { preTx: 1, tx: 1, total: 2, isMoney: false },
      KID_AUTH,
      'verifyParentPin',
      { pin: '2468' },
      BASE_NOW + 1000
    );
    assert.equal(anonPinRes.unlocked, true);
    if (!BASELINE_MODE) {
      assert.equal(stats.readPaths.includes(`households/${CODE}`), false, 'anonymous verifyParentPin must not read household doc');
      assert.equal(stats.txWritePaths.includes(`households/${CODE}/parent_sessions/${KID_AUTH.uid}`), true, 'verifyParentPin must write parent_sessions inside tx');
      assert.equal(stats.preTxWritePaths.includes(`households/${CODE}/parent_sessions/${KID_AUTH.uid}`), false, 'verifyParentPin must not write parent_sessions outside tx');
    }

    // 3. setParentPin (anonymous with active session): 1 pre-tx + 0 tx = 1 wave, zero household reads, single member read
    await measure(
      'setParentPin (anonymous)',
      { preTx: 1, tx: 0, total: 1, isMoney: false },
      KID_AUTH,
      'setParentPin',
      { newPin: '3579' },
      BASE_NOW + 2000
    );
    if (!BASELINE_MODE) {
      assert.equal(stats.readPaths.includes(`households/${CODE}`), false, 'anonymous setParentPin must not read household doc');
      assert.equal(
        stats.readPaths.filter((p) => p === `households/${CODE}/members/${KID_AUTH.uid}`).length,
        1,
        'setParentPin must read members/{uid} only once'
      );
    }

    // 4. setParentPin (Google parent): 1 pre-tx + 0 tx = 1 wave, single member read
    await measure(
      'setParentPin (google parent)',
      { preTx: 1, tx: 0, total: 1, isMoney: false },
      PARENT_AUTH,
      'setParentPin',
      { newPin: '2468' },
      BASE_NOW + 3000
    );
    if (!BASELINE_MODE) {
      assert.equal(
        stats.readPaths.filter((p) => p === `households/${CODE}/members/${PARENT_AUTH.uid}`).length,
        1,
        'google parent setParentPin must read members/{uid} only once'
      );
    }

    // 5. verifyParentPin error precedence & lockout + Google parent bypass
    await expectError(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: 'abc' } }, { nowMs: BASE_NOW + 3100 }),
      'permission-denied',
      /not a household member/,
      'verifyParentPin: non-member with invalid PIN gets permission-denied before invalid-argument'
    );
    for (let i = 0; i < 5; i++) {
      await expectError(
        dispatchLedgerAction(db, KID_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '0000' } }, { nowMs: BASE_NOW + 3200 + i * 10 }),
        i === 4 ? 'resource-exhausted' : 'permission-denied',
        null,
        `verifyParentPin wrong attempt #${i + 1}`
      );
    }
    await expectError(
      dispatchLedgerAction(db, KID_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '2468' } }, { nowMs: BASE_NOW + 3300 }),
      'resource-exhausted',
      /temporarily locked/,
      'verifyParentPin: anonymous locked out'
    );
    const parentBypassRes = await measure(
      'verifyParentPin (google parent bypass)',
      { preTx: 1, tx: 1, total: 2, isMoney: false },
      PARENT_AUTH,
      'verifyParentPin',
      { pin: '2468' },
      BASE_NOW + 3400
    );
    assert.equal(parentBypassRes.unlocked, true);

    // 6. passkeyAuthFinish: 0 pre-tx + 2 tx = 2 waves, session written in counter tx, locked preserves challenge, clone abort writes no session
    const { Timestamp } = ledgerRequire('firebase-admin/firestore');
    await rawDb.doc(`households/${CODE}/private/passkeys`).set({
      credentials: {
        cred_batch_1: {
          id: 'cred_batch_1',
          publicKey: Buffer.from('pk_batch').toString('base64url'),
          counter: 10,
          label: 'Parent Phone',
          rpId: 'localhost',
          createdAt: new Date(BASE_NOW).toISOString(),
          ownerUid: PARENT_AUTH.uid
        }
      },
      failedAttempts: 0,
      lockedUntil: null
    });
    await rawDb.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).set({
      challenge: 'batch_chal_1',
      kind: 'authenticate',
      rpId: 'localhost',
      expiresAt: Timestamp.fromMillis(BASE_NOW + 10 * 60 * 1000)
    });

    await expectError(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: 'passkeyAuthFinish', code: CODE, args: {} }, { nowMs: BASE_NOW + 3500 }),
      'permission-denied',
      /not a household member/,
      'passkeyAuthFinish: non-member with invalid args gets permission-denied before invalid-argument'
    );

    const pkRes = await measure(
      'passkeyAuthFinish',
      { preTx: 0, tx: 2, total: 2, isMoney: false },
      PARENT_AUTH,
      'passkeyAuthFinish',
      { rpId: 'localhost', origin: 'http://localhost', response: { id: 'cred_batch_1', response: {} } },
      BASE_NOW + 3600,
      { verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 11 } }) }
    );
    assert.equal(pkRes.unlocked, true);
    if (!BASELINE_MODE) {
      assert.equal(stats.txWritePaths.includes(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`), true, 'passkeyAuthFinish must write parent_sessions inside counter tx');
      assert.equal(stats.preTxWritePaths.includes(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`), false, 'passkeyAuthFinish must not write parent_sessions outside tx');
    }

    // Locked passkey must not consume pending challenge
    await rawDb.doc(`households/${CODE}/private/passkeys`).update({
      lockedUntil: Timestamp.fromMillis(BASE_NOW + 20 * 60 * 1000)
    });
    await rawDb.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).set({
      challenge: 'batch_chal_locked',
      kind: 'authenticate',
      rpId: 'localhost',
      expiresAt: Timestamp.fromMillis(BASE_NOW + 10 * 60 * 1000)
    });
    await expectError(
      dispatchLedgerAction(
        db,
        PARENT_AUTH,
        { action: 'passkeyAuthFinish', code: CODE, args: { rpId: 'localhost', origin: 'http://localhost', response: { id: 'cred_batch_1', response: {} } } },
        { nowMs: BASE_NOW + 3700 }
      ),
      'resource-exhausted',
      /temporarily locked/,
      'passkeyAuthFinish: locked account rejected'
    );
    assert.equal(
      (await rawDb.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).get()).exists,
      true,
      'passkeyAuthFinish: locked account must not consume pending challenge'
    );

    // Clone counter abort inside counter tx must not issue parent session
    await rawDb.doc(`households/${CODE}/private/passkeys`).update({ lockedUntil: null });
    await rawDb.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).delete();
    await expectError(
      dispatchLedgerAction(
        db,
        PARENT_AUTH,
        { action: 'passkeyAuthFinish', code: CODE, args: { rpId: 'localhost', origin: 'http://localhost', response: { id: 'cred_batch_1', response: {} } } },
        {
          nowMs: BASE_NOW + 3800,
          verifyPasskeyAuth: async () => {
            await rawDb.doc(`households/${CODE}/private/passkeys`).update({
              'credentials.cred_batch_1.counter': 50
            });
            return { verified: true, authenticationInfo: { newCounter: 12 } };
          }
        }
      ),
      'permission-denied',
      /possible clone/,
      'passkeyAuthFinish: concurrent clone counter rejected'
    );
    assert.equal(
      (await rawDb.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).get()).exists,
      false,
      'passkeyAuthFinish: aborted clone tx must not write parent_sessions'
    );

    // Restore parent session for optional benchmark section
    await dispatchLedgerAction(rawDb, PARENT_AUTH, {
      action: 'verifyParentPin',
      code: CODE,
      args: { pin: '2468' }
    }, { nowMs: BASE_NOW });

    // Print wave summary table
    console.log('\n📊 Read Round-Trip Wave Counts:');
    console.table(recorded.map((r) => ({
      Action: r.label,
      PreTx: r.preTxWaves,
      Tx: r.txWaves,
      Total: r.totalWaves,
      ReadAfterWrite: r.readAfterWrite
    })));

    // --- Optional latency benchmark (real emulator + simulated 25ms REST RTT) ---
    if (BENCHMARK_MODE) {
      const RTT_MS = 25;
      const benchResults = [];
      const memBeforeMb = process.memoryUsage().rss / (1024 * 1024);

      async function benchAction(name, { prepare, runAction, cleanup }, iterations = 3) {
        const realTimes = [];
        const simTimes = [];
        let hhBytes = 0;
        for (let i = 0; i < iterations; i++) {
          const ctxReal = prepare ? await prepare(`real_${i}`) : undefined;
          const { db: realDb, stats: realStats } = createInstrumentedDb(rawDb, { simulatedRttMs: 0 });
          const t0 = performance.now();
          await runAction(realDb, `real_${i}`, ctxReal);
          realTimes.push(performance.now() - t0);
          hhBytes = realStats.householdSnapBytes;
          if (cleanup) await cleanup(`real_${i}`, ctxReal);

          const ctxSim = prepare ? await prepare(`sim_${i}`) : undefined;
          const { db: simDb } = createInstrumentedDb(rawDb, { simulatedRttMs: RTT_MS });
          const t1 = performance.now();
          await runAction(simDb, `sim_${i}`, ctxSim);
          simTimes.push(performance.now() - t1);
          if (cleanup) await cleanup(`sim_${i}`, ctxSim);
        }
        const avg = (arr) => Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));
        benchResults.push({
          Action: name,
          HouseholdSnapBytes: hhBytes,
          EmulatorAvgMs: avg(realTimes),
          SimulatedRest25msRttAvgMs: avg(simTimes)
        });
      }

      // Give hero_1 plenty of coins and eggs for benchmark iterations
      await dispatchLedgerAction(rawDb, PARENT_AUTH, {
        action: 'adjust',
        code: CODE,
        args: { heroId: 'hero_1', currency: 'HABIT_TOKENS', amount: 5000, clientUuid: 'bench_coins' }
      }, { nowMs: BASE_NOW });
      for (let i = 0; i < 6; i++) {
        await dispatchLedgerAction(rawDb, KID_AUTH, {
          action: 'purchase',
          code: CODE,
          args: { heroId: 'hero_1', kind: 'consumable', itemId: 'mystery_egg', clientUuid: `bench_egg_buy_${i}` }
        }, { nowMs: BASE_NOW });
      }
      // Seed catalog items for unique pet/furniture benchmark iterations
      for (let i = 0; i < 6; i++) {
        await dispatchLedgerAction(rawDb, PARENT_AUTH, {
          action: 'upsertCatalog',
          code: CODE,
          args: { kind: 'pet', itemId: `bench_pet_${i}`, title: `Bench Pet ${i}`, costCoins: 10 }
        }, { nowMs: BASE_NOW });
      }
      // Give extra habitat slots so pet purchases/hatches succeed across iterations
      await rawDb.doc(`households/${CODE}/inventory/hero_1__extra_slots`).set({
        ownerId: 'hero_1',
        itemId: 'extra_slots',
        kind: 'habitat_slot',
        qty: 30
      });

      let benchIdx = 0;
      await benchAction('recordActivity (task)', {
        runAction: async (targetDb, tag) => {
          benchIdx += 1;
          await dispatchLedgerAction(targetDb, KID_AUTH, {
            action: 'recordActivity',
            code: CODE,
            args: { heroId: 'hero_1', activityType: 'task', activityId: 'clean_room', cycleId: `bench_task_${tag}_${benchIdx}` }
          }, { nowMs: BASE_NOW });
        },
        cleanup: async () => {
          const lockSnap = await rawDb.doc(`households/${CODE}/activity_locks/hero_1__clean_room`).get();
          if (lockSnap.exists && lockSnap.data()?.requestId) {
            await dispatchLedgerAction(rawDb, PARENT_AUTH, {
              action: 'rejectTask',
              code: CODE,
              args: { requestId: lockSnap.data().requestId }
            }, { nowMs: BASE_NOW });
          }
        }
      });

      let buyIdx = 0;
      await benchAction('purchase (pet)', {
        runAction: async (targetDb, tag) => {
          const idx = buyIdx++;
          await dispatchLedgerAction(targetDb, KID_AUTH, {
            action: 'purchase',
            code: CODE,
            args: { heroId: 'hero_1', kind: 'pet', itemId: `bench_pet_${idx}`, clientUuid: `bench_buy_${tag}_${idx}` }
          }, { nowMs: BASE_NOW });
        }
      });

      let hatchIdx = 0;
      await benchAction('grantItem (egg_hatch pet)', {
        runAction: async (targetDb, tag) => {
          const idx = hatchIdx++;
          await dispatchLedgerAction(targetDb, KID_AUTH, {
            action: 'grantItem',
            code: CODE,
            args: {
              heroId: 'hero_1',
              kind: 'pet',
              itemId: `hatched_pet_${tag}_${idx}`,
              reason: 'egg_hatch',
              eggItemId: 'mystery_egg',
              uniqueSuffix: `bench_hatch_${tag}_${idx}`
            }
          }, { nowMs: BASE_NOW });
        }
      });

      let rejIdx = 0;
      await benchAction('rejectTask', {
        prepare: async (tag) => {
          const idx = rejIdx++;
          await dispatchLedgerAction(rawDb, KID_AUTH, {
            action: 'recordActivity',
            code: CODE,
            args: { heroId: 'hero_1', activityType: 'task', activityId: 'clean_room', cycleId: `bench_rej_${tag}_${idx}` }
          }, { nowMs: BASE_NOW });
          return findPendingRequestId('hero_1', 'clean_room');
        },
        runAction: async (targetDb, _tag, requestId) => {
          await dispatchLedgerAction(targetDb, PARENT_AUTH, {
            action: 'rejectTask',
            code: CODE,
            args: { requestId }
          }, { nowMs: BASE_NOW });
        }
      });

      await benchAction('verifyParentPin (anonymous)', {
        runAction: async (targetDb) => {
          await dispatchLedgerAction(targetDb, KID_AUTH, {
            action: 'verifyParentPin',
            code: CODE,
            args: { pin: '2468' }
          }, { nowMs: BASE_NOW });
        }
      });

      await benchAction('setParentPin (google parent)', {
        runAction: async (targetDb) => {
          await dispatchLedgerAction(targetDb, PARENT_AUTH, {
            action: 'setParentPin',
            code: CODE,
            args: { newPin: '2468' }
          }, { nowMs: BASE_NOW });
        }
      });

      const memAfterMb = process.memoryUsage().rss / (1024 * 1024);
      console.log('\n⏱️  Latency Benchmark (avg over 3 runs):');
      console.table(benchResults);
      console.log(`   Process RSS delta (benchmark): ${memBeforeMb.toFixed(1)}MiB -> ${memAfterMb.toFixed(1)}MiB (delta ${(memAfterMb - memBeforeMb).toFixed(1)}MiB)`);
    }

    console.log('✅ Ledger read-batching verification completed.');
  } finally {
    await deleteApp(adminApp);
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Ledger read-batching verification failed:', err);
  process.exit(1);
});
