// Authorization and hero-ownership unit tests for the chatWithPet Cloud Function
// and its client callers (heroAgentService, cloudFunctionsService, rexCompanionEngine).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = 'HttpsError';
  }
}

async function loadPetCompanionModule() {
  const builtPath = path.join(ROOT, 'functions', 'lib', 'petCompanion.js');
  const fnNodeModules = path.join(ROOT, 'functions', 'node_modules');
  if (fs.existsSync(builtPath) && fs.existsSync(fnNodeModules)) {
    const req = createRequire(builtPath);
    return req(builtPath);
  }

  // Fallback when functions/ has not been built yet (e.g., root `npm test` in CI):
  // strip TypeScript types from functions/src/petCompanion.ts and execute it directly.
  const srcPath = path.join(ROOT, 'functions', 'src', 'petCompanion.ts');
  const rawTs = fs.readFileSync(srcPath, 'utf8');
  const stripped = stripTypeScriptTypes(rawTs, { mode: 'transform' });

  const companionGuard = await import(new URL('../shared/storyEngine/companionGuard.js', import.meta.url));
  const geminiUsage = await import(new URL('../shared/storyEngine/geminiUsage.js', import.meta.url));
  const petPersonas = await import(new URL('../shared/petPersonas.js', import.meta.url));
  const heroPersonalization = await import(new URL('../shared/heroPersonalization.js', import.meta.url));

  const validatorsSrcPath = path.join(ROOT, 'functions', 'src', 'heroValidators.ts');
  const validatorsStripped = stripTypeScriptTypes(fs.readFileSync(validatorsSrcPath, 'utf8'), { mode: 'transform' });
  const validatorsCjs = validatorsStripped
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']firebase-functions\/v2\/https["'];?/g,
      'const { HttpsError } = __deps.https;')
    .replace(/export\s+function\s+(\w+)/g, 'function $1')
    + '\nmodule.exports = { normalizeHouseholdCode, validateHeroId };\n';
  const validatorsMod = { exports: {} };
  vm.runInNewContext(
    validatorsCjs,
    {
      module: validatorsMod,
      exports: validatorsMod.exports,
      RegExp,
      String,
      __deps: { https: { HttpsError: MockHttpsError } },
    },
    { filename: validatorsSrcPath }
  );
  const heroValidators = validatorsMod.exports;

  const cjsCode = stripped
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']firebase-functions\/v2\/https["'];?/g,
      'const { onCall, HttpsError } = __deps.https;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']@google\/genai["'];?/g,
      'const { GoogleGenAI } = __deps.genai;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']firebase-admin\/app["'];?/g,
      'const { getApps, initializeApp } = __deps.adminApp;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']firebase-admin\/firestore["'];?/g,
      'const { FieldValue, getFirestore, Timestamp } = __deps.firestore;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/storyEngine\/companionGuard["'];?/g,
      'const { CHAT_SAFETY_SETTINGS, TECHNICAL_REASONS, cleanTopics, describeReplyShape, companionSafetyRule, guardChildMessage, guardCompanionReply, safeCompanionLine } = __deps.companionGuard;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/petPersonas["'];?/g,
      'const { resolvePetPersona } = __deps.petPersonas;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/kidsAi["'];?/g,
      "const GEMMA_MODEL = ''; const gemmaClientOrOff = () => null; const kidsAiSecrets = () => ['GEMINI_API_KEY']; const kidsUseGemma = () => false;")
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/logging["'];?/g,
      'const { errorSummary, extractRequestIdFromHeaders, getActiveTraceContext, logInfo, logSecurityEvent, logWarn } = __deps.logging;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/storyEngine\/geminiUsage["'];?/g,
      'const { logGeminiUsage, startGeminiTimer } = __deps.geminiUsage;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/heroPersonalization["'];?/g,
      'const { sanitizeFocusHabits, sanitizeInterests } = __deps.heroPersonalization;')
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+["']\.\/heroValidators["'];?/g,
      'const { normalizeHouseholdCode, validateHeroId } = __deps.heroValidators;')
    .replace(/export\s+\{\s*normalizeHouseholdCode\s*,\s*validateHeroId\s*\};?/g, '')
    .replace(/export\s+async\s+function\s+(\w+)/g, 'async function $1')
    .replace(/export\s+function\s+(\w+)/g, 'function $1')
    .replace(/export\s+const\s+(\w+)/g, 'const $1')
    + '\nmodule.exports = { handleChatWithPet, chatWithPet, normalizeHouseholdCode, validateHeroId, resolveAgeTier };\n';

  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    console,
    process,
    Date,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    JSON,
    Promise,
    __deps: {
      https: {
        onCall: (_opts, handler) => handler,
        HttpsError: MockHttpsError,
      },
      genai: {
        GoogleGenAI: class UnexpectedGoogleGenAI {
          constructor() {
            throw new Error('Unexpected real GoogleGenAI instantiation in unit test');
          }
        },
      },
      adminApp: {
        getApps: () => [{ name: '[DEFAULT]' }],
        initializeApp: () => ({}),
      },
      firestore: {
        FieldValue: { serverTimestamp: () => ({ _serverTimestamp: true }) },
        getFirestore: () => {
          throw new Error('Unexpected real getFirestore() call in unit test');
        },
        Timestamp: {
          fromDate: (d) => ({ toDate: () => d, toMillis: () => d.getTime(), _date: d }),
          fromMillis: (ms) => ({ toDate: () => new Date(ms), toMillis: () => ms, _ms: ms }),
        },
      },
      companionGuard,
      geminiUsage,
      petPersonas,
      heroPersonalization,
      heroValidators,
      logging: {
        errorSummary: (err) => (err instanceof Error ? { name: err.name, message: err.message } : { message: String(err) }),
        extractRequestIdFromHeaders: (headers) => headers?.['x-request-id'] || 'test-request-id',
        getActiveTraceContext: () => null,
        logInfo: () => {},
        logSecurityEvent: () => {},
        logWarn: () => {},
      },
    },
  };
  vm.runInNewContext(cjsCode, sandbox, { filename: srcPath });
  return mod.exports;
}

function createMockDb(initialDocs = {}) {
  const docs = new Map(Object.entries(initialDocs));
  const subcollections = new Map();
  const accessLog = [];

  let autoId = 0;

  function makeDocRef(docPath) {
    return {
      path: docPath,
      async get() {
        accessLog.push({ op: 'get', path: docPath });
        if (!docs.has(docPath)) {
          return { exists: false, id: docPath.split('/').pop(), data: () => undefined };
        }
        const value = docs.get(docPath);
        return { exists: true, id: docPath.split('/').pop(), data: () => value };
      },
      collection(subName) {
        return makeCollRef(`${docPath}/${subName}`);
      },
    };
  }

  function makeQuery(collPath, filters = []) {
    return {
      where(field, op, value) {
        return makeQuery(collPath, [...filters, { field, op, value }]);
      },
      orderBy() {
        return {
          limit() {
            return {
              async get() {
                accessLog.push({ op: 'query', path: collPath, filters });
                const items = subcollections.get(collPath) || [];
                return { docs: items.map((item, i) => ({ id: `h_${i}`, data: () => item })) };
              },
            };
          },
        };
      },
      async get() {
        accessLog.push({ op: 'query', path: collPath, filters });
        const items = subcollections.get(collPath) || [];
        return { docs: items.map((item, i) => ({ id: `q_${i}`, data: () => item })) };
      },
    };
  }

  function makeCollRef(collPath) {
    return {
      path: collPath,
      doc(docId) {
        const resolvedId = docId ?? `auto_${++autoId}`;
        return makeDocRef(`${collPath}/${resolvedId}`);
      },
      where(field, op, value) {
        return makeQuery(collPath, [{ field, op, value }]);
      },
      orderBy() {
        return {
          limit() {
            return {
              async get() {
                accessLog.push({ op: 'query', path: collPath });
                const items = subcollections.get(collPath) || [];
                return { docs: items.map((item, i) => ({ id: `h_${i}`, data: () => item })) };
              },
            };
          },
        };
      },
      async add(payload) {
        accessLog.push({ op: 'add', path: collPath, payload });
        const list = subcollections.get(collPath) || [];
        list.push(payload);
        subcollections.set(collPath, list);
        return { id: `added_${list.length}` };
      },
    };
  }

  return {
    collection(name) {
      return makeCollRef(name);
    },
    async runTransaction(fn) {
      const staged = [];
      const result = await fn({
        async get(ref) {
          accessLog.push({ op: 'txGet', path: ref.path });
          const value = docs.get(ref.path);
          return { exists: docs.has(ref.path), data: () => value };
        },
        set(ref, payload, opts) {
          staged.push({ ref, payload, opts });
        },
      });
      for (const { ref, payload, opts } of staged) {
        accessLog.push({ op: 'set', path: ref.path, payload });
        docs.set(ref.path, { ...(opts?.merge ? docs.get(ref.path) || {} : {}), ...payload });
      }
      return result;
    },
    batch() {
      const ops = [];
      return {
        set(ref, payload) {
          ops.push({ ref, payload });
        },
        async commit() {
          for (const { ref, payload } of ops) {
            accessLog.push({ op: 'set', path: ref.path, payload });
            docs.set(ref.path, payload);
            const collPath = ref.path.split('/').slice(0, -1).join('/');
            const list = subcollections.get(collPath) || [];
            list.push(payload);
            subcollections.set(collPath, list);
          }
        },
      };
    },
    accessLog,
    subcollections,
  };
}

function createMockAI(replyText = '*Happy Dino Giggle!* Great job brushing your teeth, Milo!') {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    createAI() {
      return {
        models: {
          async generateContent() {
            calls += 1;
            return {
              text: replyText,
              candidates: [{ finishReason: 'STOP' }],
              promptFeedback: {},
              usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15 },
            };
          },
        },
      };
    },
  };
}

const { handleChatWithPet } = await loadPetCompanionModule();

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.stack?.split('\n').slice(0, 3).join(' | ') || err.message}`);
  }
}

console.log('chatWithPet authentication and hero ownership');

await check('rejects unauthenticated requests before touching Firestore or Gemini', async () => {
  const db = createMockDb();
  const ai = createMockAI();
  await assert.rejects(
    () => handleChatWithPet({
      auth: null,
      data: { householdCode: 'HERO-1234', heroId: 'hero_milo', message: 'Hi Rex!', clientHour: 12 },
    }, { db, createAI: ai.createAI }),
    (err) => err.code === 'unauthenticated'
  );
  assert.equal(db.accessLog.length, 0, 'unauthenticated request must not read Firestore');
  assert.equal(ai.calls, 0, 'unauthenticated request must not call Gemini');
});

await check('rejects missing or malformed householdCode with invalid-argument', async () => {
  const db = createMockDb();
  const ai = createMockAI();
  for (const badCode of [undefined, '', 'AB', 'BAD CODE!', '../households', 'A'.repeat(33), 1234]) {
    await assert.rejects(
      () => handleChatWithPet({
        auth: { uid: 'uid_parent_a' },
        data: { householdCode: badCode, heroId: 'hero_milo', message: 'Hi Rex!', clientHour: 12 },
      }, { db, createAI: ai.createAI }),
      (err) => err.code === 'invalid-argument',
      `expected invalid-argument for householdCode=${String(badCode)}`
    );
  }
  assert.equal(db.accessLog.length, 0);
  assert.equal(ai.calls, 0);
});

await check('rejects missing or malformed heroId values (path traversal / slash / empty)', async () => {
  const db = createMockDb({
    'households/HERO-1234/members/uid_parent_a': { uid: 'uid_parent_a', role: 'parent' },
  });
  const ai = createMockAI();
  for (const badHeroId of [undefined, '', '   ', '.', '..', '../secret', 'a/b', 'hero..1', 'hero 1', 'x'.repeat(129)]) {
    await assert.rejects(
      () => handleChatWithPet({
        auth: { uid: 'uid_parent_a' },
        data: { householdCode: 'HERO-1234', heroId: badHeroId, message: 'Hi Rex!', clientHour: 12 },
      }, { db, createAI: ai.createAI }),
      (err) => err.code === 'invalid-argument',
      `expected invalid-argument for heroId=${String(badHeroId)}`
    );
  }
  assert.equal(db.accessLog.length, 0);
  assert.equal(ai.calls, 0);
});

await check('rejects authenticated caller who is not a member of the household', async () => {
  const db = createMockDb({
    'households/HERO-1234': { heroesMap: { hero_milo: { id: 'hero_milo', name: 'Milo' } } },
    'households/HERO-1234/heroes/hero_milo': { id: 'hero_milo', name: 'Milo' },
    'households/HERO-1234/members/uid_parent_a': { uid: 'uid_parent_a', role: 'parent' },
  });
  const ai = createMockAI();
  await assert.rejects(
    () => handleChatWithPet({
      auth: { uid: 'uid_outsider' },
      data: { householdCode: 'HERO-1234', heroId: 'hero_milo', message: 'Hi Rex!', clientHour: 12 },
    }, { db, createAI: ai.createAI }),
    (err) => err.code === 'permission-denied'
  );
  assert.equal(ai.calls, 0, 'non-member must not invoke Gemini');
  assert.ok(
    !db.accessLog.some((e) => e.op === 'add' || e.op === 'set' || e.path.includes('chatHistory') || e.path.includes('dailyUsage') || e.path === 'heroes/hero_milo'),
    'non-member must not touch chatHistory, legacy hero docs, or perform writes'
  );
});

await check('rejects authenticated member of household B trying to access household A hero', async () => {
  const db = createMockDb({
    'households/HERO-AAAA': { heroesMap: { hero_milo: { id: 'hero_milo', name: 'Milo' } } },
    'households/HERO-AAAA/heroes/hero_milo': { id: 'hero_milo', name: 'Milo' },
    'households/HERO-AAAA/members/uid_parent_a': { uid: 'uid_parent_a', role: 'parent' },
    'households/HERO-BBBB': { heroesMap: { hero_nova: { id: 'hero_nova', name: 'Nova' } } },
    'households/HERO-BBBB/heroes/hero_nova': { id: 'hero_nova', name: 'Nova' },
    'households/HERO-BBBB/members/uid_parent_b': { uid: 'uid_parent_b', role: 'parent' },
  });
  const ai = createMockAI();
  await assert.rejects(
    () => handleChatWithPet({
      auth: { uid: 'uid_parent_b' },
      data: { householdCode: 'HERO-BBBB', heroId: 'hero_milo', message: 'Hi Rex!', clientHour: 12 },
    }, { db, createAI: ai.createAI }),
    (err) => err.code === 'permission-denied'
  );
  assert.equal(ai.calls, 0, 'cross-household caller must not invoke Gemini');
  assert.ok(
    !db.accessLog.some((e) => e.op === 'add' || e.op === 'set' || e.path.includes('chatHistory') || e.path.includes('dailyUsage')),
    'cross-household caller must not read or write chatHistory or perform writes'
  );
});

await check('allows authorized household member (subcollection hero) to chat and persist chatHistory', async () => {
  const db = createMockDb({
    'households/HERO-1234/members/uid_device_a': { uid: 'uid_device_a', role: 'device' },
    'households/HERO-1234/heroes/hero_milo': { id: 'hero_milo', name: 'Milo' },
  });
  const ai = createMockAI('*Happy Dino Giggle!* Awesome brushing, Milo!');
  const res = await handleChatWithPet({
    auth: { uid: 'uid_device_a' },
    data: {
      householdCode: 'hero-1234',
      heroId: 'hero_milo',
      childName: 'Milo',
      message: 'I brushed my teeth!',
      petId: 'rex',
      clientHour: 12,
    },
  }, { db, createAI: ai.createAI });

  assert.equal(ai.calls, 1);
  assert.equal(res.reply, '*Happy Dino Giggle!* Awesome brushing, Milo!');
  assert.equal(res.petName, 'Rex the T-Rex');
  const history = db.subcollections.get('heroes/hero_milo/chatHistory') || [];
  assert.equal(history.length, 2, 'should persist both user and model turns');
  assert.equal(history[0].role, 'user');
  assert.equal(history[0].text, 'I brushed my teeth!');
  assert.equal(history[1].role, 'model');
  assert.equal(history[1].text, '*Happy Dino Giggle!* Awesome brushing, Milo!');
});

await check('allows authorized household member when hero is listed in household heroesMap or heroes array', async () => {
  const dbMap = createMockDb({
    'households/HERO-2222/members/uid_parent': { uid: 'uid_parent', role: 'parent' },
    'households/HERO-2222': { heroesMap: { hero_nova: { id: 'hero_nova', name: 'Nova' } } },
  });
  const ai1 = createMockAI('*Hop Hop!* Yay Nova!');
  const res1 = await handleChatWithPet({
    auth: { uid: 'uid_parent' },
    data: { householdCode: 'HERO-2222', heroId: 'hero_nova', childName: 'Nova', message: 'Hi Bella!', petId: 'bella', clientHour: 12 },
  }, { db: dbMap, createAI: ai1.createAI });
  assert.equal(ai1.calls, 1);
  assert.equal(res1.reply, '*Hop Hop!* Yay Nova!');

  const dbArr = createMockDb({
    'households/HERO-3333/members/uid_parent': { uid: 'uid_parent', role: 'parent' },
    'households/HERO-3333': { heroes: [{ id: 'hero_leo', name: 'Leo' }] },
  });
  const ai2 = createMockAI('*Warm Bear Hug!* Great job Leo!');
  const res2 = await handleChatWithPet({
    auth: { uid: 'uid_parent' },
    data: { householdCode: 'HERO-3333', heroId: 'hero_leo', childName: 'Leo', message: 'Hi Barnaby!', petId: 'barnaby', clientHour: 12 },
  }, { db: dbArr, createAI: ai2.createAI });
  assert.equal(ai2.calls, 1);
  assert.equal(res2.reply, '*Warm Bear Hug!* Great job Leo!');
});

await check('handles legacy heroes/{heroId} parentUid ownership during migration and rejects mismatched parentUid', async () => {
  const db = createMockDb({
    'households/HERO-4444/members/uid_parent_a': { uid: 'uid_parent_a', role: 'parent' },
    'households/HERO-4444': { ledgerMode: 'migrating' },
    'heroes/hero_legacy_mine': { parentUid: 'uid_parent_a' },
    'heroes/hero_legacy_other': { parentUid: 'uid_parent_b' },
  });
  const ai = createMockAI('*Flap Flap!* Nice work Milo!');
  const ok = await handleChatWithPet({
    auth: { uid: 'uid_parent_a' },
    data: { householdCode: 'HERO-4444', heroId: 'hero_legacy_mine', childName: 'Milo', message: 'Hi Pip!', petId: 'pip', clientHour: 12 },
  }, { db, createAI: ai.createAI });
  assert.equal(ai.calls, 1);
  assert.equal(ok.reply, '*Flap Flap!* Nice work Milo!');

  await assert.rejects(
    () => handleChatWithPet({
      auth: { uid: 'uid_parent_a' },
      data: { householdCode: 'HERO-4444', heroId: 'hero_legacy_other', childName: 'Milo', message: 'Hi Pip!', petId: 'pip', clientHour: 12 },
    }, { db, createAI: ai.createAI }),
    (err) => err.code === 'permission-denied'
  );
  assert.equal(ai.calls, 1, 'mismatched legacy parentUid must not call Gemini');
});

await check('client callers ensure Firebase auth readiness and include householdCode in chatWithPet payload', () => {
  for (const rel of [
    'src/services/heroAgentService.js',
    'src/services/cloudFunctionsService.js',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(src.includes('ensureAuthReady'), `${rel} must await ensureAuthReady before calling chatWithPet`);
    assert.ok(src.includes('householdCode'), `${rel} must pass householdCode to chatWithPet`);
  }
});

if (failed) {
  console.error(`\n❌ ${failed} chatWithPet auth check(s) failed`);
  process.exit(1);
}
console.log('\n🎉 All chatWithPet auth & ownership checks passed!');
