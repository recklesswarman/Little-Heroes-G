import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  RATE_LIMIT_MAX_KEYS,
  createVoiceApiApp,
  getRateLimitStoreSize,
  getRequestIp,
  isRateLimited,
  isVerifiedHouseholdMember,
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

function createVoiceAuthMockDb(docs, { supportGetAll = true, failGetAll = false } = {}) {
  const getAllCalls = [];
  const docGetCalls = [];

  function projectData(raw, fieldMask) {
    if (!raw || !Array.isArray(fieldMask)) return raw ? { ...raw } : undefined;
    const projected = {};
    for (const field of fieldMask) {
      if (Object.prototype.hasOwnProperty.call(raw, field)) {
        projected[field] = raw[field];
      }
    }
    return projected;
  }

  function makeSnap(docPath, fieldMask) {
    const exists = Object.prototype.hasOwnProperty.call(docs, docPath);
    const data = exists ? projectData(docs[docPath], fieldMask) : undefined;
    return {
      exists,
      id: docPath.split("/").pop(),
      data: () => data,
    };
  }

  function docRef(docPath) {
    return {
      path: docPath,
      async get() {
        docGetCalls.push(docPath);
        return makeSnap(docPath);
      },
      collection(sub) {
        return {
          doc: (id) => docRef(`${docPath}/${sub}/${id}`),
        };
      },
    };
  }

  const db = {
    getAllCalls,
    docGetCalls,
    collection(name) {
      return {
        doc: (id) => docRef(`${name}/${id}`),
      };
    },
  };

  if (supportGetAll) {
    db.getAll = async (...args) => {
      if (failGetAll) {
        throw new Error("Simulated Firestore getAll failure");
      }
      const last = args[args.length - 1];
      const hasOpts = Boolean(last && typeof last === "object" && !("path" in last));
      const readOptions = hasOpts ? last : undefined;
      const refs = hasOpts ? args.slice(0, -1) : args;
      const snaps = refs.map((r) => makeSnap(r.path, readOptions?.fieldMask));
      const householdIdx = refs.findIndex((r) => r.path.split("/").length === 2);
      const householdFull = householdIdx >= 0 ? docs[refs[householdIdx].path] : undefined;
      const householdProjected = householdIdx >= 0 ? snaps[householdIdx].data() : undefined;
      getAllCalls.push({
        paths: refs.map((r) => r.path),
        fieldMask: readOptions?.fieldMask,
        fullHouseholdBytes: householdFull ? Buffer.byteLength(JSON.stringify(householdFull)) : 0,
        projectedHouseholdBytes: householdProjected ? Buffer.byteLength(JSON.stringify(householdProjected)) : 0,
        projectedHouseholdKeys: householdProjected ? Object.keys(householdProjected) : [],
      });
      return snaps;
    };
  }

  return db;
}

test("isVerifiedHouseholdMember projects only revokedUids via db.getAll and excludes large household fields", async () => {
  const largeHousehold = {
    revokedUids: ["uid_revoked"],
    taskForest: { payload: "x".repeat(40_000) },
    habitIslands: { payload: "y".repeat(40_000) },
    taskCompletionLogs: Array.from({ length: 200 }, (_, i) => ({ id: i, text: "log".repeat(30) })),
    expeditionHistory: Array.from({ length: 100 }, (_, i) => ({ id: i, log: "exp".repeat(30) })),
  };
  const db = createVoiceAuthMockDb({
    "households/FAM-VOICE1": largeHousehold,
    "households/FAM-VOICE1/members/uid_member": { role: "device" },
    "households/FAM-VOICE1/members/uid_revoked": { role: "device" },
    "households/FAM-NOREVOKE": { taskForest: { payload: "z".repeat(10_000) } },
    "households/FAM-NOREVOKE/members/uid_member": { role: "parent" },
  });

  assert.equal(await isVerifiedHouseholdMember(db, "FAM-VOICE1", "uid_member"), true);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-VOICE1", "uid_revoked"), false);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-VOICE1", "uid_outsider"), false);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-MISSING", "uid_member"), false);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-NOREVOKE", "uid_member"), true);

  assert.equal(db.docGetCalls.length, 0, "must use db.getAll rather than unprojected doc.get()");
  assert.equal(db.getAllCalls.length, 5);
  for (const call of db.getAllCalls) {
    assert.deepEqual(call.fieldMask, ["revokedUids"]);
    assert.equal(call.paths.length, 2);
  }
  const firstCall = db.getAllCalls[0];
  assert.deepEqual(firstCall.projectedHouseholdKeys, ["revokedUids"]);
  assert.ok(
    firstCall.projectedHouseholdBytes < 200 && firstCall.fullHouseholdBytes > 80_000,
    `expected projected household payload (${firstCall.projectedHouseholdBytes}B) << full (${firstCall.fullHouseholdBytes}B)`
  );
});

test("isVerifiedHouseholdMember falls back to doc.get() when db.getAll is absent", async () => {
  const db = createVoiceAuthMockDb(
    {
      "households/FAM-FALLBACK": { revokedUids: ["uid_revoked"] },
      "households/FAM-FALLBACK/members/uid_ok": { role: "device" },
      "households/FAM-FALLBACK/members/uid_revoked": { role: "device" },
    },
    { supportGetAll: false }
  );

  assert.equal(await isVerifiedHouseholdMember(db, "FAM-FALLBACK", "uid_ok"), true);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-FALLBACK", "uid_revoked"), false);
  assert.equal(await isVerifiedHouseholdMember(db, "FAM-FALLBACK", "uid_outsider"), false);
  assert.equal(db.docGetCalls.length, 6);
});

test("createVoiceApiApp propagates projected auth allow, 403 deny, and 503 Firestore error paths", async () => {
  const okDb = createVoiceAuthMockDb({
    "households/FAM-HTTP1": {
      revokedUids: ["uid_revoked"],
      taskForest: { data: "x".repeat(20_000) },
    },
    "households/FAM-HTTP1/members/uid_revoked": { role: "device" },
  });
  const failDb = createVoiceAuthMockDb({}, { failGetAll: true });

  const postWithDb = async (db, uid) => {
    const app = createVoiceApiApp({
      verifyIdToken: async () => ({ uid }),
      getDb: () => db,
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const body = JSON.stringify({ householdCode: "FAM-HTTP1", heroName: "Milo", petName: "Rex", actNumber: 1 });
      return await new Promise((resolve, reject) => {
        const req = http.request({
          host: "127.0.0.1",
          port,
          path: "/api/gemini/bedtime-story",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
            Authorization: "Bearer test-token",
          },
        }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        });
        req.on("error", reject);
        req.write(body);
        req.end();
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };

  assert.equal(await postWithDb(okDb, "uid_revoked"), 403);
  assert.equal(okDb.getAllCalls.length, 1);
  assert.deepEqual(okDb.getAllCalls[0].fieldMask, ["revokedUids"]);

  assert.equal(await postWithDb(failDb, "uid_any"), 503);
});
