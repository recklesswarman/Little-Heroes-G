import { PETS_DATABASE, STARTER_COMPANION_IDS, getVisibleStarterPets } from '../data/petsData.js';
import { sanitizeFocusHabits } from '../../shared/heroPersonalization.js';
import {
  HERO_LEARNING_TIERS,
  READING_LEVEL_OPTIONS
} from '../../shared/heroPersonalizationPresets.js';
import {
  renderHeroPersonalizationPanel,
  attachHeroPersonalizationPanelListeners
} from './HeroPersonalizationPanel.js';
import { renderIcon } from '../utils/icon.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { DEFAULT_COMPANION_EMOJI } from '../utils/userCopy.js';

/**
 * Renders Step 2 of the Create Household wizard: Learning Tier & Personalization.
 */
export function renderCreateWizardStep2({
  childDisplayName,
  siblingNoticeHtml,
  personalizationDraft,
  step2Subtitle
}) {
  return `
      <!-- Step 2: Learning Tier & Personalization -->
      <div class="px-5 sm:px-8 py-6 flex flex-col gap-5 max-h-[68vh] overflow-y-auto">
        <div class="text-center max-w-xl mx-auto">
          <h2 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-on-surface">
            Tailor ${escapeHtml(childDisplayName)}'s Learning &amp; Habits
          </h2>
          <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            ${escapeHtml(step2Subtitle)}
          </p>
        </div>

        ${siblingNoticeHtml}

        ${renderHeroPersonalizationPanel({
          idPrefix: 'landing-create',
          gameDifficulty: personalizationDraft.gameDifficulty,
          readingLevel: personalizationDraft.readingLevel,
          readingLevelCustomized: personalizationDraft.readingLevelCustomized,
          focusHabits: personalizationDraft.focusHabits,
          interests: personalizationDraft.interests,
          showCustomInterestInput: personalizationDraft.showCustomInterestInput,
          customInterestDraft: personalizationDraft.customInterestDraft,
          showStarterQuestsPreview: true,
          layout: 'two-column'
        })}
      </div>

      <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
        <button
          type="button"
          id="btn-create-step-back"
          class="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-sm font-bold active:scale-95 cursor-pointer"
        >
          ${renderIcon('arrow_back', { className: 'text-[18px]' })}
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-create-step2-next"
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[44px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm font-black transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] active:scale-95 cursor-pointer"
        >
          <span>Next: Companion &amp; Launch</span>
          ${renderIcon('arrow_forward', { className: 'text-[18px]' })}
        </button>
      </footer>
    `;
}

/**
 * Renders Step 3 of the Create Household wizard: Starter Companion & Launch.
 */
export function renderCreateWizardStep3({
  childDisplayName,
  currentFamilyName,
  siblingNoticeHtml,
  personalizationDraft,
  selectedPetId,
  showAllPets,
  isLaunching = false,
  launchError = ''
}) {
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(selectedPetId)) || PETS_DATABASE[0];
  const visiblePets = getVisibleStarterPets({
    expanded: showAllPets,
    selectedPetId
  });
  const remainingPetsCount = Math.max(0, PETS_DATABASE.length - STARTER_COMPANION_IDS.length);
  const selectedTierObj = HERO_LEARNING_TIERS.find((t) => t.id === personalizationDraft.gameDifficulty) || HERO_LEARNING_TIERS[1];
  const selectedReadingObj = READING_LEVEL_OPTIONS.find((r) => r.id === personalizationDraft.readingLevel) || READING_LEVEL_OPTIONS[1];
  const activeHabitsCount = sanitizeFocusHabits(personalizationDraft.focusHabits).length;

  return `
      <!-- Step 3: Starter Companion & Launch -->
      <div id="landing-step3-scroll" class="px-4 sm:px-8 py-3.5 sm:py-4 flex flex-col gap-3 sm:gap-3.5 max-h-[72vh] overflow-y-auto">
        <div class="text-center max-w-xl mx-auto">
          <h2 id="landing-auth-modal-title" class="font-headline text-[22px] sm:text-3xl font-black text-on-surface leading-snug">
            Choose ${escapeHtml(childDisplayName)}'s First Companion
          </h2>
          <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            Pick a Stage 1 starter companion. They'll hatch and grow as ${escapeHtml(childDisplayName)} completes daily quests!
          </p>
        </div>

        <!-- Compact Setup Summary Pill -->
        <div class="flex flex-wrap items-center justify-center gap-2 p-2.5 sm:p-3 rounded-2xl bg-surface-container-low border border-outline-variant/60 text-[11px] sm:text-xs font-bold text-on-surface-variant">
          <span class="px-2.5 py-1 rounded-full bg-surface-container-high text-on-surface">${escapeHtml(currentFamilyName)}</span>
          <span class="px-2.5 py-1 rounded-full bg-primary-container/15 text-primary border border-primary/30">${escapeHtml(selectedTierObj.label)}</span>
          <span class="px-2.5 py-1 rounded-full bg-secondary-container/20 text-secondary border border-secondary/35">Reading: ${escapeHtml(selectedReadingObj.label)}</span>
          <span class="px-2.5 py-1 rounded-full bg-tertiary/15 text-tertiary border border-tertiary/35">${activeHabitsCount} focus ${activeHabitsCount === 1 ? 'habit' : 'habits'}</span>
        </div>

        ${siblingNoticeHtml}

        <div id="landing-pets-grid" class="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3" role="group" aria-label="Choose starter companion">
          ${visiblePets.map((pet) => {
            const isSelected = String(pet.id) === String(selectedPetId);
            return `
              <button
                type="button"
                data-landing-pet-id="${escapeHtml(String(pet.id))}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
                class="landing-pet-card relative flex flex-col items-center text-center rounded-2xl p-3 sm:p-3.5 min-h-[124px] transition-all cursor-pointer ${
                  isSelected
                    ? 'border-2 border-primary bg-primary-container/15 shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                    : 'border border-outline-variant/70 bg-surface-container-low hover:border-primary/40'
                }"
              >
                ${isSelected
                  ? `<span class="absolute top-2 right-2 w-5 h-5 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">${renderIcon('check', { className: 'text-[14px]' })}</span>`
                  : ''
                }
                <div class="w-14 h-14 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex items-center justify-center p-1 mb-2 shrink-0 overflow-hidden">
                  <img src="${escapeHtml(pet.avatar)}" alt="${escapeHtml(pet.name)}" class="w-full h-full object-contain" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
                  <span class="hidden w-full h-full items-center justify-center text-2xl select-none">${escapeHtml(pet.emoji || DEFAULT_COMPANION_EMOJI)}</span>
                </div>
                <div class="text-xs sm:text-sm font-bold text-on-surface leading-tight">${escapeHtml(pet.name)}</div>
                <div class="text-[10px] sm:text-[11px] font-medium mt-0.5 leading-tight ${isSelected ? 'text-primary' : 'text-on-surface-variant'}">${escapeHtml(pet.title)}</div>
              </button>
            `;
          }).join('')}
        </div>

        <button
          type="button"
          id="btn-landing-toggle-all-pets"
          aria-expanded="${showAllPets ? 'true' : 'false'}"
          class="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-outline-variant/80 bg-surface-container-low/70 hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <span>${showAllPets
            ? `Show top ${STARTER_COMPANION_IDS.length} starters`
            : `See all ${PETS_DATABASE.length} companions (${remainingPetsCount} more)`
          }</span>
          ${renderIcon('expand_more', { className: `text-[18px] transition-transform ${showAllPets ? 'rotate-180' : ''}` })}
        </button>
      </div>

      ${launchError ? `
        <div id="launch-family-error" role="alert" class="mx-5 sm:mx-8 mb-3 flex items-start gap-2.5 p-3 rounded-2xl bg-secondary/15 border border-secondary/45 text-secondary-fixed text-xs font-bold text-left">
          ${renderIcon('warning', { className: 'text-base text-secondary shrink-0 mt-0.5' })}
          <span class="leading-snug">${escapeHtml(launchError)}</span>
        </div>
      ` : ''}

      <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
        <button
          type="button"
          id="btn-create-step-back"
          ${isLaunching ? 'disabled' : ''}
          class="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-sm font-bold active:scale-95 cursor-pointer ${isLaunching ? 'opacity-60 pointer-events-none' : ''}"
        >
          ${renderIcon('arrow_back', { className: 'text-[18px]' })}
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-launch-family"
          aria-busy="${isLaunching ? 'true' : 'false'}"
          ${isLaunching ? 'disabled' : ''}
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[48px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm sm:text-base font-black transition-all shadow-[0_0_24px_rgba(16,185,129,0.22)] active:scale-95 cursor-pointer ${isLaunching ? 'opacity-80 pointer-events-none' : ''}"
        >
          ${isLaunching
            ? `${renderIcon('sync', { className: 'text-[18px] animate-spin' })}<span>Setting up Family HQ...</span>`
            : `<span>Launch with ${escapeHtml(selectedPet?.shortName || selectedPet?.name || 'Companion')}!</span>${renderIcon('rocket_launch', { className: 'text-[18px]' })}`
          }
        </button>
      </footer>
    `;
}

/**
 * Attaches interactive listeners for Step 2's HeroPersonalizationPanel.
 */
export function attachCreateWizardStep2Listeners({ personalizationDraft, onChange }) {
  attachHeroPersonalizationPanelListeners({
    idPrefix: 'landing-create',
    draft: personalizationDraft,
    onChange
  });
}
