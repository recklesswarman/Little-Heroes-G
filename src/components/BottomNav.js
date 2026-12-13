import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { isGuestPreviewSession } from './PreviewOverlay.js';
import { renderNavItem } from '../utils/ariaControls.js';

const PREVIEW_GATED_TABS = new Set(['dashboard', 'pet_sanctuary', 'shop']);

export function renderBottomNav() {
  const state = store.getState();
  const activeView = state.activeView;
  const isGuestPreview = isGuestPreviewSession(state);

  // Don't display bottom navigation bar during full-screen battle cockpits
  if (['battle', 'ar_battle'].includes(activeView)) {
    return '';
  }

  const isFirstQuest = !isGuestPreview && typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;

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
    <nav aria-label="Primary navigation" class="bg-surface-container/95 backdrop-blur-lg fixed bottom-0 left-0 right-0 border-t-4 border-surface-container-highest shadow-[0_-8px_20px_rgba(0,0,0,0.5)] z-40 px-2 py-1.5 select-none">
      <div class="${isFirstQuest ? 'max-w-md mx-auto grid grid-cols-3 gap-2' : 'max-w-xl mx-auto grid grid-cols-5 gap-1'} items-center">
        ${navItems
          .map((item) => {
            const isTabActive =
              activeView === item.id ||
              (item.id === 'quest_map' && ['quest_map', 'world_map', 'adventures_map', 'adventure_map'].includes(activeView)) ||
              (['pet_sanctuary', 'pet_pen'].includes(item.id) && ['pet_sanctuary', 'pet_pen', 'pet_roster', 'pet_detail', 'pet_bath', 'pet_locker', 'dino_workout'].includes(activeView)) ||
              (item.id === 'dashboard' && ['profile', 'ar_battle', 'hero_hq'].includes(activeView));
            const isLockedInPreview = isGuestPreview && PREVIEW_GATED_TABS.has(item.id);

            return renderNavItem({
              active: isTabActive,
              dataAttrs: {
                'data-nav-label': item.label,
                ...(isLockedInPreview ? { 'data-preview-gated': 'true' } : {}),
                'data-nav-id': item.id
              },
              className: `nav-tab-btn relative min-w-[44px] min-h-[50px] flex flex-col items-center justify-center py-1.5 px-1 rounded-2xl transition-all active:scale-90 ${
                isTabActive
                  ? 'bg-surface-container-high text-primary -translate-y-1 shadow-chunky-sm border-2 border-primary/40'
                  : 'text-on-surface-variant hover:text-primary hover:bg-surface-container-high/50'
              } ${isLockedInPreview ? 'opacity-80' : ''}`,
              content: `
              ${isLockedInPreview ? `
                <span aria-hidden="true" class="material-symbols-outlined absolute top-1 right-1.5 text-[12px] text-amber-400">lock</span>
              ` : ''}
              <span class="material-symbols-outlined text-2xl transition-transform ${isTabActive ? 'scale-110' : ''}" style="font-variation-settings: 'FILL' ${
                isTabActive ? '1' : '0'
              };">
                ${item.icon}
              </span>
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
  document.querySelectorAll('.nav-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const viewId = btn.getAttribute('data-nav-id');
      const label = btn.getAttribute('data-nav-label') || 'this feature';
      const isGuestPreview = isGuestPreviewSession(store.getState());

      if (isGuestPreview) {
        if (PREVIEW_GATED_TABS.has(viewId)) {
          Sound.click();
          store.openPreviewSignUpPrompt(label);
          return;
        }
        Sound.whoosh();
        const targetView = viewId === 'quest_map' ? 'adventures_map' : viewId;
        store.enterPreviewMode(targetView);
        return;
      }

      Sound.whoosh();
      store.navigate(viewId);
    });
  });
}
