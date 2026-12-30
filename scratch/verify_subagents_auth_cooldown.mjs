// Verification suite for functions/src/subagents.ts:
//   - Firebase Auth enforcement (unauthenticated rejection, 0 Gemini calls)
//   - Strict heroId validation (invalid-argument rejection, 0 Gemini calls)
//   - Hero ownership & household membership authorization (cross-hero & legacy hijacking prevention)
//   - Pre-AI cooldown & daily quota enforcement (resource-exhausted, 0 Gemini calls)
//   - Cooldown reservation release when downstream Gemini calls fail
//   - Input length bounds and authorized end-to-end flows
//   - Client caller ensureAuthReady() checks
//
// Runs against the real Firestore Emulator when FIRESTORE_EMULATOR_HOST is set,
// or against a faithful in-memory Firestore mock when run standalone.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const functionsPkgUrl = new URL('../functions/package.json', import.meta.url);
const subagentsLibPath = path.join(ROOT, 'functions', 'lib', 'subagents.js');

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err?.stack || err}`);
  }
};

async function expectHttpsError(promise, expectedCode, label) {
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected HttpsError(${expectedCode}) for: ${label}`);
  assert.equal(
    caught.code,
    expectedCode,
    `Expected error code "${expectedCode}" for "${label}", got "${caught.code}" (${caught.message})`
  );
  return caught;
}

// ---------------------------------------------------------------------------
// Minimal in-memory Firestore mock (used when FIRESTORE_EMULATOR_HOST is unset)
// ---------------------------------------------------------------------------
function createInMemoryFirestore(FieldValue, { includeGetAll = true } = {}) {
  const store = new Map();
  let autoId = 0;
  const getCalls = [];
  const getAllCalls = [];
  const txGetCalls = [];
  const txGetAllCalls = [];
  let txCommits = 0;
  let batchCalls = 0;
  let batchCommits = 0;
  let projectedPayloadBytes = 0;
  let roundTrips = 0;
  let roundTripScheduled = false;

  function recordRoundTrip() {
    if (!roundTripScheduled) {
      roundTripScheduled = true;
      roundTrips += 1;
      queueMicrotask(() => {
        roundTripScheduled = false;
      });
    }
  }

  function projectData(raw, fieldMask) {
    if (!Array.isArray(fieldMask)) {
      return { ...raw };
    }
    const out = {};
    for (const field of fieldMask) {
      if (Object.prototype.hasOwnProperty.call(raw, field)) {
        out[field] = raw[field];
      }
    }
    return out;
  }

  function makeSnap(docPath, fieldMask) {
    const has = store.has(docPath);
    const val = has ? projectData(store.get(docPath), fieldMask) : undefined;
    if (has) {
      projectedPayloadBytes += JSON.stringify(val).length;
    }
    return {
      exists: has,
      id: docPath.split('/').pop(),
      data: () => (has ? { ...val } : undefined)
    };
  }

  const isDeleteSentinel = (v) =>
    v && typeof v === 'object' && v.constructor?.name === 'DeleteTransform';
  const isIncrementSentinel = (v) =>
    v && typeof v === 'object' && v.constructor?.name === 'NumericIncrementTransform';

  function applyPatch(base, patch) {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) {
      if (isDeleteSentinel(v) || (v && typeof v === 'object' && v._methodName === 'FieldValue.delete')) {
        delete out[k];
      } else if (isIncrementSentinel(v) || (v && typeof v === 'object' && typeof v.operand === 'number')) {
        out[k] = (typeof out[k] === 'number' ? out[k] : 0) + v.operand;
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function makeDocRef(docPath) {
    return {
      path: docPath,
      id: docPath.split('/').pop(),
      collection(subName) {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
      async get() {
        recordRoundTrip();
        getCalls.push(docPath);
        return makeSnap(docPath);
      },
      async set(data, opts = {}) {
        const prev = opts.merge && store.has(docPath) ? store.get(docPath) : {};
        store.set(docPath, applyPatch(prev, data));
      },
      async update(data) {
        if (!store.has(docPath)) {
          throw new Error(`NOT_FOUND: ${docPath}`);
        }
        store.set(docPath, applyPatch(store.get(docPath), data));
      },
      async delete() {
        store.delete(docPath);
      }
    };
  }

  function makeCollectionRef(collPath) {
    return {
      path: collPath,
      doc(id) {
        const docId = id || `auto_${++autoId}`;
        return makeDocRef(`${collPath}/${docId}`);
      },
      async get() {
        recordRoundTrip();
        const prefix = `${collPath}/`;
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            docs.push({ id: k.slice(prefix.length), exists: true, data: () => ({ ...v }) });
          }
        }
        return { docs, size: docs.length, empty: docs.length === 0 };
      }
    };
  }

  const dbObj = {
    _store: store,
    _metrics: {
      getCalls,
      getAllCalls,
      txGetCalls,
      txGetAllCalls,
      getTxCommits: () => txCommits,
      getBatchCalls: () => batchCalls,
      getBatchCommits: () => batchCommits,
      getRoundTrips: () => roundTrips,
      getTotalDataRpcs: () => roundTrips + txCommits + batchCommits,
      getProjectedPayloadBytes: () => projectedPayloadBytes,
      reset() {
        getCalls.length = 0;
        getAllCalls.length = 0;
        txGetCalls.length = 0;
        txGetAllCalls.length = 0;
        txCommits = 0;
        batchCalls = 0;
        batchCommits = 0;
        projectedPayloadBytes = 0;
        roundTrips = 0;
        roundTripScheduled = false;
      }
    },
    collection(name) {
      return makeCollectionRef(name);
    },
    batch() {
      batchCalls += 1;
      const staged = [];
      return {
        set(ref, data, opts = {}) {
          staged.push({ op: 'set', ref, data, opts });
          return this;
        },
        update(ref, data) {
          staged.push({ op: 'update', ref, data });
          return this;
        },
        delete(ref) {
          staged.push({ op: 'delete', ref });
          return this;
        },
        async commit() {
          batchCommits += 1;
          for (const s of staged) {
            if (s.op === 'update' && !store.has(s.ref.path)) {
              throw new Error(`NOT_FOUND: ${s.ref.path}`);
            }
          }
          for (const s of staged) {
            if (s.op === 'set') await s.ref.set(s.data, s.opts);
            else if (s.op === 'update') await s.ref.update(s.data);
            else if (s.op === 'delete') await s.ref.delete();
          }
        }
      };
    },
    async runTransaction(fn) {
      const staged = [];
      const tx = {
        async get(ref) {
          txGetCalls.push(ref.path);
          return ref.get();
        },
        async getAll(...refs) {
          recordRoundTrip();
          txGetAllCalls.push(refs.map((ref) => ref.path));
          return refs.map((ref) => makeSnap(ref.path));
        },
        set(ref, data, opts = {}) {
          staged.push({ op: 'set', ref, data, opts });
        },
        update(ref, data) {
          staged.push({ op: 'update', ref, data });
        },
        delete(ref) {
          staged.push({ op: 'delete', ref });
        }
      };
      const result = await fn(tx);
      if (staged.length > 0) {
        txCommits += 1;
      }
      for (const s of staged) {
        if (s.op === 'set') await s.ref.set(s.data, s.opts);
        else if (s.op === 'update') await s.ref.update(s.data);
        else if (s.op === 'delete') await s.ref.delete();
      }
      return result;
    },
    async clear() {
      store.clear();
    }
  };

  if (includeGetAll) {
    dbObj.getAll = async (...args) => {
      recordRoundTrip();
      let fieldMask;
      let refs = args;
      const last = args[args.length - 1];
      if (last && typeof last === 'object' && !('path' in last)) {
        fieldMask = last.fieldMask;
        refs = args.slice(0, -1);
      }
      getAllCalls.push({
        paths: refs.map((ref) => ref.path),
        fieldMask: Array.isArray(fieldMask) ? [...fieldMask] : undefined
      });
      return refs.map((ref) => makeSnap(ref.path, fieldMask));
    };
  }

  return dbObj;
}

// ---------------------------------------------------------------------------
// Spy Gemini client factory
// ---------------------------------------------------------------------------
function createSpyAi({ failOnCall = null, unsafe = false } = {}) {
  const calls = [];
  let count = 0;
  return {
    calls,
    models: {
      async generateContent(req) {
        count += 1;
        calls.push(req);
        if (failOnCall !== null && count === failOnCall) {
          throw new Error('Simulated Gemini upstream outage');
        }
        const sys = String(req?.config?.systemInstruction || '');
        if (
          sys.includes('Safety Guardian') &&
          sys.includes('Habit Verification') &&
          sys.includes('Progression & Reward')
        ) {
          return {
            text: JSON.stringify({
              isSafe: !unsafe,
              feedback: unsafe ? 'Unsafe content detected' : 'All safe!',
              verified: true,
              confidenceScore: 95,
              reasoning: 'Great effort!',
              xpEarned: 30,
              coinsEarned: 15,
              petReaction: '*ROAR!* Great job!',
              parentRecommendation: 'Approve'
            })
          };
        }
        if (sys.includes('Safety Guardian')) {
          return {
            text: JSON.stringify({
              isSafe: !unsafe,
              feedback: unsafe ? 'Unsafe content detected' : 'All safe!'
            })
          };
        }
        if (sys.includes('Habit Verification')) {
          return {
            text: JSON.stringify({
              verified: true,
              confidenceScore: 95,
              reasoning: 'Great effort!'
            })
          };
        }
        if (sys.includes('Progression & Reward')) {
          return {
            text: JSON.stringify({
              xpEarned: 30,
              coinsEarned: 15,
              petReaction: '*ROAR!* Great job!',
              parentRecommendation: 'Approve'
            })
          };
        }
        // Autonomous Quest Architect
        return {
          text: JSON.stringify([
            {
              id: 'ai_q_1',
              title: 'Spark Quest 1',
              description: 'Tidy 3 books',
              category: 'learning',
              timeWindow: 'Afternoon',
              targetAction: 'Tidy books',
              coinReward: 20,
              pointReward: 10,
              xpReward: 25,
              petCheer: 'Awesome!',
              icon: 'menu_book'
            }
          ])
        };
      }
    }
  };
}

// ---------------------------------------------------------------------------
// 1. Client caller static checks (always run)
// ---------------------------------------------------------------------------
console.log('🧪 Verifying client callers await ensureAuthReady()...');

await check('cloudFunctionsService.js awaits ensureAuthReady before subagent calls', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/services/cloudFunctionsService.js'), 'utf8');
  assert.match(src, /import\s*\{[^}]*ensureAuthReady[^}]*\}\s*from\s*["']\.\.\/config\/firebase\.js["']/);
  const verifyStart = src.indexOf('async verifyChoreSubmission(');
  const verifyEnd = src.indexOf('async getParentInsights(');
  const verifyBlock = src.slice(verifyStart, verifyEnd);
  const findCallableInvoke = (block) => {
    const idx = block.indexOf('httpsCallable');
    return idx !== -1 ? idx : block.indexOf('await callable(');
  };
  assert.ok(verifyBlock.indexOf('await ensureAuthReady()') !== -1, 'verifyChoreSubmission must await ensureAuthReady()');
  assert.ok(
    findCallableInvoke(verifyBlock) !== -1 && verifyBlock.indexOf('await ensureAuthReady()') < findCallableInvoke(verifyBlock),
    'verifyChoreSubmission must await ensureAuthReady() before invoking callable'
  );
  const microBlock = src.slice(src.indexOf('async generateDailyMicroQuests('));
  assert.ok(microBlock.indexOf('await ensureAuthReady()') !== -1, 'generateDailyMicroQuests must await ensureAuthReady()');
  assert.ok(
    findCallableInvoke(microBlock) !== -1 && microBlock.indexOf('await ensureAuthReady()') < findCallableInvoke(microBlock),
    'generateDailyMicroQuests must await ensureAuthReady() before invoking callable'
  );
});

// ---------------------------------------------------------------------------
// 2. Backend subagent tests (in-memory or real Firestore emulator)
// ---------------------------------------------------------------------------
if (!fs.existsSync(subagentsLibPath)) {
  console.log('ℹ️  functions/lib/subagents.js not built yet; skipping compiled function tests (run `cd functions && npm run build` first).');
  if (failed) process.exit(1);
  process.exit(0);
}

const fnRequire = createRequire(functionsPkgUrl);
const { initializeApp, deleteApp } = fnRequire('firebase-admin/app');
const { getFirestore, FieldValue } = fnRequire('firebase-admin/firestore');
const {
  handleVerifyChoreSubmission,
  handleGenerateDailyMicroQuests,
  CHORE_SUBMISSION_COOLDOWN_MS,
  MICRO_QUEST_COOLDOWN_MS,
  MICRO_QUEST_DAILY_LIMIT
} = fnRequire('./lib/subagents.js');

const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let adminApp = null;
let db = null;

if (usingEmulator) {
  console.log(`🧪 Running subagents backend suite against Firestore Emulator (${process.env.FIRESTORE_EMULATOR_HOST})...`);
  adminApp = initializeApp({ projectId: 'little-heroes-quest-8842' }, `subagents-test-${Date.now()}`);
  db = getFirestore(adminApp);
} else {
  console.log('🧪 Running subagents backend suite against in-memory Firestore...');
  db = createInMemoryFirestore(FieldValue);
}

async function seedHousehold(code, { parentUid, memberUids = [], heroIds = [], legacyHeroInArray = [] }) {
  await db.collection('households').doc(code).set({
    syncCode: code,
    parentUids: parentUid ? [parentUid] : [],
    heroes: legacyHeroInArray.map((id) => ({ id, name: `Hero ${id}` }))
  });
  for (const uid of memberUids) {
    await db.collection('households').doc(code).collection('members').doc(uid).set({
      uid,
      role: uid === parentUid ? 'parent' : 'device'
    });
  }
  for (const heroId of heroIds) {
    await db.collection('households').doc(code).collection('heroes').doc(heroId).set({
      id: heroId,
      name: `Hero ${heroId}`
    });
  }
}

const runId = usingEmulator ? `${Date.now().toString(36)}` : 'u1';
const FAM_A = `FAMA_${runId}`.slice(0, 20).toUpperCase();
const FAM_B = `FAMB_${runId}`.slice(0, 20).toUpperCase();
const HERO_MILO = `hero_milo_${runId}`;
const HERO_NOVA = `hero_nova_${runId}`;
const HERO_OWNED = `hero_owned_${runId}`;
const HERO_LEGACY = `hero_legacy_${runId}`;
const HERO_OTHER_FAM = `hero_other_${runId}`;

const UID_PARENT = `uid_parent_${runId}`;
const UID_KID = `uid_kid_${runId}`;
const UID_KID_2 = `uid_kid2_${runId}`;
const UID_ATTACKER = `uid_attacker_${runId}`;

try {
  await seedHousehold(FAM_A, {
    parentUid: UID_PARENT,
    memberUids: [UID_PARENT, UID_KID, UID_KID_2],
    heroIds: [HERO_MILO, HERO_NOVA],
    legacyHeroInArray: [HERO_LEGACY]
  });
  await seedHousehold(FAM_B, {
    parentUid: UID_ATTACKER,
    memberUids: [UID_ATTACKER],
    heroIds: [HERO_OTHER_FAM]
  });

  // Seed a hero owned by parentUid
  await db.collection('heroes').doc(HERO_OWNED).set({
    parentUid: UID_PARENT,
    xp: 100,
    coins: 50,
    streak: 3
  });

  // Seed a legacy hero doc with NO owner or household fields
  await db.collection('heroes').doc(HERO_LEGACY).set({
    xp: 40,
    coins: 20,
    streak: 2
  });

  // Attacker writes a self-asserted user_households link pointing to FAM_A
  await db.collection('user_households').doc(UID_ATTACKER).set({
    userId: UID_ATTACKER,
    householdCode: FAM_A
  });

  // --- Auth guards ---
  await check('verifyChoreSubmission rejects unauthenticated callers with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleVerifyChoreSubmission(db, null, { heroId: HERO_MILO, questTitle: 'Brush teeth' }, { ai }),
      'unauthenticated',
      'verifyChoreSubmission unauthenticated'
    );
    assert.equal(ai.calls.length, 0);
  });

  await check('generateDailyMicroQuests rejects unauthenticated callers with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleGenerateDailyMicroQuests(db, undefined, { heroId: HERO_MILO }, { ai }),
      'unauthenticated',
      'generateDailyMicroQuests unauthenticated'
    );
    assert.equal(ai.calls.length, 0);
  });

  // --- Strict heroId validation ---
  await check('both functions reject invalid heroId (path traversal / slash / whitespace) with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    for (const badId of ['../households/FAM', 'a/b', 'hero 1', 'x'.repeat(65)]) {
      await expectHttpsError(
        handleVerifyChoreSubmission(db, { uid: UID_KID }, { heroId: badId, householdCode: FAM_A }, { ai }),
        'invalid-argument',
        `verify bad heroId=${badId}`
      );
      await expectHttpsError(
        handleGenerateDailyMicroQuests(db, { uid: UID_KID }, { heroId: badId, householdCode: FAM_A }, { ai }),
        'invalid-argument',
        `microQuests bad heroId=${badId}`
      );
    }
    assert.equal(ai.calls.length, 0);
  });

  // --- Cross-hero tampering & legacy hijacking prevention ---
  await check('verifyChoreSubmission rejects cross-hero tampering on parent-owned hero with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleVerifyChoreSubmission(
        db,
        { uid: UID_ATTACKER },
        { heroId: HERO_OWNED, householdCode: FAM_B, questTitle: 'Fake chore' },
        { ai }
      ),
      'permission-denied',
      'cross-hero owned'
    );
    assert.equal(ai.calls.length, 0);
    const snap = await db.collection('heroes').doc(HERO_OWNED).get();
    assert.equal(snap.data().xp, 100, 'target hero XP must remain untouched');
  });

  await check('verifyChoreSubmission rejects attacker hijacking legacy hero even with self-asserted user_households', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleVerifyChoreSubmission(
        db,
        { uid: UID_ATTACKER },
        { heroId: HERO_LEGACY, questTitle: 'Hijack attempt' },
        { ai }
      ),
      'permission-denied',
      'legacy hero hijack via user_households'
    );
    assert.equal(ai.calls.length, 0);
    const snap = await db.collection('heroes').doc(HERO_LEGACY).get();
    assert.equal(snap.data().xp, 40, 'legacy hero XP must remain untouched');
    assert.equal(snap.data().householdCode, undefined, 'legacy hero must not be claimed by attacker');
  });

  await check('verifyChoreSubmission rejects caller accessing hero outside their household', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleVerifyChoreSubmission(
        db,
        { uid: UID_KID },
        { heroId: HERO_OTHER_FAM, householdCode: FAM_A, questTitle: 'Wrong family' },
        { ai }
      ),
      'permission-denied',
      'hero not in caller household'
    );
    assert.equal(ai.calls.length, 0);
  });

  await check('generateDailyMicroQuests rejects unauthorized heroId with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleGenerateDailyMicroQuests(
        db,
        { uid: UID_ATTACKER },
        { heroId: HERO_OWNED, householdCode: FAM_B },
        { ai }
      ),
      'permission-denied',
      'generateDailyMicroQuests cross-hero'
    );
    assert.equal(ai.calls.length, 0);
  });

  // --- Authorized end-to-end & pre-AI cooldown ---
  const T0 = 1_770_000_000_000;

  await check('authorized anonymous household member can verify chore end-to-end', async () => {
    const ai = createSpyAi();
    const res = await handleVerifyChoreSubmission(
      db,
      { uid: UID_KID },
      {
        heroId: HERO_MILO,
        householdCode: FAM_A,
        questTitle: 'Brush teeth',
        childNotes: 'All sparkly clean!'
      },
      { ai, nowMs: () => T0 }
    );
    assert.equal(res.approved, true);
    assert.equal(res.verified, true);
    assert.equal(res.xpEarned, 30);
    assert.equal(res.coinsEarned, 15);
    assert.equal(ai.calls.length, 1);

    const heroSnap = await db.collection('heroes').doc(HERO_MILO).get();
    assert.equal(heroSnap.exists, true);
    assert.equal(heroSnap.data().xp, 30);
    assert.equal(heroSnap.data().coins, 15);
    assert.equal(heroSnap.data().streak, 1);
    assert.equal(heroSnap.data().householdCode, FAM_A);
    assert.equal(heroSnap.data().pendingReservationToken, undefined);
  });

  await check('pre-AI cooldown blocks repeat submission for same hero with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleVerifyChoreSubmission(
        db,
        { uid: UID_KID_2 }, // Different device in same household hitting same hero
        { heroId: HERO_MILO, householdCode: FAM_A, questTitle: 'Brush teeth again' },
        { ai, nowMs: () => T0 + 10_000 }
      ),
      'resource-exhausted',
      'per-hero cooldown'
    );
    assert.equal(ai.calls.length, 0, 'must not call Gemini during hero cooldown');
  });

  await check('one shared tablet can check a second child\'s chore right away (the cooldown is per hero), and an empty taskTitle falls back to questTitle', async () => {
    const ai = createSpyAi();
    const res = await handleVerifyChoreSubmission(
      db,
      { uid: UID_KID },
      { heroId: HERO_NOVA, householdCode: FAM_A, taskTitle: '', questTitle: 'Tidy toys' },
      { ai, nowMs: () => T0 + 15_000 }
    );
    assert.equal(res.verified, true, 'not refused by a per-device cooldown');
    assert.ok(ai.calls.some((c) => JSON.stringify(c).includes('Tidy toys')), 'the quest title reaches the checker');
  });

  await check('downstream Gemini failure releases cooldown reservation so immediate retry succeeds', async () => {
    const failingAi = createSpyAi({ failOnCall: 1 }); // Fails during evaluateChoreSubmission (fail-closed)
    const T_FAIL = T0 + CHORE_SUBMISSION_COOLDOWN_MS + 5_000;

    const failRes = await handleVerifyChoreSubmission(
      db,
      { uid: UID_KID },
      { heroId: HERO_MILO, householdCode: FAM_A, questTitle: 'Make bed' },
      { ai: failingAi, nowMs: () => T_FAIL }
    );
    assert.equal(failRes.verified, false, 'moderation outage must fail closed');
    assert.equal(failRes.xpEarned, 0, 'moderation outage must award 0 XP');
    assert.equal(failRes.coinsEarned, 0, 'moderation outage must award 0 coins');

    // Rewards must NOT have been incremented and reservation must be released
    const afterFail = await db.collection('heroes').doc(HERO_MILO).get();
    assert.equal(afterFail.data().xp, 30, 'XP must not increment on Gemini failure');
    assert.equal(afterFail.data().pendingReservationToken, undefined, 'reservation token must be cleared');

    // Immediate retry at the SAME timestamp succeeds because reservation was released
    const healthyAi = createSpyAi();
    const retryRes = await handleVerifyChoreSubmission(
      db,
      { uid: UID_KID },
      { heroId: HERO_MILO, householdCode: FAM_A, questTitle: 'Make bed' },
      { ai: healthyAi, nowMs: () => T_FAIL }
    );
    assert.equal(retryRes.approved, true);
    assert.equal(healthyAi.calls.length, 1);
    const afterRetry = await db.collection('heroes').doc(HERO_MILO).get();
    assert.equal(afterRetry.data().xp, 60);
  });

  await check('authorized household member can verify a legacy hero without claiming it for the household', async () => {
    const ai = createSpyAi();
    const T_LEG = T0 + CHORE_SUBMISSION_COOLDOWN_MS * 3;
    const res = await handleVerifyChoreSubmission(
      db,
      { uid: UID_KID_2 },
      { heroId: HERO_LEGACY, householdCode: FAM_A, questTitle: 'Put away shoes' },
      { ai, nowMs: () => T_LEG }
    );
    assert.equal(res.approved, true);
    const snap = await db.collection('heroes').doc(HERO_LEGACY).get();
    assert.equal(snap.data().xp, 70);
    assert.equal(snap.data().householdCode, undefined, 'matched only by the household\'s editable hero list, so never claimed');
  });

  await check('parent owner can verify their parentUid-owned hero', async () => {
    const ai = createSpyAi();
    const T_PAR = T0 + CHORE_SUBMISSION_COOLDOWN_MS * 4;
    const res = await handleVerifyChoreSubmission(
      db,
      { uid: UID_PARENT },
      { heroId: HERO_OWNED, questTitle: 'Read 15 minutes' },
      { ai, nowMs: () => T_PAR }
    );
    assert.equal(res.approved, true);
    const snap = await db.collection('heroes').doc(HERO_OWNED).get();
    assert.equal(snap.data().xp, 130);
  });

  // --- generateDailyMicroQuests: cooldown, daily quota, reservation release, length bounds ---
  await check('generateDailyMicroQuests enforces length bounds and succeeds for authorized caller', async () => {
    const ai = createSpyAi();
    const res = await handleGenerateDailyMicroQuests(
      db,
      { uid: UID_KID },
      {
        heroId: HERO_MILO,
        householdCode: FAM_A,
        childName: 'M'.repeat(200),
        completedHabits: Array.from({ length: 40 }, (_, i) => `habit_${i}_` + 'x'.repeat(200)),
        focusAreas: Array.from({ length: 25 }, (_, i) => `focus_${i}_` + 'y'.repeat(200))
      },
      { ai, nowMs: () => T0 }
    );
    assert.equal(res.success, true);
    assert.equal(res.quests.length, 1);
    assert.equal(ai.calls.length, 1);
    const prompt = String(ai.calls[0].contents);
    assert.ok(!prompt.includes('M'.repeat(65)), 'childName must be clamped to <= 64 chars');
    assert.ok(!prompt.includes('habit_25_'), 'completedHabits must be capped to <= 20 items');
    assert.ok(!prompt.includes('focus_15_'), 'focusAreas must be capped to <= 10 items');
  });

  await check('generateDailyMicroQuests enforces pre-AI cooldown with 0 Gemini calls', async () => {
    const ai = createSpyAi();
    await expectHttpsError(
      handleGenerateDailyMicroQuests(
        db,
        { uid: UID_KID },
        { heroId: HERO_MILO, householdCode: FAM_A },
        { ai, nowMs: () => T0 + 5_000 }
      ),
      'resource-exhausted',
      'micro-quest cooldown'
    );
    assert.equal(ai.calls.length, 0);
  });

  await check('generateDailyMicroQuests releases reservation on Gemini failure so retry succeeds immediately', async () => {
    const T_MQ_FAIL = T0 + MICRO_QUEST_COOLDOWN_MS + 5_000;
    const failingAi = createSpyAi({ failOnCall: 1 });
    const fallbackRes = await handleGenerateDailyMicroQuests(
      db,
      { uid: UID_KID },
      { heroId: HERO_MILO, householdCode: FAM_A },
      { ai: failingAi, nowMs: () => T_MQ_FAIL }
    );
    assert.equal(fallbackRes.success, true);
    assert.equal(fallbackRes.quests.length, 3, 'fallback returns 3 static quests');

    const healthyAi = createSpyAi();
    const retryRes = await handleGenerateDailyMicroQuests(
      db,
      { uid: UID_KID },
      { heroId: HERO_MILO, householdCode: FAM_A },
      { ai: healthyAi, nowMs: () => T_MQ_FAIL }
    );
    assert.equal(retryRes.success, true);
    assert.equal(healthyAi.calls.length, 1, 'immediate retry succeeds after reservation release');
  });

  await check('generateDailyMicroQuests enforces daily quota with 0 Gemini calls once exhausted', async () => {
    const UID_QUOTA = `uid_quota_${runId}`;
    const FAM_QUOTA = `FAMQ_${runId}`.slice(0, 20).toUpperCase();
    await seedHousehold(FAM_QUOTA, {
      parentUid: UID_QUOTA,
      memberUids: [UID_QUOTA]
    });
    const baseDayMs = Date.parse('2026-12-09T01:00:00.000Z');
    const ai = createSpyAi();
    for (let i = 0; i < MICRO_QUEST_DAILY_LIMIT; i += 1) {
      const res = await handleGenerateDailyMicroQuests(
        db,
        { uid: UID_QUOTA },
        { householdCode: FAM_QUOTA, childName: 'Leo' },
        { ai, nowMs: () => baseDayMs + i * (MICRO_QUEST_COOLDOWN_MS + 1000) }
      );
      assert.equal(res.success, true);
    }
    assert.equal(ai.calls.length, MICRO_QUEST_DAILY_LIMIT);

    await expectHttpsError(
      handleGenerateDailyMicroQuests(
        db,
        { uid: UID_QUOTA },
        { householdCode: FAM_QUOTA, childName: 'Leo' },
        { ai, nowMs: () => baseDayMs + MICRO_QUEST_DAILY_LIMIT * (MICRO_QUEST_COOLDOWN_MS + 1000) }
      ),
      'resource-exhausted',
      'daily quota exhausted'
    );
    assert.equal(ai.calls.length, MICRO_QUEST_DAILY_LIMIT, 'no extra Gemini call after daily quota exhausted');
  });

  await check('generateDailyMicroQuests prompts with sanitized hero context and replaces blocked-topic quests via guardCompanionReply', async () => {
    const UID_CTX = `uid_ctx_${runId}`;
    const FAM_CTX = `FAMC_${runId}`.slice(0, 20).toUpperCase();
    await seedHousehold(FAM_CTX, {
      parentUid: UID_CTX,
      memberUids: [UID_CTX]
    });
    const T_CTX = T0 + 2_000_000;
    const capturedPrompts = [];
    const customAi = {
      models: {
        generateContent: async (req) => {
          capturedPrompts.push(String(req.contents));
          return {
            text: JSON.stringify([
              {
                id: 'q1',
                title: 'Dinosaur Hydration Splash',
                description: 'Drink a cool glass of water like a mighty triceratops!',
                category: 'active',
                timeWindow: 'Afternoon',
                targetAction: 'Drink water',
                coinReward: 25,
                pointReward: 10,
                xpReward: 35,
                petCheer: '*Splish splash!* Great job, Leo!',
                icon: 'local_drink'
              },
              {
                id: 'q2',
                title: 'Chase the Spiders Away',
                description: 'Look under the bed for spiders and sweep them out!',
                category: 'afternoon',
                timeWindow: 'Afternoon',
                targetAction: 'Clean room',
                coinReward: 30,
                pointReward: 15,
                xpReward: 40,
                petCheer: '*Brave cheer!* No spiders here!',
                icon: 'toys'
              },
              {
                id: 'q3',
                title: 'Scary Monster Hideout Tidy',
                description: 'Put away 5 blocks before bedtime!',
                category: 'afternoon',
                timeWindow: 'Afternoon',
                targetAction: 'Tidy blocks',
                coinReward: 30,
                pointReward: 15,
                xpReward: 40,
                petCheer: '*Happy stomp!* Super tidy!',
                icon: 'toys'
              }
            ])
          };
        }
      }
    };

    const res = await handleGenerateDailyMicroQuests(
      db,
      { uid: UID_CTX },
      {
        householdCode: FAM_CTX,
        childName: 'Leo\x00',
        readingLevel: 'pre_reader',
        gameDifficulty: 'easy',
        interests: ['Dinosaurs\x1f!', 'Space'],
        focusHabits: ['drinking_water', 'INVALID HABIT!!'],
        tone: 'gentle',
        avoidTopics: ['spiders', 'scary monsters'],
        timePhase: 'afternoon'
      },
      { ai: customAi, nowMs: () => T_CTX }
    );

    assert.equal(capturedPrompts.length, 1);
    const prompt = capturedPrompts[0];
    assert.ok(prompt.includes('pre_reader'), 'Prompt includes readingLevel');
    assert.ok(prompt.includes('Dinosaurs, Space'), 'Prompt includes sanitized interests');
    assert.ok(prompt.includes('drinking_water'), 'Prompt includes valid focusHabit');
    assert.ok(!prompt.includes('INVALID HABIT'), 'Prompt strips invalid focusHabit');
    assert.ok(prompt.includes('gentle'), 'Prompt includes companion tone');
    assert.ok(prompt.includes('spiders, scary monsters'), 'Prompt includes avoidTopics');

    assert.equal(res.success, true);
    assert.equal(res.quests.length, 3);
    assert.equal(res.quests[0].source, 'cloud', 'Safe quest stays from cloud');
    assert.equal(res.quests[1].source, 'fallback', 'Quest mentioning avoidTopic "spiders" replaced with fallback');
    assert.equal(res.quests[2].source, 'fallback', 'Quest mentioning blocked term "monster" replaced with fallback');
    for (const q of res.quests) {
      const text = `${q.title} ${q.description} ${q.targetAction} ${q.petCheer}`.toLowerCase();
      assert.ok(!text.includes('spider'), `Replaced quest must not contain "spider": ${text}`);
      assert.ok(!text.includes('monster'), `Replaced quest must not contain "monster": ${text}`);
    }
  });

  await check('generateDailyMicroQuests preserves backward compatibility for legacy requests omitting new optional fields', async () => {
    const UID_LEGACY = `uid_legacy_${runId}`;
    const FAM_LEGACY = `FAML_${runId}`.slice(0, 20).toUpperCase();
    await seedHousehold(FAM_LEGACY, {
      parentUid: UID_LEGACY,
      memberUids: [UID_LEGACY]
    });
    const T_LEG = T0 + 2_100_000;
    const capturedPrompts = [];
    const failingAi = {
      models: {
        generateContent: async (req) => {
          capturedPrompts.push(String(req.contents));
          throw new Error('Force fallback path');
        }
      }
    };

    const legacyRes = await handleGenerateDailyMicroQuests(
      db,
      { uid: UID_LEGACY },
      {
        householdCode: FAM_LEGACY,
        childName: 'Alex',
        ageTier: 'kid',
        childAge: 6
      },
      { ai: failingAi, nowMs: () => T_LEG }
    );

    assert.equal(capturedPrompts.length, 1);
    assert.ok(capturedPrompts[0].includes('early'), 'Legacy kid request defaults to early readingLevel');
    assert.ok(!capturedPrompts[0].includes('PARENT BLOCKED TOPICS'), 'No blocked topics section when avoidTopics empty');
    assert.equal(legacyRes.success, true);
    assert.equal(legacyRes.source, 'fallback');
    assert.equal(legacyRes.quests.length, 3);
  });

  if (!usingEmulator) {
    await check('authorizeHeroAccess parallelizes reads and projects only auth/revocation fields on modern subcollection path', async () => {
      const perfDb = createInMemoryFirestore(FieldValue);
      const bloatedHistory = Array.from({ length: 120 }, (_, i) => ({
        id: `h_${i}`,
        notes: 'Large unrelated household history payload'
      }));
      await perfDb.collection('households').doc('PERF1234').set({
        syncCode: 'PERF1234',
        parentUids: ['perf_parent'],
        history: bloatedHistory
      });
      await perfDb.collection('households').doc('PERF1234').collection('members').doc('perf_kid').set({
        uid: 'perf_kid',
        role: 'device'
      });
      await perfDb.collection('households').doc('PERF1234').collection('heroes').doc('hero_modern_1').set({
        id: 'hero_modern_1',
        name: 'Nova'
      });
      await perfDb.collection('user_households').doc('perf_kid').set({
        userId: 'perf_kid',
        householdCode: 'PERF1234'
      });

      // Case 1: explicit householdCode -> 1 parallel auth RT (hero + member + subHero + projected household) + 1 quota tx RT = 2 total RTs
      perfDb._metrics.reset();
      const ai1 = createSpyAi();
      const resExplicit = await handleGenerateDailyMicroQuests(
        perfDb,
        { uid: 'perf_kid' },
        { heroId: 'hero_modern_1', householdCode: 'PERF1234' },
        { ai: ai1, nowMs: () => T0 + 900_000 }
      );
      assert.equal(resExplicit.success, true);
      assert.equal(
        perfDb._metrics.getCalls.includes('households/PERF1234'),
        false,
        'explicit code modern path must never call unprojected households/{code}.get()'
      );
      assert.equal(perfDb._metrics.getAllCalls.length, 1, 'explicit code modern path reads projected household doc once for revocation check');
      assert.deepEqual(perfDb._metrics.getAllCalls[0], {
        paths: ['households/PERF1234'],
        fieldMask: ['revokedUids', 'parentUids', 'parentEmails', 'heroes', 'heroesMap']
      });
      // 1 parallel auth RT (hero + member + subHero + projected household) + 1 quota tx RT
      assert.ok(
        perfDb._metrics.getRoundTrips() <= 2,
        `expected <= 2 total RTs (1 auth + 1 quota) for explicitCode, got ${perfDb._metrics.getRoundTrips()}`
      );

      // Case 2: implicit householdCode (via user_households) -> 2 auth RTs + 1 quota tx RT = 3 total RTs
      perfDb._metrics.reset();
      const ai2 = createSpyAi();
      const resImplicit = await handleGenerateDailyMicroQuests(
        perfDb,
        { uid: 'perf_kid' },
        { heroId: 'hero_modern_1' },
        { ai: ai2, nowMs: () => T0 + 960_000 }
      );
      assert.equal(resImplicit.success, true);
      assert.equal(
        perfDb._metrics.getCalls.includes('households/PERF1234'),
        false,
        'implicit code modern path must never call unprojected households/{code}.get()'
      );
      assert.equal(perfDb._metrics.getAllCalls.length, 1, 'implicit code modern path reads projected household doc once for revocation check');
      assert.ok(
        perfDb._metrics.getRoundTrips() <= 3,
        `expected <= 3 total RTs (2 auth + 1 quota) for implicit code, got ${perfDb._metrics.getRoundTrips()}`
      );
    });

    await check('authorizeHeroAccess legacy fallback projects only auth/roster fields via db.getAll with smaller payload', async () => {
      const legacyDb = createInMemoryFirestore(FieldValue);
      const bloatedHistory = Array.from({ length: 120 }, (_, i) => ({
        id: `h_${i}`,
        notes: 'Large unrelated household history payload'
      }));
      await legacyDb.collection('households').doc('LEG1234').set({
        syncCode: 'LEG1234',
        parentUids: ['legacy_parent'],
        parentEmails: ['mom@example.com'],
        heroes: [{ id: 'hero_leg_1', name: 'Leo' }],
        history: bloatedHistory
      });
      const fullHouseholdBytes = JSON.stringify(legacyDb._store.get('households/LEG1234')).length;

      legacyDb._metrics.reset();
      const ai = createSpyAi();
      const res = await handleGenerateDailyMicroQuests(
        legacyDb,
        { uid: 'legacy_parent' },
        { heroId: 'hero_leg_1', householdCode: 'LEG1234' },
        { ai, nowMs: () => T0 + 1_020_000 }
      );
      assert.equal(res.success, true);
      assert.equal(
        legacyDb._metrics.getCalls.includes('households/LEG1234'),
        false,
        'legacy fallback must never call unprojected households/{code}.get()'
      );
      assert.equal(legacyDb._metrics.getAllCalls.length, 1, 'legacy fallback reads projected household doc once');
      assert.deepEqual(legacyDb._metrics.getAllCalls[0], {
        paths: ['households/LEG1234'],
        fieldMask: ['revokedUids', 'parentUids', 'parentEmails', 'heroes', 'heroesMap']
      });
      assert.ok(
        legacyDb._metrics.getProjectedPayloadBytes() < fullHouseholdBytes / 5,
        `expected projected payload (${legacyDb._metrics.getProjectedPayloadBytes()}B) << full household (${fullHouseholdBytes}B)`
      );
    });

    await check('handleVerifyChoreSubmission batches cooldown reads with tx.getAll and commits post-AI writes with db.batch()', async () => {
      const batchDb = createInMemoryFirestore(FieldValue);
      await batchDb.collection('households').doc('BATCH123').set({
        syncCode: 'BATCH123',
        parentUids: ['batch_parent']
      });
      await batchDb.collection('households').doc('BATCH123').collection('members').doc('batch_kid').set({
        uid: 'batch_kid',
        role: 'device'
      });
      await batchDb.collection('households').doc('BATCH123').collection('heroes').doc('hero_batch_1').set({
        id: 'hero_batch_1',
        name: 'Nova'
      });

      // 1. Happy path with heroId + explicit householdCode
      batchDb._metrics.reset();
      const happyAi = createSpyAi();
      const happyRes = await handleVerifyChoreSubmission(
        batchDb,
        { uid: 'batch_kid' },
        { heroId: 'hero_batch_1', householdCode: 'BATCH123', questTitle: 'Clean Toys' },
        { ai: happyAi, nowMs: () => T0 + 3_000_000 }
      );
      assert.equal(happyRes.verified, true);
      assert.equal(batchDb._metrics.txGetAllCalls.length, 1, 'reserveChoreCooldown must issue 1 tx.getAll');
      assert.deepEqual(batchDb._metrics.txGetAllCalls[0], [
        'subagent_rate_limits/chore_hh_BATCH123',
        'heroes/hero_batch_1',
        'households/BATCH123/ledger_config/household'
      ]);
      assert.equal(batchDb._metrics.txGetCalls.length, 0, 'must not call sequential tx.get when heroId is present');
      assert.equal(batchDb._metrics.getTxCommits(), 1, 'only cooldown reservation uses a transaction');
      assert.equal(batchDb._metrics.getBatchCommits(), 1, 'post-AI persistence uses one WriteBatch commit');
      // 1 parallel auth read RT + 1 reserve tx.getAll + 1 reserve commit + 1 post-AI batch commit = 4 total data RPCs (down from 6)
      assert.equal(batchDb._metrics.getRoundTrips(), 2, 'happy path with explicitCode executes 2 read RTs');
      assert.equal(batchDb._metrics.getTotalDataRpcs(), 4, 'happy path with explicitCode executes 4 total Firestore data RPCs');

      // 2. Gemini failure rollback with heroId
      batchDb._metrics.reset();
      const failAi = createSpyAi({ failOnCall: 1 });
      const failRes = await handleVerifyChoreSubmission(
        batchDb,
        { uid: 'batch_kid' },
        { heroId: 'hero_batch_1', householdCode: 'BATCH123', questTitle: 'Make Bed' },
        { ai: failAi, nowMs: () => T0 + 3_000_000 + CHORE_SUBMISSION_COOLDOWN_MS + 5_000 }
      );
      assert.equal(failRes.verified, false);
      assert.equal(batchDb._metrics.txGetAllCalls.length, 2, 'reserve + release both batch reads via tx.getAll');
      assert.equal(batchDb._metrics.txGetCalls.length, 0);
      assert.equal(batchDb._metrics.getTxCommits(), 2);
      assert.equal(batchDb._metrics.getBatchCommits(), 0);
      // 1 auth RT + 1 reserve getAll + 1 reserve commit + 1 release getAll + 1 release commit = 5 total data RPCs (down from 7)
      assert.equal(batchDb._metrics.getTotalDataRpcs(), 5, 'Gemini failure rollback executes 5 total Firestore data RPCs');

      // 3. Omitted heroId uses single tx.get and skips WriteBatch
      batchDb._metrics.reset();
      const noHeroAi = createSpyAi();
      const noHeroRes = await handleVerifyChoreSubmission(
        batchDb,
        { uid: 'batch_kid' },
        { householdCode: 'BATCH123', questTitle: 'Drink Water' },
        { ai: noHeroAi, nowMs: () => T0 + 3_000_000 + CHORE_SUBMISSION_COOLDOWN_MS * 3 }
      );
      assert.equal(noHeroRes.verified, true);
      assert.equal(batchDb._metrics.txGetCalls.length, 1, 'omitted heroId must use single tx.get');
      assert.equal(batchDb._metrics.txGetAllCalls.length, 0, 'omitted heroId must not call tx.getAll');
      assert.equal(batchDb._metrics.getBatchCommits(), 0, 'omitted heroId must skip WriteBatch');
    });
  }
} finally {
  if (adminApp) {
    await deleteApp(adminApp);
  }
}

if (failed > 0) {
  console.error(`\n❌ ${failed} subagent auth/cooldown check(s) failed`);
  process.exit(1);
}
console.log(`\n🎉 All subagent auth, ownership, and cooldown checks passed (${usingEmulator ? 'Firestore Emulator' : 'in-memory'})!`);
