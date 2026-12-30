
// Helper to map pediatric poses to 3D choreography moves
function getMoveForPose(pose) {
  if (!pose) return 'dino_march';
  const id = (pose.id || '').toLowerCase();
  const action = (pose.actionType || '').toLowerCase();

  if (id.includes('freeze') || action.includes('freeze')) return 'freeze_statue';
  if (id.includes('star') || id.includes('jack') || id.includes('jump')) return 'star_jump';
  if (id.includes('tail') || id.includes('wiggle') || id.includes('shake')) return 'tail_shake';
  if (id.includes('flight') || id.includes('hero') || id.includes('reach') || action.includes('stretch')) return 'superhero_flight';
  if (id.includes('slumber') || id.includes('breathe') || id.includes('calm') || action.includes('calm')) return 'slumber_sway';
  return 'dino_march';
}
import { renderDance3DViewer, initDance3DViewer, getActiveDance3DInstance, destroyDance3DViewer } from '../components/Dance3DViewer.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { reportError } from '../services/telemetryService.js';
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { COINS, GOLD_POINTS, PET_SPARKS, getCompanionCopy } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderPortraitFrame } from '../utils/portraitFrame.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { customPetsForHero } from '../state/customPets.js';
import { sanitizeAvatarUrl, sanitizeHexColor } from '../state/petProfileResolver.js';
import {
  MOVEMENT_ROUTINES,
  MOVEMENT_ROUTINE_FEVER_BONUS_SPARKS,
  getMovementRoutine,
  calculateMovementRoutineRewards
} from '../data/movementRoutinesData.js';
import { movementSynth } from '../audio/movementAudioSynthesizer.js';
import { Sound } from '../audio/sfx.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import { launchArcadeGame, closeActiveArcadeGame } from '../arcade/arcadeManager.js';
import { buildLabelInName, renderDecorativeIcon, renderTabList, renderTabPanel, attachTabListKeyboard, renderTimingControls, syncTimingControls, announceStatus } from '../utils/ariaControls.js';
import { renderIcon } from '../utils/icon.js';
import { createAdjustableTimer } from '../utils/adjustableTimer.js';
import { resolveHeroPersonalization, formatInterestEncouragement } from '../../shared/heroPersonalization.js';

// -------------------------------------------------------------
// Difficulty tiers: reuses each kid's existing gameDifficulty
// (easy = Toddler 3-4, medium = Kids 5-6, hard = Kids 7-9), the
// same field set in the Parent Portal for the quiz realms.
// -------------------------------------------------------------
function getDifficultyTier(hero) {
  return resolveHeroPersonalization(hero, store.getState?.()?.parentSettings).gameDifficulty;
}
function isToddlerHero(hero) {
  return store.isEasyMode ? store.isEasyMode() : getDifficultyTier(hero) === 'easy';
}

const TREAT_DIFFICULTY = {
  easy: { duration: 30, bubbleCount: 4, pointsPerPop: 10 },
  medium: { duration: 20, bubbleCount: 5, pointsPerPop: 10 },
  hard: { duration: 15, bubbleCount: 7, pointsPerPop: 15 }
};
const MEMORY_DIFFICULTY = {
  easy: { pairs: 3 },
  medium: { pairs: 4 },
  hard: { pairs: 6 }
};
const DISCO_DIFFICULTY = {
  easy: { goal: 5, timeLimit: 40 },
  medium: { goal: 8, timeLimit: 30 },
  hard: { goal: 12, timeLimit: 22 }
};
const MOVEMENT_ROUTINE_DIFFICULTY = {
  easy: { totalSec: 60, poseSec: 15 },
  medium: { totalSec: 75, poseSec: 18 },
  hard: { totalSec: 90, poseSec: 22 }
};
const COLOR_DASH_DIFFICULTY = {
  easy: { choices: 3, roundSeconds: 8, rounds: 6 },
  medium: { choices: 5, roundSeconds: 5, rounds: 8 },
  hard: { choices: 7, roundSeconds: 3, rounds: 10 }
};
const ECHO_MATCH_DIFFICULTY = {
  easy: { pads: 3, startLength: 2, maxLength: 5, stepMs: 750 },
  medium: { pads: 4, startLength: 3, maxLength: 8, stepMs: 550 },
  hard: { pads: 4, startLength: 4, maxLength: 12, stepMs: 380 }
};
const COLOR_SWATCHES = [
  { name: 'Red', hex: '#ef4444', symbol: '●', labelClass: 'bg-slate-950/60 text-white px-2.5 py-0.5 rounded-full' },
  { name: 'Blue', hex: '#3498db', symbol: '▲', labelClass: 'bg-slate-950/60 text-white px-2.5 py-0.5 rounded-full' },
  { name: 'Yellow', hex: '#f1c40f', symbol: '★', labelClass: 'text-slate-950' },
  { name: 'Green', hex: '#2ecc71', symbol: '■', labelClass: 'text-slate-950' },
  { name: 'Cyan', hex: '#00d2d3', symbol: '◆', labelClass: 'text-slate-950' },
  { name: 'Orange', hex: '#f97316', symbol: '⬟', labelClass: 'text-slate-950' },
  { name: 'Amber', hex: '#ffb961', symbol: '⬢', labelClass: 'text-slate-950' }
];
const ECHO_PADS = [
  { key: 'red', number: 1, label: 'Red', hex: '#ef4444', symbol: '●', labelClass: 'bg-slate-950/60 text-white px-3 py-1 rounded-xl', tone: 'chirp' },
  { key: 'blue', number: 2, label: 'Blue', hex: '#3498db', symbol: '▲', labelClass: 'bg-slate-950/60 text-white px-3 py-1 rounded-xl', tone: 'laser' },
  { key: 'yellow', number: 3, label: 'Yellow', hex: '#f1c40f', symbol: '★', labelClass: 'text-slate-950', tone: 'coin' },
  { key: 'green', number: 4, label: 'Green', hex: '#2ecc71', symbol: '■', labelClass: 'text-slate-950', tone: 'pop' }
];
const ECHO_PAD_BASE_CLASSES = 'echo-pad-btn h-24 rounded-2xl border-4 transition-all active:scale-90 flex flex-col items-center justify-center gap-0.5 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1e2b]';

// Helper to reliably get the pet's 3D figurine graphic
export function getPetDisplayAvatar(pet) {
  if (!pet) return 'assets/pets/rex.webp';
  return pet.avatar || (pet.key ? `assets/pets/${pet.key}.webp` : null) || PETS_DATABASE[0].avatar || 'assets/pets/rex.webp';
}

// -------------------------------------------------------------
// State Machine for Movement Hub & Mini-Games
// -------------------------------------------------------------
let arcadeMode = 'hub'; // 'hub', 'movement_session', 'treat_catch', 'memory_match', 'disco_party', 'color_dash', 'echo_match'
let activeArcadeSegment = 'games'; // 'games' | 'move'
let openParentTipId = null;
const warmupPetTimeouts = new Set();

function scheduleWarmupPetTimeout(callback, delayMs) {
  const timeoutId = setTimeout(() => {
    warmupPetTimeouts.delete(timeoutId);
    callback();
  }, delayMs);
  warmupPetTimeouts.add(timeoutId);
  return timeoutId;
}

function clearWarmupPetTimeouts() {
  for (const timeoutId of warmupPetTimeouts) {
    clearTimeout(timeoutId);
  }
  warmupPetTimeouts.clear();
}

export function getArcadeSegment() {
  return activeArcadeSegment;
}

export function setArcadeSegment(segment) {
  activeArcadeSegment = segment === 'move' ? 'move' : 'games';
}
let sessionHeroId = null;
let memoryMismatchTimeout = null;

// 1. Movement Routine Session State
let activeRoutine = null;
let currentPoseIdx = 0;
let poseTimeLeft = 18;
let activePoseDurationSec = 18;
let totalRoutineTimeLeft = 75;
let activeRoutineTotalSec = 75;
let routineTimer = null;
let grooveCombo = 0; // 0 to 100%
let feverBurstsCount = 0;
let isFeverActive = false;
let feverTimeout = null;
let isFreezeActive = false;
let isRoutinePaused = false;
let routineCompleted = false;
let lastRoutineRewards = null;
let isTrophyParentNoteOpen = false;
let isMusicMuted = false;

// 2. Treat Popper State (Berry Popper)
let treatScore = 0;
let treatTimeLeft = 20;
let treatTimer = null;
let treatItems = [];
let treatGameActive = false;
let treatPointsPerPop = 10;

// 3. Memory Match State
let memoryCards = [];
let flippedCardIdxs = [];
let matchedCardIds = [];
let memoryWon = false;
let memoryCoinsWon = 0;
let discoCoinsWon = 0;
let memoryPairsTarget = 4;

// 4. Disco Party State
let isDancing = false;
let discoChallengeActive = false;
let discoChallengeTarget = null;
let discoChallengeHits = 0;
let discoChallengeGoal = 8;
let discoChallengeTimeLeft = 30;
let discoChallengeTimer = null;
let discoChallengeWon = false;

// 5. Color Dash State (color-matching reflex game)
let colorDashActive = false;
let colorDashTarget = null;
let colorDashChoices = [];
let colorDashRound = 0;
let colorDashScore = 0;
let colorDashTimeLeft = 5;
let colorDashTimer = null;
let colorDashWon = false;

// 6. Echo Match State (Simon-says sequence memory game)
let echoSequence = [];
let echoPlayerIdx = 0;
let echoIsPlaying = false;
let echoActivePad = null;
let echoActive = false;
let echoLost = false;
let echoWon = false;
let echoSessionToken = 0;

// 7. Pet Companion Interaction State
let petSpeech = 'Hi Hero! Pick a movement routine to stretch, dance, and earn Training XP together! ⚡';
let petAnimation = 'animate-bounce-slow';
let petHearts = false;

// -------------------------------------------------------------
// MAIN VIEW ENTRYPOINT
// -------------------------------------------------------------
const QUICK_GAME_MODES = ['treat_catch', 'memory_match', 'disco_party', 'color_dash', 'echo_match'];
const LOCK_CHECK_MS = 30000;
let lockTimer = null;

// Coins that a running round has counted so far. The other quick games pay only for a win.
function coinsSoFar() {
  if (arcadeMode === 'treat_catch' && treatGameActive) return Math.floor(treatScore / 2);
  if (arcadeMode === 'color_dash' && colorDashActive) return colorDashScore * 5;
  return 0;
}

// The quick games lock when the big ones do (paused, used up or bedtime), and show the same lock screen.
function stopIfLocked() {
  if (!store.isScreenTimeLocked()) return false;
  // The kid keeps those coins, once: the round is over after this.
  const isSameKid = sessionHeroId === store.getState().selectedHero?.id;
  const keptCoins = isSameKid ? Math.min(coinsSoFar(), store.getGameCoinsLeft()) : 0;
  if (keptCoins > 0) {
    store.awardDancePartyRewards(keptCoins, arcadeMode === 'treat_catch' ? 'treat_catcher' : 'color_dash', sessionHeroId);
  }
  treatGameActive = false;
  colorDashActive = false;
  cleanupMovementSession();
  cleanupTimers();
  arcadeMode = 'hub';
  store.notify();
  launchArcadeGame('starlight_runner', { keptCoins }); // opens the lock screen while games are locked
  return true;
}

// Kids can play on after today's 50 game coins; this says so before they start.
function gameCoinsNote(hero) {
  if (store.getGameCoinsLeft(hero) > 0) return '';
  return `
    <p data-game-coins-done class="max-w-2xl mx-auto mt-4 px-4 py-2.5 rounded-2xl bg-surface-container border border-secondary/40 text-sm font-bold text-secondary text-center">
      You earned all of today's 50 game coins! Play on for fun. More coins tomorrow.
    </p>
  `;
}

export function renderDancePartyView() {
  const pendingSegment = typeof store.consumePendingArcadeSegment === 'function'
    ? store.consumePendingArcadeSegment()
    : null;
  if (pendingSegment === 'move' || pendingSegment === 'games') {
    activeArcadeSegment = pendingSegment;
  }

  const state = store.getState();
  const hero = state.selectedHero;
  const activePet = store.getActivePet();
  const hasPet = hero.unlockedPetIds && hero.unlockedPetIds.length > 0;
  const petAvatarUrl = getPetDisplayAvatar(activePet);
  const petName = hasPet ? escapeHtml(activePet.name) : 'Sparky (Movement Coach)';

  // ROUTE SUB-MODES
  if (arcadeMode === 'movement_session' && activeRoutine) {
    return renderMovementSession(hero, activePet);
  }
  if (arcadeMode === 'treat_catch') {
    return gameCoinsNote(hero) + renderTreatCatchGame(hero, activePet, petAvatarUrl, petName);
  }
  if (arcadeMode === 'memory_match') {
    return gameCoinsNote(hero) + renderMemoryMatchGame(hero, activePet, petAvatarUrl, petName);
  }
  if (arcadeMode === 'disco_party') {
    return gameCoinsNote(hero) + renderDiscoParty(hero, activePet, petAvatarUrl, petName, state);
  }
  if (arcadeMode === 'color_dash') {
    return gameCoinsNote(hero) + renderColorDashGame(hero, activePet, petAvatarUrl, petName);
  }
  if (arcadeMode === 'echo_match') {
    return gameCoinsNote(hero) + renderEchoMatchGame(hero, activePet, petAvatarUrl, petName);
  }

  // MAIN ARCADE HUB (Games | Move segmented switcher)
  const movementStats = store.getMovementStats ? store.getMovementStats() : { totalMinutes: 0, totalSessions: 0 };
  const routineDifficulty = MOVEMENT_ROUTINE_DIFFICULTY[getDifficultyTier(hero)] || MOVEMENT_ROUTINE_DIFFICULTY.medium;
  const isGamesSegment = activeArcadeSegment !== 'move';
  const isMoveSegment = !isGamesSegment;

  const gamesPanelContent = `
    <div class="flex flex-col gap-5">
      <!-- 1. STARLIGHT GAMES CAROUSEL -->
      ${gameCoinsNote(hero)}
      <section class="flex flex-col gap-3">
        <div class="flex justify-between items-center px-1">
          <div class="flex items-center gap-2">
            ${renderIcon('stars', { className: 'text-amber-400 text-xl', filled: true })}
            <h2 class="font-headline text-lg font-black text-inverse-surface">Starlight Games</h2>
          </div>
          <span class="text-xs font-bold text-amber-400">Featured Games</span>
        </div>

        <div class="flex gap-3.5 overflow-x-auto pb-2 pt-1 px-1 scrollbar-none snap-x snap-mandatory">
          ${[
            {
              id: 'starlight_runner',
              title: 'Starlight Dino Runner',
              badge: 'Jump & Run',
              desc: 'Double-jump over logs & crystals, collect starlight fruit!',
              emoji: '🦖',
              iconBg: 'bg-emerald-500/20 border-emerald-500/50',
              border: 'border-emerald-500/40',
              badgeClass: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
            },
            {
              id: 'germ_busters',
              title: 'Germ Busters',
              badge: 'Reflex Bop',
              desc: 'Whack cavity critters & sugar bugs with sudsy bubbles!',
              emoji: '🪥',
              iconBg: 'bg-cyan-500/20 border-cyan-500/50',
              border: 'border-cyan-500/40',
              badgeClass: 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
            },
            {
              id: 'bubble_cannon',
              title: 'Celestial Bubble Cannon',
              badge: 'Bubble Pop',
              desc: 'Aim & launch treat orbs to clear constellation clusters!',
              emoji: '🫧',
              iconBg: 'bg-amber-500/20 border-amber-500/50',
              border: 'border-amber-500/40',
              badgeClass: 'bg-amber-500/15 border-amber-500/35 text-amber-300'
            },
            {
              id: 'maze_explorer',
              title: 'Toddler Maze Explorer',
              badge: 'Treasure Maze',
              desc: 'Trace starlight corridors to discover the golden treasure!',
              emoji: '🗺️',
              iconBg: 'bg-amber-400/20 border-amber-400/50',
              border: 'border-amber-400/40',
              badgeClass: 'bg-amber-400/15 border-amber-400/35 text-amber-300'
            }
          ].map(game => {
            const highScores = store.getArcadeHighScores ? store.getArcadeHighScores(game.id, hero) : [];
            const topScore = highScores.length > 0 ? highScores[0] : 0;
            return `
              <article class="shrink-0 w-[235px] sm:w-64 snap-start bg-surface-container rounded-2xl p-4 border-2 ${game.border} flex flex-col justify-between gap-3 shadow-md hover:border-secondary transition-all">
                <div class="flex items-start justify-between gap-2">
                  <div class="w-12 h-12 rounded-xl ${game.iconBg} border flex items-center justify-center text-2xl shrink-0">
                    <span aria-hidden="true">${game.emoji}</span>
                  </div>
                  <span class="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border font-headline tracking-wide ${game.badgeClass}">${game.badge}</span>
                </div>
                <div>
                  <h3 class="font-headline text-base font-black text-inverse-surface leading-snug">${game.title}</h3>
                  <div class="flex items-center justify-between mt-1.5 text-xs">
                    <span class="text-on-surface-variant font-semibold">Best: <strong class="text-inverse-surface">${topScore}</strong></span>
                    <span class="font-black text-amber-300">${store.getGameCoinsLeft(hero) > 0 ? '🪙 +10' : ''}</span>
                  </div>
                </div>
                <button type="button" data-arcade-game="${game.id}" class="launch-starlight-arcade-btn w-full bg-primary hover:brightness-110 text-on-primary font-headline text-sm font-black py-2.5 min-h-[44px] rounded-xl chunky-btn-sm active:scale-[0.98] shadow-sm tracking-wide">
                  PLAY
                </button>
              </article>
            `;
          }).join('')}
        </div>
      </section>

      <!-- 2. ORIGINAL CLASSICS CAROUSEL -->
      <section class="flex flex-col gap-3">
        <div class="flex justify-between items-center px-1">
          <div class="flex items-center gap-2">
            ${renderIcon('sports_esports', { className: 'text-primary text-xl', filled: true })}
            <h2 class="font-headline text-lg font-black text-inverse-surface">Original Classics</h2>
          </div>
          <span class="text-xs font-bold text-on-surface-variant">Quick Fun</span>
        </div>

        <div class="flex gap-3 overflow-x-auto pb-2 pt-1 px-1 scrollbar-none snap-x snap-mandatory">
          <!-- Berry Popper -->
          <div class="shrink-0 w-44 sm:w-52 snap-start bg-surface-container rounded-2xl p-3.5 border-2 border-secondary/40 flex flex-col items-center text-center justify-between gap-2.5 shadow-md">
            <div class="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🎯</div>
            <div class="flex flex-col">
              <span class="font-headline text-sm font-black text-inverse-surface">Berry Popper</span>
              <span class="text-[11px] text-on-surface-variant">Pop fruit bubbles</span>
            </div>
            <button type="button" id="launch-treat-catch-btn" class="w-full bg-surface-container-high hover:bg-surface-bright text-primary font-headline text-[11px] font-black py-2.5 min-h-[44px] rounded-xl border border-primary/40 chunky-btn-sm active:scale-95">
              PLAY POPPER
            </button>
          </div>

          <!-- Memory Match -->
          <div class="shrink-0 w-44 sm:w-52 snap-start bg-surface-container rounded-2xl p-3.5 border-2 border-primary/40 flex flex-col items-center text-center justify-between gap-2.5 shadow-md">
            <div class="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-500/50 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🃏</div>
            <div class="flex flex-col">
              <span class="font-headline text-sm font-black text-inverse-surface">Memory Match</span>
              <span class="text-[11px] text-on-surface-variant">Pair pet cards</span>
            </div>
            <button type="button" id="launch-memory-match-btn" class="w-full bg-surface-container-high hover:bg-surface-bright text-primary font-headline text-[11px] font-black py-2.5 min-h-[44px] rounded-xl border border-primary/40 chunky-btn-sm active:scale-95">
              PLAY MEMORY
            </button>
          </div>

          <!-- Disco Floor -->
          <div class="shrink-0 w-44 sm:w-52 snap-start bg-surface-container rounded-2xl p-3.5 border-2 border-cyan-500/40 flex flex-col items-center text-center justify-between gap-2.5 shadow-md">
            <div class="w-11 h-11 rounded-xl bg-cyan-500/20 border border-cyan-500/50 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🪩</div>
            <div class="flex flex-col">
              <span class="font-headline text-sm font-black text-inverse-surface">Disco Floor</span>
              <span class="text-[11px] text-on-surface-variant">Rhythm pads &amp; DJ</span>
            </div>
            <button type="button" id="launch-disco-party-btn" class="w-full bg-surface-container-high hover:bg-surface-bright text-cyan-300 font-headline text-[11px] font-black py-2.5 min-h-[44px] rounded-xl border border-cyan-500/40 chunky-btn-sm active:scale-95">
              DANCE NOW
            </button>
          </div>

          <!-- Color Dash -->
          <div class="shrink-0 w-44 sm:w-52 snap-start bg-surface-container rounded-2xl p-3.5 border-2 border-emerald-500/40 flex flex-col items-center text-center justify-between gap-2.5 shadow-md">
            <div class="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-500/50 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🎨</div>
            <div class="flex flex-col">
              <span class="font-headline text-sm font-black text-inverse-surface">Color Dash</span>
              <span class="text-[11px] text-on-surface-variant">Tap the color!</span>
            </div>
            <button type="button" id="launch-color-dash-btn" class="w-full bg-surface-container-high hover:bg-surface-bright text-emerald-300 font-headline text-[11px] font-black py-2.5 min-h-[44px] rounded-xl border border-emerald-500/40 chunky-btn-sm active:scale-95">
              PLAY COLORS
            </button>
          </div>

          <!-- Echo Match -->
          <div class="shrink-0 w-44 sm:w-52 snap-start bg-surface-container rounded-2xl p-3.5 border-2 border-secondary/40 flex flex-col items-center text-center justify-between gap-2.5 shadow-md">
            <div class="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🎵</div>
            <div class="flex flex-col">
              <span class="font-headline text-sm font-black text-inverse-surface">Echo Match</span>
              <span class="text-[11px] text-on-surface-variant">Repeat the beat</span>
            </div>
            <button type="button" id="launch-echo-match-btn" class="w-full bg-surface-container-high hover:bg-surface-bright text-secondary font-headline text-[11px] font-black py-2.5 min-h-[44px] rounded-xl border border-secondary/40 chunky-btn-sm active:scale-95">
              PLAY ECHO
            </button>
          </div>
        </div>
      </section>

      <!-- MOVE TAB PROMPT -->
      <button type="button" id="arcade-switch-to-move-prompt" class="w-full text-left flex items-center justify-between gap-3 px-4 py-3.5 min-h-[48px] rounded-2xl bg-surface-container border-2 border-surface-container-highest hover:border-primary/50 transition group active:scale-[0.99]">
        <span class="text-xs font-semibold text-on-surface-variant leading-relaxed">
          Want to stretch or dance? <span class="text-primary font-black">Tap Move</span> for Guided Quests &amp; Dino Workout
        </span>
        ${renderIcon('arrow_forward', { className: 'text-lg text-on-surface-variant group-hover:text-primary transition-colors shrink-0' })}
      </button>
    </div>
  `;

  const movePanelContent = `
    <div class="flex flex-col gap-6">
      <!-- PET DANCE PARTNER SPOTLIGHT -->
      <section class="relative bg-linear-to-b from-[#152233] via-[#0f1b29] to-[#07111b] rounded-3xl p-4 sm:p-6 border-3 border-secondary/40 card-shadow flex flex-col items-center gap-5 w-full min-w-0">
        <!-- Glowing Background (isolated inside its own overflow-hidden wrapper) -->
        <div class="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none" aria-hidden="true">
          <div class="absolute inset-0 bg-linear-to-t from-primary/10 via-transparent to-secondary/15"></div>
          <div class="absolute -top-12 left-1/2 -translate-x-1/2 w-64 h-32 bg-primary/20 blur-3xl"></div>
        </div>

        <!-- Header Badges -->
        <div class="reflow-toolbar gap-2 z-10">
          <div class="flex items-center gap-1.5 bg-surface-container-highest/80 backdrop-blur-md px-3 py-1 rounded-full text-xs font-black text-primary border border-primary/30 min-w-0 max-w-full">
            ${renderIcon('pets', { className: 'text-sm shrink-0' })}
            <span class="truncate">${petName}</span>
            <span class="text-secondary text-[10px] uppercase font-bold shrink-0">• Dance Duo</span>
          </div>

          <div class="flex items-center gap-1.5 bg-surface-container-highest/80 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-amber-400 border border-amber-500/30 shrink-0">
            ${renderIcon('bolt', { className: 'text-sm text-amber-400 shrink-0', filled: true })}
            <span class="font-black text-on-surface">Active Play: ${movementStats.totalMinutes} Mins</span>
          </div>
        </div>

        <!-- Center Pet Visual & Speech Bubble -->
        <div class="relative z-10 flex flex-col items-center gap-3 my-1">
          <div class="relative bg-surface-container-high/95 text-inverse-surface border-2 border-secondary/60 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black text-center max-w-sm shadow-md animate-float">
            ${petSpeech}
            <div class="absolute -bottom-2 left-1/2 -translate-x-1/2 w-3 h-3 bg-surface-container-high border-r-2 border-b-2 border-secondary/60 rotate-45"></div>
          </div>
          ${(() => {
            const interestCheer = formatInterestEncouragement(hero, 'dance', state.parentSettings);
            return interestCheer ? `
              <div data-interest-encouragement="dance" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-500/15 border border-teal-400/35 text-teal-200 text-[11px] font-bold text-center">
                ${renderIcon('auto_awesome', { className: 'text-xs' })}
                <span>${escapeHtml(interestCheer)}</span>
              </div>
            ` : '';
          })()}

          <!-- Pet Avatar Actor -->
          <button type="button" id="arcade-pet-actor" class="btn-reset relative cursor-pointer group select-none rounded-full" aria-label="${escapeHtml(buildLabelInName('Tap to Warm Up!', petName))}">
            ${renderPortraitFrame({
              src: petAvatarUrl,
              alt: petName,
              frameClass: `w-32 h-32 sm:w-36 sm:h-36 bg-linear-to-b from-primary/20 to-surface-container-highest/80 border-4 border-primary shadow-[0_0_30px_rgba(46,204,113,0.35)] transition-transform group-hover:scale-105 active:scale-95 ${petAnimation}`,
              imgClass: 'drop-shadow-xl'
            })}

            ${
              petHearts
                ? `<div class="absolute -top-4 -right-2 text-2xl animate-bounce" aria-hidden="true">💖</div>
                   <div class="absolute -top-2 -left-2 text-xl animate-pulse" aria-hidden="true">✨</div>`
                : ''
            }

            <div class="absolute -bottom-1.5 left-1/2 -translate-x-1/2 bg-surface-container-high px-2.5 py-0.5 rounded-full border border-primary/40 text-[9px] font-black uppercase text-primary tracking-wider shadow-sm whitespace-nowrap">
              Tap to Warm Up!
            </div>
          </button>

          <!-- Quick Warmup Actions -->
          <div class="flex flex-wrap items-center justify-center gap-2 pt-2 z-10">
            <button type="button" id="pet-warmup-stretch-btn" class="bg-surface-container hover:bg-surface-bright text-amber-400 font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl border-2 border-amber-500/40 chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
              <span aria-hidden="true">🧘</span> Morning Stretch
            </button>
            <button type="button" id="pet-dance-spin-btn" class="bg-surface-container hover:bg-surface-bright text-primary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl border-2 border-primary/40 chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
              <span aria-hidden="true">🌪️</span> Tornado Spin
            </button>
            <button type="button" id="pet-high-five-btn" class="bg-surface-container hover:bg-surface-bright text-secondary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl border-2 border-secondary/40 chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
              <span aria-hidden="true">🐾</span> Hero High-Five
            </button>
          </div>
        </div>
      </section>

      <!-- FEATURED DINO WORKOUT STUDIO CARD -->
      <section class="relative bg-linear-to-r from-[#132234] via-[#102833] to-[#0f2428] rounded-3xl p-5 border-3 border-amber-400/60 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-4 min-w-0">
          <div class="w-16 h-16 rounded-2xl bg-amber-400/20 border-2 border-amber-400/60 flex items-center justify-center text-3xl shrink-0 shadow-inner">
            <span aria-hidden="true">🦖</span>
          </div>
          <div class="flex flex-col min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 font-headline">Featured Studio</span>
              <span class="text-[11px] font-bold text-cyan-300 flex items-center gap-1">
                ${renderIcon('fitness_center', { className: 'text-sm' })}
                8-Move Circuit &amp; Practice
              </span>
            </div>
            <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface leading-tight mt-1">Dino Workout Studio</h2>
            <p class="text-xs text-on-surface-variant mt-1 leading-relaxed">
              Follow 3D Dino Coaches through prehistoric stretches, stomps, and hops with upbeat rhythm!
            </p>
            <div class="flex items-center gap-2 text-xs font-black text-secondary mt-2 flex-wrap">
              <span>+Coins 🪙</span>
              <span>•</span>
              <span>+Training XP ⚡</span>
              <span>•</span>
              <span class="text-amber-300">+Sparks ✨</span>
            </div>
          </div>
        </div>

        <button type="button" id="arcade-launch-dino-workout-btn" class="bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline text-xs sm:text-sm font-black px-5 py-3 min-h-[48px] rounded-2xl chunky-btn shadow-chunky-sm active:scale-95 flex items-center justify-center gap-2 shrink-0">
          ${renderIcon('fitness_center', { className: 'text-lg' })}
          <span>START WORKOUT</span>
        </button>
      </section>

      <!-- 4 PEDIATRIC GUIDED MOVEMENT ROUTINES -->
      <section class="flex flex-col gap-4">
        ${(() => {
          const sampleRewards = calculateMovementRoutineRewards(MOVEMENT_ROUTINES[0], 1);
          return `
        <div class="flex flex-wrap justify-between items-center gap-2 px-1">
          <div class="flex items-center gap-2">
            ${renderIcon('directions_run', { className: 'text-secondary text-2xl', filled: true })}
            <h2 class="font-headline text-xl font-black text-inverse-surface">Guided Movement Quests</h2>
          </div>
          <span class="text-xs font-bold text-secondary">+${sampleRewards.sparks} ${PET_SPARKS} (+${MOVEMENT_ROUTINE_FEVER_BONUS_SPARKS} Fever Bonus) • ${sampleRewards.pendingPoints} ${GOLD_POINTS} Pending</span>
        </div>`;
        })()}

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${MOVEMENT_ROUTINES.map((routine) => {
            const isTipOpen = openParentTipId === routine.id;
            const kidCopy = routine.kidDesc || routine.pediatricDesc;
            const previewRewards = calculateMovementRoutineRewards(routine, 1);
            return `
            <div class="relative tactile-card bg-surface-container rounded-3xl p-5 border-3 ${routine.accentBg} flex flex-col justify-between gap-4 shadow-md hover:scale-[1.01] transition-transform">
              <div class="flex items-start gap-4">
                <div class="w-16 h-16 rounded-2xl flex items-center justify-center text-3xl shadow-inner border-2 border-surface-container-highest shrink-0" style="background-color: ${routine.color}25; color: ${routine.color};">
                  ${renderIcon(routine.icon, { className: 'text-3xl', filled: true })}
                </div>
                <div class="flex flex-col flex-1 min-w-0">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="flex items-center gap-2">
                      <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-md ${routine.color === '#8e44ad' ? 'text-white' : 'text-slate-950'} font-headline" style="background-color: ${routine.color};">${routine.badge}</span>
                      <span class="text-[10px] font-bold text-on-surface-variant">• ${routineDifficulty.totalSec}s</span>
                    </div>
                    <button
                      type="button"
                      data-parent-tip-toggle="${routine.id}"
                      aria-expanded="${isTipOpen ? 'true' : 'false'}"
                      aria-controls="parent-tip-${routine.id}"
                      class="parent-tip-toggle-btn inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-surface-container-high/90 hover:bg-surface-bright border border-surface-container-highest text-[11px] font-semibold text-on-surface-variant hover:text-inverse-surface transition-colors shrink-0"
                    >
                      ${renderIcon('info', { className: 'text-[13px]' })}
                      <span>Parent tip</span>
                    </button>
                  </div>
                  <h3 class="font-headline text-lg font-black text-inverse-surface leading-tight mt-1">${routine.title}</h3>
                  <p class="text-xs text-on-surface-variant mt-1 leading-relaxed">${escapeHtml(kidCopy)}</p>
                </div>
              </div>

              ${isTipOpen ? `
                <div id="parent-tip-${routine.id}" role="region" aria-label="Parent tip for ${escapeHtml(routine.title)}" class="bg-surface-container-high/95 border border-primary/40 rounded-2xl p-3 text-left flex flex-col gap-1 shadow-md animate-fade-in">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-black uppercase tracking-wider text-primary flex items-center gap-1">
                      ${renderIcon('info', { className: 'text-xs' })}
                      Parent Tip · ${escapeHtml(routine.pediatricMarker)}
                    </span>
                    <button type="button" data-parent-tip-close="${routine.id}" aria-label="Close parent tip" class="touch-target-min touch-target-expand text-on-surface-variant hover:text-inverse-surface text-xs font-black px-1.5 py-0.5 rounded-lg">✕</button>
                  </div>
                  <p class="text-[11px] text-on-surface-variant leading-relaxed">${escapeHtml(routine.pediatricDesc)}</p>
                </div>
              ` : ''}

              <!-- Pose Preview Icons -->
              <div class="flex items-center gap-2 bg-surface-container-low/70 px-3 py-2 rounded-2xl border border-surface-container-highest">
                <span class="text-[11px] font-bold text-on-surface-variant">Poses:</span>
                <div class="flex items-center gap-1.5 flex-wrap">
                  ${routine.poses.map(p => `
                    <span class="text-sm bg-surface-container px-2 py-0.5 rounded-lg border border-surface-container-highest shadow-xs" title="${p.name}">${p.emoji} ${p.name.split(' ')[0]}</span>
                  `).join('')}
                </div>
              </div>

              <!-- Footer Rewards & Launch Button -->
              <div class="flex items-center justify-between gap-2 pt-3 border-t border-surface-container-highest">
                <div class="flex flex-col gap-0.5 min-w-0">
                  <div class="flex items-center gap-1.5 text-xs font-black text-secondary flex-wrap">
                    <span>+${previewRewards.coins} ${COINS}</span>
                    <span>•</span>
                    <span>+${previewRewards.xp} XP</span>
                    <span>•</span>
                    <span class="text-amber-400 font-bold">+${previewRewards.sparks} ${PET_SPARKS}</span>
                  </div>
                  <span class="text-[11px] font-semibold text-on-surface-variant">+${MOVEMENT_ROUTINE_FEVER_BONUS_SPARKS} Fever Bonus • ${previewRewards.pendingPoints} ${GOLD_POINTS} pending</span>
                </div>
                <button type="button" data-launch-routine-id="${routine.id}" class="launch-routine-btn ${routine.buttonClass} font-headline text-xs font-black px-5 py-2.5 min-h-[44px] rounded-xl chunky-btn shadow-chunky-sm active:scale-95 hover:brightness-110 shrink-0">
                  LET'S MOVE!
                </button>
              </div>
            </div>
          `;
          }).join('')}
        </div>
      </section>
    </div>
  `;

  return `
    <div class="max-w-4xl mx-auto px-4 pt-3 pb-safe-28 flex flex-col gap-4 animate-fade-in select-none">

      <!-- Top Navigation Header -->
      <div class="reflow-toolbar gap-2.5">
        <button type="button" id="arcade-back-dash-btn" class="order-1 bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 min-h-[44px] min-w-[44px] rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95 shrink-0">
          ${renderIcon('arrow_back', { className: 'text-base' })} Quests
        </button>

        <div class="order-3 sm:order-2 w-full sm:w-auto flex items-center justify-center min-w-0">
          <div id="arcade-header-pill" class="w-full sm:w-auto justify-center bg-surface-container-high px-4 py-1.5 rounded-full border-2 border-primary-container text-xs font-black text-primary flex items-center gap-1.5 shadow-xs min-w-0">
            ${renderIcon(isGamesSegment ? 'sports_esports' : 'fitness_center', { className: 'text-base shrink-0' })}
            <span class="truncate">${isGamesSegment ? 'ARCADE GAMES' : 'MOVEMENT &amp; DANCE'}</span>
          </div>
        </div>

        <div class="order-2 sm:order-3 flex items-center gap-2 bg-surface-container-high px-3.5 py-1.5 min-h-[44px] rounded-full border-2 border-secondary-container shadow-xs shrink-0">
          ${renderIcon('monetization_on', { className: 'text-secondary text-base animate-coin', filled: true })}
          <span class="font-headline text-xs font-black text-secondary">${(hero.coins || 0).toLocaleString()} 🪙</span>
        </div>
      </div>

      <!-- Two-Segment Switcher: Games | Move -->
      ${renderTabList({
        id: 'arcade-segment-tablist',
        ariaLabel: 'Arcade mode',
        className: 'w-full p-1.5 rounded-2xl bg-surface-container border-2 border-surface-container-highest grid grid-cols-2 gap-1.5',
        items: [
          {
            id: 'arcade-tab-games',
            selected: isGamesSegment,
            controls: 'arcade-panel-games',
            dataAttrs: { 'arcade-segment': 'games' },
            className: `arcade-segment-tab flex items-center justify-center gap-2 py-2.5 px-4 min-h-[48px] rounded-xl font-headline font-black text-sm transition-all cursor-pointer ${
              isGamesSegment
                ? 'bg-primary text-on-primary shadow-md border border-primary/50'
                : 'bg-surface-container-high text-on-surface-variant hover:text-inverse-surface hover:bg-surface-bright border border-transparent'
            }`,
            content: `${renderIcon('sports_esports', { className: 'text-xl shrink-0', filled: isGamesSegment })}<span>Games</span>`
          },
          {
            id: 'arcade-tab-move',
            selected: isMoveSegment,
            controls: 'arcade-panel-move',
            dataAttrs: { 'arcade-segment': 'move' },
            className: `arcade-segment-tab flex items-center justify-center gap-2 py-2.5 px-4 min-h-[48px] rounded-xl font-headline font-black text-sm transition-all cursor-pointer ${
              isMoveSegment
                ? 'bg-primary text-on-primary shadow-md border border-primary/50'
                : 'bg-surface-container-high text-on-surface-variant hover:text-inverse-surface hover:bg-surface-bright border border-transparent'
            }`,
            content: `${renderIcon('fitness_center', { className: 'text-xl shrink-0', filled: isMoveSegment })}<span>Move</span>`
          }
        ]
      })}

      <!-- Active Segment Panel -->
      ${isGamesSegment
        ? renderTabPanel({
            id: 'arcade-panel-games',
            labelledBy: 'arcade-tab-games',
            content: gamesPanelContent
          })
        : renderTabPanel({
            id: 'arcade-panel-move',
            labelledBy: 'arcade-tab-move',
            content: movePanelContent
          })
      }

    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW: GUIDED MOVEMENT ROUTINE SESSION ARENA
// -------------------------------------------------------------
function renderMovementSession(hero, activePet) {
  const routine = activeRoutine || MOVEMENT_ROUTINES[0];
  const poses = routine.poses || [];
  const currentPose = poses[currentPoseIdx] || poses[0];

  // If completed, show celebration screen
  if (routineCompleted) {
    const effectiveBursts = Math.max(1, feverBurstsCount);
    const payout = lastRoutineRewards || calculateMovementRoutineRewards(routine, effectiveBursts);
    const companionShortNameHtml = getCompanionCopy(activePet).shortNameHtml;
    const celebrationCopy = routine.celebrationLine || routine.kidDesc || 'You danced, stretched, and powered up your hero day!';

    return `
      <div class="max-w-2xl mx-auto px-4 pt-6 pb-safe-28 flex flex-col items-center text-center gap-6 animate-fade-in select-none">
        <!-- 1. Top Hero Trophy Emblem & Celebration Header -->
        <section class="flex flex-col items-center gap-3 w-full">
          <div class="w-24 h-24 rounded-full bg-secondary-container/20 border-2 border-secondary/50 flex items-center justify-center shadow-[0_0_32px_rgba(255,185,95,0.28)]">
            ${renderIcon('emoji_events', { className: 'text-secondary text-5xl', filled: true })}
          </div>

          <div class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-secondary-container/20 border border-secondary/40 text-secondary font-headline text-xs font-bold tracking-wide">
            ${renderIcon('auto_awesome', { className: 'text-base', filled: true })}
            <span>Movement Quest Complete!</span>
          </div>

          <h1 class="font-headline text-3xl sm:text-4xl font-black text-inverse-surface leading-tight max-w-xl">
            ${escapeHtml(routine.title)} Mastered!
          </h1>
          <p class="text-sm sm:text-base font-semibold text-on-surface-variant max-w-lg leading-relaxed">
            ${escapeHtml(celebrationCopy)}
          </p>

          <!-- 2. Collapsible Parent Note Pill -->
          <div class="flex flex-col items-center w-full mt-1">
            <button
              type="button"
              id="trophy-parent-note-toggle"
              aria-expanded="${isTrophyParentNoteOpen ? 'true' : 'false'}"
              aria-controls="trophy-parent-note-content"
              class="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] rounded-full bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface text-xs font-semibold transition-colors cursor-pointer"
            >
              ${renderIcon('info', { className: 'text-base' })}
              <span>Parent note</span>
              ${renderIcon('expand_more', { className: `text-base transition-transform duration-200 ${isTrophyParentNoteOpen ? 'rotate-180' : ''}` })}
            </button>
            ${isTrophyParentNoteOpen ? `
              <div id="trophy-parent-note-content" role="region" aria-label="Parent note for ${escapeHtml(routine.title)}" class="mt-2.5 w-full max-w-md rounded-2xl bg-surface-container border border-primary/40 px-4 py-3 text-left flex flex-col gap-1 shadow-md animate-fade-in">
                <span class="text-[11px] font-black uppercase tracking-wider text-primary flex items-center gap-1.5">
                  ${renderIcon('info', { className: 'text-sm' })}
                  Parent Note · ${escapeHtml(routine.pediatricMarker)}
                </span>
                <p class="text-xs text-on-surface-variant leading-relaxed">${escapeHtml(routine.pediatricDesc)}</p>
              </div>
            ` : ''}
          </div>
        </section>

        <!-- 3. Main Elevated Rewards Card -->
        <section class="w-full rounded-3xl bg-surface-container border-2 border-primary/30 p-5 sm:p-6 flex flex-col gap-5 shadow-lg">
          <h2 class="font-headline text-xs sm:text-sm font-black text-primary uppercase tracking-wider">
            Movement Quest Rewards
          </h2>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <!-- Tile 1: Coins -->
            <div class="rounded-2xl bg-surface-container-high border border-surface-container-highest p-4 flex flex-col items-center justify-center gap-1.5">
              <div class="w-12 h-12 rounded-full bg-secondary-container/20 flex items-center justify-center mb-1">
                ${renderIcon('monetization_on', { className: 'text-secondary text-3xl', filled: true })}
              </div>
              <p class="font-headline text-lg font-black text-inverse-surface tabular-nums">+${payout.coins} ${COINS}</p>
              <p class="text-xs font-semibold text-on-surface-variant">Coins Earned</p>
            </div>

            <!-- Tile 2: Adventure XP -->
            <div class="rounded-2xl bg-surface-container-high border border-surface-container-highest p-4 flex flex-col items-center justify-center gap-1.5">
              <div class="w-12 h-12 rounded-full bg-primary-container/20 flex items-center justify-center mb-1">
                ${renderIcon('star', { className: 'text-primary text-3xl', filled: true })}
              </div>
              <p class="font-headline text-lg font-black text-inverse-surface tabular-nums">+${payout.xp} XP</p>
              <p class="text-xs font-semibold text-on-surface-variant">Adventure XP</p>
            </div>

            <!-- Tile 3: Pet Sparks -->
            <div class="rounded-2xl bg-surface-container-high border ${payout.feverBonusSparks > 0 ? 'border-secondary/50' : 'border-surface-container-highest'} p-4 flex flex-col items-center justify-center gap-1.5">
              <div class="w-12 h-12 rounded-full bg-secondary-container/25 flex items-center justify-center mb-1">
                ${renderIcon('bolt', { className: 'text-secondary text-3xl', filled: true })}
              </div>
              <p class="font-headline text-lg font-black text-inverse-surface tabular-nums">+${payout.sparks} ${PET_SPARKS}</p>
              ${payout.feverBonusSparks > 0 ? `
                <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-secondary-container/25 text-secondary text-xs font-bold">
                  +${payout.feverBonusSparks} Fever Bonus!
                </span>
              ` : ''}
              <p class="text-xs font-semibold text-on-surface-variant">Includes +${payout.petCareXp} Pet Care XP</p>
            </div>
          </div>

          <!-- 4. Pending Gold Points Pill & Compact Footer Row -->
          <div class="flex flex-col items-center gap-4 pt-1">
            ${payout.pendingPoints > 0 ? `
              <div class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-surface-container-low/80 border border-surface-container-highest text-on-surface-variant text-xs font-semibold">
                ${renderIcon('verified', { className: 'text-secondary text-base shrink-0', filled: true })}
                <span>${payout.pendingPoints} ${GOLD_POINTS} pending Parent Portal approval</span>
              </div>
            ` : ''}

            <div class="w-full flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-surface-container-highest text-xs sm:text-sm font-bold">
              <span class="text-primary">${companionShortNameHtml}: +${payout.petJoyBoost} Joy &amp; +${payout.petEnergyBoost} Energy</span>
              <span class="text-secondary tabular-nums">Fever Bursts: ${effectiveBursts}</span>
            </div>
          </div>
        </section>

        <!-- 5. Full-Width Primary CTA Button -->
        <button type="button" id="movement-exit-to-hub-btn" class="w-full min-h-[48px] bg-primary hover:brightness-110 text-on-primary font-headline text-base font-black py-4 px-6 rounded-2xl chunky-btn border-primary-container shadow-chunky active:scale-95 transition-all cursor-pointer">
          BACK TO MOVEMENT HUB
        </button>
      </div>
    `;
  }

  return `
    <div class="max-w-3xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- Top Session Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <button type="button" id="movement-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 min-h-[44px] rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Hub
        </button>

        <div class="flex items-center gap-2">
          <span class="font-headline text-xs sm:text-sm font-black text-secondary px-3 py-1 bg-surface-container rounded-full border border-secondary/40">
            ${routine.badge}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <!-- Pause / Resume Routine Control (matches DinoWorkoutView #btn-pause-resume) -->
          ${renderTimingControls({
            id: 'dance-routine-timing-controls',
            className: 'flex items-center',
            ariaLabel: 'Dance routine timer controls',
            paused: isRoutinePaused,
            pauseId: 'btn-pause-resume',
            pauseIconId: 'pause-resume-icon',
            pauseLabelId: 'pause-resume-text',
            pauseLabel: 'Pause',
            resumeLabel: 'Resume',
            showExtend: false,
            statusId: 'dance-routine-timer-status',
            pauseClassName: 'min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline font-black text-xs uppercase tracking-wider border-2 border-tertiary flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer',
            iconClassName: 'text-tertiary text-base shrink-0'
          })}

          <!-- Audio Mute Toggle -->
          <button type="button" id="movement-toggle-audio-btn" class="bg-surface-container hover:bg-surface-bright px-3 py-2 min-h-[44px] rounded-xl border border-surface-container-highest text-xs font-black flex items-center gap-1">
            ${renderIcon(isMusicMuted ? 'volume_off' : 'volume_up', { className: 'text-sm' })}
            <span>${isMusicMuted ? 'Muted' : 'Music ON'}</span>
          </button>

          <!-- Countdown Timer -->
          <div class="bg-surface-container-high px-3.5 py-1.5 min-h-[44px] rounded-full border-2 border-primary text-xs font-black text-primary flex items-center gap-1">
            ${renderIcon('timer', { className: 'text-sm' })}
            <span id="movement-total-timer-val">${isRoutinePaused ? `Paused (${totalRoutineTimeLeft}s)` : `${totalRoutineTimeLeft}s`}</span>
          </div>
        </div>
      </div>

      <!-- MAIN INTERACTIVE ARENA -->
      <div class="relative bg-linear-to-b from-[#132233] via-[#0c1a26] to-[#040e17] rounded-3xl p-5 sm:p-7 border-4 ${isFreezeActive ? 'border-cyan-400 shadow-[0_0_35px_rgba(34,211,238,0.5)]' : 'border-secondary/40'} min-h-[460px] card-shadow flex flex-col justify-between items-center overflow-hidden transition-all duration-300">
        
        <!-- Ambient Stage Glow -->
        <div class="absolute inset-0 bg-linear-to-t from-primary/10 via-transparent to-secondary/15 pointer-events-none"></div>

        <!-- FREEZE DANCE OVERLAY (Active only during freeze moments) -->
        ${isFreezeActive ? `
          <div class="absolute inset-0 bg-cyan-950/80 backdrop-blur-xs z-30 flex flex-col items-center justify-center p-6 text-center animate-fade-in">
            <div class="w-24 h-24 rounded-full bg-cyan-400/30 border-4 border-cyan-300 flex items-center justify-center text-5xl mb-3 animate-pulse shadow-[0_0_50px_rgba(34,211,238,0.7)]">
              🧊
            </div>
            <h2 class="font-headline text-3xl font-black text-cyan-200 tracking-wider animate-bounce">FREEZE LIKE ICE!</h2>
            <p class="text-sm font-bold text-cyan-100 mt-2 max-w-xs">Don't move a single muscle! Hold your hero pose until ${getCompanionCopy(activePet).shortNameHtml} says GO!</p>
            <button id="freeze-resume-btn" class="mt-4 bg-cyan-400 text-cyan-950 font-headline text-xs font-black px-6 py-2.5 rounded-xl chunky-btn shadow-sm active:scale-95">
              UNFREEZE & DANCE! ⚡
            </button>
          </div>
        ` : ''}

        <!-- Top Progress Header -->
        <div class="w-full flex justify-between items-center z-10">
          <div class="flex items-center gap-2">
            <span class="bg-surface-container-highest/90 backdrop-blur-md px-3 py-1 rounded-full text-xs font-black text-secondary border border-secondary/30">
              Pose ${currentPoseIdx + 1} of ${poses.length}
            </span>
            <span class="text-[10px] font-bold text-on-surface-variant bg-surface-container/80 px-2 py-0.5 rounded-md">
              ${escapeHtml(currentPose.kidPillarLabel || 'Hero Move')}
            </span>
          </div>

          <div class="flex items-center gap-1.5 bg-surface-container-highest/90 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-amber-400 border border-amber-400/30">
            ${renderIcon('bolt', { className: 'text-sm', filled: true })}
            <span id="movement-groove-combo-val">Groove Combo: ${grooveCombo}%</span>
          </div>
        </div>

        <!-- Pose Instruction Hero Card -->
        <div class="relative z-10 w-full max-w-md bg-surface-container-high/95 backdrop-blur-md border-3 border-secondary/60 rounded-2xl p-4 text-center shadow-lg my-2">
          <div class="flex items-center justify-center gap-2">
            <span class="text-3xl">${currentPose.emoji}</span>
            <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">${currentPose.name}</h2>
          </div>
          <p class="text-xs sm:text-sm font-bold text-on-surface-variant mt-1.5">${currentPose.instruction}</p>
          
          <!-- Pose Countdown Bar -->
          <div class="w-full bg-surface-container-lowest h-2.5 rounded-full overflow-hidden mt-3 border border-surface-container-highest">
            <div id="pose-timer-bar" class="bg-linear-to-r from-amber-400 to-orange-500 h-full transition-all duration-300 rounded-full" style="width: ${Math.max(5, (poseTimeLeft / (activePoseDurationSec || currentPose.duration || 20)) * 100)}%;"></div>
          </div>
          <span id="pose-timer-val" class="text-[10px] font-black text-amber-400 uppercase tracking-wider block mt-1">Pose Timer: ${poseTimeLeft}s</span>
        </div>

        <!-- DUAL DANCING AVATARS STAGE -->
        <div class="relative z-10 flex items-center justify-center gap-8 sm:gap-14 my-3 w-full">
          
          <!-- Hero Dancing Actor -->
          <div class="flex flex-col items-center gap-2">
            <div id="movement-hero-actor" class="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl bg-primary-container/30 border-4 border-primary overflow-hidden flex items-center justify-center shadow-xl transition-transform duration-200 ${isFreezeActive ? '' : 'animate-bounce'}">
              <img src="${escapeHtml(safeImageUrl(hero.avatar))}" alt="${escapeHtml(hero.name)}" class="w-full h-full object-cover" />
            </div>
            <span class="text-xs font-black text-on-surface font-headline">${escapeHtml(hero.name)}</span>
          </div>

          <!-- Sparkle / Sync Connector -->
          <div class="flex flex-col items-center">
            <span id="movement-sync-icon" class="text-2xl animate-pulse">${isFeverActive ? '💥' : '⚡'}</span>
            <span id="movement-sync-label" class="text-[10px] font-black uppercase text-secondary tracking-widest">${isFeverActive ? 'FEVER!' : 'IN SYNC'}</span>
          </div>

          <!-- 3D Companion Dance Coach Actor -->
          <div class="flex flex-col items-center gap-1">
            ${renderDance3DViewer({
              canvasId: 'dance-coach-3d-canvas',
              petId: activePet?.id || 'rex',
              pet: activePet,
              stage: 1,
              width: 220,
              height: 220,
              currentMove: getMoveForPose(currentPose),
              bpm: routine.bpm || 118,
              showBadge: true
            })}
          </div>

        </div>

        <!-- GROOVE COMBO & FEVER BURST METER -->
        <div class="w-full max-w-md z-10 flex flex-col gap-1.5">
          <div class="flex justify-between items-center text-xs font-black px-1">
            <span class="text-secondary flex items-center gap-1">
              ${renderIcon('electric_bolt', { className: 'text-sm' })} Groove Energy
            </span>
            <span id="movement-groove-status" class="${isFeverActive ? 'text-amber-400 font-extrabold animate-pulse' : 'text-on-surface-variant'}">
              ${isFeverActive ? '🔥 FEVER BURST ACTIVE! +10 SPARKS!' : `${grooveCombo}% / 100%`}
            </span>
          </div>
          <div class="w-full bg-surface-container-lowest h-4 rounded-full overflow-hidden border-2 border-surface-container-highest p-0.5">
            <div id="movement-groove-bar" class="${isFeverActive ? 'bg-linear-to-r from-amber-400 via-yellow-300 to-orange-500 animate-pulse' : 'bg-linear-to-r from-primary to-secondary'} h-full rounded-full transition-all duration-300" style="width: ${grooveCombo}%;"></div>
          </div>
        </div>

        <!-- 4 TACTILE RHYTHM BEAT PADS -->
        <div class="w-full max-w-lg grid grid-cols-4 gap-2 sm:gap-3 z-10 pt-3">
          <button data-rhythm-pad="bounce" class="rhythm-pad-btn h-14 rounded-2xl bg-linear-to-b from-emerald-500 to-emerald-700 border-b-4 border-emerald-900 text-white font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex flex-col items-center justify-center">
            <span class="text-base">🟢</span>
            <span>BOUNCE</span>
          </button>
          
          <button data-rhythm-pad="spin" class="rhythm-pad-btn h-14 rounded-2xl bg-linear-to-b from-blue-500 to-blue-700 border-b-4 border-blue-900 text-white font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex flex-col items-center justify-center">
            <span class="text-base">🔵</span>
            <span>TWIRL</span>
          </button>
          
          <button data-rhythm-pad="pose" class="rhythm-pad-btn h-14 rounded-2xl bg-linear-to-b from-amber-400 to-amber-600 border-b-4 border-amber-800 text-amber-950 font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex flex-col items-center justify-center">
            <span class="text-base">🟡</span>
            <span>POSE</span>
          </button>

          <button data-rhythm-pad="fever" class="rhythm-pad-btn h-14 rounded-2xl bg-linear-to-b from-amber-500 to-amber-700 border-b-4 border-amber-900 text-white font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex flex-col items-center justify-center">
            <span class="text-base animate-pulse">⚡</span>
            <span>FEVER!</span>
          </button>
        </div>

      </div>

      <!-- Coach Prompts & Manual Pose Skip Controls -->
      <div class="flex items-center justify-between bg-surface-container rounded-2xl p-4 border border-surface-container-highest">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-xl">
            ${getCompanionCopy(activePet).emojiHtml}
          </div>
          <span class="text-xs font-bold text-on-surface leading-tight max-w-xs sm:max-w-md">
            ${getCompanionCopy(activePet).shortNameHtml} Coach: "${currentPose.coachSpeech}"
          </span>
        </div>

        <button id="movement-next-pose-btn" class="bg-surface-container-high hover:bg-surface-bright text-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-primary/40 chunky-btn-sm active:scale-95 flex items-center gap-1">
          <span>Next</span> ${renderIcon('skip_next', { className: 'text-sm' })}
        </button>
      </div>

    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW 1: PET BERRY POPPER (Action Treat Catch Game)
// -------------------------------------------------------------
function renderTreatCatchGame(hero, activePet, petAvatarUrl, petName) {
  return `
    <div class="max-w-2xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- Top Bar -->
      <div class="flex items-center justify-between">
        <button id="game-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Movement Hub
        </button>

        <div class="flex items-center gap-3">
          <div class="bg-surface-container-high px-4 py-1.5 rounded-full border-2 border-secondary text-xs font-black text-secondary flex items-center gap-1">
            ${renderIcon('timer', { className: 'text-sm' })}
            <span>Time: <strong id="treat-timer-val" class="text-base">${treatTimeLeft}s</strong></span>
          </div>

          <div class="bg-surface-container-high px-4 py-1.5 rounded-full border-2 border-primary text-xs font-black text-primary flex items-center gap-1">
            ${renderIcon('star', { className: 'text-sm' })}
            <span>Score: <strong id="treat-score-val" class="text-base">${treatScore}</strong></span>
          </div>
        </div>
      </div>

      <!-- Play Arena -->
      <div class="relative bg-linear-to-b from-[#112435] via-[#0b1b29] to-[#040e17] rounded-3xl p-6 border-4 border-secondary/50 min-h-[420px] card-shadow flex flex-col justify-between items-center overflow-hidden">
        
        <div class="absolute inset-0 bg-linear-to-t from-primary/10 via-transparent to-secondary/15 pointer-events-none"></div>

        <div class="z-10 bg-surface-container-highest/90 backdrop-blur-md px-4 py-2 rounded-2xl border border-secondary/40 text-xs font-black text-secondary text-center shadow-sm">
          Tap the floating bubbles to feed treats to ${petName}! 🍓 ⭐ 🪙
        </div>

        <!-- Floating Bubbles Playfield -->
        <div id="bubbles-field" class="w-full flex-1 relative my-4 min-h-[220px]">
          ${treatItems.map((item, idx) => `
            <button data-bubble-idx="${idx}" class="treat-bubble-btn absolute rounded-full bg-linear-to-br from-surface-bright to-surface-container-high border-3 border-secondary/70 p-3 text-3xl sm:text-4xl shadow-lg flex items-center justify-center active:scale-125 transition-transform hover:scale-110" style="left: ${item.x}%; top: ${item.y}%;">
              ${item.icon}
            </button>
          `).join('')}
        </div>

        <!-- Pet at Bottom Waiting for Food -->
        <div class="z-10 flex flex-col items-center gap-2">
          ${renderPortraitFrame({
            id: 'treat-catcher-pet',
            src: petAvatarUrl,
            alt: petName,
            frameClass: `w-24 h-24 bg-surface-container-high border-3 border-primary shadow-lg transition-transform ${petAnimation}`,
            imgClass: 'drop-shadow-sm'
          })}
        </div>

      </div>

      <!-- Footer Controls -->
      <div class="flex items-center justify-between gap-4">
        <button id="start-treat-game-btn" class="flex-1 bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-2xl chunky-btn border-primary-container shadow-chunky-sm active:scale-95">
          ${treatGameActive ? 'RESTART ROUND' : 'START ROUND (20s)'}
        </button>
      </div>

    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW 2: HERO MEMORY MATCH GAME
// -------------------------------------------------------------
export function renderMemoryMatchCard(card, idx, isFlipped) {
  const safeName = escapeHtml(card.name || 'Companion');
  const safeImg = card.img ? sanitizeAvatarUrl(card.img) : '';
  const safeEmoji = escapeHtml(card.emoji || '🐾');
  const safeColor = sanitizeHexColor(card.color, '#2ecc71');
  return `
    <button data-memory-card-idx="${idx}" class="memory-card-btn h-24 sm:h-28 rounded-2xl border-3 ${
      isFlipped
        ? 'bg-surface-container-high border-secondary shadow-lg'
        : 'bg-surface-container border-surface-container-highest text-2xl text-primary font-black hover:border-primary/50'
    } flex flex-col items-center justify-center p-1.5 shadow-md active:scale-95 transition-all overflow-hidden">
      ${isFlipped ? `
        ${safeImg ? `
          <img src="${escapeHtml(safeImg)}" alt="${safeName}" class="w-12 h-12 sm:w-14 sm:h-14 object-contain filter drop-shadow-sm animate-fade-in" loading="lazy">
        ` : `
          <span class="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-2xl sm:text-3xl shadow-sm animate-fade-in" style="background-color: ${safeColor};" aria-hidden="true">${safeEmoji}</span>
        `}
        <span class="text-[10px] font-black text-on-surface truncate mt-1 max-w-[70px]">${safeName}</span>
      ` : `
        <span class="text-2xl opacity-70">🐾</span>
      `}
    </button>
  `;
}

function renderMemoryMatchGame() {
  return `
    <div class="max-w-2xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- Top Bar -->
      <div class="flex items-center justify-between">
        <button id="game-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Movement Hub
        </button>

        <h1 class="font-headline text-lg font-black text-inverse-surface">Memory Match</h1>

        <button id="reset-memory-game-btn" class="bg-surface-container-high text-primary font-headline text-xs font-black px-3 py-1.5 rounded-xl border border-primary/40 active:scale-95">
          Reset 🔄
        </button>
      </div>

      <!-- Memory Grid -->
      <div class="bg-linear-to-b from-[#131b26] to-[#0a111a] rounded-3xl p-6 border-3 border-primary/40 card-shadow flex flex-col items-center gap-4">
        
        <div class="w-full text-center text-xs font-black text-primary bg-surface-container-highest/80 px-4 py-2 rounded-xl">
          ${memoryWon ? `🎉 All Companion Pairs Matched! ${memoryCoinsWon > 0 ? `+${memoryCoinsWon} Coins & ` : ''}+25 Pet XP Awarded!` : `Find all ${memoryPairsTarget} matching pairs of 3D companion figurines!`}
        </div>

        <div class="grid grid-cols-4 gap-3 w-full max-w-md my-2">
          ${memoryCards.map((card, idx) => {
            const isFlipped = flippedCardIdxs.includes(idx) || matchedCardIds.includes(card.id);
            return renderMemoryMatchCard(card, idx, isFlipped);
          }).join('')}
        </div>

      </div>

    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW 5: COLOR DASH (reflex color-matching game)
// -------------------------------------------------------------
function renderColorDashGame(hero, activePet) {
  const cfg = COLOR_DASH_DIFFICULTY[getDifficultyTier(hero)];
  const companion = getCompanionCopy(activePet);
  return `
    <div class="max-w-2xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      <div class="flex items-center justify-between">
        <button id="game-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Movement Hub
        </button>
        <h1 class="font-headline text-lg font-black text-inverse-surface">Color Dash</h1>
        <div class="bg-surface-container-high px-3 py-1.5 rounded-full border-2 border-primary text-xs font-black text-primary flex items-center gap-1">
          ${renderIcon('star', { className: 'text-sm' })} ${colorDashScore}/${cfg.rounds}
        </div>
      </div>

      <div class="relative bg-linear-to-b from-[#152233] via-[#0f1b29] to-[#07111b] rounded-3xl p-6 border-4 border-rose-500/40 min-h-[380px] card-shadow flex flex-col items-center justify-center gap-5">
        ${!colorDashActive && !colorDashWon ? `
          <span class="text-5xl">🎨</span>
          <h2 class="font-headline text-xl font-black text-inverse-surface text-center">Tap the color ${companion.shortNameHtml} calls out!</h2>
          <p class="text-xs text-on-surface-variant text-center max-w-sm">Listen and look for the matching color as fast as you can!</p>
          <button id="start-color-dash-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-8 py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">START! 🎨</button>
        ` : colorDashWon ? `
          <span class="text-5xl">🏆</span>
          <h2 class="font-headline text-xl font-black text-inverse-surface">Color Dash Complete!</h2>
          <p class="text-sm text-on-surface-variant">You matched ${colorDashScore} of ${cfg.rounds} colors!</p>
          <button id="start-color-dash-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-8 py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">PLAY AGAIN 🎨</button>
        ` : `
          <div class="flex items-center gap-2 bg-surface-container-highest/90 px-4 py-2 rounded-2xl border border-rose-400/40">
            <span class="text-xs font-black text-on-surface-variant">Find:</span>
            <span id="color-dash-target-label" class="font-headline text-lg font-black inline-flex items-center gap-1.5" style="color: ${colorDashTarget.hex};">
              ${renderDecorativeIcon(colorDashTarget.symbol, { className: 'text-base leading-none' })}
              <span>${colorDashTarget.name.toUpperCase()}</span>
            </span>
          </div>
          <div class="bg-surface-container-lowest h-2.5 w-full max-w-xs rounded-full overflow-hidden border border-surface-container-highest">
            <div id="color-dash-timer-bar" class="bg-linear-to-r from-rose-400 to-amber-400 h-full rounded-full transition-all" style="width: ${(colorDashTimeLeft / cfg.roundSeconds) * 100}%;"></div>
          </div>
          <div class="grid grid-cols-3 gap-3 w-full max-w-sm">
            ${colorDashChoices.map((c) => `
              <button type="button" data-color-dash-hex="${c.hex}" class="color-dash-choice-btn h-16 rounded-2xl border-3 border-white/20 shadow-md active:scale-90 transition-transform flex items-center justify-center px-2 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0f1b29]" style="background-color: ${c.hex};">
                <span class="inline-flex items-center justify-center gap-1.5 font-headline text-sm font-black tracking-wide ${c.labelClass}">
                  ${renderDecorativeIcon(c.symbol, { className: 'text-base leading-none' })}
                  <span>${c.name}</span>
                </span>
              </button>
            `).join('')}
          </div>
        `}
      </div>
    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW 6: ECHO MATCH (Simon-says sequence memory game)
// -------------------------------------------------------------
function renderEchoMatchGame(hero, activePet, _petAvatarUrl, petName) {
  const cfg = ECHO_MATCH_DIFFICULTY[getDifficultyTier(hero)];
  const pads = ECHO_PADS.slice(0, cfg.pads);
  const companion = getCompanionCopy(activePet);
  const echoCompanionLabel = activePet ? companion.shortNameHtml : (petName || companion.shortNameHtml);
  return `
    <div class="max-w-2xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      <div class="flex items-center justify-between">
        <button id="game-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Movement Hub
        </button>
        <h1 class="font-headline text-lg font-black text-inverse-surface">Echo Match</h1>
        <div class="bg-surface-container-high px-3 py-1.5 rounded-full border-2 border-amber-400 text-xs font-black text-amber-300 flex items-center gap-1">
          ${renderIcon('graphic_eq', { className: 'text-sm' })} <span id="echo-sequence-len">${echoSequence.length || 0}</span>
        </div>
      </div>

      <div class="relative bg-linear-to-b from-[#132534] via-[#0d1e2b] to-[#07131c] rounded-3xl p-6 border-4 border-amber-500/40 min-h-[380px] card-shadow flex flex-col items-center justify-center gap-5">
        ${!echoActive && !echoWon && !echoLost ? `
          <span class="text-5xl">🎵</span>
          <h2 class="font-headline text-xl font-black text-inverse-surface text-center">Watch, Listen, Repeat!</h2>
          <p class="text-xs text-on-surface-variant text-center max-w-sm">${echoCompanionLabel} will light up a pattern of pads. Copy it back in the same order!</p>
          <button id="start-echo-match-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-8 py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">START! 🎵</button>
        ` : echoWon ? `
          <span class="text-5xl">🏆</span>
          <h2 class="font-headline text-xl font-black text-inverse-surface">Pattern Master!</h2>
          <p class="text-sm text-on-surface-variant">You matched a ${echoSequence.length}-step pattern!</p>
          <button id="start-echo-match-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-8 py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">PLAY AGAIN 🎵</button>
        ` : echoLost ? `
          <span class="text-5xl">🔁</span>
          <h2 class="font-headline text-xl font-black text-inverse-surface">Good Try!</h2>
          <p class="text-sm text-on-surface-variant">You matched ${echoPlayerIdx} step${echoPlayerIdx === 1 ? '' : 's'}. Try again!</p>
          <button id="start-echo-match-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-8 py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95">TRY AGAIN 🎵</button>
        ` : `
          <span id="echo-status-label" role="status" aria-live="polite" aria-atomic="true" class="text-xs font-bold text-amber-300 uppercase tracking-wide">${echoIsPlaying ? 'Watch closely...' : 'Your turn!'}</span>
          <div class="grid grid-cols-2 gap-4 w-full max-w-xs">
            ${pads.map((p) => `
              <button type="button" data-echo-pad-key="${p.key}" class="${ECHO_PAD_BASE_CLASSES} ${echoActivePad === p.key ? 'scale-105 border-white shadow-[0_0_25px_rgba(255,255,255,0.6)]' : 'border-white/10'}" style="background-color: ${p.hex}${echoActivePad === p.key ? '' : 'cc'};">
                <span class="flex flex-col items-center justify-center leading-tight ${p.labelClass}">
                  <span class="font-headline text-xs font-black opacity-90">${p.number}</span>
                  ${renderDecorativeIcon(p.symbol, { className: 'text-lg leading-none my-0.5' })}
                  <span class="font-headline text-sm font-black tracking-wide">${p.label}</span>
                </span>
              </button>
            `).join('')}
          </div>
        `}
      </div>
    </div>
  `;
}

// -------------------------------------------------------------
// SUB-VIEW 4: DISCO DANCE PARTY
// -------------------------------------------------------------
function renderDiscoParty(hero, activePet, petAvatarUrl, petName) {
  const confettiCoins = Math.min(5, store.getGameCoinsLeft(hero));
  return `
    <div class="max-w-3xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- Top Navigation -->
      <div class="flex items-center justify-between">
        <button id="game-exit-to-hub-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
          ${renderIcon('arrow_back', { className: 'text-base' })} Movement Hub
        </button>
        <h1 class="font-headline text-xl font-black text-secondary text-shadow">Pet Disco Rhythm Groove</h1>
        <div class="bg-surface-container-high px-3 py-1 rounded-full text-xs font-black text-secondary border border-secondary-container/40 flex items-center gap-1">
          ${renderIcon('music_note', { className: 'text-sm' })} Synth Mode
        </div>
      </div>

      <!-- Disco Dance Floor Arena -->
      <div id="disco-arena" class="relative bg-linear-to-b from-[#131b26] via-[#10202e] to-[#09141e] rounded-3xl p-6 border-4 border-secondary/40 min-h-[380px] card-shadow flex flex-col justify-between items-center overflow-hidden">
        
        <div class="absolute inset-0 bg-linear-to-t from-secondary/15 via-transparent to-primary/10 pointer-events-none"></div>

        <div class="w-full flex justify-between items-center z-10">
          <span class="bg-surface-container-highest/80 backdrop-blur-md px-3 py-1 rounded-full text-xs font-black text-primary flex items-center gap-1">
            ${renderIcon('speaker', { className: 'text-sm' })} Party Beat
          </span>
          <span class="bg-surface-container-highest/80 backdrop-blur-md px-3 py-1 rounded-full text-xs font-black text-secondary flex items-center gap-1">
            ${renderIcon('celebration', { className: 'text-sm' })} Streak: ${hero.streak || 1} Days
          </span>
        </div>

        <!-- Dancing Duo Character Visuals -->
        <div class="relative my-4 z-10 flex items-center justify-center gap-6">
          <div id="disco-hero-actor" class="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl bg-primary-container/30 border-4 border-primary overflow-hidden flex items-center justify-center shadow-xl ${
            isDancing ? 'animate-bounce' : 'animate-float'
          }">
            <img src="${escapeHtml(safeImageUrl(hero.avatar))}" alt="${escapeHtml(hero.name)}" class="w-full h-full object-cover" />
          </div>

          ${renderPortraitFrame({
            id: 'disco-pet-actor',
            src: petAvatarUrl,
            alt: petName,
            frameClass: `w-28 h-28 sm:w-32 sm:h-32 bg-tertiary-container/30 border-4 border-tertiary shadow-2xl ${isDancing ? 'animate-bounce' : 'animate-float'}`,
            imgClass: 'drop-shadow-sm'
          })}
        </div>

        <!-- Interactive 3D Light-Up Dance Floor Pads -->
        <div class="w-full max-w-md grid grid-cols-3 gap-3 z-10 p-2 bg-surface-container-lowest/80 rounded-2xl border-2 border-surface-container-highest">
          <button data-dance-pad="green" class="dance-pad-btn h-14 rounded-xl bg-linear-to-b from-primary-container to-[#1e8449] border-b-4 border-[#145a32] text-white font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex items-center justify-center gap-1">
            🟢 JUMP!
          </button>
          <button data-dance-pad="blue" class="dance-pad-btn h-14 rounded-xl bg-linear-to-b from-[#3498db] to-[#21618c] border-b-4 border-[#154360] text-white font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex items-center justify-center gap-1">
            🔵 SPIN!
          </button>
          <button data-dance-pad="yellow" class="dance-pad-btn h-14 rounded-xl bg-linear-to-b from-[#f1c40f] to-[#b7950b] border-b-4 border-[#7d6608] text-[#1a1200] font-headline text-xs font-black shadow-md active:translate-y-1 active:border-b-0 flex items-center justify-center gap-1">
            🟡 SHINE!
          </button>
        </div>

        <!-- Beat Match Challenge -->
        <div class="w-full max-w-md z-10 bg-surface-container-highest/80 backdrop-blur-md rounded-2xl p-3 mt-3 border border-secondary/30 flex flex-col items-center gap-2">
          ${discoChallengeActive ? `
            <div class="flex items-center justify-between w-full text-xs font-black">
              <span class="text-secondary">Hit the ${discoChallengeTarget ? discoChallengeTarget.toUpperCase() : ''} pad!</span>
              <span id="disco-challenge-timer-val" class="text-amber-400">⏱ ${discoChallengeTimeLeft}s</span>
            </div>
            <div class="w-full bg-surface-container-lowest h-3 rounded-full overflow-hidden border border-surface-container-highest">
              <div class="bg-linear-to-r from-primary to-secondary h-full rounded-full transition-all" style="width: ${Math.min(100, (discoChallengeHits / discoChallengeGoal) * 100)}%;"></div>
            </div>
            <span class="text-[10px] text-on-surface-variant">${discoChallengeHits} / ${discoChallengeGoal} hits</span>
          ` : discoChallengeWon ? `
            <span class="text-sm font-black text-primary">🏆 Beat Match Complete! ${discoCoinsWon > 0 ? `+${discoCoinsWon} 🪙 ` : ''}+30 XP</span>
            <button id="disco-start-challenge-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-5 py-2 rounded-xl chunky-btn-sm active:scale-95">PLAY AGAIN</button>
          ` : `
            <span class="text-xs font-bold text-on-surface-variant">Ready for a Beat Match Challenge?</span>
            <button id="disco-start-challenge-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2 rounded-xl chunky-btn-sm active:scale-95">START CHALLENGE 🎵</button>
          `}
        </div>

      </div>

      <!-- Party DJ Controls -->
      <section class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col sm:flex-row items-center justify-between gap-4">
        <button id="disco-toggle-music-btn" class="w-full sm:w-1/2 ${
          isDancing ? 'bg-error text-on-error border-error-container' : 'bg-primary text-on-primary border-primary-container'
        } font-headline text-xs font-black py-3 rounded-2xl chunky-btn shadow-chunky-sm active:scale-95 flex items-center justify-center gap-2">
          ${renderIcon(isDancing ? 'pause' : 'play_arrow', { className: 'text-base' })}
          <span>${isDancing ? 'PAUSE DISCO BEAT' : 'START PARTY MUSIC!'}</span>
        </button>

        <button id="disco-fire-confetti-btn" class="w-full sm:w-1/2 bg-surface-container-highest hover:bg-surface-bright text-on-surface font-headline text-xs font-black py-3 rounded-2xl border-2 border-surface-container-highest chunky-btn-sm active:scale-95 flex items-center justify-center gap-2">
          <span>🎉</span> <span>BLAST CONFETTI${confettiCoins > 0 ? ` (+${confettiCoins} 🪙)` : ''}</span>
        </button>
      </section>

    </div>
  `;
}

// -------------------------------------------------------------
// EVENT LISTENERS & LIFECYCLE CONTROLS
// -------------------------------------------------------------
export function attachDancePartyEvents() {
  const hero = store.getState().selectedHero;
  if (arcadeMode === 'movement_session') {
    // See src/utils/activeViewCanvasRegistry.js (registerActiveCanvas) for why this is needed --
    // Dance3DViewer.js alone never stops this canvas's RAF loop on navigate-away.
    const activePet = store.getActivePet();
    initDance3DViewer('dance-coach-3d-canvas', {
      pet: activePet,
      petId: activePet?.id || 'rex',
      stage: 1,
      currentMove: getMoveForPose(activeRoutine?.poses?.[currentPoseIdx]),
      bpm: activeRoutine?.bpm || 118
    }).then((danceCoachController) => {
      if (!danceCoachController) return;
      if (arcadeMode !== 'movement_session' || getActiveDance3DInstance('dance-coach-3d-canvas') !== danceCoachController) {
        danceCoachController.destroy();
        return;
      }
      registerActiveCanvas(danceCoachController);
    }).catch((err) => {
      reportError(err, { service: 'DancePartyView', op: 'initDance3DViewer' });
    });
  }
  // Navigation Back to Dash
  const backDashBtn = document.getElementById('arcade-back-dash-btn');
  if (backDashBtn) {
    backDashBtn.addEventListener('click', () => {
      cleanupMovementSession();
      cleanupTimers();
      openParentTipId = null;
      store.setView('dashboard');
    });
  }

  // Two-Segment Switcher (Games | Move)
  const selectSegment = (nextSegment) => {
    const normalized = nextSegment === 'move' ? 'move' : 'games';
    if (activeArcadeSegment === normalized) return;
    activeArcadeSegment = normalized;
    openParentTipId = null;
    Sound.click();
    store.notify();
  };

  document.querySelectorAll('[data-arcade-segment]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      selectSegment(tabBtn.getAttribute('data-arcade-segment'));
    });
  });

  attachTabListKeyboard('arcade-segment-tablist', (targetTab) => {
    selectSegment(targetTab.getAttribute('data-arcade-segment'));
  });

  const switchToMovePrompt = document.getElementById('arcade-switch-to-move-prompt');
  if (switchToMovePrompt) {
    switchToMovePrompt.addEventListener('click', () => {
      selectSegment('move');
    });
  }

  // Featured Dino Workout Studio Card (Move segment)
  const launchDinoWorkoutBtn = document.getElementById('arcade-launch-dino-workout-btn');
  if (launchDinoWorkoutBtn) {
    launchDinoWorkoutBtn.addEventListener('click', () => {
      cleanupMovementSession();
      cleanupTimers();
      openParentTipId = null;
      Sound.fanfare();
      store.navigate('dino_workout');
    });
  }

  // Parent tip disclosure toggles on guided movement cards
  document.querySelectorAll('[data-parent-tip-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-parent-tip-toggle');
      openParentTipId = openParentTipId === id ? null : id;
      store.notify();
    });
  });
  document.querySelectorAll('[data-parent-tip-close]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openParentTipId = null;
      store.notify();
    });
  });

  const trophyParentNoteToggle = document.getElementById('trophy-parent-note-toggle');
  if (trophyParentNoteToggle) {
    trophyParentNoteToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      isTrophyParentNoteOpen = !isTrophyParentNoteOpen;
      store.notify();
    });
  }

  // Navigation Back to Movement Hub
  const exitToHubBtn = document.getElementById('game-exit-to-hub-btn');
  if (exitToHubBtn) {
    exitToHubBtn.addEventListener('click', () => {
      cleanupMovementSession();
      cleanupTimers();
      lastRoutineRewards = null;
      isTrophyParentNoteOpen = false;
      arcadeMode = 'hub';
      store.notify();
    });
  }

  const movementExitBtn = document.getElementById('movement-exit-to-hub-btn');
  if (movementExitBtn) {
    movementExitBtn.addEventListener('click', () => {
      cleanupMovementSession();
      lastRoutineRewards = null;
      isTrophyParentNoteOpen = false;
      routineCompleted = false;
      arcadeMode = 'hub';
      store.notify();
    });
  }

  // --- WARMUP PET INTERACTIONS ---
  const petActor = document.getElementById('arcade-pet-actor');
  if (petActor) {
    petActor.addEventListener('click', () => {
      Sound.chirp();
      petSpeech = 'Hehehe! That tickles! Let\'s stretch our superhero muscles!';
      petHearts = true;
      petAnimation = 'animate-bounce';
      scheduleWarmupPetTimeout(() => {
        petHearts = false;
        petAnimation = 'animate-bounce-slow';
        store.notify();
      }, 1500);
      store.notify();
    });
  }

  const warmupStretchBtn = document.getElementById('pet-warmup-stretch-btn');
  if (warmupStretchBtn) {
    warmupStretchBtn.addEventListener('click', () => {
      Sound.chirp();
      petSpeech = 'Big stretch up high! ☀️ Waking up our hero energy!';
      petAnimation = 'animate-bounce';
      confetti({ particleCount: 25, spread: 40, origin: { y: 0.6 } });
      scheduleWarmupPetTimeout(() => { petAnimation = 'animate-bounce-slow'; store.notify(); }, 1200);
      store.notify();
    });
  }

  const danceSpinBtn = document.getElementById('pet-dance-spin-btn');
  if (danceSpinBtn) {
    danceSpinBtn.addEventListener('click', () => {
      Sound.laser();
      petSpeech = 'Tornado Spin! Whoooosh! Look at that rotation!';
      petAnimation = 'animate-spin';
      scheduleWarmupPetTimeout(() => { petAnimation = 'animate-bounce-slow'; store.notify(); }, 1000);
      store.notify();
    });
  }

  const highFiveBtn = document.getElementById('pet-high-five-btn');
  if (highFiveBtn) {
    highFiveBtn.addEventListener('click', () => {
      Sound.coin();
      petSpeech = 'Hero High-Five! 🐾 You and me are the ultimate team!';
      petHearts = true;
      confetti({ particleCount: 30, spread: 50, origin: { y: 0.6 } });
      scheduleWarmupPetTimeout(() => { petHearts = false; store.notify(); }, 1200);
      store.notify();
    });
  }

  // --- LAUNCH GUIDED MOVEMENT ROUTINES ---
  document.querySelectorAll('.launch-routine-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const routineId = btn.getAttribute('data-launch-routine-id');
      startMovementRoutine(routineId);
    });
  });

  // --- MOVEMENT SESSION INTERACTIONS ---
  const pauseResumeBtn = document.getElementById('btn-pause-resume');
  if (pauseResumeBtn) {
    pauseResumeBtn.addEventListener('click', () => {
      toggleMovementRoutinePause();
    });
  }

  const toggleAudioBtn = document.getElementById('movement-toggle-audio-btn');
  if (toggleAudioBtn) {
    toggleAudioBtn.addEventListener('click', () => {
      isMusicMuted = !isMusicMuted;
      if (isMusicMuted) {
        movementSynth.setVolume(0);
      } else {
        movementSynth.setVolume(0.4);
      }
      Sound.click();
      store.notify();
    });
  }

  const nextPoseBtn = document.getElementById('movement-next-pose-btn');
  if (nextPoseBtn) {
    nextPoseBtn.addEventListener('click', () => {
      advanceNextPose();
    });
  }

  const freezeResumeBtn = document.getElementById('freeze-resume-btn');
  if (freezeResumeBtn) {
    freezeResumeBtn.addEventListener('click', () => {
      isFreezeActive = false;
      movementSynth.unfreezeMusic();
      if (!isRoutinePaused) {
        routineTimer?.resume();
      }
      if (typeof Sound.shieldShatter === 'function') Sound.shieldShatter();
      const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
      if (danceCoach) danceCoach.triggerFreeze(false);
      voicePrompts.speakDanceUnfreeze();
      advanceNextPose();
    });
  }

  // Rhythm Pads (Bounce, Spin, Pose, Fever)
  document.querySelectorAll('.rhythm-pad-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const padType = btn.getAttribute('data-rhythm-pad');
      handleRhythmPadPress(padType);
    });
  });

  // --- LAUNCH NEW STARLIGHT ARCADE GAMES ---
  document.querySelectorAll('.launch-starlight-arcade-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gameId = btn.getAttribute('data-arcade-game');
      cleanupMovementSession();
      cleanupTimers();
      launchArcadeGame(gameId);
    });
  });

  if (QUICK_GAME_MODES.includes(arcadeMode) && !lockTimer) {
    lockTimer = setInterval(stopIfLocked, LOCK_CHECK_MS);
  }

  // --- LAUNCH CLASSIC ARCADE CABINETS ---
  const launchTreatBtn = document.getElementById('launch-treat-catch-btn');
  if (launchTreatBtn) {
    launchTreatBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      cleanupMovementSession();
      arcadeMode = 'treat_catch';
      startTreatCatchGame(hero);
      Sound.click();
      store.notify();
    });
  }

  const launchMemoryBtn = document.getElementById('launch-memory-match-btn');
  if (launchMemoryBtn) {
    launchMemoryBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      cleanupMovementSession();
      arcadeMode = 'memory_match';
      initMemoryGame(hero);
      Sound.click();
      store.notify();
    });
  }

  const launchDiscoBtn = document.getElementById('launch-disco-party-btn');
  if (launchDiscoBtn) {
    launchDiscoBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      cleanupMovementSession();
      sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
      arcadeMode = 'disco_party';
      Sound.click();
      store.notify();
    });
  }

  const launchColorDashBtn = document.getElementById('launch-color-dash-btn');
  if (launchColorDashBtn) {
    launchColorDashBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      cleanupMovementSession();
      sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
      arcadeMode = 'color_dash';
      colorDashActive = false;
      colorDashWon = false;
      colorDashRound = 0;
      colorDashScore = 0;
      Sound.click();
      store.notify();
    });
  }

  const launchEchoMatchBtn = document.getElementById('launch-echo-match-btn');
  if (launchEchoMatchBtn) {
    launchEchoMatchBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      cleanupMovementSession();
      sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
      arcadeMode = 'echo_match';
      echoActive = false;
      echoWon = false;
      echoLost = false;
      echoSequence = [];
      Sound.click();
      store.notify();
    });
  }

  // --- TREAT CATCH LISTENERS ---
  const startTreatBtn = document.getElementById('start-treat-game-btn');
  if (startTreatBtn) {
    startTreatBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      startTreatCatchGame(hero);
      Sound.fanfare();
      store.notify();
    });
  }

  document.querySelectorAll('.treat-bubble-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-bubble-idx'));
      Sound.pop();
      treatScore += treatPointsPerPop;
      treatItems.splice(idx, 1);
      if (treatItems.length < 3) {
        generateTreatItems(TREAT_DIFFICULTY[getDifficultyTier(hero)].bubbleCount);
      }
      store.notify();
    });
  });

  // --- MEMORY MATCH LISTENERS ---
  document.querySelectorAll('.memory-card-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-memory-card-idx'));
      handleMemoryCardClick(idx, hero);
    });
  });

  const resetMemoryBtn = document.getElementById('reset-memory-game-btn');
  if (resetMemoryBtn) {
    resetMemoryBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      initMemoryGame(hero);
      Sound.click();
      store.notify();
    });
  }

  // --- COLOR DASH LISTENERS ---
  const startColorDashBtn = document.getElementById('start-color-dash-btn');
  if (startColorDashBtn) {
    startColorDashBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      startColorDashGame(hero);
      Sound.click();
      store.notify();
    });
  }

  document.querySelectorAll('.color-dash-choice-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!colorDashActive) return;
      const hex = btn.getAttribute('data-color-dash-hex');
      advanceColorDashRound(hero, hex === colorDashTarget.hex);
    });
  });

  // --- ECHO MATCH LISTENERS ---
  const startEchoMatchBtn = document.getElementById('start-echo-match-btn');
  if (startEchoMatchBtn) {
    startEchoMatchBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      startEchoMatchGame(hero);
      Sound.click();
    });
  }

  document.querySelectorAll('.echo-pad-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const padKey = btn.getAttribute('data-echo-pad-key');
      handleEchoPadPress(padKey, hero);
    });
  });

  // --- DISCO BEAT MATCH CHALLENGE LISTENERS ---
  const discoStartChallengeBtn = document.getElementById('disco-start-challenge-btn');
  if (discoStartChallengeBtn) {
    discoStartChallengeBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      startDiscoChallenge(hero);
      Sound.click();
    });
  }

  // --- DISCO PARTY LISTENERS ---
  const discoMusicBtn = document.getElementById('disco-toggle-music-btn');
  if (discoMusicBtn) {
    discoMusicBtn.addEventListener('click', () => {
      if (stopIfLocked()) return;
      if (isDancing) {
        Sound.stopDisco();
        isDancing = false;
      } else {
        isDancing = true;
        Sound.startDisco((step) => {
          const hActor = document.getElementById('disco-hero-actor');
          const pActor = document.getElementById('disco-pet-actor');
          if (hActor && pActor) {
            hActor.style.transform = step % 2 === 0 ? 'translateY(-12px) rotate(4deg)' : 'translateY(0px) rotate(-4deg)';
            pActor.style.transform = step % 2 === 0 ? 'translateY(-14px) rotate(-6deg)' : 'translateY(0px) rotate(6deg)';
          }
        });
      }
      store.notify();
    });
  }

  const discoConfettiBtn = document.getElementById('disco-fire-confetti-btn');
  if (discoConfettiBtn) {
    discoConfettiBtn.addEventListener('click', () => {
      Sound.fanfare();
      confetti({
        particleCount: 100,
        spread: 90,
        origin: { y: 0.6 },
        colors: ['#2ecc71', '#ffb961', '#3498db', '#f1c40f', '#ff5252']
      });
      store.awardDancePartyRewards(5, 'disco_confetti');
      store.saveState();
    });
  }

  document.querySelectorAll('.dance-pad-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const padType = btn.getAttribute('data-dance-pad');
      if (padType === 'green') Sound.pop();
      else if (padType === 'blue') Sound.laser();
      else Sound.coin();

      confetti({ particleCount: 20, spread: 40, origin: { y: 0.7 } });
      const pActor = document.getElementById('disco-pet-actor');
      if (pActor) {
        pActor.style.transform = 'scale(1.25) rotate(180deg)';
        setTimeout(() => { pActor.style.transform = ''; }, 300);
      }

      if (discoChallengeActive && padType === discoChallengeTarget) {
        discoChallengeHits++;
        if (discoChallengeHits >= discoChallengeGoal) {
          finishDiscoChallenge(hero);
        } else {
          discoChallengeTarget = ['green', 'blue', 'yellow'][Math.floor(Math.random() * 3)];
          if (isToddlerHero(hero)) voicePrompts.speak(`Now hit the ${discoChallengeTarget} pad!`);
          store.notify();
        }
      }
    });
  });

  // --- REX DANCE VOICE LISTENERS ---
  if (typeof window !== 'undefined') {
    if (window._rexDanceFreezeHandler) {
      window.removeEventListener('rex-dance-freeze', window._rexDanceFreezeHandler);
      window.removeEventListener('rex-dance-jump', window._rexDanceJumpHandler);
      window.removeEventListener('rex-dance-spin', window._rexDanceSpinHandler);
      window.removeEventListener('rex-dance-fever', window._rexDanceFeverHandler);
    }

    window._rexDanceFreezeHandler = () => {
      if (arcadeMode === 'movement_session' && activeRoutine) {
        if (!isFreezeActive) {
          isFreezeActive = true;
          movementSynth.freezeMusic();
          if (typeof Sound.recordScratch === 'function') Sound.recordScratch();
          const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
          if (danceCoach) danceCoach.triggerFreeze(true);
          voicePrompts.speakDanceFreezeCountdown();
          store.notify();
        } else {
          isFreezeActive = false;
          movementSynth.unfreezeMusic();
          if (typeof Sound.shieldShatter === 'function') Sound.shieldShatter();
          const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
          if (danceCoach) danceCoach.triggerFreeze(false);
          voicePrompts.speakDanceUnfreeze();
          advanceNextPose();
        }
      }
    };

    window._rexDanceJumpHandler = () => {
      if (arcadeMode === 'movement_session') {
        handleRhythmPadPress('bounce');
      } else {
        const warmupStretchBtn = document.getElementById('pet-warmup-stretch-btn');
        if (warmupStretchBtn) warmupStretchBtn.click();
      }
    };

    window._rexDanceSpinHandler = () => {
      if (arcadeMode === 'movement_session') {
        handleRhythmPadPress('spin');
      } else {
        const danceSpinBtn = document.getElementById('pet-dance-spin-btn');
        if (danceSpinBtn) danceSpinBtn.click();
      }
    };

    window._rexDanceFeverHandler = () => {
      if (arcadeMode === 'movement_session' && !isFeverActive) {
        triggerFeverBurst();
        const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
        if (danceCoach) danceCoach.setFeverMode(true);
        voicePrompts.speakDanceFeverMode();
      }
    };

    window.addEventListener('rex-dance-freeze', window._rexDanceFreezeHandler);
    window.addEventListener('rex-dance-jump', window._rexDanceJumpHandler);
    window.addEventListener('rex-dance-spin', window._rexDanceSpinHandler);
    window.addEventListener('rex-dance-fever', window._rexDanceFeverHandler);
  }
}

export const attachDancePartyListeners = attachDancePartyEvents;

// -------------------------------------------------------------
// MOVEMENT ROUTINE ENGINE CONTROLS
// -------------------------------------------------------------
function toggleMovementRoutinePause() {
  if (!activeRoutine || routineCompleted) return;
  isRoutinePaused = !isRoutinePaused;

  const statusMessage = isRoutinePaused
    ? 'Dance routine paused.'
    : `Dance routine resumed. ${totalRoutineTimeLeft} seconds remaining.`;

  if (isRoutinePaused) {
    routineTimer?.pause();
    movementSynth.pauseMusic();
  } else {
    if (!isFreezeActive) {
      routineTimer?.resume();
      if (!isMusicMuted) {
        movementSynth.resumeMusic();
      }
    }
  }

  const timerValEl = document.getElementById('movement-total-timer-val');
  if (timerValEl) {
    timerValEl.textContent = isRoutinePaused ? `Paused (${totalRoutineTimeLeft}s)` : `${totalRoutineTimeLeft}s`;
  }

  syncTimingControls({
    pauseBtn: document.getElementById('btn-pause-resume'),
    statusEl: document.getElementById('dance-routine-timer-status'),
    paused: isRoutinePaused,
    pauseLabel: 'Pause',
    resumeLabel: 'Resume',
    statusMessage
  });
  announceStatus(statusMessage, { politeness: 'polite' });
  Sound.click();
}

function startMovementRoutine(routineId) {
  cleanupMovementSession();
  const hero = store.getState().selectedHero;
  sessionHeroId = hero?.id || null;
  const routineScale = MOVEMENT_ROUTINE_DIFFICULTY[getDifficultyTier(hero)] || MOVEMENT_ROUTINE_DIFFICULTY.medium;
  activeRoutine = getMovementRoutine(routineId);
  currentPoseIdx = 0;
  activeRoutineTotalSec = routineScale.totalSec;
  activePoseDurationSec = routineScale.poseSec;
  totalRoutineTimeLeft = activeRoutineTotalSec;
  grooveCombo = 0;
  feverBurstsCount = 0;
  isFeverActive = false;
  isFreezeActive = false;
  isRoutinePaused = false;
  routineCompleted = false;
  lastRoutineRewards = null;
  isTrophyParentNoteOpen = false;
  arcadeMode = 'movement_session';

  const firstPose = activeRoutine.poses[0];
  poseTimeLeft = activePoseDurationSec;

  // Sync 3D Dance Coach
  setTimeout(() => {
    if (!activeRoutine || arcadeMode !== 'movement_session') return;
    const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
    if (danceCoach) {
      danceCoach.setBpm(activeRoutine.bpm || 112);
      danceCoach.setMove(getMoveForPose(firstPose));
    }
  }, 50);

  // Start Procedural Web Audio Music Track
  if (!isMusicMuted) {
    movementSynth.setVolume(0.4);
    movementSynth.startMusic(activeRoutine.musicTheme || 'sunshine_funk', activeRoutine.bpm || 112);
  }

  // Voice Prompts for first pose
  if (firstPose) {
    voicePrompts.speak(firstPose.coachSpeech);
  }

  // Master Timer Loop wired through createAdjustableTimer
  const householdTimerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
  const routineTimerMode = householdTimerMode === 'off' ? 'off' : 'standard';
  let lastTickSeconds = activeRoutineTotalSec;

  routineTimer = createAdjustableTimer({
    durationMs: activeRoutineTotalSec * 1000,
    timerMode: routineTimerMode,
    warnAtMs: 0,
    onTick: (remainingSeconds) => {
      if (isFreezeActive || isRoutinePaused) return;
      const elapsedSec = Math.max(0, lastTickSeconds - remainingSeconds);
      if (elapsedSec <= 0) return;
      lastTickSeconds = remainingSeconds;

      totalRoutineTimeLeft = remainingSeconds;
      const el = document.getElementById('movement-total-timer-val');
      if (el) el.textContent = `${totalRoutineTimeLeft}s`;

      if (poseTimeLeft > elapsedSec) {
        poseTimeLeft -= elapsedSec;
        const poseVal = document.getElementById('pose-timer-val');
        if (poseVal) poseVal.textContent = `Pose Timer: ${poseTimeLeft}s`;
        const poseBar = document.getElementById('pose-timer-bar');
        const curPose = activeRoutine?.poses?.[currentPoseIdx];
        if (poseBar && curPose) {
          poseBar.style.width = `${Math.max(5, (poseTimeLeft / (activePoseDurationSec || curPose.duration || 20)) * 100)}%`;
        }
      } else {
        advanceNextPose();
      }
    },
    onExpire: () => {
      finishMovementRoutine();
    }
  });
  routineTimer.start();

  Sound.click();
  store.notify();
}

function advanceNextPose() {
  if (!activeRoutine) return;
  const poses = activeRoutine.poses || [];

  if (currentPoseIdx < poses.length - 1) {
    currentPoseIdx++;
    const nextP = poses[currentPoseIdx];
    poseTimeLeft = activePoseDurationSec || nextP.duration || 20;

    // Check for Freeze Dance
    const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
    if (nextP.actionType === 'freeze' || nextP.id.includes('freeze')) {
      isFreezeActive = true;
      routineTimer?.pause();
      movementSynth.freezeMusic();
      if (typeof Sound.recordScratch === 'function') Sound.recordScratch();
      if (danceCoach) danceCoach.triggerFreeze(true);
      voicePrompts.speakDanceFreezeCountdown();
    } else {
      isFreezeActive = false;
      if (danceCoach) {
        danceCoach.triggerFreeze(false);
        danceCoach.setMove(getMoveForPose(nextP));
      }
      voicePrompts.speak(nextP.coachSpeech);
    }

    Sound.pop();
  } else {
    finishMovementRoutine();
  }
  store.notify();
}

function syncMovementGrooveUI() {
  const comboEl = document.getElementById('movement-groove-combo-val');
  if (comboEl) comboEl.textContent = `Groove Combo: ${grooveCombo}%`;

  const syncIconEl = document.getElementById('movement-sync-icon');
  if (syncIconEl) syncIconEl.textContent = isFeverActive ? '💥' : '⚡';

  const syncLabelEl = document.getElementById('movement-sync-label');
  if (syncLabelEl) syncLabelEl.textContent = isFeverActive ? 'FEVER!' : 'IN SYNC';

  const statusEl = document.getElementById('movement-groove-status');
  if (statusEl) {
    statusEl.textContent = isFeverActive
      ? '🔥 FEVER BURST ACTIVE! +10 SPARKS!'
      : `${grooveCombo}% / 100%`;
    statusEl.className = isFeverActive
      ? 'text-amber-400 font-extrabold animate-pulse'
      : 'text-on-surface-variant';
  }

  const barEl = document.getElementById('movement-groove-bar');
  if (barEl) {
    barEl.style.width = `${grooveCombo}%`;
    barEl.className = `${
      isFeverActive
        ? 'bg-linear-to-r from-amber-400 via-yellow-300 to-orange-500 animate-pulse'
        : 'bg-linear-to-r from-primary to-secondary'
    } h-full rounded-full transition-all duration-300`;
  }
}

function handleRhythmPadPress(padType) {
  if (isFreezeActive && padType !== 'fever') {
    Sound.chirp();
    return;
  }

  if (padType === 'bounce') Sound.pop();
  else if (padType === 'spin') Sound.laser();
  else if (padType === 'pose') Sound.coin();
  else Sound.chirp();

  // Animate dancing actors (guard independently so hero bounce runs even while 3D coach replaces pActor)
  const hActor = document.getElementById('movement-hero-actor');
  const pActor = document.getElementById('movement-pet-actor');
  if (hActor) {
    hActor.style.transform = 'scale(1.15) translateY(-8px)';
    setTimeout(() => {
      if (hActor) hActor.style.transform = '';
    }, 250);
  }
  if (pActor) {
    pActor.style.transform = 'scale(1.2) rotate(15deg)';
    setTimeout(() => {
      if (pActor) pActor.style.transform = '';
    }, 250);
  }

  // Increment Groove Combo
  grooveCombo = Math.min(100, grooveCombo + 15);
  if (grooveCombo >= 100 && !isFeverActive) {
    triggerFeverBurst();
    const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
    if (danceCoach) danceCoach.setFeverMode(true);
    voicePrompts.speakDanceFeverMode();
  }

  syncMovementGrooveUI();
}

function triggerFeverBurst() {
  isFeverActive = true;
  feverBurstsCount++;
  movementSynth.playFeverFanfare();
  voicePrompts.speak("FEVER BURST! Look at that rhythm power!");

  confetti({
    particleCount: 150,
    spread: 120,
    origin: { y: 0.5 },
    colors: ['#f39c12', '#e74c3c', '#ffb961', '#2ecc71', '#00bcd4']
  });

  syncMovementGrooveUI();

  if (feverTimeout) {
    clearTimeout(feverTimeout);
    feverTimeout = null;
  }
  feverTimeout = setTimeout(() => {
    feverTimeout = null;
    isFeverActive = false;
    grooveCombo = 20;
    const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
    if (danceCoach && typeof danceCoach.setFeverMode === 'function') {
      danceCoach.setFeverMode(false);
    }
    syncMovementGrooveUI();
  }, 4500);
}

function finishMovementRoutine() {
  if (routineCompleted || !activeRoutine) return;
  const lockedHeroId = sessionHeroId || store.getState().selectedHero?.id || null;
  cleanupMovementSession();
  const activeHeroId = store.getState().selectedHero?.id || null;
  if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
  routineCompleted = true;

  const durationMinutes = Math.max(1, Math.round((activeRoutineTotalSec || activeRoutine.durationSec || 90) / 60));
  const posesCompleted = (activeRoutine.poses || []).length;

  // Award rewards through store and sync with Parent Portal
  const routineRewards = store.completeMovementRoutine(
    activeRoutine.id,
    durationMinutes,
    posesCompleted,
    Math.max(1, feverBurstsCount),
    lockedHeroId
  );

  lastRoutineRewards = routineRewards || null;
  isTrophyParentNoteOpen = false;

  if (routineRewards) {
    voicePrompts.speak(`Incredible job, Little Hero! You mastered ${activeRoutine.title}!`);
  }
  store.notify();
}

function cleanupMovementSession() {
  destroyDance3DViewer('dance-coach-3d-canvas');
  if (routineTimer) {
    if (typeof routineTimer.cancel === 'function') {
      routineTimer.cancel();
    } else {
      clearInterval(routineTimer);
    }
    routineTimer = null;
  }
  if (feverTimeout) {
    clearTimeout(feverTimeout);
    feverTimeout = null;
  }
  movementSynth.stopMusic();
  voicePrompts.stop();
  isFreezeActive = false;
  isRoutinePaused = false;
  isFeverActive = false;
}

// -------------------------------------------------------------
// TREAT CATCH & MEMORY MATCH HELPERS
// -------------------------------------------------------------
function cleanupTimers() {
  clearWarmupPetTimeouts();
  clearInterval(lockTimer);
  lockTimer = null;
  echoSessionToken++;
  echoActivePad = null;
  echoIsPlaying = false;
  if (memoryMismatchTimeout) {
    clearTimeout(memoryMismatchTimeout);
    memoryMismatchTimeout = null;
  }
  if (treatTimer) {
    clearInterval(treatTimer);
    treatTimer = null;
  }
  if (colorDashTimer) {
    clearInterval(colorDashTimer);
    colorDashTimer = null;
  }
  if (discoChallengeTimer) {
    clearInterval(discoChallengeTimer);
    discoChallengeTimer = null;
  }
  if (isDancing) {
    Sound.stopDisco();
    isDancing = false;
  }
}

// Exported for viewRegistry / main.js to call when the player navigates away
// or switches siblings -- stops all timers, audio, and ArcadeModal, and resets
// arcadeMode back to 'hub' with all routine and sub-game flags cleared.
export function abandonDancePartyIfRunning() {
  clearWarmupPetTimeouts();
  cleanupMovementSession();
  cleanupTimers();
  closeActiveArcadeGame();
  arcadeMode = 'hub';
  activeArcadeSegment = 'games';
  openParentTipId = null;
  sessionHeroId = null;
  activeRoutine = null;
  currentPoseIdx = 0;
  grooveCombo = 0;
  feverBurstsCount = 0;
  routineCompleted = false;
  lastRoutineRewards = null;
  isTrophyParentNoteOpen = false;
  treatGameActive = false;
  treatScore = 0;
  treatItems = [];
  memoryCards = [];
  flippedCardIdxs = [];
  matchedCardIds = [];
  memoryWon = false;
  discoChallengeActive = false;
  discoChallengeTarget = null;
  discoChallengeHits = 0;
  discoChallengeWon = false;
  colorDashActive = false;
  colorDashTarget = null;
  colorDashChoices = [];
  colorDashRound = 0;
  colorDashScore = 0;
  colorDashWon = false;
  echoSequence = [];
  echoPlayerIdx = 0;
  echoActive = false;
  echoLost = false;
  echoWon = false;
}

export const abandonSession = abandonDancePartyIfRunning;

export function resetSession() {
  abandonDancePartyIfRunning();
}

function generateTreatItems(bubbleCount = 5) {
  const archetypeTreats = [
    { icon: '⭐', name: 'Starberry' },
    { icon: '🍈', name: 'Solar Melon' },
    { icon: '🍖', name: 'Power Crunch' },
    { icon: '💎', name: 'Starlight Shard' },
    { icon: '🌿', name: 'Aqua Kelp' },
    { icon: '🔋', name: 'Power Cell' },
    { icon: '🪙', name: 'Hero Coin' }
  ];
  treatItems = [];
  for (let i = 0; i < bubbleCount; i++) {
    const treat = archetypeTreats[Math.floor(Math.random() * archetypeTreats.length)];
    treatItems.push({
      icon: treat.icon,
      name: treat.name,
      x: 10 + Math.random() * 75,
      y: 10 + Math.random() * 65
    });
  }
}

function startTreatCatchGame(hero) {
  const cfg = TREAT_DIFFICULTY[getDifficultyTier(hero)];
  sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
  treatScore = 0;
  treatTimeLeft = cfg.duration;
  treatPointsPerPop = cfg.pointsPerPop;
  treatGameActive = true;
  generateTreatItems(cfg.bubbleCount);
  startTreatTimer(hero);
  if (isToddlerHero(hero)) {
    voicePrompts.speak('Pop the bubbles to feed your pet! Tap, tap, tap!');
  }
}

function startTreatTimer(hero) {
  const lockedHeroId = sessionHeroId || hero?.id || store.getState().selectedHero?.id || null;
  if (treatTimer) clearInterval(treatTimer);
  treatTimer = setInterval(() => {
    if (treatTimeLeft > 1) {
      treatTimeLeft--;
      const el = document.getElementById('treat-timer-val');
      if (el) el.textContent = `${treatTimeLeft}s`;
    } else {
      clearInterval(treatTimer);
      treatTimer = null;
      treatGameActive = false;
      const activeHeroId = store.getState().selectedHero?.id || null;
      if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
      Sound.fanfare();
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
      const coinsWon = Math.max(10, Math.floor(treatScore / 2));
      store.batch(() => {
        store.awardDancePartyRewards(coinsWon, 'treat_catcher', lockedHeroId);
        const currentPet = store.getActivePet();
        if (currentPet) {
          store.addPetTrainingXp(currentPet.id, 25, false, lockedHeroId);
        }
        store.saveState();
        if (isToddlerHero(hero)) {
          voicePrompts.speak('Great job feeding your pet!');
        }
        store.notify();
      });
    }
  }, 1000);
}

export function getMemoryMatchCards() {
  return memoryCards;
}

export function buildMemoryMatchPool(hero) {
  const activeHero = hero || store.getState().selectedHero || null;
  const eligibleCustomPets = customPetsForHero(store.getState().customPets, activeHero);
  return [...PETS_DATABASE, ...eligibleCustomPets];
}

export function initMemoryGame(hero) {
  const activeHero = hero || store.getState().selectedHero || null;
  sessionHeroId = activeHero?.id || null;
  const pairs = MEMORY_DIFFICULTY[getDifficultyTier(activeHero)].pairs;
  memoryPairsTarget = pairs;
  const petPool = buildMemoryMatchPool(activeHero);
  const shuffledPets = [...petPool].sort(() => Math.random() - 0.5).slice(0, pairs);
  const deck = [];
  shuffledPets.forEach((pet) => {
    const img = pet.isCustom
      ? sanitizeAvatarUrl(pet.avatar)
      : safeImageUrl(pet.avatar || `assets/pets/${pet.key || 'rex'}.webp`, `assets/pets/${pet.key || 'rex'}.webp`);
    const cardData = {
      id: pet.id,
      name: pet.name,
      img,
      emoji: pet.emoji || '🐾',
      color: sanitizeHexColor(pet.color || pet.primaryColor, '#2ecc71'),
      isCustom: Boolean(pet.isCustom)
    };
    deck.push(cardData);
    deck.push({ ...cardData });
  });
  memoryCards = deck.sort(() => Math.random() - 0.5);
  flippedCardIdxs = [];
  matchedCardIds = [];
  memoryWon = false;
  if (isToddlerHero(activeHero)) {
    voicePrompts.speak('Flip two cards to find a matching pair!');
  }
}

function handleMemoryCardClick(idx, hero) {
  if (flippedCardIdxs.length >= 2 || flippedCardIdxs.includes(idx)) return;
  const card = memoryCards[idx];
  if (matchedCardIds.includes(card.id)) return;

  Sound.pop();
  flippedCardIdxs.push(idx);

  if (flippedCardIdxs.length === 2) {
    const card1 = memoryCards[flippedCardIdxs[0]];
    const card2 = memoryCards[flippedCardIdxs[1]];

    if (card1.id === card2.id) {
      Sound.chirp();
      matchedCardIds.push(card1.id);
      flippedCardIdxs = [];
      if (matchedCardIds.length === memoryPairsTarget) {
        const lockedHeroId = sessionHeroId || hero?.id || store.getState().selectedHero?.id || null;
        const activeHeroId = store.getState().selectedHero?.id || null;
        if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
        memoryWon = true;
        Sound.fanfare();
        confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
        store.batch(() => {
          memoryCoinsWon = Math.min(25, store.getGameCoinsLeft());
          store.awardDancePartyRewards(25, 'memory_match', lockedHeroId);
          const currentPet = store.getActivePet();
          if (currentPet) {
            store.addPetTrainingXp(currentPet.id, 25, false, lockedHeroId);
          }
          store.saveState();
          if (isToddlerHero(hero)) {
            voicePrompts.speak('Wonderful! You found all the pairs!');
          }
        });
      } else if (isToddlerHero(hero)) {
        voicePrompts.speak('Great match! Keep going!');
      }
    } else {
      if (memoryMismatchTimeout) clearTimeout(memoryMismatchTimeout);
      memoryMismatchTimeout = setTimeout(() => {
        memoryMismatchTimeout = null;
        if (arcadeMode !== 'memory_match') return;
        flippedCardIdxs = [];
        store.notify();
      }, 900);
    }
  }
  store.notify();
}

// -------------------------------------------------------------
// COLOR DASH HELPERS
// -------------------------------------------------------------
function generateColorDashRound(hero) {
  const cfg = COLOR_DASH_DIFFICULTY[getDifficultyTier(hero)];
  const pool = [...COLOR_SWATCHES].sort(() => Math.random() - 0.5).slice(0, cfg.choices);
  colorDashTarget = pool[Math.floor(Math.random() * pool.length)];
  colorDashChoices = pool.sort(() => Math.random() - 0.5);
  colorDashTimeLeft = cfg.roundSeconds;
  if (isToddlerHero(hero)) {
    voicePrompts.speak(`Find the color ${colorDashTarget.name}!`);
  }
}

function startColorDashGame(hero) {
  sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
  const cfg = COLOR_DASH_DIFFICULTY[getDifficultyTier(hero)];
  if (colorDashTimer) clearInterval(colorDashTimer);
  colorDashActive = true;
  colorDashWon = false;
  colorDashRound = 0;
  colorDashScore = 0;
  generateColorDashRound(hero);
  colorDashTimer = setInterval(() => {
    if (arcadeMode !== 'color_dash') return;
    if (colorDashTimeLeft > 1) {
      colorDashTimeLeft--;
      const barEl = document.getElementById('color-dash-timer-bar');
      if (barEl) {
        barEl.style.width = `${(colorDashTimeLeft / cfg.roundSeconds) * 100}%`;
      }
    } else {
      advanceColorDashRound(hero, false);
    }
  }, 1000);
  store.notify();
}

function advanceColorDashRound(hero, wasCorrect) {
  const cfg = COLOR_DASH_DIFFICULTY[getDifficultyTier(hero)];
  if (wasCorrect) {
    colorDashScore++;
    Sound.chirp();
  } else {
    Sound.click();
  }
  colorDashRound++;
  if (colorDashRound >= cfg.rounds) {
    finishColorDashGame(hero);
  } else {
    generateColorDashRound(hero);
  }
  store.notify();
}

function finishColorDashGame(hero) {
  if (colorDashTimer) {
    clearInterval(colorDashTimer);
    colorDashTimer = null;
  }
  const lockedHeroId = sessionHeroId || hero?.id || store.getState().selectedHero?.id || null;
  const activeHeroId = store.getState().selectedHero?.id || null;
  colorDashActive = false;
  if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
  colorDashWon = true;
  Sound.fanfare();
  confetti({ particleCount: 90, spread: 75, origin: { y: 0.6 } });
  const coinsWon = 15 + colorDashScore * 5;
  store.awardDancePartyRewards(coinsWon, 'color_dash', lockedHeroId);
  const currentPet = store.getActivePet();
  if (currentPet) {
    store.addPetTrainingXp(currentPet.id, 20 + colorDashScore * 2, false, lockedHeroId);
  }
  store.saveState();
  if (isToddlerHero(hero)) {
    voicePrompts.speak('Wow, great color spotting!');
  }
  store.notify();
}

// -------------------------------------------------------------
// ECHO MATCH HELPERS
// -------------------------------------------------------------
function playEchoPadSound(pad) {
  if (!pad) return;
  if (pad.tone === 'chirp') Sound.chirp();
  else if (pad.tone === 'laser') Sound.laser();
  else if (pad.tone === 'coin') Sound.coin();
  else Sound.pop();
}

function syncEchoMatchUI() {
  const lenEl = document.getElementById('echo-sequence-len');
  if (lenEl) lenEl.textContent = String(echoSequence.length || 0);

  const statusEl = document.getElementById('echo-status-label');
  const nextStatusText = echoIsPlaying ? 'Watch closely...' : 'Your turn!';
  if (statusEl && statusEl.textContent !== nextStatusText) {
    statusEl.textContent = nextStatusText;
  }

  const padBtns = document.querySelectorAll('.echo-pad-btn');
  if (padBtns) {
    padBtns.forEach((btn) => {
      const padKey = btn.getAttribute('data-echo-pad-key');
      const padDef = ECHO_PADS.find((p) => p.key === padKey);
      const isActive = echoActivePad === padKey;
      btn.className = `${ECHO_PAD_BASE_CLASSES} ${
        isActive ? 'scale-105 border-white shadow-[0_0_25px_rgba(255,255,255,0.6)]' : 'border-white/10'
      }`;
      if (padDef) {
        btn.style.backgroundColor = `${padDef.hex}${isActive ? '' : 'cc'}`;
      }
    });
  }
}

function playEchoSequence(hero, token = echoSessionToken) {
  if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
  const cfg = ECHO_MATCH_DIFFICULTY[getDifficultyTier(hero)];
  echoIsPlaying = true;
  syncEchoMatchUI();
  let i = 0;
  const step = () => {
    if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
    if (i >= echoSequence.length) {
      echoIsPlaying = false;
      echoActivePad = null;
      syncEchoMatchUI();
      return;
    }
    const padKey = echoSequence[i];
    const padDef = ECHO_PADS.find((p) => p.key === padKey);
    echoActivePad = padKey;
    playEchoPadSound(padDef);
    if (padDef) {
      announceStatus(`Step ${i + 1} of ${echoSequence.length}: Pad ${padDef.number}, ${padDef.label}`, { politeness: 'polite' });
    }
    syncEchoMatchUI();
    setTimeout(() => {
      if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
      echoActivePad = null;
      syncEchoMatchUI();
      i++;
      setTimeout(step, cfg.stepMs * 0.3);
    }, cfg.stepMs * 0.7);
  };
  step();
}

function startEchoMatchGame(hero) {
  sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
  const cfg = ECHO_MATCH_DIFFICULTY[getDifficultyTier(hero)];
  const token = ++echoSessionToken;
  echoActive = true;
  echoLost = false;
  echoWon = false;
  echoIsPlaying = true;
  echoActivePad = null;
  echoSequence = [];
  for (let i = 0; i < cfg.startLength; i++) {
    echoSequence.push(ECHO_PADS[Math.floor(Math.random() * cfg.pads)].key);
  }
  echoPlayerIdx = 0;
  if (isToddlerHero(hero)) {
    voicePrompts.speak('Watch and listen, then copy the pattern!');
  }
  store.notify();
  setTimeout(() => {
    if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
    playEchoSequence(hero, token);
  }, 400);
}

function handleEchoPadPress(padKey, hero) {
  if (echoIsPlaying || !echoActive || echoWon || echoLost) return;
  const token = echoSessionToken;
  playEchoPadSound(ECHO_PADS.find((p) => p.key === padKey));
  echoActivePad = padKey;
  syncEchoMatchUI();
  setTimeout(() => {
    if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
    echoActivePad = null;
    syncEchoMatchUI();
  }, 200);

  const expected = echoSequence[echoPlayerIdx];
  if (padKey === expected) {
    echoPlayerIdx++;
    if (echoPlayerIdx >= echoSequence.length) {
      const cfg = ECHO_MATCH_DIFFICULTY[getDifficultyTier(hero)];
      if (echoSequence.length >= cfg.maxLength) {
        finishEchoMatchGame(hero, true);
      } else {
        echoSequence.push(ECHO_PADS[Math.floor(Math.random() * cfg.pads)].key);
        echoPlayerIdx = 0;
        echoIsPlaying = true;
        syncEchoMatchUI();
        setTimeout(() => {
          if (token !== echoSessionToken || arcadeMode !== 'echo_match') return;
          playEchoSequence(hero, token);
        }, 700);
      }
    }
  } else {
    finishEchoMatchGame(hero, false);
  }
}

function finishEchoMatchGame(hero, won) {
  echoSessionToken++;
  echoActive = false;
  echoIsPlaying = false;
  echoActivePad = null;
  const lockedHeroId = sessionHeroId || hero?.id || store.getState().selectedHero?.id || null;
  const activeHeroId = store.getState().selectedHero?.id || null;
  if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
  if (won) {
    echoWon = true;
    Sound.fanfare();
    confetti({ particleCount: 100, spread: 80, origin: { y: 0.6 } });
    const coinsWon = 20 + echoSequence.length * 3;
    store.awardDancePartyRewards(coinsWon, 'echo_match', lockedHeroId);
    const currentPet = store.getActivePet();
    if (currentPet) {
      store.addPetTrainingXp(currentPet.id, 25, false, lockedHeroId);
    }
    store.saveState();
    if (isToddlerHero(hero)) {
      voicePrompts.speak('Amazing memory! You matched the whole pattern!');
    }
  } else {
    echoLost = true;
    Sound.click();
    if (isToddlerHero(hero)) {
      voicePrompts.speak("Good try! Let's try again!");
    }
  }
  store.notify();
}

// -------------------------------------------------------------
// DISCO BEAT MATCH CHALLENGE HELPERS
// -------------------------------------------------------------
function startDiscoChallenge(hero) {
  sessionHeroId = hero?.id || store.getState().selectedHero?.id || null;
  const cfg = DISCO_DIFFICULTY[getDifficultyTier(hero)];
  if (discoChallengeTimer) clearInterval(discoChallengeTimer);
  discoChallengeActive = true;
  discoChallengeWon = false;
  discoChallengeHits = 0;
  discoChallengeGoal = cfg.goal;
  discoChallengeTimeLeft = cfg.timeLimit;
  discoChallengeTarget = ['green', 'blue', 'yellow'][Math.floor(Math.random() * 3)];
  if (isToddlerHero(hero)) {
    voicePrompts.speak(`Hit the ${discoChallengeTarget} pad!`);
  }
  discoChallengeTimer = setInterval(() => {
    if (arcadeMode !== 'disco_party') return;
    if (discoChallengeTimeLeft > 1) {
      discoChallengeTimeLeft--;
      const timerEl = document.getElementById('disco-challenge-timer-val');
      if (timerEl) timerEl.textContent = `⏱ ${discoChallengeTimeLeft}s`;
    } else {
      clearInterval(discoChallengeTimer);
      discoChallengeTimer = null;
      discoChallengeActive = false;
      Sound.click();
      store.notify();
    }
  }, 1000);
  store.notify();
}

function finishDiscoChallenge(hero) {
  if (discoChallengeTimer) {
    clearInterval(discoChallengeTimer);
    discoChallengeTimer = null;
  }
  const lockedHeroId = sessionHeroId || hero?.id || store.getState().selectedHero?.id || null;
  const activeHeroId = store.getState().selectedHero?.id || null;
  discoChallengeActive = false;
  if (lockedHeroId && activeHeroId && activeHeroId !== lockedHeroId) return;
  discoChallengeWon = true;
  Sound.fanfare();
  confetti({ particleCount: 100, spread: 80, origin: { y: 0.6 } });
  store.batch(() => {
    discoCoinsWon = Math.min(30, store.getGameCoinsLeft());
    store.awardDancePartyRewards(30, 'disco_challenge', lockedHeroId);
    const currentPet = store.getActivePet();
    if (currentPet) {
      store.addPetTrainingXp(currentPet.id, 30, false, lockedHeroId);
    }
    store.saveState();
    if (isToddlerHero(hero)) {
      voicePrompts.speak('Amazing dancing! You did it!');
    }
    store.notify();
  });
}

export const subscribedSlices = Object.freeze([
  'dance_party',
  'arcade',
  'workouts',
  'pets',
  'parentSettings'
]);

export function mount(root, { setMainContent } = {}) {
  if (typeof setMainContent === 'function') {
    setMainContent(renderDancePartyView());
  } else if (root) {
    root.innerHTML = renderDancePartyView();
  }
  attachDancePartyListeners();
}

export function update(_state, changedSlices, root, ctx) {
  if (changedSlices && !subscribedSlices.some((s) => changedSlices.has(s))) {
    return;
  }
  mount(root, ctx);
}

export function unmount() {
  abandonDancePartyIfRunning();
}
