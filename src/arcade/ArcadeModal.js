/**
 * ArcadeModal.js
 * 
 * Universal Full-Screen Touch Canvas Modal for the 4 Starlight Arcade Mini-Games.
 * Provides responsive HTML5 Canvas hosting, high-DPI scaling, toddler-accessible
 * Pause, Resume, Restart, Sound Mute, and Exit controls.
 * 
 * Complies strictly with the Explorer Palette:
 * #09141e Midnight Slate, #10b981 Emerald, #00d2d3 Cyan, #f59e0b Solar Amber, #ffb961 Warm Amber.
 * ZERO pink or purple.
 */

import { store } from '../state/store.js';
import { HABIT_COINS, formatCompanionBedtimeFallback } from '../utils/userCopy.js';
import { renderCompanionBadgeHtml } from '../components/companionDisplay.js';
import { Sound } from '../audio/sfx.js';
import { countScreenMinute, sendScreenMinutes } from '../services/screenMinutes.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import {
  initModalDialogA11y,
  captureOpenerForExternalModal,
  syncModalDialogA11y,
  registerModalDismissHandler
} from '../utils/modalDialogA11y.js';

import { ARCADE_GAMES_METADATA } from './arcadeMetadata.js';
import { ARCADE_DIFFICULTY_TIERS, normalizeArcadeDifficulty } from './BaseArcadeGame.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import { renderIcon } from '../utils/icon.js';
import {
  renderDecorativeIcon,
  renderToggleButton,
  syncToggleButton
} from '../utils/ariaControls.js';

export { ARCADE_GAMES_METADATA };

export const ARCADE_MODAL_STATES = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  PAUSED: 'paused',
  GAMEOVER: 'gameover',
  ERROR: 'error',
  CLOSED: 'closed'
});

export const ENGINE_LOADERS = {
  starlight_runner: () => import('./StarlightRunnerGame.js').then((mod) => mod.StarlightRunnerGame),
  germ_busters: () => import('./GermBustersGame.js').then((mod) => mod.GermBustersGame),
  bubble_cannon: () => import('./BubbleCannonGame.js').then((mod) => mod.BubbleCannonGame),
  maze_explorer: () => import('./MazeExplorerGame.js').then((mod) => mod.MazeExplorerGame)
};

let roundIdSeq = 0;

const DIFFICULTY_BUTTON_CONFIG = Object.freeze({
  easy: { icon: '👶', label: 'Easy' },
  medium: { icon: '🚀', label: 'Medium' },
  hard: { icon: '⚡', label: 'Hard' }
});

function renderDifficultyButtonContent(difficulty) {
  const entry = DIFFICULTY_BUTTON_CONFIG[difficulty] || DIFFICULTY_BUTTON_CONFIG.medium;
  return `<span>${renderDecorativeIcon(entry.icon)} ${entry.label}</span>`;
}

// The open arcade dialog, so Escape can act like its own Exit / Back button.
let activeArcadeModal = null;

export class ArcadeModal {
  static SCREEN_TIME_TICK_MS = 60000;

  constructor(gameId, options = {}) {
    this.gameId = gameId;
    this.meta = ARCADE_GAMES_METADATA[gameId] || ARCADE_GAMES_METADATA.starlight_runner;
    this.options = options;
    this.modalEl = null;
    this.canvasEl = null;
    this.gameInstance = null;

    const state = store.getState ? store.getState() : {};
    const hero = state.selectedHero;
    this.hero = hero;
    this.activePet = store.getActivePet();
    const resolvedDifficulty = (typeof store.getEffectiveDifficulty === 'function'
      ? store.getEffectiveDifficulty(hero?.id, 'general')
      : null) || resolveHeroPersonalization(hero, state?.parentSettings)?.gameDifficulty;
    this.difficulty = normalizeArcadeDifficulty(
      options.difficulty || resolvedDifficulty,
      Boolean(options.toddlerMode)
    );
    this.toddlerMode = this.difficulty === 'easy';

    this.isMuted = Sound.isMuted();
    this.isPaused = false;
    this.isGameOver = false;
    this.isClosed = false;
    this.modalState = ARCADE_MODAL_STATES.LOADING;
    this._engineLoadToken = 0;
    this._engineLoadPromise = null;

    this.currentScore = 0;
    this.lastRewardResult = null;
    this.roundId = this.mintRoundId();

    this.handleResize = this.handleResize.bind(this);
    this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
    this.screenTimeTimer = null;
    // Coins from the round that the lock ended, for the lock screen.
    this.keptCoins = Math.max(0, Math.trunc(Number(options.keptCoins) || 0));
  }

  mintRoundId() {
    roundIdSeq += 1;
    return `arcade_${this.gameId || 'game'}_${Date.now()}_${roundIdSeq}`;
  }

  setModalState(nextState) {
    this.modalState = nextState;
    this.isPaused = nextState === ARCADE_MODAL_STATES.PAUSED;
    this.isGameOver = nextState === ARCADE_MODAL_STATES.GAMEOVER;
    this.isClosed = nextState === ARCADE_MODAL_STATES.CLOSED;

    if (!this.modalEl) return;
    if (typeof this.modalEl.setAttribute === 'function') {
      this.modalEl.setAttribute('data-modal-state', nextState);
    }

    const loadingOverlay = this.modalEl.querySelector('#arcade-loading-overlay');
    if (loadingOverlay) {
      if (nextState === ARCADE_MODAL_STATES.LOADING) {
        loadingOverlay.classList.remove('hidden');
      } else {
        loadingOverlay.classList.add('hidden');
      }
    }

    const errorOverlay = this.modalEl.querySelector('#arcade-error-overlay');
    if (errorOverlay) {
      if (nextState === ARCADE_MODAL_STATES.ERROR) {
        errorOverlay.classList.remove('hidden');
      } else {
        errorOverlay.classList.add('hidden');
      }
    }

    const touchControls = this.modalEl.querySelector('#arcade-touch-controls');
    if (touchControls) {
      if (nextState === ARCADE_MODAL_STATES.READY) {
        touchControls.classList.remove('hidden');
      } else {
        touchControls.classList.add('hidden');
      }
    }

    const controlsInteractive = (
      nextState === ARCADE_MODAL_STATES.READY ||
      nextState === ARCADE_MODAL_STATES.PAUSED
    );
    const modeBtn = this.modalEl.querySelector('#arcade-mode-toggle-btn');
    const pauseBtn = this.modalEl.querySelector('#arcade-pause-btn');
    [modeBtn, pauseBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !controlsInteractive;
      if (controlsInteractive) {
        if (typeof btn.removeAttribute === 'function') btn.removeAttribute('disabled');
        btn.classList.remove('opacity-40', 'cursor-not-allowed');
      } else {
        if (typeof btn.setAttribute === 'function') btn.setAttribute('disabled', '');
        btn.classList.add('opacity-40', 'cursor-not-allowed');
      }
    });
  }

  open() {
    this.isClosed = false;
    initModalDialogA11y();
    this.dialogOpener = captureOpenerForExternalModal();
    // Check bedtime curfew / screen time lock first!
    if (store.isScreenTimeLocked && store.isScreenTimeLocked(this.hero)) {
      this.renderCurfewLockModal();
      return;
    }

    this.renderModal();
    this._engineLoadPromise = this.initCanvasAndGame();
    window.addEventListener('resize', this.handleResize);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.startScreenTimeTracking();
  }

  handleVisibilityChange() {
    if (this.isClosed || this.isGameOver || !this.gameInstance || typeof document === 'undefined') return;
    if (document.hidden) {
      if (typeof this.gameInstance.pause === 'function') {
        this.gameInstance.pause();
      }
    } else if (!this.isPaused) {
      if (typeof this.gameInstance.resume === 'function') {
        this.gameInstance.resume();
      }
    }
  }

  // Every minute of play counts toward the kid's daily cap and spends banked
  // minutes (Parent Panel > Screen Time Bank). Paused or hidden minutes don't count.
  startScreenTimeTracking() {
    this.stopScreenTimeTracking();
    if (!this.hero?.id || typeof store.consumeScreenTime !== 'function') return;
    this.screenTimeTimer = setInterval(() => {
      if (this.modalState !== ARCADE_MODAL_STATES.READY || this.isPaused || this.isGameOver) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const res = store.consumeScreenTime(this.hero.id, 1);
      countScreenMinute(this.hero.id);
      if (res && res.locked) {
        this.keptCoins = this.payStoppedRound();
        this.close();
        this.renderCurfewLockModal();
      }
    }, ArcadeModal.SCREEN_TIME_TICK_MS);
  }

  // The lock ends the round here. It pays the same as leaving with these points.
  payStoppedRound() {
    if (this.isGameOver || !(this.currentScore > 0) || !store.recordArcadeResult) return 0;
    const result = store.recordArcadeResult(this.gameId, this.currentScore, {
      cleared: false,
      difficulty: this.difficulty,
      roundId: this.roundId,
      begun: true,
      cut: true
    });
    return result?.coinsWon || 0;
  }

  stopScreenTimeTracking() {
    if (this.screenTimeTimer) {
      clearInterval(this.screenTimeTimer);
      this.screenTimeTimer = null;
    }
  }

  close() {
    this.setModalState(ARCADE_MODAL_STATES.CLOSED);
    this._engineLoadToken++;
    this.stopScreenTimeTracking();
    sendScreenMinutes();
    try {
      if (typeof stopCompanionAudio === 'function') stopCompanionAudio();
    } catch (e) {
      ignoreExpectedError('companion audio already stopped when closing arcade', e);
    }
    if (this.gameInstance) {
      this.gameInstance.destroy();
      this.gameInstance = null;
    }
    window.removeEventListener('resize', this.handleResize);
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.modalEl) {
      if (this.modalEl.parentNode) {
        this.modalEl.parentNode.removeChild(this.modalEl);
      } else if (typeof this.modalEl.remove === 'function') {
        this.modalEl.remove();
      }
    }
    this.modalEl = null;
    if (activeArcadeModal === this) activeArcadeModal = null;
    syncModalDialogA11y();
    Sound.click();
    store.notify();
  }

  renderCurfewLockModal() {
    const existing = document.getElementById('arcade-modal-root');
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = 'arcade-modal-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Arcade game');
    root.setAttribute('data-modal-id', 'arcade');
    root.setAttribute('data-modal-initial-focus', 'dialog');
    root.setAttribute('tabindex', '-1');
    root.className = 'fixed inset-0 z-50 bg-[#09141e]/95 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in select-none';

    const activePet = this.activePet || (typeof store.getActivePet === 'function' ? store.getActivePet() : null);
    const activeView = store.getState?.()?.activeView;
    const isMovementHubContext = activeView === 'dance_party' || activeView === 'movement_hub' || activeView === 'dino_workout';
    const exitButtonLabel = isMovementHubContext ? 'BACK TO MOVEMENT HUB 🌟' : 'CLOSE ARCADE 🌟';
    const lockMsg = store.getScreenTimeLockMessage
      ? store.getScreenTimeLockMessage(this.hero)
      : formatCompanionBedtimeFallback(activePet);
    const reason = store.getScreenTimeLockReason ? store.getScreenTimeLockReason(this.hero) : null;
    const reasonLabel = {
      paused: 'Paused by a grown-up',
      daily_cap: "Today's screen time is all used up",
      bank_empty: 'Out of screen minutes',
      curfew: "It's bedtime"
    }[reason] || '';

    root.innerHTML = `
      <div class="w-full max-w-md bg-[#0d2235] border-3 border-amber-500/50 rounded-3xl p-6 text-center flex flex-col items-center gap-4 card-shadow">
        <div class="relative shrink-0 animate-bounce">
          <div class="w-20 h-20 rounded-2xl bg-amber-500/20 border-3 border-amber-400 flex items-center justify-center overflow-hidden">
            ${renderCompanionBadgeHtml(activePet, {
              imgClassName: 'w-full h-full object-cover select-none',
              emojiClassName: 'text-4xl leading-none select-none'
            })}
          </div>
          <span aria-hidden="true" class="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center ring-2 ring-[#0d2235] text-sm shadow-sm">🌙</span>
        </div>
        <h2 class="font-headline text-xl font-black text-amber-300">Screen Time Lock Active</h2>
        ${reasonLabel ? `<p class="text-xs font-black uppercase tracking-wider text-amber-200/80">${escapeHtml(reasonLabel)}</p>` : ''}
        <p class="text-sm font-bold text-inverse-surface leading-relaxed">${escapeHtml(lockMsg)}</p>
        ${this.keptCoins > 0 ? `<p data-kept-coins class="text-sm font-black text-amber-300">You keep the ${this.keptCoins} ${this.keptCoins === 1 ? 'coin' : 'coins'} from this round! 🪙</p>` : ''}
        <button id="curfew-close-btn" class="w-full bg-primary text-on-primary font-headline text-sm font-black py-3.5 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">
          ${exitButtonLabel}
        </button>
      </div>
    `;

    document.body.appendChild(root);
    this.modalEl = root;
    activeArcadeModal = this;
    syncModalDialogA11y({ externalOpener: this.dialogOpener });

    const closeBtn = root.querySelector('#curfew-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        this.close();
      });
    }
  }

  renderModal() {
    const existing = document.getElementById('arcade-modal-root');
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = 'arcade-modal-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Arcade game');
    root.setAttribute('data-modal-id', 'arcade');
    root.setAttribute('data-modal-initial-focus', 'dialog');
    root.setAttribute('tabindex', '-1');
    root.className = 'fixed inset-0 z-50 bg-[#09141e]/98 backdrop-blur-md flex flex-col animate-fade-in select-none';

    const petName = this.activePet ? escapeHtml(this.activePet.name) : 'Companion';
    const topScores = store.getArcadeHighScores ? store.getArcadeHighScores(this.gameId, this.hero) : [];
    const bestScore = topScores.length > 0 ? topScores[0] : 0;

    root.innerHTML = `
      <!-- Top Control Bar -->
      <header class="flex items-center justify-between px-3 sm:px-6 py-3 bg-[#0d2235]/90 border-b-2 border-secondary/30 shrink-0">
        
        <!-- Left: Exit Button -->
        <button type="button" id="arcade-exit-btn" aria-label="Exit" class="min-w-[44px] min-h-[44px] bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2 rounded-xl border border-surface-container-highest flex items-center justify-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })}
          <span class="hidden sm:inline">Exit</span>
        </button>

        <!-- Center: Game Title & Pet Badge -->
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-2xl shrink-0" aria-hidden="true">${this.meta.icon}</span>
          <div class="flex flex-col text-center min-w-0">
            <span class="font-headline text-xs sm:text-sm font-black text-inverse-surface leading-tight truncate">${this.meta.title}</span>
            <span class="text-[10px] font-bold text-secondary truncate">Hero Pet: ${petName} • 🏆 Best: ${bestScore}</span>
          </div>
        </div>

        <!-- Right: Audio, Toddler Mode, Pause -->
        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          
          <!-- 3-Tier Difficulty Toggle -->
          ${renderToggleButton({
            id: 'arcade-mode-toggle-btn',
            pressed: Boolean(this.toddlerMode),
            dataAttrs: { 'data-difficulty': this.difficulty },
            className: 'min-w-[44px] min-h-[44px] bg-surface-container hover:bg-surface-bright text-xs font-black px-2.5 py-1.5 rounded-xl border border-secondary/40 flex items-center justify-center gap-1 text-secondary active:scale-95',
            title: 'Switch difficulty (Easy / Medium / Hard)',
            content: renderDifficultyButtonContent(this.difficulty)
          })}

          <!-- Audio Mute Toggle -->
          ${renderToggleButton({
            id: 'arcade-sound-btn',
            pressed: Boolean(this.isMuted),
            ariaLabel: this.isMuted ? 'Unmute Sound' : 'Mute Sound',
            title: this.isMuted ? 'Unmute Sound' : 'Mute Sound',
            className: 'min-w-[44px] min-h-[44px] bg-surface-container hover:bg-surface-bright p-2 rounded-xl border border-surface-container-highest text-inverse-surface flex items-center justify-center active:scale-95',
            content: renderIcon(this.isMuted ? 'volume_off' : 'volume_up', { id: 'arcade-sound-icon', className: 'text-base' })
          })}

          <!-- Pause Button -->
          ${renderToggleButton({
            id: 'arcade-pause-btn',
            pressed: Boolean(this.isPaused),
            ariaLabel: this.isPaused ? 'Resume Game' : 'Pause Game',
            title: this.isPaused ? 'Resume Game' : 'Pause Game',
            className: 'min-w-[44px] min-h-[44px] bg-surface-container hover:bg-surface-bright p-2 rounded-xl border border-surface-container-highest text-inverse-surface flex items-center justify-center active:scale-95',
            content: renderIcon(this.isPaused ? 'play_arrow' : 'pause', { id: 'arcade-pause-icon', className: 'text-base' })
          })}
        </div>
      </header>

      <!-- Main Canvas Viewport Container -->
      <div id="arcade-viewport" class="relative flex-1 w-full flex items-center justify-center p-2 sm:p-4 overflow-hidden">
        <canvas id="arcade-canvas" tabindex="0" role="application" aria-label="${escapeHtml(this.meta.title)} interactive game canvas" class="block rounded-2xl shadow-2xl border-2 border-secondary/30 touch-none max-w-full max-h-full focus-visible:ring-2 focus-visible:ring-cyan-400"></canvas>

        <!-- Loading & Error Recovery Overlays -->
        <div id="arcade-loading-overlay" role="status" aria-live="polite" class="hidden absolute inset-0 bg-[#09141e]/92 backdrop-blur-sm z-20 flex flex-col items-center justify-center p-6 text-center animate-fade-in">
          <!-- Populated before awaiting engine load -->
        </div>

        <div id="arcade-error-overlay" role="alert" class="hidden absolute inset-0 bg-[#09141e]/94 backdrop-blur-sm z-20 flex flex-col items-center justify-center p-6 text-center animate-fade-in overflow-y-auto">
          <!-- Populated when engine load fails -->
        </div>

        <!-- Overlays (Pause, Game Over) -->
        <div id="arcade-pause-overlay" class="hidden absolute inset-0 bg-[#09141e]/90 backdrop-blur-sm z-20 flex flex-col items-center justify-center gap-4 p-6 text-center animate-fade-in">
          <div class="w-16 h-16 rounded-2xl bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center text-3xl">
            ⏸️
          </div>
          <h2 class="font-headline text-2xl font-black text-inverse-surface">Game Paused</h2>
          <div class="flex flex-col gap-2.5 w-full max-w-xs mt-2">
            <button id="arcade-resume-btn" type="button" class="min-h-[44px] bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn shadow-sm active:scale-95">
              RESUME GAME ▶️
            </button>
            <button id="arcade-finish-claim-btn" type="button" class="min-h-[44px] bg-surface-container text-amber-300 font-headline text-xs font-black py-2.5 rounded-xl border border-amber-400/40 chunky-btn-sm active:scale-95">
              FINISH & CLAIM REWARDS 🏆
            </button>
            <button id="arcade-restart-btn" type="button" class="min-h-[44px] bg-surface-container text-secondary font-headline text-xs font-black py-2.5 rounded-xl border border-secondary/40 chunky-btn-sm active:scale-95">
              RESTART ROUND 🔄
            </button>
            <button id="arcade-overlay-exit-btn" type="button" class="min-h-[44px] bg-surface-container-high text-on-surface-variant font-headline text-xs font-black py-2.5 rounded-xl chunky-btn-sm active:scale-95">
              EXIT TO ARCADE 🚪
            </button>
          </div>
        </div>

        <div id="arcade-gameover-overlay" class="hidden absolute inset-0 bg-[#09141e]/92 backdrop-blur-sm z-20 flex flex-col items-center justify-center gap-3.5 p-6 text-center animate-fade-in overflow-y-auto">
          <!-- Filled dynamically when round completes -->
        </div>

        <!-- Touch Controls Bar for Mobile Runner & Maze -->
        <div id="arcade-touch-controls" class="hidden absolute bottom-4 left-0 right-0 px-6 flex justify-between items-center pointer-events-none z-10">
          <!-- Populated if game requires explicit buttons -->
        </div>
      </div>
    `;

    document.body.appendChild(root);
    this.modalEl = root;
    activeArcadeModal = this;
    syncModalDialogA11y({ externalOpener: this.dialogOpener });

    this.bindModalEvents();
  }

  renderLoadingOverlay() {
    if (!this.modalEl) return;
    const overlay = this.modalEl.querySelector('#arcade-loading-overlay');
    if (!overlay) return;
    const activePet = this.activePet || (typeof store.getActivePet === 'function' ? store.getActivePet() : null);

    overlay.innerHTML = `
      <div class="w-full max-w-sm rounded-2xl bg-[#0d2235] border-2 border-secondary/50 p-6 flex flex-col items-center text-center shadow-lg gap-4">
        <div class="w-20 h-20 rounded-2xl bg-secondary/15 border-2 border-secondary/60 flex items-center justify-center overflow-hidden p-2 motion-safe:animate-pulse">
          ${renderCompanionBadgeHtml(activePet, {
            imgClassName: 'w-full h-full object-contain rounded-lg select-none',
            emojiClassName: 'text-4xl leading-none select-none'
          })}
        </div>
        <div class="flex flex-col gap-1">
          <h2 class="font-headline text-xl font-black text-inverse-surface">Loading ${escapeHtml(this.meta.title)}...</h2>
          <p class="text-sm font-bold text-on-surface-variant">Getting your game ready to play!</p>
        </div>
      </div>
    `;
  }

  renderErrorOverlay() {
    if (!this.modalEl) return;
    const overlay = this.modalEl.querySelector('#arcade-error-overlay');
    if (!overlay) return;
    const activePet = this.activePet || (typeof store.getActivePet === 'function' ? store.getActivePet() : null);

    overlay.innerHTML = `
      <div class="w-full max-w-sm rounded-2xl bg-[#0d2235] border-2 border-amber-400 p-6 flex flex-col items-center text-center shadow-lg">
        <div class="relative mb-4">
          <div class="w-24 h-24 rounded-2xl bg-amber-500/15 border-2 border-amber-400/60 flex items-center justify-center overflow-hidden p-2">
            ${renderCompanionBadgeHtml(activePet, {
              imgClassName: 'w-full h-full object-contain rounded-lg select-none',
              emojiClassName: 'text-5xl leading-none select-none'
            })}
          </div>
          <span aria-hidden="true" class="absolute -top-2 -right-2 w-8 h-8 rounded-full bg-amber-400 text-[#09141e] border-2 border-[#0d2235] flex items-center justify-center font-black text-base shadow-sm">!</span>
        </div>
        <h2 class="font-headline text-xl font-black text-inverse-surface mb-2">Could Not Load Game</h2>
        <p class="text-sm font-bold text-on-surface-variant leading-relaxed mb-6">${escapeHtml(this.meta.title)} had trouble starting. Check your connection and try again.</p>
        <div class="w-full flex flex-col gap-3">
          <button id="arcade-retry-load-btn" type="button" class="w-full min-h-[52px] min-w-[44px] rounded-xl bg-primary text-on-primary font-headline text-sm font-black chunky-btn shadow-chunky-sm active:scale-95 flex items-center justify-center">
            Try Again
          </button>
          <button id="arcade-error-exit-btn" type="button" class="w-full min-h-[52px] min-w-[44px] rounded-xl bg-surface-container border-2 border-secondary/50 text-inverse-surface font-headline text-sm font-black hover:bg-surface-bright active:scale-95 flex items-center justify-center">
            Back to Arcade
          </button>
        </div>
      </div>
    `;

    const retryBtn = overlay.querySelector('#arcade-retry-load-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        Sound.click();
        this._engineLoadPromise = this.initCanvasAndGame();
      });
    }

    const backBtn = overlay.querySelector('#arcade-error-exit-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        this.close();
      });
    }
  }

  bindModalEvents() {
    if (!this.modalEl) return;

    // Exit handler: if child has points mid-game, conclude round so they get coins
    const handleExitClick = () => {
      if (!this.isGameOver && this.modalState !== ARCADE_MODAL_STATES.GAMEOVER && this.currentScore > 0) {
        const pauseOverlay = this.modalEl?.querySelector('#arcade-pause-overlay');
        if (pauseOverlay) pauseOverlay.classList.add('hidden');
        this.handleGameOver(this.currentScore, { cleared: false, exited: true });
      } else {
        this.close();
      }
    };

    // Exit Buttons
    const exitBtn = this.modalEl.querySelector('#arcade-exit-btn');
    if (exitBtn) exitBtn.addEventListener('click', handleExitClick);

    const overlayExitBtn = this.modalEl.querySelector('#arcade-overlay-exit-btn');
    if (overlayExitBtn) overlayExitBtn.addEventListener('click', handleExitClick);

    const finishBtn = this.modalEl.querySelector('#arcade-finish-claim-btn');
    if (finishBtn) {
      finishBtn.addEventListener('click', () => {
        const pauseOverlay = this.modalEl?.querySelector('#arcade-pause-overlay');
        if (pauseOverlay) pauseOverlay.classList.add('hidden');
        this.handleGameOver(this.currentScore, { cleared: false, manualFinish: true });
      });
    }

    // Sound Toggle Button
    const soundBtn = this.modalEl.querySelector('#arcade-sound-btn');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        Sound.toggleMute();
        this.isMuted = Sound.isMuted();
        syncToggleButton(soundBtn, {
          pressed: this.isMuted,
          ariaLabel: this.isMuted ? 'Unmute Sound' : 'Mute Sound',
          title: this.isMuted ? 'Unmute Sound' : 'Mute Sound',
          icon: this.isMuted ? 'volume_off' : 'volume_up',
          iconSelector: '#arcade-sound-icon'
        });
      });
    }

    // 3-Tier Difficulty Toggle (Easy -> Medium -> Hard)
    const modeBtn = this.modalEl.querySelector('#arcade-mode-toggle-btn');
    if (modeBtn) {
      modeBtn.addEventListener('click', () => {
        if (
          !this.gameInstance ||
          this.modalState === ARCADE_MODAL_STATES.ERROR ||
          this.modalState === ARCADE_MODAL_STATES.GAMEOVER ||
          this.modalState === ARCADE_MODAL_STATES.CLOSED
        ) {
          return;
        }
        const currentIdx = ARCADE_DIFFICULTY_TIERS.indexOf(this.difficulty);
        const nextTier = ARCADE_DIFFICULTY_TIERS[(currentIdx + 1) % ARCADE_DIFFICULTY_TIERS.length];
        this.difficulty = nextTier;
        this.toddlerMode = nextTier === 'easy';
        modeBtn.setAttribute('data-difficulty', this.difficulty);
        syncToggleButton(modeBtn, {
          pressed: this.toddlerMode,
          content: renderDifficultyButtonContent(this.difficulty)
        });
        if (this.gameInstance) {
          if (typeof this.gameInstance.setDifficulty === 'function') {
            this.gameInstance.setDifficulty(this.difficulty);
          } else if (typeof this.gameInstance.setToddlerMode === 'function') {
            this.gameInstance.setToddlerMode(this.toddlerMode);
          } else {
            this.gameInstance.difficulty = this.difficulty;
            this.gameInstance.toddlerMode = this.toddlerMode;
            this.gameInstance.restart();
          }
        }
        Sound.click();
      });
    }

    // Pause / Resume
    const pauseBtn = this.modalEl.querySelector('#arcade-pause-btn');
    if (pauseBtn) {
      pauseBtn.addEventListener('click', () => {
        this.togglePause();
      });
    }

    const resumeBtn = this.modalEl.querySelector('#arcade-resume-btn');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => {
        this.togglePause(false);
      });
    }

    const restartBtn = this.modalEl.querySelector('#arcade-restart-btn');
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        this.restartRound();
      });
    }
  }

  restartRound() {
    if (this.isClosed || !this.modalEl || !this.gameInstance) return;

    // The last round could finish, but no new one starts while games are locked.
    if (store.isScreenTimeLocked && store.isScreenTimeLocked(this.hero)) {
      this.keptCoins = 0;
      this.close();
      this.renderCurfewLockModal();
      return;
    }

    this.currentScore = 0;
    this.lastRewardResult = null;
    this.roundId = this.mintRoundId();

    const pauseOverlay = this.modalEl.querySelector('#arcade-pause-overlay');
    if (pauseOverlay) pauseOverlay.classList.add('hidden');
    const gameOverOverlay = this.modalEl.querySelector('#arcade-gameover-overlay');
    if (gameOverOverlay) gameOverOverlay.classList.add('hidden');

    this.setModalState(ARCADE_MODAL_STATES.READY);

    const pauseBtn = this.modalEl.querySelector('#arcade-pause-btn');
    syncToggleButton(pauseBtn, {
      pressed: false,
      ariaLabel: 'Pause Game',
      title: 'Pause Game',
      icon: 'pause',
      iconSelector: '#arcade-pause-icon'
    });

    if (typeof this.gameInstance.restart === 'function') {
      this.gameInstance.restart();
    }
    if (typeof this.gameInstance.focusCanvas === 'function') {
      this.gameInstance.focusCanvas();
    }
    Sound.click();
  }

  togglePause(forceState = null) {
    if (
      !this.gameInstance ||
      !this.modalEl ||
      this.isClosed ||
      this.isGameOver ||
      this.modalState === ARCADE_MODAL_STATES.ERROR ||
      this.modalState === ARCADE_MODAL_STATES.GAMEOVER ||
      this.modalState === ARCADE_MODAL_STATES.CLOSED
    ) {
      return;
    }
    const nextPaused = forceState !== null ? Boolean(forceState) : !this.isPaused;
    this.setModalState(nextPaused ? ARCADE_MODAL_STATES.PAUSED : ARCADE_MODAL_STATES.READY);

    const overlay = this.modalEl.querySelector('#arcade-pause-overlay');
    const pauseBtn = this.modalEl.querySelector('#arcade-pause-btn');

    if (this.isPaused) {
      this.gameInstance.pause();
      if (overlay) overlay.classList.remove('hidden');
    } else {
      if (overlay) overlay.classList.add('hidden');
      this.gameInstance.resume();
    }

    syncToggleButton(pauseBtn, {
      pressed: this.isPaused,
      ariaLabel: this.isPaused ? 'Resume Game' : 'Pause Game',
      title: this.isPaused ? 'Resume Game' : 'Pause Game',
      icon: this.isPaused ? 'play_arrow' : 'pause',
      iconSelector: '#arcade-pause-icon'
    });
    Sound.click();
  }

  async initCanvasAndGame() {
    if (this.isClosed || !this.modalEl) return null;
    this.canvasEl = this.modalEl.querySelector('#arcade-canvas');
    if (!this.canvasEl) return null;

    this.setModalState(ARCADE_MODAL_STATES.LOADING);
    this.renderLoadingOverlay();
    this.handleResize();

    const resolvedGameId = ENGINE_LOADERS[this.gameId] ? this.gameId : 'starlight_runner';
    const loadToken = ++this._engineLoadToken;
    let GameClass;
    try {
      GameClass = await ENGINE_LOADERS[resolvedGameId]();
    } catch (err) {
      reportError(err, { service: 'ArcadeModal', op: 'loadGameEngine', gameId: resolvedGameId });
      if (this.isClosed || loadToken !== this._engineLoadToken || !this.modalEl) {
        return null;
      }
      this.setModalState(ARCADE_MODAL_STATES.ERROR);
      this.renderErrorOverlay();
      return null;
    }

    if (this.isClosed || loadToken !== this._engineLoadToken || !this.modalEl || !this.canvasEl) {
      return null;
    }

    if (resolvedGameId === 'starlight_runner') {
      this.setupRunnerTouchButton();
    } else if (resolvedGameId === 'germ_busters') {
      this.setupGermBustersControls();
    } else if (resolvedGameId === 'bubble_cannon') {
      this.setupBubbleCannonControls();
    } else if (resolvedGameId === 'maze_explorer') {
      this.setupMazeTouchDPad();
    }

    this.currentScore = 0;
    this.lastRewardResult = null;
    this.roundId = this.mintRoundId();

    const gameOptions = {
      pet: this.activePet,
      difficulty: this.difficulty,
      toddlerMode: this.toddlerMode,
      onScoreUpdate: (score) => {
        this.currentScore = score;
      },
      onGameOver: (finalScore, stats) => {
        this.handleGameOver(finalScore, stats);
      },
      onVoiceCheer: (phrase) => {
        if (this.isMuted || Sound.isMuted()) return;
        try {
          const petId = this.activePet ? this.activePet.id : 'rex';
          speakCompanion(phrase, petId).catch((err) => {
            reportError(err, { service: 'ArcadeModal', op: 'voiceCheer' });
          });
        } catch (e) {
          reportError(e, { service: 'ArcadeModal', op: 'voiceCheer' });
        }
      }
    };

    this.gameInstance = new GameClass(this.canvasEl, gameOptions);
    this.setModalState(ARCADE_MODAL_STATES.READY);
    this.gameInstance.start();
    if (typeof this.gameInstance.focusCanvas === 'function') {
      this.gameInstance.focusCanvas();
    }
    return this.gameInstance;
  }

  setupBubbleCannonControls() {
    const controls = this.modalEl.querySelector('#arcade-touch-controls');
    if (!controls) return;
    controls.innerHTML = `
      <div class="pointer-events-auto mx-auto flex items-center gap-2.5 bg-[#0d1523]/95 border border-cyan-500/40 rounded-2xl px-3 py-2 shadow-xl backdrop-blur-md" role="group" aria-label="Bubble Cannon controls">
        <button id="touch-cannon-left-btn" type="button" aria-label="Aim Left" class="min-w-[44px] min-h-[44px] px-4 py-2 rounded-xl bg-[#142033] hover:bg-[#1b2c45] border border-cyan-400/50 text-cyan-200 font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400">
          <span aria-hidden="true">⬅️</span>
          <span>Aim Left</span>
        </button>
        <button id="touch-cannon-fire-btn" type="button" aria-label="Fire Orb" class="min-w-[44px] min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 border-2 border-cyan-300 text-[#09141e] font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 shadow-lg active:scale-95 focus-visible:ring-2 focus-visible:ring-amber-300">
          <span aria-hidden="true">🫧</span>
          <span>Fire</span>
        </button>
        <button id="touch-cannon-right-btn" type="button" aria-label="Aim Right" class="min-w-[44px] min-h-[44px] px-4 py-2 rounded-xl bg-[#142033] hover:bg-[#1b2c45] border border-cyan-400/50 text-cyan-200 font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400">
          <span>Aim Right</span>
          <span aria-hidden="true">➡️</span>
        </button>
      </div>
    `;

    const leftBtn = controls.querySelector('#touch-cannon-left-btn');
    const fireBtn = controls.querySelector('#touch-cannon-fire-btn');
    const rightBtn = controls.querySelector('#touch-cannon-right-btn');

    if (leftBtn) {
      leftBtn.addEventListener('click', () => {
        if (this.gameInstance && typeof this.gameInstance.aimLeft === 'function') {
          this.gameInstance.aimLeft();
        }
      });
    }
    if (fireBtn) {
      fireBtn.addEventListener('click', () => {
        if (this.gameInstance && typeof this.gameInstance.fireOrb === 'function') {
          this.gameInstance.fireOrb();
        }
      });
    }
    if (rightBtn) {
      rightBtn.addEventListener('click', () => {
        if (this.gameInstance && typeof this.gameInstance.aimRight === 'function') {
          this.gameInstance.aimRight();
        }
      });
    }
  }

  setupGermBustersControls() {
    const controls = this.modalEl.querySelector('#arcade-touch-controls');
    if (!controls) return;
    const buttonsHtml = [1, 2, 3, 4, 5, 6].map((num, idx) => `
      <button type="button" data-burrow-index="${idx}" aria-label="Whack Burrow ${num}" class="min-w-[44px] min-h-[44px] px-3 py-2 rounded-xl bg-[#142033] hover:bg-[#1b2c45] border border-cyan-400/50 text-cyan-200 font-headline text-xs font-black flex items-center justify-center gap-1 active:scale-95 focus-visible:ring-2 focus-visible:ring-amber-400">
        <span>Burrow ${num}</span>
      </button>
    `).join('');

    controls.innerHTML = `
      <div class="pointer-events-auto mx-auto grid grid-cols-3 sm:grid-cols-6 gap-1.5 bg-[#0d1523]/95 border border-cyan-500/40 rounded-2xl p-2 shadow-xl backdrop-blur-md" role="group" aria-label="Germ Busters burrow buttons">
        ${buttonsHtml}
      </div>
    `;

    controls.querySelectorAll('button[data-burrow-index]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-burrow-index'));
        if (this.gameInstance && typeof this.gameInstance.whackBurrowByIndex === 'function') {
          this.gameInstance.whackBurrowByIndex(idx);
        }
      });
    });
  }

  bindControlActivation(btn, onActivate) {
    if (!btn || typeof onActivate !== 'function') return;

    let handledByPointerDown = false;
    let resetTimer = null;

    const clearPendingPointerFlag = () => {
      handledByPointerDown = false;
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    btn.addEventListener('pointerdown', (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      handledByPointerDown = true;
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
      }
      resetTimer = setTimeout(() => {
        handledByPointerDown = false;
        resetTimer = null;
      }, 400);
      resetTimer?.unref?.();
      onActivate(e);
    });

    btn.addEventListener('pointercancel', clearPendingPointerFlag);

    btn.addEventListener('click', (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (handledByPointerDown) {
        clearPendingPointerFlag();
        return;
      }
      onActivate(e);
    });
  }

  setupRunnerTouchButton() {
    const controls = this.modalEl.querySelector('#arcade-touch-controls');
    if (!controls) return;
    controls.innerHTML = `
      <div></div>
      <div role="group" aria-label="Starlight Runner controls">
        <button id="touch-runner-jump-btn" type="button" aria-label="Jump" class="pointer-events-auto w-24 h-24 rounded-full bg-linear-to-b from-emerald-500 to-emerald-700 border-4 border-cyan-300 text-white font-headline text-sm font-black shadow-2xl active:scale-90 focus-visible:ring-2 focus-visible:ring-cyan-400 flex flex-col items-center justify-center">
          <span class="text-2xl" aria-hidden="true">⬆️</span>
          <span>JUMP</span>
        </button>
      </div>
    `;
    const btn = controls.querySelector('#touch-runner-jump-btn');
    if (btn) {
      this.bindControlActivation(btn, () => {
        if (this.gameInstance && typeof this.gameInstance.jump === 'function') {
          this.gameInstance.jump();
        }
      });
    }
  }

  setupMazeTouchDPad() {
    const controls = this.modalEl.querySelector('#arcade-touch-controls');
    if (!controls) return;
    controls.innerHTML = `
      <div class="pointer-events-auto grid grid-cols-3 gap-1.5 w-44" role="group" aria-label="Maze directional controls">
        <div></div>
        <button type="button" data-dpad="up" aria-label="Move Up" class="h-12 rounded-xl bg-surface-container border-2 border-secondary/50 text-xl font-black text-secondary flex items-center justify-center active:scale-90 focus-visible:ring-2 focus-visible:ring-cyan-400"><span aria-hidden="true">⬆️</span></button>
        <div></div>
        <button type="button" data-dpad="left" aria-label="Move Left" class="h-12 rounded-xl bg-surface-container border-2 border-secondary/50 text-xl font-black text-secondary flex items-center justify-center active:scale-90 focus-visible:ring-2 focus-visible:ring-cyan-400"><span aria-hidden="true">⬅️</span></button>
        <button type="button" data-dpad="down" aria-label="Move Down" class="h-12 rounded-xl bg-surface-container border-2 border-secondary/50 text-xl font-black text-secondary flex items-center justify-center active:scale-90 focus-visible:ring-2 focus-visible:ring-cyan-400"><span aria-hidden="true">⬇️</span></button>
        <button type="button" data-dpad="right" aria-label="Move Right" class="h-12 rounded-xl bg-surface-container border-2 border-secondary/50 text-xl font-black text-secondary flex items-center justify-center active:scale-90 focus-visible:ring-2 focus-visible:ring-cyan-400"><span aria-hidden="true">➡️</span></button>
      </div>
      <div></div>
    `;

    controls.querySelectorAll('button[data-dpad]').forEach(btn => {
      this.bindControlActivation(btn, () => {
        const dir = btn.getAttribute('data-dpad');
        if (this.gameInstance && typeof this.gameInstance.tryMove === 'function') {
          if (dir === 'up') this.gameInstance.tryMove(0, -1);
          if (dir === 'down') this.gameInstance.tryMove(0, 1);
          if (dir === 'left') this.gameInstance.tryMove(-1, 0);
          if (dir === 'right') this.gameInstance.tryMove(1, 0);
        }
      });
    });
  }

  handleResize() {
    if (!this.canvasEl || !this.modalEl) return;
    const viewport = this.modalEl.querySelector('#arcade-viewport');
    if (!viewport) return;

    const hasBottomTouchBar = (
      this.gameId === 'starlight_runner' ||
      this.gameId === 'maze_explorer' ||
      this.gameId === 'bubble_cannon' ||
      this.gameId === 'germ_busters'
    );
    const bottomReserve = hasBottomTouchBar ? 84 : 24;

    const availableW = viewport.clientWidth - 24;
    const availableH = viewport.clientHeight - bottomReserve;

    // Standard aspect ratio: 16:10 or 3:2
    let w = Math.min(availableW, 680);
    let h = Math.min(availableH, Math.floor(w * 0.62));
    if (h > availableH) {
      h = availableH;
      w = Math.floor(h / 0.62);
    }

    this.canvasEl.width = Math.max(320, w);
    this.canvasEl.height = Math.max(240, h);

    if (this.gameInstance) {
      if (typeof this.gameInstance.resize === 'function') {
        this.gameInstance.resize(this.canvasEl.width, this.canvasEl.height);
      } else {
        this.gameInstance.width = this.canvasEl.width;
        this.gameInstance.height = this.canvasEl.height;
      }
    }
  }

  handleGameOver(finalScore, stats = {}) {
    if (
      this.isClosed ||
      this.isGameOver ||
      this.modalState === ARCADE_MODAL_STATES.GAMEOVER ||
      !this.modalEl
    ) {
      return;
    }
    this.setModalState(ARCADE_MODAL_STATES.GAMEOVER);

    const pauseOverlay = this.modalEl.querySelector('#arcade-pause-overlay');
    if (pauseOverlay) pauseOverlay.classList.add('hidden');

    if (this.gameInstance && typeof this.gameInstance.pause === 'function') {
      this.gameInstance.pause();
    }

    // Record score, adaptive mastery, & award Hero Coins + Pet Sparks via store
    const result = store.recordArcadeResult ? store.recordArcadeResult(this.gameId, finalScore, {
      ...stats,
      cleared: Boolean(stats.won || stats.cleared),
      won: Boolean(stats.won || stats.cleared),
      difficulty: this.difficulty,
      roundId: this.roundId,
      begun: true
    }) : { coinsWon: 10, sparksWon: 5, isNewHighScore: false, highScores: [finalScore] };

    this.lastRewardResult = result;

    try {
      confetti({
        particleCount: result.isNewHighScore ? 120 : 70,
        spread: 80,
        origin: { y: 0.5 },
        colors: ['#10b981', '#00d2d3', '#f59e0b', '#ffb961', '#ffffff']
      });
    } catch (e) {
      ignoreExpectedError('arcade celebration confetti skipped when canvas unavailable', e);
    }

    this.renderGameOverOverlay(finalScore, result, stats);
  }

  renderGameOverOverlay(finalScore, result) {
    if (!this.modalEl) return;
    const overlay = this.modalEl.querySelector('#arcade-gameover-overlay');
    if (!overlay) return;

    if (result.locked) {
      const activePet = this.activePet || (typeof store.getActivePet === 'function' ? store.getActivePet() : null);
      const bedtimeFallback = formatCompanionBedtimeFallback(activePet);
      overlay.innerHTML = `
        <div class="w-full max-w-sm bg-[#0d2235] border-3 border-amber-500/50 rounded-3xl p-5 sm:p-6 text-center flex flex-col items-center gap-3 card-shadow animate-bounce-slow">
          <div class="relative shrink-0">
            <div class="w-16 h-16 rounded-2xl bg-amber-500/20 border-2 border-amber-400 text-amber-300 flex items-center justify-center overflow-hidden">
              ${renderCompanionBadgeHtml(activePet, {
                imgClassName: 'w-full h-full object-cover select-none',
                emojiClassName: 'text-3xl leading-none select-none'
              })}
            </div>
            <span aria-hidden="true" class="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center ring-2 ring-[#0d2235] text-xs shadow-sm">🌙</span>
          </div>
          <div class="flex flex-col">
            <span class="text-[10px] font-black uppercase tracking-wider text-amber-400">
              BEDTIME CURFEW ACTIVE
            </span>
            <h2 class="font-headline text-2xl font-black text-inverse-surface mt-0.5">
              Round Saved! Score: ${finalScore}
            </h2>
          </div>
          <p class="text-xs font-bold text-inverse-surface leading-relaxed px-2 bg-surface-container p-3 rounded-xl border border-secondary/30">
            ${escapeHtml(result.lockMessage || bedtimeFallback)}
          </p>
          <button id="arcade-finish-exit-btn" type="button" class="w-full min-h-[44px] bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn shadow-chunky-sm active:scale-95 mt-2">
            BACK TO HUB 🌙
          </button>
        </div>
      `;
      overlay.classList.remove('hidden');
      const finishExitBtn = overlay.querySelector('#arcade-finish-exit-btn');
      if (finishExitBtn) {
        finishExitBtn.addEventListener('click', () => {
          this.close();
        });
      }
      return;
    }

    const topScores = result.highScores || [];
    const coinsWon = result.coinsWon || 0;
    const sparksWon = result.sparksWon || 0;
    const isNewHigh = result.isNewHighScore;

    overlay.innerHTML = `
      <div class="w-full max-w-sm bg-[#0d2235] border-3 ${isNewHigh ? 'border-amber-400 shadow-[0_0_35px_rgba(245,158,11,0.5)]' : 'border-secondary/50'} rounded-3xl p-5 sm:p-6 text-center flex flex-col items-center gap-3 card-shadow animate-bounce-slow">
        
        <div class="w-16 h-16 rounded-2xl ${isNewHigh ? 'bg-amber-500/20 border-2 border-amber-400 text-amber-300' : 'bg-emerald-500/20 border-2 border-emerald-400 text-emerald-300'} flex items-center justify-center text-3xl">
          ${isNewHigh ? '🏆' : '🎉'}
        </div>

        <div class="flex flex-col">
          <span class="text-[10px] font-black uppercase tracking-wider ${isNewHigh ? 'text-amber-400' : 'text-emerald-400'}">
            ${isNewHigh ? 'NEW HIGH SCORE!' : 'ROUND COMPLETE!'}
          </span>
          <h2 class="font-headline text-2xl font-black text-inverse-surface mt-0.5">
            Score: ${finalScore}
          </h2>
        </div>

        <!-- Reward Breakdown -->
        <div class="w-full grid grid-cols-2 gap-2.5 my-1">
          <div class="bg-surface-container p-2.5 rounded-xl border border-secondary/30 flex flex-col items-center">
            <span class="text-xl">🪙</span>
            <span class="font-headline text-sm font-black text-secondary">+${coinsWon} Coins</span>
            <span class="text-[9px] text-on-surface-variant">${result.coinsCapped ? "All of today's 50 game coins earned. Play on for fun!" : HABIT_COINS}</span>
          </div>

          <div class="bg-surface-container p-2.5 rounded-xl border border-amber-500/30 flex flex-col items-center">
            <span class="text-xl">⚡</span>
            <span class="font-headline text-sm font-black text-amber-400">+${sparksWon} Sparks</span>
            <span class="text-[9px] text-amber-300/80">Pet Training XP</span>
          </div>
        </div>

        <!-- Top 3 High Scores -->
        <div class="w-full bg-surface-container-high/80 rounded-xl p-2.5 border border-surface-container-highest text-left">
          <span class="text-[10px] font-black uppercase text-on-surface-variant block mb-1">Top High Scores</span>
          <div class="flex items-center justify-around text-xs font-black">
            <span>🥇 ${topScores[0] || finalScore}</span>
            <span>🥈 ${topScores[1] || '-'}</span>
            <span>🥉 ${topScores[2] || '-'}</span>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="w-full flex flex-col gap-2 mt-1">
          <button id="arcade-play-again-btn" type="button" class="w-full min-h-[44px] bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn shadow-chunky-sm active:scale-95">
            PLAY AGAIN 🔄
          </button>
          <button id="arcade-finish-exit-btn" type="button" class="w-full min-h-[44px] bg-surface-container text-on-surface font-headline text-xs font-black py-2.5 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            BACK TO ARCADE 🌟
          </button>
        </div>

      </div>
    `;

    overlay.classList.remove('hidden');

    const playAgainBtn = overlay.querySelector('#arcade-play-again-btn');
    if (playAgainBtn) {
      playAgainBtn.addEventListener('click', () => {
        this.restartRound();
      });
    }

    const finishExitBtn = overlay.querySelector('#arcade-finish-exit-btn');
    if (finishExitBtn) {
      finishExitBtn.addEventListener('click', () => {
        this.close();
      });
    }
  }
}

// Escape does what the on-screen Exit (or curfew Back) button does: a round in
// progress still ends through handleGameOver so the coins earned are kept.
registerModalDismissHandler('arcade', () => {
  const root = activeArcadeModal?.modalEl;
  const btn = root?.querySelector?.('#curfew-close-btn, #arcade-exit-btn');
  if (!btn) return false;
  btn.click();
  return true;
});
