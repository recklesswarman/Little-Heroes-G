import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PETS_DATABASE } from '../src/data/petsData.js';
import {
  PET_PERSONA_CATALOG,
  CANONICAL_PET_IDS,
  PET_PERSONAS,
  PET_VOICE_MAP,
  resolvePetPersona,
  normalizePetId,
  resolvePetVoice
} from '../shared/petPersonas.js';
import * as functionsPetPersonas from '../functions/src/petPersonas.js';
import { PET_PERSONAS as SERVER_PET_PERSONAS, PET_VOICE_MAP as SERVER_PET_VOICE_MAP } from '../server/geminiService.js';
import { createRexAgentHandler } from '../server/rexAgentService.js';
import { store } from '../src/state/store.js';
import { buildChatWithPetPayload, cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
import { geminiLiveService } from '../src/services/geminiLiveService.js';
import { rexEngine } from '../src/services/rexCompanionEngine.js';
import { talkToRexAGY } from '../src/services/heroAgentService.js';

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Shared Pet Persona Catalog & Unified Chat Adapter Suite\n');

// 1. Mirror sync check
await check('shared/petPersonas.js and functions/src/petPersonas.js are byte-for-byte in sync', () => {
  const sharedSrc = readFileSync('shared/petPersonas.js', 'utf8');
  const fnSrc = readFileSync('functions/src/petPersonas.js', 'utf8');
  assert.strictEqual(fnSrc, sharedSrc, 'functions/src/petPersonas.js drifted; run: node scripts/sync-pet-personas.mjs');
});

// 2. 24-pet parity across petsData.js, shared/petPersonas.js, and functions/src/petPersonas.js
await check('shared/petPersonas.js, functions/src/petPersonas.js, and src/data/petsData.js cover the exact same 24 pet IDs and keys', () => {
  const dbIds = PETS_DATABASE.map((p) => p.id);
  const sharedIds = PET_PERSONA_CATALOG.map((p) => p.id);
  const fnIds = functionsPetPersonas.PET_PERSONA_CATALOG.map((p) => p.id);

  assert.strictEqual(dbIds.length, 24, 'PETS_DATABASE should have 24 pets');
  assert.deepStrictEqual(sharedIds, dbIds, 'shared/petPersonas.js IDs must match PETS_DATABASE');
  assert.deepStrictEqual(fnIds, dbIds, 'functions/src/petPersonas.js IDs must match PETS_DATABASE');
  assert.deepStrictEqual([...CANONICAL_PET_IDS], dbIds, 'CANONICAL_PET_IDS must match PETS_DATABASE');

  for (const dbPet of PETS_DATABASE) {
    const byId = resolvePetPersona(dbPet.id);
    const byNum = resolvePetPersona(Number(dbPet.id));
    const byKey = resolvePetPersona(dbPet.key);
    const fnById = functionsPetPersonas.resolvePetPersona(dbPet.id);

    assert.strictEqual(byId.id, dbPet.id, `id lookup for ${dbPet.id}`);
    assert.strictEqual(byNum.id, dbPet.id, `numeric lookup for ${dbPet.id}`);
    assert.strictEqual(byKey.id, dbPet.id, `key lookup for ${dbPet.key}`);
    assert.strictEqual(fnById.id, dbPet.id, `functions mirror lookup for ${dbPet.id}`);
    assert.strictEqual(byId.key, dbPet.key, `key parity for ${dbPet.id}`);
    assert.strictEqual(byId.name, dbPet.name, `name parity for ${dbPet.id}`);
    assert.strictEqual(byId.shortName, dbPet.shortName, `shortName parity for ${dbPet.id}`);

    for (const field of ['voice', 'restingPlace', 'soundEffects', 'personality', 'favoriteHabit', 'role', 'greeting', 'prompt']) {
      assert.ok(typeof byId[field] === 'string' && byId[field].trim().length > 0, `pet ${dbPet.id} missing ${field}`);
    }
    assert.ok(SERVER_PET_PERSONAS[dbPet.id], `server PET_PERSONAS missing id ${dbPet.id}`);
    assert.ok(SERVER_PET_VOICE_MAP[dbPet.id], `server PET_VOICE_MAP missing id ${dbPet.id}`);
  }
});

// 3. Key, legacy alias, and fallback resolution
await check('resolvePetPersona handles keys, legacy aliases, case-insensitivity, and fallback to Rex (1)', () => {
  assert.strictEqual(resolvePetPersona('23').name, 'Barnaby the Bear');
  assert.strictEqual(resolvePetPersona('barnaby').id, '23');
  assert.strictEqual(resolvePetPersona('BARNABY').id, '23');
  assert.strictEqual(resolvePetPersona('shadow-sm').id, '22');
  assert.strictEqual(resolvePetPersona('shadow').id, '22');
  assert.strictEqual(resolvePetPersona('rex').id, '1');
  assert.strictEqual(resolvePetPersona('aqua').name, 'Aqua Drake');
  assert.strictEqual(resolvePetPersona('aqua_drake').id, 'aqua');
  assert.strictEqual(resolvePetPersona('aqua_drake').name, 'Aqua Drake');
  assert.strictEqual(resolvePetPersona('bella').name, 'Bella the Bunny');
  assert.strictEqual(resolvePetPersona('pip').name, 'Pip the Phoenix');
  assert.strictEqual(normalizePetId('unknown_pet_xyz'), '1');
  assert.strictEqual(normalizePetId(''), '1');
  assert.strictEqual(normalizePetId(null), '1');
  assert.strictEqual(normalizePetId(undefined), '1');
  assert.strictEqual(resolvePetVoice('23'), 'Fenrir');
  assert.strictEqual(PET_VOICE_MAP.aqua_drake, 'Charon');
  assert.strictEqual(PET_PERSONAS['9'].name, 'Sparky the Dragon');
});

// 4. Express server rexAgentService resolves all 24 pets (no collapse to Rex)
await check('server/rexAgentService.js resolves all 24 numeric pet IDs to their distinct persona prompt and petName', async () => {
  for (const pet of PETS_DATABASE) {
    let capturedSystem = '';
    const handler = createRexAgentHandler({
      env: { GEMINI_API_KEY: 'test-key' },
      verifyMember: async () => ({ ok: true, uid: `test-pet-uid-${pet.id}`, householdCode: 'TEST-1234' }),
      getClient: () => ({
        models: {
          generateContent: async (req) => {
            capturedSystem = req.config.systemInstruction;
            return { text: `Hi from ${pet.name}!` };
          }
        }
      })
    });
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const req = { headers: {}, ip: `10.0.0.${pet.id}`, body: { message: 'Hello!', petId: pet.id, childName: 'Leo' } };
    await handler(req, res);
    assert.strictEqual(res.code, 200, `rexAgentService failed for pet ${pet.id}`);
    assert.strictEqual(res.body.petId, pet.id);
    assert.strictEqual(res.body.petName, pet.name);
    assert.ok(capturedSystem.includes(pet.name), `system prompt for pet ${pet.id} should mention ${pet.name}`);
    if (pet.id !== '1') {
      assert.ok(!capturedSystem.startsWith('You are Rex'), `pet ${pet.id} must not fall back to Rex`);
    }
  }
});

// 5. Unified client payload creation and isEasyMode() -> ageTier mapping
await check('buildChatWithPetPayload derives ageTier from store.isEasyMode() and includes full contract', () => {
  const fixedNow = new Date(2026, 5, 10, 14, 30, 0);
  const mockStoreKid = {
    getState: () => ({ household: { syncCode: 'hero-8842' }, selectedHero: { id: 'hero_7', name: 'Sam' } }),
    getSelectedHero: () => ({ id: 'hero_7', name: 'Sam' }),
    getActivePet: () => ({ id: '23', name: 'Barnaby the Bear' }),
    isEasyMode: () => false
  };
  const kidPayload = buildChatWithPetPayload(
    { message: 'Help me with my habit!' },
    { store: mockStoreKid, now: fixedNow, householdAvoidTopics: () => ['spiders'] }
  );
  assert.deepStrictEqual(kidPayload, {
    householdCode: 'HERO-8842',
    heroId: 'hero_7',
    petId: '23',
    childName: 'Sam',
    heroName: 'Sam',
    ageTier: 'kid',
    clientHour: 14,
    timezoneOffsetMinutes: fixedNow.getTimezoneOffset(),
    avoidTopics: ['spiders'],
    interests: [],
    readingLevel: 'early',
    message: 'Help me with my habit!'
  });

  const mockStoreToddler = { ...mockStoreKid, isEasyMode: () => true };
  const toddlerPayload = buildChatWithPetPayload(
    { message: 'Hi bear' },
    { store: mockStoreToddler, now: fixedNow, householdAvoidTopics: () => [] }
  );
  assert.strictEqual(toddlerPayload.ageTier, 'toddler');
});

// 6. All three client fallback callers route through cloudFunctionsService with unified contract
await check('cloudFunctionsService, heroAgentService, rexCompanionEngine, and geminiLiveService send unified payload', async () => {
  const capturedPayloads = [];
  const origFunctions = cloudFunctionsService.functionsInstance;
  const origFactory = cloudFunctionsService.callableFactory;
  const origEnsureAuthReady = cloudFunctionsService.ensureAuthReady;
  const origFetch = globalThis.fetch;
  const origIsEasyMode = store.isEasyMode;
  const origGetActivePet = store.getActivePet;
  const origSelectedHero = store.state.selectedHero;
  const origHousehold = store.state.household;
  const origLiveSpeak = rexEngine.speak;

  // Pin clock to midday so bedtime gate never fires during test
  const RealDate = globalThis.Date;
  const noon = new RealDate();
  noon.setHours(12, 0, 0, 0);
  const startMs = noon.getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [startMs])); }
    static now() { return startMs; }
  };

  try {
    store.state.household = { ...(origHousehold || {}), syncCode: 'HERO-8842' };
    store.state.selectedHero = { ...(origSelectedHero || {}), id: 'hero_kid_7', name: 'Sam', activePetId: '23', gameDifficulty: 'medium' };
    store.isEasyMode = () => false;
    store.getActivePet = () => ({ id: '23', key: 'barnaby', name: 'Barnaby the Bear', shortName: 'Barnaby' });
    store.updateStoryControls({ avoidTopics: ['spiders'] });

    cloudFunctionsService.functionsInstance = { _mock: true };
    cloudFunctionsService.ensureAuthReady = async () => ({ uid: 'test_uid' });
    cloudFunctionsService.callableFactory = (_fn, name) => {
      assert.strictEqual(name, 'chatWithPet');
      return async (payload) => {
        capturedPayloads.push(payload);
        return { data: { reply: '*Warm Bear Hug!* Great job on your habit, Sam!', petName: 'Barnaby the Bear', safetyEvents: [] } };
      };
    };

    // Force AGY / rex-agent network endpoints to fail so fallbacks invoke chatWithPet
    globalThis.fetch = async () => { throw new Error('AGY unavailable'); };
    rexEngine.speak = () => {};

    // Caller A: direct cloudFunctionsService.chatWithPet
    await cloudFunctionsService.chatWithPet({ petId: '23', message: 'Direct call' });

    // Caller B: heroAgentService.talkToRexAGY fallback
    await talkToRexAGY('Hero agent fallback', 'hero_kid_7', '23');

    // Caller C: geminiLiveService.askRexChat fallback
    await geminiLiveService.askRexChat('Gemini live fallback');

    // Caller D: rexCompanionEngine.sendToRex fallback
    await rexEngine.sendToRex('Rex engine fallback');

    assert.ok(capturedPayloads.length >= 4, `Expected >= 4 unified chatWithPet calls, got ${capturedPayloads.length}`);
    for (const p of capturedPayloads) {
      assert.strictEqual(p.householdCode, 'HERO-8842');
      assert.strictEqual(p.heroId, 'hero_kid_7');
      assert.strictEqual(p.petId, '23');
      assert.strictEqual(p.childName, 'Sam');
      assert.strictEqual(p.ageTier, 'kid', `Expected kid ageTier when isEasyMode() === false, got ${p.ageTier}`);
      assert.strictEqual(typeof p.clientHour, 'number');
      assert.strictEqual(p.clientHour, 12);
      assert.strictEqual(typeof p.timezoneOffsetMinutes, 'number');
      assert.ok(Array.isArray(p.avoidTopics) && p.avoidTopics.includes('spiders'));
      assert.ok(typeof p.message === 'string' && p.message.length > 0);
    }
  } finally {
    globalThis.Date = RealDate;
    globalThis.fetch = origFetch;
    cloudFunctionsService.functionsInstance = origFunctions;
    cloudFunctionsService.callableFactory = origFactory;
    cloudFunctionsService.ensureAuthReady = origEnsureAuthReady;
    store.isEasyMode = origIsEasyMode;
    store.getActivePet = origGetActivePet;
    store.state.selectedHero = origSelectedHero;
    store.state.household = origHousehold;
    rexEngine.speak = origLiveSpeak;
  }
});

// 7. Cloud Function contract & Firestore composite index checks
await check('functions/src/petCompanion.ts and firestore.indexes.json enforce per-pet history, hero-wide daily limit, and index', () => {
  const fnSrc = readFileSync('functions/src/petCompanion.ts', 'utf8');
  assert.ok(fnSrc.includes('import { resolvePetPersona } from "./petPersonas"'), 'petCompanion.ts must import shared petPersonas');
  assert.ok(!fnSrc.includes('const PET_PROFILES'), 'hardcoded PET_PROFILES must be removed');
  assert.ok(fnSrc.includes('export function resolveAgeTier'), 'petCompanion.ts must normalize ageTier/childAge');
  assert.ok(fnSrc.includes('.where("petId", "==", canonicalPetId)'), 'history query must filter by canonicalPetId');
  assert.ok(fnSrc.includes('role: "user",\n          text: message,\n          petId: canonicalPetId,'), 'user chatHistory write must include canonicalPetId');
  assert.ok(fnSrc.includes('role: "model",\n          text: replyText,\n          petId: canonicalPetId,'), 'model chatHistory write must include canonicalPetId');

  // Verify daily turn limit remains hero-wide (keyed by hero dailyUsage/{day}, no petId filter)
  const dailyTurnSection = fnSrc.slice(fnSrc.indexOf('const usageRef ='), fnSrc.indexOf('const historyPromise ='));
  assert.ok(dailyTurnSection.includes('.collection("dailyUsage").doc(dailyTurnsDayKey('), 'daily turn limit must use hero-wide dailyUsage/{day} counter');
  assert.ok(!dailyTurnSection.includes('petId'), 'daily turn limit must remain hero-wide across all pets');

  // Verify firestore.indexes.json has (petId ASC, createdAt DESC) on chatHistory
  const indexesJson = JSON.parse(readFileSync('firestore.indexes.json', 'utf8'));
  const chatIndex = (indexesJson.indexes || []).find((idx) =>
    idx.collectionGroup === 'chatHistory' &&
    idx.queryScope === 'COLLECTION' &&
    idx.fields?.length === 2 &&
    idx.fields[0].fieldPath === 'petId' && idx.fields[0].order === 'ASCENDING' &&
    idx.fields[1].fieldPath === 'createdAt' && idx.fields[1].order === 'DESCENDING'
  );
  assert.ok(chatIndex, 'firestore.indexes.json must define (petId ASC, createdAt DESC) index on chatHistory');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All shared pet persona & unified chat adapter checks passed!');
process.exit(0);
