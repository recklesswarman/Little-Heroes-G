// Regression test: per-hero journey records with active-hero mirrors.
// Proves that two siblings on the same device keep independent adventure map
// progress (shrines, parent chests, custom landmarks, season/time/lullaby/toybox),
// Hero HQ settings/furniture, pet expeditions/artifacts, learning mastery,
// movement stats, trophies, view rendering, legacy migration, and cloud merges.
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-isolation-'));

const stubs = {
  'firebase-config.js': `export const app = {}; export const auth = null; export const db = {}; export const storage = null; export const isStorageAvailable = false; export const functions = null; export const googleProvider = null; export const isFirebaseAvailable = true; export const firestoreDatabaseId = ''; export const firebaseConfig = {}; export const ensureAuthReady = async () => null; export const getFirebaseFunctions = async () => null; export const getFirebaseStorage = async () => null;`,
  'firestore.js': `export const deleteField = () => ({__op:'delete'}); export const arrayRemove = () => ({}); export const arrayUnion = () => ({}); export const serverTimestamp = () => new Date().toISOString(); export const increment = (n) => n; export const doc = () => ({}); export const collection = () => ({}); export const getFirestore = () => ({}); export const setDoc = async () => {}; export const updateDoc = async () => {}; export const getDoc = async () => ({exists:()=>false,data:()=>null}); export const onSnapshot = () => () => {};`,
  'functions.js': `export const getFunctions = () => ({}); export const httpsCallable = () => async () => ({ data: {} });`,
  'storage.js': `export const ref = () => ({}); export const uploadBytes = async () => ({}); export const uploadBytesResumable = () => ({ on: () => {} }); export const uploadString = async () => ({}); export const getDownloadURL = async () => ''; export const getMetadata = async () => ({}); export const deleteObject = async () => {}; export const listAll = async () => ({ items: [] });`,
  'sound.js': `export const Sound = new Proxy({}, { get: () => () => {} }); export function initTactileSoundEngine() {}`,
  'confetti.js': `export default function confetti() {}`,
  'voice.js': `export const COMPANION_VOICE_PROFILES = {}; export const cleanDialogueText = (t) => t; export const unlockVoiceAudio = () => {}; export const warmUpVoiceEngine = () => {}; export const prewarmPhrasesAudio = () => {}; export const stopRex = () => {}; export const stopCompanionAudio = () => {}; export const isRexSpeaking = () => false; export const isCompanionSpeaking = () => false; export const selectPreferredVoice = () => null; export const getCompanionVoiceParams = () => ({}); export const speakCompanion = async () => {}; export const speakRex = async () => {};`,
  'celebration.js': `export function triggerInteractiveCelebration() {} export function closeInteractiveCelebration() {}`,
  'firebaseai.js': `export const SPLINE_3D_PRESETS = {}; export const firebaseAI = {}; export const THREE_D_ASSETS = []; export const getThreeDAssetsByCategory = () => []; export const matchBestThreeDAsset = () => null;`,
  'entry.js': `
    import { registerCatalog } from '${REPO}/src/state/storeCatalogs.js';
    import * as heroHQMod from '${REPO}/src/data/heroHQData.js';
    import * as worldMapMod from '${REPO}/src/data/worldMapData.js';
    import * as petExpeditionsMod from '${REPO}/src/data/petExpeditionsData.js';
    import * as learningGamesMod from '${REPO}/src/data/learningGamesData.js';
    import * as adaptiveMasteryMod from '${REPO}/src/services/adaptiveMasteryEngine.js';
    import * as movementRoutinesMod from '${REPO}/src/data/movementRoutinesData.js';
    import * as hygieneBossesMod from '${REPO}/src/data/hygieneBossesData.js';
    import * as bedtimeStoryMod from '${REPO}/src/data/bedtimeStoryData.js';
    import * as cloudHydrationMod from '${REPO}/src/state/workflows/cloudHydration.js';
    import * as adventureGameWorkflowMod from '${REPO}/src/state/workflows/adventureGameWorkflow.js';
    import * as movementWorkflowMod from '${REPO}/src/state/workflows/movementWorkflow.js';
    import * as petSanctuaryWorkflowMod from '${REPO}/src/state/workflows/petSanctuaryWorkflow.js';
    registerCatalog('heroHQ', heroHQMod);
    registerCatalog('worldMap', worldMapMod);
    registerCatalog('petExpeditions', petExpeditionsMod);
    registerCatalog('learningGames', learningGamesMod);
    registerCatalog('adaptiveMastery', adaptiveMasteryMod);
    registerCatalog('movementRoutines', movementRoutinesMod);
    registerCatalog('hygieneBosses', hygieneBossesMod);
    registerCatalog('bedtimeStory', bedtimeStoryMod);
    registerCatalog('cloudHydration', cloudHydrationMod);
    registerCatalog('adventureGameWorkflow', adventureGameWorkflowMod);
    registerCatalog('movementWorkflow', movementWorkflowMod);
    registerCatalog('petSanctuaryWorkflow', petSanctuaryWorkflowMod);
    import { store } from '${REPO}/src/state/store.js';
    import { getTrophiesForDisplay, FURNITURE_ITEMS } from '${REPO}/src/data/heroHQData.js';
    import { SECRET_SHRINES } from '${REPO}/src/data/worldMapData.js';
    import { renderDashboardView } from '${REPO}/src/views/DashboardView.js';
    import { renderHeroHQView } from '${REPO}/src/views/HeroHQView.js';
    import { renderWorldAdventureMapView } from '${REPO}/src/views/WorldAdventureMapView.js';
    import { renderDancePartyView } from '${REPO}/src/views/DancePartyView.js';
    export {
      store,
      getTrophiesForDisplay,
      FURNITURE_ITEMS,
      SECRET_SHRINES,
      renderDashboardView,
      renderHeroHQView,
      renderWorldAdventureMapView,
      renderDancePartyView
    };
  `,
};
for (const [f, c] of Object.entries(stubs)) fs.writeFileSync(path.join(TMP, f), c);
const map = [
  [/config\/firebase\.js$/, 'firebase-config.js'],
  [/^firebase\/firestore$/, 'firestore.js'],
  [/^firebase\/functions$/, 'functions.js'],
  [/^firebase\/storage$/, 'storage.js'],
  [/audio\/sfx\.js$/, 'sound.js'],
  [/^canvas-confetti$/, 'confetti.js'],
  [/services\/voiceService\.js$/, 'voice.js'],
  [/InteractiveCelebrationOverlay\.js$/, 'celebration.js'],
  [/firebaseAILogicService\.js$/, 'firebaseai.js'],
];
await esbuild.build({
  entryPoints: [path.join(TMP, 'entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'Device',
  platform: 'browser',
  define: { 'import.meta.url': '"http://localhost:3000/src/views/index.js"' },
  logLevel: 'error',
  outfile: path.join(TMP, 'device.js'),
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        for (const [re, f] of map) if (re.test(a.path)) return { path: path.join(TMP, f) };
        return null;
      });
    },
  }],
});
const bundle = fs.readFileSync(path.join(TMP, 'device.js'), 'utf8');

function createDevice() {
  const m = new Map();
  const noop = () => {};
  const ls = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
  const el = new Proxy(function () {}, {
    get: (t, p) => (p === Symbol.toPrimitive ? () => '' : el),
    apply: () => el,
    set: () => true,
  });
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: noop,
    queueMicrotask,
    Promise,
    Date,
    Math,
    JSON,
    URL,
    localStorage: ls,
    sessionStorage: ls,
    navigator: { userAgent: 'node', onLine: true, vibrate: noop },
    document: el,
    requestAnimationFrame: noop,
    cancelAnimationFrame: noop,
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: noop,
    location: { href: 'http://localhost/', hostname: 'localhost', pathname: '/', search: '', hash: '' },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    fetch: async () => { throw new Error('offline'); },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.crypto = globalThis.crypto;
  vm.createContext(ctx);
  vm.runInContext(bundle, ctx);
  const dev = ctx.Device;
  dev.store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {}, hasPendingLocalChanges: () => false });
  return dev;
}

let failed = 0;
let passed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } else {
    failed++;
    console.log(`  ❌ FAIL: ${name} ${detail}`);
  }
}

console.log('🗺️ --- Verifying per-hero journey records & active-hero mirrors --- 🗺️');

const dev = createDevice();
const {
  store,
  getTrophiesForDisplay,
  FURNITURE_ITEMS,
  SECRET_SHRINES,
  renderDashboardView,
  renderHeroHQView,
  renderWorldAdventureMapView,
  renderDancePartyView,
} = dev;

const initialKeys = Object.keys(store.state).sort();
check('Object.keys(store.state) has no unexpected journey keys added', !initialKeys.includes('worldMapProgress'));

// Setup Child A (hero_1) and Child B (hero_b)
const childAId = store.getState().selectedHero.id;
store.getState().selectedHero.streak = 5;
store.getState().selectedHero.coins = 500;
store.getState().selectedHero.gameDifficulty = 'hard';
store.getState().selectedHero.activePetId = '1';
store.getState().selectedHero.unlockedPetIds = ['1', '2'];

const childB = store.addHero({ name: 'Maya', gameDifficulty: 'hard', coins: 500 });
childB.streak = 5;
store.getState().selectedHero.streak = 5;
store.getState().selectedHero.activePetId = '1';
store.getState().selectedHero.unlockedPetIds = ['1', '2'];

// Switch back to Child A and unlock full dashboard for expedition & HQ badge checks
store.switchHero(childAId);
store.completeOnboarding({ save: false });
check('Switched back to Child A', store.getState().selectedHero.id === childAId);

// Parent creates a hidden chest and custom landmark (shared household definitions)
const parentChest = store.placeParentWorldChest({
  id: 'chest_family_test',
  title: 'Family Dragon Vault',
  rewardCoins: 80,
  rewardSparks: 30,
  requiredStreak: 3,
});
const customLandmark = store.addCustomWorldLandmark({
  id: 'landmark_family_test',
  name: 'Starlight Treehouse',
  rewardCoins: 45,
  rewardSparks: 20,
});
check('Parent chest definition has no global unlocked flag', !('unlocked' in parentChest));
check('Custom landmark definition has no global claimed flag', !('claimed' in customLandmark));

// --- 1. World Adventure Map: Shrines, Chests, Landmarks, Season/Time/Lullaby/ToyBox ---
const nonSeasonalShrines = SECRET_SHRINES.filter((s) => !s.seasonId);
const targetBiomeId = nonSeasonalShrines[0].biomeId;
const biomeShrines = nonSeasonalShrines.filter((s) => s.biomeId === targetBiomeId);
biomeShrines.forEach((s) => {
  const res = store.discoverWorldSecret(s.id);
  check(`Child A discovered shrine ${s.id}`, res.success === true);
});

const coinsABeforeChest = store.getState().selectedHero.coins;
const chestResA = store.unlockParentWorldChest('chest_family_test');
check('Child A unlocked parent hidden chest', chestResA.success === true);
check('Child A received chest coins', store.getState().selectedHero.coins === coinsABeforeChest + 80);
check('Child A cannot re-unlock the same chest', store.unlockParentWorldChest('chest_family_test').success === false);

const coinsABeforeLm = store.getState().selectedHero.coins;
const lmResA = store.interactWithCustomLandmark('landmark_family_test');
check('Child A claimed custom landmark', lmResA.success === true && lmResA.alreadyClaimed === false);
check('Child A received landmark coins', store.getState().selectedHero.coins === coinsABeforeLm + 45);
const lmResA2 = store.interactWithCustomLandmark('landmark_family_test');
check('Child A second landmark interaction is alreadyClaimed', lmResA2.alreadyClaimed === true);
check('Child A landmark interaction count is 2', (Number(store.getHeroWorldMapProgress().landmarkInteractionCounts?.['landmark_family_test']) || 0) === 2);

store.setIslandSeason('winter');
store.toggleBedtimeLullaby(true);
store.recordToyBoxInteraction('apple');
store.recordToyBoxInteraction('splash');

// --- 2. Hero HQ: Theme, Night Mode, Furniture, Local Drawer UI ---
store.setHQTheme('galactic_starship');
store.toggleHQNightMode(true);
const paidItem = FURNITURE_ITEMS.find((f) => (f.costCoins || 0) > 0 && f.slot);
const unlockFurnA = store.unlockHQFurniture(paidItem.id, true);
check('Child A unlocked paid HQ furniture', unlockFurnA.success === true);
store.setHQRedecorateDrawer(true, 'bed');

// --- 3. Expeditions ---
const expStartA = store.startPetExpedition('1', 'fern_woods', 30, false);
check('Child A dispatched expedition', expStartA.success === true && store.getState().activeExpeditions.length === 1);

// --- 4. Learning Mastery ---
store.completeAdventureGame('phonics_forest', 3, 3);
check('Child A earned 3 stars in phonics_forest', store.getGameMastery('phonics_forest').stars === 3);

// --- 5. Movement Stats (including legacy record without heroId) ---
store.getState().movementSessionHistory.push({
  id: 'legacy_move_1',
  routineId: 'morning_wake_up',
  durationMinutes: 7,
  feverBursts: 1,
  timestamp: Date.now() - 10000,
});
store.completeMovementRoutine('afternoon_wiggle', 4, 4, 2);
const expAEndBefore = store.getState().activeExpeditions[0].endTime;
const moveStatsA = store.getMovementStats();
check('Child A movement stats include legacy record + own session (11 mins)', moveStatsA.totalMinutes === 11 && moveStatsA.totalSessions === 2, `(mins=${moveStatsA.totalMinutes}, sessions=${moveStatsA.totalSessions})`);

// --- 6. Trophies & Views for Child A ---
const trophiesA = getTrophiesForDisplay(store.getState());
check('Child A earns trophy_biome_cartographer', trophiesA.some((t) => t.id === 'trophy_biome_cartographer'));
check('Child A earns trophy_realm_mastermind', trophiesA.some((t) => t.id === 'trophy_realm_mastermind'));

const dashHtmlA = renderDashboardView();
check('DashboardView shows Child A active expedition', dashHtmlA.includes('Companion Pet Exploring') && dashHtmlA.includes('1 Out'));
const hqHtmlA = renderHeroHQView();
check('HeroHQView shows Child A Starlight Night badge', hqHtmlA.includes('Starlight Night'));

// =========================================================================
// SWITCH TO CHILD B
// =========================================================================
store.switchHero(childB.id);
check('Switched to Child B', store.getState().selectedHero.id === childB.id);

// Verify Child B has clean world map progress, while still seeing shared chests & landmarks
check('Child B has 0 discovered shrines', store.getHeroWorldMapProgress().discoveredSecrets.length === 0 && store.getWorldAdventureMapState().discoveredSecrets.length === 0);
check('Child B sees shared parent hidden chest', store.getWorldAdventureMapState().parentHiddenChests.some((c) => c.id === 'chest_family_test'));
check('Child B sees parent hidden chest as UNLOCKED=false', store.isParentChestUnlocked('chest_family_test') === false);
check('Child B sees shared custom landmark', store.getWorldAdventureMapState().customLandmarks.some((l) => l.id === 'landmark_family_test'));
check('Child B sees custom landmark as unclaimed', !(store.getHeroWorldMapProgress().claimedLandmarkIds || []).includes('landmark_family_test'));
check('Child B has default season/time/lullaby/toybox', store.getHeroWorldMapProgress().season === 'auto' && store.getHeroWorldMapProgress().islandTimeOverride === null && store.getHeroWorldMapProgress().bedtimeLullabyActive === false && store.getHeroWorldMapProgress().toyBoxInteractions.applesHarvested === 0);

// Child B independently unlocks the SAME parent chest and claims the SAME custom landmark
const coinsBBeforeChest = store.getState().selectedHero.coins;
const chestResB = store.unlockParentWorldChest('chest_family_test');
check('Child B can independently unlock parent chest already unlocked by Child A', chestResB.success === true);
check('Child B received chest coins independently', store.getState().selectedHero.coins === coinsBBeforeChest + 80);

const coinsBBeforeLm = store.getState().selectedHero.coins;
const lmResB = store.interactWithCustomLandmark('landmark_family_test');
check('Child B can independently claim custom landmark already claimed by Child A', lmResB.success === true && lmResB.alreadyClaimed === false);
check('Child B received landmark coins independently', store.getState().selectedHero.coins === coinsBBeforeLm + 45);
check('Child B landmark interaction count is 1', (Number(store.getHeroWorldMapProgress().landmarkInteractionCounts?.['landmark_family_test']) || 0) === 1);

// Verify Hero HQ isolation for Child B
const hqB = store.getHeroHQ();
check('Child B sees default Hero HQ theme (not Child A theme)', hqB.themeId === 'dino_treehouse');
check('Child B sees daytime mode (not Child A night mode)', hqB.isNightMode === false);
check('Child B does not inherit Child A paid furniture', !hqB.unlockedFurnitureIds.includes(paidItem.id));
check('Local redecorateDrawerOpen UI state resets on hero switch and is not persisted on hero.heroHQ', store.state.heroHQ.redecorateDrawerOpen === false && !('redecorateDrawerOpen' in store.state.selectedHero.heroHQ));

// Verify Expeditions isolation for Child B
check('Child B has 0 active expeditions', store.getState().activeExpeditions.length === 0 && store.getState().selectedHero.activeExpeditions.length === 0);
check('Child B sanctuary expedition is inactive', !store.getPetSanctuaryState().expedition?.active);
const turboB = store.applyChoreTurboBoost(15, 'Child B Chore');
check('Child B chore turbo boost does not boost Child A expedition', turboB.boostedCount === 0);

// Verify Mastery & Movement isolation for Child B
check('Child B has 0 stars in phonics_forest', store.getGameMastery('phonics_forest').stars === 0);
const moveStatsB = store.getMovementStats();
check('Child B has 0 movement minutes & 0 sessions (no legacy bleed from heroes[0])', moveStatsB.totalMinutes === 0 && moveStatsB.totalSessions === 0);

// Verify Trophies & Views for Child B
const trophiesB = getTrophiesForDisplay(store.getState());
check('Child B does NOT earn trophy_biome_cartographer', !trophiesB.some((t) => t.id === 'trophy_biome_cartographer'));
check('Child B does NOT earn trophy_realm_mastermind', !trophiesB.some((t) => t.id === 'trophy_realm_mastermind'));

const dashHtmlB = renderDashboardView();
check('DashboardView hides Child A expedition for Child B', !dashHtmlB.includes('Companion Pet Exploring'));

const hqHtmlB = renderHeroHQView();
check('HeroHQView renders cleanly for Child B', typeof hqHtmlB === 'string' && hqHtmlB.length > 100);
check('HeroHQView shows Daytime Glow badge for Child B', hqHtmlB.includes('Daytime Glow') && !hqHtmlB.includes('Starlight Night'));
store.setWorldMapTab('island');
const mapHtmlB = renderWorldAdventureMapView();
check('WorldAdventureMapView shows 0 Apples for Child B', mapHtmlB.includes('0 Apples'));
const danceHtmlB = renderDancePartyView();
check('DancePartyView renders cleanly for Child B', typeof danceHtmlB === 'string' && danceHtmlB.length > 100);

// =========================================================================
// SWITCH BACK TO CHILD A — VERIFY EVERYTHING PRESERVED
// =========================================================================
store.switchHero(childAId);
check('Child A shrines preserved after switching back', store.getHeroWorldMapProgress().discoveredSecrets.length === biomeShrines.length);
check('Child A HQ theme & night mode preserved', store.getHeroHQ().themeId === 'galactic_starship' && store.getHeroHQ().isNightMode === true);
check('Child A active expedition untouched by Child B turbo boost', store.getState().activeExpeditions.length === 1 && store.getState().activeExpeditions[0].endTime === expAEndBefore);
check('Child A sanctuary expedition restored as active', store.getPetSanctuaryState().expedition?.active === true);
check('Child A game mastery preserved', store.getGameMastery('phonics_forest').stars === 3);

// Test expeditionHistory 50-entry cap
for (let i = 0; i < 60; i++) {
  store.getState().selectedHero.expeditionHistory.push({ id: `old_exp_${i}`, claimedAt: i });
}
store.getState().selectedHero.activeExpeditions[0].endTime = Date.now() - 1000;
const claimRes = store.claimExpeditionRewards(store.getState().selectedHero.activeExpeditions[0].id);
check('Child A claimed expedition rewards', Boolean(claimRes));
check('Child A expeditionHistory capped at 50 entries', store.getState().selectedHero.expeditionHistory.length === 50 && store.getState().expeditionHistory.length === 50, `(len=${store.getState().selectedHero.expeditionHistory.length})`);

// =========================================================================
// LEGACY MIGRATION TEST (reconcileCatalogsAndHeroFields)
// =========================================================================
const siblingPaidItem = FURNITURE_ITEMS.find((f) => (f.costCoins || 0) > 0 && f.slot && f.id !== paidItem.id);
const devMig = createDevice();
const legacyState = devMig.store.state;
legacyState.heroes = [
  { id: 'hero_legacy_1', name: 'Primary', coins: 100, streak: 4 },
  { id: 'hero_legacy_2', name: 'Sibling', coins: 50, streak: 2 },
];
legacyState.selectedHero = legacyState.heroes[0];
legacyState.worldAdventureMap = {
  activeTab: 'path',
  season: 'autumn',
  discoveredSecrets: ['shrine_1'],
  parentHiddenChests: [{ id: 'legacy_chest', title: 'Old Chest', unlocked: true, requiredStreak: 1, rewardCoins: 50, rewardSparks: 10 }],
  customLandmarks: [{ id: 'legacy_lm', name: 'Old Fort', claimed: true, interactedCount: 3, rewardCoins: 30, rewardSparks: 10 }],
  islandTimeOverride: 'sunset',
  bedtimeLullabyActive: true,
  toyBoxInteractions: { applesHarvested: 4, waterfallSplashes: 2, chimesPlayed: 1 },
};
legacyState.heroHQ = {
  themeId: 'cyber_bunker',
  isNightMode: true,
  equippedFurniture: { bed: 'dino_leaf_canopy' },
  unlockedFurnitureIds: ['dino_leaf_canopy', paidItem.id, siblingPaidItem.id],
  // The old shared HQ recorded who paid for each piece.
  furnitureOwners: { [paidItem.id]: 'hero_legacy_1', [siblingPaidItem.id]: 'hero_legacy_2' },
  featuredTrophyIds: ['rookie_hero_crest'],
  redecorateDrawerOpen: false,
  redecorateActiveCategory: 'themes',
};
legacyState.activeExpeditions = [{ id: 'legacy_exp_active', petId: '1', biomeId: 'fern_woods', startTime: Date.now(), endTime: Date.now() + 60000 }];
legacyState.expeditionHistory = [{ id: 'legacy_exp_done', petId: '1', claimedAt: Date.now() - 5000 }];
legacyState.unlockedArtifacts = [{ id: 'art_legacy', name: 'Amber Fang' }];
legacyState.gameMasteryMap = { phonics_forest: { stars: 3, completedCount: 2, highScore: 3 } };

devMig.store.reconcileCatalogsAndHeroFields(legacyState);
const h0 = legacyState.heroes[0];
const h1 = legacyState.heroes[1];
check('Legacy migration transferred worldMapProgress to heroes[0]', h0.worldMapProgress.discoveredSecrets.includes('shrine_1') && h0.worldMapProgress.unlockedChestIds.includes('legacy_chest') && h0.worldMapProgress.claimedLandmarkIds.includes('legacy_lm') && h0.worldMapProgress.landmarkInteractionCounts.legacy_lm === 3 && h0.worldMapProgress.season === 'autumn');
check('Legacy migration stripped global unlocked/claimed flags from shared definitions', !('unlocked' in legacyState.worldAdventureMap.parentHiddenChests[0]) && !('claimed' in legacyState.worldAdventureMap.customLandmarks[0]));
check('Legacy migration transferred heroHQ, expeditions, artifacts, mastery to heroes[0]', h0.heroHQ.themeId === 'cyber_bunker' && h0.heroHQ.isNightMode === true && h0.activeExpeditions.length === 1 && h0.expeditionHistory.length === 1 && h0.unlockedArtifacts.length === 1 && h0.gameMasteryMap.phonics_forest.stars === 3);
check('Legacy migration gave heroes[1] clean defaults', h1.worldMapProgress.discoveredSecrets.length === 0 && h1.worldMapProgress.unlockedChestIds.length === 0 && h1.heroHQ.themeId === 'dino_treehouse' && h1.heroHQ.isNightMode === false && h1.activeExpeditions.length === 0 && Object.keys(h1.gameMasteryMap).length === 0);
check('Legacy migration keeps the furniture the sibling paid for (furnitureOwners)', h1.heroHQ.unlockedFurnitureIds.includes(siblingPaidItem.id) && !h1.heroHQ.unlockedFurnitureIds.includes(paidItem.id));
check('Legacy migration keeps every shared furniture piece on heroes[0] (no loss)', h0.heroHQ.unlockedFurnitureIds.includes(paidItem.id) && h0.heroHQ.unlockedFurnitureIds.includes(siblingPaidItem.id));

// =========================================================================
// HYDRATE FROM CLOUD CONFLICT-SAFE MERGE TEST
// =========================================================================
const devCloud = createDevice();
const sCloud = devCloud.store;
const cHeroA = sCloud.state.selectedHero.id;
const cHeroB = sCloud.addHero({ name: 'CloudSibling' });
// Device is currently on Child B with local progress
sCloud.discoverWorldSecret(nonSeasonalShrines[0].id);
sCloud.setHQTheme('cloud_citadel');
sCloud.completeAdventureGame('phonics_forest', 2, 3); // 2 stars locally

// Inbound cloud snapshot has Child A's state in legacy top-level stateSnapshot
// AND per-hero records in heroesMap where Child B has another shrine & 3 stars on math
sCloud.hydrateFromCloud({
  householdName: 'Test Family',
  syncCode: 'FAM123',
  stateSnapshot: {
    worldAdventureMap: {
      discoveredSecrets: ['shrine_should_not_overwrite_child_b'],
      parentHiddenChests: [{ id: 'cloud_parent_chest', title: 'Cloud Chest', rewardCoins: 60, rewardSparks: 20, requiredStreak: 1 }],
      customLandmarks: [],
      season: 'winter',
    },
    activeExpeditions: [{ id: 'stale_top_level_exp', petId: '1' }],
    gameMasteryMap: { phonics_forest: { stars: 3, completedCount: 9, highScore: 3 } },
  },
  heroesMap: {
    [cHeroA]: {
      id: cHeroA,
      name: 'Primary',
      worldMapProgress: { discoveredSecrets: ['shrine_child_a_only'], unlockedChestIds: ['cloud_parent_chest'], claimedLandmarkIds: [], landmarkInteractionCounts: {}, season: 'winter', islandTimeOverride: null, bedtimeLullabyActive: false, toyBoxInteractions: { applesHarvested: 5, waterfallSplashes: 0, chimesPlayed: 0 } },
      heroHQ: { themeId: 'volcano_lair', isNightMode: true, equippedFurniture: {}, unlockedFurnitureIds: ['dino_leaf_canopy'], featuredTrophyIds: ['rookie_hero_crest'] },
      activeExpeditions: [{ id: 'exp_a_cloud', petId: '1', biomeId: 'fern_woods', startTime: Date.now(), endTime: Date.now() + 60000 }],
      expeditionHistory: [],
      unlockedArtifacts: [],
      gameMasteryMap: { phonics_forest: { stars: 3, completedCount: 5, highScore: 3 } },
    },
    [cHeroB.id]: {
      id: cHeroB.id,
      name: 'CloudSibling',
      worldMapProgress: { discoveredSecrets: [nonSeasonalShrines[1]?.id || 'shrine_b_cloud'], unlockedChestIds: [], claimedLandmarkIds: [], landmarkInteractionCounts: {}, season: 'spring', islandTimeOverride: null, bedtimeLullabyActive: false, toyBoxInteractions: { applesHarvested: 2, waterfallSplashes: 0, chimesPlayed: 0 } },
      heroHQ: { themeId: 'cloud_citadel', isNightMode: false, equippedFurniture: {}, unlockedFurnitureIds: ['dino_leaf_canopy'], featuredTrophyIds: ['rookie_hero_crest'] },
      activeExpeditions: [],
      expeditionHistory: [],
      unlockedArtifacts: [],
      gameMasteryMap: { math_mountain: { stars: 3, completedCount: 1, highScore: 3 } },
    },
  },
});

check('hydrateFromCloud keeps Child B active on this device', sCloud.state.selectedHero.id === cHeroB.id);
check('hydrateFromCloud did NOT leak Child A shrine or stale stateSnapshot into Child B', !sCloud.getHeroWorldMapProgress().discoveredSecrets.includes('shrine_child_a_only') && !sCloud.getHeroWorldMapProgress().discoveredSecrets.includes('shrine_should_not_overwrite_child_b'));
check('hydrateFromCloud unioned Child B local + cloud shrines', sCloud.getHeroWorldMapProgress().discoveredSecrets.includes(nonSeasonalShrines[0].id) && sCloud.getHeroWorldMapProgress().discoveredSecrets.includes(nonSeasonalShrines[1]?.id || 'shrine_b_cloud'));
check('hydrateFromCloud merged Child B local + cloud gameMasteryMap without leaking Child A 3-star phonics', sCloud.getGameMastery('phonics_forest').stars === 2 && sCloud.getGameMastery('math_mountain').stars === 3);
check('hydrateFromCloud did NOT leak Child A active expedition into Child B mirror', sCloud.state.activeExpeditions.length === 0);
check('hydrateFromCloud synced shared parent chest definition without leaking Child A unlock', sCloud.getWorldAdventureMapState().parentHiddenChests.some((c) => c.id === 'cloud_parent_chest') && sCloud.isParentChestUnlocked('cloud_parent_chest') === false);

// =========================================================================
// OLD CLOUD SCHEMA (shared top-level HQ, no per-hero HQ) ON A FRESH DEVICE
// =========================================================================
const devOld = createDevice();
const sOld = devOld.store;
const oHeroA = sOld.state.selectedHero.id;
const oHeroB = sOld.addHero({ name: 'OldCloudSibling' });
sOld.switchHero(oHeroA);
const layoutItem = FURNITURE_ITEMS.find((f) => (f.costCoins || 0) > 0 && f.slot === 'bed') || paidItem;
sOld.hydrateFromCloud({
  householdName: 'Old Family',
  syncCode: 'OLD123',
  heroHQ: {
    themeId: 'cyber_bunker',
    equippedFurniture: { [layoutItem.slot]: layoutItem.id },
    unlockedFurnitureIds: ['dino_leaf_canopy', layoutItem.id, siblingPaidItem.id],
    furnitureOwners: { [layoutItem.id]: oHeroA, [siblingPaidItem.id]: oHeroB.id },
  },
  heroesMap: {
    [oHeroA]: { id: oHeroA, name: 'Primary' },
    [oHeroB.id]: { id: oHeroB.id, name: 'OldCloudSibling' },
  },
});
const oA = sOld.state.heroes.find((h) => h.id === oHeroA);
const oB = sOld.state.heroes.find((h) => h.id === oHeroB.id);
check('Old cloud HQ arrangement reaches heroes[0] (starter defaults do not hide it)', oA.heroHQ.equippedFurniture[layoutItem.slot] === layoutItem.id, `(got ${oA.heroHQ.equippedFurniture[layoutItem.slot]})`);
check('Old cloud HQ: sibling keeps the furniture it paid for', oB.heroHQ.unlockedFurnitureIds.includes(siblingPaidItem.id) && !oB.heroHQ.unlockedFurnitureIds.includes(layoutItem.id));

const finalKeys = Object.keys(store.state).sort();
const addedKeys = finalKeys.filter((k) => !initialKeys.includes(k));
const removedKeys = initialKeys.filter((k) => !finalKeys.includes(k));
check('Object.keys(store.state) has no removed keys and no leaked journey keys', removedKeys.length === 0 && !addedKeys.includes('worldMapProgress'), `(added=${JSON.stringify(addedKeys)}, removed=${JSON.stringify(removedKeys)})`);

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed) {
  process.exit(1);
}
console.log('✅ ALL PER-HERO JOURNEY ISOLATION CHECKS PASSED');
process.exit(0);
