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
import { renderTabList, attachTabListKeyboard } from '../utils/ariaControls.js';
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
import { ADVENTURE_GAMES, getGameChallenges, shuffleChallenges } from '../data/learningGamesData.js';
import { geminiLiveService } from '../services/geminiLiveService.js';
import { renderRexAvatarSvg } from '../components/LiveRexWidget.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import confetti from 'canvas-confetti';
import { renderReadAlongPanel, attachReadAlongPanel, stopReadAlong } from './readAlongPanel.js';

let activeCanvasInstance = null;
let activeMiniGame = null;
let currentMiniGameIdx = 0;
// A shuffled copy of the active mini-game's challenge array, computed once
// per session at launch so repeated play-throughs of the same realm/tier
// don't show the exact same question order every time. Render and the
// answer-click handler both read this single cached copy so their indices
// never drift apart.
let activeChallengeSet = null;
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
      activeChallengeSet = shuffleChallenges(getGameChallenges(requestedGame, kidDifficulty));
    }
  }

  // 1. IF PLAYING AN ADVENTURE MINI-GAME (Phonics, Math, etc.)
  if (activeMiniGame) {
    const challenges = activeChallengeSet || getGameChallenges(activeMiniGame, kidDifficulty);
    const challenge = challenges[currentMiniGameIdx] || challenges[0];

    return `
      <div class="max-w-2xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-5 animate-fade-in select-none">
        
        <!-- Header -->
        <div class="flex items-center justify-between">
          <button id="world-game-exit-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-bold px-4 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95">
            <span class="material-symbols-outlined text-base">arrow_back</span> Return to World Map
          </button>
          <div class="flex items-center gap-2">
            <span class="text-xs font-black uppercase text-[#f39c12]">${activeMiniGame.subject}</span>
            <span class="bg-surface-container-high px-3 py-1 rounded-full text-xs font-bold text-primary border border-primary/30">
              Challenge ${currentMiniGameIdx + 1} / ${challenges.length}
            </span>
          </div>
        </div>

        <!-- Question Arena Card -->
        <div class="bg-[#09141e] rounded-4xl p-6 sm:p-8 border-4 border-surface-container-highest shadow-[0_12px_0_0_#050f18] flex flex-col gap-6 text-center relative overflow-hidden">
          <div class="flex items-center justify-center gap-3">
            <div class="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl shadow-md border-2 border-surface-bright" style="background-color: ${activeMiniGame.color}25; color: ${activeMiniGame.color};">
              <span class="material-symbols-outlined text-3xl">${activeMiniGame.icon}</span>
            </div>
            <div class="flex flex-col text-left">
              <h2 class="font-headline text-xl font-black text-white">${activeMiniGame.title}</h2>
              <p class="text-xs text-slate-300 font-bold">${activeMiniGame.desc}</p>
            </div>
          </div>

          ${activeMiniGame.mode === 'read-along'
            ? `<div class="bg-[#0f2334] rounded-3xl p-6 border-2 border-surface-container-highest shadow-inner">
                ${renderReadAlongPanel(challenge, kidDifficulty)}
              </div>`
            : `
          <div class="bg-[#0f2334] rounded-3xl p-6 border-2 border-surface-container-highest shadow-inner">
            <p class="kid-read font-headline text-xl sm:text-2xl font-black text-primary-container leading-snug">
              ${challenge.question}
            </p>
            ${challenge.visual ? `<div class="mt-4 flex justify-center" data-math-picture>${mathVisualSvg(challenge.visual)}</div>` : ''}
          </div>

          <div class="grid grid-cols-1 gap-3" id="world-mini-game-options">
            ${challenge.options.map((opt, idx) => `
              <button data-opt-idx="${idx}" class="world-game-opt-btn bg-[#162a3b] hover:bg-[#1f384d] text-white font-headline text-base font-black py-4 px-6 rounded-2xl border-2 border-surface-container-highest flex items-center justify-between active:scale-98 transition-all hover:border-primary-container">
                <span class="kid-read text-lg">${opt}</span>
                <span class="w-7 h-7 rounded-full bg-[#09141e] flex items-center justify-center text-xs text-slate-300">${String.fromCharCode(65 + idx)}</span>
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
  if (wp?.sourceType === 'calendar') {
    return `<span class="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-amber-500/15 text-amber-300 border border-amber-400/40">CALENDAR TONIGHT</span>`;
  }
  if (wp?.sourceType === 'custom') {
    return `<span class="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-cyan-500/15 text-cyan-300 border border-cyan-400/40">CUSTOM</span>`;
  }
  return '';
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

      <!-- LEARNING ADVENTURES REALMS SHORTCUT CARDS -->
      <div class="mt-4 bg-[#09141e] rounded-3xl p-5 border-3 border-surface-container-highest shadow-md flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-[#f39c12]">school</span>
            <span class="font-headline font-black text-sm text-white">Pet Learning Mini-Games</span>
          </div>
          <span class="text-[11px] font-bold text-slate-300">Earn +25 Tokens per game!</span>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          ${[...ADVENTURE_GAMES.filter(g => g.gradeAligned), ...ADVENTURE_GAMES.filter(g => !g.gradeAligned).slice(0, 3)].map(g => `
            <button data-launch-game="${g.id}" class="bg-[#0f2334] hover:bg-[#16334a] p-3 rounded-2xl border-2 border-surface-container-highest flex items-center gap-2.5 text-left active:scale-95 transition-all">
              <span class="material-symbols-outlined text-2xl text-primary-container">${g.icon}</span>
              <div class="flex flex-col min-w-0">
                <span class="font-headline text-xs font-black text-white truncate">${g.title}</span>
                <span class="text-[10px] text-slate-400 font-bold">${g.subject}</span>
              </div>
            </button>
          `).join('')}
        </div>
      </div>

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
        
        <canvas id="world-adventure-canvas" class="w-full h-[560px] block cursor-grab active:cursor-grabbing touch-none select-none"></canvas>

        <!-- FLOATING OVERLAY HINTS -->
        <div class="absolute top-4 left-4 pointer-events-none bg-[#09141e]/85 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-surface-container-highest text-xs text-slate-300 font-bold flex items-center gap-2 shadow-sm">
          <span class="text-primary-container animate-pulse">●</span>
          <span>Drag to orbit 360° • Pinch to zoom • Tap landmarks & props!</span>
        </div>

        <!-- BOTTOM TOY-BOX STATS STRIP -->
        <div class="absolute bottom-4 left-4 right-4 bg-[#09141e]/90 backdrop-blur-md p-3 rounded-2xl border-2 border-surface-container-highest flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div class="flex items-center gap-3.5 text-xs font-black flex-wrap">
            <span class="text-primary-container flex items-center gap-1">
              🍎 ${interactions.applesHarvested} Apples
            </span>
            <span class="text-[#00d2d3] flex items-center gap-1">
              🐟 ${interactions.waterfallSplashes} Splashes
            </span>
            <span class="text-[#ffb961] flex items-center gap-1">
              🎵 ${interactions.chimesPlayed} Chimes
            </span>
            <span class="text-white flex items-center gap-1 bg-[#1a3850] px-2.5 py-0.5 rounded-lg border border-primary/40">
              🏰 ${customLandmarks.length} Landmarks
            </span>
          </div>

          <div class="flex items-center gap-2">
            <button id="island-inspect-secrets-btn" class="bg-primary/20 text-primary border border-primary/40 px-3 py-1 rounded-xl text-xs font-black hover:bg-primary/30 active:scale-95 transition-all">
              ★ View 4 Shrines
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

  // 5. Mini-game launcher
  document.querySelectorAll('[data-launch-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gId = btn.getAttribute('data-launch-game');
      const game = ADVENTURE_GAMES.find(g => g.id === gId);
      if (game) {
        Sound.click();
        const kidDiff = store.getState().selectedHero?.gameDifficulty || 'medium';
        activeMiniGame = game;
        currentMiniGameIdx = 0;
        activeChallengeSet = shuffleChallenges(getGameChallenges(game, kidDiff));
        store.notify();
      }
    });
  });

  // Read-Along: the child reads a sentence out loud; the panel calls back when they tap Next.
  if (activeMiniGame?.mode === 'read-along') {
    const kidDiff = store.getState().selectedHero?.gameDifficulty || 'medium';
    const challenges = activeChallengeSet || getGameChallenges(activeMiniGame, kidDiff);
    attachReadAlongPanel({
      challenge: challenges[currentMiniGameIdx] || challenges[0],
      difficulty: kidDiff,
      onPass: () => {
        if (!activeMiniGame) return;
        if (currentMiniGameIdx + 1 < challenges.length) {
          currentMiniGameIdx++;
          store.notify();
          return;
        }
        store.awardWorldMapRewards(25, 20, `world_read_along_${activeMiniGame?.id || 'realm'}`);
        activeMiniGame = null;
        currentMiniGameIdx = 0;
        activeChallengeSet = null;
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
      store.notify();
    });
  }

  document.querySelectorAll('.world-game-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeMiniGame) return;
      const challenges = activeChallengeSet || getGameChallenges(activeMiniGame, store.getState().selectedHero?.gameDifficulty || 'medium');
      const challenge = challenges[currentMiniGameIdx] || challenges[0];
      const optIdx = parseInt(btn.getAttribute('data-opt-idx'), 10);

      if (optIdx === challenge.answer) {
        Sound.correctAnswer();
        confetti({ particleCount: 40, spread: 60, origin: { y: 0.6 } });
        btn.classList.add('bg-emerald-500/20', 'border-emerald-400');
        setTimeout(() => {
          if (currentMiniGameIdx + 1 < challenges.length) {
            currentMiniGameIdx++;
            store.notify();
          } else {
            store.awardWorldMapRewards(25, 20, `world_quiz_${activeMiniGame?.id || 'realm'}`);
            activeMiniGame = null;
            currentMiniGameIdx = 0;
            activeChallengeSet = null;
            store.showReward('Realm Challenge Cleared!', 'You earned +25 Coins & +20 XP!', 25, 10);
          }
        }, 500);
      } else {
        Sound.wrongAnswer();
        btn.classList.add('border-red-500', 'text-red-400', 'animate-shake');
        setTimeout(() => btn.classList.remove('border-red-500', 'text-red-400', 'animate-shake'), 600);
      }
    });
  });
}
