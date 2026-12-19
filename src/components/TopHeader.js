import { store, KID_AVATARS } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { walletService } from '../services/walletService.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { isGuestPreviewSession } from './PreviewOverlay.js';
import { renderDockedCompanion } from './liveRexShell.js';
import { osPrefersReducedMotion, prefersReducedMotion, getCalmMotionPreference, toggleCalmMotion } from '../utils/reducedMotion.js';
import { renderIcon } from '../utils/icon.js';
import { renderToggleButton } from '../utils/ariaControls.js';
import { getActiveNavTarget } from '../routing/routeManifest.js';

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

export const COMPANION_HEADER_MIN_WIDTH = 428;

export function isNarrowCompanionViewport(viewportWidth) {
  if (typeof viewportWidth === 'number' && viewportWidth > 0) {
    return viewportWidth < COMPANION_HEADER_MIN_WIDTH;
  }
  if (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) {
    return window.innerWidth < COMPANION_HEADER_MIN_WIDTH;
  }
  return false;
}

// Docked companion cheer button (between Bedtime and the coin pill on >= 428px,
// or in the dedicated in-flow narrow companion strip directly under <header> below 428px).
// Not shown on battle/boost/parent views, nor on the first-quest dashboard (DashboardView docks it there).
// Only one slot renders the button for the current viewport width so #live-rex-floating-btn
// remains unique in the DOM and keyboard/click/skeletal listeners always bind to the visible control.
export function renderHeaderCompanionDock(state, isFirstQuest, { narrow = isNarrowCompanionViewport() } = {}) {
  if (narrow) return '';
  if (isFirstQuest && state.activeView === 'dashboard') return '';
  const companionHtml = renderDockedCompanion(state.activeView);
  if (!companionHtml) return '';
  return `<div id="header-companion-dock" class="hidden min-[428px]:flex items-center shrink-0">${companionHtml}</div>`;
}

export function renderNarrowCompanionStrip(state, isFirstQuest, { narrow = isNarrowCompanionViewport() } = {}) {
  if (!narrow) return '';
  if (isFirstQuest && state.activeView === 'dashboard') return '';
  const companionHtml = renderDockedCompanion(state.activeView);
  if (!companionHtml) return '';
  const activePet = store.getActivePet?.() || { name: 'Rex' };
  const shortPetName = String(activePet.name || 'Rex').trim().split(/\s+/)[0] || 'Rex';
  return `
    <div id="narrow-companion-strip" class="flex min-[428px]:hidden items-center gap-3 w-full max-w-full min-w-0 bg-surface-container border-b border-primary/30 px-4 py-2">
      ${companionHtml}
      <span class="text-sm font-bold text-on-surface truncate min-w-0">Tap ${escapeHtml(shortPetName)} for a cheer</span>
    </div>
  `;
}

export function renderTopHeader({ viewportWidth } = {}) {
  const narrow = isNarrowCompanionViewport(viewportWidth);
  const state = store.getState();
  const hero = state.selectedHero;
  const isMuted = Sound.isMuted();
  // Calm Motion is a per-device setting (src/utils/reducedMotion.js): OS default, toggle overrides.
  const isCalmMotion = prefersReducedMotion();
  const calmMotionFollowsOs = getCalmMotionPreference() === 'system' && osPrefersReducedMotion();
  const motionTitle = calmMotionFollowsOs
    ? 'Calm Motion is on (from this device\'s reduce-motion setting). Tap to turn animations back on'
    : isCalmMotion
      ? 'Calm Motion is on for this device. Tap to turn animations back on'
      : 'Calm Motion: tap to pause moving decorations on this device';
  const avatarUrl = safeImageUrl(hero.avatar, KID_AVATARS[0].url);
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  const pointsDisplay = getGoldPointsDisplay(hero);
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
    <header class="app-top-header bg-surface/95 backdrop-blur-md font-headline docked sticky top-0 border-b-4 border-surface-container-highest shadow-chunky-sm flex justify-between items-center gap-1 sm:gap-2 px-1.5 sm:px-4 md:px-8 h-16 sm:h-18 md:h-20 w-full z-40 max-w-full select-none overflow-hidden">
      <!-- Left: Hero Avatar, Compact Hero HQ, Bedtime Sanctuary and the docked companion.
           The right group (coins, Calm Motion, sound, parent gear) never shrinks; this group is
           its own horizontal scroller, so on the narrowest phones with a big coin total it
           scrolls instead of painting over the coins and gear. The 5px padding (cancelled by the
           negative top/bottom/left margin) keeps the 3px focus ring + 2px offset from being clipped. -->
      <div id="header-left-group" class="flex items-center gap-1 sm:gap-2 md:gap-2.5 min-w-0 flex-1 overflow-x-auto overflow-y-hidden no-scrollbar p-[5px] -my-[5px] -ml-[5px]">
        <button id="header-profile-btn" type="button" class="flex items-center gap-1 sm:gap-2 bg-surface-container hover:bg-surface-bright rounded-2xl p-1 sm:p-1.5 pr-1.5 sm:pr-3 border-2 border-surface-container-highest chunky-btn-sm transition-all group active:scale-95 min-h-[44px] min-w-[46px] max-w-full">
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
          <span class="hidden sm:inline-flex items-center shrink-0">
            ${renderIcon('expand_more', { className: 'text-sm text-on-surface-variant' })}
          </span>
        </button>

        ${
          !isFirstQuest
            ? `
        <!-- Hero HQ Bedroom & Secret Base Quick Shortcut -->
        <button id="header-hero-hq-btn" type="button" title="Hero HQ Bedroom & Secret Base" aria-label="Hero HQ"${isHeroHQActive ? ' aria-current="page"' : ''} class="flex items-center justify-center gap-1 rounded-2xl px-2 py-1.5 sm:px-3 sm:py-2 border-2 chunky-btn-sm transition-all active:scale-95 min-w-[44px] min-h-[44px] shrink-0 ${
          isHeroHQActive
            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400 ring-2 ring-emerald-400/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright text-emerald-400 border-emerald-400/50'
        }">
          ${renderIcon('home', { className: 'text-[18px] sm:text-[20px] leading-none', style: `font-variation-settings: 'FILL' ${isHeroHQActive ? '1' : '0'};` })}
          <span class="font-headline text-xs font-black text-emerald-400 hidden lg:inline">HQ</span>
        </button>
        `
            : ''
        }

        <!-- Bedtime Sanctuary Quick Shortcut -->
        <button id="header-bedtime-btn" type="button" title="Bedtime Wind-Down Sanctuary & AI Storybook" aria-label="Bedtime Sanctuary"${isBedtimeActive ? ' aria-current="page"' : ''} class="flex items-center justify-center gap-1 rounded-2xl px-2 py-1.5 sm:px-3 sm:py-2 border-2 chunky-btn-sm transition-all active:scale-95 min-w-[44px] min-h-[44px] shrink-0 ${
          isBedtimeActive
            ? 'bg-[#ffb961]/20 text-[#ffb961] border-[#ffb961] ring-2 ring-[#ffb961]/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright text-[#ffb961] border-[#ffb961]/45'
        }">
          <span class="text-sm sm:text-base leading-none" aria-hidden="true">🌙</span>
          <span class="font-headline text-xs font-black text-[#ffb961] hidden sm:inline">Bedtime</span>
        </button>

        ${renderHeaderCompanionDock(state, isFirstQuest, { narrow })}
      </div>

      <!-- Right: Unified Dual-Currency Pill (Points ⭐ on sm+ & Coins 🪙), Sound & Parent Gate -->
      <div class="flex items-center gap-0.5 min-[375px]:gap-1 sm:gap-1.5 md:gap-2.5 shrink-0">
        ${showReconnectingPill ? `<span id="ledger-reconnecting-pill" class="text-[10px] font-black uppercase px-2 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 animate-pulse hidden sm:inline-flex">Reconnecting…</span>` : ''}
        <!-- Unified Dual-Currency Pill (Gold Points shown at sm+ here and in dashboard hero strip on phones) -->
        <div id="header-currency-pill" class="flex items-center bg-surface-container-high rounded-full px-1.5 min-[375px]:px-2 py-1 sm:px-2.5 sm:py-1.5 border-2 border-secondary-container/70 gap-1 sm:gap-2 shadow-xs shrink-0 min-h-[36px]">
          <div title="Gold Points: Used for Real-Life Rewards (Needs Parent Approval)" role="group" aria-label="Gold Points" class="hidden sm:flex items-center gap-1 shrink-0">
            ${renderIcon('star', { className: 'text-tertiary text-sm sm:text-base md:text-lg leading-none', filled: true })}
            <span id="header-points" class="font-headline text-xs sm:text-sm font-black text-tertiary leading-none">${escapeHtml(pointsDisplay)}</span>
          </div>
          <span aria-hidden="true" class="hidden sm:inline-block w-px h-3.5 bg-outline-variant/60 shrink-0"></span>
          <div title="Habit Coins: Earned from all in-app quests & games" role="group" aria-label="Habit Coins" class="flex items-center gap-1 shrink-0">
            ${renderIcon('monetization_on', { className: 'text-secondary animate-coin text-sm sm:text-base md:text-lg leading-none', filled: true })}
            <span id="header-coins" class="font-headline text-xs sm:text-sm font-black text-secondary leading-none">${escapeHtml(coinsDisplay)}</span>
          </div>
        </div>

        <!-- Calm Motion toggle (per device). Static name + aria-pressed carries the state. -->
        ${renderToggleButton({
          id: 'header-motion-btn',
          pressed: isCalmMotion,
          title: motionTitle,
          ariaLabel: 'Calm Motion',
          className: `bg-surface-container text-on-surface-variant rounded-xl w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] chunky-btn-sm ${isCalmMotion ? 'border-primary/60' : 'border-surface-container-low'} hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0`,
          content: renderIcon(isCalmMotion ? 'motion_photos_off' : 'animation', { className: `text-base sm:text-lg md:text-xl ${isCalmMotion ? 'text-primary' : 'text-tertiary'}`, filled: true })
        })}

        <!-- Sound Toggle Button -->
        ${renderToggleButton({
          id: 'header-sound-btn',
          role: 'switch',
          checked: !isMuted,
          title: 'Toggle Sound FX',
          ariaLabel: 'Toggle Sound',
          className: 'bg-surface-container text-on-surface-variant rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border-surface-container-low hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0',
          content: `
          ${renderIcon(isMuted ? 'volume_off' : 'volume_up', { className: `text-[18px] sm:text-[20px] ${isMuted ? 'text-error' : 'text-primary'}`, filled: true })}
        `
        })}

        <!-- Parent Gate Lock Button: icon-only gear. Its keyboard focus ring (3px outline) comes from
             the shared .chunky-btn-sm:focus-visible rule in src/styles/index.css. -->
        <button id="header-lock-btn" type="button" title="Parents" aria-label="Parents"${isParentPortalActive ? ' aria-current="page"' : ''} class="rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border active:scale-95 flex items-center justify-center transition-all shrink-0 ${
          isParentPortalActive
            ? 'bg-secondary/20 text-secondary border-secondary ring-2 ring-secondary/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container-highest text-secondary hover:text-inverse-surface border-secondary/40 hover:bg-surface-bright'
        }">
          ${renderIcon('settings', { className: 'text-xl sm:text-2xl', filled: true })}
        </button>
      </div>
    </header>
    ${renderNarrowCompanionStrip(state, isFirstQuest, { narrow })}
  `;
}

export function attachTopHeaderListeners() {
  const isGuestPreview = () => isGuestPreviewSession(store.getState());

  const profileBtn = document.getElementById('header-profile-btn');
  if (profileBtn) {
    profileBtn.addEventListener('click', () => {
      if (isGuestPreview()) {
        Sound.click();
        store.openPreviewSignUpPrompt('Hero Profiles');
        return;
      }
      store.navigate('profile');
    });
  }

  const heroHQBtn = document.getElementById('header-hero-hq-btn');
  if (heroHQBtn) {
    heroHQBtn.addEventListener('click', () => {
      if (isGuestPreview()) {
        Sound.click();
        store.openPreviewSignUpPrompt('Hero HQ');
        return;
      }
      Sound.whoosh();
      store.navigate('hero_hq');
    });
  }

  const bedtimeBtn = document.getElementById('header-bedtime-btn');
  if (bedtimeBtn) {
    bedtimeBtn.addEventListener('click', () => {
      if (isGuestPreview()) {
        Sound.click();
        store.openPreviewSignUpPrompt('Bedtime Sanctuary');
        return;
      }
      Sound.bloop();
      store.navigate('bedtime_sanctuary');
    });
  }

  const motionBtn = document.getElementById('header-motion-btn');
  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      toggleCalmMotion();
      Sound.click();
      store.notify();
      // The header re-renders on the next frame; keep keyboard focus on the (new) toggle.
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => document.getElementById('header-motion-btn')?.focus?.());
      }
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
      if (isGuestPreview()) {
        store.openPreviewSignUpPrompt('Parent Portal');
        return;
      }
      // Security Enforcement: Header button ALWAYS locks and requires fresh adult authentication
      store.lockParentSession();
      window.dispatchEvent(new CustomEvent('open-parent-modal'));
    });
  }

  // Re-render header when crossing the 428px companion dock breakpoint (e.g., zoom or rotation)
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.__lhCompanionViewportMql) {
    const mql = window.matchMedia(`(min-width: ${COMPANION_HEADER_MIN_WIDTH}px)`);
    const onBreakpointChange = () => store.notify();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onBreakpointChange);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onBreakpointChange);
    }
    window.__lhCompanionViewportMql = mql;
  }
}
