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

// Views where the companion cheer button is not shown: the parent area and every
// battle screen (it would sit over the arena).
export const COMPANION_DOCK_HIDDEN_VIEWS = new Set([
  'parent_portal',
  'battle',
  'ar_battle',
  'dental_battle',
  'boost',
  '/boost'
]);

export function shouldShowDockedCompanion(activeView) {
  const view = activeView ?? store.getState()?.activeView;
  return !COMPANION_DOCK_HIDDEN_VIEWS.has(view);
}

// One size for every docked companion button: the same 44x44 tap target as the
// header's other buttons.
export const DOCKED_COMPANION_BTN_SIZE = 'w-11 h-11 min-w-[44px] min-h-[44px]';

/**
 * Shared docked companion button markup used by both the lightweight shell
 * placeholder and the loaded LiveRexWidget so the swap never causes a layout,
 * styling, or ARIA shift.
 */
export function renderDockedCompanionButton({ petName, faceHtml, isSpeaking = false } = {}) {
  const safePetName = escapeHtml(petName || 'Rex the Dino');

  return `
    <button
      id="live-rex-floating-btn"
      type="button"
      aria-label="Tap ${safePetName} for a hero cheer"
      title="Tap ${safePetName}"
      class="relative ${DOCKED_COMPANION_BTN_SIZE} rounded-full bg-[#09141e] border-2 ${
        isSpeaking
          ? 'border-[#00d2d3] ring-2 ring-[#10b981]/60 shadow-[0_0_16px_rgba(0,210,211,0.65)] scale-105'
          : 'border-[#10b981] hover:border-[#00d2d3] shadow-[0_3px_10px_rgba(0,0,0,0.45)] hover:scale-105'
      } flex items-center justify-center p-0.5 transition-all duration-200 active:scale-95 cursor-pointer group shrink-0 select-none"
    >
      <span
        id="live-rex-speaking-rings"
        class="absolute -inset-1 rounded-full border-2 border-[#00d2d3] pointer-events-none transition-opacity duration-200 ${
          isSpeaking ? 'opacity-90 animate-ping' : 'opacity-0'
        }"
      ></span>
      <div class="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[#0f2334] pointer-events-none">
        ${faceHtml || ''}
      </div>
      <div
        id="live-rex-status-badge"
        class="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center shadow-md border border-[#09141e] pointer-events-none transition-all ${
          isSpeaking
            ? 'bg-[#00d2d3] text-slate-950 animate-bounce'
            : 'bg-[#10b981] text-slate-950 group-hover:bg-[#ffb961]'
        }"
      >
        ${renderIcon(isSpeaking ? 'volume_up' : 'pets', { style: 'font-size: 10px; line-height: 1;' })}
      </div>
    </button>
  `;
}

/**
 * Lightweight placeholder for the Live Rex button rendered before
 * LiveRexWidget.js loads. Uses the same DOM id and look as the loaded docked
 * button so there is no visual shift, and loads LiveRexWidget.js on first tap
 * (main.js attaches attachLiveRexShellListener).
 */
export function renderLiveRexShellPlaceholder() {
  const activePet = store.getActivePet?.() || { id: 'rex', name: 'Rex the Dino', avatar: 'assets/pets/rex.webp' };
  const petAvatar = escapeHtml(safeImageUrl(activePet.avatar || `assets/pets/${activePet.key || 'rex'}.webp`));

  return renderDockedCompanionButton({
    petName: activePet.name,
    faceHtml: `<img src="${petAvatar}" alt="" class="w-full h-full object-cover pointer-events-none" />`,
    isSpeaking: false
  });
}

/**
 * The docked companion cheer button: the loaded LiveRexWidget when it is ready,
 * else the light placeholder, so the header never pulls LiveRexWidget.js (and its
 * skeletal face renderer) into the first-load bundle. Empty on hidden views.
 */
export function renderDockedCompanion(activeView) {
  if (!shouldShowDockedCompanion(activeView)) return '';
  const mod = getLoadedLiveRexModule();
  return mod?.renderLiveRexWidget ? mod.renderLiveRexWidget() : renderLiveRexShellPlaceholder();
}
