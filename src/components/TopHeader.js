import { store, KID_AVATARS } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { walletService } from '../services/walletService.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { osPrefersReducedMotion } from '../utils/reducedMotion.js';
import { renderToggleButton } from '../utils/ariaControls.js';

/** Short build id for the header badge, e.g. 'v1.0.0-6f8c88f' -> '6f8c88f'. */
export function getBuildLabel(raw = (typeof window !== 'undefined' ? window.__LITTLE_HEROES_VERSION__ : '')) {
  const text = String(raw || '');
  const sha = text.match(/-([0-9a-f]{6,12})$/i);
  const label = sha ? sha[1] : text.replace(/[^\w.-]/g, '').slice(-10);
  return label || 'build';
}

/**
 * Gold Points balance text for a hero, read from the wallet ledger (or the legacy
 * hero.points field when the legacy ledger is active). Shared by the header Points
 * pill and the phone-only Points chip on the dashboard so both always agree.
 */
export function getGoldPointsDisplay(hero) {
  return walletService.isLegacyLedger()
    ? String(hero?.points || 0)
    : walletService.formatBalance(hero?.id, CURRENCIES.GOLD_POINTS, null, hero);
}

export function renderTopHeader() {
  const state = store.getState();
  const hero = state.selectedHero;
  const isMuted = Sound.isMuted();
  const isHeroReducedMotion = Boolean(hero.reducedMotion);
  const isOsReducedMotion = osPrefersReducedMotion();
  const isReducedMotionActive = isHeroReducedMotion || isOsReducedMotion;
  const motionTitle = isOsReducedMotion && !isHeroReducedMotion
    ? 'Calm Motion On (System Reduced Motion active)'
    : isHeroReducedMotion
      ? 'Calm Motion On • Tap to resume animations'
      : 'Calm Motion • Tap to pause animations';
  const motionAriaLabel = isOsReducedMotion && !isHeroReducedMotion
    ? 'Calm Motion: On via system setting. Activate to also enable for this hero'
    : isHeroReducedMotion
      ? 'Calm Motion: On. Activate to resume animations'
      : 'Calm Motion: Off. Activate to pause animations';
  const avatarUrl = safeImageUrl(hero.avatar, KID_AVATARS[0].url);
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  const pointsDisplay = getGoldPointsDisplay(hero);
  const coinsVal = walletService.isLegacyLedger()
    ? (Number(hero.coins) || 0)
    : walletService.balanceOf(hero.id, CURRENCIES.HABIT_TOKENS, null, hero);
  const coinsDisplay = coinsVal === null ? '…' : coinsVal.toLocaleString();
  const showReconnectingPill = !walletService.isLegacyLedger() && walletService.getStatus() !== 'live';

  return `
    <header class="app-top-header bg-surface/95 backdrop-blur-md font-headline docked sticky top-0 border-b-4 border-surface-container-highest shadow-chunky-sm flex justify-between items-center px-1.5 sm:px-4 md:px-8 h-16 sm:h-18 md:h-20 w-full z-40 max-w-full select-none overflow-hidden">
      <!-- Left: App Brand & Hero Avatar -->
      <div class="flex items-center gap-1 sm:gap-2 md:gap-2.5 min-w-0 flex-1">
        <button id="header-profile-btn" class="flex items-center gap-1 sm:gap-2 bg-surface-container hover:bg-surface-bright rounded-2xl p-1 sm:p-1.5 pr-1.5 sm:pr-3 border-2 border-surface-container-highest chunky-btn-sm transition-all group active:scale-95 min-h-[44px] min-w-[46px] max-w-full">
          <div class="w-8 h-8 sm:w-10 sm:h-10 md:w-11 md:h-11 rounded-full overflow-hidden border-2 border-primary bg-surface-variant flex items-center justify-center shadow-inner shrink-0">
            <img class="w-full h-full object-cover group-hover:scale-105 transition-transform" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(hero.name)}" onerror="this.onerror=null; this.src='${KID_AVATARS[0].url}';" />
          </div>
          <!-- Name/title: the profile button may shrink (down to its avatar) and the name truncates with an ellipsis,
               so it never pushes the other header buttons off-screen. Below 375px there is no room for
               a readable name, so only the avatar (alt = hero name) shows there. -->
          <div class="hidden min-[375px]:flex flex-col text-left min-w-0">
            <span class="text-[9px] text-on-surface-variant font-black uppercase tracking-wider hidden md:block truncate max-w-[90px]">${escapeHtml(hero.title)}</span>
            <span id="header-hero-name" class="block font-headline text-xs sm:text-sm md:text-base font-black text-secondary leading-tight truncate max-w-[72px] sm:max-w-[110px] md:max-w-[160px]">${escapeHtml(hero.name)}</span>
          </div>
          <span class="hidden sm:inline-flex shrink-0"><span class="material-symbols-outlined text-xs sm:text-sm text-on-surface-variant">expand_more</span></span>
        </button>

        ${
          !isFirstQuest
            ? `
        <!-- Hero HQ Bedroom & Secret Base Quick Shortcut -->
        <button id="header-hero-hq-btn" title="Hero HQ Bedroom & Secret Base" aria-label="Hero HQ" class="flex bg-surface-container hover:bg-surface-bright text-primary rounded-2xl px-2 py-1.5 sm:px-3 sm:py-2 border-2 border-emerald-400/40 chunky-btn-sm transition-all items-center justify-center gap-1 active:scale-95 min-w-[44px] min-h-[44px] shrink-0">
          <span class="text-sm sm:text-base">🏠</span>
          <span class="font-headline text-xs font-black text-emerald-400 hidden lg:inline">HQ</span>
        </button>
        `
            : ''
        }

        <!-- Bedtime Sanctuary Quick Shortcut -->
        <button id="header-bedtime-btn" title="Bedtime Wind-Down Sanctuary & AI Storybook" aria-label="Bedtime Sanctuary" class="bg-surface-container hover:bg-surface-bright text-[#ffb961] rounded-2xl px-1.5 py-1.5 sm:px-3 sm:py-2 border-2 border-[#ffb961]/40 chunky-btn-sm transition-all flex items-center justify-center gap-1 active:scale-95 min-w-[44px] min-h-[44px] shrink-0">
          <span class="text-sm sm:text-base">🌙</span>
          <span class="font-headline text-xs font-black text-[#ffb961] hidden sm:inline">Bedtime</span>
        </button>
      </div>

      <!-- Right: Dual Currencies (Points ⭐ & Coins 🪙), Sound & Parent Gate -->
      <div class="flex items-center gap-0.5 min-[375px]:gap-1 sm:gap-1.5 md:gap-2.5 shrink-0">
        ${showReconnectingPill ? `<span id="ledger-reconnecting-pill" class="text-[10px] font-black uppercase px-2 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 animate-pulse">Reconnecting…</span>` : ''}
        <!-- Points (⭐) - Real-Life Reward Currency (Tablet/Desktop, hidden on narrow phones) -->
        <div title="Gold Points: Used for Real-Life Rewards (Needs Parent Approval)" class="hidden sm:flex items-center bg-surface-container-high rounded-full px-2 py-1 sm:px-2.5 sm:py-1.5 border-2 border-tertiary-container/70 gap-1 shadow-xs shrink-0 min-h-[36px]">
          <span class="material-symbols-outlined text-tertiary text-sm sm:text-base md:text-lg" style="font-variation-settings: 'FILL' 1;">star</span>
          <span id="header-points" class="font-headline text-xs sm:text-sm font-black text-tertiary">${escapeHtml(pointsDisplay)}</span>
        </div>

        <!-- Habit Coins (🪙) - In-App Game & Gear Currency -->
        <div title="Habit Coins: Earned from all in-app quests & games" class="flex items-center bg-surface-container-high rounded-full px-1.5 min-[375px]:px-2 py-1 sm:px-2.5 sm:py-1.5 border-2 border-secondary-container/70 gap-1 shadow-xs shrink-0 min-h-[36px]">
          <span class="material-symbols-outlined text-secondary animate-coin text-sm sm:text-base md:text-lg" style="font-variation-settings: 'FILL' 1;">monetization_on</span>
          <span id="header-coins" class="font-headline text-xs sm:text-sm font-black text-secondary">${escapeHtml(coinsDisplay)}</span>
        </div>

        <!-- Calm Motion Toggle Button -->
        <button id="header-motion-btn" type="button" aria-pressed="${isReducedMotionActive ? 'true' : 'false'}" title="${escapeHtml(motionTitle)}" aria-label="${escapeHtml(motionAriaLabel)}" class="bg-surface-container text-on-surface-variant rounded-xl w-10 h-10 sm:w-11 sm:h-11 min-w-lg sm:min-w-[44px] min-h-lg sm:min-h-[44px] chunky-btn-sm ${isReducedMotionActive ? 'border-primary/60' : 'border-surface-container-low'} hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0">
          <span class="material-symbols-outlined text-base sm:text-lg md:text-xl ${isReducedMotionActive ? 'text-primary' : 'text-tertiary'}" style="font-variation-settings: 'FILL' 1;">
            ${isReducedMotionActive ? 'motion_photos_off' : 'animation'}
          </span>
        </button>

        <!-- Sound Toggle Button -->
        ${renderToggleButton({
          id: 'header-sound-btn',
          role: 'switch',
          checked: !isMuted,
          title: 'Toggle Sound FX',
          ariaLabel: 'Toggle Sound',
          className: 'bg-surface-container text-on-surface-variant rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border-surface-container-low hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0',
          content: `
          <span class="material-symbols-outlined text-base sm:text-lg md:text-xl ${isMuted ? 'text-error' : 'text-primary'}" style="font-variation-settings: 'FILL' 1;">
            ${isMuted ? 'volume_off' : 'volume_up'}
          </span>
        `
        })}

        <!-- Parent Gate Lock Button: icon-only gear. Its keyboard focus ring (3px outline) comes from
             the shared .chunky-btn-sm:focus-visible rule in src/styles/index.css. -->
        <button id="header-lock-btn" title="Parents" aria-label="Parents" class="bg-surface-container-highest text-secondary hover:text-inverse-surface rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border border-secondary/40 hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0">
          <span class="material-symbols-outlined text-xl sm:text-2xl" aria-hidden="true" style="font-variation-settings: 'FILL' 1;">settings</span>
        </button>
      </div>
    </header>
  `;
}

export function attachTopHeaderListeners() {
  const profileBtn = document.getElementById('header-profile-btn');
  if (profileBtn) {
    profileBtn.addEventListener('click', () => {
      store.navigate('profile');
    });
  }

  const heroHQBtn = document.getElementById('header-hero-hq-btn');
  if (heroHQBtn) {
    heroHQBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.navigate('hero_hq');
    });
  }

  const bedtimeBtn = document.getElementById('header-bedtime-btn');
  if (bedtimeBtn) {
    bedtimeBtn.addEventListener('click', () => {
      Sound.bloop();
      store.navigate('bedtime_sanctuary');
    });
  }

  const motionBtn = document.getElementById('header-motion-btn');
  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      store.toggleSelectedHeroReducedMotion();
    });
  }

  const soundBtn = document.getElementById('header-sound-btn');
  if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      Sound.toggleMute();
      Sound.click();
      store.saveState();
    });
  }

  const lockBtn = document.getElementById('header-lock-btn');
  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      Sound.click();
      // Security Enforcement: Header button ALWAYS locks and requires fresh adult authentication
      store.lockParentSession();
      window.dispatchEvent(new CustomEvent('open-parent-modal'));
    });
  }
}
