/**
 * DinoWorkoutView.js
 * 
 * Completely Revamped Companion Hero Workout & Gross-Motor Training Studio
 * 
 * Features:
 * 1. Dual Training Modes:
 *    - "8-Minute Dino Circuit": Complete 8-move prehistoric journey (1 min per move + 10s water breaks)
 *    - "Quick Practice": Master any individual dinosaur workout for 1 minute (or 30s/45s/60s tiers)
 * 2. High-Performance Side-by-Side Articulated 3D Duo Stage (WorkoutHeroDuoCanvas):
 *    - Left: 3D Dinosaur Pet Coach
 *    - Right: Fully Articulated 3D Toddler Hero Character with complete skeletal hierarchy
 * 3. High-Energy Procedural Dino Workout Drum Beat (Sound.startWorkoutBeat):
 *    - Dynamic 120-140 BPM chiptune drum & synth rhythm with visual metronome pulsing
 *    - Audio & Voice toggles for parent control
 * 4. Continuous In-Depth Voice Coaching & Spoken Cadence Guidance:
 *    - Comprehensive instructional walkthroughs for all 8 workouts
 *    - Timed cadence cues called out every 8-10 seconds throughout the minute
 *    - Seamless 30s side-switch guidance and animation mirroring for The Diplodocus
 * 5. 10-Second Water Break & Rest Intermission Screen between circuit moves
 * 6. Guaranteed Rewards: Evolution Sparks (+15 to +120), Pet XP, Coins, Joy 100%, 7-Day Streak
 * 7. Zero pink/purple palette (Electric Cyan, Emerald Green, Solar Amber, Midnight Slate)
 */

import { store } from '../state/store.js';
import { getUnpaidWorkoutShare } from '../state/workflows/workoutWorkflow.js';
import { resolveHeroPersonalization, formatInterestEncouragement } from '../../shared/heroPersonalization.js';
import { getPetById, getWorkoutById, getDailyRotatingPetCoach, DINO_WORKOUTS } from '../data/petsData.js';
import { WorkoutHero3DStage } from '../components/WorkoutHero3DStage.js';
import { speakCompanion, stopRex, prewarmWorkoutAudio } from '../services/voiceService.js';
import { reportError } from '../services/telemetryService.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { announceStatus, renderToggleButton, renderToggleGroup } from '../utils/ariaControls.js';

// Module-level persistent workout session state
let activeDuoCanvas = null;
let timerInterval = null;
let countdownInterval = null;
let restBreakInterval = null;

// Session Mode & Phase
let sessionMode = 'circuit'; // 'circuit' | 'practice'
let currentCircuitIndex = 0; // 0 to 7
let workoutPhase = 'idle'; // 'idle' | 'ready' | 'active' | 'rest_break' | 'finished' | 'circuit_complete'
let isPaused = false;

// Timing
let remainingTime = 45;
let totalDuration = 45;
let restRemainingTime = 10;
let readyCountdownValue = '3';
let selectedDurationTier = 'junior'; // 'toddler' (30s) | 'junior' (45s) | 'titan' (60s)
let initializedForHeroKey = null;
let initializedForHeroId = null;

// Audio & Voice Preference Toggles
let isMusicEnabled = true;
let isVoiceEnabled = true;

// Cadence Tracking
let spokenTimelineSet = new Set();
let lastAnnouncedPhase = '';

export const DURATION_TIERS = {
  toddler: { duration: 30, label: '30s Toddler Hop', xp: 45, coins: 40, sparks: 10 },
  junior: { duration: 45, label: '45s Junior Ranger', xp: 60, coins: 50, sparks: 15 },
  titan: { duration: 60, label: '60s Titan Champion', xp: 80, coins: 70, sparks: 20 }
};

const DIFFICULTY_TO_TIER = {
  easy: 'toddler',
  medium: 'junior',
  hard: 'titan'
};

const DIFFICULTY_AUTO_LABELS = {
  easy: 'Auto: Toddler (3-4)',
  medium: 'Auto: Junior (5-6)',
  hard: 'Auto: Titan (7-9)'
};

export function getDurationTierForDifficulty(gameDifficulty) {
  return DIFFICULTY_TO_TIER[gameDifficulty] || 'junior';
}

export function getAutoPaceBadgeLabel(gameDifficulty) {
  return DIFFICULTY_AUTO_LABELS[gameDifficulty] || DIFFICULTY_AUTO_LABELS.medium;
}

export function scaleCadenceTimestamp(baselineAt, durationSec = 60) {
  const safeDuration = Math.max(1, Number(durationSec) || 60);
  if (baselineAt === 60) return safeDuration;
  if (baselineAt === 30) return Math.ceil(safeDuration / 2);
  return Math.max(2, Math.round((baselineAt / 60) * safeDuration));
}

export function getWorkoutRewards(mode = 'practice', tierKey = 'junior', isDailyFeatured = false) {
  const tier = DURATION_TIERS[tierKey] || DURATION_TIERS.junior;
  if (mode === 'circuit') {
    const moveCount = DINO_WORKOUTS.length;
    return {
      sparks: tier.sparks * moveCount,
      xp: tier.xp * moveCount,
      coins: tier.coins * moveCount,
      durationSeconds: tier.duration * moveCount
    };
  }
  const xpMultiplier = isDailyFeatured ? 1.25 : 1.0;
  return {
    sparks: tier.sparks,
    xp: Math.round(tier.xp * xpMultiplier),
    coins: tier.coins,
    durationSeconds: tier.duration
  };
}

function describeEarned(paid) {
  return paid.paidToday
    ? 'You already earned coins for this one today. It pays again tomorrow!'
    : `Earned +${paid.sparks} Evolution Sparks ✨, +${paid.xp} Training XP ⚡, and +${paid.coins} Hero Coins 🪙!`;
}

// What this workout still pays today: each exercise pays once a day per kid.
function getRewardsLeftToday(workoutId, mode, tierKey, isDailyFeatured) {
  const rewards = getWorkoutRewards(mode, tierKey, isDailyFeatured);
  const share = getUnpaidWorkoutShare(store, mode === 'circuit' ? 'circuit_full' : workoutId);
  return {
    ...rewards,
    sparks: Math.round(rewards.sparks * share),
    xp: Math.round(rewards.xp * share),
    coins: Math.round(rewards.coins * share),
    paidToday: share === 0
  };
}

function isWorkoutSessionLocked() {
  return workoutPhase === 'ready' || workoutPhase === 'active' || workoutPhase === 'rest_break';
}

function getCurrentWorkoutContext() {
  const state = store.getState();
  let activeWorkoutId = state.activeWorkoutId;
  if (sessionMode === 'circuit') {
    activeWorkoutId = DINO_WORKOUTS[currentCircuitIndex]?.id || 'velociraptor_run';
  } else if (!activeWorkoutId) {
    activeWorkoutId = 'velociraptor_run';
  }

  const workout = getWorkoutById(activeWorkoutId);
  const coachPet = getPetById(workout.coachId) || store.getActivePet();
  const dailyCoach = getDailyRotatingPetCoach();
  const isDailyFeatured = dailyCoach.id === workout.coachId;

  return { state, activeWorkoutId, workout, coachPet, isDailyFeatured };
}

function setControlLockedVisual(el, locked) {
  if (!el) return;
  el.disabled = locked;
  if (el.classList) {
    if (locked) {
      el.classList.add('opacity-60', 'cursor-not-allowed');
    } else {
      el.classList.remove('opacity-60', 'cursor-not-allowed');
    }
  }
}

function syncLockedControlsState() {
  const locked = isWorkoutSessionLocked();
  setControlLockedVisual(document.getElementById('btn-mode-circuit'), locked);
  setControlLockedVisual(document.getElementById('btn-mode-practice'), locked);
  document.querySelectorAll('.circuit-step-dot').forEach(btn => {
    btn.disabled = locked;
    if (btn.classList) {
      if (locked) {
        btn.classList.add('cursor-not-allowed');
      } else {
        btn.classList.remove('cursor-not-allowed');
      }
    }
  });
  document.querySelectorAll('.practice-select-btn').forEach(btn => {
    setControlLockedVisual(btn, locked);
  });
  document.querySelectorAll('.duration-tier-btn').forEach(btn => {
    setControlLockedVisual(btn, locked);
  });
  const durationSelector = document.getElementById('workout-duration-selector');
  if (durationSelector && durationSelector.classList) {
    if (locked) {
      durationSelector.classList.add('opacity-60');
    } else {
      durationSelector.classList.remove('opacity-60');
    }
  }
}

function updateAudioToggleButtonInPlace(btn, iconId, enabled, enabledClasses, disabledClasses, titleOn, titleOff, iconOn, iconOff) {
  if (!btn) return;
  const baseClasses = 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl border-2 flex items-center justify-center shadow-xs active:scale-95 transition-all';
  btn.className = `${baseClasses} ${enabled ? enabledClasses : disabledClasses}`;
  btn.title = enabled ? titleOn : titleOff;
  btn.setAttribute('aria-pressed', String(enabled));
  const iconEl = document.getElementById(iconId) || btn.querySelector?.('.material-symbols-outlined');
  if (iconEl) {
    iconEl.textContent = enabled ? iconOn : iconOff;
  }
}

function startWorkoutBeatLoop(workout) {
  Sound.startWorkoutBeat(workout.tempoBpm || 120, () => {
    if (activeDuoCanvas) activeDuoCanvas.triggerBeat();
    const pulseRing = document.getElementById('metronome-pulse-ring');
    if (pulseRing) {
      pulseRing.classList.remove('border-primary/0');
      pulseRing.classList.add('border-primary', 'scale-102');
      setTimeout(() => {
        const liveRing = document.getElementById('metronome-pulse-ring');
        if (liveRing) {
          liveRing.classList.remove('border-primary', 'scale-102');
          liveRing.classList.add('border-primary/0');
        }
      }, 110);
    }
  });
}

export function renderDinoWorkoutView() {
  const state = store.getState();
  const hero = state.selectedHero || {};

  // Default to the active hero's resolved difficulty tier on every fresh launch or hero change
  const personalization = resolveHeroPersonalization(hero, state.parentSettings);
  const resolvedDifficulty = personalization.gameDifficulty;
  const interestCheer = formatInterestEncouragement(hero, 'workout', state.parentSettings);
  const activeHeroId = hero.id || 'default';
  const heroTierKey = `${activeHeroId}:${resolvedDifficulty}`;
  if (initializedForHeroId !== null && initializedForHeroId !== activeHeroId) {
    sessionMode = 'circuit';
    currentCircuitIndex = 0;
    selectedDurationTier = getDurationTierForDifficulty(resolvedDifficulty);
    initializedForHeroId = activeHeroId;
    initializedForHeroKey = heroTierKey;
    resetWorkoutState();
    stopRex();
  } else if (initializedForHeroKey !== heroTierKey) {
    selectedDurationTier = getDurationTierForDifficulty(resolvedDifficulty);
    initializedForHeroId = activeHeroId;
    initializedForHeroKey = heroTierKey;
    if (workoutPhase === 'idle') {
      const defaultDur = (DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior).duration;
      totalDuration = defaultDur;
      remainingTime = defaultDur;
    }
  } else if (initializedForHeroId === null) {
    initializedForHeroId = activeHeroId;
  }
  
  // Resolve active workout based on circuit or practice mode
  let activeWorkoutId = state.activeWorkoutId;
  if (sessionMode === 'circuit') {
    activeWorkoutId = DINO_WORKOUTS[currentCircuitIndex]?.id || 'velociraptor_run';
  } else if (!activeWorkoutId) {
    activeWorkoutId = 'velociraptor_run';
  }

  const workout = getWorkoutById(activeWorkoutId);
  const coachPet = getPetById(workout.coachId) || store.getActivePet();
  const dailyCoach = getDailyRotatingPetCoach();
  const isDailyFeatured = dailyCoach.id === workout.coachId;

  const currentTier = DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior;
  const circuitMinutes = Math.round((DINO_WORKOUTS.length * currentTier.duration) / 60);
  const halfwaySec = Math.ceil((workoutPhase === 'active' ? totalDuration : currentTier.duration) / 2);
  const autoPaceLabel = getAutoPaceBadgeLabel(hero.gameDifficulty);
  const rewards = getRewardsLeftToday(workout.id, sessionMode, selectedDurationTier, isDailyFeatured);
  const isSessionLocked = isWorkoutSessionLocked();
  const isFinalCircuitMove = sessionMode === 'circuit' && currentCircuitIndex === DINO_WORKOUTS.length - 1;

  return `
    <div class="px-3 pt-3 sm:px-6 sm:pt-6 min-h-screen flex flex-col bg-surface-container-lowest text-on-background select-none font-body pb-safe-28">
      
      <!-- Top Bar: Navigation, Mode Selector & Quick Toggles -->
      <div class="flex flex-col sm:flex-row items-center justify-between gap-3 mb-3 max-w-3xl mx-auto w-full">
        
        <!-- Title & Coach Identity -->
        <div class="flex items-center gap-3 w-full min-w-0 sm:w-auto sm:flex-1">
          <div class="w-11 h-11 rounded-2xl bg-amber-400/20 border-2 border-amber-400 flex items-center justify-center text-amber-300 shadow-sm shrink-0">
            ${renderIcon('fitness_center', { className: 'text-2xl' })}
          </div>
          <div class="min-w-0 flex-1 reflow-shrink">
            <h2 class="font-headline font-black text-xl sm:text-2xl text-on-surface truncate">Prehistoric Hero Workout</h2>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span class="text-xs font-bold text-amber-400">Coach ${escapeHtml(workout.coachName)}</span>
              <span class="text-xs text-on-surface-variant">•</span>
              <span class="text-xs font-semibold text-secondary">${escapeHtml(workout.signatureMove)}</span>
            </div>
          </div>
        </div>

        <!-- Mode Toggle & Sound Controls -->
        <div class="reflow-toolbar sm:w-auto sm:justify-end gap-2">
          
          <!-- Mode Tabs (Circuit vs Practice) -->
          ${renderToggleGroup({
            ariaLabel: 'Workout mode',
            className: 'flex flex-wrap items-center bg-surface-container rounded-2xl p-1 border border-surface-container-highest max-w-full min-w-0 gap-1',
            items: [
              {
                id: 'btn-mode-circuit',
                pressed: sessionMode === 'circuit',
                disabled: isSessionLocked,
                className: `px-3 py-1.5 min-h-[44px] min-w-[44px] rounded-xl font-headline font-black text-xs whitespace-nowrap transition-all flex items-center gap-1.5 ${sessionMode === 'circuit' ? 'bg-amber-400 text-slate-950 shadow-sm' : 'text-on-surface-variant hover:text-on-surface'} ${isSessionLocked ? 'opacity-60 cursor-not-allowed' : ''}`,
                content: `${renderIcon('route', { className: 'text-base' })}<span>${circuitMinutes}-Min Circuit</span>`
              },
              {
                id: 'btn-mode-practice',
                pressed: sessionMode === 'practice',
                disabled: isSessionLocked,
                className: `px-3 py-1.5 min-h-[44px] min-w-[44px] rounded-xl font-headline font-black text-xs whitespace-nowrap transition-all flex items-center gap-1.5 ${sessionMode === 'practice' ? 'bg-amber-400 text-slate-950 shadow-sm' : 'text-on-surface-variant hover:text-on-surface'} ${isSessionLocked ? 'opacity-60 cursor-not-allowed' : ''}`,
                content: `${renderIcon('sports_gymnastics', { className: 'text-base' })}<span>Practice Move</span>`
              }
            ]
          })}

          <div class="flex items-center gap-2 shrink-0">
            <!-- Music Toggle -->
            <button 
              id="btn-toggle-music" 
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl border-2 flex items-center justify-center shadow-xs active:scale-95 transition-all ${isMusicEnabled ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50' : 'bg-surface-container text-on-surface-variant border-surface-container-highest'}"
              title="${isMusicEnabled ? 'Workout Music On' : 'Workout Music Muted'}"
              aria-label="Toggle Workout Music"
              aria-pressed="${isMusicEnabled}"
            >
              ${renderIcon(isMusicEnabled ? 'music_note' : 'music_off', { id: 'music-toggle-icon', className: 'text-xl' })}
            </button>

            <!-- Voice Coach Toggle -->
            <button 
              id="btn-toggle-voice" 
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl border-2 flex items-center justify-center shadow-xs active:scale-95 transition-all ${isVoiceEnabled ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50' : 'bg-surface-container text-on-surface-variant border-surface-container-highest'}"
              title="${isVoiceEnabled ? 'Voice Guidance On' : 'Voice Guidance Muted'}"
              aria-label="Toggle Voice Guidance"
              aria-pressed="${isVoiceEnabled}"
            >
              ${renderIcon(isVoiceEnabled ? 'record_voice_over' : 'voice_over_off', { id: 'voice-toggle-icon', className: 'text-xl' })}
            </button>

            <!-- Exit Button -->
            <button 
              id="btn-close-workout" 
              class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl bg-surface-container hover:bg-surface-bright text-on-surface border-2 border-surface-container-highest flex items-center justify-center shadow-xs active:scale-95 transition-all" 
              aria-label="Exit Workout Studio"
            >
              ${renderIcon('close', { className: 'text-xl' })}
            </button>
          </div>
        </div>
      </div>

      <!-- 8-Minute Circuit Step Indicator (Circuit Mode Only) -->
      ${sessionMode === 'circuit' ? `
        <div class="max-w-3xl mx-auto w-full mb-3 bg-surface-container rounded-2xl p-2.5 border border-surface-container-highest flex items-center justify-between gap-2 overflow-x-auto shadow-inner">
          <div class="flex items-center gap-1.5 shrink-0 pl-1">
            ${renderIcon('flag', { className: 'text-amber-400 text-sm' })}
            <span class="text-xs font-black uppercase text-amber-300 tracking-wider">Circuit: Move ${currentCircuitIndex + 1}/8</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0" role="group" aria-label="Circuit workout steps">
            ${DINO_WORKOUTS.map((w, idx) => {
              const isPast = idx < currentCircuitIndex;
              const isCurrent = idx === currentCircuitIndex;
              const stepStatus = isPast ? ', completed' : isCurrent ? ', current move' : '';
              return `
                <button 
                  type="button"
                  class="circuit-step-dot w-8 h-8 rounded-xl font-headline font-black text-xs flex items-center justify-center transition-all ${
                    isPast 
                      ? 'bg-emerald-500 text-slate-950 shadow-xs' 
                      : isCurrent 
                        ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-300 shadow-md scale-105' 
                        : 'bg-surface-container-high text-on-surface-variant opacity-70'
                  } ${isSessionLocked ? 'cursor-not-allowed' : ''}"
                  data-index="${idx}"
                  ${isSessionLocked ? 'disabled' : ''}
                  ${isCurrent ? 'aria-current="step"' : ''}
                  aria-label="Move ${idx + 1}: ${escapeHtml(w.name)}${stepStatus}"
                  title="Move ${idx + 1}: ${escapeHtml(w.name)}"
                >
                  ${isPast ? renderIcon('check', { className: 'text-base font-black' }) : idx + 1}
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <!-- Quick Practice Move Selector Carousel (Practice Mode Only) -->
      ${sessionMode === 'practice' ? renderToggleGroup({
        ariaLabel: 'Practice workout moves',
        className: 'max-w-3xl mx-auto w-full mb-3 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none',
        items: DINO_WORKOUTS.map((w) => {
          const isSelected = w.id === activeWorkoutId;
          return {
            pressed: isSelected,
            disabled: isSessionLocked,
            className: `practice-select-btn px-3 py-2 min-h-[44px] rounded-2xl font-headline font-black text-xs shrink-0 flex items-center gap-2 border-2 transition-all ${
              isSelected
                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md scale-105'
                : 'bg-surface-container text-on-surface-variant border-surface-container-highest hover:text-on-surface'
            } ${isSessionLocked ? 'opacity-60 cursor-not-allowed' : ''}`,
            dataAttrs: { 'data-workout-id': w.id },
            content: `<span class="text-lg" aria-hidden="true">${w.visualDemo}</span><span>${escapeHtml(w.name)}</span>`
          };
        })
      }) : ''}

      <!-- Main Stage Container -->
      <div class="max-w-3xl mx-auto w-full bg-surface-container rounded-3xl p-4 sm:p-6 flex-1 flex flex-col items-center justify-between border-2 border-surface-container-highest shadow-2xl relative overflow-hidden">
        
        <!-- Header Callout Banner: Move Name & Instructions -->
        <div class="w-full bg-surface-container-lowest/90 px-4 py-3 rounded-2xl border border-amber-400/40 mb-3 shadow-inner">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-surface-container border border-amber-400/50 flex items-center justify-center p-1 shrink-0 overflow-hidden shadow-inner">
                <img 
                  src="${coachPet.avatar || `assets/pets/${coachPet.key || 'rex'}.webp`}" 
                  alt="${workout.coachName}" 
                  class="w-full h-full object-contain filter drop-shadow-sm"
                  onerror="this.onerror=null; this.outerHTML='<span class=&quot;text-2xl&quot;>${workout.visualDemo || '🦖'}</span>';"
                >
              </div>
              <div class="flex flex-col text-left min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 font-black text-[10px] uppercase border border-amber-400/40">
                    Coach ${workout.coachName} • ${workout.coachTitle}
                  </span>
                  ${workout.hasHalfwaySideSwitch ? `
                    <span class="px-2 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 font-black text-[10px] uppercase border border-cyan-500/40">
                      ${halfwaySec}s Side Switch
                    </span>
                  ` : ''}
                </div>
                <h3 class="font-headline font-black text-base sm:text-lg text-on-surface mt-0.5">
                  ${workout.name}: ${workout.signatureMove}
                </h3>
              </div>
            </div>

            <!-- Tempo & Target Muscles Pill -->
            <div class="hidden sm:flex flex-col items-end shrink-0">
              <span class="text-[11px] font-mono font-bold text-emerald-400 flex items-center gap-1">
                ${renderIcon('speed', { className: 'text-xs' })}
                <span>${workout.tempoBpm || 120} BPM</span>
              </span>
              <span class="text-[10px] font-bold text-on-surface-variant">Focus: ${workout.targetMuscles}</span>
            </div>
          </div>

          <!-- Exact Instructions Box -->
          <div class="mt-2.5 pt-2.5 border-t border-surface-container-highest/60">
            <p class="text-xs sm:text-sm font-medium text-on-surface leading-relaxed">
              "${escapeHtml(workout.instructions)}"
            </p>
            <p class="text-[11px] font-bold text-amber-300 mt-1 flex items-center gap-1">
              ${renderIcon('tips_and_updates', { className: 'text-xs' })}
              <span>Form Tip: ${escapeHtml(workout.formCues || workout.visualPose)}</span>
            </p>
            ${interestCheer ? `
              <p data-interest-encouragement="workout" class="text-[11px] font-bold text-teal-300 mt-1.5 flex items-center gap-1">
                ${renderIcon('auto_awesome', { className: 'text-xs' })}
                <span>${escapeHtml(interestCheer)}</span>
              </p>
            ` : ''}
          </div>
        </div>

        <!-- Inline Duration Tier Selector Row (Locked & dimmed during active session) -->
        <div id="workout-duration-selector" class="flex flex-wrap items-center justify-center gap-2 sm:gap-2.5 mb-3 w-full transition-opacity ${isSessionLocked ? 'opacity-60' : ''}">
          <span class="text-xs font-black text-on-surface-variant uppercase tracking-wider">PACE:</span>
          <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 font-headline font-bold text-[11px]">
            ${renderIcon('auto_awesome', { className: 'text-sm' })}
            <span>${escapeHtml(autoPaceLabel)}</span>
          </span>
          ${renderToggleGroup({
            ariaLabel: 'Workout Duration Tier',
            className: 'flex flex-wrap items-center justify-center gap-1.5 sm:gap-2',
            items: Object.entries(DURATION_TIERS).map(([tierKey, tier]) => {
              const isSelected = selectedDurationTier === tierKey;
              return {
                pressed: isSelected,
                disabled: isSessionLocked,
                className: `duration-tier-btn px-3.5 py-1.5 min-h-[44px] rounded-full font-headline font-black text-xs transition-all ${
                  isSelected
                    ? 'bg-amber-400 text-slate-950 border-2 border-amber-300 shadow-sm'
                    : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container-highest hover:bg-surface-container-high hover:text-on-surface'
                } ${isSessionLocked ? 'opacity-60 cursor-not-allowed' : ''}`,
                dataAttrs: { 'data-tier': tierKey },
                content: escapeHtml(tier.label)
              };
            })
          })}
        </div>

        <!-- 3D SYNCHRONIZED DUO STAGE (Coach Dino on Left + Articulated Toddler Hero on Right) -->
        <div class="relative w-full h-56 sm:h-72 mx-auto bg-surface-container-lowest rounded-3xl border-4 border-primary shadow-2xl overflow-hidden flex items-center justify-center ring-4 ring-primary/20 transition-all ${workoutPhase === 'active' && !isPaused ? 'ring-8 ring-primary/40' : ''}" id="workout-stage-mount">
          
          <!-- Canvas Viewport Mount (High-performance 60FPS WebGL/2D Duo Engine) -->
          <div id="workout-canvas-container" class="w-full h-full absolute inset-0 flex items-center justify-center">
            <!-- WorkoutHeroDuoCanvas mounts here -->
          </div>

          <!-- Synchronized Metronome Pulse Ring Overlay -->
          <div id="metronome-pulse-ring" class="absolute inset-0 rounded-3xl pointer-events-none border-4 border-primary/0 transition-all duration-100"></div>

          <!-- Ready Countdown 3... 2... 1... GO! Overlay -->
          <div id="workout-ready-display" class="absolute inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center text-7xl sm:text-8xl font-headline font-black text-amber-400 font-mono tracking-wider animate-pulse ${workoutPhase === 'ready' ? '' : 'hidden'} z-20">
            ${readyCountdownValue}
          </div>

          <!-- 10-Second Water Break & Rest Screen (Circuit Intermission) -->
          <div id="workout-rest-display" class="absolute inset-0 bg-slate-950/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center ${workoutPhase === 'rest_break' ? '' : 'hidden'} z-30">
            <div class="w-16 h-16 rounded-3xl bg-cyan-500/20 border-2 border-cyan-400 flex items-center justify-center text-cyan-300 mb-3 shadow-lg animate-bounce">
              ${renderIcon('local_drink', { className: 'text-4xl' })}
            </div>
            <h4 class="font-headline font-black text-2xl text-on-surface mb-1">Water Break & Deep Breaths!</h4>
            <p class="text-xs text-on-surface-variant max-w-sm mb-4">
              Phenomenal effort! Take a refreshing sip of water. Next up: Move ${currentCircuitIndex + 2} of 8!
            </p>
            <div class="text-5xl font-headline font-black text-cyan-400 font-mono mb-4" id="rest-timer-display">
              ${restRemainingTime}
            </div>
            <button 
              id="btn-skip-break" 
              class="px-5 py-2.5 rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline font-black text-xs uppercase tracking-wider border border-surface-container-highest shadow-sm active:scale-95"
            >
              Skip Break & Continue ⏭️
            </button>
          </div>
        </div>

        <!-- Active Timer Display & Dynamic Rhythm Indicator -->
        <div id="workout-active-controls" class="w-full flex flex-col items-center my-3 ${workoutPhase === 'active' ? '' : 'hidden'}">
          
          <div class="flex items-center justify-center gap-4">
            <!-- 1-Minute Clock Countdown -->
            <div class="flex flex-col items-center">
              <div id="workout-timer-display" class="text-6xl font-headline font-black text-primary font-mono tracking-wider drop-shadow-[0_0_15px_rgba(46,204,113,0.6)]">
                ${remainingTime}s
              </div>
              <span id="workout-phase-label" class="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                ${remainingTime > halfwaySec ? 'High Energy Interval' : (workout.hasHalfwaySideSwitch ? 'Switched Sides • Push to Finish!' : 'Home Stretch • Keep Moving!')}
              </span>
            </div>
          </div>
          
          <!-- Animated Progress Bar -->
          <div class="w-full max-w-md h-3.5 bg-surface-container-lowest rounded-full overflow-hidden border border-surface-container-highest mt-3 shadow-inner">
            <div 
              id="workout-progress-bar"
              class="h-full bg-linear-to-r from-secondary via-amber-400 to-primary rounded-full transition-all duration-300"
              style="width: ${Math.round((remainingTime / totalDuration) * 100)}%"
            ></div>
          </div>

          <!-- Dynamic Rhythm Metronome Pill -->
          <div class="mt-2.5 px-4 py-1.5 rounded-2xl bg-surface-container-lowest border border-surface-container-highest text-xs font-mono font-black text-amber-300 flex items-center gap-2 shadow-xs">
            ${renderIcon('music_note', { className: `text-sm ${!isPaused ? 'animate-spin' : ''}` })}
            <span id="tempo-indicator">${workout.tempoBpm || 120} BPM • ${workout.signatureMove} Rhythm</span>
          </div>

          <!-- Toddler-Safe Controls (Pause / Resume / Restart / Next or Finish) -->
          <div class="flex flex-wrap items-center justify-center gap-3 mt-4">
            ${renderToggleButton({
              id: 'btn-pause-resume',
              pressed: isPaused,
              className: 'px-5 py-2.5 min-h-[44px] rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline font-black text-xs uppercase tracking-wider border border-surface-container-highest flex items-center gap-1.5 shadow-sm active:scale-95',
              content: `${renderIcon(isPaused ? 'play_arrow' : 'pause', { id: 'pause-resume-icon', className: 'text-lg' })}<span id="pause-resume-text">${isPaused ? 'Resume' : 'Pause'}</span>`
            })}
            <button 
              id="btn-repeat-move"
              class="px-5 py-2.5 min-h-[44px] rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline font-black text-xs uppercase tracking-wider border border-surface-container-highest flex items-center gap-1.5 shadow-sm active:scale-95"
            >
              ${renderIcon('replay', { className: 'text-lg' })}
              <span>Restart Move</span>
            </button>
            ${sessionMode === 'circuit' ? `
              <button 
                id="btn-skip-next"
                class="px-5 py-2.5 min-h-[44px] rounded-2xl ${
                  isFinalCircuitMove
                    ? 'bg-linear-to-r from-emerald-400 to-amber-400 hover:opacity-95 text-slate-950 border border-emerald-300/60 shadow-md'
                    : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest shadow-sm'
                } font-headline font-black text-xs uppercase tracking-wider flex items-center gap-1.5 active:scale-95"
              >
                ${renderIcon(isFinalCircuitMove ? 'emoji_events' : 'skip_next', { className: 'text-lg' })}
                <span>${isFinalCircuitMove ? 'Finish Workout' : 'Next Move'}</span>
              </button>
            ` : ''}
          </div>
        </div>

        <!-- Guaranteed Rewards Banner -->
        <div class="flex flex-wrap items-center justify-center gap-2 sm:gap-4 bg-surface-container-lowest px-5 py-2.5 rounded-2xl border border-surface-container-highest my-2 shadow-xs w-full max-w-md">
          <span class="text-xs font-bold text-on-surface-variant">${sessionMode === 'circuit' ? 'Circuit Rewards:' : 'Rewards:'}</span>
          ${rewards.paidToday ? `
          <span class="text-xs font-black text-amber-300">Earned today. More coins tomorrow!</span>
          ` : `
          <span class="text-xs font-black text-emerald-400">+${rewards.sparks} Sparks ✨</span>
          <span class="text-xs font-black text-cyan-300">+${rewards.xp} XP ⚡</span>
          <span class="text-xs font-black text-amber-300">+${rewards.coins} Coins 🪙</span>
          `}
          <span class="text-xs font-black text-amber-400">Joy 100% 💖</span>
        </div>

        <!-- Primary Start / Finish Action Buttons -->
        <div class="w-full flex justify-center mt-2">
          
          <!-- START WORKOUT BUTTON -->
          <button 
            id="btn-start-workout" 
            class="w-full sm:w-80 py-4 px-8 rounded-2xl bg-linear-to-r from-primary to-emerald-400 hover:opacity-95 text-slate-950 font-headline font-black text-lg tracking-wider uppercase border-b-4 border-[#1b7a43] active:translate-y-1 active:border-b-0 transition-all shadow-xl flex items-center justify-center gap-2 ${workoutPhase !== 'idle' ? 'hidden' : ''}"
          >
            ${renderIcon('play_arrow', { className: 'text-2xl' })}
            <span>${sessionMode === 'circuit' ? `START ${circuitMinutes}-MIN CIRCUIT (MOVE ${currentCircuitIndex + 1}/${DINO_WORKOUTS.length})` : `START ${currentTier.duration === 60 ? '1-MIN' : `${currentTier.duration}S`} MOVE`}</span>
          </button>

          <!-- CLAIM MOVE REWARDS (Single Move Finish) -->
          <button 
            id="btn-finish-workout" 
            class="w-full sm:w-80 py-4 px-8 rounded-2xl bg-linear-to-r from-amber-400 to-yellow-300 hover:opacity-95 text-slate-950 font-headline font-black text-lg tracking-wider uppercase border-b-4 border-amber-600 active:translate-y-1 active:border-b-0 transition-all shadow-xl flex items-center justify-center gap-2 ${workoutPhase === 'finished' ? '' : 'hidden'}"
          >
            ${renderIcon('military_tech', { className: 'text-2xl' })}
            <span>CLAIM REWARDS</span>
          </button>

          <!-- CIRCUIT COMPLETE CELEBRATION -->
          <button 
            id="btn-finish-circuit" 
            class="w-full sm:w-96 py-4 px-8 rounded-2xl bg-linear-to-r from-emerald-400 via-cyan-300 to-amber-300 hover:opacity-95 text-slate-950 font-headline font-black text-lg tracking-wider uppercase border-b-4 border-emerald-700 active:translate-y-1 active:border-b-0 transition-all shadow-2xl flex items-center justify-center gap-2 ${workoutPhase === 'circuit_complete' ? '' : 'hidden'}"
          >
            ${renderIcon('trophy', { className: 'text-2xl' })}
            <span>CLAIM GRAND CIRCUIT TROPHY 🏆</span>
          </button>
        </div>

      </div>
    </div>
  `;
}

export function attachDinoWorkoutListeners() {
  const state = store.getState();
  let activeWorkoutId = state.activeWorkoutId;
  if (sessionMode === 'circuit') {
    activeWorkoutId = DINO_WORKOUTS[currentCircuitIndex]?.id || 'velociraptor_run';
  } else if (!activeWorkoutId) {
    activeWorkoutId = 'velociraptor_run';
  }

  const workout = getWorkoutById(activeWorkoutId);
  const coachPet = getPetById(workout.coachId) || store.getActivePet();

  // 1. MOUNT SIDE-BY-SIDE 3D DUO STAGE (With automatic 2D Canvas Fallback)
  const stageContainer = document.getElementById('workout-canvas-container');
  const currentTier = DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior;
  const stageDuration = workoutPhase === 'active' ? totalDuration : currentTier.duration;
  if (stageContainer) {
    if (activeDuoCanvas) {
      activeDuoCanvas.destroy();
      activeDuoCanvas = null;
    }
    activeDuoCanvas = new WorkoutHero3DStage(stageContainer, {
      workoutId: workout.id,
      coachId: workout.coachId || coachPet.id,
      tempoBpm: workout.tempoBpm || 120,
      totalDuration: stageDuration,
      initialPaused: isPaused || workoutPhase !== 'active'
    });
    activeDuoCanvas.setTotalDuration?.(stageDuration);
    activeDuoCanvas.setTimeRemaining(remainingTime);
    if (workoutPhase === 'active' && workout.hasHalfwaySideSwitch && remainingTime <= Math.ceil(stageDuration / 2)) {
      activeDuoCanvas.isHalfwayFlipped = true;
      if (activeDuoCanvas.fallbackCanvas) activeDuoCanvas.fallbackCanvas.isHalfwayFlipped = true;
    }
    registerActiveCanvas(activeDuoCanvas);
  }

  // Prewarm cadence audio cues for instant zero-latency playback
  try {
    prewarmWorkoutAudio(activeWorkoutId, coachPet.id);
  } catch (err) {
    console.warn('Audio prewarm warning:', err);
  }

  // 2. MODE SELECTORS (Circuit vs Practice)
  const btnCircuit = document.getElementById('btn-mode-circuit');
  const btnPractice = document.getElementById('btn-mode-practice');

  if (btnCircuit) {
    btnCircuit.addEventListener('click', () => {
      if (isWorkoutSessionLocked()) return;
      Sound.bloop();
      sessionMode = 'circuit';
      currentCircuitIndex = 0;
      store.setActiveWorkoutId(DINO_WORKOUTS[0].id);
      resetWorkoutState();
      try {
        prewarmWorkoutAudio(DINO_WORKOUTS[0].id, DINO_WORKOUTS[0].coachId);
      } catch (e) {
        reportError(e, { service: 'DinoWorkoutView', op: 'prewarmWorkoutAudio' });
      }
      store.notify();
    });
  }

  if (btnPractice) {
    btnPractice.addEventListener('click', () => {
      if (isWorkoutSessionLocked()) return;
      Sound.bloop();
      sessionMode = 'practice';
      resetWorkoutState();
      store.notify();
    });
  }

  // Circuit Step Dots
  document.querySelectorAll('.circuit-step-dot').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isWorkoutSessionLocked()) return;
      Sound.bloop();
      const idx = parseInt(btn.getAttribute('data-index'), 10);
      if (!isNaN(idx) && idx >= 0 && idx < DINO_WORKOUTS.length) {
        currentCircuitIndex = idx;
        const w = DINO_WORKOUTS[idx];
        store.setActiveWorkoutId(w.id);
        resetWorkoutState();
        try {
          prewarmWorkoutAudio(w.id, w.coachId);
        } catch (e) {
          reportError(e, { service: 'DinoWorkoutView', op: 'prewarmWorkoutAudio' });
        }
        store.notify();
      }
    });
  });

  // Practice Move Chips
  document.querySelectorAll('.practice-select-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isWorkoutSessionLocked()) return;
      Sound.bloop();
      const wId = btn.getAttribute('data-workout-id');
      if (wId) {
        const nextW = getWorkoutById(wId);
        store.setActiveWorkoutId(wId);
        resetWorkoutState();
        try {
          prewarmWorkoutAudio(wId, nextW?.coachId);
        } catch (e) {
          reportError(e, { service: 'DinoWorkoutView', op: 'prewarmWorkoutAudio' });
        }
        store.notify();
      }
    });
  });

  // Duration tier selector
  document.querySelectorAll('.duration-tier-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isWorkoutSessionLocked()) return;
      Sound.bloop();
      const tierKey = btn.getAttribute('data-tier');
      if (DURATION_TIERS[tierKey]) {
        selectedDurationTier = tierKey;
        totalDuration = DURATION_TIERS[tierKey].duration;
        remainingTime = totalDuration;
        store.notify();
      }
    });
  });

  // Audio & Voice Toggles (in-place DOM updates — no store.notify() to avoid detaching live timers)
  const btnToggleMusic = document.getElementById('btn-toggle-music');
  const btnToggleVoice = document.getElementById('btn-toggle-voice');

  if (btnToggleMusic) {
    btnToggleMusic.addEventListener('click', () => {
      Sound.bloop();
      isMusicEnabled = !isMusicEnabled;
      updateAudioToggleButtonInPlace(
        document.getElementById('btn-toggle-music'),
        'music-toggle-icon',
        isMusicEnabled,
        'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
        'bg-surface-container text-on-surface-variant border-surface-container-highest',
        'Workout Music On',
        'Workout Music Muted',
        'music_note',
        'music_off'
      );
      if (!isMusicEnabled) {
        Sound.stopWorkoutBeat();
      } else if (workoutPhase === 'active' && !isPaused) {
        const { workout: currentWorkout } = getCurrentWorkoutContext();
        startWorkoutBeatLoop(currentWorkout);
      }
    });
  }

  if (btnToggleVoice) {
    btnToggleVoice.addEventListener('click', () => {
      Sound.bloop();
      isVoiceEnabled = !isVoiceEnabled;
      updateAudioToggleButtonInPlace(
        document.getElementById('btn-toggle-voice'),
        'voice-toggle-icon',
        isVoiceEnabled,
        'bg-cyan-500/20 text-cyan-300 border-cyan-500/50',
        'bg-surface-container text-on-surface-variant border-surface-container-highest',
        'Voice Guidance On',
        'Voice Guidance Muted',
        'record_voice_over',
        'voice_over_off'
      );
      if (!isVoiceEnabled) {
        stopRex();
      }
    });
  }

  // Exit Workout Studio
  const btnClose = document.getElementById('btn-close-workout');
  if (btnClose) {
    btnClose.addEventListener('click', () => {
      Sound.bloop();
      teardownAndExit();
    });
  }

  // START: Initiates 3-2-1 "Ready, Set, Go!" countdown
  const btnStart = document.getElementById('btn-start-workout');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      Sound.fanfare();
      startReadyCountdown();
    });
  }
  const btnSkipBreak = document.getElementById('btn-skip-break');
  if (btnSkipBreak) {
    btnSkipBreak.addEventListener('click', () => {
      Sound.bloop();
      stopRestBreak();
      advanceToNextCircuitMove();
    });
  }

  // PAUSE / RESUME Control
  const btnPauseResume = document.getElementById('btn-pause-resume');
  if (btnPauseResume) {
    btnPauseResume.addEventListener('click', () => {
      Sound.bloop();
      isPaused = !isPaused;
      const livePauseBtn = document.getElementById('btn-pause-resume') || btnPauseResume;
      livePauseBtn.setAttribute('aria-pressed', String(isPaused));
      const pauseResumeIcon = document.getElementById('pause-resume-icon');
      const pauseResumeText = document.getElementById('pause-resume-text');
      if (isPaused) {
        if (pauseResumeIcon) pauseResumeIcon.textContent = 'play_arrow';
        if (pauseResumeText) pauseResumeText.textContent = 'Resume';
        Sound.stopWorkoutBeat();
        if (activeDuoCanvas) activeDuoCanvas.pauseAnimation();
        announceStatus('Workout paused.', { politeness: 'polite' });
      } else {
        if (pauseResumeIcon) pauseResumeIcon.textContent = 'pause';
        if (pauseResumeText) pauseResumeText.textContent = 'Pause';
        if (isMusicEnabled) {
          const { workout: currentWorkout } = getCurrentWorkoutContext();
          startWorkoutBeatLoop(currentWorkout);
        }
        if (activeDuoCanvas) activeDuoCanvas.resumeAnimation();
        announceStatus('Workout resumed.', { politeness: 'polite' });
      }
    });
  }

  // REPEAT / RESTART MOVE
  const btnRepeat = document.getElementById('btn-repeat-move');
  if (btnRepeat) {
    btnRepeat.addEventListener('click', () => {
      Sound.bloop();
      stopTimer();
      spokenTimelineSet.clear();
      isPaused = false;
      const livePauseBtn = document.getElementById('btn-pause-resume');
      if (livePauseBtn) livePauseBtn.setAttribute('aria-pressed', 'false');
      const pauseResumeIcon = document.getElementById('pause-resume-icon');
      const pauseResumeText = document.getElementById('pause-resume-text');
      if (pauseResumeIcon) pauseResumeIcon.textContent = 'pause';
      if (pauseResumeText) pauseResumeText.textContent = 'Pause';
      const { workout: currentWorkout } = getCurrentWorkoutContext();
      announceStatus(`Restarted ${currentWorkout.name}.`, { politeness: 'polite' });
      startActiveWorkoutTimer();
    });
  }

  // SKIP TO NEXT CIRCUIT MOVE
  const btnSkipNext = document.getElementById('btn-skip-next');
  if (btnSkipNext) {
    btnSkipNext.addEventListener('click', () => {
      Sound.bloop();
      stopTimer();
      stopRestBreak();
      advanceToNextCircuitMove();
    });
  }

  // FINISH SINGLE MOVE: Claim Move Rewards
  const btnFinish = document.getElementById('btn-finish-workout');
  if (btnFinish) {
    btnFinish.addEventListener('click', () => {
      Sound.fanfare();
      const { workout: currentWorkout, isDailyFeatured: dailyFeatured } = getCurrentWorkoutContext();
      const rewards = getWorkoutRewards('practice', selectedDurationTier, dailyFeatured);
      const paid = getRewardsLeftToday(currentWorkout.id, 'practice', selectedDurationTier, dailyFeatured);

      const streak = store.recordWorkoutCompletion(currentWorkout.id, rewards.xp, rewards.coins, rewards.sparks, {
        durationSeconds: rewards.durationSeconds,
        durationMinutes: Math.max(1, Math.round(rewards.durationSeconds / 60)),
        title: currentWorkout.name,
        tier: selectedDurationTier,
        movesCompleted: 1
      });
      confetti({ particleCount: 120, spread: 100 });

      store.showReward(
        'Coach Workout Complete! 🏅',
        `Tremendous workout with Coach ${currentWorkout.coachName}! ${describeEarned(paid)} Streak: ${streak.currentStreak || 1} Days!`,
        paid.coins,
        0,
        null,
        'fitness_center'
      );

      teardownAndExit();
    });
  }

  // FINISH DINO CIRCUIT: Grand Trophy Celebration
  const btnFinishCircuit = document.getElementById('btn-finish-circuit');
  if (btnFinishCircuit) {
    btnFinishCircuit.addEventListener('click', () => {
      Sound.fanfare();
      const rewards = getWorkoutRewards('circuit', selectedDurationTier, false);
      const paid = getRewardsLeftToday('circuit_full', 'circuit', selectedDurationTier, false);
      const circuitMinutes = Math.round(rewards.durationSeconds / 60);

      const streak = store.recordWorkoutCompletion('circuit_full', rewards.xp, rewards.coins, rewards.sparks, {
        durationSeconds: rewards.durationSeconds,
        durationMinutes: circuitMinutes,
        title: `${circuitMinutes}-Min Dino Circuit`,
        tier: selectedDurationTier,
        movesCompleted: DINO_WORKOUTS.length
      });
      confetti({ particleCount: 200, spread: 140 });

      store.showReward(
        `Grand ${circuitMinutes}-Minute Dino Circuit Master! 🏆`,
        `Unbelievable dedication! You powered through all 8 Dinosaur Workouts! ${describeEarned(paid)} Streak: ${streak.currentStreak || 1} Days!`,
        paid.coins,
        0,
        null,
        'trophy'
      );

      teardownAndExit();
    });
  }
}

function startReadyCountdown() {
  stopTimer();
  stopCountdownPhase();
  stopRestBreak();

  const { workout, coachPet } = getCurrentWorkoutContext();
  workoutPhase = 'ready';
  isPaused = false;
  readyCountdownValue = '3';
  spokenTimelineSet.clear();

  syncLockedControlsState();
  const btnStart = document.getElementById('btn-start-workout');
  if (btnStart) btnStart.classList.add('hidden');
  const activeControls = document.getElementById('workout-active-controls');
  if (activeControls) activeControls.classList.add('hidden');
  const readyDisplay = document.getElementById('workout-ready-display');
  if (readyDisplay) {
    readyDisplay.classList.remove('hidden');
    readyDisplay.textContent = readyCountdownValue;
  }
  announceStatus(`Get ready for ${workout.name}! Starting in 3 seconds.`, { politeness: 'polite' });

  // Voice Intro: Announce move and form
  if (isVoiceEnabled) {
    const introText = workout.audioCues?.intro || `Coach ${workout.coachName} ready! Let's do ${workout.name}! ${workout.signatureMove}!`;
    try {
      speakCompanion(introText, coachPet.id);
    } catch (e) {
      reportError(e, { service: 'DinoWorkoutView', op: 'speakWorkoutIntro' });
    }
  }

  let count = 3;
  countdownInterval = setInterval(() => {
    count--;
    const liveReadyDisplay = document.getElementById('workout-ready-display');
    if (count > 0) {
      readyCountdownValue = String(count);
      Sound.click();
      if (liveReadyDisplay) liveReadyDisplay.textContent = readyCountdownValue;
    } else if (count === 0) {
      readyCountdownValue = 'GO!';
      Sound.whistle ? Sound.whistle() : Sound.fanfare();
      if (liveReadyDisplay) liveReadyDisplay.textContent = readyCountdownValue;
      announceStatus(`Go! ${workout.name} started.`, { politeness: 'polite' });
    } else {
      stopCountdownPhase();
      startActiveWorkoutTimer();
    }
  }, 1000);
}

function stopCountdownPhase() {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }
  const readyDisplay = document.getElementById('workout-ready-display');
  if (readyDisplay) readyDisplay.classList.add('hidden');
}

function checkCadenceCues(timeRemainingSec) {
  const { workout, coachPet } = getCurrentWorkoutContext();
  if (!isVoiceEnabled || !workout.cadenceTimeline) return;

  for (const cueItem of workout.cadenceTimeline) {
    const scaledAt = scaleCadenceTimestamp(cueItem.at, totalDuration);
    const isMatch = (timeRemainingSec === scaledAt) ||
                    (cueItem.at <= 3 && timeRemainingSec === 2);

    if (isMatch && !spokenTimelineSet.has(cueItem.at)) {
      spokenTimelineSet.add(cueItem.at);

      // For Diplodocus at halfway remaining, announce side switch synchronously with pose mirror
      let cueText = cueItem.cue;
      if (cueItem.at === 30 && workout.hasHalfwaySideSwitch) {
        cueText = workout.audioCues?.halfway || cueItem.cue;
      }

      try {
        speakCompanion(cueText, coachPet.id);
      } catch (e) {
        console.warn('speakCompanion error:', e);
      }
      break;
    }
  }
}

function startActiveWorkoutTimer() {
  const { workout } = getCurrentWorkoutContext();
  workoutPhase = 'active';
  isPaused = false;

  const tier = DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior;
  totalDuration = tier.duration;
  remainingTime = tier.duration;
  const halfwaySec = Math.ceil(totalDuration / 2);

  syncLockedControlsState();
  const activeControls = document.getElementById('workout-active-controls');
  if (activeControls) activeControls.classList.remove('hidden');
  const timerDisplay = document.getElementById('workout-timer-display');
  if (timerDisplay) timerDisplay.textContent = `${remainingTime}s`;
  const progressBar = document.getElementById('workout-progress-bar');
  if (progressBar) progressBar.style.width = '100%';
  const phaseLabel = document.getElementById('workout-phase-label');
  lastAnnouncedPhase = 'High Energy Interval';
  if (phaseLabel) phaseLabel.textContent = lastAnnouncedPhase;
  const pauseResumeBtn = document.getElementById('btn-pause-resume');
  if (pauseResumeBtn) pauseResumeBtn.setAttribute('aria-pressed', 'false');
  const pauseResumeIcon = document.getElementById('pause-resume-icon');
  if (pauseResumeIcon) pauseResumeIcon.textContent = 'pause';
  const pauseResumeText = document.getElementById('pause-resume-text');
  if (pauseResumeText) pauseResumeText.textContent = 'Pause';

  // Start 3D canvas animation & beat
  if (activeDuoCanvas) {
    activeDuoCanvas.setWorkout(workout.id, workout.coachId, workout.tempoBpm || 120);
    activeDuoCanvas.setTotalDuration?.(totalDuration);
    activeDuoCanvas.isHalfwayFlipped = false;
    if (activeDuoCanvas.fallbackCanvas) activeDuoCanvas.fallbackCanvas.isHalfwayFlipped = false;
    activeDuoCanvas.setTimeRemaining(remainingTime);
    activeDuoCanvas.startAnimation();
  }

  // Trigger initial cadence cue at start so it is not skipped
  checkCadenceCues(remainingTime);

  // Start High-Energy Upbeat Music Beat
  if (isMusicEnabled) {
    startWorkoutBeatLoop(workout);
  }

  // Timer Loop (queries live DOM nodes on every tick)
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    if (isPaused) return;

    const { workout: currentWorkout } = getCurrentWorkoutContext();
    remainingTime--;
    const liveTimerDisplay = document.getElementById('workout-timer-display');
    if (liveTimerDisplay) liveTimerDisplay.textContent = `${remainingTime}s`;
    const nextPhaseText = remainingTime > halfwaySec
      ? 'High Energy Interval'
      : (currentWorkout.hasHalfwaySideSwitch ? 'Switched Sides • Push to Finish!' : 'Home Stretch • Keep Moving!');
    const livePhaseLabel = document.getElementById('workout-phase-label');
    if (livePhaseLabel) {
      livePhaseLabel.textContent = nextPhaseText;
    }
    if (nextPhaseText !== lastAnnouncedPhase) {
      lastAnnouncedPhase = nextPhaseText;
      announceStatus(
        currentWorkout.hasHalfwaySideSwitch
          ? 'Halfway! Switch sides and push to finish!'
          : 'Halfway! Home stretch, keep moving!',
        { politeness: 'polite' }
      );
    }
    if (activeDuoCanvas) {
      activeDuoCanvas.setTimeRemaining(remainingTime);
      if (currentWorkout.hasHalfwaySideSwitch && remainingTime <= halfwaySec) {
        activeDuoCanvas.isHalfwayFlipped = true;
        if (activeDuoCanvas.fallbackCanvas) activeDuoCanvas.fallbackCanvas.isHalfwayFlipped = true;
      }
    }

    const liveProgressBar = document.getElementById('workout-progress-bar');
    if (liveProgressBar) {
      const pct = Math.max(0, Math.round((remainingTime / totalDuration) * 100));
      liveProgressBar.style.width = `${pct}%`;
    }

    // Check Cadence Voice Prompts
    checkCadenceCues(remainingTime);

    // Final 5s countdown audio clicks
    if (remainingTime > 0 && remainingTime <= 5) {
      Sound.click();
    }

    // Move Complete!
    if (remainingTime <= 0) {
      handleMoveCompletion();
    }
  }, 1000);
}

function handleMoveCompletion() {
  const { workout, coachPet } = getCurrentWorkoutContext();
  stopTimer();
  Sound.fanfare();
  confetti({ particleCount: 80, spread: 80 });

  if (isVoiceEnabled) {
    const finishCue = workout.audioCues?.finalCheer || `Spectacular move with Coach ${workout.coachName}! You crushed it!`;
    try {
      speakCompanion(finishCue, coachPet.id);
    } catch (e) {
      reportError(e, { service: 'DinoWorkoutView', op: 'speakWorkoutFinish' });
    }
  }

  if (sessionMode === 'circuit') {
    if (currentCircuitIndex < DINO_WORKOUTS.length - 1) {
      // Start 10s Water Break before next circuit move!
      startRestBreak(workout.name);
    } else {
      // Grand Circuit Completed!
      workoutPhase = 'circuit_complete';
      syncLockedControlsState();
      const activeControls = document.getElementById('workout-active-controls');
      if (activeControls) activeControls.classList.add('hidden');
      const btnFinishCircuit = document.getElementById('btn-finish-circuit');
      if (btnFinishCircuit) btnFinishCircuit.classList.remove('hidden');
      announceStatus(`Grand Dino Circuit complete! All ${DINO_WORKOUTS.length} moves finished. Claim your trophy!`, { politeness: 'polite' });
      store.notify();
    }
  } else {
    // Single Move Practice Finished
    workoutPhase = 'finished';
    syncLockedControlsState();
    const activeControls = document.getElementById('workout-active-controls');
    if (activeControls) activeControls.classList.add('hidden');
    const btnFinish = document.getElementById('btn-finish-workout');
    if (btnFinish) btnFinish.classList.remove('hidden');
    announceStatus(`${workout.name} complete! Claim your rewards!`, { politeness: 'polite' });
    store.notify();
  }
}

// 10-Second Water Break Rest Intermission
function startRestBreak(completedMoveName = '') {
  const { coachPet } = getCurrentWorkoutContext();
  workoutPhase = 'rest_break';
  isPaused = false;
  restRemainingTime = 10;
  const activeControls = document.getElementById('workout-active-controls');
  if (activeControls) activeControls.classList.add('hidden');
  Sound.stopWorkoutBeat();

  const restDisplay = document.getElementById('workout-rest-display');
  const restTimer = document.getElementById('rest-timer-display');
  if (restDisplay) restDisplay.classList.remove('hidden');
  if (restTimer) restTimer.textContent = restRemainingTime;
  syncLockedControlsState();

  const nextMove = DINO_WORKOUTS[currentCircuitIndex + 1];
  const prefix = completedMoveName ? `${completedMoveName} complete! ` : '';
  const nextMoveSuffix = nextMove
    ? ` Next up: Move ${currentCircuitIndex + 2} of ${DINO_WORKOUTS.length}, ${nextMove.name}.`
    : '';
  announceStatus(`${prefix}10-second water break! Take a sip of water and catch your breath.${nextMoveSuffix}`, { politeness: 'polite' });

  if (isVoiceEnabled) {
    try {
      speakCompanion("Great job! Grab a sip of water, shake out your arms and legs, and get ready for the next move!", coachPet.id);
    } catch (e) {
      reportError(e, { service: 'DinoWorkoutView', op: 'speakWorkoutBreak' });
    }
  }

  if (restBreakInterval) clearInterval(restBreakInterval);
  restBreakInterval = setInterval(() => {
    restRemainingTime--;
    const liveRestTimer = document.getElementById('rest-timer-display');
    if (liveRestTimer) liveRestTimer.textContent = restRemainingTime;

    if (restRemainingTime <= 0) {
      stopRestBreak();
      advanceToNextCircuitMove();
    }
  }, 1000);

  store.notify();
}

function stopRestBreak() {
  if (restBreakInterval) {
    clearInterval(restBreakInterval);
    restBreakInterval = null;
  }
  const restDisplay = document.getElementById('workout-rest-display');
  if (restDisplay) restDisplay.classList.add('hidden');
}

function advanceToNextCircuitMove() {
  stopTimer();
  stopCountdownPhase();
  stopRestBreak();

  if (currentCircuitIndex >= DINO_WORKOUTS.length - 1) {
    handleMoveCompletion();
    return;
  }

  currentCircuitIndex++;
  const nextWorkout = DINO_WORKOUTS[currentCircuitIndex];
  store.setActiveWorkoutId(nextWorkout.id);

  const tierDuration = (DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior).duration;
  totalDuration = tierDuration;
  remainingTime = tierDuration;
  isPaused = false;
  spokenTimelineSet.clear();

  try {
    prewarmWorkoutAudio(nextWorkout.id, nextWorkout.coachId);
  } catch (e) {
    reportError(e, { service: 'DinoWorkoutView', op: 'prewarmWorkoutAudio' });
  }

  startReadyCountdown();
  store.notify();
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  Sound.stopWorkoutBeat();
  if (activeDuoCanvas) {
    activeDuoCanvas.stopAnimation();
  }
}

function resetWorkoutState() {
  stopTimer();
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }
  if (restBreakInterval) {
    clearInterval(restBreakInterval);
    restBreakInterval = null;
  }
  workoutPhase = 'idle';
  isPaused = false;
  readyCountdownValue = '3';
  restRemainingTime = 10;
  const tierDuration = (DURATION_TIERS[selectedDurationTier] || DURATION_TIERS.junior).duration;
  remainingTime = tierDuration;
  totalDuration = tierDuration;
  spokenTimelineSet.clear();
  lastAnnouncedPhase = '';
}

function resolveWorkoutExitTarget() {
  const returnView = typeof store.getDinoWorkoutReturnView === 'function'
    ? store.getDinoWorkoutReturnView()
    : 'pet_sanctuary';
  if (typeof store.clearDinoWorkoutReturnView === 'function') {
    store.clearDinoWorkoutReturnView();
  }
  if (returnView === 'dance_party') {
    return { view: 'dance_party', params: { arcadeSegment: 'move' } };
  }
  if (returnView === 'dashboard' || returnView === 'world_map' || returnView === 'quest_map') {
    return { view: returnView, params: {} };
  }
  return { view: 'pet_sanctuary', params: {} };
}

function teardownAndExit() {
  resetWorkoutState();
  sessionMode = 'circuit';
  currentCircuitIndex = 0;
  initializedForHeroKey = null;
  initializedForHeroId = null;
  stopRex();
  Sound.stopWorkoutBeat();
  if (activeDuoCanvas) {
    activeDuoCanvas.destroy();
    activeDuoCanvas = null;
  }
  const { view, params } = resolveWorkoutExitTarget();
  store.navigate(view, params);
}

export function abandonDinoWorkoutIfRunning() {
  resetWorkoutState();
  sessionMode = 'circuit';
  currentCircuitIndex = 0;
  initializedForHeroKey = null;
  initializedForHeroId = null;
  stopRex();
  Sound.stopWorkoutBeat();
  if (activeDuoCanvas) {
    activeDuoCanvas.destroy();
    activeDuoCanvas = null;
  }
}

const NON_HERO_SUBSCRIBED_SLICES = Object.freeze([
  'dino_workout',
  'workouts',
  'pets',
  'parentSettings'
]);

export const subscribedSlices = Object.freeze([
  ...NON_HERO_SUBSCRIBED_SLICES,
  'heroes'
]);

export function mount(root, { setMainContent } = {}) {
  if (typeof setMainContent === 'function') {
    setMainContent(renderDinoWorkoutView());
  } else if (root) {
    root.innerHTML = renderDinoWorkoutView();
  }
  attachDinoWorkoutListeners();
}

export function update(state, changedSlices, root, ctx) {
  if (changedSlices && !subscribedSlices.some((s) => changedSlices.has(s))) {
    return;
  }
  if (changedSlices && !NON_HERO_SUBSCRIBED_SLICES.some((s) => changedSlices.has(s))) {
    const liveState = state || store.getState();
    const hero = liveState?.selectedHero || {};
    const activeHeroId = hero.id || 'default';
    const resolvedDifficulty = resolveHeroPersonalization(hero, liveState?.parentSettings).gameDifficulty;
    const heroTierKey = `${activeHeroId}:${resolvedDifficulty}`;
    const heroChanged = initializedForHeroId !== null && initializedForHeroId !== activeHeroId;
    const tierChanged = initializedForHeroKey !== null && initializedForHeroKey !== heroTierKey;
    if (!heroChanged && !tierChanged) {
      return;
    }
  }
  mount(root, ctx);
}

export function unmount() {
  abandonDinoWorkoutIfRunning();
}
