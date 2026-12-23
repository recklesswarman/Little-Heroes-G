"use strict";

// Regression tests for batched parent unlock reads, zero-read anonymous
// isGoogleParent short-circuiting, folded parent_sessions writes, error
// precedence, lockout & clone-counter safety, and best-effort security audits.

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { Timestamp } = require("firebase-admin/firestore");

const { dispatchLedgerAction } = require("../lib/handler");
const {
  hashPin,
  verifyPinHash,
  isGoogleParent,
  isGoogleParentFromSnapshot,
  issueParentSession,
  PIN_SESSION_TTL_MS,
  MAX_FAILED_ATTEMPTS
} = require("../lib/auth");

const CODE = "UNLOCK01";
const BASE_NOW = Date.parse("2026-12-15T12:00:00.000Z");

const PARENT_AUTH = {
  uid: "uid_parent",
  email: "parent@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};
const ANON_AUTH = {
  uid: "uid_tablet",
  email: null,
  emailVerified: false,
  signInProvider: "anonymous"
};
const OUTSIDER_AUTH = {
  uid: "uid_outsider",
  email: null,
  emailVerified: false,
  signInProvider: "anonymous"
};

function cloneValue(v) {
  if (v === null || v === undefined || typeof v !== "object") return v;
  if (v instanceof Timestamp) return Timestamp.fromMillis(v.toMillis());
  if (Array.isArray(v)) return v.map(cloneValue);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = cloneValue(val);
  }
  return out;
}

function createInstrumentedMockDb({ failAuditWrites = false } = {}) {
  const docs = new Map();
  let activePreTxWave = false;
  let activeTxWave = false;
  const stats = {
    preTxWaves: 0,
    txWaves: 0,
    txCount: 0,
    preTxWriteCount: 0,
    txWriteCount: 0,
    readPaths: [],
    getAllCalls: [],
    txGetAllCalls: [],
    preTxWritePaths: [],
    txWritePaths: [],
    readAfterWrite: false,
    reset() {
      activePreTxWave = false;
      activeTxWave = false;
      this.preTxWaves = 0;
      this.txWaves = 0;
      this.txCount = 0;
      this.preTxWriteCount = 0;
      this.txWriteCount = 0;
      this.readPaths = [];
      this.getAllCalls = [];
      this.txGetAllCalls = [];
      this.preTxWritePaths = [];
      this.txWritePaths = [];
      this.readAfterWrite = false;
    }
  };

  function recordPreTxWave() {
    if (!activePreTxWave) {
      activePreTxWave = true;
      stats.preTxWaves += 1;
      queueMicrotask(() => {
        activePreTxWave = false;
      });
    }
  }

  function recordTxWave() {
    if (!activeTxWave) {
      activeTxWave = true;
      stats.txWaves += 1;
      queueMicrotask(() => {
        activeTxWave = false;
      });
    }
  }

  function getSnapshot(p, fieldMask) {
    const exists = docs.has(p);
    let data = exists ? cloneValue(docs.get(p)) : undefined;
    if (exists && Array.isArray(fieldMask)) {
      const masked = {};
      for (const f of fieldMask) {
        if (Object.prototype.hasOwnProperty.call(data, f)) masked[f] = data[f];
      }
      data = masked;
    }
    return { exists, id: p.split("/").pop(), ref: docRef(p), data: () => data };
  }

  function splitGetAllArgs(args) {
    const last = args[args.length - 1];
    const hasReadOptions = Boolean(last && typeof last === "object" && !("path" in last));
    const readOptions = hasReadOptions ? last : undefined;
    const refs = hasReadOptions ? args.slice(0, -1) : args;
    return { refs, readOptions };
  }

  function applySet(p, data, opts) {
    if (failAuditWrites && p.includes("/security_audit/")) {
      throw new Error("Simulated security_audit write failure");
    }
    docs.set(
      p,
      opts && opts.merge && docs.has(p)
        ? { ...cloneValue(docs.get(p)), ...cloneValue(data) }
        : cloneValue(data)
    );
  }

  function applyCreate(p, data) {
    if (failAuditWrites && p.includes("/security_audit/")) {
      throw new Error("Simulated security_audit write failure");
    }
    if (docs.has(p)) {
      const err = new Error(`Document ${p} already exists`);
      err.code = 6;
      throw err;
    }
    docs.set(p, cloneValue(data));
  }

  function applyUpdate(p, data) {
    if (!docs.has(p)) throw new Error(`Document ${p} does not exist`);
    docs.set(p, { ...cloneValue(docs.get(p)), ...cloneValue(data) });
  }

  function applyDelete(p) {
    docs.delete(p);
  }

  function docRef(p) {
    return {
      path: p,
      id: p.split("/").pop(),
      collection: (sub) => collRef(`${p}/${sub}`),
      async get() {
        recordPreTxWave();
        stats.readPaths.push(p);
        await Promise.resolve();
        return getSnapshot(p);
      },
      async set(data, opts) {
        stats.preTxWriteCount += 1;
        stats.preTxWritePaths.push(p);
        applySet(p, data, opts);
      },
      async create(data) {
        stats.preTxWriteCount += 1;
        stats.preTxWritePaths.push(p);
        applyCreate(p, data);
      },
      async update(data) {
        stats.preTxWriteCount += 1;
        stats.preTxWritePaths.push(p);
        applyUpdate(p, data);
      },
      async delete() {
        stats.preTxWriteCount += 1;
        stats.preTxWritePaths.push(p);
        applyDelete(p);
      }
    };
  }

  let autoId = 0;
  function collRef(p) {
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

  const db = {
    docs,
    stats,
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...args) {
      const { refs, readOptions } = splitGetAllArgs(args);
      recordPreTxWave();
      const snaps = refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
      stats.getAllCalls.push({
        paths: refs.map((r) => r.path),
        fieldMask: readOptions?.fieldMask,
        returnedKeys: snaps.map((s) => (s.exists && s.data() ? Object.keys(s.data()) : [])),
        returnedBytes: snaps.reduce((sum, s) => sum + (s.exists ? Buffer.byteLength(JSON.stringify(s.data())) : 0), 0),
        fullBytes: refs.reduce((sum, r) => sum + (docs.has(r.path) ? Buffer.byteLength(JSON.stringify(docs.get(r.path))) : 0), 0)
      });
      for (const r of refs) stats.readPaths.push(r.path);
      await Promise.resolve();
      return snaps;
    },
    async runTransaction(fn) {
      stats.txCount += 1;
      const writes = [];
      let sawWrite = false;
      const tx = {
        async get(ref) {
          if (sawWrite) stats.readAfterWrite = true;
          recordTxWave();
          stats.readPaths.push(ref.path);
          await Promise.resolve();
          return getSnapshot(ref.path);
        },
        async getAll(...args) {
          if (sawWrite) stats.readAfterWrite = true;
          const { refs, readOptions } = splitGetAllArgs(args);
          recordTxWave();
          const snaps = refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
          stats.txGetAllCalls.push({
            paths: refs.map((r) => r.path),
            fieldMask: readOptions?.fieldMask,
            returnedKeys: snaps.map((s) => (s.exists && s.data() ? Object.keys(s.data()) : [])),
            returnedBytes: snaps.reduce((sum, s) => sum + (s.exists ? Buffer.byteLength(JSON.stringify(s.data())) : 0), 0),
            fullBytes: refs.reduce((sum, r) => sum + (docs.has(r.path) ? Buffer.byteLength(JSON.stringify(docs.get(r.path))) : 0), 0)
          });
          for (const r of refs) stats.readPaths.push(r.path);
          await Promise.resolve();
          return snaps;
        },
        set(ref, data, opts) {
          sawWrite = true;
          writes.push({ path: ref.path, run: () => applySet(ref.path, data, opts) });
        },
        create(ref, data) {
          sawWrite = true;
          writes.push({ path: ref.path, run: () => applyCreate(ref.path, data) });
        },
        update(ref, data) {
          sawWrite = true;
          writes.push({ path: ref.path, run: () => applyUpdate(ref.path, data) });
        },
        delete(ref) {
          sawWrite = true;
          writes.push({ path: ref.path, run: () => applyDelete(ref.path) });
        }
      };
      const result = await fn(tx);
      for (const w of writes) {
        stats.txWriteCount += 1;
        stats.txWritePaths.push(w.path);
        w.run();
      }
      return result;
    }
  };

  return db;
}

async function seedHousehold(db) {
  await db.doc(`households/${CODE}`).set({
    syncCode: CODE,
    ledgerMode: "authoritative",
    parentUids: [PARENT_AUTH.uid],
    parentEmails: [PARENT_AUTH.email],
    revokedDeviceIds: [],
    revokedUids: []
  });
  await db.doc(`households/${CODE}/members/${PARENT_AUTH.uid}`).set({
    uid: PARENT_AUTH.uid,
    role: "parent",
    deviceId: "parent_phone"
  });
  await db.doc(`households/${CODE}/members/${ANON_AUTH.uid}`).set({
    uid: ANON_AUTH.uid,
    role: "device",
    deviceId: "family_tablet"
  });
  db.stats.reset();
}

function getAuditDocs(db) {
  const prefix = `households/${CODE}/security_audit/`;
  const list = [];
  for (const [path, data] of db.docs.entries()) {
    if (path.startsWith(prefix)) list.push(data);
  }
  return list;
}

describe("isGoogleParent short-circuit and snapshot helper", () => {
  it("short-circuits with zero Firestore reads for anonymous, custom, or missing provider accounts", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);

    for (const auth of [
      ANON_AUTH,
      { uid: PARENT_AUTH.uid, email: PARENT_AUTH.email, emailVerified: true, signInProvider: "anonymous" },
      { uid: PARENT_AUTH.uid, email: PARENT_AUTH.email, emailVerified: true, signInProvider: "custom" },
      { uid: PARENT_AUTH.uid, email: PARENT_AUTH.email, emailVerified: true, signInProvider: null }
    ]) {
      db.stats.reset();
      const res = await isGoogleParent(db, CODE, auth);
      assert.equal(res, false);
      assert.equal(db.stats.readPaths.length, 0, "must not read Firestore for non-real accounts");
    }
  });

  it("matches real accounts by parentUids or verified parentEmails via isGoogleParent and isGoogleParentFromSnapshot", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);

    assert.equal(await isGoogleParent(db, CODE, PARENT_AUTH), true);
    assert.deepEqual(db.stats.readPaths, [`households/${CODE}`]);

    const hSnap = await db.doc(`households/${CODE}`).get();
    assert.equal(isGoogleParentFromSnapshot(hSnap, PARENT_AUTH), true);
    assert.equal(
      isGoogleParentFromSnapshot(hSnap, {
        uid: "uid_other",
        email: "PARENT@EXAMPLE.COM",
        emailVerified: true,
        signInProvider: "google.com"
      }),
      true
    );
    assert.equal(
      isGoogleParentFromSnapshot(hSnap, {
        uid: "uid_other",
        email: "parent@example.com",
        emailVerified: false,
        signInProvider: "google.com"
      }),
      false
    );
    assert.equal(isGoogleParentFromSnapshot(hSnap, ANON_AUTH), false);
  });
});

describe("handleJoinHousehold batching", () => {
  // Invites are off by default; check the read count with them on.
  before(() => { process.env.LEDGER_REQUIRE_INVITES = "1"; });
  after(() => { delete process.env.LEDGER_REQUIRE_INVITES; });

  it("reads household, member, rate-limit, and invite docs in 1 transaction wave and hides a missing household", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    const invite = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "createInviteToken", code: CODE, args: {} },
      { nowMs: BASE_NOW }
    );

    db.stats.reset();
    const res = await dispatchLedgerAction(
      db,
      { uid: "uid_new_kid", signInProvider: "anonymous" },
      { action: "joinHousehold", code: CODE, args: { deviceId: "kid_pad", deviceLabel: "Kid Pad", inviteToken: invite.inviteToken } },
      { nowMs: BASE_NOW }
    );
    assert.equal(res.joined, true);
    assert.equal(db.stats.preTxWaves, 0);
    assert.equal(db.stats.txWaves, 1);
    assert.equal(db.stats.readAfterWrite, false);

    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(
        db,
        { uid: "uid_new_kid", signInProvider: "anonymous" },
        { action: "joinHousehold", code: "MISSING01", args: { deviceId: "kid_pad" } },
        { nowMs: BASE_NOW }
      ),
      (err) => err.code === "permission-denied"
    );
    assert.equal(db.stats.txWaves, 1);
  });
});

describe("handleSetParentPin and handleVerifyParentPin batching", () => {
  it("batches setParentPin reads into 1 wave with 0 household reads for anonymous accounts and single member read", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);

    // Anonymous first-claim mints a bounded 20-minute parent session
    db.stats.reset();
    const first = await dispatchLedgerAction(
      db,
      ANON_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
      { nowMs: BASE_NOW }
    );
    assert.equal(first.updated, true);
    assert.equal(first.expiresAtMs, BASE_NOW + PIN_SESSION_TTL_MS);
    assert.equal(first.expiresAt, new Date(BASE_NOW + PIN_SESSION_TTL_MS).toISOString());
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 0);
    assert.equal(db.stats.readPaths.includes(`households/${CODE}`), false, "anonymous setParentPin must not read household doc");
    assert.equal(
      db.stats.readPaths.filter((p) => p === `households/${CODE}/members/${ANON_AUTH.uid}`).length,
      1,
      "members/{uid} must be read only once"
    );
    const firstSess = await db.doc(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`).get();
    assert.equal(firstSess.exists, true, "first-claim setParentPin must mint parent_sessions/{uid}");
    assert.equal(firstSess.data().expiresAt.toMillis(), BASE_NOW + PIN_SESSION_TTL_MS);

    // Anonymous change without active parent session -> permission-denied
    await db.doc(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`).delete();
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(
        db,
        ANON_AUTH,
        { action: "setParentPin", code: CODE, args: { newPin: "1357" } },
        { nowMs: BASE_NOW + 1000 }
      ),
      (err) => err.code === "permission-denied" && /Parent session required/.test(err.message)
    );
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.readPaths.includes(`households/${CODE}`), false);

    // Real Google parent can change PIN without parent session in 1 wave with single member read,
    // and receives a fresh 20-minute parent session.
    db.stats.reset();
    const parentChange = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "1357" } },
      { nowMs: BASE_NOW + 2000 }
    );
    assert.equal(parentChange.updated, true);
    assert.equal(parentChange.expiresAtMs, BASE_NOW + 2000 + PIN_SESSION_TTL_MS);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 0);
    assert.equal(db.stats.readPaths.includes(`households/${CODE}`), true);
    assert.equal(
      db.stats.readPaths.filter((p) => p === `households/${CODE}/members/${PARENT_AUTH.uid}`).length,
      1
    );
    const parentSess = await db.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).get();
    assert.equal(parentSess.exists, true, "parent setParentPin must refresh parent_sessions/{uid}");
    assert.equal(parentSess.data().expiresAt.toMillis(), BASE_NOW + 2000 + PIN_SESSION_TTL_MS);
  });

  it("uses 1 pre-tx read wave and 1 commit tx wave for verifyParentPin, folds parent_sessions write into tx, and skips household read for anonymous", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
      { nowMs: BASE_NOW }
    );

    // Anonymous unlock
    db.stats.reset();
    const anonRes = await dispatchLedgerAction(
      db,
      ANON_AUTH,
      { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
      { nowMs: BASE_NOW + 1000 }
    );
    assert.equal(anonRes.unlocked, true);
    assert.equal(anonRes.expiresAtMs, BASE_NOW + 1000 + PIN_SESSION_TTL_MS);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 1);
    assert.equal(db.stats.txCount, 1);
    assert.equal(db.stats.readAfterWrite, false);
    assert.equal(db.stats.readPaths.includes(`households/${CODE}`), false, "anonymous verifyParentPin must not read household doc");
    assert.equal(
      db.stats.txWritePaths.includes(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`),
      true,
      "parent_sessions/{uid} must be written inside the unlock transaction"
    );
    assert.equal(
      db.stats.preTxWritePaths.some((p) => p.includes("/parent_sessions/")),
      false,
      "parent_sessions/{uid} must not be written outside the transaction"
    );

    // Non-member with invalid PIN gets permission-denied before invalid-argument
    await assert.rejects(
      dispatchLedgerAction(
        db,
        OUTSIDER_AUTH,
        { action: "verifyParentPin", code: CODE, args: { pin: "bad" } },
        { nowMs: BASE_NOW + 2000 }
      ),
      (err) => err.code === "permission-denied" && /not a household member/.test(err.message)
    );

    // Member with invalid PIN gets invalid-argument
    await assert.rejects(
      dispatchLedgerAction(
        db,
        ANON_AUTH,
        { action: "verifyParentPin", code: CODE, args: { pin: "bad" } },
        { nowMs: BASE_NOW + 2000 }
      ),
      (err) => err.code === "invalid-argument"
    );

    // Trigger lockout with 5 wrong attempts
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) {
      await assert.rejects(
        dispatchLedgerAction(
          db,
          ANON_AUTH,
          { action: "verifyParentPin", code: CODE, args: { pin: "0000" } },
          { nowMs: BASE_NOW + 3000 + i * 10 }
        ),
        (err) => err.code === (i === MAX_FAILED_ATTEMPTS - 1 ? "resource-exhausted" : "permission-denied")
      );
    }

    // Anonymous blocked during lockout without opening a commit transaction
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(
        db,
        ANON_AUTH,
        { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
        { nowMs: BASE_NOW + 4000 }
      ),
      (err) => err.code === "resource-exhausted"
    );
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txCount, 0);

    // Google parent bypasses lockout with 1 pre-tx wave and 1 commit tx wave
    db.stats.reset();
    const bypassRes = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
      { nowMs: BASE_NOW + 4100 }
    );
    assert.equal(bypassRes.unlocked, true);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 1);
    assert.equal(db.stats.txCount, 1);
    assert.equal(db.stats.readPaths.includes(`households/${CODE}`), true);
  });

  it("handles concurrent PIN rotation between pre-read and commit without running scrypt inside transactions", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
      { nowMs: BASE_NOW }
    );

    // Track whether scrypt or scryptSync is ever invoked inside db.runTransaction.
    let insideTx = false;
    let scryptCallsInsideTx = 0;
    let scryptSyncCalls = 0;
    const origScrypt = crypto.scrypt;
    const origScryptSync = crypto.scryptSync;
    const origRunTx = db.runTransaction.bind(db);

    const newCreds = await hashPin("1357");
    let rotateBeforeFirstTx = true;

    crypto.scrypt = function wrappedScrypt(...args) {
      if (insideTx) scryptCallsInsideTx += 1;
      return origScrypt.apply(this, args);
    };
    crypto.scryptSync = function wrappedScryptSync(...args) {
      scryptSyncCalls += 1;
      return origScryptSync.apply(this, args);
    };
    db.runTransaction = async function wrappedRunTransaction(fn) {
      if (rotateBeforeFirstTx) {
        rotateBeforeFirstTx = false;
        db.docs.set(`households/${CODE}/private/parentAuth`, {
          pinHash: newCreds.hash,
          pinSalt: newCreds.salt,
          algo: "scrypt",
          failedAttempts: 0,
          lockedUntil: null,
          updatedAt: Timestamp.fromMillis(BASE_NOW + 500)
        });
      }
      insideTx = true;
      try {
        return await origRunTx(fn);
      } finally {
        insideTx = false;
      }
    };

    try {
      // Case 1: Caller submits the NEW PIN "1357" while pre-read saw old PIN "2468".
      // First tx detects rotation, aborts without writing, re-verifies once outside tx, and unlocks.
      db.stats.reset();
      const rotatedOk = await dispatchLedgerAction(
        db,
        ANON_AUTH,
        { action: "verifyParentPin", code: CODE, args: { pin: "1357" } },
        { nowMs: BASE_NOW + 1000 }
      );
      assert.equal(rotatedOk.unlocked, true);
      assert.equal(db.stats.preTxWaves, 1);
      assert.equal(db.stats.txCount, 2);
      assert.equal(db.stats.txWaves, 2);
      assert.equal(db.stats.readPaths.includes(`households/${CODE}`), false);
      assert.equal(scryptCallsInsideTx, 0, "scrypt must never run inside db.runTransaction");
      assert.equal(scryptSyncCalls, 0, "scryptSync must never be called");

      // Case 2: Caller submits the OLD PIN "1357" while PIN rotates to "9999" before commit tx.
      // First tx detects rotation, aborts stale ok=true, re-verifies outside tx, rejects with permission-denied,
      // and must NOT write parent_sessions/{uid}.
      const newerCreds = await hashPin("9999");
      db.docs.delete(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`);
      let rotateToNewer = true;
      db.runTransaction = async function wrappedRunTransaction2(fn) {
        if (rotateToNewer) {
          rotateToNewer = false;
          db.docs.set(`households/${CODE}/private/parentAuth`, {
            pinHash: newerCreds.hash,
            pinSalt: newerCreds.salt,
            algo: "scrypt",
            failedAttempts: 0,
            lockedUntil: null,
            updatedAt: Timestamp.fromMillis(BASE_NOW + 1500)
          });
        }
        insideTx = true;
        try {
          return await origRunTx(fn);
        } finally {
          insideTx = false;
        }
      };

      db.stats.reset();
      await assert.rejects(
        dispatchLedgerAction(
          db,
          ANON_AUTH,
          { action: "verifyParentPin", code: CODE, args: { pin: "1357" } },
          { nowMs: BASE_NOW + 2000 }
        ),
        (err) => err.code === "permission-denied" && /Incorrect PIN/.test(err.message)
      );
      assert.equal(db.stats.preTxWaves, 1);
      assert.equal(db.stats.txCount, 2);
      assert.equal(
        db.docs.has(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`),
        false,
        "stale match before PIN rotation must not write a parent session"
      );
      assert.equal(db.docs.get(`households/${CODE}/private/parentAuth`).failedAttempts, 1);
      assert.equal(scryptCallsInsideTx, 0, "scrypt must never run inside db.runTransaction");
      assert.equal(scryptSyncCalls, 0, "scryptSync must never be called");
    } finally {
      crypto.scrypt = origScrypt;
      crypto.scryptSync = origScryptSync;
      db.runTransaction = origRunTx;
    }
  });

  it("keeps stored pinHash/pinSalt format compatible with existing scrypt hashes", async () => {
    const salt = "0123456789abcdef0123456789abcdef";
    const expected = crypto.scryptSync("2468", salt, 64).toString("hex");
    const derived = await hashPin("2468", salt);
    assert.equal(derived.salt, salt);
    assert.equal(derived.hash, expected);
    assert.equal(await verifyPinHash("2468", expected, salt), true);
    assert.equal(await verifyPinHash("0000", expected, salt), false);
  });

  it("keeps event-loop timer lag low during concurrent setParentPin and verifyParentPin calls", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);

    async function measureMaxTimerLagMs(work) {
      let maxLagMs = 0;
      let active = true;
      const intervalMs = 5;
      let expected = performance.now() + intervalMs;
      const ticker = new Promise((resolve) => {
        function tick() {
          const now = performance.now();
          const lag = Math.max(0, now - expected);
          if (lag > maxLagMs) maxLagMs = lag;
          if (active) {
            expected = now + intervalMs;
            setTimeout(tick, intervalMs);
          } else {
            resolve();
          }
        }
        setTimeout(tick, intervalMs);
      });
      await work();
      active = false;
      await ticker;
      return maxLagMs;
    }

    const setLagMs = await measureMaxTimerLagMs(async () => {
      await Promise.all(
        [0, 1, 2, 3].map((i) =>
          dispatchLedgerAction(
            db,
            PARENT_AUTH,
            { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
            { nowMs: BASE_NOW + i * 10 }
          )
        )
      );
    });
    assert.ok(
      setLagMs < 35,
      `expected async setParentPin event-loop lag < 35ms (sync blocking is >150ms), got ${setLagMs.toFixed(2)}ms`
    );

    const verifyLagMs = await measureMaxTimerLagMs(async () => {
      await Promise.all(
        [0, 1, 2, 3].map((i) =>
          dispatchLedgerAction(
            db,
            ANON_AUTH,
            { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
            { nowMs: BASE_NOW + 1000 + i * 10 }
          )
        )
      );
    });
    assert.ok(
      verifyLagMs < 35,
      `expected async verifyParentPin event-loop lag < 35ms (sync blocking is >150ms), got ${verifyLagMs.toFixed(2)}ms`
    );
  });

  it("keeps verifyParentPin unlock committed even when best-effort security_audit write fails", async () => {
    const db = createInstrumentedMockDb({ failAuditWrites: true });
    await seedHousehold(db);
    await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
      { nowMs: BASE_NOW }
    );

    const res = await dispatchLedgerAction(
      db,
      ANON_AUTH,
      { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
      { nowMs: BASE_NOW + 1000 }
    );
    assert.equal(res.unlocked, true);
    assert.equal((await db.doc(`households/${CODE}/parent_sessions/${ANON_AUTH.uid}`).get()).exists, true);
  });
});

describe("handlePasskeyAuthFinish batching and edge cases", () => {
  async function seedPasskeyState(db, { counter = 5, lockedUntilMs = 0, challenge = "chal_123" } = {}) {
    await db.doc(`households/${CODE}/private/passkeys`).set({
      credentials: {
        cred_1: {
          id: "cred_1",
          publicKey: Buffer.from("pk").toString("base64url"),
          counter,
          label: "Parent Phone",
          rpId: "localhost",
          createdAt: new Date(BASE_NOW).toISOString(),
          ownerUid: PARENT_AUTH.uid
        }
      },
      failedAttempts: 0,
      lockedUntil: lockedUntilMs ? Timestamp.fromMillis(lockedUntilMs) : null
    });
    if (challenge) {
      await db.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).set({
        challenge,
        kind: "authenticate",
        rpId: "localhost",
        expiresAt: Timestamp.fromMillis(BASE_NOW + 5 * 60 * 1000)
      });
    }
    db.stats.reset();
  }

  it("completes passkeyAuthFinish with 0 pre-tx waves, 2 tx waves, and session written in counter tx", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    await seedPasskeyState(db, { counter: 5 });

    const res = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      {
        action: "passkeyAuthFinish",
        code: CODE,
        args: { rpId: "localhost", origin: "http://localhost", response: { id: "cred_1", response: {} } }
      },
      {
        nowMs: BASE_NOW + 1000,
        verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 6 } })
      }
    );

    assert.equal(res.unlocked, true);
    assert.equal(res.expiresAtMs, BASE_NOW + 1000 + PIN_SESSION_TTL_MS);
    assert.equal(db.stats.preTxWaves, 0);
    assert.equal(db.stats.txWaves, 2);
    assert.equal(db.stats.txCount, 2);
    assert.equal(db.stats.readAfterWrite, false);
    assert.equal(
      db.stats.txWritePaths.includes(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`),
      true,
      "parent_sessions/{uid} must be written inside the counter update transaction"
    );
    assert.equal(
      db.stats.preTxWritePaths.some((p) => p.includes("/parent_sessions/")),
      false,
      "parent_sessions/{uid} must not be written outside the transaction"
    );
    assert.equal((await db.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).get()).exists, false);
    const okAudit = getAuditDocs(db).find((d) => d.event === "passkey_auth" && d.outcome === "ok");
    assert.ok(okAudit, "expected ok passkey_auth audit event");
  });

  it("rejects non-members with permission-denied before invalid-argument on passkeyAuthFinish", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);

    await assert.rejects(
      dispatchLedgerAction(
        db,
        OUTSIDER_AUTH,
        { action: "passkeyAuthFinish", code: CODE, args: {} },
        { nowMs: BASE_NOW }
      ),
      (err) => err.code === "permission-denied" && /not a household member/.test(err.message)
    );
  });

  it("does not consume a pending challenge when passkey unlock is locked", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    await seedPasskeyState(db, { lockedUntilMs: BASE_NOW + 10 * 60 * 1000 });

    await assert.rejects(
      dispatchLedgerAction(
        db,
        PARENT_AUTH,
        {
          action: "passkeyAuthFinish",
          code: CODE,
          args: { rpId: "localhost", origin: "http://localhost", response: { id: "cred_1", response: {} } }
        },
        { nowMs: BASE_NOW + 1000 }
      ),
      (err) => err.code === "resource-exhausted"
    );

    assert.equal(
      (await db.doc(`households/${CODE}/passkey_challenges/${PARENT_AUTH.uid}`).get()).exists,
      true,
      "pending challenge must remain intact when locked"
    );
  });

  it("aborts concurrent clone-counter tx without issuing a parent session or logging an ok audit event", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    await seedPasskeyState(db, { counter: 5 });

    await assert.rejects(
      dispatchLedgerAction(
        db,
        PARENT_AUTH,
        {
          action: "passkeyAuthFinish",
          code: CODE,
          args: { rpId: "localhost", origin: "http://localhost", response: { id: "cred_1", response: {} } }
        },
        {
          nowMs: BASE_NOW + 1000,
          verifyPasskeyAuth: async () => {
            // Simulate a concurrent sign-in advancing the stored counter to 10 before the counter tx runs.
            const ref = db.doc(`households/${CODE}/private/passkeys`);
            const cur = (await ref.get()).data();
            cur.credentials.cred_1.counter = 10;
            await ref.set(cur);
            return { verified: true, authenticationInfo: { newCounter: 6 } };
          }
        }
      ),
      (err) => err.code === "permission-denied" && /possible clone/.test(err.message)
    );

    assert.equal(
      (await db.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).get()).exists,
      false,
      "aborted clone-counter tx must not issue parent_sessions/{uid}"
    );
    const okAudit = getAuditDocs(db).find((d) => d.event === "passkey_auth" && d.outcome === "ok");
    assert.equal(okAudit, undefined, "aborted clone-counter tx must not log an ok audit event");
  });

  it("preserves issueParentSession export compatibility", async () => {
    const db = createInstrumentedMockDb();
    await seedHousehold(db);
    const sess = await issueParentSession(db, CODE, PARENT_AUTH.uid, BASE_NOW);
    assert.equal(sess.expiresAtMs, BASE_NOW + PIN_SESSION_TTL_MS);
    const snap = await db.doc(`households/${CODE}/parent_sessions/${PARENT_AUTH.uid}`).get();
    assert.equal(snap.exists, true);
    assert.equal(snap.data().uid, PARENT_AUTH.uid);
    assert.equal(snap.data().expiresAt.toMillis(), BASE_NOW + PIN_SESSION_TTL_MS);
    assert.equal(snap.data().issuedAt.toMillis(), BASE_NOW);
  });
});

describe("Google-parent household fieldMask projections", () => {
  const EXPECTED_MASK = ["parentUids", "parentEmails"];

  async function seedHeavyHousehold(db) {
    await seedHousehold(db);
    await db.doc(`households/${CODE}`).set(
      {
        taskForest: { payload: "x".repeat(40_000) },
        habitIslands: { payload: "y".repeat(40_000) },
        taskCompletionLogs: Array.from({ length: 150 }, (_, i) => ({ id: i, text: "done".repeat(25) })),
        expeditionHistory: Array.from({ length: 80 }, (_, i) => ({ id: i, log: "run".repeat(25) }))
      },
      { merge: true }
    );
    db.stats.reset();
  }

  it("projects parentUids and parentEmails in isGoogleParent and excludes large household state", async () => {
    const db = createInstrumentedMockDb();
    await seedHeavyHousehold(db);

    assert.equal(await isGoogleParent(db, CODE, PARENT_AUTH), true);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.getAllCalls.length, 1);
    assert.deepEqual(db.stats.getAllCalls[0].paths, [`households/${CODE}`]);
    assert.deepEqual(db.stats.getAllCalls[0].fieldMask, EXPECTED_MASK);
    assert.deepEqual(db.stats.getAllCalls[0].returnedKeys[0].sort(), ["parentEmails", "parentUids"]);
    assert.ok(
      db.stats.getAllCalls[0].returnedBytes < 200 && db.stats.getAllCalls[0].fullBytes > 80_000,
      `expected projected payload (${db.stats.getAllCalls[0].returnedBytes}B) << full (${db.stats.getAllCalls[0].fullBytes}B)`
    );

    // Fallback when db.getAll is absent
    const fallbackDb = { collection: db.collection };
    assert.equal(await isGoogleParent(fallbackDb, CODE, PARENT_AUTH), true);
  });

  it("projects parentUids and parentEmails in handleSetParentPin and handleVerifyParentPin in 1 wave each", async () => {
    const db = createInstrumentedMockDb();
    await seedHeavyHousehold(db);

    // handleSetParentPin for Google parent
    const setRes = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "2468" } },
      { nowMs: BASE_NOW }
    );
    assert.equal(setRes.updated, true);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 0);
    const setHouseholdCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.ok(setHouseholdCall, "expected projected getAll call on household doc in handleSetParentPin");
    assert.deepEqual(setHouseholdCall.paths, [`households/${CODE}`]);
    assert.deepEqual(setHouseholdCall.fieldMask, EXPECTED_MASK);
    assert.deepEqual(setHouseholdCall.returnedKeys[0].sort(), ["parentEmails", "parentUids"]);
    assert.ok(setHouseholdCall.returnedBytes < 200 && setHouseholdCall.fullBytes > 80_000);

    // handleVerifyParentPin for Google parent (Phase 1 pre-tx read + Phase 3 commit tx)
    db.stats.reset();
    const verifyRes = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "verifyParentPin", code: CODE, args: { pin: "2468" } },
      { nowMs: BASE_NOW + 1000 }
    );
    assert.equal(verifyRes.unlocked, true);
    assert.equal(db.stats.preTxWaves, 1);
    assert.equal(db.stats.txWaves, 1);
    assert.equal(db.stats.txCount, 1);
    assert.equal(db.stats.readAfterWrite, false);
    const verifyHouseholdCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.ok(verifyHouseholdCall, "expected projected getAll call on household doc in handleVerifyParentPin");
    assert.deepEqual(verifyHouseholdCall.paths, [`households/${CODE}`]);
    assert.deepEqual(verifyHouseholdCall.fieldMask, EXPECTED_MASK);
    assert.deepEqual(verifyHouseholdCall.returnedKeys[0].sort(), ["parentEmails", "parentUids"]);
    assert.ok(verifyHouseholdCall.returnedBytes < 200 && verifyHouseholdCall.fullBytes > 80_000);
  });
});
