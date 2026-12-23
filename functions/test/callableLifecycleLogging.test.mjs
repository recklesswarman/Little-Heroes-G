import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const loggerMod = require("firebase-functions/logger");
const { HttpsError } = require("firebase-functions/v2/https");
const {
  SERVICE_NAME,
  runCallableWithTrace,
  statusFromError,
  logSecurityEvent,
} = require("../lib/logging.js");
const { chatWithPet, handleChatWithPet } = require("../lib/petCompanion.js");
const {
  updateCompanionSettings,
  getParentInsights,
  handleUpdateCompanionSettings,
  handleGetParentInsights,
} = require("../lib/parentPortal.js");
const {
  verifyChoreSubmission,
  generateDailyMicroQuests,
} = require("../lib/subagents.js");

const SAMPLE_TRACE_ID = "11112222333344445555666677778888";
const SAMPLE_SPAN_ID = "aaaabbbbccccdddd";
const SAMPLE_TRACEPARENT = `00-${SAMPLE_TRACE_ID}-${SAMPLE_SPAN_ID}-01`;

async function captureLogs(fn) {
  const logs = [];
  const origInfo = loggerMod.info;
  const origWarn = loggerMod.warn;
  const origError = loggerMod.error;
  loggerMod.info = (msg, payload) => logs.push({ severity: "INFO", msg, payload });
  loggerMod.warn = (msg, payload) => logs.push({ severity: "WARNING", msg, payload });
  loggerMod.error = (msg, payload) => logs.push({ severity: "ERROR", msg, payload });
  try {
    await fn();
  } finally {
    loggerMod.info = origInfo;
    loggerMod.warn = origWarn;
    loggerMod.error = origError;
  }
  return logs;
}

describe("statusFromError", () => {
  it("maps HttpsError codes to HTTP statuses and defaults unhandled errors to 500", () => {
    assert.equal(statusFromError(new HttpsError("invalid-argument", "bad")), 400);
    assert.equal(statusFromError(new HttpsError("unauthenticated", "no auth")), 401);
    assert.equal(statusFromError(new HttpsError("permission-denied", "denied")), 403);
    assert.equal(statusFromError(new HttpsError("not-found", "missing")), 404);
    assert.equal(statusFromError(new HttpsError("resource-exhausted", "rate")), 429);
    assert.equal(statusFromError(new HttpsError("internal", "boom")), 500);
    assert.equal(statusFromError(new HttpsError("unavailable", "down")), 503);
    assert.equal(statusFromError(new Error("unexpected")), 500);
    assert.equal(statusFromError("raw string"), 500);
  });
});

describe("runCallableWithTrace lifecycle logging", () => {
  it("emits one canonical INFO callable_request log on success with trace fields and latencyMs", async () => {
    let result;
    const logs = await captureLogs(async () => {
      result = await runCallableWithTrace(
        {
          data: {
            heroId: "hero_1",
            _trace: { requestId: "req-ok-123", traceparent: SAMPLE_TRACEPARENT },
          },
          rawRequest: { headers: {} },
        },
        async (_ctx, cleanData) => {
          assert.equal("_trace" in cleanData, false);
          return { ok: true };
        },
        "chatWithPet"
      );
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(logs.length, 1);
    const entry = logs[0];
    assert.equal(entry.severity, "INFO");
    assert.equal(entry.payload.service, SERVICE_NAME);
    assert.equal(entry.payload.event, "callable_request");
    assert.equal(entry.payload.functionName, "chatWithPet");
    assert.equal(entry.payload.status, 200);
    assert.equal(typeof entry.payload.latencyMs, "number");
    assert.ok(entry.payload.latencyMs >= 0);
    assert.equal(entry.payload.requestId, "req-ok-123");
    assert.equal(entry.payload.traceId, SAMPLE_TRACE_ID);
    assert.ok(entry.payload["logging.googleapis.com/trace"]);
  });

  it("defaults functionName to 'unknown' when omitted for backward compatibility", async () => {
    const logs = await captureLogs(async () => {
      await runCallableWithTrace(
        { data: { _trace: { requestId: "req-default-fn" } }, rawRequest: { headers: {} } },
        async () => "done"
      );
    });

    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.event, "callable_request");
    assert.equal(logs[0].payload.functionName, "unknown");
    assert.equal(logs[0].payload.status, 200);
    assert.equal(logs[0].payload.requestId, "req-default-fn");
  });

  it("logs WARNING callable_rejected with status 400 and rethrows HttpsError('invalid-argument')", async () => {
    const originalErr = new HttpsError("invalid-argument", "heroId is required");
    let caught = null;

    const logs = await captureLogs(async () => {
      try {
        await runCallableWithTrace(
          {
            data: { _trace: { requestId: "req-bad-400", traceparent: SAMPLE_TRACEPARENT } },
            rawRequest: { headers: {} },
          },
          async () => {
            throw originalErr;
          },
          "updateCompanionSettings"
        );
      } catch (err) {
        caught = err;
      }
    });

    assert.strictEqual(caught, originalErr);
    assert.equal(logs.length, 1);
    const entry = logs[0];
    assert.equal(entry.severity, "WARNING");
    assert.equal(entry.payload.service, SERVICE_NAME);
    assert.equal(entry.payload.event, "callable_rejected");
    assert.equal(entry.payload.functionName, "updateCompanionSettings");
    assert.equal(entry.payload.status, 400);
    assert.equal(entry.payload.errorCode, "invalid-argument");
    assert.equal(entry.payload.error, "heroId is required");
    assert.equal(entry.payload.requestId, "req-bad-400");
    assert.equal(entry.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(typeof entry.payload.latencyMs, "number");
  });

  it("logs ERROR callable_error with status 500 and errorCode 'internal' on unhandled Error and rethrows unchanged", async () => {
    const originalErr = new Error("Firestore connection reset");
    let caught = null;

    const logs = await captureLogs(async () => {
      try {
        await runCallableWithTrace(
          {
            data: { _trace: { requestId: "req-err-500", traceparent: SAMPLE_TRACEPARENT } },
            rawRequest: { headers: {} },
          },
          async () => {
            throw originalErr;
          },
          "verifyChoreSubmission"
        );
      } catch (err) {
        caught = err;
      }
    });

    assert.strictEqual(caught, originalErr);
    assert.equal(logs.length, 1);
    const entry = logs[0];
    assert.equal(entry.severity, "ERROR");
    assert.equal(entry.payload.service, SERVICE_NAME);
    assert.equal(entry.payload.event, "callable_error");
    assert.equal(entry.payload.functionName, "verifyChoreSubmission");
    assert.equal(entry.payload.status, 500);
    assert.equal(entry.payload.errorCode, "internal");
    assert.equal(entry.payload.error, "Firestore connection reset");
    assert.equal(entry.payload.requestId, "req-err-500");
    assert.equal(entry.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(typeof entry.payload.latencyMs, "number");
  });

  it("logs ERROR callable_error with status 503 for HttpsError('unavailable')", async () => {
    const originalErr = new HttpsError("unavailable", "AI backend overloaded");
    let caught = null;

    const logs = await captureLogs(async () => {
      try {
        await runCallableWithTrace(
          {
            data: { _trace: { requestId: "req-err-503", traceparent: SAMPLE_TRACEPARENT } },
            rawRequest: { headers: {} },
          },
          async () => {
            throw originalErr;
          },
          "generateDailyMicroQuests"
        );
      } catch (err) {
        caught = err;
      }
    });

    assert.strictEqual(caught, originalErr);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].severity, "ERROR");
    assert.equal(logs[0].payload.event, "callable_error");
    assert.equal(logs[0].payload.status, 503);
    assert.equal(logs[0].payload.errorCode, "unavailable");
  });
});

describe("logSecurityEvent active trace propagation", () => {
  it("attaches active requestId, traceId, and logging.googleapis.com/trace automatically inside runCallableWithTrace", async () => {
    const logs = await captureLogs(async () => {
      await runCallableWithTrace(
        {
          data: { _trace: { requestId: "req-sec-77", traceparent: SAMPLE_TRACEPARENT } },
          rawRequest: { headers: {} },
        },
        async () => {
          logSecurityEvent({
            event: "auth_denied",
            reason: "unauthorized_parent",
            functionName: "updateCompanionSettings",
          });
          return { ok: true };
        },
        "updateCompanionSettings"
      );
    });

    const sec = logs.find((l) => l.payload?.category === "security");
    assert.ok(sec, "Expected a security_event log");
    assert.equal(sec.payload.requestId, "req-sec-77");
    assert.equal(sec.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(sec.payload.spanId, SAMPLE_SPAN_ID);
    assert.ok(sec.payload["logging.googleapis.com/trace"]);
  });

  it("keeps requestId null and omits traceId when called outside a trace context", async () => {
    const logs = await captureLogs(async () => {
      logSecurityEvent({
        event: "auth_denied",
        reason: "no_trace",
      });
    });

    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.requestId, null);
    assert.equal("traceId" in logs[0].payload, false);
  });
});

describe("chatWithPet _trace.requestId correlation", () => {
  it("logs the exact _trace.requestId on logInfo, logWarn, logSecurityEvent, and canonical completion without x-request-id header", async () => {
    const CLIENT_REQ_ID = "browser-chat-req-999";

    // 1. Auth denial path (security_event + callable_rejected)
    const authDenialLogs = await captureLogs(async () => {
      await assert.rejects(
        runCallableWithTrace(
          {
            data: {
              message: "Hello pet!",
              _trace: { requestId: CLIENT_REQ_ID, traceparent: SAMPLE_TRACEPARENT },
            },
            rawRequest: { headers: {} },
          },
          (_traceCtx, cleanData) =>
            handleChatWithPet({ auth: null, data: cleanData, rawRequest: { headers: {} } }),
          "chatWithPet"
        ),
        (err) => err.code === "unauthenticated"
      );
    });

    const secEntry = authDenialLogs.find((l) => l.payload?.category === "security");
    const canonEntry = authDenialLogs.find((l) => l.payload?.event === "callable_rejected");
    assert.ok(secEntry, "Expected security_event log");
    assert.ok(canonEntry, "Expected callable_rejected log");
    assert.equal(secEntry.payload.requestId, CLIENT_REQ_ID);
    assert.equal(secEntry.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(canonEntry.payload.requestId, CLIENT_REQ_ID);
    assert.equal(canonEntry.payload.traceId, SAMPLE_TRACE_ID);

    // 2. Full success path with internal logInfo + logWarn + canonical callable_request
    const makeColl = (collPath) => {
      const query = {
        path: collPath,
        where() {
          return query;
        },
        orderBy() {
          return {
            limit() {
              return {
                async get() {
                  throw new Error("Simulated history read warn");
                },
              };
            },
          };
        },
        count() {
          return {
            async get() {
              return { data: () => ({ count: 0 }) };
            },
          };
        },
        doc(id) {
          const docPath = `${collPath}/${id || "auto"}`;
          return {
            path: docPath,
            async get() {
              if (docPath === "households/FAM-1234") {
                return { exists: true, data: () => ({ heroes: [{ id: "hero_1", name: "Leo" }] }) };
              }
              if (docPath === "households/FAM-1234/members/uid_kid") {
                return { exists: true, data: () => ({ role: "device" }) };
              }
              return { exists: false, data: () => undefined };
            },
            collection(sub) {
              return makeColl(`${docPath}/${sub}`);
            },
          };
        },
      };
      return query;
    };

    const mockDb = {
      collection: (name) => makeColl(name),
      async runTransaction(fn) {
        const tx = {
          async get() {
            return { exists: false, data: () => undefined };
          },
          set() {},
        };
        return fn(tx);
      },
      batch() {
        return {
          set() {},
          async commit() {
            throw new Error("Simulated history write warn");
          },
        };
      },
    };

    const mockAi = {
      models: {
        async generateContent() {
          return { text: "Woof! Great job today, Leo! What adventure is next?" };
        },
      },
    };

    const chatLogs = await captureLogs(async () => {
      const res = await runCallableWithTrace(
        {
          data: {
            householdCode: "FAM-1234",
            heroId: "hero_1",
            petId: "sparky",
            clientHour: 12,
            message: "I brushed my teeth!",
            _trace: { requestId: CLIENT_REQ_ID, traceparent: SAMPLE_TRACEPARENT },
          },
          rawRequest: { headers: {} },
        },
        (_traceCtx, cleanData) =>
          handleChatWithPet(
            { auth: { uid: "uid_kid" }, data: cleanData, rawRequest: { headers: {} } },
            { db: mockDb, createAI: () => mockAi }
          ),
        "chatWithPet"
      );
      assert.ok(res.reply);
    });

    assert.ok(chatLogs.some((l) => l.severity === "INFO" && l.payload?.event === "chat_reply_diagnostics"));
    assert.ok(chatLogs.some((l) => l.severity === "WARNING" && l.payload?.event === "chat_history_save_error"));
    assert.ok(chatLogs.some((l) => l.severity === "INFO" && l.payload?.event === "callable_request"));
    for (const entry of chatLogs) {
      assert.equal(
        entry.payload.requestId,
        CLIENT_REQ_ID,
        `Expected requestId ${CLIENT_REQ_ID} on event ${entry.payload?.event}, got ${entry.payload?.requestId}`
      );
      assert.equal(entry.payload.traceId, SAMPLE_TRACE_ID);
    }
  });
});

describe("updateCompanionSettings and getParentInsights correlation", () => {
  it("logs security_event and callable_rejected with identical requestId and traceId on updateCompanionSettings auth denial", async () => {
    const REQ_ID = "req-parent-deny-42";
    const logs = await captureLogs(async () => {
      await assert.rejects(
        runCallableWithTrace(
          {
            data: { _trace: { requestId: REQ_ID, traceparent: SAMPLE_TRACEPARENT } },
            rawRequest: { headers: {} },
          },
          async (_traceCtx, cleanData) => handleUpdateCompanionSettings({}, null, cleanData),
          "updateCompanionSettings"
        ),
        (err) => err.code === "unauthenticated"
      );
    });

    const sec = logs.find((l) => l.payload?.category === "security");
    const rejected = logs.find((l) => l.payload?.event === "callable_rejected");
    assert.ok(sec, "Expected security_event");
    assert.ok(rejected, "Expected callable_rejected");
    assert.equal(sec.payload.requestId, REQ_ID);
    assert.equal(rejected.payload.requestId, REQ_ID);
    assert.equal(sec.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(rejected.payload.traceId, SAMPLE_TRACE_ID);
    assert.equal(rejected.payload.status, 401);
    assert.equal(rejected.payload.errorCode, "unauthenticated");
  });

  it("emits only one canonical callable_error (no duplicate parent_insights_error) on unhandled failure in handleGetParentInsights", async () => {
    const REQ_ID = "req-insights-500";
    const failingDb = {
      collection() {
        return {
          doc() {
            return {
              async get() {
                throw new Error("Simulated Firestore crash");
              },
              collection() {
                return {
                  doc() {
                    return {
                      async get() {
                        throw new Error("Simulated Firestore crash");
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
      async getAll() {
        throw new Error("Simulated Firestore crash");
      },
    };

    const logs = await captureLogs(async () => {
      await assert.rejects(
        runCallableWithTrace(
          {
            data: {
              householdCode: "FAM-1234",
              _trace: { requestId: REQ_ID, traceparent: SAMPLE_TRACEPARENT },
            },
            rawRequest: { headers: {} },
          },
          async (traceCtx, cleanData) =>
            handleGetParentInsights(
              failingDb,
              { uid: "parent_1", signInProvider: "google.com" },
              cleanData,
              { requestId: traceCtx.requestId }
            ),
          "getParentInsights"
        ),
        (err) => err instanceof Error && err.message === "Simulated Firestore crash"
      );
    });

    const errorLogs = logs.filter((l) => l.severity === "ERROR");
    assert.equal(errorLogs.length, 1, `Expected exactly 1 ERROR log, got ${errorLogs.length}`);
    assert.equal(errorLogs[0].payload.event, "callable_error");
    assert.equal(errorLogs[0].payload.functionName, "getParentInsights");
    assert.equal(errorLogs[0].payload.status, 500);
    assert.equal(errorLogs[0].payload.errorCode, "internal");
    assert.equal(errorLogs[0].payload.requestId, REQ_ID);
    assert.equal(errorLogs[0].payload.traceId, SAMPLE_TRACE_ID);
  });
});

describe("all five exported callables emit canonical lifecycle logs with explicit functionName", () => {
  const exportedCallables = [
    ["chatWithPet", chatWithPet],
    ["verifyChoreSubmission", verifyChoreSubmission],
    ["generateDailyMicroQuests", generateDailyMicroQuests],
    ["updateCompanionSettings", updateCompanionSettings],
    ["getParentInsights", getParentInsights],
  ];

  for (const [expectedName, callableFn] of exportedCallables) {
    it(`${expectedName} emits canonical log with functionName '${expectedName}' and correlated trace`, async () => {
      const reqId = `req-exported-${expectedName}`;
      const logs = await captureLogs(async () => {
        await assert.rejects(
          callableFn.run({
            auth: undefined,
            data: { _trace: { requestId: reqId, traceparent: SAMPLE_TRACEPARENT } },
            rawRequest: { headers: {} },
          }),
          (err) => err.code === "unauthenticated"
        );
      });

      const canonical = logs.filter(
        (l) =>
          l.payload?.event === "callable_request" ||
          l.payload?.event === "callable_rejected" ||
          l.payload?.event === "callable_error"
      );
      assert.equal(canonical.length, 1, `Expected 1 canonical log for ${expectedName}`);
      assert.equal(canonical[0].payload.service, SERVICE_NAME);
      assert.equal(canonical[0].payload.functionName, expectedName);
      assert.equal(canonical[0].payload.status, 401);
      assert.equal(canonical[0].payload.errorCode, "unauthenticated");
      assert.equal(typeof canonical[0].payload.latencyMs, "number");
      assert.equal(canonical[0].payload.requestId, reqId);
      assert.equal(canonical[0].payload.traceId, SAMPLE_TRACE_ID);

      const sec = logs.find((l) => l.payload?.category === "security");
      assert.ok(sec, `Expected security_event for ${expectedName}`);
      assert.equal(sec.payload.requestId, reqId);
      assert.equal(sec.payload.traceId, SAMPLE_TRACE_ID);
    });
  }
});
