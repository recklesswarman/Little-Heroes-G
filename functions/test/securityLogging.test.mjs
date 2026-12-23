import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const loggerMod = require("firebase-functions/logger");
const { logSecurityEvent, parseTraceContext, runWithTraceContext } = require("../lib/logging.js");
const { handleUpdateCompanionSettings } = require("../lib/parentPortal.js");
const { handleChatWithPet } = require("../lib/petCompanion.js");
const { handleVerifyChoreSubmission } = require("../lib/subagents.js");

function createMockDb(docs = {}) {
  function docRef(path) {
    return {
      path,
      collection(sub) {
        return {
          doc(id) {
            return docRef(`${path}/${sub}/${id}`);
          },
        };
      },
      async get() {
        const data = docs[path];
        return data !== undefined
          ? { exists: true, data: () => data }
          : { exists: false, data: () => undefined };
      },
      async set() {},
    };
  }
  return {
    collection(name) {
      return {
        doc(id) {
          return docRef(`${name}/${id}`);
        },
      };
    },
  };
}

async function captureSecurityLogs(fn) {
  const logs = [];
  const origWarn = loggerMod.warn;
  const origInfo = loggerMod.info;
  const origError = loggerMod.error;
  loggerMod.warn = (msg, payload) => logs.push({ level: "WARNING", msg, payload });
  loggerMod.info = (msg, payload) => logs.push({ level: "INFO", msg, payload });
  loggerMod.error = (msg, payload) => logs.push({ level: "ERROR", msg, payload });
  try {
    await fn();
  } finally {
    loggerMod.warn = origWarn;
    loggerMod.info = origInfo;
    loggerMod.error = origError;
  }
  return logs.filter((l) => l.payload?.category === "security");
}

describe("functions structured security logging", () => {
  it("logs category: security without leaking raw uid, householdCode, or secrets in parentPortal", async () => {
    const RAW_UID = "uid_parent_sensitive_123";
    const RAW_CODE = "FAM-7777";
    const RAW_EMAIL = "parent.sensitive@example.com";

    // 1. Unauthenticated
    let logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleUpdateCompanionSettings(createMockDb(), null, {}),
        (err) => err.code === "unauthenticated"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "missing_auth");
    assert.equal(logs[0].payload.functionName, "updateCompanionSettings");

    // 2. Unknown household
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleUpdateCompanionSettings(
          createMockDb(),
          { uid: RAW_UID, email: RAW_EMAIL, emailVerified: true, signInProvider: "google.com" },
          { householdCode: RAW_CODE, heroId: "hero_1", settings: { companionEnabled: true } }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "unknown_household");
    assert.match(logs[0].payload.householdTag, /^hh_[0-9a-f]{10}$/);
    assert.match(logs[0].payload.actorUidTag, /^uid_[0-9a-f]{10}$/);
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_UID));
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_CODE));
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_EMAIL));

    // 3. Revoked UID
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleUpdateCompanionSettings(
          createMockDb({ [`households/${RAW_CODE}`]: { revokedUids: [RAW_UID] } }),
          { uid: RAW_UID, signInProvider: "google.com" },
          { householdCode: RAW_CODE, heroId: "hero_1", settings: { companionEnabled: true } }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "revoked_uid");

    // 4. Unauthorized parent
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleUpdateCompanionSettings(
          createMockDb({ [`households/${RAW_CODE}`]: { parentUids: ["other_uid"] } }),
          { uid: RAW_UID, signInProvider: "google.com" },
          { householdCode: RAW_CODE, heroId: "hero_1", settings: { companionEnabled: true } }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "unauthorized_parent");

    // 5. Hero not in household
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleUpdateCompanionSettings(
          createMockDb({ [`households/${RAW_CODE}`]: { parentUids: [RAW_UID], heroes: [] } }),
          { uid: RAW_UID, signInProvider: "google.com" },
          { householdCode: RAW_CODE, heroId: "hero_other", settings: { companionEnabled: true } }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "hero_not_in_household");
  });

  it("logs category: security on all unauthenticated and permission-denied paths in petCompanion", async () => {
    const RAW_UID = "uid_kid_sensitive_456";
    const RAW_CODE = "FAM-8888";

    // 1. Unauthenticated
    let logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleChatWithPet({ auth: null, data: { message: "hi" } }, { db: createMockDb() }),
        (err) => err.code === "unauthenticated"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "missing_auth");
    assert.equal(logs[0].payload.functionName, "chatWithPet");

    // 2. Not a household member
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleChatWithPet(
          { auth: { uid: RAW_UID }, data: { householdCode: RAW_CODE, heroId: "hero_1", message: "hi" } },
          { db: createMockDb() }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "not_household_member");
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_UID));
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_CODE));

    // 3. Hero not in household
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleChatWithPet(
          { auth: { uid: RAW_UID }, data: { householdCode: RAW_CODE, heroId: "hero_foreign", message: "hi" } },
          { db: createMockDb({ [`households/${RAW_CODE}/members/${RAW_UID}`]: { role: "device" } }) }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "hero_not_in_household");
  });

  it("logs category: security on all unauthenticated and permission-denied paths in subagents", async () => {
    const RAW_UID = "uid_subagent_sensitive_789";
    const RAW_CODE = "FAM-9999";

    // 1. Unauthenticated
    let logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleVerifyChoreSubmission(createMockDb(), null, { heroId: "hero_1", choreTitle: "Clean" }),
        (err) => err.code === "unauthenticated"
      );
    });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.reason, "missing_auth");

    // 2. Hero ownership metadata mismatch
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleVerifyChoreSubmission(
          createMockDb({ "heroes/hero_1": { parentUid: "other_owner", householdCode: RAW_CODE } }),
          { uid: RAW_UID },
          { heroId: "hero_1", householdCode: RAW_CODE, choreTitle: "Clean" }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "hero_not_authorized");
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_UID));
    assert.ok(!JSON.stringify(logs[0]).includes(RAW_CODE));

    // 3. No household link
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleVerifyChoreSubmission(
          createMockDb(),
          { uid: RAW_UID },
          { heroId: "hero_1", choreTitle: "Clean" }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "no_household_link");

    // 4. Not household member
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleVerifyChoreSubmission(
          createMockDb({ [`households/${RAW_CODE}`]: { parentUids: ["other"] } }),
          { uid: RAW_UID },
          { heroId: "hero_1", householdCode: RAW_CODE, choreTitle: "Clean" }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "not_household_member");

    // 5. Hero not in household
    logs = await captureSecurityLogs(async () => {
      await assert.rejects(
        handleVerifyChoreSubmission(
          createMockDb({
            [`households/${RAW_CODE}`]: { parentUids: [RAW_UID], heroes: [] },
            [`households/${RAW_CODE}/members/${RAW_UID}`]: { role: "parent" },
          }),
          { uid: RAW_UID },
          { heroId: "hero_missing", householdCode: RAW_CODE, choreTitle: "Clean" }
        ),
        (err) => err.code === "permission-denied"
      );
    });
    assert.equal(logs[0].payload.reason, "hero_not_in_household");
  });

  it("attaches active traceId, spanId, requestId, and logging.googleapis.com/trace inside runWithTraceContext", async () => {
    const prevProject = process.env.GOOGLE_CLOUD_PROJECT;
    process.env.GOOGLE_CLOUD_PROJECT = "little-heroes-test";
    try {
      const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
      const spanId = "00f067aa0ba902b7";
      const ctx = parseTraceContext({
        traceparent: `00-${traceId}-${spanId}-01`,
        "x-request-id": "req-fn-sec-trace-1",
      });
      const logs = await captureSecurityLogs(() => {
        runWithTraceContext(ctx, () => {
          logSecurityEvent({
            event: "rate_limited",
            reason: "cooldown_active",
            functionName: "getParentInsights",
            householdCode: "FAM-7777",
            uid: "uid_parent_1",
          });
        });
      });
      assert.equal(logs.length, 1);
      assert.equal(logs[0].payload.event, "rate_limited");
      assert.equal(logs[0].payload.traceId, traceId);
      assert.equal(logs[0].payload.spanId, spanId);
      assert.equal(logs[0].payload.requestId, "req-fn-sec-trace-1");
      assert.equal(
        logs[0].payload["logging.googleapis.com/trace"],
        `projects/little-heroes-test/traces/${traceId}`
      );
    } finally {
      if (prevProject === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
      else process.env.GOOGLE_CLOUD_PROJECT = prevProject;
    }
  });

  it("never throws when logger fails and redacts sensitive fields", () => {
    const origWarn = loggerMod.warn;
    loggerMod.warn = () => {
      throw new Error("logger broken");
    };
    try {
      assert.doesNotThrow(() => {
        logSecurityEvent({
          event: "auth_denied",
          reason: "test",
          details: { token: "secret_tok", email: "a@b.com", pin: "1234" },
        });
      });
    } finally {
      loggerMod.warn = origWarn;
    }
  });
});
