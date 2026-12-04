/**
 * scratch/verify_single_hero_copy.mjs
 *
 * The household doc keeps the kids once, in heroesMap. A device's push removes the old
 * heroes[] array and selectedHero copies, a device reading a doc with only heroesMap still
 * gets every kid, and the Pi's reader still gives its callers a heroes list.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { householdStateFromData } from '../server/householdReader.js';

const isDelete = (v) => Boolean(v && typeof v === 'object' && (v._methodName === 'deleteField' || v.__op === 'deleteField'));

async function run() {
  console.log('🧪 Running single hero copy suite...');
  const state = store.getState();
  state.household = { ...(state.household || {}), syncCode: 'ONECOPY1' };
  state.heroes = [
    { id: 'hero_a', name: 'A', coins: 10, points: 2, level: 2 },
    { id: 'hero_b', name: 'B', coins: 20, points: 4, level: 3 }
  ];
  state.selectedHero = { ...state.heroes[0] };
  firestoreSync.currentCode = 'ONECOPY1';
  firestoreSync._ensureAuthReady = async () => ({ uid: 'test-uid' });
  const origSetDoc = firestoreSync._setDoc;
  let payload = null;
  firestoreSync._setDoc = async (_ref, p) => { payload = p; };
  localStorage.removeItem('firestore_quota_exhausted_until');
  try {
    await firestoreSync._doPush();
  } finally {
    firestoreSync._setDoc = origSetDoc;
  }
  assert.ok(payload, 'pushed');
  assert.ok(isDelete(payload.heroes), 'heroes[] copy removed');
  assert.ok(isDelete(payload.selectedHero), 'selectedHero copy removed');
  assert.deepEqual(Object.keys(payload.heroesMap).sort(), ['hero_a', 'hero_b'], 'every kid in heroesMap');
  assert.equal(payload.heroesMap.hero_b.coins, 20);
  console.log('  ✅ a push keeps the kids only in heroesMap');

  // Another device reads a doc that has only heroesMap.
  state.heroes = [{ id: 'hero_a', name: 'A', coins: 10, points: 2, level: 2 }];
  state.selectedHero = { ...state.heroes[0] };
  store.resetHeroFieldBaseline();
  store.hydrateFromCloud({ heroesMap: payload.heroesMap });
  const ids = store.getState().heroes.map((h) => h.id).sort();
  assert.deepEqual(ids, ['hero_a', 'hero_b'], 'a doc with only heroesMap brings every kid');
  assert.equal(store.getState().heroes.find((h) => h.id === 'hero_b').coins, 20);
  assert.equal(store.getState().selectedHero.id, 'hero_a', 'this device keeps its own open kid');
  console.log('  ✅ a device reading only heroesMap gets every kid');

  const pi = householdStateFromData({ heroesMap: { hero_a: { id: 'hero_a', name: 'A' }, hero_b: { id: 'hero_b', name: 'B' } }, mealPlan: {} });
  assert.deepEqual(pi.heroes.map((h) => h.id).sort(), ['hero_a', 'hero_b'], 'the Pi still gets a heroes list');
  const both = householdStateFromData({ heroes: [{ id: 'x' }], heroesMap: { y: { id: 'y' } } });
  assert.deepEqual(both.heroes.map((h) => h.id), ['x'], 'an older doc with heroes[] reads as before');
  console.log('  ✅ the Pi reader builds heroes from heroesMap');
  console.log('🎉 Single hero copy suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Single hero copy suite failed:', err);
  process.exit(1);
});
