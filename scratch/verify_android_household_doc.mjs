// The Android app reads and writes the household document that the website saves. This saves a
// made-up family with the website's own sync code and compares the result with the copy the
// Android tests start from, so a field that moves fails here until that copy is made again:
//   node scratch/verify_android_household_doc.mjs --write
// Then `cd android && ./gradlew :core:data:testDebugUnitTest` shows what the app has to change.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { walletService } from '../src/services/walletService.js';

const FILE = new URL('../android/core/data/src/test/resources/web_household.json', import.meta.url);
/** What the sample family uses. Every other field is only listed by name. */
const SAMPLES = [
  'parentSettings', 'hygieneReminders', 'customPets', 'parentCustomWeapons', 'parentCustomGear', 'parentCustomFurniture',
  'parentCustomToys', 'parentCustomFood', 'parentCustomBosses', 'pendingGiftCrates', 'deletedCustomItemIds', 'worldAdventureMap'
];

async function pushed({ authoritative }) {
  let doc = null;
  const legacy = walletService.isLegacyLedger;
  const { _setDoc, _ensureAuthReady } = firestoreSync;
  walletService.isLegacyLedger = () => !authoritative;
  firestoreSync._setDoc = async (_ref, fields) => { doc = fields; };
  firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });
  firestoreSync.currentCode = store.state.household.syncCode;
  firestoreSync.domainSplit = false;
  firestoreSync.resetSyncedBaseline();
  localStorage.removeItem('firestore_quota_exhausted_until');
  try {
    await firestoreSync._doPush();
  } finally {
    Object.assign(firestoreSync, { _setDoc, _ensureAuthReady });
    walletService.isLegacyLedger = legacy;
  }
  assert.ok(doc?.stateSnapshot, 'the website saved nothing');
  return doc;
}

function makeFamily() {
  const state = store.getState();
  state.household = { ...(state.household || {}), syncCode: 'SAMPLE01' };
  state.heroes = [{ id: 'hero_1', name: 'Juniper', activePetId: 'pet_comet' }, { id: 'hero_2', name: 'Otis', activePetId: '1' }];
  state.selectedHero = { ...state.heroes[0] };
  const forAll = { targetChildProfile: 'all', deliveryMethod: 'hero_shop', costCoins: 60 };
  store.addCustomAIPet({ id: 'pet_comet', name: 'Comet', archetype: 'dragon' }, 'egg');
  store.publishCustomAIFood({ id: 'made_soup', name: 'Star Soup', hungerFill: 30, ...forAll });
  store.publishCustomAIToy({ id: 'made_ball', name: 'Moon Ball', statRefillTarget: 'energy', statRefillAmount: 30, ...forAll });
  store.publishCustomAIFurniture({ id: 'made_bed', name: 'Moon Bed', slot: 'bed', ...forAll });
  store.publishCustomAIBoss({ id: 'made_boss', name: 'The Crumb Goblin', battleDurationSec: 90, targetChildProfile: 'all' });
  store.publishCustomAIWeapon({ id: 'made_saber', name: 'Moon Saber', category: 'Weapons', ...forAll });
  store.publishCustomAIGear({ id: 'made_visor', name: 'Moon Visor', category: 'Pet Gear', socket: 'head', targetChildProfile: 'hero_1', deliveryMethod: 'instant_gift' });
  store.setHygieneReminder('hero_1', 'floss', true);
  store.acknowledgeHygieneReminder('hero_1', 'floss', { skipNotify: true });
  state.worldAdventureMap.season = 'winter';
}

/** Times and days differ on every run. */
function still(value, key = '') {
  if (Array.isArray(value)) return value.map((v) => still(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, still(value[k], k)]));
  }
  if (/Date$|^(floss|mouthwash)$/.test(key) && value) return 'Mon Dec 28 2026';
  if (/(At|updatedAt|timestamp)$/i.test(key) && value) return typeof value === 'number' ? 1_798_452_000_000 : '2026-12-28T10:00:00.000Z';
  if (typeof value === 'string' && /^(crate|bounty)_\d+/.test(value)) return value.replace(/\d{10,}.*/, '1798452000000');
  return value;
}

makeFamily();
const doc = await pushed({ authoritative: true });
const isGone = (v) => Boolean(v && typeof v === 'object' && (v._methodName || v.__op));
const names = (map) => Object.keys(map).filter((k) => k !== 'stateSnapshot' && !isGone(map[k])).sort();
const pick = (map) => Object.fromEntries(SAMPLES.filter((k) => k in map && !isGone(map[k])).map((k) => [k, still(map[k])]));
// Of the settings, only what the sample family changed.
const document = { ...pick(doc), stateSnapshot: pick(doc.stateSnapshot) };
for (const part of [document, document.stateSnapshot]) {
  if (part.parentSettings) part.parentSettings = { hygieneReminderDates: part.parentSettings.hygieneReminderDates };
}

const sample = `${JSON.stringify({
  top: names(doc),
  snapshot: names(doc.stateSnapshot),
  document
}, null, 1)}\n`;

for (const name of SAMPLES) {
  assert.ok(name in doc || name in doc.stateSnapshot, `the website doesn't save ${name} any more`);
}
if (process.argv.includes('--write')) {
  fs.mkdirSync(new URL('.', FILE), { recursive: true });
  fs.writeFileSync(FILE, sample);
}
assert.equal(
  fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '', sample,
  'The website saves the household in another way than the Android tests know. Run: node scratch/verify_android_household_doc.mjs --write'
);
console.log('Android household document checks passed.');
process.exit(0);
