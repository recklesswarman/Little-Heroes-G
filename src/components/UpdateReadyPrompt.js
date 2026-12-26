import {
  getPwaUpdateState,
  isPwaUpdatePromptVisible,
  applyPendingUpdate,
  dismissPendingUpdate
} from '../pwa/pwaUpdateState.js';
import { Sound } from '../audio/soundFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';

export function renderUpdateReadyPrompt({ hasBottomNav = true } = {}) {
  if (!isPwaUpdatePromptVisible()) return '';
  const { isApplying, error } = getPwaUpdateState();
  const bottomAnchorClass = hasBottomNav ? 'bottom-safe-20' : 'bottom-safe-4';
  const primaryLabel = isApplying ? 'Updating…' : (error ? 'Try again' : 'Update Now');

  return `
    <aside
      id="pwa-update-prompt"
      role="status"
      aria-live="polite"
      aria-label="App update ready"
      class="fixed ${bottomAnchorClass} left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-[360px] bg-surface-container-high/95 backdrop-blur-md border border-primary/50 rounded-2xl p-4 shadow-2xl shadow-black/60 font-body"
    >
      <div class="flex flex-col gap-3">
        <div class="flex items-start gap-3">
          <div class="w-9 h-9 rounded-xl bg-primary-container/20 border border-primary/30 flex items-center justify-center shrink-0 mt-0.5 text-primary">
            ${renderIcon('auto_awesome', { className: 'text-[20px]', filled: true })}
          </div>
          <div class="flex-1 min-w-0">
            <h2 class="font-headline text-base font-black text-on-surface leading-tight">Update ready</h2>
            <p class="text-xs sm:text-sm text-on-surface-variant font-semibold mt-1 leading-snug">
              New improvements are ready. We will update automatically when you are idle, or refresh now.
            </p>
          </div>
        </div>
        ${
          error
            ? `<p id="pwa-update-error" role="alert" class="text-xs font-bold text-error bg-error/10 border border-error/40 rounded-xl px-3 py-2 leading-snug">${escapeHtml(error)}</p>`
            : ''
        }
        <div class="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            id="pwa-update-now-btn"
            ${isApplying ? 'disabled aria-busy="true"' : ''}
            class="min-h-[44px] px-4 rounded-xl bg-primary hover:bg-primary-fixed text-on-primary font-headline font-black text-xs sm:text-sm flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-60"
          >
            ${primaryLabel}
          </button>
          <button
            type="button"
            id="pwa-update-later-btn"
            ${isApplying ? 'disabled' : ''}
            class="min-h-[44px] px-4 rounded-xl bg-surface-container hover:bg-surface-variant border border-outline-variant text-on-surface font-headline font-bold text-xs sm:text-sm flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-60"
          >
            Later
          </button>
        </div>
      </div>
    </aside>
  `;
}

export function attachUpdateReadyPromptListeners() {
  const updateNowBtn = document.getElementById('pwa-update-now-btn');
  if (updateNowBtn) {
    updateNowBtn.addEventListener('click', () => {
      Sound.click();
      applyPendingUpdate();
    });
  }

  const laterBtn = document.getElementById('pwa-update-later-btn');
  if (laterBtn) {
    laterBtn.addEventListener('click', () => {
      Sound.click();
      dismissPendingUpdate();
    });
  }
}
