/**
 * scratch/verify_lazy_catalogs_and_parallel_bootstrap.mjs
 *
 * Regression test verifying:
 * 1. src/main.js does not eagerly preload all deferred catalogs on boot.
 * 2. src/services/cloudBootstrap.js starts preloadStoryEngineHelpers() in the same
 *    Promise.all batch as firebase.js, firestoreSyncService.js, and firebaseAuthService.js,
 *    and gates store.setSyncService() and firebaseAuth.init() on storyEngineHelpersReady().
 * 3. src/services/firebaseAuthService.js defers init() out of its constructor and makes
 *    init() idempotent so onAuthStateChanged never fires before merge helpers are ready.
 * 4. src/views/DashboardView.js loads petGearStudio on demand only after isAuthReady settles
 *    when the active hero has equipped pet gear, and chore completion applies exact gear buffs.
 * 5. Lazy screens continue to declare and load their required catalogs via viewRegistry.js.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

let passed = 0;
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Verifying lazy catalog loading and parallel cloud bootstrap...');

await test('src/main.js does not eagerly schedule preloadDeferredCatalogs() on boot', () => {
  const mainSrc = readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!mainSrc.includes('preloadDeferredCatalogs'), 'src/main.js must not import or call preloadDeferredCatalogs');

  const catalogsSrc = readFileSync(path.join(ROOT, 'src/state/storeCatalogs.js'), 'utf8');
  assert.ok(
    catalogsSrc.includes('export function preloadDeferredCatalogs('),
    'src/state/storeCatalogs.js must keep preloadDeferredCatalogs exported for tests and explicit warmups'
  );
  assert.ok(
    catalogsSrc.includes('function tryLoadSyncInNode('),
    'src/state/storeCatalogs.js must keep Node synchronous fallback intact'
  );
});

await test('cloudBootstrap.js parallelizes helper and Firebase SDK imports without a sequential helper await', () => {
  const src = readFileSync(path.join(ROOT, 'src/services/cloudBootstrap.js'), 'utf8');

  assert.ok(
    !/await\s+preloadStoryEngineHelpers\s*\(\s*\)/.test(src),
    'cloudBootstrap.js must not sequentially await preloadStoryEngineHelpers() before Firebase imports'
  );

  const batchMatch = src.match(/Promise\.all\(\[([\s\S]*?)\]\)/);
  assert.ok(batchMatch, 'cloudBootstrap.js must use Promise.all for parallel bootstrap imports');
  const batch = batchMatch[1];
  assert.ok(batch.includes('preloadStoryEngineHelpers()'), 'Promise.all must include preloadStoryEngineHelpers()');
  assert.ok(batch.includes("import('../config/firebase.js')"), "Promise.all must include import('../config/firebase.js')");
  assert.ok(batch.includes("import('./firestoreSyncService.js')"), "Promise.all must include import('./firestoreSyncService.js')");
  assert.ok(batch.includes("import('./firebaseAuthService.js')"), "Promise.all must include import('./firebaseAuthService.js')");

  const codeNoComments = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const readyCheckIdx = codeNoComments.indexOf('if (!storyEngineHelpersReady())');
  const setSyncIdx = codeNoComments.indexOf('store.setSyncService(firestoreSync)');
  const authInitIdx = codeNoComments.indexOf('firebaseAuth.init()');
  assert.ok(readyCheckIdx !== -1, 'cloudBootstrap.js must check storyEngineHelpersReady()');
  assert.ok(setSyncIdx > readyCheckIdx, 'store.setSyncService(firestoreSync) must run after storyEngineHelpersReady() check');
  assert.ok(authInitIdx > readyCheckIdx, 'firebaseAuth.init() must run after storyEngineHelpersReady() check');

  assert.ok(src.includes('bootstrapPromise = null;'), 'cloudBootstrap.js must reset bootstrapPromise on failure');
  assert.ok(src.includes('retryBootstrapWhenOnline()'), 'cloudBootstrap.js must retry when back online');
});

await test('firebaseAuthService.js defers init() out of constructor and makes init() idempotent', async () => {
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  assert.equal(firebaseAuth._initialized, false, 'firebaseAuth must not auto-initialize on module import');

  let authStateCalls = 0;
  const origOnAuthStateChanged = firebaseAuth.authApi.onAuthStateChanged;
  firebaseAuth.authApi.onAuthStateChanged = () => {
    authStateCalls += 1;
    return () => {};
  };

  try {
    firebaseAuth.init();
    assert.equal(firebaseAuth._initialized, true, 'firebaseAuth.init() marks service initialized');
    const callsAfterFirst = authStateCalls;
    firebaseAuth.init();
    assert.equal(authStateCalls, callsAfterFirst, 'second firebaseAuth.init() call must be a no-op');
  } finally {
    firebaseAuth.authApi.onAuthStateChanged = origOnAuthStateChanged;
  }
});

await test('DashboardView loads petGearStudio only after isAuthReady settles when hero has equipped gear', async () => {
  const dashSrc = readFileSync(path.join(ROOT, 'src/views/DashboardView.js'), 'utf8');
  assert.ok(
    dashSrc.includes("ensureCatalog('petGearStudio')"),
    'DashboardView.js must call ensureCatalog(\'petGearStudio\') on demand'
  );
  assert.ok(
    /isAuthReady\s*&&\s*hasEquippedPetGear/.test(dashSrc),
    'DashboardView.js must gate petGearStudio loading on isAuthReady and equipped pet gear'
  );

  const { hasEquippedPetGear } = await import('../src/views/DashboardView.js');
  assert.equal(hasEquippedPetGear({}, null), false, 'returns false when no hero');
  assert.equal(
    hasEquippedPetGear({ equippedPetGearMap: {} }, { id: 'hero_1', activePetId: 1, equippedPetGearMap: {} }),
    false,
    'returns false when hero has no equipped gear'
  );
  assert.equal(
    hasEquippedPetGear(
      { equippedPetGearMap: { '1': { masks: null, capes: null, armor: null, boots: null } } },
      { id: 'hero_1', activePetId: 1 }
    ),
    false,
    'returns false when all gear slots are empty/null'
  );
  assert.equal(
    hasEquippedPetGear(
      { equippedPetGearMap: { '1': { masks: 'crown_golden_horn', capes: null, armor: null, boots: null } } },
      { id: 'hero_1', activePetId: 1 }
    ),
    true,
    'returns true when active pet has equipped gear in state.equippedPetGearMap'
  );
  assert.equal(
    hasEquippedPetGear(
      { equippedPetGearMap: {} },
      { id: 'hero_1', activePetId: 1, equippedPetGearMap: { '1': { capes: 'cape_classic' } } }
    ),
    true,
    'returns true when hero.equippedPetGearMap has equipped gear'
  );
});

await test('chore completion applies equipped pet gear multipliers once petGearStudio is loaded', async () => {
  const { ensureCatalog } = await import('../src/state/storeCatalogs.js');
  const { store } = await import('../src/state/store.js');
  const petGearMod = await ensureCatalog('petGearStudio');
  assert.ok(petGearMod && petGearMod.calculateActiveGearBuffs, 'petGearStudio catalog loads via ensureCatalog');

  const state = store.getState();
  const hero = state.selectedHero;
  assert.ok(hero, 'store has a selectedHero');

  const petId = String(hero.activePetId || '1');
  const equipped = {
    masks: 'crown_golden_horn',
    capes: 'cape_classic',
    armor: 'collar_titan',
    boots: 'boots_speed_neon'
  };
  state.equippedPetGearMap = { ...(state.equippedPetGearMap || {}), [petId]: equipped };
  hero.equippedPetGearMap = { ...(hero.equippedPetGearMap || {}), [petId]: equipped };

  const buffs = store.getActivePetGearBuffs(petId);
  const expected = petGearMod.calculateActiveGearBuffs(equipped);
  assert.equal(buffs.coin_boost, expected.coin_boost, 'store.getActivePetGearBuffs coin_boost matches petGearStudio catalog');
  assert.equal(buffs.xp_boost, expected.xp_boost, 'store.getActivePetGearBuffs xp_boost matches petGearStudio catalog');
  assert.ok(buffs.coin_boost > 0 || buffs.xp_boost > 0, 'equipped gear yields real stat boosts');
});

await test('viewRegistry.js still declares lazy screen catalogs in VIEW_CATALOGS', () => {
  const registrySrc = readFileSync(path.join(ROOT, 'src/views/viewRegistry.js'), 'utf8');
  for (const required of [
    'bedtime_story',
    'hero_hq',
    'pet_sanctuary',
    'world_map',
    'battle',
    'dance_party',
    'shop'
  ]) {
    assert.ok(registrySrc.includes(`${required}:`), `VIEW_CATALOGS must declare catalogs for ${required}`);
  }
  assert.ok(registrySrc.includes('ensureCatalog(c)'), 'loadView() must load VIEW_CATALOGS entries via ensureCatalog');
});

await test('bootstrapCloudServices() completes with storyEngineHelpersReady() true', async () => {
  const { bootstrapCloudServices } = await import('../src/services/cloudBootstrap.js');
  const { storyEngineHelpersReady } = await import('../src/state/storeCatalogs.js');
  const result = await bootstrapCloudServices();
  assert.ok(result && typeof result === 'object', 'bootstrapCloudServices resolves to a result object');
  assert.equal(storyEngineHelpersReady(), true, 'storyEngineHelpersReady() must be true after bootstrap');
});

console.log(`\nLAZY CATALOGS & PARALLEL BOOTSTRAP RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
