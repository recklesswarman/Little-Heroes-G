/**
 * scratch/verify_dance_party_lazy_loading.mjs
 *
 * Verifies lazy-loading, metadata re-exports, loading-state safety, and
 * in-flight cancellation semantics for:
 * - src/arcade/arcadeMetadata.js + arcadeManager.js + ArcadeModal.js
 * - src/data/danceMovesData.js + dance3DService.js + Dance3DViewer.js
 * - src/views/DancePartyView.js (abandonDancePartyIfRunning cleanup)
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ARCADE_GAMES_METADATA as metadataDirect } from '../src/arcade/arcadeMetadata.js';
import {
  ARCADE_GAMES_METADATA as metadataFromManager,
  getArcadeGameMeta,
  launchArcadeGame,
  closeActiveArcadeGame
} from '../src/arcade/arcadeManager.js';
import { ArcadeModal, ARCADE_GAMES_METADATA as metadataFromModal } from '../src/arcade/ArcadeModal.js';
import { DANCE_MOVES as movesDirect } from '../src/data/danceMovesData.js';
import { DANCE_MOVES as movesFromService } from '../src/services/dance3DService.js';
import {
  renderDance3DViewer,
  initDance3DViewer,
  getActiveDance3DInstance,
  destroyDance3DViewer
} from '../src/components/Dance3DViewer.js';
import {
  renderDancePartyView,
  attachDancePartyEvents,
  abandonDancePartyIfRunning,
  setArcadeSegment
} from '../src/views/DancePartyView.js';
import { store } from '../src/state/store.js';

store.bedtime = { ...store.bedtime, enabled: false }; // games open at whatever hour the test runs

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

console.log('🧪 Running DancePartyView Lazy-Loading & Cancellation Tests...\n');

// Seed minimal hero/pet state
store.state.heroes = [
  {
    id: 'hero_lazy_test',
    name: 'Nova',
    avatar: 'assets/avatars/hero1.png',
    coins: 0,
    points: 0,
    xp: 0,
    level: 1,
    streak: 1,
    activePetId: '1',
    unlockedPetIds: ['1'],
    gameDifficulty: 'medium',
    arcadeHighScores: {},
    arcadeSessionHistory: [],
    bedtimeCurfew: ''
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.pets = [{ id: '1', name: 'Rex', species: 'dino', key: 'rex' }];

await test('ARCADE_GAMES_METADATA and DANCE_MOVES are extracted and re-exported consistently', () => {
  assert.strictEqual(metadataFromManager, metadataDirect, 'arcadeManager re-exports ARCADE_GAMES_METADATA');
  assert.strictEqual(metadataFromModal, metadataDirect, 'ArcadeModal re-exports ARCADE_GAMES_METADATA');
  assert.deepEqual(
    Object.keys(metadataDirect).sort(),
    ['bubble_cannon', 'germ_busters', 'maze_explorer', 'starlight_runner']
  );
  assert.strictEqual(getArcadeGameMeta('starlight_runner'), metadataDirect.starlight_runner);
  assert.strictEqual(getArcadeGameMeta('nonexistent'), null);

  assert.strictEqual(movesFromService, movesDirect, 'dance3DService re-exports DANCE_MOVES');
  assert.ok(movesDirect.dino_march && movesDirect.freeze_statue && movesDirect.slumber_sway);
});

await test('static source guards confirm zero static imports of deferred modules', () => {
  const managerSrc = readFileSync(path.join(process.cwd(), 'src/arcade/arcadeManager.js'), 'utf8');
  assert.ok(!/^import\s+[^;]*from\s+['"]\.\/ArcadeModal\.js['"]/m.test(managerSrc), 'arcadeManager must not statically import ArcadeModal');
  assert.ok(managerSrc.includes("import('./ArcadeModal.js')"), 'arcadeManager must dynamically import ArcadeModal');

  const modalSrc = readFileSync(path.join(process.cwd(), 'src/arcade/ArcadeModal.js'), 'utf8');
  for (const engine of ['StarlightRunnerGame', 'GermBustersGame', 'BubbleCannonGame', 'MazeExplorerGame']) {
    assert.ok(
      !new RegExp(`^import\\s+[^;]*from\\s+['"]\\./${engine}\\.js['"]`, 'm').test(modalSrc),
      `ArcadeModal must not statically import ${engine}`
    );
    assert.ok(modalSrc.includes(`import('./${engine}.js')`), `ArcadeModal must dynamically import ${engine}`);
  }

  const viewerSrc = readFileSync(path.join(process.cwd(), 'src/components/Dance3DViewer.js'), 'utf8');
  assert.ok(!/^import\s+[^;]*from\s+['"]\.\.\/services\/dance3DService\.js['"]/m.test(viewerSrc), 'Dance3DViewer must not statically import dance3DService');
  assert.ok(!/^import\s+[^;]*from\s+['"]\.\.\/services\/pet3DService\.js['"]/m.test(viewerSrc), 'Dance3DViewer must not statically import pet3DService');
  assert.ok(viewerSrc.includes("import('../services/dance3DService.js')"), 'Dance3DViewer must dynamically import dance3DService');
});

await test('closeActiveArcadeGame() cancels an in-flight launchArcadeGame() so no orphan modal opens', async () => {
  const existing = document.getElementById('arcade-modal-root');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const launchPromise = launchArcadeGame('starlight_runner');
  // Cancel synchronously while dynamic import is pending
  closeActiveArcadeGame();
  const result = await launchPromise;

  assert.strictEqual(result, null, 'Cancelled launchArcadeGame() must resolve to null');
  assert.strictEqual(document.getElementById('arcade-modal-root'), null, 'No orphan modal should exist in DOM');
});

await test('ArcadeModal lifecycle methods are safe while game engine chunk is still loading', async () => {
  const modal = new ArcadeModal('germ_busters');
  modal.renderModal();

  // While gameInstance is null (before engine chunk resolves)
  assert.strictEqual(modal.gameInstance, null);
  modal.togglePause();
  assert.strictEqual(modal.isPaused, false, 'togglePause is a safe no-op while loading');

  // Start async engine load, then immediately close before it resolves
  const loadPromise = modal.initCanvasAndGame();
  modal.close();
  const loadedInstance = await loadPromise;

  assert.strictEqual(loadedInstance, null, 'Closing while engine chunk loads must abort instantiation');
  assert.strictEqual(modal.gameInstance, null, 'No orphaned gameInstance after close()');
  assert.strictEqual(document.getElementById('arcade-modal-root'), null, 'Modal DOM removed by close()');

  // handleGameOver after close is a safe no-op
  modal.handleGameOver(100, { cleared: true });
});

await test('launchArcadeGame() opens modal and loads the requested canvas engine cleanly', async () => {
  const modal = await launchArcadeGame('bubble_cannon');
  assert.ok(modal, 'launchArcadeGame resolves to ArcadeModal instance');
  assert.ok(document.getElementById('arcade-modal-root'), 'Modal root is mounted in DOM');
  await modal._engineLoadPromise;
  assert.ok(modal.gameInstance, 'Requested engine chunk instantiated after load');
  assert.strictEqual(typeof modal.gameInstance.fireOrb, 'function', 'BubbleCannonGame engine was loaded');
  closeActiveArcadeGame();
  assert.strictEqual(document.getElementById('arcade-modal-root'), null, 'Modal cleaned up on closeActiveArcadeGame()');
});

await test('destroyDance3DViewer() and abandonDancePartyIfRunning() cancel in-flight initDance3DViewer()', async () => {
  document.body.setMockHtml(renderDance3DViewer({ canvasId: 'dance-cancel-canvas', petId: 'rex' }));
  const initPromise = initDance3DViewer('dance-cancel-canvas', { petId: 'rex', currentMove: 'dino_march', bpm: 118 });
  // Cancel synchronously while dynamic import is pending
  destroyDance3DViewer('dance-cancel-canvas');
  const controller = await initPromise;

  assert.strictEqual(controller, null, 'Cancelled initDance3DViewer() must resolve to null');
  assert.strictEqual(getActiveDance3DInstance('dance-cancel-canvas'), null, 'No active instance should be registered');

  // Also test full DancePartyView movement session -> immediate abandonDancePartyIfRunning()
  setArcadeSegment('move');
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
  const launchBtn = document.querySelector('.launch-routine-btn');
  assert.ok(launchBtn, 'Movement Hub renders .launch-routine-btn');
  launchBtn.click();
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
  // Immediately abandon before dynamic import settles
  abandonDancePartyIfRunning();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.strictEqual(
    getActiveDance3DInstance('dance-coach-3d-canvas'),
    null,
    'abandonDancePartyIfRunning() must leave no active Dance3DInteractiveCanvas instance'
  );
});

console.log(`\nDANCE PARTY LAZY-LOADING RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
