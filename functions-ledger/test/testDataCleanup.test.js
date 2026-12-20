"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { runTestDataCleanup, isTestEmail } = require("../lib/testDataCleanup");

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 3600 * 1000;
const account = (uid, email, idleHours, providerIds = email ? ["password"] : []) =>
  ({ uid, email, providerIds, lastActiveMs: NOW - idleHours * HOUR });

function setup({ households, accounts, links = {}, changedOnRecheck = [], failMembers = null }) {
  const hh = new Map(Object.entries(households));
  const linkMap = new Map(Object.entries(links));
  const deletedDocs = [];
  const time = (ms) => ({ toMillis: () => ms });
  const houseRef = (code) => ({
    id: code,
    collection: () => ({
      async get() {
        if (failMembers === code) throw new Error("read failed");
        return { docs: (hh.get(code).members || []).map((id) => ({ id })) };
      }
    }),
    async get() {
      const h = hh.get(code);
      const shift = changedOnRecheck.includes(code) ? 1 : 0;
      return { exists: Boolean(h), updateTime: h && time(NOW - h.idleHours * HOUR + shift) };
    }
  });
  const linkDoc = (name, id) => ({ async delete() { deletedDocs.push(`${name}/${id}`); if (name === "user_households") linkMap.delete(id); } });
  const db = {
    collection(name) {
      if (name === "households") {
        return {
          doc: houseRef,
          async get() {
            return { docs: [...hh].map(([id, h]) => ({ id, ref: houseRef(id), data: () => h.data || {}, updateTime: time(NOW - h.idleHours * HOUR) })) };
          }
        };
      }
      return {
        doc: (id) => linkDoc(name, id),
        where: (_f, _op, code) => ({ get: async () => ({ docs: [...linkMap].filter(([, c]) => c === code).map(([id]) => ({ ref: linkDoc(name, id) })) }) })
      };
    },
    async recursiveDelete(ref) { hh.delete(ref.id); }
  };
  const deletedAccounts = [];
  const auth = {
    listAccounts: async () => accounts,
    deleteAccounts: async (uids) => { deletedAccounts.push(...uids); return { deleted: uids.length, failed: 0 }; }
  };
  return { db, auth, hh, linkMap, deletedAccounts, deletedDocs };
}

describe("isTestEmail", () => {
  it("matches only reserved domains", () => {
    for (const e of ["a@example.com", "A@Example.ORG", "a@mail.example.net", "a@x.test"]) assert.equal(isTestEmail(e), true, e);
    for (const e of ["a@gmail.com", "a@myexample.com", "a@example.com.evil.com", "a@example.co", "example.com", "", null]) assert.equal(isTestEmail(e), false, String(e));
  });
});

describe("runTestDataCleanup", () => {
  const scenario = () => setup({
    households: {
      REAL: { idleHours: 900, data: { parentEmails: ["mum@gmail.com"] }, members: ["tablet"] },
      MIXED: { idleHours: 900, data: { parentEmails: ["bot@example.com"], pendingParentEmails: ["dad@gmail.com"] }, members: [] },
      REALACCOUNT: { idleHours: 900, data: { parentEmails: ["bot@example.com"], parentUids: ["realparent"] }, members: [] },
      PASSKEY: { idleHours: 900, data: { parentEmails: ["bot@example.com"] }, members: ["phoneuser"] },
      NOEMAIL: { idleHours: 900, data: {}, members: ["anonkept"] },
      TESTOLD: { idleHours: 30, data: { parentEmails: ["bot@example.com"], parentUids: ["botold"] }, members: ["botdevice"] },
      TESTNEW: { idleHours: 2, data: { parentEmails: ["bot2@example.com"] }, members: ["botnew"] }
    },
    accounts: [
      account("tablet", null, 900), account("realparent", "p@gmail.com", 900), account("phoneuser", null, 900, ["phone"]),
      account("anonkept", null, 900), account("botold", "bot@example.com", 30), account("botdevice", null, 200),
      account("botnew", "bot2@example.com", 900), account("orphanold", null, 200), account("orphannew", null, 100),
      account("realorphan", "z@gmail.com", 9000)
    ],
    links: { botold: "TESTOLD", "email_bot": "TESTOLD", realparent: "REALACCOUNT" }
  });

  it("deletes only idle example.com households and idle unused accounts", async () => {
    const s = scenario();
    const r = await runTestDataCleanup(s.db, s.auth, { nowMs: NOW });
    assert.deepEqual([...s.hh.keys()], ["REAL", "MIXED", "REALACCOUNT", "PASSKEY", "NOEMAIL", "TESTNEW"]);
    assert.deepEqual(s.deletedAccounts.sort(), ["botdevice", "botold", "orphanold"]);
    assert.deepEqual([...s.linkMap.keys()], ["realparent"]);
    assert.deepEqual(r.householdsWithoutEmail, ["NOEMAIL"]);
    assert.equal(r.householdsDeleted, 1);
    assert.equal(r.accountsDeleted, 3);
  });

  it("dry run reports the same selection and deletes nothing", async () => {
    const s = scenario();
    const r = await runTestDataCleanup(s.db, s.auth, { nowMs: NOW, dryRun: true });
    assert.deepEqual(r.testHouseholds, ["TESTOLD"]);
    assert.equal(r.testAccounts + r.anonymousAccounts, 3);
    assert.equal(s.hh.size, 7);
    assert.deepEqual([s.deletedAccounts, s.deletedDocs], [[], []]);
  });

  it("keeps a household, and its accounts, if it changed after it was read", async () => {
    const s = setup({
      households: { T: { idleHours: 30, data: { parentEmails: ["b@example.com"] }, members: ["m"] } },
      accounts: [account("m", null, 900)], changedOnRecheck: ["T"]
    });
    const r = await runTestDataCleanup(s.db, s.auth, { nowMs: NOW });
    assert.equal(r.householdsDeleted, 0);
    assert.deepEqual(s.deletedAccounts, []);
  });

  it("deletes nothing when any household cannot be read", async () => {
    const s = setup({
      households: { T: { idleHours: 30, data: { parentEmails: ["b@example.com"] } }, U: { idleHours: 1, data: {} } },
      accounts: [account("o", null, 900)], failMembers: "U"
    });
    await assert.rejects(runTestDataCleanup(s.db, s.auth, { nowMs: NOW }), /read failed/);
    assert.equal(s.hh.size, 2);
    assert.deepEqual(s.deletedAccounts, []);
  });
});
