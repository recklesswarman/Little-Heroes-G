"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  runNightlyReconcile,
  createNightlyReconcileJob,
  sendLedgerReconcileAlert,
  getPreviousDateKey,
  buildReconcileAlertMessage,
  formatErrorMessage
} = require("../lib/reconcileNightly");
const {
  createMirrorWalletSummaryTrigger,
  mirrorWalletSummaryForHero,
  MAX_MIRROR_EVENT_AGE_MS
} = require("../lib/mirrorWalletSummary");
const { requireLedgerAccess } = require("../lib/auth");

/**
 * Lightweight in-memory Firestore double supporting the exact query/doc paths
 * used by runNightlyReconcile, reconcileWalletIncremental, and mirrorWalletSummaryForHero.
 */
function createMockDb(initial = {}) {
  const households = new Map();
  const hhQuerySelectCalls = [];

  for (const [code, hh] of Object.entries(initial.households || {})) {
    households.set(code, {
      data: { ledgerMode: "authoritative", ...(hh.data || {}) },
      wallets: new Map(Object.entries(hh.wallets || {})),
      // Optional list of wallet IDs returned by wallets.get() even if wallet doc is missing
      walletListIds: hh.walletListIds || null,
      failWalletsRead: hh.failWalletsRead || null,
      txns: hh.txns || [],
      reconcileCheckpoint: hh.reconcileCheckpoint ? structuredClone(hh.reconcileCheckpoint) : null,
      ledgerReports: new Map(Object.entries(hh.ledgerReports || {})),
      publicDocs: new Map(Object.entries(hh.publicDocs || {})),
      failPublicWrite: hh.failPublicWrite || null
    });
  }

  function makeHouseholdRef(code) {
    return {
      id: code,
      collection(subName) {
        const hh = households.get(code);
        if (subName === "wallets") {
          return {
            async get() {
              if (hh?.failWalletsRead) throw hh.failWalletsRead;
              const ids = hh?.walletListIds || Array.from(hh?.wallets.keys() || []);
              return {
                docs: ids.map((id) => ({
                  id,
                  exists: hh?.wallets.has(id) || false,
                  data: () => hh?.wallets.get(id)
                }))
              };
            },
            doc(heroId) {
              return {
                id: heroId,
                async get() {
                  const exists = Boolean(hh && hh.wallets.has(heroId));
                  return {
                    id: heroId,
                    exists,
                    data: () => (exists ? hh.wallets.get(heroId) : undefined)
                  };
                }
              };
            }
          };
        }

        if (subName === "ledger_config") {
          return {
            doc(docId) {
              assert.equal(docId, "reconcile");
              return {
                async get() {
                  const data = hh?.reconcileCheckpoint;
                  return {
                    exists: Boolean(data),
                    data: () => data || undefined
                  };
                },
                async set(payload, opts) {
                  if (!hh) return;
                  if (opts?.merge && hh.reconcileCheckpoint) {
                    hh.reconcileCheckpoint = {
                      ...hh.reconcileCheckpoint,
                      wallets: {
                        ...(hh.reconcileCheckpoint.wallets || {}),
                        ...(payload.wallets || {})
                      }
                    };
                  } else {
                    hh.reconcileCheckpoint = structuredClone(payload);
                  }
                }
              };
            }
          };
        }

        if (subName === "ledger_transactions") {
          const filters = [];
          const makeTxnQuery = (state = {}) => ({
            where(field, op, val) {
              filters.push({ field, op, val });
              return makeTxnQuery(state);
            },
            orderBy(field, dir) {
              return makeTxnQuery({ ...state, orderBy: { field, dir } });
            },
            limit(n) {
              return makeTxnQuery({ ...state, limit: n });
            },
            startAfter(docSnap) {
              return makeTxnQuery({ ...state, startAfter: docSnap });
            },
            async get() {
              let items = (hh?.txns || []).filter((t) =>
                filters.every(({ field, op, val }) => {
                  if (op === "==") return t[field] === val;
                  if (op === ">") return t[field] > val;
                  return true;
                })
              );
              if (state.orderBy) {
                const { field, dir } = state.orderBy;
                items = [...items].sort((a, b) =>
                  dir === "desc" ? b[field] - a[field] : a[field] - b[field]
                );
              }
              let docs = items.map((t, idx) => ({
                id: t.id || `txn_${idx}`,
                data: () => t
              }));
              if (state.startAfter) {
                const idx = docs.findIndex((d) => d.id === state.startAfter.id);
                docs = idx >= 0 ? docs.slice(idx + 1) : [];
              }
              if (typeof state.limit === "number") {
                docs = docs.slice(0, state.limit);
              }
              return {
                empty: docs.length === 0,
                size: docs.length,
                docs,
                forEach(fn) {
                  docs.forEach(fn);
                }
              };
            }
          });
          return makeTxnQuery();
        }

        if (subName === "ledger_reports") {
          return {
            doc(dateKey) {
              return {
                async get() {
                  const exists = Boolean(hh && hh.ledgerReports.has(dateKey));
                  return {
                    exists,
                    data: () => (exists ? hh.ledgerReports.get(dateKey) : undefined)
                  };
                },
                async set(payload) {
                  if (hh) hh.ledgerReports.set(dateKey, payload);
                }
              };
            }
          };
        }

        if (subName === "public") {
          return {
            doc(docId) {
              return {
                async get() {
                  const data = hh?.publicDocs.get(docId);
                  return { exists: Boolean(data), data: () => data };
                },
                async set(payload, opts) {
                  if (hh?.failPublicWrite) throw hh.failPublicWrite;
                  if (!hh) return;
                  const existing = hh.publicDocs.get(docId) || {};
                  if (opts?.merge) {
                    hh.publicDocs.set(docId, {
                      ...existing,
                      ...payload,
                      heroes: {
                        ...(existing.heroes || {}),
                        ...(payload.heroes || {})
                      }
                    });
                  } else {
                    hh.publicDocs.set(docId, payload);
                  }
                }
              };
            }
          };
        }

        throw new Error(`Unexpected subcollection: ${subName}`);
      }
    };
  }

  return {
    _households: households,
    _hhQuerySelectCalls: hhQuerySelectCalls,
    batch() {
      const writes = [];
      return {
        set(ref, payload, opts) {
          writes.push(() => ref.set(payload, opts));
          return this;
        },
        async commit() {
          for (const write of writes) await write();
        }
      };
    },
    async runTransaction(fn) {
      const writes = [];
      await fn({
        get: (ref) => ref.get(),
        set: (ref, payload, opts) => { writes.push(() => ref.set(payload, opts)); }
      });
      for (const write of writes) await write();
    },
    collection(name) {
      assert.equal(name, "households");
      return {
        where(field, op, val) {
          assert.equal(field, "ledgerMode");
          assert.equal(op, "==");
          const makeHhQuery = (state = {}) => ({
            orderBy() {
              return makeHhQuery({ ...state, orderById: true });
            },
            select(...fields) {
              hhQuerySelectCalls.push(fields);
              return makeHhQuery({ ...state, selectedFields: fields });
            },
            limit(n) {
              return makeHhQuery({ ...state, limit: n });
            },
            startAfter(docSnap) {
              return makeHhQuery({ ...state, startAfter: docSnap });
            },
            async get() {
              let docs = [];
              for (const [code, hh] of households.entries()) {
                if (hh.data.ledgerMode === val) {
                  const projected = Array.isArray(state.selectedFields)
                    ? Object.fromEntries(
                        state.selectedFields
                          .filter((f) => Object.prototype.hasOwnProperty.call(hh.data, f))
                          .map((f) => [f, hh.data[f]])
                      )
                    : hh.data;
                  docs.push({
                    id: code,
                    ref: makeHouseholdRef(code),
                    data: () => projected
                  });
                }
              }
              if (state.orderById) {
                docs.sort((a, b) => a.id.localeCompare(b.id));
              }
              if (state.startAfter) {
                const idx = docs.findIndex((d) => d.id === state.startAfter.id);
                docs = idx >= 0 ? docs.slice(idx + 1) : [];
              }
              if (typeof state.limit === "number") {
                docs = docs.slice(0, state.limit);
              }
              return {
                empty: docs.length === 0,
                size: docs.length,
                docs
              };
            }
          });
          return makeHhQuery();
        },
        doc(code) {
          return makeHouseholdRef(code);
        }
      };
    }
  };
}

function createSpyLogger() {
  const entries = { info: [], warn: [], error: [] };
  return {
    entries,
    info(message, payload) {
      entries.info.push({ message, payload });
    },
    warn(message, payload) {
      entries.warn.push({ message, payload });
    },
    error(message, payload) {
      entries.error.push({ message, payload });
    }
  };
}

describe("runNightlyReconcile error isolation & structured logging", () => {
  it("isolates a missing wallet error on household 1 and still reconciles household 2", async () => {
    const db = createMockDb({
      households: {
        FAM1: {
          // Simulate wallets collection listing hero_missing, while doc.get() returns exists=false
          // so reconcileWalletIncremental throws HttpsError("not-found").
          walletListIds: ["hero_missing"],
          wallets: {}
        },
        FAM2: {
          wallets: {
            hero_ok: {
              version: 1,
              balances: { GOLD_POINTS: 50, HABIT_TOKENS: 2, HERO_XP: 10 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: [
            {
              heroId: "hero_ok",
              walletVersionBefore: 0,
              walletVersionAfter: 1,
              delta: { GOLD_POINTS: 50, HABIT_TOKENS: 2, HERO_XP: 10 },
              heldDelta: { GOLD_POINTS: 0 }
            }
          ]
        }
      }
    });

    const spyLogger = createSpyLogger();
    const summary = await runNightlyReconcile(db, "2026-12-09", { logger: spyLogger });

    assert.equal(summary.householdsChecked, 2);
    assert.equal(summary.walletsChecked, 2);
    assert.equal(summary.driftsFound, 0);
    assert.equal(summary.errorsFound, 1);

    const fam1Report = db._households.get("FAM1").ledgerReports.get("2026-12-09");
    const fam2Report = db._households.get("FAM2").ledgerReports.get("2026-12-09");
    assert.ok(fam1Report, "FAM1 report must be written");
    assert.ok(fam2Report, "FAM2 report must be written");
    assert.equal(fam1Report.errorsFound, 1);
    assert.equal(fam1Report.driftsFound, 0);
    assert.match(fam1Report.results[0].error, /Wallet hero_missing not found/);

    assert.equal(fam2Report.errorsFound, 0);
    assert.equal(fam2Report.driftsFound, 0);
    assert.equal(fam2Report.walletsChecked, 1);

    // Structured error log emitted for missing wallet (householdCode hashed to one-way tag)
    assert.equal(spyLogger.entries.error.length, 1);
    const errPayload = spyLogger.entries.error[0].payload;
    assert.equal(errPayload.event, "ledger_reconcile_error");
    assert.equal(errPayload.dateKey, "2026-12-09");
    assert.match(errPayload.householdCode, /^hh_[0-9a-f]{10}$/);
    assert.equal(errPayload.heroId, "hero_missing");
    assert.equal(errPayload.errorsFound, 1);
  });

  it("isolates a household-level Firestore read error and continues to remaining households", async () => {
    const db = createMockDb({
      households: {
        FAM_BROKEN: {
          failWalletsRead: new Error("Firestore UNAVAILABLE")
        },
        FAM_HEALTHY: {
          wallets: {
            hero_1: {
              version: 0,
              balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: []
        }
      }
    });

    const spyLogger = createSpyLogger();
    const summary = await runNightlyReconcile(db, "2026-12-09", { logger: spyLogger });

    assert.equal(summary.householdsChecked, 2);
    assert.equal(summary.walletsChecked, 1);
    assert.equal(summary.errorsFound, 1);
    assert.equal(db._households.get("FAM_BROKEN").ledgerReports.get("2026-12-09").errorsFound, 1);
    assert.equal(db._households.get("FAM_HEALTHY").ledgerReports.get("2026-12-09").errorsFound, 0);
    assert.equal(spyLogger.entries.error[0].payload.event, "ledger_reconcile_error");
    assert.match(spyLogger.entries.error[0].payload.householdCode, /^hh_[0-9a-f]{10}$/);
  });

  it("emits structured drift logs, freezes checkpoint, and increments consecutiveDriftDays", async () => {
    const db = createMockDb({
      households: {
        FAM_DRIFT: {
          wallets: {
            hero_a: {
              version: 1,
              // Balance is 999 instead of 50 -> GOLD_POINTS drift
              balances: { GOLD_POINTS: 999, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: [
            {
              heroId: "hero_a",
              walletVersionBefore: 0,
              walletVersionAfter: 1,
              delta: { GOLD_POINTS: 50, HABIT_TOKENS: 0, HERO_XP: 0 },
              heldDelta: { GOLD_POINTS: 0 }
            }
          ],
          ledgerReports: {
            "2026-12-08": {
              dateKey: "2026-12-08",
              driftsFound: 1,
              consecutiveDriftDays: 2
            }
          }
        }
      }
    });

    const spyLogger = createSpyLogger();
    const summary = await runNightlyReconcile(db, "2026-12-09", { logger: spyLogger });

    assert.equal(summary.driftsFound, 1);
    assert.equal(summary.errorsFound, 0);
    assert.equal(summary.maxConsecutiveDriftDays, 3);

    // Checkpoint must remain frozen (never created/advanced on drift)
    assert.equal(db._households.get("FAM_DRIFT").reconcileCheckpoint, null);

    // Household report records consecutiveDriftDays = 3
    const report = db._households.get("FAM_DRIFT").ledgerReports.get("2026-12-09");
    assert.equal(report.driftsFound, 1);
    assert.equal(report.consecutiveDriftDays, 3);

    // Structured logger.error emitted with expected fields
    assert.equal(spyLogger.entries.error.length, 1);
    const payload = spyLogger.entries.error[0].payload;
    assert.equal(payload.event, "reconcile_drift");
    assert.equal(payload.dateKey, "2026-12-09");
    assert.match(payload.householdCode, /^hh_[0-9a-f]{10}$/);
    assert.equal(payload.heroId, "hero_a");
    assert.deepEqual(payload.mismatches, ["GOLD_POINTS:949"]);
    assert.equal(payload.driftCount, 1);
    assert.equal(payload.driftsFound, 1);
    assert.equal(payload.errorsFound, 0);
    assert.equal(payload.consecutiveDriftDays, 3);
  });

  it("resets consecutiveDriftDays to 0 when drift clears after a prior drift day", async () => {
    const db = createMockDb({
      households: {
        FAM_RECOVERED: {
          wallets: {
            hero_a: {
              version: 1,
              balances: { GOLD_POINTS: 50, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: [
            {
              heroId: "hero_a",
              walletVersionBefore: 0,
              walletVersionAfter: 1,
              delta: { GOLD_POINTS: 50, HABIT_TOKENS: 0, HERO_XP: 0 },
              heldDelta: { GOLD_POINTS: 0 }
            }
          ],
          ledgerReports: {
            "2026-12-08": { dateKey: "2026-12-08", driftsFound: 1, consecutiveDriftDays: 3 }
          }
        }
      }
    });

    const spyLogger = createSpyLogger();
    const summary = await runNightlyReconcile(db, "2026-12-09", { logger: spyLogger });
    assert.equal(summary.driftsFound, 0);
    assert.equal(summary.maxConsecutiveDriftDays, 0);
    const report = db._households.get("FAM_RECOVERED").ledgerReports.get("2026-12-09");
    assert.equal(report.consecutiveDriftDays, 0);
    assert.ok(db._households.get("FAM_RECOVERED").reconcileCheckpoint, "checkpoint advances when clean");
  });

  it("computes previous UTC dateKey accurately across month/year boundaries", () => {
    assert.equal(getPreviousDateKey("2026-03-01"), "2026-02-28");
    assert.equal(getPreviousDateKey("2026-01-01"), "2025-12-31");
  });
});

describe("createNightlyReconcileJob ntfy alerting", () => {
  it("sends ntfy POST when driftsFound > 0 or errorsFound > 0 and omits PII", async () => {
    const db = createMockDb({
      households: {
        FAM1: {
          wallets: {
            hero_1: {
              version: 1,
              balances: { GOLD_POINTS: 100, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: [],
          ledgerReports: {
            "2026-12-08": { driftsFound: 1, consecutiveDriftDays: 1 }
          }
        }
      }
    });

    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    };
    const spyLogger = createSpyLogger();

    const job = createNightlyReconcileJob(() => db, {
      env: {
        NTFY_URL: "https://ntfy.example.com/",
        NTFY_TOPIC: "ledger-ops",
        NTFY_TOKEN: "secret-tok"
      },
      fetchImpl,
      logger: spyLogger,
      getDateKey: () => "2026-12-09"
    });

    await job.run({ scheduleTime: "2026-12-09T12:00:00Z" });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://ntfy.example.com/ledger-ops");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers.Authorization, "Bearer secret-tok");
    assert.match(calls[0].init.body, /Consecutive drift days: 2/);
    assert.doesNotMatch(calls[0].init.body, /FAM1/, "ntfy never sees the raw household code");
    assert.match(calls[0].init.body, /hh_[0-9a-f]{10}\/hero_1/);
    assert.match(calls[0].init.body, /GOLD_POINTS/);

    // Structured summary logged via logger.warn when drifts/errors > 0
    assert.equal(spyLogger.entries.warn.length, 1);
    assert.equal(spyLogger.entries.warn[0].payload.event, "ledger_reconcile_summary");
    assert.equal(spyLogger.entries.warn[0].payload.driftsFound, 1);
  });

  it("skips ntfy POST when driftsFound === 0 and errorsFound === 0", async () => {
    const db = createMockDb({
      households: {
        FAM_CLEAN: {
          wallets: {
            hero_1: {
              version: 0,
              balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: []
        }
      }
    });

    let fetchCalls = 0;
    const fetchImpl = async () => {
      fetchCalls++;
      return { ok: true, status: 200 };
    };
    const spyLogger = createSpyLogger();

    const job = createNightlyReconcileJob(() => db, {
      env: { NTFY_URL: "https://ntfy.example.com", NTFY_TOPIC: "little-heroes" },
      fetchImpl,
      logger: spyLogger,
      getDateKey: () => "2026-12-09"
    });

    await job.run({ scheduleTime: "2026-12-09T12:00:00Z" });
    assert.equal(fetchCalls, 0);
  });

  it("logs ledger_alert_delivery_error without throwing when ntfy times out", async () => {
    const spyLogger = createSpyLogger();
    const hangingFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        // Real fetch holds an active socket handle; keep the event loop alive while simulating a hung request
        // because Node's native AbortSignal.timeout() timer is unref'd.
        const keepAlive = setInterval(() => {}, 50);
        init.signal.addEventListener("abort", () => {
          clearInterval(keepAlive);
          reject(new Error("The operation was aborted"));
        }, { once: true });
      });

    const result = await sendLedgerReconcileAlert(
      {
        dateKey: "2026-12-09",
        householdsChecked: 1,
        walletsChecked: 1,
        driftsFound: 0,
        errorsFound: 1,
        maxConsecutiveDriftDays: 0,
        details: [{ code: "FAM1", heroId: "hero_1", drifted: false, mismatches: [], error: "not-found" }]
      },
      {
        env: { NTFY_URL: "https://ntfy.example.com", NTFY_TOPIC: "little-heroes" },
        fetchImpl: hangingFetch,
        timeoutMs: 25,
        logger: spyLogger
      }
    );

    assert.equal(result.sent, false);
    assert.equal(result.reason, "network-error");
    assert.equal(spyLogger.entries.error.length, 1);
    assert.equal(spyLogger.entries.error[0].payload.event, "ledger_alert_delivery_error");
  });

  it("buildReconcileAlertMessage includes only hashed household tags, heroIds, mismatch keys, and counts", () => {
    const msg = buildReconcileAlertMessage({
      dateKey: "2026-12-09",
      householdsChecked: 2,
      walletsChecked: 3,
      driftsFound: 1,
      errorsFound: 1,
      maxConsecutiveDriftDays: 2,
      details: [
        { code: "FAM1", heroId: "hero_a", drifted: true, mismatches: ["GOLD_POINTS:50", "PET_SPARKS:1:10"] },
        { code: "FAM2", heroId: "hero_b", drifted: false, mismatches: [], error: "Wallet hero_b not found" }
      ]
    });
    assert.doesNotMatch(msg, /FAM1|FAM2/, "raw household codes never reach ntfy");
    assert.match(msg, /hh_[0-9a-f]{10}\/hero_a \[GOLD_POINTS, PET_SPARKS:1\]/);
    assert.match(msg, /hh_[0-9a-f]{10}\/hero_b \(error\)/);
    assert.match(msg, /Consecutive drift days: 2/);
  });

  it("getLedgerNtfyConfig routes to NTFY_OPS_TOPIC and never defaults to little-heroes", async () => {
    const { getLedgerNtfyConfig } = await import("../lib/reconcileNightly.js");
    const defaultCfg = getLedgerNtfyConfig({ NTFY_URL: "https://ntfy.example.com/" });
    assert.equal(defaultCfg.topic, "little-heroes-ops");
    assert.equal(defaultCfg.url, "https://ntfy.example.com");

    const familyOnlyCfg = getLedgerNtfyConfig({
      NTFY_URL: "https://ntfy.example.com",
      NTFY_TOPIC: "little-heroes",
      NTFY_TOKEN: "fam-tok"
    });
    assert.equal(familyOnlyCfg.topic, "little-heroes-ops");
    assert.equal(familyOnlyCfg.token, "fam-tok");

    const opsCfg = getLedgerNtfyConfig({
      NTFY_URL: "https://ntfy.example.com",
      NTFY_TOPIC: "little-heroes",
      NTFY_TOKEN: "fam-tok",
      NTFY_OPS_TOPIC: "platform-ops",
      NTFY_OPS_TOKEN: "ops-tok"
    });
    assert.equal(opsCfg.topic, "platform-ops");
    assert.equal(opsCfg.token, "ops-tok");
  });
});

describe("formatErrorMessage and mirror version guard", () => {
  it("replaces households/{code} in error text with the hh_ tag", () => {
    const text = formatErrorMessage(new Error('No document to update: projects/p/databases/(default)/documents/households/FAM9/wallets/h1'));
    assert.doesNotMatch(text, /FAM9/);
    assert.match(text, /households\/hh_[0-9a-f]{10}\/wallets\/h1/);
  });

  it("an older wallet version never overwrites a newer mirrored summary", async () => {
    const db = createMockDb({ households: { FAM1: {} } });
    await mirrorWalletSummaryForHero(db, "FAM1", "hero_1", { balances: { GOLD_POINTS: 90 }, version: 9 });
    await mirrorWalletSummaryForHero(db, "FAM1", "hero_1", { balances: { GOLD_POINTS: 10 }, version: 3 });
    const summary = db._households.get("FAM1").publicDocs.get("walletSummary");
    assert.equal(summary.heroes.hero_1.points, 90);
    assert.equal(summary.heroes.hero_1.version, 9);
  });
});

describe("createMirrorWalletSummaryTrigger retries, age guard, and error logging", () => {
  it("configures retry: true on the Cloud Function endpoint", () => {
    const db = createMockDb();
    const trigger = createMirrorWalletSummaryTrigger(() => db);
    assert.equal(trigger.__endpoint.eventTrigger.retry, true);
  });

  it("logs ledger_mirror_error and rethrows on fresh events", async () => {
    const db = createMockDb({
      households: {
        FAM1: {
          failPublicWrite: new Error("Transient Firestore deadline exceeded")
        }
      }
    });
    const spyLogger = createSpyLogger();
    const fixedNow = Date.parse("2026-12-09T12:05:00.000Z");
    const trigger = createMirrorWalletSummaryTrigger(() => db, {
      logger: spyLogger,
      now: () => fixedNow
    });

    await assert.rejects(
      () =>
        trigger.run({
          id: "evt_fresh_1",
          time: "2026-12-09T12:04:00.000Z", // 1 minute old (< 10 min)
          params: { code: "fam1", heroId: "hero_a" },
          data: {
            after: {
              exists: true,
              data: () => ({ balances: { GOLD_POINTS: 10 }, version: 2 })
            }
          }
        }),
      /Transient Firestore deadline exceeded/
    );

    assert.equal(spyLogger.entries.error.length, 1);
    const errPayload = spyLogger.entries.error[0].payload;
    assert.equal(errPayload.event, "ledger_mirror_error");
    assert.match(errPayload.householdCode, /^hh_[0-9a-f]{10}$/);
    assert.equal(errPayload.heroId, "hero_a");
    assert.equal(errPayload.eventId, "evt_fresh_1");
  });

  it("drops events older than 10 minutes with a warning log and does not throw", async () => {
    const db = createMockDb({
      households: {
        FAM1: {
          failPublicWrite: new Error("Should not be reached for stale events")
        }
      }
    });
    const spyLogger = createSpyLogger();
    const fixedNow = Date.parse("2026-12-09T12:20:00.000Z");
    const trigger = createMirrorWalletSummaryTrigger(() => db, {
      logger: spyLogger,
      now: () => fixedNow
    });

    await trigger.run({
      id: "evt_stale_1",
      time: "2026-12-09T12:09:00.000Z", // 11 minutes old (> 10 min)
      params: { code: "FAM1", heroId: "hero_a" },
      data: {
        after: {
          exists: true,
          data: () => ({ balances: { GOLD_POINTS: 10 }, version: 2 })
        }
      }
    });

    assert.equal(spyLogger.entries.error.length, 0);
    assert.equal(spyLogger.entries.warn.length, 1);
    const warnPayload = spyLogger.entries.warn[0].payload;
    assert.equal(warnPayload.event, "ledger_mirror_stale_event_dropped");
    assert.match(warnPayload.householdCode, /^hh_[0-9a-f]{10}$/);
    assert.equal(warnPayload.heroId, "hero_a");
    assert.ok(warnPayload.ageMs > MAX_MIRROR_EVENT_AGE_MS);
  });

  it("mirrors fresh wallet writes to public/walletSummary cleanly", async () => {
    const db = createMockDb({ households: { FAM1: {} } });
    const spyLogger = createSpyLogger();
    const fixedNow = Date.parse("2026-12-09T12:05:00.000Z");
    const trigger = createMirrorWalletSummaryTrigger(() => db, {
      logger: spyLogger,
      now: () => fixedNow
    });

    await trigger.run({
      id: "evt_fresh_ok",
      time: "2026-12-09T12:04:30.000Z",
      params: { code: "fam1", heroId: "hero_a" },
      data: {
        after: {
          exists: true,
          data: () => ({
            balances: { GOLD_POINTS: 42, HABIT_TOKENS: 3, HERO_XP: 100 },
            held: { GOLD_POINTS: 5 },
            heroLevel: 2,
            version: 4
          })
        }
      }
    });

    assert.equal(spyLogger.entries.error.length, 0);
    assert.equal(spyLogger.entries.warn.length, 0);
    const summary = db._households.get("FAM1").publicDocs.get("walletSummary");
    assert.equal(summary.heroes.hero_a.points, 42);
    assert.equal(summary.heroes.hero_a.coins, 3);
    assert.equal(summary.heroes.hero_a.version, 4);
  });
});

describe("Cloud Monitoring log-based alert policy & structured JSON output", () => {
  it("contains valid JSON matching all three structured ledger error events", () => {
    const policyPath = path.resolve(
      __dirname,
      "../../scripts/ledger/monitoring/ledger-alert-policy.json"
    );
    const policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
    assert.equal(policy.enabled, true);
    assert.ok(Array.isArray(policy.conditions) && policy.conditions.length >= 1);
    const filter = policy.conditions[0].conditionMatchedLog.filter;
    assert.match(filter, /jsonPayload\.event="reconcile_drift"/);
    assert.match(filter, /jsonPayload\.event="ledger_reconcile_error"/);
    assert.match(filter, /jsonPayload\.event="ledger_mirror_error"/);
  });

  it("emits parseable Cloud Logging JSON payloads with top-level event fields via firebase-functions/logger", async () => {
    const captured = [];
    const origStderrWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk, ...rest) => {
      captured.push(String(chunk));
      return true;
    };

    try {
      const db = createMockDb({
        households: {
          FAM1: {
            wallets: {
              hero_drift: {
                version: 1,
                balances: { GOLD_POINTS: 99, HABIT_TOKENS: 0, HERO_XP: 0 },
                held: { GOLD_POINTS: 0 },
                pets: {}
              }
            },
            txns: []
          }
        }
      });
      await runNightlyReconcile(db, "2026-12-09");
    } finally {
      process.stderr.write = origStderrWrite;
    }

    const parsed = captured
      .join("")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const driftLog = parsed.find((entry) => entry.event === "reconcile_drift");
    assert.ok(driftLog, "firebase-functions/logger must emit top-level event='reconcile_drift'");
    assert.equal(driftLog.severity, "ERROR");
    assert.match(driftLog.householdCode, /^hh_[0-9a-f]{10}$/);
    assert.equal(driftLog.heroId, "hero_drift");
  });
});

describe("household read projection regression guards", () => {
  it("runNightlyReconcile chains empty .select() on households query", async () => {
    const db = createMockDb({
      households: {
        FAM1: {
          data: {
            ledgerMode: "authoritative",
            heroes: [{ id: "hero_1", bio: "x".repeat(4096) }],
            expeditionHistory: [{ id: "exp_1" }]
          },
          wallets: {
            hero_1: {
              version: 1,
              balances: { GOLD_POINTS: 10, HABIT_TOKENS: 0, HERO_XP: 0 },
              held: { GOLD_POINTS: 0 },
              pets: {}
            }
          },
          txns: [
            {
              heroId: "hero_1",
              walletVersionBefore: 0,
              walletVersionAfter: 1,
              delta: { GOLD_POINTS: 10, HABIT_TOKENS: 0, HERO_XP: 0 },
              heldDelta: { GOLD_POINTS: 0 }
            }
          ]
        }
      }
    });

    const summary = await runNightlyReconcile(db, "2026-12-09");
    assert.equal(summary.householdsChecked, 1);
    assert.equal(summary.driftsFound, 0);
    assert.equal(
      db._hhQuerySelectCalls.length,
      1,
      "runNightlyReconcile must call .select() on the households query"
    );
    assert.deepEqual(
      db._hhQuerySelectCalls[0],
      [],
      "runNightlyReconcile must pass zero fields to .select() so household payloads are not downloaded"
    );
  });

  function createAuthProjectionMockDb({ householdData, memberData, sessionData }) {
    const getAllCalls = [];
    const docGetCalls = [];
    const docs = new Map();
    if (householdData !== undefined) docs.set("households/FAM1", householdData);
    if (memberData !== undefined) docs.set("households/FAM1/members/u1", memberData);
    if (sessionData !== undefined) docs.set("households/FAM1/parent_sessions/u1", sessionData);

    function applyFieldMask(data, fieldMask) {
      if (!data) return undefined;
      if (!Array.isArray(fieldMask)) return data;
      const out = {};
      for (const f of fieldMask) {
        if (Object.prototype.hasOwnProperty.call(data, f)) out[f] = data[f];
      }
      return out;
    }

    function makeDocRef(docPath) {
      return {
        path: docPath,
        async get() {
          docGetCalls.push(docPath);
          const exists = docs.has(docPath);
          const data = exists ? docs.get(docPath) : undefined;
          return { exists, data: () => data };
        },
        collection(sub) {
          return {
            doc(id) {
              return makeDocRef(`${docPath}/${sub}/${id}`);
            }
          };
        }
      };
    }

    return {
      _getAllCalls: getAllCalls,
      _docGetCalls: docGetCalls,
      collection(name) {
        return {
          doc(id) {
            return makeDocRef(`${name}/${id}`);
          }
        };
      },
      async getAll(...args) {
        const last = args[args.length - 1];
        const hasReadOptions = Boolean(last && typeof last === "object" && !("path" in last));
        const readOptions = hasReadOptions ? last : undefined;
        const refs = hasReadOptions ? args.slice(0, -1) : args;
        getAllCalls.push({
          paths: refs.map((r) => r.path),
          fieldMask: readOptions?.fieldMask
        });
        return refs.map((r) => {
          const exists = docs.has(r.path);
          const raw = exists ? docs.get(r.path) : undefined;
          const masked = exists ? applyFieldMask(raw, readOptions?.fieldMask) : undefined;
          return { exists, data: () => masked };
        });
      }
    };
  }

  it("requireLedgerAccess(requireParent=false) masks hRef with ledgerMode and keeps memData intact", async () => {
    const db = createAuthProjectionMockDb({
      householdData: { ledgerMode: "authoritative", heroes: [{ id: "h1" }], largeBlob: "z".repeat(2048) },
      memberData: { uid: "u1", role: "device", deviceId: "tab_1", deviceLabel: "Family Tablet" }
    });

    const mem = await requireLedgerAccess(db, "FAM1", { uid: "u1" }, { requireParent: false, nowMs: 1000 });
    assert.deepEqual(mem, { uid: "u1", role: "device", deviceId: "tab_1", deviceLabel: "Family Tablet" });
    assert.equal(db._getAllCalls.length, 1);
    assert.deepEqual(db._getAllCalls[0], {
      paths: ["households/FAM1"],
      fieldMask: ["ledgerMode"]
    });
    assert.deepEqual(db._docGetCalls, ["households/FAM1/members/u1"]);
  });

  it("requireLedgerAccess(requireParent=true) masks only hRef and leaves memRef and sessRef unmasked", async () => {
    const db = createAuthProjectionMockDb({
      householdData: { ledgerMode: "authoritative", heroes: [{ id: "h1" }], largeBlob: "z".repeat(2048) },
      memberData: { uid: "u1", role: "parent", deviceId: "phone_1" },
      sessionData: { uid: "u1", expiresAt: 5000 }
    });

    const mem = await requireLedgerAccess(db, "FAM1", { uid: "u1" }, { requireParent: true, nowMs: 1000 });
    assert.deepEqual(mem, { uid: "u1", role: "parent", deviceId: "phone_1" });
    assert.equal(db._getAllCalls.length, 2);
    const hCall = db._getAllCalls.find((c) => c.paths.includes("households/FAM1"));
    const memSessCall = db._getAllCalls.find((c) => c.paths.includes("households/FAM1/members/u1"));
    assert.deepEqual(hCall, {
      paths: ["households/FAM1"],
      fieldMask: ["ledgerMode"]
    });
    assert.deepEqual(memSessCall, {
      paths: ["households/FAM1/members/u1", "households/FAM1/parent_sessions/u1"],
      fieldMask: undefined
    });
  });

  it("requireLedgerAccess defaults missing ledgerMode on legacy household to legacy under fieldMask", async () => {
    const db = createAuthProjectionMockDb({
      householdData: { heroes: [{ id: "h1" }] },
      memberData: { uid: "u1", role: "parent" },
      sessionData: { uid: "u1", expiresAt: 5000 }
    });

    await assert.rejects(
      () => requireLedgerAccess(db, "FAM1", { uid: "u1" }, { requireParent: true, nowMs: 1000 }),
      (err) => err.code === "failed-precondition" && /not using the ledger/.test(err.message)
    );
  });
});
