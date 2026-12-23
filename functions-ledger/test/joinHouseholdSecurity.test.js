"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");

const { dispatchLedgerAction } = require("../lib/handler");
const {
  invitesRequired,
  JOIN_DENIED_MESSAGE,
  JOIN_RATE_LIMIT_COLLECTION,
  JOIN_UID_MAX_FAILURES,
  JOIN_IP_MAX_FAILURES,
  JOIN_LOCKOUT_BASE_MS
} = require("../lib/auth");

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const CODE = "HERO-4321";

const PARENT = {
  uid: "uid_verified_parent",
  email: "parent@example.com",
  emailVerified: true,
  signInProvider: "google.com"
};

const EXISTING_DEVICE = {
  uid: "uid_existing_device",
  signInProvider: "anonymous"
};

function createMockDb() {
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
  return {
    _docs: docs,
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...refs) {
      return Promise.all(refs.filter((r) => r.path).map((r) => r.get()));
    },
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: (ref) => ref.get(),
        getAll: (...refs) => Promise.all(refs.filter((r) => r.path).map((r) => r.get())),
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

async function seedHousehold(db) {
  await db.doc(`households/${CODE}`).set({
    syncCode: CODE,
    householdName: "Test Family",
    ledgerMode: "authoritative",
    parentUids: [PARENT.uid],
    parentEmails: [PARENT.email],
    revokedDeviceIds: [],
    revokedUids: []
  });
  await db.doc(`households/${CODE}/members/${EXISTING_DEVICE.uid}`).set({
    uid: EXISTING_DEVICE.uid,
    role: "device",
    deviceId: "dev_existing",
    deviceLabel: "Family Tablet"
  });
}

describe("joinHousehold invites and rate limiting", () => {
  // Invites are off by default; these cases check the invite-required behaviour.
  beforeEach(() => { process.env.LEDGER_REQUIRE_INVITES = "1"; });
  afterEach(() => { delete process.env.LEDGER_REQUIRE_INVITES; });

  it("leaves invites off by default: a new anonymous device joins with the code alone", async () => {
    delete process.env.LEDGER_REQUIRE_INVITES;
    assert.equal(invitesRequired(), false);
    const db = createMockDb();
    await seedHousehold(db);
    const join = (uid, code) => dispatchLedgerAction(
      db,
      { uid, signInProvider: "anonymous" },
      { action: "joinHousehold", code, args: { deviceId: `dev_${uid}` } },
      { nowMs: NOW }
    );
    const res = await join("uid_new_kid", CODE);
    assert.equal(res.joined, true);
    assert.equal(res.role, "device");

    for (let i = 1; i < JOIN_UID_MAX_FAILURES; i++) {
      await assert.rejects(join("uid_typo", "HERO-9999"), (err) => err.code === "not-found");
    }
    await assert.rejects(join("uid_typo", "HERO-9999"), (err) => err.code === "resource-exhausted");
    await assert.rejects(join("uid_typo", CODE), (err) => err.code === "resource-exhausted");
  });

  it("never locks an existing member out, and its re-join does not reset the failure counter", async () => {
    delete process.env.LEDGER_REQUIRE_INVITES;
    const db = createMockDb();
    await seedHousehold(db);
    const join = (code) => dispatchLedgerAction(
      db,
      EXISTING_DEVICE,
      { action: "joinHousehold", code, args: { deviceId: "dev_existing" } },
      { nowMs: NOW }
    );
    for (let i = 1; i < JOIN_UID_MAX_FAILURES; i++) {
      await assert.rejects(join("HERO-9999"), (err) => err.code === "not-found");
    }
    assert.equal((await join(CODE)).alreadyMember, true);
    await assert.rejects(join("HERO-9999"), (err) => err.code === "resource-exhausted");
    assert.equal((await join(CODE)).alreadyMember, true);
  });

  it("rejects new anonymous devices without an invite token with uniform permission-denied and writes no member doc", async () => {
    const db = createMockDb();
    await seedHousehold(db);

    const anonA = { uid: "uid_anon_a", signInProvider: "anonymous" };
    const anonB = { uid: "uid_anon_b", signInProvider: "anonymous" };
    const anonC = { uid: "uid_anon_c", signInProvider: "anonymous" };

    let errMissingHousehold;
    try {
      await dispatchLedgerAction(
        db,
        anonA,
        { action: "joinHousehold", code: "HERO-9999", args: { deviceId: "probe-1" } },
        { nowMs: NOW }
      );
    } catch (err) {
      errMissingHousehold = err;
    }

    let errMissingInvite;
    try {
      await dispatchLedgerAction(
        db,
        anonB,
        { action: "joinHousehold", code: CODE, args: { deviceId: "probe-2" } },
        { nowMs: NOW }
      );
    } catch (err) {
      errMissingInvite = err;
    }

    let errBadInvite;
    try {
      await dispatchLedgerAction(
        db,
        anonC,
        { action: "joinHousehold", code: CODE, args: { deviceId: "probe-3", inviteToken: "bogus-token" } },
        { nowMs: NOW }
      );
    } catch (err) {
      errBadInvite = err;
    }

    assert.equal(errMissingHousehold?.code, "permission-denied");
    assert.equal(errMissingInvite?.code, "permission-denied");
    assert.equal(errBadInvite?.code, "permission-denied");
    assert.equal(errMissingHousehold?.message, JOIN_DENIED_MESSAGE);
    assert.equal(errMissingInvite?.message, JOIN_DENIED_MESSAGE);
    assert.equal(errBadInvite?.message, JOIN_DENIED_MESSAGE);

    assert.equal((await db.doc(`households/${CODE}/members/${anonB.uid}`).get()).exists, false);
    assert.equal((await db.doc(`households/${CODE}/members/${anonC.uid}`).get()).exists, false);
  });

  it("throttles repeated failed joinHousehold probes per UID with resource-exhausted and exponential backoff", async () => {
    const db = createMockDb();
    await seedHousehold(db);
    const anonProbe = { uid: "uid_anon_probe", signInProvider: "anonymous" };

    let throttledAt = -1;
    for (let i = 1; i <= 20; i++) {
      try {
        await dispatchLedgerAction(
          db,
          anonProbe,
          { action: "joinHousehold", code: `HERO-${1000 + i}`, args: { deviceId: "probe-device" } },
          { nowMs: NOW + i * 1000 }
        );
        assert.fail("probe must not succeed");
      } catch (err) {
        if (err.code === "resource-exhausted") {
          throttledAt = i;
          break;
        }
        assert.equal(err.code, "permission-denied");
      }
    }

    assert.equal(throttledAt, JOIN_UID_MAX_FAILURES, "should lock out on the 5th failed attempt");

    // Subsequent call during lockout window is rejected immediately with resource-exhausted.
    await assert.rejects(
      dispatchLedgerAction(
        db,
        anonProbe,
        { action: "joinHousehold", code: CODE, args: { deviceId: "probe-device" } },
        { nowMs: NOW + 60_000 }
      ),
      (err) => err.code === "resource-exhausted"
    );

    // Rate-limit record is stored in server-only join_rate_limits collection without raw UID.
    const rlKeys = [...db._docs.keys()].filter((k) => k.startsWith(`${JOIN_RATE_LIMIT_COLLECTION}/`));
    assert.equal(rlKeys.length, 1);
    assert.equal(rlKeys[0].includes(anonProbe.uid), false, "rate-limit doc ID must hash UID");

    // After the 15-minute base lockout expires, another 5 failures trigger a 30-minute lockout.
    const afterFirstLockout = NOW + JOIN_UID_MAX_FAILURES * 1000 + JOIN_LOCKOUT_BASE_MS + 1000;
    for (let i = 1; i <= JOIN_UID_MAX_FAILURES; i++) {
      await assert.rejects(
        dispatchLedgerAction(
          db,
          anonProbe,
          { action: "joinHousehold", code: `HERO-${2000 + i}`, args: { deviceId: "probe-device" } },
          { nowMs: afterFirstLockout + i * 1000 }
        ),
        (err) => err.code === (i === JOIN_UID_MAX_FAILURES ? "resource-exhausted" : "permission-denied")
      );
    }
    // At +20 minutes (past 15m base, inside 30m 2nd lockout), caller is still locked.
    await assert.rejects(
      dispatchLedgerAction(
        db,
        anonProbe,
        { action: "joinHousehold", code: CODE, args: { deviceId: "probe-device" } },
        { nowMs: afterFirstLockout + JOIN_UID_MAX_FAILURES * 1000 + 20 * 60 * 1000 }
      ),
      (err) => err.code === "resource-exhausted"
    );
  });

  it("enforces looser per-IP throttling across distinct UIDs while still letting existing members and verified parents re-join", async () => {
    const db = createMockDb();
    await seedHousehold(db);
    const sharedIp = "203.0.113.42";

    // 20 different anonymous UIDs probing from the same IP trip the per-IP lockout.
    for (let i = 1; i <= JOIN_IP_MAX_FAILURES; i++) {
      const caller = { uid: `uid_bot_${i}`, signInProvider: "anonymous" };
      await assert.rejects(
        dispatchLedgerAction(
          db,
          caller,
          { action: "joinHousehold", code: `HERO-${3000 + i}`, args: { deviceId: `bot_${i}` } },
          { nowMs: NOW + i * 100, callerIp: sharedIp }
        ),
        (err) => err.code === (i === JOIN_IP_MAX_FAILURES ? "resource-exhausted" : "permission-denied")
      );
    }

    // A brand-new anonymous UID from the same IP is immediately throttled.
    await assert.rejects(
      dispatchLedgerAction(
        db,
        { uid: "uid_bot_fresh", signInProvider: "anonymous" },
        { action: "joinHousehold", code: CODE, args: { deviceId: "bot_fresh" } },
        { nowMs: NOW + 10_000, callerIp: sharedIp }
      ),
      (err) => err.code === "resource-exhausted"
    );

    // An existing family device on the same NAT IP can still re-join without an invite token.
    const existingRes = await dispatchLedgerAction(
      db,
      EXISTING_DEVICE,
      { action: "joinHousehold", code: CODE, args: { deviceId: "dev_existing", deviceLabel: "Family Tablet" } },
      { nowMs: NOW + 11_000, callerIp: sharedIp }
    );
    assert.equal(existingRes.joined, true);
    assert.equal(existingRes.alreadyMember, true);

    // A verified Google parent on the same NAT IP can still re-join without an invite token.
    const parentRes = await dispatchLedgerAction(
      db,
      PARENT,
      { action: "joinHousehold", code: CODE, args: { deviceId: "parent_phone", deviceLabel: "Parent Phone" } },
      { nowMs: NOW + 12_000, callerIp: sharedIp }
    );
    assert.equal(parentRes.joined, true);
    assert.equal(parentRes.role, "parent");
  });

  it("clears UID failure counter when a device subsequently joins with a valid invite token", async () => {
    const db = createMockDb();
    await seedHousehold(db);
    const { inviteToken } = await dispatchLedgerAction(
      db,
      PARENT,
      { action: "createInviteToken", code: CODE, args: {} },
      { nowMs: NOW }
    );

    const kid = { uid: "uid_mistyping_kid", signInProvider: "anonymous" };
    // 2 failed attempts (e.g. mistyped code)
    for (let i = 0; i < 2; i++) {
      await assert.rejects(
        dispatchLedgerAction(
          db,
          kid,
          { action: "joinHousehold", code: "HERO-0000", args: { deviceId: "kid_pad" } },
          { nowMs: NOW + i * 1000 }
        ),
        (err) => err.code === "permission-denied"
      );
    }

    // Valid invite token succeeds and clears the UID's rate-limit doc.
    const res = await dispatchLedgerAction(
      db,
      kid,
      { action: "joinHousehold", code: CODE, args: { deviceId: "kid_pad", inviteToken } },
      { nowMs: NOW + 5000 }
    );
    assert.equal(res.joined, true);
    assert.equal(res.alreadyMember, false);

    const rlKeys = [...db._docs.keys()].filter((k) => k.startsWith(`${JOIN_RATE_LIMIT_COLLECTION}/`));
    assert.equal(rlKeys.length, 0, "successful join should clear the UID rate-limit doc");
  });
});
