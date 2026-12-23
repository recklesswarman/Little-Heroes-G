"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { dispatchLedgerAction } = require("../lib/handler");

const CODE = "HERO-ABCD2345";
const NOW = Date.parse("2026-12-18T12:00:00.000Z");

function createMockDb() {
  const docs = new Map();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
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
        docs.set(p, opts && opts.merge && docs.has(p) ? { ...clone(docs.get(p)), ...clone(data) } : clone(data));
      },
      async create(data) {
        if (docs.has(p)) throw new Error("already exists");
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
        get: (ref) => ref.get(),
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
    }
  };
}

const PARENT_AUTH = {
  uid: "uid_parent_1",
  email: "parent@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};
const OUTSIDER_AUTH = {
  uid: "uid_outsider",
  signInProvider: "anonymous"
};

async function seedHousehold() {
  const db = createMockDb();
  await dispatchLedgerAction(
    db,
    PARENT_AUTH,
    { action: "createHousehold", code: CODE, args: { name: "Test Family" } },
    { nowMs: NOW }
  );
  return db;
}

describe("getParentPinStatus", () => {
  it("returns pinConfigured: false for a new household without writing audit warnings", async () => {
    const db = await seedHousehold();
    const res = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "getParentPinStatus", code: CODE, args: {} },
      { nowMs: NOW }
    );
    assert.deepEqual(res, { pinConfigured: false });
    const auditKeys = [...db._docs.keys()].filter((k) => k.includes("/security_audit/"));
    assert.equal(auditKeys.length, 0, "getParentPinStatus must not write security_audit records");
  });

  it("returns pinConfigured: true after setParentPin without exposing hash, salt, or lockout fields", async () => {
    const db = await seedHousehold();
    await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "setParentPin", code: CODE, args: { newPin: "4821" } },
      { nowMs: NOW }
    );
    const beforeAuthDoc = (await db.doc(`households/${CODE}/private/parentAuth`).get()).data();
    const res = await dispatchLedgerAction(
      db,
      PARENT_AUTH,
      { action: "getParentPinStatus", code: CODE, args: {} },
      { nowMs: NOW }
    );
    assert.deepEqual(res, { pinConfigured: true });
    assert.deepEqual(Object.keys(res), ["pinConfigured"]);
    const afterAuthDoc = (await db.doc(`households/${CODE}/private/parentAuth`).get()).data();
    assert.deepEqual(afterAuthDoc, beforeAuthDoc, "getParentPinStatus must be strictly read-only");
  });

  it("rejects unauthenticated and non-member callers", async () => {
    const db = await seedHousehold();
    await assert.rejects(
      dispatchLedgerAction(db, null, { action: "getParentPinStatus", code: CODE, args: {} }, { nowMs: NOW }),
      (err) => err.code === "unauthenticated"
    );
    await assert.rejects(
      dispatchLedgerAction(db, OUTSIDER_AUTH, { action: "getParentPinStatus", code: CODE, args: {} }, { nowMs: NOW }),
      (err) => err.code === "permission-denied"
    );
  });
});
