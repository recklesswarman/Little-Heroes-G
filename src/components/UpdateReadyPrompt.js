import {
  getPwaUpdateState,
  isPwaUpdatePromptVisible,
  applyPendingUpdate,
  dismissPendingUpdate
} from '../pwa/pwaUpdateState.js';
import { Sound } from '../audio/soundFacade.js';
import { renderIcon } from '../utils/icon.js';

export function renderUpdateReadyPrompt() {
  if (!isPwaUpdatePromptVisible()) return '';
  const { isApplying } = getPwaUpdateState();

  return `
    <aside
      id="pwa-update-prompt"
      role="status"
      aria-live="polite"
      aria-label="App update ready"
      class="fixed top-safe-18 sm:top-safe-20 md:top-safe-22 right-safe-3 sm:right-safe-6 z-40 w-72 max-w-[calc(100vw-1.5rem)] bg-surface-container/95 backdrop-blur-md border border-primary/40 rounded-2xl p-3.5 shadow-2xl shadow-black/60 font-body"
    >
      <div class="flex items-start gap-2.5">
        <div class="w-8 h-8 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center shrink-0 mt-0.5 text-primary">
          ${renderIcon('auto_awesome', { className: 'text-lg' })}
        </div>
        <div class="flex-1 min-w-0">
          <h2 class="font-headline text-xs font-black text-on-surface leading-tight">Update ready</h2>
          <p class="text-[11px] text-on-surface-variant font-semibold mt-0.5 leading-snug">
            New improvements are ready when you finish.
          </p>
          <div class="flex items-center gap-2 mt-2.5">
            <button
              type="button"
              id="pwa-update-now-btn"
              ${isApplying ? 'disabled' : ''}
              class="flex-1 bg-primary hover:bg-primary-fixed text-on-primary font-headline font-black text-[11px] py-1.5 px-2.5 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              ${isApplying ? 'Updating…' : 'Update Now'}
            </button>
            <button
              type="button"
              id="pwa-update-later-btn"
              ${isApplying ? 'disabled' : ''}
              class="bg-surface hover:bg-surface-bright border border-surface-container-highest text-on-surface font-headline font-bold text-[11px] py-1.5 px-3 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              Later
            </button>
          </div>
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
