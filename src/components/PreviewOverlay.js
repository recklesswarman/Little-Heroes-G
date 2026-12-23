import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { renderIcon } from '../utils/icon.js';
import { renderToggleButton } from '../utils/ariaControls.js';
import {
  osPrefersReducedMotion,
  prefersReducedMotion,
  getCalmMotionPreference,
  toggleCalmMotion
} from '../utils/reducedMotion.js';

import {
  PREVIEWABLE_VIEWS,
  isPreviewableView,
  isGuestPreviewSession
} from './previewableViews.js';
import {
  PREVIEW_NAV_ITEMS,
  renderPreviewBottomNav,
  attachPreviewBottomNavListeners
} from './BottomNav.js';
export {
  PREVIEWABLE_VIEWS,
  isPreviewableView,
  isGuestPreviewSession,
  PREVIEW_NAV_ITEMS,
  renderPreviewBottomNav,
  attachPreviewBottomNavListeners
};

/**
 * Single compact sticky top header shown during Guest Preview mode.
 * Replaces TopHeader and #narrow-companion-strip while keeping the Guest Preview
 * badge, Calm Motion toggle, Sound toggle, and Create Family Account CTA.
 */
export function renderPreviewBanner() {
  const state = store.getState();
  if (!isGuestPreviewSession(state)) return '';

  const isMuted = Sound.isMuted();
  const isCalmMotion = prefersReducedMotion();
  const calmMotionFollowsOs = getCalmMotionPreference() === 'system' && osPrefersReducedMotion();
  const motionTitle = calmMotionFollowsOs
    ? "Calm Motion is on (from this device's reduce-motion setting). Tap to turn animations back on"
    : isCalmMotion
      ? 'Calm Motion is on for this device. Tap to turn animations back on'
      : 'Calm Motion: tap to pause moving decorations on this device';

  return `
    <header id="guest-preview-banner" class="sticky top-0 z-50 w-full bg-[#0b121e]/95 backdrop-blur-md border-b border-slate-800/80 px-1.5 sm:px-4 py-1.5 text-white shadow-lg select-none">
      <div class="max-w-7xl mx-auto reflow-toolbar sm:flex-nowrap gap-y-1.5 gap-x-1 sm:gap-2">
        <span data-purpose="guest-preview-badge" class="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/35 text-emerald-400 font-headline text-[9.5px] sm:text-[10px] font-black uppercase tracking-tight sm:tracking-wider reflow-shrink sm:whitespace-nowrap">
          ${renderIcon('visibility', { className: 'text-[13px] sm:text-sm text-emerald-400 leading-none' })}
          <span>Guest Preview</span>
        </span>

        <div class="flex items-center gap-1 sm:gap-1.5 shrink-0" data-purpose="utility-controls">
          ${renderToggleButton({
            id: 'header-motion-btn',
            pressed: isCalmMotion,
            title: motionTitle,
            ariaLabel: 'Calm Motion',
            className: `w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border ${
              isCalmMotion
                ? 'border-emerald-400/70 text-emerald-400'
                : 'border-slate-700/80 text-slate-300 hover:text-emerald-400 hover:border-emerald-500/50'
            } flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0`,
            content: renderIcon(isCalmMotion ? 'motion_photos_off' : 'animation', {
              className: `text-[18px] leading-none ${isCalmMotion ? 'text-emerald-400' : 'text-slate-300'}`,
              filled: true
            })
          })}

          ${renderToggleButton({
            id: 'header-sound-btn',
            role: 'switch',
            checked: !isMuted,
            title: 'Toggle Sound FX',
            ariaLabel: 'Toggle Sound',
            className: `w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border ${
              isMuted
                ? 'border-rose-400/60 text-rose-400'
                : 'border-slate-700/80 text-emerald-400 hover:border-emerald-500/50'
            } flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0`,
            content: renderIcon(isMuted ? 'volume_off' : 'volume_up', {
              className: `text-[18px] leading-none ${isMuted ? 'text-rose-400' : 'text-emerald-400'}`,
              filled: true
            })
          })}
        </div>

        <button
          id="preview-create-account-btn"
          type="button"
          class="min-h-[44px] min-w-[44px] max-w-full inline-flex items-center justify-center gap-1 px-2 sm:px-3.5 py-2 rounded-full bg-[#22c55e] hover:bg-emerald-400 active:scale-95 text-slate-950 font-headline text-[10.5px] sm:text-xs font-black tracking-tight shadow-sm shadow-emerald-500/25 transition-all cursor-pointer sm:whitespace-nowrap"
        >
          <span>Create Family Account</span>
          <span aria-hidden="true">→</span>
        </button>
      </div>
    </header>
  `;
}

export function attachPreviewBannerListeners() {
  const createBtn = document.getElementById('preview-create-account-btn');
  if (createBtn) {
    createBtn.addEventListener('click', () => {
      Sound.click();
      store.exitPreviewMode('auth');
    });
  }

  const motionBtn = document.getElementById('header-motion-btn');
  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      toggleCalmMotion();
      Sound.click();
      store.notify();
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
      store.notify();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => document.getElementById('header-sound-btn')?.focus?.());
      }
    });
  }
}

/**
 * Lightweight inline sign-up sheet shown when a preview visitor taps a gated
 * tab (Quests, Sanctuary, Shop) or parent control without ejecting them from
 * the current preview screen.
 */
export function renderPreviewSignUpSheet() {
  const state = store.getState();
  if (!isGuestPreviewSession(state) || !state.previewSignUpPrompt) return '';

  const featureName = escapeHtml(state.previewSignUpPrompt.feature || 'this feature');

  return `
    <div id="preview-signup-sheet" ${modalDialogAttrs('preview-signup', 'preview-signup-title')} class="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-3 sm:p-6 bg-slate-950/75 backdrop-blur-sm animate-fade-in select-none">
      <div class="w-full max-w-md bg-[#0d1522] border-2 border-emerald-400/50 rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col gap-4 relative">
        <button
          id="preview-signup-close-btn"
          type="button"
          aria-label="Close sign-up prompt"
          class="absolute top-3.5 right-3.5 w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          ${renderIcon('close', { className: 'text-lg' })}
        </button>

        <div class="flex items-center gap-3 pr-8">
          <div class="w-12 h-12 rounded-2xl bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-2xl shrink-0">
            🦖
          </div>
          <div class="text-left">
            <p class="text-[10px] font-black uppercase tracking-widest text-emerald-400">
              Free Family Account Required
            </p>
            <h3 id="preview-signup-title" class="font-headline text-lg font-black text-white leading-tight">
              Unlock ${featureName}
            </h3>
          </div>
        </div>

        <p class="text-xs sm:text-sm text-slate-300 font-medium leading-relaxed text-left">
          You're exploring in read-only Guest Preview. Create your private Family HQ in 30 seconds to track daily chores, raise 3D companion pets, spend coins in the Shop, and sync across tablets.
        </p>

        <div class="flex flex-col gap-2.5 pt-1">
          <button
            id="preview-signup-start-btn"
            type="button"
            class="w-full bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] text-slate-950 font-headline text-sm font-black py-3.5 px-5 rounded-2xl shadow-lg shadow-emerald-400/25 transition-all cursor-pointer"
          >
            Create Family Account →
          </button>
          <button
            id="preview-signup-code-btn"
            type="button"
            class="w-full bg-slate-800 hover:bg-slate-700 text-amber-300 font-headline text-xs font-bold py-3 px-4 rounded-2xl border border-amber-400/30 transition-all cursor-pointer"
          >
            🔗 I Have a Family Sync Code (HERO-XXXX)
          </button>
          <button
            id="preview-signup-dismiss-btn"
            type="button"
            class="w-full text-slate-400 hover:text-white font-headline text-xs font-bold py-2 transition-colors cursor-pointer"
          >
            Keep Exploring Preview
          </button>
        </div>
      </div>
    </div>
  `;
}

export function attachPreviewSignUpSheetListeners() {
  const sheet = document.getElementById('preview-signup-sheet');
  if (!sheet) return;

  const dismiss = () => {
    Sound.click();
    store.closePreviewSignUpPrompt();
  };

  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) dismiss();
  });

  const closeBtn = document.getElementById('preview-signup-close-btn');
  if (closeBtn) closeBtn.addEventListener('click', dismiss);

  const dismissBtn = document.getElementById('preview-signup-dismiss-btn');
  if (dismissBtn) dismissBtn.addEventListener('click', dismiss);

  const startBtn = document.getElementById('preview-signup-start-btn');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      Sound.click();
      store.exitPreviewMode('auth');
    });
  }

  const codeBtn = document.getElementById('preview-signup-code-btn');
  if (codeBtn) {
    codeBtn.addEventListener('click', () => {
      Sound.click();
      store.exitPreviewMode('join');
    });
  }
}
