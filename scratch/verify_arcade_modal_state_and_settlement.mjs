/**
 * scratch/verify_arcade_modal_state_and_settlement.mjs
 *
 * Verifies:
 * 1. Explicit ArcadeModal modalState lifecycle (loading, ready, paused, gameover, error, closed)
 * 2. Loading overlay + hidden touch controls + disabled Pause/Difficulty toggles until ready
 * 3. Engine chunk load rejection -> in-modal recovery card with active pet badge, Try Again, Back to Arcade
 * 4. ArcadeModal.js chunk failure in arcadeManager.js -> retryable store.showNotice
 * 5. Mid-round Exit and Finish & Claim pause gameInstance synchronously without calling resume(),
 *    hide #arcade-pause-overlay, and record rewards once even if onGameOver fires afterward
 * 6. Idempotent store.recordArcadeResult deduplication via bounded roundId cache (and backward compatibility without roundId)
 * 7. Unified restartRound() for #arcade-restart-btn and #arcade-play-again-btn + BaseArcadeGame.resetLoop() onScoreUpdate(0)
 *    across all four mini-games (StarlightRunnerGame, GermBustersGame, BubbleCannonGame, MazeExplorerGame)
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store } from '../src/state/store.js';
import {
  ArcadeModal,
  ARCADE_MODAL_STATES,
  ENGINE_LOADERS
} from '../src/arcade/ArcadeModal.js';
import { launchArcadeGame, closeActiveArcadeGame } from '../src/arcade/arcadeManager.js';
import { StarlightRunnerGame } from '../src/arcade/StarlightRunnerGame.js';
import { GermBustersGame } from '../src/arcade/GermBustersGame.js';
import { BubbleCannonGame } from '../src/arcade/BubbleCannonGame.js';
import { MazeExplorerGame } from '../src/arcade/MazeExplorerGame.js';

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

function resetHeroState() {
  const hero = {
    id: 'hero_arcade_state_test',
    name: 'Nova',
    avatar: 'assets/avatars/hero1.png',
    coins: 0,
    points: 0,
    xp: 0,
    level: 1,
    streak: 1,
    activePetId: '2',
    unlockedPetIds: ['1', '2'],
    gameDifficulty: 'medium',
    arcadeHighScores: {},
    arcadeSessionHistory: [],
    arcadeCoinsEarnedToday: 0,
    arcadeCoinsLastDate: '',
    bedtimeCurfew: '',
    petXpMap: { '1': 0, '2': 0 },
    petLevelMap: { '1': 1, '2': 1 }
  };
  store.state.heroes = [hero];
  store.state.selectedHero = hero;
  store.state.pets = [
    { id: '1', name: 'Rex', species: 'dino', key: 'rex', avatar: 'assets/pets/rex.webp', emoji: '🦖' },
    { id: '2', name: 'Raptor', species: 'dino', key: 'raptor', avatar: 'assets/pets/raptor.webp', emoji: '🦎' }
  ];
  store.state.gameProgress = {};
  store.state.skillMastery = {};
  store.state.feedbackNotice = null;
  if (store._settledArcadeRounds instanceof Map) {
    store._settledArcadeRounds.clear();
  }
  return hero;
}

function createMockCanvas() {
  const ctx = {
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    fill() {},
    stroke() {},
    fillText() {},
    translate() {},
    rotate() {},
    scale() {},
    drawImage() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
  return {
    width: 640,
    height: 400,
    style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 400 }),
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute: () => null,
    focus() {}
  };
}

console.log('🧪 Running Arcade Modal State Machine & Round Settlement Tests...\n');

await test('1. Engine chunk load rejection shows recovery card, hides touch controls, disables toggles, and retries cleanly on Try Again', async () => {
  resetHeroState();
  const originalLoader = ENGINE_LOADERS.starlight_runner;
  let attempts = 0;

  class FakeRunnerEngine {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.options = opts;
      this.started = false;
      this.paused = false;
      this.destroyed = false;
    }
    start() { this.started = true; }
    pause() { this.paused = true; }
    resume() { this.paused = false; }
    restart() {
      this.paused = false;
      this.options?.onScoreUpdate?.(0);
    }
    destroy() { this.destroyed = true; }
  }

  let resolveSecondLoad;
  ENGINE_LOADERS.starlight_runner = () => {
    attempts += 1;
    if (attempts === 1) {
      return Promise.reject(new Error('Simulated chunk failure'));
    }
    return new Promise((resolve) => {
      resolveSecondLoad = () => resolve(FakeRunnerEngine);
    });
  };

  try {
    const modal = new ArcadeModal('starlight_runner');
    modal.open();

    // Immediately after open(), modal is in loading state
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.LOADING, 'Initial open state should be loading');
    const touchControls = modal.modalEl.querySelector('#arcade-touch-controls');
    const modeBtn = modal.modalEl.querySelector('#arcade-mode-toggle-btn');
    const pauseBtn = modal.modalEl.querySelector('#arcade-pause-btn');
    const loadingOverlay = modal.modalEl.querySelector('#arcade-loading-overlay');
    const errorOverlay = modal.modalEl.querySelector('#arcade-error-overlay');

    assert.ok(touchControls.classList.contains('hidden'), 'Touch controls must stay hidden while loading');
    assert.strictEqual(modeBtn.disabled, true, 'Difficulty toggle must be disabled while loading');
    assert.strictEqual(pauseBtn.disabled, true, 'Pause toggle must be disabled while loading');
    assert.ok(!loadingOverlay.classList.contains('hidden'), 'Loading overlay must be visible while loading');

    // Await first load (which rejects)
    const firstResult = await modal._engineLoadPromise;
    assert.strictEqual(firstResult, null, 'Failed load returns null');
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.ERROR, 'Failed load transitions modalState to error');
    assert.ok(loadingOverlay.classList.contains('hidden'), 'Loading overlay hidden in error state');
    assert.ok(!errorOverlay.classList.contains('hidden'), 'Error overlay visible in error state');
    assert.ok(touchControls.classList.contains('hidden'), 'Touch controls remain hidden in error state');
    assert.strictEqual(modeBtn.disabled, true, 'Difficulty toggle stays disabled in error state');
    assert.strictEqual(pauseBtn.disabled, true, 'Pause toggle stays disabled in error state');
    assert.ok(errorOverlay.innerHTML.includes('Could Not Load Game'), 'Error card shows recovery heading');
    assert.ok(errorOverlay.innerHTML.includes('assets/pets/raptor.webp'), 'Error card displays active hero pet badge');

    // Click Try Again -> re-enters loading, then resolves to ready
    const retryBtn = errorOverlay.querySelector('#arcade-retry-load-btn');
    assert.ok(retryBtn, 'Try Again button rendered in error card');
    retryBtn.click();

    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.LOADING, 'Try Again transitions back to loading');
    assert.ok(!loadingOverlay.classList.contains('hidden'), 'Loading overlay shown again during retry');
    assert.ok(errorOverlay.classList.contains('hidden'), 'Error overlay hidden during retry');

    resolveSecondLoad();
    const secondResult = await modal._engineLoadPromise;
    assert.ok(secondResult instanceof FakeRunnerEngine, 'Retry loads engine cleanly');
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.READY, 'Successful retry transitions modalState to ready');
    assert.ok(loadingOverlay.classList.contains('hidden'), 'Loading overlay hidden when ready');
    assert.ok(!touchControls.classList.contains('hidden'), 'Touch controls revealed when ready');
    assert.strictEqual(modeBtn.disabled, false, 'Difficulty toggle enabled when ready');
    assert.strictEqual(pauseBtn.disabled, false, 'Pause toggle enabled when ready');

    modal.close();
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.CLOSED, 'close() transitions modalState to closed');
  } finally {
    ENGINE_LOADERS.starlight_runner = originalLoader;
  }
});

await test('2. Back to Arcade button in error recovery card closes modal cleanly', async () => {
  resetHeroState();
  const originalLoader = ENGINE_LOADERS.germ_busters;
  ENGINE_LOADERS.germ_busters = () => Promise.reject(new Error('Simulated failure'));

  try {
    const modal = new ArcadeModal('germ_busters');
    modal.open();
    await modal._engineLoadPromise;
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.ERROR);

    const backBtn = modal.modalEl.querySelector('#arcade-error-exit-btn');
    assert.ok(backBtn, 'Back to Arcade button rendered in error card');
    backBtn.click();

    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.CLOSED);
    assert.strictEqual(document.getElementById('arcade-modal-root'), null);
  } finally {
    ENGINE_LOADERS.germ_busters = originalLoader;
  }
});

await test('3. Simulated ArcadeModal.js chunk rejection in arcadeManager shows retryable store.showNotice', async () => {
  resetHeroState();
  let loadAttempts = 0;

  const result = await launchArcadeGame('starlight_runner', {
    _loadModal: () => {
      loadAttempts += 1;
      if (loadAttempts === 1) {
        return Promise.reject(new Error('Simulated modal chunk rejection'));
      }
      return import('../src/arcade/ArcadeModal.js');
    }
  });

  assert.strictEqual(result, null, 'Rejected modal chunk resolves to null');
  const notice = store.state.feedbackNotice;
  assert.ok(notice, 'store.showNotice must populate feedbackNotice');
  assert.strictEqual(notice.actionLabel, 'Try Again', 'Notice provides Try Again action');
  assert.strictEqual(typeof notice.onAction, 'function', 'Notice provides retry callback');

  // Invoke Try Again action and verify modal opens cleanly on second attempt
  notice.onAction();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.strictEqual(loadAttempts, 2, 'Try Again re-invokes launchArcadeGame');
  assert.ok(document.getElementById('arcade-modal-root'), 'Retry mounts ArcadeModal in DOM');
  closeActiveArcadeGame();
});

await test('4. Mid-round Exit and Finish & Claim pause immediately without resume() and settle rewards once even if engine triggers onGameOver afterward', async () => {
  const hero = resetHeroState();
  const originalLoader = ENGINE_LOADERS.starlight_runner;
  let capturedOptions = null;
  const callLog = [];

  class SpyEngine {
    constructor(_canvas, opts) {
      capturedOptions = opts;
      this.paused = false;
    }
    start() { callLog.push('start'); }
    pause() { this.paused = true; callLog.push('pause'); }
    resume() { this.paused = false; callLog.push('resume'); }
    restart() { callLog.push('restart'); this.options?.onScoreUpdate?.(0); }
    destroy() { callLog.push('destroy'); }
  }

  ENGINE_LOADERS.starlight_runner = () => Promise.resolve(SpyEngine);

  try {
    // 4a. Mid-round Exit via header Exit button while paused
    const modal1 = new ArcadeModal('starlight_runner');
    modal1.open();
    await modal1._engineLoadPromise;

    capturedOptions.onScoreUpdate(125);
    modal1.togglePause(true);
    callLog.length = 0;

    const exitBtn = modal1.modalEl.querySelector('#arcade-exit-btn');
    exitBtn.click();

    assert.ok(!callLog.includes('resume'), 'Exit must NOT call gameInstance.resume()');
    assert.ok(callLog.includes('pause'), 'handleGameOver must pause gameInstance synchronously');
    assert.strictEqual(modal1.modalState, ARCADE_MODAL_STATES.GAMEOVER);
    assert.ok(modal1.modalEl.querySelector('#arcade-pause-overlay').classList.contains('hidden'), 'Pause overlay hidden on Exit settlement');

    const coinsAfterFirst = hero.coins;
    const historyLenAfterFirst = hero.arcadeSessionHistory.length;
    assert.ok(coinsAfterFirst > 0, 'Coins awarded on mid-round Exit');
    assert.strictEqual(historyLenAfterFirst, 1, 'Exactly one history entry recorded');

    // Simulate engine firing onGameOver afterward
    capturedOptions.onGameOver(125, { cleared: false });
    assert.strictEqual(hero.coins, coinsAfterFirst, 'Duplicate onGameOver must not award extra coins');
    assert.strictEqual(hero.arcadeSessionHistory.length, 1, 'Duplicate onGameOver must not add extra history entry');
    modal1.close();

    // 4b. Finish & Claim button from Pause overlay
    const hero2 = resetHeroState();
    callLog.length = 0;
    const modal2 = new ArcadeModal('starlight_runner');
    modal2.open();
    await modal2._engineLoadPromise;

    capturedOptions.onScoreUpdate(90);
    modal2.togglePause(true);
    callLog.length = 0;

    const finishBtn = modal2.modalEl.querySelector('#arcade-finish-claim-btn');
    finishBtn.click();

    assert.ok(!callLog.includes('resume'), 'Finish & Claim must NOT call gameInstance.resume()');
    assert.ok(callLog.includes('pause'), 'Finish & Claim must pause gameInstance synchronously');
    assert.strictEqual(modal2.modalState, ARCADE_MODAL_STATES.GAMEOVER);
    assert.ok(modal2.modalEl.querySelector('#arcade-pause-overlay').classList.contains('hidden'), 'Pause overlay hidden on Finish & Claim');
    assert.strictEqual(hero2.arcadeSessionHistory.length, 1, 'Exactly one history entry recorded');

    // Duplicate onGameOver after Finish & Claim
    capturedOptions.onGameOver(90, { cleared: false });
    assert.strictEqual(hero2.arcadeSessionHistory.length, 1, 'No duplicate settlement after Finish & Claim');
    modal2.close();
  } finally {
    ENGINE_LOADERS.starlight_runner = originalLoader;
  }
});

await test('5. store.recordArcadeResult deduplicates by roundId and remains backward compatible when roundId is omitted', () => {
  const hero = resetHeroState();
  const initialPetXp = store.getPetXp ? store.getPetXp('2') : (hero.petXpMap['2'] || 0);

  const first = store.recordArcadeResult('starlight_runner', 150, {
    cleared: true,
    difficulty: 'medium',
    roundId: 'round_token_abc_1'
  });
  const coinsAfterFirst = hero.coins;
  const petXpAfterFirst = store.getPetXp ? store.getPetXp('2') : (hero.petXpMap['2'] || 0);
  const scoresAfterFirst = [...(hero.arcadeHighScores.starlight_runner || [])];
  const historyAfterFirst = hero.arcadeSessionHistory.length;
  const attemptsAfterFirst = store.state.skillMastery?.[hero.id]?.['realm:starlight_runner']?.attempts || 0;

  assert.strictEqual(first.success, true);
  assert.ok(coinsAfterFirst > 0);
  assert.ok(petXpAfterFirst > initialPetXp);
  assert.strictEqual(historyAfterFirst, 1);

  // Second call with identical roundId returns cached result without mutating state
  const duplicate = store.recordArcadeResult('starlight_runner', 150, {
    cleared: true,
    difficulty: 'medium',
    roundId: 'round_token_abc_1'
  });

  assert.deepStrictEqual(duplicate, first, 'Duplicate roundId returns identical cached result');
  assert.strictEqual(hero.coins, coinsAfterFirst, 'Duplicate roundId does not award duplicate coins');
  assert.strictEqual(
    store.getPetXp ? store.getPetXp('2') : (hero.petXpMap['2'] || 0),
    petXpAfterFirst,
    'Duplicate roundId does not award duplicate sparks'
  );
  assert.deepStrictEqual(hero.arcadeHighScores.starlight_runner, scoresAfterFirst, 'Duplicate roundId does not duplicate high scores');
  assert.strictEqual(hero.arcadeSessionHistory.length, historyAfterFirst, 'Duplicate roundId does not duplicate session history');
  assert.strictEqual(
    store.state.skillMastery?.[hero.id]?.['realm:starlight_runner']?.attempts || 0,
    attemptsAfterFirst,
    'Duplicate roundId does not duplicate skill attempts'
  );

  // Backward compatibility: calls without roundId still settle every time
  const legacy1 = store.recordArcadeResult('starlight_runner', 60, { cleared: false });
  const coinsAfterLegacy1 = hero.coins;
  const legacy2 = store.recordArcadeResult('starlight_runner', 60, { cleared: false });
  assert.strictEqual(legacy1.success, true);
  assert.strictEqual(legacy2.success, true);
  assert.ok(hero.coins > coinsAfterLegacy1, 'Calls without roundId remain backward compatible');
  assert.strictEqual(hero.arcadeSessionHistory.length, 3);
});

await test('6. Play Again & Restart Round reset currentScore to 0, mint new roundId, and exiting at 0 awards no phantom rewards', async () => {
  const hero = resetHeroState();
  const originalLoader = ENGINE_LOADERS.starlight_runner;
  let capturedOptions = null;

  class ResettableEngine {
    constructor(_canvas, opts) {
      capturedOptions = opts;
      this.restarts = 0;
    }
    start() {}
    pause() {}
    resume() {}
    restart() {
      this.restarts += 1;
      capturedOptions.onScoreUpdate(0);
    }
    destroy() {}
  }

  ENGINE_LOADERS.starlight_runner = () => Promise.resolve(ResettableEngine);

  try {
    const modal = new ArcadeModal('starlight_runner');
    modal.open();
    await modal._engineLoadPromise;

    const roundId1 = modal.roundId;
    capturedOptions.onScoreUpdate(110);
    assert.strictEqual(modal.currentScore, 110);

    // Pause -> Restart Round -> score resets to 0 and new roundId minted
    modal.togglePause(true);
    const restartBtn = modal.modalEl.querySelector('#arcade-restart-btn');
    restartBtn.click();

    const roundId2 = modal.roundId;
    assert.notStrictEqual(roundId2, roundId1, 'Restart Round mints a new roundId');
    assert.strictEqual(modal.currentScore, 0, 'Restart Round resets currentScore to 0');
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.READY);

    // Score again and finish round -> Game Over -> Play Again
    capturedOptions.onScoreUpdate(140);
    modal.handleGameOver(140, { cleared: true });
    const coinsAfterRound2 = hero.coins;
    const historyAfterRound2 = hero.arcadeSessionHistory.length;
    assert.strictEqual(historyAfterRound2, 1);

    const playAgainBtn = modal.modalEl.querySelector('#arcade-play-again-btn');
    assert.ok(playAgainBtn, 'Play Again button rendered on Game Over overlay');
    playAgainBtn.click();

    const roundId3 = modal.roundId;
    assert.notStrictEqual(roundId3, roundId2, 'Play Again mints a new roundId');
    assert.strictEqual(modal.currentScore, 0, 'Play Again resets currentScore to 0');
    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.READY);

    // Exit immediately at 0 points -> closes modal with zero phantom rewards
    const exitBtn = modal.modalEl.querySelector('#arcade-exit-btn');
    exitBtn.click();

    assert.strictEqual(modal.modalState, ARCADE_MODAL_STATES.CLOSED, 'Exiting at 0 points closes modal');
    assert.strictEqual(hero.coins, coinsAfterRound2, 'Exiting at 0 points awards zero phantom coins');
    assert.strictEqual(hero.arcadeSessionHistory.length, historyAfterRound2, 'Exiting at 0 points records zero phantom history entries');
  } finally {
    ENGINE_LOADERS.starlight_runner = originalLoader;
  }
});

await test('7. BaseArcadeGame.resetLoop() emits onScoreUpdate(0) across all four mini-game engines on restart()', () => {
  const engines = [
    ['StarlightRunnerGame', StarlightRunnerGame],
    ['GermBustersGame', GermBustersGame],
    ['BubbleCannonGame', BubbleCannonGame],
    ['MazeExplorerGame', MazeExplorerGame]
  ];

  for (const [name, EngineClass] of engines) {
    const reportedScores = [];
    const canvas = createMockCanvas();
    const game = new EngineClass(canvas, {
      difficulty: 'medium',
      onScoreUpdate: (score) => reportedScores.push(score)
    });
    game.score = 180;
    reportedScores.length = 0;

    game.restart();

    assert.strictEqual(game.score, 0, `${name}.restart() resets score to 0`);
    assert.strictEqual(reportedScores.at(-1), 0, `${name}.restart() emits onScoreUpdate(0) via resetLoop()`);
    game.destroy();
  }
});

console.log(`\nARCADE MODAL STATE & SETTLEMENT RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
