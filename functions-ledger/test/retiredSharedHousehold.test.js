"use strict";

// HERO-8842 was once handed out by the app as a shared default household, so
// unrelated families ended up in one household. The ledger must refuse to add
// anyone new to it (join, invite, create) while existing member docs stay usable.

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { dispatchLedgerAction } = require("../lib/handler");
const {
  RETIRED_SHARED_HOUSEHOLD_CODES,
  isRetiredSharedHouseholdCode
} = require("../lib/auth");

const RETIRED = "HERO-8842";
const NOW = Date.parse("2026-12-14T12:00:00.000Z");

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

async function seed() {
  const db = createMockDb();
  await db.doc(`households/${RETIRED}`).set({
    syncCode: RETIRED,
    parentUids: ["uid_old_parent"],
    parentEmails: ["old@example.com"],
    revokedDeviceIds: []
  });
  await db.doc(`households/${RETIRED}/members/uid_old_device`).set({ uid: "uid_old_device", role: "device", deviceId: "dev_old" });
  await db.doc("households/HERO-4321").set({ syncCode: "HERO-4321", parentUids: ["uid_new_parent"], revokedDeviceIds: [] });
  return db;
}

const NEW_DEVICE = { uid: "uid_new_device", signInProvider: "anonymous" };
const NEW_PARENT = { uid: "uid_new_parent", email: "old@example.com", emailVerified: true, signInProvider: "google.com" };

describe("retired shared household codes", () => {
  it("lists HERO-8842 and matches it case-insensitively", () => {
    assert.deepEqual([...RETIRED_SHARED_HOUSEHOLD_CODES], [RETIRED]);
    assert.equal(isRetiredSharedHouseholdCode(" hero-8842 "), true);
    assert.equal(isRetiredSharedHouseholdCode("HERO-4321"), false);
  });

  it("refuses new members, including an email-matched parent, without writing anything", async () => {
    const db = await seed();
    await assert.rejects(
      dispatchLedgerAction(db, NEW_DEVICE, { action: "joinHousehold", code: RETIRED, args: { deviceId: "dev_new" } }, { nowMs: NOW }),
      (err) => err.code === "failed-precondition"
    );
    await assert.rejects(
      dispatchLedgerAction(db, NEW_PARENT, { action: "joinHousehold", code: "hero-8842", args: { deviceId: "dev_p" } }, { nowMs: NOW }),
      (err) => err.code === "failed-precondition"
    );
    assert.equal((await db.doc(`households/${RETIRED}/members/uid_new_device`).get()).exists, false);
    assert.equal((await db.doc(`households/${RETIRED}/members/uid_new_parent`).get()).exists, false);
    assert.deepEqual((await db.doc(`households/${RETIRED}`).get()).data().parentUids, ["uid_old_parent"]);
    assert.equal((await db.doc("user_households/email_old_example_com").get()).exists, false);
  });

  it("keeps existing member docs working", async () => {
    const db = await seed();
    const res = await dispatchLedgerAction(db, { uid: "uid_old_device", signInProvider: "anonymous" }, {
      action: "joinHousehold", code: RETIRED, args: { deviceId: "dev_old" }
    }, { nowMs: NOW });
    assert.equal(res.joined, true);
    assert.equal(res.alreadyMember, true);
  });

  it("refuses invites and household creation with the retired code", async () => {
    const db = await seed();
    await assert.rejects(
      dispatchLedgerAction(db, NEW_PARENT, { action: "addParent", code: RETIRED, args: { email: "someone@example.com" } }, { nowMs: NOW }),
      (err) => err.code === "failed-precondition"
    );
    await assert.rejects(
      dispatchLedgerAction(db, NEW_PARENT, { action: "createInviteToken", code: RETIRED, args: {} }, { nowMs: NOW }),
      (err) => err.code === "failed-precondition"
    );
    await db.doc(`households/${RETIRED}`).delete();
    await assert.rejects(
      dispatchLedgerAction(db, NEW_PARENT, { action: "createHousehold", code: RETIRED, args: { name: "X" } }, { nowMs: NOW }),
      (err) => err.code === "invalid-argument"
    );
    assert.equal((await db.doc(`households/${RETIRED}`).get()).exists, false);
  });

  it("lets a new device join with the code alone unless invites are required", async () => {
    const db = await seed();
    const join = (auth, args) => dispatchLedgerAction(db, auth, { action: "joinHousehold", code: "HERO-4321", args }, { nowMs: NOW });

    process.env.LEDGER_REQUIRE_INVITES = "1";
    try {
      await assert.rejects(join(NEW_DEVICE, { deviceId: "dev_new" }), (err) => err.code === "permission-denied");
      assert.equal((await db.doc("households/HERO-4321/members/uid_new_device").get()).exists, false);
    } finally {
      delete process.env.LEDGER_REQUIRE_INVITES;
    }

    const joined = await join(NEW_DEVICE, { deviceId: "dev_new" });
    assert.equal(joined.alreadyMember, false);
    assert.equal(joined.role, "device", "the code alone never makes a parent");

    // A removed device stays out with invites off too.
    await db.doc("households/HERO-4321").update({ revokedDeviceIds: ["dev_gone"], revokedUids: ["uid_gone"] });
    await assert.rejects(join({ uid: "uid_other", signInProvider: "anonymous" }, { deviceId: "dev_gone" }), (err) => err.code === "permission-denied");
    await assert.rejects(join({ uid: "uid_gone", signInProvider: "anonymous" }, { deviceId: "dev_x" }), (err) => err.code === "permission-denied");
  });

  it("leaves other households joinable and creatable", async () => {
    const db = await seed();
    const { inviteToken } = await dispatchLedgerAction(db, NEW_PARENT, { action: "createInviteToken", code: "HERO-4321", args: {} }, { nowMs: NOW });
    const joined = await dispatchLedgerAction(db, NEW_DEVICE, { action: "joinHousehold", code: "HERO-4321", args: { deviceId: "dev_new", inviteToken } }, { nowMs: NOW });
    assert.equal(joined.joined, true);
    assert.equal(joined.alreadyMember, false);
    const created = await dispatchLedgerAction(db, NEW_PARENT, { action: "createHousehold", code: "HERO-ABCD2345", args: { name: "Fresh" } }, { nowMs: NOW });
    assert.equal(created.created, true);
  });
});
