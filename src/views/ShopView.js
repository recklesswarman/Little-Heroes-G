import { store } from '../state/store.js';
import { speakRex } from '../services/voiceService.js';
import { Sound } from '../audio/sfx.js';
import { preserveScrollPosition } from '../utils/scrollPreserve.js';
import { renderToggleGroup, renderTabList, renderTabPanel, bindTabList } from '../utils/ariaControls.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { HABIT_COINS, COINS, getCompanionCopy } from '../utils/userCopy.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderItemVisual } from '../utils/itemVisual.js';
import { realModelUrl } from '../utils/itemModel.js';
import { celebrateItem } from '../services/rewardCelebration.js';
import { renderItemCredit } from '../utils/itemCredit.js';
import {
  renderRewardImage,
  getRewardRarityBorderClass,
  getRewardRarityBadge
} from '../utils/rewardGraphics.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { getGoldPointsDisplay, getHabitCoinsDisplay } from '../components/TopHeader.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { TOY_FURNITURE } from '../data/toyItems.js';
import { isCollectible } from '../data/collectibles.js';
import { isInFamilyShop, lookForNewItems } from '../services/newShopItems.js';
import { playWithPetToy } from '../state/workflows/shopWorkflow.js';
import { isRealLifeRewardForHero } from '../../shared/todayRules.js';
import {
  attachTwoTapConfirm,
  formatPurchaseConfirmLabel,
  SHOP_ARMED_CLASS
} from '../utils/twoTapConfirm.js';

export const DIGITAL_PAGE_SIZE = 12;

export const DIGITAL_FILTER_GROUPS = [
  { id: 'all', label: 'All' },
  { id: 'battle_gear', label: '⚔️ Battle Gear' },
  { id: 'hero_pet', label: '🛡️ Hero & Pet' },
  { id: 'snacks', label: '🫐 Snacks' },
  { id: 'style_trophies', label: '🏆 Style & Trophies' }
];

let selectedShopMode = 'real_life'; // 'real_life' | 'digital'
let selectedDigitalFilter = 'all'; // 'all' | 'battle_gear' | 'hero_pet' | 'snacks' | 'style_trophies'
let visibleDigitalCount = DIGITAL_PAGE_SIZE;
let selectedSort = 'cheapest'; // 'cheapest', 'expensive'
let inspectingShopItem = null;

registerModalDismissHandler('shop-inspect', () => {
  if (!inspectingShopItem) return false;
  inspectingShopItem = null;
  store.notify();
  return true;
});

/**
 * Maps any digital catalog item (including parent-crafted and legacy categories)
 * to one of the 4 specific Digital Gear display groups with zero orphaned items.
 */
export function getDigitalFilterGroup(item) {
  const cat = String(item?.category || '').trim().toLowerCase();
  const sub = String(item?.subCategory || item?.subcategory || '').trim().toLowerCase();

  if (cat === 'weapons' || cat === 'weapon' || sub === 'weapon' || cat === 'music' || sub === 'music_track') {
    return 'battle_gear';
  }
  if (cat === 'snacks' || cat === 'food' || sub === 'food' || item?.usageType === 'single_use' || item?.usageType === 'multi_use') {
    return 'snacks';
  }
  if (
    cat === 'badges' || cat === 'badge' || sub === 'badge' ||
    cat === 'trophies' || cat === 'trophy' || sub === 'trophy' ||
    cat === 'stickers' || cat === 'sticker' || sub === 'sticker' ||
    cat === 'loot' || sub === 'loot'
  ) {
    return 'style_trophies';
  }
  if (
    cat === 'avatar gear' || cat === 'avatar_gear' || cat === 'gear' ||
    cat === 'pet gear' || cat === 'pet_gear' ||
    cat === 'accessories' || cat === 'accessory' || sub === 'accessory' || sub === 'shield_upgrade'
  ) {
    return 'hero_pet';
  }
  // Fallback so custom/unknown parent-crafted items are never orphaned
  return 'hero_pet';
}

const isToy = (item) => item.subCategory === 'toy' || ['Pet Toys', 'Toys', 'toy'].includes(item.category) || Boolean(item.toyType);

function renderPlayButton(item) {
  return `<button type="button" data-play-toy-id="${escapeHtml(item.id)}" class="shop-play-toy-btn relative z-10 min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-headline text-xs font-black px-3.5 py-2 rounded-xl border border-emerald-300 chunky-btn-sm active:scale-95 shadow-sm flex items-center gap-1">
    <span>🎾</span> <span>Play with ${getCompanionCopy(store.getActivePet?.()).shortNameHtml}</span>
  </button>`;
}

export function matchesDigitalFilter(item, filterId = selectedDigitalFilter) {
  if (!filterId || filterId === 'all') return true;
  return getDigitalFilterGroup(item) === filterId;
}

export function setShopMode(mode) {
  selectedShopMode = mode === 'digital' ? 'digital' : 'real_life';
  visibleDigitalCount = DIGITAL_PAGE_SIZE;
}

export function setShopDigitalFilter(filterId) {
  const valid = DIGITAL_FILTER_GROUPS.some((g) => g.id === filterId);
  selectedDigitalFilter = valid ? filterId : 'all';
  visibleDigitalCount = DIGITAL_PAGE_SIZE;
}

export function setShopVisibleDigitalCount(count) {
  const n = Number(count);
  visibleDigitalCount = Number.isFinite(n) && n > 0 ? Math.floor(n) : DIGITAL_PAGE_SIZE;
}

export function resetShopViewState() {
  selectedShopMode = 'real_life';
  selectedDigitalFilter = 'all';
  visibleDigitalCount = DIGITAL_PAGE_SIZE;
  selectedSort = 'cheapest';
  inspectingShopItem = null;
}

export const abandonSession = resetShopViewState;

export function resetSession() {
  resetShopViewState();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

// Prices, balances and servings come from the cloud-synced household document
// (parent-crafted items, hero balances), so they can arrive as strings or junk.
// Coerce them to finite numbers before they reach text, attributes or maths.
function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// The same coin and spark price store.buyDigitalGear() charges, so the Shop never
// shows one price and takes another (an item with no costCoins falls back to
// price, then defaultPrice, then 50 unless it is a sparks-only item).
function shopSparkPrice(item) {
  return Math.max(0, safeNumber(item?.costSparks));
}
function shopCoinPrice(item) {
  const raw = item?.costCoins ?? item?.price ?? item?.defaultPrice ?? (shopSparkPrice(item) > 0 ? 0 : 50);
  return Math.max(0, safeNumber(raw));
}

// Servings one purchase adds, matching store.buyDigitalGear().
function shopServingsPerPurchase(item) {
  if (item?.usageType === 'single_use') return 1;
  return Math.max(1, Math.floor(safeNumber(item?.maxServings || item?.servingsMax, 3)));
}

// hero.consumables is an object on older devices and an array (keyed by id in
// memory only) after a purchase, so look it up the way the store does.
function getServingsRemaining(hero, itemId) {
  const all = hero?.consumables;
  if (!all || typeof all !== 'object') return 0;
  const entry = Array.isArray(all) ? (all.find((c) => c && c.id === itemId) || all[itemId]) : all[itemId];
  const raw = entry && typeof entry === 'object' ? entry.servingsRemaining : entry;
  return Math.max(0, Math.floor(safeNumber(raw)));
}

const RARITY_VALUES = new Set(['common', 'rare', 'epic', 'legendary']);
function safeRarity(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return RARITY_VALUES.has(normalized) ? normalized : 'common';
}

function sanitizeCssClassList(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || !/^[a-zA-Z0-9_\-/[\]#:\s]+$/.test(trimmed)) {
    return fallback;
  }
  return escapeHtml(trimmed);
}

function sanitizeHexColor(value, fallback = 'currentColor') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return fallback;
  }
  return escapeHtml(trimmed);
}

/**
 * Shared affordability evaluator for Hero Shop items (Habit Tokens + Pet Sparks).
 */
export function getShopItemAffordability(item, hero = {}, activePetSparks = null) {
  const itemPrice = shopCoinPrice(item);
  const itemSparks = shopSparkPrice(item);
  const currentCoins = Math.max(0, safeNumber(hero?.coins));
  const currentSparks = activePetSparks !== null && activePetSparks !== undefined
    ? Math.max(0, safeNumber(activePetSparks))
    : Math.max(
        0,
        safeNumber(
          typeof store.getPetSparks === 'function'
            ? store.getPetSparks(hero?.activePetId || 1, hero?.id)
            : (hero?.sparks || hero?.evolutionSparks)
        )
      );

  const missingCoins = Math.max(0, itemPrice - currentCoins);
  const missingSparks = Math.max(0, itemSparks - currentSparks);
  const canAfford = missingCoins === 0 && missingSparks === 0;

  let shortageLabel = '';
  if (missingCoins > 0 && missingSparks > 0) {
    shortageLabel = `Need ${missingCoins} Habit Coin${missingCoins === 1 ? '' : 's'} & ${missingSparks} Pet Spark${missingSparks === 1 ? '' : 's'}`;
  } else if (missingSparks > 0) {
    shortageLabel = `Need ${missingSparks} more Pet Spark${missingSparks === 1 ? '' : 's'}`;
  } else if (missingCoins > 0) {
    shortageLabel = `Need ${missingCoins} more Habit Coin${missingCoins === 1 ? '' : 's'}`;
  }

  return {
    itemPrice,
    itemSparks,
    currentCoins,
    currentSparks,
    missingCoins,
    missingSparks,
    canAfford,
    shortageLabel
  };
}

export function renderShopView() {
  const pendingShopTarget = typeof store.consumePendingShopTarget === 'function'
    ? store.consumePendingShopTarget()
    : null;
  if (pendingShopTarget && typeof pendingShopTarget === 'object') {
    if (pendingShopTarget.shopMode !== undefined && pendingShopTarget.shopMode !== null) {
      setShopMode(pendingShopTarget.shopMode);
    }
    if (pendingShopTarget.digitalFilter !== undefined && pendingShopTarget.digitalFilter !== null) {
      setShopDigitalFilter(pendingShopTarget.digitalFilter);
    }
  }

  const state = store.getState();
  const hero = state.selectedHero || {};
  const heroCoins = Math.max(0, safeNumber(hero.coins));
  const heroPoints = Math.max(0, safeNumber(hero.points));
  const heroSparks = Math.max(
    0,
    safeNumber(
      typeof store.getPetSparks === 'function'
        ? store.getPetSparks(hero.activePetId || 1, hero.id)
        : (hero.sparks || hero.evolutionSparks)
    )
  );
  const recentlyUnlocked = Array.isArray(hero.recentlyUnlocked)
    ? hero.recentlyUnlocked
    : (state.recentlyUnlocked || []);
  const digitalGear = (typeof store.getShopCatalog === 'function'
    ? store.getShopCatalog({ hero, visibleOnly: true })
    : [...(state.digitalGear || [])]).filter(isInFamilyShop);

  const currentShopSeason = store.getEffectiveSeason();
  const profileThemes = (state.profileThemes || []).filter((t) => !t.seasonId || t.seasonId === currentShopSeason);
  const realLifeRewards = (state.realLifeRewards || []).filter((r) =>
    typeof store.isRealLifeRewardForHero === 'function'
      ? store.isRealLifeRewardForHero(r, hero)
      : isRealLifeRewardForHero(r, hero.id)
  );

  const isRealLifeMode = selectedShopMode !== 'digital';
  const isDigitalMode = !isRealLifeMode;

  // Filter digital items across the 5 grouped display filters
  const filteredDigital = digitalGear.filter((item) => matchesDigitalFilter(item, selectedDigitalFilter));

  // Sort digital items
  if (selectedSort === 'cheapest') {
    filteredDigital.sort((a, b) => shopCoinPrice(a) - shopCoinPrice(b));
  } else if (selectedSort === 'expensive') {
    filteredDigital.sort((a, b) => shopCoinPrice(b) - shopCoinPrice(a));
  }

  const activePet = typeof store.getActivePet === 'function' ? store.getActivePet() : null;
  const companion = getCompanionCopy(activePet);
  const paginatedDigital = filteredDigital.slice(0, visibleDigitalCount);
  const remainingDigitalCount = Math.max(0, filteredDigital.length - paginatedDigital.length);

  // Sort real-life rewards when sort control is shown (> 6 rewards)
  const showRealLifeSort = realLifeRewards.length > 6;
  const displayedRealLifeRewards = showRealLifeSort
    ? [...realLifeRewards].sort((a, b) => {
        const diff = Math.max(0, safeNumber(a.costPoints)) - Math.max(0, safeNumber(b.costPoints));
        return selectedSort === 'expensive' ? -diff : diff;
      })
    : realLifeRewards;

  const showThemes = isDigitalMode && (selectedDigitalFilter === 'all' || selectedDigitalFilter === 'style_trophies');

  const sortControlHtml = `
    <div class="relative shrink-0 bg-surface-container-low border border-emerald-500/40 hover:border-emerald-400 focus-within:border-emerald-400 rounded-full flex items-center transition-colors self-end sm:self-auto">
      ${renderIcon('sort', { className: 'text-on-surface-variant text-base absolute left-3.5 pointer-events-none' })}
      <select id="shop-sort-select" aria-label="Sort rewards" class="touch-target-kid appearance-none h-full w-full bg-transparent border-0 text-xs font-black text-inverse-surface pl-10 pr-9 py-2.5 rounded-full cursor-pointer">
        <option class="bg-surface-container-low text-inverse-surface" value="cheapest" ${selectedSort === 'cheapest' ? 'selected' : ''}>Cheapest</option>
        <option class="bg-surface-container-low text-inverse-surface" value="expensive" ${selectedSort === 'expensive' ? 'selected' : ''}>Most Expensive</option>
      </select>
      ${renderIcon('expand_more', { className: 'text-on-surface-variant text-base absolute right-3 pointer-events-none' })}
    </div>
  `;

  const modeSwitcherHtml = renderTabList({
    id: 'shop-mode-switcher',
    ariaLabel: 'Hero Shop modes',
    className: 'grid grid-cols-2 gap-2 p-1.5 bg-surface-container-low border border-surface-container-highest rounded-2xl',
    items: [
      {
        id: 'shop-mode-tab-real-life',
        selected: isRealLifeMode,
        controls: 'shop-tabpanel-real-life',
        dataAttrs: { 'data-shop-mode': 'real_life' },
        className: `shop-mode-tab touch-target-kid min-h-[44px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl font-headline text-xs sm:text-sm font-black transition-all ${
          isRealLifeMode
            ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
            : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
        }`,
        content: `${renderIcon('star', { className: isRealLifeMode ? 'text-amber-300 text-base shrink-0' : 'text-on-surface-variant text-base shrink-0', filled: isRealLifeMode })}<span>Real-Life Rewards</span>`
      },
      {
        id: 'shop-mode-tab-digital',
        selected: isDigitalMode,
        controls: 'shop-tabpanel-digital',
        dataAttrs: { 'data-shop-mode': 'digital' },
        className: `shop-mode-tab touch-target-kid min-h-[44px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl font-headline text-xs sm:text-sm font-black transition-all ${
          isDigitalMode
            ? 'bg-primary text-on-primary shadow-md'
            : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
        }`,
        content: `${renderIcon('swords', { className: isDigitalMode ? 'text-on-primary text-base shrink-0' : 'text-on-surface-variant text-base shrink-0' })}<span>Digital Gear</span>`
      }
    ]
  });

  const realLifeCurrencyHtml = `
    <div id="shop-currency-real-life" class="flex items-center justify-between gap-3 bg-surface-container/90 backdrop-blur-md border border-tertiary/40 rounded-2xl px-4 py-3 shadow-xs">
      <div class="flex items-center gap-2.5">
        <div class="w-8 h-8 rounded-full bg-tertiary-container/25 border border-tertiary/50 flex items-center justify-center shrink-0">
          ${renderIcon('star', { className: 'text-tertiary text-lg', filled: true })}
        </div>
        <div class="flex flex-col">
          <span class="text-[10px] text-on-surface-variant uppercase font-black tracking-wider">Gold Points</span>
          <span class="font-headline text-lg font-black text-inverse-surface leading-none">${escapeHtml(getGoldPointsDisplay(hero))}</span>
        </div>
      </div>
      <span class="text-[11px] font-bold text-tertiary bg-surface-container-low border border-tertiary/30 px-2.5 py-1 rounded-full shrink-0">
        Parent Sign-off Required
      </span>
    </div>
  `;

  const digitalCurrencyHtml = `
    <div id="shop-currency-digital" class="flex items-center gap-3 w-full sm:w-auto flex-wrap">
      <!-- Habit Coins (Digital) -->
      <div class="flex-1 sm:flex-none flex items-center bg-surface-container/90 backdrop-blur-md px-4 py-2.5 rounded-full border-2 border-secondary-container gap-2.5 shadow-xs">
        <div class="w-8 h-8 rounded-full bg-secondary-container flex items-center justify-center border-b-2 border-on-secondary-container shadow-inner">
          ${renderIcon('monetization_on', { className: 'text-secondary text-xl animate-coin', filled: true })}
        </div>
        <div class="flex flex-col">
          <span class="text-[9px] text-on-surface-variant uppercase font-black tracking-wider">${HABIT_COINS}</span>
          <span class="font-headline text-sm font-black text-secondary leading-none">${escapeHtml(getHabitCoinsDisplay(hero))}</span>
        </div>
      </div>

      <!-- Pet Sparks (Evolution & Shield Upgrades) -->
      <div class="flex-1 sm:flex-none flex items-center bg-surface-container/90 backdrop-blur-md px-4 py-2.5 rounded-full border-2 border-cyan-500/40 gap-2.5 shadow-xs">
        <div class="w-8 h-8 rounded-full bg-cyan-950 flex items-center justify-center border-b-2 border-cyan-400 shadow-inner">
          ${renderIcon('bolt', { className: 'text-cyan-300 text-xl', filled: true })}
        </div>
        <div class="flex flex-col">
          <span class="text-[9px] text-on-surface-variant uppercase font-black tracking-wider">Pet Sparks</span>
          <span class="font-headline text-sm font-black text-cyan-300 leading-none">${heroSparks} Sparks ⚡</span>
        </div>
      </div>
    </div>
  `;

  const realLifePanelContent = `
    <section class="flex flex-col gap-3 animate-fade-in">
      ${
        showRealLifeSort
          ? `
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-headline text-base sm:text-lg font-black text-inverse-surface flex items-center gap-2">
            ${renderIcon('star', { className: 'text-tertiary' })}
            Real-World Rewards & Privileges (${displayedRealLifeRewards.length})
          </h2>
          ${sortControlHtml}
        </div>
      `
          : ''
      }

      ${
        displayedRealLifeRewards.length === 0
          ? `
        <div class="bg-surface-container/60 rounded-3xl p-8 border border-surface-container-highest text-center flex flex-col items-center justify-center gap-2">
          ${renderIcon('card_giftcard', { className: 'text-4xl text-on-surface-variant' })}
          <p class="font-headline font-black text-base text-inverse-surface">No real-life rewards yet</p>
          <p class="text-xs text-on-surface-variant">Ask a parent to add real-world rewards in the Parent Portal!</p>
        </div>
      `
          : `
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          ${displayedRealLifeRewards
            .map((reward) => {
              const rewardCost = Math.max(0, safeNumber(reward.costPoints));
              const canAfford = heroPoints >= rewardCost;
              const pointsNeeded = Math.max(0, rewardCost - heroPoints);
              const safeRewardImage =
                typeof reward.image === 'string' &&
                (reward.image.startsWith('data:image') || reward.image.startsWith('http') || reward.image.startsWith('/'))
                  ? safeImageUrl(resolvePublicAssetUrl(reward.image))
                  : '';

              return `
              <article class="bg-surface-container rounded-2xl p-4 border border-surface-container-highest card-shadow-sm flex flex-col justify-between gap-3 group hover:border-tertiary/60 transition-all">
                <div class="flex items-start gap-3">
                  <div class="w-12 h-12 rounded-xl bg-tertiary/15 text-tertiary flex items-center justify-center text-2xl shadow-inner border border-tertiary/30 shrink-0 p-1">
                    ${
                      safeRewardImage
                        ? `<img src="${escapeHtml(safeRewardImage)}" class="w-10 h-10 object-contain" alt="${escapeHtml(reward.title)}" />`
                        : `${renderIcon(reward.icon || 'card_giftcard', { className: 'text-2xl' })}`
                    }
                  </div>

                  <div class="flex flex-col flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[10px] font-black uppercase tracking-wider text-tertiary bg-surface-container-low border border-tertiary/30 px-2 py-0.5 rounded-full truncate">${escapeHtml(reward.category || 'Reward')}</span>
                      <span class="font-headline text-xs font-black text-secondary shrink-0">${rewardCost} Points</span>
                    </div>
                    <h3 class="font-headline text-base font-black text-inverse-surface leading-snug mt-1">${escapeHtml(reward.title)}</h3>
                    ${reward.desc ? `<p class="text-xs text-on-surface-variant mt-0.5 line-clamp-1">${escapeHtml(reward.desc)}</p>` : ''}
                  </div>
                </div>

                ${
                  canAfford
                    ? `
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" data-redeem-id="${escapeHtml(reward.id)}" data-confirm-points="${rewardCost}" class="redeem-reward-btn touch-target-kid min-h-[44px] flex-1 bg-blue-600 hover:bg-blue-500 text-white font-headline text-xs font-black px-4 py-2.5 rounded-xl shadow-sm shadow-blue-600/25 active:scale-95 transition-all">
                      Request Parent Sign-off
                    </button>
                  </div>
                `
                    : `
                  <button type="button" disabled class="btn-disabled-surface touch-target-kid min-h-[44px] w-full font-headline text-xs font-black px-4 py-2.5 rounded-xl">
                    Need ${pointsNeeded} more
                  </button>
                `
                }
              </article>
            `;
            })
            .join('')}
        </div>
      `
      }
    </section>
  `;

  const digitalPanelContent = `
    <div class="flex flex-col gap-5 animate-fade-in">
      <!-- Recently Unlocked Carousel -->
      ${
        recentlyUnlocked.length > 0
          ? `
      <section class="flex flex-col gap-2">
        <h2 class="text-xs font-black uppercase tracking-wider text-secondary flex items-center gap-1.5">
          ${renderIcon('workspace_premium', { className: 'text-base' })}
          Recently Unlocked Stickers & Trophies
        </h2>

        <div id="shop-recent-unlocked-carousel" class="flex overflow-x-auto gap-4 pb-2 hide-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
          ${recentlyUnlocked
            .map(
              (item) => `
            <div class="shrink-0 w-32 h-36 bg-surface-container rounded-2xl p-3 flex flex-col items-center justify-between border-2 border-surface-container-highest card-shadow relative overflow-hidden group hover:border-secondary transition-all">
              <div class="absolute inset-0 bg-linear-to-br from-secondary/15 to-transparent pointer-events-none"></div>
              <span class="text-[9px] font-black uppercase text-secondary bg-surface-container-high px-2 py-0.5 rounded-full z-10 self-start border border-secondary/20">${escapeHtml(item.type || item.category || 'Reward')}</span>
              
              <div class="w-16 h-16 relative flex items-center justify-center z-10 my-auto">
                ${renderRewardImage(item, 'w-full h-full object-contain drop-shadow-md group-hover:scale-110 transition-transform', item.title || item.name)}
              </div>

              <span class="text-[11px] font-black text-inverse-surface z-10 text-center leading-tight truncate w-full">${escapeHtml(item.title || item.name || 'Reward')}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </section>
      `
          : ''
      }

      <!-- 5 Grouped Digital Filter Chips & Sort Bar -->
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-5">
        ${renderToggleGroup({
          id: 'shop-category-pill-bar',
          ariaLabel: 'Shop categories',
          className: 'flex overflow-x-auto gap-2 py-1 hide-scrollbar w-full sm:flex-1 sm:min-w-0 -mx-4 px-4 sm:mx-0 sm:px-0',
          items: DIGITAL_FILTER_GROUPS.map((group) => ({
            pressed: selectedDigitalFilter === group.id,
            dataAttrs: { 'data-cat': group.id },
            className: `cat-pill-btn touch-target-kid min-h-[44px] shrink-0 font-headline text-xs font-black px-4 py-2 rounded-full border transition-all inline-flex items-center justify-center ${
              selectedDigitalFilter === group.id
                ? 'bg-primary text-on-primary border-primary-container shadow-md'
                : 'bg-surface-container-low text-on-surface-variant border-surface-container hover:bg-surface-variant'
            }`,
            content: group.label
          }))
        })}

        ${sortControlHtml}
      </div>

      <!-- SECTION 1: Digital Goodies & Rewards (Tokens 🪙) -->
      <section class="flex flex-col gap-4 animate-fade-in">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
            ${renderIcon('inventory_2', { className: 'text-secondary' })}
            Digital Rewards & Gear (${filteredDigital.length})
          </h2>
          <span class="text-xs font-bold text-on-surface-variant">Instant Auto-Unlock</span>
        </div>

        ${
          filteredDigital.length === 0
            ? `
          <div class="bg-surface-container/60 rounded-3xl p-8 border border-surface-container-highest text-center flex flex-col items-center justify-center gap-2">
            ${renderIcon('category', { className: 'text-4xl text-on-surface-variant' })}
            <p class="font-headline font-black text-base text-inverse-surface">No items found in this category</p>
            <p class="text-xs text-on-surface-variant">Switch filters above to view other awesome hero rewards!</p>
          </div>
        `
            : `
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${paginatedDigital
              .map((item) => {
                const heroInventory = Array.isArray(hero.inventory) ? hero.inventory : (state.inventory || []);
                const isWeapon = item.category === 'Weapons' || item.subCategory === 'weapon' || item.subcategory === 'weapon';
                const isFood = item.category === 'Snacks' || item.subCategory === 'food' || item.usageType === 'single_use' || item.usageType === 'multi_use';
                const isCustomToy = isToy(item);
                const isBadgeOrTrophy = isCollectible(item);

                // Servings count for consumables
                const servingsCount = getServingsRemaining(hero, item.id);

                const isOwned = heroInventory.includes(item.id) || heroInventory.includes(item.title) || heroInventory.includes(item.name);
                let isEquipped;
                if (isWeapon) {
                  isEquipped = (hero.equippedWeapon === item.id) || (hero.equippedWeapon === item.title) || (hero.equippedWeapon === item.name);
                } else if (item.targetPetSocket || item.equipSlot) {
                  const socket = item.targetPetSocket || item.equipSlot;
                  isEquipped = Boolean(hero.equippedPetGear && (hero.equippedPetGear[socket] === item.id || hero.equippedPetGear[socket] === item.title || hero.equippedPetGear[socket] === item.name)) || (state.equippedPetGear === item.title);
                } else {
                  isEquipped = (state.equippedPetGear === item.title) || (Array.isArray(hero.equippedGear) && hero.equippedGear.includes(item.id));
                }

                const affordability = getShopItemAffordability(item, hero, heroSparks);
                const { itemPrice, itemSparks, canAfford, shortageLabel } = affordability;
                const isParentCrafted = Boolean(item.isParentCrafted || item.isCustomAI);
                const socketIconMap = { head: '👑 Head', back: '🚀 Back', chest: '🛡️ Chest', feet: '👟 Paws', weapon: '⚔️ Weapon' };
                const targetSocket = item.targetPetSocket || item.equipSlot;
                const socketLabel = targetSocket ? socketIconMap[targetSocket] || targetSocket : null;
                const rarityBorder = getRewardRarityBorderClass(safeRarity(item.rarity), isEquipped);
                const rarityBadge = getRewardRarityBadge(safeRarity(item.rarity));

                return `
                <div data-gear-card-id="${escapeHtml(item.id)}" class="gear-card-item interactive-card bg-surface-container rounded-3xl p-5 border-2 ${rarityBorder} card-shadow flex flex-col justify-between gap-4 group transition-all cursor-pointer relative overflow-hidden">
                  
                  <div class="flex items-start gap-3.5">
                    <!-- High-contrast tactile 3D item asset -->
                    <div class="w-16 h-16 rounded-2xl bg-surface-container-high flex items-center justify-center p-2 shrink-0 border border-surface-container-highest group-hover:scale-105 transition-transform relative overflow-hidden">
                      ${renderRewardImage(item, 'w-full h-full object-contain drop-shadow-sm', item.title || item.name)}
                      ${isParentCrafted ? `<div class="absolute inset-0 bg-linear-to-tr from-amber-400/10 via-transparent to-yellow-300/20 pointer-events-none"></div>` : ''}
                    </div>

                    <div class="flex flex-col flex-1 min-w-0">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-[10px] font-black uppercase text-secondary">${escapeHtml(item.category)}</span>
                        ${rarityBadge}
                        ${
                          isParentCrafted
                            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-headline font-black bg-amber-400 text-slate-950 flex items-center gap-1 shadow-xs border border-amber-300">⭐ Crafted by ${escapeHtml(item.craftedBy || 'Mom & Dad')}</span>`
                            : ''
                        }
                        ${
                          isWeapon
                            ? `<span class="text-[9px] font-black uppercase text-cyan-300 bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-700/60 flex items-center gap-0.5">⚔️ 1 Active / Battle</span>`
                            : ''
                        }
                        ${
                          isFood
                            ? `<span class="text-[9px] font-bold text-amber-300 bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-600/50">${servingsCount > 0 ? `🫐 ${servingsCount} Serving${servingsCount > 1 ? 's' : ''}` : item.usageType === 'single_use' ? 'Single Use' : 'Snack Treat'}</span>`
                            : ''
                        }
                        ${
                          socketLabel
                            ? `<span class="text-[9px] font-bold text-cyan-300 bg-cyan-950/40 px-1.5 py-0.5 rounded border border-cyan-700/50">${escapeHtml(socketLabel)}</span>`
                            : ''
                        }
                        ${
                          item.statBonusLabel
                            ? `<span class="text-[9px] font-black uppercase text-emerald-400 bg-emerald-500/15 px-1.5 py-0.5 rounded border border-emerald-500/30 flex items-center gap-0.5">
                                 ${renderIcon('bolt', { className: 'text-[10px]', filled: true })} ${escapeHtml(item.statBonusLabel)}
                               </span>`
                            : item.statBonusPercent
                            ? `<span class="text-[9px] font-black uppercase text-amber-400 bg-amber-500/15 px-1.5 py-0.5 rounded border border-amber-500/30 flex items-center gap-0.5">
                                 ${renderIcon('bolt', { className: 'text-[10px]', filled: true })} +${safeNumber(item.statBonusPercent)}% ${escapeHtml(item.statBonusType ? String(item.statBonusType).replace('_', ' ') : 'Boost')}
                               </span>`
                            : ''
                        }
                      </div>
                      <h3 class="font-headline text-base font-black text-inverse-surface leading-tight truncate mt-1">
                        <button type="button" data-gear-card-id="${escapeHtml(item.id)}" class="stretched-action btn-reset gear-card-primary-btn w-full truncate text-left">${escapeHtml(item.title || item.name)}</button>
                      </h3>
                      <p class="text-xs text-on-surface-variant mt-0.5 line-clamp-2">${escapeHtml(item.desc)}</p>
                      ${
                        item.voiceLine
                          ? `<div class="text-[10px] text-cyan-300/90 italic mt-1 truncate">${companion.emojiHtml} "${escapeHtml(item.voiceLine)}"</div>`
                          : ''
                      }
                    </div>
                  </div>

                  <div class="flex items-center justify-between gap-2 flex-wrap pt-3 border-t border-surface-container-highest">
                    <div class="flex items-center gap-2 font-headline text-sm font-black text-secondary flex-wrap">
                      <span class="flex items-center gap-1">
                        ${renderIcon('monetization_on', { className: 'text-base' })}
                        <span>${itemPrice} ${COINS}</span>
                      </span>
                      ${itemSparks > 0 ? `
                        <span class="text-xs font-black text-cyan-300 bg-cyan-950/60 border border-cyan-500/40 px-2 py-0.5 rounded-full">
                          ⚡ ${itemSparks} Sparks
                        </span>
                      ` : ''}
                    </div>

                    <div class="relative z-10 flex items-center gap-2 flex-wrap justify-end">
                      ${
                        isWeapon
                          ? isEquipped
                            ? `
                            <span class="bg-primary/20 text-primary font-headline text-xs font-black px-3.5 py-2 rounded-xl border border-primary/40 inline-flex items-center gap-1">
                              <span>✅</span> Equipped (1/1)
                            </span>
                          `
                            : isOwned
                            ? `
                            <button type="button" data-equip-weapon-id="${escapeHtml(item.id)}" class="shop-equip-weapon-btn relative z-10 min-h-[44px] bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-4 py-2 rounded-xl border border-cyan-300 chunky-btn-sm active:scale-95 shadow-sm">
                              Equip Weapon
                            </button>
                          `
                            : canAfford
                            ? `
                            <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn relative z-10 min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn border-secondary-container shadow-chunky-sm hover:brightness-110 active:scale-95">
                              Buy Weapon
                            </button>
                          `
                            : `
                            <button type="button" disabled class="btn-disabled-surface relative z-10 min-h-[44px] font-headline text-xs font-black px-4 py-2 rounded-xl">
                              ${escapeHtml(shortageLabel)}
                            </button>
                          `
                          : isFood
                          ? servingsCount > 0
                            ? `
                            <div class="flex items-center gap-1.5 flex-wrap justify-end">
                              <button type="button" data-feed-snack-id="${escapeHtml(item.id)}" class="shop-feed-snack-btn relative z-10 min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-headline text-xs font-black px-3.5 py-2 rounded-xl border border-emerald-300 chunky-btn-sm active:scale-95 shadow-sm flex items-center gap-1">
                                <span>🍽️</span>
                                <span>Feed ${getCompanionCopy(store.getActivePet?.()).shortNameHtml} (${servingsCount})</span>
                              </button>
                              ${canAfford ? `
                                <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn relative z-10 min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-secondary font-headline text-xs font-black px-2.5 py-2 rounded-xl border border-secondary/40" title="Buy More Servings" aria-label="Buy more servings of ${escapeHtml(item.title || item.name)}">
                                  +🪙
                                </button>
                              ` : ''}
                            </div>
                          `
                            : canAfford
                            ? `
                            <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn relative z-10 min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn border-secondary-container shadow-chunky-sm hover:brightness-110 active:scale-95">
                              Buy Snack (${shopServingsPerPurchase(item)}x)
                            </button>
                          `
                            : `
                            <button type="button" disabled class="btn-disabled-surface relative z-10 min-h-[44px] font-headline text-xs font-black px-4 py-2 rounded-xl">
                              ${escapeHtml(shortageLabel)}
                            </button>
                          `
                          : isCustomToy && isOwned
                          ? `
                          ${renderPlayButton(item)}
                        `
                          : isBadgeOrTrophy && isOwned
                          ? `
                          <span class="bg-primary/20 text-primary font-headline text-xs font-black px-4 py-2 rounded-xl border border-primary/40 inline-flex items-center gap-1">
                            <span>🏆</span> In your Hero HQ
                          </span>
                        `
                          : isEquipped
                          ? `
                        <span class="bg-primary/20 text-primary font-headline text-xs font-black px-4 py-2 rounded-xl border border-primary/40 inline-block">
                          Equipped
                        </span>
                      `
                          : isOwned
                          ? `
                        <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="equip" data-cost-sparks="${itemSparks}" class="buy-gear-btn relative z-10 min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-4 py-2 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
                          Equip
                        </button>
                      `
                          : canAfford
                          ? `
                        <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn relative z-10 min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn border-secondary-container shadow-chunky-sm hover:brightness-110 active:scale-95">
                          Buy Now
                        </button>
                      `
                          : `
                        <button type="button" disabled class="btn-disabled-surface relative z-10 min-h-[44px] font-headline text-xs font-black px-4 py-2 rounded-xl">
                          ${escapeHtml(shortageLabel)}
                        </button>
                      `
                      }
                    </div>
                  </div>

                </div>
              `;
              })
              .join('')}
          </div>

          ${
            remainingDigitalCount > 0
              ? `
            <div class="flex justify-center pt-2">
              <button type="button" id="shop-show-more-btn" class="touch-target-kid min-h-[44px] px-6 py-2.5 rounded-full bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-2 border-primary/40 font-headline text-xs sm:text-sm font-black shadow-sm active:scale-95 transition-all inline-flex items-center gap-2">
                <span>Show More</span>
                <span class="text-primary">(${remainingDigitalCount} more)</span>
              </button>
            </div>
          `
              : ''
          }
        `}
      </section>

      <!-- SECTION 2: Kids Profile Themes (Cost Tokens 🪙) -->
      ${
        showThemes
          ? `
        <section class="flex flex-col gap-4 animate-fade-in">
          <div class="flex items-center justify-between">
            <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
              ${renderIcon('palette', { className: 'text-primary' })}
              Kids Profile Themes (${COINS} 🪙)
            </h2>
            <span class="text-xs font-bold text-on-surface-variant">Customize your hero profile look!</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${profileThemes
              .map((theme) => {
                const isUnlocked = (hero.unlockedThemes || []).includes(theme.id);
                const isEquipped = hero.equippedProfileTheme === theme.id;
                const themeCost = Math.max(0, safeNumber(theme.costCoins));
                const canAfford = heroCoins >= themeCost;
                const safeBgGradient = sanitizeCssClassList(theme.bgGradient, 'from-slate-900 to-slate-950');
                const safeCardBorder = sanitizeCssClassList(theme.cardBorder, 'border-surface-container-highest');
                const safePrimaryColor = sanitizeHexColor(theme.primaryColor, 'currentColor');

                return `
                <div class="bg-linear-to-br ${safeBgGradient} rounded-3xl p-5 border-2 ${
                  isEquipped ? 'border-primary shadow-[0_0_20px_rgba(46,204,113,0.4)]' : safeCardBorder
                } flex flex-col justify-between gap-4 card-shadow relative overflow-hidden">
                  <div class="flex items-start justify-between">
                    <div class="w-12 h-12 rounded-2xl bg-surface-container/60 backdrop-blur-md flex items-center justify-center text-2xl shadow-sm border border-surface-bright" style="color: ${safePrimaryColor};">
                      ${renderIcon(theme.badgeIcon || 'palette')}
                    </div>
                    ${
                      isEquipped
                        ? `
                      <span class="bg-primary text-on-primary font-headline text-[10px] font-black px-2.5 py-1 rounded-full uppercase shadow-sm">
                        Equipped
                      </span>
                    `
                        : isUnlocked
                        ? `
                      <span class="bg-surface-container text-primary font-headline text-[10px] font-black px-2.5 py-1 rounded-full uppercase border border-primary/40">
                        Unlocked
                      </span>
                    `
                        : `
                      <div class="flex items-center gap-1 bg-surface-container/80 backdrop-blur-md px-2.5 py-1 rounded-full border border-secondary/40 text-xs font-black text-secondary">
                        <span>🪙 ${themeCost}</span>
                      </div>
                    `
                    }
                  </div>

                  <div>
                    <h3 class="font-headline text-base font-black text-white">${escapeHtml(theme.name)}</h3>
                    <p class="text-xs text-white/75 font-medium mt-1">${escapeHtml(theme.desc)}</p>
                  </div>

                  <div class="pt-3 border-t border-white/15 flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-[10px] font-black uppercase text-white/60">Profile Theme</span>
                    <div class="flex items-center gap-2 flex-wrap justify-end">
                    ${
                      isEquipped
                        ? `
                      <button type="button" disabled class="bg-surface-container text-on-surface-variant border border-outline-variant text-xs font-black px-4 py-2 rounded-xl cursor-default">
                        Active
                      </button>
                    `
                        : isUnlocked
                        ? `
                      <button type="button" data-theme-id="${escapeHtml(theme.id)}" data-theme-owned="1" class="shop-theme-btn min-h-[44px] bg-primary text-on-primary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn-sm hover:brightness-110 active:scale-95">
                        Equip
                      </button>
                    `
                        : canAfford
                        ? `
                      <button type="button" data-theme-id="${escapeHtml(theme.id)}" data-theme-cost="${themeCost}" class="shop-theme-btn min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn-sm hover:brightness-110 active:scale-95">
                        Unlock Theme
                      </button>
                    `
                        : `
                      <button type="button" disabled class="btn-disabled-surface min-h-[44px] text-xs font-black px-4 py-2 rounded-xl">
                        Need ${Math.max(0, themeCost - heroCoins)} more
                      </button>
                    `
                    }
                    </div>
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>
        </section>
      `
          : ''
      }
    </div>
  `;

  return `
    <div class="max-w-5xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-4 animate-fade-in select-none">
      
      <!-- Top Title -->
      <div>
        <h1 class="font-headline text-2xl sm:text-3xl font-black text-secondary text-shadow">The Hero Shop</h1>
        <p class="text-xs sm:text-sm font-semibold text-on-surface-variant">Trade coins for awesome digital gear, collect trophies, or redeem real-world rewards!</p>
      </div>

      <!-- Two-Option Mode Switcher -->
      ${modeSwitcherHtml}

      <!-- Mode-Scoped Currency Display -->
      ${isRealLifeMode ? realLifeCurrencyHtml : digitalCurrencyHtml}

      <!-- Active Mode Panel -->
      ${
        isRealLifeMode
          ? renderTabPanel({
              id: 'shop-tabpanel-real-life',
              labelledBy: 'shop-mode-tab-real-life',
              content: realLifePanelContent
            })
          : renderTabPanel({
              id: 'shop-tabpanel-digital',
              labelledBy: 'shop-mode-tab-digital',
              content: digitalPanelContent
            })
      }

      <!-- 3D Item Inspect Modal -->
      ${inspectingShopItem ? renderShopItemInspectModal(inspectingShopItem, hero, state) : ''}

    </div>
  `;
}

function renderShopItemInspectModal(item, hero, state) {
  const companion = getCompanionCopy(store.getActivePet?.());
  const heroInventory = Array.isArray(hero?.inventory) ? hero.inventory : (state.inventory || []);
  const isWeapon = item.category === 'Weapons' || item.subCategory === 'weapon' || item.subcategory === 'weapon';
  const isFood = item.category === 'Snacks' || item.subCategory === 'food' || item.usageType === 'single_use' || item.usageType === 'multi_use';
  const servingsCount = getServingsRemaining(hero, item.id);
  const isOwned = heroInventory.includes(item.id) || heroInventory.includes(item.title) || heroInventory.includes(item.name);
  let isEquipped;
  if (isWeapon) {
    isEquipped = (hero?.equippedWeapon === item.id) || (hero?.equippedWeapon === item.title) || (hero?.equippedWeapon === item.name);
  } else if (item.targetPetSocket || item.equipSlot) {
    const socket = item.targetPetSocket || item.equipSlot;
    isEquipped = Boolean(hero?.equippedPetGear && (hero.equippedPetGear[socket] === item.id || hero.equippedPetGear[socket] === item.title || hero.equippedPetGear[socket] === item.name)) || (state.equippedPetGear === item.title);
  } else {
    isEquipped = (state.equippedPetGear === item.title) || (Array.isArray(hero?.equippedGear) && hero.equippedGear.includes(item.id));
  }
  const affordability = getShopItemAffordability(item, hero);
  const { itemPrice, itemSparks, canAfford, shortageLabel } = affordability;

  return `
  <div id="shop-inspect-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in font-body">
    <div ${modalDialogAttrs('shop-inspect', 'shop-inspect-modal-title')} class="bg-surface-container-high border-4 border-amber-400 rounded-3xl p-6 max-w-md w-full shadow-[0_0_40px_rgba(245,158,11,0.4)] flex flex-col items-center gap-4 text-center animate-scale-up text-on-surface">
      
      <!-- Modal Header -->
      <div class="w-full flex items-center justify-between border-b border-white/10 pb-3">
        <span class="text-xs font-black uppercase text-secondary font-headline tracking-wider">${escapeHtml(item.category)}</span>
        ${renderIconButton({ icon: 'close', label: 'Close Item Details', id: 'shop-close-inspect-btn', className: 'w-8 h-8 rounded-xl bg-surface-container hover:bg-surface-bright flex items-center justify-center text-white/70 hover:text-white border border-white/20', iconClass: 'text-base' })}
      </div>

      <!-- 3D Item Showcase & Model -->
      <div class="relative w-36 h-36 rounded-3xl bg-surface-container-lowest border-2 border-amber-400/60 p-2 flex items-center justify-center overflow-hidden shadow-inner group">
        <div class="absolute inset-0 bg-radial from-amber-400/20 via-transparent to-transparent pointer-events-none"></div>
        ${realModelUrl(item) ? `
          ${renderItemVisual(item, { size: 'studio' })}
        ` : `
          ${renderRewardImage(item, 'w-28 h-28 object-contain drop-shadow-xl group-hover:scale-105 transition-transform', item.title || item.name)}
        `}
      </div>

      <!-- Title & Stat Badge -->
      <div class="flex flex-col gap-1 items-center">
        <h3 id="shop-inspect-modal-title" class="font-headline text-xl font-black text-inverse-surface">${escapeHtml(item.title || item.name)}</h3>
        <p class="text-xs text-on-surface-variant max-w-xs font-medium">${escapeHtml(item.desc) || ''}</p>
        ${renderItemCredit(item)}
        
        <div class="flex flex-wrap items-center justify-center gap-2 mt-2">
          ${(item.isParentCrafted || item.isCustomAI) ? `
            <span class="px-2.5 py-1 rounded-full text-[10px] font-headline font-black bg-amber-400 text-slate-950 flex items-center gap-1 shadow-xs border border-amber-300">
              ⭐ Crafted by ${escapeHtml(item.craftedBy || 'Mom & Dad')}
            </span>
          ` : ''}
          ${item.statBonusLabel || item.statBonus ? `
            <span class="text-[10px] font-black uppercase text-emerald-400 bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-500/30 flex items-center gap-1">
              ${renderIcon('bolt', { className: 'text-xs' })}
              ${escapeHtml(item.statBonusLabel || item.statBonus)}
            </span>
          ` : ''}
          ${isWeapon ? `
            <span class="text-[10px] font-black uppercase text-cyan-300 bg-cyan-950/60 px-2.5 py-1 rounded-full border border-cyan-500/40">
              ⚔️ 1 Weapon Equipped / Battle
            </span>
          ` : ''}
          ${isFood ? `
            <span class="text-[10px] font-bold text-amber-300 bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-500/40">
              ${servingsCount > 0 ? `🫐 ${servingsCount} Serving(s) Available` : item.usageType === 'single_use' ? 'Single Use Treat' : 'Multi-Use Servings'}
            </span>
          ` : ''}
        </div>
      </div>

      <!-- Rex Companion Spoken Dialogue -->
      <div class="w-full bg-slate-900/80 border border-cyan-400/40 p-3 rounded-2xl flex flex-col gap-1 text-left">
        <div class="flex items-center justify-between">
          <span class="text-xs font-headline font-black text-cyan-300 flex items-center gap-1">
            <span>${companion.emojiHtml}</span> ${companion.shortNameHtml} Voice Companion
          </span>
          <button id="shop-replay-voice-btn" type="button" class="touch-target-min px-2 py-1 rounded-lg text-[10px] font-bold text-amber-300 hover:text-amber-200 gap-1">
            ${renderIcon('volume_up', { className: 'text-xs' })} Speak
          </button>
        </div>
        <p class="text-xs text-white/90 font-medium italic">
          "${escapeHtml(item.voiceLine || item.companionReaction || `This ${item.title || item.name} has great heroic energy!`)}"
        </p>
      </div>

      <!-- Actions -->
      <div class="w-full pt-2 border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-2 text-secondary font-headline text-sm font-black flex-wrap">
          <span class="flex items-center gap-1">
            ${renderIcon('monetization_on', { className: 'text-base' })}
            <span>${itemPrice} ${COINS}</span>
          </span>
          ${itemSparks > 0 ? `
            <span class="text-xs font-black text-cyan-300 bg-cyan-950/60 border border-cyan-500/40 px-2 py-0.5 rounded-full">
              ⚡ ${itemSparks} Sparks
            </span>
          ` : ''}
        </div>

        <div class="flex items-center gap-2 flex-wrap justify-end">
          ${isWeapon ? `
            ${isEquipped ? `
              <span class="bg-primary/20 text-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-primary/40 inline-flex items-center gap-1">
                <span>✅</span> Equipped in Battle
              </span>
            ` : isOwned ? `
              <button type="button" data-equip-weapon-id="${escapeHtml(item.id)}" class="shop-equip-weapon-btn min-h-[44px] bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-headline text-xs font-black px-5 py-2.5 rounded-xl border border-cyan-300 shadow-sm chunky-btn-sm active:scale-95">
                Equip Weapon
              </button>
            ` : canAfford ? `
              <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2.5 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
                Buy Weapon
              </button>
            ` : `
              <button type="button" disabled class="min-h-[44px] bg-surface-container-highest text-on-surface-variant font-headline text-xs font-black px-4 py-2 rounded-xl border border-surface-container-low opacity-70 cursor-not-allowed">
                ${escapeHtml(shortageLabel)}
              </button>
            `}
          ` : isFood ? `
            ${servingsCount > 0 ? `
              <button type="button" data-feed-snack-id="${escapeHtml(item.id)}" class="shop-feed-snack-btn min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-headline text-xs font-black px-5 py-2.5 rounded-xl border border-emerald-300 shadow-sm chunky-btn-sm active:scale-95 flex items-center gap-1">
                <span>🍽️</span> Feed ${companion.shortNameHtml} (${servingsCount})
              </button>
            ` : canAfford ? `
              <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2.5 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
                Buy Snack (${shopServingsPerPurchase(item)}x)
              </button>
            ` : `
              <button type="button" disabled class="min-h-[44px] bg-surface-container-highest text-on-surface-variant font-headline text-xs font-black px-4 py-2 rounded-xl border border-surface-container-low opacity-70 cursor-not-allowed">
                ${escapeHtml(shortageLabel)}
              </button>
            `}
          ` : isToy(item) && isOwned ? renderPlayButton(item) : `
            ${isEquipped ? `
              <span class="bg-primary/20 text-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-primary/40 inline-block">
                Equipped
              </span>
            ` : isOwned ? `
              <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="equip" data-cost-sparks="${itemSparks}" class="buy-gear-btn min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-5 py-2.5 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
                Equip
              </button>
            ` : canAfford ? `
              <button type="button" data-buy-gear-id="${escapeHtml(item.id)}" data-shop-action="buy" data-cost-coins="${itemPrice}" data-cost-sparks="${itemSparks}" class="buy-gear-btn min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2.5 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
                Buy Now
              </button>
            ` : `
              <button type="button" disabled class="min-h-[44px] bg-surface-container-highest text-on-surface-variant font-headline text-xs font-black px-4 py-2 rounded-xl border border-surface-container-low opacity-70 cursor-not-allowed">
                ${escapeHtml(shortageLabel)}
              </button>
            `}
          `}
        </div>
      </div>

    </div>
  </div>
  `;
}

export function attachShopListeners() {
  lookForNewItems([...(store.getState().digitalGear || []), ...TOY_FURNITURE]);
  bindTabList('shop-mode-switcher', {
    tabSelector: '.shop-mode-tab',
    onSelect: (tabEl) => {
      const nextMode = tabEl.getAttribute('data-shop-mode');
      if (nextMode && nextMode !== selectedShopMode) {
        selectedShopMode = nextMode === 'digital' ? 'digital' : 'real_life';
        visibleDigitalCount = DIGITAL_PAGE_SIZE;
        store.notify();
      }
    }
  });

  document.querySelectorAll('.cat-pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextFilter = btn.getAttribute('data-cat');
      if (nextFilter) {
        selectedDigitalFilter = nextFilter;
        visibleDigitalCount = DIGITAL_PAGE_SIZE;
        store.notify();
      }
    });
  });
  preserveScrollPosition('shop-category-pill-bar');
  preserveScrollPosition('shop-recent-unlocked-carousel');

  const sortSelect = document.getElementById('shop-sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      selectedSort = e.target.value;
      visibleDigitalCount = DIGITAL_PAGE_SIZE;
      store.notify();
    });
  }

  const showMoreBtn = document.getElementById('shop-show-more-btn');
  if (showMoreBtn) {
    showMoreBtn.addEventListener('click', () => {
      visibleDigitalCount += DIGITAL_PAGE_SIZE;
      store.notify();
    });
  }

  document.querySelectorAll('.redeem-reward-btn').forEach((btn) => {
    const id = btn.getAttribute('data-redeem-id');
    const state = store.getState();
    const reward = (state.realLifeRewards || []).find((r) => String(r.id) === String(id));
    const rewardCost = Math.max(0, safeNumber(btn.getAttribute('data-confirm-points') ?? reward?.costPoints));
    attachTwoTapConfirm(
      btn,
      () => {
        store.redeemRealLifeReward(id);
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ points: rewardCost }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });

  // Card click / inspect via stretched primary action button
  document.querySelectorAll('.gear-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-gear-card-id');
      const item = store.findShopItem(id);
      if (item) {
        inspectingShopItem = item;
        Sound.bloop();
        if (item.voiceLine) {
          speakRex(item.voiceLine);
        } else if (item.companionReaction) {
          speakRex(item.companionReaction);
        } else {
          speakRex(`Look at this ${item.title || item.name}! Super hero power!`);
        }
        store.notify();
      }
    });
  });

  // Close inspect modal
  const closeInspectBtn = document.getElementById('shop-close-inspect-btn');
  if (closeInspectBtn) {
    closeInspectBtn.addEventListener('click', () => {
      inspectingShopItem = null;
      Sound.pop();
      store.notify();
    });
  }
  const inspectBackdrop = document.getElementById('shop-inspect-modal-backdrop');
  if (inspectBackdrop) {
    inspectBackdrop.addEventListener('click', (e) => {
      if (e.target === inspectBackdrop) {
        inspectingShopItem = null;
        Sound.pop();
        store.notify();
      }
    });
  }

  // Replay voice button in inspect modal
  const replayVoiceBtn = document.getElementById('shop-replay-voice-btn');
  if (replayVoiceBtn && inspectingShopItem) {
    replayVoiceBtn.addEventListener('click', () => {
      const voiceText = inspectingShopItem.voiceLine || inspectingShopItem.companionReaction || `This ${inspectingShopItem.title || inspectingShopItem.name} is awesome!`;
      speakRex(voiceText);
    });
  }

  // Equip Weapon button
  document.querySelectorAll('.shop-equip-weapon-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-equip-weapon-id');
      const item = store.findShopItem(id);
      store.equipHeroWeapon(id);
      Sound.gearSnap();
      if (item?.voiceLine) {
        speakRex(item.voiceLine);
      } else {
        speakRex(`Equipped ${item?.title || item?.name || 'weapon'} for battle!`);
      }
      inspectingShopItem = null;
      store.notify();
    });
  });

  // Feed Snack button
  document.querySelectorAll('.shop-feed-snack-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-feed-snack-id');
      store.feedPetConsumableSnack(id);
      inspectingShopItem = null;
    });
  });

  document.querySelectorAll('.shop-play-toy-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      playWithPetToy(store, btn.getAttribute('data-play-toy-id'));
      inspectingShopItem = null;
    });
  });

  // Buy Gear / Weapon / Snack button (two-tap for purchases; single-tap for equipping owned gear)
  document.querySelectorAll('.buy-gear-btn').forEach((btn) => {
    const id = btn.getAttribute('data-buy-gear-id');
    const actionType = btn.getAttribute('data-shop-action');
    const executeGearAction = () => {
      const state = store.getState();
      const item = store.findShopItem(id, { hero: state.selectedHero, visibleOnly: true });
      const isOwned = (state.selectedHero?.inventory || []).includes(item?.title) || (state.selectedHero?.inventory || []).includes(item?.id) || (state.selectedHero?.inventory || []).includes(item?.name);
      const { canAfford } = item ? getShopItemAffordability(item, state.selectedHero) : { canAfford: false };

      if (item && isOwned && item.category !== 'Snacks') {
        speakRex(`Awesome! You equipped the ${item.title || item.name}! Super hero power!`);
      } else if (item && canAfford) {
        if (item.category === 'Snacks') {
          const companion = getCompanionCopy(store.getActivePet?.());
          speakRex(item.voiceLine || `Delicious pet snacks have arrived! Feed them to ${companion.shortName}!`);
        } else if (item.category === 'Weapons') {
          speakRex(item.voiceLine || `Awesome! You got the ${item.title || item.name}! Ready for battle!`);
        } else {
          speakRex(item.voiceLine || "A mystery treasure chest has arrived! Tap it fast to crack it open!");
        }
      }
      const buyResult = store.buyDigitalGear(id);
      if (item && !isOwned && (!buyResult || buyResult.success !== false)) celebrateItem(item, { event: 'buy' });
      inspectingShopItem = null;
    };

    if (actionType === 'equip') {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        executeGearAction();
      });
      return;
    }

    const currentState = store.getState();
    const item = store.findShopItem(id, { hero: currentState.selectedHero, visibleOnly: true });
    const costCoins = Math.max(0, safeNumber(btn.getAttribute('data-cost-coins') ?? (item ? shopCoinPrice(item) : 0)));
    const costSparks = Math.max(0, safeNumber(btn.getAttribute('data-cost-sparks') ?? (item ? shopSparkPrice(item) : 0)));

    attachTwoTapConfirm(btn, executeGearAction, {
      stopPropagation: true,
      armedLabel: formatPurchaseConfirmLabel({ coins: costCoins, sparks: costSparks }),
      armedClass: SHOP_ARMED_CLASS
    });
  });

  // Theme buy/equip button (single-tap for owned themes; two-tap for unowned purchases)
  document.querySelectorAll('.shop-theme-btn').forEach((btn) => {
    const id = btn.getAttribute('data-theme-id');
    const isOwned = btn.getAttribute('data-theme-owned') === '1';
    if (isOwned) {
      btn.addEventListener('click', () => {
        if (id) {
          store.buyProfileTheme(id);
        }
      });
      return;
    }
    const state = store.getState();
    const theme = (state.profileThemes || []).find((t) => String(t.id) === String(id));
    const themeCost = Math.max(0, safeNumber(btn.getAttribute('data-theme-cost') ?? theme?.costCoins));
    attachTwoTapConfirm(
      btn,
      () => {
        if (id) {
          store.buyProfileTheme(id);
        }
      },
      {
        armedLabel: formatPurchaseConfirmLabel({ coins: themeCost }),
        armedClass: SHOP_ARMED_CLASS
      }
    );
  });
}
