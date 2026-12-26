import { store, PET_PRICE_COINS } from '../state/store.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderPortraitFrame } from '../utils/portraitFrame.js';
import { speakCompanion } from '../services/voiceService.js';
import { getCompanionGreeting } from '../utils/companionGreeting.js';
import { preserveScrollPosition } from '../utils/scrollPreserve.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { customPetsForHero, isCustomPet } from '../state/customPets.js';
import { walletService } from '../services/walletService.js';

let activeElementFilter = 'All';

// A Parent Studio pet's key is synced data and becomes part of an image path.
function safePetKey(key) {
  const k = String(key ?? '').trim();
  return /^[a-z0-9_-]{1,40}$/i.test(k) ? k : 'rex';
}

export function renderPetSelectionModal() {
  const state = store.getState();
  const modal = state.petSelectionModal;

  if (!modal || !modal.isOpen) return '';
  walletService.ensureCatalog();

  const hero = state.selectedHero || {};
  const heroCoins = Math.max(0, Number(hero.coins) || 0);
  const unlockedIds = (hero.unlockedPetIds || []).map(String);
  const activePetId = String(hero.activePetId || unlockedIds[0] || '1');
  const modalType = modal.type || 'starter'; // 'starter', 'second_pet', 'third_pet', 'switch'
  const isSwitchMode = modalType === 'switch';

  // Filter out already unlocked pets for 2nd and 3rd milestone reward choices.
  // Switching reads store.getAllPets() (built-ins + owned Parent Studio pets),
  // sorted so active and owned pets appear first ahead of locked companions.
  const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : (state.pets || PETS_DATABASE);
  const builtInPets = allPets.filter((p) => !isCustomPet(p));
  const ownedStudioPets = customPetsForHero(allPets, hero).filter((p) => unlockedIds.includes(String(p.id)));
  const availablePets = isSwitchMode
    ? [...builtInPets, ...ownedStudioPets].sort((a, b) => {
        const aId = String(a.id);
        const bId = String(b.id);
        const aRank = aId === activePetId ? 0 : unlockedIds.includes(aId) ? 1 : 2;
        const bRank = bId === activePetId ? 0 : unlockedIds.includes(bId) ? 1 : 2;
        return aRank - bRank;
      })
    : modalType === 'starter'
      ? PETS_DATABASE
      : PETS_DATABASE.filter((p) => !unlockedIds.includes(String(p.id)));

  const elements = isSwitchMode
    ? ['All', 'Custom', 'Fire', 'Water', 'Earth', 'Air', 'Nature']
    : ['All', 'Fire', 'Water', 'Earth', 'Air', 'Nature'];
  const effectiveFilter = elements.includes(activeElementFilter) ? activeElementFilter : 'All';

  const filteredPets =
    effectiveFilter === 'All'
      ? availablePets
      : effectiveFilter === 'Custom'
        ? availablePets.filter((p) => Boolean(p.isCustom))
        : availablePets.filter((p) => String(p.element || '').toLowerCase().includes(effectiveFilter.toLowerCase()));

  let title = 'Choose Your First Companion!';
  let subtitle = 'Welcome, Little Hero! Choose your first magical pet to begin your journey. Your companion starts at Stage 1 (Mystic Egg)!';
  let badgeText = '✨ FREE STARTER COMPANION • STAGE 1';
  let badgeColor = 'bg-primary/20 text-primary border-primary/40';

  if (isSwitchMode) {
    title = 'Choose Companion Pet';
    subtitle = `Pick which magical companion joins ${escapeHtml(hero.name) || 'your hero'} on daily quests!`;
    badgeText = '🐾 COMPANION SELECTION';
    badgeColor = 'bg-primary/20 text-primary border-primary/40';
  } else if (modalType === 'second_pet') {
    title = 'Choose Your 2nd Free Pet!';
    subtitle = 'Milestone Reached: Your first companion has evolved to Stage 2! Pick your 2nd free companion to join your hero team (starts at Stage 1).';
    badgeText = '🎉 STAGE 2 MILESTONE REWARD • 2ND FREE PET';
    badgeColor = 'bg-secondary/20 text-secondary border-secondary/40';
  } else if (modalType === 'third_pet') {
    title = 'Choose Your 3rd Free Pet!';
    subtitle = 'Master Titan Evolution: Both of your first two companions have evolved through all 4 stages! Choose your 3rd free companion (starts at Stage 1).';
    badgeText = '👑 TITAN EVOLUTION REWARD • 3RD FREE PET';
    badgeColor = 'bg-tertiary-container/30 text-tertiary border-tertiary-container/50';
  }

  return `
    <div id="pet-selection-backdrop" class="fixed inset-0 bg-background/90 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-5 animate-fade-in select-none">
      <div ${modalDialogAttrs('pet-selection', 'pet-selection-modal-title')} class="bg-surface-container border-4 border-primary/50 rounded-3xl p-4 sm:p-6 max-w-3xl w-full h-[90vh] max-h-[92vh] card-shadow-lg flex flex-col gap-3 sm:gap-4 relative overflow-hidden">
        
        <!-- Header -->
        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b-2 border-surface-container-highest pb-3 shrink-0">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-primary text-on-primary flex items-center justify-center text-2xl shadow-md shrink-0">
              ${renderIcon('pets', { filled: true })}
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h2 id="pet-selection-modal-title" class="font-headline text-lg sm:text-xl font-black text-inverse-surface">${title}</h2>
                <span class="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border ${badgeColor}">
                  ${badgeText}
                </span>
              </div>
              <p class="text-xs text-on-surface-variant font-medium mt-0.5">${subtitle}</p>
            </div>
          </div>

          <div class="flex items-center gap-2 self-end sm:self-center shrink-0">
            ${
              isSwitchMode
                ? `
              <span id="pet-selection-coin-balance" class="px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/40 font-headline font-black text-xs inline-flex items-center gap-1.5">
                <span>🪙</span>
                <span>${heroCoins} Coins</span>
              </span>
            `
                : ''
            }
            ${
              modalType !== 'starter'
                ? `
              ${renderIconButton({ icon: 'close', label: 'Close companion modal', id: 'pet-selection-close-btn', className: 'text-on-surface-variant hover:text-error text-2xl p-1 active:scale-95 transition-transform', title: 'Dismiss' })}
            `
                : ''
            }
          </div>
        </div>

        <!-- Element Filter Chips -->
        <div id="pet-select-elem-bar" class="flex gap-2 overflow-x-auto pb-1 shrink-0">
          ${elements
            .map((elem) => {
              const isActive = effectiveFilter === elem;
              return `
              <button data-select-elem="${elem}" class="pet-select-elem-btn shrink-0 px-3 py-1.5 rounded-xl font-headline text-xs font-black whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-primary text-on-primary chunky-btn-sm border-primary-container shadow-xs'
                  : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
              }">
                ${elem}
              </button>
            `;
            })
            .join('')}
        </div>

        <!-- Scrollable Pets Container -->
        <div id="pet-selection-scroll-container" class="overflow-y-auto pr-1 flex-1 min-h-0 overscroll-contain touch-pan-y" style="min-height: 0; flex: 1 1 0%; touch-action: pan-y; -webkit-overflow-scrolling: touch; overflow-y: auto;">
          <div id="pet-selection-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pb-2">
            ${filteredPets
              .map((pet) => {
                const isCurrentActive = String(pet.id) === activePetId;
                const isAlreadyUnlocked = unlockedIds.includes(String(pet.id));
                const isLocked = isSwitchMode && !isAlreadyUnlocked;
                const isCustom = Boolean(pet.isCustom);
                const petPrice = typeof store.getPetPrice === 'function' ? store.getPetPrice(pet.id) : PET_PRICE_COINS;

                const statusPillClass = isCurrentActive
                  ? 'bg-primary text-on-primary border-primary/40'
                  : isCustom
                    ? 'bg-amber-500/20 text-cyan-200 border-amber-400/50'
                    : isLocked
                      ? 'bg-amber-950/60 text-amber-300 border-amber-400/40'
                      : 'bg-primary/20 text-primary border-primary/30';

                const statusPillLabel = isCurrentActive
                  ? 'Active Companion'
                  : isCustom
                    ? 'Parent Crafted'
                    : isLocked
                      ? `Locked • ${petPrice} Coins`
                      : isSwitchMode
                        ? 'Owned Companion'
                        : 'Stage 1 (Egg/Baby)';

                const btnClass = isCurrentActive
                  ? 'bg-surface-container-highest text-slate-300 border-surface-bright cursor-default'
                  : isLocked
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 active:scale-95 border-amber-700 shadow-xs'
                    : 'bg-primary text-on-primary hover:brightness-110 active:scale-95 border-primary-container shadow-xs';

                const btnIcon = isLocked ? 'lock_open' : 'pets';
                const btnLabel = isCurrentActive
                  ? 'Active Companion'
                  : isAlreadyUnlocked
                    ? 'Equip This Pet!'
                    : isLocked
                      ? `Unlock ${petPrice} Coins`
                      : 'Adopt This Pet!';

                return `
                <div class="bg-surface-container-high rounded-2xl p-4 border-2 ${
                  isCurrentActive
                    ? 'border-primary ring-2 ring-primary/30'
                    : isLocked
                      ? 'border-amber-500/30 hover:border-amber-400/70 opacity-90'
                      : 'border-surface-container-highest hover:border-primary'
                } flex flex-col justify-between gap-3 text-center group transition-transform hover:-translate-y-1 card-shadow">
                  
                  <div class="flex flex-col items-center gap-2">
                    <!-- Status Pill & Element Tag -->
                    <div class="w-full flex justify-between items-center gap-1 text-[10px] font-black uppercase">
                      <span class="${statusPillClass} px-2 py-0.5 rounded-full border inline-flex items-center gap-1 shrink-0">
                        ${isLocked ? renderIcon('lock', { className: 'text-[11px]' }) : ''}
                        <span>${statusPillLabel}</span>
                      </span>
                      <span class="text-secondary font-bold truncate">${escapeHtml(pet.element || 'Starlight')}</span>
                    </div>

                    <!-- Pet Avatar -->
                    ${renderPortraitFrame({
                      src: pet.avatar,
                      fallback: `assets/pets/${safePetKey(pet.key)}.webp`,
                      alt: pet.name,
                      frameClass: `w-24 h-24 bg-surface-container-lowest border-2 ${isLocked ? 'border-amber-400/40' : 'border-surface-container-highest'} shadow-inner group-hover:scale-105 transition-transform`,
                      imgClass: `drop-shadow-md ${isLocked ? 'grayscale opacity-50' : ''}`,
                      overlayHtml: isLocked ? renderIcon('lock', { className: 'absolute text-3xl text-amber-300 drop-shadow-md pointer-events-none' }) : ''
                    })}

                    <!-- Name & Lore -->
                    <div>
                      <h3 class="font-headline text-base font-black text-inverse-surface">${escapeHtml(pet.name)}</h3>
                      <p class="text-[11px] font-bold text-secondary">${escapeHtml(pet.title || 'The AI Guardian')}</p>
                      <p class="text-[10px] text-on-surface-variant font-medium mt-1 line-clamp-2 italic">"${escapeHtml(pet.backstory || 'Born from creative stardust in the Parent Studio.')}"</p>
                    </div>

                    <!-- Habit Buff Tag -->
                    <div class="bg-surface-container px-2.5 py-1 rounded-xl border border-surface-container-highest text-[10px] font-bold text-primary w-full">
                      ⚡ ${escapeHtml(pet.habitBonus || '+25% Coins on Daily Routine')}
                    </div>
                  </div>

                  <!-- Choose / Unlock Pet Button -->
                  <button data-choose-pet-id="${escapeHtml(pet.id)}" class="choose-pet-btn w-full ${btnClass} font-headline text-xs font-black py-2.5 px-3 rounded-xl chunky-btn flex items-center justify-center gap-1.5 transition-all">
                    ${renderIcon(btnIcon, { className: 'text-base' })}
                    <span>${btnLabel}</span>
                  </button>

                </div>
              `;
              })
              .join('')}
          </div>
        </div>

        <!-- Footer Guidance -->
        <div class="bg-surface-container-high rounded-2xl p-2.5 border border-surface-container-highest flex items-center justify-between text-[11px] text-on-surface-variant shrink-0">
          <span class="flex items-center gap-1.5 font-bold">
            ${renderIcon('verified', { className: 'text-sm text-primary' })}
            All companions start at Stage 1 and grow into legendary Titans as you complete habits and AR battles!
          </span>
          <span class="font-black text-secondary uppercase">${filteredPets.length} Companions Available</span>
        </div>

      </div>
    </div>
  `;
}

export function attachPetSelectionModalListeners() {
  const closeBtn = document.getElementById('pet-selection-close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      Sound.click();
      store.closePetSelectionModal();
    });
  }

  // Backdrop click to dismiss (only if not starter pet)
  const backdrop = document.getElementById('pet-selection-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        const modal = store.getState().petSelectionModal;
        if (modal && modal.type !== 'starter') {
          Sound.click();
          store.closePetSelectionModal();
        }
      }
    });
  }

  // Element Filters
  document.querySelectorAll('.pet-select-elem-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeElementFilter = btn.getAttribute('data-select-elem') || 'All';
      const sc = document.getElementById('pet-selection-scroll-container');
      if (sc) sc.scrollTop = 0;
      Sound.click();
      store.notify();
    });
  });
  preserveScrollPosition('pet-select-elem-bar');
  preserveScrollPosition('pet-selection-scroll-container');

  // Forward wheel and touch scrolling from backdrop or modal box to scroll container
  const backdropEl = document.getElementById('pet-selection-backdrop');
  const scrollContainer = document.getElementById('pet-selection-scroll-container');
  if (backdropEl && scrollContainer) {
    backdropEl.addEventListener('wheel', (e) => {
      if (!scrollContainer.contains(e.target)) {
        scrollContainer.scrollTop += e.deltaY;
      }
    }, { passive: true });

    let touchStartY = 0;
    backdropEl.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length > 0) {
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });

    backdropEl.addEventListener('touchmove', (e) => {
      if (!scrollContainer.contains(e.target) && e.touches && e.touches.length > 0) {
        const delta = touchStartY - e.touches[0].clientY;
        scrollContainer.scrollTop += delta;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });
  }

  const announceSelectedCompanion = (petId) => {
    const state = store.getState();
    const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : (state.pets || PETS_DATABASE);
    const chosenPet = allPets.find((p) => String(p.id) === String(petId))
      || PETS_DATABASE.find((p) => String(p.id) === String(petId))
      || null;
    speakCompanion(getCompanionGreeting(chosenPet || petId), petId);
  };

  // Choose Pet Action
  document.querySelectorAll('.choose-pet-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const petId = String(btn.getAttribute('data-choose-pet-id') || '1');
      const modal = store.getState().petSelectionModal;
      const hero = store.getState().selectedHero;
      const unlockedIds = (hero?.unlockedPetIds || []).map(String);
      const isAlreadyUnlocked = unlockedIds.includes(petId);

      // In switch mode: owned pets equip immediately; locked pets purchase via store.buyPet
      if (modal?.type === 'switch') {
        if (isAlreadyUnlocked) {
          announceSelectedCompanion(petId);
          store.setActivePet(petId);
          store.closePetSelectionModal();
          return;
        }
        const unlocked = store.buyPet(petId);
        if (unlocked === true) {
          announceSelectedCompanion(petId);
          store.closePetSelectionModal();
        }
        return;
      }

      announceSelectedCompanion(petId);

      if (isAlreadyUnlocked) {
        store.setActivePet(petId);
        store.closePetSelectionModal();
        return;
      }

      // Otherwise first-time unlock (starter, 2nd, or 3rd free milestone)
      store.choosePet(petId, modal?.type || 'starter');
    });
  });
}
