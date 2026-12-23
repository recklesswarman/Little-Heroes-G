import { store, KID_AVATARS } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { walletFacade as walletService } from '../services/ledgerFacade.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { isGuestPreviewSession } from './previewableViews.js';
import { renderDockedCompanion } from './liveRexShell.js';
import { osPrefersReducedMotion, prefersReducedMotion, getCalmMotionPreference, toggleCalmMotion } from '../utils/reducedMotion.js';
import { renderIcon } from '../utils/icon.js';
import { renderToggleButton, renderDecorativeIcon } from '../utils/ariaControls.js';
import { getActiveNavTarget } from '../routing/routeManifest.js';

let syncStatusPopoverOpen = false;
let syncRetryInFlight = false;
let syncRetryNotice = '';
let outsideClickHandler = null;
let popoverKeydownHandler = null;
let shouldFocusSyncPopoverOnRender = false;
let shouldRestoreSyncPillFocusOnRender = false;
let parentGateOpening = false;
let parentGateOpeningTimer = null;

function clearParentGateOpening() {
  parentGateOpening = false;
  if (parentGateOpeningTimer !== null) {
    clearTimeout(parentGateOpeningTimer);
    parentGateOpeningTimer = null;
  }
  if (typeof document !== 'undefined') {
    const btn = document.getElementById('header-lock-btn');
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute?.('aria-busy');
      btn.classList?.remove?.('opacity-75', 'cursor-wait');
    }
  }
}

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

/**
 * Computes the unified plain-language connectivity & sync status for the main app shell.
 * Returns null when online and healthy so the header stays uncluttered.
 */
export function getShellSyncStatus() {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline) {
    return {
      kind: 'offline',
      icon: 'wifi_off',
      pillLabel: 'Offline · Saved on device',
      shortLabel: 'Offline',
      title: 'Offline · Saved on device',
      description: 'Everything you do is saved safely on this device and will sync automatically when the internet returns.',
      showRetry: true
    };
  }

  const syncHealth = typeof store.getSyncHealth === 'function'
    ? (store.getSyncHealth() || { mode: 'local' })
    : { mode: 'local' };

  if (syncHealth.mode === 'paused') {
    return {
      kind: 'paused',
      icon: 'pause_circle',
      pillLabel: 'Sync paused',
      shortLabel: 'Sync paused',
      title: 'Cloud sync paused',
      description: 'Your progress is saved safely on this device. Cloud sync is taking a short break and will resume automatically.',
      showRetry: true
    };
  }

  if (syncHealth.mode === 'error') {
    return {
      kind: 'error',
      icon: 'sync',
      pillLabel: 'Saved on device',
      shortLabel: 'Saved locally',
      title: 'Saved on this device',
      description: 'We could not reach the family cloud just now. Your progress is safe here — tap Retry Sync to try again.',
      showRetry: true
    };
  }

  const walletReconnecting = !walletService.isLegacyLedger() && walletService.getStatus() !== 'live';
  if (walletReconnecting) {
    return {
      kind: 'reconnecting',
      icon: 'sync',
      pillLabel: 'Reconnecting…',
      shortLabel: 'Reconnecting…',
      title: 'Reconnecting family sync',
      description: 'Checking in with your family account so stars and coins stay up to date across devices.',
      showRetry: true
    };
  }

  return null;
}

export function isSyncStatusPopoverOpen() {
  return syncStatusPopoverOpen;
}

export function setSyncStatusPopoverOpen(open, { notify = true, restoreFocus = false } = {}) {
  const next = Boolean(open);
  if (syncStatusPopoverOpen === next) return;
  syncStatusPopoverOpen = next;
  if (next) {
    shouldFocusSyncPopoverOnRender = true;
    shouldRestoreSyncPillFocusOnRender = false;
  } else {
    syncRetryNotice = '';
    shouldFocusSyncPopoverOnRender = false;
    shouldRestoreSyncPillFocusOnRender = Boolean(restoreFocus);
  }
  if (notify && typeof store.notify === 'function') {
    store.notify();
  }
}

export function closeSyncStatusPopover({ notify = true, restoreFocus = true } = {}) {
  setSyncStatusPopoverOpen(false, { notify, restoreFocus });
}

function detachOutsideClickListener() {
  if (outsideClickHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('click', outsideClickHandler);
  }
  outsideClickHandler = null;
  if (popoverKeydownHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('keydown', popoverKeydownHandler);
  }
  popoverKeydownHandler = null;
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

function getHeaderUtilityState() {
  const isMuted = Sound.isMuted();
  // Calm Motion is a per-device setting (src/utils/reducedMotion.js): OS default, toggle overrides.
  const isCalmMotion = prefersReducedMotion();
  const calmMotionFollowsOs = getCalmMotionPreference() === 'system' && osPrefersReducedMotion();
  const motionTitle = calmMotionFollowsOs
    ? 'Calm Motion is on (from this device\'s reduce-motion setting). Tap to turn animations back on'
    : isCalmMotion
      ? 'Calm Motion is on for this device. Tap to turn animations back on'
      : 'Calm Motion: tap to pause moving decorations on this device';
  const shellStatus = getShellSyncStatus();

  if (!shellStatus && syncStatusPopoverOpen) {
    syncStatusPopoverOpen = false;
    syncRetryNotice = '';
  }

  return { isMuted, isCalmMotion, motionTitle, shellStatus };
}

function renderSyncStatusControls(shellStatus, { pillMinHeightClass = 'min-h-[36px]' } = {}) {
  const statusPillHtml = shellStatus
    ? `
        <button
          type="button"
          id="header-sync-status-pill"
          data-sync-status-kind="${escapeHtml(shellStatus.kind)}"
          aria-expanded="${syncStatusPopoverOpen ? 'true' : 'false'}"
          aria-controls="shell-sync-status-popover"
          title="${escapeHtml(shellStatus.title)}"
          class="flex items-center gap-1.5 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-300 rounded-full px-2.5 sm:px-3 py-1.5 ${pillMinHeightClass} text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0"
        >
          ${renderIcon(shellStatus.icon, { className: `text-sm text-amber-400 shrink-0 ${shellStatus.kind === 'reconnecting' ? 'animate-spin' : ''}` })}
          <span class="hidden md:inline">${escapeHtml(shellStatus.pillLabel)}</span>
          <span class="md:hidden">${escapeHtml(shellStatus.shortLabel)}</span>
        </button>
      `
    : '';

  const statusPopoverHtml = shellStatus && syncStatusPopoverOpen
    ? `
      <div
        id="shell-sync-status-popover"
        role="dialog"
        aria-labelledby="shell-sync-status-popover-title"
        tabindex="-1"
        class="fixed top-[72px] sm:top-[80px] md:top-[88px] right-3 sm:right-6 z-50 w-80 max-w-[calc(100vw-1.5rem)] bg-surface-container/95 backdrop-blur-md border border-amber-500/40 rounded-2xl p-4 shadow-2xl shadow-black/60 font-body"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
              ${renderIcon(shellStatus.icon, { className: 'text-base' })}
            </span>
            <h2 id="shell-sync-status-popover-title" class="font-headline text-sm font-black text-on-surface leading-tight">${escapeHtml(shellStatus.title)}</h2>
          </div>
          <button
            type="button"
            id="shell-sync-popover-close-btn"
            aria-label="Close sync status"
            class="w-7 h-7 rounded-lg bg-surface hover:bg-surface-bright text-on-surface-variant flex items-center justify-center cursor-pointer shrink-0"
          >
            ${renderIcon('close', { className: 'text-base' })}
          </button>
        </div>
        <p class="text-xs text-on-surface-variant font-semibold mt-2 leading-relaxed">
          ${escapeHtml(shellStatus.description)}
        </p>
        ${
          syncRetryNotice
            ? `<p id="shell-sync-retry-notice" class="text-[11px] font-bold text-amber-300 mt-2">${escapeHtml(syncRetryNotice)}</p>`
            : ''
        }
        ${
          shellStatus.showRetry
            ? `
          <div class="mt-3 flex items-center gap-2">
            <button
              type="button"
              id="shell-sync-retry-btn"
              ${syncRetryInFlight ? 'disabled' : ''}
              class="flex-1 bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline font-black text-xs py-2 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              ${renderIcon('refresh', { className: `text-sm ${syncRetryInFlight ? 'animate-spin' : ''}` })}
              <span>${syncRetryInFlight ? 'Retrying…' : 'Retry Sync'}</span>
            </button>
          </div>
        `
            : ''
        }
      </div>
    `
    : '';

  return { statusPillHtml, statusPopoverHtml };
}

export function renderParentTopHeader() {
  const state = store.getState();
  const activeView = state.activeView;
  const isStudioActive = activeView === 'parent_studio';
  const isPortalActive = !isStudioActive;
  const householdName = state.household?.name || 'Hero Family';
  const syncCode = state.household?.syncCode || '';
  const householdSubtitle = syncCode
    ? `${householdName} • ${syncCode}`
    : `${householdName} • Not linked yet`;
  const titleText = isStudioActive ? 'Reward Studio' : 'Parent Admin Portal';
  const badgeIcon = isStudioActive ? 'auto_awesome' : 'shield_person';

  const { isMuted, isCalmMotion, motionTitle, shellStatus } = getHeaderUtilityState();
  const { statusPillHtml, statusPopoverHtml } = renderSyncStatusControls(shellStatus, {
    pillMinHeightClass: 'min-h-[44px]'
  });

  return `
    <header id="parent-mode-header" class="app-parent-header sticky top-0 z-40 w-full max-w-full bg-surface/95 backdrop-blur-md border-b border-surface-container-highest px-safe-3 sm:px-safe-6 pt-safe-parent pb-2.5 select-none">
      <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 min-w-0">
        <!-- Left: Parent Mode badge, title, and household subtitle -->
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-full bg-secondary text-on-secondary flex items-center justify-center shadow-sm shrink-0">
            ${renderIcon(badgeIcon, { className: 'text-xl', filled: true })}
          </div>
          <div class="min-w-0">
            <p id="parent-mode-title" class="font-headline text-base sm:text-lg font-black tracking-tight text-secondary leading-tight truncate">${escapeHtml(titleText)}</p>
            <p id="parent-mode-household" class="text-xs text-on-surface-variant font-semibold truncate">${escapeHtml(householdSubtitle)}</p>
          </div>
        </div>

        <!-- Center: Parent Portal / Reward Studio segmented switcher -->
        <nav aria-label="Parent Mode Switcher" class="flex items-center p-1 rounded-full bg-surface-container border border-surface-container-highest gap-1 shrink-0">
          <button
            id="parent-mode-portal-btn"
            type="button"
            ${isPortalActive ? 'aria-current="page"' : ''}
            class="px-3.5 sm:px-4 py-2 rounded-full font-headline text-xs sm:text-sm font-black transition-colors min-h-[44px] flex items-center justify-center whitespace-nowrap cursor-pointer ${
              isPortalActive
                ? 'bg-secondary text-on-secondary shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }"
          >
            <span>Parent Portal</span>
          </button>
          <button
            id="parent-mode-studio-btn"
            type="button"
            ${isStudioActive ? 'aria-current="page"' : ''}
            class="px-3.5 sm:px-4 py-2 rounded-full font-headline text-xs sm:text-sm font-black transition-colors min-h-[44px] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              isStudioActive
                ? 'bg-secondary text-on-secondary shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }"
          >
            ${renderIcon('auto_awesome', { className: `text-base ${isStudioActive ? 'text-on-secondary' : 'text-secondary'}`, filled: isStudioActive })}
            <span>Reward Studio</span>
          </button>
        </nav>

        <!-- Right: Sync Status, Calm Motion, Sound, and Lock & Exit to Kids -->
        <div class="flex items-center gap-2 flex-wrap shrink-0">
          ${statusPillHtml}
          ${renderToggleButton({
            id: 'header-motion-btn',
            pressed: isCalmMotion,
            title: motionTitle,
            ariaLabel: 'Calm Motion',
            className: `bg-surface-container text-on-surface-variant rounded-full w-11 h-11 min-w-[44px] min-h-[44px] border ${isCalmMotion ? 'border-primary/60' : 'border-surface-container-highest'} hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0 cursor-pointer`,
            content: renderIcon(isCalmMotion ? 'motion_photos_off' : 'animation', { className: `text-lg ${isCalmMotion ? 'text-primary' : 'text-tertiary'}`, filled: true })
          })}
          ${renderToggleButton({
            id: 'header-sound-btn',
            role: 'switch',
            checked: !isMuted,
            title: 'Toggle Sound FX',
            ariaLabel: 'Toggle Sound',
            className: 'bg-surface-container text-on-surface-variant rounded-full w-11 h-11 min-w-[44px] min-h-[44px] border border-surface-container-highest hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0 cursor-pointer',
            content: renderIcon(isMuted ? 'volume_off' : 'volume_up', { className: `text-lg ${isMuted ? 'text-error' : 'text-primary'}`, filled: true })
          })}
          <button
            id="parent-mode-lock-exit-btn"
            type="button"
            title="Lock Parent Dashboard and return to Kid Mode"
            class="px-4 py-2 rounded-full bg-error/20 hover:bg-error/30 text-error border border-error/50 font-headline text-xs sm:text-sm font-black flex items-center gap-2 transition-colors active:scale-95 min-h-[44px] whitespace-nowrap cursor-pointer"
          >
            ${renderIcon('lock', { className: 'text-base' })}
            <span>Lock &amp; Exit to Kids</span>
          </button>
        </div>
      </div>
    </header>
    ${statusPopoverHtml}
  `;
}

export function renderTopHeader({ viewportWidth } = {}) {
  const narrow = isNarrowCompanionViewport(viewportWidth);
  const state = store.getState();
  const hero = state.selectedHero;
  const { isMuted, isCalmMotion, motionTitle, shellStatus } = getHeaderUtilityState();
  const avatarUrl = safeImageUrl(hero.avatar, KID_AVATARS[0].url);
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  const pointsDisplay = getGoldPointsDisplay(hero);
  const coinsVal = walletService.isLegacyLedger()
    ? (Number(hero.coins) || 0)
    : walletService.balanceOf(hero.id, CURRENCIES.HABIT_TOKENS, null, hero);
  const coinsDisplay = coinsVal === null ? '…' : coinsVal.toLocaleString();
  const { statusPillHtml, statusPopoverHtml } = renderSyncStatusControls(shellStatus);

  const activeNavTarget = getActiveNavTarget(state.activeView);
  const activeHeaderId = activeNavTarget?.region === 'header' ? activeNavTarget.id : null;
  const isProfileActive = activeHeaderId === 'header-profile-btn';
  const isHeroHQActive = activeHeaderId === 'header-hero-hq-btn';
  const isBedtimeActive = activeHeaderId === 'header-bedtime-btn';
  const isParentPortalActive = activeHeaderId === 'header-lock-btn';

  return `
    <header class="app-top-header bg-surface/95 backdrop-blur-md font-headline docked sticky top-0 border-b-4 border-surface-container-highest shadow-chunky-sm flex justify-between items-center gap-1 sm:gap-2 px-safe-tight sm:px-safe-4 md:px-safe-8 pt-safe min-h-safe-16 sm:min-h-safe-18 md:min-h-safe-20 w-full z-40 max-w-full select-none overflow-hidden">
      <!-- Left: Hero Avatar, Compact Hero HQ, Bedtime Sanctuary and the docked companion.
           The right group (coins, Calm Motion, sound, parent gear) never shrinks; this group is
           its own horizontal scroller, so on the narrowest phones with a big coin total it
           scrolls instead of painting over the coins and gear. The 5px padding (cancelled by the
           negative top/bottom/left margin) keeps the 3px focus ring + 2px offset from being clipped. -->
      <div id="header-left-group" class="flex items-center gap-1 sm:gap-2 md:gap-2.5 min-w-0 flex-1 overflow-x-auto overflow-y-hidden no-scrollbar p-[5px] -my-[5px] -ml-[5px]">
        <button id="header-profile-btn" type="button"${isProfileActive ? ' aria-current="page"' : ''} class="flex items-center gap-1 sm:gap-2 rounded-2xl p-1 sm:p-1.5 pr-1.5 sm:pr-3 border-2 chunky-btn-sm transition-all group active:scale-95 min-h-[44px] min-w-[46px] max-w-full ${
          isProfileActive
            ? 'bg-primary/20 border-primary ring-2 ring-primary/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright border-surface-container-highest'
        }">
          <div class="w-8 h-8 sm:w-10 sm:h-10 md:w-11 md:h-11 rounded-full overflow-hidden border-2 border-primary bg-surface-variant flex items-center justify-center shadow-inner shrink-0">
            <img class="w-full h-full object-cover group-hover:scale-105 transition-transform" width="44" height="44" decoding="async" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(hero.name)}" onerror="this.onerror=null; this.src='${KID_AVATARS[0].url}';" />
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

        <!-- Bedtime Stories Quick Shortcut -->
        <button id="header-bedtime-btn" type="button" title="Bedtime Stories" aria-label="Bedtime Stories"${isBedtimeActive ? ' aria-current="page"' : ''} class="flex items-center justify-center gap-1 rounded-2xl px-2 py-1.5 sm:px-3 sm:py-2 border-2 chunky-btn-sm transition-all active:scale-95 min-w-[44px] min-h-[44px] shrink-0 ${
          isBedtimeActive
            ? 'bg-[#ffb961]/20 text-[#ffb961] border-[#ffb961] ring-2 ring-[#ffb961]/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container hover:bg-surface-bright text-[#ffb961] border-[#ffb961]/45'
        }">
          ${renderDecorativeIcon('🌙', { className: 'text-sm sm:text-base leading-none' })}
          <span class="font-headline text-xs font-black text-[#ffb961] hidden sm:inline">Bedtime</span>
        </button>

        ${renderHeaderCompanionDock(state, isFirstQuest, { narrow })}
      </div>

      <!-- Right: Unified Sync Status Pill, Dual-Currency Pill (Points ⭐ on sm+ & Coins 🪙), Sound & Parent Gate -->
      <div class="flex items-center gap-0.5 min-[375px]:gap-1 sm:gap-1.5 md:gap-2.5 shrink-0">
        ${statusPillHtml}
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
        <button id="header-lock-btn" type="button" title="Parents" aria-label="Parents"${isParentPortalActive ? ' aria-current="page"' : ''}${parentGateOpening ? ' disabled aria-busy="true"' : ''} class="rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border active:scale-95 flex items-center justify-center transition-all shrink-0 ${
          parentGateOpening ? 'opacity-75 cursor-wait ' : ''
        }${
          isParentPortalActive
            ? 'bg-secondary/20 text-secondary border-secondary ring-2 ring-secondary/80 ring-offset-1 ring-offset-surface'
            : 'bg-surface-container-highest text-secondary hover:text-inverse-surface border-secondary/40 hover:bg-surface-bright'
        }">
          ${renderIcon('settings', { className: `text-xl sm:text-2xl${parentGateOpening ? ' motion-safe:animate-spin' : ''}`, filled: true })}
        </button>
      </div>
    </header>
    ${renderNarrowCompanionStrip(state, isFirstQuest, { narrow })}
    ${statusPopoverHtml}
  `;
}

function attachSharedHeaderUtilityListeners() {
  const statusPillBtn = document.getElementById('header-sync-status-pill');
  if (statusPillBtn) {
    statusPillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.click();
      setSyncStatusPopoverOpen(!syncStatusPopoverOpen);
    });
  }

  const popoverCloseBtn = document.getElementById('shell-sync-popover-close-btn');
  if (popoverCloseBtn) {
    popoverCloseBtn.addEventListener('click', () => {
      Sound.click();
      closeSyncStatusPopover();
    });
  }

  const retrySyncBtn = document.getElementById('shell-sync-retry-btn');
  if (retrySyncBtn) {
    retrySyncBtn.addEventListener('click', async () => {
      if (syncRetryInFlight) return;
      Sound.click();
      syncRetryInFlight = true;
      syncRetryNotice = '';
      store.notify();
      try {
        let syncSvc = store.syncService;
        if (!syncSvc) {
          const mod = await import('../services/firestoreSyncService.js');
          syncSvc = mod.firestoreSync;
        }
        if (typeof syncSvc?.syncNow === 'function') {
          await syncSvc.syncNow();
        }
        const remainingStatus = getShellSyncStatus();
        if (!remainingStatus) {
          syncStatusPopoverOpen = false;
          syncRetryNotice = '';
        } else if (remainingStatus.kind === 'offline') {
          syncRetryNotice = 'Still offline. Your progress stays safe on this device.';
        } else {
          syncRetryNotice = 'Still waiting for cloud sync. Your progress is saved on this device.';
        }
      } catch {
        syncRetryNotice = 'Still waiting for cloud sync. Your progress is saved on this device.';
      } finally {
        syncRetryInFlight = false;
        store.notify();
      }
    });
  }

  if (syncStatusPopoverOpen && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    outsideClickHandler = (event) => {
      const target = event?.target;
      if (!target) return;
      const popoverEl = document.getElementById('shell-sync-status-popover');
      const pillEl = document.getElementById('header-sync-status-pill');
      if (popoverEl?.contains?.(target) || pillEl?.contains?.(target)) return;
      closeSyncStatusPopover({ restoreFocus: false });
    };
    document.addEventListener('click', outsideClickHandler);

    popoverKeydownHandler = (event) => {
      if (event?.key !== 'Escape') return;
      if (!syncStatusPopoverOpen) return;
      event.preventDefault?.();
      closeSyncStatusPopover({ restoreFocus: true });
    };
    document.addEventListener('keydown', popoverKeydownHandler);

    if (shouldFocusSyncPopoverOnRender) {
      shouldFocusSyncPopoverOnRender = false;
      const focusTarget =
        document.getElementById('shell-sync-popover-close-btn') ||
        document.getElementById('shell-sync-status-popover');
      focusTarget?.focus?.();
    }
  } else if (!syncStatusPopoverOpen && shouldRestoreSyncPillFocusOnRender && typeof document !== 'undefined') {
    shouldRestoreSyncPillFocusOnRender = false;
    document.getElementById('header-sync-status-pill')?.focus?.();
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
}

export function attachParentTopHeaderListeners() {
  detachOutsideClickListener();
  attachSharedHeaderUtilityListeners();

  const portalBtn = document.getElementById('parent-mode-portal-btn');
  if (portalBtn) {
    portalBtn.addEventListener('click', () => {
      if (store.getState().activeView === 'parent_portal') return;
      Sound.click();
      store.navigate('parent_portal');
    });
  }

  const studioBtn = document.getElementById('parent-mode-studio-btn');
  if (studioBtn) {
    studioBtn.addEventListener('click', () => {
      if (store.getState().activeView === 'parent_studio') return;
      Sound.click();
      store.navigate('parent_studio');
    });
  }

  const lockExitBtn = document.getElementById('parent-mode-lock-exit-btn');
  if (lockExitBtn) {
    lockExitBtn.addEventListener('click', () => {
      Sound.click();
      store.lockParentSession();
    });
  }
}

export function attachTopHeaderListeners() {
  detachOutsideClickListener();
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
        store.openPreviewSignUpPrompt('Bedtime Stories');
        return;
      }
      Sound.bloop();
      store.navigate('bedtime_sanctuary');
    });
  }

  attachSharedHeaderUtilityListeners();

  const lockBtn = document.getElementById('header-lock-btn');
  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      if (parentGateOpening) return;
      Sound.click();
      if (isGuestPreview()) {
        store.openPreviewSignUpPrompt('Parent Portal');
        return;
      }
      parentGateOpening = true;
      lockBtn.disabled = true;
      lockBtn.setAttribute?.('aria-busy', 'true');
      lockBtn.classList?.add?.('opacity-75', 'cursor-wait');
      if (parentGateOpeningTimer !== null) clearTimeout(parentGateOpeningTimer);
      parentGateOpeningTimer = setTimeout(() => {
        clearParentGateOpening();
      }, 350);
      if (typeof parentGateOpeningTimer?.unref === 'function') {
        parentGateOpeningTimer.unref();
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
