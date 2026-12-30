import { store } from '../state/store.js';
import { openShopBattleGear } from '../routing/kidShortcuts.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { HABIT_COINS, getCompanionCopy } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderPortraitFrame } from '../utils/portraitFrame.js';
import { renderInlineModel } from '../utils/inlineModel.js';
import { speakRex } from '../services/voiceService.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { renderRewardImage } from '../utils/rewardGraphics.js';
import { getShopCollection } from '../data/collectibles.js';
import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import { TOY_FURNITURE } from '../data/toyItems.js';
import { isInFamilyShop, lookForNewItems } from '../services/newShopItems.js';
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
  getGearHaloStyle,
} from '../data/petGearStudioData.js';
import { getPetLevelData, calculatePetStatBonus } from '../data/petsData.js';
import { preserveScrollPosition } from '../utils/scrollPreserve.js';
import {
  renderTabList,
  renderToggleButton,
  renderDisclosureButton,
  attachTabListKeyboard,
  renderDecorativeIcon,
  buildLabelInName
} from '../utils/ariaControls.js';
import { HYGIENE_BOSSES, DENTAL_BADGES } from '../data/hygieneBossesData.js';
import { EXPEDITION_ARTIFACTS, getExpeditionBiome } from '../data/petExpeditionsData.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import {
  attachTwoTapConfirm,
  formatPurchaseConfirmLabel,
  SHOP_ARMED_CLASS
} from '../utils/twoTapConfirm.js';

// Local UI state for interactive widgets and modals
let selectedTrophyForModal = null;
let selectedArtifactId = null;
let isWeaponModalOpen = false;
let isAllTrophiesShowcaseOpen = false;
let targetPinSlot = null;
let isHologramActive = false;
let isNapping = false;
let isBouncing = false;
let napTimeout = null;
let bounceTimeout = null;
let greetingTimeout = null;
let hasSpokenHQGreeting = false;

function safeAssetImageUrl(rawUrl, fallbackAsset = '') {
  const fallback = fallbackAsset ? resolvePublicAssetUrl(fallbackAsset) : '';
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const validatedRaw = safeImageUrl(rawUrl, '');
  if (!validatedRaw) return fallback;
  return safeImageUrl(resolvePublicAssetUrl(validatedRaw), fallback);
}

function safeNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function teardownHeroHQView() {
  if (napTimeout) {
    clearTimeout(napTimeout);
    napTimeout = null;
  }
  if (bounceTimeout) {
    clearTimeout(bounceTimeout);
    bounceTimeout = null;
  }
  if (greetingTimeout) {
    clearTimeout(greetingTimeout);
    greetingTimeout = null;
  }
  selectedTrophyForModal = null;
  isWeaponModalOpen = false;
  isAllTrophiesShowcaseOpen = false;
  isHologramActive = false;
  isNapping = false;
  isBouncing = false;
  targetPinSlot = null;
  selectedArtifactId = null;
}

export const abandonSession = teardownHeroHQView;

export function resetSession() {
  teardownHeroHQView();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

/** What can stand on the shelf: the trophies that were won, then what the kid got in the Shop. */
function trophiesToShow(state, stats) {
  const won = getTrophiesForDisplay(state, stats);
  return [...won, ...getShopCollection(state, won)];
}

const renderTrophyPicture = (trophy) =>
  trophy.item ? renderRewardImage(trophy.item, 'w-full h-full object-contain drop-shadow-sm', '') : escapeHtml(trophy.emoji);

export function resolveHeroHQViewModel(state = store.getState()) {
  const safeState = state || {};
  const hero = safeState.selectedHero || {};
  const heroId = hero.id || null;
  const defaultHQ = createDefaultHeroHQ(hero);
  const baseHQ = typeof store.getHeroHQ === 'function' ? store.getHeroHQ(heroId) : (hero.heroHQ || safeState.heroHQ);
  const stateHQ = safeState.heroHQ || {};

  const equippedFurniture = {
    ...defaultHQ.equippedFurniture,
    ...(baseHQ?.placedFurniture || baseHQ?.equippedFurniture || {})
  };

  const featuredTrophyIds = Array.isArray(hero.featuredTrophyIds)
    ? hero.featuredTrophyIds
    : (Array.isArray(baseHQ?.featuredTrophyIds)
      ? baseHQ.featuredTrophyIds
      : (Array.isArray(stateHQ.featuredTrophyIds) ? stateHQ.featuredTrophyIds : defaultHQ.featuredTrophyIds));

  const heroHQ = {
    ...defaultHQ,
    ...(baseHQ || {}),
    themeId: baseHQ?.activeTheme || baseHQ?.themeId || defaultHQ.themeId,
    isNightMode: baseHQ?.isNightMode !== undefined ? Boolean(baseHQ.isNightMode) : Boolean(defaultHQ.isNightMode),
    equippedFurniture,
    featuredTrophyIds,
    redecorateDrawerOpen: Boolean(stateHQ.redecorateDrawerOpen),
    redecorateActiveCategory: stateHQ.redecorateActiveCategory || defaultHQ.redecorateActiveCategory || 'themes'
  };

  const rawBalance = typeof store.getHeroBalance === 'function'
    ? store.getHeroBalance(heroId, 'HABIT_TOKENS')
    : hero.coins;
  const coins = Number(rawBalance ?? 0) || 0;

  return {
    hero,
    heroId,
    heroHQ,
    coins,
    equipped: equippedFurniture,
    featuredTrophyIds
  };
}

export function renderHeroHQView() {
  const state = store.getState();
  const viewModel = resolveHeroHQViewModel(state);
  const { hero, heroHQ, coins, equipped, featuredTrophyIds } = viewModel;

  const currentTheme = getHQTheme(heroHQ.themeId);
  const isNight = Boolean(heroHQ.isNightMode);
  const activePet = (store.getActivePet ? store.getActivePet() : null) || { id: '1', key: 'rex', avatar: 'assets/pets/rex.webp', emoji: '🐾' };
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

  const bedItem = getFurnitureItem(equipped.bed) || FURNITURE_ITEMS[0];
  const petLoungeItem = getFurnitureItem(equipped.petLounge) || FURNITURE_ITEMS[5];
  const deskItem = getFurnitureItem(equipped.desk) || FURNITURE_ITEMS[10];
  const decorItem = getFurnitureItem(equipped.decor) || FURNITURE_ITEMS[15];
  const rugItem = getFurnitureItem(equipped.rug) || FURNITURE_ITEMS[20];

  const hqStats = typeof store.getHeroHQProgressionStats === 'function'
    ? store.getHeroHQProgressionStats(hero?.id)
    : null;
  const trophies = trophiesToShow(state, hqStats);
  const featuredTrophies = [0, 1, 2, 3].map(slotIdx => {
    const tId = featuredTrophyIds[slotIdx];
    return tId ? trophies.find(t => t.id === tId) || null : null;
  });

  const petReaction = isNapping ? 'napping' : (isBouncing ? 'bouncing' : 'idle');
  const petReactionClass = isNapping ? 'hq-pet-napping' : (isBouncing ? 'hq-pet-bouncing' : '');
  const petFigurineAnimClass = isNapping
    ? 'hq-pet-napping'
    : (isBouncing ? 'hq-pet-bouncing' : 'animate-float-gentle');
  const petSpeechText = isNapping
    ? 'Zzz... Power nap! 💤'
    : (isBouncing
      ? 'WHEEEE! Super bounce! ✨'
      : (isNight ? 'Nighty night, Hero! 🌙' : `${escapeHtml(activePet.shortName || activePet.name)} is ready for action! ⚡`));

  const equippedWeapon = store.getEquippedHeroWeaponObject ? store.getEquippedHeroWeaponObject() : (store.getEquippedHeroWeapon ? store.getEquippedHeroWeapon(true) : null);

  // Calculate per-hero habit stats for the Hologram Globe
  const brushStreak = hqStats ? hqStats.brushStreak : 0;
  const choresDone = hqStats ? hqStats.choreCount : 0;
  const totalTrophies = trophies.length;

  return `
  <div class="hero-hq-container max-w-5xl mx-auto px-3 pt-3 pb-safe-28 flex flex-col gap-4 animate-fade-in select-none relative font-body">

    <!-- Top Action & Navigation Bar -->
    <div class="flex flex-wrap items-center justify-between gap-3 bg-surface-container/90 backdrop-blur-md px-4 py-3 rounded-3xl border-2 border-surface-container-highest shadow-md z-30">
      <div class="flex items-center gap-3">
        ${renderIconButton({ icon: 'arrow_back', label: 'Back to Quests', id: 'hq-back-dashboard-btn', className: 'bg-surface-bright hover:bg-surface-container-highest text-primary p-2.5 min-w-[44px] min-h-[44px] rounded-2xl border border-primary/30 transition-all flex items-center justify-center chunky-btn-sm', title: 'Back to Quests', iconClass: 'text-xl' })}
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
            ${escapeHtml(currentTheme.name)}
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
          ${renderIcon(isNight ? 'bedtime' : 'light_mode', { className: 'text-base' })}
          <span class="hidden sm:inline">${isNight ? 'Night Starlight' : 'Daylight Mode'}</span>
        `
        })}

        <!-- Redecorate Studio Button -->
        <button id="hq-open-redecorate-btn" class="bg-linear-to-r from-primary to-emerald-500 hover:from-primary/90 hover:to-emerald-400 text-on-primary px-4 py-2 min-h-[44px] rounded-2xl font-headline text-xs font-black border-2 border-emerald-300 shadow-md flex items-center gap-1.5 chunky-btn-sm">
          ${renderIcon('palette', { className: 'text-base' })}
          <span>Redecorate</span>
        </button>

        <!-- Tokens Counter -->
        <div class="flex items-center gap-1 bg-surface-bright/90 px-3 py-1.5 rounded-2xl border border-amber-400/40 shadow-inner">
          <span class="text-sm">🪙</span>
          <span class="font-headline text-xs font-black text-amber-300">${safeNumber(coins, 0)}</span>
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
            ${renderIcon('military_tech', { className: 'text-sm' })}
            All Trophies (${totalTrophies})
          </button>
        </div>

        <!-- 5 Featured Spotlight Pedestals (4 Trophies + 1 Active Combat Weapon) -->
        <div class="grid grid-cols-5 gap-1.5 sm:gap-3 max-w-3xl mx-auto w-full pt-1">
          ${featuredTrophies.map((trophy, idx) => {
            if (trophy) {
              return `
                <button type="button" class="btn-reset no-squish group relative flex flex-col items-center cursor-pointer transition-transform hover:scale-105 rounded-2xl min-w-[44px] min-h-[44px]" data-inspect-trophy-id="${escapeHtml(trophy.id)}">
                  <!-- Spotlight Beam -->
                  <div class="absolute -top-4 w-10 sm:w-12 h-16 bg-linear-to-b from-yellow-300/20 to-transparent blur-[2px] pointer-events-none rounded-full"></div>
                  <!-- Trophy 3D Icon & Pedestal -->
                  <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-linear-to-br ${escapeHtml(trophy.iconColor)} p-0.5 shadow-[0_0_15px_rgba(234,179,8,0.4)] border-2 border-yellow-200 flex items-center justify-center text-xl sm:text-3xl animate-pulse" aria-hidden="true">
                    ${renderTrophyPicture(trophy)}
                  </div>
                  <!-- Mini Plaque -->
                  <div class="mt-1.5 px-1.5 sm:px-2 py-0.5 rounded-lg bg-black/60 border border-yellow-400/40 text-[9px] sm:text-[10px] leading-tight font-black text-amber-200 text-center line-clamp-2 break-words w-full max-w-[74px] sm:max-w-[110px]">
                    ${escapeHtml(trophy.title)}
                  </div>
                  <span class="text-[7px] sm:text-[8px] text-white/60 font-bold uppercase tracking-widest mt-0.5">Trophy #${idx + 1}</span>
                  <span class="sr-only">, inspect trophy</span>
                </button>
              `;
            } else {
              return `
                <button type="button" class="btn-reset no-squish flex flex-col items-center justify-center cursor-pointer rounded-2xl min-w-[44px] min-h-[44px]" data-pin-slot="${idx}">
                  <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-white/5 border-2 border-dashed slot-empty-accessible flex flex-col items-center justify-center hover:border-amber-400 hover:text-amber-300 transition-colors">
                    ${renderIcon('add', { className: 'text-base sm:text-xl' })}
                  </div>
                  <span class="text-[8px] sm:text-[9px] text-muted-accessible font-black mt-1 uppercase">Trophy #${idx + 1}</span>
                  <span class="sr-only">, pin a trophy to spotlight slot</span>
                </button>
              `;
            }
          }).join('')}

          <!-- 5th Pedestal: Dedicated Equipped Weapon Spotlight -->
          <button type="button" id="hq-weapon-spotlight-pedestal" class="btn-reset no-squish group relative flex flex-col items-center cursor-pointer transition-transform hover:scale-105 rounded-2xl min-w-[44px] min-h-[44px]" title="Equipped Combat Weapon - Tap to view & switch weapons!">
            <!-- Spotlight Beam -->
            <div class="absolute -top-4 w-10 sm:w-12 h-16 bg-linear-to-b from-cyan-400/30 to-transparent blur-[2px] pointer-events-none rounded-full"></div>
            <!-- Weapon 3D Icon & Pedestal -->
            <div class="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-linear-to-br from-cyan-900/90 to-blue-950/90 p-1 shadow-[0_0_15px_rgba(6,182,212,0.6)] border-2 border-cyan-400 flex items-center justify-center relative overflow-hidden group-hover:border-cyan-200">
              ${renderRewardImage(equippedWeapon, 'w-8 h-8 sm:w-10 sm:h-10 object-contain drop-shadow-sm', '')}
              <span class="absolute top-0.5 right-0.5 text-[7px] bg-cyan-400 text-slate-950 font-black px-1 rounded-xs shadow-sm">1/1</span>
            </div>
            <!-- Mini Plaque -->
            <div class="mt-1.5 px-1.5 sm:px-2 py-0.5 rounded-lg bg-black/80 border border-cyan-400/50 text-[9px] sm:text-[10px] leading-tight font-black text-cyan-200 text-center w-full max-w-[74px] sm:max-w-[110px] flex items-center gap-0.5 justify-center">
              ${renderDecorativeIcon('⚔️', { className: 'shrink-0' })}
              <span class="line-clamp-2 break-words">${equippedWeapon ? escapeHtml(equippedWeapon.title) : 'Weapon'}</span>
            </div>
            <span class="text-[7px] sm:text-[8px] text-cyan-300 font-bold uppercase tracking-widest mt-0.5">Weapon Slot</span>
            <span class="sr-only">, tap to view and switch weapons</span>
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
          
          <!-- Center Floor Rug Backdrop (Decorative ellipse beneath elevated companion stage) -->
          <div aria-hidden="true" class="absolute w-80 sm:w-96 h-36 sm:h-44 rounded-[60px] bg-linear-to-r from-amber-500/20 via-emerald-500/20 to-cyan-500/20 border-2 border-white/20 shadow-inner flex flex-col items-center justify-center pointer-events-none">
            ${rugItem.modelUrl ? renderInlineModel(rugItem, { style: 'width:150px;height:80px;background:transparent;pointer-events:none;', controls: false }) : renderRoomPicture(rugItem, 'h-28 w-60')}
          </div>

          <!-- Elevated Companion Pet Stage & Flanking 4-Category Gear Spotlights -->
          <div class="relative z-20 flex items-center justify-center gap-3 sm:gap-6 pointer-events-auto">
            
            <!-- Left Gear Flank: Masks (top) & Capes (bottom) -->
            <div class="flex flex-col gap-2.5 sm:gap-3.5 items-center">
              ${renderGearSlotTile(gearSlotDefinitions[0])}
              ${renderGearSlotTile(gearSlotDefinitions[1])}
            </div>

            <!-- Center: Elevated 2D Figurine Companion Pedestal -->
            <button type="button" id="hq-roaming-pet" data-pet-reaction="${petReaction}" class="btn-reset no-squish flex flex-col items-center cursor-pointer transition-transform hover:scale-105 group select-none rounded-3xl ${petReactionClass}" title="${escapeHtml(activePet.name)} - Tap to cuddle!">
              <!-- Speech Bubble -->
              <div class="mb-1.5 bg-surface-container-highest/95 backdrop-blur-md text-on-surface text-[10px] sm:text-xs font-black px-3 py-1 rounded-full shadow-lg border-2 ${isNapping ? 'border-indigo-400' : isBouncing ? 'border-amber-400' : 'border-emerald-400'} animate-bounce flex items-center gap-1.5 z-10">
                ${renderDecorativeIcon(isNapping ? '💤' : isBouncing ? '✨' : '🐾')}
                <span>${petSpeechText}</span>
              </div>

              <!-- Figurine Medallion & Pedestal Glow -->
              <div class="relative w-32 h-36 sm:w-40 sm:h-44 flex flex-col items-center justify-center">
                <!-- Radial Pedestal Beam Aura -->
                <div class="absolute inset-0 bg-radial ${isNapping ? 'from-indigo-400/35 via-purple-400/15' : isBouncing ? 'from-amber-400/40 via-emerald-400/20' : 'from-emerald-400/30 via-cyan-400/10'} to-transparent rounded-full blur-md animate-pulse pointer-events-none"></div>
                ${isNapping ? '<span class="absolute -top-2 right-1 text-lg animate-bounce pointer-events-none z-20" aria-hidden="true">💤</span>' : ''}
                ${isBouncing ? '<span class="absolute -top-2 -left-1 text-lg animate-ping pointer-events-none z-20" aria-hidden="true">✨</span><span class="absolute top-2 -right-1 text-base animate-bounce pointer-events-none z-20" aria-hidden="true">⭐</span>' : ''}
                
                <!-- Glowing Circular Medallion Portrait -->
                <div class="relative z-10 ${petFigurineAnimClass} transition-transform group-hover:scale-105">
                  ${renderPortraitFrame({
                    src: safeAssetImageUrl(activePet.avatar || `assets/pets/${activePet.key || 'rex'}.webp`, 'assets/pets/rex.webp'),
                    alt: '',
                    frameClass: `w-28 h-28 sm:w-36 sm:h-36 border-4 ${isNapping ? 'border-indigo-400 shadow-[0_0_24px_rgba(129,140,248,0.55)]' : isBouncing ? 'border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.6)]' : 'border-emerald-400 shadow-[0_0_24px_rgba(46,204,113,0.55)]'} ring-2 ring-white/25 bg-surface-container-highest`
                  })}
                </div>

                <!-- Pedestal Ring Base -->
                <div class="relative z-0 -mt-3 w-28 sm:w-32 h-6 rounded-full bg-surface-container-highest/80 border-t-2 border-emerald-400/60 shadow-[0_0_15px_rgba(46,204,113,0.5)] flex items-center justify-center pointer-events-none">
                  <div class="w-20 sm:w-24 h-3 rounded-full bg-surface-container-high/60"></div>
                </div>
              </div>

              <!-- Pet Name & Level Pill -->
              <div class="mt-1.5 flex items-center gap-1.5 bg-surface-container-lowest/90 border border-white/20 px-3 py-1 rounded-full shadow-md">
                ${renderDecorativeIcon(activePet.emoji || '🐾', { className: 'text-xs' })}
                <span class="font-headline text-xs font-black text-white">${escapeHtml(activePet.name)}</span>
                <span class="text-[10px] font-black px-2 py-0.5 rounded-full ${petLevelData.badgeColor}">
                  Lv.${safeNumber(petLevel, 1)}
                </span>
              </div>
              <span class="text-[9px] font-bold text-amber-300 mt-0.5 drop-shadow-sm">
                ${escapeHtml(petStatBonus.label)} ${activePet.habitBonus ? `• ${escapeHtml(String(activePet.habitBonus).split(':')[0])}` : ''}
              </span>
              <span class="sr-only">, tap to cuddle</span>
            </button>

            <!-- Right Gear Flank: Armor (top) & Boots (bottom) -->
            <div class="flex flex-col gap-2.5 sm:gap-3.5 items-center">
              ${renderGearSlotTile(gearSlotDefinitions[2])}
              ${renderGearSlotTile(gearSlotDefinitions[3])}
            </div>
          </div>

          <!-- Unobstructed Floor Rug Label Pill (Positioned cleanly below the pedestal & name badge) -->
          <button type="button" id="hq-slot-rug" class="btn-reset no-squish relative z-20 mt-3 min-h-[44px] px-4 py-2 rounded-full bg-black/55 hover:bg-black/70 border border-white/20 hover:border-amber-300 shadow-md inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 pointer-events-auto" title="${escapeHtml(rugItem.name)} - Tap to play!">
            <span class="text-[11px] font-headline font-black text-white/90 tracking-wide">
              ${escapeHtml(rugItem.name)}
            </span>
            <span class="sr-only">, tap to play</span>
          </button>
        </div>

        <!-- Hologram Quest HUD Overlay (If desk is clicked) -->
        ${isHologramActive ? `
          <div id="hq-hologram-hud" class="absolute top-8 right-6 z-30 bg-cyan-950/90 backdrop-blur-md p-4 rounded-3xl border-2 border-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.5)] text-cyan-200 max-w-xs animate-scale-up flex flex-col gap-2">
            <div class="flex items-center justify-between border-b border-cyan-500/30 pb-1.5">
              <div class="flex items-center gap-1.5 text-xs font-headline font-black uppercase text-cyan-300">
                ${renderIcon('cyclone', { className: 'text-sm animate-spin' })}
                Mission Holo-Status
              </div>
              <button type="button" id="hq-close-hologram-btn" aria-label="Close Mission Holo-Status" class="touch-target-min rounded-lg text-cyan-400 hover:text-white text-xs font-black cursor-pointer">
                ${renderIcon('close', { className: 'text-sm' })}
              </button>
            </div>
            <div class="text-[11px] font-bold space-y-1">
              <div class="flex justify-between">
                <span>🔥 Brushing Streak:</span>
                <span class="font-black text-amber-300">${safeNumber(brushStreak, 0)} Days</span>
              </div>
              <div class="flex justify-between">
                <span>🛡️ Chores Mastered:</span>
                <span class="font-black text-emerald-300">${safeNumber(choresDone, 0)} Done</span>
              </div>
              <div class="flex justify-between">
                <span>🏆 Trophies Displayed:</span>
                <span class="font-black text-yellow-300">${safeNumber(totalTrophies, 0)} Cups</span>
              </div>
              <div class="flex justify-between">
                <span>🪙 ${HABIT_COINS}:</span>
                <span class="font-black text-cyan-300">${safeNumber(coins, 0)}</span>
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
            <button type="button" id="hq-slot-bed" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(bedItem.name)} - Tap to snooze!">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isNight ? 'border-indigo-400 shadow-[0_0_20px_rgba(99,102,241,0.3)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-primary transition-all">
                <!-- Zzz Sleep Bubble if napping -->
                ${isNapping ? `
                  <div class="absolute -top-6 text-xl animate-bounce" aria-hidden="true">💤💤💤</div>
                ` : ''}
                ${renderRoomItem(bedItem) || `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110" aria-hidden="true">
                    ${escapeHtml(bedItem.icon || bedItem.emoji)}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(bedItem.name)}
                </div>
                <span class="text-[9px] text-primary font-bold bg-primary/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isNapping ? 'Snoozing... 💤' : escapeHtml(bedItem.actionPrompt || 'Take a Snooze')}
                </span>
              </div>
            </button>

            <!-- Slot 2: PET LOUNGE & TRAMPOLINE (Center-Left) -->
            <button type="button" id="hq-slot-petLounge" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(petLoungeItem.name)} - Tap to play!">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 border-white/30 flex flex-col items-center justify-center p-2 text-center group-hover:border-amber-400 transition-all ${isBouncing ? 'animate-bounce border-amber-400' : ''}">
                ${isBouncing ? `
                  <div class="absolute -top-7 text-xl animate-ping" aria-hidden="true">🤸💥</div>
                ` : ''}
                ${renderRoomItem(petLoungeItem) || `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 ${isBouncing ? 'animate-spin' : ''}" aria-hidden="true">
                    ${escapeHtml(petLoungeItem.icon || petLoungeItem.emoji)}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(petLoungeItem.name)}
                </div>
                <span class="text-[9px] text-amber-400 font-bold bg-amber-500/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isBouncing ? 'SUPER BOING!' : escapeHtml(petLoungeItem.actionPrompt || 'Bounce & Play')}
                </span>
              </div>
            </button>

            <!-- Slot 3: MISSION DESK & WORKSTATION (Center-Right) -->
            <button type="button" id="hq-slot-desk" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(deskItem.name)} - Tap for hologram!">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isHologramActive ? 'border-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.4)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-cyan-400 transition-all">
                ${renderRoomItem(deskItem) || `
                  <div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 ${isHologramActive ? 'animate-pulse' : ''}" aria-hidden="true">
                    ${escapeHtml(deskItem.icon || deskItem.emoji)}
                  </div>
                `}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(deskItem.name)}
                </div>
                <span class="text-[9px] text-cyan-400 font-bold bg-cyan-500/10 px-2 py-0.5 rounded-md mt-0.5">
                  ${isHologramActive ? 'Holo Active 🌐' : escapeHtml(deskItem.actionPrompt || 'Hologram Globe')}
                </span>
              </div>
            </button>

            <!-- Slot 4: DECOR & NIGHTLIGHT LAMP (Right) -->
            <button type="button" id="hq-slot-decor" class="btn-reset no-squish flex flex-col items-center cursor-pointer group transition-transform hover:-translate-y-1 w-full rounded-3xl" title="${escapeHtml(decorItem.name)} - Tap to toggle nightlight!">
              <div class="relative w-full max-w-[140px] h-28 sm:h-32 rounded-3xl bg-surface-container/80 backdrop-blur-xs border-2 ${isNight ? 'border-yellow-400 shadow-[0_0_25px_rgba(250,204,21,0.5)]' : 'border-white/30'} flex flex-col items-center justify-center p-2 text-center group-hover:border-yellow-400 transition-all">
                ${renderRoomItem(decorItem) || `<div class="text-3xl sm:text-4xl transition-transform group-hover:scale-110 animate-pulse" aria-hidden="true">
                  ${escapeHtml(decorItem.icon || decorItem.emoji)}
                </div>`}
                <div class="text-[10px] font-headline font-black text-inverse-surface truncate w-full mt-1">
                  ${escapeHtml(decorItem.name)}
                </div>
                <span class="text-[9px] text-yellow-300 font-bold bg-yellow-500/10 px-2 py-0.5 rounded-md mt-0.5 flex items-center gap-1">
                  ${renderIcon('power_settings_new', { className: 'text-[11px]' })}
                  ${isNight ? 'Turn Day' : 'Night Starlight'}
                </span>
                <span class="sr-only">, toggle lighting</span>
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
                <span class="text-2xl">${escapeHtml(badge.icon || '🏅')}</span>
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
            const imgSrc = safeAssetImageUrl(
              isCleansed ? (boss.cleansedImage || boss.image) : boss.image,
              isCleansed ? '/assets/bosses/sugar_bandit_cleansed.webp' : '/assets/bosses/sugar_bandit.webp'
            );
            const bestMs = entry?.bestSpeedScrubMs;
            const bestSecStr = (typeof bestMs === 'number' && Number.isFinite(bestMs) && bestMs > 0)
              ? `${(bestMs / 1000).toFixed(1)}s (${bestMs}ms)`
              : null;
            const bestMult = safeNumber(entry?.bestSpeedScrubMultiplier, 1);

            return `
              <div class="rounded-2xl p-3 border ${isCleansed ? 'bg-emerald-950/35 border-emerald-400/60' : 'bg-surface-container-low/60 border-white/10'} flex items-center justify-between gap-2.5">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-12 h-12 rounded-xl overflow-hidden border-2 ${isCleansed ? 'border-emerald-400' : 'border-slate-700'} bg-slate-900 shrink-0 flex items-center justify-center">
                    <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(isCleansed ? (boss.cleansedTitle || boss.name) : boss.name)}" class="w-full h-full object-cover" />
                  </div>
                  <div class="flex flex-col min-w-0">
                    <span class="font-headline text-xs font-black text-white truncate">
                      ${escapeHtml(isCleansed ? (boss.cleansedTitle || boss.name) : boss.name)}
                    </span>
                    <span class="text-[10px] text-amber-300 font-bold truncate">
                      ${escapeHtml(boss.name)} ${isCleansed ? `• Cleansed ${safeNumber(entry.cleansedCount, 0)}x` : '• Not Yet Cleansed'}
                    </span>
                    ${isCleansed && bestSecStr ? `
                      <span class="text-[9px] text-cyan-300 font-black">
                        ⚡ Best Speed Scrub: ${bestSecStr} • ${bestMult}x
                      </span>
                    ` : ''}
                  </div>
                </div>
                <button data-rematch-boss-id="${escapeHtml(boss.id)}" data-boss-id="${escapeHtml(boss.id)}" class="hq-cleanse-rematch-btn shrink-0 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-[10px] font-black px-2.5 py-1.5 rounded-xl border border-cyan-200 shadow-xs active:scale-95 cursor-pointer">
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
  const viewModel = resolveHeroHQViewModel(state);
  const { heroHQ, coins } = viewModel;
  const activeCategory = heroHQ.redecorateActiveCategory || 'themes';

  return `
  <div id="hq-redecorate-backdrop" data-modal-backdrop class="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex flex-col justify-end animate-fade-in">
    <div id="hq-redecorate-panel" ${modalDialogAttrs('hq-redecorate', 'hq-redecorate-title')} class="bg-surface-container-high border-t-4 border-primary rounded-t-[36px] pt-5 pb-safe-5 px-safe-5 max-w-4xl mx-auto w-full max-h-[85vh] flex flex-col gap-4 shadow-2xl overflow-hidden animate-slide-up">
      
      <!-- Drawer Header -->
      <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
        <div class="flex items-center gap-2">
          <span class="text-2xl">🎨</span>
          <div>
            <h3 id="hq-redecorate-title" class="font-headline text-lg font-black text-inverse-surface">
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
            <span class="font-headline text-sm font-black text-amber-300">${safeNumber(coins, 0)}</span>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Redecorate', id: 'hq-close-redecorate-btn', className: 'bg-surface-bright hover:bg-surface-container-highest text-on-surface p-2 rounded-2xl border border-surface-container-highest chunky-btn-sm', iconClass: 'text-lg' })}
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
        ${activeCategory === 'themes' ? renderThemesGrid(heroHQ) : renderFurnitureGrid(activeCategory, viewModel)}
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
            ${escapeHtml(theme.emoji)}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-1.5">
              <h4 class="font-headline text-sm font-black text-inverse-surface truncate">
                ${escapeHtml(theme.shortName)}
              </h4>
              ${isEquipped ? '<span class="bg-primary text-on-primary text-[9px] font-black px-2 py-0.5 rounded-full">ACTIVE</span>' : ''}
            </div>
            <p class="text-xs text-on-surface-variant line-clamp-2 mt-0.5">
              ${escapeHtml(theme.desc)}
            </p>
          </div>
        </div>

        <div class="flex items-center justify-between pt-1 border-t border-white/5">
          <span class="text-[10px] uppercase font-black tracking-wider text-primary">
            ${escapeHtml(theme.bannerBadge)}
          </span>
          ${isEquipped ? `
            <button class="bg-surface-container text-primary text-xs font-black px-3.5 py-1.5 rounded-xl border border-primary/40 cursor-default" disabled>
              Equipped ✅
            </button>
          ` : `
            <button class="hq-select-theme-btn bg-primary hover:bg-primary/90 text-on-primary text-xs font-black px-4 py-1.5 rounded-xl shadow-sm chunky-btn-sm" data-theme-id="${escapeHtml(theme.id)}">
              Apply Theme 🪄
            </button>
          `}
        </div>
      </div>
    `;
  }).join('');
}

/** The newer furniture has a picture and no model. */
function renderRoomPicture(item, size) {
  const src = item.thumbnail ? safeImageUrl(item.thumbnail, '') : '';
  return src ? `<img src="${escapeHtml(src)}" alt="" class="${size} object-contain pointer-events-none" />` : '';
}

function renderRoomItem(item) {
  return item.modelUrl ? renderInlineModel(item, { controls: false }) : renderRoomPicture(item, 'h-14 sm:h-16 w-full transition-transform group-hover:scale-110');
}

function renderFurnitureGrid(slotId, viewModel) {
  const items = getFurnitureForSlot(slotId).filter((item) => store.isHQFurnitureOwnedByHero(store.state.selectedHero?.id, item.id)
    || (store.isShopItemVisibleToHero(item) && isInFamilyShop(item)));
  const resolved = viewModel && viewModel.heroHQ ? viewModel : resolveHeroHQViewModel(store.getState());
  const selectedHeroId = resolved.heroId;
  const heroHQ = resolved.heroHQ;
  const userCoins = resolved.coins;
  const unlocked = new Set(heroHQ.unlockedFurnitureIds || []);
  const equippedId = heroHQ.equippedFurniture?.[slotId];

  return items.map(item => {
    const isEquipped = equippedId === item.id;
    const isUnlocked = store.isHQFurnitureOwnedByHero
      ? store.isHQFurnitureOwnedByHero(selectedHeroId, item.id)
      : unlocked.has(item.id);
    const costCoins = safeNumber(item.costCoins, 0);
    const canAfford = safeNumber(userCoins, 0) >= costCoins;
    const safeThumb = item.thumbnail ? safeImageUrl(item.thumbnail, '') : '';

    return `
      <div class="p-4 rounded-3xl border-2 ${isEquipped ? 'border-emerald-400 bg-emerald-500/10 shadow-[0_0_15px_rgba(16,185,129,0.3)]' : 'border-surface-container-highest bg-surface-bright/60'} flex flex-col justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="text-3xl p-2.5 rounded-2xl bg-surface-container border border-white/10 w-14 h-14 flex items-center justify-center shrink-0">
            ${safeThumb ? `<img src="${escapeHtml(safeThumb)}" alt="" loading="lazy" class="w-full h-full object-contain" />` : escapeHtml(item.icon || item.emoji)}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-1.5">
              <h4 class="font-headline text-sm font-black text-inverse-surface truncate">
                ${escapeHtml(item.name)}
              </h4>
              ${isEquipped ? '<span class="badge-accent-primary text-[9px] font-black px-2 py-0.5 rounded-full">IN ROOM</span>' : ''}
            </div>
            <p class="text-xs text-on-surface-variant line-clamp-2 mt-0.5">
              ${escapeHtml(item.desc)}
            </p>
          </div>
        </div>

        <!-- Action / Unlock Section -->
        <div class="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-white/5">
          <div class="flex items-center gap-1">
            ${costCoins > 0 ? `
              <span class="text-xs">🪙</span>
              <span class="font-headline text-xs font-black text-amber-300">${escapeHtml(costCoins)}</span>
            ` : `
              <span class="text-[10px] font-black uppercase text-emerald-400">Starter Free</span>
            `}
          </div>

          <div class="flex items-center gap-1.5 flex-wrap justify-end">
            ${isEquipped ? `
              <button type="button" class="bg-surface-container text-emerald-400 text-xs font-black px-3.5 py-1.5 rounded-xl border border-emerald-500/40 cursor-default" disabled>
                Equipped ✅
              </button>
            ` : isUnlocked ? `
              <button type="button" class="hq-equip-item-btn btn-accent-primary min-h-[44px] text-xs font-black px-4 py-1.5 rounded-xl shadow-sm chunky-btn-sm" data-slot="${escapeHtml(item.slot)}" data-item-id="${escapeHtml(item.id)}">
                Place in Room 🪄
              </button>
            ` : `
              <button type="button" class="hq-unlock-item-btn min-h-[44px] ${canAfford ? 'bg-amber-500 hover:bg-amber-400 text-slate-950' : 'bg-surface-container text-on-surface-variant opacity-60'} text-xs font-black px-3.5 py-1.5 rounded-xl border border-amber-400/40 flex items-center gap-1 chunky-btn-sm" data-item-id="${escapeHtml(item.id)}" data-cost-coins="${escapeHtml(costCoins)}" ${!canAfford ? 'disabled' : ''}>
                <span>🪙</span> <span data-confirm-label>Unlock</span>
              </button>
            `}
          </div>
        </div>

        ${!isUnlocked && item.reqLabel ? `
          <div class="text-[10px] text-amber-300/90 font-bold bg-amber-500/10 px-2.5 py-1 rounded-xl flex items-center gap-1">
            ${renderIcon('lock', { className: 'text-xs' })}
            <span>Milestone: ${escapeHtml(item.reqLabel)}</span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function renderAllTrophiesShowcaseModal(state, equippedWeapon) {
  const { hero, featuredTrophyIds } = resolveHeroHQViewModel(state);
  const hqStats = typeof store.getHeroHQProgressionStats === 'function'
    ? store.getHeroHQProgressionStats(hero?.id)
    : null;
  const trophies = trophiesToShow(state, hqStats);
  const featuredIds = featuredTrophyIds || ['rookie_hero_crest'];
  const defeatedBossIds = store.getBossColosseumState?.()?.bossesDefeated || [];
  const bossTrophyCaseCount = HYGIENE_BOSSES.filter((b) => defeatedBossIds.includes(b.id)).length;
  const isTargetingSlot = targetPinSlot !== null && targetPinSlot >= 0 && targetPinSlot < 4;

  // Build per-hero Expedition Relics shelf entries (catalog + any extra earned artifacts)
  const rawUnlockedArtifacts = Array.isArray(hqStats?.unlockedArtifacts)
    ? hqStats.unlockedArtifacts
    : (Array.isArray(hero?.unlockedArtifacts) ? hero.unlockedArtifacts : []);
  const unlockedById = new Map();
  rawUnlockedArtifacts.forEach((art) => {
    if (!art) return;
    if (typeof art === 'string') {
      const match = EXPEDITION_ARTIFACTS.find((a) => a.id === art);
      unlockedById.set(art, match || { id: art, name: art, emoji: '✨', rarity: 'Rare', desc: 'A rare treasure discovered on a pet expedition!' });
    } else if (typeof art === 'object' && art.id) {
      unlockedById.set(art.id, art);
    }
  });
  const catalogRelicIds = new Set(EXPEDITION_ARTIFACTS.map((a) => a.id));
  const relicEntries = [
    ...EXPEDITION_ARTIFACTS.map((catalogArt) => {
      const earned = unlockedById.get(catalogArt.id) || null;
      return {
        ...(earned ? { ...catalogArt, ...earned } : catalogArt),
        isUnlocked: Boolean(earned)
      };
    }),
    ...Array.from(unlockedById.values())
      .filter((art) => !catalogRelicIds.has(art.id))
      .map((art) => ({ ...art, isUnlocked: true }))
  ];
  const unlockedRelicsCount = relicEntries.filter((r) => r.isUnlocked).length;
  const inspectedRelic = selectedArtifactId
    ? relicEntries.find((r) => r.id === selectedArtifactId) || null
    : null;
  const inspectedBiome = inspectedRelic?.biomeId ? getExpeditionBiome(inspectedRelic.biomeId) : null;

  return `
  <div id="hq-all-trophies-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 animate-fade-in font-body">
    <div ${modalDialogAttrs('hq-all-trophies', 'hq-all-trophies-title')} class="bg-surface-container-high border-4 border-amber-400 rounded-3xl p-4 sm:p-6 max-w-2xl w-full shadow-[0_0_50px_rgba(245,158,11,0.35)] flex flex-col gap-4 animate-scale-up text-on-surface max-h-[90vh] overflow-y-auto">
      
      <!-- Modal Header -->
      <div class="flex items-center justify-between border-b border-white/10 pb-3">
        <div class="flex items-center gap-2.5">
          <div class="w-11 h-11 rounded-2xl bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center text-2xl shadow-sm">
            🏆
          </div>
          <div>
            <h3 id="hq-all-trophies-title" class="font-headline text-lg sm:text-xl font-black text-inverse-surface flex items-center gap-2">
              <span>All Trophies Showcase</span>
              <span class="text-xs bg-amber-400/20 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-full font-bold">
                ${trophies.length} Earned
              </span>
            </h3>
            <p class="text-xs text-on-surface-variant font-medium">Spotlight pedestals, battle weapon, and earned achievements!</p>
          </div>
        </div>
        ${renderIconButton({ icon: 'close', label: 'Close All Trophies', id: 'hq-close-all-trophies-btn', className: 'min-w-[44px] min-h-[44px] rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20 transition-colors', iconClass: 'text-lg' })}
      </div>

      ${isTargetingSlot ? `
      <!-- Amber Target Slot Banner -->
      <div id="hq-pin-target-banner" class="px-4 py-3 rounded-2xl bg-amber-500/15 border border-amber-400/50 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-amber-300">
          ${renderIcon('push_pin', { className: 'text-lg' })}
          <span class="font-headline text-sm font-black">Pinning to Spotlight Trophy #${targetPinSlot + 1}</span>
        </div>
        <span class="text-xs font-bold text-amber-100">Tap any trophy below to display it!</span>
      </div>
      ` : ''}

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
              ${escapeHtml(equippedWeapon?.title || 'Laser Toothbrush Saber')}
            </h4>
            <p class="text-[11px] text-cyan-200/80 font-medium">
              ${escapeHtml(equippedWeapon?.description || 'Focus photon beams to scrub plaque villains with maximum power!')}
            </p>
          </div>
        </div>

        <button id="hq-showcase-switch-weapon-btn" class="w-full sm:w-auto shrink-0 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-4 py-2.5 rounded-xl shadow-lg flex items-center justify-center gap-1.5 active:scale-95 transition-all">
          ${renderIcon('swords', { className: 'text-base' })}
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
            const cleansedArt = boss.cleansedImage ? safeAssetImageUrl(boss.cleansedImage, '') : '';
            return `
              <div class="flex flex-col items-center gap-1 rounded-xl p-1.5 border ${isDefeated ? 'bg-emerald-950/60 border-emerald-400/50' : 'bg-white/5 border-white/15'}" title="${escapeHtml(boss.name)}">
                <div class="w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden flex items-center justify-center ${isDefeated ? '' : 'grayscale opacity-40'} bg-slate-900/60">
                  ${cleansedArt
                    ? `<img src="${escapeHtml(cleansedArt)}" alt="${escapeHtml(boss.name)}" class="w-full h-full object-cover" onerror="this.onerror=null; this.style.display='none';" />`
                    : `<span class="text-xl">${isDefeated ? escapeHtml(boss.cleansedAvatar || boss.avatar || '✨') : '❓'}</span>`
                  }
                </div>
                <span class="text-[7px] font-black text-center truncate max-w-[52px] ${isDefeated ? 'text-emerald-200' : 'text-muted-accessible'}">
                  ${isDefeated ? escapeHtml(boss.cleansedTitle || boss.name) : 'Not Yet'}
                </span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Expedition Relics Shelf: active hero's unlockedArtifacts + locked silhouettes -->
      <div id="hq-expedition-relics-shelf" class="flex flex-col gap-2 bg-black/40 rounded-2xl p-3 border border-purple-400/30">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-purple-300 uppercase tracking-wider flex items-center gap-1.5">
            <span>🧭</span> Expedition Relics
          </span>
          <span class="text-[10px] text-purple-200/80 font-bold">${unlockedRelicsCount}/${relicEntries.length} Discovered</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          ${relicEntries.map((relic) => {
            const isSelected = inspectedRelic?.id === relic.id;
            const biome = relic.biomeId ? getExpeditionBiome(relic.biomeId) : null;
            const rarityTone = relic.rarity === 'Legendary'
              ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
              : (relic.rarity === 'Epic'
                ? 'bg-purple-500/20 text-purple-200 border-purple-400/50'
                : 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50');
            return renderDisclosureButton({
              expanded: isSelected,
              controls: 'hq-artifact-inspect-panel',
              dataAttrs: {
                'data-inspect-artifact-id': relic.id,
                'data-artifact-unlocked': relic.isUnlocked ? 'true' : 'false'
              },
              className: `btn-reset no-squish min-h-[44px] flex flex-col items-center gap-1 rounded-xl p-2 border transition-all cursor-pointer text-center ${relic.isUnlocked
                ? `bg-purple-950/60 ${isSelected ? 'border-amber-300 ring-2 ring-amber-400/50' : 'border-purple-400/50 hover:border-amber-300'}`
                : `bg-white/5 border-dashed ${isSelected ? 'border-purple-300' : 'border-white/15 hover:border-white/30'}`}`,
              title: relic.isUnlocked ? relic.name : `Locked Relic (${biome?.name || 'Pet Expedition'})`,
              content: `
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-2xl bg-slate-900/70 border ${relic.isUnlocked ? 'border-purple-300/50 shadow-[0_0_12px_rgba(168,85,247,0.35)]' : 'border-white/10 grayscale opacity-40'}" aria-hidden="true">
                  ${escapeHtml(relic.emoji || '✨')}
                </div>
                <span class="text-[10px] font-headline font-black leading-tight line-clamp-2 ${relic.isUnlocked ? 'text-white' : 'text-muted-accessible'}">
                  ${relic.isUnlocked ? escapeHtml(relic.name) : 'Undiscovered Relic'}
                </span>
                <span class="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full border ${relic.isUnlocked ? rarityTone : 'bg-slate-800/80 text-slate-300 border-slate-600'}">
                  ${relic.isUnlocked ? escapeHtml(relic.rarity || 'Rare') : 'Locked'}
                </span>
              `
            });
          }).join('')}
        </div>
        ${inspectedRelic ? `
          <div id="hq-artifact-inspect-panel" class="mt-1 rounded-xl bg-surface-container/95 border border-purple-400/50 p-3 flex items-start justify-between gap-3 animate-fade-in">
            <div class="flex items-start gap-2.5 min-w-0">
              <div class="w-11 h-11 rounded-xl flex items-center justify-center text-2xl shrink-0 bg-slate-900 border ${inspectedRelic.isUnlocked ? 'border-amber-300/60' : 'border-white/15 grayscale opacity-50'}" aria-hidden="true">
                ${escapeHtml(inspectedRelic.emoji || '✨')}
              </div>
              <div class="flex flex-col gap-0.5 min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h5 class="font-headline text-xs sm:text-sm font-black text-white">
                    ${inspectedRelic.isUnlocked ? escapeHtml(inspectedRelic.name) : 'Undiscovered Expedition Relic'}
                  </h5>
                  <span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/40">
                    ${escapeHtml(inspectedRelic.rarity || 'Rare')}
                  </span>
                </div>
                ${inspectedBiome ? `
                  <span class="text-[10px] font-bold text-cyan-300">
                    ${escapeHtml(inspectedBiome.emoji || '🗺️')} ${escapeHtml(inspectedBiome.name)}
                  </span>
                ` : ''}
                <p class="text-[11px] text-on-surface-variant font-medium leading-snug">
                  ${inspectedRelic.isUnlocked
                    ? escapeHtml(inspectedRelic.desc || 'A rare treasure brought home from a Pet Expedition!')
                    : escapeHtml(`Send your companion pet to ${inspectedBiome?.name || 'a Pet Expedition biome'} to uncover this hidden relic!`)}
                </p>
              </div>
            </div>
            ${renderIconButton({ icon: 'close', label: 'Close relic details', id: 'hq-close-artifact-inspect-btn', className: 'min-w-[44px] min-h-[44px] rounded-xl bg-surface-bright/80 hover:bg-surface-bright text-white/70 hover:text-white border border-white/15 flex items-center justify-center shrink-0', iconClass: 'text-base' })}
          </div>
        ` : ''}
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
                <button type="button" class="btn-reset no-squish flex flex-col items-center bg-white/5 border border-amber-400/40 rounded-xl p-1.5 cursor-pointer hover:border-amber-300 transition-colors hq-inspect-from-showcase-btn" data-trophy-id="${escapeHtml(trophy.id)}">
                  <span class="text-2xl w-8 h-8 flex items-center justify-center" aria-hidden="true">${renderTrophyPicture(trophy)}</span>
                  <span class="text-[8px] font-bold text-amber-200 truncate max-w-[50px] mt-0.5">${escapeHtml(trophy.title)}</span>
                  <span class="text-[7px] text-muted-accessible font-bold">#${slotIdx + 1}</span>
                  <span class="sr-only">, inspect trophy</span>
                </button>
              `;
            } else {
              const isTargeted = isTargetingSlot && targetPinSlot === slotIdx;
              return `
                <div class="flex flex-col items-center ${isTargeted ? 'bg-amber-500/15 border-2 border-dashed border-amber-400' : 'bg-white/5 border border-dashed slot-empty-accessible'} rounded-xl p-1.5 justify-center">
                  <span class="text-xs ${isTargeted ? 'text-amber-300' : 'text-muted-accessible'} font-bold">${isTargeted ? 'Target' : 'Empty'}</span>
                  <span class="text-[7px] ${isTargeted ? 'text-amber-200' : 'text-muted-accessible'} mt-1">#${slotIdx + 1}</span>
                </div>
              `;
            }
          }).join('')}
          <!-- 5th: Weapon Slot -->
          <button type="button" id="hq-showcase-weapon-pedestal-slot" class="btn-reset no-squish flex flex-col items-center bg-cyan-950/60 border border-cyan-400 rounded-xl p-1.5 cursor-pointer hover:border-cyan-200 transition-colors" title="Combat Weapon Slot">
            <span class="text-2xl" aria-hidden="true">${escapeHtml(equippedWeapon?.icon || '⚔️')}</span>
            <span class="text-[8px] font-bold text-cyan-200 truncate max-w-[50px] mt-0.5">${escapeHtml(equippedWeapon?.title || 'Weapon')}</span>
            <span class="text-[7px] text-cyan-300 font-bold">Weapon 1/1</span>
            <span class="sr-only">, switch combat weapon</span>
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
              <button type="button" class="btn-reset no-squish flex items-center gap-2.5 min-w-0 cursor-pointer hq-inspect-from-showcase-btn text-left flex-1 rounded-xl" data-trophy-id="${escapeHtml(trophy.id)}">
                <div class="w-12 h-12 rounded-xl bg-linear-to-br ${escapeHtml(trophy.iconColor)} border border-amber-200 flex items-center justify-center text-2xl shrink-0 shadow-sm" aria-hidden="true">
                  ${renderTrophyPicture(trophy)}
                </div>
                <div class="flex flex-col min-w-0">
                  <h5 class="font-headline text-sm font-black text-white truncate">${escapeHtml(trophy.title)}</h5>
                  <span class="text-[10px] text-amber-300/90 font-bold">${escapeHtml(trophy.category)} • ${escapeHtml(trophy.dateEarned)}</span>
                </div>
                <span class="sr-only">, inspect trophy</span>
              </button>
              ${isTargetingSlot ? `
                <button type="button" class="hq-showcase-direct-pin-btn min-h-[44px] bg-amber-500 hover:bg-amber-400 text-slate-950 font-headline text-xs font-black px-3.5 py-2 rounded-xl shadow-sm active:scale-95 transition-all flex items-center gap-1 shrink-0" data-pin-trophy-id="${escapeHtml(trophy.id)}" data-target-slot="${targetPinSlot}" aria-label="${escapeHtml(buildLabelInName(`Pin to #${targetPinSlot + 1}`, `${trophy.title} in Spotlight`))}">
                  ${renderIcon('push_pin', { className: 'text-sm' })}
                  <span>Pin to #${targetPinSlot + 1}</span>
                </button>
              ` : `
                <button type="button" class="hq-showcase-inspect-btn min-h-[44px] bg-surface-bright hover:bg-amber-400 hover:text-slate-950 text-white text-[11px] font-black px-2.5 py-1.5 rounded-xl border border-white/20 transition-all flex items-center gap-1 shrink-0" data-trophy-id="${escapeHtml(trophy.id)}">
                  ${renderIcon('visibility', { className: 'text-sm' })}
                  <span>Inspect</span>
                </button>
              `}
            </div>
          `).join('')}
        </div>
      </div>

    </div>
  </div>
  `;
}

function renderTrophyModal(trophy, state) {
  const { featuredTrophyIds } = resolveHeroHQViewModel(state);
  const featuredIds = featuredTrophyIds || [];

  return `
  <div id="hq-trophy-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-black/70 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in">
    <div ${modalDialogAttrs('hq-trophy', 'hq-trophy-modal-title')} class="bg-surface-container-high border-4 border-amber-400 rounded-3xl p-6 max-w-md w-full shadow-[0_0_40px_rgba(234,179,8,0.4)] flex flex-col items-center gap-4 text-center animate-scale-up">
      
      <!-- Trophy 3D Icon & Glow -->
      <div class="relative">
        <div class="absolute -inset-3 bg-radial from-amber-400/40 via-transparent to-transparent rounded-full blur-md"></div>
        <div class="relative w-24 h-24 rounded-3xl bg-linear-to-br ${escapeHtml(trophy.iconColor)} p-1 shadow-2xl border-4 border-amber-200 flex items-center justify-center text-6xl">
          ${renderTrophyPicture(trophy)}
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-[11px] font-black uppercase tracking-widest text-amber-400 font-headline">
          ${escapeHtml(trophy.category)}
        </span>
        <h3 id="hq-trophy-modal-title" class="font-headline text-xl sm:text-2xl font-black text-inverse-surface">
          ${escapeHtml(trophy.title)}
        </h3>
        <span class="text-xs text-on-surface-variant font-bold">
          ${trophy.item ? '' : 'Achieved: '}${escapeHtml(trophy.dateEarned)}
        </span>
      </div>

      <p class="text-sm text-on-surface font-medium bg-surface-bright/80 p-3.5 rounded-2xl border border-white/10">
        ${escapeHtml(trophy.lore)}
      </p>

      <!-- Companion Spoken Voice Praise Box -->
      <div class="w-full bg-emerald-950/40 border border-emerald-400/40 p-3 rounded-2xl flex flex-col gap-2 text-left">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-emerald-300 flex items-center gap-1.5">
            <span>${getCompanionCopy(store.getActivePet?.()).emojiHtml}</span> ${getCompanionCopy(store.getActivePet?.()).shortNameHtml} Companion Praise
          </span>
          <button id="hq-speak-trophy-btn" class="btn-accent-primary text-xs font-black px-2.5 py-1 rounded-xl flex items-center gap-1 chunky-btn-sm" data-praise="${escapeHtml(trophy.rexPraise)}">
            ${renderIcon('volume_up', { className: 'text-sm' })} Hear ${getCompanionCopy(store.getActivePet?.()).shortNameHtml}!
          </button>
        </div>
        <p class="text-xs text-emerald-100 italic">
          "${escapeHtml(trophy.rexPraise)}"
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
              <button class="hq-pin-trophy-btn px-2 py-1.5 rounded-xl font-headline text-xs font-black border transition-all chunky-btn-sm ${isPinnedHere ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm' : 'bg-surface-bright text-on-surface border-white/10 hover:border-amber-400'}" data-slot="${slotIdx}" data-trophy-id="${escapeHtml(trophy.id)}">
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
    <button type="button" class="btn-reset no-squish relative flex flex-col items-center cursor-pointer hq-gear-spotlight-slot min-w-[44px] min-h-[44px] transition-transform hover:scale-108 active:scale-95 group rounded-2xl" data-gear-category="${escapeHtml(slot.category)}" title="${item ? `${escapeHtml(item.name)} (${escapeHtml(halo.badge)}) - Open Sanctuary Wardrobe` : `Open Sanctuary Wardrobe to equip ${escapeHtml(slot.label)}`}">
      <!-- Overhead Spotlight Beam -->
      <div class="absolute -top-3 w-10 h-14 bg-linear-to-b ${item ? halo.beam : 'from-white/10 to-transparent'} blur-[2px] pointer-events-none rounded-full"></div>
      
      <!-- Squircle Rounded-Corner Gear Tile -->
      <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl ${item ? `${halo.bg} border-2 ${halo.border} ${halo.haloShadow}` : 'bg-surface-container/70 border-2 border-dashed slot-empty-accessible hover:border-cyan-400/80'} flex flex-col items-center justify-center relative overflow-hidden transition-all">
        ${item ? `
          ${renderIcon(item.icon || slot.icon, { className: `text-2xl sm:text-3xl ${halo.text} drop-shadow-sm` })}
          <span class="absolute bottom-0.5 text-[8px] font-black px-1 rounded bg-black/80 ${halo.text}">L${safeNumber(item.level, 1)}</span>
        ` : `
          ${renderIcon(slot.icon, { className: 'text-xl sm:text-2xl text-muted-accessible group-hover:text-cyan-300 transition-colors' })}
          <span class="text-[7px] font-black uppercase tracking-wider text-muted-accessible group-hover:text-cyan-200 mt-0.5">${escapeHtml(slot.label)}</span>
        `}
      </div>

      <!-- Mini Plaque Name Pill -->
      <div class="mt-1 px-1.5 py-0.5 rounded-md bg-black/70 border border-white/10 text-[9px] sm:text-[10px] leading-tight font-black ${item ? halo.text : 'text-white/60'} text-center line-clamp-2 break-words max-w-[82px] sm:max-w-[100px]">
        ${item ? escapeHtml(item.name) : `+ ${escapeHtml(slot.label)}`}
      </div>
      <span class="sr-only">, open Sanctuary Wardrobe</span>
    </button>
  `;
}

function renderWeaponModal(state, equippedWeapon) {
  const hero = state.selectedHero || {};
  const heroInventory = Array.isArray(hero.inventory) ? hero.inventory : ['laser_toothbrush'];
  const allWeapons = [
    ...DIGITAL_REWARDS_CATALOG.filter(item => item.category === 'Weapons'),
    ...(state.digitalGear || []).filter(item => item.category === 'Weapons' && !DIGITAL_REWARDS_CATALOG.some(d => d.id === item.id))
  ].filter(item => heroInventory.includes(item.id) || isInFamilyShop(item));

  return `
  <div id="hq-weapon-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in font-body">
    <div ${modalDialogAttrs('hq-weapon', 'hq-weapon-modal-title')} class="bg-surface-container-high border-4 border-cyan-400 rounded-3xl p-5 max-w-lg w-full shadow-[0_0_40px_rgba(6,182,212,0.4)] flex flex-col gap-4 animate-scale-up text-on-surface max-h-[90vh] overflow-y-auto">
      
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-white/10 pb-3">
        <div class="flex items-center gap-2.5">
          <div class="w-10 h-10 rounded-2xl bg-cyan-950/80 border-2 border-cyan-400 flex items-center justify-center text-2xl shadow-sm">
            ⚔️
          </div>
          <div>
            <h3 id="hq-weapon-modal-title" class="font-headline text-lg font-black text-inverse-surface flex items-center gap-1.5">
              <span>Combat Weapon Arsenal</span>
              <span class="text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 px-2 py-0.5 rounded-full uppercase">1 Equipped / Battle</span>
            </h3>
            <p class="text-xs text-on-surface-variant font-medium">Equip 1 favorite weapon per AR Toothbrush Battle!</p>
          </div>
        </div>
        ${renderIconButton({ icon: 'close', label: 'Close Weapon Modal', id: 'hq-close-weapon-modal-btn', className: 'w-9 h-9 rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20', iconClass: 'text-lg' })}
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
            ${renderIcon('bolt', { className: 'text-sm' })}
            ${escapeHtml(equippedWeapon?.statBonus || '+20% Battle Scrub Damage')}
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
                    <span class="text-[10px] text-emerald-400 font-bold">${escapeHtml(weapon.statBonus || '+20% Damage')}</span>
                    <p class="text-[10px] text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(weapon.desc) || ''}</p>
                  </div>
                </div>

                <div class="flex items-center justify-between pt-2 border-t border-white/10">
                  <button type="button" class="hq-weapon-voice-preview-btn touch-target-min px-2 py-1 rounded-lg text-[10px] font-bold text-cyan-300 hover:text-cyan-200 gap-1" data-weapon-id="${escapeHtml(weapon.id)}">
                    ${renderIcon('volume_up', { className: 'text-xs' })}
                    <span>${getCompanionCopy(store.getActivePet?.()).shortNameHtml} Voice</span>
                  </button>
                  ${isEquipped ? `
                    <span class="text-xs font-black text-emerald-400 flex items-center gap-1">
                      ${renderIcon('check_circle', { className: 'text-sm' })}
                      Equipped
                    </span>
                  ` : isOwned ? `
                    <button class="hq-equip-specific-weapon-btn bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-3.5 py-1.5 rounded-xl border border-cyan-300 shadow-sm chunky-btn-sm active:scale-95" data-weapon-id="${escapeHtml(weapon.id)}">
                      Equip for Battle
                    </button>
                  ` : `
                    <button class="hq-go-shop-weapon-btn bg-surface-container-high hover:bg-secondary text-inverse-surface hover:text-on-secondary font-headline text-xs font-black px-3 py-1 rounded-xl border border-white/20 transition-all flex items-center gap-1" data-weapon-id="${escapeHtml(weapon.id)}">
                      <span>Unlock 🪙 ${escapeHtml(safeNumber(weapon.costCoins, 0) || 50)}</span>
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
  lookForNewItems([...(store.getState().digitalGear || []), ...TOY_FURNITURE]);
  // Cleanse Album Boss Rematch Buttons
  document.querySelectorAll('[data-rematch-boss-id]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bossId = btn.getAttribute('data-rematch-boss-id');
      if (!bossId) return;
      Sound.tap();
      // A plain store flag (not a direct BattleView import) so Hero HQ never
      // has to pull in BattleView's whole module graph just to request a boss
      // rematch -- BattleView reads and clears this flag itself on mount.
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
    const { hero, heroHQ } = resolveHeroHQViewModel(store.getState());
    const theme = getHQTheme(heroHQ.themeId);
    if (greetingTimeout) clearTimeout(greetingTimeout);
    greetingTimeout = setTimeout(() => {
      greetingTimeout = null;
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
  registerModalDismissHandler('hq-redecorate', () => {
    if (!store.getState()?.heroHQ?.redecorateDrawerOpen) return false;
    store.setHQRedecorateDrawer(false);
    return true;
  });
  registerModalDismissHandler('hq-all-trophies', () => {
    if (!isAllTrophiesShowcaseOpen) return false;
    targetPinSlot = null;
    selectedArtifactId = null;
    isAllTrophiesShowcaseOpen = false;
    store.notify();
    return true;
  });
  registerModalDismissHandler('hq-trophy', () => {
    if (!selectedTrophyForModal) return false;
    selectedTrophyForModal = null;
    store.notify();
    return true;
  });
  registerModalDismissHandler('hq-weapon', () => {
    if (!isWeaponModalOpen) return false;
    isWeaponModalOpen = false;
    store.notify();
    return true;
  });

  const closeRedecorateBtn = document.getElementById('hq-close-redecorate-btn');
  if (closeRedecorateBtn) {
    closeRedecorateBtn.addEventListener('click', () => {
      Sound.pop();
      store.setHQRedecorateDrawer(false);
    });
  }
  const redecorateBackdrop = document.getElementById('hq-redecorate-backdrop');
  if (redecorateBackdrop) {
    redecorateBackdrop.addEventListener('click', (e) => {
      if (e.target === redecorateBackdrop) {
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
      store.equipHQFurniture(slot, itemId);
      Sound.placeFurniture();
    });
  });

  // 8. Unlock Furniture Item (Coin Purchase - two-tap confirmation)
  document.querySelectorAll('.hq-unlock-item-btn').forEach(btn => {
    if (btn.disabled) return;
    const itemId = btn.getAttribute('data-item-id');
    const item = itemId ? getFurnitureItem(itemId) : null;
    const costCoins = Math.max(0, safeNumber(btn.getAttribute('data-cost-coins') ?? item?.costCoins, 0));
    attachTwoTapConfirm(
      btn,
      () => {
        // A full re-render (the next store.notify()) replaces this button, but that
        // can lag behind a second tap: without this guard, a fast double-tap fires
        // two separate purchases for the same item, and the server refuses the
        // second one as "already owns" once the first lands.
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const res = store.unlockHQFurniture(itemId, true);
          if (!res.success) {
            Sound.pop();
            speakRex(res.reason || `Not enough ${HABIT_COINS} yet! Complete chores to earn more!`);
            btn.disabled = false;
          }
        } catch (err) {
          btn.disabled = false;
          throw err;
        }
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ coins: costCoins }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });

  // 9. Interactive Furniture Slots
  const currentEquippedFurniture = resolveHeroHQViewModel(store.getState()).equipped || {};

  // A. Bed Nap
  const bedSlot = document.getElementById('hq-slot-bed');
  if (bedSlot) {
    bedSlot.addEventListener('click', () => {
      if (isNapping) return;
      if (bounceTimeout) {
        clearTimeout(bounceTimeout);
        bounceTimeout = null;
      }
      isBouncing = false;
      isNapping = true;
      Sound.snore();
      const equippedBed = currentEquippedFurniture.bed;
      if (equippedBed && store.interactWithHQFurniture) {
        store.interactWithHQFurniture(equippedBed);
      } else {
        speakRex("Zzz... Power nap engaged! Dreaming of victory against Sugar Bugs! 🦖💤");
      }
      store.notify();
      if (napTimeout) clearTimeout(napTimeout);
      napTimeout = setTimeout(() => {
        napTimeout = null;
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
      if (napTimeout) {
        clearTimeout(napTimeout);
        napTimeout = null;
      }
      isNapping = false;
      isBouncing = true;
      Sound.boing();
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
      } catch (e) {
        ignoreExpectedError('HeroHQ celebration confetti unavailable in canvas context', e);
      }
      store.notify();
      if (bounceTimeout) clearTimeout(bounceTimeout);
      bounceTimeout = setTimeout(() => {
        bounceTimeout = null;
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
      } catch (e) {
        ignoreExpectedError('HeroHQ pet celebration confetti unavailable in canvas context', e);
      }
    });
  }

  // 12. Trophy Inspect Modal
  document.querySelectorAll('[data-inspect-trophy-id]').forEach(el => {
    el.addEventListener('click', () => {
      const trophyId = el.getAttribute('data-inspect-trophy-id');
      const curState = store.getState();
      const trophies = trophiesToShow(curState, store.getHeroHQProgressionStats?.(curState?.selectedHero?.id));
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

  // 15. Empty Trophy Spotlight Pedestal Buttons -> Open All Trophies Showcase targeting that slot
  document.querySelectorAll('[data-pin-slot]').forEach(btn => {
    btn.addEventListener('click', () => {
      const slotIdx = parseInt(btn.getAttribute('data-pin-slot'), 10);
      if (Number.isNaN(slotIdx) || slotIdx < 0 || slotIdx > 3) return;
      targetPinSlot = slotIdx;
      isAllTrophiesShowcaseOpen = true;
      Sound.bloop();
      store.notify();
    });
  });

  // 15a. View All Trophies Showcase & Spotlights Gallery
  const viewAllTrophiesBtn = document.getElementById('hq-view-all-trophies-btn');
  if (viewAllTrophiesBtn) {
    viewAllTrophiesBtn.addEventListener('click', () => {
      targetPinSlot = null;
      isAllTrophiesShowcaseOpen = true;
      Sound.bloop();
      store.notify();
    });
  }

  // 15b. Close All Trophies Showcase Modal
  const closeAllTrophiesBtn = document.getElementById('hq-close-all-trophies-btn');
  if (closeAllTrophiesBtn) {
    closeAllTrophiesBtn.addEventListener('click', () => {
      targetPinSlot = null;
      selectedArtifactId = null;
      isAllTrophiesShowcaseOpen = false;
      Sound.pop();
      store.notify();
    });
  }
  const allTrophiesModalBackdrop = document.getElementById('hq-all-trophies-modal-backdrop');
  if (allTrophiesModalBackdrop) {
    allTrophiesModalBackdrop.addEventListener('click', (e) => {
      if (e.target === allTrophiesModalBackdrop) {
        targetPinSlot = null;
        selectedArtifactId = null;
        isAllTrophiesShowcaseOpen = false;
        Sound.pop();
        store.notify();
      }
    });
  }

  // 15b1. Inspect Expedition Relic inside Showcase Modal
  document.querySelectorAll('[data-inspect-artifact-id]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const artId = btn.getAttribute('data-inspect-artifact-id');
      if (!artId) return;
      const isUnlocked = btn.getAttribute('data-artifact-unlocked') === 'true';
      selectedArtifactId = selectedArtifactId === artId ? null : artId;
      if (isUnlocked) {
        Sound.sparkle();
      } else {
        Sound.bloop();
      }
      store.notify();
    });
  });
  const closeArtifactInspectBtn = document.getElementById('hq-close-artifact-inspect-btn');
  if (closeArtifactInspectBtn) {
    closeArtifactInspectBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedArtifactId = null;
      Sound.pop();
      store.notify();
    });
  }

  // 15b2. One-Tap Pin from Showcase Modal (when opened via an empty spotlight pedestal)
  document.querySelectorAll('.hq-showcase-direct-pin-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const trophyId = btn.getAttribute('data-pin-trophy-id');
      const slotIdx = parseInt(btn.getAttribute('data-target-slot'), 10);
      if (!trophyId || Number.isNaN(slotIdx) || slotIdx < 0 || slotIdx > 3) return;
      targetPinSlot = null;
      isAllTrophiesShowcaseOpen = false;
      store.setFeaturedTrophy(slotIdx, trophyId);
      Sound.fanfare();
      speakRex(`Pinned to Spotlight #${slotIdx + 1}! It looks majestic up there!`);
    });
  });

  // 15c. Switch Weapon from Showcase Modal
  const switchWeaponFromShowcase = document.getElementById('hq-showcase-switch-weapon-btn');
  if (switchWeaponFromShowcase) {
    switchWeaponFromShowcase.addEventListener('click', () => {
      targetPinSlot = null;
      isAllTrophiesShowcaseOpen = false;
      isWeaponModalOpen = true;
      Sound.bloop();
      store.notify();
    });
  }
  const showcaseWeaponPedestalSlot = document.getElementById('hq-showcase-weapon-pedestal-slot');
  if (showcaseWeaponPedestalSlot) {
    showcaseWeaponPedestalSlot.addEventListener('click', () => {
      targetPinSlot = null;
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
      const curState = store.getState();
      const trophies = trophiesToShow(curState, store.getHeroHQProgressionStats?.(curState?.selectedHero?.id));
      const trophy = trophies.find(t => t.id === trophyId);
      if (trophy) {
        targetPinSlot = null;
        selectedArtifactId = null;
        isAllTrophiesShowcaseOpen = false;
        selectedTrophyForModal = trophy;
        Sound.bloop();
        store.notify();
      }
    });
  });

  // 16. Gear Spotlight Slots Click -> Navigate directly to Sanctuary Wardrobe drawer
  document.querySelectorAll('.hq-gear-spotlight-slot').forEach(slotEl => {
    slotEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = slotEl.getAttribute('data-gear-category') || 'masks';
      Sound.bloop();
      store.navigate('pet_sanctuary', { drawer: 'wardrobe', wardrobeCategory: cat });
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
        } catch (err) {
          ignoreExpectedError('HeroHQ gear equip confetti unavailable in canvas context', err);
        }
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
      openShopBattleGear();
    });
  });
}
