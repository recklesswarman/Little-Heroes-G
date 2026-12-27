"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const loggerMod = require("firebase-functions/logger");
const { HttpsError } = require("firebase-functions/v2/https");
const { dispatchLedgerAction } = require("../lib/handler");

const AUTH = { uid: "uid_kid", email: null, emailVerified: false };

// The first Firestore call the action makes fails with `err`.
function failingDb(err) {
  const fail = async () => { throw err; };
  const ref = { get: fail, collection: () => ({ doc: () => ref }) };
  return { collection: () => ({ doc: () => ref }), doc: () => ref, getAll: fail, runTransaction: fail };
}

async function rejectionAndLog(err) {
  const logs = [];
  const original = loggerMod.error;
  loggerMod.error = (...args) => { logs.push(args.find((a) => a && typeof a === "object")); };
  try {
    const rejection = await dispatchLedgerAction(failingDb(err), AUTH, {
      action: "purchase",
      code: "LOCKTEST1",
      args: { heroId: "hero_a", kind: "fee", itemId: "expedition", clientUuid: "buy_1" }
    }).then(() => assert.fail("expected a rejection"), (e) => e);
    return { rejection, log: logs.find((l) => l?.event === "ledger_action_error") };
  } finally {
    loggerMod.error = original;
  }
}

describe("ledger transactions aborted on lock contention", () => {
  it("tells the caller to retry, and logs the Firestore error", async () => {
    const aborted = Object.assign(new Error("10 ABORTED: Transaction lock timeout."), { code: 10 });
    const { rejection, log } = await rejectionAndLog(aborted);
    assert.ok(rejection instanceof HttpsError);
    assert.equal(rejection.code, "unavailable");
    assert.ok(!rejection.message.includes("ABORTED"), "the raw Firestore error stays on the server");
    assert.equal(log.errorCode, "unavailable");
    assert.equal(log.status, 503);
    assert.match(log.error, /Transaction lock timeout/);
  });

  it("leaves every other failure as it was", async () => {
    for (const err of [new Error("plan is broken"), Object.assign(new Error("13 INTERNAL"), { code: 13 })]) {
      const { rejection, log } = await rejectionAndLog(err);
      assert.equal(rejection, err);
      assert.equal(log.errorCode, "internal");
      assert.equal(log.status, 500);
    }
  });
});
