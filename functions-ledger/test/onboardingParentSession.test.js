"use strict";

// Tests for bounded server parent sessions minted during createHousehold and setParentPin.

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");

const { dispatchLedgerAction } = require("../lib/handler");
const { PIN_SESSION_TTL_MS } = require("../lib/auth");

const CODE = "HERO-ONBOARD01";
const BASE_NOW = Date.parse("2026-12-20T14:00:00.000Z");

const OWNER = {
  uid: "uid_new_parent_1",
  email: "owner@example.com",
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

function createMockDb() {
  const docs = new Map();
  const txWritesByTx = [];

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
    return {
      refs: hasReadOptions ? args.slice(0, -1) : args,
      readOptions: hasReadOptions ? last : undefined
    };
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
    docs.set(p, { ...cloneValue(docs.get(p)), ...cloneValue(data) });
  }

  function docRef(p) {
    return {
      path: p,
      id: p.split("/").pop(),
      collection: (sub) => collRef(`${p}/${sub}`),
      async get() { return getSnapshot(p); },
      async set(data, opts) { applySet(p, data, opts); },
      async create(data) { applyCreate(p, data); },
      async update(data) { applyUpdate(p, data); },
      async delete() { docs.delete(p); }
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
      where(field, op, val) {
        return {
          async get() {
            const matches = [];
            for (const [k, v] of docs.entries()) {
              if (!k.startsWith(`${p}/`) || k.slice(p.length + 1).includes("/")) continue;
              if (op === "==" && v && v[field] === val) {
                matches.push(getSnapshot(k));
              }
            }
            return {
              size: matches.length,
              docs: matches,
              forEach: (fn) => matches.forEach(fn)
            };
          }
        };
      },
      async get() {
        const matches = [];
        for (const k of docs.keys()) {
          if (!k.startsWith(`${p}/`) || k.slice(p.length + 1).includes("/")) continue;
          matches.push(getSnapshot(k));
        }
        return {
          size: matches.length,
          docs: matches,
          forEach: (fn) => matches.forEach(fn)
        };
      }
    };
  }

  return {
    docs,
    txWritesByTx,
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...args) {
      const { refs, readOptions } = splitGetAllArgs(args);
      return refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) { ops.push(() => applySet(ref.path, data, opts)); },
        update(ref, data) { ops.push(() => applyUpdate(ref.path, data)); },
        delete(ref) { ops.push(() => docs.delete(ref.path)); },
        async commit() { for (const fn of ops) fn(); }
      };
    },
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        async get(ref) { return getSnapshot(ref.path); },
        async getAll(...args) {
          const { refs, readOptions } = splitGetAllArgs(args);
          return refs.map((r) => getSnapshot(r.path, readOptions?.fieldMask));
        },
        set(ref, data, opts) { writes.push({ path: ref.path, run: () => applySet(ref.path, data, opts) }); },
        create(ref, data) { writes.push({ path: ref.path, run: () => applyCreate(ref.path, data) }); },
        update(ref, data) { writes.push({ path: ref.path, run: () => applyUpdate(ref.path, data) }); },
        delete(ref) { writes.push({ path: ref.path, run: () => docs.delete(ref.path) }); }
      };
      const result = await fn(tx);
      txWritesByTx.push(writes.map((w) => w.path));
      for (const w of writes) w.run();
      return result;
    }
  };
}

describe("onboarding parent session minting", () => {
  it("writes parent_sessions/{auth.uid} atomically during createHousehold and allows immediate admin actions", async () => {
    const db = createMockDb();
    const createRes = await dispatchLedgerAction(
      db,
      OWNER,
      {
        action: "createHousehold",
        code: CODE,
        args: {
          name: "The Adventure Family",
          timeZone: "America/New_York",
          deviceId: "dev_owner_1",
          deviceLabel: "Parent Phone",
          firstHero: { id: "hero_1", name: "Leo", role: "Adventurer", points: 0, coins: 0, level: 1 }
        }
      },
      { nowMs: BASE_NOW }
    );

    const expectedExpiresAtMs = BASE_NOW + PIN_SESSION_TTL_MS;
    assert.equal(createRes.created, true);
    assert.equal(createRes.code, CODE);
    assert.equal(createRes.expiresAtMs, expectedExpiresAtMs);
    assert.equal(createRes.expiresAt, new Date(expectedExpiresAtMs).toISOString());

    // Verify parent_sessions/{auth.uid} was written in the exact same transaction as households/{code}
    const createTxWrites = db.txWritesByTx[0] || [];
    assert.ok(createTxWrites.includes(`households/${CODE}`), "household doc must be in creation tx");
    assert.ok(
      createTxWrites.includes(`households/${CODE}/parent_sessions/${OWNER.uid}`),
      "parent_sessions/{auth.uid} must be written in the same creation tx"
    );

    const sessSnap = await db.doc(`households/${CODE}/parent_sessions/${OWNER.uid}`).get();
    assert.equal(sessSnap.exists, true);
    assert.equal(sessSnap.data().uid, OWNER.uid);
    assert.equal(sessSnap.data().issuedAt.toMillis(), BASE_NOW);
    assert.equal(sessSnap.data().expiresAt.toMillis(), expectedExpiresAtMs);

    // Seed another device member to test revokeDevice immediately after createHousehold
    await db.doc(`households/${CODE}/members/uid_kid_tablet`).set({
      uid: "uid_kid_tablet",
      role: "device",
      deviceId: "dev_kid_tablet"
    });

    const t = BASE_NOW + 10_000;

    // 1. addParent
    const addParentRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "addParent", code: CODE, args: { email: "coparent@example.com", displayName: "Co-Parent" } },
      { nowMs: t }
    );
    assert.equal(addParentRes.added, true);

    // 2. revokeDevice
    const revokeRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "revokeDevice", code: CODE, args: { targetUid: "uid_kid_tablet", deviceId: "dev_kid_tablet" } },
      { nowMs: t }
    );
    assert.equal(revokeRes.revoked, true);

    // 3. passkeyRegisterBegin
    const passkeyBeginRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "passkeyRegisterBegin", code: CODE, args: { rpId: "localhost", origin: "http://localhost" } },
      { nowMs: t }
    );
    assert.ok(passkeyBeginRes.options?.challenge, "passkeyRegisterBegin must succeed with onboarding session");

    // 4. upsertCatalog
    const catalogRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "upsertCatalog", code: CODE, args: { kind: "reward", itemId: "movie_night", title: "Movie Night", costCoins: 50 } },
      { nowMs: t }
    );
    assert.equal(catalogRes.saved, true);

    // A later change to one price keeps the others.
    const helm = { kind: "digital_gear", itemId: "helm" };
    const save = (args) => dispatchLedgerAction(db, OWNER, { action: "upsertCatalog", code: CODE, args: { ...helm, ...args } }, { nowMs: t });
    const { docId } = await save({ title: "Helm", costCoins: 40, costSparks: 15 });
    await save({ costCoins: 45 });
    const helmDoc = (await db.collection("households").doc(CODE).collection("catalog").doc(docId).get()).data();
    assert.equal(helmDoc.costCoins, 45);
    assert.equal(helmDoc.costSparks, 15);
    await save({ costSparks: 0 });
    assert.equal((await db.collection("households").doc(CODE).collection("catalog").doc(docId).get()).data().costSparks, 0);

    // New items of the app: only what is missing, and nothing that is there changes.
    const addItems = (items, nowMs = t) => dispatchLedgerAction(db, OWNER, { action: "addCatalogItems", code: CODE, args: { items } }, { nowMs });
    const catalogDoc = async (id) => (await db.collection("households").doc(CODE).collection("catalog").doc(id).get()).data();
    await dispatchLedgerAction(db, OWNER, { action: "upsertCatalog", code: CODE, args: { kind: "digital_gear", itemId: "cape", title: "Cape", costCoins: 30, active: false } }, { nowMs: t });
    const before = [await catalogDoc(docId), await catalogDoc("digital_gear:cape")];
    const fresh = [{ itemId: "helm", title: "Helm", costCoins: 99 }, { itemId: "cape", title: "Cape", costCoins: 99 }, { itemId: "boots", title: "Boots", costCoins: 120 }];
    assert.deepEqual(await addItems(fresh), { added: ["boots"], turnedOff: ["cape"] });
    assert.deepEqual([await catalogDoc(docId), await catalogDoc("digital_gear:cape")], before);
    const boots = await catalogDoc("digital_gear:boots");
    assert.deepEqual([boots.kind, boots.title, boots.costCoins, boots.costSparks, boots.active], ["digital_gear", "Boots", 120, 0, true]);
    assert.deepEqual((await addItems(fresh)).added, []);
    const furniture = await dispatchLedgerAction(db, OWNER, { action: "addCatalogItems", code: CODE, args: { furniture: [{ itemId: "lamp", title: "Lamp", costCoins: 80 }] } }, { nowMs: t });
    assert.deepEqual(furniture, { added: ["lamp"], turnedOff: [] });
    const lamp = await catalogDoc("hq_furniture:lamp");
    assert.deepEqual([lamp.kind, lamp.costCoins, await catalogDoc("digital_gear:lamp")], ["hq_furniture", 80, undefined]);
    for (const bad of [undefined, [], [null], [{ itemId: "free", title: "Free" }], [{ itemId: "x", costCoins: 5 }], [{ itemId: "x", title: "X", costCoins: -5 }], Array(201).fill(fresh[2])]) {
      await assert.rejects(addItems(bad), (err) => err.code === "invalid-argument");
    }

    // 5. upsertRewardRules
    const ruleRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "upsertRewardRules", code: CODE, args: { activityType: "chore", tokens: 10, xp: 20 } },
      { nowMs: t }
    );
    assert.equal(ruleRes.saved, true);

    // 6. openWallet (second child)
    const walletRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "openWallet", code: CODE, args: { heroId: "hero_2", starting: { coins: 10, points: 5, level: 1 } } },
      { nowMs: t }
    );
    assert.ok(walletRes.wallet, "openWallet must succeed with onboarding session");

    // After 20 minutes, the onboarding session expires and admin actions are rejected again
    const expiredNow = BASE_NOW + PIN_SESSION_TTL_MS;
    await assert.rejects(
      dispatchLedgerAction(
        db,
        OWNER,
        { action: "upsertCatalog", code: CODE, args: { kind: "reward", itemId: "late_reward", title: "Late", costCoins: 10 } },
        { nowMs: expiredNow }
      ),
      (err) => err.code === "permission-denied" && /Parent session expired/.test(err.message)
    );
  });

  it("mints and refreshes a 20-minute parent_sessions/{auth.uid} on first and updated setParentPin", async () => {
    const db = createMockDb();
    await dispatchLedgerAction(
      db,
      OWNER,
      { action: "createHousehold", code: CODE, args: { name: "PIN Family" } },
      { nowMs: BASE_NOW }
    );

    // Easy PINs are refused, whichever app sends them
    for (const newPin of ["1111", "1234", "87654321"]) {
      await assert.rejects(
        dispatchLedgerAction(db, OWNER, { action: "setParentPin", code: CODE, args: { newPin } }, { nowMs: BASE_NOW }),
        (err) => err.code === "invalid-argument" && /Too easy to guess/.test(err.message)
      );
    }

    // Save first PIN 5 minutes later -> refreshes session to BASE_NOW + 5m + 20m
    const firstPinTime = BASE_NOW + 5 * 60 * 1000;
    const pinRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "setParentPin", code: CODE, args: { newPin: "4821" } },
      { nowMs: firstPinTime }
    );
    assert.equal(pinRes.updated, true);
    assert.equal(pinRes.expiresAtMs, firstPinTime + PIN_SESSION_TTL_MS);
    assert.equal(pinRes.expiresAt, new Date(firstPinTime + PIN_SESSION_TTL_MS).toISOString());

    const sessSnap = await db.doc(`households/${CODE}/parent_sessions/${OWNER.uid}`).get();
    assert.equal(sessSnap.exists, true);
    assert.equal(sessSnap.data().expiresAt.toMillis(), firstPinTime + PIN_SESSION_TTL_MS);

    // Admin action at BASE_NOW + 22m (past original onboarding TTL, inside refreshed PIN TTL) still succeeds
    const afterOriginalTtl = BASE_NOW + 22 * 60 * 1000;
    const catalogRes = await dispatchLedgerAction(
      db,
      OWNER,
      { action: "upsertCatalog", code: CODE, args: { kind: "reward", itemId: "pizza", title: "Pizza", costCoins: 25 } },
      { nowMs: afterOriginalTtl }
    );
    assert.equal(catalogRes.saved, true);
  });
});
