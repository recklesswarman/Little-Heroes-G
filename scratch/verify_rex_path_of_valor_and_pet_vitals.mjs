// Regression test: live Path of Valor progress, per-hero pet vitals/levels,
// /api/rex/agent quest & pet tools, DashboardView proactive check-ins, and AGY alignment.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import {
  REX_TOOL_DECLARATIONS,
  sanitizeAgentContext,
  runRexTool,
  runRexAgentTurn,
  buildRexAgentSystemPrompt,
  createRexAgentHandler
} from '../server/rexAgentService.js';
import { PATH_OF_VALOR_WAYPOINTS } from '../src/data/worldMapData.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rex-pov-vitals-'));

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🦖 --- Verifying Rex Path of Valor progress, pet vitals & proactive check-ins --- 🦖');

const stubs = {
  'firebase-app.js': `export const getApp = () => ({});`,
  'firebase-functions.js': `export const getFunctions = () => ({}); export const httpsCallable = () => async () => ({ data: {} });`,
  'firebase-auth.js': `export const signInAnonymously = async () => ({});`,
  'firebase-config.js': `export const app = {}; export const auth = null; export const db = {}; export const functions = {}; export const googleProvider = null; export const isFirebaseAvailable = true; export const firestoreDatabaseId = ''; export const firebaseConfig = {}; export const ensureAuthReady = async () => null;`,
  'firestore.js': `export const deleteField = () => ({__op:'delete'}); export const arrayRemove = () => ({}); export const arrayUnion = () => ({}); export const serverTimestamp = () => new Date().toISOString(); export const increment = (n) => n; export const doc = () => ({}); export const collection = () => ({}); export const getFirestore = () => ({}); export const setDoc = async () => {}; export const updateDoc = async () => {}; export const getDoc = async () => ({exists:()=>false,data:()=>null}); export const onSnapshot = () => () => {};`,
  'sound.js': `export const Sound = new Proxy({}, { get: () => () => {} }); export function initTactileSoundEngine() {}`,
  'confetti.js': `export default function confetti() {}`,
  'voice.js': `export const COMPANION_VOICE_PROFILES = {}; export const cleanDialogueText = (t) => t; export const unlockVoiceAudio = () => {}; export const warmUpVoiceEngine = () => {}; export const prewarmPhrasesAudio = async () => {}; export const stopRex = () => {}; export const stopCompanionAudio = () => {}; export const isRexSpeaking = () => false; export const isCompanionSpeaking = () => false; export const selectPreferredVoice = () => null; export const getCompanionVoiceParams = () => ({}); export const speakCompanion = async () => {}; export const speakRex = () => {};`,
  'celebration.js': `export function triggerInteractiveCelebration() {} export function closeInteractiveCelebration() {}`,
  'firebaseai.js': `export const SPLINE_3D_PRESETS = {}; export const firebaseAI = {}; export const THREE_D_ASSETS = []; export const getThreeDAssetsByCategory = () => []; export const matchBestThreeDAsset = () => null;`,
  'cloud-functions.js': `export const cloudFunctionsService = { chatWithPet: async () => ({}), verifyChoreSubmission: async () => ({}), getParentInsights: async () => ({}), updateCompanionSettings: async () => ({}), generateDailyMicroQuests: async () => ({ success: true, quests: [] }) }; export const cloudFunctions = cloudFunctionsService;`,
  'chore-photo-modal.js': `export const chorePhotoProofModal = { open: () => {} };`,
  'family-calendar.js': `export const getLastCalendarPlan = () => null;`,
  'entry.js': `
    import { store } from '${REPO}/src/state/store.js';
    import { buildAppState } from '${REPO}/src/services/heroAgentService.js';
    import { askRexAgent, resetRexAgentHistory } from '${REPO}/src/services/rexAgentClient.js';
    import { buildProactiveCheckinPayload } from '${REPO}/src/views/DashboardView.js';
    export { store, buildAppState, askRexAgent, resetRexAgentHistory, buildProactiveCheckinPayload };
  `,
};

for (const [f, c] of Object.entries(stubs)) fs.writeFileSync(path.join(TMP, f), c);

const stubMap = [
  [/^firebase\/app$/, 'firebase-app.js'],
  [/^firebase\/functions$/, 'firebase-functions.js'],
  [/^firebase\/auth$/, 'firebase-auth.js'],
  [/^firebase\/firestore$/, 'firestore.js'],
  [/config\/firebase\.js$/, 'firebase-config.js'],
  [/audio\/sfx\.js$/, 'sound.js'],
  [/^canvas-confetti$/, 'confetti.js'],
  [/services\/voiceService\.js$/, 'voice.js'],
  [/InteractiveCelebrationOverlay\.js$/, 'celebration.js'],
  [/firebaseAILogicService\.js$/, 'firebaseai.js'],
  [/services\/cloudFunctionsService\.js$/, 'cloud-functions.js'],
  [/components\/ChorePhotoProofModal\.js$/, 'chore-photo-modal.js'],
  [/services\/familyCalendarService\.js$/, 'family-calendar.js'],
];

await esbuild.build({
  entryPoints: [path.join(TMP, 'entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'App',
  platform: 'browser',
  logLevel: 'error',
  outfile: path.join(TMP, 'bundle.js'),
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        for (const [re, f] of stubMap) if (re.test(a.path)) return { path: path.join(TMP, f) };
        return null;
      });
    }
  }],
});

const bundle = fs.readFileSync(path.join(TMP, 'bundle.js'), 'utf8');
const mem = new Map();
const noop = () => {};
const ls = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; }
};
const el = new Proxy(function () {}, { get: (t, p) => (p === Symbol.toPrimitive ? () => '' : el), apply: () => el, set: () => true });
const ctx = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
  queueMicrotask, Promise, Date, Math, JSON, URL, AbortSignal,
  localStorage: ls, sessionStorage: ls,
  navigator: { userAgent: 'node', onLine: true, vibrate: noop },
  document: el, requestAnimationFrame: noop, cancelAnimationFrame: noop,
  addEventListener: noop, removeEventListener: noop, dispatchEvent: noop,
  location: { href: 'http://localhost:5173/', hostname: 'localhost', port: '5173', pathname: '/', search: '', hash: '' },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
  fetch: async () => { throw new Error('offline'); }
};
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.self = ctx;
ctx.crypto = globalThis.crypto;
vm.createContext(ctx);
vm.runInContext(bundle, ctx);

const { store, buildAppState, askRexAgent, resetRexAgentHistory, buildProactiveCheckinPayload } = ctx.App;
store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });

const todayStr = new Date().toDateString();
const yesterdayDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
const yesterdayStr = yesterdayDate.toDateString();

// Setup Hero A (hero_1) and Hero B (added hero) who both share pet id '2'
const PET_ID = '2';
const heroA = store.getState().selectedHero;
const heroAId = heroA.id;
heroA.name = 'Mia';
heroA.activePetId = PET_ID;
heroA.unlockedPetIds = [PET_ID];
heroA.lastBrushedMorning = todayStr;
heroA.lastBrushedEvening = null;
heroA.dentalBadges = ['enamel_guardian', 'morning_sparkle'];
heroA.dentalBattleHistory = [{ bossId: 'sugar_gremlin', outcome: 'victory', timestamp: Date.now() }];
store.addPetTrainingXp(PET_ID, 250);
store.feedPet(PET_ID);
// Hero A completes first 2 Path of Valor waypoints today
store.completeWaypointChore('wp_wake_up');
store.completeWaypointChore('wp_morning_teeth');
const heroAPetLevel = store.getPetLevel(PET_ID);
const heroAPetStats = { ...store.getPetStats(PET_ID) };

// Add Hero B and give them distinct pet stats, level, brushing dates, and every waypoint completed
const heroB = store.addHero({ name: 'Leo' });
const heroBSelected = store.getState().selectedHero;
heroBSelected.activePetId = PET_ID;
heroBSelected.unlockedPetIds = [PET_ID];
heroBSelected.lastBrushedMorning = yesterdayStr;
heroBSelected.lastBrushedEvening = yesterdayStr;
heroBSelected.dentalBadges = ['enamel_guardian'];
heroBSelected.dentalBattleHistory = [];

// Complete every waypoint on Hero B's own map today. The list is built from the
// child's chores (store.getDynamicWaypoints), so its length depends on the day.
const heroBWaypoints = store.getDynamicWaypoints(heroB.id);
for (const wp of heroBWaypoints) {
  assert.equal(store.completeWaypointChore(wp.id).success, true, `${wp.id} must be completable`);
}
const heroBPetStats = { ...store.getPetStats(PET_ID) };
const heroBPetLevel = store.getPetLevel(PET_ID);

// Switch back to Hero A so Hero B is NOT the selected hero
store.switchHero(heroAId);
const heroAWaypoints = store.getDynamicWaypoints(heroAId);
assert.ok(heroAWaypoints.length > 2 && heroBWaypoints.length > 2, 'both heroes have waypoints today');

await check('buildAppState derives live Path of Valor progress and per-hero pet vitals for selected hero', () => {
  const snapA = buildAppState(heroAId);
  assert.equal(snapA.hero.id, heroAId);
  assert.equal(snapA.questProgress.totalWaypoints, heroAWaypoints.length);
  assert.equal(snapA.questProgress.completedWaypointCount, 2);
  assert.deepEqual(Array.from(snapA.questProgress.completedQuestIds), ['wp_wake_up', 'wp_morning_teeth']);
  assert.equal(snapA.questProgress.currentWaypointId, 'wp_hydration');
  assert.equal(snapA.questProgress.currentWaypointTitle, 'Dragon Sip Hydration');
  assert.equal(snapA.questProgress.nextQuestTitle, 'Dragon Sip Hydration');
  assert.ok(snapA.questProgress.nextQuestDescription && snapA.questProgress.nextQuestDescription.includes('freshwater'));
  assert.equal(snapA.activePet.level, heroAPetLevel);
  assert.ok(snapA.activePet.level > 1, `expected heroA pet level > 1, got ${snapA.activePet.level}`);
  assert.equal(snapA.petVitals.hunger, heroAPetStats.hunger);
  assert.equal(snapA.dentalHabits.lastBrushedMorning, todayStr);
  assert.equal(snapA.dentalHabits.lastBrushedEvening, null);
  assert.deepEqual(Array.from(snapA.dentalHabits.dentalBadges), ['enamel_guardian', 'morning_sparkle']);
  assert.equal(snapA.dentalBattleHistory.length, 1);
});

await check('buildAppState isolates non-selected hero (heroId !== selectedHero.id) and handles every waypoint done', () => {
  // Currently Hero A is selected, but we ask for Hero B's snapshot
  const snapB = buildAppState(heroB.id);
  assert.equal(snapB.hero.id, heroB.id);
  assert.equal(snapB.hero.name, 'Leo');
  assert.equal(snapB.questProgress.totalWaypoints, heroBWaypoints.length);
  assert.equal(snapB.questProgress.completedWaypointCount, heroBWaypoints.length);
  assert.equal(snapB.questProgress.completedQuestIds.length, heroBWaypoints.length);
  assert.equal(snapB.questProgress.currentWaypointId, null);
  assert.equal(snapB.questProgress.currentWaypointTitle, null);
  assert.equal(snapB.questProgress.nextQuestTitle, null);
  assert.equal(snapB.questProgress.nextQuestDescription, null);
  // Pet stats & level must come from Hero B, NOT Hero A
  assert.equal(snapB.activePet.level, heroBPetLevel);
  assert.notEqual(snapB.activePet.level, heroAPetLevel);
  assert.equal(snapB.petVitals.hunger, heroBPetStats.hunger);
  assert.notEqual(snapB.petVitals.hunger, heroAPetStats.hunger);
  // Dental fields must come from Hero B, NOT Hero A or top-level state
  assert.equal(snapB.dentalHabits.lastBrushedMorning, yesterdayStr);
  assert.equal(snapB.dentalHabits.lastBrushedEvening, yesterdayStr);
  assert.deepEqual(Array.from(snapB.dentalHabits.dentalBadges), ['enamel_guardian']);
  assert.equal(snapB.dentalBattleHistory.length, 0);
});

await check('askRexAgent forwards questProgress and petVitals in appState to /api/rex/agent', async () => {
  resetRexAgentHistory();
  const snapA = buildAppState(heroAId);
  let capturedBody = null;
  const fetchImpl = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ reply: 'Roar! Next up is Dragon Sip Hydration!' })
    };
  };
  const res = await askRexAgent({
    message: 'What is my next quest?',
    hero: store.getSelectedHero(),
    petId: PET_ID,
    childName: 'Mia',
    appState: snapA,
    fetchImpl
  });
  assert.ok(res && res.reply);
  assert.ok(capturedBody.appState.questProgress, 'appState.questProgress must be forwarded');
  assert.ok(capturedBody.appState.petVitals, 'appState.petVitals must be forwarded');
  assert.equal(capturedBody.appState.questProgress.currentWaypointId, 'wp_hydration');
  assert.equal(capturedBody.appState.questProgress.completedWaypointCount, 2);
  assert.equal(capturedBody.appState.petVitals.hunger, heroAPetStats.hunger);
});

await check('server/rexAgentService embeds questProgress & petVitals in round-0 (1 call) and handles older clients safely', async () => {
  const names = REX_TOOL_DECLARATIONS.map((d) => d.name);
  assert.deepEqual(names, ['mark_chore_done', 'ask_for_reward', 'open_screen']);
  assert.ok(!names.includes('get_quest_progress'));
  assert.ok(!names.includes('get_pet_vitals'));

  const prompt = buildRexAgentSystemPrompt('You are Rex.');
  assert.match(prompt, /Path of Valor quest progress/i);
  assert.match(prompt, /pet vitals/i);
  assert.match(prompt, /snapshot/i);
  assert.ok(!prompt.includes('get_quest_progress'), 'system prompt must not instruct calling get_quest_progress');
  assert.ok(!prompt.includes('get_pet_vitals'), 'system prompt must not instruct calling get_pet_vitals');

  // Older client omitting questProgress and petVitals
  const emptyCtx = sanitizeAgentContext({}, {});
  assert.equal(emptyCtx.questProgress.completedWaypointCount, 0);
  assert.equal(emptyCtx.questProgress.totalWaypoints, 8);
  assert.equal(emptyCtx.questProgress.currentWaypointId, null);
  assert.deepEqual(emptyCtx.questProgress.completedQuestIds, []);
  assert.equal(emptyCtx.petVitals.hunger, null);
  assert.equal(emptyCtx.petVitals.onExpedition, false);

  // Full client payload via HTTP handler: questProgress and petVitals arrive in round-0 and answer in 1 call
  const snapA = buildAppState(heroAId);
  let callCount = 0;
  const ai = {
    models: {
      generateContent: async (req) => {
        callCount++;
        const userText = req.contents.at(-1).parts[0].text;
        const jsonStart = userText.indexOf('<child_app_snapshot>');
        assert.ok(jsonStart !== -1, 'round-0 user turn must include embedded JSON snapshot');
        const embedded = JSON.parse(userText.slice(jsonStart + '<child_app_snapshot>'.length, userText.indexOf('</child_app_snapshot>')));
        assert.equal(embedded.questProgress.completedWaypointCount, 2);
        assert.equal(embedded.questProgress.totalWaypoints, heroAWaypoints.length);
        assert.equal(embedded.questProgress.currentWaypointId, 'wp_hydration');
        assert.equal(embedded.petVitals.hunger, heroAPetStats.hunger);
        assert.equal(embedded.petVitals.level, heroAPetLevel);
        assert.ok(!req.config.systemInstruction.includes('Dragon Sip Hydration'), 'snapshot titles must not enter systemInstruction');
        return { text: 'You finished 2 quests! Next is Dragon Sip Hydration, and Raptor is full and happy!' };
      }
    }
  };
  const handler = createRexAgentHandler({
    env: { GEMINI_API_KEY: 'test-key' },
    getClient: () => ai,
    verifyMember: async () => ({ ok: true, uid: 'test-valor-uid', householdCode: 'TEST1234' })
  });
  const mockRes = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({
    body: {
      message: 'How is my pet and what quest is next?',
      childName: 'Mia',
      appState: {
        hero: snapA.hero,
        activePet: snapA.activePet,
        questProgress: snapA.questProgress,
        petVitals: snapA.petVitals
      },
      agentContext: {}
    },
    headers: { 'x-forwarded-for': '10.0.0.42' },
    socket: {}
  }, mockRes);
  assert.equal(mockRes.code, 200);
  assert.equal(callCount, 1, 'quest + pet vitals data turn must finish in 1 Gemini call');
  assert.deepEqual(mockRes.body.toolsUsed, []);
  assert.match(mockRes.body.reply, /Dragon Sip Hydration/);

  // Direct runRexTool legacy fallback check with missing context fields
  assert.equal(runRexTool('get_quest_progress', {}, {}).result.totalWaypoints, 8);
  assert.equal(runRexTool('get_pet_vitals', {}, {}).result.onExpedition, false);
});

await check('DashboardView proactive payload compares brushing dates to today and counts per-hero waypoints', () => {
  // Hero A is selected: brushed morning today, did NOT brush evening, completed 2 waypoints today
  const payloadA = buildProactiveCheckinPayload(store.getState());
  assert.equal(payloadA.heroName, 'Mia');
  assert.equal(payloadA.brushedMorningToday, true);
  assert.equal(payloadA.brushedEveningToday, false);
  assert.equal(payloadA.completedQuestsCount, 2);

  // Switch to Hero B: brushed YESTERDAY (truthy string, must evaluate to false!), completed every waypoint today
  store.switchHero(heroB.id);
  const payloadB = buildProactiveCheckinPayload(store.getState());
  assert.equal(payloadB.heroName, 'Leo');
  assert.equal(payloadB.brushedMorningToday, false, 'yesterday brushing date must not count as today');
  assert.equal(payloadB.brushedEveningToday, false, 'yesterday brushing date must not count as today');
  assert.equal(payloadB.completedQuestsCount, heroBWaypoints.length);
});

await check('AGY hero_tools.py defaults totalWaypoints to 8 and quest_guide.py aligns all 8 waypoint IDs', () => {
  const heroToolsPy = fs.readFileSync(path.join(REPO, 'little-heroes-agy-service/tools/hero_tools.py'), 'utf8');
  assert.match(heroToolsPy, /quests\.get\("totalWaypoints",\s*8\)/);

  const questGuidePy = fs.readFileSync(path.join(REPO, 'little-heroes-agy-service/agents/quest_guide.py'), 'utf8');
  for (const wp of PATH_OF_VALOR_WAYPOINTS) {
    assert.ok(questGuidePy.includes(wp.id), `quest_guide.py must include waypoint ID ${wp.id}`);
  }
  assert.ok(!questGuidePy.includes('wp_morning_sun'), 'quest_guide.py must not include stale wp_morning_sun');
  assert.ok(!questGuidePy.includes('wp_starlight_bedtime'), 'quest_guide.py must not include stale wp_starlight_bedtime');
});

fs.rmSync(TMP, { recursive: true, force: true });
if (failed) {
  console.error(`\n❌ ${failed} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ ALL REX PATH OF VALOR & PET VITALS CHECKS PASSED');
process.exit(0);
