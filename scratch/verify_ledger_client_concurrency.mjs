/**
 * scratch/verify_ledger_client_concurrency.mjs
 *
 * Offline unit tests + simulated Firestore transaction contention harness for:
 *  - Per-hero FIFO serialization in ledgerClient.run()
 *  - Bounded global concurrency across distinct heroes
 *  - Slot release on rejection, timeout, and outbox network-error queuing
 *  - Non-blocking execution of unrelated non-money auth actions
 *  - Hero queueKey propagation in approveParentRequest / rejectParentRequest
 *  - Promise.allSettled partial-failure handling without shadow.revert() in
 *    approveAllPendingRequests, clearAllPendingApprovals, checkHQMilestoneUnlocks,
 *    publishCustomAIFurniture, addCustomAIPet, deleteCustomAIFurniture, deleteCustomAIFood
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { ledgerClient, DEFAULT_MAX_CONCURRENT_LEDGER_CALLS } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

console.log('🧪 Running ledgerClient concurrency & bulk settlement tests...');

// ============================================================================
// 1. 10 concurrent calls for the same heroId execute strictly sequentially
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');

  let inFlight = 0;
  let peakInFlight = 0;
  const startedOrder = [];
  const finishedOrder = [];

  ledgerClient.setCallableForTest(async (payload) => {
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    startedOrder.push(payload.args.seq);
    // Vary latency so an unserialized Promise.all would complete out of order
    await sleep(5 + ((10 - payload.args.seq) % 4) * 3);
    finishedOrder.push(payload.args.seq);
    inFlight -= 1;
    return { ok: true, seq: payload.args.seq };
  });

  const calls = Array.from({ length: 10 }, (_, idx) =>
    ledgerClient.run('grantItem', { heroId: 'hero_1', seq: idx + 1 }, { queueOnNetworkError: false })
  );
  const results = await Promise.all(calls);

  assert.equal(peakInFlight, 1, `Expected peak per-hero concurrency of 1, got ${peakInFlight}`);
  assert.deepEqual(startedOrder, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'Same-hero calls must start in FIFO order');
  assert.deepEqual(finishedOrder, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'Same-hero calls must finish in FIFO order');
  assert.equal(results.length, 10);
  assert.equal(results[9].seq, 10);
  console.log('  ✅ 1. 10 concurrent calls for one heroId execute strictly sequentially (peak=1)');
}

// ============================================================================
// 2. Explicit queueKey serializes calls without args.heroId
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');

  let inFlight = 0;
  let peakInFlight = 0;
  const order = [];

  ledgerClient.setCallableForTest(async (payload) => {
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    order.push(payload.args.requestId);
    await sleep(4);
    inFlight -= 1;
    return { ok: true, requestId: payload.args.requestId };
  });

  const calls = Array.from({ length: 10 }, (_, idx) =>
    ledgerClient.run(
      'approveTaskPoints',
      { requestId: `req_${idx + 1}` },
      { queueOnNetworkError: false, queueKey: 'hero_explicit' }
    )
  );
  await Promise.all(calls);

  assert.equal(peakInFlight, 1, `Expected peak concurrency of 1 for explicit queueKey, got ${peakInFlight}`);
  assert.deepEqual(order, Array.from({ length: 10 }, (_, i) => `req_${i + 1}`));
  console.log('  ✅ 2. 10 concurrent calls sharing explicit queueKey execute strictly sequentially (peak=1)');
}

// ============================================================================
// 3. 6 distinct heroes never exceed the configured global concurrency cap
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');
  const cap = ledgerClient.getMaxConcurrentCalls();
  assert.equal(cap, DEFAULT_MAX_CONCURRENT_LEDGER_CALLS);
  assert.ok(cap >= 3 && cap <= 4, `Expected global concurrency cap of 3 or 4, got ${cap}`);

  let globalInFlight = 0;
  let peakGlobalInFlight = 0;
  const perHeroInFlight = new Map();
  const peakPerHero = new Map();

  ledgerClient.setCallableForTest(async (payload) => {
    const hid = payload.args.heroId;
    globalInFlight += 1;
    peakGlobalInFlight = Math.max(peakGlobalInFlight, globalInFlight);
    const cur = (perHeroInFlight.get(hid) || 0) + 1;
    perHeroInFlight.set(hid, cur);
    peakPerHero.set(hid, Math.max(peakPerHero.get(hid) || 0, cur));

    await sleep(15);

    perHeroInFlight.set(hid, perHeroInFlight.get(hid) - 1);
    globalInFlight -= 1;
    return { ok: true, heroId: hid, seq: payload.args.seq };
  });

  const heroes = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
  const calls = [];
  for (let seq = 1; seq <= 2; seq++) {
    for (const hid of heroes) {
      calls.push(ledgerClient.run('recordActivity', { heroId: hid, seq }, { queueOnNetworkError: false }));
    }
  }
  const results = await Promise.all(calls);

  assert.equal(results.length, 12);
  assert.equal(peakGlobalInFlight, cap, `Expected peak global concurrency to hit cap ${cap}, got ${peakGlobalInFlight}`);
  for (const hid of heroes) {
    assert.equal(peakPerHero.get(hid), 1, `Expected peak concurrency 1 for ${hid}, got ${peakPerHero.get(hid)}`);
  }
  console.log(`  ✅ 3. 6 distinct heroes bounded at global cap=${cap} with per-hero peak=1`);
}

// ============================================================================
// 4. Rejection and timeout on call 2 of 5 release lane so calls 3..5 continue
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');

  const runErrors = [];
  ledgerClient.onRunError((evt) => runErrors.push(evt));

  const executed = [];
  ledgerClient.setCallableForTest(async (payload) => {
    const seq = payload.args.seq;
    executed.push(seq);
    await sleep(4);
    if (seq === 2) {
      const err = new Error('Insufficient balance');
      err.code = 'failed-precondition';
      throw err;
    }
    return { ok: true, seq };
  });

  const settled = await Promise.allSettled(
    [1, 2, 3, 4, 5].map((seq) =>
      ledgerClient.run('purchase', { heroId: 'hero_err', seq }, { queueOnNetworkError: false })
    )
  );

  assert.deepEqual(executed, [1, 2, 3, 4, 5], 'Calls 3..5 must execute after call 2 rejects');
  assert.equal(settled[0].status, 'fulfilled');
  assert.equal(settled[1].status, 'rejected');
  assert.equal(settled[2].status, 'fulfilled');
  assert.equal(settled[3].status, 'fulfilled');
  assert.equal(settled[4].status, 'fulfilled');
  assert.equal(runErrors.length, 1, 'onRunError callback still fires for rejected call');

  // Timeout on call 2 of 5
  const timeoutExecuted = [];
  ledgerClient.setCallableForTest(async (payload) => {
    const seq = payload.args.seq;
    timeoutExecuted.push(seq);
    if (seq === 2) {
      await sleep(120);
      return { ok: true, seq };
    }
    await sleep(4);
    return { ok: true, seq };
  });

  const timeoutSettled = await Promise.allSettled(
    [1, 2, 3, 4, 5].map((seq) =>
      ledgerClient.run('purchase', { heroId: 'hero_timeout', seq }, {
        queueOnNetworkError: false,
        timeoutMs: seq === 2 ? 20 : 500
      })
    )
  );

  assert.deepEqual(timeoutExecuted, [1, 2, 3, 4, 5], 'Calls 3..5 must execute after call 2 times out');
  assert.equal(timeoutSettled[1].status, 'rejected');
  assert.equal(timeoutSettled[1].reason?.code, 'deadline-exceeded');
  assert.equal(timeoutSettled[2].status, 'fulfilled');
  assert.equal(timeoutSettled[3].status, 'fulfilled');
  assert.equal(timeoutSettled[4].status, 'fulfilled');

  // Network error + idemId queues to outbox and releases lane
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.args.seq === 1) {
      const err = new Error('Network unavailable');
      err.code = 'unavailable';
      throw err;
    }
    return { ok: true, seq: payload.args.seq };
  });
  const [netRes1, netRes2] = await Promise.all([
    ledgerClient.run('grantItem', { heroId: 'hero_net', seq: 1 }, { idemId: 'idem_net_1' }),
    ledgerClient.run('grantItem', { heroId: 'hero_net', seq: 2 }, { idemId: 'idem_net_2' })
  ]);
  assert.deepEqual(netRes1, { queued: true, idemId: 'idem_net_1' }, 'Network error preserves outbox return shape');
  assert.deepEqual(netRes2, { ok: true, seq: 2 }, 'Queued outbox error releases lane for next call');
  assert.equal(ledgerClient.readOutbox().length, 1);

  // The ledger reports a lock timeout as `unavailable`: the purchase waits in the outbox,
  // survives another busy answer, and is then sent again with the same clientUuid.
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');
  const sentUuids = [];
  ledgerClient.setCallableForTest(async (payload) => {
    sentUuids.push(payload.args.clientUuid);
    if (sentUuids.length < 3) {
      const err = new Error('The ledger is busy right now. Please try again.');
      err.code = 'functions/unavailable';
      throw err;
    }
    return { alreadyDone: false };
  });
  const busyRes = await ledgerClient.run('purchase', { heroId: 'hero_busy', clientUuid: 'buy_1' }, { idemId: 'buy_1' });
  assert.deepEqual(busyRes, { queued: true, idemId: 'buy_1' }, 'A busy ledger queues the purchase instead of failing it');
  assert.equal((await ledgerClient.flushOutbox()).remaining, 1, 'A queued purchase is kept while the ledger is busy');
  assert.deepEqual(await ledgerClient.flushOutbox(), { flushed: 1, remaining: 0, expired: 0 });
  assert.deepEqual(sentUuids, ['buy_1', 'buy_1', 'buy_1']);

  // A purchase queued while a flush is still waiting on the server must not be lost.
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');
  const busy = () => Object.assign(new Error('The ledger is busy right now. Please try again.'), { code: 'functions/unavailable' });
  ledgerClient.setCallableForTest(async () => { throw busy(); });
  await ledgerClient.run('purchase', { heroId: 'hero_busy', clientUuid: 'buy_a' }, { idemId: 'buy_a' });
  const flushGate = createDeferred();
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.args.clientUuid === 'buy_b') throw busy();
    await flushGate.promise;
    return { alreadyDone: false };
  });
  const flushing = ledgerClient.flushOutbox();
  await ledgerClient.run('purchase', { heroId: 'hero_busy', clientUuid: 'buy_b' }, { idemId: 'buy_b' });
  flushGate.resolve();
  assert.deepEqual(await flushing, { flushed: 1, remaining: 1, expired: 0 });
  assert.deepEqual(ledgerClient.readOutbox().map((e) => e.idemId), ['buy_b'], 'the flush keeps what was queued while it ran');
  console.log('  ✅ 4. Rejections, timeouts, and outbox-queued network errors release lane & slot');
}

// ============================================================================
// 5. Unrelated non-money auth actions are not blocked behind hero money queues
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');

  const gates = new Map();
  let authCompletedWhileHeroBusy = false;

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'verifyParentPin' || payload.action === 'joinHousehold') {
      return { ok: true, action: payload.action };
    }
    const gate = createDeferred();
    gates.set(payload.args.heroId, gate);
    await gate.promise;
    return { ok: true, heroId: payload.args.heroId };
  });

  // Saturate all 4 global hero slots
  const heroCalls = ['h1', 'h2', 'h3', 'h4'].map((hid) =>
    ledgerClient.run('recordActivity', { heroId: hid }, { queueOnNetworkError: false })
  );
  assert.equal(gates.size, 4, 'All 4 hero slots should be occupied');

  // Non-money auth calls must resolve immediately without waiting for any hero slot
  const pinRes = await ledgerClient.run('verifyParentPin', { pin: '2580' }, { queueOnNetworkError: false });
  const joinRes = await ledgerClient.run('joinHousehold', { deviceId: 'dev_1' }, { queueOnNetworkError: false });
  assert.equal(pinRes.ok, true);
  assert.equal(joinRes.ok, true);
  authCompletedWhileHeroBusy = gates.size === 4;
  assert.equal(authCompletedWhileHeroBusy, true, 'Auth actions must complete while all hero slots are busy');

  for (const gate of gates.values()) gate.resolve();
  await Promise.all(heroCalls);
  console.log('  ✅ 5. Non-money auth actions bypass hero money queues');
}

// ============================================================================
// 6. ledgerStoreBridge bulk approval / clear-all / milestone / gift / delete
// ============================================================================
{
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('CONC01');
  walletService.setLedgerMode('authoritative');

  const createMockStore = () => {
    const heroes = [
      { id: 'hero_1', name: 'Ava', coins: 100, points: 50, xp: 0, level: 1, inventory: [] },
      { id: 'hero_2', name: 'Leo', coins: 100, points: 50, xp: 0, level: 1, inventory: [] }
    ];
    const mock = {
      state: {
        household: { syncCode: 'CONC01' },
        heroes,
        selectedHero: heroes[0],
        pendingApprovals: [],
        taskCompletionLogs: [],
        habitIslands: [],
        taskForest: [],
        heroHQ: { unlockedFurnitureIds: ['starter_chair'], equippedFurniture: {} },
        pets: [],
        customAIFurniture: [],
        customAIFood: []
      },
      saveCalls: 0,
      notifyCalls: 0,
      getSelectedHero() { return this.state.selectedHero; },
      saveState() { this.saveCalls += 1; },
      notify() { this.notifyCalls += 1; },
      approveParentRequest(reqId) {
        const idx = this.state.pendingApprovals.findIndex((r) => r.id === reqId);
        if (idx !== -1) this.state.pendingApprovals.splice(idx, 1);
      },
      rejectParentRequest(reqId) {
        const idx = this.state.pendingApprovals.findIndex((r) => r.id === reqId);
        if (idx !== -1) this.state.pendingApprovals.splice(idx, 1);
      },
      approveAllPendingRequests() {
        for (const req of [...this.state.pendingApprovals]) this.approveParentRequest(req.id);
      },
      clearAllPendingApprovals() {
        this.state.pendingApprovals = [];
      },
      checkHQMilestoneUnlocks() {
        const toAdd = ['trophy_1', 'trophy_2', 'trophy_3', 'trophy_4'];
        this.state.heroHQ.unlockedFurnitureIds = [
          ...this.state.heroHQ.unlockedFurnitureIds,
          ...toAdd
        ];
        return toAdd;
      },
      publishCustomAIFurniture(item) {
        this.state.customAIFurniture.push(item);
        return item;
      },
      addCustomAIPet(petConfig) {
        this.state.pets.push(petConfig);
        return petConfig;
      },
      deleteCustomAIFurniture(id) {
        this.state.customAIFurniture = this.state.customAIFurniture.filter((f) => f.id !== id);
        return true;
      },
      deleteCustomAIFood(id) {
        this.state.customAIFood = this.state.customAIFood.filter((f) => f.id !== id);
        return true;
      }
    };
    attachLedgerBridge(mock);
    return mock;
  };

  // 6a. approveAllPendingRequests: per-hero serialization + partial failure does NOT revert
  {
    const mock = createMockStore();
    const approvals = [
      { id: 'r1', requestId: 'r1', heroId: 'hero_1', kind: 'task_points', status: 'pending' },
      { id: 'r2', requestId: 'r2', heroId: 'hero_1', kind: 'task_points', status: 'pending' },
      { id: 'r3', requestId: 'r3', heroId: 'hero_1', kind: 'reward', holdId: 'h3', status: 'pending' },
      { id: 'r4', requestId: 'r4', heroId: 'hero_1', kind: 'task_points', status: 'pending' }
    ];
    mock.state.pendingApprovals = approvals.map((a) => ({ ...a }));
    walletService._injectSnapshotForTest({
      wallets: {
        hero_1: { heroId: 'hero_1', balances: { GOLD_POINTS: 50, HABIT_TOKENS: 100, HERO_XP: 0 }, held: { GOLD_POINTS: 0 }, pets: {} },
        hero_2: { heroId: 'hero_2', balances: { GOLD_POINTS: 50, HABIT_TOKENS: 100, HERO_XP: 0 }, held: { GOLD_POINTS: 0 }, pets: {} }
      },
      approvals,
      inventory: []
    });
    mock.notifyCalls = 0;

    let inFlight = 0;
    let peakInFlight = 0;
    const seen = [];
    ledgerClient.setCallableForTest(async (payload) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      seen.push(`${payload.action}:${payload.args.requestId}`);
      await sleep(5);
      inFlight -= 1;
      if (payload.args.requestId === 'r2') {
        const err = new Error('Already processed');
        err.code = 'failed-precondition';
        throw err;
      }
      return { ok: true, requestId: payload.args.requestId };
    });

    const settled = await mock.approveAllPendingRequests();
    assert.equal(peakInFlight, 1, `Expected same-hero approveAll peak concurrency 1, got ${peakInFlight}`);
    assert.deepEqual(seen, [
      'approveTaskPoints:r1',
      'approveTaskPoints:r2',
      'approveReward:r3',
      'approveTaskPoints:r4'
    ]);
    assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 3);
    assert.equal(settled.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(mock.state.pendingApprovals.length, 0, 'Partial failure must NOT call shadow.revert() and restore sibling approvals');
    assert.equal(mock.notifyCalls, 0, 'Partial failure must not trigger revert notify()');
  }

  // 6b. clearAllPendingApprovals: per-hero serialization + partial failure does NOT revert
  {
    const mock = createMockStore();
    const approvals = [
      { id: 'c1', requestId: 'c1', heroId: 'hero_1', kind: 'task_points', status: 'pending' },
      { id: 'c2', requestId: 'c2', heroId: 'hero_1', kind: 'reward', holdId: 'hc2', status: 'pending' },
      { id: 'c3', requestId: 'c3', heroId: 'hero_1', kind: 'task_points', status: 'pending' }
    ];
    mock.state.pendingApprovals = approvals.map((a) => ({ ...a }));
    walletService._injectSnapshotForTest({ approvals });

    let inFlight = 0;
    let peakInFlight = 0;
    const seen = [];
    ledgerClient.setCallableForTest(async (payload) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      seen.push(`${payload.action}:${payload.args.requestId}`);
      await sleep(5);
      inFlight -= 1;
      if (payload.args.requestId === 'c2') {
        const err = new Error('Hold missing');
        err.code = 'failed-precondition';
        throw err;
      }
      return { ok: true, requestId: payload.args.requestId };
    });

    const settled = await mock.clearAllPendingApprovals();
    assert.equal(peakInFlight, 1, `Expected same-hero clearAll peak concurrency 1, got ${peakInFlight}`);
    assert.deepEqual(seen, ['rejectTask:c1', 'rejectReward:c2', 'rejectTask:c3']);
    assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 2);
    assert.equal(settled.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(mock.state.pendingApprovals.length, 0, 'Partial failure in clearAllPendingApprovals must NOT call shadow.revert()');
  }

  // 6c. checkHQMilestoneUnlocks: sequential per-hero + partial failure does NOT revert
  {
    const mock = createMockStore();
    let inFlight = 0;
    let peakInFlight = 0;
    const granted = [];

    ledgerClient.setCallableForTest(async (payload) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      granted.push(payload.args.itemId);
      await sleep(4);
      inFlight -= 1;
      if (payload.args.itemId === 'trophy_2') {
        const err = new Error('Transient server failure');
        err.code = 'internal';
        throw err;
      }
      return { ok: true, itemId: payload.args.itemId };
    });

    mock.checkHQMilestoneUnlocks();
    const res = await mock.__lastLedgerOp;
    assert.equal(peakInFlight, 1, `Expected checkHQMilestoneUnlocks peak concurrency 1, got ${peakInFlight}`);
    assert.deepEqual(granted, ['trophy_1', 'trophy_2', 'trophy_3', 'trophy_4']);
    assert.equal(res.filter((r) => r.status === 'fulfilled').length, 3);
    assert.equal(res.filter((r) => r.status === 'rejected').length, 1);
    assert.ok(
      mock.state.heroHQ.unlockedFurnitureIds.includes('trophy_1') &&
      mock.state.heroHQ.unlockedFurnitureIds.includes('trophy_3') &&
      mock.state.heroHQ.unlockedFurnitureIds.includes('trophy_4'),
      'Partial failure in checkHQMilestoneUnlocks must NOT revert unlockedFurnitureIds via shadow.revert()'
    );
    assert.equal(mock.notifyCalls, 0);

    // When ALL milestone grants fail, shadow.revert() SHOULD run
    const mockAllFail = createMockStore();
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('All grants rejected');
      err.code = 'permission-denied';
      throw err;
    });
    mockAllFail.checkHQMilestoneUnlocks();
    let rejectedAll = false;
    try {
      await mockAllFail.__lastLedgerOp;
    } catch {
      rejectedAll = true;
    }
    assert.equal(rejectedAll, true, 'All-failed milestone batch should reject and revert shadow');
    assert.equal(
      mockAllFail.state.heroHQ.unlockedFurnitureIds.some((id) => id.startsWith('trophy_')),
      false,
      'All-failed batch reverts heroHQ milestone unlocks'
    );
    assert.equal(mockAllFail.notifyCalls, 1, 'All-failed batch triggers revert notify()');
  }

  // 6d. publishCustomAIFurniture, addCustomAIPet, deleteCustomAIFurniture, deleteCustomAIFood
  {
    const mock = createMockStore();
    ledgerClient.setCallableForTest(async (payload) => {
      await sleep(3);
      if (payload.args.heroId === 'hero_2') {
        const err = new Error('Hero 2 failed');
        err.code = 'internal';
        throw err;
      }
      return { ok: true, heroId: payload.args.heroId };
    });

    mock.publishCustomAIFurniture({ id: 'custom_sofa', name: 'Sofa', deliveryMethod: 'instant_gift', targetChildProfile: 'all' });
    const furnRes = await mock.__lastLedgerOp;
    assert.equal(furnRes.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(furnRes.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(mock.notifyCalls, 0, 'publishCustomAIFurniture partial failure must not call shadow.revert()');

    mock.addCustomAIPet({ id: 'custom_dragon', name: 'Ember', targetChildProfile: 'all' }, 'instant');
    const petRes = await mock.__lastLedgerOp;
    assert.equal(petRes.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(petRes.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(mock.notifyCalls, 0, 'addCustomAIPet partial failure must not call shadow.revert()');

    mock.deleteCustomAIFurniture('custom_sofa');
    const delFurnRes = await mock.__lastLedgerOp;
    assert.equal(delFurnRes.length, 1, 'kids keep what they have: only the catalog entry is switched off');
    assert.equal(mock.notifyCalls, 0, 'deleteCustomAIFurniture partial failure must not call shadow.revert()');

    mock.deleteCustomAIFood('custom_snack');
    const delFoodRes = await mock.__lastLedgerOp;
    assert.equal(delFoodRes.length, 1);
    assert.equal(mock.notifyCalls, 0, 'deleteCustomAIFood partial failure must not call shadow.revert()');
  }

  walletService.setLedgerMode('legacy');
  walletService._injectSnapshotForTest({ approvals: [] });
  console.log('  ✅ 6. ledgerStoreBridge bulk methods settle per-item without reverting sibling work');
}

// ============================================================================
// 7. Before-and-after contention harness (10-item bulk approval burst on 1 hero)
// ============================================================================
{
  async function runWalletBurstSimulation({ serializePerHero }) {
    ledgerClient._resetForTest();
    ledgerClient.setActiveHouseholdCode('CONC01');

    // Simulated Firestore wallet doc with optimistic concurrency version checking
    // (mirrors db.runTransaction on households/{code}/wallets/{heroId})
    let walletVersion = 0;
    let activeWalletTx = 0;
    let maxConcurrentWalletWrites = 0;
    let txRetries = 0;

    async function simulatedWalletTransaction() {
      for (let attempt = 0; attempt < 15; attempt++) {
        activeWalletTx += 1;
        maxConcurrentWalletWrites = Math.max(maxConcurrentWalletWrites, activeWalletTx);
        const readVersion = walletVersion;
        // Simulated Firestore read + write RTT
        await sleep(6);
        activeWalletTx -= 1;

        if (walletVersion === readVersion) {
          walletVersion += 1;
          return { ok: true, version: walletVersion };
        }
        // Optimistic concurrency collision -> transaction retry with backoff
        txRetries += 1;
        await sleep(8 + attempt * 4);
      }
      const err = new Error('ABORTED: Too much contention on wallet document');
      err.code = 'aborted';
      throw err;
    }

    ledgerClient.setCallableForTest(async () => simulatedWalletTransaction());

    const start = performance.now();
    const promises = Array.from({ length: 10 }, (_, idx) =>
      ledgerClient.run(
        'approveTaskPoints',
        { requestId: `burst_req_${idx + 1}` },
        {
          queueOnNetworkError: false,
          queueKey: serializePerHero ? 'hero_1' : false
        }
      )
    );
    await Promise.all(promises);
    const elapsedMs = Math.round(performance.now() - start);
    return { walletVersion, maxConcurrentWalletWrites, txRetries, elapsedMs };
  }

  const before = await runWalletBurstSimulation({ serializePerHero: false });
  const after = await runWalletBurstSimulation({ serializePerHero: true });

  assert.ok(before.maxConcurrentWalletWrites > 1, `Expected unbounded burst to overlap (>1), got ${before.maxConcurrentWalletWrites}`);
  assert.ok(before.txRetries > 0, `Expected unbounded burst to trigger transaction retries (>0), got ${before.txRetries}`);

  assert.equal(after.maxConcurrentWalletWrites, 1, `Expected serialized burst max overlap 1, got ${after.maxConcurrentWalletWrites}`);
  assert.equal(after.txRetries, 0, `Expected serialized burst retries 0, got ${after.txRetries}`);
  assert.equal(after.walletVersion, 10, 'All 10 approvals committed cleanly');

  console.log(
    `  ✅ 7. 10-item bulk burst benchmark: before(overlap=${before.maxConcurrentWalletWrites}, retries=${before.txRetries}, ${before.elapsedMs}ms) -> after(overlap=${after.maxConcurrentWalletWrites}, retries=${after.txRetries}, ${after.elapsedMs}ms)`
  );
}

console.log('🎉 All ledgerClient concurrency & bulk settlement tests passed!');
process.exit(0);
