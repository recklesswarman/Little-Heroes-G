/**
 * scratch/verify_build_assets_and_store_slices.mjs
 *
 * Verifies the three merge-conflict elimination pillars:
 * 1. Build-time Material Symbols icon subsetting (no committed icon lists in index.html or materialIconSubset.js).
 * 2. Dynamic test discovery in scratch/run_all_tests.js (auto-discovers this file without registration).
 * 3. Thin facade src/state/store.js composing domain slices under src/state/slices/ with zero circular imports.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Verifying build-time icon subsetting, dynamic test discovery, and store.js slices...');

await test('index.html and src/data/materialIconSubset.js contain no committed icon list', async () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('icon_names=__MATERIAL_ICON_NAMES__'), 'index.html uses build-time placeholder');
  assert.ok(!html.includes('icon_names=360,'), 'index.html does not commit generated icon list');

  const subsetSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/data/materialIconSubset.js'), 'utf8');
  assert.ok(!subsetSrc.includes('"accessibility_new"'), 'materialIconSubset.js does not commit generated icon list');

  const { safeIconName, MATERIAL_ICON_NAMES } = await import('../src/data/materialIconSubset.js');
  assert.ok(Array.isArray(MATERIAL_ICON_NAMES) && MATERIAL_ICON_NAMES.length > 100);
  assert.equal(safeIconName('rocket_launch'), 'rocket_launch');
  assert.equal(safeIconName('not_a_real_icon_xyz', 'shield'), 'shield');
});

await test('scratch/run_all_tests.js dynamically discovers root tests and excludes emulator/browser/live suites', async () => {
  const { discoverTestFiles, EXCLUDED_TESTS } = await import('./run_all_tests.js');
  const discovered = discoverTestFiles();
  assert.ok(discovered.length >= 200, `expected >= 200 discovered tests, got ${discovered.length}`);
  assert.ok(
    discovered.includes('scratch/verify_build_assets_and_store_slices.mjs'),
    'newly added verify_*.mjs test is automatically discovered without editing run_all_tests.js'
  );
  assert.ok(!discovered.includes('scratch/run_all_tests.js'), 'runner itself is not discovered');
  assert.ok(!discovered.includes('scratch/setup_mock_env.js'), 'mock helper is not discovered');
  for (const excluded of ['verify_ledger_emulator.mjs', 'verify_storage_rules_emulator.mjs', 'verify_aria_playwright.mjs', 'test_live_deployed_endpoints.mjs']) {
    assert.ok(EXCLUDED_TESTS.has(excluded), `${excluded} is in EXCLUDED_TESTS`);
    assert.ok(!discovered.includes(`scratch/${excluded}`), `${excluded} is excluded from default suite`);
  }
});

await test('src/state/store.js is a thin composition facade over src/state/slices/ with no circular imports', async () => {
  const storePath = path.join(REPO_ROOT, 'src/state/store.js');
  const storeLines = fs.readFileSync(storePath, 'utf8').split('\n');
  assert.ok(storeLines.length < 250, `store.js should be a thin facade (<250 lines), got ${storeLines.length}`);

  const slicesDir = path.join(REPO_ROOT, 'src/state/slices');
  const sliceFiles = fs.readdirSync(slicesDir).filter((f) => f.endsWith('.js')).sort();
  const expectedSlices = [
    'battlesSlice.js',
    'heroesSlice.js',
    'parentSettingsSlice.js',
    'persistenceAndSyncSlice.js',
    'petsSlice.js',
    'rewardsAndShopSlice.js',
    'shared.js',
    'storiesAndWorldSlice.js',
    'tasksAndHabitsSlice.js'
  ];
  assert.deepEqual(sliceFiles, expectedSlices);

  for (const file of sliceFiles) {
    const src = fs.readFileSync(path.join(slicesDir, file), 'utf8');
    assert.ok(!/from\s+['"]\.\.\/store\.js['"]/.test(src), `${file} must not circularly import ../store.js`);
  }

  const storeMod = await import('../src/state/store.js');
  // All named constant exports preserved
  for (const sym of [
    'store', 'KID_AVATARS', 'STORAGE_KEY', 'VIEW_STATE_STORAGE_KEY',
    'ALL_24_PET_IDS', 'DEFAULT_PET_LEVEL_MAP', 'DEFAULT_PET_XP_MAP',
    'PET_PRICE_COINS', 'HERO_STAMPED_FIELDS', 'PARENT_SETTINGS_UNSTAMPED',
    'PARENT_PIN_PATTERN', 'UNLIMITED_COMPANION_TURNS', 'MAX_COMPANION_PHRASES',
    'MAX_COMPANION_PHRASE_LENGTH', 'PARENT_IDLE_LOCK_MS', 'PARENT_SESSION_EXPIRY_MARGIN_MS',
    'DEFAULT_SCREEN_TIME_LOCK_MESSAGE', 'SCREEN_TIME_RATES', 'SCREEN_TIME_MAX_CAP'
  ]) {
    assert.ok(sym in storeMod, `store.js must re-export ${sym}`);
  }

  // Representative methods from every domain slice are bound on store
  const { store } = storeMod;
  for (const method of [
    'loadState', 'saveState', 'hydrateFromCloud',
    'switchHero', 'addHero', 'navigate', 'addXP',
    'toggleHabitIsland', 'toggleTaskForest', 'approveParentRequest', 'getMealPlan',
    'completeToothbrushBattle', 'initColosseumBattle', 'equipHeroWeapon',
    'getActivePet', 'feedPetTreat', 'startPetExpedition', 'recordWorkoutCompletion',
    'buyDigitalGear', 'redeemRealLifeReward', 'unlockHQFurniture',
    'saveBedtimeStory', 'getWorldAdventureMapState', 'completeAdventureGame',
    'unlockParentSession', 'updateParentSettings', 'consumeScreenTime'
  ]) {
    assert.equal(typeof store[method], 'function', `store.${method} must be a function`);
  }
});

if (failures > 0) {
  console.error(`\n❌ ${failures} check(s) failed`);
  process.exit(1);
}
console.log('\n🎉 All build-time asset, test discovery, and store slice checks passed!');
process.exit(0);
