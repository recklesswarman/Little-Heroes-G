"use strict";

// A parent's own account may reject a request without the PIN. Nobody else may, and
// everything that pays still needs an open parent session.

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { dispatchLedgerAction } = require("../lib/handler");

const NOW = Date.parse("2026-12-28T15:00:00.000Z");
const PARENT = { uid: "u_parent", email: "parent@example.com", emailVerified: true, signInProvider: "google.com" };
const HOUSEHOLD = { ledgerMode: "authoritative", parentUids: ["u_parent"], parentEmails: [], revokedUids: [] };
const PASSED = "got past the check";

/** Runs one action against a household where every wallet read stops the test: that far means let in. */
async function attempt({ action = "rejectTask", auth = PARENT, household = HOUSEHOLD, member = { role: "parent" }, session = null, args = { requestId: "req_1" } } = {}) {
  const docs = {
    "households/FAM1": household,
    [`households/FAM1/members/${auth.uid}`]: member,
    [`households/FAM1/parent_sessions/${auth.uid}`]: session
  };
  const doc = (path) => ({ path, collection: (name) => ({ doc: (id) => doc(`${path}/${name}/${id}`) }) });
  const db = {
    collection: (name) => ({ doc: (id) => doc(`${name}/${id}`) }),
    async getAll(...given) {
      const mask = given.at(-1).fieldMask;
      return given.filter((ref) => ref.path).map(({ path }) => {
        const data = docs[path];
        const seen = data && mask ? Object.fromEntries(Object.entries(data).filter(([key]) => mask.includes(key))) : data;
        return { exists: Boolean(data), data: () => seen || undefined };
      });
    },
    async runTransaction() {
      throw new Error(PASSED);
    }
  };
  try {
    await dispatchLedgerAction(db, auth, { action, code: "FAM1", args }, { nowMs: NOW });
    return "done";
  } catch (err) {
    return err.message === PASSED ? PASSED : `${err.code}: ${err.message}`;
  }
}

const NEEDS_PIN = "permission-denied: Parent session required";

describe("rejecting without the PIN", () => {
  for (const action of ["rejectTask", "rejectReward"]) {
    it(`${action}: a parent's own account needs no open session`, async () => {
      assert.equal(await attempt({ action }), PASSED);
      assert.equal(await attempt({ action, session: { expiresAt: NOW - 1 } }), PASSED);
    });

    it(`${action}: a parent known by a verified email counts too`, async () => {
      const household = { ...HOUSEHOLD, parentUids: [], parentEmails: ["Parent@Example.com"] };
      assert.equal(await attempt({ action, household }), PASSED);
      assert.equal(await attempt({ action, household, auth: { ...PARENT, emailVerified: false } }), NEEDS_PIN);
    });

    it(`${action}: a kid's device is refused`, async () => {
      const kid = { uid: "u_kid", signInProvider: "anonymous" };
      assert.equal(await attempt({ action, auth: kid, member: { role: "device" } }), NEEDS_PIN);
    });

    it(`${action}: an anonymous sign-in is refused, whatever its membership and the household say`, async () => {
      for (const signInProvider of ["anonymous", "custom", "", null, undefined]) {
        assert.equal(await attempt({ action, auth: { ...PARENT, signInProvider } }), NEEDS_PIN);
      }
    });

    it(`${action}: a real account that joined as a device is refused`, async () => {
      assert.equal(await attempt({ action, member: { role: "device" } }), NEEDS_PIN);
    });

    it(`${action}: a removed parent is refused`, async () => {
      assert.equal(await attempt({ action, member: null }), "permission-denied: Caller is not a household member");
      // Their membership can be left behind when only their email was known.
      assert.equal(await attempt({ action, household: { ...HOUSEHOLD, parentUids: [] } }), NEEDS_PIN);
      assert.equal(await attempt({ action, household: { ...HOUSEHOLD, revokedUids: ["u_parent"] } }), NEEDS_PIN);
    });

    it(`${action}: a shared tablet with an open session still may`, async () => {
      const tablet = { uid: "u_tablet", signInProvider: "anonymous" };
      assert.equal(await attempt({ action, auth: tablet, member: { role: "device" }, session: { expiresAt: NOW + 1000 } }), PASSED);
    });

    it(`${action}: not while the household is off the ledger`, async () => {
      assert.match(await attempt({ action, household: { ...HOUSEHOLD, ledgerMode: "migrating" } }), /^failed-precondition/);
    });
  }

  it("everything else that a parent decides keeps asking for the session", async () => {
    const args = { requestId: "req_1", heroId: "hero_1", currency: "GOLD_POINTS", amount: 5, clientUuid: "c1", memo: "x", itemId: "i1", kind: "gear" };
    for (const action of ["approveTaskPoints", "approveReward", "openWallet", "closeWallet", "adjust", "revokeItem"]) {
      assert.equal(await attempt({ action, args }), NEEDS_PIN, action);
    }
    assert.equal(await attempt({ action: "grantItem", args: { ...args, reason: "parent_gift" } }), NEEDS_PIN);
    assert.equal(await attempt({ action: "removeChore", args: { ...args, kind: "task", id: "t1" } }), NEEDS_PIN);
  });
});
