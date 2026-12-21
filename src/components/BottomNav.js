import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { isGuestPreviewSession } from './previewableViews.js';
import { renderIcon } from '../utils/icon.js';
import { renderNavItem } from '../utils/ariaControls.js';
import { shouldHideBottomNav, getActiveNavTarget } from '../routing/routeManifest.js';

const PREVIEW_MAP_VIEWS = new Set(['adventures_map', 'quest_map', 'world_map', 'adventure_map', 'learn', '/learn']);
const PREVIEW_BATTLE_VIEWS = new Set(['battle', 'ar_battle', 'dental_battle', 'boost', '/boost']);
const PREVIEW_ARCADE_VIEWS = new Set(['dance_party', 'teamwork-preview', 'teamwork_preview', '/teamwork-preview', '/teamwork_preview']);

export const PREVIEW_NAV_ITEMS = Object.freeze([
  Object.freeze({
    navId: 'quest_map',
    previewView: 'adventures_map',
    label: 'Adventures',
    icon: 'map',
    isActive: (view) => PREVIEW_MAP_VIEWS.has(view)
  }),
  Object.freeze({
    navId: 'battle',
    previewView: 'battle',
    label: 'Toothbrush Battle',
    icon: 'auto_awesome',
    isActive: (view) => PREVIEW_BATTLE_VIEWS.has(view)
  }),
  Object.freeze({
    navId: 'dance_party',
    previewView: 'dance_party',
    label: 'Arcade',
    icon: 'sports_esports',
    isActive: (view) => PREVIEW_ARCADE_VIEWS.has(view)
  })
]);

/**
 * Persistent three-tab preview switcher shown during Guest Preview across
 * Adventures, Toothbrush Battle, and Arcade with zero locked tabs.
 */
export function renderPreviewBottomNav() {
  const state = store.getState();
  if (!isGuestPreviewSession(state)) return '';

  const activeView = state.activeView;

  return `
    <nav id="guest-preview-nav" aria-label="Guest preview navigation" class="fixed bottom-0 left-0 right-0 z-40 bg-[#111927]/95 backdrop-blur-lg border-t border-slate-800 shadow-[0_-8px_20px_rgba(0,0,0,0.5)] pt-1.5 pb-safe-nav px-safe-2 sm:px-safe-4 select-none">
      <div class="max-w-md mx-auto grid grid-cols-3 gap-1.5 sm:gap-2 items-center">
        ${PREVIEW_NAV_ITEMS.map((item) => {
          const isActive = item.isActive(activeView);
          return renderNavItem({
            active: isActive,
            dataAttrs: {
              'data-nav-label': item.label,
              'data-preview-view': item.previewView,
              'data-nav-id': item.navId
            },
            className: `nav-tab-btn preview-switch-btn min-w-[44px] min-h-[50px] flex flex-col items-center justify-center py-1.5 px-1.5 sm:px-3 rounded-2xl border transition-all active:scale-95 cursor-pointer ${
              isActive
                ? 'bg-emerald-500/15 border-emerald-500/50 text-[#22c55e]'
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
            }`,
            content: `
              ${renderIcon(item.icon, { className: 'text-[22px] leading-none', filled: isActive })}
              <span class="font-headline text-[11px] font-bold tracking-tight leading-tight mt-1 whitespace-nowrap">
                ${item.label}
              </span>
            `
          });
        }).join('')}
      </div>
    </nav>
  `;
}

export function attachPreviewBottomNavListeners() {
  document.querySelectorAll('.preview-switch-btn').forEach((btn) => {
    if (btn.dataset?.previewSwitchBound === '1') return;
    if (btn.dataset) btn.dataset.previewSwitchBound = '1';
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-preview-view');
      if (!target) return;
      Sound.whoosh();
      store.enterPreviewMode(target);
    });
  });
}

export function renderBottomNav() {
  const state = store.getState();
  const activeView = state.activeView;
  const isGuestPreview = isGuestPreviewSession(state);

  // Hide bottom navigation bar on full-screen battle cockpits and fridge display
  if (shouldHideBottomNav(activeView)) {
    return '';
  }

  // In Guest Preview, render the 3-tab preview switcher (Adventures, Toothbrush Battle, Arcade)
  // with zero locked tabs.
  if (isGuestPreview) {
    return renderPreviewBottomNav();
  }

  const activeNavTarget = getActiveNavTarget(activeView);
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;

  const allNavItems = [
    { id: 'dashboard', label: 'Quests', icon: 'swords', color: 'primary' },
    { id: 'quest_map', label: 'Map', icon: 'map', color: 'secondary' },
    { id: 'pet_sanctuary', label: 'Sanctuary', icon: 'pets', color: 'tertiary' },
    { id: 'shop', label: 'Shop', icon: 'storefront', color: 'secondary' },
    { id: 'dance_party', label: 'Arcade', icon: 'sports_esports', color: 'primary' }
  ];

  const navItems = isFirstQuest
    ? allNavItems.filter((item) => ['dashboard', 'pet_sanctuary', 'shop'].includes(item.id))
    : allNavItems;

  return `
    <nav aria-label="Primary navigation" class="bg-surface-container/95 backdrop-blur-lg fixed bottom-0 left-0 right-0 border-t-4 border-surface-container-highest shadow-[0_-8px_20px_rgba(0,0,0,0.5)] z-40 pt-1.5 pb-safe-nav px-safe-2 select-none">
      <div class="${isFirstQuest ? 'max-w-md mx-auto grid grid-cols-3 gap-2' : 'max-w-xl mx-auto grid grid-cols-5 gap-1'} items-center">
        ${navItems
          .map((item) => {
            const isTabActive = activeNavTarget?.region === 'bottom' && activeNavTarget.id === item.id;

            return renderNavItem({
              active: isTabActive,
              dataAttrs: {
                'data-nav-label': item.label,
                'data-nav-id': item.id
              },
              className: `nav-tab-btn relative min-w-[44px] min-h-[50px] flex flex-col items-center justify-center py-1.5 px-1 rounded-2xl transition-all active:scale-90 ${
                isTabActive
                  ? 'bg-surface-container-high text-primary -translate-y-1 shadow-chunky-sm border-2 border-primary/40'
                  : 'text-on-surface-variant hover:text-primary hover:bg-surface-container-high/50'
              }`,
              content: `
              ${renderIcon(item.icon, { className: `text-2xl transition-transform ${isTabActive ? 'scale-110' : ''}`, filled: isTabActive })}
              <span class="font-headline text-[11px] font-black tracking-tight leading-tight mt-0.5">
                ${item.label}
              </span>
            `
            });
          })
          .join('')}
      </div>
    </nav>
  `;
}

export function attachBottomNavListeners() {
  if (isGuestPreviewSession(store.getState())) {
    attachPreviewBottomNavListeners();
    return;
  }

  document.querySelectorAll('.nav-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const viewId = btn.getAttribute('data-nav-id');
      Sound.whoosh();
      store.navigate(viewId);
    });
  });
}
