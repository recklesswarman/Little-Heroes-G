"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const loggerMod = require("firebase-functions/logger");

const {
  SERVICE_NAME,
  uidTag,
  householdTag,
  redactHouseholdPaths,
  redactLedgerFields,
  errorSummary,
  runLedgerCallableWithTrace,
  logLedgerInfo
} = require("../lib/logging");
const { dispatchLedgerAction } = require("../lib/handler");
const { createLedgerHealthHandler } = require("../lib/health");
const { createMirrorWalletSummaryTrigger } = require("../lib/mirrorWalletSummary");
const {
  createCleanupAuth,
  createTestDataCleanupJob
} = require("../lib/testDataCleanup");
const { createNightlyReconcileJob } = require("../lib/reconcileNightly");
const ledgerIndex = require("../lib/index");

async function captureLedgerLogs(fn) {
  const entries = [];
  const origInfo = loggerMod.info;
  const origWarn = loggerMod.warn;
  const origError = loggerMod.error;
  loggerMod.info = (msg, payload) => entries.push({ level: "INFO", msg, payload });
  loggerMod.warn = (msg, payload) => entries.push({ level: "WARNING", msg, payload });
  loggerMod.error = (msg, payload) => entries.push({ level: "ERROR", msg, payload });
  try {
    await fn();
  } finally {
    loggerMod.info = origInfo;
    loggerMod.warn = origWarn;
    loggerMod.error = origError;
  }
  return entries;
}

function assertHasTraceFields(payload, label) {
  assert.equal(typeof payload.requestId, "string", `${label}: requestId must be string`);
  assert.ok(payload.requestId.length > 0, `${label}: requestId must be non-empty`);
  assert.match(payload.traceId, /^[0-9a-f]{32}$/, `${label}: traceId must be 32-hex`);
  assert.match(payload.spanId, /^[0-9a-f]{16}$/, `${label}: spanId must be 16-hex`);
  assert.equal(typeof payload["logging.googleapis.com/trace"], "string", `${label}: gcp trace must be present`);
  assert.ok(payload["logging.googleapis.com/trace"].includes(payload.traceId), `${label}: gcp trace must contain traceId`);
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

describe("functions-ledger centralized redaction", () => {
  it("matches functions/src/logging.ts SHA-256 uid_ and hh_ tag conventions", () => {
    const expectedUid = "uid_" + crypto.createHash("sha256").update("little-heroes-log:firebase-uid-raw-123").digest("hex").slice(0, 10);
    const expectedHh = "hh_" + crypto.createHash("sha256").update("little-heroes-log:HERO-9911").digest("hex").slice(0, 10);
    assert.equal(uidTag("firebase-uid-raw-123"), expectedUid);
    assert.equal(householdTag("HERO-9911"), expectedHh);
    assert.equal(uidTag(null), null);
    assert.equal(uidTag(""), null);
  });

  it("pseudonymizes all UID keys and redacts households/{code} in strings, errors, and messages", async () => {
    const redacted = redactLedgerFields({
      uid: "raw-uid-1",
      targetUid: "raw-uid-2",
      actorUid: "raw-uid-3",
      uids: ["raw-uid-4", "raw-uid-5"],
      revokedUids: ["raw-uid-6"],
      householdCode: "HERO-4455",
      nested: {
        detail: "Failed reading projects/p/databases/(default)/documents/households/HERO-4455/wallets/h1",
        err: new Error("Missing doc households/HERO-7788/members/m1")
      }
    });

    const serialized = JSON.stringify(redacted);
    assert.ok(!serialized.includes("raw-uid-"), "no raw UID may survive redaction");
    assert.ok(!serialized.includes("HERO-4455"), "no raw household code may survive redaction");
    assert.ok(!serialized.includes("HERO-7788"), "no raw household path code may survive redaction");

    assert.equal(redacted.uid, uidTag("raw-uid-1"));
    assert.equal(redacted.targetUid, uidTag("raw-uid-2"));
    assert.equal(redacted.actorUid, uidTag("raw-uid-3"));
    assert.deepEqual(redacted.uids, [uidTag("raw-uid-4"), uidTag("raw-uid-5")]);
    assert.deepEqual(redacted.revokedUids, [uidTag("raw-uid-6")]);
    assert.equal(redacted.householdCode, householdTag("HERO-4455"));
    assert.ok(redacted.nested.detail.includes(`households/${householdTag("HERO-4455")}/wallets/h1`));
    assert.ok(redacted.nested.err.message.includes(`households/${householdTag("HERO-7788")}/members/m1`));

    // Idempotency: already-tagged households/hh_<10hex> must not be hashed a second time
    const once = redactHouseholdPaths("households/HERO-4455/wallets/h1");
    assert.equal(redactHouseholdPaths(once), once);

    // errorSummary redacts households/{code}
    const summary = errorSummary(new Error("Write failed at households/HERO-4455/public/walletSummary"));
    assert.ok(!summary.includes("HERO-4455"));
    assert.ok(summary.includes(`households/${householdTag("HERO-4455")}/public/walletSummary`));

    // logLedgerInfo redacts households/{code} in message too
    const logs = await captureLedgerLogs(() => {
      logLedgerInfo("test_event", "Touched households/HERO-4455/wallets/h1", { uid: "raw-uid-9" });
    });
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].msg.includes("HERO-4455"));
    assert.ok(logs[0].msg.includes(`households/${householdTag("HERO-4455")}/wallets/h1`));
    assert.equal(logs[0].payload.uid, uidTag("raw-uid-9"));
  });

  it("redacts the full unified sensitive key set shared with functions", () => {
    const unifiedKeys = [
      "pinHash",
      "pinSalt",
      "salt",
      "transcript",
      "userTranscript",
      "user_transcript",
      "transcriptText",
      "audio",
      "audioBytes",
      "audio_bytes",
      "audioBase64",
      "audio_base64",
      "childMessage",
      "child_message",
      "userMessage",
      "user_message",
      "messageText",
      "message_text",
      "text",
      "prompt",
      "reply",
      "response",
      "clientDataJSON",
      "authenticatorData",
      "signature",
      "publicKey",
      "childName",
      "child_name",
      "kidName",
      "kid_name",
      "idToken",
      "id_token",
      "x-api-key",
    ];
    const input = Object.fromEntries(unifiedKeys.map((k) => [k, `secret_${k}`]));
    const redacted = redactLedgerFields(input);
    for (const key of unifiedKeys) {
      assert.equal(redacted[key], "[REDACTED]", `expected ${key} to be redacted in functions-ledger`);
    }
  });
});

describe("dispatchLedgerAction (ledger callable) telemetry and UID redaction", () => {
  it("logs uid_ tag instead of raw UID on success, rejection, and internal error paths with trace fields", async () => {
    const rawUid = "firebase-secret-uid-778899";
    const rawCode = "HERO-3344";
    const incomingTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const incomingSpanId = "00f067aa0ba902b7";
    const incomingTraceparent = `00-${incomingTraceId}-${incomingSpanId}-01`;

    // Minimal mock DB supporting getParentPinStatus (success) and throwing on internal error
    const okDb = {
      collection(name) {
        assert.equal(name, "households");
        return {
          doc(code) {
            return {
              path: `households/${code}`,
              collection(sub) {
                return {
                  doc(id) {
                    return {
                      path: `households/${code}/${sub}/${id}`,
                      async get() {
                        if (sub === "members") {
                          return { exists: true, data: () => ({ uid: rawUid, role: "parent" }) };
                        }
                        if (sub === "ledger_config") {
                          return { exists: false, data: () => undefined };
                        }
                        return { exists: false, data: () => undefined };
                      }
                    };
                  }
                };
              }
            };
          }
        };
      },
      async getAll(...args) {
        const last = args[args.length - 1];
        const refs = last && !last.path ? args.slice(0, -1) : args;
        return refs.map((ref) => {
          if (ref.path === `households/${rawCode}`) {
            return { exists: true, data: () => ({ ledgerMode: "authoritative" }) };
          }
          if (ref.path.includes("/members/")) {
            return { exists: true, data: () => ({ uid: rawUid, role: "parent" }) };
          }
          return { exists: false, data: () => undefined };
        });
      }
    };

    const failingDb = {
      collection() {
        return {
          doc() {
            return {
              path: `households/${rawCode}`,
              collection() {
                return {
                  doc() {
                    return {
                      path: `households/${rawCode}/members/${rawUid}`,
                      async get() {
                        throw new Error(`Firestore failure on households/${rawCode}/members/doc`);
                      }
                    };
                  }
                };
              }
            };
          }
        };
      },
      async getAll() {
        throw new Error(`Firestore getAll failed for households/${rawCode}`);
      }
    };

    const auth = {
      uid: rawUid,
      email: "parent@example.com",
      emailVerified: true,
      signInProvider: "password"
    };

    const logs = await captureLedgerLogs(async () => {
      // 1. Success path
      await runLedgerCallableWithTrace(
        {
          rawRequest: {
            headers: {
              traceparent: incomingTraceparent,
              "x-request-id": "req-callable-ok-1"
            }
          },
          data: { action: "getParentPinStatus", code: rawCode, args: {} }
        },
        (ctx, cleanData) => dispatchLedgerAction(okDb, auth, cleanData, { requestId: ctx.requestId })
      );

      // 2. 4xx rejection path
      await assert.rejects(
        () =>
          runLedgerCallableWithTrace(
            {
              rawRequest: {
                headers: {
                  traceparent: incomingTraceparent,
                  "x-request-id": "req-callable-rej-1"
                }
              },
              data: { action: "nonexistentAction", code: rawCode, args: {} }
            },
            (ctx, cleanData) => dispatchLedgerAction(okDb, auth, cleanData, { requestId: ctx.requestId })
          ),
        /Unsupported ledger action/
      );

      // 3. 5xx internal error path
      await assert.rejects(
        () =>
          runLedgerCallableWithTrace(
            {
              rawRequest: {
                headers: {
                  traceparent: incomingTraceparent,
                  "x-request-id": "req-callable-err-1"
                }
              },
              data: { action: "getParentPinStatus", code: rawCode, args: {} }
            },
            (ctx, cleanData) => dispatchLedgerAction(failingDb, auth, cleanData, { requestId: ctx.requestId })
          ),
        /Firestore getAll failed/
      );
    });

    const fullJson = JSON.stringify(logs);
    assert.ok(!fullJson.includes(rawUid), "raw Firebase Auth UID must never appear in ledger callable logs");
    assert.ok(!fullJson.includes(rawCode), "raw household code must never appear in ledger callable logs");

    const okLog = logs.find((e) => e.payload?.event === "ledger_action");
    const rejLog = logs.find((e) => e.payload?.event === "ledger_action_rejected");
    const errLog = logs.find((e) => e.payload?.event === "ledger_action_error");
    assert.ok(okLog, "expected ledger_action info log");
    assert.ok(rejLog, "expected ledger_action_rejected warn log");
    assert.ok(errLog, "expected ledger_action_error error log");

    for (const entry of [okLog, rejLog, errLog]) {
      assert.equal(entry.payload.uid, uidTag(rawUid));
      assert.equal(entry.payload.householdCode, householdTag(rawCode));
      assertHasTraceFields(entry.payload, entry.payload.event);
      assert.equal(entry.payload.traceId, incomingTraceId);
      assert.equal(entry.payload.spanId, incomingSpanId);
    }
    assert.ok(errLog.payload.error.includes(`households/${householdTag(rawCode)}`));
  });
});

describe("ledgerHealth trace propagation, headers, and completion logging", () => {
  it("propagates traceparent and x-request-id, echoes response headers, and emits completion log", async () => {
    const db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) })
    };
    const handler = createLedgerHealthHandler(() => db, { cacheMs: 0 });
    const res = createMockRes();
    const traceId = "11112222333344445555666677778888";
    const spanId = "9999aaaabbbbcccc";
    const traceparent = `00-${traceId}-${spanId}-01`;

    const logs = await captureLedgerLogs(async () => {
      await handler(
        {
          method: "GET",
          url: "/ledgerHealth",
          headers: {
            traceparent,
            "x-request-id": "req-health-123"
          }
        },
        res
      );
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["x-request-id"], "req-health-123");
    assert.equal(res.headers.traceparent, traceparent);

    const completion = logs.find((e) => e.payload?.event === "ledger_health_request");
    assert.ok(completion, "expected ledger_health_request completion log");
    assert.equal(completion.level, "INFO");
    assert.equal(completion.payload.status, 200);
    assert.equal(typeof completion.payload.latencyMs, "number");
    assert.equal(completion.payload.requestId, "req-health-123");
    assert.equal(completion.payload.traceId, traceId);
    assert.equal(completion.payload.spanId, spanId);
    assertHasTraceFields(completion.payload, "ledgerHealth ok");
  });

  it("propagates x-cloud-trace-context and correlates degraded Firestore readiness warnings", async () => {
    const rawCode = "HERO-5566";
    const db = {
      collection: () => ({
        doc: () => ({
          get: async () => {
            throw new Error(`UNAVAILABLE reading households/${rawCode}/_health/ping`);
          }
        })
      })
    };
    const handler = createLedgerHealthHandler(() => db, { cacheMs: 0 });
    const res = createMockRes();
    const cloudTraceId = "abcdef0123456789abcdef0123456789";

    const logs = await captureLedgerLogs(async () => {
      await handler(
        {
          method: "GET",
          headers: {
            "x-cloud-trace-context": `${cloudTraceId}/42;o=1`
          }
        },
        res
      );
    });

    assert.equal(res.statusCode, 503);
    assert.ok(res.headers["x-request-id"]);
    assert.match(res.headers.traceparent, new RegExp(`^00-${cloudTraceId}-[0-9a-f]{16}-01$`));

    const warnLog = logs.find((e) => e.payload?.event === "ledger_health_firestore_failed");
    const completion = logs.find((e) => e.payload?.event === "ledger_health_request");
    assert.ok(warnLog, "expected readiness warning log");
    assert.ok(completion, "expected HTTP completion log");
    assert.equal(completion.level, "ERROR");
    assert.equal(completion.payload.status, 503);
    assert.equal(warnLog.payload.requestId, res.headers["x-request-id"]);
    assert.equal(warnLog.payload.traceId, cloudTraceId);
    assert.equal(completion.payload.traceId, cloudTraceId);
    assertHasTraceFields(warnLog.payload, "ledgerHealth warn");
    assertHasTraceFields(completion.payload, "ledgerHealth error completion");

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes(rawCode), "health error log must redact households/{code}");
  });
});

describe("ledgerMirrorWalletSummary traced completion and error path redaction", () => {
  it("emits traced completion log on normal writes", async () => {
    const db = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            doc: () => ({
              async get() {
                return { exists: false, data: () => undefined };
              },
              async set() {}
            })
          })
        })
      }),
      async runTransaction(fn) {
        await fn({
          get: async () => ({ exists: false, data: () => undefined }),
          set: () => {}
        });
      }
    };

    const rawCode = "HERO-6677";
    const trigger = createMirrorWalletSummaryTrigger(() => db, {
      now: () => Date.parse("2026-12-23T12:00:00.000Z")
    });

    const logs = await captureLedgerLogs(async () => {
      await trigger.run({
        id: "evt-mirror-ok-1",
        time: "2026-12-23T11:59:30.000Z",
        params: { code: rawCode, heroId: "hero_1" },
        data: {
          after: {
            exists: true,
            data: () => ({ balances: { GOLD_POINTS: 25 }, version: 1 })
          }
        }
      });
    });

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes(rawCode), "mirror completion log must not leak household code");

    const complete = logs.find((e) => e.payload?.event === "ledger_mirror_complete");
    assert.ok(complete, "expected ledger_mirror_complete log");
    assert.equal(complete.level, "INFO");
    assert.equal(complete.payload.status, 200);
    assert.equal(typeof complete.payload.latencyMs, "number");
    assert.equal(complete.payload.householdCode, householdTag(rawCode));
    assert.equal(complete.payload.heroId, "hero_1");
    assertHasTraceFields(complete.payload, "mirror complete");
  });

  it("redacts households/{code} in error logs and includes trace fields on mirror failure", async () => {
    const rawCode = "HERO-7788";
    const db = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            doc: () => ({})
          })
        })
      }),
      async runTransaction() {
        throw new Error(`Permission denied on projects/p/databases/(default)/documents/households/${rawCode}/public/walletSummary`);
      }
    };

    const trigger = createMirrorWalletSummaryTrigger(() => db, {
      now: () => Date.parse("2026-12-23T12:00:00.000Z")
    });

    const logs = await captureLedgerLogs(async () => {
      await assert.rejects(
        () =>
          trigger.run({
            id: "evt-mirror-err-1",
            time: "2026-12-23T11:59:30.000Z",
            params: { code: rawCode, heroId: "hero_1" },
            data: {
              after: {
                exists: true,
                data: () => ({ balances: { GOLD_POINTS: 25 }, version: 1 })
              }
            }
          }),
        /Permission denied/
      );
    });

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes(rawCode), "mirror error log must redact households/{code}");

    const errLog = logs.find((e) => e.payload?.event === "ledger_mirror_error");
    assert.ok(errLog, "expected ledger_mirror_error log");
    assert.equal(errLog.level, "ERROR");
    assert.equal(errLog.payload.householdCode, householdTag(rawCode));
    assert.ok(errLog.payload.error.includes(`households/${householdTag(rawCode)}/public/walletSummary`));
    assertHasTraceFields(errLog.payload, "mirror error");
  });
});

describe("testDataCleanupNightly fatal error handling, per-account errors, and trace context", () => {
  it("logs redacted per-account failures from auth.deleteUsers() inside active trace context", async () => {
    const rawUidOk = "uid-cleanup-ok-1";
    const rawUidBad = "uid-cleanup-bad-2";
    const rawCode = "HERO-8899";

    const mockFirebaseAuth = {
      async listUsers() {
        return {
          users: [
            {
              uid: rawUidOk,
              email: "bot1@example.com",
              providerData: [{ providerId: "password" }],
              metadata: { lastSignInTime: "2026-12-10T00:00:00.000Z", creationTime: "2026-12-10T00:00:00.000Z" }
            },
            {
              uid: rawUidBad,
              email: "bot2@example.com",
              providerData: [{ providerId: "password" }],
              metadata: { lastSignInTime: "2026-12-10T00:00:00.000Z", creationTime: "2026-12-10T00:00:00.000Z" }
            }
          ]
        };
      },
      async deleteUsers(uids) {
        assert.deepEqual(uids, [rawUidOk, rawUidBad]);
        const err = new Error(`Internal auth failure linked to households/${rawCode}`);
        err.code = "auth/internal-error";
        return {
          successCount: 1,
          failureCount: 1,
          errors: [{ index: 1, error: err }]
        };
      }
    };

    const emptyDb = {
      collection(name) {
        if (name === "households") {
          const query = {
            orderBy: () => query,
            select: () => query,
            limit: () => query,
            startAfter: () => query,
            get: async () => ({ docs: [] })
          };
          return query;
        }
        return { doc: (id) => ({ path: `${name}/${id}` }) };
      },
      batch() {
        return {
          delete() { return this; },
          async commit() {}
        };
      }
    };

    const job = createTestDataCleanupJob(() => emptyDb, {
      authFactory: () => createCleanupAuth(mockFirebaseAuth),
      nowMs: Date.parse("2026-12-23T12:00:00.000Z")
    });

    const logs = await captureLedgerLogs(async () => {
      await job.run({ scheduleTime: "2026-12-23T12:00:00.000Z" });
    });

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes(rawUidOk), "raw UID must never appear in cleanup logs");
    assert.ok(!serialized.includes(rawUidBad), "failed raw UID must never appear in cleanup logs");
    assert.ok(!serialized.includes(rawCode), "raw household code must never appear in cleanup logs");

    const authErrLog = logs.find((e) => e.payload?.event === "test_data_cleanup_auth_delete_error");
    const summaryLog = logs.find((e) => e.payload?.event === "test_data_cleanup_summary");
    assert.ok(authErrLog, "expected per-account auth delete warning log");
    assert.ok(summaryLog, "expected cleanup summary log");

    assert.equal(authErrLog.payload.uid, uidTag(rawUidBad));
    assert.equal(authErrLog.payload.errorCode, "auth/internal-error");
    assert.ok(authErrLog.payload.reason.includes(`households/${householdTag(rawCode)}`));
    assertHasTraceFields(authErrLog.payload, "cleanup auth error");
    assertHasTraceFields(summaryLog.payload, "cleanup summary");
    assert.equal(authErrLog.payload.traceId, summaryLog.payload.traceId);
    assert.equal(summaryLog.level, "WARNING");
    assert.equal(summaryLog.payload.errors, 1);
  });

  it("catches, logs with trace fields, and rethrows top-level fatal exceptions", async () => {
    const rawCode = "HERO-1010";
    const failingAuth = {
      async listAccounts() {
        throw new Error(`Fatal Auth outage touching households/${rawCode}`);
      },
      async deleteAccounts() {
        return { deleted: 0, failed: 0 };
      }
    };
    const job = createTestDataCleanupJob(() => ({}), {
      authFactory: () => failingAuth
    });

    const logs = await captureLedgerLogs(async () => {
      await assert.rejects(
        () => job.run({ scheduleTime: "2026-12-23T12:00:00.000Z" }),
        /Fatal Auth outage/
      );
    });

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes(rawCode), "fatal cleanup error log must redact households/{code}");

    const fatalLog = logs.find((e) => e.payload?.event === "test_data_cleanup_fatal_error");
    assert.ok(fatalLog, "expected test_data_cleanup_fatal_error log");
    assert.equal(fatalLog.level, "ERROR");
    assert.equal(fatalLog.payload.status, 500);
    assert.ok(fatalLog.payload.error.includes(`households/${householdTag(rawCode)}`));
    assertHasTraceFields(fatalLog.payload, "cleanup fatal");
  });
});

describe("ledgerReconcileNightly trace context, and outbound ntfy headers", () => {
  it("binds no Secret Manager secrets, so deploys do not depend on secrets that may not exist", () => {
    assert.ok(!JSON.stringify(ledgerIndex.ledgerReconcileNightly.__endpoint).includes("NTFY_"));
  });

  it("executes inside a trace context, attaches X-Request-Id and traceparent to ntfy POSTs, and reads NTFY env settings", async () => {
    const rawCode = "HERO-2468";
    const hhRef = {
      id: rawCode,
      collection(sub) {
        if (sub === "wallets") {
          return {
            async get() {
              return {
                docs: [
                  {
                    id: "hero_1",
                    exists: true,
                    data: () => ({
                      version: 1,
                      balances: { GOLD_POINTS: 500, HABIT_TOKENS: 0, HERO_XP: 0 },
                      held: { GOLD_POINTS: 0 },
                      pets: {}
                    })
                  }
                ]
              };
            },
            doc: () => ({
              id: "hero_1",
              async get() {
                return {
                  id: "hero_1",
                  exists: true,
                  data: () => ({
                    version: 1,
                    balances: { GOLD_POINTS: 500, HABIT_TOKENS: 0, HERO_XP: 0 },
                    held: { GOLD_POINTS: 0 },
                    pets: {}
                  })
                };
              }
            })
          };
        }
        if (sub === "ledger_config") {
          return {
            doc: () => ({
              async get() { return { exists: false, data: () => undefined }; },
              async set() {}
            })
          };
        }
        if (sub === "ledger_transactions") {
          const tq = {
            where: () => tq,
            orderBy: () => tq,
            limit: () => tq,
            startAfter: () => tq,
            async get() { return { empty: true, size: 0, docs: [], forEach() {} }; }
          };
          return tq;
        }
        if (sub === "ledger_reports") {
          return {
            doc: () => ({
              async get() { return { exists: false, data: () => undefined }; },
              async set() {}
            })
          };
        }
        throw new Error(`Unexpected subcollection ${sub}`);
      }
    };

    const db = {
      batch() {
        return {
          set() { return this; },
          async commit() {}
        };
      },
      collection(name) {
        assert.equal(name, "households");
        return {
          doc: () => hhRef,
          where() {
            const q = {
              orderBy: () => q,
              select: () => q,
              limit: () => q,
              startAfter: () => q,
              async get() {
                return {
                  empty: false,
                  size: 1,
                  docs: [
                    {
                      id: rawCode,
                      ref: hhRef,
                      data: () => ({})
                    }
                  ]
                };
              }
            };
            return q;
          }
        };
      }
    };

    const origUrl = process.env.NTFY_URL;
    const origOpsToken = process.env.NTFY_OPS_TOKEN;
    const origTopic = process.env.NTFY_OPS_TOPIC;
    process.env.NTFY_URL = "https://ntfy.ops.example";
    process.env.NTFY_OPS_TOKEN = "secret-ops-token-123";
    delete process.env.NTFY_OPS_TOPIC;

    const outbound = [];
    const fetchImpl = async (url, init) => {
      outbound.push({ url, init });
      return { ok: true, status: 200 };
    };

    try {
      const job = createNightlyReconcileJob(() => db, {
        fetchImpl,
        getDateKey: () => "2026-12-23"
      });

      const logs = await captureLedgerLogs(async () => {
        await job.run({ scheduleTime: "2026-12-23T12:00:00.000Z" });
      });

      assert.equal(outbound.length, 1);
      assert.equal(outbound[0].url, "https://ntfy.ops.example/little-heroes-ops");
      assert.equal(outbound[0].init.headers.Authorization, "Bearer secret-ops-token-123");
      assert.ok(outbound[0].init.headers["X-Request-Id"], "outbound ntfy request must carry X-Request-Id");
      assert.match(outbound[0].init.headers.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/);

      const summaryLog = logs.find((e) => e.payload?.event === "ledger_reconcile_summary");
      const driftLog = logs.find((e) => e.payload?.event === "reconcile_drift");
      assert.ok(summaryLog, "expected ledger_reconcile_summary log");
      assert.ok(driftLog, "expected reconcile_drift log");
      assertHasTraceFields(summaryLog.payload, "reconcile summary");
      assertHasTraceFields(driftLog.payload, "reconcile drift");

      // Outbound ntfy headers match the job's active trace context
      assert.equal(outbound[0].init.headers["X-Request-Id"], summaryLog.payload.requestId);
      assert.ok(outbound[0].init.headers.traceparent.includes(summaryLog.payload.traceId));

      const serialized = JSON.stringify(logs);
      assert.ok(!serialized.includes(rawCode), "reconcile logs must not contain raw household code");
      assert.ok(!serialized.includes("secret-ops-token-123"), "reconcile logs must not contain ntfy secret");
      assert.equal(summaryLog.payload.service, SERVICE_NAME);
    } finally {
      if (origUrl === undefined) delete process.env.NTFY_URL;
      else process.env.NTFY_URL = origUrl;
      if (origOpsToken === undefined) delete process.env.NTFY_OPS_TOKEN;
      else process.env.NTFY_OPS_TOKEN = origOpsToken;
      if (origTopic === undefined) delete process.env.NTFY_OPS_TOPIC;
      else process.env.NTFY_OPS_TOPIC = origTopic;
    }
  });

  it("logs ledger_reconcile_fatal_error with trace fields and redacted path on fatal exception", async () => {
    const rawCode = "HERO-9090";
    const failingDb = {
      collection() {
        return {
          where() {
            const q = {
              orderBy: () => q,
              select: () => q,
              limit: () => q,
              async get() {
                throw new Error(`Fatal Firestore failure on households/${rawCode}`);
              }
            };
            return q;
          }
        };
      }
    };

    const job = createNightlyReconcileJob(() => failingDb, {
      getDateKey: () => "2026-12-23"
    });

    const logs = await captureLedgerLogs(async () => {
      await assert.rejects(
        () => job.run({ scheduleTime: "2026-12-23T12:00:00.000Z" }),
        /Fatal Firestore failure/
      );
    });

    const fatalLog = logs.find((e) => e.payload?.event === "ledger_reconcile_fatal_error");
    assert.ok(fatalLog, "expected ledger_reconcile_fatal_error log");
    assert.equal(fatalLog.level, "ERROR");
    assert.equal(fatalLog.payload.status, 500);
    assert.ok(!JSON.stringify(logs).includes(rawCode));
    assert.ok(fatalLog.payload.error.includes(`households/${householdTag(rawCode)}`));
    assertHasTraceFields(fatalLog.payload, "reconcile fatal");
  });
});
