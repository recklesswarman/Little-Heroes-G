"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { FieldPath } = require("firebase-admin/firestore");
const {
  runTestDataCleanup,
  isTestEmail,
  classifyHousehold,
  DEFAULT_HOUSEHOLD_PAGE_SIZE,
  DEFAULT_MEMBER_CONCURRENCY
} = require("../lib/testDataCleanup");

const NOW = Date.parse("2026-12-20T12:00:00Z");
const HOUR = 3600 * 1000;
const account = (uid, email, idleHours, providerIds = email ? ["password"] : []) =>
  ({ uid, email, providerIds, lastActiveMs: NOW - idleHours * HOUR });

function projectData(data, selectFields) {
  if (!selectFields) return data || {};
  const projected = {};
  for (const field of selectFields) {
    if (data && Object.prototype.hasOwnProperty.call(data, field)) {
      projected[field] = data[field];
    }
  }
  return projected;
}

function approxBytes(value) {
  return Buffer.byteLength(JSON.stringify(value ?? null), "utf8");
}

function setup({
  households,
  accounts,
  links = {},
  changedOnRecheck = [],
  failMembers = null,
  failHouseholdPage = null,
  memberDelayMs = 0,
  strict = false
}) {
  const hh = new Map(Object.entries(households));
  const linkMap = new Map(Object.entries(links));
  const deletedDocs = [];
  const time = (ms) => ({ toMillis: () => ms });

  const metrics = {
    householdPages: [],
    householdOrderByCalls: [],
    householdSelectCalls: [],
    memberSelectCalls: [],
    userHouseholdSelectCalls: [],
    getAllCalls: [],
    fullDocReads: 0,
    unpaginatedHouseholdReads: 0,
    unprojectedQueries: 0,
    unbatchedDeletes: 0,
    activeMemberReads: 0,
    maxConcurrentMemberReads: 0,
    batchCommits: [],
    totalWriteRoundTrips: 0,
    peakPagePayloadBytes: 0,
    totalTransferredBytes: 0
  };

  const applyDelete = (path) => {
    deletedDocs.push(path);
    const [col, id] = path.split("/");
    if (col === "user_households") linkMap.delete(id);
  };

  const makeMemberQuery = (code, selectFields = null) => ({
    select(...fields) {
      return makeMemberQuery(code, fields);
    },
    async get() {
      if (selectFields === null) {
        metrics.unprojectedQueries += 1;
        if (strict) throw new Error(`unprojected members.get() on ${code}`);
      }
      metrics.memberSelectCalls.push({ code, fields: selectFields });
      metrics.activeMemberReads += 1;
      if (metrics.activeMemberReads > metrics.maxConcurrentMemberReads) {
        metrics.maxConcurrentMemberReads = metrics.activeMemberReads;
      }
      try {
        if (memberDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, memberDelayMs));
        }
        if (failMembers === code) throw new Error("read failed");
        const memberIds = hh.get(code)?.members || [];
        if (selectFields === null) metrics.fullDocReads += memberIds.length;
        return {
          docs: memberIds.map((id) => ({
            id,
            data: () => (selectFields === null ? { id, payload: "full" } : {})
          }))
        };
      } finally {
        metrics.activeMemberReads -= 1;
      }
    }
  });

  const houseRef = (code) => ({
    id: code,
    path: `households/${code}`,
    collection: (sub) => {
      assert.equal(sub, "members");
      return makeMemberQuery(code, null);
    },
    async get() {
      metrics.fullDocReads += 1;
      if (strict) throw new Error(`full-doc ref.get() called for households/${code}`);
      const h = hh.get(code);
      const shift = changedOnRecheck.includes(code) ? 1 : 0;
      const data = h?.data || {};
      metrics.totalTransferredBytes += approxBytes(data);
      return { exists: Boolean(h), data: () => data, updateTime: h && time(NOW - h.idleHours * HOUR + shift) };
    }
  });

  const docRef = (name, id) => ({
    id,
    path: `${name}/${id}`,
    async delete() {
      metrics.unbatchedDeletes += 1;
      metrics.totalWriteRoundTrips += 1;
      if (strict) throw new Error(`unbatched delete() called for ${name}/${id}`);
      applyDelete(`${name}/${id}`);
    }
  });

  const makeHouseholdQuery = (state = {}) => ({
    orderBy(field) {
      return makeHouseholdQuery({ ...state, orderByField: field });
    },
    select(...fields) {
      return makeHouseholdQuery({ ...state, selectFields: fields });
    },
    limit(n) {
      return makeHouseholdQuery({ ...state, limitCount: n });
    },
    startAfter(cursorDoc) {
      return makeHouseholdQuery({ ...state, startAfterId: cursorDoc.id });
    },
    async get() {
      const pageNumber = metrics.householdPages.length + 1;
      if (failHouseholdPage === pageNumber) throw new Error(`household page ${pageNumber} read failed`);
      if (!state.limitCount) {
        metrics.unpaginatedHouseholdReads += 1;
        if (strict) throw new Error("unpaginated households.get() called");
      }
      if (!state.selectFields) {
        metrics.unprojectedQueries += 1;
        if (strict) throw new Error("unprojected households.get() called");
      }
      metrics.householdOrderByCalls.push(state.orderByField ?? null);
      metrics.householdSelectCalls.push(state.selectFields ?? null);

      let entries = [...hh.entries()];
      if (state.orderByField) {
        entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      }
      if (state.startAfterId !== undefined) {
        const idx = entries.findIndex(([id]) => id === state.startAfterId);
        entries = idx >= 0 ? entries.slice(idx + 1) : [];
      }
      if (typeof state.limitCount === "number") {
        entries = entries.slice(0, state.limitCount);
      }

      const docs = entries.map(([id, h]) => {
        const docData = projectData(h.data, state.selectFields);
        if (!state.selectFields) metrics.fullDocReads += 1;
        return {
          id,
          ref: houseRef(id),
          data: () => docData,
          updateTime: time(NOW - h.idleHours * HOUR)
        };
      });

      const pageBytes = docs.reduce((sum, d) => sum + approxBytes(d.data()), 0);
      metrics.totalTransferredBytes += pageBytes;
      if (pageBytes > metrics.peakPagePayloadBytes) metrics.peakPagePayloadBytes = pageBytes;
      metrics.householdPages.push({
        pageNumber,
        count: docs.length,
        limit: state.limitCount ?? null,
        startAfterId: state.startAfterId ?? null,
        selectFields: state.selectFields ?? null,
        bytes: pageBytes
      });

      return {
        docs,
        size: docs.length,
        empty: docs.length === 0
      };
    }
  });

  const makeLinkQuery = (name, code, selectFields = null) => ({
    select(...fields) {
      return makeLinkQuery(name, code, fields);
    },
    async get() {
      if (selectFields === null) {
        metrics.unprojectedQueries += 1;
        if (strict) throw new Error(`unprojected ${name}.where().get() called`);
      }
      metrics.userHouseholdSelectCalls.push({ code, fields: selectFields });
      const matched = [...linkMap].filter(([, c]) => c === code);
      if (selectFields === null) metrics.fullDocReads += matched.length;
      return {
        docs: matched.map(([id]) => ({
          id,
          ref: docRef(name, id),
          data: () => (selectFields === null ? { householdCode: code } : {})
        }))
      };
    }
  });

  const db = {
    collection(name) {
      if (name === "households") {
        const baseQuery = makeHouseholdQuery();
        return {
          doc: houseRef,
          orderBy: baseQuery.orderBy,
          select: baseQuery.select,
          limit: baseQuery.limit,
          startAfter: baseQuery.startAfter,
          get: baseQuery.get
        };
      }
      return {
        doc: (id) => docRef(name, id),
        where: (_f, _op, code) => makeLinkQuery(name, code, null)
      };
    },
    async getAll(...args) {
      let readOptions = null;
      let refs = args;
      if (args.length > 0 && args[args.length - 1] && !args[args.length - 1].path) {
        readOptions = args[args.length - 1];
        refs = args.slice(0, -1);
      }
      const fieldMask = readOptions?.fieldMask ?? null;
      metrics.getAllCalls.push({ paths: refs.map((r) => r.path), fieldMask });
      if (!Array.isArray(fieldMask)) {
        metrics.fullDocReads += refs.length;
        if (strict) throw new Error("getAll() called without fieldMask");
      }
      return refs.map((ref) => {
        const h = hh.get(ref.id);
        const shift = changedOnRecheck.includes(ref.id) ? 1 : 0;
        const projected = Array.isArray(fieldMask) ? projectData(h?.data, fieldMask) : (h?.data || {});
        metrics.totalTransferredBytes += approxBytes(projected);
        return {
          id: ref.id,
          exists: Boolean(h),
          data: () => projected,
          updateTime: h && time(NOW - h.idleHours * HOUR + shift)
        };
      });
    },
    batch() {
      const ops = [];
      return {
        delete(ref) {
          ops.push(ref.path);
          return this;
        },
        async commit() {
          assert.ok(ops.length <= 500, `Firestore batch limit exceeded: ${ops.length} > 500`);
          metrics.batchCommits.push({ opCount: ops.length, paths: [...ops] });
          metrics.totalWriteRoundTrips += 1;
          for (const path of ops) applyDelete(path);
        }
      };
    },
    async recursiveDelete(ref) { hh.delete(ref.id); }
  };
  const deletedAccounts = [];
  const auth = {
    listAccounts: async () => accounts,
    deleteAccounts: async (uids) => { deletedAccounts.push(...uids); return { deleted: uids.length, failed: 0 }; }
  };
  return { db, auth, hh, linkMap, deletedAccounts, deletedDocs, metrics };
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

  it("paginates households with orderBy(FieldPath.documentId()) and startAfter across multiple pages", async () => {
    const households = {};
    for (let i = 0; i < 60; i++) {
      const code = `HH_${String(i).padStart(3, "0")}`;
      households[code] = {
        idleHours: i % 2 === 0 ? 48 : 2,
        data: {
          parentEmails: [i % 3 === 0 ? `bot${i}@example.com` : `family${i}@gmail.com`],
          heavyState: "x".repeat(4096)
        },
        members: [`m_${i}`]
      };
    }
    const s = setup({ households, accounts: [], strict: true });
    const r = await runTestDataCleanup(s.db, s.auth, {
      nowMs: NOW,
      householdPageSize: 25,
      memberConcurrency: 8
    });

    assert.equal(r.householdsChecked, 60);
    // 60 households / 25 per page => 3 pages of sizes 25, 25, 10
    assert.deepEqual(s.metrics.householdPages.map((p) => p.count), [25, 25, 10]);
    assert.deepEqual(s.metrics.householdPages.map((p) => p.startAfterId), [null, "HH_024", "HH_049"]);
    for (const field of s.metrics.householdOrderByCalls) {
      assert.deepEqual(field, FieldPath.documentId());
    }
    // Every household where i % 2 === 0 && i % 3 === 0 (i.e. i % 6 === 0 => 10 households) is deleted
    assert.equal(r.householdsDeleted, 10);
    assert.equal(s.hh.size, 50);
  });

  it("handles an exact multiple of householdPageSize cleanly", async () => {
    const households = {};
    for (let i = 0; i < 50; i++) {
      const code = `EX_${String(i).padStart(3, "0")}`;
      households[code] = { idleHours: 48, data: { parentEmails: ["real@gmail.com"] }, members: [] };
    }
    const s = setup({ households, accounts: [], strict: true });
    const r = await runTestDataCleanup(s.db, s.auth, { nowMs: NOW, householdPageSize: 25 });
    assert.equal(r.householdsChecked, 50);
    assert.deepEqual(s.metrics.householdPages.map((p) => p.count), [25, 25, 0]);
  });

  it("aborts with zero deletes when a later household page read fails", async () => {
    const households = {};
    for (let i = 0; i < 30; i++) {
      const code = `PF_${String(i).padStart(3, "0")}`;
      households[code] = {
        idleHours: 48,
        data: { parentEmails: [`bot${i}@example.com`] },
        members: []
      };
    }
    const s = setup({
      households,
      accounts: [account("orphan", null, 300)],
      failHouseholdPage: 2,
      strict: true
    });
    await assert.rejects(
      runTestDataCleanup(s.db, s.auth, { nowMs: NOW, householdPageSize: 20 }),
      /household page 2 read failed/
    );
    assert.equal(s.hh.size, 30);
    assert.deepEqual(s.deletedAccounts, []);
    assert.deepEqual(s.deletedDocs, []);
  });

  it("projects households, members, and user_households, re-checks with zero-field getAll, and enforces bounded concurrency", async () => {
    const households = {};
    const links = {};
    for (let i = 0; i < 12; i++) {
      const code = `CON_${String(i).padStart(2, "0")}`;
      households[code] = {
        idleHours: 48,
        data: {
          parentEmails: [`bot${i}@example.com`],
          heroes: [{ id: "h1", blob: "z".repeat(2048) }]
        },
        members: [`mem_${i}`]
      };
      links[`link_${i}`] = code;
    }
    const s = setup({
      households,
      accounts: [account("idle_anon", null, 300)],
      links,
      memberDelayMs: 5,
      strict: true
    });

    const r = await runTestDataCleanup(s.db, s.auth, {
      nowMs: NOW,
      householdPageSize: 12,
      memberConcurrency: 3
    });

    assert.equal(r.householdsDeleted, 12);
    assert.equal(r.accountsDeleted, 1);

    // Regression assertions: no unpaginated scan, no unprojected queries, no full-doc reads, no unbatched deletes
    assert.equal(s.metrics.unpaginatedHouseholdReads, 0);
    assert.equal(s.metrics.unprojectedQueries, 0);
    assert.equal(s.metrics.fullDocReads, 0);
    assert.equal(s.metrics.unbatchedDeletes, 0);

    // Exact field projections
    for (const fields of s.metrics.householdSelectCalls) {
      assert.deepEqual(fields, ["parentEmails", "pendingParentEmails", "parents", "parentUids"]);
    }
    assert.equal(s.metrics.memberSelectCalls.length, 12);
    for (const call of s.metrics.memberSelectCalls) {
      assert.deepEqual(call.fields, []);
    }
    assert.equal(s.metrics.userHouseholdSelectCalls.length, 12);
    for (const call of s.metrics.userHouseholdSelectCalls) {
      assert.deepEqual(call.fields, []);
    }

    // Zero-field metadata re-check via db.getAll(ref, { fieldMask: [] })
    assert.equal(s.metrics.getAllCalls.length, 12);
    for (const call of s.metrics.getAllCalls) {
      assert.deepEqual(call.fieldMask, []);
    }

    // Bounded concurrency: concurrent (> 1) and never exceeds memberConcurrency (3)
    assert.ok(s.metrics.maxConcurrentMemberReads > 1, `expected concurrent member reads > 1, got ${s.metrics.maxConcurrentMemberReads}`);
    assert.ok(s.metrics.maxConcurrentMemberReads <= 3, `expected maxConcurrentMemberReads <= 3, got ${s.metrics.maxConcurrentMemberReads}`);
  });

  it("chunks user_households link deletes and 1,000 idle account deletes into <= 500-op batches", async () => {
    const links = {};
    for (let i = 0; i < 650; i++) {
      links[`hhlink_${i}`] = "BIGTEST";
    }
    const accounts = [];
    for (let i = 0; i < 1000; i++) {
      accounts.push(account(`anon_${i}`, null, 300));
    }

    const s = setup({
      households: {
        BIGTEST: { idleHours: 48, data: { parentEmails: ["bot@example.com"] }, members: [] }
      },
      accounts,
      links,
      strict: true
    });

    const r = await runTestDataCleanup(s.db, s.auth, { nowMs: NOW });

    assert.equal(r.householdsDeleted, 1);
    assert.equal(r.accountsDeleted, 1000);
    assert.equal(s.metrics.unbatchedDeletes, 0);
    assert.equal(s.linkMap.size, 0);

    // 650 links => 2 batches (500, 150); 1,000 idle accounts (2,000 doc deletes) => 4 batches (500, 500, 500, 500)
    assert.deepEqual(
      s.metrics.batchCommits.map((b) => b.opCount),
      [500, 150, 500, 500, 500, 500]
    );
  });

  it("benchmark: 200 ~390KB households and 1,000 idle accounts cuts full-doc reads, write round-trips, and peak retained payload bytes", async () => {
    // Build a synthetic ~390 KB payload per household (mimicking full family state + stateSnapshot).
    const heavyBlob = "A".repeat(390 * 1024);
    const households = {};
    for (let i = 0; i < 200; i++) {
      const code = `BM_${String(i).padStart(3, "0")}`;
      households[code] = {
        idleHours: 48,
        data: {
          parentEmails: [i < 20 ? `bot${i}@example.com` : `family${i}@gmail.com`],
          parentUids: [`p_${i}`],
          heroes: [{ id: "hero1", stateBlob: heavyBlob }]
        },
        members: [`m_${i}`]
      };
    }
    const accounts = [];
    for (let i = 0; i < 1000; i++) {
      accounts.push(account(`idle_${i}`, null, 300));
    }

    // 1. Baseline simulation (previous unpaginated full-doc scan + serial member reads + full-doc re-check + serial account deletes).
    const baselineEnv = setup({ households, accounts, memberDelayMs: 0, strict: false });
    const baselineAccounts = await baselineEnv.auth.listAccounts();
    const baselineAccountMap = new Map(baselineAccounts.map((a) => [a.uid, a]));
    const baselineSnap = await baselineEnv.db.collection("households").get();
    const baselineHouseholds = [];
    for (const doc of baselineSnap.docs) {
      const members = await doc.ref.collection("members").get();
      baselineHouseholds.push({
        code: doc.id,
        data: doc.data(),
        memberUids: members.docs.map((m) => m.id),
        updatedMs: doc.updateTime.toMillis()
      });
    }
    const baselineRetainedBytes = baselineHouseholds.reduce((sum, h) => sum + approxBytes(h.data), 0);
    const baselineToDelete = baselineHouseholds.filter((h) => classifyHousehold(h, baselineAccountMap, NOW) === "delete");
    for (const h of baselineToDelete) {
      const ref = baselineEnv.db.collection("households").doc(h.code);
      await ref.get();
      await baselineEnv.db.recursiveDelete(ref);
    }
    for (const a of baselineAccounts) {
      await baselineEnv.db.collection("user_households").doc(a.uid).delete();
      await baselineEnv.db.collection("users").doc(a.uid).delete();
    }

    // 2. Optimized runTestDataCleanup (default page size 25, member concurrency 8, projections, batched deletes).
    const optimizedEnv = setup({ households, accounts, memberDelayMs: 1, strict: true });
    const summary = await runTestDataCleanup(optimizedEnv.db, optimizedEnv.auth, {
      nowMs: NOW,
      householdPageSize: DEFAULT_HOUSEHOLD_PAGE_SIZE,
      memberConcurrency: DEFAULT_MEMBER_CONCURRENCY
    });

    assert.equal(summary.householdsChecked, 200);
    assert.equal(summary.householdsDeleted, 20);
    assert.equal(summary.accountsDeleted, 1000);

    // Full-doc reads: baseline reads all 200 full household docs + 200 full member docs + 20 full re-reads = 420; optimized = 0.
    assert.equal(baselineEnv.metrics.fullDocReads, 420);
    assert.equal(optimizedEnv.metrics.fullDocReads, 0);

    // Concurrency: baseline is serial (1); optimized runs concurrently up to DEFAULT_MEMBER_CONCURRENCY (8).
    assert.equal(baselineEnv.metrics.maxConcurrentMemberReads, 1);
    assert.ok(optimizedEnv.metrics.maxConcurrentMemberReads > 1);
    assert.ok(optimizedEnv.metrics.maxConcurrentMemberReads <= DEFAULT_MEMBER_CONCURRENCY);

    // Write round-trips for 1,000 idle accounts: baseline = 2,000 serial deletes; optimized = 4 batch commits.
    assert.equal(baselineEnv.metrics.totalWriteRoundTrips, 2000);
    assert.equal(optimizedEnv.metrics.totalWriteRoundTrips, 4);
    assert.deepEqual(optimizedEnv.metrics.batchCommits.map((b) => b.opCount), [500, 500, 500, 500]);

    // Peak retained payload bytes: baseline holds ~78 MB (~200 * 390 KB); optimized holds only 1 projected page (~2 KB).
    assert.ok(baselineRetainedBytes > 75 * 1024 * 1024, `expected baseline > 75 MiB, got ${baselineRetainedBytes}`);
    assert.ok(
      optimizedEnv.metrics.peakPagePayloadBytes < 64 * 1024,
      `expected optimized peak page payload < 64 KiB, got ${optimizedEnv.metrics.peakPagePayloadBytes}`
    );
  });
});
