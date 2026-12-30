import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { handleChatWithPet, dailyTurnsDayKey } = require("../lib/petCompanion.js");
const { readFileSync } = require("node:fs");

function toMillis(val) {
  if (val && typeof val.toMillis === "function") return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

/**
 * Lightweight in-memory Firestore double that tracks round-trip waves
 * (concurrent microtask batches), query filters, .count() aggregations,
 * transactions (serialized like Firestore's pessimistic locks) and WriteBatch commits.
 */
function createMockFirestore({
  docs = {},
  chatHistory = {},
  failPaths = new Set(),
  failCount = false,
  failHistory = false,
  failBatch = false,
  failTransaction = false,
  supportGetAll = false,
} = {}) {
  const docStore = new Map();
  for (const [docPath, value] of Object.entries(docs)) {
    docStore.set(docPath, { ...value });
  }

  const historyStore = new Map();
  for (const [collPath, items] of Object.entries(chatHistory)) {
    historyStore.set(collPath, items.map((item) => ({ ...item })));
  }

  const waves = [];
  let currentWave = null;
  let autoId = 0;

  const ops = [];
  const getAllCalls = [];
  let addCalls = 0;
  let countCalls = 0;
  let fullWhereGetCalls = 0;
  let batchCommits = 0;
  let txCalls = 0;
  let txCommits = 0;
  let txChain = Promise.resolve();

  function projectNested(raw, fieldMask) {
    if (!raw || !Array.isArray(fieldMask)) return raw ? { ...raw } : undefined;
    const out = {};
    for (const pathSpec of fieldMask) {
      const parts = String(pathSpec).split(".");
      let src = raw;
      let found = true;
      for (const part of parts) {
        if (src && typeof src === "object" && Object.prototype.hasOwnProperty.call(src, part)) {
          src = src[part];
        } else {
          found = false;
          break;
        }
      }
      if (!found) continue;
      let dst = out;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const part = parts[i];
        if (!dst[part] || typeof dst[part] !== "object") dst[part] = {};
        dst = dst[part];
      }
      dst[parts[parts.length - 1]] = src;
    }
    return out;
  }

  function scheduleOp(entry, executor) {
    if (!currentWave) {
      currentWave = [];
      waves.push(currentWave);
    }
    const wave = currentWave;
    wave.push(entry);
    ops.push(entry);

    return new Promise((resolve, reject) => {
      setImmediate(() => {
        if (currentWave === wave) {
          currentWave = null;
        }
        try {
          resolve(executor());
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  function docRef(docPath) {
    return {
      path: docPath,
      get() {
        return scheduleOp({ op: "get", path: docPath }, () => {
          if (failPaths.has(docPath)) {
            throw new Error(`Simulated read failure at ${docPath}`);
          }
          const exists = docStore.has(docPath);
          const data = exists ? { ...docStore.get(docPath) } : undefined;
          return {
            exists,
            id: docPath.split("/").pop(),
            data: () => data,
          };
        });
      },
      collection(subName) {
        return collectionRef(`${docPath}/${subName}`);
      },
    };
  }

  function makeQuery(collPath, filters = []) {
    return {
      where(field, operator, value) {
        return makeQuery(collPath, [...filters, { field, operator, value }]);
      },
      orderBy(field, direction = "asc") {
        return {
          limit(n) {
            return {
              get() {
                return scheduleOp({ op: "history", path: collPath, filters, field, direction, limit: n }, () => {
                  if (failHistory) {
                    throw new Error("Simulated history query failure");
                  }
                  const items = [...(historyStore.get(collPath) || [])].filter((item) =>
                    filters.every(({ field: f, operator, value }) => {
                      const lhs = item[f];
                      if (operator === "==") return lhs === value;
                      if (operator === ">=") return toMillis(lhs) >= toMillis(value);
                      return true;
                    })
                  );
                  items.sort((a, b) => {
                    const diff = toMillis(a[field]) - toMillis(b[field]);
                    return direction === "desc" ? -diff : diff;
                  });
                  const sliced = items.slice(0, n);
                  return {
                    docs: sliced.map((item, idx) => ({
                      id: `h_${idx}`,
                      data: () => ({ ...item }),
                    })),
                  };
                });
              },
            };
          },
        };
      },
      count() {
        return {
          get() {
            countCalls += 1;
            return scheduleOp({ op: "count", path: collPath, filters }, () => {
              if (failCount) {
                throw new Error("FAILED_PRECONDITION: index is currently building");
              }
              const items = historyStore.get(collPath) || [];
              const matching = items.filter((item) =>
                filters.every(({ field, operator, value }) => {
                  const lhs = item[field];
                  if (operator === "==") return lhs === value;
                  if (operator === ">=") return toMillis(lhs) >= toMillis(value);
                  return true;
                })
              );
              return { data: () => ({ count: matching.length }) };
            });
          },
        };
      },
      get() {
        fullWhereGetCalls += 1;
        return scheduleOp({ op: "whereGet", path: collPath, filters }, () => {
          const items = historyStore.get(collPath) || [];
          return {
            docs: items.map((item, idx) => ({ id: `w_${idx}`, data: () => ({ ...item }) })),
          };
        });
      },
    };
  }

  function collectionRef(collPath) {
    return {
      path: collPath,
      doc(id) {
        const resolvedId = id ?? `auto_${++autoId}`;
        return docRef(`${collPath}/${resolvedId}`);
      },
      where(field, operator, value) {
        return makeQuery(collPath, [{ field, operator, value }]);
      },
      orderBy(field, direction = "asc") {
        return {
          limit(n) {
            return {
              get() {
                return scheduleOp({ op: "history", path: collPath, field, direction, limit: n }, () => {
                  if (failHistory) {
                    throw new Error("Simulated history query failure");
                  }
                  const items = [...(historyStore.get(collPath) || [])];
                  items.sort((a, b) => {
                    const diff = toMillis(a[field]) - toMillis(b[field]);
                    return direction === "desc" ? -diff : diff;
                  });
                  const sliced = items.slice(0, n);
                  return {
                    docs: sliced.map((item, idx) => ({
                      id: `h_${idx}`,
                      data: () => ({ ...item }),
                    })),
                  };
                });
              },
            };
          },
        };
      },
      add(payload) {
        addCalls += 1;
        return scheduleOp({ op: "add", path: collPath, payload }, () => {
          const items = historyStore.get(collPath) || [];
          items.push({ ...payload });
          historyStore.set(collPath, items);
          return { id: `added_${items.length}` };
        });
      },
    };
  }

  const mockDb = {
    collection: (name) => collectionRef(name),
    runTransaction(fn) {
      txCalls += 1;
      const run = txChain.then(async () => {
        const staged = [];
        const tx = {
          get(ref) {
            return scheduleOp({ op: "txGet", path: ref.path }, () => {
              if (failTransaction) {
                throw new Error("ABORTED: simulated transaction failure");
              }
              const exists = docStore.has(ref.path);
              const data = exists ? { ...docStore.get(ref.path) } : undefined;
              return { exists, data: () => data };
            });
          },
          set(ref, payload, opts) {
            staged.push({ ref, payload, opts });
            return tx;
          },
        };
        const result = await fn(tx);
        if (staged.length) {
          await scheduleOp({ op: "txCommit", paths: staged.map((st) => st.ref.path) }, () => {
            txCommits += 1;
            for (const { ref, payload, opts } of staged) {
              const prev = opts?.merge ? docStore.get(ref.path) || {} : {};
              docStore.set(ref.path, { ...prev, ...payload });
            }
          });
        }
        return result;
      });
      // The next transaction starts only after this one finished, as with Firestore's locks.
      txChain = run.catch(() => {});
      return run;
    },
    batch() {
      const staged = [];
      return {
        set(ref, payload) {
          staged.push({ ref, payload });
        },
        commit() {
          batchCommits += 1;
          return scheduleOp({ op: "batchCommit", count: staged.length, paths: staged.map((s) => s.ref.path) }, () => {
            if (failBatch) {
              throw new Error("Simulated batch commit failure");
            }
            for (const { ref, payload } of staged) {
              docStore.set(ref.path, { ...payload });
              const collPath = ref.path.split("/").slice(0, -1).join("/");
              const items = historyStore.get(collPath) || [];
              items.push({ ...payload });
              historyStore.set(collPath, items);
            }
          });
        },
      };
    },
    get waves() {
      return waves;
    },
    get ops() {
      return ops;
    },
    get getAllCalls() {
      return getAllCalls;
    },
    get addCalls() {
      return addCalls;
    },
    get countCalls() {
      return countCalls;
    },
    get fullWhereGetCalls() {
      return fullWhereGetCalls;
    },
    get batchCommits() {
      return batchCommits;
    },
    get txCalls() {
      return txCalls;
    },
    get txCommits() {
      return txCommits;
    },
    usedTurns(heroId, nowMs = Date.now()) {
      return docStore.get(`heroes/${heroId}/dailyUsage/${dailyTurnsDayKey(nowMs)}`)?.userTurns ?? 0;
    },
    historyStore,
  };

  if (supportGetAll) {
    mockDb.getAll = (...args) => {
      const last = args[args.length - 1];
      const hasOpts = Boolean(last && typeof last === "object" && !("path" in last));
      const readOptions = hasOpts ? last : undefined;
      const refs = hasOpts ? args.slice(0, -1) : args;
      const paths = refs.map((r) => r.path);
      return scheduleOp({ op: "getAll", path: paths[0], paths, fieldMask: readOptions?.fieldMask }, () => {
        const snaps = refs.map((r) => {
          if (failPaths.has(r.path)) {
            throw new Error(`Simulated read failure at ${r.path}`);
          }
          const exists = docStore.has(r.path);
          const full = exists ? docStore.get(r.path) : undefined;
          const data = exists ? projectNested(full, readOptions?.fieldMask) : undefined;
          return {
            exists,
            id: r.path.split("/").pop(),
            data: () => data,
            _fullBytes: full ? Buffer.byteLength(JSON.stringify(full)) : 0,
            _projectedBytes: data ? Buffer.byteLength(JSON.stringify(data)) : 0,
            _projectedKeys: data ? Object.keys(data) : [],
          };
        });
        getAllCalls.push({
          paths,
          fieldMask: readOptions?.fieldMask,
          fullBytes: snaps.reduce((sum, s) => sum + s._fullBytes, 0),
          projectedBytes: snaps.reduce((sum, s) => sum + s._projectedBytes, 0),
          projectedKeys: snaps[0]?._projectedKeys || [],
        });
        return snaps.map(({ exists, id, data }) => ({ exists, id, data }));
      });
    };
  }

  return mockDb;
}

function createMockAI(replyText = "*Happy Dino Giggle!* Great job brushing your teeth, Milo!") {
  const calls = [];
  return {
    calls,
    createAI() {
      return {
        models: {
          async generateContent(args) {
            calls.push(args);
            return {
              text: replyText,
              candidates: [{ finishReason: "STOP" }],
              promptFeedback: {},
              usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 14 },
            };
          },
        },
      };
    },
  };
}

async function assertHttpsError(promise, expectedCode, expectedMessage) {
  await assert.rejects(promise, (err) => {
    assert.equal(err?.code, expectedCode, `Expected code "${expectedCode}", got "${err?.code}" (${err?.message})`);
    if (expectedMessage) {
      assert.equal(err?.message, expectedMessage);
    }
    return true;
  });
}

test("enforces auth precedence: memberSnap checked before hero ownership even if settings read fails", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-1000/heroes/hero_milo": { id: "hero_milo", name: "Milo" },
    },
    failPaths: new Set(["heroes/hero_milo/settings/aiCompanion"]),
  });
  const ai = createMockAI();

  await assertHttpsError(
    handleChatWithPet(
      {
        auth: { uid: "outsider_uid" },
        data: { householdCode: "FAM-1000", heroId: "hero_milo", message: "Hi Rex!", clientHour: 12 },
      },
      { db, createAI: ai.createAI }
    ),
    "permission-denied",
    "Caller is not a household member."
  );

  assert.equal(ai.calls.length, 0);
  assert.equal(db.waves.length, 1, "non-member should exit after the single initial parallel wave");
});

test("happy path reads in parallel, reserves the turn atomically alongside the history read, and saves in one WriteBatch", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-1000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-1000/heroes/hero_milo": { id: "hero_milo", name: "Milo" },
      "heroes/hero_milo/settings/aiCompanion": { maxDailyTurns: 10, bedtimeHour: 20, tone: "gentle" },
    },
  });
  const ai = createMockAI("*Happy Dino Giggle!* Super brushing, Milo!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-1000",
        heroId: "hero_milo",
        childName: "Milo",
        message: "I brushed my teeth!",
        petId: "rex",
        clientHour: 12,
      },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.reply, "*Happy Dino Giggle!* Super brushing, Milo!");
  assert.equal(res.petName, "Rex the T-Rex");
  assert.deepEqual(res.safetyEvents, []);
  assert.equal(ai.calls.length, 1);

  assert.equal(db.waves.length, 4, `expected 4 Firestore round-trip waves, got ${db.waves.length}`);
  assert.deepEqual(
    db.waves[0].map((e) => e.path).sort(),
    [
      "heroes/hero_milo/settings/aiCompanion",
      "households/FAM-1000/heroes/hero_milo",
      "households/FAM-1000/members/uid_parent",
    ]
  );
  assert.deepEqual(
    db.waves[1].map((e) => e.op).sort(),
    ["history", "txGet"]
  );
  assert.deepEqual(db.waves[2].map((e) => e.op), ["txCommit"]);
  assert.equal(db.waves[3].length, 1);
  assert.equal(db.waves[3][0].op, "batchCommit");
  assert.equal(db.waves[3][0].count, 2);

  assert.equal(db.txCalls, 1);
  assert.equal(db.usedTurns("hero_milo"), 1, "the turn is counted on today's server-side counter");
  assert.equal(db.countCalls, 0, "no count() query (and no composite index) is needed");
  assert.equal(db.fullWhereGetCalls, 0, "must not download daily chatHistory docs with where().get()");
  assert.equal(db.addCalls, 0, "must not use sequential chatColl.add()");
  assert.equal(db.batchCommits, 1);
});

test("fallback hero ownership fetches household doc and legacy hero doc in parallel (5 waves total with the turn commit)", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-2000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-2000": { ledgerMode: "migrating" },
      "heroes/hero_legacy": { parentUid: "uid_parent" },
    },
  });
  const ai = createMockAI("*Flap Flap!* Way to go, Maya!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-2000",
        heroId: "hero_legacy",
        childName: "Maya",
        message: "I cleaned my toys!",
        petId: "pip",
        clientHour: 14,
      },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.reply, "*Flap Flap!* Way to go, Maya!");
  assert.equal(db.waves.length, 5, `expected 5 Firestore waves on fallback ownership, got ${db.waves.length}`);
  assert.deepEqual(
    db.waves[1].map((e) => e.path).sort(),
    ["heroes/hero_legacy", "households/FAM-2000"]
  );
});

test("rejects hero not belonging to household after parallel fallback check", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-2000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-2000": { heroes: [{ id: "hero_other" }] },
      "heroes/hero_stranger": { parentUid: "someone_else" },
    },
  });
  const ai = createMockAI();

  await assertHttpsError(
    handleChatWithPet(
      {
        auth: { uid: "uid_parent" },
        data: { householdCode: "FAM-2000", heroId: "hero_stranger", message: "Hi!", clientHour: 12 },
      },
      { db, createAI: ai.createAI }
    ),
    "permission-denied",
    "Hero does not belong to this household."
  );

  assert.equal(ai.calls.length, 0);
  assert.equal(db.txCalls, 0);
  assert.equal(db.batchCommits, 0);
});

test("enforces the daily turn cap from today's server-side counter; yesterday's turns do not count", async () => {
  const now = Date.now();
  const yesterdayKey = dailyTurnsDayKey(now - 36 * 60 * 60 * 1000);
  const db = createMockFirestore({
    docs: {
      "households/FAM-3000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3000/heroes/hero_sam": { id: "hero_sam", name: "Sam" },
      "heroes/hero_sam/settings/aiCompanion": { maxDailyTurns: 2 },
      [`heroes/hero_sam/dailyUsage/${yesterdayKey}`]: { userTurns: 50 },
    },
  });
  const ai = createMockAI();
  const ask = () => handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-3000", heroId: "hero_sam", message: "One more!", clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  );

  await ask();
  await ask();
  assert.equal(ai.calls.length, 2, "yesterday's 50 turns must not block today");
  const res = await ask();
  assert.match(res.reply, /rest our screens now/i);
  assert.equal(ai.calls.length, 2, "capped request must not call Gemini");
  assert.equal(db.usedTurns("hero_sam"), 2, "a capped request does not count a turn");
  assert.equal(db.fullWhereGetCalls, 0);
  assert.equal(db.batchCommits, 2, "a capped request saves no history");
});

test("concurrent calls cannot slip past the daily cap (turn reservation is atomic)", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-3100/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3100/heroes/hero_ava": { id: "hero_ava", name: "Ava" },
      "heroes/hero_ava/settings/aiCompanion": { maxDailyTurns: 3 },
    },
  });
  const ai = createMockAI("*ROAR!* Great job, Ava!");
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-3100", heroId: "hero_ava", message: `Hi ${i}`, clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  )));
  assert.equal(ai.calls.length, 3, "exactly maxDailyTurns model calls, however many arrive at once");
  assert.equal(results.filter((r) => /rest our screens now/i.test(r.reply)).length, 7);
  assert.equal(db.usedTurns("hero_ava"), 3, "no lost or double-counted increments");
});

test("a failed model call gives its reserved turn back", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-3200/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3200/heroes/hero_ben": { id: "hero_ben", name: "Ben" },
      "heroes/hero_ben/settings/aiCompanion": { maxDailyTurns: 5 },
    },
  });
  const failingAI = () => ({ models: { async generateContent() { throw new Error("model unavailable"); } } });
  await assert.rejects(handleChatWithPet(
    { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-3200", heroId: "hero_ben", message: "Hi", clientHour: 12 } },
    { db, createAI: failingAI }
  ), /model unavailable/);
  assert.equal(db.usedTurns("hero_ben"), 0, "the reserved turn is refunded");
  assert.equal(db.batchCommits, 0);
});

test("the client's hour and timezone offset cannot move the turn counter to another day", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-3300/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3300/heroes/hero_eli": { id: "hero_eli", name: "Eli" },
      "heroes/hero_eli/settings/aiCompanion": { maxDailyTurns: 1 },
    },
  });
  const ai = createMockAI();
  for (const timezoneOffsetMinutes of [-840, 0, 720]) {
    await handleChatWithPet(
      { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-3300", heroId: "hero_eli", message: "Hi", clientHour: 12, timezoneOffsetMinutes } },
      { db, createAI: ai.createAI }
    );
  }
  assert.equal(ai.calls.length, 1, "only one turn today, whatever clock the client claims");
  assert.equal(db.usedTurns("hero_eli"), 1);
});

test("the turn counter lives under heroes/**, which firestore.rules keeps server-only", () => {
  const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, /match \/heroes\/\{heroId\} \{\s*allow read, write: if false;\s*match \/\{allChildren=\*\*\} \{\s*allow read, write: if false;/);
});

test("skips the turn counter when maxDailyTurns >= 999", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-4000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-4000/heroes/hero_leo": { id: "hero_leo", name: "Leo" },
      "heroes/hero_leo/settings/aiCompanion": { maxDailyTurns: 999 },
    },
  });
  const ai = createMockAI("*Hop Hop!* Unlimited fun, Leo!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-4000", heroId: "hero_leo", message: "Hi!", petId: "bella", clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.reply, "*Hop Hop!* Unlimited fun, Leo!");
  assert.equal(db.txCalls, 0, "must skip the turn counter when maxDailyTurns >= 999");
  assert.equal(db.fullWhereGetCalls, 0);
  assert.equal(db.batchCommits, 1);
});

test("skips settings, turn counter, history, and batch writes when heroId is Little Hero", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-5000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-5000/heroes/Little Hero": { id: "Little Hero", name: "Little Hero" },
    },
  });
  const ai = createMockAI("*Happy Dino Giggle!* Roar!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-5000", heroId: "Little Hero", message: "Hi Rex!", clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.reply, "*Happy Dino Giggle!* Roar!");
  assert.equal(db.waves.length, 1, "only auth/ownership wave should run for Little Hero");
  assert.equal(db.ops.some((e) => e.path?.includes("aiCompanion")), false);
  assert.equal(db.txCalls, 0);
  assert.equal(db.ops.some((e) => e.op === "history"), false);
  assert.equal(db.batchCommits, 0);
});

test("guardrails A, B, and C exit early before any chatHistory queries", async () => {
  const baseDocs = {
    "households/FAM-6000/members/uid_parent": { uid: "uid_parent", role: "parent" },
    "households/FAM-6000/heroes/hero_zoe": { id: "hero_zoe", name: "Zoe" },
  };

  // Guardrail A: disabled
  const dbA = createMockFirestore({
    docs: { ...baseDocs, "heroes/hero_zoe/settings/aiCompanion": { companionEnabled: false } },
  });
  const aiA = createMockAI();
  const resA = await handleChatWithPet(
    { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-6000", heroId: "hero_zoe", message: "Hi!", clientHour: 12 } },
    { db: dbA, createAI: aiA.createAI }
  );
  assert.match(resA.reply, /currently resting/i);
  assert.equal(dbA.txCalls, 0);
  assert.equal(dbA.ops.some((e) => e.op === "history"), false);

  // Guardrail B: bedtime
  const dbB = createMockFirestore({ docs: baseDocs });
  const aiB = createMockAI();
  const resB = await handleChatWithPet(
    { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-6000", heroId: "hero_zoe", message: "Hi!", clientHour: 21 } },
    { db: dbB, createAI: aiB.createAI }
  );
  assert.match(resB.reply, /fast asleep/i);
  assert.equal(dbB.txCalls, 0);
  assert.equal(dbB.ops.some((e) => e.op === "history"), false);

  // Guardrail C: restricted topic
  const dbC = createMockFirestore({
    docs: { ...baseDocs, "heroes/hero_zoe/settings/aiCompanion": { restrictedTopics: ["dragons"] } },
  });
  const aiC = createMockAI();
  const resC = await handleChatWithPet(
    { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-6000", heroId: "hero_zoe", message: "Tell me about dragons", clientHour: 12 } },
    { db: dbC, createAI: aiC.createAI }
  );
  assert.equal(resC.safetyEvents?.[0]?.kind, "chat-message-blocked");
  assert.equal(dbC.txCalls, 0);
  assert.equal(dbC.ops.some((e) => e.op === "history"), false);
});

test("fails open when settings, the turn counter, or history queries throw errors", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-7000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-7000/heroes/hero_kai": { id: "hero_kai", name: "Kai" },
    },
    failPaths: new Set(["heroes/hero_kai/settings/aiCompanion"]),
    failTransaction: true,
    failHistory: true,
  });
  const ai = createMockAI("*Happy Dino Giggle!* Awesome job, Kai!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-7000", heroId: "hero_kai", childName: "Kai", message: "I drank water!", clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.reply, "*Happy Dino Giggle!* Awesome job, Kai!");
  assert.equal(ai.calls.length, 1);
  assert.equal(db.batchCommits, 1);
});

test("WriteBatch assigns monotonic timestamps (model = user + 1ms) so subsequent history order is deterministic", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-8000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-8000/heroes/hero_mia": { id: "hero_mia", name: "Mia" },
    },
  });
  const ai1 = createMockAI("*Happy Dino Giggle!* Great brushing, Mia!");

  await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-8000",
        heroId: "hero_mia",
        childName: "Mia",
        message: "First message",
        petId: "rex",
        clientHour: 12,
      },
    },
    { db, createAI: ai1.createAI }
  );

  const saved = db.historyStore.get("heroes/hero_mia/chatHistory") || [];
  assert.equal(saved.length, 2);
  assert.equal(saved[0].role, "user");
  assert.equal(saved[0].text, "First message");
  assert.equal(saved[1].role, "model");
  assert.equal(saved[1].text, "*Happy Dino Giggle!* Great brushing, Mia!");
  assert.equal(
    saved[1].createdAt.toMillis(),
    saved[0].createdAt.toMillis() + 1,
    "model reply timestamp must be user timestamp + 1ms"
  );

  // Second turn should read history ordered desc limit 4, then reverse to [user, model, secondUser]
  const ai2 = createMockAI("*ROAR!* You are a star, Mia!");
  await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-8000",
        heroId: "hero_mia",
        childName: "Mia",
        message: "Second message",
        petId: "rex",
        clientHour: 12,
      },
    },
    { db, createAI: ai2.createAI }
  );

  assert.equal(ai2.calls.length, 1);
  assert.deepEqual(
    ai2.calls[0].contents.map((c) => ({ role: c.role, text: c.parts[0].text })),
    [
      { role: "user", text: "First message" },
      { role: "model", text: "*Happy Dino Giggle!* Great brushing, Mia!" },
      { role: "user", text: "Second message" },
    ]
  );
});

test("handleChatWithPet synthesizes custom Studio pet persona, stores history under custom petId, and ignores spoofed built-in overrides", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-9000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-9000/heroes/hero_zoe": { id: "hero_zoe", name: "Zoe" },
    },
  });
  const ai = createMockAI("*Aurora Shimmer!* Sparky is proud of you, Zoe!");

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-9000",
        heroId: "hero_zoe",
        childName: "Zoe",
        message: "I brushed my teeth!",
        petId: "parent_pet_123",
        customPet: {
          name: "Sparky",
          archetype: "dragon",
          backstory: "Loves brushing teeth",
          assignedHabit: "brush_teeth",
        },
        clientHour: 12,
      },
    },
    { db, createAI: ai.createAI }
  );

  assert.equal(res.petName, "Sparky");
  assert.equal(res.reply, "*Aurora Shimmer!* Sparky is proud of you, Zoe!");
  assert.equal(ai.calls.length, 1);
  assert.ok(ai.calls[0].config.systemInstruction.includes("Sparky"));
  assert.ok(!ai.calls[0].config.systemInstruction.includes("Rex the T-Rex"));

  const saved = db.historyStore.get("heroes/hero_zoe/chatHistory") || [];
  assert.equal(saved.length, 2);
  assert.equal(saved[0].petId, "parent_pet_123");
  assert.equal(saved[1].petId, "parent_pet_123");
  assert.equal(saved[1].petName, "Sparky");

  // Built-in pet ID with spoofed customPet must resolve from catalog
  const aiSpoof = createMockAI("*Warm Bear Hug!* Great job, Zoe!");
  const spoofRes = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-9000",
        heroId: "hero_zoe",
        childName: "Zoe",
        message: "Hello!",
        petId: "23",
        customPet: { name: "Spoofed Dragon", archetype: "dragon" },
        clientHour: 12,
      },
    },
    { db, createAI: aiSpoof.createAI }
  );
  assert.equal(spoofRes.petName, "Barnaby the Bear");
  assert.ok(aiSpoof.calls[0].config.systemInstruction.includes("Barnaby the Bear"));
});

test("legacy hero fallback projects only hero roster fields via db.getAll and excludes large household state", async () => {
  const EXPECTED_MASK = ["heroes", "heroesMap", "stateSnapshot.heroes", "stateSnapshot.heroesMap"];
  const heavyState = {
    taskForest: { payload: "x".repeat(40_000) },
    habitIslands: { payload: "y".repeat(40_000) },
    taskCompletionLogs: Array.from({ length: 150 }, (_, i) => ({ id: i, note: "done".repeat(25) })),
    expeditionHistory: Array.from({ length: 80 }, (_, i) => ({ id: i, log: "run".repeat(25) })),
  };

  const cases = [
    { label: "top-level heroes array", doc: { ...heavyState, heroes: [{ id: "hero_legacy" }] } },
    { label: "top-level heroesMap", doc: { ...heavyState, heroesMap: { hero_legacy: { name: "Maya" } } } },
    { label: "stateSnapshot.heroes", doc: { ...heavyState, stateSnapshot: { heroes: [{ id: "hero_legacy" }], extraHuge: "z".repeat(20_000) } } },
    { label: "stateSnapshot.heroesMap", doc: { ...heavyState, stateSnapshot: { heroesMap: { hero_legacy: { name: "Maya" } }, extraHuge: "z".repeat(20_000) } } },
  ];

  for (const { label, doc } of cases) {
    const db = createMockFirestore({
      supportGetAll: true,
      docs: {
        "households/FAM-PROJ1/members/uid_parent": { uid: "uid_parent", role: "parent" },
        "households/FAM-PROJ1": doc,
      },
    });
    const ai = createMockAI("*Happy Dino Giggle!* Great job!");
    const res = await handleChatWithPet(
      {
        auth: { uid: "uid_parent" },
        data: {
          householdCode: "FAM-PROJ1",
          heroId: "hero_legacy",
          childName: "Maya",
          message: "Hi Rex!",
          petId: "rex",
          clientHour: 12,
        },
      },
      { db, createAI: ai.createAI }
    );
    assert.equal(res.reply, "*Happy Dino Giggle!* Great job!", label);
    assert.equal(db.waves.length, 5, `${label}: expected 5 waves`);
    assert.equal(db.getAllCalls.length, 1, `${label}: expected 1 projected getAll call`);
    assert.deepEqual(db.getAllCalls[0].paths, ["households/FAM-PROJ1"], label);
    assert.deepEqual(db.getAllCalls[0].fieldMask, EXPECTED_MASK, label);
    assert.ok(
      !db.getAllCalls[0].projectedKeys.includes("taskForest") &&
        !db.getAllCalls[0].projectedKeys.includes("habitIslands") &&
        !db.getAllCalls[0].projectedKeys.includes("taskCompletionLogs") &&
        !db.getAllCalls[0].projectedKeys.includes("expeditionHistory"),
      `${label}: large household state fields must be excluded`
    );
    assert.ok(
      db.getAllCalls[0].projectedBytes < 500 && db.getAllCalls[0].fullBytes > 80_000,
      `${label}: projected bytes (${db.getAllCalls[0].projectedBytes}) should be << full (${db.getAllCalls[0].fullBytes})`
    );
  }

  // Legacy hero owned via heroes/{heroId}.parentUid still allowed alongside projected household read
  const parentUidDb = createMockFirestore({
    supportGetAll: true,
    docs: {
      "households/FAM-PROJ2/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-PROJ2": { ...heavyState },
      "heroes/hero_parent_owned": { parentUid: "uid_parent" },
    },
  });
  const ai2 = createMockAI("*Flap Flap!* Nice work!");
  const res2 = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: {
        householdCode: "FAM-PROJ2",
        heroId: "hero_parent_owned",
        childName: "Maya",
        message: "Done!",
        petId: "pip",
        clientHour: 12,
      },
    },
    { db: parentUidDb, createAI: ai2.createAI }
  );
  assert.equal(res2.reply, "*Flap Flap!* Nice work!");
  assert.equal(parentUidDb.getAllCalls.length, 1);
  assert.deepEqual(parentUidDb.getAllCalls[0].fieldMask, EXPECTED_MASK);

  // Stranger hero still rejected with permission-denied after projected household read
  const denyDb = createMockFirestore({
    supportGetAll: true,
    docs: {
      "households/FAM-PROJ3/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-PROJ3": { ...heavyState, heroes: [{ id: "hero_other" }] },
      "heroes/hero_stranger": { parentUid: "other_parent" },
    },
  });
  await assertHttpsError(
    handleChatWithPet(
      {
        auth: { uid: "uid_parent" },
        data: { householdCode: "FAM-PROJ3", heroId: "hero_stranger", message: "Hi!", clientHour: 12 },
      },
      { db: denyDb, createAI: createMockAI().createAI }
    ),
    "permission-denied",
    "Hero does not belong to this household."
  );
  assert.equal(denyDb.getAllCalls.length, 1);
  assert.deepEqual(denyDb.getAllCalls[0].fieldMask, EXPECTED_MASK);
});

test("Guardrail B enforces per-child minute-precision bedtimeCurfew, opt-out, wraparound, and safe fallback", async () => {
  const baseDocs = {
    "households/FAM-BED1/members/uid_parent": { uid: "uid_parent", role: "parent" },
    "households/FAM-BED1/heroes/hero_young": { id: "hero_young", name: "Leo" },
    "households/FAM-BED1/heroes/hero_older": { id: "hero_older", name: "Maya" },
    "households/FAM-BED1/heroes/hero_nocurfew": { id: "hero_nocurfew", name: "Alex" },
    "households/FAM-BED1/heroes/hero_midnight": { id: "hero_midnight", name: "Sam" },
    "households/FAM-BED1/heroes/hero_malformed": { id: "hero_malformed", name: "Pip" },
    "households/FAM-BED1/heroes/hero_legacy": { id: "hero_legacy", name: "Max" },
    "heroes/hero_young/settings/aiCompanion": { bedtimeHour: 20, bedtimeCurfew: "19:30" },
    "heroes/hero_older/settings/aiCompanion": { bedtimeHour: 20, bedtimeCurfew: "21:00" },
    "heroes/hero_nocurfew/settings/aiCompanion": { bedtimeHour: 20, bedtimeCurfew: "" },
    "heroes/hero_midnight/settings/aiCompanion": { bedtimeHour: 20, bedtimeCurfew: "00:30" },
    "heroes/hero_malformed/settings/aiCompanion": { bedtimeHour: 20, bedtimeCurfew: "not-a-time" },
    "heroes/hero_legacy/settings/aiCompanion": { bedtimeHour: 20 },
  };

  async function ask(heroId, clientHour, clientMinute) {
    const db = createMockFirestore({ docs: baseDocs });
    const ai = createMockAI("*Happy Dino Giggle!* Great job!");
    const data = { householdCode: "FAM-BED1", heroId, message: "Hi!", clientHour };
    if (clientMinute !== undefined) data.clientMinute = clientMinute;
    const res = await handleChatWithPet({ auth: { uid: "uid_parent" }, data }, { db, createAI: ai.createAI });
    return { res, aiCalls: ai.calls.length };
  }

  // Younger sibling (19:30): allowed at 19:29, blocked at 19:30, blocked at 05:59, allowed at 06:00
  const yBefore = await ask("hero_young", 19, 29);
  assert.equal(yBefore.aiCalls, 1);
  const yAt = await ask("hero_young", 19, 30);
  assert.equal(yAt.aiCalls, 0);
  assert.match(yAt.res.reply, /fast asleep/i);
  const yEarlyMorning = await ask("hero_young", 5, 59);
  assert.equal(yEarlyMorning.aiCalls, 0);
  const yWake = await ask("hero_young", 6, 0);
  assert.equal(yWake.aiCalls, 1);

  // Older sibling (21:00) can chat at 20:15 even when household bedtimeHour is 20
  const oAllowed = await ask("hero_older", 20, 15);
  assert.equal(oAllowed.aiCalls, 1);
  const oBlocked = await ask("hero_older", 21, 0);
  assert.equal(oBlocked.aiCalls, 0);
  assert.match(oBlocked.res.reply, /fast asleep/i);

  // Disabled curfew ("") is never blocked by bedtime
  const ncLate = await ask("hero_nocurfew", 22, 45);
  assert.equal(ncLate.aiCalls, 1);
  const ncEarly = await ask("hero_nocurfew", 3, 15);
  assert.equal(ncEarly.aiCalls, 1);

  // After-midnight curfew (00:30): allowed at 23:30 and 00:29, blocked at 00:30 and 05:59, allowed at 06:00
  assert.equal((await ask("hero_midnight", 23, 30)).aiCalls, 1);
  assert.equal((await ask("hero_midnight", 0, 29)).aiCalls, 1);
  assert.equal((await ask("hero_midnight", 0, 30)).aiCalls, 0);
  assert.equal((await ask("hero_midnight", 5, 59)).aiCalls, 0);
  assert.equal((await ask("hero_midnight", 6, 0)).aiCalls, 1);

  // Malformed bedtimeCurfew falls back safely to bedtimeHour (20) without throwing or bypassing
  assert.equal((await ask("hero_malformed", 19, 59)).aiCalls, 1);
  assert.equal((await ask("hero_malformed", 20, 0)).aiCalls, 0);

  // Legacy doc without bedtimeCurfew & legacy client without clientMinute still enforce bedtimeHour
  assert.equal((await ask("hero_legacy", 19, undefined)).aiCalls, 1);
  assert.equal((await ask("hero_legacy", 20, undefined)).aiCalls, 0);
});

test("on Gemma a used-up day still gets the child a kind line, and the turn is given back", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-3400/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3400/heroes/hero_ivy": { id: "hero_ivy", name: "Ivy" },
      "heroes/hero_ivy/settings/aiCompanion": { maxDailyTurns: 5 },
    },
  });
  process.env.KIDS_TEXT_AI = "gemma";
  process.env.TEXT_API_SECRET = "made-up";
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, options) => {
    asked.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response("{}", { status: 429 });
  };
  try {
    const result = await handleChatWithPet(
      { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-3400", heroId: "hero_ivy", message: "Hi", petId: "1", clientHour: 12 } },
      { db }
    );
    assert.ok(result.reply.length > 0);
    assert.equal(db.usedTurns("hero_ivy"), 0);
    assert.equal(asked.length, 1, "one try, so a used-up day is not spent on retries");
    assert.match(asked[0].url, /\/text$/);
    assert.match(asked[0].body.messages[0].content, /Rex, a friendly little dinosaur/);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.KIDS_TEXT_AI;
    delete process.env.TEXT_API_SECRET;
  }
});
