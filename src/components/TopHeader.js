import { store, KID_AVATARS } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { walletService } from '../services/walletService.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { renderToggleButton } from '../utils/ariaControls.js';
import { getActiveNavTarget } from '../routing/routeManifest.js';

/** Short build id for the header badge, e.g. 'v1.0.0-6f8c88f' -> '6f8c88f'. */
export function getBuildLabel(raw = (typeof window !== 'undefined' ? window.__LITTLE_HEROES_VERSION__ : '')) {
  const text = String(raw || '');
  const sha = text.match(/-([0-9a-f]{6,12})$/i);
  const label = sha ? sha[1] : text.replace(/[^\w.-]/g, '').slice(-10);
  return label || 'build';
}

export function renderTopHeader() {
  const state = store.getState();
  const hero = state.selectedHero;
  const isMuted = Sound.isMuted();
  const avatarUrl = safeImageUrl(hero.avatar, KID_AVATARS[0].url);
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  const pointsDisplay = walletService.isLegacyLedger()
    ? String(hero.points || 0)
    : walletService.formatBalance(hero.id, CURRENCIES.GOLD_POINTS, null, hero);
  const coinsVal = walletService.isLegacyLedger()
    ? (Number(hero.coins) || 0)
    : walletService.balanceOf(hero.id, CURRENCIES.HABIT_TOKENS, null, hero);
  const coinsDisplay = coinsVal === null ? '…' : coinsVal.toLocaleString();
  const showReconnectingPill = !walletService.isLegacyLedger() && walletService.getStatus() !== 'live';

  const activeNavTarget = getActiveNavTarget(state.activeView);
  const activeHeaderId = activeNavTarget?.region === 'header' ? activeNavTarget.id : null;
  const isHeroHQActive = activeHeaderId === 'header-hero-hq-btn';
  const isBedtimeActive = activeHeaderId === 'header-bedtime-btn';
  const isParentPortalActive = activeHeaderId === 'header-lock-btn';

  return `
    <header class="bg-surface/95 backdrop-blur-md font-headline docked sticky top-0 border-b-4 border-surface-container-highest shadow-chunky-sm flex justify-between items-center gap-1 sm:gap-2 px-1.5 sm:px-4 md:px-8 h-16 sm:h-18 md:h-20 w-full z-40 max-w-full select-none overflow-hidden">
      <!-- Left: Hero Avatar, Compact Hero HQ, and Bedtime Sanctuary -->
      <div class="flex items-center gap-1 sm:gap-2 md:gap-2.5 shrink-0 min-w-0">
        <button type="button" id="header-profile-btn" class="flex items-center gap-1 sm:gap-2 bg-surface-container hover:bg-surface-bright rounded-full sm:rounded-2xl p-1 sm:p-1.5 pr-1.5 sm:pr-3 border-2 border-surface-container-highest chunky-btn-sm transition-all group active:scale-95 min-w-[44px] min-h-[44px] shrink-0">
          <div class="w-7 h-7 sm:w-10 sm:h-10 md:w-11 md:h-11 rounded-full overflow-hidden border-2 border-primary bg-surface-variant flex items-center justify-center shadow-inner shrink-0">
            <img class="w-full h-full object-cover group-hover:scale-105 transition-transform" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(hero.name)}" onerror="this.onerror=null; this.src='${KID_AVATARS[0].url}';" />
          </div>
          <div class="flex flex-col text-left min-w-0">
            <span class="text-[9px] text-on-surface-variant font-black uppercase tracking-wider hidden md:block truncate max-w-[90px]">${escapeHtml(hero.title)}</span>
            <span class="font-headline text-[11px] sm:text-sm md:text-base font-black text-secondary leading-tight truncate max-w-[42px] sm:max-w-[110px] md:max-w-none">${escapeHtml(hero.name)}</span>
          </div>
          <span class="hidden sm:inline-flex items-center shrink-0">
            <span class="material-symbols-outlined !text-sm text-on-surface-variant">expand_more</span>
          </span>
        </button>

        ${
          !isFirstQuest
            ? `
        <!-- Hero HQ Bedroom & Secret Base Quick Shortcut -->
        <button type="button" id="header-hero-hq-btn" title="Hero HQ Bedroom & Secret Base" aria-label="Hero HQ"${isHeroHQActive ? ' aria-current="page"' : ''} class="flex items-center justify-center gap-1 rounded-full sm:rounded-2xl w-9 sm:w-auto sm:min-w-[44px] min-h-[44px] px-0 sm:px-3 sm:py-2 border-2 chunky-btn-sm transition-all active:scale-95 shrink-0 ${
          isHeroHQActive
            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400 ring-2 ring-emerald-400/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright text-emerald-400 border-emerald-400/50'
        }">
          <span class="material-symbols-outlined !text-[18px] sm:!text-[20px] leading-none" style="font-variation-settings: 'FILL' ${isHeroHQActive ? '1' : '0'};">home</span>
          <span class="font-headline text-xs font-black text-emerald-400 hidden lg:inline">HQ</span>
        </button>
        `
            : ''
        }

        <!-- Bedtime Sanctuary Quick Shortcut -->
        <button type="button" id="header-bedtime-btn" title="Bedtime Wind-Down Sanctuary & AI Storybook" aria-label="Bedtime Sanctuary"${isBedtimeActive ? ' aria-current="page"' : ''} class="flex items-center justify-center gap-1 rounded-full sm:rounded-2xl w-9 sm:w-auto sm:min-w-[44px] min-h-[44px] px-0 sm:px-3 sm:py-2 border-2 chunky-btn-sm transition-all active:scale-95 shrink-0 ${
          isBedtimeActive
            ? 'bg-[#ffb961]/20 text-[#ffb961] border-[#ffb961] ring-2 ring-[#ffb961]/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright text-[#ffb961] border-[#ffb961]/45'
        }">
          <span class="text-sm sm:text-base leading-none" aria-hidden="true">🌙</span>
          <span class="font-headline text-xs font-black text-[#ffb961] hidden sm:inline">Bedtime</span>
        </button>
      </div>

      <!-- Right: Unified Dual-Currency Pill (Points ⭐ & Coins 🪙), Sound & Parent Gate -->
      <div class="flex items-center gap-1 sm:gap-1.5 md:gap-2.5 shrink-0">
        ${showReconnectingPill ? `<span id="ledger-reconnecting-pill" class="text-[10px] font-black uppercase px-2 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 animate-pulse hidden sm:inline-flex">Reconnecting…</span>` : ''}
        <!-- Unified Dual-Currency Pill on mobile & desktop -->
        <div id="header-currency-pill" class="flex items-center bg-surface-container-high rounded-full px-2 sm:px-2.5 py-1 sm:py-1.5 border-2 border-secondary-container/70 gap-1.5 sm:gap-2 shadow-xs shrink-0 min-h-[36px]">
          <div title="Gold Points: Used for Real-Life Rewards (Needs Parent Approval)" aria-label="Gold Points" class="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <span class="material-symbols-outlined text-tertiary !text-[15px] sm:!text-[18px] leading-none" style="font-variation-settings: 'FILL' 1;">star</span>
            <span id="header-points" class="font-headline text-[11px] sm:text-sm font-black text-tertiary leading-none">${escapeHtml(pointsDisplay)}</span>
          </div>
          <span aria-hidden="true" class="w-px h-3.5 bg-outline-variant/60 shrink-0"></span>
          <div title="Habit Coins: Earned from all in-app quests & games" aria-label="Habit Coins" class="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <span class="material-symbols-outlined text-secondary animate-coin !text-[15px] sm:!text-[18px] leading-none" style="font-variation-settings: 'FILL' 1;">monetization_on</span>
            <span id="header-coins" class="font-headline text-[11px] sm:text-sm font-black text-secondary leading-none">${escapeHtml(coinsDisplay)}</span>
          </div>
        </div>

        <!-- Sound Toggle Button -->
        ${renderToggleButton({
          id: 'header-sound-btn',
          role: 'switch',
          checked: !isMuted,
          title: 'Toggle Sound FX',
          ariaLabel: 'Toggle Sound',
          className: 'bg-surface-container text-on-surface-variant rounded-full sm:rounded-xl w-9 sm:w-11 h-11 sm:min-w-[44px] min-h-[44px] chunky-btn-sm border-surface-container-low hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0',
          content: `
          <span class="material-symbols-outlined !text-[18px] sm:!text-[20px] ${isMuted ? 'text-error' : 'text-primary'}" style="font-variation-settings: 'FILL' 1;">
            ${isMuted ? 'volume_off' : 'volume_up'}
          </span>
        `
        })}

        <!-- Parent Gate Lock Button -->
        <button type="button" id="header-lock-btn" title="Parent Admin Portal" aria-label="Parent Portal"${isParentPortalActive ? ' aria-current="page"' : ''} class="rounded-full sm:rounded-xl px-2 sm:px-3 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border active:scale-95 flex items-center justify-center gap-1 transition-all shrink-0 whitespace-nowrap ${
          isParentPortalActive
            ? 'bg-secondary/20 text-secondary border-secondary ring-2 ring-secondary/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container-highest text-on-surface hover:text-secondary border-secondary/40 hover:bg-surface-bright'
        }">
          <span class="material-symbols-outlined !text-[15px] sm:!text-[18px] text-secondary shrink-0" style="font-variation-settings: 'FILL' 1;">shield_person</span>
          <span class="font-headline text-[11px] sm:text-xs font-black tracking-tight text-inverse-surface whitespace-nowrap">Parents</span>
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
