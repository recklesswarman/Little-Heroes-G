/**
 * src/components/liveRexShell.js
 *
 * Lightweight shell placeholder and loaded-module hook for LiveRexWidget.
 * Kept free of dynamic modal imports so views like DashboardView can render
 * the docked/floating Live Rex button without pulling modalRegistry's dynamic
 * import graph into isolated test bundles.
 */

import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderIcon } from '../utils/icon.js';

let loadedLiveRexMod = null;

export function setLoadedLiveRexModule(mod) {
  loadedLiveRexMod = mod || null;
}

export function getLoadedLiveRexModule() {
  return loadedLiveRexMod;
}

/**
 * Lightweight placeholder for the Live Rex button rendered before
 * LiveRexWidget.js loads. Uses identical DOM IDs, positioning, and styling so
 * there is zero visual shift, and loads LiveRexWidget.js on first tap.
 */
export function renderLiveRexShellPlaceholder({ docked = false } = {}) {
  const activePet = store.getActivePet?.() || { id: 'rex', name: 'Rex the Dino', avatar: 'assets/pets/rex.webp' };
  const petName = escapeHtml(activePet.name || 'Rex the Dino');
  const petAvatar = escapeHtml(safeImageUrl(activePet.avatar || `assets/pets/${activePet.key || 'rex'}.webp`));
  const containerClass = docked
    ? 'relative flex items-center justify-center select-none shrink-0'
    : 'fixed bottom-20 right-3 sm:bottom-24 sm:right-5 z-50 flex items-center justify-center select-none';
  const btnSizeClass = docked
    ? 'w-11 h-11 min-w-[44px] min-h-[44px]'
    : 'w-12 h-12 sm:w-13 sm:h-13 min-w-[44px] min-h-[44px]';

  return `
    <div id="live-rex-container" class="${containerClass}">
      <button
        id="live-rex-floating-btn"
        type="button"
        aria-label="Tap ${petName} for a hero cheer"
        title="Tap ${petName}"
        class="relative ${btnSizeClass} rounded-full bg-[#09141e] border-3 border-[#10b981]/80 hover:border-[#00d2d3] shadow-[0_6px_16px_rgba(0,0,0,0.55)] hover:scale-105 flex items-center justify-center p-0.5 transition-all duration-200 active:scale-90 cursor-pointer group"
      >
        <span
          id="live-rex-speaking-rings"
          class="absolute -inset-1.5 rounded-full border-2 border-[#00d2d3] pointer-events-none transition-opacity duration-200 opacity-0"
        ></span>
        <div class="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[#0f2334] pointer-events-none">
          <img src="${petAvatar}" alt="${petName}" class="w-full h-full object-cover pointer-events-none" />
        </div>
        <div
          id="live-rex-status-badge"
          class="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] shadow-md border-2 border-[#09141e] pointer-events-none transition-all bg-[#10b981] text-slate-950 group-hover:bg-[#ffb961]"
        >
          ${renderIcon('pets', { className: 'text-[12px]' })}
        </div>
      </button>
    </div>
  `;
}
