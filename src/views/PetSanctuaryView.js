/**
 * PetSanctuaryView.js
 * 
 * 3D Living Pet Sanctuary & Playpark
 * Unified, kid-friendly companion habitat built with the Adventurous Explorer design system.
 * Zero pink or purple: Emerald Green (#2ecc71), Solar Orange (#f39c12), Amber (#ffb961),
 * Starlight Cyan (#00d2d3), and Midnight Slate (#09141e).
 */

import { store, PET_PRICE_COINS } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { PETS_DATABASE, getPetArchetype, normalizePetArchetype, getPetById, getPetLevelData, calculatePetStatBonus, getDailyRotatingPetCoach, DINO_WORKOUTS } from '../data/petsData.js';
import { PET_GEAR_CATALOG, getGearHaloStyle, getGearItem, getToyGear, calculateActiveGearBuffs } from '../data/petGearStudioData.js';
import {
  EXPEDITION_BIOMES,
  EXPEDITION_DURATIONS,
  calculateExpeditionAffinity,
  previewExpeditionRewards
} from '../data/petExpeditionsData.js';
import { PetSanctuaryCanvas } from '../components/PetSanctuaryCanvas.js';
import { Sound } from '../audio/sfx.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { preserveScrollPosition } from '../utils/scrollPreserve.js';
import { renderIcon } from '../utils/icon.js';
import { buildLabelInName, renderDisclosureButton, renderProgressBar, renderToggleGroup } from '../utils/ariaControls.js';
import { safeConfetti } from '../utils/safeConfetti.js';
import { customPetsForHero, isCustomPet } from '../state/customPets.js';
import {
  sanitizeAvatarUrl,
  formatAssignedHabitLabel
} from '../state/petProfileResolver.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { getViewTitle, resolveRouteEntry } from '../routing/routeManifest.js';
import {
  attachTwoTapConfirm,
  formatPurchaseConfirmLabel,
  SHOP_ARMED_CLASS
} from '../utils/twoTapConfirm.js';

registerModalDismissHandler('sanctuary-drawer', () => {
  if (!store.getPetSanctuaryState?.()?.activeDrawer) return false;
  clearExpeditionInterval();
  store.closeSanctuaryDrawer();
  return true;
});

function isSanctuaryDesktopDockedWardrobe(drawer) {
  if (drawer !== 'wardrobe') return false;
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 1024px)').matches;
  }
  return typeof window.innerWidth === 'number' && window.innerWidth >= 1024;
}

let activeCanvasInstance = null;
let eggCrackTaps = {}; // { [eggId]: tapCount }
let expeditionInterval = null;
let selectedRosterFilter = 'all';
let selectedWardrobeCategory = 'masks';
let selectedExpeditionBiomeId = EXPEDITION_BIOMES[0].id;
let selectedExpeditionDurationMinutes = EXPEDITION_DURATIONS[0].minutes;
let selectedExpeditionSnack = false;
let isMobileMoreOpen = false; // Expandable MORE tray state on mobile care dock

export function resolveSanctuaryBackTarget(previousView) {
  if (typeof previousView !== 'string' || !previousView.trim()) return 'dashboard';
  const entry = resolveRouteEntry(previousView);
  if (!entry || entry.id === 'pet_sanctuary') return 'dashboard';
  return entry.id;
}

export function getSanctuaryBackLabel(previousView) {
  const target = resolveSanctuaryBackTarget(previousView);
  return `Back to ${getViewTitle(target)}`;
}

const EXPEDITION_SNACK_COST = 5;

function clearExpeditionInterval() {
  if (expeditionInterval) {
    clearInterval(expeditionInterval);
    expeditionInterval = null;
  }
}

function safeExpeditionBiomeId(biomeId) {
  return EXPEDITION_BIOMES.some((b) => b.id === biomeId) ? biomeId : EXPEDITION_BIOMES[0].id;
}

function safeExpeditionDurationMinutes(minutes) {
  const num = Number(minutes);
  return EXPEDITION_DURATIONS.some((d) => d.minutes === num) ? num : EXPEDITION_DURATIONS[0].minutes;
}

function formatExpeditionCountdown(remainingMs) {
  const clamped = Math.max(0, Math.floor(safeNumber(remainingMs, 0)));
  const totalSec = Math.floor(clamped / 1000);
  const hours = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${min}m ${sec}s remaining`;
  }
  return `${min}m ${sec}s remaining`;
}

function getHeroActiveExpeditions() {
  const state = store.getState();
  const hero = store.getSelectedHero?.() || state.selectedHero;
  if (Array.isArray(hero?.activeExpeditions) && hero.activeExpeditions.length > 0) {
    return hero.activeExpeditions;
  }
  if (Array.isArray(state.activeExpeditions) && state.activeExpeditions.length > 0) {
    return state.activeExpeditions;
  }
  const sanct = store.getPetSanctuaryState();
  if (sanct?.expedition?.active) {
    const startTime = safeNumber(sanct.expedition.startTime, Date.now());
    const durationMs = Math.max(0, safeNumber(sanct.expedition.durationMs, 15 * 60 * 1000));
    const activePet = store.getActivePet();
    return [{
      id: '',
      petId: sanct.expedition.petId || activePet?.id || '1',
      petName: activePet?.name || 'Your companion',
      biomeId: EXPEDITION_BIOMES[0].id,
      biomeName: EXPEDITION_BIOMES[0].name,
      biomeEmoji: EXPEDITION_BIOMES[0].emoji,
      durationMinutes: Math.max(1, Math.round(durationMs / 60000)),
      startTime,
      endTime: startTime + durationMs,
      snackPacked: false,
      affinityBonus: false
    }];
  }
  return [];
}

const SAFE_PET_KEY_RE = /^[a-z0-9_-]+$/i;
function safePetKey(key) {
  const trimmed = typeof key === 'string' ? key.trim() : '';
  return SAFE_PET_KEY_RE.test(trimmed) ? trimmed : 'rex';
}

// Pet XP, needs and streak counters live in the cloud-synced household
// document, so they can arrive as strings. Coerce them to finite numbers
// before they reach text or a style attribute.
function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const VALID_WARDROBE_CATEGORIES = new Set(['masks', 'capes', 'armor', 'boots']);
function safeWardrobeCategory(cat) {
  const normalized = typeof cat === 'string' ? cat.trim() : '';
  return VALID_WARDROBE_CATEGORIES.has(normalized) ? normalized : 'masks';
}

export function renderPetSanctuaryView() {
  const state = store.getState();
  const activePet = store.getActivePet();
  const archetype = getPetArchetype(activePet);
  const petLevel = store.getPetLevel(activePet.id);
  const petLevelData = getPetLevelData(petLevel);
  const petStatBonus = calculatePetStatBonus(activePet, petLevel);
  const petXp = safeNumber(store.getPetXp(activePet.id));
  const xpNeeded = petLevelData.xpNeededForNext || 100;
  const clampedPetXp = Math.max(0, Math.min(xpNeeded, petXp));
  const trainingXpAriaLabel = `Training XP, Level ${petLevel}`;
  const trainingXpValueText = `${clampedPetXp} of ${xpNeeded} XP`;
  const backLabel = getSanctuaryBackLabel(state.previousView);

  const sanctuaryState = store.getPetSanctuaryState();
  const bondState = store.getPetBondState(activePet.id) || {};
  const bondLevel = Math.max(1, Math.floor(safeNumber(bondState.level, 1)));
  const bondXp = Math.max(0, safeNumber(bondState.currentXp, 0));
  const bondXpNeeded = Math.max(0, safeNumber(bondState.xpNeededForNext, 0));
  const bondMax = bondXpNeeded > 0 ? bondXpNeeded : 100;
  const bondCurrentValue = bondXpNeeded > 0 ? Math.min(bondXpNeeded, bondXp) : 100;
  const bondAriaLabel = `Bond Level ${bondLevel}`;
  const bondValueText = bondXpNeeded > 0
    ? `${bondCurrentValue} of ${bondXpNeeded} Bond XP`
    : 'Max Level';
  const bondXpLabel = bondXpNeeded > 0
    ? `${bondXp}/${bondXpNeeded} XP`
    : 'Max Level';
  const isPearly = store.getPearlyGleamStatus(activePet.id);
  const activeDrawer = sanctuaryState.activeDrawer; // null | 'feed' | 'bath' | 'wardrobe' | 'roster' | 'workout' | 'expedition'
  if (activeDrawer) {
    isMobileMoreOpen = false;
  }
  if (sanctuaryState.wardrobeCategory) {
    selectedWardrobeCategory = safeWardrobeCategory(sanctuaryState.wardrobeCategory);
    delete sanctuaryState.wardrobeCategory;
  }
  const unhatchedEggs = (sanctuaryState.unhatchedEggs || []).filter(
    (e) => !e.targetChildProfile || e.targetChildProfile === 'all' || String(e.targetChildProfile) === String(state.selectedHero?.id)
  );

  // Active Pet Needs (gentle real-time decay applied on top of the last
  // tended values -- never mutates stored progress, just softens the
  // display the longer a pet goes unvisited)
  const rawNeeds = store.getPetNeedsWithDecay(activePet.id) || {};
  const needs = {
    hunger: safeNumber(rawNeeds.hunger, 75),
    hygiene: safeNumber(rawNeeds.hygiene, 80),
    joy: safeNumber(rawNeeds.joy, 85),
    energy: safeNumber(rawNeeds.energy, 90)
  };

  // Unified 4-slot Hero Gear for this pet (string IDs via store.equippedPetGearMap)
  const equippedGear = store.getEquippedPetStudioGear(activePet.id);
  const activePetFallbackAvatar = `assets/pets/${safePetKey(activePet.key)}.webp`;
  const activePetAvatar = safeImageUrl(activePet.avatar, activePetFallbackAvatar);

  return `
    <div class="min-h-[calc(100dvh-4rem)] sm:min-h-screen bg-surface-container-lowest text-on-background flex flex-col font-body select-none pb-safe-24 sm:pb-safe-28 animate-fade-in relative overflow-x-hidden">
      
      <!-- ===================================================================== -->
      <!-- TOP NAVIGATION & STATUS HUD                                           -->
      <!-- ===================================================================== -->
      <header class="w-full bg-surface-container/90 backdrop-blur-md border-b-2 border-surface-container-highest px-4 py-3 sticky top-0 z-30 flex items-center justify-between gap-3 shadow-md">
        
        <!-- Left: Back Button & Active Pet Badge -->
        <div class="flex items-center gap-2.5 min-w-0">
          <button 
            type="button"
            id="sanctuary-back-btn" 
            class="w-11 h-11 shrink-0 rounded-2xl bg-surface hover:bg-surface-bright text-on-surface flex items-center justify-center border-2 border-surface-container-highest active:scale-95 transition-all shadow-xs"
            aria-label="${escapeHtml(backLabel)}"
          >
            ${renderIcon('arrow_back', { className: 'text-xl' })}
          </button>

          <div class="flex items-center gap-2 min-w-0">
            <div class="w-11 h-11 shrink-0 rounded-2xl bg-surface-container-high border-2 border-primary/50 flex items-center justify-center overflow-hidden shadow-inner p-1">
              <img src="${escapeHtml(activePetAvatar)}" alt="${escapeHtml(activePet.name)}" class="w-full h-full object-contain">
            </div>
            <div class="flex flex-col min-w-0">
              <div class="flex items-center gap-1.5">
                <h1 class="font-headline font-black text-sm text-on-surface truncate">${escapeHtml(activePet.name)}</h1>
                <span class="px-2 py-0.5 shrink-0 rounded-full text-[10px] font-black uppercase tracking-wider bg-primary/20 text-primary border border-primary/40">
                  ${archetype.name}
                </span>
              </div>
              <span class="text-[11px] font-bold text-secondary truncate">Level ${petLevel}: ${petLevelData.title} • ${escapeHtml(petStatBonus.label)}</span>
            </div>
          </div>
        </div>

        <!-- Center/Right: Unified Dual Progression Meters (Desktop >= 640px) -->
        <div data-sanctuary-meters="desktop" class="hidden sm:flex items-center gap-2 lg:gap-3 shrink-0">
          <!-- Pet Training XP Meter (Level 1-25) -->
          <div data-sanctuary-meter="training-xp" class="flex items-center gap-2 bg-surface-container-lowest/80 px-3 py-1.5 rounded-2xl border border-surface-container-highest shadow-inner">
            <div class="flex items-center gap-1 text-cyan-300 shrink-0">
              ${renderIcon('bolt', { className: 'text-lg text-cyan-400', filled: true })}
              <span class="font-headline font-black text-xs lg:text-sm whitespace-nowrap">XP Lvl.${petLevel}</span>
            </div>
            ${renderProgressBar({
              value: petXp,
              min: 0,
              max: xpNeeded,
              ariaLabel: trainingXpAriaLabel,
              valueText: trainingXpValueText,
              trackClassName: 'w-16 md:w-20 lg:w-24 h-3 bg-surface-container-high rounded-full overflow-hidden p-0.5 border border-surface-container-highest flex',
              fillClassName: 'h-full bg-linear-to-r from-cyan-400 to-emerald-400 rounded-full transition-all duration-500 shadow-xs'
            })}
            <span class="text-[10px] font-black text-cyan-300 whitespace-nowrap">${petXp}/${xpNeeded} XP</span>
          </div>

          <!-- Pet Bond Level Meter (Level 1-10) -->
          <div data-sanctuary-meter="bond-level" class="flex items-center gap-2 bg-surface-container-lowest/80 px-3 py-1.5 rounded-2xl border border-surface-container-highest shadow-inner">
            <div class="flex items-center gap-1 text-secondary shrink-0">
              ${renderIcon('favorite', { className: 'text-lg text-secondary', filled: true })}
              <span class="font-headline font-black text-xs lg:text-sm whitespace-nowrap">Bond Lv.${bondLevel}</span>
            </div>
            ${renderProgressBar({
              value: bondCurrentValue,
              min: 0,
              max: bondMax,
              ariaLabel: bondAriaLabel,
              valueText: bondValueText,
              trackClassName: 'w-16 md:w-20 lg:w-24 h-3 bg-surface-container-high rounded-full overflow-hidden p-0.5 border border-surface-container-highest flex',
              fillClassName: 'h-full bg-linear-to-r from-secondary-container to-secondary rounded-full transition-all duration-500 shadow-xs'
            })}
            <span class="text-[10px] font-black text-secondary whitespace-nowrap">${bondXpLabel}</span>
          </div>
        </div>
      </header>

      <!-- ===================================================================== -->
      <!-- MOBILE BOND STRIP / DUAL PROGRESSION STRIP (VISIBLE ON PHONES < 640px) -->
      <!-- ===================================================================== -->
      <section aria-label="Pet Progression Meters" data-sanctuary-meters="mobile" class="sm:hidden px-3 pt-2.5 pb-1">
        <div class="bg-surface-container-low rounded-2xl px-3.5 py-2.5 border border-surface-container-highest shadow-md flex flex-col gap-2">
          <!-- Row 1: Training XP Meter (Level 1-25) -->
          <div data-sanctuary-meter="training-xp" class="flex items-center gap-2.5">
            <div class="w-6 h-6 rounded-full bg-cyan-400/15 flex items-center justify-center shrink-0">
              ${renderIcon('bolt', { className: 'text-base text-cyan-300', filled: true })}
            </div>
            <span class="font-headline font-black text-xs text-on-surface w-[68px] shrink-0 whitespace-nowrap">XP Lvl.${petLevel}</span>
            ${renderProgressBar({
              value: petXp,
              min: 0,
              max: xpNeeded,
              ariaLabel: trainingXpAriaLabel,
              valueText: trainingXpValueText,
              trackClassName: 'flex-1 h-2.5 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest',
              fillClassName: 'h-full bg-linear-to-r from-cyan-400 to-emerald-400 rounded-full transition-all duration-500'
            })}
            <span class="text-[11px] font-black text-cyan-300 w-[68px] text-right shrink-0 whitespace-nowrap">${petXp}/${xpNeeded} XP</span>
          </div>

          <!-- Row 2: Bond Level Meter (Level 1-10) -->
          <div data-sanctuary-meter="bond-level" class="flex items-center gap-2.5">
            <div class="w-6 h-6 rounded-full bg-secondary/15 flex items-center justify-center shrink-0">
              ${renderIcon('favorite', { className: 'text-base text-secondary', filled: true })}
            </div>
            <span class="font-headline font-black text-xs text-on-surface w-[68px] shrink-0 whitespace-nowrap">Bond Lv.${bondLevel}</span>
            ${renderProgressBar({
              value: bondCurrentValue,
              min: 0,
              max: bondMax,
              ariaLabel: bondAriaLabel,
              valueText: bondValueText,
              trackClassName: 'flex-1 h-2.5 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest',
              fillClassName: 'h-full bg-linear-to-r from-secondary-container to-secondary rounded-full transition-all duration-500'
            })}
            <span class="text-[11px] font-black text-secondary w-[68px] text-right shrink-0 whitespace-nowrap">${bondXpLabel}</span>
          </div>
        </div>
      </section>

      <!-- ===================================================================== -->
      <!-- MAIN 3D LIVING SANCTUARY HABITAT STAGE                                -->
      <!-- ===================================================================== -->
      <section aria-label="Pet Sanctuary Stage" class="flex-1 relative flex flex-col items-center justify-center min-h-[280px] sm:min-h-[460px] mb-24 sm:mb-0 overflow-hidden transition-all duration-300 ${
        activeDrawer === 'wardrobe' ? 'lg:pr-[400px]' : ''
      }">
        
        <!-- Canvas Viewport Mount -->
        <div 
          id="sanctuary-canvas-mount" 
          class="w-full h-full absolute inset-0 z-0 touch-none flex items-center justify-center"
        >
          <!-- PetSanctuaryCanvas will append canvas here -->
        </div>

        <!-- Floating Status Badges & Quick Action Pills (Top Left) -->
        <div class="absolute top-4 left-4 z-10 flex flex-col gap-2 pointer-events-none">
          ${isPearly ? `
            <div class="pointer-events-auto px-3 py-1.5 rounded-xl bg-surface-container/90 backdrop-blur-md border-2 border-primary text-primary-fixed font-black text-xs flex items-center gap-1.5 shadow-lg animate-bounce">
              ${renderIcon('hotel_class', { className: 'text-sm text-primary' })}
              <span>Pearly Gleam ✨ Active!</span>
            </div>
          ` : ''}

          <!-- Habit Synergy Tag -->
          <div class="pointer-events-auto px-3 py-1 rounded-xl bg-surface-container/80 backdrop-blur-md border border-surface-container-highest text-on-surface text-[11px] font-bold flex items-center gap-1.5 shadow-sm">
            ${renderIcon('verified', { className: 'text-xs text-secondary' })}
            <span>${escapeHtml(activePet.perk || archetype.habitBonus || 'Bravery Boost: +10% Quest XP')}</span>
          </div>
        </div>

        <!-- Floating Quick Pet Controls (Top Right) -->
        <div class="absolute top-4 right-4 z-10 flex flex-col gap-2">
          <!-- Whistle Quick Hop -->
          <button 
            type="button"
            id="quick-whistle-btn" 
            class="w-11 h-11 rounded-2xl bg-surface-container/90 hover:bg-surface-bright text-secondary border-2 border-surface-container-highest active:scale-90 transition-all flex items-center justify-center shadow-lg"
            title="Whistle to Pet!"
            aria-label="Whistle"
          >
            ${renderIcon('sports', { className: 'text-xl' })}
          </button>

          <!-- Belly Tickle Flip -->
          <button 
            type="button"
            id="quick-tickle-btn" 
            class="w-11 h-11 rounded-2xl bg-surface-container/90 hover:bg-surface-bright text-primary border-2 border-surface-container-highest active:scale-90 transition-all flex items-center justify-center shadow-lg"
            title="Tickle Belly Flip!"
            aria-label="Tickle"
          >
            ${renderIcon('sentiment_very_satisfied', { className: 'text-xl' })}
          </button>

          <!-- Head Scratch (+5 Bond XP) -->
          <button
            type="button"
            id="quick-head-scratch-btn"
            class="w-11 h-11 rounded-2xl bg-surface-container/90 hover:bg-surface-bright text-tertiary border-2 border-surface-container-highest active:scale-90 transition-all flex items-center justify-center shadow-lg"
            title="Scratch Head (+5 Bond XP)"
            aria-label="Head Scratch (+5 Bond XP)"
          >
            ${renderIcon('favorite', { className: 'text-xl' })}
          </button>

          <!-- Rotate Companion Left -->
          <button
            type="button"
            id="quick-rotate-left-btn"
            class="w-11 h-11 rounded-2xl bg-surface-container/90 hover:bg-surface-bright text-on-surface border-2 border-surface-container-highest active:scale-90 transition-all flex items-center justify-center shadow-lg"
            title="Rotate Companion Left (Arrow Left)"
            aria-label="Rotate Left"
          >
            ${renderIcon('chevron_left', { className: 'text-xl' })}
          </button>

          <!-- Rotate Companion Right -->
          <button
            type="button"
            id="quick-rotate-right-btn"
            class="w-11 h-11 rounded-2xl bg-surface-container/90 hover:bg-surface-bright text-on-surface border-2 border-surface-container-highest active:scale-90 transition-all flex items-center justify-center shadow-lg"
            title="Rotate Companion Right (Arrow Right)"
            aria-label="Rotate Right"
          >
            ${renderIcon('chevron_right', { className: 'text-xl' })}
          </button>
        </div>

        <!-- =================================================================== -->
        <!-- MAGIC EGG HATCHING POD (IF ANY UNHATCHED EGGS EXIST)                 -->
        <!-- =================================================================== -->
        ${unhatchedEggs.length > 0 ? (() => {
          const egg = unhatchedEggs[0];
          const eggTaps = eggCrackTaps[egg.id] || 0;
          const remaining = 3 - eggTaps;
          const tapsLeftLabel = `${remaining} tap${remaining === 1 ? '' : 's'} left`;
          const eggVisibleLabel = `Mysterious Magic Egg! Tap to crack & hatch (${tapsLeftLabel})`;
          return `
            <button 
              type="button"
              id="magic-egg-pedestal" 
              class="btn-reset absolute z-20 bottom-8 px-6 py-4 rounded-3xl bg-surface-container/95 backdrop-blur-lg border-2 border-tertiary shadow-2xl flex flex-col items-center gap-2 animate-bounce cursor-pointer active:scale-95 transition-all max-w-xs"
              data-egg-id="${escapeHtml(egg.id)}"
              aria-label="${escapeHtml(buildLabelInName(eggVisibleLabel))}"
            >
              <div class="relative w-16 h-20 flex items-center justify-center" aria-hidden="true">
                <span class="text-5xl filter drop-shadow-[0_0_12px_#00d2d3] ${eggTaps > 0 ? 'animate-pulse' : ''}">🥚</span>
                <span class="absolute inset-0 flex items-center justify-center text-xs font-black text-slate-950">
                  ${eggTaps === 1 ? '⚡' : eggTaps === 2 ? '✨⚡' : ''}
                </span>
              </div>
              <div class="text-center">
                <span class="font-headline font-black text-sm text-tertiary-fixed block">Mysterious Magic Egg!</span>
                <span class="text-[11px] font-bold text-on-surface-variant block">Tap to crack &amp; hatch (${tapsLeftLabel})</span>
              </div>
            </button>
          `;
        })() : ''}

        <!-- 3D Turntable Touch Prompt -->
        <div class="absolute bottom-6 sm:bottom-2 left-1/2 -translate-x-1/2 z-10 pointer-events-none text-[10px] font-black tracking-wider uppercase whitespace-nowrap text-on-surface-variant/75 bg-surface-container-lowest/75 px-3 py-1 rounded-full border border-surface-container-highest/50 flex items-center gap-1">
          ${renderIcon('sync', { className: 'text-xs' })}
          <span>Drag, Arrows, or Buttons to Rotate • Tap or Enter/Space to Pet</span>
        </div>
      </section>

      <!-- ===================================================================== -->
      <!-- PERSISTENT MOBILE CARE DOCK (PHONES < 640px, ABOVE BOTTOM NAV)        -->
      <!-- ===================================================================== -->
      <section
        id="sanctuary-mobile-care-dock"
        aria-label="Mobile Pet Care Actions"
        class="sm:hidden fixed left-0 right-0 bottom-[calc(4.75rem+var(--safe-area-bottom,0px))] z-30 px-3 select-none pointer-events-none"
      >
        <div class="pointer-events-auto max-w-md mx-auto bg-surface-container/95 backdrop-blur-md rounded-2xl p-2 border border-surface-container-highest shadow-2xl">
          <!-- Secondary Inline Row (toggled by MORE) -->
          <div
            id="sanctuary-mobile-more-tray"
            class="${isMobileMoreOpen ? 'grid' : 'hidden'} grid-cols-3 gap-2 mb-2"
          >
            ${renderDisclosureButton({
              id: 'mobile-action-roster-btn',
              expanded: activeDrawer === 'roster',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[48px] min-w-[44px] py-2 px-2 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'roster'
                  ? 'bg-primary text-slate-950 border-primary'
                  : 'bg-surface-container-high hover:bg-surface-bright text-primary border-primary/40'
              }`,
              ariaLabel: 'Roster, 24 pet companions',
              content: `${renderIcon('pets', { className: 'text-[20px] leading-none', filled: true })}<span class="tracking-wide leading-none">ROSTER</span>`
            })}

            ${renderDisclosureButton({
              id: 'mobile-action-expedition-btn',
              expanded: activeDrawer === 'expedition',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[48px] min-w-[44px] py-2 px-2 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'expedition'
                  ? 'bg-secondary text-slate-950 border-secondary'
                  : 'bg-surface-container-high hover:bg-surface-bright text-secondary border-secondary/40'
              }`,
              ariaLabel: 'Explore, send on adventure',
              content: `${renderIcon('explore', { className: 'text-[20px] leading-none', filled: true })}<span class="tracking-wide leading-none">EXPLORE</span>`
            })}

            ${renderDisclosureButton({
              id: 'mobile-action-workout-btn',
              expanded: activeDrawer === 'workout',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[48px] min-w-[44px] py-2 px-2 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'workout'
                  ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                  : 'bg-surface-container-high hover:bg-surface-bright text-cyan-300 border-cyan-400/40'
              }`,
              ariaLabel: 'Workout, companion workout',
              content: `${renderIcon('fitness_center', { className: 'text-[20px] leading-none', filled: true })}<span class="tracking-wide leading-none">WORKOUT</span>`
            })}
          </div>

          <!-- Primary 4-Action Dock Row -->
          <div class="grid grid-cols-4 gap-2">
            ${renderDisclosureButton({
              id: 'mobile-action-feed-btn',
              expanded: activeDrawer === 'feed',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[56px] min-w-[44px] py-2 px-1.5 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'feed'
                  ? 'bg-primary text-slate-950 border-primary'
                  : 'bg-surface-container-high hover:bg-surface-bright text-primary border-primary/50'
              }`,
              ariaLabel: 'Feed, pet treats',
              content: `${renderIcon('nutrition', { className: 'text-[22px] leading-none', filled: true })}<span class="tracking-wide leading-none">FEED</span>`
            })}

            ${renderDisclosureButton({
              id: 'mobile-action-bath-btn',
              expanded: activeDrawer === 'bath',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[56px] min-w-[44px] py-2 px-1.5 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'bath'
                  ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                  : 'bg-surface-container-high hover:bg-surface-bright text-cyan-300 border-cyan-400/50'
              }`,
              ariaLabel: 'Bath, scrub in bubble lagoon',
              content: `${renderIcon('bubble_chart', { className: 'text-[22px] leading-none', filled: true })}<span class="tracking-wide leading-none">BATH</span>`
            })}

            ${renderDisclosureButton({
              id: 'mobile-action-wardrobe-btn',
              expanded: activeDrawer === 'wardrobe',
              controls: 'sanctuary-drawer-sheet',
              className: `min-h-[56px] min-w-[44px] py-2 px-1.5 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                activeDrawer === 'wardrobe'
                  ? 'bg-secondary text-slate-950 border-secondary'
                  : 'bg-surface-container-high hover:bg-surface-bright text-secondary border-secondary/50'
              }`,
              ariaLabel: 'Gear, snap-on 3D forged gear',
              content: `${renderIcon('shield', { className: 'text-[22px] leading-none', filled: true })}<span class="tracking-wide leading-none">GEAR</span>`
            })}

            <button
              type="button"
              id="mobile-action-more-btn"
              class="min-h-[56px] min-w-[44px] py-2 px-1.5 rounded-xl font-headline font-black text-[11px] flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 shadow-chunky-sm ${
                isMobileMoreOpen
                  ? 'bg-surface-bright text-on-surface border-primary/60'
                  : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border-outline-variant/60'
              }"
              aria-expanded="${isMobileMoreOpen ? 'true' : 'false'}"
              aria-controls="sanctuary-mobile-more-tray"
              aria-label="More pet care actions"
            >
              ${renderIcon('grid_view', { className: 'text-[22px] leading-none' })}
              <span class="tracking-wide leading-none">MORE</span>
            </button>
          </div>
        </div>
      </section>

      <!-- ===================================================================== -->
      <!-- VERTICAL FLOATING SIDE TOOLBAR (DESKTOP >= 640px LEFT CARE RAIL)      -->
      <!-- ===================================================================== -->
      <aside 
        id="sanctuary-care-toolbar-container"
        class="hidden sm:flex fixed left-5 top-1/2 -translate-y-1/2 z-30 flex-col items-start select-none pointer-events-auto"
        aria-label="Pet Care Actions"
      >
        <!-- Vertical Pill Action Buttons Column -->
        <nav 
          id="sanctuary-care-pills"
          class="flex flex-col gap-2 p-2.5 rounded-3xl bg-surface-container/80 backdrop-blur-xl border-2 border-surface-container-highest shadow-2xl transition-all duration-300"
        >
          <!-- 1. FEED TREAT -->
          ${renderDisclosureButton({
            id: 'action-feed-btn',
            expanded: activeDrawer === 'feed',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'feed'
                ? 'bg-primary text-slate-950 border-[#1b7a43] ring-2 ring-primary/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-primary'
            }`,
            ariaLabel: 'Feed, pet treats',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">🍎</span><span class="tracking-wide font-headline font-black">FEED</span>'
          })}

          <!-- 2. BUBBLE BATH -->
          ${renderDisclosureButton({
            id: 'action-bath-btn',
            expanded: activeDrawer === 'bath',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'bath'
                ? 'bg-tertiary text-slate-950 border-[#007b83] ring-2 ring-tertiary/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-tertiary'
            }`,
            ariaLabel: 'Bath, scrub in bubble lagoon',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">🫧</span><span class="tracking-wide font-headline font-black">BATH</span>'
          })}

          <!-- 3. HERO WARDROBE -->
          ${renderDisclosureButton({
            id: 'action-wardrobe-btn',
            expanded: activeDrawer === 'wardrobe',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'wardrobe'
                ? 'bg-secondary text-slate-950 border-[#b26a00] ring-2 ring-secondary/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-secondary'
            }`,
            ariaLabel: 'Gear, snap-on 3D forged gear',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">🪞</span><span class="tracking-wide font-headline font-black">GEAR</span>'
          })}

          <!-- 4. 24 PET COMPANIONS ROSTER -->
          ${renderDisclosureButton({
            id: 'action-roster-dock-btn',
            expanded: activeDrawer === 'roster',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'roster'
                ? 'bg-linear-to-r from-secondary to-primary text-slate-950 border-[#1b7a43] ring-2 ring-primary/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-primary'
            }`,
            ariaLabel: 'Roster, 24 pet companions',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">🐾</span><span class="tracking-wide font-headline font-black">ROSTER</span>'
          })}

          <!-- 5. EXPEDITION -->
          ${renderDisclosureButton({
            id: 'action-expedition-btn',
            expanded: activeDrawer === 'expedition',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'expedition'
                ? 'bg-amber-400 text-slate-950 border-[#b7791f] ring-2 ring-amber-400/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-amber-300'
            }`,
            ariaLabel: 'Explore, send on adventure',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">🏕️</span><span class="tracking-wide font-headline font-black">EXPLORE</span>'
          })}

          <!-- 6. WORKOUT -->
          ${renderDisclosureButton({
            id: 'action-workout-btn',
            expanded: activeDrawer === 'workout',
            controls: 'sanctuary-drawer-sheet',
            className: `sanctuary-dock-btn h-11 sm:h-12 px-3 sm:px-4 rounded-2xl font-headline font-black text-xs sm:text-sm flex items-center gap-2.5 transition-all active:scale-95 border-b-3 shadow-md ${
              activeDrawer === 'workout'
                ? 'bg-cyan-400 text-slate-950 border-[#007b83] ring-2 ring-cyan-400/60 scale-105'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest hover:text-cyan-300'
            }`,
            ariaLabel: 'Workout, companion workout',
            content: '<span class="text-xl sm:text-2xl leading-none" aria-hidden="true">💪</span><span class="tracking-wide font-headline font-black">WORKOUT</span>'
          })}
        </nav>
      </aside>

      <!-- ===================================================================== -->
      <!-- SLIDE-OUT TACTILE DRAWER PANELS                                       -->
      <!-- ===================================================================== -->
      ${renderActiveDrawer(activeDrawer, activePet, archetype, needs, petLevel, petLevelData, petStatBonus, bondState, equippedGear)}
    </div>
  `;
}

function renderActiveDrawer(drawer, activePet, archetype, needs, petLevel, petLevelData, petStatBonus, bondState, equippedGear) {
  if (!drawer) return '';

  const isDockedWardrobe = drawer === 'wardrobe';
  const isModalSheet = !isSanctuaryDesktopDockedWardrobe(drawer);
  const sheetA11yAttrs = isModalSheet
    ? modalDialogAttrs('sanctuary-drawer', 'sanctuary-drawer-title')
    : 'role="region" aria-labelledby="sanctuary-drawer-title"';

  return `
    <div ${isModalSheet ? 'data-modal-backdrop' : ''}>
    <!-- Drawer Overlay Backdrop (hidden on desktop when wardrobe is docked so the 3D pet stays live & interactive) -->
    <div id="drawer-backdrop" class="fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-xs animate-fade-in ${isDockedWardrobe ? 'lg:hidden' : ''}"></div>

    <!-- Drawer Content Sheet -->
    <div 
      id="sanctuary-drawer-sheet" 
      data-drawer="${drawer}"
      ${sheetA11yAttrs}
      class="${
        isDockedWardrobe
          ? 'fixed bottom-0 left-0 right-0 z-50 max-h-[82vh] bg-surface-container/95 backdrop-blur-md border-t-4 border-surface-container-highest rounded-t-3xl shadow-2xl overflow-y-auto pb-safe-8 px-safe animate-slide-up flex flex-col max-w-2xl mx-auto lg:top-[152px] lg:bottom-24 lg:right-5 lg:left-auto lg:w-[380px] lg:max-w-[34vw] lg:max-h-none lg:rounded-3xl lg:border-2 lg:border-surface-container-highest lg:mx-0 lg:px-0 lg:pb-4'
          : 'fixed bottom-0 left-0 right-0 z-50 max-h-[82vh] bg-surface-container border-t-4 border-surface-container-highest rounded-t-3xl shadow-2xl overflow-y-auto pb-safe-8 px-safe animate-slide-up flex flex-col max-w-2xl mx-auto'
      }"
    >
      <!-- Top Grip Handle & Close Button -->
      <div class="sticky top-0 bg-surface-container/95 backdrop-blur-md px-5 py-3 border-b border-surface-container-highest flex items-center justify-between z-10">
        <div class="w-12 h-1.5 bg-surface-container-highest rounded-full mx-auto absolute left-1/2 -translate-x-1/2 top-2 ${isDockedWardrobe ? 'lg:hidden' : ''}"></div>
        
        <div class="flex items-center gap-2 mt-1 lg:mt-0">
          <span class="text-xl">
            ${drawer === 'feed' ? '🍎' : drawer === 'expedition' ? '🏕️' : drawer === 'workout' ? '💪' : drawer === 'bath' ? '🫧' : drawer === 'wardrobe' ? '🪞' : '🐾'}
          </span>
          <div>
            <h3 id="sanctuary-drawer-title" class="font-headline font-black text-base text-on-surface uppercase tracking-wide leading-tight">
              ${drawer === 'feed' ? 'Snack Shelf' : drawer === 'expedition' ? 'Adventure Expedition' : drawer === 'workout' ? 'Companion Hero Workout' : drawer === 'bath' ? 'Bubble Spa Lagoon' : drawer === 'wardrobe' ? 'Hero Gear Wardrobe' : `${getSanctuaryRosterPets().length} Pet Companion Roster`}
            </h3>
            ${isDockedWardrobe ? `<p class="text-[11px] font-bold text-on-surface-variant">${escapeHtml(activePet.name)} • 4 Slots</p>` : ''}
          </div>
        </div>

        <button 
          id="drawer-close-btn" 
          class="w-11 h-11 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface flex items-center justify-center border border-surface-container-highest active:scale-95 transition-all"
          aria-label="Close drawer"
        >
          ${renderIcon('close', { className: 'text-base' })}
        </button>
      </div>

      <!-- Drawer Body Content -->
      <div class="${isDockedWardrobe ? 'p-4 flex flex-col gap-4' : 'p-6 flex flex-col gap-6'}">
        ${
          drawer === 'feed' ? renderFeedDrawer(activePet, needs) :
          drawer === 'expedition' ? renderExpeditionDrawer(activePet) :
          drawer === 'workout' ? renderWorkoutDrawer(activePet) :
          drawer === 'bath' ? renderBathDrawer(activePet, needs) :
          drawer === 'wardrobe' ? renderWardrobeDrawer(activePet, equippedGear) :
          renderRosterDrawer(activePet)
        }
      </div>
    </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// DRAWER 1: FEED TREAT DRAWER
// -----------------------------------------------------------------------------
function renderFeedDrawer(pet, needs) {
  return `
    <div class="flex flex-col gap-5">
      <!-- Pet Hunger & Joy Status -->
      <div class="grid grid-cols-2 gap-3 bg-surface-container-lowest p-4 rounded-2xl border border-surface-container-highest">
        <div>
          <div class="flex items-center justify-between text-xs font-black text-on-surface mb-1">
            <span>Hunger Tummy</span>
            <span class="text-secondary">${needs.hunger}%</span>
          </div>
          ${renderProgressBar({
            value: needs.hunger,
            min: 0,
            max: 100,
            ariaLabel: 'Hunger Tummy',
            trackClassName: 'w-full h-3 bg-surface-container-high rounded-full overflow-hidden p-0.5 border border-surface-container-highest',
            fillClassName: 'h-full bg-secondary rounded-full transition-all'
          })}
        </div>
        <div>
          <div class="flex items-center justify-between text-xs font-black text-on-surface mb-1">
            <span>Playful Joy</span>
            <span class="text-primary">${needs.joy}%</span>
          </div>
          ${renderProgressBar({
            value: needs.joy,
            min: 0,
            max: 100,
            ariaLabel: 'Playful Joy',
            trackClassName: 'w-full h-3 bg-surface-container-high rounded-full overflow-hidden p-0.5 border border-surface-container-highest',
            fillClassName: 'h-full bg-primary rounded-full transition-all'
          })}
        </div>
      </div>

      <!-- Treat Snacks Shelf Grid -->
      <div>
        <span class="text-xs font-black uppercase text-on-surface-variant tracking-wider block mb-3">Choose a snack to feed ${escapeHtml(pet.name)}:</span>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          ${(() => {
            const heroCoins = Math.max(0, safeNumber(store.getState().selectedHero?.coins));
            return store.getAllFeedableTreats().map(treat => {
              const stock = store.getTreatStock(treat.id);
              const treatCost = Math.max(0, safeNumber(treat.costCoins));
              const isFree = treatCost <= 0;
              const outOfStock = !isFree && stock <= 0;
              const canAffordTreat = heroCoins >= treatCost;
              const treatShortage = Math.max(0, treatCost - heroCoins);
              const maxServings = safeNumber(treat.maxServings || treat.quantityPerPurchase, 3) || 3;
              const servingsLabel = (treat.usageType === 'multi_use' || treat.quantityPerPurchase > 1)
                ? `${stock}/${maxServings} Servings`
                : `${stock} left`;
              const authorBadge = (treat.isParentCrafted || treat.isCustomAI)
                ? `<span class="text-[9px] font-black text-amber-300 bg-amber-950/70 px-1.5 py-0.5 rounded border border-amber-600/50 mt-1 truncate max-w-full">⭐ ${escapeHtml(treat.craftedBy || 'Mom & Dad')}</span>`
                : '';
              return `
              <div class="flex flex-col gap-1.5">
                <button
                  type="button"
                  ${outOfStock && !canAffordTreat ? 'disabled' : ''}
                  class="${outOfStock ? 'buy-treat-pack-btn' : 'feed-treat-btn'} w-full flex-1 flex flex-col items-center text-center p-3.5 rounded-2xl ${
                    outOfStock
                      ? (canAffordTreat
                        ? 'bg-amber-950/40 border-amber-500/40 hover:bg-amber-950/60'
                        : 'btn-disabled-surface border-surface-container-highest')
                      : 'bg-surface-container-high hover:bg-surface-bright border-surface-container-highest'
                  } border-2 active:scale-95 transition-all shadow-sm group"
                  data-treat-id="${escapeHtml(treat.id)}"
                  ${outOfStock ? `data-cost-coins="${treatCost}"` : ''}
                >
                  <span class="text-3xl sm:text-4xl group-hover:scale-110 transition-transform ${outOfStock ? 'grayscale opacity-60' : ''}">${outOfStock ? '🔒' : escapeHtml(treat.emoji)}</span>
                  <span class="font-headline font-black text-xs text-on-surface mt-2">${escapeHtml(treat.name)}</span>
                  ${
                    outOfStock
                      ? (canAffordTreat
                        ? `<span data-confirm-label class="text-[10px] font-black text-amber-400 mt-0.5">🪙 Buy Pack: ${escapeHtml(treatCost)}</span>`
                        : `<span class="text-[10px] font-black text-on-surface-variant mt-0.5">Need ${treatShortage} more 🪙</span>`)
                      : `<span class="text-[10px] font-bold text-secondary mt-0.5">+${escapeHtml(treat.hungerFill || treat.hunger || 25)} Hunger</span>
                         <span class="text-[10px] font-black text-primary">${isFree ? 'Always Free' : servingsLabel}</span>`
                  }
                  ${authorBadge}
                </button>
              </div>
            `;
            }).join('');
          })()}
        </div>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// DRAWER 2: BUBBLE BATH DRAWER
// -----------------------------------------------------------------------------
function renderBathDrawer(pet, needs) {
  return `
    <div class="flex flex-col gap-5 text-center">
      <!-- Pet Hygiene Meter -->
      <div class="bg-surface-container-lowest p-4 rounded-2xl border border-surface-container-highest">
        <div class="flex items-center justify-between text-xs font-black text-on-surface mb-1.5">
          <span class="flex items-center gap-1 text-tertiary">
            ${renderIcon('soap', { className: 'text-sm' })}
            <span>Cleanliness Level</span>
          </span>
          <span class="text-tertiary font-black">${needs.hygiene}%</span>
        </div>
        ${renderProgressBar({
          value: needs.hygiene,
          min: 0,
          max: 100,
          ariaLabel: 'Cleanliness Level',
          trackClassName: 'w-full h-4 bg-surface-container-high rounded-full overflow-hidden p-0.5 border border-surface-container-highest',
          fillClassName: 'h-full bg-linear-to-r from-tertiary to-primary rounded-full transition-all'
        })}
      </div>

      <!-- Scrubbing Action Button -->
      <div class="flex flex-col items-center gap-3">
        <button 
          id="scrub-sponge-btn"
          class="w-full sm:w-80 py-4 px-6 rounded-2xl bg-tertiary hover:bg-tertiary-fixed text-slate-950 font-headline font-black text-sm flex items-center justify-center gap-2 border-b-4 border-[#007b83] active:translate-y-1 active:border-b-0 transition-all shadow-lg"
        >
          <span class="text-2xl">🫧</span>
          <span>SCRUB WITH SPONGE (+25% HYGIENE)</span>
        </button>

        <p class="text-xs text-on-surface-variant font-bold max-w-sm">
          Scrub away muddy spots from outdoor expeditions! Keeps your companion sparkling with a soothing starlight sheen.
        </p>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// DRAWER 3: HERO WARDROBE DRAWER (4 CATEGORIES: MASKS, CAPES, ARMOR, BOOTS)
// -----------------------------------------------------------------------------
const gearPicture = (item) => (item.assetUrl
  ? `<img src="${escapeHtml(safeImageUrl(item.assetUrl))}" alt="" loading="lazy" class="w-full h-full object-contain p-0.5" />`
  : '');

function renderWardrobeDrawer(pet, equippedGear) {
  const categories = [
    { id: 'masks', name: 'Masks', icon: 'masks', legacyKey: 'head' },
    { id: 'capes', name: 'Capes', icon: 'blind', legacyKey: 'back' },
    { id: 'armor', name: 'Armor', icon: 'shield', legacyKey: 'chest' },
    { id: 'boots', name: 'Boots', icon: 'footprint', legacyKey: 'feet' }
  ];

  const activeCategory = safeWardrobeCategory(selectedWardrobeCategory);
  const availableItems = [...(PET_GEAR_CATALOG[activeCategory] || []), ...getToyGear(activeCategory).filter((item) => store.isGearOwned(item))];
  const buffs = calculateActiveGearBuffs(equippedGear);

  return `
    <div class="flex flex-col gap-3.5">
      <!-- 4 Squircle Gear Spotlight Pedestals (Masks, Capes, Armor, Boots) -->
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5">
        ${categories.map(cat => {
          const equipped = equippedGear[cat.id] || equippedGear[cat.legacyKey];
          const hasItem = Boolean(equipped);
          const itemData = hasItem ? ((typeof equipped === 'object' && equipped.level) ? equipped : (getGearItem(cat.id, equipped.id || equipped) || { name: equipped.name || equipped, level: 1 })) : null;
          const halo = hasItem ? getGearHaloStyle(itemData.level || 1) : null;

          return `
            <div class="relative flex flex-col justify-between p-2.5 rounded-2xl bg-surface-container-lowest border-2 ${
              hasItem ? `${halo.border} ${halo.haloShadow}` : 'border-dashed border-surface-container-highest'
            } transition-all min-h-[92px]">
              <div class="flex items-center justify-between gap-1">
                <span class="text-[10px] font-black uppercase tracking-wider text-on-surface-variant flex items-center gap-1">
                  ${renderIcon(cat.icon, { className: 'text-xs' })}
                  <span>${cat.name}</span>
                </span>
                ${hasItem ? `
                  <span class="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase ${halo.text} bg-slate-950 border ${halo.border}">
                    L${escapeHtml(itemData.level || 1)}
                  </span>
                ` : ''}
              </div>

              <div class="flex items-center gap-2 my-1.5 min-w-0">
                <div class="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${
                  hasItem ? `${halo.bg} border ${halo.border}` : 'bg-surface-container border border-surface-container-highest/60'
                }">
                  ${hasItem ? `
                    ${gearPicture(itemData) || renderIcon(itemData.icon || cat.icon, { className: `text-lg ${halo.text}` })}
                  ` : `
                    ${renderIcon('add', { className: 'text-lg text-on-surface-variant/40' })}
                  `}
                </div>
                <div class="flex flex-col min-w-0">
                  <span class="font-headline font-black text-xs text-on-surface truncate">
                    ${hasItem ? escapeHtml(itemData.name || 'Equipped') : '+ Add'}
                  </span>
                  ${hasItem && itemData.statBonusLabel ? `
                    <span class="text-[9px] font-bold text-emerald-400 truncate">${escapeHtml(itemData.statBonusLabel)}</span>
                  ` : ''}
                </div>
              </div>

              ${hasItem ? `
                <button 
                  class="wardrobe-unequip-btn w-full py-1 rounded-lg bg-surface-container hover:bg-rose-500/20 text-rose-300 border border-surface-container-highest hover:border-rose-400/60 font-black text-[10px] active:scale-95 transition-all"
                  data-category="${cat.id}"
                >
                  Unequip
                </button>
              ` : `
                <button 
                  class="wardrobe-category-tab w-full py-1 rounded-lg bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-black text-[10px] active:scale-95 transition-all"
                  data-category="${cat.id}"
                >
                  Browse
                </button>
              `}
            </div>
          `;
        }).join('')}
      </div>

      <!-- Active Gear Buffs Banner -->
      ${buffs.activeBuffLabels.length > 0 ? `
        <div class="p-3 rounded-2xl bg-surface-container-lowest border border-primary/40 flex items-center gap-2">
          ${renderIcon('hotel_class', { className: 'text-primary text-base' })}
          <span class="text-xs font-black text-on-surface">Active Set Bonus:</span>
          <div class="flex flex-wrap gap-1.5">
            ${buffs.activeBuffLabels.map(l => `
              <span class="px-2 py-0.5 rounded-lg bg-primary/20 text-primary-fixed border border-primary/40 text-[10px] font-black">${escapeHtml(l)}</span>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <!-- Category Filter Tabs -->
      <div class="flex flex-col gap-3">
        ${renderToggleGroup({
          className: 'flex items-center gap-1.5 p-1 bg-surface-container-lowest rounded-2xl border border-surface-container-highest',
          ariaLabel: 'Wardrobe gear categories',
          items: categories.map((cat) => ({
            pressed: activeCategory === cat.id,
            className: `wardrobe-category-tab flex-1 min-h-[44px] py-2 px-2 rounded-xl font-headline font-black text-xs flex items-center justify-center gap-1 transition-all ${
              activeCategory === cat.id
                ? 'bg-secondary text-slate-950 shadow-md'
                : 'text-on-surface-variant hover:text-on-surface'
            }`,
            dataAttrs: { 'data-category': cat.id },
            content: `${renderIcon(cat.icon, { className: 'text-sm' })}<span>${cat.name}</span>`
          }))
        })}

        <!-- Available Gear Items Grid -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5 max-h-[36vh] lg:max-h-none overflow-y-auto pr-1">
          ${(() => {
            const heroCoins = Math.max(0, safeNumber(store.getState().selectedHero?.coins));
            return availableItems.map(item => {
              const currentlyEquipped = equippedGear[activeCategory] || equippedGear[categories.find(c => c.id === activeCategory)?.legacyKey];
              const isEquipped = currentlyEquipped && (currentlyEquipped.id === item.id || currentlyEquipped === item.id);
              const halo = getGearHaloStyle(item.level || 1);
              const isOwned = store.isGearOwned(item);
              const price = Math.max(0, safeNumber(store.getGearPrice(item)));
              const canAfford = heroCoins >= price;
              const coinsNeeded = Math.max(0, price - heroCoins);

              return `
                <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 flex items-center justify-between gap-3 flex-wrap transition-all ${
                  isEquipped ? `${halo.border} ${halo.bg} shadow-md` : !isOwned ? 'border-surface-container-highest opacity-80' : 'border-surface-container-highest hover:border-primary/50'
                }">
                  <div class="flex items-center gap-3 min-w-0 flex-1">
                    <div class="w-12 h-12 rounded-2xl shrink-0 flex items-center justify-center ${halo.bg} border-2 ${halo.border} ${halo.haloShadow}">
                      ${(isOwned && gearPicture(item)) || renderIcon(!isOwned ? 'lock' : (item.icon || 'shield'), { className: `text-xl ${halo.text}` })}
                    </div>
                    <div class="flex flex-col min-w-0">
                      <div class="flex items-center gap-1.5">
                        <span class="font-headline font-black text-xs text-on-surface truncate">${escapeHtml(item.name)}</span>
                        <span class="px-1.5 py-0.2 rounded-md text-[9px] font-black uppercase ${halo.text} bg-slate-950 border ${halo.border}">
                          ${escapeHtml(item.levelLabel || `Lv.${item.level}`)}
                        </span>
                      </div>
                      <span class="text-[10px] text-on-surface-variant truncate">${escapeHtml(item.desc)}</span>
                      <span class="text-[10px] font-black text-emerald-400 mt-0.5">${escapeHtml(item.statBonusLabel)}</span>
                    </div>
                  </div>

                  <div class="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                  ${!isOwned ? (
                    canAfford ? `
                      <button
                        type="button"
                        class="buy-wardrobe-gear-btn min-h-[44px] px-3 py-2 rounded-xl font-headline font-black text-xs shrink-0 active:scale-95 transition-all bg-amber-500 text-slate-950 border-b-2 border-amber-700 hover:brightness-110 shadow-xs"
                        data-category="${escapeHtml(activeCategory)}"
                        data-gear-id="${escapeHtml(item.id)}"
                        data-cost-coins="${price}"
                      >
                        🪙 ${price}
                      </button>
                    ` : `
                      <button
                        type="button"
                        disabled
                        class="buy-wardrobe-gear-btn btn-disabled-surface min-h-[44px] px-3 py-2 rounded-xl font-headline font-black text-xs shrink-0"
                        data-category="${escapeHtml(activeCategory)}"
                        data-gear-id="${escapeHtml(item.id)}"
                        data-cost-coins="${price}"
                      >
                        Need ${coinsNeeded} more 🪙
                      </button>
                    `
                  ) : `
                    <button
                      type="button"
                      class="${isEquipped ? 'wardrobe-unequip-btn' : 'wardrobe-equip-btn'} min-h-[44px] px-3 py-2 rounded-xl font-headline font-black text-xs shrink-0 active:scale-95 transition-all ${
                        isEquipped
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                          : 'bg-primary text-slate-950 border-b-2 border-[#1b7a43] hover:bg-emerald-400 shadow-xs'
                      }"
                      data-category="${escapeHtml(activeCategory)}"
                      data-gear-id="${escapeHtml(item.id)}"
                    >
                      ${isEquipped ? 'UNEQUIP' : 'EQUIP'}
                    </button>
                  `}
                  </div>
                </div>
              `;
            }).join('');
          })()}
        </div>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// DRAWER: EXPEDITION (ADVENTURE)
// -----------------------------------------------------------------------------
function renderExpeditionDrawer(pet) {
  const state = store.getState();
  const hero = store.getSelectedHero?.() || state.selectedHero || {};
  const heroLevel = Math.max(1, Math.floor(safeNumber(hero.level, 1)));
  const maxSlots = heroLevel >= 3 ? 2 : 1;
  const heroCoins = Math.max(0, Math.floor(safeNumber(hero.coins, 0)));
  const activeExpeditions = getHeroActiveExpeditions();
  const now = Date.now();

  const biomeId = safeExpeditionBiomeId(selectedExpeditionBiomeId);
  const durationMinutes = safeExpeditionDurationMinutes(selectedExpeditionDurationMinutes);
  const canAffordSnack = heroCoins >= EXPEDITION_SNACK_COST;
  const effectiveSnackPacked = Boolean(selectedExpeditionSnack && canAffordSnack);
  const preview = previewExpeditionRewards(pet, biomeId, durationMinutes, effectiveSnackPacked);

  const isActivePetExploring = activeExpeditions.some((e) => String(e.petId) === String(pet.id));
  const hasOpenSlot = activeExpeditions.length < maxSlots;

  let firstClaimBtnAssigned = false;

  const activeSectionHtml = activeExpeditions.length > 0 ? `
    <div class="flex flex-col gap-3">
      <div class="flex items-center justify-between">
        <span class="text-xs font-black uppercase text-on-surface-variant tracking-wider">
          Active Expeditions (${activeExpeditions.length}/${maxSlots})
        </span>
        <span class="text-[11px] font-bold text-amber-300">
          ${maxSlots > 1 ? 'Level 3+ Multi-Slot Active' : '1 Slot Active'}
        </span>
      </div>

      <div class="flex flex-col gap-2.5">
        ${activeExpeditions.map((exp) => {
          const endTime = safeNumber(exp.endTime, now);
          const remaining = Math.max(0, endTime - now);
          const isComplete = remaining <= 0;
          const expPetName = escapeHtml(exp.petName || pet.name || 'Your companion');
          const expBiomeName = escapeHtml(exp.biomeName || EXPEDITION_BIOMES[0].name);
          const expBiomeEmoji = escapeHtml(exp.biomeEmoji || EXPEDITION_BIOMES[0].emoji);
          const expDuration = safeNumber(exp.durationMinutes, 15);
          const expIdAttr = escapeHtml(exp.id || '');
          const assignLegacyId = isComplete && !firstClaimBtnAssigned;
          if (assignLegacyId) firstClaimBtnAssigned = true;

          return `
            <div class="p-3.5 rounded-2xl bg-surface-container-lowest border-2 ${isComplete ? 'border-emerald-500/60' : 'border-amber-500/40'} flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="text-2xl shrink-0" aria-hidden="true">${expBiomeEmoji}</span>
                  <div class="flex flex-col min-w-0">
                    <span class="font-headline font-black text-sm text-on-surface truncate">${expPetName}</span>
                    <span class="text-xs font-bold text-on-surface-variant truncate">${expBiomeName} • ${expDuration}m</span>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                  ${exp.affinityBonus ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">✨ +35%</span>' : ''}
                  ${exp.snackPacked ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/40">🍎 +20%</span>' : ''}
                </div>
              </div>

              ${isComplete ? `
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-surface-container-highest">
                  <span class="text-xs font-black text-emerald-400 flex items-center gap-1.5">
                    <span aria-hidden="true">🏆</span>
                    <span>Expedition Complete! Ready to claim</span>
                  </span>
                  <button
                    type="button"
                    ${assignLegacyId ? 'id="claim-expedition-btn"' : ''}
                    class="claim-expedition-btn min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-headline font-black py-2.5 px-5 rounded-xl text-xs shadow-lg active:scale-95 transition-all shrink-0"
                    data-expedition-id="${expIdAttr}"
                  >
                    Claim Rewards 🎁
                  </button>
                </div>
              ` : `
                <div class="flex items-center justify-between gap-2 pt-1 border-t border-surface-container-highest">
                  <span class="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <span aria-hidden="true">🏕️</span>
                    <span>Exploring...</span>
                  </span>
                  <span
                    class="expedition-countdown-display text-sm font-mono font-black text-white"
                    data-expedition-id="${expIdAttr}"
                    data-end-time="${endTime}"
                  >${formatExpeditionCountdown(remaining)}</span>
                </div>
              `}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  ` : '';

  let dispatchSectionHtml;
  if (!hasOpenSlot) {
    dispatchSectionHtml = `
      <div class="p-3.5 rounded-2xl bg-surface-container-lowest border border-surface-container-highest text-center text-xs font-bold text-on-surface-variant">
        ${maxSlots >= 2
          ? 'All 2 expedition slots are active! Complete a chore for a 15-minute Turbo Boost.'
          : '1/1 Expedition slot active. Reach Hero Level 3 to unlock a 2nd concurrent expedition slot!'}
      </div>
    `;
  } else if (isActivePetExploring) {
    dispatchSectionHtml = `
      <div class="p-4 rounded-2xl bg-surface-container-lowest border-2 border-tertiary/40 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
        <div class="flex flex-col gap-0.5">
          <span class="font-headline font-black text-sm text-on-surface">${escapeHtml(pet.name)} is already exploring!</span>
          <span class="text-xs text-on-surface-variant">You have an open expedition slot (${activeExpeditions.length}/${maxSlots}). Pick another companion to send out!</span>
        </div>
        <button
          type="button"
          id="expedition-switch-pet-btn"
          class="min-h-[44px] px-4 py-2.5 rounded-xl bg-tertiary hover:brightness-110 text-slate-950 font-headline font-black text-xs shrink-0 active:scale-95 transition-all"
        >
          Switch Pet 🐾
        </button>
      </div>
    `;
  } else {
    dispatchSectionHtml = `
      <div class="flex flex-col gap-4">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-black uppercase text-on-surface-variant tracking-wider">
            1. Choose Biome for ${escapeHtml(pet.name)}
          </span>
          <span class="text-[11px] font-bold text-on-surface-variant">
            Slots: ${activeExpeditions.length}/${maxSlots}
          </span>
        </div>

        <!-- Biome Selection Grid (4 Biomes) -->
        <div class="grid grid-cols-2 gap-2.5">
          ${EXPEDITION_BIOMES.map((biome) => {
            const isSelected = biome.id === biomeId;
            const affinity = calculateExpeditionAffinity(pet, biome.id);
            return `
              <button
                type="button"
                class="expedition-biome-btn min-h-[88px] p-3 rounded-2xl text-left flex flex-col justify-between gap-1.5 border-2 transition-all active:scale-95 bg-linear-to-br ${biome.gradient} ${
                  isSelected
                    ? `${biome.accentBorder} ring-2 ring-amber-400/70 shadow-lg`
                    : 'border-surface-container-highest hover:border-amber-400/40 opacity-90'
                }"
                data-biome-id="${escapeHtml(biome.id)}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
              >
                <div class="flex items-start justify-between gap-1.5">
                  <span class="text-2xl leading-none" aria-hidden="true">${escapeHtml(biome.emoji)}</span>
                  ${affinity.hasAffinity ? `
                    <span class="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wide bg-emerald-500/25 text-emerald-300 border border-emerald-400/50 leading-tight">
                      ✨ +35% Affinity
                    </span>
                  ` : ''}
                </div>
                <div class="flex flex-col min-w-0">
                  <span class="font-headline font-black text-xs text-on-surface leading-snug">${escapeHtml(biome.name)}</span>
                  <span class="text-[10px] font-bold text-on-surface-variant truncate">${escapeHtml(biome.title)}</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Duration Picker (3 Durations) -->
        <div class="flex flex-col gap-2">
          <span class="text-xs font-black uppercase text-on-surface-variant tracking-wider">
            2. Choose Duration
          </span>
          <div class="grid grid-cols-3 gap-2">
            ${EXPEDITION_DURATIONS.map((dur) => {
              const isSelected = dur.minutes === durationMinutes;
              return `
                <button
                  type="button"
                  class="expedition-duration-btn min-h-[64px] p-2.5 rounded-2xl flex flex-col items-center justify-center text-center gap-0.5 border-2 transition-all active:scale-95 ${
                    isSelected
                      ? 'bg-amber-500/20 border-amber-400 text-on-surface ring-2 ring-amber-400/50 shadow-md'
                      : 'bg-surface-container-lowest border-surface-container-highest text-on-surface-variant hover:border-amber-400/40'
                  }"
                  data-duration-minutes="${dur.minutes}"
                  aria-pressed="${isSelected ? 'true' : 'false'}"
                >
                  <span class="text-lg leading-none" aria-hidden="true">${escapeHtml(dur.emoji)}</span>
                  <span class="font-headline font-black text-xs text-on-surface">${dur.minutes}m</span>
                  <span class="text-[10px] font-bold text-on-surface-variant leading-tight line-clamp-1">${escapeHtml(dur.label)}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Snack Boost Toggle (5 Coins) -->
        <button
          type="button"
          id="expedition-snack-toggle"
          class="min-h-[52px] w-full p-3 rounded-2xl border-2 flex items-center justify-between gap-3 text-left transition-all ${
            !canAffordSnack
              ? 'bg-surface-container-lowest border-surface-container-highest opacity-60 cursor-not-allowed'
              : effectiveSnackPacked
                ? 'bg-amber-500/20 border-amber-400 ring-2 ring-amber-400/40 active:scale-98'
                : 'bg-surface-container-lowest border-surface-container-highest hover:border-amber-400/50 active:scale-98'
          }"
          aria-pressed="${effectiveSnackPacked ? 'true' : 'false'}"
          ${!canAffordSnack ? 'disabled' : ''}
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="text-2xl shrink-0" aria-hidden="true">🍎</span>
            <div class="flex flex-col min-w-0">
              <span class="font-headline font-black text-xs text-on-surface">Pack Trail Snack (+20% Rewards)</span>
              <span class="text-[11px] font-bold text-on-surface-variant">
                ${canAffordSnack
                  ? `Costs ${EXPEDITION_SNACK_COST} Coins 🪙 (You have ${heroCoins})`
                  : `Need ${EXPEDITION_SNACK_COST} Coins 🪙 (You have ${heroCoins})`}
              </span>
            </div>
          </div>
          <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase shrink-0 ${
            effectiveSnackPacked
              ? 'bg-amber-400 text-slate-950'
              : 'bg-surface-container-high text-on-surface-variant border border-surface-container-highest'
          }">
            ${effectiveSnackPacked ? 'PACKED' : canAffordSnack ? '+5 🪙' : 'LOCKED'}
          </span>
        </button>

        <!-- Live Reward Preview -->
        <div id="expedition-reward-preview" class="p-3.5 rounded-2xl bg-surface-container-lowest border border-surface-container-highest flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-[11px] font-black uppercase tracking-wider text-on-surface-variant">
              Estimated Rewards
            </span>
            <div class="flex items-center gap-1.5 flex-wrap">
              ${preview.affinity.hasAffinity ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">✨ +35% Affinity</span>' : ''}
              ${effectiveSnackPacked ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/40">🍎 +20% Snack</span>' : ''}
            </div>
          </div>
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="p-2 rounded-xl bg-surface-container-high border border-surface-container-highest">
              <span class="block font-headline font-black text-sm text-secondary">+${preview.coinsAwarded} 🪙</span>
              <span class="block text-[10px] font-bold text-on-surface-variant">Habit Coins</span>
            </div>
            <div class="p-2 rounded-xl bg-surface-container-high border border-surface-container-highest">
              <span class="block font-headline font-black text-sm text-primary">+${preview.xpAwarded} ⭐</span>
              <span class="block text-[10px] font-bold text-on-surface-variant">Hero XP</span>
            </div>
            <div class="p-2 rounded-xl bg-surface-container-high border border-surface-container-highest">
              <span class="block font-headline font-black text-sm text-cyan-300">+${preview.petTrainingXp} ⚡</span>
              <span class="block text-[10px] font-bold text-on-surface-variant">Pet Training XP</span>
            </div>
          </div>
          <div class="flex items-center justify-between text-[10px] font-bold text-on-surface-variant pt-0.5">
            <span>🏺 Artifact chance: ${Math.round(preview.artifactChance * 100)}%</span>
            <span>🛡️ Gear chance: ${Math.round(preview.gearChance * 100)}%</span>
          </div>
        </div>

        <!-- Start Expedition Button -->
        <button
          type="button"
          id="start-expedition-btn"
          class="w-full min-h-[48px] bg-amber-500 hover:bg-amber-400 text-slate-950 font-headline font-black py-3 px-6 rounded-2xl text-sm shadow-lg active:scale-95 transition-all"
        >
          Send ${escapeHtml(pet.name)} to ${escapeHtml(preview.biome.name)} (${durationMinutes}m)${effectiveSnackPacked ? ` • ${EXPEDITION_SNACK_COST} 🪙` : ''}
        </button>
      </div>
    `;
  }

  return `<div class="flex flex-col gap-5">${activeSectionHtml}${dispatchSectionHtml}</div>`;
}

// -----------------------------------------------------------------------------
// DRAWER: WORKOUT (DAILY ROTATING PET COACH & GROSS-MOTOR TRAINING)
// -----------------------------------------------------------------------------
function renderWorkoutDrawer() {
  const dailyCoach = getDailyRotatingPetCoach();
  const streakData = store.getWorkoutStreak();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const todayIdx = new Date().getDay();

  return `
    <div class="flex flex-col gap-6">
      
      <!-- 1. Daily Featured Coach Spotlight (With +25% XP Bonus) -->
      <div class="p-4 rounded-3xl bg-linear-to-br from-surface-container-high via-surface-container to-surface-container-lowest border-2 border-amber-400/50 shadow-xl flex flex-col sm:flex-row items-center gap-4 relative overflow-hidden">
        <div class="absolute -right-8 -top-8 w-28 h-28 bg-amber-400/10 rounded-full blur-xl pointer-events-none"></div>
        <div class="w-20 h-20 rounded-2xl bg-surface-container-lowest border-2 border-amber-400/60 flex items-center justify-center p-1.5 shadow-md shrink-0">
          <img src="${dailyCoach.avatar || `assets/pets/${dailyCoach.key || 'rex'}.webp`}" alt="${dailyCoach.name}" class="w-full h-full object-contain filter drop-shadow-sm">
        </div>
        <div class="flex flex-col min-w-0 flex-1 text-center sm:text-left">
          <div class="flex items-center justify-center sm:justify-start gap-2">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-400/20 text-amber-300 border border-amber-400/40">
              Daily Featured Coach
            </span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 animate-pulse">
              +25% XP BONUS
            </span>
          </div>
          <h4 class="font-headline font-black text-lg text-on-surface truncate mt-1">Coach ${dailyCoach.name} • ${dailyCoach.workoutName || 'Signature Hero Move'}</h4>
          <span class="text-xs text-on-surface-variant font-medium line-clamp-2 mt-0.5">${dailyCoach.workoutInstructions || 'Join today’s featured coach for high-energy gross-motor power!'}</span>
        </div>
        <button 
          id="start-coach-workout-btn"
          class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-linear-to-r from-amber-400 via-emerald-400 to-cyan-400 hover:opacity-95 text-slate-950 font-headline font-black text-xs uppercase tracking-wider border-b-4 border-amber-600 active:translate-y-1 active:border-b-0 transition-all shadow-lg shrink-0 flex items-center justify-center gap-1.5"
        >
          ${renderIcon('play_arrow', { className: 'text-base' })}
          <span>START FEATURED</span>
        </button>
      </div>

      <!-- 2. 7-Day Workout Streak Stamp Card -->
      <div class="p-3.5 rounded-2xl bg-surface-container-lowest border border-surface-container-highest shadow-inner flex flex-col gap-2">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            ${renderIcon('local_fire_department', { className: 'text-amber-400 text-base' })}
            <span class="font-headline font-black text-xs text-on-surface">7-Day Workout Streak: <span class="text-amber-400">${safeNumber(streakData.currentStreak)} Days</span></span>
          </div>
          <span class="text-[10px] font-bold text-on-surface-variant">Stamp daily to keep active!</span>
        </div>
        <div class="grid grid-cols-7 gap-1.5 sm:gap-2">
          ${dayNames.map((name, idx) => {
            const isStamped = Boolean(streakData.stamps && streakData.stamps[idx]);
            const isToday = idx === todayIdx;
            return `
              <div class="flex flex-col items-center justify-center p-2 rounded-xl ${
                isStamped 
                  ? 'bg-amber-400/20 border border-amber-400/60 text-amber-300' 
                  : isToday 
                    ? 'bg-surface-container-high border-2 border-dashed border-primary/60 text-primary animate-pulse' 
                    : 'bg-surface-container border border-surface-container-highest/60 text-on-surface-variant/40'
              }">
                <span class="text-[9px] font-black uppercase tracking-wider">${name}</span>
                ${renderIcon(isStamped ? 'verified' : isToday ? 'fitness_center' : 'circle', { className: 'text-base mt-0.5' })}
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- 3. All 8 Dinosaur Workouts Roster -->
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <div>
            <h4 class="font-headline font-black text-sm text-on-surface">All 8 Dinosaur Gross-Motor Moves</h4>
            <p class="text-[11px] text-on-surface-variant font-bold">Pick any coach anytime • +15 Sparks, Joy 100%, +Coins & XP</p>
          </div>
          <span class="px-2.5 py-1 rounded-xl bg-cyan-400/10 text-cyan-300 border border-cyan-400/30 font-black text-xs">
            8 Dinosaur Coaches
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          ${DINO_WORKOUTS.map(w => {
            const coachPet = getPetById(w.coachId) || {};
            const isDailyCoach = dailyCoach.id === w.coachId;

            return `
              <div class="relative flex flex-col p-3.5 rounded-2xl bg-surface-container-lowest border-2 ${
                isDailyCoach ? 'border-amber-400/70 shadow-amber-400/10 shadow-lg' : 'border-surface-container-highest'
              } hover:border-primary/50 transition-all group">
                
                ${isDailyCoach ? `
                  <span class="absolute -top-2.5 right-3 px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-400 text-slate-950 border border-amber-300 shadow-xs">
                    Daily +25% XP
                  </span>
                ` : ''}

                <div class="flex items-center gap-3 mb-2.5">
                  <div class="w-12 h-12 rounded-xl bg-surface-container border border-surface-container-highest flex items-center justify-center p-1 shrink-0 overflow-hidden shadow-inner">
                    <img 
                      src="${coachPet.avatar || `assets/pets/${coachPet.key || 'rex'}.webp`}" 
                      alt="${w.coachName}" 
                      class="w-full h-full object-contain filter drop-shadow-xs"
                      onerror="this.onerror=null; this.outerHTML='<span class=&quot;text-2xl&quot;>${w.visualDemo || '🦖'}</span>';"
                    >
                  </div>
                  <div class="flex flex-col min-w-0">
                    <h5 class="font-headline font-black text-sm text-on-surface truncate group-hover:text-primary transition-colors">
                      ${w.name}
                    </h5>
                    <span class="text-[11px] font-bold text-secondary truncate">Coach ${w.coachName}</span>
                  </div>
                </div>

                <div class="mb-3 flex-1 flex flex-col justify-between">
                  <p class="text-[11px] text-on-surface-variant font-medium line-clamp-2 leading-relaxed">
                    ${w.instructions}
                  </p>
                  <div class="mt-2 pt-2 border-t border-surface-container-highest/60 flex items-center justify-between text-[10px] font-bold">
                    <span class="text-amber-300 flex items-center gap-1">
                      ${renderIcon('speed', { className: 'text-xs' })}
                      <span>${w.targetMuscles}</span>
                    </span>
                    <span class="text-emerald-400 font-black">+15 Sparks</span>
                  </div>
                </div>

                <button 
                  class="workout-card-select-btn w-full py-2.5 px-3 rounded-xl bg-surface-container-high hover:bg-primary hover:text-slate-950 text-on-surface font-headline font-black text-xs uppercase tracking-wider border border-surface-container-highest active:scale-95 transition-all flex items-center justify-center gap-1.5 shadow-sm"
                  data-workout-id="${w.id}"
                >
                  ${renderIcon('directions_run', { className: 'text-base' })}
                  <span>TRAIN WITH ${w.coachName.toUpperCase()}</span>
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </div>

    </div>
  `;
}

function getSanctuaryRosterPets() {
  const rosterState = store.getState();
  const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : (rosterState.pets || PETS_DATABASE);
  const builtInPets = allPets.filter((p) => !isCustomPet(p));
  const studioPets = customPetsForHero(allPets, rosterState.selectedHero);
  return [...builtInPets, ...studioPets];
}

// -----------------------------------------------------------------------------
// DRAWER 4: PET COMPANIONS ROSTER DRAWER (BUILT-IN & PARENT-CRAFTED COMPANIONS)
// -----------------------------------------------------------------------------
function renderRosterDrawer(activePet) {
  const rosterState = store.getState();
  const heroCoins = Number(rosterState.selectedHero?.coins || 0);
  const rosterPets = getSanctuaryRosterPets();
  const studioPets = rosterPets.filter((p) => isCustomPet(p));
  const filter = selectedRosterFilter === 'custom' && studioPets.length === 0 ? 'all' : (selectedRosterFilter || 'all');

  const countByArchetype = { dino: 0, mystic: 0, beast: 0, aquatic: 0, mech: 0 };
  rosterPets.forEach((p) => {
    const key = normalizePetArchetype(p.archetype);
    if (countByArchetype[key] !== undefined) {
      countByArchetype[key] += 1;
    }
  });

  const filterTabs = [
    { id: 'all', label: `All (${rosterPets.length})`, icon: 'apps' },
    ...(studioPets.length ? [{ id: 'custom', label: `Custom (${studioPets.length})`, icon: 'palette' }] : []),
    { id: 'dino', label: `Dinos (${countByArchetype.dino})`, icon: 'cruelty_free' },
    { id: 'mystic', label: `Mystics (${countByArchetype.mystic})`, icon: 'auto_awesome' },
    { id: 'beast', label: `Beasts (${countByArchetype.beast})`, icon: 'pets' },
    { id: 'aquatic', label: `Aquatic (${countByArchetype.aquatic})`, icon: 'water' },
    { id: 'mech', label: `Mechs (${countByArchetype.mech})`, icon: 'smart_toy' }
  ];

  const filteredPets = filter === 'all'
    ? rosterPets
    : filter === 'custom'
      ? studioPets
      : rosterPets.filter((p) => normalizePetArchetype(p.archetype) === filter);

  return `
    <div class="flex flex-col gap-4">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h4 class="font-headline font-black text-sm text-on-surface">${rosterPets.length} Companion Heroes</h4>
          <p class="text-[11px] text-on-surface-variant font-bold">Tactile 3D toy figurines • Level 1-25 mastery</p>
        </div>
        <div class="flex items-center gap-2">
          <span id="sanctuary-roster-coin-balance" class="px-2.5 py-1 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/40 font-black text-xs inline-flex items-center gap-1">
            <span>🪙</span>
            <span>${heroCoins} Coins</span>
          </span>
          <span class="px-2.5 py-1 rounded-xl bg-secondary/20 text-secondary border border-secondary/40 font-black text-xs">
            ${filteredPets.length} Companions
          </span>
        </div>
      </div>

      <!-- Archetype Filter Pills -->
      ${renderToggleGroup({
        id: 'sanctuary-roster-filter-bar',
        className: 'flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none',
        ariaLabel: 'Filter companion roster by archetype',
        items: filterTabs.map((tab) => ({
          pressed: filter === tab.id,
          className: `roster-filter-btn shrink-0 px-3 py-1.5 rounded-xl font-headline font-black text-xs flex items-center gap-1.5 transition-all ${
            filter === tab.id
              ? 'bg-primary text-slate-950 shadow-md'
              : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
          }`,
          dataAttrs: { 'data-filter': tab.id },
          content: `${renderIcon(tab.icon, { className: 'text-sm' })}<span>${tab.label}</span>`
        }))
      })}

      <!-- 24 Pet Cards Grid -->
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[50vh] overflow-y-auto pr-1">
        ${filteredPets.map(pet => {
          const isOwned = store.isPetUnlocked(pet.id);
          const isActive = isOwned && String(pet.id) === String(activePet.id);
          const petPrice = typeof store.getPetPrice === 'function' ? store.getPetPrice(pet.id) : PET_PRICE_COINS;
          const archetype = getPetArchetype(pet);
          const level = store.getPetLevel(pet.id);
          const levelData = getPetLevelData(level);
          const statBonus = calculatePetStatBonus(pet, level);
          const petKey = safePetKey(pet.key);
          const petFallbackImg = `assets/pets/${petKey}.webp`;
          const safeCustomAvatar = pet.isCustom ? sanitizeAvatarUrl(pet.avatar) : '';
          const petImg = pet.isCustom
            ? (safeCustomAvatar || petFallbackImg)
            : safeImageUrl(pet.avatar, petFallbackImg);
          const assignedHabitLabel = pet.isCustom && pet.assignedHabit ? formatAssignedHabitLabel(pet.assignedHabit) : '';

          return `
            <div 
              class="p-3.5 rounded-2xl border-2 flex flex-col justify-between transition-all ${
                isActive
                  ? 'bg-primary/15 border-primary shadow-lg ring-2 ring-primary/40'
                  : !isOwned
                    ? 'bg-surface-container-high/70 border-amber-500/30 opacity-85'
                    : 'bg-surface-container-high hover:bg-surface-bright border-surface-container-highest'
              }"
            >
              <div class="flex items-center gap-3">
                <div class="relative w-16 h-16 rounded-2xl bg-surface-container-lowest border-2 ${
                  isActive ? 'border-primary' : !isOwned ? 'border-amber-400/40' : 'border-surface-container-highest'
                } flex items-center justify-center p-1 shadow-inner shrink-0">
                  <img 
                    src="${escapeHtml(petImg)}"
                    alt="${escapeHtml(pet.name)}"
                    class="roster-pet-img w-full h-full object-contain filter drop-shadow-sm hover:scale-105 transition-transform ${!isOwned ? 'grayscale opacity-60' : ''}"
                    loading="lazy"
                    data-fallback-key="${escapeHtml(petKey)}"
                  >
                  ${!isOwned ? renderIcon('lock', { className: 'absolute text-2xl text-amber-300/95 drop-shadow-md pointer-events-none' }) : ''}
                </div>
                <div class="flex flex-col min-w-0 flex-1">
                  <span class="font-headline font-black text-sm text-on-surface leading-tight break-words">${escapeHtml(pet.name)}</span>
                  <div class="flex items-center gap-1 flex-wrap mt-1">
                    <span class="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-secondary/20 text-secondary border border-secondary/40">
                      ${archetype.name}
                    </span>
                    ${pet.isCustom ? `
                      <span class="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-amber-500/20 text-cyan-200 border border-amber-400/50">
                        Parent Crafted
                      </span>
                    ` : ''}
                  </div>
                  <span class="text-[11px] font-bold text-cyan-300 mt-1">Lvl ${level}: ${levelData.title}</span>
                  ${assignedHabitLabel ? `
                    <span class="text-[10px] font-black text-amber-300 mt-0.5 inline-flex items-center gap-1">
                      ${renderIcon('auto_awesome', { className: 'text-[12px]' })}
                      <span>${escapeHtml(assignedHabitLabel)} · +25% Coins</span>
                    </span>
                  ` : `
                    <span class="text-[10px] font-black text-emerald-400 mt-0.5">${escapeHtml(statBonus.label)}</span>
                  `}
                </div>
              </div>

              <div class="mt-3 pt-2.5 border-t border-surface-container-highest/60 flex items-center justify-between gap-2 flex-wrap">
                <span class="text-[10px] text-on-surface-variant font-medium truncate max-w-[130px]">
                  ${escapeHtml(pet.workoutName || 'Hero Stomp')}
                </span>
                <div class="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                ${isActive ? `
                  <span class="px-3 py-1 rounded-xl bg-primary text-slate-950 font-black text-[11px] uppercase tracking-wider flex items-center gap-1 shadow-xs">
                    ${renderIcon('check_circle', { className: 'text-xs' })}
                    <span>ACTIVE</span>
                  </span>
                ` : isOwned ? `
                  <button 
                    type="button"
                    class="switch-pet-btn px-3 py-1 rounded-xl bg-surface-container hover:bg-primary hover:text-slate-950 text-on-surface font-black text-[11px] uppercase tracking-wider border border-surface-container-highest active:scale-95 transition-all"
                    data-pet-id="${escapeHtml(pet.id)}"
                  >
                    SELECT
                  </button>
                ` : pet.isCustom ? `
                  <span class="px-3 py-1 rounded-xl bg-secondary/20 text-secondary border border-secondary/40 font-black text-[11px] uppercase tracking-wider inline-flex items-center gap-1 shrink-0">
                    ${renderIcon('egg', { className: 'text-xs' })}
                    <span>In a magic egg</span>
                  </span>
                ` : heroCoins >= petPrice ? `
                  <button 
                    type="button"
                    class="unlock-sanctuary-pet-btn min-h-[44px] px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] uppercase tracking-wider border-b-2 border-amber-700 active:scale-95 transition-all inline-flex items-center gap-1 shadow-xs shrink-0"
                    data-pet-id="${escapeHtml(pet.id)}"
                    data-cost-coins="${petPrice}"
                  >
                    ${renderIcon('lock_open', { className: 'text-xs' })}
                    <span data-confirm-label>UNLOCK ${petPrice} 🪙</span>
                  </button>
                ` : `
                  <button 
                    type="button"
                    disabled
                    class="unlock-sanctuary-pet-btn btn-disabled-surface min-h-[44px] px-3 py-1.5 rounded-xl font-black text-[11px] tracking-wider inline-flex items-center gap-1 shrink-0"
                    data-pet-id="${escapeHtml(pet.id)}"
                    data-cost-coins="${petPrice}"
                  >
                    ${renderIcon('lock', { className: 'text-xs' })}
                    <span>Need ${Math.max(0, petPrice - heroCoins)} more 🪙</span>
                  </button>
                `}
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

// =============================================================================
// EVENT LISTENERS & LIFECYCLE HOOKS
// =============================================================================
export function attachPetSanctuaryListeners() {
  const mount = document.getElementById('sanctuary-canvas-mount');
  if (mount) {
    if (activeCanvasInstance) {
      activeCanvasInstance.destroy();
      activeCanvasInstance = null;
    }
    const activePet = store.getActivePet() || PETS_DATABASE[0];
    const equippedGear = store.getEquippedPetStudioGear(activePet.id);

    activeCanvasInstance = new PetSanctuaryCanvas(mount, {
      petId: activePet.id,
      gear: equippedGear
    });
    registerActiveCanvas(activeCanvasInstance);
  }

  // Back Button
  const backBtn = document.getElementById('sanctuary-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      clearExpeditionInterval();
      Sound.bloop();
      const targetView = resolveSanctuaryBackTarget(store.getState().previousView);
      store.navigate(targetView);
    });
  }

  // Drawer Close Button & Backdrop (Feed/Bath/Wardrobe/Roster/Workout/Expedition drawers)
  const drawerCloseBtn = document.getElementById('drawer-close-btn');
  if (drawerCloseBtn) {
    drawerCloseBtn.addEventListener('click', () => {
      clearExpeditionInterval();
      Sound.bloop();
      store.closeSanctuaryDrawer();
    });
  }
  const drawerBackdrop = document.getElementById('drawer-backdrop');
  if (drawerBackdrop) {
    drawerBackdrop.addEventListener('click', () => {
      clearExpeditionInterval();
      store.closeSanctuaryDrawer();
    });
  }

  // Quick Whistle
  const whistleBtn = document.getElementById('quick-whistle-btn');
  if (whistleBtn) {
    whistleBtn.addEventListener('click', () => {
      Sound.sparkle();
      if (activeCanvasInstance) activeCanvasInstance.triggerCheer();
    });
  }

  // Quick Tickle Flip
  const tickleBtn = document.getElementById('quick-tickle-btn');
  if (tickleBtn) {
    tickleBtn.addEventListener('click', () => {
      if (activeCanvasInstance) activeCanvasInstance.triggerBellyTickle();
    });
  }

  // Quick Head Scratch (+5 Bond XP)
  const headScratchBtn = document.getElementById('quick-head-scratch-btn');
  if (headScratchBtn) {
    headScratchBtn.addEventListener('click', () => {
      if (activeCanvasInstance) activeCanvasInstance.triggerHeadScratch();
    });
  }

  // Quick Rotate Left / Right
  const rotateLeftBtn = document.getElementById('quick-rotate-left-btn');
  if (rotateLeftBtn) {
    rotateLeftBtn.addEventListener('click', () => {
      if (activeCanvasInstance) activeCanvasInstance.rotateBy(-Math.PI / 6);
    });
  }

  const rotateRightBtn = document.getElementById('quick-rotate-right-btn');
  if (rotateRightBtn) {
    rotateRightBtn.addEventListener('click', () => {
      if (activeCanvasInstance) activeCanvasInstance.rotateBy(Math.PI / 6);
    });
  }

  // Mobile Care Dock: MORE Tray Toggle
  const mobileMoreBtn = document.getElementById('mobile-action-more-btn');
  const mobileMoreTray = document.getElementById('sanctuary-mobile-more-tray');
  if (mobileMoreBtn) {
    mobileMoreBtn.addEventListener('click', () => {
      Sound.pop();
      isMobileMoreOpen = !isMobileMoreOpen;
      mobileMoreBtn.setAttribute('aria-expanded', isMobileMoreOpen ? 'true' : 'false');
      if (mobileMoreTray) {
        if (isMobileMoreOpen) {
          mobileMoreTray.classList.remove('hidden');
          mobileMoreTray.classList.add('grid');
        } else {
          mobileMoreTray.classList.add('hidden');
          mobileMoreTray.classList.remove('grid');
        }
      }
      if (isMobileMoreOpen) {
        mobileMoreBtn.classList.add('bg-surface-bright', 'text-on-surface', 'border-primary/60');
        mobileMoreBtn.classList.remove('bg-surface-container-high', 'text-on-surface-variant', 'border-outline-variant/60');
      } else {
        mobileMoreBtn.classList.remove('bg-surface-bright', 'text-on-surface', 'border-primary/60');
        mobileMoreBtn.classList.add('bg-surface-container-high', 'text-on-surface-variant', 'border-outline-variant/60');
      }
    });
  }

  // Mobile Care Dock & Desktop Left Rail Actions: Feed, Bath, Wardrobe, Roster, Expedition, Workout
  const openDrawerFromAction = (drawerName) => {
    Sound.bloop();
    isMobileMoreOpen = false;
    if (mobileMoreBtn) {
      mobileMoreBtn.setAttribute('aria-expanded', 'false');
    }
    if (mobileMoreTray) {
      mobileMoreTray.classList.add('hidden');
      mobileMoreTray.classList.remove('grid');
    }
    store.openSanctuaryDrawer(drawerName);
  };

  const drawerButtonBindings = [
    ['action-feed-btn', 'feed'],
    ['mobile-action-feed-btn', 'feed'],
    ['action-bath-btn', 'bath'],
    ['mobile-action-bath-btn', 'bath'],
    ['action-wardrobe-btn', 'wardrobe'],
    ['mobile-action-wardrobe-btn', 'wardrobe'],
    ['action-roster-dock-btn', 'roster'],
    ['mobile-action-roster-btn', 'roster'],
    ['action-expedition-btn', 'expedition'],
    ['mobile-action-expedition-btn', 'expedition'],
    ['action-workout-btn', 'workout'],
    ['mobile-action-workout-btn', 'workout']
  ];
  for (const [btnId, drawerName] of drawerButtonBindings) {
    const btn = document.getElementById(btnId);
    if (btn) {
      btn.addEventListener('click', () => openDrawerFromAction(drawerName));
    }
  }

  clearExpeditionInterval();

  const sanctState = store.getPetSanctuaryState();
  if (sanctState.activeDrawer === 'expedition') {
    const countdownEls = Array.from(document.querySelectorAll('.expedition-countdown-display'));
    if (countdownEls.length > 0) {
      expeditionInterval = setInterval(() => {
        if (store.getPetSanctuaryState()?.activeDrawer !== 'expedition') {
          clearExpeditionInterval();
          return;
        }
        const liveEls = Array.from(document.querySelectorAll('.expedition-countdown-display'));
        if (liveEls.length === 0) {
          clearExpeditionInterval();
          return;
        }
        const now = Date.now();
        let anyCompleted = false;
        liveEls.forEach((el) => {
          const endTime = safeNumber(el.getAttribute('data-end-time'), 0);
          const remaining = endTime - now;
          if (remaining <= 0) {
            anyCompleted = true;
          } else {
            el.textContent = formatExpeditionCountdown(remaining);
          }
        });
        if (anyCompleted) {
          clearExpeditionInterval();
          store.notify();
        }
      }, 1000);
    }
  }

  document.querySelectorAll('.expedition-biome-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.bloop();
      selectedExpeditionBiomeId = safeExpeditionBiomeId(btn.getAttribute('data-biome-id'));
      store.notify();
    });
  });

  document.querySelectorAll('.expedition-duration-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.bloop();
      selectedExpeditionDurationMinutes = safeExpeditionDurationMinutes(btn.getAttribute('data-duration-minutes'));
      store.notify();
    });
  });

  const snackToggleBtn = document.getElementById('expedition-snack-toggle');
  if (snackToggleBtn) {
    snackToggleBtn.addEventListener('click', () => {
      const hero = store.getSelectedHero?.() || store.getState().selectedHero;
      const heroCoins = Math.max(0, Math.floor(safeNumber(hero?.coins, 0)));
      if (heroCoins < EXPEDITION_SNACK_COST) {
        selectedExpeditionSnack = false;
        Sound.hit?.();
        return;
      }
      Sound.bloop();
      selectedExpeditionSnack = !selectedExpeditionSnack;
      store.notify();
    });
  }

  const switchPetBtn = document.getElementById('expedition-switch-pet-btn');
  if (switchPetBtn) {
    switchPetBtn.addEventListener('click', () => {
      clearExpeditionInterval();
      Sound.bloop();
      store.openSanctuaryDrawer('roster');
    });
  }

  const startExpBtn = document.getElementById('start-expedition-btn');
  if (startExpBtn) {
    startExpBtn.addEventListener('click', () => {
      clearExpeditionInterval();
      const activePet = store.getActivePet();
      const hero = store.getSelectedHero?.() || store.getState().selectedHero;
      const heroCoins = Math.max(0, Math.floor(safeNumber(hero?.coins, 0)));
      const biomeId = safeExpeditionBiomeId(selectedExpeditionBiomeId);
      const durationMinutes = safeExpeditionDurationMinutes(selectedExpeditionDurationMinutes);
      const effectiveSnackPacked = Boolean(selectedExpeditionSnack && heroCoins >= EXPEDITION_SNACK_COST);

      Sound.fanfare();
      store.startPetExpedition(activePet?.id, biomeId, durationMinutes, effectiveSnackPacked);
      selectedExpeditionSnack = false;
    });
  }

  document.querySelectorAll('.claim-expedition-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      clearExpeditionInterval();
      const expeditionId = btn.getAttribute('data-expedition-id') || undefined;
      const activeBefore = getHeroActiveExpeditions();
      const claimedExp = expeditionId
        ? activeBefore.find((e) => e.id === expeditionId)
        : activeBefore[0];

      Sound.fanfare();
      store.batch(() => {
        const claimResult = store.claimExpeditionRewards(expeditionId);
        if (!claimResult) return;

        const rewards = claimResult.rewards || claimResult;
        const returnedPet = claimResult.pet;
        const returnedExp = claimResult.expedition || claimedExp;

        const coinsAwarded = safeNumber(rewards.coinsAwarded ?? rewards.coins, 0);
        const xpAwarded = safeNumber(rewards.xpAwarded ?? rewards.xp, 0);
        const sparksAwarded = safeNumber(rewards.sparksAwarded ?? rewards.sparks, 0);
        const petTrainingXp = sparksAwarded * 2;
        const petName = rewards.postcard?.petName || returnedPet?.name || returnedExp?.petName || store.getActivePet()?.name || 'Your companion';
        const biomeName = rewards.postcard?.biomeName || returnedExp?.biomeName || 'the expedition';

        const lines = [
          `${petName} returned from ${biomeName}!`,
          `🪙 +${coinsAwarded} Habit Coins • ✨ +${xpAwarded} Hero XP • ⚡ +${petTrainingXp} Pet Training XP`
        ];
        if (rewards.artifactDropped) {
          const rarity = rewards.artifactDropped.rarity ? ` (${rewards.artifactDropped.rarity})` : '';
          lines.push(`🏺 Artifact Found: ${rewards.artifactDropped.emoji || '✨'} ${rewards.artifactDropped.name}${rarity}`);
        }
        if (rewards.gearDropped) {
          lines.push(`🛡️ Exclusive Gear: ${rewards.gearDropped.name}`);
        }
        if (rewards.postcard) {
          lines.push(`💌 ${rewards.postcard.title}\n"${rewards.postcard.story}"`);
        }

        store.showReward(
          `${petName} Returned! 🎒`,
          lines.join('\n'),
          coinsAwarded,
          xpAwarded,
          null,
          'explore'
        );

        if (getHeroActiveExpeditions().length === 0) {
          store.closeSanctuaryDrawer();
        }
      });
    });
  });

  const coachWorkoutBtn = document.getElementById('start-coach-workout-btn');
  if (coachWorkoutBtn) {
    coachWorkoutBtn.addEventListener('click', () => {
      Sound.fanfare();
      const dailyCoach = getDailyRotatingPetCoach();
      if (dailyCoach && dailyCoach.workoutId) {
        store.setActiveWorkoutId(dailyCoach.workoutId);
      }
      store.closeSanctuaryDrawer();
      store.navigate('dino_workout');
    });
  }

  document.querySelectorAll('.workout-card-select-btn, .start-workout-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      Sound.fanfare();
      const wId = btn.getAttribute('data-workout-id');
      if (wId) {
        store.setActiveWorkoutId(wId);
      }
      store.saveState();
      store.closeSanctuaryDrawer();
      store.navigate('dino_workout');
    });
  });

  // Roster Archetype Filter Pills
  document.querySelectorAll('.roster-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      Sound.bloop();
      selectedRosterFilter = btn.getAttribute('data-filter') || 'all';
      store.notify();
    });
  });
  preserveScrollPosition('sanctuary-roster-filter-bar');
  preserveScrollPosition('sanctuary-drawer-sheet');

  // Wardrobe Category Tabs
  document.querySelectorAll('.wardrobe-category-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      Sound.bloop();
      selectedWardrobeCategory = safeWardrobeCategory(btn.getAttribute('data-category'));
      store.notify();
    });
  });

  // Wardrobe Buy & Equip Buttons (unowned gear - two-tap confirmation)
  document.querySelectorAll('.buy-wardrobe-gear-btn').forEach(btn => {
    if (btn.disabled) return;
    const cat = btn.getAttribute('data-category');
    const gearId = btn.getAttribute('data-gear-id');
    const item = cat && gearId ? getGearItem(cat, gearId) : null;
    const price = Math.max(0, safeNumber(btn.getAttribute('data-cost-coins') ?? (item ? store.getGearPrice(item) : 0)));
    attachTwoTapConfirm(
      btn,
      () => {
        const activePet = store.getActivePet();
        if (activePet && cat && gearId) {
          const targetItem = getGearItem(cat, gearId);
          if (targetItem) store.buyAndEquipGear(activePet.id, cat, targetItem);
        }
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ coins: price }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });

  // Wardrobe Equip Buttons
  document.querySelectorAll('.wardrobe-equip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = btn.getAttribute('data-category');
      const gearId = btn.getAttribute('data-gear-id');
      const activePet = store.getActivePet();
      if (activePet && cat && gearId) {
        Sound.sparkle();
        store.equipPetStudioGear(activePet.id, cat, gearId);
      }
    });
  });

  // Wardrobe Unequip Buttons
  document.querySelectorAll('.wardrobe-unequip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = btn.getAttribute('data-category');
      const activePet = store.getActivePet();
      if (activePet && cat) {
        Sound.bloop();
        store.equipPetStudioGear(activePet.id, cat, null);
      }
    });
  });

  // Roster Pet Image Fallback (replaces inline onerror handler)
  document.querySelectorAll('.roster-pet-img').forEach(img => {
    let fallbackApplied = false;
    img.addEventListener('error', () => {
      if (fallbackApplied) return;
      const key = safePetKey(img.getAttribute('data-fallback-key'));
      fallbackApplied = true;
      img.src = `assets/pets/${key}.png`; // onerror fallback
    });
  });

  // Roster Switch Pet Buttons
  document.querySelectorAll('.switch-pet-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const petId = btn.getAttribute('data-pet-id');
      if (petId) {
        Sound.bloop();
        if (store.setActivePet(petId)) {
          store.closeSanctuaryDrawer();
        }
      }
    });
  });

  // Roster Unlock Pet Buttons (two-tap confirmation)
  document.querySelectorAll('.unlock-sanctuary-pet-btn').forEach(btn => {
    if (btn.disabled) return;
    const petId = btn.getAttribute('data-pet-id');
    const fallbackPrice = petId && typeof store.getPetPrice === 'function' ? store.getPetPrice(petId) : PET_PRICE_COINS;
    const costCoins = Math.max(0, safeNumber(btn.getAttribute('data-cost-coins') ?? fallbackPrice));
    attachTwoTapConfirm(
      btn,
      () => {
        if (petId) {
          const unlocked = store.buyPet(petId);
          if (unlocked === true) {
            store.closeSanctuaryDrawer();
          }
        }
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ coins: costCoins }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });

  // Feed Drawer: Treat Shelf Buttons
  document.querySelectorAll('.feed-treat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const treatId = btn.getAttribute('data-treat-id');
      const activePet = store.getActivePet();
      const result = store.feedPetTreat(activePet?.id, treatId);
      if (result?.success) {
        Sound.snackMunch();
      }
      store.notify();
    });
  });

  // Feed Drawer: Buy Treat Pack (out of stock - two-tap confirmation)
  document.querySelectorAll('.buy-treat-pack-btn').forEach(btn => {
    if (btn.disabled) return;
    const treatId = btn.getAttribute('data-treat-id');
    const costCoins = Math.max(0, safeNumber(btn.getAttribute('data-cost-coins')));
    attachTwoTapConfirm(
      btn,
      () => {
        store.buyTreatPack(treatId);
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ coins: costCoins }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });

  // Bath Drawer: Scrub Sponge Button
  const scrubBtn = document.getElementById('scrub-sponge-btn');
  if (scrubBtn) {
    scrubBtn.addEventListener('click', () => {
      const activePet = store.getActivePet();
      Sound.sparkle();
      store.bathPetProgress(25, activePet?.id);
    });
  }

  // Magic Egg Hatching Taps
  const eggEl = document.getElementById('magic-egg-pedestal');
  if (eggEl) {
    eggEl.addEventListener('click', () => {
      const wasFocused = document.activeElement === eggEl;
      const eggId = eggEl.getAttribute('data-egg-id');
      eggCrackTaps[eggId] = (eggCrackTaps[eggId] || 0) + 1;
      
      if (eggCrackTaps[eggId] < 3) {
        Sound.sparkle();
        eggEl.classList.add('animate-ping');
        setTimeout(() => { eggEl.classList.remove('animate-ping'); }, 300);
        store.notify();
        if (wasFocused) {
          document.getElementById('magic-egg-pedestal')?.focus();
        }
      } else {
        // Hatch!
        Sound.fanfare();
        safeConfetti({ particleCount: 100, spread: 90, origin: { y: 0.5 } });
        delete eggCrackTaps[eggId];
        store.hatchMagicEgg(eggId);
      }
    });
  }
}

// Exported for main.js and viewRegistry to call when leaving Pet Sanctuary or
// switching heroes -- clears active expedition countdown timers, transient
// module filters/taps, and any open sanctuary drawer without re-notifying.
export function abandonPetSanctuaryExpeditionIfRunning() {
  isMobileMoreOpen = false;
  eggCrackTaps = {};
  selectedRosterFilter = 'all';
  selectedWardrobeCategory = 'masks';
  selectedExpeditionBiomeId = EXPEDITION_BIOMES[0].id;
  selectedExpeditionDurationMinutes = EXPEDITION_DURATIONS[0].minutes;
  selectedExpeditionSnack = false;
  clearExpeditionInterval();
  const sanct = typeof store.getPetSanctuaryState === 'function' ? store.getPetSanctuaryState() : null;
  if (sanct) {
    sanct.activeDrawer = null;
    delete sanct.wardrobeCategory;
  }
}

export const abandonSession = abandonPetSanctuaryExpeditionIfRunning;

export function resetSession() {
  abandonPetSanctuaryExpeditionIfRunning();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

export const subscribedSlices = Object.freeze([
  'pet_sanctuary',
  'pets',
  'expeditions',
  'pet_gear'
]);

/**
 * Background updates rebuild this whole screen. When the same drawer is still open, keep it
 * where it was: without this it slides up again (seen as constant flashing) and its lists
 * jump back to the top.
 */
function holdOpenDrawer() {
  const scrollers = (sheet) => [sheet, ...(sheet.querySelectorAll?.('.overflow-y-auto') || [])];
  const before = globalThis.document?.getElementById?.('sanctuary-drawer-sheet');
  const drawer = before?.getAttribute?.('data-drawer');
  if (!drawer) return () => {};
  const offsets = scrollers(before).map((el) => el.scrollTop);
  return () => {
    const sheet = globalThis.document.getElementById('sanctuary-drawer-sheet');
    if (!sheet || sheet === before || sheet.getAttribute?.('data-drawer') !== drawer) return;
    sheet.classList.remove('animate-slide-up');
    globalThis.document.getElementById('drawer-backdrop')?.classList.remove('animate-fade-in');
    scrollers(sheet).forEach((el, i) => { el.scrollTop = offsets[i] || 0; });
  };
}

export function mount(root, { setMainContent } = {}) {
  const restoreOpenDrawer = holdOpenDrawer();
  if (typeof setMainContent === 'function') {
    setMainContent(renderPetSanctuaryView());
  } else if (root) {
    root.innerHTML = renderPetSanctuaryView();
  }
  restoreOpenDrawer();
  attachPetSanctuaryListeners();
}

export function update(_state, changedSlices, root, ctx) {
  if (changedSlices && !subscribedSlices.some((s) => changedSlices.has(s))) {
    return;
  }
  mount(root, ctx);
}

export function unmount() {
  abandonPetSanctuaryExpeditionIfRunning();
  if (activeCanvasInstance) {
    activeCanvasInstance.destroy();
    activeCanvasInstance = null;
  }
}
