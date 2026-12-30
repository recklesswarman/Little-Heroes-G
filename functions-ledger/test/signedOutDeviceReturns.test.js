"use strict";

const { it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const { dispatchLedgerAction } = require("../lib/handler");
const { DEVICE_RETURN_WINDOW_MS } = require("../lib/auth");

const NOW = Date.parse("2026-12-29T02:00:00.000Z");
const MINUTE = 60_000;
const CODE = "HERO-4321";
const HOUSEHOLD = `households/${CODE}`;
const PARENT = {
  uid: "uid_parent",
  email: "parent@example.com",
  emailVerified: true,
  signInProvider: "google.com",
  signedInAtMs: NOW - MINUTE
};
const RP_ID = "littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app";

let docs;
let db;

// Applies "a.b.c" paths in update(), as Firestore does.
function setPath(target, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let at = target;
  for (const key of keys) at = at[key] ??= {};
  at[last] = value;
}

function docRef(path) {
  return {
    path,
    id: path.split("/").pop(),
    collection: (name) => ({
      doc: (id) => docRef(`${path}/${name}/${id}`),
      add: async (data) => { docs.set(`${path}/${name}/auto_${docs.size}`, data); }
    }),
    get: async () => {
      const data = docs.get(path);
      return { exists: data !== undefined, id: path.split("/").pop(), data: () => data };
    },
    create: async (data) => { docs.set(path, data); },
    set: async (data, opts) => { docs.set(path, opts?.merge ? { ...docs.get(path), ...data } : data); },
    update: async (data) => { for (const [key, value] of Object.entries(data)) setPath(docs.get(path), key, value); },
    delete: async () => { docs.delete(path); }
  };
}

beforeEach(() => {
  docs = new Map();
  const getAll = (...refs) => Promise.all(refs.filter((r) => r.path).map((r) => r.get()));
  db = {
    collection: (name) => ({ doc: (id) => docRef(`${name}/${id}`) }),
    doc: docRef,
    getAll,
    async runTransaction(fn) {
      const writes = [];
      const later = (name) => (ref, ...args) => { writes.push(() => ref[name](...args)); };
      const result = await fn({ get: (ref) => ref.get(), getAll, set: later("set"), update: later("update"), delete: later("delete") });
      for (const write of writes) await write();
      return result;
    }
  };
  docs.set(HOUSEHOLD, {
    ledgerMode: "authoritative",
    parentUids: [PARENT.uid],
    parentEmails: [PARENT.email],
    revokedDeviceIds: ["dev_browser", "dev_other"],
    revokedUids: ["uid_old_anonymous"],
    devices: { dev_browser: { name: "Chrome", revoked: true, revokedAt: new Date(NOW - 5 * MINUTE).toISOString() } }
  });
});

const join = (auth) => dispatchLedgerAction(
  db, auth, { action: "joinHousehold", code: CODE, args: { deviceId: "dev_browser", deviceLabel: "Chrome" } }, { nowMs: NOW }
);
const staysOut = async (auth) => {
  const before = structuredClone(docs.get(HOUSEHOLD));
  await assert.rejects(join(auth), (err) => err.code === "permission-denied"
    && err.details?.reason === "device_revoked" && !/revoked/i.test(err.message));
  assert.deepEqual(docs.get(HOUSEHOLD), before);
  assert.equal(docs.has(`${HOUSEHOLD}/members/${auth.uid}`), false);
};

it("lets a listed parent who signs in again bring a signed-out device back", async () => {
  const res = await join(PARENT);
  assert.equal(res.joined, true);
  assert.equal(res.role, "parent");
  const home = docs.get(HOUSEHOLD);
  assert.deepEqual(home.revokedDeviceIds, ["dev_other"]);
  assert.equal(home.devices.dev_browser.revoked, false);
  assert.equal(home.devices.dev_browser.name, "Chrome");
  assert.deepEqual(home.revokedUids, ["uid_old_anonymous"]);
  assert.ok([...docs.values()].some((d) => d?.event === "device_restore"));
  // The next start needs no new sign-in.
  assert.equal((await join({ ...PARENT, signedInAtMs: NOW - 90 * 24 * 60 * MINUTE })).joined, true);
});

it("a sign-in from before the device was signed out doesn't count", async () => {
  await staysOut({ ...PARENT, signedInAtMs: NOW - 6 * MINUTE });
  await staysOut({ ...PARENT, signedInAtMs: null });
});

it("needs a recent sign-in when nobody knows when the device was signed out", async () => {
  delete docs.get(HOUSEHOLD).devices.dev_browser.revokedAt;
  await staysOut({ ...PARENT, signedInAtMs: NOW - DEVICE_RETURN_WINDOW_MS });
  assert.equal((await join(PARENT)).joined, true);
});

it("keeps everyone else out", async () => {
  await staysOut({ uid: PARENT.uid, signInProvider: "anonymous", signedInAtMs: NOW });
  await staysOut({ uid: "uid_kid", signInProvider: "anonymous", signedInAtMs: NOW });
  await staysOut({ ...PARENT, uid: "uid_x", emailVerified: false });
  await staysOut({ ...PARENT, uid: "uid_x", email: "someone@example.com" });
  docs.get(HOUSEHOLD).revokedUids.push(PARENT.uid);
  await staysOut(PARENT);
});

it("another sign-in's passkey doesn't stop a new one", async () => {
  docs.set(`${HOUSEHOLD}/members/${PARENT.uid}`, { uid: PARENT.uid, role: "parent" });
  docs.set(`${HOUSEHOLD}/parent_sessions/${PARENT.uid}`, { expiresAt: Timestamp.fromMillis(NOW + MINUTE) });
  const key = (id, ownerUid) => ({ id, publicKey: "", counter: 0, label: id, rpId: RP_ID, createdAt: "", ...(ownerUid && { ownerUid }) });
  docs.set(`${HOUSEHOLD}/private/passkeys`, {
    credentials: { mine: key("bWluZQ", PARENT.uid), theirs: key("dGhlaXJz", "uid_old_anonymous"), old: key("b2xk") }
  });
  const res = await dispatchLedgerAction(
    db, PARENT, { action: "passkeyRegisterBegin", code: CODE, args: { rpId: RP_ID, origin: `https://${RP_ID}` } }, { nowMs: NOW }
  );
  assert.deepEqual(res.options.excludeCredentials.map((c) => c.id), ["bWluZQ"]);
});
