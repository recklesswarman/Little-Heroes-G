"use strict";

// Regression tests for batched and fieldMask-projected reads across auth handlers:
// requireParentOrGoogleParent (createInviteToken, revokeInviteTokens),
// handleAddParent (legacy and authoritative), handleGetParentPinStatus,
// and handleRevokeDevice (targetUid and deviceId paths).

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");

const { dispatchLedgerAction } = require("../lib/handler");

const CODE = "BATCH-AUTH1";
const BASE_NOW = Date.parse("2026-12-20T12:00:00.000Z");

const GOOGLE_PARENT = {
  uid: "uid_google_parent",
  email: "parent@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};

const CO_PARENT = {
  uid: "uid_coparent",
  email: "coparent@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};

const TABLET_USER = {
  uid: "uid_tablet",
  email: null,
  emailVerified: false,
  signInProvider: "anonymous"
};

const OTHER_DEVICE = {
  uid: "uid_other_device",
  email: null,
  emailVerified: false,
  signInProvider: "anonymous"
};

const OUTSIDER = {
  uid: "uid_outsider",
  email: "outsider@example.com",
  emailVerified: true,
  signInProvider: "google.com"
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

function createWaveInstrumentedDb() {
  const docs = new Map();
  let activePreTxWave = false;
  const stats = {
    preTxReadWaves: 0,
    txReadWaves: 0,
    txCount: 0,
    batchCommits: 0,
    getAllCalls: [],
    docGetCalls: [],
    queryGetCalls: [],
    readPaths: [],
    reset() {
      activePreTxWave = false;
      this.preTxReadWaves = 0;
      this.txReadWaves = 0;
      this.txCount = 0;
      this.batchCommits = 0;
      this.getAllCalls = [];
      this.docGetCalls = [];
      this.queryGetCalls = [];
      this.readPaths = [];
    }
  };

  function recordPreTxWave() {
    if (!activePreTxWave) {
      activePreTxWave = true;
      stats.preTxReadWaves += 1;
      queueMicrotask(() => {
        activePreTxWave = false;
      });
    }
  }

  function splitGetAllArgs(args) {
    const last = args[args.length - 1];
    const hasReadOptions = Boolean(last && typeof last === "object" && !("path" in last));
    const readOptions = hasReadOptions ? last : undefined;
    const refs = hasReadOptions ? args.slice(0, -1) : args;
    return { refs, readOptions };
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

  function applySet(p, data, opts) {
    docs.set(
      p,
      opts && opts.merge && docs.has(p)
        ? { ...cloneValue(docs.get(p)), ...cloneValue(data) }
        : cloneValue(data)
    );
  }

  function applyCreate(p, data) {
    if (docs.has(p)) {
      const err = new Error(`Document ${p} already exists`);
      err.code = 6;
      throw err;
    }
    docs.set(p, cloneValue(data));
  }

  function applyUpdate(p, data) {
    if (!docs.has(p)) throw new Error(`Document ${p} does not exist`);
    const next = cloneValue(docs.get(p));
    for (const [k, rawVal] of Object.entries(data)) {
      const val = cloneValue(rawVal);
      if (k.includes(".")) {
        const parts = k.split(".");
        let cursor = next;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const seg = parts[i];
          if (!cursor[seg] || typeof cursor[seg] !== "object" || Array.isArray(cursor[seg])) {
            cursor[seg] = {};
          }
          cursor = cursor[seg];
        }
        cursor[parts[parts.length - 1]] = val;
      } else {
        next[k] = val;
      }
    }
    docs.set(p, next);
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
        stats.docGetCalls.push(p);
        stats.readPaths.push(p);
        await Promise.resolve();
        return getSnapshot(p);
      },
      async set(data, opts) {
        applySet(p, data, opts);
      },
      async create(data) {
        applyCreate(p, data);
      },
      async update(data) {
        applyUpdate(p, data);
      },
      async delete() {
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
      },
      where(field, op, value) {
        return {
          async get() {
            recordPreTxWave();
            stats.queryGetCalls.push({ collection: p, field, op, value });
            stats.readPaths.push(`${p}?${field}${op}${value}`);
            await Promise.resolve();
            const prefix = `${p}/`;
            const matches = [];
            for (const [docPath, raw] of docs.entries()) {
              if (!docPath.startsWith(prefix)) continue;
              const remainder = docPath.slice(prefix.length);
              if (remainder.includes("/")) continue;
              if (op === "==" && raw && raw[field] === value) {
                matches.push(getSnapshot(docPath));
              }
            }
            return {
              docs: matches,
              forEach(cb) {
                matches.forEach(cb);
              }
            };
          }
        };
      }
    };
  }

  return {
    docs,
    stats,
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...args) {
      const { refs, readOptions } = splitGetAllArgs(args);
      recordPreTxWave();
      stats.getAllCalls.push({
        paths: refs.map((r) => r.path),
        fieldMask: readOptions?.fieldMask
      });
      for (const r of refs) stats.readPaths.push(r.path);
      await Promise.resolve();
      return refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) {
          ops.push(() => applySet(ref.path, data, opts));
        },
        update(ref, data) {
          ops.push(() => applyUpdate(ref.path, data));
        },
        delete(ref) {
          ops.push(() => applyDelete(ref.path));
        },
        async commit() {
          stats.batchCommits += 1;
          for (const op of ops) op();
        }
      };
    },
    async runTransaction(fn) {
      stats.txCount += 1;
      const writes = [];
      const tx = {
        async get(ref) {
          stats.txReadWaves += 1;
          stats.readPaths.push(ref.path);
          return getSnapshot(ref.path);
        },
        async getAll(...args) {
          const { refs, readOptions } = splitGetAllArgs(args);
          stats.txReadWaves += 1;
          for (const r of refs) stats.readPaths.push(r.path);
          return refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
        },
        set(ref, data, opts) {
          writes.push(() => applySet(ref.path, data, opts));
        },
        create(ref, data) {
          writes.push(() => applyCreate(ref.path, data));
        },
        update(ref, data) {
          writes.push(() => applyUpdate(ref.path, data));
        },
        delete(ref) {
          writes.push(() => applyDelete(ref.path));
        }
      };
      const result = await fn(tx);
      for (const w of writes) w();
      return result;
    }
  };
}

async function seedAuthoritativeHousehold(db, overrides = {}) {
  await db.doc(`households/${CODE}`).set({
    syncCode: CODE,
    ledgerMode: "authoritative",
    parentUids: [GOOGLE_PARENT.uid],
    parentEmails: [GOOGLE_PARENT.email],
    pendingParentEmails: [],
    revokedUids: [],
    revokedDeviceIds: [],
    parents: [
      {
        uid: GOOGLE_PARENT.uid,
        email: GOOGLE_PARENT.email,
        role: "owner",
        status: "active"
      }
    ],
    largeUnusedPayload: "x".repeat(4096),
    ...overrides
  });
  await db.doc(`households/${CODE}/members/${GOOGLE_PARENT.uid}`).set({
    uid: GOOGLE_PARENT.uid,
    role: "parent",
    deviceId: "dev_parent"
  });
  await db.doc(`households/${CODE}/parent_sessions/${GOOGLE_PARENT.uid}`).set({
    uid: GOOGLE_PARENT.uid,
    expiresAt: Timestamp.fromMillis(BASE_NOW + 10 * 60 * 1000)
  });
  await db.doc(`households/${CODE}/members/${TABLET_USER.uid}`).set({
    uid: TABLET_USER.uid,
    role: "device",
    deviceId: "dev_tablet"
  });
  await db.doc(`households/${CODE}/parent_sessions/${TABLET_USER.uid}`).set({
    uid: TABLET_USER.uid,
    expiresAt: Timestamp.fromMillis(BASE_NOW + 10 * 60 * 1000)
  });
  await db.doc(`households/${CODE}/members/${OTHER_DEVICE.uid}`).set({
    uid: OTHER_DEVICE.uid,
    role: "device",
    deviceId: "dev_other"
  });
  db.stats.reset();
}

describe("requireParentOrGoogleParent read batching and projection", () => {
  it("createInviteToken batches household projection and session reads in 1 pre-tx wave for non-Google parent", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);

    const res = await dispatchLedgerAction(
      db,
      TABLET_USER,
      { action: "createInviteToken", code: CODE, args: {} },
      { nowMs: BASE_NOW }
    );

    assert.ok(res.inviteToken);
    assert.equal(db.stats.preTxReadWaves, 1, "auth reads must execute in a single parallel wave");
    assert.deepEqual(db.stats.docGetCalls, [], "must not issue unprojected householdRef.get()");
    const hCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.deepEqual(hCall, {
      paths: [`households/${CODE}`],
      fieldMask: ["revokedUids", "parentUids", "parentEmails"]
    });
    const memSessCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}/members/${TABLET_USER.uid}`));
    assert.deepEqual(memSessCall, {
      paths: [
        `households/${CODE}/members/${TABLET_USER.uid}`,
        `households/${CODE}/parent_sessions/${TABLET_USER.uid}`
      ],
      fieldMask: undefined
    });
  });

  it("revokeInviteTokens batches household projection and session reads in 1 pre-tx wave", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);
    await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "createInviteToken", code: CODE, args: {} },
      { nowMs: BASE_NOW }
    );
    db.stats.reset();

    const res = await dispatchLedgerAction(
      db,
      TABLET_USER,
      { action: "revokeInviteTokens", code: CODE, args: {} },
      { nowMs: BASE_NOW }
    );

    assert.equal(res.revoked, true);
    assert.equal(res.revokedCount, 1);
    assert.equal(db.stats.preTxReadWaves, 1);
    assert.deepEqual(db.stats.docGetCalls, []);
    const hCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.deepEqual(hCall.fieldMask, ["revokedUids", "parentUids", "parentEmails"]);
  });

  it("preserves error precedence: not-found before revoked, revoked before session/Google parent", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db, { revokedUids: [GOOGLE_PARENT.uid, TABLET_USER.uid] });

    await assert.rejects(
      dispatchLedgerAction(db, TABLET_USER, { action: "createInviteToken", code: "MISSING-1", args: {} }, { nowMs: BASE_NOW }),
      (err) => err.code === "not-found"
    );

    await assert.rejects(
      dispatchLedgerAction(db, GOOGLE_PARENT, { action: "createInviteToken", code: CODE, args: {} }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied" && /revoked/i.test(err.message)
    );

    await db.doc(`households/${CODE}/members/${TABLET_USER.uid}`).delete();
    await assert.rejects(
      dispatchLedgerAction(db, TABLET_USER, { action: "createInviteToken", code: CODE, args: {} }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied" && /revoked/i.test(err.message)
    );
  });
});

describe("handleAddParent read batching, deduplication, and projection", () => {
  it("legacy household (missing ledgerMode) runs 1 projected pre-tx wave and never calls unprojected household.get()", async () => {
    const db = createWaveInstrumentedDb();
    await db.doc(`households/${CODE}`).set({
      syncCode: CODE,
      // Intentionally omit ledgerMode to verify fieldMask default -> "legacy"
      parentUids: [GOOGLE_PARENT.uid],
      parentEmails: [GOOGLE_PARENT.email],
      parents: [{ uid: GOOGLE_PARENT.uid, email: GOOGLE_PARENT.email, role: "owner", status: "active" }],
      largeUnusedPayload: "z".repeat(4096)
    });
    db.stats.reset();

    const res = await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "addParent", code: CODE, args: { email: "newparent@example.com", displayName: "New Parent" } },
      { nowMs: BASE_NOW }
    );

    assert.equal(res.added, true);
    assert.equal(db.stats.preTxReadWaves, 1, "legacy addParent must run in 1 pre-tx wave without duplicate household read");
    assert.deepEqual(db.stats.docGetCalls, [], "legacy addParent must not call unprojected household.get()");
    const hCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.deepEqual(hCall, {
      paths: [`households/${CODE}`],
      fieldMask: ["ledgerMode", "revokedUids", "parentUids", "parentEmails"]
    });
  });

  it("authoritative household runs 1 projected pre-tx wave and validates real parent session snapshots", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);

    const res = await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "addParent", code: CODE, args: { email: "coparent2@example.com" } },
      { nowMs: BASE_NOW }
    );

    assert.equal(res.added, true);
    assert.equal(db.stats.preTxReadWaves, 1, "authoritative addParent must collapse household and session reads into 1 wave");
    assert.deepEqual(db.stats.docGetCalls, []);
    const hCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.deepEqual(hCall.fieldMask, ["ledgerMode", "revokedUids", "parentUids", "parentEmails"]);
    const memSessCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}/members/${GOOGLE_PARENT.uid}`));
    assert.deepEqual(memSessCall, {
      paths: [
        `households/${CODE}/members/${GOOGLE_PARENT.uid}`,
        `households/${CODE}/parent_sessions/${GOOGLE_PARENT.uid}`
      ],
      fieldMask: undefined
    });
  });

  it("enforces role, session, and non-real-account checks on addParent", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);

    // Anonymous caller fails before any Firestore reads
    await assert.rejects(
      dispatchLedgerAction(db, TABLET_USER, { action: "addParent", code: CODE, args: { email: "x@example.com" } }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied"
    );
    assert.equal(db.stats.preTxReadWaves, 0);

    // Real account with device role is rejected in authoritative mode
    await db.doc(`households/${CODE}/members/${CO_PARENT.uid}`).set({ uid: CO_PARENT.uid, role: "device" });
    await db.doc(`households/${CODE}/parent_sessions/${CO_PARENT.uid}`).set({
      uid: CO_PARENT.uid,
      expiresAt: Timestamp.fromMillis(BASE_NOW + 60_000)
    });
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(db, CO_PARENT, { action: "addParent", code: CODE, args: { email: "x@example.com" } }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied" && /Only a parent/.test(err.message)
    );
    assert.equal(db.stats.preTxReadWaves, 1);

    // Real parent with expired session is rejected in authoritative mode
    await db.doc(`households/${CODE}/parent_sessions/${GOOGLE_PARENT.uid}`).set({
      uid: GOOGLE_PARENT.uid,
      expiresAt: Timestamp.fromMillis(BASE_NOW - 1000)
    });
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(db, GOOGLE_PARENT, { action: "addParent", code: CODE, args: { email: "x@example.com" } }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied" && /expired/i.test(err.message)
    );
    assert.equal(db.stats.preTxReadWaves, 1);
  });
});

describe("handleGetParentPinStatus read batching", () => {
  it("reads member and parentAuth in a single db.getAll wave", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);
    await db.doc(`households/${CODE}/private/parentAuth`).set({ pinHash: "abc123", pinSalt: "salt" });
    db.stats.reset();

    const res = await dispatchLedgerAction(
      db,
      TABLET_USER,
      { action: "getParentPinStatus", code: CODE, args: {} },
      { nowMs: BASE_NOW }
    );

    assert.deepEqual(res, { pinConfigured: true });
    assert.equal(db.stats.preTxReadWaves, 1);
    assert.deepEqual(db.stats.docGetCalls, []);
    assert.deepEqual(db.stats.getAllCalls, [
      {
        paths: [
          `households/${CODE}/members/${TABLET_USER.uid}`,
          `households/${CODE}/private/parentAuth`
        ],
        fieldMask: undefined
      }
    ]);
  });

  it("rejects non-members with permission-denied even when parentAuth exists", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);
    await db.doc(`households/${CODE}/private/parentAuth`).set({ pinHash: "abc123" });
    db.stats.reset();

    await assert.rejects(
      dispatchLedgerAction(db, OUTSIDER, { action: "getParentPinStatus", code: CODE, args: {} }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied"
    );
    assert.equal(db.stats.preTxReadWaves, 1);
  });
});

describe("handleRevokeDevice read batching and projection", () => {
  it("batches auth and projected household read in 1 wave and skips members query when only targetUid is provided", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db, {
      // Omit revokedDeviceIds and revokedUids to verify [] defaults under fieldMask
      revokedDeviceIds: undefined,
      revokedUids: undefined
    });
    const hh = db.docs.get(`households/${CODE}`);
    delete hh.revokedDeviceIds;
    delete hh.revokedUids;
    db.stats.reset();

    const res = await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "revokeDevice", code: CODE, args: { targetUid: OTHER_DEVICE.uid } },
      { nowMs: BASE_NOW }
    );

    assert.deepEqual(res, { revoked: true });
    assert.equal(db.stats.preTxReadWaves, 1);
    assert.deepEqual(db.stats.docGetCalls, []);
    assert.deepEqual(db.stats.queryGetCalls, [], "must skip members query when deviceId is empty");
    const hCall = db.stats.getAllCalls.find((c) => c.paths.includes(`households/${CODE}`));
    assert.deepEqual(hCall, {
      paths: [`households/${CODE}`],
      fieldMask: ["revokedDeviceIds", "revokedUids"]
    });
    assert.equal(db.docs.has(`households/${CODE}/members/${OTHER_DEVICE.uid}`), false);
    assert.deepEqual(db.docs.get(`households/${CODE}`).revokedUids, [OTHER_DEVICE.uid]);
    assert.deepEqual(db.docs.get(`households/${CODE}`).revokedDeviceIds, []);
  });

  it("batches auth, projected household read, and members deviceId query into 1 wave", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);

    const res = await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "revokeDevice", code: CODE, args: { deviceId: "dev_other" } },
      { nowMs: BASE_NOW }
    );

    assert.deepEqual(res, { revoked: true });
    assert.equal(db.stats.preTxReadWaves, 1, "members query, session getAll, and household projection must share 1 wave");
    assert.deepEqual(db.stats.docGetCalls, []);
    assert.equal(db.stats.queryGetCalls.length, 1);
    assert.deepEqual(db.stats.queryGetCalls[0], {
      collection: `households/${CODE}/members`,
      field: "deviceId",
      op: "==",
      value: "dev_other"
    });
    assert.equal(db.docs.has(`households/${CODE}/members/${OTHER_DEVICE.uid}`), false);
    assert.deepEqual(db.docs.get(`households/${CODE}`).revokedUids, [OTHER_DEVICE.uid]);
    assert.deepEqual(db.docs.get(`households/${CODE}`).revokedDeviceIds, ["dev_other"]);
    assert.equal(db.docs.get(`households/${CODE}`).devices?.dev_other?.revoked, true);
    assert.equal(
      db.docs.get(`households/${CODE}`).devices?.dev_other?.revokedAt,
      new Date(BASE_NOW).toISOString()
    );
  });

  it("preserves sibling device metadata while marking devices.<targetDeviceId>.revoked = true in the same batch", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db, {
      devices: {
        dev_other: { deviceId: "dev_other", name: "Leo's iPad", icon: "tablet_mac", revoked: false },
        dev_parent: { deviceId: "dev_parent", name: "Mom's MacBook", icon: "laptop_mac", revoked: false }
      }
    });

    const res = await dispatchLedgerAction(
      db,
      GOOGLE_PARENT,
      { action: "revokeDevice", code: CODE, args: { targetUid: OTHER_DEVICE.uid, deviceId: "dev_other" } },
      { nowMs: BASE_NOW }
    );

    assert.deepEqual(res, { revoked: true });
    assert.equal(db.stats.batchCommits, 1);
    const hh = db.docs.get(`households/${CODE}`);
    assert.equal(db.docs.has(`households/${CODE}/members/${OTHER_DEVICE.uid}`), false);
    assert.equal(hh.devices.dev_other.revoked, true);
    assert.equal(hh.devices.dev_other.name, "Leo's iPad");
    assert.equal(hh.devices.dev_parent.revoked, false);
    assert.deepEqual(hh.revokedDeviceIds, ["dev_other"]);
    assert.deepEqual(hh.revokedUids, [OTHER_DEVICE.uid]);
  });

  it("skips members query on self-revocation and preserves auth-before-invalid-argument error precedence", async () => {
    const db = createWaveInstrumentedDb();
    await seedAuthoritativeHousehold(db);

    // Self-revocation with both targetUid === auth.uid and deviceId skips members query
    await assert.rejects(
      dispatchLedgerAction(
        db,
        GOOGLE_PARENT,
        { action: "revokeDevice", code: CODE, args: { targetUid: GOOGLE_PARENT.uid, deviceId: "dev_parent" } },
        { nowMs: BASE_NOW }
      ),
      (err) => err.code === "invalid-argument" && /Cannot revoke the device you are using/.test(err.message)
    );
    assert.equal(db.stats.preTxReadWaves, 1);
    assert.deepEqual(db.stats.queryGetCalls, [], "must skip members query when targetUid === auth.uid");

    // Non-member with missing targetUid/deviceId gets permission-denied before invalid-argument
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(db, OUTSIDER, { action: "revokeDevice", code: CODE, args: {} }, { nowMs: BASE_NOW }),
      (err) => err.code === "permission-denied"
    );
    assert.equal(db.stats.preTxReadWaves, 1);

    // Member without parent session gets permission-denied before invalid-argument
    await db.doc(`households/${CODE}/parent_sessions/${TABLET_USER.uid}`).delete();
    db.stats.reset();
    await assert.rejects(
      dispatchLedgerAction(
        db,
        TABLET_USER,
        { action: "revokeDevice", code: CODE, args: { targetUid: TABLET_USER.uid } },
        { nowMs: BASE_NOW }
      ),
      (err) => err.code === "permission-denied" && /Parent session required/.test(err.message)
    );
    assert.equal(db.stats.preTxReadWaves, 1);
  });
});
