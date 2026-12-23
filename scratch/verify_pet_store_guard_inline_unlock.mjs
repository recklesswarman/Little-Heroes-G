// Regression test: Store guard on setActivePet + inline Habit Coin unlock
// on PetSanctuaryView Roster drawer.
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-guard-'));

const stubs = {
  'firebase-config.js': `export const app = {}; export const auth = null; export const db = {}; export const functions = null; export const googleProvider = null; export const isFirebaseAvailable = true; export const firestoreDatabaseId = ''; export const firebaseConfig = {}; export const ensureAuthReady = async () => null;`,
  'firestore.js': `export const deleteField = () => ({__op:'delete'}); export const arrayRemove = () => ({}); export const arrayUnion = () => ({}); export const serverTimestamp = () => new Date().toISOString(); export const increment = (n) => n; export const doc = () => ({}); export const collection = () => ({}); export const getFirestore = () => ({}); export const setDoc = async () => {}; export const updateDoc = async () => {}; export const getDoc = async () => ({exists:()=>false,data:()=>null}); export const onSnapshot = () => () => {};`,
  'sound.js': `export const soundCalls = []; export const Sound = new Proxy({}, { get: (_, prop) => (...args) => { soundCalls.push(String(prop)); } }); export function initTactileSoundEngine() {}`,
  'confetti.js': `export default function confetti() {}`,
  'voice.js': `export const COMPANION_VOICE_PROFILES = {}; export const cleanDialogueText = (t) => t; export const unlockVoiceAudio = () => {}; export const stopRex = () => {}; export const stopCompanionAudio = () => {}; export const isRexSpeaking = () => false; export const isCompanionSpeaking = () => false; export const selectPreferredVoice = () => null; export const getCompanionVoiceParams = () => ({}); export const speakCompanion = async () => {}; export const speakRex = () => {};`,
  'celebration.js': `export function triggerInteractiveCelebration() {} export function closeInteractiveCelebration() {}`,
  'firebaseai.js': `export const SPLINE_3D_PRESETS = {}; export const firebaseAI = {}; export const THREE_D_ASSETS = []; export const getThreeDAssetsByCategory = () => []; export const matchBestThreeDAsset = () => null;`,
  'sanctuary-canvas.js': `export class PetSanctuaryCanvas { constructor() {} destroy() {} triggerInteraction() {} }`,
  'entry.js': `
    import { store, PET_PRICE_COINS } from '${REPO}/src/state/store.js';
    import { renderPetSanctuaryView } from '${REPO}/src/views/PetSanctuaryView.js';
    import { soundCalls } from './sound.js';
    export { store, PET_PRICE_COINS, renderPetSanctuaryView, soundCalls };
  `,
};

for (const [f, c] of Object.entries(stubs)) fs.writeFileSync(path.join(TMP, f), c);

const map = [
  [/config\/firebase\.js$/, 'firebase-config.js'],
  [/^firebase\/firestore$/, 'firestore.js'],
  [/audio\/(?:sfx|soundFacade)\.js$/, 'sound.js'],
  [/^canvas-confetti$/, 'confetti.js'],
  [/services\/voiceService\.js$/, 'voice.js'],
  [/InteractiveCelebrationOverlay\.js$/, 'celebration.js'],
  [/firebaseAILogicService\.js$/, 'firebaseai.js'],
  [/PetSanctuaryCanvas\.js$/, 'sanctuary-canvas.js'],
];

await esbuild.build({
  entryPoints: [path.join(TMP, 'entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'App',
  platform: 'browser',
  logLevel: 'error',
  outfile: path.join(TMP, 'bundle.js'),
  plugins: [
    {
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          for (const [re, f] of map) if (re.test(a.path)) return { path: path.join(TMP, f) };
          return null;
        });
      },
    },
  ],
});

const bundle = fs.readFileSync(path.join(TMP, 'bundle.js'), 'utf8');
const m = new Map();
const noop = () => {};
const ls = {
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k),
  clear: () => m.clear(),
  key: (i) => [...m.keys()][i] ?? null,
  get length() {
    return m.size;
  },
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
  CustomEvent: class {
    constructor(t, o) {
      this.type = t;
      this.detail = o?.detail;
    }
  },
  fetch: async () => {
    throw new Error('offline');
  },
};
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.self = ctx;
ctx.crypto = globalThis.crypto;
vm.createContext(ctx);
vm.runInContext(bundle, ctx);

const { store, PET_PRICE_COINS, renderPetSanctuaryView, soundCalls } = ctx.App;
store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ PASS: ${name}`);
  } else {
    failed++;
    console.log(`  ❌ FAIL: ${name} ${detail}`);
  }
}

console.log('🛡️ --- Verifying Pet Store Guard & Inline Habit Coin Unlock --- 🛡️');

// Reset hero to only own pet '1' with 100 coins
const state = store.getState();
state.selectedHero.unlockedPetIds = ['1'];
state.selectedHero.activePetId = '1';
state.selectedHero.coins = 100;
const matchingHero = state.heroes.find((h) => h.id === state.selectedHero.id);
if (matchingHero) {
  matchingHero.unlockedPetIds = ['1'];
  matchingHero.activePetId = '1';
  matchingHero.coins = 100;
}

// 1. isPetUnlocked normalization
check('isPetUnlocked returns true for owned pet string ID', store.isPetUnlocked('1') === true);
check('isPetUnlocked returns true for owned pet numeric ID', store.isPetUnlocked(1) === true);
check('isPetUnlocked returns false for locked pet ID', store.isPetUnlocked('7') === false);
check('isPetUnlocked returns false for null/undefined/empty', !store.isPetUnlocked(null) && !store.isPetUnlocked(undefined) && !store.isPetUnlocked(''));

// 2. setActivePet rejects unowned companion
soundCalls.length = 0;
const equipLockedResult = store.setActivePet('7');
check('setActivePet(unownedId) returns false', equipLockedResult === false);
check('setActivePet(unownedId) plays Sound.hit()', soundCalls.includes('hit'));
check('setActivePet(unownedId) does not change activePetId', String(store.getState().selectedHero.activePetId) === '1');
check('setActivePet(unownedId) does not mutate unlockedPetIds', store.getState().selectedHero.unlockedPetIds.length === 1 && !store.isPetUnlocked('7'));

// 3. PetSanctuaryView Roster drawer shows coin balance, SELECT only for owned inactive, UNLOCK for locked
state.selectedHero.unlockedPetIds = ['1', '2'];
if (matchingHero) matchingHero.unlockedPetIds = ['1', '2'];
store.openSanctuaryDrawer('roster');
const sanctuaryHtml = renderPetSanctuaryView();
check('Sanctuary Roster drawer displays hero Habit Coin balance pill', sanctuaryHtml.includes('sanctuary-roster-coin-balance') && sanctuaryHtml.includes('100 Coins'));
const selectMatches = sanctuaryHtml.match(/class="switch-pet-btn[^"]*"\s+data-pet-id="(\d+)"/g) || [];
check('Sanctuary Roster drawer renders SELECT only for owned inactive pet (pet 2)', selectMatches.length === 1 && selectMatches[0].includes('data-pet-id="2"'), `(got ${selectMatches.length})`);
check('Sanctuary Roster drawer renders disabled shortage button for locked pets when coins < 150', sanctuaryHtml.includes('unlock-sanctuary-pet-btn') && sanctuaryHtml.includes('Need 50 more 🪙') && /disabled[^>]*class="unlock-sanctuary-pet-btn|class="unlock-sanctuary-pet-btn[^"]*"[^>]*disabled/.test(sanctuaryHtml));
state.selectedHero.coins = 200;
if (matchingHero) matchingHero.coins = 200;
const affordableSanctuaryHtml = renderPetSanctuaryView();
check('Sanctuary Roster drawer renders enabled UNLOCK 150 button when coins >= 150', affordableSanctuaryHtml.includes('unlock-sanctuary-pet-btn') && affordableSanctuaryHtml.includes(`UNLOCK ${PET_PRICE_COINS} 🪙`));
state.selectedHero.coins = 100;
if (matchingHero) matchingHero.coins = 100;

// 5. buyPet with insufficient coins keeps pet locked and shows insufficient-coins modal
const buyFail = store.buyPet('7');
check('buyPet with < 150 coins returns false', buyFail === false);
check('buyPet with < 150 coins keeps pet locked', !store.isPetUnlocked('7'));
check('buyPet with < 150 coins keeps activePetId unchanged', String(store.getState().selectedHero.activePetId) === '1');
check('buyPet with < 150 coins shows insufficient-coins feedback notice and leaves rewardModal null', store.getState().rewardModal === null && Boolean(store.getState().feedbackNotice) && String(store.getState().feedbackNotice?.title || '').includes('Need More Habit Coins'));

// 6. buyPet with >= 150 coins deducts 150 coins, unlocks, and equips
state.selectedHero.coins = 200;
if (matchingHero) matchingHero.coins = 200;
const buySuccess = store.buyPet('7');
check('buyPet with >= 150 coins returns true', buySuccess === true);
check('buyPet deducts 150 Habit Coins (200 -> 50)', store.getState().selectedHero.coins === 50, `(coins=${store.getState().selectedHero.coins})`);
check('buyPet adds pet to unlockedPetIds', store.isPetUnlocked('7') === true);
check('buyPet equips unlocked pet immediately', String(store.getState().selectedHero.activePetId) === '7');

// 6. PetSanctuaryView Roster drawer now shows newly unlocked pet 7 as ACTIVE and updates balance
store.openSanctuaryDrawer('roster');
const unlockedSanctuaryHtml = renderPetSanctuaryView();
const postUnlockSelectMatches = unlockedSanctuaryHtml.match(/class="switch-pet-btn[^"]*"\s+data-pet-id="(\d+)"/g) || [];
check('Sanctuary Roster drawer updates Habit Coin balance to 50 Coins after unlock', unlockedSanctuaryHtml.includes('sanctuary-roster-coin-balance') && unlockedSanctuaryHtml.includes('50 Coins'));
check('Sanctuary Roster drawer removes UNLOCK button for newly unlocked pet 7', !/unlock-sanctuary-pet-btn[^>]*data-pet-id="7"/.test(unlockedSanctuaryHtml));
check('Sanctuary Roster drawer shows ACTIVE badge and SELECT for owned inactive pets (1 and 2)', unlockedSanctuaryHtml.includes('<span>ACTIVE</span>') && postUnlockSelectMatches.length === 2 && postUnlockSelectMatches.some((m) => m.includes('data-pet-id="1"')) && postUnlockSelectMatches.some((m) => m.includes('data-pet-id="2"')), `(got ${postUnlockSelectMatches.length})`);

// 8. Starter pet selection via choosePet continues to unlock and equip
const newHero = store.addHero({ name: 'StarterKid' });
store.switchHero(newHero.id);
check('New hero starts with no unlocked pets', (store.getState().selectedHero.unlockedPetIds || []).length === 0);
store.choosePet('4', 'starter');
check('choosePet unlocks chosen starter pet', store.isPetUnlocked('4') === true);
check('choosePet equips chosen starter pet', String(store.getState().selectedHero.activePetId) === '4');

fs.rmSync(TMP, { recursive: true, force: true });

if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All Pet Store Guard & Inline Unlock checks passed!');
