"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { Timestamp } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");

const {
  deliverAlerts,
  sweepAlerts,
  createAlertSweepJob,
  DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY,
  DEFAULT_ALERT_GROUP_CONCURRENCY,
  ALERT_SWEEP_TIMEOUT_SECONDS
} = require("../lib/push");

const MORNING = Date.parse("2026-12-26T12:00:00.000Z"); // 07:00 America/New_York
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

const delay = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

async function captureErrorLogs(fn) {
  const entries = [];
  const origError = logger.error;
  const origWarn = logger.warn;
  logger.error = (msg, payload) => entries.push({ level: "error", msg, payload });
  logger.warn = (msg, payload) => entries.push({ level: "warn", msg, payload });
  try {
    await fn();
  } finally {
    logger.error = origError;
    logger.warn = origWarn;
  }
  return entries;
}

/**
 * Lightweight in-memory Firestore double supporting the exact paths and methods
 * used by deliverAlerts and sweepAlerts, with optional async latency and concurrency tracking.
 */
function createPushMockDb(initialHouseholds = {}, timings = {}) {
  const {
    txDelayMs = 0,
    devicesDelayMs = 0,
    approvalDelayMs = 0
  } = timings;

  const households = new Map();
  let autoDocSeq = 0;

  for (const [code, hh] of Object.entries(initialHouseholds)) {
    households.set(code, {
      config: hh.config ?? { timeZone: "America/New_York" },
      members: new Set(hh.members ?? []),
      devices: new Map(Object.entries(hh.devices ?? {})),
      queue: new Map(Object.entries(hh.queue ?? {})),
      approvalRequests: new Map(Object.entries(hh.approvalRequests ?? {})),
      failTransaction: hh.failTransaction ?? null
    });
  }

  let activeHouseholds = 0;
  let peakHouseholds = 0;
  const activeHouseholdsSet = new Set();

  function enterHousehold(code) {
    if (!activeHouseholdsSet.has(code)) {
      activeHouseholdsSet.add(code);
      activeHouseholds += 1;
      if (activeHouseholds > peakHouseholds) peakHouseholds = activeHouseholds;
    }
  }

  function leaveHousehold(code) {
    if (activeHouseholdsSet.delete(code)) {
      activeHouseholds -= 1;
    }
  }

  function makeDocRef(code, subcollection, id) {
    const ref = {
      id,
      _code: code,
      _sub: subcollection,
      parent: {
        id: subcollection,
        parent: { id: code }
      },
      async get() {
        const hh = households.get(code);
        if (!hh) return { id, ref, exists: false, data: () => undefined };
        if (subcollection === "ledger_config" && id === "household") {
          return { id, ref, exists: Boolean(hh.config), data: () => hh.config };
        }
        if (subcollection === "members") {
          const exists = hh.members.has(id);
          return { id, ref, exists, data: () => (exists ? { uid: id } : undefined) };
        }
        if (subcollection === "push_devices") {
          const data = hh.devices.get(id);
          return { id, ref, exists: Boolean(data), data: () => data };
        }
        if (subcollection === "approval_requests") {
          const data = hh.approvalRequests.get(id);
          return { id, ref, exists: Boolean(data), data: () => data };
        }
        if (subcollection === "push_queue") {
          const data = hh.queue.get(id);
          return { id, ref, exists: Boolean(data), data: () => data };
        }
        throw new Error(`Unexpected doc get: households/${code}/${subcollection}/${id}`);
      },
      async delete() {
        const hh = households.get(code);
        if (!hh) return;
        if (subcollection === "push_devices") hh.devices.delete(id);
        else if (subcollection === "push_queue") hh.queue.delete(id);
      }
    };
    return ref;
  }

  function makeHouseholdRef(code) {
    return {
      id: code,
      collection(subName) {
        if (subName === "push_queue") {
          return {
            doc(id) {
              const docId = id ?? `auto_${++autoDocSeq}`;
              return makeDocRef(code, "push_queue", docId);
            },
            orderBy() {
              return {
                limit(n) {
                  return {
                    _type: "push_queue_query",
                    _code: code,
                    _limit: n
                  };
                }
              };
            }
          };
        }
        if (subName === "ledger_config") {
          return {
            doc(id) {
              return makeDocRef(code, "ledger_config", id);
            }
          };
        }
        if (subName === "push_devices") {
          return {
            doc(id) {
              return makeDocRef(code, "push_devices", id);
            },
            limit(n) {
              return {
                async get() {
                  enterHousehold(code);
                  try {
                    await delay(devicesDelayMs);
                    const hh = households.get(code);
                    const entries = hh ? Array.from(hh.devices.entries()).slice(0, n) : [];
                    return {
                      docs: entries.map(([id, data]) => ({
                        id,
                        ref: makeDocRef(code, "push_devices", id),
                        exists: true,
                        data: () => data
                      }))
                    };
                  } finally {
                    leaveHousehold(code);
                  }
                }
              };
            }
          };
        }
        if (subName === "members") {
          return {
            doc(uid) {
              return makeDocRef(code, "members", uid);
            }
          };
        }
        if (subName === "approval_requests") {
          return {
            doc(id) {
              return makeDocRef(code, "approval_requests", id);
            },
            where(field, op, value) {
              assert.equal(field, "status");
              assert.equal(op, "==");
              return {
                count() {
                  return {
                    async get() {
                      await delay(approvalDelayMs);
                      const hh = households.get(code);
                      let count = 0;
                      if (hh) {
                        for (const req of hh.approvalRequests.values()) {
                          if (req.status === value) count += 1;
                        }
                      }
                      return { data: () => ({ count }) };
                    }
                  };
                }
              };
            }
          };
        }
        throw new Error(`Unexpected subcollection: ${subName}`);
      }
    };
  }

  const db = {
    collection(name) {
      assert.equal(name, "households");
      return {
        doc(code) {
          return makeHouseholdRef(code);
        }
      };
    },
    collectionGroup(name) {
      assert.equal(name, "push_queue");
      let dueCutoffMs = Infinity;
      let limitCount = 500;
      const query = {
        where(field, op, val) {
          assert.equal(field, "dueAt");
          assert.equal(op, "<=");
          dueCutoffMs = val.toMillis();
          return query;
        },
        orderBy(field) {
          assert.equal(field, "dueAt");
          return query;
        },
        limit(n) {
          limitCount = n;
          return query;
        },
        select() {
          return query;
        },
        async get() {
          const allDue = [];
          for (const [code, hh] of households.entries()) {
            for (const [id, data] of hh.queue.entries()) {
              if (data.dueAt.toMillis() <= dueCutoffMs) {
                allDue.push({
                  dueAtMs: data.dueAt.toMillis(),
                  doc: {
                    id,
                    ref: makeDocRef(code, "push_queue", id)
                  }
                });
              }
            }
          }
          allDue.sort((a, b) => a.dueAtMs - b.dueAtMs);
          return {
            docs: allDue.slice(0, limitCount).map((entry) => entry.doc)
          };
        }
      };
      return query;
    },
    async getAll(...refs) {
      if (refs.some((r) => r._sub === "approval_requests")) {
        await delay(approvalDelayMs);
      }
      return Promise.all(refs.map((ref) => ref.get()));
    },
    async runTransaction(fn) {
      const updates = [];
      const deletes = [];
      let touchedCode = null;
      const tx = {
        async get(target) {
          if (target._type === "push_queue_query") {
            touchedCode = target._code;
            enterHousehold(touchedCode);
            await delay(txDelayMs);
            const hh = households.get(touchedCode);
            if (hh?.failTransaction) throw hh.failTransaction;
            const entries = hh ? Array.from(hh.queue.entries()) : [];
            entries.sort((a, b) => a[1].dueAt.toMillis() - b[1].dueAt.toMillis());
            return {
              docs: entries.slice(0, target._limit).map(([id, data]) => ({
                id,
                ref: makeDocRef(touchedCode, "push_queue", id),
                exists: true,
                data: () => data
              }))
            };
          }
          return target.get();
        },
        update(ref, patch) {
          updates.push({ ref, patch });
        },
        delete(ref) {
          deletes.push(ref);
        }
      };
      try {
        const result = await fn(tx);
        for (const { ref, patch } of updates) {
          const hh = households.get(ref._code);
          const existing = hh?.queue.get(ref.id);
          if (existing) hh.queue.set(ref.id, { ...existing, ...patch });
        }
        for (const ref of deletes) {
          const hh = households.get(ref._code);
          hh?.queue.delete(ref.id);
        }
        return result;
      } finally {
        if (touchedCode) leaveHousehold(touchedCode);
      }
    },
    batch() {
      const writes = [];
      return {
        set(ref, data) {
          writes.push({ ref, data });
        },
        async commit() {
          for (const { ref, data } of writes) {
            const hh = households.get(ref._code);
            if (hh && ref._sub === "push_queue") {
              hh.queue.set(ref.id, data);
            }
          }
        }
      };
    }
  };

  return {
    db,
    households,
    getPeakHouseholds: () => peakHouseholds
  };
}

function makeAlertDoc(overrides) {
  return {
    to: "kid",
    heroId: "kid_a",
    kind: "message",
    text: "Hello",
    refId: "ref_1",
    createdAt: Timestamp.fromMillis(MORNING - 60_000),
    dueAt: Timestamp.fromMillis(MORNING),
    expireAt: Timestamp.fromMillis(MORNING + 2 * DAY_MS),
    ...overrides
  };
}

function buildWakeupHouseholds(count) {
  const households = {};
  for (let i = 0; i < count; i++) {
    const code = `FAM_${String(i).padStart(3, "0")}`;
    households[code] = {
      config: { timeZone: "America/New_York" },
      members: [`parent_${i}`, `kid_a_${i}`, `kid_b_${i}`],
      devices: {
        [`fid_parent_${i}`]: { uid: `parent_${i}`, role: "parent", heroId: null },
        [`fid_kid_a_${i}`]: { uid: `kid_a_${i}`, role: "kid", heroId: "kid_a" },
        [`fid_kid_b_${i}`]: { uid: `kid_b_${i}`, role: "kid", heroId: "kid_b" }
      },
      approvalRequests: {
        [`req_${i}`]: { status: "pending" }
      },
      queue: {
        [`q_req_${i}`]: makeAlertDoc({
          to: "parent",
          heroId: "kid_a",
          kind: "request",
          text: `Quest ${i}`,
          refId: `req_${i}`
        }),
        [`q_app_${i}`]: makeAlertDoc({
          to: "kid",
          heroId: "kid_a",
          kind: "approved",
          text: `Approved ${i}`,
          refId: `app_${i}`
        }),
        [`q_msg_${i}`]: makeAlertDoc({
          to: "kid",
          heroId: "kid_b",
          kind: "message",
          text: `Good morning ${i}`,
          refId: `msg_${i}`
        })
      }
    };
  }
  return households;
}

describe("createAlertSweepJob schedule configuration", () => {
  it("sets timeoutSeconds: 240 and maxInstances: 1 on the 5-minute onSchedule job", () => {
    assert.equal(DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY, 8);
    assert.equal(DEFAULT_ALERT_GROUP_CONCURRENCY, 4);
    assert.equal(ALERT_SWEEP_TIMEOUT_SECONDS, 240);

    const job = createAlertSweepJob(() => ({}));
    const endpoint = job.__endpoint;
    assert.equal(endpoint.timeoutSeconds, 240);
    assert.equal(endpoint.maxInstances, 1);
    assert.equal(endpoint.minInstances, 0);
    assert.equal(endpoint.availableMemoryMb, 256);
    assert.deepEqual(endpoint.region, ["us-central1"]);
    assert.equal(endpoint.scheduleTrigger.schedule, "every 5 minutes");
  });
});

describe("deliverAlerts bounded concurrency and delivery semantics", () => {
  it("processes alert groups concurrently within configured groupConcurrency and preserves exact count", async () => {
    const queue = {};
    for (let i = 0; i < 6; i++) {
      queue[`msg_${i}`] = makeAlertDoc({
        to: "kid",
        heroId: `kid_${i}`,
        kind: "message",
        text: `Msg ${i}`,
        refId: `m_${i}`
      });
    }
    const members = [];
    const devices = {};
    for (let i = 0; i < 6; i++) {
      members.push(`u_${i}`);
      devices[`fid_${i}`] = { uid: `u_${i}`, role: "kid", heroId: `kid_${i}` };
    }

    const { db } = createPushMockDb({
      HH_GROUPS: { members, devices, queue }
    });

    let activeSends = 0;
    let peakSends = 0;
    const send = async (message) => {
      activeSends += 1;
      if (activeSends > peakSends) peakSends = activeSends;
      await delay(15);
      activeSends -= 1;
      return {
        responses: message.fids.map(() => ({ success: true })),
        successCount: message.fids.length,
        failureCount: 0
      };
    };

    const sent = await deliverAlerts(db, "HH_GROUPS", MORNING, send, { groupConcurrency: 3 });
    assert.equal(sent, 6);
    assert.ok(peakSends > 1, `expected concurrent alert-group sends > 1, got ${peakSends}`);
    assert.ok(peakSends <= 3, `expected peak alert-group sends <= 3, got ${peakSends}`);
  });

  it("preserves approval_requests check, GONE_CODES cleanup, partial-success no-requeue, and error requeue", async () => {
    const { db, households } = createPushMockDb({
      HH_SEM: {
        members: ["p1", "k1", "k2"],
        devices: {
          fid_parent: { uid: "p1", role: "parent", heroId: null },
          fid_kid1_ok: { uid: "k1", role: "kid", heroId: "kid_1" },
          fid_kid1_gone: { uid: "k1", role: "kid", heroId: "kid_1" },
          fid_kid1_fail: { uid: "k1", role: "kid", heroId: "kid_1" },
          fid_kid2: { uid: "k2", role: "kid", heroId: "kid_2" },
          fid_removed: { uid: "ex_member", role: "kid", heroId: "kid_1" }
        },
        approvalRequests: {
          req_done: { status: "approved" }
        },
        queue: {
          // Answered approval request should be skipped
          q_req: makeAlertDoc({ to: "parent", heroId: "kid_1", kind: "request", refId: "req_done", text: "Done" }),
          // Partial success + gone device + transient failure -> delete gone, do NOT requeue
          q_partial: makeAlertDoc({ to: "kid", heroId: "kid_1", kind: "approved", refId: "a1", text: "Quest" }),
          // Thrown send -> requeue with dueAt = MORNING + RETRY_MS
          q_throw: makeAlertDoc({ to: "kid", heroId: "kid_2", kind: "message", refId: "m2", text: "Retry me" }),
          // Stale (> 24h) alert that fails -> do NOT requeue
          q_old: makeAlertDoc({
            to: "kid",
            heroId: "kid_2",
            kind: "shop",
            refId: "s1",
            text: "Old shop",
            createdAt: Timestamp.fromMillis(MORNING - DAY_MS - 1000)
          })
        }
      }
    });

    const sentKinds = [];
    const send = async (message) => {
      sentKinds.push(message.data.kind);
      if (message.data.kind === "message" || message.data.kind === "shop") {
        throw new Error("FCM unavailable");
      }
      const responses = message.fids.map((fid) => {
        if (fid === "fid_kid1_gone") return { success: false, error: { code: "messaging/installation-id-not-registered" } };
        if (fid === "fid_kid1_fail") return { success: false, error: { code: "messaging/server-unavailable" } };
        return { success: true };
      });
      const successCount = responses.filter((r) => r.success).length;
      return { responses, successCount, failureCount: responses.length - successCount };
    };

    const logs = await captureErrorLogs(async () => {
      // Call without options to verify backward compatibility
      const sent = await deliverAlerts(db, "HH_SEM", MORNING, send);
      assert.equal(sent, 1);
    });

    assert.ok(!sentKinds.includes("request"), "answered approval request must not be sent");
    const hh = households.get("HH_SEM");
    assert.equal(hh.devices.has("fid_removed"), false, "removed member device must be pruned");
    assert.equal(hh.devices.has("fid_kid1_gone"), false, "unregistered device must be deleted");
    assert.equal(hh.devices.has("fid_kid1_ok"), true);
    assert.equal(hh.devices.has("fid_kid1_fail"), true);

    // Only q_throw should be requeued (q_partial had partial success; q_old exceeded 24h)
    const requeued = Array.from(hh.queue.values());
    assert.equal(requeued.length, 1);
    assert.equal(requeued[0].kind, "message");
    assert.equal(requeued[0].text, "Retry me");
    assert.equal(requeued[0].dueAt.toMillis(), MORNING + RETRY_MS);
    assert.ok(logs.some((l) => l.level === "warn" && l.payload?.event === "ledger_push_failed"));
    assert.ok(logs.some((l) => l.level === "error" && l.payload?.event === "ledger_push_error"));
  });
});

describe("sweepAlerts bounded concurrency, error isolation, and benchmark", () => {
  it("isolates a failing household so sibling households still deliver without delay", async () => {
    const households = buildWakeupHouseholds(10);
    households.FAM_003.failTransaction = new Error("transient Firestore contention");

    const { db } = createPushMockDb(households, { txDelayMs: 5 });
    const deliveredHouseholds = new Set();
    const send = async (message) => {
      await delay(5);
      const match = /^fid_(?:parent|kid_[ab])_(\d+)$/.exec(message.fids[0]);
      if (match) deliveredHouseholds.add(Number(match[1]));
      return {
        responses: message.fids.map(() => ({ success: true })),
        successCount: message.fids.length,
        failureCount: 0
      };
    };

    let sent = 0;
    const logs = await captureErrorLogs(async () => {
      // Call without options to verify backward-compatible 3-arg signature
      sent = await sweepAlerts(db, MORNING, send);
    });

    assert.equal(sent, 9 * 3, "all 9 healthy households should deliver all 3 groups");
    assert.equal(deliveredHouseholds.size, 9);
    assert.equal(deliveredHouseholds.has(3), false);
    assert.equal(
      logs.filter((l) => l.level === "error" && l.payload?.event === "ledger_push_error").length,
      1,
      "failing household should log ledger_push_error once"
    );
  });

  it("benchmark: 50-household wake-up sweep with 3 alert groups finishes >= 5x faster than serial within concurrency bounds", async () => {
    const HOUSEHOLD_COUNT = 50;
    const GROUPS_PER_HOUSEHOLD = 3;
    const TIMINGS = { txDelayMs: 2, devicesDelayMs: 2, approvalDelayMs: 2 };
    const SEND_DELAY_MS = 8;

    async function runSweepBenchmark(options) {
      const { db, getPeakHouseholds } = createPushMockDb(buildWakeupHouseholds(HOUSEHOLD_COUNT), TIMINGS);
      const activeGroupsByHousehold = new Map();
      let peakGroupsInHousehold = 0;
      let activeTotalSends = 0;
      let peakTotalSends = 0;

      const send = async (message) => {
        const hhKey = message.fids[0].split("_").pop();
        const nextForHh = (activeGroupsByHousehold.get(hhKey) ?? 0) + 1;
        activeGroupsByHousehold.set(hhKey, nextForHh);
        if (nextForHh > peakGroupsInHousehold) peakGroupsInHousehold = nextForHh;

        activeTotalSends += 1;
        if (activeTotalSends > peakTotalSends) peakTotalSends = activeTotalSends;

        await delay(SEND_DELAY_MS);

        activeGroupsByHousehold.set(hhKey, (activeGroupsByHousehold.get(hhKey) ?? 1) - 1);
        activeTotalSends -= 1;

        return {
          responses: message.fids.map(() => ({ success: true })),
          successCount: message.fids.length,
          failureCount: 0
        };
      };

      const start = performance.now();
      const sent = await sweepAlerts(db, MORNING, send, options);
      const durationMs = performance.now() - start;

      return {
        sent,
        durationMs,
        peakHouseholds: getPeakHouseholds(),
        peakGroupsInHousehold,
        peakTotalSends
      };
    }

    const serial = await runSweepBenchmark({ householdConcurrency: 1, groupConcurrency: 1 });
    const parallel = await runSweepBenchmark({}); // default: 8 households x 4 groups

    const expectedTotal = HOUSEHOLD_COUNT * GROUPS_PER_HOUSEHOLD;
    assert.equal(serial.sent, expectedTotal);
    assert.equal(parallel.sent, expectedTotal);

    // Serial baseline should stay strictly serial
    assert.equal(serial.peakHouseholds, 1);
    assert.equal(serial.peakGroupsInHousehold, 1);
    assert.equal(serial.peakTotalSends, 1);

    // Parallel run must actually run concurrently (fails if reverted to serial) and respect bounds
    assert.ok(
      parallel.peakHouseholds > 1,
      `expected parallel peakHouseholds > 1, got ${parallel.peakHouseholds}`
    );
    assert.ok(
      parallel.peakHouseholds <= DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY,
      `expected parallel peakHouseholds <= ${DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY}, got ${parallel.peakHouseholds}`
    );
    assert.ok(
      parallel.peakGroupsInHousehold > 1,
      `expected parallel peakGroupsInHousehold > 1, got ${parallel.peakGroupsInHousehold}`
    );
    assert.ok(
      parallel.peakGroupsInHousehold <= DEFAULT_ALERT_GROUP_CONCURRENCY,
      `expected parallel peakGroupsInHousehold <= ${DEFAULT_ALERT_GROUP_CONCURRENCY}, got ${parallel.peakGroupsInHousehold}`
    );
    assert.ok(
      parallel.peakTotalSends <= DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY * DEFAULT_ALERT_GROUP_CONCURRENCY,
      `expected peakTotalSends <= ${DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY * DEFAULT_ALERT_GROUP_CONCURRENCY}, got ${parallel.peakTotalSends}`
    );

    const speedup = serial.durationMs / parallel.durationMs;
    assert.ok(
      speedup >= 5,
      `expected >= 5x speedup over serial baseline, got ${speedup.toFixed(2)}x (serial=${serial.durationMs.toFixed(1)}ms, parallel=${parallel.durationMs.toFixed(1)}ms)`
    );
  });
});
