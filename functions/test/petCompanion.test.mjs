import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Timestamp } = require("firebase-admin/firestore");
const { handleChatWithPet } = require("../lib/petCompanion.js");

function toMillis(val) {
  if (val && typeof val.toMillis === "function") return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

/**
 * Lightweight in-memory Firestore double that tracks round-trip waves
 * (concurrent microtask batches), query filters, .count() aggregations,
 * and WriteBatch commits.
 */
function createMockFirestore({
  docs = {},
  chatHistory = {},
  failPaths = new Set(),
  failCount = false,
  failHistory = false,
  failBatch = false,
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
  let addCalls = 0;
  let countCalls = 0;
  let fullWhereGetCalls = 0;
  let batchCommits = 0;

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

  return {
    collection: (name) => collectionRef(name),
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
    historyStore,
  };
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

test("happy path with subcollection hero runs in 3 parallel Firestore waves using count() and single WriteBatch", async () => {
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
  assert.equal(res.petName, "Rex the Dino");
  assert.deepEqual(res.safetyEvents, []);
  assert.equal(ai.calls.length, 1);

  assert.equal(db.waves.length, 3, `expected 3 Firestore round-trip waves, got ${db.waves.length}`);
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
    ["count", "history"]
  );
  assert.equal(db.waves[2].length, 1);
  assert.equal(db.waves[2][0].op, "batchCommit");
  assert.equal(db.waves[2][0].count, 2);

  assert.equal(db.countCalls, 1);
  assert.equal(db.fullWhereGetCalls, 0, "must not download daily chatHistory docs with where().get()");
  assert.equal(db.addCalls, 0, "must not use sequential chatColl.add()");
  assert.equal(db.batchCommits, 1);
});

test("fallback hero ownership fetches household doc and legacy hero doc in parallel (4 waves total)", async () => {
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
  assert.equal(db.waves.length, 4, `expected 4 Firestore waves on fallback ownership, got ${db.waves.length}`);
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
  assert.equal(db.countCalls, 0);
  assert.equal(db.batchCommits, 0);
});

test("enforces daily turn cap via server-side count() filtering role == user and createdAt >= startOfDay", async () => {
  const now = Date.now();
  const yesterday = now - 36 * 60 * 60 * 1000;
  const db = createMockFirestore({
    docs: {
      "households/FAM-3000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-3000/heroes/hero_sam": { id: "hero_sam", name: "Sam" },
      "heroes/hero_sam/settings/aiCompanion": { maxDailyTurns: 2 },
    },
    chatHistory: {
      "heroes/hero_sam/chatHistory": [
        { role: "user", text: "old turn", createdAt: Timestamp.fromMillis(yesterday) },
        { role: "user", text: "turn 1", createdAt: Timestamp.fromMillis(now - 2000) },
        { role: "model", text: "reply 1", createdAt: Timestamp.fromMillis(now - 1999) },
        { role: "user", text: "turn 2", createdAt: Timestamp.fromMillis(now - 1000) },
        { role: "model", text: "reply 2", createdAt: Timestamp.fromMillis(now - 999) },
      ],
    },
  });
  const ai = createMockAI();

  const res = await handleChatWithPet(
    {
      auth: { uid: "uid_parent" },
      data: { householdCode: "FAM-3000", heroId: "hero_sam", message: "One more!", clientHour: 12 },
    },
    { db, createAI: ai.createAI }
  );

  assert.match(res.reply, /rest our screens now/i);
  assert.equal(ai.calls.length, 0, "capped request must not call Gemini");
  assert.equal(db.countCalls, 1);
  assert.equal(db.fullWhereGetCalls, 0);
  assert.equal(db.batchCommits, 0);

  const countOp = db.ops.find((e) => e.op === "count");
  assert.ok(countOp);
  assert.equal(countOp.filters.length, 2);
  assert.deepEqual(countOp.filters[0], { field: "role", operator: "==", value: "user" });
  assert.equal(countOp.filters[1].field, "createdAt");
  assert.equal(countOp.filters[1].operator, ">=");
});

test("skips count() query when maxDailyTurns >= 999", async () => {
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
  assert.equal(db.countCalls, 0, "must skip count() when maxDailyTurns >= 999");
  assert.equal(db.fullWhereGetCalls, 0);
  assert.equal(db.batchCommits, 1);
});

test("skips settings, count(), history, and batch writes when heroId is Little Hero", async () => {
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
  assert.equal(db.countCalls, 0);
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
  assert.equal(dbA.countCalls, 0);
  assert.equal(dbA.ops.some((e) => e.op === "history"), false);

  // Guardrail B: bedtime
  const dbB = createMockFirestore({ docs: baseDocs });
  const aiB = createMockAI();
  const resB = await handleChatWithPet(
    { auth: { uid: "uid_parent" }, data: { householdCode: "FAM-6000", heroId: "hero_zoe", message: "Hi!", clientHour: 21 } },
    { db: dbB, createAI: aiB.createAI }
  );
  assert.match(resB.reply, /fast asleep/i);
  assert.equal(dbB.countCalls, 0);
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
  assert.equal(dbC.countCalls, 0);
  assert.equal(dbC.ops.some((e) => e.op === "history"), false);
});

test("fails open when settings, count(), or history queries throw errors", async () => {
  const db = createMockFirestore({
    docs: {
      "households/FAM-7000/members/uid_parent": { uid: "uid_parent", role: "parent" },
      "households/FAM-7000/heroes/hero_kai": { id: "hero_kai", name: "Kai" },
    },
    failPaths: new Set(["heroes/hero_kai/settings/aiCompanion"]),
    failCount: true,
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
