import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  RATE_LIMIT_MAX_KEYS,
  getRateLimitStoreSize,
  getRequestIp,
  isRateLimited,
  resetRateLimitStoreForTest,
  resolveTrustProxyHops,
  voiceApiApp
} from "../lib/voiceApi.js";

test("resolveTrustProxyHops handles local, Cloud Functions/Run, and explicit TRUST_PROXY_HOPS", () => {
  assert.equal(resolveTrustProxyHops({}), 0);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: "voice-api" }), 1);
  assert.equal(resolveTrustProxyHops({ FUNCTION_TARGET: "api" }), 1);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: "voice-api", TRUST_PROXY_HOPS: "0" }), 0);
  assert.equal(resolveTrustProxyHops({ TRUST_PROXY_HOPS: "2" }), 2);
});

test("getRequestIp ignores spoofed X-Forwarded-For and reads req.ip or socket.remoteAddress", () => {
  assert.equal(
    getRequestIp({
      ip: "203.0.113.10",
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.10" },
      socket: { remoteAddress: "10.0.0.1" }
    }),
    "203.0.113.10"
  );
  assert.equal(
    getRequestIp({
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.10" },
      socket: { remoteAddress: "127.0.0.1" }
    }),
    "127.0.0.1"
  );
});

test("voiceApi rateLimitHits evicts expired keys and stays within RATE_LIMIT_MAX_KEYS", () => {
  resetRateLimitStoreForTest();
  const baseNow = 1_700_000_000_000;

  for (let i = 0; i < RATE_LIMIT_MAX_KEYS; i += 1) {
    assert.equal(isRateLimited(`expired:${i}`, 5, 1000, baseNow), false);
  }
  assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_KEYS);

  assert.equal(isRateLimited("fresh:1", 5, 60_000, baseNow + 2000), false);
  assert.equal(getRateLimitStoreSize(), 1);

  resetRateLimitStoreForTest();
  for (let i = 0; i < RATE_LIMIT_MAX_KEYS + 300; i += 1) {
    isRateLimited(`flood:${i}`, 5, 60_000, baseNow);
    assert.ok(getRateLimitStoreSize() <= RATE_LIMIT_MAX_KEYS);
  }
  assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_KEYS);
  resetRateLimitStoreForTest();
});

test("voiceApiApp enforces rate limits against rotating leftmost X-Forwarded-For headers", async () => {
  resetRateLimitStoreForTest();
  const prevTrustProxy = voiceApiApp.get("trust proxy");
  voiceApiApp.set("trust proxy", 1);

  const server = http.createServer(voiceApiApp);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  const postBedtime = (xff) => new Promise((resolve, reject) => {
    const body = JSON.stringify({ heroName: "Milo", petName: "Rex", actNumber: 1 });
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: "/api/gemini/bedtime-story",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "X-Forwarded-For": xff
      }
    }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });

  try {
    const statuses = [];
    for (let i = 1; i <= 23; i += 1) {
      statuses.push(await postBedtime(`198.51.100.${i}, 203.0.113.10`));
    }
    const blocked = statuses.filter((s) => s === 429).length;
    assert.equal(blocked, 3, `expected 3 rate-limited responses out of 23, got ${statuses.join(", ")}`);
  } finally {
    voiceApiApp.set("trust proxy", prevTrustProxy);
    resetRateLimitStoreForTest();
    await new Promise((resolve) => server.close(resolve));
  }
});
