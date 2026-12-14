/**
 * WorldAdventureMapView.js
 * Consolidated 3D World Adventure Map & Waypoint Quests View
 * Dual-Tab Switcher:
 *   - Tab 1: "Today's Path" (Sequential morning-to-night routine & chore waypoints)
 *   - Tab 2: "3D Adventure Island" (Full 360° touch turntable procedural archipelago)
 *
 * Fully integrated with:
 *   - 3D Boss Colosseum direct links for toothbrushing
 *   - Secret Discovery Shrines & Parent Streak Stashes
 *   - Rex AI Voice / Gemini Live Co-Pilot & Learning Mini-Games
 *   - Strict Explorer Palette: Emerald green, solar orange, amber, starlight cyan, dark slate (No pink/purple)
 */

import { store } from '../state/store.js';
import { registerCatalog } from '../state/storeCatalogs.js';
import { renderTabList, attachTabListKeyboard, announceStatus } from '../utils/ariaControls.js';
import { mathVisualSvg } from '../../shared/mathVisuals.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderAccessibleImage } from '../utils/formFieldHelpers.js';
import {
  WORLD_BIOMES,
  PATH_OF_VALOR_WAYPOINTS,
  SECRET_SHRINES,
  TOY_BOX_ENTITIES,
  LANDMARK_ARCHETYPES,
  SEASONS_DATA
} from '../data/worldMapData.js';
import * as dynamicWaypointsMod from '../utils/dynamicWaypoints.js';

registerCatalog('worldMap', {
  WORLD_BIOMES,
  PATH_OF_VALOR_WAYPOINTS,
  SECRET_SHRINES,
  TOY_BOX_ENTITIES,
  LANDMARK_ARCHETYPES,
  SEASONS_DATA
});
registerCatalog('dynamicWaypoints', dynamicWaypointsMod);
import { WorldAdventureMapCanvas } from '../components/WorldAdventureMapCanvas.js';
import { ADVENTURE_GAMES, getGameChallenges, shuffleChallenges, createAdaptiveGameSession } from '../data/learningGamesData.js';
import { getSkillKey } from '../services/adaptiveMasteryEngine.js';
import { STANDARD_DESCRIPTIONS } from '../data/gradeLevelSkillsData.js';
import { geminiLiveService } from '../services/geminiLiveService.js';
import { renderRexAvatarSvg } from '../components/LiveRexWidget.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import confetti from 'canvas-confetti';
import { renderReadAlongPanel, attachReadAlongPanel, stopReadAlong } from './readAlongPanel.js';

let activeCanvasInstance = null;
let activeMiniGame = null;
let currentMiniGameIdx = 0;
let activeChallengeSet = null;
let activeAdaptiveSession = null;
let selectedModalWaypoint = null;
let selectedModalLandmark = null;

export function renderWorldAdventureMapView() {
  const state = store.getState();
  const hero = state.selectedHero;
  const activePet = store.getActivePet();
  const mapState = store.getWorldAdventureMapState();
  const activeTab = mapState.activeTab || 'path';
  const timeOfDay = store.getWorldAdventureMapState().islandTimeOverride || getTimeOfDayDefault();
  const kidDifficulty = hero.gameDifficulty || 'medium';
  const dynamicWaypoints = store.getDynamicWaypoints(hero);
  if (selectedModalWaypoint) {
    const refreshedModalWp = dynamicWaypoints.find(
      (w) => w.id === selectedModalWaypoint.id || w.choreId === selectedModalWaypoint.choreId
    );
    selectedModalWaypoint = refreshedModalWp || null;
  }

  if (state.selectedAdventureGameId) {
    const requestedGame = ADVENTURE_GAMES.find((g) => g.id === state.selectedAdventureGameId);
    store.state.selectedAdventureGameId = null;
    if (requestedGame) {
      activeMiniGame = requestedGame;
      currentMiniGameIdx = 0;
      activeAdaptiveSession = createAdaptiveGameSession(
        requestedGame,
        kidDifficulty,
        store.getHeroGameProgress(hero?.id),
        { autoAdaptive: store.isHeroAutoAdaptive(hero?.id) }
      );
      activeChallengeSet = activeAdaptiveSession.queue;
    }
  }

  // 1. IF PLAYING AN ADVENTURE MINI-GAME (Phonics, Math, etc.)
  if (activeMiniGame) {
    const challenges = activeAdaptiveSession ? activeAdaptiveSession.queue : (activeChallengeSet || getGameChallenges(activeMiniGame, kidDifficulty));
    const idx = activeAdaptiveSession ? activeAdaptiveSession.index : currentMiniGameIdx;
    const challenge = activeAdaptiveSession ? activeAdaptiveSession.getCurrentChallenge() : (challenges[idx] || challenges[0]);
    const activeHint = activeAdaptiveSession?.activeHint || null;
    const tierShiftMsg = activeAdaptiveSession?.tierShiftMessage || '';
    const isStretch = Boolean(challenge?._isStretch);
    const isReview = Boolean(challenge?._isReview);
    const isSupport = Boolean(challenge?._isSupport);
    const stdCode = challenge?.standard || null;

    return `
      <div class="max-w-2xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-5 animate-fade-in select-none">
        
        <!-- Header -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <button id="world-game-exit-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-bold px-4 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
            <span class="material-symbols-outlined text-base">arrow_back</span> Return to World Map
          </button>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-black uppercase text-amber-400">${escapeHtml(activeMiniGame.subject)}</span>
            ${stdCode ? `<span class="hidden sm:inline bg-cyan-500/15 text-cyan-300 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border border-cyan-400/40" title="${escapeHtml(STANDARD_DESCRIPTIONS[stdCode] || '')}">${escapeHtml(stdCode)}</span>` : ''}
            <span class="bg-[#131d2e] px-3 py-1 rounded-full text-xs font-bold text-emerald-400 border border-emerald-500/40">
              Challenge ${idx + 1} / ${challenges.length}
            </span>
          </div>
        </div>

        <!-- Question Arena Card -->
        <div class="bg-[#0b121e] rounded-4xl p-6 sm:p-8 border-4 border-slate-800 shadow-[0_12px_0_0_#050f18] flex flex-col gap-5 text-center relative overflow-hidden">
          <div class="flex items-center justify-center gap-3">
            <div class="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl shadow-md border border-cyan-400/40" style="background-color: ${activeMiniGame.color}25; color: ${activeMiniGame.color};">
              <span class="material-symbols-outlined text-3xl">${activeMiniGame.icon}</span>
            </div>
            <div class="flex flex-col text-left">
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="font-headline text-xl font-black text-white">${activeMiniGame.title}</h2>
                ${isStretch ? `<span class="bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full">⚡ Stretch</span>` : ''}
                ${isReview ? `<span class="bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full">🔄 Review</span>` : ''}
                ${isSupport ? `<span class="bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full">🌱 Guided</span>` : ''}
              </div>
              <p class="text-xs text-slate-300 font-bold">${escapeHtml(tierShiftMsg || activeMiniGame.desc)}</p>
            </div>
          </div>

          ${activeMiniGame.mode === 'read-along'
            ? `<div class="bg-[#121c2e] rounded-3xl p-6 border-2 border-slate-800 shadow-inner">
                ${renderReadAlongPanel(challenge, activeAdaptiveSession?.currentTier || kidDifficulty)}
              </div>`
            : `
          <div class="bg-[#121c2e] rounded-3xl p-6 border-2 border-slate-800 shadow-inner">
            <p class="kid-read font-headline text-xl sm:text-2xl font-black text-emerald-300 leading-snug">
              ${escapeHtml(challenge.question)}
            </p>
            ${challenge.visual ? `<div class="mt-4 flex justify-center" data-math-picture>${mathVisualSvg(challenge.visual)}</div>` : ''}
          </div>

          ${activeHint ? `
          <div data-quiz-hint-banner class="bg-amber-500/10 border-2 border-amber-400/50 rounded-2xl p-4 text-left flex items-start gap-3 animate-fade-in">
            <div class="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-xl">lightbulb</span>
            </div>
            <div class="min-w-0">
              <span class="block text-[10px] font-extrabold uppercase tracking-wider text-amber-300">Rex's Hint — Try Again!</span>
              <p class="text-sm font-bold text-slate-100 mt-0.5">${escapeHtml(activeHint)}</p>
            </div>
          </div>` : ''}

          <div class="grid grid-cols-1 gap-3" id="world-mini-game-options">
            ${challenge.options.map((opt, optIndex) => `
              <button data-opt-idx="${optIndex}" class="world-game-opt-btn bg-[#131d2e] hover:bg-[#1a2842] text-white font-headline text-base font-black py-4 px-6 rounded-2xl border-2 border-slate-700/80 flex items-center justify-between active:scale-98 transition-all hover:border-cyan-400/60">
                <span class="kid-read text-lg">${escapeHtml(opt)}</span>
                <span class="w-7 h-7 rounded-full bg-[#0b121e] flex items-center justify-center text-xs text-slate-300">${String.fromCharCode(65 + optIndex)}</span>
              </button>
            `).join('')}
          </div>
          `}
        </div>
      </div>
    `;
  }

  // 2. MASTER DUAL-TAB VIEW: Today's Path vs 3D Adventure Island
  return `
    <div class="max-w-5xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- TOP NAVIGATION & COMPANION VITAL BAR -->
      <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <h1 class="font-headline text-2xl sm:text-3xl font-black text-white flex items-center gap-2">
              <span class="material-symbols-outlined text-primary-container text-3xl" style="font-variation-settings: 'FILL' 1;">explore</span>
              World Adventure Map
            </h1>
            <span class="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border bg-primary/20 text-primary border-primary/30">
              ${kidDifficulty === 'easy' ? 'Audio Guided (3-4)' : kidDifficulty === 'hard' ? 'Hero Master (7-9)' : 'Explorer (5-6)'}
            </span>
          </div>
          <p class="text-xs font-bold text-slate-300">Conquer your daily routine stops and explore the 3D Floating Realm with ${escapeHtml(activePet.name)}!</p>
        </div>

        <div class="flex items-center gap-2.5 self-end sm:self-auto">
          <!-- Active Companion Badge -->
          <div class="bg-[#0f2334] px-3.5 py-1.5 rounded-2xl border-2 border-primary/30 flex items-center gap-2 shadow-xs">
            ${renderAccessibleImage({
              src: activePet.avatar,
              decorative: true,
              className: 'w-7 h-7 rounded-full border-2 border-primary-container object-cover'
            })}
            <div class="flex flex-col">
              <span class="text-[9px] font-black uppercase text-slate-300">${escapeHtml(activePet.name)}</span>
              <span class="font-headline text-[11px] font-black text-[#f39c12] flex items-center gap-0.5">
                <span class="material-symbols-outlined text-xs">bolt</span> ${activePet.energy || 85}%
              </span>
            </div>
          </div>

          <!-- Total Stars -->
          <div class="bg-[#0f2334] px-3.5 py-1.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 shadow-xs">
            <span class="text-[#ffb961] text-base">⭐</span>
            <span class="font-headline text-xs font-black text-white">${hero.stars ?? 0} Stars</span>
          </div>
        </div>
      </div>

      <!-- DUAL-TAB SWITCHER (STRICT EXPLORER THEME) -->
      ${renderTabList({
        id: 'world-map-tab-bar',
        ariaLabel: 'World Adventure Map views',
        className: 'grid grid-cols-2 gap-2 bg-[#09141e] p-1.5 rounded-3xl border-3 border-surface-container-highest shadow-md',
        items: [
          {
            id: 'tab-btn-path',
            controls: 'world-map-tabpanel-path',
            selected: activeTab === 'path',
            dataAttrs: { 'data-map-tab': 'path' },
            className: `py-3 px-4 rounded-2xl font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'path'
                ? 'bg-linear-to-r from-primary-container to-[#27ae60] text-surface-container-lowest shadow-[0_4px_0_0_#145237] -translate-y-0.5'
                : 'text-slate-300 hover:text-white hover:bg-surface-container-high/40'
            }`,
            content: `
          <span class="material-symbols-outlined text-base sm:text-lg" style="font-variation-settings: 'FILL' 1;">route</span>
          <span>TODAY'S PATH (${dynamicWaypoints.length} ${dynamicWaypoints.length === 1 ? 'STOP' : 'STOPS'})</span>
        `
          },
          {
            id: 'tab-btn-island',
            controls: 'world-map-tabpanel-island',
            selected: activeTab === 'island',
            dataAttrs: { 'data-map-tab': 'island' },
            className: `py-3 px-4 rounded-2xl font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'island'
                ? 'bg-linear-to-r from-[#00d2d3] to-[#01a3a4] text-surface-container-lowest shadow-[0_4px_0_0_#065261] -translate-y-0.5'
                : 'text-slate-300 hover:text-white hover:bg-surface-container-high/40'
            }`,
            content: `
          <span class="material-symbols-outlined text-base sm:text-lg" style="font-variation-settings: 'FILL' 1;">public</span>
          <span>3D ADVENTURE ISLAND</span>
        `
          }
        ]
      })}

      <!-- TAB 1: TODAY'S PATH (SEQUENTIAL ROUTINE TRAIL) -->
      ${activeTab === 'path' ? renderTodaysPathTab(hero, activePet, mapState, dynamicWaypoints) : ''}

      <!-- TAB 2: 3D ADVENTURE ISLAND (360 TURNTABLE SANDBOX) -->
      ${activeTab === 'island' ? renderIslandSandboxTab(hero, activePet, mapState, timeOfDay) : ''}

      <!-- WAYPOINT DETAIL MODAL (WHEN A STOP IS CLICKED) -->
      ${selectedModalWaypoint ? renderWaypointModal(selectedModalWaypoint, hero) : ''}

      <!-- CUSTOM LANDMARK DETAIL MODAL (WHEN A LANDMARK IS CLICKED) -->
      ${selectedModalLandmark ? renderLandmarkModal(selectedModalLandmark, hero) : ''}

    </div>
  `;
}

function getTimeOfDayDefault() {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'sunset';
  return 'bedtime';
}

function renderAdaptiveMasteryHub(hero) {
  const recData = store.getRecommendedQuestForHero(hero?.id);
  const recommended = recData?.recommended;
  const gradeAlignedIds = new Set(ADVENTURE_GAMES.filter(g => g.gradeAligned).map(g => g.id));
  const realms = (recData?.realms || []).filter((r) => gradeAlignedIds.has(r.gameId) || !r.gradeAligned);
  const autoAdaptive = store.isHeroAutoAdaptive(hero?.id);

  // Compute SVG ring dashoffset for 2*pi*26 = 163.36
  const recPct = recommended ? recommended.masteryPercent : 0;
  const circumference = 163.36;
  const dashOffset = (circumference * (1 - recPct / 100)).toFixed(2);

  const renderStars = (count) => {
    return [1, 2, 3].map((n) => `
      <span class="material-symbols-outlined text-base ${n <= count ? 'text-amber-400' : 'text-slate-700'}" style="font-variation-settings: 'FILL' 1;">star</span>
    `).join('');
  };

  const getMasteryTone = (pct) => {
    if (pct >= 80) return { text: 'text-emerald-400', bar: 'bg-emerald-400' };
    if (pct >= 65) return { text: 'text-cyan-400', bar: 'bg-cyan-400' };
    return { text: 'text-amber-400', bar: 'bg-amber-400' };
  };

  return `
    <!-- RECOMMENDED NEXT QUEST HERO CARD (STRICT EXPLORER PALETTE) -->
    ${recommended ? `
    <section class="bg-[#121c2e] border border-emerald-500/50 rounded-3xl p-5 sm:p-6 shadow-[0_0_24px_-4px_rgba(34,197,94,0.22)] flex flex-col gap-4" data-purpose="recommended-next-quest">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-extrabold tracking-wider uppercase text-emerald-400">
          Recommended Next Quest
        </span>
        <div class="flex flex-wrap items-center gap-2">
          <span class="bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 text-[11px] font-extrabold tracking-wide uppercase px-2.5 py-0.5 rounded-full">
            ${autoAdaptive ? 'AUTO-ADAPTIVE' : 'MANUAL LEVEL'}
          </span>
          ${recommended.isDue ? `
          <span class="bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[11px] font-extrabold tracking-wide uppercase px-2.5 py-0.5 rounded-full">
            DUE FOR REVIEW
          </span>` : `
          <span class="bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-extrabold tracking-wide uppercase px-2.5 py-0.5 rounded-full">
            NEXT GROWTH STEP
          </span>`}
        </div>
      </div>

      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div class="flex items-center gap-4 sm:gap-5">
          <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
            <span class="material-symbols-outlined text-3xl">${recommended.icon}</span>
          </div>
          <div class="min-w-0">
            <h2 class="font-headline text-xl sm:text-2xl font-bold text-white leading-snug">
              ${escapeHtml(recommended.title)}
            </h2>
            <p class="text-xs sm:text-sm text-slate-300 mt-0.5">
              Focus Skill: <span class="text-cyan-300 font-semibold">${escapeHtml(recommended.focusLabel)}</span>
            </p>
          </div>
          <div aria-label="${recPct} percent mastery" class="hidden sm:flex items-center justify-center relative w-16 h-16 shrink-0 ml-2">
            <svg class="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
              <circle cx="32" cy="32" fill="none" r="26" stroke="#1e293b" stroke-width="6"></circle>
              <circle cx="32" cy="32" fill="none" r="26" stroke="#22c55e" stroke-dasharray="${circumference}" stroke-dashoffset="${dashOffset}" stroke-linecap="round" stroke-width="6"></circle>
            </svg>
            <span class="absolute text-xs font-extrabold text-emerald-300">${recPct}%</span>
          </div>
        </div>

        <div class="flex items-center justify-between sm:justify-end gap-4">
          <span class="sm:hidden inline-flex items-center px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold">
            ${recPct}% Mastery
          </span>
          <button type="button" data-launch-game="${recommended.gameId}" class="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 bg-[#22c55e] hover:bg-[#16a34a] active:scale-[0.99] text-[#052e16] font-headline font-extrabold text-sm sm:text-base px-6 py-3.5 rounded-2xl transition-all shadow-lg shadow-emerald-500/20 cursor-pointer">
            <span class="material-symbols-outlined text-xl" style="font-variation-settings: 'FILL' 1;">play_circle</span>
            <span>Play Adaptive Quest</span>
          </button>
        </div>
      </div>
    </section>
    ` : ''}

    <!-- YOUR MASTERY REALMS 3-COLUMN GRID -->
    <section class="space-y-4 pt-1" data-purpose="mastery-realms-section">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-1">
        <h2 class="font-headline text-lg sm:text-xl font-bold text-white">Your Mastery Realms</h2>
        <p class="text-xs font-medium text-slate-400">Sorted by what helps you grow next</p>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        ${realms.map((r) => {
          const tone = getMasteryTone(r.masteryPercent);
          return `
            <button type="button" data-launch-game="${r.gameId}" data-purpose="realm-card" class="bg-[#131d2e] border border-slate-800 hover:border-cyan-400/40 rounded-2xl p-5 flex flex-col justify-between gap-4 text-left transition-all hover:-translate-y-0.5 active:scale-[0.99] cursor-pointer">
              <div class="flex items-start justify-between gap-3 w-full">
                <div class="min-w-0">
                  <h3 class="font-headline text-base font-bold text-white leading-snug truncate">${escapeHtml(r.title)}</h3>
                  ${r.isDue ? `<span class="inline-block mt-1 text-[10px] font-extrabold uppercase tracking-wide text-amber-300 bg-amber-500/15 border border-amber-400/30 px-2 py-0.5 rounded-full">Due for review</span>` : ''}
                </div>
                <span class="text-xs font-extrabold ${tone.text} shrink-0">${r.masteryPercent}%</span>
              </div>
              <div class="space-y-3 w-full">
                <div class="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                  <div class="h-full ${tone.bar} rounded-full transition-all" style="width: ${r.masteryPercent}%;"></div>
                </div>
                <div class="flex items-center justify-between text-xs">
                  <div aria-label="${r.stars} of 3 stars" class="flex items-center gap-0.5">
                    ${renderStars(r.stars)}
                  </div>
                  <span class="text-slate-400 font-semibold">${r.stars} of 3 stars</span>
                </div>
              </div>
            </button>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function getCategoryMeta(category) {
  switch (category) {
    case 'morning':
      return { label: 'MORNING', colorClass: 'text-amber-400' };
    case 'afternoon':
      return { label: 'AFTERNOON', colorClass: 'text-orange-400' };
    case 'evening':
      return { label: 'EVENING', colorClass: 'text-cyan-400' };
    case 'bedtime':
      return { label: 'NIGHT', colorClass: 'text-amber-300' };
    default:
      return { label: String(category || 'DAILY').toUpperCase(), colorClass: 'text-amber-400' };
  }
}

function renderSourceTag(wp) {
  const tags = [];
  if (wp?.isPriorityFocus) {
    tags.push(`<span class="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-400/45" data-priority-focus="true">PRIORITY FOCUS</span>`);
  }
  if (wp?.sourceType === 'calendar') {
    tags.push(`<span class="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-amber-500/15 text-amber-300 border border-amber-400/40">CALENDAR TONIGHT</span>`);
  } else if (wp?.sourceType === 'custom') {
    tags.push(`<span class="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-cyan-500/15 text-cyan-300 border border-cyan-400/40">CUSTOM</span>`);
  }
  return tags.join(' ');
}

function renderTodaysPathTab(hero, activePet, mapState, waypoints = []) {
  const totalStops = waypoints.length;
  const nextWaypoint = waypoints.find(w => !isWaypointDone(w, hero)) || null;
  const isAllClear = totalStops === 0 || !nextWaypoint;
  const nextNeedsRedo = nextWaypoint && store.isTaskNeedsRedo ? store.isTaskNeedsRedo(nextWaypoint.choreKey, hero?.id) : false;

  const bannerHtml = isAllClear
    ? `
      <!-- ALL-CLEAR CELEBRATION BANNER -->
      <div class="bg-linear-to-r from-[#0e2a20] via-[#0b1f22] to-[#09141e] border-3 border-primary-container/70 rounded-3xl p-5 shadow-[0_8px_0_0_#050f18] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4" data-all-clear-banner="true">
        <div class="flex items-center gap-3.5">
          <div class="w-14 h-14 rounded-2xl bg-primary-container/20 border-2 border-primary-container flex items-center justify-center text-primary-container shrink-0 shadow-inner">
            <span class="material-symbols-outlined text-3xl" style="font-variation-settings: 'FILL' 1;">emoji_events</span>
          </div>
          <div class="flex flex-col">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-primary-container text-surface-container-lowest">
                ALL CLEAR
              </span>
              <span class="text-xs font-bold text-slate-300">${totalStops === 0 ? '0 stops scheduled today' : `${totalStops} of ${totalStops} stops mastered`}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold border border-cyan-400/50 text-cyan-300 bg-cyan-500/10">
                Synced with Dashboard
              </span>
            </div>
            <h2 class="font-headline text-lg sm:text-xl font-black text-white">
              ${totalStops === 0 ? 'Rest & Explore Day!' : `All ${totalStops} Hero Stops Mastered!`}
            </h2>
            <p class="text-xs text-slate-300 font-semibold">
              ${totalStops === 0
                ? `No chores are scheduled on Today's Path right now. Explore the 3D Adventure Island with ${escapeHtml(activePet.name)}!`
                : `Amazing work, ${escapeHtml(hero?.name || 'Little Hero')}! You conquered every stop on Today's Path!`}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 w-full sm:w-auto">
          <button id="path-explore-island-btn" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-linear-to-r from-[#00d2d3] to-[#01a3a4] text-surface-container-lowest font-headline font-black text-xs sm:text-sm tracking-wide shadow-[0_4px_0_0_#065261] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
            <span class="material-symbols-outlined text-base">public</span>
            <span>EXPLORE 3D ISLAND</span>
          </button>
        </div>
      </div>
    `
    : `
      <!-- NEXT UP BANNER (CHUNKY CALLOUT) -->
      <div class="bg-linear-to-r from-[#122838] via-[#0b1b26] to-[#09141e] border-3 border-primary-container/60 rounded-3xl p-5 shadow-[0_8px_0_0_#050f18] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div class="flex items-center gap-3.5">
          <div class="w-14 h-14 rounded-2xl bg-primary-container/20 border-2 border-primary-container flex items-center justify-center text-primary-container shrink-0 shadow-inner">
            <span class="material-symbols-outlined text-3xl" style="font-variation-settings: 'FILL' 1;">${escapeHtml(nextWaypoint.icon)}</span>
          </div>
          <div class="flex flex-col">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${nextNeedsRedo ? 'bg-amber-500 text-black animate-pulse' : 'bg-[#f39c12] text-black'}">
                ${nextNeedsRedo ? '🔄 Needs Redo Stop' : 'Next Hero Stop'}
              </span>
              <span class="text-xs font-bold text-slate-300">Step ${nextWaypoint.stepNumber} of ${totalStops}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold border border-cyan-400/50 text-cyan-300 bg-cyan-500/10">
                Synced with Dashboard
              </span>
              ${renderSourceTag(nextWaypoint)}
              ${nextNeedsRedo ? `
                <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                  <span class="material-symbols-outlined text-xs">restart_alt</span> Needs Redo: Try again today!
                </span>
              ` : ''}
            </div>
            <h2 class="font-headline text-lg sm:text-xl font-black text-white">${escapeHtml(nextWaypoint.title)}</h2>
            <p class="text-xs text-slate-300 font-semibold">${escapeHtml(nextWaypoint.speechPrompt)}</p>
          </div>
        </div>

        <div class="flex items-center gap-2 w-full sm:w-auto">
          ${nextWaypoint.linkedBossId ? `
            <button id="path-launch-boss-btn" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-linear-to-r from-red-600 to-amber-600 text-white font-headline font-black text-xs sm:text-sm tracking-wide shadow-[0_4px_0_0_#4a0008] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer animate-pulse">
              <span class="material-symbols-outlined text-base">swords</span>
              <span>BATTLE BOSS!</span>
            </button>
          ` : (nextWaypoint.isBedtimeStory || nextWaypoint.id === 'wp_bedtime') ? `
            <button id="path-launch-bedtime-story-btn" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-linear-to-r from-[#00d2d3] to-[#0284c7] text-surface-container-lowest font-headline font-black text-xs sm:text-sm tracking-wide shadow-[0_4px_0_0_#05253b] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
              <span class="text-base">📖</span>
              <span>READ BEDTIME STORY</span>
            </button>
          ` : `
            <button data-complete-waypoint="${escapeHtml(nextWaypoint.id)}" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-linear-to-r from-primary-container to-[#27ae60] text-surface-container-lowest font-headline font-black text-xs sm:text-sm tracking-wide shadow-[0_4px_0_0_#145237] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
              <span class="material-symbols-outlined text-base">${nextNeedsRedo ? 'restart_alt' : 'check_circle'}</span>
              <span>${nextNeedsRedo ? 'REDO HABIT' : 'COMPLETE HABIT'}</span>
            </button>
          `}
        </div>
      </div>
    `;

  return `
    <div id="world-map-tabpanel-path" role="tabpanel" aria-labelledby="tab-btn-path" class="flex flex-col gap-5 animate-fade-in">
      ${renderAdaptiveMasteryHub(hero)}

      ${bannerHtml}

      <!-- SEQUENTIAL ROUTINE STOPS LIST -->
      ${totalStops > 0 ? `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        ${waypoints.map((wp) => {
          const isDone = isWaypointDone(wp, hero);
          const needsRedo = store.isTaskNeedsRedo ? store.isTaskNeedsRedo(wp.choreKey, hero?.id) : false;
          const rewards = (store.getWaypointRewards ? store.getWaypointRewards(wp.id, hero) : null) || {
            coins: wp.rewardCoins,
            points: wp.rewardPoints ?? Math.round(wp.rewardCoins / 2),
            xp: wp.rewardXp,
            sparks: wp.rewardSparks
          };
          const rewardCoins = rewards.coins;
          const rewardSparks = rewards.sparks;
          const catMeta = getCategoryMeta(wp.category);

          return `
            <div class="bg-[#0f2334] rounded-3xl p-4 border-2 ${
              needsRedo
                ? 'border-amber-400/80 bg-amber-500/5'
                : isDone
                ? 'border-primary-container/40 opacity-90'
                : 'border-surface-container-highest'
            } shadow-[0_4px_0_0_#050f18] flex items-center justify-between gap-3 hover:border-primary/50 transition-all">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0 ${
                  needsRedo
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    : isDone
                    ? 'bg-primary-container text-surface-container-lowest'
                    : 'bg-[#1a3850] text-[#ffb961]'
                }">
                  ${
                    needsRedo
                      ? '<span class="material-symbols-outlined font-black">restart_alt</span>'
                      : isDone
                      ? '<span class="material-symbols-outlined font-black">check</span>'
                      : `<span class="font-headline font-black">${wp.stepNumber}</span>`
                  }
                </div>
                <div class="flex flex-col text-left min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-[10px] font-black uppercase ${catMeta.colorClass}">${catMeta.label}</span>
                    <span class="text-slate-400">•</span>
                    <span class="text-[11px] font-bold text-slate-300">+${rewardCoins} 🪙 +${rewardSparks} ⚡</span>
                    ${renderSourceTag(wp)}
                    ${needsRedo ? `
                      <span class="text-[9px] font-black uppercase px-2 py-0.2 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                        <span class="material-symbols-outlined text-[11px]">restart_alt</span> Needs Redo
                      </span>
                    ` : ''}
                  </div>
                  <h3 class="font-headline text-sm sm:text-base font-black text-white leading-tight truncate ${isDone ? 'line-through text-slate-400' : ''}">
                    ${escapeHtml(wp.title)}
                  </h3>
                  ${needsRedo ? `
                    <span class="text-[11px] text-amber-300 font-bold mt-0.5 flex items-center gap-1">
                      Tap to retry and submit for parent sign-off!
                    </span>
                  ` : ''}
                </div>
              </div>

              <button data-view-waypoint="${escapeHtml(wp.id)}" class="bg-[#1b3d58] hover:bg-[#255073] text-white p-2.5 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95 shrink-0" title="Inspect Stop">
                <span class="material-symbols-outlined text-base">arrow_forward</span>
              </button>
            </div>
          `;
        }).join('')}
      </div>
      ` : ''}

    </div>
  `;
}

function renderIslandSandboxTab(hero, activePet, mapState, timeOfDay) {
  const interactions = mapState.toyBoxInteractions || { applesHarvested: 0, waterfallSplashes: 0, chimesPlayed: 0 };
  const isLullabyActive = mapState.bedtimeLullabyActive;
  const effectiveSeason = store.getEffectiveSeason();
  const seasonInfo = SEASONS_DATA[effectiveSeason] || SEASONS_DATA.spring;
  const customLandmarks = mapState.customLandmarks || [];

  return `
    <div id="world-map-tabpanel-island" role="tabpanel" aria-labelledby="tab-btn-island" class="flex flex-col gap-4 animate-fade-in">
      
      <!-- TOP 3D HUD CONTROLS (TIME, SEASON & RECENTER) -->
      <div class="flex flex-wrap items-center justify-between gap-2.5 bg-[#09141e] px-4 py-2.5 rounded-2xl border-2 border-surface-container-highest">
        <div class="flex items-center gap-2">
          <span class="text-xs font-black uppercase text-slate-300">Sky:</span>
          <span class="text-xs font-black px-2.5 py-0.5 rounded-full ${
            timeOfDay === 'bedtime' ? 'bg-[#ffb961]/20 text-[#ffb961] border border-[#ffb961]/40' :
            timeOfDay === 'sunset' ? 'bg-[#f39c12]/20 text-[#f39c12] border border-[#f39c12]/40' :
            timeOfDay === 'morning' ? 'bg-primary-container/20 text-primary-container border border-primary-container/40' :
            'bg-[#00d2d3]/20 text-[#00d2d3] border border-[#00d2d3]/40'
          }">
            ${timeOfDay === 'bedtime' ? '🌙 Bedtime Twilight' :
              timeOfDay === 'sunset' ? '🌅 Golden Sunset' :
              timeOfDay === 'morning' ? '☀️ Morning Sunrise' : '🌤️ Sunny Daylight'}
          </span>
        </div>

        <div class="flex items-center gap-2">
          <!-- Seasonal Weather Wand Button -->
          <button id="island-cycle-season-btn" class="px-3 py-1.5 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 chunky-btn-sm transition-all bg-[#0f2334] text-white border border-[#00d2d3]/40 hover:border-[#00d2d3] active:scale-95 cursor-pointer" title="Tap to switch seasons">
            <span>${seasonInfo.icon}</span>
            <span>${seasonInfo.name}</span>
          </button>

          <!-- Bedtime Lullaby Toggle Button -->
          <button id="island-toggle-lullaby-btn" class="px-3 py-1.5 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 chunky-btn-sm transition-all ${
            isLullabyActive ? 'bg-[#ffb961] text-surface-container-lowest shadow-sm' : 'bg-surface-container-high text-slate-300 hover:text-white'
          }">
            <span class="material-symbols-outlined text-sm">music_note</span>
            <span>${isLullabyActive ? 'Lullaby Playing' : 'Play Lullaby'}</span>
          </button>

          <!-- Bedtime Storybook Button -->
          <button id="island-open-storybook-btn" class="px-3 py-1.5 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 chunky-btn-sm transition-all bg-[#00d2d3]/20 text-[#00d2d3] border border-[#00d2d3]/40 hover:bg-[#00d2d3]/30 active:scale-95 cursor-pointer" title="Bedtime AI Storybook">
            <span>📖</span>
            <span class="hidden sm:inline">Storybook</span>
          </button>

          <!-- Recenter Camera -->
          <button id="island-recenter-cam-btn" class="bg-surface-container-high hover:bg-surface-bright text-white px-3 py-1.5 rounded-xl font-headline text-xs font-black flex items-center gap-1 chunky-btn-sm active:scale-95">
            <span class="material-symbols-outlined text-sm">restart_alt</span>
            <span>Reset View</span>
          </button>
        </div>
      </div>

      <!-- MAIN 3D FLOATING ISLAND CANVAS VIEWPORT -->
      <div class="relative bg-surface-container-lowest rounded-4xl border-4 border-surface-container-highest shadow-[0_16px_0_0_#030910] min-h-[560px] overflow-hidden flex flex-col justify-between">
        
        <canvas id="world-adventure-canvas" tabindex="0" role="application" aria-label="3D Adventure Island map. Use Arrow keys to orbit and tilt, Plus and Minus to zoom, Bracket or N and P keys to cycle targets, Enter or Space to activate, and R or 0 to reset view." class="w-full h-[560px] block cursor-grab active:cursor-grabbing touch-none select-none focus-visible:ring-2 focus-visible:ring-cyan-400"></canvas>

        <!-- FLOATING OVERLAY HINTS -->
        <div class="absolute top-4 left-4 pointer-events-none bg-[#0b1320]/90 backdrop-blur-md px-3.5 py-2 rounded-full border border-slate-700/80 text-xs text-slate-200 font-bold flex items-center gap-2 shadow-lg max-w-[calc(100%-240px)]">
          <span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse"></span>
          <span>Arrow keys or buttons to orbit • + / - to zoom • Pick props below</span>
        </div>

        <!-- DOCKED TOP-RIGHT 3D CAMERA CONTROL PAD (WCAG 2.2 SC 2.1.1, 2.5.1, 2.5.7) -->
        <div id="island-camera-control-card" role="group" aria-label="3D island camera controls" class="absolute top-4 right-4 z-20 bg-[#0d1523]/95 border border-cyan-500/40 rounded-2xl p-2 backdrop-blur-md shadow-xl flex items-center gap-2">
          <!-- Directional Orbit & Tilt Pad -->
          <div class="grid grid-cols-3 gap-1">
            <div></div>
            <button id="island-cam-tilt-up" type="button" aria-label="Tilt Up" title="Tilt Up (Arrow Up)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15l7-7 7 7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </button>
            <div></div>
            <button id="island-cam-orbit-left" type="button" aria-label="Orbit Left" title="Orbit Left (Arrow Left)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </button>
            <button id="island-cam-tilt-down" type="button" aria-label="Tilt Down" title="Tilt Down (Arrow Down)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9l-7 7-7-7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </button>
            <button id="island-cam-orbit-right" type="button" aria-label="Orbit Right" title="Orbit Right (Arrow Right)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </button>
          </div>
          <!-- Vertical Divider -->
          <div class="w-px h-20 bg-cyan-500/25" aria-hidden="true"></div>
          <!-- Stacked Zoom In (+) and Zoom Out (-) -->
          <div class="flex flex-col gap-1">
            <button id="island-cam-zoom-in" type="button" aria-label="Zoom In" title="Zoom In (+)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 font-black text-lg transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              +
            </button>
            <button id="island-cam-zoom-out" type="button" aria-label="Zoom Out" title="Zoom Out (-)" class="min-w-[44px] min-h-[44px] rounded-lg bg-[#142033] hover:bg-[#1b2c45] border border-cyan-500/35 flex items-center justify-center text-cyan-300 font-black text-lg transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d1523] cursor-pointer">
              −
            </button>
          </div>
        </div>

        <!-- BOTTOM INLINE ISLAND PROP & LANDMARK QUICK-ACTION BAR -->
        <div id="island-prop-action-bar" role="group" aria-label="Island props and landmarks" class="absolute bottom-3 left-3 right-3 z-20 bg-[#0b121e]/95 backdrop-blur-md px-3 py-2 rounded-2xl border border-slate-700/80 flex flex-wrap items-center justify-between gap-2 shadow-xl">
          <div class="flex items-center gap-2 text-xs font-black flex-wrap">
            <button id="island-action-shake-tree" type="button" class="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
              <span aria-hidden="true">🌳</span>
              <span>Shake Tree · <span id="island-apples-count">${interactions.applesHarvested}</span> Apples</span>
            </button>
            <button id="island-action-splash-falls" type="button" class="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
              <span aria-hidden="true">💧</span>
              <span>Splash Falls · <span id="island-splashes-count">${interactions.waterfallSplashes}</span> Splashes</span>
            </button>
            <button id="island-action-chime-rune" type="button" class="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-950/80 hover:bg-amber-900/90 border border-amber-500/60 text-amber-300 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
              <span aria-hidden="true">🔔</span>
              <span>Chime Rune · <span id="island-chimes-count">${interactions.chimesPlayed}</span> Chimes</span>
            </button>
            <button id="island-action-landmarks" type="button" class="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-800/90 hover:bg-slate-700 border border-emerald-500/60 text-slate-200 transition-colors active:scale-95 focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
              <span aria-hidden="true">🏰</span>
              <span>${customLandmarks.length} Landmarks</span>
            </button>
          </div>

          <div class="flex items-center gap-2 ml-auto">
            <button id="island-inspect-secrets-btn" type="button" class="min-h-[44px] inline-flex items-center gap-1.5 bg-[#131d2e] hover:bg-[#1a283f] text-cyan-300 border border-cyan-500/40 px-3.5 py-1.5 rounded-full text-xs font-black active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
              <span aria-hidden="true">★</span>
              <span>View 4 Shrines</span>
            </button>
          </div>
        </div>

      </div>

    </div>
  `;
}

function renderLandmarkModal(landmark, hero) {
  const archetype = LANDMARK_ARCHETYPES.find(a => a.type === landmark.type) || { emoji: '🏰', name: 'Hero Landmark' };
  const coinsReward = landmark.rewardCoins || 35;
  const sparksReward = landmark.rewardSparks || 15;

  return `
    <div id="landmark-modal-backdrop" class="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fade-in select-none">
      <div class="bg-[#09141e] border-4 border-surface-container-highest rounded-4xl p-6 sm:p-8 max-w-md w-full shadow-[0_16px_0_0_#050f18] flex flex-col gap-5 text-center relative overflow-hidden">
        
        <button id="close-landmark-modal-btn" class="absolute top-4 right-4 w-9 h-9 rounded-full bg-surface-container-high text-slate-300 hover:text-white flex items-center justify-center font-black">
          ✕
        </button>

        <div class="flex flex-col items-center gap-2">
          <div class="w-16 h-16 rounded-3xl bg-[#0f2334] border-3 flex items-center justify-center text-4xl shadow-inner" style="border-color: ${landmark.color || '#2ecc71'};">
            <span>${archetype.emoji}</span>
          </div>
          <span class="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-[#f39c12] text-black">
            ${archetype.name}
          </span>
          <h2 class="font-headline text-xl sm:text-2xl font-black text-white leading-tight">
            ${escapeHtml(landmark.name)}
          </h2>
          <p class="text-xs text-slate-300 font-bold px-2">
            ${escapeHtml(landmark.description)}
          </p>
        </div>

        <!-- Voice / Lore Callout Card -->
        <div class="bg-[#0f2334] rounded-2xl p-4 border-2 border-surface-container-highest flex flex-col gap-2.5 text-left">
          <div class="flex items-center justify-between">
            <span class="text-[10px] font-black uppercase text-[#ffb961] flex items-center gap-1">
              <span class="material-symbols-outlined text-xs">auto_stories</span>
              <span>Secret Landmark Lore</span>
            </span>
            <button id="modal-speak-lore-btn" class="bg-[#1b3d58] hover:bg-[#255073] text-white px-2.5 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 active:scale-95 cursor-pointer">
              <span class="material-symbols-outlined text-xs">volume_up</span>
              <span>Listen</span>
            </button>
          </div>
          <p class="text-xs text-white font-semibold italic">
            "${escapeHtml(landmark.voiceLine) || 'A legendary haven built for heroes to rest and discover secrets!'}"
          </p>
        </div>

        <!-- Bounty Rewards Strip -->
        <div class="grid grid-cols-2 gap-2 bg-surface-container-lowest p-3 rounded-2xl border border-surface-container-highest">
          <div class="flex flex-col items-center">
            <span class="text-[10px] text-slate-400 font-black uppercase">Explorer Tokens</span>
            <span class="font-headline text-base font-black text-[#ffb961]">🪙 +${coinsReward}</span>
          </div>
          <div class="flex flex-col items-center">
            <span class="text-[10px] text-slate-400 font-black uppercase">Companion Sparks</span>
            <span class="font-headline text-base font-black text-[#00d2d3]">⚡ +${sparksReward}</span>
          </div>
        </div>

        <button id="modal-claim-landmark-btn" class="w-full py-3.5 rounded-2xl bg-linear-to-r from-primary-container to-[#27ae60] text-surface-container-lowest font-headline font-black text-sm tracking-wide shadow-[0_4px_0_0_#145237] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
          <span class="material-symbols-outlined text-lg">celebration</span>
          <span>EXPLORE & CLAIM BOUNTY</span>
        </button>

      </div>
    </div>
  `;
}

function renderWaypointModal(wp, hero) {
  const isDone = isWaypointDone(wp, hero);
  const needsRedo = store.isTaskNeedsRedo ? store.isTaskNeedsRedo(wp.choreKey, hero?.id) : false;
  const rewards = (store.getWaypointRewards ? store.getWaypointRewards(wp.id) : null) || {
    coins: wp.rewardCoins,
    points: Math.round(wp.rewardCoins / 2),
    xp: wp.rewardXp,
    sparks: wp.rewardSparks
  };
  const rewardCoins = rewards.coins;
  const rewardPoints = rewards.points;
  const rewardXp = rewards.xp;
  const rewardSparks = rewards.sparks;

  return `
    <div id="waypoint-modal-backdrop" class="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fade-in select-none">
      <div class="bg-[#09141e] border-4 border-surface-container-highest rounded-4xl p-6 sm:p-8 max-w-md w-full shadow-[0_16px_0_0_#050f18] flex flex-col gap-5 text-center relative overflow-hidden">
        
        <button id="close-waypoint-modal-btn" class="absolute top-4 right-4 w-9 h-9 rounded-full bg-surface-container-high text-slate-300 hover:text-white flex items-center justify-center font-black">
          ✕
        </button>

        <!-- Icon & Title -->
        <div class="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center text-3xl shadow-inner border-2 border-surface-bright" style="background-color: ${wp.color}25; color: ${wp.color};">
          <span class="material-symbols-outlined text-4xl">${escapeHtml(wp.icon)}</span>
        </div>

        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-center gap-1.5 flex-wrap">
            <span class="text-xs font-black uppercase text-[#f39c12]">Waypoint Stop ${wp.stepNumber}</span>
            ${renderSourceTag(wp)}
          </div>
          <h2 class="font-headline text-2xl font-black text-white">${escapeHtml(wp.title)}</h2>
          <p class="text-xs text-slate-300 font-bold mt-1">${escapeHtml(wp.speechPrompt)}</p>
        </div>

        ${needsRedo ? `
          <div class="bg-amber-500/15 border-2 border-amber-500/40 rounded-2xl p-3 flex items-center justify-center gap-2 text-amber-300 font-headline text-xs font-black animate-pulse">
            <span class="material-symbols-outlined text-base">restart_alt</span>
            <span>Needs Redo: Ready to retry and submit for parent sign-off!</span>
          </div>
        ` : ''}

        <!-- Rewards Box -->
        <div class="grid grid-cols-4 gap-2 bg-[#0f2334] p-3 rounded-2xl border border-surface-container-highest">
          <div class="flex flex-col items-center">
            <span class="text-[9px] uppercase font-black text-slate-400">Tokens</span>
            <span class="text-sm font-black text-primary-container">+${rewardCoins} 🪙</span>
          </div>
          <div class="flex flex-col items-center">
            <span class="text-[9px] uppercase font-black text-slate-400">Points</span>
            <span class="text-sm font-black text-[#ffb961]">+${rewardPoints} ⭐</span>
          </div>
          <div class="flex flex-col items-center">
            <span class="text-[9px] uppercase font-black text-slate-400">Hero XP</span>
            <span class="text-sm font-black text-[#00d2d3]">+${rewardXp} XP</span>
          </div>
          <div class="flex flex-col items-center">
            <span class="text-[9px] uppercase font-black text-slate-400">Sparks</span>
            <span class="text-sm font-black text-[#f39c12]">+${rewardSparks} ⚡</span>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="flex flex-col gap-2 pt-2">
          ${wp.linkedBossId ? `
            <button id="modal-boss-fight-btn" class="w-full py-4 rounded-2xl bg-linear-to-r from-red-600 to-amber-600 text-white font-headline text-base font-black tracking-wide shadow-[0_6px_0_0_#4a0008] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer animate-pulse">
              <span class="material-symbols-outlined text-2xl">swords</span>
              <span>LAUNCH HYGIENE BOSS BATTLE!</span>
            </button>
          ` : wp.id === 'wp_bedtime' ? `
            <button id="modal-open-bedtime-story-btn" class="w-full py-4 rounded-2xl bg-linear-to-r from-[#00d2d3] to-[#0284c7] text-surface-container-lowest font-headline text-base font-black tracking-wide shadow-[0_6px_0_0_#05253b] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
              <span class="text-xl">📖</span>
              <span>READ BEDTIME AI STORYBOOK</span>
            </button>
            <button id="modal-complete-chore-btn" class="w-full py-3 rounded-2xl bg-[#0f2334] text-slate-300 hover:text-white border border-surface-container-highest font-headline text-xs font-black tracking-wide flex items-center justify-center gap-2 cursor-pointer">
              <span class="material-symbols-outlined text-base">${needsRedo ? 'restart_alt' : 'check_circle'}</span>
              <span>${needsRedo ? 'REDO CHORE & COMPLETE' : isDone ? 'COMPLETED TODAY' : 'MARK CHORE COMPLETE WITHOUT STORY'}</span>
            </button>
          ` : `
            <button id="modal-complete-chore-btn" class="w-full py-4 rounded-2xl bg-linear-to-r from-primary-container to-[#27ae60] text-surface-container-lowest font-headline text-base font-black tracking-wide shadow-[0_6px_0_0_#145237] active:translate-y-1 active:shadow-none flex items-center justify-center gap-2 cursor-pointer">
              <span class="material-symbols-outlined text-2xl">${needsRedo ? 'restart_alt' : 'check_circle'}</span>
              <span>${needsRedo ? 'REDO CHORE & COMPLETE' : isDone ? 'COMPLETED TODAY' : 'MARK CHORE COMPLETE'}</span>
            </button>
          `}
        </div>

      </div>
    </div>
  `;
}

function isWaypointDone(wp, hero) {
  // Check if routine/chore for this waypoint is completed today. taskForest
  // is a shared household-level catalog, not per-kid, so its own r.completed
  // flag must never be read here -- it would mark this waypoint "done" for
  // every kid the moment ANY one of them finished it. getTaskCompletionsToday
  // is correctly scoped to this specific hero.
  const heroId = hero?.id || store.getState().selectedHero?.id;
  return store.getTaskCompletionsToday(wp.choreKey, heroId).length > 0;
}

export function attachWorldAdventureMapListeners() {
  const mapState = store.getWorldAdventureMapState();
  const activeTab = mapState.activeTab || 'path';

  // 1. Dual-Tab Switcher
  const selectWorldMapTab = (tabId) => {
    if (!tabId) return;
    Sound.tap();
    store.setWorldMapTab(tabId);
    store.notify();
  };

  const pathTabBtn = document.getElementById('tab-btn-path');
  const islandTabBtn = document.getElementById('tab-btn-island');

  if (pathTabBtn) {
    pathTabBtn.addEventListener('click', () => {
      selectWorldMapTab('path');
    });
  }

  if (islandTabBtn) {
    islandTabBtn.addEventListener('click', () => {
      selectWorldMapTab('island');
    });
  }

  attachTabListKeyboard('world-map-tab-bar', (tabEl) => {
    selectWorldMapTab(tabEl.getAttribute('data-map-tab'));
  });

  // 2. Initialize 3D Canvas if Island Tab is active
  if (activeTab === 'island') {
    const canvasElem = document.getElementById('world-adventure-canvas');
    if (canvasElem) {
      if (activeCanvasInstance) {
        activeCanvasInstance.destroy();
      }
      activeCanvasInstance = new WorldAdventureMapCanvas(canvasElem, {
        onWaypointClick: (wp) => {
          selectedModalWaypoint = wp;
          store.notify();
        },
        onLandmarkClick: (landmark) => {
          selectedModalLandmark = landmark;
          store.notify();
        }
      });
    }

    // Weather Wand / Cycle Season Button
    const cycleSeasonBtn = document.getElementById('island-cycle-season-btn');
    if (cycleSeasonBtn) {
      cycleSeasonBtn.addEventListener('click', () => {
        const seasons = ['auto', 'spring', 'summer', 'autumn', 'winter'];
        const current = store.getWorldAdventureMapState().season || 'auto';
        const nextIdx = (seasons.indexOf(current) + 1) % seasons.length;
        const nextSeason = seasons[nextIdx];
        store.setIslandSeason(nextSeason);
        const effective = store.getEffectiveSeason();
        const seasonInfo = SEASONS_DATA[effective];
        if (typeof voicePrompts?.speak === 'function') {
          voicePrompts.speak(`Weather changed to ${seasonInfo.name}!`);
        }
      });
    }

    // Recenter camera button
    const recenterBtn = document.getElementById('island-recenter-cam-btn');
    if (recenterBtn && activeCanvasInstance) {
      recenterBtn.addEventListener('click', () => {
        Sound.chirp();
        activeCanvasInstance.recenter();
      });
    }

    // Docked 3D camera control pad (Orbit, Tilt, Zoom)
    if (activeCanvasInstance) {
      document.getElementById('island-cam-orbit-left')?.addEventListener('click', () => {
        activeCanvasInstance.orbitBy(-0.22);
      });
      document.getElementById('island-cam-orbit-right')?.addEventListener('click', () => {
        activeCanvasInstance.orbitBy(0.22);
      });
      document.getElementById('island-cam-tilt-up')?.addEventListener('click', () => {
        activeCanvasInstance.tiltBy(-0.12);
      });
      document.getElementById('island-cam-tilt-down')?.addEventListener('click', () => {
        activeCanvasInstance.tiltBy(0.12);
      });
      document.getElementById('island-cam-zoom-in')?.addEventListener('click', () => {
        activeCanvasInstance.zoomBy(0.18);
      });
      document.getElementById('island-cam-zoom-out')?.addEventListener('click', () => {
        activeCanvasInstance.zoomBy(-0.18);
      });

      // Bottom single-pointer prop & landmark action strip
      document.getElementById('island-action-shake-tree')?.addEventListener('click', () => {
        activeCanvasInstance.triggerQuickTreeShake();
        const el = document.getElementById('island-apples-count');
        const next = store.getWorldAdventureMapState?.()?.toyBoxInteractions?.applesHarvested;
        if (el && typeof next === 'number') el.textContent = String(next);
      });
      document.getElementById('island-action-splash-falls')?.addEventListener('click', () => {
        activeCanvasInstance.triggerQuickWaterfallSplash();
        const el = document.getElementById('island-splashes-count');
        const next = store.getWorldAdventureMapState?.()?.toyBoxInteractions?.waterfallSplashes;
        if (el && typeof next === 'number') el.textContent = String(next);
      });
      document.getElementById('island-action-chime-rune')?.addEventListener('click', () => {
        activeCanvasInstance.triggerQuickRuneChime();
        const el = document.getElementById('island-chimes-count');
        const next = store.getWorldAdventureMapState?.()?.toyBoxInteractions?.chimesPlayed;
        if (el && typeof next === 'number') el.textContent = String(next);
      });
      document.getElementById('island-action-landmarks')?.addEventListener('click', () => {
        activeCanvasInstance.triggerQuickLandmark();
      });
    }

    // Toggle lullaby button
    const lullabyBtn = document.getElementById('island-toggle-lullaby-btn');
    if (lullabyBtn) {
      lullabyBtn.addEventListener('click', () => {
        const active = store.toggleBedtimeLullaby();
        if (active) {
          voicePrompts.speak("Bedtime twilight mode activated. Sweet dreams Little Hero!");
        }
      });
    }

    // Island Storybook Button
    const storybookBtn = document.getElementById('island-open-storybook-btn');
    if (storybookBtn) {
      storybookBtn.addEventListener('click', () => {
        Sound.bloop();
        store.navigate('bedtime_story');
      });
    }

    // Secret Shrines List Button
    const secretsBtn = document.getElementById('island-inspect-secrets-btn');
    if (secretsBtn) {
      secretsBtn.addEventListener('click', () => {
        Sound.tap();
        const currentSeason = store.getEffectiveSeason();
        const shrines = SECRET_SHRINES.filter(s => !s.seasonId || s.seasonId === currentSeason);
        const msg = shrines.map((s, i) => `${i + 1}. ${s.name}: ${s.hint}`).join('\n\n');
        store.showReward(`${shrines.length} Secret Island Shrines`, msg, 0, 0);
      });
    }
  }

  // 3. Waypoint Navigation & Completers in Today's Path
  const exploreIslandBtn = document.getElementById('path-explore-island-btn');
  if (exploreIslandBtn) {
    exploreIslandBtn.addEventListener('click', () => {
      Sound.tap();
      store.setWorldMapTab('island');
      store.notify();
    });
  }

  document.querySelectorAll('[data-view-waypoint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wpId = btn.getAttribute('data-view-waypoint');
      const waypoints = store.getDynamicWaypoints();
      const wp = waypoints.find(w => w.id === wpId || w.choreId === wpId);
      if (wp) {
        Sound.tap();
        selectedModalWaypoint = wp;
        store.notify();
      }
    });
  });

  document.querySelectorAll('[data-complete-waypoint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wpId = btn.getAttribute('data-complete-waypoint');
      const res = store.completeWaypointChore(wpId);
      if (res.success) {
        store.showReward(
          'Chore Waypoint Mastered!',
          `Awesome job completing ${escapeHtml(res.waypoint.title)}!`,
          res.waypoint.rewardCoins,
          res.waypoint.rewardPoints ?? Math.round(res.waypoint.rewardCoins / 2)
        );
      }
    });
  });

  const launchBossBtn = document.getElementById('path-launch-boss-btn');
  if (launchBossBtn) {
    launchBossBtn.addEventListener('click', () => {
      Sound.click();
      voicePrompts.speak("3, 2, 1, BRUSH!", null, null, { instant: true });
      const hero = store.getState().selectedHero;
      const waypoints = store.getDynamicWaypoints(hero);
      const nextWaypoint = waypoints.find(w => !isWaypointDone(w, hero)) || waypoints[0];
      if (nextWaypoint?.linkedBossId) {
        store.setSelectedBossId(nextWaypoint.linkedBossId, true);
        store.state.activeWaypointChoreKey = nextWaypoint.choreKey;
      }
      store.state.previousView = 'quest_map';
      store.navigate('ar_battle');
    });
  }

  // 4. Modal Handlers (Waypoint & Custom Landmark)
  const closeModalBtn = document.getElementById('close-waypoint-modal-btn');
  if (closeModalBtn) {
    closeModalBtn.addEventListener('click', () => {
      selectedModalWaypoint = null;
      store.notify();
    });
  }

  const closeLandmarkBtn = document.getElementById('close-landmark-modal-btn');
  if (closeLandmarkBtn) {
    closeLandmarkBtn.addEventListener('click', () => {
      selectedModalLandmark = null;
      store.notify();
    });
  }

  const speakLoreBtn = document.getElementById('modal-speak-lore-btn');
  if (speakLoreBtn && selectedModalLandmark) {
    speakLoreBtn.addEventListener('click', () => {
      Sound.tap();
      if (typeof voicePrompts?.speak === 'function') {
        voicePrompts.speak(selectedModalLandmark.voiceLine || selectedModalLandmark.description);
      }
    });
  }

  const claimLandmarkBtn = document.getElementById('modal-claim-landmark-btn');
  if (claimLandmarkBtn && selectedModalLandmark) {
    claimLandmarkBtn.addEventListener('click', () => {
      const lm = selectedModalLandmark;
      selectedModalLandmark = null;
      const res = store.interactWithCustomLandmark(lm.id);
      store.showReward(
        'Landmark Bounty Claimed!',
        `You explored ${escapeHtml(lm.name)}! Earned +${res.rewardCoins} Tokens & +${res.rewardSparks} Sparks!`,
        res.rewardCoins,
        Math.round(res.rewardCoins / 2)
      );
    });
  }

  const modalBossBtn = document.getElementById('modal-boss-fight-btn');
  if (modalBossBtn) {
    modalBossBtn.addEventListener('click', () => {
      const bossId = selectedModalWaypoint?.linkedBossId;
      const choreKey = selectedModalWaypoint?.choreKey;
      selectedModalWaypoint = null;
      Sound.click();
      if (bossId) {
        store.setSelectedBossId(bossId, true);
        store.state.activeWaypointChoreKey = choreKey;
      }
      store.state.previousView = 'quest_map';
      store.navigate('ar_battle');
    });
  }

  // Next-Up Banner Bedtime Story Button
  document.getElementById('path-launch-bedtime-story-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('bedtime_story');
  });

  // Modal Bedtime Story Button
  document.getElementById('modal-open-bedtime-story-btn')?.addEventListener('click', () => {
    selectedModalWaypoint = null;
    Sound.bloop();
    store.navigate('bedtime_story');
  });

  const modalCompleteBtn = document.getElementById('modal-complete-chore-btn');
  if (modalCompleteBtn && selectedModalWaypoint) {
    modalCompleteBtn.addEventListener('click', () => {
      const wp = selectedModalWaypoint;
      selectedModalWaypoint = null;
      const res = store.completeWaypointChore(wp.id);
      if (res.success) {
        store.showReward(
          'Chore Completed!',
          `Way to go! You cleared ${escapeHtml(res.waypoint.title)}!`,
          res.waypoint.rewardCoins,
          res.waypoint.rewardPoints ?? Math.round(res.waypoint.rewardCoins / 2)
        );
      }
    });
  }

  // 5. Mini-game launcher (uses adaptive mastery engine & spaced-repetition router)
  document.querySelectorAll('[data-launch-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gId = btn.getAttribute('data-launch-game');
      const game = ADVENTURE_GAMES.find(g => g.id === gId);
      if (game) {
        Sound.click();
        const hero = store.getState().selectedHero;
        const kidDiff = hero?.gameDifficulty || 'medium';
        activeMiniGame = game;
        currentMiniGameIdx = 0;
        activeAdaptiveSession = createAdaptiveGameSession(
          game,
          kidDiff,
          store.getHeroGameProgress(hero?.id),
          { autoAdaptive: store.isHeroAutoAdaptive(hero?.id) }
        );
        activeChallengeSet = activeAdaptiveSession.queue;
        store.notify();
      }
    });
  });

  // Read-Along: the child reads a sentence out loud; the panel calls back on misses and passes.
  if (activeMiniGame?.mode === 'read-along') {
    const hero = store.getState().selectedHero;
    const kidDiff = activeAdaptiveSession?.currentTier || hero?.gameDifficulty || 'medium';
    const currentChallenge = activeAdaptiveSession
      ? activeAdaptiveSession.getCurrentChallenge()
      : (activeChallengeSet || getGameChallenges(activeMiniGame, kidDiff))[currentMiniGameIdx];
    attachReadAlongPanel({
      challenge: currentChallenge,
      difficulty: kidDiff,
      onResult: (res) => {
        if (!activeMiniGame || !currentChallenge) return;
        const skillKey = currentChallenge._skillKey || getSkillKey(activeMiniGame, currentChallenge);
        if (!res.passed) {
          activeAdaptiveSession?.recordWrongAnswer();
          store.recordSkillAttempt({ skillKey, firstTryCorrect: false, missedCount: 1 });
        }
      },
      onPass: (passInfo = {}) => {
        if (!activeMiniGame) return;
        const game = activeMiniGame;
        if (activeAdaptiveSession) {
          const outcome = activeAdaptiveSession.recordCorrectAnswer();
          if (outcome.firstTry || passInfo.firstTry) {
            store.recordSkillAttempt({ skillKey: outcome.skillKey, firstTryCorrect: true });
          }
          currentMiniGameIdx = activeAdaptiveSession.index;
          if (!outcome.done) {
            store.notify();
            return;
          }
          store.recordAdventureGameMastery(game.id, outcome.score, outcome.maxScore);
        } else {
          const challenges = activeChallengeSet || getGameChallenges(game, kidDiff);
          if (currentMiniGameIdx + 1 < challenges.length) {
            currentMiniGameIdx++;
            store.notify();
            return;
          }
          store.recordAdventureGameMastery(game.id, challenges.length, challenges.length);
        }
        store.awardWorldMapRewards(25, 20, `world_read_along_${game.id || 'realm'}`);
        activeMiniGame = null;
        currentMiniGameIdx = 0;
        activeChallengeSet = null;
        activeAdaptiveSession = null;
        store.showReward('Realm Challenge Cleared!', 'You earned +25 Coins & +20 XP!', 25, 10);
      }
    });
  }

  const exitMiniGameBtn = document.getElementById('world-game-exit-btn');
  if (exitMiniGameBtn) {
    exitMiniGameBtn.addEventListener('click', () => {
      stopReadAlong();
      activeMiniGame = null;
      currentMiniGameIdx = 0;
      activeChallengeSet = null;
      activeAdaptiveSession = null;
      store.notify();
    });
  }

  document.querySelectorAll('.world-game-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeMiniGame) return;
      const hero = store.getState().selectedHero;
      const kidDiff = hero?.gameDifficulty || 'medium';
      if (!activeAdaptiveSession) {
        activeAdaptiveSession = createAdaptiveGameSession(
          activeMiniGame,
          kidDiff,
          store.getHeroGameProgress(hero?.id),
          { autoAdaptive: store.isHeroAutoAdaptive(hero?.id) }
        );
        activeChallengeSet = activeAdaptiveSession.queue;
      }
      const challenge = activeAdaptiveSession.getCurrentChallenge();
      const optIdx = parseInt(btn.getAttribute('data-opt-idx'), 10);

      if (optIdx === challenge.answer) {
        Sound.correctAnswer();
        confetti({ particleCount: 40, spread: 60, origin: { y: 0.6 } });
        btn.classList.add('bg-emerald-500/20', 'border-emerald-400');

        const outcome = activeAdaptiveSession.recordCorrectAnswer();
        if (outcome.firstTry) {
          store.recordSkillAttempt({ skillKey: outcome.skillKey, firstTryCorrect: true });
        }
        currentMiniGameIdx = activeAdaptiveSession.index;

        setTimeout(() => {
          if (!activeMiniGame) return;
          if (!outcome.done) {
            store.notify();
          } else {
            const gId = activeMiniGame.id || 'realm';
            store.recordAdventureGameMastery(gId, outcome.score, outcome.maxScore);
            store.awardWorldMapRewards(25, 20, `world_quiz_${gId}`);
            activeMiniGame = null;
            currentMiniGameIdx = 0;
            activeChallengeSet = null;
            activeAdaptiveSession = null;
            store.showReward(
              'Realm Challenge Cleared!',
              `First-try score: ${outcome.score}/${outcome.maxScore}! You earned +25 Coins & +20 XP!`,
              25,
              10
            );
          }
        }, 450);
      } else {
        Sound.wrongAnswer();
        const miss = activeAdaptiveSession.recordWrongAnswer();
        store.recordSkillAttempt({ skillKey: miss.skillKey, firstTryCorrect: false, missedCount: 1 });
        btn.classList.add('border-amber-400', 'text-amber-300', 'animate-shake');
        if (miss?.hint) {
          announceStatus(`Rex's hint: ${miss.hint}`, { politeness: 'polite' });
        }
        store.notify();
      }
    });
  });
}
