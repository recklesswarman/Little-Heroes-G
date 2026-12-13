import test from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const subagentsLib = path.resolve(__dirname, "../lib/subagents.js");
const fnRequire = createRequire(subagentsLib);

function createHarness() {
  const logEvents = { error: [], warn: [], info: [] };
  const generateContentCalls = [];
  let nextGenerateContent = async () => ({ text: "{}" });
  let firestoreState = {
    docs: new Map(),
    transactionCalls: 0,
    writes: [],
    precheckMode: "normal", // "normal" | "missing_get" | "throw_error"
    raceTimestampMs: null,
  };

  const mockLogger = {
    error: (msg, meta) => logEvents.error.push({ msg, meta }),
    warn: (msg, meta) => logEvents.warn.push({ msg, meta }),
    info: (msg, meta) => logEvents.info.push({ msg, meta }),
    debug: () => {},
  };

  class MockGoogleGenAI {
    constructor() {
      this.models = {
        generateContent: async (args) => {
          generateContentCalls.push(args);
          return nextGenerateContent(args);
        },
      };
    }
  }

  function makeSnap(docPath) {
    const data = firestoreState.docs.get(docPath);
    return {
      exists: Boolean(data),
      data: () => (data ? { ...data } : undefined),
    };
  }

  function makeDocRef(docPath) {
    const ref = {
      path: docPath,
      collection(subName) {
        return {
          doc(id = `auto_${firestoreState.writes.length + 1}`) {
            return makeDocRef(`${docPath}/${subName}/${id}`);
          },
        };
      },
    };
    if (firestoreState.precheckMode === "normal") {
      ref.get = async () => makeSnap(docPath);
    } else if (firestoreState.precheckMode === "throw_error") {
      ref.get = async () => {
        throw new Error("Transient Firestore read failure");
      };
    }
    return ref;
  }

  const mockFirestore = {
    collection(colName) {
      return {
        doc(id) {
          return makeDocRef(`${colName}/${id}`);
        },
      };
    },
    async runTransaction(fn) {
      firestoreState.transactionCalls++;
      const tx = {
        async get(ref) {
          if (firestoreState.raceTimestampMs !== null && ref.path.startsWith("heroes/")) {
            return {
              exists: true,
              data: () => ({
                lastChoreSubmissionAt: { toMillis: () => firestoreState.raceTimestampMs },
              }),
            };
          }
          return makeSnap(ref.path);
        },
        set(ref, payload, opts) {
          firestoreState.writes.push({ op: "set", path: ref.path, payload, opts });
          firestoreState.docs.set(ref.path, { ...(firestoreState.docs.get(ref.path) || {}), ...payload });
        },
        update(ref, payload) {
          firestoreState.writes.push({ op: "update", path: ref.path, payload });
          firestoreState.docs.set(ref.path, { ...(firestoreState.docs.get(ref.path) || {}), ...payload });
        },
      };
      return fn(tx);
    },
  };

  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "firebase-functions/logger") return mockLogger;
    if (request === "@google/genai") {
      return {
        GoogleGenAI: MockGoogleGenAI,
        Type: {
          OBJECT: "OBJECT",
          BOOLEAN: "BOOLEAN",
          STRING: "STRING",
          INTEGER: "INTEGER",
          ARRAY: "ARRAY",
        },
      };
    }
    if (request === "firebase-admin/app") {
      return { getApps: () => [{}], initializeApp: () => ({}) };
    }
    if (request === "firebase-admin/firestore") {
      return {
        FieldValue: {
          serverTimestamp: () => ({ toMillis: () => Date.now() }),
          increment: (n) => ({ __increment: n }),
        },
        getFirestore: () => mockFirestore,
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let subagentsMod;
  try {
    delete fnRequire.cache[fnRequire.resolve(subagentsLib)];
    subagentsMod = fnRequire(subagentsLib);
  } finally {
    Module._load = origLoad;
  }

  return {
    subagentsMod,
    logEvents,
    generateContentCalls,
    setNextGenerateContent(fn) {
      nextGenerateContent = fn;
    },
    reset() {
      logEvents.error.length = 0;
      logEvents.warn.length = 0;
      logEvents.info.length = 0;
      generateContentCalls.length = 0;
      firestoreState = {
        docs: new Map(),
        transactionCalls: 0,
        writes: [],
        precheckMode: "normal",
        raceTimestampMs: null,
      };
    },
    getFirestoreState() {
      return firestoreState;
    },
  };
}

const harness = createHarness();
const { subagentsMod } = harness;

function safeVerifiedPayload(overrides = {}) {
  return {
    text: JSON.stringify({
      isSafe: true,
      feedback: "Wholesome and safe!",
      verified: true,
      confidenceScore: 95,
      reasoning: "All toys are neatly put away.",
      xpEarned: 35,
      coinsEarned: 18,
      petReaction: "*ROAR!* Awesome cleanup!",
      parentRecommendation: "Approve",
      ...overrides,
    }),
  };
}

test("executes exactly one Gemini call with one inlineData photo attachment and updates Firestore", async () => {
  harness.reset();
  harness.setNextGenerateContent(async () => safeVerifiedPayload());

  const res = await subagentsMod.verifyChoreSubmission.run({
    data: {
      heroId: "hero_leo",
      taskId: "clean_toys",
      taskTitle: "Clean Toys",
      evidenceText: "Put all blocks in the bin!",
      evidenceImageBase64: "data:image/jpeg;base64,QUJDREVGRw==",
      petId: "rex",
    },
  });

  assert.equal(harness.generateContentCalls.length, 1, "must consolidate 3 sequential calls into 1 Gemini call");
  const callArgs = harness.generateContentCalls[0];
  assert.equal(callArgs.model, "gemini-3.8-flash");
  const inlineParts = callArgs.contents.filter((part) => Boolean(part.inlineData));
  assert.equal(inlineParts.length, 1, "must attach photo inlineData only once");
  assert.equal(inlineParts[0].inlineData.data, "QUJDREVGRw==");

  assert.equal(res.verified, true);
  assert.equal(res.approved, true);
  assert.equal(res.confidenceScore, 95);
  assert.equal(res.xpEarned, 35);
  assert.equal(res.coinsEarned, 18);
  assert.equal(res.badgeEarned, "Hero Star");
  assert.equal(res.feedbackForKid, "*ROAR!* Awesome cleanup!");
  assert.equal(res.petReaction, "*ROAR!* Awesome cleanup!");
  assert.equal(res.parentRecommendation, "Approve");
  assert.equal(res.reasoning, "All toys are neatly put away.");

  const state = harness.getFirestoreState();
  assert.equal(state.transactionCalls, 1);
  assert.equal(state.writes.length, 2, "must write hero doc and questHistory entry");
});

test("rejects cooldown-throttled hero before calling Gemini (zero Gemini calls)", async () => {
  harness.reset();
  harness.getFirestoreState().docs.set("heroes/hero_leo", {
    lastChoreSubmissionAt: { toMillis: () => Date.now() - 10_000 },
  });
  harness.setNextGenerateContent(async () => safeVerifiedPayload());

  await assert.rejects(
    () =>
      subagentsMod.verifyChoreSubmission.run({
        data: {
          heroId: "hero_leo",
          taskTitle: "Brush Teeth",
          evidenceText: "Done!",
        },
      }),
    (err) => {
      assert.equal(err?.code, "resource-exhausted");
      return true;
    }
  );

  assert.equal(harness.generateContentCalls.length, 0, "must not call Gemini when hero is within cooldown");
  assert.equal(harness.getFirestoreState().transactionCalls, 0);
});

test("keeps transactional cooldown re-check to block concurrent submission races", async () => {
  harness.reset();
  // Pre-check sees no doc, but concurrent request writes before transaction executes.
  harness.getFirestoreState().raceTimestampMs = Date.now() - 5_000;
  harness.setNextGenerateContent(async () => safeVerifiedPayload());

  await assert.rejects(
    () =>
      subagentsMod.verifyChoreSubmission.run({
        data: {
          heroId: "hero_race",
          taskTitle: "Make Bed",
          evidenceText: "Done!",
        },
      }),
    (err) => {
      assert.equal(err?.code, "resource-exhausted");
      return true;
    }
  );

  assert.equal(harness.generateContentCalls.length, 1);
  assert.equal(harness.getFirestoreState().transactionCalls, 1);
  assert.equal(harness.getFirestoreState().writes.length, 0);
});

test("falls through to transactional check when pre-call Firestore read fails or doc().get() is absent", async () => {
  for (const mode of ["missing_get", "throw_error"]) {
    harness.reset();
    harness.getFirestoreState().precheckMode = mode;
    harness.setNextGenerateContent(async () => safeVerifiedPayload());

    const res = await subagentsMod.verifyChoreSubmission.run({
      data: {
        heroId: "hero_fallback",
        taskTitle: "Water Plants",
        evidenceText: "Watered them!",
      },
    });

    assert.equal(res.verified, true);
    assert.equal(harness.generateContentCalls.length, 1);
    assert.equal(harness.getFirestoreState().transactionCalls, 1);
    assert.ok(
      harness.logEvents.warn.some((w) =>
        w.meta?.event === "chore_submission_cooldown_precheck_skipped" ||
        w.meta?.event === "chore_submission_cooldown_precheck_failed"
      ),
      `expected structured warning for precheckMode=${mode}`
    );
  }
});

test("fails closed with zero rewards, no Firestore writes, and safety_moderation_fallback telemetry on errors or non-true isSafe", async () => {
  const cases = [
    {
      name: "API error",
      responder: async () => {
        throw new Error("Gemini 503 unavailable");
      },
      expectedLogBucket: "error",
      expectedReason: "api_error",
    },
    {
      name: "JSON parse error",
      responder: async () => ({ text: "{broken json" }),
      expectedLogBucket: "error",
      expectedReason: "parse_error",
    },
    {
      name: "empty response",
      responder: async () => ({ text: "" }),
      expectedLogBucket: "error",
      expectedReason: "empty_response",
    },
    {
      name: "explicit isSafe=false",
      responder: async () =>
        safeVerifiedPayload({ isSafe: false, feedback: "Unsafe activity detected" }),
      expectedLogBucket: "warn",
      expectedReason: "unsafe_content",
    },
    {
      name: "non-boolean isSafe string",
      responder: async () =>
        safeVerifiedPayload({ isSafe: "true" }),
      expectedLogBucket: "error",
      expectedReason: "invalid_safety_flag",
    },
    {
      name: "missing isSafe property",
      responder: async () => {
        const payload = JSON.parse(safeVerifiedPayload().text);
        delete payload.isSafe;
        return { text: JSON.stringify(payload) };
      },
      expectedLogBucket: "error",
      expectedReason: "invalid_safety_flag",
    },
  ];

  for (const tc of cases) {
    harness.reset();
    harness.setNextGenerateContent(tc.responder);

    const res = await subagentsMod.verifyChoreSubmission.run({
      data: {
        heroId: "hero_safe",
        taskTitle: "Tidy Desk",
        evidenceText: "SECRET_CHILD_NOTE_XYZ",
        evidenceImageBase64: "data:image/jpeg;base64,SECRET_PHOTO_BYTES_XYZ",
      },
    });

    assert.equal(harness.generateContentCalls.length, 1, `${tc.name}: expected 1 Gemini call`);
    assert.equal(res.verified, false, `${tc.name}: verified must be false`);
    assert.equal(res.approved, false, `${tc.name}: approved must be false`);
    assert.equal(res.xpEarned, 0, `${tc.name}: xpEarned must be 0`);
    assert.equal(res.coinsEarned, 0, `${tc.name}: coinsEarned must be 0`);
    assert.equal(harness.getFirestoreState().transactionCalls, 0, `${tc.name}: must skip Firestore writes`);

    const bucket = harness.logEvents[tc.expectedLogBucket];
    const match = bucket.find(
      (entry) =>
        entry.meta?.event === "safety_moderation_fallback" &&
        entry.meta?.reason === tc.expectedReason
    );
    assert.ok(match, `${tc.name}: expected safety_moderation_fallback log with reason=${tc.expectedReason}`);
    assert.ok(!JSON.stringify(match).includes("SECRET_CHILD_NOTE_XYZ"), `${tc.name}: must not log child notes`);
    assert.ok(!JSON.stringify(match).includes("SECRET_PHOTO_BYTES_XYZ"), `${tc.name}: must not log photo bytes`);
  }
});

test("applies deterministic unverified rewards when isSafe is true and verified is false", async () => {
  harness.reset();
  harness.setNextGenerateContent(async () =>
    safeVerifiedPayload({
      isSafe: true,
      verified: false,
      confidenceScore: 55,
      reasoning: "Photo was a bit blurry, let's check with a grown-up!",
      xpEarned: 45,
      coinsEarned: 20,
      parentRecommendation: "Approve",
    })
  );

  const res = await subagentsMod.verifyChoreSubmission.run({
    data: {
      heroId: "hero_unverified",
      taskTitle: "Put Away Shoes",
      evidenceText: "I tried!",
    },
  });

  assert.equal(res.verified, false);
  assert.equal(res.approved, false);
  assert.equal(res.xpEarned, 5);
  assert.equal(res.coinsEarned, 2);
  assert.equal(res.parentRecommendation, "Needs Review");
  assert.equal(res.petReaction, "*Warm hug!* Nice try, Little Hero! Let's do it together!");
  assert.equal(res.feedbackForKid, "*Warm hug!* Nice try, Little Hero! Let's do it together!");
  assert.equal(res.badgeEarned, undefined);
});

test("preserves legacy input/output contract fields and subagent exports", async () => {
  harness.reset();
  harness.setNextGenerateContent(async () => safeVerifiedPayload());

  const res = await subagentsMod.verifyChoreSubmission.run({
    data: {
      heroName: "Little Hero",
      questId: "legacy_q1",
      questTitle: "Brush the dragon teeth",
      childNotes: "All shiny now",
      photoBase64: "data:image/jpeg;base64,TEVHQUNZ",
    },
  });

  assert.equal(harness.generateContentCalls.length, 1);
  const serializedContents = JSON.stringify(harness.generateContentCalls[0].contents);
  assert.ok(serializedContents.includes("Brush the dragon teeth"));
  assert.ok(serializedContents.includes("All shiny now"));
  assert.ok(serializedContents.includes("TEVHQUNZ"));
  assert.equal(res.approved, res.verified);
  assert.equal(res.petReaction, res.feedbackForKid);
  assert.equal(typeof res.reasoning, "string");
  assert.equal(harness.getFirestoreState().transactionCalls, 0, "Little Hero default skips Firestore writes");

  assert.equal(typeof subagentsMod.moderateSubmission, "function");
  assert.equal(typeof subagentsMod.evaluateHabitProof, "function");
  assert.equal(typeof subagentsMod.calculateRewardsAndProgression, "function");
});
