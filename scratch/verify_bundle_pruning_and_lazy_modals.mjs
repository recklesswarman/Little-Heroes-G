// Verifies entry-bundle pruning, lazy modal registry, async Firebase Storage/Functions loaders,
// and lazy safeConfetti without breaking synchronous store/auth/firestore startup.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

const mainSrc = readFileSync('src/main.js', 'utf8');
const firebaseSrc = readFileSync('src/config/firebase.js', 'utf8');
const dashboardSrc = readFileSync('src/views/DashboardView.js', 'utf8');
const storeSrc = readFileSync('src/state/store.js', 'utf8');
const viteSrc = readFileSync('vite.config.js', 'utf8');

await test('vite.config.js configures manualChunks for Firebase vendor packages and re2js', () => {
  assert.ok(viteSrc.includes('manualChunks('), 'manualChunks function is configured');
  for (const chunkName of [
    'vendor-firebase-firestore',
    'vendor-firebase-auth',
    'vendor-re2js',
    'vendor-firebase-storage',
    'vendor-firebase-functions',
    'vendor-firebase-core'
  ]) {
    assert.ok(viteSrc.includes(chunkName), `${chunkName} is configured in manualChunks`);
  }
});

await test('src/main.js keeps closed modals, LiveRexWidget, and non-critical services out of static imports', () => {
  const forbiddenStatic = [
    'RewardModal.js',
    'ParentLockModal.js',
    'HouseholdLinkModal.js',
    'PetSelectionModal.js',
    'OnboardingWizardModal.js',
    'PetLockerModal.js',
    'MysterySurpriseModal.js',
    'HygieneReminderModal.js',
    'GiftCrateModal.js',
    'LiveRexWidget.js',
    'firebaseStorageService.js',
    'geminiLiveService.js',
    'rexCompanionEngine.js',
    'voiceService.js'
  ];
  for (const mod of forbiddenStatic) {
    const staticRe = new RegExp(`^import [^;]*${mod.replace('.', '\\.')}`, 'm');
    assert.ok(!staticRe.test(mainSrc), `main.js must not statically import ${mod}`);
  }
  assert.ok(!mainSrc.includes('window.firebaseStorage'), 'debug window.firebaseStorage export removed');
  assert.ok(mainSrc.includes("from './components/modalRegistry.js'"), 'main.js uses modalRegistry');
});

await test('modalRegistry loads all 10 lazy modals/widgets cleanly and deduplicates requests', async () => {
  const { LAZY_MODAL_KEYS, loadModal, loadedModal, modalLoadFailed } = await import('../src/components/modalRegistry.js');
  const expected = [
    'reward',
    'parent_lock',
    'household_link',
    'pet_selection',
    'onboarding_wizard',
    'pet_locker',
    'mystery_surprise',
    'hygiene_reminder',
    'gift_crate',
    'live_rex'
  ];
  assert.deepEqual([...LAZY_MODAL_KEYS].sort(), expected.sort());
  await assert.rejects(loadModal('nonexistent_modal'), /Unknown modal/);

  for (const key of expected) {
    const [mod1, mod2] = await Promise.all([loadModal(key), loadModal(key)]);
    assert.equal(mod1, mod2, `${key} deduplicates concurrent loads`);
    assert.equal(loadedModal(key), mod1, `${key} is cached in loadedModal`);
    assert.equal(modalLoadFailed(key), false, `${key} has no failure flag`);
  }
});

await test('src/config/firebase.js loads Storage and Functions asynchronously while keeping sync Auth/Firestore', async () => {
  assert.ok(!/^import [^;]*from ["']firebase\/functions["']/m.test(firebaseSrc), 'no static firebase/functions import');
  assert.ok(!/^import [^;]*from ["']firebase\/storage["']/m.test(firebaseSrc), 'no static firebase/storage import');
  assert.ok(/^import [^;]*from ["']firebase\/auth["']/m.test(firebaseSrc), 'preserves sync firebase/auth');
  assert.ok(/^import [^;]*from ["']firebase\/firestore["']/m.test(firebaseSrc), 'preserves sync firebase/firestore');

  const fb = await import('../src/config/firebase.js');
  assert.equal(typeof fb.getFunctionsAsync, 'function', 'exports getFunctionsAsync');
  assert.equal(typeof fb.getStorageAsync, 'function', 'exports getStorageAsync');
  assert.ok('functions' in fb && 'storage' in fb && 'isStorageAvailable' in fb, 'preserves legacy live bindings');
});

await test('DashboardView, store, and safeConfetti eliminate static imports of canvas-confetti, ChorePhotoProofModal, heroAgentService, and firebaseAILogicService', async () => {
  assert.ok(!/^import [^;]*from ['"]canvas-confetti['"]/m.test(dashboardSrc), 'DashboardView no static canvas-confetti');
  assert.ok(!/^import [^;]*ChorePhotoProofModal/m.test(dashboardSrc), 'DashboardView no static ChorePhotoProofModal');
  assert.ok(!/^import [^;]*heroAgentService/m.test(dashboardSrc), 'DashboardView no static heroAgentService');
  assert.ok(!/^import [^;]*from ['"]canvas-confetti['"]/m.test(storeSrc), 'store.js no static canvas-confetti');
  assert.ok(!/^import [^;]*firebaseAILogicService/m.test(storeSrc), 'store.js no static firebaseAILogicService');

  const { safeConfetti } = await import('../src/utils/safeConfetti.js');
  assert.equal(typeof safeConfetti, 'function');
  // Must not throw in headless Node environment
  safeConfetti({ particleCount: 10, spread: 40 });
});

console.log(`\nTEST RESULTS: ${5 - failures} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
