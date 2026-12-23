"use strict";

const crypto = require("node:crypto");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const loggerMod = require("firebase-functions/logger");

const { dispatchLedgerAction } = require("../lib/handler");
const { PIN_SESSION_TTL_MS } = require("../lib/auth");
const { isSecurityAudited, recordSecurityEvent } = require("../lib/securityAudit");
const { parseLedgerTraceContext, runWithLedgerTraceContext } = require("../lib/logging");

const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const CODE = "FAM-9021";
const RETIRED = "HERO-8842";
const OWNER = {
  uid: "uid_owner_secret_1",
  email: "owner.secret@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};
const CO_PARENT = {
  uid: "uid_coparent_secret_2",
  email: "coparent.secret@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};
const INVITEE_EMAIL = "invitee.secret@example.com";

function createMockDb({ onPasskeyTxRead } = {}) {
  const docs = new Map();
  const clone = (v) => {
    if (v === null || v === undefined || typeof v !== "object") return v;
    if (v instanceof Timestamp) return Timestamp.fromMillis(v.toMillis());
    if (Array.isArray(v)) return v.map(clone);
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = clone(val);
    return out;
  };
  function docRef(p) {
    return {
      path: p,
      id: p.split("/").pop(),
      collection: (sub) => collRef(`${p}/${sub}`),
      async get() {
        const exists = docs.has(p);
        const data = exists ? clone(docs.get(p)) : undefined;
        return { exists, id: p.split("/").pop(), data: () => data };
      },
      async set(data, opts) {
        const next = opts && opts.merge && docs.has(p)
          ? { ...clone(docs.get(p)), ...clone(data) }
          : clone(data);
        docs.set(p, next);
      },
      async create(data) {
        if (docs.has(p)) {
          const err = new Error("ALREADY_EXISTS");
          err.code = 6;
          throw err;
        }
        docs.set(p, clone(data));
      },
      async update(data) {
        if (!docs.has(p)) throw new Error(`Document ${p} does not exist`);
        docs.set(p, { ...clone(docs.get(p)), ...clone(data) });
      },
      async delete() {
        docs.delete(p);
      }
    };
  }
  function collRef(p) {
    let autoId = 0;
    return {
      path: p,
      doc: (id) => docRef(`${p}/${id}`),
      async add(data) {
        const ref = docRef(`${p}/auto_${++autoId}`);
        await ref.set(data);
        return ref;
      }
    };
  }
  function splitGetAllArgs(args) {
    const last = args[args.length - 1];
    const hasReadOptions = Boolean(last && typeof last === "object" && !("path" in last));
    const readOptions = hasReadOptions ? last : undefined;
    const refs = hasReadOptions ? args.slice(0, -1) : args;
    return { refs, readOptions };
  }
  function getMaskedSnapshot(ref, fieldMask) {
    return ref.get().then((snap) => {
      if (!snap.exists || !Array.isArray(fieldMask)) return snap;
      const raw = snap.data() || {};
      const masked = {};
      for (const f of fieldMask) {
        if (Object.prototype.hasOwnProperty.call(raw, f)) masked[f] = raw[f];
      }
      return { exists: true, id: snap.id, data: () => masked };
    });
  }
  return {
    _docs: docs,
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...args) {
      const { refs, readOptions } = splitGetAllArgs(args);
      return Promise.all(refs.map((r) => getMaskedSnapshot(r, readOptions?.fieldMask)));
    },
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async (ref) => {
          if (onPasskeyTxRead && ref.path.endsWith("/private/passkeys")) {
            await onPasskeyTxRead(docs, ref.path);
          }
          return ref.get();
        },
        getAll: (...args) => {
          const { refs, readOptions } = splitGetAllArgs(args);
          return Promise.all(refs.map((r) => getMaskedSnapshot(r, readOptions?.fieldMask)));
        },
        set: (ref, data, opts) => writes.push(() => ref.set(data, opts)),
        create: (ref, data) => writes.push(() => ref.create(data)),
        update: (ref, data) => writes.push(() => ref.update(data)),
        delete: (ref) => writes.push(() => ref.delete())
      };
      const result = await fn(tx);
      for (const w of writes) await w();
      return result;
    },
    getAuditDocs(code) {
      const prefix = `households/${code}/security_audit/`;
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), ...v });
      }
      return out;
    }
  };
}

async function captureLogs(fn) {
  const logs = [];
  const origInfo = loggerMod.info;
  const origWarn = loggerMod.warn;
  const origError = loggerMod.error;
  loggerMod.info = (msg, payload) => logs.push({ level: "INFO", msg, payload });
  loggerMod.warn = (msg, payload) => logs.push({ level: "WARNING", msg, payload });
  loggerMod.error = (msg, payload) => logs.push({ level: "ERROR", msg, payload });
  try {
    await fn(logs);
  } finally {
    loggerMod.info = origInfo;
    loggerMod.warn = origWarn;
    loggerMod.error = origError;
  }
  return logs;
}

async function seedHousehold(db) {
  await db.doc(`households/${CODE}`).set({
    syncCode: CODE,
    parentUids: [OWNER.uid, CO_PARENT.uid],
    parentEmails: [OWNER.email, CO_PARENT.email],
    pendingParentEmails: [],
    revokedUids: [],
    parents: [
      { uid: OWNER.uid, email: OWNER.email, role: "owner", status: "active" },
      { uid: CO_PARENT.uid, email: CO_PARENT.email, role: "admin", status: "active" }
    ]
  });
  await db.doc(`households/${CODE}/members/${OWNER.uid}`).set({ uid: OWNER.uid, role: "parent" });
  await db.doc(`households/${CODE}/members/${CO_PARENT.uid}`).set({ uid: CO_PARENT.uid, role: "parent" });
  await db.doc(`households/${CODE}/parent_sessions/${OWNER.uid}`).set({
    uid: OWNER.uid,
    expiresAt: Timestamp.fromMillis(NOW + 60_000)
  });
  await db.doc(`households/${CODE}/parent_sessions/${CO_PARENT.uid}`).set({
    uid: CO_PARENT.uid,
    expiresAt: Timestamp.fromMillis(NOW + 60_000)
  });
}

describe("functions-ledger security guard instrumentation", () => {
  it("records parent_added in security_audit and structured logs without leaking raw email", async () => {
    const db = createMockDb();
    await seedHousehold(db);

    const logs = await captureLogs(async () => {
      const res = await dispatchLedgerAction(
        db,
        OWNER,
        { action: "addParent", code: CODE, args: { email: INVITEE_EMAIL, displayName: "Aunt Bea", deviceId: "dev_owner" } },
        { nowMs: NOW }
      );
      assert.equal(res.added, true);
    });

    const audits = db.getAuditDocs(CODE);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].event, "parent_added");
    assert.equal(audits[0].outcome, "allowed");
    assert.equal(audits[0].severity, "WARNING");
    assert.ok(!JSON.stringify(audits[0]).includes(INVITEE_EMAIL), "audit doc must never leak raw email");
    assert.ok(!JSON.stringify(audits[0]).includes(OWNER.uid), "audit doc must never leak raw uid");

    const secLog = logs.find((l) => l.payload?.event === "parent_added");
    assert.ok(secLog, "structured log must record parent_added");
    assert.equal(secLog.payload.category, "security");
    assert.ok(!JSON.stringify(secLog.payload).includes(INVITEE_EMAIL), "log must never leak raw email");
    assert.ok(!JSON.stringify(secLog.payload).includes(CODE), "log must never leak raw household code");
  });

  it("records parent_removed for owner-removal denial and marks error audited", async () => {
    const db = createMockDb();
    await seedHousehold(db);

    let thrown = null;
    const logs = await captureLogs(async () => {
      try {
        await dispatchLedgerAction(
          db,
          CO_PARENT,
          { action: "removeParent", code: CODE, args: { targetUid: OWNER.uid } },
          { nowMs: NOW }
        );
      } catch (err) {
        thrown = err;
      }
    });

    assert.ok(thrown, "non-owner removing owner must reject");
    assert.equal(thrown.code, "permission-denied");
    assert.equal(isSecurityAudited(thrown), true, "owner-removal denial error must be marked security audited");

    const audits = db.getAuditDocs(CODE);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].event, "parent_removed");
    assert.equal(audits[0].outcome, "denied");
    assert.equal(audits[0].details.reason, "owner_removal_requires_owner");
    assert.match(audits[0].details.targetUid, /^uid_[0-9a-f]{10}$/);
    assert.ok(!JSON.stringify(audits[0]).includes(OWNER.uid));

    const dupCatchAll = logs.filter((l) => l.payload?.event === "auth_denied");
    assert.equal(dupCatchAll.length, 0, "catch-all must not emit duplicate auth_denied");
  });

  it("records parent_removed with hashed revokedUids when owner removes co-parent", async () => {
    const db = createMockDb();
    await seedHousehold(db);

    const logs = await captureLogs(async () => {
      const res = await dispatchLedgerAction(
        db,
        OWNER,
        { action: "removeParent", code: CODE, args: { targetUid: CO_PARENT.uid } },
        { nowMs: NOW }
      );
      assert.equal(res.removed, true);
    });

    const audits = db.getAuditDocs(CODE);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].event, "parent_removed");
    assert.equal(audits[0].outcome, "allowed");
    assert.equal(audits[0].details.revokedUidsUpdated, true);
    assert.equal(audits[0].details.revokedUids.length, 1);
    assert.match(audits[0].details.revokedUids[0], /^uid_[0-9a-f]{10}$/);
    assert.ok(!JSON.stringify(audits[0]).includes(CO_PARENT.uid));
    assert.ok(!JSON.stringify(audits[0]).includes(CO_PARENT.email));

    const secLog = logs.find((l) => l.payload?.event === "parent_removed");
    assert.ok(secLog);
    assert.equal(secLog.payload.category, "security");
  });

  it("logs retired_household_code via logSecurityEvent for joinHousehold, addParent, and createHousehold", async () => {
    const db = createMockDb();
    await db.doc(`households/${RETIRED}`).set({
      syncCode: RETIRED,
      parentUids: [],
      revokedDeviceIds: []
    });

    const logs = await captureLogs(async () => {
      await assert.rejects(
        dispatchLedgerAction(db, OWNER, { action: "joinHousehold", code: RETIRED, args: { deviceId: "d1" } }, { nowMs: NOW }),
        (err) => err.code === "failed-precondition"
      );
      await assert.rejects(
        dispatchLedgerAction(db, OWNER, { action: "addParent", code: RETIRED, args: { email: INVITEE_EMAIL } }, { nowMs: NOW }),
        (err) => err.code === "failed-precondition"
      );
      await assert.rejects(
        dispatchLedgerAction(db, OWNER, { action: "createHousehold", code: RETIRED, args: { name: "Test" } }, { nowMs: NOW }),
        (err) => err.code === "invalid-argument"
      );
    });

    const retiredLogs = logs.filter((l) => l.payload?.event === "retired_household_code");
    assert.equal(retiredLogs.length, 3);
    assert.deepEqual(
      retiredLogs.map((l) => l.payload.details.action).sort(),
      ["addParent", "createHousehold", "joinHousehold"]
    );
    for (const entry of retiredLogs) {
      assert.equal(entry.payload.category, "security");
      assert.equal(entry.payload.outcome, "denied");
      assert.ok(!JSON.stringify(entry.payload).includes(RETIRED), "retired code must be tagged, not raw");
    }
    assert.equal(db.getAuditDocs(RETIRED).length, 0, "retired code rejections use logSecurityEvent, not security_audit docs");
  });

  it("records ERROR passkey_clone_detected and marks audited on transactional counter race", async () => {
    const RP_ID = "littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app";
    const ORIGIN = `https://${RP_ID}`;
    let raced = false;
    const db = createMockDb({
      onPasskeyTxRead: async (docs, path) => {
        if (!raced) {
          raced = true;
          const doc = docs.get(path);
          if (doc?.credentials?.["cred-race"]) {
            // Simulate concurrent sign-in advancing counter from 10 to 15 before our tx commits counter 12
            doc.credentials["cred-race"].counter = 15;
          }
        }
      }
    });
    await seedHousehold(db);
    await db.doc(`households/${CODE}/private/passkeys`).set({
      credentials: {
        "cred-race": {
          id: "cred-race",
          rpId: RP_ID,
          publicKey: Buffer.from([1, 2, 3, 4]).toString("base64url"),
          counter: 10,
          transports: ["internal"],
          label: "Parent Phone",
          ownerUid: OWNER.uid
        }
      },
      failedAttempts: 0,
      lockedUntil: null
    });
    await db.doc(`households/${CODE}/passkey_challenges/${OWNER.uid}`).set({
      kind: "authenticate",
      challenge: "chal-1",
      rpId: RP_ID,
      expiresAt: Timestamp.fromMillis(NOW + 60_000)
    });

    let thrown = null;
    const logs = await captureLogs(async () => {
      try {
        await dispatchLedgerAction(
          db,
          OWNER,
          {
            action: "passkeyAuthFinish",
            code: CODE,
            args: { rpId: RP_ID, origin: ORIGIN, deviceId: "dev_owner", response: { id: "cred-race" } }
          },
          {
            nowMs: NOW,
            verifyPasskeyAuth: async () => ({
              verified: true,
              authenticationInfo: { newCounter: 12 }
            })
          }
        );
      } catch (err) {
        thrown = err;
      }
    });

    assert.ok(thrown, "transactional clone race must reject");
    assert.equal(thrown.code, "permission-denied");
    assert.equal(isSecurityAudited(thrown), true, "clone race error must be marked audited");

    const audits = db.getAuditDocs(CODE);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].event, "passkey_clone_detected");
    assert.equal(audits[0].outcome, "clone_detected");
    assert.equal(audits[0].severity, "ERROR");
    assert.equal(audits[0].details.reason, "clone_counter_race");
    assert.equal(audits[0].details.storedCounter, 15);
    assert.equal(audits[0].details.newCounter, 12);

    const errLog = logs.find((l) => l.level === "ERROR" && l.payload?.event === "passkey_clone_detected");
    assert.ok(errLog, "ERROR passkey_clone_detected log must be emitted");
    assert.equal(logs.filter((l) => l.payload?.event === "auth_denied").length, 0, "must not double-log auth_denied");
  });

  it("emits ERROR security_audit_write_failed with details.originalEvent and active trace context on Firestore failure", async () => {
    const prevProj = process.env.GOOGLE_CLOUD_PROJECT;
    process.env.GOOGLE_CLOUD_PROJECT = "little-heroes-test";
    try {
      const traceId = "77777777777777777777777777777777";
      const spanId = "8888888888888888";
      const ctx = parseLedgerTraceContext({
        traceparent: `00-${traceId}-${spanId}-01`,
        "x-request-id": "req-ledger-audit-fail-1"
      });
      const failingDb = {
        collection() {
          return {
            doc() {
              return {
                collection() {
                  return {
                    async add() {
                      throw new Error("Simulated Firestore write outage");
                    }
                  };
                }
              };
            }
          };
        }
      };

      const logs = await captureLogs(async () => {
        await runWithLedgerTraceContext(ctx, async () => {
          await recordSecurityEvent(failingDb, CODE, OWNER, {
            event: "pin_verify",
            outcome: "ok",
            nowMs: NOW
          });
        });
      });

      const origLog = logs.find((l) => l.payload?.event === "pin_verify");
      assert.ok(origLog, "original security event must be logged with trace context");
      assert.equal(origLog.payload.traceId, traceId);
      assert.equal(origLog.payload.spanId, spanId);
      assert.equal(origLog.payload.requestId, "req-ledger-audit-fail-1");
      assert.equal(origLog.payload["logging.googleapis.com/trace"], `projects/little-heroes-test/traces/${traceId}`);

      const errLog = logs.find((l) => l.payload?.event === "security_audit_write_failed");
      assert.ok(errLog, "Firestore failure must emit event security_audit_write_failed");
      assert.equal(errLog.level, "ERROR");
      assert.equal(errLog.payload.severity, "ERROR");
      assert.equal(errLog.payload.category, "security");
      assert.equal(errLog.payload.details.originalEvent, "pin_verify");
      assert.match(errLog.payload.error, /Simulated Firestore write outage/);
      assert.equal(errLog.payload.traceId, traceId);
      assert.equal(errLog.payload.spanId, spanId);
      assert.equal(errLog.payload.requestId, "req-ledger-audit-fail-1");
      assert.equal(errLog.payload["logging.googleapis.com/trace"], `projects/little-heroes-test/traces/${traceId}`);
    } finally {
      if (prevProj === undefined) delete process.env.GOOGLE_CLOUD_PROJECT;
      else process.env.GOOGLE_CLOUD_PROJECT = prevProj;
    }
  });

  it("logs household_join_invite_rejected with safe reasons on all bad invite paths without leaking tokens", async () => {
    const prevRequire = process.env.LEDGER_REQUIRE_INVITES;
    process.env.LEDGER_REQUIRE_INVITES = "1";
    const hashTok = (t) => crypto.createHash("sha256").update(t, "utf8").digest("hex");
    const USED_TOKEN = "SECRET-USED-TOKEN-111111";
    const REVOKED_TOKEN = "SECRET-REVOKED-TOKEN-222222";
    const EXPIRED_TOKEN = "SECRET-EXPIRED-TOKEN-333333";
    const UNKNOWN_TOKEN = "SECRET-UNKNOWN-TOKEN-444444";

    try {
      const db = createMockDb();
      await seedHousehold(db);
      await db.doc(`households/${CODE}/private/invites`).set({
        tokens: {
          tok_used: {
            tokenHash: hashTok(USED_TOKEN),
            expiresAt: Timestamp.fromMillis(NOW + 60_000),
            usedAt: Timestamp.fromMillis(NOW - 10_000)
          },
          tok_revoked: {
            tokenHash: hashTok(REVOKED_TOKEN),
            expiresAt: Timestamp.fromMillis(NOW + 60_000),
            revokedAt: Timestamp.fromMillis(NOW - 5_000)
          },
          tok_expired: {
            tokenHash: hashTok(EXPIRED_TOKEN),
            expiresAt: Timestamp.fromMillis(NOW - 1_000)
          }
        }
      });

      const cases = [
        { token: "", expectedReason: "missing_token" },
        { token: UNKNOWN_TOKEN, expectedReason: "unmatched_token" },
        { token: USED_TOKEN, expectedReason: "used_token" },
        { token: REVOKED_TOKEN, expectedReason: "revoked_token" },
        { token: EXPIRED_TOKEN, expectedReason: "expired_token" }
      ];

      for (const { token, expectedReason } of cases) {
        const anonDevice = { uid: `uid_anon_tablet_${expectedReason}`, signInProvider: "anonymous" };
        let thrown = null;
        const logs = await captureLogs(async () => {
          try {
            await dispatchLedgerAction(
              db,
              anonDevice,
              { action: "joinHousehold", code: CODE, args: { deviceId: "tablet_1", inviteToken: token } },
              { nowMs: NOW }
            );
          } catch (err) {
            thrown = err;
          }
        });
        assert.ok(thrown, `${expectedReason} must reject`);
        assert.equal(thrown.code, "permission-denied");
        assert.equal(isSecurityAudited(thrown), true, `${expectedReason} error must be marked audited`);
        const inviteLogs = logs.filter((l) => l.payload?.event === "household_join_invite_rejected");
        assert.equal(inviteLogs.length, 1, `must emit exactly one household_join_invite_rejected for ${expectedReason}`);
        assert.equal(inviteLogs[0].level, "WARNING");
        assert.equal(inviteLogs[0].payload.outcome, "denied");
        assert.equal(inviteLogs[0].payload.details.action, "joinHousehold");
        assert.equal(inviteLogs[0].payload.details.reason, expectedReason);
        assert.equal(logs.filter((l) => l.payload?.event === "auth_denied").length, 0, "must not double-log auth_denied");
        const serialized = JSON.stringify(logs);
        for (const secretTok of [USED_TOKEN, REVOKED_TOKEN, EXPIRED_TOKEN, UNKNOWN_TOKEN]) {
          assert.ok(!serialized.includes(secretTok), "invite rejection log must never leak raw invite token");
        }
      }
    } finally {
      if (prevRequire === undefined) delete process.env.LEDGER_REQUIRE_INVITES;
      else process.env.LEDGER_REQUIRE_INVITES = prevRequire;
    }
  });

  it("rejects createHousehold for anonymous, custom, and missing sign-in providers without writing to Firestore", async () => {
    const rejectedCallers = [
      { label: "anonymous", auth: { uid: "anon-verify-uid-001", email: null, emailVerified: false, signInProvider: "anonymous" } },
      { label: "custom", auth: { uid: "custom-verify-uid-001", email: null, emailVerified: false, signInProvider: "custom" } },
      { label: "missing", auth: { uid: "missing-provider-uid-001", email: null, emailVerified: false } },
      { label: "empty", auth: { uid: "empty-provider-uid-001", email: null, emailVerified: false, signInProvider: "" } }
    ];

    for (const { label, auth } of rejectedCallers) {
      const db = createMockDb();
      const targetCode = `TEST-ANON-${label.toUpperCase()}`;

      let thrown = null;
      const logs = await captureLogs(async () => {
        try {
          await dispatchLedgerAction(
            db,
            auth,
            {
              action: "createHousehold",
              code: targetCode,
              args: { name: "Unauthorized Household", deviceId: `dev_${label}`, deviceLabel: "Test Device" }
            },
            { nowMs: NOW }
          );
        } catch (err) {
          thrown = err;
        }
      });

      assert.ok(thrown, `${label} caller must be rejected`);
      assert.equal(thrown.code, "permission-denied", `${label} caller must get permission-denied`);
      assert.equal(db._docs.size, 0, `${label} caller must not write any Firestore documents`);
      assert.equal(db.getAuditDocs(targetCode).length, 0, `${label} caller must not write security_audit docs`);

      const deniedLog = logs.find((l) => l.payload?.event === "auth_denied");
      assert.ok(deniedLog, `${label} caller rejection must emit auth_denied structured log`);
      assert.equal(deniedLog.payload.category, "security");
      assert.equal(deniedLog.payload.details.action, "createHousehold");
      assert.equal(deniedLog.payload.details.errorCode, "permission-denied");
    }
  });

  it("allows createHousehold for a real parent account and creates household and parent member documents", async () => {
    const db = createMockDb();
    const targetCode = "HERO-REAL-2026";

    const res = await dispatchLedgerAction(
      db,
      OWNER,
      {
        action: "createHousehold",
        code: targetCode,
        args: { name: "Real Parent Family", deviceId: "dev_owner", deviceLabel: "Parent Phone" }
      },
      { nowMs: NOW }
    );

    const expectedExpiresAtMs = NOW + PIN_SESSION_TTL_MS;
    assert.deepEqual(res, {
      created: true,
      code: targetCode,
      expiresAt: new Date(expectedExpiresAtMs).toISOString(),
      expiresAtMs: expectedExpiresAtMs
    });

    const hSnap = await db.doc(`households/${targetCode}`).get();
    assert.equal(hSnap.exists, true, "household document must be created");
    assert.deepEqual(hSnap.data().parentUids, [OWNER.uid]);
    assert.deepEqual(hSnap.data().parentEmails, [OWNER.email]);

    const memSnap = await db.doc(`households/${targetCode}/members/${OWNER.uid}`).get();
    assert.equal(memSnap.exists, true, "parent member document must be created");
    assert.equal(memSnap.data().role, "parent");
    assert.equal(memSnap.data().uid, OWNER.uid);

    const sessSnap = await db.doc(`households/${targetCode}/parent_sessions/${OWNER.uid}`).get();
    assert.equal(sessSnap.exists, true, "creator parent session must be minted atomically");
    assert.equal(sessSnap.data().uid, OWNER.uid);
    assert.equal(sessSnap.data().expiresAt.toMillis(), expectedExpiresAtMs);
  });
});
