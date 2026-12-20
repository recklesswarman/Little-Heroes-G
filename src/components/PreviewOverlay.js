import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { renderIcon } from '../utils/icon.js';

export const PREVIEWABLE_VIEWS = [
  'adventures_map',
  'quest_map',
  'world_map',
  'adventure_map',
  'learn',
  '/learn',
  'battle',
  'ar_battle',
  'dental_battle',
  'boost',
  '/boost',
  'dance_party',
  'teamwork-preview',
  'teamwork_preview',
  '/teamwork-preview',
  '/teamwork_preview'
];

export function isPreviewableView(viewName) {
  return PREVIEWABLE_VIEWS.includes(viewName);
}

export function isGuestPreviewSession(state = store.getState()) {
  if (!state) return false;
  if (state.isAuthenticated && state.isHouseholdConfigured) return false;
  return Boolean(state.isPreviewMode || isPreviewableView(state.activeView));
}

/**
 * Sticky top banner shown during Guest Preview mode so visitors can switch
 * between interactive preview activities or create a family account in one tap.
 */
export function renderPreviewBanner() {
  const state = store.getState();
  if (!isGuestPreviewSession(state)) return '';

  const activeView = state.activeView;
  const isMap = ['adventures_map', 'quest_map', 'world_map', 'adventure_map', 'learn', '/learn'].includes(activeView);
  const isBattle = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost'].includes(activeView);
  const isArcade = ['dance_party', 'teamwork-preview', 'teamwork_preview', '/teamwork-preview', '/teamwork_preview'].includes(activeView);

  return `
    <div id="guest-preview-banner" class="sticky top-0 z-50 w-full bg-slate-950/95 backdrop-blur-md border-b-2 border-emerald-400/40 px-3 py-2 text-white shadow-lg select-none">
      <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="inline-flex items-center gap-1.5 bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 font-headline text-[11px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full shrink-0">
            <span>👀</span>
            <span>Guest Preview</span>
          </span>
          <div class="hidden sm:flex items-center gap-1.5" role="group" aria-label="Switch preview activity">
            <button
              type="button"
              data-preview-view="adventures_map"
              class="preview-switch-btn text-xs font-headline font-bold px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
                isMap
                  ? 'bg-emerald-400/20 border-emerald-400 text-emerald-300'
                  : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
              }"
            >
              🗺️ Adventures
            </button>
            <button
              type="button"
              data-preview-view="battle"
              class="preview-switch-btn text-xs font-headline font-bold px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
                isBattle
                  ? 'bg-emerald-400/20 border-emerald-400 text-emerald-300'
                  : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
              }"
            >
              🪥 Toothbrush Battle
            </button>
            <button
              type="button"
              data-preview-view="dance_party"
              class="preview-switch-btn text-xs font-headline font-bold px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
                isArcade
                  ? 'bg-emerald-400/20 border-emerald-400 text-emerald-300'
                  : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
              }"
            >
              🕹️ Arcade
            </button>
          </div>
        </div>

        <button
          id="preview-create-account-btn"
          type="button"
          class="bg-emerald-400 hover:bg-emerald-300 active:scale-95 text-slate-950 font-headline text-xs font-black px-3.5 py-1.5 rounded-full shadow-md shadow-emerald-400/25 transition-all cursor-pointer shrink-0"
        >
          Create Family Account →
        </button>
      </div>
    </div>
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

  document.querySelectorAll('.preview-switch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-preview-view');
      if (!target) return;
      Sound.whoosh();
      store.enterPreviewMode(target);
    });
  });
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
