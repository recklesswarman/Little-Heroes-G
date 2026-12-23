/**
 * scratch/verify_stripped_save_balances.mjs
 *
 * Regression for a kid's balance going to 0 after the restore: a device whose saved state
 * came from ledger mode (balances left out) stamped default zeros as new changes.
 */
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stripped-save-'));

const stubs = {
  'firebase-config.js': `export const app = {}; export const auth = null; export const db = {}; export const functions = null; export const googleProvider = null; export const isFirebaseAvailable = true; export const firestoreDatabaseId = ''; export const firebaseConfig = {}; export const ensureAuthReady = async () => null;`,
  'firestore.js': `export const deleteField = () => ({__op:'delete'}); export const arrayRemove = () => ({}); export const arrayUnion = () => ({}); export const serverTimestamp = () => new Date().toISOString(); export const increment = (n) => n; export const doc = () => ({}); export const collection = () => ({}); export const getFirestore = () => ({}); export const setDoc = async () => {}; export const updateDoc = async () => {}; export const getDoc = async () => ({exists:()=>false,data:()=>null}); export const onSnapshot = () => () => {};`,
  'sound.js': `export const Sound = new Proxy({}, { get: () => () => {} }); export function initTactileSoundEngine() {}`,
  'confetti.js': `export default function confetti() {}`,
  'voice.js': `export const COMPANION_VOICE_PROFILES = {}; export const cleanDialogueText = (t) => t; export const unlockVoiceAudio = () => {}; export const stopRex = () => {}; export const stopCompanionAudio = () => {}; export const isRexSpeaking = () => false; export const isCompanionSpeaking = () => false; export const selectPreferredVoice = () => null; export const getCompanionVoiceParams = () => ({}); export const speakCompanion = async () => {};`,
  'celebration.js': `export function triggerInteractiveCelebration() {} export function closeInteractiveCelebration() {}`,
  'firebaseai.js': `export const SPLINE_3D_PRESETS = {}; export const firebaseAI = {}; export const THREE_D_ASSETS = []; export const getThreeDAssetsByCategory = () => []; export const matchBestThreeDAsset = () => null;`,
  'entry.js': `import { registerCatalog } from '${REPO}/src/state/storeCatalogs.js'; import * as cloudHydrationMod from '${REPO}/src/state/workflows/cloudHydration.js'; registerCatalog('cloudHydration', cloudHydrationMod); import { store } from '${REPO}/src/state/store.js'; export { store };`,
};
for (const [f, c] of Object.entries(stubs)) fs.writeFileSync(path.join(TMP, f), c);
const map = [[/config\/firebase\.js$/, 'firebase-config.js'], [/^firebase\/firestore$/, 'firestore.js'], [/audio\/sfx\.js$/, 'sound.js'], [/^canvas-confetti$/, 'confetti.js'], [/services\/voiceService\.js$/, 'voice.js'], [/InteractiveCelebrationOverlay\.js$/, 'celebration.js'], [/firebaseAILogicService\.js$/, 'firebaseai.js']];
await esbuild.build({
  entryPoints: [path.join(TMP, 'entry.js')], bundle: true, format: 'iife', globalName: 'Device', platform: 'browser', logLevel: 'error',
  outfile: path.join(TMP, 'device.js'),
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /.*/ }, (a) => { for (const [re, f] of map) if (re.test(a.path)) return { path: path.join(TMP, f) }; return null; }); } }],
});
const bundle = fs.readFileSync(path.join(TMP, 'device.js'), 'utf8');

const m = new Map(); const noop = () => {};
const ls = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
const el = new Proxy(function () {}, { get: (t, p) => (p === Symbol.toPrimitive ? () => '' : el), apply: () => el, set: () => true });
const ctx = { console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop, queueMicrotask, Promise, Date, Math, JSON, URL, localStorage: ls, sessionStorage: ls, navigator: { userAgent: 'node', onLine: true, vibrate: noop }, document: el, requestAnimationFrame: noop, cancelAnimationFrame: noop, addEventListener: noop, removeEventListener: noop, dispatchEvent: noop, location: { href: 'http://localhost/', hostname: 'localhost', pathname: '/', search: '', hash: '' }, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } }, fetch: async () => { throw new Error('offline'); } };
ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
ctx.crypto = globalThis.crypto; vm.createContext(ctx); vm.runInContext(bundle, ctx);
const store = ctx.Device.store;
import assert from 'node:assert/strict';

// A device that last ran while the household was on the ledger saved its state with
// the balances left out (coins, points, tokens, xp). Back in legacy mode, opening it
// must not turn those gaps into fresh-stamped zeros that beat the cloud's real values.
console.log('🧪 Running stripped-save balance suite...');
const RESTORE = Date.parse('2026-01-02T00:00:00.000Z');
const OLD = Date.parse('2026-01-01T00:00:00.000Z');
const stripped = (h) => { const c = { ...h }; delete c.coins; delete c.points; delete c.tokens; delete c.xp; delete c.sparks; delete c.evolutionSparks; return c; };
const localHero = { id: 'hero_a', name: 'Kid', level: 3, xpNext: 300, activePetId: '1', unlockedPetIds: ['1'], fieldStamps: { coins: OLD, points: OLD, tokens: OLD, xp: OLD, level: OLD } };
ls.setItem('little_heroes_adventure_master_v10', JSON.stringify({
  heroes: [stripped(localHero)],
  selectedHero: stripped(localHero),
  household: { syncCode: 'TESTCODE' }
}));
store.init();

let pushes = 0;
store.setSyncService({ pushStateToCloud: () => { pushes++; }, broadcastState: () => {}, hasPendingLocalChanges: () => false });

// Saving before the first snapshot fills the gaps but must not stamp them.
store.syncSelectedHeroWithHeroes();
store.stampHeroFieldChanges();
const h0 = store.getState().heroes[0];
assert.equal(h0.fieldStamps.coins, OLD, 'a filled-in gap is not stamped as a change');

const cloudHero = { id: 'hero_a', name: 'Kid', level: 3, xpNext: 300, coins: 500, points: 40, tokens: 480, xp: 30, sparks: 60, activePetId: '1', unlockedPetIds: ['1'],
  fieldStamps: Object.fromEntries(['coins', 'points', 'tokens', 'xp', 'sparks', 'level'].map((f) => [f, RESTORE])) };
store.hydrateFromCloud({ heroes: [cloudHero], heroesMap: { hero_a: cloudHero }, updatedAt: new Date(RESTORE).toISOString() });

const h = store.getState().heroes[0];
const sel = store.getState().selectedHero;
assert.deepEqual([h.coins, h.points, h.tokens, h.xp], [500, 40, 480, 30], 'the cloud balances win');
assert.deepEqual([sel.coins, sel.points, sel.xp], [500, 40, 30], 'the selected kid shows them too');
assert.equal(h.fieldStamps.coins, RESTORE, 'no newer stamp on a zero');
assert.equal(pushes, 0, 'no repair push of zeros');

// The next save keeps them.
store.syncSelectedHeroWithHeroes();
store.stampHeroFieldChanges();
assert.equal(store.getState().heroes[0].coins, 500);
assert.equal(store.getState().heroes[0].fieldStamps.coins, RESTORE);

// A real change after that is still stamped.
store.getState().selectedHero.coins = 510;
store.syncSelectedHeroWithHeroes();
store.stampHeroFieldChanges();
assert.ok(store.getState().heroes[0].fieldStamps.coins > RESTORE, 'a real change is stamped');
console.log('  ✅ a ledger-era save no longer zeroes a kid back in legacy mode');
console.log('🎉 Stripped-save balance suite passed.');
fs.rmSync(TMP, { recursive: true, force: true });
