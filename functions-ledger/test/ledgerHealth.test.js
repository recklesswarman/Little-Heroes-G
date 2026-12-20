"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  createLedgerHealthHandler,
  checkLedgerReadiness
} = require("../lib/health");
const ledgerIndex = require("../lib/index");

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

function createPingDb(impl) {
  return {
    collection(name) {
      assert.equal(name, "_health");
      return {
        doc(id) {
          assert.equal(id, "ping");
          return {
            get: impl
          };
        }
      };
    }
  };
}

describe("functions-ledger ledgerHealth", () => {
  it("exports ledgerHealth from functions-ledger/lib/index.js", () => {
    assert.equal(typeof ledgerIndex.ledgerHealth, "function");
  });

  it("returns 200 ok when Firestore _health/ping succeeds and caches for 10 seconds", async () => {
    let calls = 0;
    let fakeNow = 1_000_000;
    const db = createPingDb(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return { exists: false };
    });
    const handler = createLedgerHealthHandler(() => db, {
      cacheMs: 10_000,
      timeoutMs: 500,
      now: () => fakeNow
    });

    // Concurrent requests deduplicate in-flight probe
    const responses = Array.from({ length: 5 }, () => createMockRes());
    await Promise.all(responses.map((res) => handler({}, res)));
    for (const res of responses) {
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.body.status, "ok");
      assert.equal(res.body.service, "little-heroes-ledger");
      assert.deepEqual(res.body.checks, { firestore: { ok: true } });
    }
    assert.equal(calls, 1);

    // Within 10s TTL: served from cache
    fakeNow += 5_000;
    const resCached = createMockRes();
    await handler({}, resCached);
    assert.equal(resCached.statusCode, 200);
    assert.equal(calls, 1);

    // After 10s TTL: probes again
    fakeNow += 6_000;
    const resFresh = createMockRes();
    await handler({}, resFresh);
    assert.equal(resFresh.statusCode, 200);
    assert.equal(calls, 2);
  });

  it("returns 503 degraded without leaking raw Firestore errors", async () => {
    const db = createPingDb(async () => {
      throw new Error("PERMISSION_DENIED secret-service-account-token");
    });
    const handler = createLedgerHealthHandler(() => db, { timeoutMs: 500 });
    const res = createMockRes();
    await handler({}, res);

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.status, "degraded");
    assert.deepEqual(res.body.checks, { firestore: { ok: false, error: "unavailable" } });
    assert.ok(!JSON.stringify(res.body).includes("secret-service-account-token"));
  });

  it("returns 503 timeout when Firestore read exceeds timeoutMs", async () => {
    const db = createPingDb(() => new Promise(() => {}));
    const result = await checkLedgerReadiness(() => db, { timeoutMs: 30 });
    assert.equal(result.ok, false);
    assert.equal(result.status, "degraded");
    assert.deepEqual(result.checks, { firestore: { ok: false, error: "timeout" } });
  });
});
