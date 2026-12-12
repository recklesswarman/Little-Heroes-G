import { renderPet3DViewer, initPet3DViewer } from '../components/Pet3DViewer.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { HABIT_COINS } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderInlineModel } from '../utils/inlineModel.js';
import { speakRex } from '../services/voiceService.js';
import confetti from 'canvas-confetti';
import { renderRewardImage } from '../utils/rewardGraphics.js';
import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import {
  ROOM_THEMES,
  FURNITURE_SLOTS,
  FURNITURE_ITEMS,
  createDefaultHeroHQ,
  getHQTheme,
  getFurnitureItem,
  getFurnitureForSlot,
  getTrophiesForDisplay
} from '../data/heroHQData.js';
import {
  getGearItem,
  getAllGearForSocket,
  getGearHaloStyle,
  normalizeGearSlot,
  calculateActiveGearBuffs
} from '../data/petGearStudioData.js';
import { getPetLevelData, calculatePetStatBonus } from '../data/petsData.js';
import { preserveScrollPosition } from '../utils/scrollPreserve.js';
import { renderTabList, renderToggleButton, attachTabListKeyboard } from '../utils/ariaControls.js';
import { HYGIENE_BOSSES, DENTAL_BADGES } from '../data/hygieneBossesData.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { setExplicitBossSelection } from './BattleView.js';

// Local UI state for live previewing and interactive widgets
let activePreviewItem = null;
let selectedTrophyForModal = null;
let activeGearSlotForModal = null; // 'masks' | 'capes' | 'armor' | 'boots' | null
let isWeaponModalOpen = false;
let isAllTrophiesShowcaseOpen = false;
let isHologramActive = false;
let isNapping = false;
let isBouncing = false;
let napTimeout = null;
let bounceTimeout = null;
let hasSpokenHQGreeting = false;

export function renderHeroHQView() {
  const state = store.getState();
  const hero = state.selectedHero || {};
  const baseHQ = store.getHeroHQ ? store.getHeroHQ(hero.id) : state.heroHQ;
  const defaultHQ = createDefaultHeroHQ();
  const heroHQ = {
    ...defaultHQ,
    ...(state.heroHQ || {}),
    ...(baseHQ || {}),
    equippedFurniture:
      baseHQ?.placedFurniture ||
      baseHQ?.equippedFurniture ||
      state.heroHQ?.equippedFurniture ||
      defaultHQ.equippedFurniture
  };

  const currentTheme = getHQTheme(heroHQ.themeId || heroHQ.activeTheme);
  const isNight = Boolean(heroHQ.isNightMode);
  const coins = (store.getHeroBalance ? store.getHeroBalance(hero.id, 'HABIT_TOKENS') : hero.coins) ?? 0;
  const activePet = store.getActivePet ? store.getActivePet() : { id: '1', key: 'rex', name: 'Rex the T-Rex', shortName: 'Rex', avatar: 'assets/pets/rex.webp', emoji: '🦖' };
  const petLevel = store.getPetLevel ? store.getPetLevel(activePet.id) : 1;
  const petLevelData = getPetLevelData(petLevel);
  const petStatBonus = calculatePetStatBonus(activePet, petLevel);
  const equippedGear = store.getEquippedPetStudioGear ? store.getEquippedPetStudioGear(activePet.id) : {};

  const gearSlotDefinitions = [
    { category: 'masks', label: 'Mask', icon: 'masks', gearId: equippedGear.masks || equippedGear.head },
    { category: 'capes', label: 'Cape', icon: 'shield', gearId: equippedGear.capes || equippedGear.back },
    { category: 'armor', label: 'Armor', icon: 'fitness_center', gearId: equippedGear.armor || equippedGear.chest },
    { category: 'boots', label: 'Boots', icon: 'sprint', gearId: equippedGear.boots || equippedGear.feet }
  ].map(slot => {
    const item = slot.gearId ? getGearItem(slot.category, slot.gearId) : null;
    const halo = getGearHaloStyle(item?.level || 1);
    return { ...slot, item, halo };
  });

  // Resolve equipped items (applying live preview if active)
  const equipped = { ...(heroHQ.equippedFurniture || {}) };
  if (activePreviewItem && activePreviewItem.slot) {
    equipped[activePreviewItem.slot] = activePreviewItem.id;
  }

  const bedItem = getFurnitureItem(equipped.bed) || FURNITURE_ITEMS[0];
  const petLoungeItem = getFurnitureItem(equipped.petLounge) || FURNITURE_ITEMS[5];
  const deskItem = getFurnitureItem(equipped.desk) || FURNITURE_ITEMS[10];
  const decorItem = getFurnitureItem(equipped.decor) || FURNITURE_ITEMS[15];
  const rugItem = getFurnitureItem(equipped.rug) || FURNITURE_ITEMS[20];

  const trophies = getTrophiesForDisplay(state);
  const featuredTrophyIds = Array.isArray(heroHQ.featuredTrophyIds) ? heroHQ.featuredTrophyIds : ['rookie_hero_crest'];
  const featuredTrophies = [0, 1, 2, 3].map(slotIdx => {
    const tId = featuredTrophyIds[slotIdx];
    return tId ? trophies.find(t => t.id === tId) || null : null;
  });

  const equippedWeapon = store.getEquippedHeroWeaponObject ? store.getEquippedHeroWeaponObject() : (store.getEquippedHeroWeapon ? store.getEquippedHeroWeapon(true) : null);

  // Calculate habit stats for the Hologram Globe
  const brushStreak = state.brushStreak || hero.streak || 1;
  const choresDone = (state.choresCompletedCount || 0) + (state.taskCompletionLogs?.length || 0);
  const totalTrophies = trophies.length;

  return `
  <div class="hero-hq-container max-w-5xl mx-auto px-3 pt-3 pb-28 flex flex-col gap-4 animate-fade-in select-none relative font-body">

    <!-- Top Action & Navigation Bar -->
    <div class="flex flex-wrap items-center justify-between gap-3 bg-surface-container/90 backdrop-blur-md px-4 py-3 rounded-3xl border-2 border-surface-container-highest shadow-md z-30">
      <div class="flex items-center gap-3">
        <button id="hq-back-dashboard-btn" class="bg-surface-bright hover:bg-surface-container-highest text-primary p-2.5 min-w-[44px] min-h-[44px] rounded-2xl border border-primary/30 transition-all flex items-center justify-center chunky-btn-sm" title="Back to Quests">
          <span class="material-symbols-outlined text-xl">arrow_back</span>
        </button>
        <div class="flex flex-col">
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-black uppercase tracking-wider text-primary font-headline flex items-center gap-1">
              🏠 Hero HQ & Hideout
            </span>
            <span class="text-[10px] px-2 py-0.5 rounded-full font-black ${isNight ? 'bg-indigo-900/60 text-cyan-300 border border-cyan-500/40' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}">
              ${isNight ? '🌙 Starlight Night' : '☀️ Daytime Glow'}
            </span>
          </div>
          <h1 class="font-headline text-lg sm:text-xl font-black text-inverse-surface flex items-center gap-1.5">
            ${currentTheme.name}
          </h1>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <!-- Day/Night Lighting Switch -->
        ${renderToggleButton({
          id: 'hq-toggle-night-btn',
          pressed: isNight,
          ariaLabel: isNight ? 'Night Starlight lighting' : 'Daylight Mode lighting',
          className: `px-3.5 py-2 min-h-[44px] rounded-2xl font-headline text-xs font-black border-2 transition-all flex items-center gap-1.5 chunky-btn-sm ${isNight ? 'bg-indigo-950 text-cyan-300 border-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.3)]' : 'bg-amber-100 text-amber-900 border-amber-400 hover:bg-amber-200'}`,
          content: `
          <span class="material-symbols-outlined text-base">${isNight ? 'bedtime' : 'light_mode'}</span>
          <span class="hidden sm:inline">${isNight ? 'Night Starlight' : 'Daylight Mode'}</span>
        `
        })}

        <!-- Redecorate Studio Button -->
        <button id="hq-open-redecorate-btn" class="bg-linear-to-r from-primary to-emerald-500 hover:from-primary/90 hover:to-emerald-400 text-on-primary px-4 py-2 min-h-[44px] rounded-2xl font-headline text-xs font-black border-2 border-emerald-300 shadow-md flex items-center gap-1.5 chunky-btn-sm">
          <span class="material-symbols-outlined text-base">palette</span>
          <span>Redecorate</span>
        </button>

        <!-- Tokens Counter -->
        <div class="flex items-center gap-1 bg-surface-bright/90 px-3 py-1.5 rounded-2xl border border-amber-400/40 shadow-inner">
          <span class="text-sm">🪙</span>
          <span class="font-headline text-xs font-black text-amber-300">${coins}</span>
        </div>
      </div>
    </div>

    <!-- 2.5D Isometric Bedroom & Superhero Hideout Stage -->
    <div id="hq-stage-wrapper" class="relative w-full rounded-3xl overflow-hidden border-4 ${currentTheme.floorColor} shadow-2xl transition-all duration-700 min-h-[520px] sm:min-h-[580px] flex flex-col justify-between ${isNight ? 'bg-linear-to-b from-slate-950 via-indigo-950 to-slate-900' : 'bg-linear-to-b ' + currentTheme.bgGradient}">
      
      <!-- Night Mode Starlight Constellation Overlay -->
      <div class="absolute inset-0 pointer-events-none transition-opacity duration-700 ${isNight ? 'opacity-100' : 'opacity-0'}">
        <div class="absolute top-4 left-8 text-xl animate-pulse text-amber-200">✨</div>
        <div class="absolute top-12 left-1/4 text-sm animate-ping text-cyan-200">⭐</div>
        <div class="absolute top-6 left-1/2 text-2xl animate-pulse text-yellow-100">🌟</div>
        <div class="absolute top-10 right-1/3 text-sm animate-bounce text-cyan-200">✨</div>
        <div class="absolute top-5 right-12 text-xl animate-pulse text-cyan-100">⭐</div>
        <div class="absolute top-16 right-1/4 text-xs animate-ping text-yellow-200">✨</div>
        <!-- Soft Ceiling Galaxy Glow -->
        <div class="absolute -top-12 inset-x-0 h-40 bg-radial from-indigo-500/20 via-transparent to-transparent blur-xl"></div>
      </div>

      <!-- Live Preview Banner if Active -->
      ${activePreviewItem ? `
        <div class="absolute top-3 left-1/2 -translate-x-1/2 z-40 bg-amber-400 text-slate-950 px-4 py-1.5 rounded-full font-headline text-xs font-black flex items-center gap-2 shadow-lg animate-bounce border-2 border-white">
          <span>👀 Live Preview: ${activePreviewItem.name}</span>
          <button id="hq-cancel-preview-btn" class="bg-black/20 hover:bg-black/40 text-black px-2 py-0.5 rounded-md text-[10px] uppercase font-black">Cancel</button>
        </div>
      ` : ''}

      <!-- Back Wall: 3D Trophy Showcase & Spotlights -->
      <div class="relative z-10 w-full px-4 pt-4 pb-2 flex flex-col gap-2">
        <div class="flex items-center justify-between border-b border-white/10 pb-1.5">
          <div class="flex items-center gap-2">
            <span class="text-sm">🏆</span>
            <h3 class="font-headline text-xs font-black uppercase tracking-wider text-amber-300 drop-shadow-sm">
              Trophy Showcase & Spotlights
            </h3>
          </div>
          <button id="hq-view-all-trophies-btn" class="text-xs font-headline font-black text-cyan-300 hover:text-cyan-200 flex items-center gap-1 bg-black/30 px-3 py-1.5 min-h-[44px] rounded-xl border border-cyan-400/30 active:scale-95">
            <span class="material-symbols-outlined text-sm">military_tech</span>
            All Trophies (${totalTrophies})
          </button>
        </div>

        <!-- 5 Featured Spotlight Pedestals (4 Trophies + 1 Active Combat Weapon) -->
        <div class="grid grid-cols-5 gap-1.5 sm:gap-3 max-w-3xl mx-auto w-full pt-1">
          ${featuredTrophies.map((trophy, idx) => {
            if (trophy) {
              return `
                <button type="button" class="btn-reset no-squish group relative flex flex-col items-center cursor-pointer transition-transform hover:scale-105 rounded-2xl" data-inspect-trophy-id="${trophy.id}" aria-label="Inspect trophy ${escapeHtml(trophy.title)}">
                  <!-- Spotlight Beam -->
                  <div class="absolute -top-4 w-10 sm:w-12 h-16 bg-linear-to-b from-yellow-300/20 to-transparent blur-[2px] pointer-events-none rounded-full"></div>
                  <!-- Trophy 3D Icon & Pedestal -->
                  <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-linear-to-br ${trophy.iconColor} p-0.5 shadow-[0_0_15px_rgba(234,179,8,0.4)] border-2 border-yellow-200 flex items-center justify-center text-xl sm:text-3xl animate-pulse">
                    ${trophy.emoji}
                  </div>
                  <!-- Mini Plaque -->
                  <div class="mt-1.5 px-1 sm:px-2 py-0.5 rounded-lg bg-black/60 border border-yellow-400/40 text-[8px] sm:text-[10px] font-black text-amber-200 text-center truncate max-w-[65px] sm:max-w-[85px]">
                    ${trophy.title}
                  </div>
                  <span class="text-[7px] sm:text-[8px] text-white/60 font-bold uppercase tracking-widest mt-0.5">Trophy #${idx + 1}</span>
                </button>
              `;
            } else {
              return `
                <button type="button" class="btn-reset no-squish flex flex-col items-center justify-center cursor-pointer opacity-70 hover:opacity-100 transition-opacity rounded-2xl" data-pin-slot="${idx}" aria-label="Empty trophy spotlight slot ${idx + 1}">
                  <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-white/5 border-2 border-dashed border-white/20 flex flex-col items-center justify-center text-white/50 hover:border-amber-400 hover:text-amber-300 transition-colors">
                    <span class="material-symbols-outlined text-base sm:text-xl">add</span>
                  </div>
                  <span class="text-[8px] sm:text-[9px] text-white/40 font-black mt-1 uppercase">Trophy #${idx + 1}</span>
                </button>
              `;
            }
          }).join('')}

          <!-- 5th Pedestal: Dedicated Equipped Weapon Spotlight -->
          <button type="button" id="hq-weapon-spotlight-pedestal" class="btn-reset no-squish group relative flex flex-col items-center cursor-pointer transition-transform hover:scale-105 rounded-2xl" title="Equipped Combat Weapon - Tap to view & switch weapons!" aria-label="Equipped combat weapon: ${equippedWeapon ? escapeHtml(equippedWeapon.title) : 'Weapon'}. Tap to view and switch weapons.">
            <!-- Spotlight Beam -->
            <div class="absolute -top-4 w-10 sm:w-12 h-16 bg-linear-to-b from-cyan-400/30 to-transparent blur-[2px] pointer-events-none rounded-full"></div>
            <!-- Weapon 3D Icon & Pedestal -->
            <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-linear-to-br from-cyan-900/90 to-blue-950/90 p-1 shadow-[0_0_15px_rgba(6,182,212,0.6)] border-2 border-cyan-400 flex items-center justify-center relative overflow-hidden group-hover:border-cyan-200">
              ${renderRewardImage(equippedWeapon, 'w-8 h-8 sm:w-10 sm:h-10 object-contain drop-shadow-sm', equippedWeapon?.title || equippedWeapon?.name || 'Weapon')}
              <span class="absolute top-0.5 right-0.5 text-[7px] bg-cyan-400 text-slate-950 font-black px-1 rounded-xs shadow-sm">1/1</span>
            </div>
            <!-- Mini Plaque -->
            <div class="mt-1.5 px-1 sm:px-2 py-0.5 rounded-lg bg-black/80 border border-cyan-400/50 text-[8px] sm:text-[10px] font-black text-cyan-200 text-center truncate max-w-[65px] sm:max-w-[85px] flex items-center gap-0.5 justify-center">
              <span>⚔️</span>
              <span class="truncate">${equippedWeapon ? escapeHtml(equippedWeapon.title) : 'Weapon'}</span>
            </div>
            <span class="text-[7px] sm:text-[8px] text-cyan-300 font-bold uppercase tracking-widest mt-0.5">Weapon Slot</span>
          </button>
        </div>
      </div>

      <!-- Isometric 2.5D Floor Stage Area (Two-Tier Split Architecture) -->
      <div class="relative w-full flex-1 flex flex-col justify-between min-h-[540px] sm:min-h-[580px] px-3 sm:px-6 pt-2 pb-5">

        <!-- Wall Shadows & Floor Perspective Gradient -->
        <div class="absolute inset-x-0 bottom-0 h-4/5 bg-linear-to-t from-black/60 via-black/25 to-transparent pointer-events-none"></div>

        <!-- ================================================================= -->
        <!-- UPPER TIER: Companion Figurine Showcase & 4-Category Gear Spotlights -->
        <!-- ================================================================= -->
        <div class="relative z-20 w-full flex-1 flex flex-col items-center justify-center my-auto py-4">
          
          <!-- Center Floor Rug (Positioned underneath elevated companion stage) -->
          <button type="button" id="hq-slot-rug" class="btn-reset no-squish absolute w-80 sm:w-96 h-36 sm:h-44 rounded-[60px] bg-linear-to-r from-amber-500/20 via-emerald-500/20 to-cyan-500/20 border-2 border-white/20 shadow-inner flex flex-col items-center justify-end pb-3 transition-all cursor-pointer hover:scale-102 hover:border-amber-300 pointer-events-auto" title="${escapeHtml(rugItem.name)} - Tap to play!" aria-label="${escapeHtml(rugItem.name)} - Tap to play">
            ${rugItem.modelUrl ? renderInlineModel(rugItem, { style: 'width:150px;height:80px;background:transparent;pointer-events:none;', controls: false }) : ''}
            <span class="text-[10px] font-headline font-black text-white/70 bg-black/40 px-3 py-0.5 rounded-full border border-white/10">
              ${escapeHtml(rugItem.name)}
            </span>
          </button>

          <!-- Elevated Companion Pet Stage & Flanking 4-Category Gear Spotlights -->
          <div class="relative z-20 flex items-center justify-center gap-3 sm:gap-6 pointer-events-auto">
            
            <!-- Left Gear Flank: Masks (top) & Capes (bottom) -->
            <div class="flex flex-col gap-2.5 sm:gap-3.5 items-center">
              ${renderGearSlotTile(gearSlotDefinitions[0])}
              ${renderGearSlotTile(gearSlotDefinitions[1])}
            </div>

            <!-- Center: Elevated 3D Figurine Companion Pedestal -->
            <button type="button" id="hq-roaming-pet" class="btn-reset no-squish flex flex-col items-center cursor-pointer transition-transform hover:scale-105 group select-none rounded-3xl" title="${escapeHtml(activePet.name)} - Tap to cuddle!" aria-label="${escapeHtml(activePet.name)} - Tap to cuddle">
              <!-- Speech Bubble -->
              <div class="mb-1.5 bg-surface-container-highest/95 backdrop-blur-md text-on-surface text-[10px] sm:text-xs font-black px-3 py-1 rounded-full shadow-lg border-2 border-emerald-400 animate-bounce flex items-center gap-1.5 z-10">
                <span>🐾</span>
                <span>${isNight ? 'Nighty night, Hero! 🌙' : `${escapeHtml(activePet.shortName || activePet.name)} is ready for action! ⚡`}</span>
              </div>

              <!-- Figurine & Pedestal Glow -->
              <div class="relative w-32 h-32 sm:w-40 sm:h-40 flex items-center justify-center">
                <!-- Radial Pedestal Beam Aura -->
                <div class="absolute inset-0 bg-radial from-emerald-400/30 via-cyan-400/10 to-transparent rounded-full blur-md animate-pulse"></div>
                
                <!-- 3D Chunky Figurine Image -->
                <img 
                  src="${resolvePublicAssetUrl(activePet.avatar || `assets/pets/${activePet.key || 'rex'}.webp`)}" 
                  alt="${escapeHtml(activePet.name)}"
                  class="w-28 h-28 sm:w-36 sm:h-36 object-contain drop-shadow-[0_12px_24px_rgba(0,0,0,0.7)] animate-float-gentle transition-transform group-hover:scale-110"
                />

                <!-- Pedestal Ring Base -->
                <div class="absolute -bottom-2 w-28 sm:w-32 h-6 rounded-full bg-surface-container-highest/80 border-t-2 border-emerald-400/60 shadow-[0_0_15px_rgba(46,204,113,0.5)] flex items-center justify-center pointer-events-none">
                  <div class="w-20 sm:w-24 h-3 rounded-full bg-surface-container-high/60"></div>
                </div>
              </div>

              <!-- Pet Name & Level Pill -->
              <div class="mt-2 flex items-center gap-1.5 bg-surface-container-lowest/90 border border-white/20 px-3 py-1 rounded-full shadow-md">
                <span class="text-xs">${activePet.emoji || '🐾'}</span>
                <span class="font-headline text-xs font-black text-white">${escapeHtml(activePet.name)}</span>
                <span class="text-[10px] font-black px-2 py-0.5 rounded-full ${petLevelData.badgeColor}">
                  Lv.${petLevel}
                </span>
              </div>
              <span class="text-[9px] font-bold text-amber-300 mt-0.5 drop-shadow-sm">
                ${petStatBonus.label} ${activePet.habitBonus ? `• ${activePet.habitBonus.split(':')[0]}` : ''}
              </span>
            </button>

            <!-- Right Gear Flank: Armor (top) & Boots (bottom) -->
            <div class="flex flex-col gap-2.5 sm:gap-3.5 items-center">
              ${renderGearSlotTile(gearSlotDefinitions[2])}
              ${renderGearSlotTile(gearSlotDefinitions[3])}
            </div>
          </div>
        </div>

        <!-- Hologram Quest HUD Overlay (If desk is clicked) -->
        ${isHologramActive ? `
          <div id="hq-hologram-hud" class="absolute top-8 right-6 z-30 bg-cyan-950/90 backdrop-blur-md p-4 rounded-3xl border-2 border-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.5)] text-cyan-200 max-w-xs animate-scale-up flex flex-col gap-2">
            <div class="flex items-center justify-between border-b border-cyan-500/30 pb-1.5">
              <div class="flex items-center gap-1.5 text-xs font-headline font-black uppercase text-cyan-300">
                <span class="material-symbols-outlined text-sm animate-spin">cyclone</span>
                Mission Holo-Status
              </div>
              <button id="hq-close-hologram-btn" class="text-cyan-400 hover:text-white text-xs font-black">✕</button>
            </div>
            <div class="text-[11px] font-bold space-y-1">
              <div class="flex justify-between">
                <span>🔥 Brushing Streak:</span>
                <span class="font-black text-amber-300">${brushStreak} Days</span>
              </div>
              <div class="flex justify-between">
                <span>🛡️ Chores Mastered:</span>
                <span class="font-black text-emerald-300">${choresDone} Done</span>
              </div>
              <div class="flex justify-between">
                <span>🏆 Trophies Displayed:</span>
                <span class="font-black text-yellow-300">${totalTrophies} Cups</span>
              </div>
              <div class="flex justify-between">
                <span>🪙 ${HABIT_COINS}:</span>
                <span class="font-black text-cyan-300">${coins}</span>
              </div>
            </div>
            <div class="text-[9px] bg-cyan-900/50 p-1.5 rounded-xl text-center text-cyan-100 font-bold">
              "Great work, Little Hero! Every daily habit strengthens your superhero squad!"
            </div>
          </div>
        ` : ''}

        <!-- ================================================================= -->
        <!-- LOWER TIER: Furniture & Station Dock (Cleanly Docked at Bottom)    -->
        <!-- ================================================================= -->
        <div class="relative z-20 w-full mt-2 pt-3 border-t border-white/10 bg-slate-950/40 backdrop-blur-md rounded-3xl p-2.5 sm:p-3 shadow-2xl">
          <div class="w-full grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4 items-end max-w-4xl mx-auto">
            
            <!-- Slot 1: BED & NAPPING POD (Left) -->
            <button type="button" id="hq-slot-bed" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(bedItem.name)} - Tap to snooze!" aria-label="${escapeHtml(bedItem.name)} - Tap to snooze">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isNight ? 'border-indigo-400 shadow-[0_0_20px_rgba(99,102,241,0.3)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-primary transition-all">
                <!-- Zzz Sleep Bubble if napping -->
                ${isNapping ? `
                  <div class="absolute -top-6 text-xl animate-bounce">💤💤💤</div>
                ` : ''}
                ${bedItem.modelUrl ? `
                  ${renderInlineModel(bedItem, { controls: false })}
                ` : `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110">
                    ${bedItem.icon || bedItem.emoji}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(bedItem.name)}
                </div>
                <span class="text-[9px] text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isNapping ? 'Snoozing... 💤' : bedItem.actionPrompt || 'Take a Snooze'}
                </span>
              </div>
            </button>

            <!-- Slot 2: PET LOUNGE & TRAMPOLINE (Center-Left) -->
            <button type="button" id="hq-slot-petLounge" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(petLoungeItem.name)} - Tap to play!" aria-label="${escapeHtml(petLoungeItem.name)} - Tap to play">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 border-white/30 flex flex-col items-center justify-center p-2 text-center group-hover:border-amber-400 transition-all ${isBouncing ? 'animate-bounce border-amber-400' : ''}">
                ${isBouncing ? `
                  <div class="absolute -top-7 text-xl animate-ping">🤸💥</div>
                ` : ''}
                ${petLoungeItem.modelUrl ? `
                  ${renderInlineModel(petLoungeItem, { controls: false })}
                ` : `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 ${isBouncing ? 'animate-spin' : ''}">
                    ${petLoungeItem.icon || petLoungeItem.emoji}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(petLoungeItem.name)}
                </div>
                <span class="text-[9px] text-amber-400 font-bold bg-amber-500/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isBouncing ? 'SUPER BOING!' : petLoungeItem.actionPrompt || 'Bounce & Play'}
                </span>
              </div>
            </button>

            <!-- Slot 3: MISSION DESK & WORKSTATION (Center-Right) -->
            <button type="button" id="hq-slot-desk" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(deskItem.name)} - Tap for hologram!" aria-label="${escapeHtml(deskItem.name)} - Tap for hologram">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isHologramActive ? 'border-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.4)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-cyan-400 transition-all">
                ${deskItem.modelUrl ? `
                  ${renderInlineModel(deskItem, { controls: false })}
                ` : `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 ${isHologramActive ? 'animate-pulse' : ''}">
                    ${deskItem.icon || deskItem.emoji}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(deskItem.name)}
                </div>
                <span class="text-[9px] text-cyan-400 font-bold bg-cyan-500/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isHologramActive ? 'Holo Active 🌐' : deskItem.actionPrompt || 'Hologram Globe'}
                </span>
              </div>
            </button>

            <!-- Slot 4: DECOR & NIGHTLIGHT LAMP (Right) -->
            <button type="button" id="hq-slot-decor" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(decorItem.name)} - Tap to toggle nightlight!" aria-label="${escapeHtml(decorItem.name)} - ${isNight ? 'Turn Day' : 'Toggle Night Starlight'}">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isNight ? 'border-yellow-400 shadow-[0_0_25px_rgba(250,204,21,0.5)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-yellow-400 transition-all">
                ${decorItem.modelUrl ? renderInlineModel(decorItem, { controls: false }) : `<div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 animate-pulse">
                  ${decorItem.icon || decorItem.emoji}
                </div>`}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(decorItem.name)}
                </div>
                <span class="text-[9px] text-yellow-300 font-bold bg-yellow-500/10 px-2 py-0.5 rounded-md mt-0.5 flex items-center gap-1">
                  <span class="material-symbols-outlined text-[11px]">power_settings_new</span>
                  ${isNight ? 'Turn Day' : 'Night Starlight'}
                </span>
              </div>
            </button>

          </div>
        </div>

      </div>

    </div>

    <!-- Dental Achievement Badges & Cleansed Villains / Cleanse Album Gallery -->
    ${renderDentalBadgesAndCleanseAlbumSection(state, hero)}

    <!-- Redecorate Studio Slide-Up Drawer -->
    ${heroHQ.redecorateDrawerOpen ? renderRedecorateDrawer(state) : ''}

    <!-- All Trophies Showcase & Spotlights Gallery Modal -->
    ${isAllTrophiesShowcaseOpen ? renderAllTrophiesShowcaseModal(state, equippedWeapon) : ''}

    <!-- Trophy Inspect Modal -->
    ${selectedTrophyForModal ? renderTrophyModal(selectedTrophyForModal, state) : ''}

    <!-- Quick Gear Wardrobe Modal -->
    ${activeGearSlotForModal ? renderQuickGearModal(activeGearSlotForModal, activePet, state) : ''}

    <!-- Combat Weapon Switcher Modal -->
    ${isWeaponModalOpen ? renderWeaponModal(state, equippedWeapon) : ''}

  </div>
  `;
}

function renderDentalBadgesAndCleanseAlbumSection(state, hero) {
  const unlockedBadges = new Set(Array.isArray(hero?.dentalBadges) ? hero.dentalBadges : (state.dentalBadges || []));
  const album = typeof store.getCleanseAlbum === 'function'
    ? store.getCleanseAlbum(hero?.id)
    : (hero?.cleanseAlbum || state.cleanseAlbum || {});

  return `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- Dental Achievement Badges -->
      <section class="bg-surface-container/90 backdrop-blur-md rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest shadow-lg flex flex-col gap-3">
        <div class="flex items-center justify-between border-b border-white/10 pb-2">
          <div class="flex items-center gap-2">
            <span class="text-xl">🏅</span>
            <h2 class="font-headline text-sm sm:text-base font-black text-inverse-surface uppercase tracking-wide">
              Dental Achievement Badges (${unlockedBadges.size}/${DENTAL_BADGES.length})
            </h2>
          </div>
          <span class="text-[10px] font-black text-cyan-300 bg-cyan-950/60 border border-cyan-500/40 px-2.5 py-0.5 rounded-full">
            Tooth Defenders Milestones
          </span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          ${DENTAL_BADGES.map(badge => {
            const isUnlocked = unlockedBadges.has(badge.id);
            return `
              <div class="rounded-2xl p-2.5 border ${isUnlocked ? 'bg-cyan-950/50 border-cyan-400/70 shadow-[0_0_12px_rgba(34,211,238,0.2)]' : 'bg-surface-container-low border-dashed border-outline-variant'} flex flex-col items-center text-center gap-1">
                <span class="text-2xl">${badge.icon || '🏅'}</span>
                <span class="font-headline text-[11px] font-black ${isUnlocked ? 'text-cyan-200' : 'text-on-surface-variant'} leading-tight">${escapeHtml(badge.title || badge.name)}</span>
                <span class="text-[9px] text-on-surface-variant line-clamp-2">${escapeHtml(badge.desc)}</span>
                <span class="text-[8px] font-black uppercase px-2 py-0.5 rounded-full mt-auto ${isUnlocked ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-slate-800 text-slate-300 border border-slate-700'}">
                  ${isUnlocked ? 'Unlocked ✓' : 'Locked'}
                </span>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <!-- Cleansed Villains Gallery / Cleanse Album -->
      <section class="bg-surface-container/90 backdrop-blur-md rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest shadow-lg flex flex-col gap-3">
        <div class="flex items-center justify-between border-b border-white/10 pb-2">
          <div class="flex items-center gap-2">
            <span class="text-xl">📖✨</span>
            <h2 class="font-headline text-sm sm:text-base font-black text-inverse-surface uppercase tracking-wide">
              Cleansed Villains • Cleanse Album (${Object.keys(album).length}/${HYGIENE_BOSSES.length})
            </h2>
          </div>
          <span class="text-[10px] font-black text-emerald-300 bg-emerald-950/60 border border-emerald-500/40 px-2.5 py-0.5 rounded-full">
            Tap for Boss Rematch
          </span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[320px] overflow-y-auto pr-1">
          ${HYGIENE_BOSSES.map(boss => {
            const entry = album[boss.id] || null;
            const isCleansed = Boolean(entry && entry.cleansedCount > 0);
            const imgSrc = resolvePublicAssetUrl(isCleansed ? (boss.cleansedImage || boss.image) : boss.image);
            const bestMs = entry?.bestSpeedScrubMs;
            const bestSecStr = (typeof bestMs === 'number' && bestMs > 0)
              ? `${(bestMs / 1000).toFixed(1)}s (${bestMs}ms)`
              : null;
            const bestMult = entry?.bestSpeedScrubMultiplier || 1;

            return `
              <div class="rounded-2xl p-3 border ${isCleansed ? 'bg-emerald-950/35 border-emerald-400/60' : 'bg-surface-container-low/60 border-white/10'} flex items-center justify-between gap-2.5">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-12 h-12 rounded-xl overflow-hidden border-2 ${isCleansed ? 'border-emerald-400' : 'border-slate-700'} bg-slate-900 shrink-0 flex items-center justify-center">
                    <img src="${imgSrc}" alt="${escapeHtml(isCleansed ? boss.cleansedTitle : boss.name)}" class="w-full h-full object-cover" />
                  </div>
                  <div class="flex flex-col min-w-0">
                    <span class="font-headline text-xs font-black text-white truncate">
                      ${escapeHtml(isCleansed ? boss.cleansedTitle : boss.name)}
                    </span>
                    <span class="text-[10px] text-amber-300 font-bold truncate">
                      ${escapeHtml(boss.name)} ${isCleansed ? `• Cleansed ${entry.cleansedCount}x` : '• Not Yet Cleansed'}
                    </span>
                    ${isCleansed && bestSecStr ? `
                      <span class="text-[9px] text-cyan-300 font-black">
                        ⚡ Best Speed Scrub: ${bestSecStr} • ${bestMult}x
                      </span>
                    ` : ''}
                  </div>
                </div>
                <button data-rematch-boss-id="${boss.id}" data-boss-id="${boss.id}" class="hq-cleanse-rematch-btn shrink-0 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-[10px] font-black px-2.5 py-1.5 rounded-xl border border-cyan-200 shadow-xs active:scale-95 cursor-pointer">
                  ⚔️ Rematch
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    </div>
  `;
}

function renderRedecorateDrawer(state) {
  const heroHQ = state.heroHQ || {};
  const activeCategory = heroHQ.redecorateActiveCategory || 'themes';
  const unlockedIds = new Set(heroHQ.unlockedFurnitureIds || []);
  const equipped = heroHQ.equippedFurniture || {};
  const coins = state.selectedHero?.coins || 0;

  return `
  <div id="hq-redecorate-backdrop" class="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex flex-col justify-end animate-fade-in">
    <div id="hq-redecorate-panel" class="bg-surface-container-high border-t-4 border-primary rounded-t-[36px] p-5 max-w-4xl mx-auto w-full max-h-[85vh] flex flex-col gap-4 shadow-2xl overflow-hidden animate-slide-up">
      
      <!-- Drawer Header -->
      <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
        <div class="flex items-center gap-2">
          <span class="text-2xl">🎨</span>
          <div>
            <h3 class="font-headline text-lg font-black text-inverse-surface">
              Hero HQ Redecorate Studio
            </h3>
            <p class="text-xs text-on-surface-variant font-bold">
              Customize your hideout theme, furniture, and play mats!
            </p>
          </div>
        </div>

        <div class="flex items-center gap-3">
          <div class="flex items-center gap-1.5 bg-surface-bright px-3 py-1.5 rounded-2xl border border-amber-400/40">
            <span class="text-base">🪙</span>
            <span class="font-headline text-sm font-black text-amber-300">${coins}</span>
          </div>
          <button id="hq-close-redecorate-btn" class="bg-surface-bright hover:bg-surface-container-highest text-on-surface p-2 rounded-2xl border border-surface-container-highest chunky-btn-sm">
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
      </div>

      <!-- Category Filter Tabs -->
      ${renderTabList({
        id: 'hq-cat-tab-bar',
        ariaLabel: 'Redecorate categories',
        className: 'flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar',
        items: [
          {
            id: 'hq-cat-tab-themes',
            controls: 'hq-cat-tabpanel-themes',
            selected: activeCategory === 'themes',
            dataAttrs: { 'data-category': 'themes' },
            className: `hq-cat-tab shrink-0 px-3.5 py-2 rounded-2xl font-headline text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap chunky-btn-sm ${activeCategory === 'themes' ? 'bg-primary text-on-primary shadow-md' : 'bg-surface-bright text-on-surface-variant hover:bg-surface-container-highest'}`,
            content: '<span>🏛️</span> Themes'
          },
          ...FURNITURE_SLOTS.map((slot) => ({
            id: `hq-cat-tab-${slot.id}`,
            controls: `hq-cat-tabpanel-${slot.id}`,
            selected: activeCategory === slot.id,
            dataAttrs: { 'data-category': slot.id },
            className: `hq-cat-tab shrink-0 px-3.5 py-2 rounded-2xl font-headline text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap chunky-btn-sm ${activeCategory === slot.id ? 'bg-primary text-on-primary shadow-md' : 'bg-surface-bright text-on-surface-variant hover:bg-surface-container-highest'}`,
            content: `<span>${slot.emoji}</span> ${slot.name}`
          }))
        ]
      })}

      <!-- Items Grid -->
      <div id="hq-cat-tabpanel-${escapeHtml(activeCategory)}" role="tabpanel" aria-labelledby="hq-cat-tab-${escapeHtml(activeCategory)}" class="overflow-y-auto max-h-[50vh] pr-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${activeCategory === 'themes' ? renderThemesGrid(heroHQ) : renderFurnitureGrid(activeCategory, heroHQ, coins)}
      </div>

    </div>
  </div>
  `;
}

function renderThemesGrid(heroHQ) {
  const currentThemeId = heroHQ.themeId;

  return ROOM_THEMES.map(theme => {
    const isEquipped = currentThemeId === theme.id;
    return `
      <div class="p-4 rounded-3xl border-2 ${isEquipped ? 'border-primary bg-primary/10 shadow-[0_0_15px_rgba(46,204,113,0.3)]' : 'border-surface-container-highest bg-surface-bright/60'} flex flex-col justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="text-3xl p-2.5 rounded-2xl bg-surface-container border border-white/10">
            ${theme.emoji}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-1.5">
              <h4 class="font-headline text-sm font-black text-inverse-surface truncate">
                ${theme.shortName}
              </h4>
              ${isEquipped ? '<span class="bg-primary text-on-primary text-[9px] font-black px-2 py-0.5 rounded-full">ACTIVE</span>' : ''}
            </div>
            <p class="text-xs text-on-surface-variant line-clamp-2 mt-0.5">
              ${theme.desc}
            </p>
          </div>
        </div>

        <div class="flex items-center justify-between pt-1 border-t border-white/5">
          <span class="text-[10px] uppercase font-black tracking-wider text-primary">
            ${theme.bannerBadge}
          </span>
          ${isEquipped ? `
            <button class="bg-surface-container text-primary text-xs font-black px-3.5 py-1.5 rounded-xl border border-primary/40 cursor-default" disabled>
              Equipped ✅
            </button>
          ` : `
            <button class="hq-select-theme-btn bg-primary hover:bg-primary/90 text-on-primary text-xs font-black px-4 py-1.5 rounded-xl shadow-sm chunky-btn-sm" data-theme-id="${theme.id}">
              Apply Theme 🪄
            </button>
          `}
        </div>
      </div>
    `;
  }).join('');
}

function renderFurnitureGrid(slotId, heroHQ, userCoins) {
  const items = getFurnitureForSlot(slotId);
  const selectedHeroId = store.getState().selectedHero?.id || null;
  const unlocked = new Set(heroHQ.unlockedFurnitureIds || []);
  const equippedId = heroHQ.equippedFurniture?.[slotId];

  return items.map(item => {
    const isEquipped = equippedId === item.id;
    const isUnlocked = store.isHQFurnitureOwnedByHero
      ? store.isHQFurnitureOwnedByHero(selectedHeroId, item.id)
      : unlocked.has(item.id);
    const canAfford = userCoins >= item.costCoins;

    return `
      <div class="p-4 rounded-3xl border-2 ${isEquipped ? 'border-emerald-400 bg-emerald-500/10 shadow-[0_0_15px_rgba(16,185,129,0.3)]' : 'border-surface-container-highest bg-surface-bright/60'} flex flex-col justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="text-3xl p-2.5 rounded-2xl bg-surface-container border border-white/10 w-14 h-14 flex items-center justify-center shrink-0">
            ${item.thumbnail ? `<img src="${escapeHtml(safeImageUrl(item.thumbnail))}" alt="" loading="lazy" class="w-full h-full object-contain" />` : (item.icon || item.emoji)}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-1.5">
              <h4 class="font-headline text-sm font-black text-inverse-surface truncate">
                ${escapeHtml(item.name)}
              </h4>
              ${isEquipped ? '<span class="bg-emerald-500 text-white text-[9px] font-black px-2 py-0.5 rounded-full">IN ROOM</span>' : ''}
            </div>
            <p class="text-xs text-on-surface-variant line-clamp-2 mt-0.5">
              ${escapeHtml(item.desc)}
            </p>
          </div>
        </div>

        <!-- Action / Unlock Section -->
        <div class="flex items-center justify-between pt-1 border-t border-white/5">
          <div class="flex items-center gap-1">
            ${item.costCoins > 0 ? `
              <span class="text-xs">🪙</span>
              <span class="font-headline text-xs font-black text-amber-300">${item.costCoins}</span>
            ` : `
              <span class="text-[10px] font-black uppercase text-emerald-400">Starter Free</span>
            `}
          </div>

          <div class="flex items-center gap-1.5">
            ${isEquipped ? `
              <button class="bg-surface-container text-emerald-400 text-xs font-black px-3.5 py-1.5 rounded-xl border border-emerald-500/40 cursor-default" disabled>
                Equipped ✅
              </button>
            ` : isUnlocked ? `
              <button class="hq-equip-item-btn bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-black px-4 py-1.5 rounded-xl shadow-sm chunky-btn-sm" data-slot="${item.slot}" data-item-id="${item.id}">
                Place in Room 🪄
              </button>
            ` : `
              <button class="hq-unlock-item-btn ${canAfford ? 'bg-amber-500 hover:bg-amber-400 text-slate-950' : 'bg-surface-container text-on-surface-variant opacity-60'} text-xs font-black px-3.5 py-1.5 rounded-xl border border-amber-400/40 flex items-center gap-1 chunky-btn-sm" data-item-id="${item.id}" ${!canAfford ? 'disabled' : ''}>
                <span>🪙</span> Unlock
              </button>
            `}
          </div>
        </div>

        ${!isUnlocked && item.reqLabel ? `
          <div class="text-[10px] text-amber-300/90 font-bold bg-amber-500/10 px-2.5 py-1 rounded-xl flex items-center gap-1">
            <span class="material-symbols-outlined text-xs">lock</span>
            <span>Milestone: ${item.reqLabel}</span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function renderAllTrophiesShowcaseModal(state, equippedWeapon) {
  const heroHQ = state.heroHQ || {};
  const trophies = getTrophiesForDisplay(state);
  const featuredIds = heroHQ.featuredTrophyIds || ['rookie_hero_crest'];
  const defeatedBossIds = store.getBossColosseumState?.()?.bossesDefeated || [];
  const bossTrophyCaseCount = HYGIENE_BOSSES.filter((b) => defeatedBossIds.includes(b.id)).length;

  return `
  <div id="hq-all-trophies-modal-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 animate-fade-in font-body">
    <div class="bg-surface-container-high border-4 border-amber-400 rounded-3xl p-4 sm:p-6 max-w-2xl w-full shadow-[0_0_50px_rgba(245,158,11,0.35)] flex flex-col gap-4 animate-scale-up text-on-surface max-h-[90vh] overflow-y-auto">
      
      <!-- Modal Header -->
      <div class="flex items-center justify-between border-b border-white/10 pb-3">
        <div class="flex items-center gap-2.5">
          <div class="w-11 h-11 rounded-2xl bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center text-2xl shadow-sm">
            🏆
          </div>
          <div>
            <h3 class="font-headline text-lg sm:text-xl font-black text-inverse-surface flex items-center gap-2">
              <span>Trophy Showcase & Spotlights</span>
              <span class="text-xs bg-amber-400/20 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-full font-bold">
                ${trophies.length} Earned
              </span>
            </h3>
            <p class="text-xs text-on-surface-variant font-medium">Spotlight pedestals, battle weapon, and earned achievements!</p>
          </div>
        </div>
        <button id="hq-close-all-trophies-btn" class="w-9 h-9 rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20 transition-colors">
          <span class="material-symbols-outlined text-lg">close</span>
        </button>
      </div>

      <!-- HIGHLIGHT SLOT: Dedicated Equipped Combat Weapon -->
      <div class="bg-linear-to-r from-cyan-950/90 via-slate-900 to-blue-950/90 rounded-2xl p-4 border-2 border-cyan-400 shadow-[0_0_20px_rgba(6,182,212,0.3)] flex flex-col sm:flex-row items-center justify-between gap-3">
        <div class="flex items-center gap-3.5 w-full sm:w-auto">
          <div class="relative w-16 h-16 sm:w-18 sm:h-18 rounded-2xl bg-linear-to-br from-cyan-900 to-blue-950 border-2 border-cyan-300 flex items-center justify-center shrink-0 shadow-md p-1.5">
            ${renderRewardImage(equippedWeapon, 'w-12 h-12 object-contain drop-shadow-sm', equippedWeapon?.title || equippedWeapon?.name || 'Weapon')}
            <span class="absolute -top-1.5 -right-1.5 text-[8px] bg-cyan-400 text-slate-950 font-black px-1.5 py-0.5 rounded-md shadow-sm">
              1/1 EQUIPPED
            </span>
          </div>
          <div class="flex flex-col min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-[10px] font-black uppercase tracking-wider text-cyan-300 font-headline">Equipped Combat Weapon Slot</span>
              <span class="text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-1.5 py-0.2 rounded font-bold">Active in Battle</span>
            </div>
            <h4 class="font-headline text-base sm:text-lg font-black text-white truncate">
              ${equippedWeapon?.title || 'Laser Toothbrush Saber'}
            </h4>
            <p class="text-[11px] text-cyan-200/80 font-medium">
              ${equippedWeapon?.description || 'Focus photon beams to scrub plaque villains with maximum power!'}
            </p>
          </div>
        </div>

        <button id="hq-showcase-switch-weapon-btn" class="w-full sm:w-auto shrink-0 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-4 py-2.5 rounded-xl shadow-lg flex items-center justify-center gap-1.5 active:scale-95 transition-all">
          <span class="material-symbols-outlined text-base">swords</span>
          <span>Switch Weapon</span>
        </button>
      </div>

      <!-- Boss Trophy Case: cleansed-villain gallery, defeated vs. not-yet-defeated -->
      <div class="flex flex-col gap-2 bg-black/40 rounded-2xl p-3 border border-white/10">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-emerald-300 uppercase tracking-wider flex items-center gap-1.5">
            <span>🐲</span> Boss Trophy Case
          </span>
          <span class="text-[10px] text-white/60 font-bold">${bossTrophyCaseCount}/${HYGIENE_BOSSES.length} Cleansed</span>
        </div>
        <div class="grid grid-cols-4 sm:grid-cols-8 gap-2 pt-1">
          ${HYGIENE_BOSSES.map((boss) => {
            const isDefeated = defeatedBossIds.includes(boss.id);
            const cleansedArt = boss.cleansedImage ? resolvePublicAssetUrl(boss.cleansedImage) : '';
            return `
              <div class="flex flex-col items-center gap-1 rounded-xl p-1.5 border ${isDefeated ? 'bg-emerald-950/60 border-emerald-400/50' : 'bg-white/5 border-white/15'}" title="${escapeHtml(boss.name)}">
                <div class="w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden flex items-center justify-center ${isDefeated ? '' : 'grayscale opacity-40'} bg-slate-900/60">
                  ${cleansedArt
                    ? `<img src="${cleansedArt}" alt="${escapeHtml(boss.name)}" class="w-full h-full object-cover" onerror="this.onerror=null; this.style.display='none';" />`
                    : `<span class="text-xl">${isDefeated ? (boss.cleansedAvatar || boss.avatar || '✨') : '❓'}</span>`
                  }
                </div>
                <span class="text-[7px] font-black text-center truncate max-w-[52px] ${isDefeated ? 'text-emerald-200' : 'text-white/40'}">
                  ${isDefeated ? escapeHtml(boss.cleansedTitle || boss.name) : 'Not Yet'}
                </span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Spotlight Pedestals Mini-Overview -->
      <div class="flex flex-col gap-2 bg-black/40 rounded-2xl p-3 border border-white/10">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
            <span>✨</span> Active Back-Wall Spotlight Pedestals
          </span>
          <span class="text-[10px] text-white/60 font-bold">5 Pinned Spots</span>
        </div>
        <div class="grid grid-cols-5 gap-2 pt-1">
          ${[0, 1, 2, 3].map(slotIdx => {
            const tId = featuredIds[slotIdx];
            const trophy = tId ? trophies.find(t => t.id === tId) : null;
            if (trophy) {
              return `
                <button type="button" class="btn-reset no-squish flex flex-col items-center bg-white/5 border border-amber-400/40 rounded-xl p-1.5 cursor-pointer hover:border-amber-300 transition-colors hq-inspect-from-showcase-btn" data-trophy-id="${trophy.id}" aria-label="Inspect trophy ${escapeHtml(trophy.title)}">
                  <span class="text-2xl">${trophy.emoji}</span>
                  <span class="text-[8px] font-bold text-amber-200 truncate max-w-[50px] mt-0.5">${trophy.title}</span>
                  <span class="text-[7px] text-white/50 font-bold">#${slotIdx + 1}</span>
                </button>
              `;
            } else {
              return `
                <div class="flex flex-col items-center bg-white/5 border border-dashed border-white/20 rounded-xl p-1.5 justify-center">
                  <span class="text-xs text-white/40 font-bold">Empty</span>
                  <span class="text-[7px] text-white/40 mt-1">#${slotIdx + 1}</span>
                </div>
              `;
            }
          }).join('')}
          <!-- 5th: Weapon Slot -->
          <button type="button" id="hq-showcase-weapon-pedestal-slot" class="btn-reset no-squish flex flex-col items-center bg-cyan-950/60 border border-cyan-400 rounded-xl p-1.5 cursor-pointer hover:border-cyan-200 transition-colors" title="Combat Weapon Slot" aria-label="Switch combat weapon: ${equippedWeapon ? escapeHtml(equippedWeapon.title) : 'Weapon'}">
            <span class="text-2xl">${equippedWeapon?.icon || '⚔️'}</span>
            <span class="text-[8px] font-bold text-cyan-200 truncate max-w-[50px] mt-0.5">${equippedWeapon?.title || 'Weapon'}</span>
            <span class="text-[7px] text-cyan-300 font-bold">Weapon 1/1</span>
          </button>
        </div>
      </div>

      <!-- All Earned Trophies Section -->
      <div class="flex flex-col gap-2">
        <h4 class="font-headline text-xs font-black uppercase tracking-wider text-white/80">
          All Milestones & Crests (${trophies.length})
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[36vh] overflow-y-auto pr-1">
          ${trophies.map(trophy => `
            <div class="bg-surface-container border border-white/10 hover:border-amber-400/60 rounded-2xl p-3 flex items-center justify-between gap-2.5 transition-all">
              <button type="button" class="btn-reset no-squish flex items-center gap-2.5 min-w-0 cursor-pointer hq-inspect-from-showcase-btn text-left flex-1 rounded-xl" data-trophy-id="${trophy.id}" aria-label="Inspect trophy ${escapeHtml(trophy.title)}">
                <div class="w-12 h-12 rounded-xl bg-linear-to-br ${trophy.iconColor} border border-amber-200 flex items-center justify-center text-2xl shrink-0 shadow-sm">
                  ${trophy.emoji}
                </div>
                <div class="flex flex-col min-w-0">
                  <h5 class="font-headline text-sm font-black text-white truncate">${trophy.title}</h5>
                  <span class="text-[10px] text-amber-300/90 font-bold">${trophy.category} • ${trophy.dateEarned}</span>
                </div>
              </button>
              <button type="button" class="hq-showcase-inspect-btn bg-surface-bright hover:bg-amber-400 hover:text-slate-950 text-white text-[11px] font-black px-2.5 py-1.5 rounded-xl border border-white/20 transition-all flex items-center gap-1 shrink-0" data-trophy-id="${trophy.id}">
                <span class="material-symbols-outlined text-sm">visibility</span>
                <span>Inspect</span>
              </button>
            </div>
          `).join('')}
        </div>
      </div>

    </div>
  </div>
  `;
}

function renderTrophyModal(trophy, state) {
  const heroHQ = state.heroHQ || {};
  const featuredIds = heroHQ.featuredTrophyIds || [];

  return `
  <div id="hq-trophy-modal-backdrop" class="fixed inset-0 bg-black/70 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in">
    <div class="bg-surface-container-high border-4 border-amber-400 rounded-3xl p-6 max-w-md w-full shadow-[0_0_40px_rgba(234,179,8,0.4)] flex flex-col items-center gap-4 text-center animate-scale-up">
      
      <!-- Trophy 3D Icon & Glow -->
      <div class="relative">
        <div class="absolute -inset-3 bg-radial from-amber-400/40 via-transparent to-transparent rounded-full blur-md"></div>
        <div class="relative w-24 h-24 rounded-3xl bg-linear-to-br ${trophy.iconColor} p-1 shadow-2xl border-4 border-amber-200 flex items-center justify-center text-6xl">
          ${trophy.emoji}
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-[11px] font-black uppercase tracking-widest text-amber-400 font-headline">
          ${trophy.category}
        </span>
        <h3 class="font-headline text-xl sm:text-2xl font-black text-inverse-surface">
          ${trophy.title}
        </h3>
        <span class="text-xs text-on-surface-variant font-bold">
          Achieved: ${trophy.dateEarned}
        </span>
      </div>

      <p class="text-sm text-on-surface font-medium bg-surface-bright/80 p-3.5 rounded-2xl border border-white/10">
        ${trophy.lore}
      </p>

      <!-- Rex Spoken Voice Praise Box -->
      <div class="w-full bg-emerald-950/40 border border-emerald-400/40 p-3 rounded-2xl flex flex-col gap-2 text-left">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-emerald-300 flex items-center gap-1.5">
            <span>🦖</span> Rex Companion Praise
          </span>
          <button id="hq-speak-trophy-btn" class="bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-black px-2.5 py-1 rounded-xl flex items-center gap-1 chunky-btn-sm" data-praise="${trophy.rexPraise}">
            <span class="material-symbols-outlined text-sm">volume_up</span> Hear Rex!
          </button>
        </div>
        <p class="text-xs text-emerald-100 italic">
          "${trophy.rexPraise}"
        </p>
      </div>

      <!-- Spotlight Pin Selector -->
      <div class="w-full flex flex-col gap-2 pt-1 border-t border-white/10">
        <span class="text-xs font-headline font-black text-on-surface-variant">
          Pin to Spotlight Pedestal:
        </span>
        <div class="grid grid-cols-4 gap-2">
          ${[0, 1, 2, 3].map(slotIdx => {
            const isPinnedHere = featuredIds[slotIdx] === trophy.id;
            return `
              <button class="hq-pin-trophy-btn px-2 py-1.5 rounded-xl font-headline text-xs font-black border transition-all chunky-btn-sm ${isPinnedHere ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm' : 'bg-surface-bright text-on-surface border-white/10 hover:border-amber-400'}" data-slot="${slotIdx}" data-trophy-id="${trophy.id}">
                #${slotIdx + 1} ${isPinnedHere ? '★' : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Close Button -->
      <button id="hq-close-trophy-modal-btn" class="w-full bg-surface-bright hover:bg-surface-container-highest text-on-surface font-headline text-sm font-black py-2.5 rounded-2xl border border-surface-container-highest mt-1 chunky-btn">
        Close Inspect
      </button>

    </div>
  </div>
  `;
}

function renderGearSlotTile(slot) {
  const item = slot.item;
  const halo = slot.halo;

  return `
    <button type="button" class="btn-reset no-squish relative flex flex-col items-center cursor-pointer hq-gear-spotlight-slot transition-transform hover:scale-108 active:scale-95 group rounded-2xl" data-gear-category="${slot.category}" title="${item ? `${escapeHtml(item.name)} (${halo.badge}) - Tap to swap` : `Equip ${slot.label}`}" aria-label="${item ? `${escapeHtml(item.name)} (${halo.badge}) - Tap to swap` : `Equip ${slot.label}`}">
      <!-- Overhead Spotlight Beam -->
      <div class="absolute -top-3 w-10 h-14 bg-linear-to-b ${item ? halo.beam : 'from-white/10 to-transparent'} blur-[2px] pointer-events-none rounded-full"></div>
      
      <!-- Squircle Rounded-Corner Gear Tile -->
      <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl ${item ? `${halo.bg} border-2 ${halo.border} ${halo.haloShadow}` : 'bg-surface-container/70 border-2 border-dashed border-white/25 hover:border-cyan-400/80'} flex flex-col items-center justify-center relative overflow-hidden transition-all">
        ${item ? `
          <span class="material-symbols-outlined text-2xl sm:text-3xl ${halo.text} drop-shadow-sm">${item.icon || slot.icon}</span>
          <span class="absolute bottom-0.5 text-[8px] font-black px-1 rounded bg-black/80 ${halo.text}">L${item.level || 1}</span>
        ` : `
          <span class="material-symbols-outlined text-xl sm:text-2xl text-white/40 group-hover:text-cyan-300 transition-colors">${slot.icon}</span>
          <span class="text-[7px] font-black uppercase tracking-wider text-white/40 group-hover:text-cyan-200 mt-0.5">${slot.label}</span>
        `}
      </div>

      <!-- Mini Plaque Name Pill -->
      <div class="mt-1 px-1.5 py-0.5 rounded-md bg-black/70 border border-white/10 text-[8px] sm:text-[9px] font-black ${item ? halo.text : 'text-white/60'} text-center truncate max-w-[68px]">
        ${item ? escapeHtml(item.name) : `+ ${slot.label}`}
      </div>
    </button>
  `;
}

function renderQuickGearModal(category, activePet, state) {
  const categoryGear = getAllGearForSocket(category);
  const equippedGear = store.getEquippedPetStudioGear(activePet.id);
  const currentEquippedId = equippedGear[category];
  const catNames = { masks: 'Masks & Headwear', capes: 'Capes & Wings', armor: 'Armor & Collars', boots: 'Boots & Greaves' };

  return `
    <div id="hq-gear-modal-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in">
      <div class="bg-surface-container-high border-4 border-cyan-400/50 rounded-3xl p-5 max-w-md w-full shadow-[0_0_40px_rgba(0,210,255,0.3)] flex flex-col gap-4 animate-scale-up text-on-surface">
        
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-white/10 pb-3">
          <div class="flex items-center gap-2">
            <div class="w-10 h-10 rounded-2xl bg-cyan-950/80 border-2 border-cyan-400 flex items-center justify-center text-cyan-300">
              <span class="material-symbols-outlined text-2xl">checkroom</span>
            </div>
            <div>
              <span class="text-[10px] font-black uppercase tracking-wider text-cyan-400 font-headline">${escapeHtml(activePet.name)}'s Wardrobe</span>
              <h3 class="font-headline text-lg font-black text-white">${catNames[category] || 'Pet Gear'}</h3>
            </div>
          </div>
          <button id="hq-close-gear-modal-btn" class="w-9 h-9 rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20">
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        <!-- Gear Grid -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[340px] overflow-y-auto pr-1">
          ${categoryGear.map(item => {
            const isEquipped = currentEquippedId === item.id;
            const halo = getGearHaloStyle(item.level || 1);
            const isOwned = store.isGearOwned(item);
            const price = store.getGearPrice(item);
            return `
              <div class="p-3 rounded-2xl border-2 ${isEquipped ? `${halo.border} ${halo.bg} ${halo.haloShadow}` : !isOwned ? 'border-white/10 bg-surface-container/60 opacity-80' : 'border-white/10 bg-surface-container/80 hover:border-white/30'} flex flex-col justify-between gap-2.5 transition-all">
                <div class="flex items-start gap-2.5">
                  <div class="w-11 h-11 rounded-xl ${halo.bg} border ${halo.border} flex items-center justify-center shrink-0">
                    <span class="material-symbols-outlined text-2xl ${halo.text}">${!isOwned ? 'lock' : item.icon}</span>
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1">
                      <h4 class="font-headline text-xs font-black text-white truncate">${escapeHtml(item.name)}</h4>
                    </div>
                    <span class="text-[9px] font-black ${halo.text} block">${halo.badge}</span>
                    <span class="text-[10px] text-emerald-300 font-bold block mt-0.5">${item.statBonusLabel || ''}</span>
                  </div>
                </div>

                <div class="pt-1.5 border-t border-white/10 flex items-center justify-between">
                  ${isEquipped ? `
                    <button class="hq-unequip-gear-slot-btn bg-surface-container text-amber-300 hover:text-amber-200 text-[10px] font-black px-3 py-1.5 rounded-xl border border-amber-400/40 w-full active:scale-95" data-category="${category}">
                      Unequip ✕
                    </button>
                  ` : !isOwned ? `
                    <button class="hq-buy-gear-piece-btn bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black px-3 py-1.5 rounded-xl shadow-sm w-full active:scale-95 flex items-center justify-center gap-1" data-category="${category}" data-gear-id="${item.id}">
                      <span>🪙 ${price}</span>
                    </button>
                  ` : `
                    <button class="hq-equip-gear-piece-btn bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[10px] font-black px-3 py-1.5 rounded-xl shadow-sm w-full active:scale-95 flex items-center justify-center gap-1" data-category="${category}" data-gear-id="${item.id}">
                      <span>Equip</span>
                      <span class="material-symbols-outlined text-xs">arrow_forward</span>
                    </button>
                  `}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderWeaponModal(state, equippedWeapon) {
  const hero = state.selectedHero || {};
  const heroInventory = Array.isArray(hero.inventory) ? hero.inventory : ['laser_toothbrush'];
  const allWeapons = [
    ...DIGITAL_REWARDS_CATALOG.filter(item => item.category === 'Weapons'),
    ...(state.digitalGear || []).filter(item => item.category === 'Weapons' && !DIGITAL_REWARDS_CATALOG.some(d => d.id === item.id))
  ];

  return `
  <div id="hq-weapon-modal-backdrop" class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in font-body">
    <div class="bg-surface-container-high border-4 border-cyan-400 rounded-3xl p-5 max-w-lg w-full shadow-[0_0_40px_rgba(6,182,212,0.4)] flex flex-col gap-4 animate-scale-up text-on-surface max-h-[90vh] overflow-y-auto">
      
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-white/10 pb-3">
        <div class="flex items-center gap-2.5">
          <div class="w-10 h-10 rounded-2xl bg-cyan-950/80 border-2 border-cyan-400 flex items-center justify-center text-2xl shadow-sm">
            ⚔️
          </div>
          <div>
            <h3 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-1.5">
              <span>Combat Weapon Arsenal</span>
              <span class="text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 px-2 py-0.5 rounded-full uppercase">1 Equipped / Battle</span>
            </h3>
            <p class="text-xs text-on-surface-variant font-medium">Equip 1 favorite weapon per AR Toothbrush Battle!</p>
          </div>
        </div>
        <button id="hq-close-weapon-modal-btn" class="w-9 h-9 rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20">
          <span class="material-symbols-outlined text-lg">close</span>
        </button>
      </div>

      <!-- Currently Equipped Weapon Feature Card -->
      <div class="bg-linear-to-r from-cyan-950/80 via-slate-900 to-blue-950/80 rounded-2xl p-4 border-2 border-cyan-400/60 shadow-lg flex items-center gap-3.5">
        <div class="w-16 h-16 rounded-2xl bg-cyan-900/60 border border-cyan-400 flex items-center justify-center shrink-0 p-1">
          ${renderRewardImage(equippedWeapon, 'w-full h-full object-contain drop-shadow-sm', equippedWeapon?.title || equippedWeapon?.name || 'Weapon')}
        </div>
        <div class="flex flex-col flex-1 min-w-0">
          <span class="text-[10px] font-black uppercase tracking-wider text-cyan-300 font-headline">Currently Equipped in Battle</span>
          <h4 class="font-headline text-base font-black text-white truncate">${escapeHtml(equippedWeapon?.title) || 'Laser Toothbrush Saber'}</h4>
          <span class="text-xs font-bold text-emerald-400 flex items-center gap-1">
            <span class="material-symbols-outlined text-sm">bolt</span>
            ${equippedWeapon?.statBonus || '+20% Battle Scrub Damage'}
          </span>
        </div>
        <div class="bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 px-3 py-1 rounded-xl text-xs font-black uppercase">
          Active
        </div>
      </div>

      <!-- Weapons Grid -->
      <div class="flex flex-col gap-2">
        <h4 class="font-headline text-xs font-black uppercase tracking-wider text-amber-300 flex items-center gap-1">
          <span>🎒</span> Your Weapons Collection
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${allWeapons.map(weapon => {
            const isOwned = heroInventory.includes(weapon.id) || heroInventory.includes(weapon.title);
            const isEquipped = (equippedWeapon?.id === weapon.id) || (equippedWeapon?.title === weapon.title);

            return `
              <div class="bg-surface-container rounded-2xl p-3.5 border-2 ${isEquipped ? 'border-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.3)]' : isOwned ? 'border-surface-container-highest hover:border-cyan-500/50' : 'border-surface-container-highest/40 opacity-70'} flex flex-col justify-between gap-3">
                <div class="flex items-start gap-3">
                  <div class="w-12 h-12 rounded-xl bg-surface-container-high border border-white/10 flex items-center justify-center p-1 shrink-0">
                    ${renderRewardImage(weapon, 'w-full h-full object-contain', weapon.title || weapon.name)}
                  </div>
                  <div class="flex flex-col flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-1">
                      <h5 class="font-headline text-xs font-black text-inverse-surface truncate">${escapeHtml(weapon.title)}</h5>
                      ${isEquipped ? '<span class="text-[9px] bg-cyan-400 text-slate-950 font-black px-1.5 py-0.5 rounded">Active</span>' : ''}
                    </div>
                    <span class="text-[10px] text-emerald-400 font-bold">${weapon.statBonus || '+20% Damage'}</span>
                    <p class="text-[10px] text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(weapon.desc) || ''}</p>
                  </div>
                </div>

                <div class="flex items-center justify-between pt-2 border-t border-white/10">
                  <button class="hq-weapon-voice-preview-btn text-[10px] font-bold text-cyan-300 hover:text-cyan-200 flex items-center gap-1" data-weapon-id="${weapon.id}">
                    <span class="material-symbols-outlined text-xs">volume_up</span>
                    <span>Rex Voice</span>
                  </button>
                  ${isEquipped ? `
                    <span class="text-xs font-black text-emerald-400 flex items-center gap-1">
                      <span class="material-symbols-outlined text-sm">check_circle</span>
                      Equipped
                    </span>
                  ` : isOwned ? `
                    <button class="hq-equip-specific-weapon-btn bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-3.5 py-1.5 rounded-xl border border-cyan-300 shadow-sm chunky-btn-sm active:scale-95" data-weapon-id="${weapon.id}">
                      Equip for Battle
                    </button>
                  ` : `
                    <button class="hq-go-shop-weapon-btn bg-surface-container-high hover:bg-secondary text-inverse-surface hover:text-on-secondary font-headline text-xs font-black px-3 py-1 rounded-xl border border-white/20 transition-all flex items-center gap-1" data-weapon-id="${weapon.id}">
                      <span>Unlock 🪙 ${weapon.costCoins || 50}</span>
                    </button>
                  `}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

    </div>
  </div>
  `;
}

export function attachHeroHQListeners() {
  // Initialize 3D Roaming Companion Pet in Hero HQ
  const activePetForViewer = store.getActivePet ? store.getActivePet() : null;
  const hqPetController = initPet3DViewer('hq-roaming-pet-3d', {
    petId: activePetForViewer?.key || 'rex',
    stage: 1,
    mode: 'hq'
  });
  // See PetPenView.js's identical registration for why this is needed --
  // Pet3DViewer.js alone never stops this canvas's RAF loop on navigate-away.
  if (hqPetController) registerActiveCanvas(hqPetController);

  // Cleanse Album Boss Rematch Buttons
  document.querySelectorAll('[data-rematch-boss-id]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bossId = btn.getAttribute('data-rematch-boss-id');
      if (!bossId) return;
      Sound.tap();
      setExplicitBossSelection(true);
      if (typeof store.setSelectedBossId === 'function') {
        store.setSelectedBossId(bossId);
      }
      if (store.state) {
        store.state.selectedBossId = bossId;
        store.state.hasExplicitBossSelection = true;
      }
      store.navigate('battle');
    });
  });

  const container = document.querySelector('.hero-hq-container');
  if (!container) return;

  // Speak welcoming greeting once when entering HQ
  if (!hasSpokenHQGreeting) {
    hasSpokenHQGreeting = true;
    const state = store.getState();
    const hero = state.selectedHero || {};
    const heroHQ = state.heroHQ || {};
    const theme = getHQTheme(heroHQ.themeId);
    setTimeout(() => {
      speakRex(`Welcome to Hero HQ, ${hero.name || 'Hero'}! Your secret hideout is in ${theme.shortName} mode! Tap anywhere to explore!`);
    }, 600);
  }

  // 1. Back to Dashboard
  const backBtn = document.getElementById('hq-back-dashboard-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.navigate('dashboard');
    });
  }


  // 2. Day / Night Toggle
  const nightToggleBtn = document.getElementById('hq-toggle-night-btn');
  if (nightToggleBtn) {
    nightToggleBtn.addEventListener('click', () => {
      Sound.lightSwitch();
      store.toggleHQNightMode();
    });
  }

  // 3. Open Redecorate Drawer
  const openRedecorateBtn = document.getElementById('hq-open-redecorate-btn');
  if (openRedecorateBtn) {
    openRedecorateBtn.addEventListener('click', () => {
      Sound.bloop();
      store.setHQRedecorateDrawer(true);
    });
  }

  // 4. Close Redecorate Drawer
  const closeRedecorateBtn = document.getElementById('hq-close-redecorate-btn');
  if (closeRedecorateBtn) {
    closeRedecorateBtn.addEventListener('click', () => {
      Sound.pop();
      activePreviewItem = null;
      store.setHQRedecorateDrawer(false);
    });
  }
  const redecorateBackdrop = document.getElementById('hq-redecorate-backdrop');
  if (redecorateBackdrop) {
    redecorateBackdrop.addEventListener('click', (e) => {
      if (e.target === redecorateBackdrop) {
        activePreviewItem = null;
        store.setHQRedecorateDrawer(false);
      }
    });
  }

  // 5. Category Tabs in Redecorate Drawer
  const selectHqCatTab = (cat) => {
    if (!cat) return;
    Sound.bloop();
    store.setHQRedecorateDrawer(true, cat);
  };
  document.querySelectorAll('.hq-cat-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      selectHqCatTab(tab.getAttribute('data-category'));
    });
  });
  attachTabListKeyboard('hq-cat-tab-bar', (tabEl) => {
    selectHqCatTab(tabEl.getAttribute('data-category'));
  });
  preserveScrollPosition('hq-cat-tab-bar');

  // 6. Select Theme
  document.querySelectorAll('.hq-select-theme-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const themeId = btn.getAttribute('data-theme-id');
      store.setHQTheme(themeId);
      Sound.sparkle();
      speakRex(`New hideout theme activated! Looks incredible, Little Hero!`);
    });
  });

  // 7. Equip Furniture Item
  document.querySelectorAll('.hq-equip-item-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const slot = btn.getAttribute('data-slot');
      const itemId = btn.getAttribute('data-item-id');
      activePreviewItem = null;
      store.equipHQFurniture(slot, itemId);
      Sound.placeFurniture();
    });
  });

  // 8. Unlock Furniture Item (Token Purchase)
  document.querySelectorAll('.hq-unlock-item-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const itemId = btn.getAttribute('data-item-id');
      const res = store.unlockHQFurniture(itemId, true);
      if (!res.success) {
        Sound.pop();
        speakRex(res.reason || `Not enough ${HABIT_COINS} yet! Complete chores to earn more!`);
      }
    });
  });

  // 9. Cancel Live Preview
  const cancelPreviewBtn = document.getElementById('hq-cancel-preview-btn');
  if (cancelPreviewBtn) {
    cancelPreviewBtn.addEventListener('click', () => {
      activePreviewItem = null;
      Sound.pop();
      store.notify();
    });
  }

  // 10. Interactive Furniture Slots
  const currentEquippedFurniture = store.getState().heroHQ?.equippedFurniture || {};

  // A. Bed Nap
  const bedSlot = document.getElementById('hq-slot-bed');
  if (bedSlot) {
    bedSlot.addEventListener('click', () => {
      if (isNapping) return;
      isNapping = true;
      Sound.snore();
      hqPetController?.triggerHeadScratch();
      const equippedBed = currentEquippedFurniture.bed;
      if (equippedBed && store.interactWithHQFurniture) {
        store.interactWithHQFurniture(equippedBed);
      } else {
        speakRex("Zzz... Power nap engaged! Dreaming of victory against Sugar Bugs! 🦖💤");
      }
      store.notify();
      if (napTimeout) clearTimeout(napTimeout);
      napTimeout = setTimeout(() => {
        isNapping = false;
        store.notify();
      }, 3500);
    });
  }

  // B. Trampoline / Pet Lounge Bounce
  const loungeSlot = document.getElementById('hq-slot-petLounge');
  if (loungeSlot) {
    loungeSlot.addEventListener('click', () => {
      if (isBouncing) return;
      isBouncing = true;
      Sound.boing();
      hqPetController?.triggerBellyTickle();
      const equippedLounge = currentEquippedFurniture.petLounge;
      if (equippedLounge && store.interactWithHQFurniture) {
        store.interactWithHQFurniture(equippedLounge);
      } else {
        speakRex("WHEEEE! Look at that high jump flip! Superhero bounce! 🤸✨");
      }
      try {
        confetti({
          particleCount: 40,
          spread: 60,
          origin: { y: 0.7 }
        });
      } catch (e) {}
      store.notify();
      if (bounceTimeout) clearTimeout(bounceTimeout);
      bounceTimeout = setTimeout(() => {
        isBouncing = false;
        store.notify();
      }, 2500);
    });
  }

  // C. Mission Desk Hologram Activation
  const deskSlot = document.getElementById('hq-slot-desk');
  if (deskSlot) {
    deskSlot.addEventListener('click', () => {
      isHologramActive = !isHologramActive;
      Sound.hologram();
      const equippedDesk = currentEquippedFurniture.desk;
      if (equippedDesk && store.interactWithHQFurniture) {
        store.interactWithHQFurniture(equippedDesk);
      } else if (isHologramActive) {
        speakRex("Mission Hologram Online! Reviewing today's heroic routine status!");
      }
      store.notify();
    });
  }

  const closeHoloBtn = document.getElementById('hq-close-hologram-btn');
  if (closeHoloBtn) {
    closeHoloBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      isHologramActive = false;
      Sound.pop();
      store.notify();
    });
  }

  // D. Decor / Nightlight Lamp Toggle
  const decorSlot = document.getElementById('hq-slot-decor');
  if (decorSlot) {
    decorSlot.addEventListener('click', () => {
      Sound.lightSwitch();
      store.toggleHQNightMode();
    });
  }

  // E. Rug Hop
  const rugSlot = document.getElementById('hq-slot-rug');
  if (rugSlot) {
    rugSlot.addEventListener('click', () => {
      Sound.rubberPop();
      speakRex("Hop hop! The play mat is ready for toy car races and hero training!");
    });
  }

  // 11. Free-Roaming Companion Pet Petting
  const roamingPet = document.getElementById('hq-roaming-pet');
  if (roamingPet) {
    roamingPet.addEventListener('click', () => {
      Sound.boing();
      Sound.sparkle();
      const hero = store.getState().selectedHero || {};
      speakRex(`Hehehe, hugs! You are my best friend and favorite superhero, ${hero.name || 'partner'}! ❤️`);
      try {
        confetti({
          particleCount: 30,
          spread: 50,
          origin: { y: 0.6 },
          colors: ['#ff6b6b', '#f06595', '#ffd43b']
        });
      } catch (e) {}
    });
  }

  // 12. Trophy Inspect Modal
  document.querySelectorAll('[data-inspect-trophy-id]').forEach(el => {
    el.addEventListener('click', () => {
      const trophyId = el.getAttribute('data-inspect-trophy-id');
      const trophies = getTrophiesForDisplay(store.getState());
      selectedTrophyForModal = trophies.find(t => t.id === trophyId) || null;
      Sound.sparkle();
      store.notify();
    });
  });

  const closeTrophyBtn = document.getElementById('hq-close-trophy-modal-btn');
  if (closeTrophyBtn) {
    closeTrophyBtn.addEventListener('click', () => {
      selectedTrophyForModal = null;
      Sound.pop();
      store.notify();
    });
  }
  const trophyModalBackdrop = document.getElementById('hq-trophy-modal-backdrop');
  if (trophyModalBackdrop) {
    trophyModalBackdrop.addEventListener('click', (e) => {
      if (e.target === trophyModalBackdrop) {
        selectedTrophyForModal = null;
        store.notify();
      }
    });
  }

  // 13. Hear Rex Praise
  const speakTrophyBtn = document.getElementById('hq-speak-trophy-btn');
  if (speakTrophyBtn) {
    speakTrophyBtn.addEventListener('click', () => {
      const praise = speakTrophyBtn.getAttribute('data-praise');
      if (praise) {
        speakRex(praise);
      }
    });
  }

  // 14. Pin Trophy to Spotlight Pedestal
  document.querySelectorAll('.hq-pin-trophy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const slotIdx = parseInt(btn.getAttribute('data-slot'), 10);
      const trophyId = btn.getAttribute('data-trophy-id');
      store.setFeaturedTrophy(slotIdx, trophyId);
      Sound.fanfare();
      speakRex(`Pinned to Spotlight #${slotIdx + 1}! It looks majestic up there!`);
      selectedTrophyForModal = null;
    });
  });

  // 15. View All Trophies Showcase & Spotlights Gallery
  const viewAllTrophiesBtn = document.getElementById('hq-view-all-trophies-btn');
  if (viewAllTrophiesBtn) {
    viewAllTrophiesBtn.addEventListener('click', () => {
      isAllTrophiesShowcaseOpen = true;
      Sound.bloop();
      store.notify();
    });
  }

  // 15b. Close All Trophies Showcase Modal
  const closeAllTrophiesBtn = document.getElementById('hq-close-all-trophies-btn');
  if (closeAllTrophiesBtn) {
    closeAllTrophiesBtn.addEventListener('click', () => {
      isAllTrophiesShowcaseOpen = false;
      Sound.pop();
      store.notify();
    });
  }
  const allTrophiesModalBackdrop = document.getElementById('hq-all-trophies-modal-backdrop');
  if (allTrophiesModalBackdrop) {
    allTrophiesModalBackdrop.addEventListener('click', (e) => {
      if (e.target === allTrophiesModalBackdrop) {
        isAllTrophiesShowcaseOpen = false;
        Sound.pop();
        store.notify();
      }
    });
  }

  // 15c. Switch Weapon from Showcase Modal
  const switchWeaponFromShowcase = document.getElementById('hq-showcase-switch-weapon-btn');
  if (switchWeaponFromShowcase) {
    switchWeaponFromShowcase.addEventListener('click', () => {
      isAllTrophiesShowcaseOpen = false;
      isWeaponModalOpen = true;
      Sound.bloop();
      store.notify();
    });
  }
  const showcaseWeaponPedestalSlot = document.getElementById('hq-showcase-weapon-pedestal-slot');
  if (showcaseWeaponPedestalSlot) {
    showcaseWeaponPedestalSlot.addEventListener('click', () => {
      isAllTrophiesShowcaseOpen = false;
      isWeaponModalOpen = true;
      Sound.bloop();
      store.notify();
    });
  }

  // 15d. Inspect Trophy from Showcase Modal
  document.querySelectorAll('.hq-showcase-inspect-btn, .hq-inspect-from-showcase-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trophyId = btn.getAttribute('data-trophy-id');
      const trophies = getTrophiesForDisplay(store.getState());
      const trophy = trophies.find(t => t.id === trophyId);
      if (trophy) {
        isAllTrophiesShowcaseOpen = false;
        selectedTrophyForModal = trophy;
        Sound.bloop();
        store.notify();
      }
    });
  });

  // 16. Gear Spotlight Slots Click -> Open Quick Wardrobe Modal
  document.querySelectorAll('.hq-gear-spotlight-slot').forEach(slotEl => {
    slotEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = slotEl.getAttribute('data-gear-category');
      activeGearSlotForModal = cat;
      Sound.bloop();
      store.notify();
    });
  });

  // 17. Close Gear Modal
  const closeGearModalBtn = document.getElementById('hq-close-gear-modal-btn');
  if (closeGearModalBtn) {
    closeGearModalBtn.addEventListener('click', () => {
      activeGearSlotForModal = null;
      Sound.pop();
      store.notify();
    });
  }

  const gearModalBackdrop = document.getElementById('hq-gear-modal-backdrop');
  if (gearModalBackdrop) {
    gearModalBackdrop.addEventListener('click', (e) => {
      if (e.target === gearModalBackdrop) {
        activeGearSlotForModal = null;
        Sound.pop();
        store.notify();
      }
    });
  }

  // 18. Equip Gear Piece
  document.querySelectorAll('.hq-equip-gear-piece-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = btn.getAttribute('data-category');
      const gearId = btn.getAttribute('data-gear-id');
      const activePet = store.getActivePet();
      const item = getGearItem(cat, gearId);
      if (!item || !store.isGearOwned(item)) return;
      store.equipPetStudioGear(activePet.id, cat, gearId);
      Sound.gearSnap();
      try {
        confetti({ particleCount: 35, spread: 50, origin: { y: 0.6 } });
      } catch (err) {}
      activeGearSlotForModal = null;
      store.notify();
    });
  });

  // 18b. Buy & Equip Gear Piece (unowned)
  document.querySelectorAll('.hq-buy-gear-piece-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = btn.getAttribute('data-category');
      const gearId = btn.getAttribute('data-gear-id');
      const activePet = store.getActivePet();
      const item = getGearItem(cat, gearId);
      if (!item) return;
      const bought = store.buyAndEquipGear(activePet.id, cat, item);
      if (bought) {
        try {
          confetti({ particleCount: 35, spread: 50, origin: { y: 0.6 } });
        } catch (err) {}
        activeGearSlotForModal = null;
      }
      store.notify();
    });
  });

  // 19. Unequip Gear Slot
  document.querySelectorAll('.hq-unequip-gear-slot-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = btn.getAttribute('data-category');
      const activePet = store.getActivePet();
      store.equipPetStudioGear(activePet.id, cat, null);
      Sound.click();
      activeGearSlotForModal = null;
      store.notify();
    });
  });

  // 20. Weapon Spotlight Click -> Open Weapon Arsenal Switcher Modal
  const weaponSpotlightPedestal = document.getElementById('hq-weapon-spotlight-pedestal');
  if (weaponSpotlightPedestal) {
    weaponSpotlightPedestal.addEventListener('click', () => {
      isWeaponModalOpen = true;
      Sound.bloop();
      store.notify();
    });
  }

  // 21. Close Weapon Modal
  const closeWeaponModalBtn = document.getElementById('hq-close-weapon-modal-btn');
  if (closeWeaponModalBtn) {
    closeWeaponModalBtn.addEventListener('click', () => {
      isWeaponModalOpen = false;
      Sound.pop();
      store.notify();
    });
  }
  const weaponModalBackdrop = document.getElementById('hq-weapon-modal-backdrop');
  if (weaponModalBackdrop) {
    weaponModalBackdrop.addEventListener('click', (e) => {
      if (e.target === weaponModalBackdrop) {
        isWeaponModalOpen = false;
        Sound.pop();
        store.notify();
      }
    });
  }

  // 22. Equip Specific Weapon
  document.querySelectorAll('.hq-equip-specific-weapon-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const weaponId = btn.getAttribute('data-weapon-id');
      const equipped = store.equipHeroWeapon(weaponId);
      if (equipped) {
        Sound.gearSnap();
        try {
          confetti({ particleCount: 35, spread: 55, origin: { y: 0.6 } });
        } catch (err) {}
        const weapon = (store.getState().digitalGear || []).find(g => g.id === weaponId) ||
                       DIGITAL_REWARDS_CATALOG.find(g => g.id === weaponId);
        if (weapon?.voiceLine) {
          speakRex(weapon.voiceLine);
        } else {
          speakRex(`Equipped ${weapon?.title || 'weapon'}! Ready to scrub cavity villains!`);
        }
        isWeaponModalOpen = false;
        store.notify();
      }
    });
  });

  // 23. Weapon Voice Line Preview
  document.querySelectorAll('.hq-weapon-voice-preview-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const weaponId = btn.getAttribute('data-weapon-id');
      const weapon = (store.getState().digitalGear || []).find(g => g.id === weaponId) ||
                     DIGITAL_REWARDS_CATALOG.find(g => g.id === weaponId);
      if (weapon?.voiceLine) {
        speakRex(weapon.voiceLine);
      } else {
        speakRex(`That ${weapon?.title || 'weapon'} has awesome hero power!`);
      }
    });
  });

  // 24. Go to Shop for Weapon
  document.querySelectorAll('.hq-go-shop-weapon-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      isWeaponModalOpen = false;
      Sound.whoosh();
      store.setActiveView('shop');
    });
  });
}
