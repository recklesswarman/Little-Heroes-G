import { store, KID_AVATARS } from '../state/store.js';
import { PETS_DATABASE, STARTER_COMPANION_IDS, getVisibleStarterPets } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { renderIcon } from '../utils/icon.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { speakCompanion } from '../services/voiceService.js';
import { DEFAULT_COMPANION_EMOJI } from '../utils/userCopy.js';
import { getCompanionGreeting } from '../utils/companionGreeting.js';
import { reportError } from '../services/telemetryService.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { isOnboardingWizardAllowedView } from './onboardingWizardViews.js';
import {
  mapDifficultyToReadingLevel,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  sanitizeInterests
} from '../../shared/heroPersonalization.js';
import {
  DEFAULT_STARTER_FOCUS_HABITS
} from '../../shared/heroPersonalizationPresets.js';
import {
  renderHeroPersonalizationPanel,
  attachHeroPersonalizationPanelListeners
} from './HeroPersonalizationPanel.js';

export { isOnboardingWizardAllowedView };

const LEARNING_TIERS = [
  {
    id: 'easy',
    label: 'Easy (Toddler 3-4)',
    shortLabel: 'Easy',
    ageRange: '3-4',
    description: 'Turns on Companion Spoken Voice Guide and Letter Sounds.'
  },
  {
    id: 'medium',
    label: 'Medium (5-6)',
    shortLabel: 'Medium',
    ageRange: '5-6',
    description: 'Balanced daily quests and phonics practice.'
  },
  {
    id: 'hard',
    label: 'Hard (7-9)',
    shortLabel: 'Hard',
    ageRange: '7-9',
    description: 'Independent reading and advanced math challenges.'
  }
];

const STEP_META = {
  profile: { id: 'profile', shortLabel: 'Hero', label: 'Hero Name' },
  tier: { id: 'tier', shortLabel: 'Tier', label: 'Learning Tier' },
  companion: { id: 'companion', shortLabel: 'Companion', label: 'First Companion' }
};

export function getOnboardingWizardSteps(hero) {
  if (!hero) return ['profile', 'tier', 'companion'];
  const hasCustomName = Boolean(
    hero.name && hero.name.trim() !== '' && hero.name.trim() !== 'Little Hero'
  );
  const profileConfigured = hero.onboardingProfileConfigured === true || hasCustomName;
  const tierConfigured = hero.onboardingTierConfigured === true;

  const steps = [];
  if (!profileConfigured) steps.push('profile');
  if (!tierConfigured) steps.push('tier');
  steps.push('companion');
  return steps;
}

const STEP_NUMBER_TO_ID = { 1: 'profile', 2: 'tier', 3: 'companion' };

const wizardDraft = {
  heroId: null,
  stepId: 'profile',
  isEditingProfile: false,
  forcedStepForTest: false,
  returnStepId: null,
  profileSnapshot: null,
  name: '',
  avatar: KID_AVATARS[0].url,
  gameDifficulty: 'easy',
  readingLevel: 'pre_reader',
  readingLevelCustomized: false,
  focusHabits: [...DEFAULT_STARTER_FOCUS_HABITS],
  interests: [],
  showCustomInterestInput: false,
  customInterestDraft: '',
  selectedPetId: String(PETS_DATABASE[0]?.id || '1'),
  showAllPets: false
};

function syncDraftWithHero(hero) {
  if (!hero) return;
  const steps = getOnboardingWizardSteps(hero);
  if (wizardDraft.heroId !== hero.id) {
    wizardDraft.heroId = hero.id;
    wizardDraft.stepId = steps[0] || 'profile';
    wizardDraft.isEditingProfile = false;
    wizardDraft.forcedStepForTest = false;
    wizardDraft.returnStepId = null;
    wizardDraft.profileSnapshot = null;
    wizardDraft.name = hero.name && hero.name !== 'Little Hero' ? hero.name : '';
    wizardDraft.avatar = hero.avatar || KID_AVATARS[0].url;
    // Keep the hero's current tier (medium is the addHero/initNewHousehold default); only unknown values start at easy.
    wizardDraft.gameDifficulty = ['easy', 'medium', 'hard'].includes(hero.gameDifficulty)
      ? hero.gameDifficulty
      : 'easy';
    const mappedReading = mapDifficultyToReadingLevel(wizardDraft.gameDifficulty);
    wizardDraft.readingLevel = hero.readingLevel
      ? sanitizeReadingLevel(hero.readingLevel, mappedReading)
      : mappedReading;
    wizardDraft.readingLevelCustomized = Boolean(hero.readingLevel && wizardDraft.readingLevel !== mappedReading);
    const existingHabits = sanitizeFocusHabits(hero.focusHabits);
    wizardDraft.focusHabits = existingHabits.length > 0 ? existingHabits : [...DEFAULT_STARTER_FOCUS_HABITS];
    wizardDraft.interests = sanitizeInterests(hero.interests);
    wizardDraft.showCustomInterestInput = false;
    wizardDraft.customInterestDraft = '';
    wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
    wizardDraft.showAllPets = false;
  } else if (!wizardDraft.isEditingProfile && !wizardDraft.forcedStepForTest && !steps.includes(wizardDraft.stepId)) {
    wizardDraft.stepId = steps[0] || 'profile';
  }
}

export function resetOnboardingWizardDraft() {
  wizardDraft.heroId = null;
  wizardDraft.stepId = 'profile';
  wizardDraft.isEditingProfile = false;
  wizardDraft.forcedStepForTest = false;
  wizardDraft.returnStepId = null;
  wizardDraft.profileSnapshot = null;
  wizardDraft.name = '';
  wizardDraft.avatar = KID_AVATARS[0].url;
  wizardDraft.gameDifficulty = 'easy';
  wizardDraft.readingLevel = 'pre_reader';
  wizardDraft.readingLevelCustomized = false;
  wizardDraft.focusHabits = [...DEFAULT_STARTER_FOCUS_HABITS];
  wizardDraft.interests = [];
  wizardDraft.showCustomInterestInput = false;
  wizardDraft.customInterestDraft = '';
  wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
  wizardDraft.showAllPets = false;
}

export function setOnboardingWizardStepForTest(step) {
  const hero = store.getState()?.selectedHero;
  if (hero) syncDraftWithHero(hero);
  wizardDraft.stepId = typeof step === 'string' && STEP_META[step]
    ? step
    : (STEP_NUMBER_TO_ID[Number(step)] || 'profile');
  wizardDraft.forcedStepForTest = true;
}

function renderCheckIcon(sizeClass = 'w-4 h-4') {
  return `
    <svg aria-hidden="true" class="${sizeClass}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"></path>
    </svg>
  `;
}

function renderProgressBar(steps, currentStepId, isEditingProfile) {
  const displaySteps = isEditingProfile
    ? ['profile', ...steps.filter((s) => s !== 'profile')]
    : steps;
  const currentIdx = Math.max(0, displaySteps.indexOf(currentStepId));
  const isCenteredCompact = displaySteps.length <= 2;

  return `
    <nav aria-label="Onboarding progress" class="mb-3 sm:mb-6 shrink-0">
      <ol class="flex items-start sm:items-center ${isCenteredCompact ? 'justify-center gap-4' : 'justify-between gap-1 sm:gap-4'} w-full min-w-0">
        ${displaySteps
          .map((stepKey, idx) => {
            const meta = STEP_META[stepKey] || { id: stepKey, shortLabel: stepKey, label: stepKey };
            const isCompleted = idx < currentIdx;
            const isCurrent = idx === currentIdx;
            const isLast = idx === displaySteps.length - 1;

            const circleClass = isCompleted
              ? 'bg-emerald-400 text-slate-950'
              : isCurrent
                ? 'bg-emerald-500/15 border-2 border-emerald-400 text-emerald-400 text-xs font-bold'
                : 'bg-slate-800 border border-slate-600 text-slate-400 text-xs font-semibold';

            const labelClass = isCompleted
              ? 'text-emerald-400 font-medium'
              : isCurrent
                ? 'text-emerald-400 font-semibold'
                : 'text-muted-accessible font-medium';

            const lineClass = isCompleted ? 'bg-emerald-400/60' : 'bg-slate-700/70';

            return `
              <li ${isCurrent ? 'aria-current="step"' : ''} class="flex items-start sm:items-center ${isCenteredCompact || isLast ? 'shrink-0' : 'flex-1 min-w-0'}">
                <div class="flex flex-col sm:flex-row items-center gap-1 sm:gap-2.5 shrink-0">
                  <span class="w-7 h-7 rounded-full ${circleClass} flex items-center justify-center shrink-0">
                    ${isCompleted ? renderCheckIcon('w-4 h-4') : idx + 1}
                  </span>
                  <span class="text-[11px] sm:text-sm ${labelClass} leading-tight text-center sm:text-left">
                    <span class="sm:hidden">${meta.shortLabel}</span>
                    <span class="hidden sm:inline">${meta.label}</span>
                  </span>
                </div>
                ${
                  isLast
                    ? ''
                    : `<div aria-hidden="true" class="h-[1.5px] ${isCenteredCompact ? 'w-16 sm:w-28' : 'flex-1 min-w-[12px]'} ${lineClass} rounded-full mt-3.5 sm:mt-0 mx-1.5 sm:mx-3"></div>`
                }
              </li>
            `;
          })
          .join('')}
      </ol>
    </nav>
  `;
}

function renderHeroSummaryStrip(steps) {
  if (steps.includes('profile')) return '';
  const displayName = wizardDraft.name.trim() || 'Little Hero';
  const matchedAvatar = KID_AVATARS.find((av) => av.url === wizardDraft.avatar);
  const avatarAlt = matchedAvatar ? matchedAvatar.label : `${displayName} avatar`;
  const avatarSrc = safeImageUrl(wizardDraft.avatar, KID_AVATARS[0].url);
  const tierInfo = !steps.includes('tier')
    ? LEARNING_TIERS.find((t) => t.id === wizardDraft.gameDifficulty)
    : null;

  return `
    <div class="flex justify-center mb-3 sm:mb-6 shrink-0">
      <div id="onboarding-hero-summary" class="inline-flex items-center gap-2.5 bg-slate-800/90 border border-slate-700/70 rounded-full pl-2 pr-1.5 py-0.5">
        <div class="w-7 h-7 rounded-full bg-sky-500/20 border border-sky-400/50 flex items-center justify-center overflow-hidden shrink-0">
          <img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(avatarAlt)}" class="w-full h-full object-cover" />
        </div>
        <span class="text-sm font-bold text-white tracking-wide">${escapeHtml(displayName)}</span>
        ${
          tierInfo
            ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/30">${escapeHtml(tierInfo.label)}</span>`
            : ''
        }
        <button
          id="onboarding-edit-hero-btn"
          type="button"
          class="min-h-[44px] px-3 rounded-full text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
        >
          Change
        </button>
      </div>
    </div>
  `;
}

function renderStep1HeroName(isEditingProfile) {
  const headline = isEditingProfile ? 'Update Hero Name & Avatar' : "Welcome! Let's Name Your Hero";
  const nextLabel = isEditingProfile ? 'Save & Continue' : 'Next: Learning Tier';

  return `
    <div class="text-center mb-6 shrink-0">
      <h2 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h2>
      <p class="text-sm text-slate-400 mt-2">
        Personalize your child's profile to get started. You can update this anytime in Profile (parent PIN required).
      </p>
    </div>

    <div class="flex flex-col gap-5 mb-6">
      <div class="flex flex-col gap-2 text-left">
        <label for="onboarding-hero-name-input" class="text-xs sm:text-sm font-semibold text-slate-200">
          Hero Name
        </label>
        <input
          id="onboarding-hero-name-input"
          type="text"
          maxlength="32"
          value="${escapeHtml(wizardDraft.name)}"
          placeholder="e.g. Maya or Leo"
          autocomplete="off"
          class="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-800/80 border-2 border-slate-700 focus:border-emerald-400 text-base font-bold text-white placeholder-muted-accessible transition-colors"
        />
      </div>

      <div class="flex flex-col gap-2 text-left">
        <span class="text-xs sm:text-sm font-semibold text-slate-200">
          Choose a Hero Avatar <span class="text-slate-400 font-normal">(optional)</span>
        </span>
        <div class="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2.5" role="group" aria-label="Preset hero avatars">
          ${KID_AVATARS.map((av) => {
            const isSelected = wizardDraft.avatar === av.url;
            return `
              <button
                type="button"
                data-onboarding-avatar="${escapeHtml(av.url)}"
                aria-label="${escapeHtml(av.label)}"
                aria-pressed="${isSelected}"
                class="onboarding-avatar-btn relative min-h-[56px] p-2 rounded-2xl border-2 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  isSelected
                    ? 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400/40'
                    : 'border-slate-700 bg-slate-800/60 hover:border-slate-500'
                }"
              >
                <img src="${escapeHtml(safeImageUrl(av.url, KID_AVATARS[0].url))}" alt="${escapeHtml(av.label)}" class="w-11 h-11 rounded-full object-cover" />
                ${
                  isSelected
                    ? `<span class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center">${renderCheckIcon('w-3 h-3')}</span>`
                    : ''
                }
              </button>
            `;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3 pt-5 border-t border-slate-800/80 shrink-0">
      ${
        isEditingProfile
          ? `
            <button
              id="onboarding-edit-cancel-btn"
              type="button"
              class="min-h-[44px] px-4 py-2.5 rounded-full text-sm font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 transition-colors cursor-pointer"
            >
              Back
            </button>
          `
          : `
            <button
              id="onboarding-skip-btn"
              type="button"
              class="min-h-[44px] px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer"
            >
              Skip for now
            </button>
          `
      }
      <button
        id="onboarding-next-btn"
        type="button"
        class="min-h-[44px] px-6 py-2.5 rounded-full text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer"
      >
        ${nextLabel}
      </button>
    </div>
  `;
}

function renderStep2LearningTier(steps) {
  const displayName = wizardDraft.name.trim() || 'Your Hero';
  const headline = wizardDraft.name.trim()
    ? `Tailor ${escapeHtml(displayName)}'s Learning & Habits`
    : 'Choose Your Learning Tier & Habits';
  const hasPreviousStep = steps.indexOf('tier') > 0;

  return `
    ${renderHeroSummaryStrip(steps)}

    <div class="text-center mb-3 sm:mb-5 shrink-0">
      <h2 id="onboarding-modal-headline" class="font-headline text-xl sm:text-3xl font-bold tracking-tight text-white leading-tight">
        ${headline}
      </h2>
      <p class="text-xs sm:text-sm text-slate-400 mt-1 sm:mt-1.5 leading-snug max-w-lg mx-auto">
        One quick setup for daily quests, reading level, and companion coaching.
        <span class="hidden sm:inline"> You can update these anytime in Profile (parent PIN required).</span>
      </p>
    </div>

    <div class="relative flex-1 min-h-0 flex flex-col mb-3 sm:mb-5">
      <div id="onboarding-step2-scroll" class="overflow-y-auto pr-1 flex-1 min-h-0 max-h-[54vh] pb-2">
        ${renderHeroPersonalizationPanel({
          idPrefix: 'onboarding-legacy',
          gameDifficulty: wizardDraft.gameDifficulty,
          readingLevel: wizardDraft.readingLevel,
          readingLevelCustomized: wizardDraft.readingLevelCustomized,
          focusHabits: wizardDraft.focusHabits,
          interests: wizardDraft.interests,
          showCustomInterestInput: wizardDraft.showCustomInterestInput,
          customInterestDraft: wizardDraft.customInterestDraft,
          showStarterQuestsPreview: false,
          layout: 'two-column',
          compactMobileTiers: true,
          tierDescriptionId: 'onboarding-tier-description'
        })}
      </div>
      <div
        id="onboarding-step2-scroll-fade"
        aria-hidden="true"
        class="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#0e1726] via-[#0e1726]/75 to-transparent transition-opacity duration-200 opacity-0"
      ></div>
    </div>

    <div class="flex items-center justify-between gap-2 pt-3 sm:pt-5 border-t border-slate-800/80 shrink-0">
      ${
        hasPreviousStep
          ? `
            <button
              id="onboarding-back-btn"
              type="button"
              class="min-h-[44px] px-4 py-2 sm:py-2.5 rounded-full text-sm font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-800 hover:text-white border border-slate-700/80 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Back
            </button>
          `
          : ''
      }
      <button
        id="onboarding-skip-btn"
        type="button"
        class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <span class="sm:hidden">Skip</span>
        <span class="hidden sm:inline">Skip for now</span>
      </button>
      <button
        id="onboarding-next-btn"
        type="button"
        class="min-h-[44px] px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <span class="sm:hidden">Next</span>
        <span class="hidden sm:inline">Next: Choose Companion</span>
      </button>
    </div>
  `;
}

function renderStep3StarterCompanion(steps) {
  const displayName = wizardDraft.name.trim() || 'Your Hero';
  const headline = wizardDraft.name.trim()
    ? `Choose ${escapeHtml(displayName)}'s First Companion`
    : 'Choose Your First Companion';
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(wizardDraft.selectedPetId)) || PETS_DATABASE[0];
  const visiblePets = getVisibleStarterPets({
    expanded: wizardDraft.showAllPets,
    selectedPetId: wizardDraft.selectedPetId
  });
  const remainingPetsCount = Math.max(0, PETS_DATABASE.length - STARTER_COMPANION_IDS.length);
  const hasPreviousStep = steps.indexOf('companion') > 0;

  return `
    ${renderHeroSummaryStrip(steps)}

    <div class="text-center mb-4 shrink-0">
      <h2 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h2>
      <p class="text-sm text-slate-400 mt-1.5">
        Pick a Stage 1 starter companion. They'll hatch and grow as you complete daily quests!
      </p>
    </div>

    <div id="onboarding-pets-scroll" class="overflow-y-auto pr-1 flex-1 min-h-0 max-h-[50vh] mb-4">
      <div id="onboarding-pets-grid" class="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3 pb-1" role="group" aria-label="Choose starter companion">
        ${visiblePets.map((pet) => {
          const isSelected = String(pet.id) === String(wizardDraft.selectedPetId);
          return `
            <button
              type="button"
              data-onboarding-pet-id="${escapeHtml(String(pet.id))}"
              aria-pressed="${isSelected}"
              class="onboarding-pet-card relative flex flex-col items-center text-center rounded-2xl p-3 sm:p-3.5 min-h-[124px] transition-all cursor-pointer ${
                isSelected
                  ? 'border-2 border-emerald-400 bg-emerald-500/12 ring-2 ring-emerald-400/30'
                  : 'border border-slate-700 bg-slate-800/60 hover:border-slate-500'
              }"
            >
              ${
                isSelected
                  ? `<span class="absolute top-2 right-2 w-5 h-5 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0">${renderCheckIcon('w-3 h-3')}</span>`
                  : ''
              }
              <div class="w-14 h-14 rounded-xl bg-slate-900/90 border border-slate-700 flex items-center justify-center p-1.5 mb-2 shrink-0 overflow-hidden">
                <img src="${escapeHtml(pet.avatar)}" alt="${escapeHtml(pet.name)}" class="w-full h-full object-contain" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
                <span class="hidden w-full h-full items-center justify-center text-2xl select-none">${escapeHtml(pet.emoji || DEFAULT_COMPANION_EMOJI)}</span>
              </div>
              <div class="text-xs sm:text-sm font-bold text-white leading-tight">${escapeHtml(pet.name)}</div>
              <div class="text-[10px] sm:text-[11px] font-medium mt-0.5 leading-tight ${isSelected ? 'text-emerald-300' : 'text-slate-400'}">${escapeHtml(pet.title)}</div>
            </button>
          `;
        }).join('')}
      </div>
      <div class="pt-3 pb-1">
        <button
          id="onboarding-toggle-all-pets-btn"
          type="button"
          aria-expanded="${wizardDraft.showAllPets ? 'true' : 'false'}"
          class="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-slate-700/80 bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <span>${wizardDraft.showAllPets
            ? `Show top ${STARTER_COMPANION_IDS.length} starters`
            : `See all ${PETS_DATABASE.length} companions (${remainingPetsCount} more)`
          }</span>
          ${renderIcon('expand_more', { className: `text-[18px] transition-transform ${wizardDraft.showAllPets ? 'rotate-180' : ''}` })}
        </button>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3 pt-5 border-t border-slate-800/80 shrink-0">
      ${
        hasPreviousStep
          ? `
            <button
              id="onboarding-back-btn"
              type="button"
              class="min-h-[44px] px-4 py-2.5 rounded-full text-sm font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-800 hover:text-white border border-slate-700/80 transition-colors cursor-pointer"
            >
              Back
            </button>
          `
          : `
            <button
              id="onboarding-skip-btn"
              type="button"
              class="min-h-[44px] px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer"
            >
              Skip for now
            </button>
          `
      }
      <button
        id="onboarding-complete-btn"
        type="button"
        class="min-h-[44px] px-6 py-2.5 rounded-full text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer"
      >
        Adopt ${escapeHtml(selectedPet?.shortName || selectedPet?.name || 'Companion')} & Start!
      </button>
    </div>
  `;
}

export function renderOnboardingWizardModal() {
  const state = store.getState();
  if (!isOnboardingWizardAllowedView(state.activeView)) return '';
  const hero = state.selectedHero;
  if (!hero || hero.hasCompletedOnboarding === true) return '';

  syncDraftWithHero(hero);
  const steps = getOnboardingWizardSteps(hero);
  const activeStepId = wizardDraft.stepId;

  return `
    <div id="onboarding-wizard-backdrop" class="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-fade-in">
      <div
        id="onboarding-wizard-modal"
        ${modalDialogAttrs('onboarding-wizard', 'onboarding-modal-headline')}
        data-onboarding-step="${escapeHtml(activeStepId)}"
        class="w-full ${activeStepId === 'tier' ? 'max-w-4xl' : 'max-w-[740px]'} max-h-[94vh] sm:max-h-[92vh] bg-[#0e1726] border border-emerald-400/25 rounded-3xl shadow-2xl shadow-black/75 p-4 sm:p-10 text-slate-100 flex flex-col overflow-hidden"
      >
        ${renderProgressBar(steps, activeStepId, wizardDraft.isEditingProfile)}
        ${activeStepId === 'profile' ? renderStep1HeroName(wizardDraft.isEditingProfile) : ''}
        ${activeStepId === 'tier' ? renderStep2LearningTier(steps) : ''}
        ${activeStepId === 'companion' ? renderStep3StarterCompanion(steps) : ''}
      </div>
    </div>
  `;
}

export function attachOnboardingWizardModalListeners() {
  const modal = document.getElementById('onboarding-wizard-modal');
  if (!modal) return;

  const step2Scroll = document.getElementById('onboarding-step2-scroll');
  const step2ScrollFade = document.getElementById('onboarding-step2-scroll-fade');
  if (step2Scroll && step2ScrollFade) {
    const syncStep2ScrollFade = () => {
      const remaining = step2Scroll.scrollHeight - step2Scroll.scrollTop - step2Scroll.clientHeight;
      const hasOverflowBelow = remaining > 6;
      step2ScrollFade.classList.toggle('opacity-100', hasOverflowBelow);
      step2ScrollFade.classList.toggle('opacity-0', !hasOverflowBelow);
    };
    syncStep2ScrollFade();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(syncStep2ScrollFade);
    }
    step2Scroll.addEventListener('scroll', syncStep2ScrollFade, { passive: true });
  }

  const hero = store.getState().selectedHero;
  const steps = getOnboardingWizardSteps(hero);

  const advanceStep = () => {
    wizardDraft.forcedStepForTest = false;
    if (wizardDraft.isEditingProfile) {
      wizardDraft.stepId = wizardDraft.returnStepId || steps[0] || 'tier';
      wizardDraft.isEditingProfile = false;
      wizardDraft.returnStepId = null;
      wizardDraft.profileSnapshot = null;
      return;
    }
    const idx = steps.indexOf(wizardDraft.stepId);
    if (idx !== -1 && idx + 1 < steps.length) {
      wizardDraft.stepId = steps[idx + 1];
    }
  };

  const nameInput = document.getElementById('onboarding-hero-name-input');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      wizardDraft.name = e.target.value;
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        wizardDraft.name = nameInput.value;
        advanceStep();
        Sound.click();
        store.notify();
      }
    });
  }

  const editHeroBtn = document.getElementById('onboarding-edit-hero-btn');
  if (editHeroBtn) {
    editHeroBtn.addEventListener('click', () => {
      wizardDraft.profileSnapshot = {
        name: wizardDraft.name,
        avatar: wizardDraft.avatar
      };
      wizardDraft.returnStepId = wizardDraft.stepId;
      wizardDraft.isEditingProfile = true;
      wizardDraft.stepId = 'profile';
      Sound.click();
      store.notify();
    });
  }

  const editCancelBtn = document.getElementById('onboarding-edit-cancel-btn');
  if (editCancelBtn) {
    editCancelBtn.addEventListener('click', () => {
      if (wizardDraft.profileSnapshot !== null) {
        wizardDraft.name = wizardDraft.profileSnapshot.name;
        wizardDraft.avatar = wizardDraft.profileSnapshot.avatar;
      }
      wizardDraft.profileSnapshot = null;
      wizardDraft.stepId = wizardDraft.returnStepId || steps[0] || 'tier';
      wizardDraft.isEditingProfile = false;
      wizardDraft.returnStepId = null;
      Sound.click();
      store.notify();
    });
  }

  document.querySelectorAll('.onboarding-avatar-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.getAttribute('data-onboarding-avatar');
      if (url) {
        wizardDraft.avatar = url;
        Sound.click();
        store.notify();
      }
    });
  });

  attachHeroPersonalizationPanelListeners({
    idPrefix: 'onboarding-legacy',
    draft: wizardDraft,
    onChange: () => store.notify()
  });

  document.querySelectorAll('.onboarding-pet-card').forEach((card) => {
    card.addEventListener('click', () => {
      const petId = card.getAttribute('data-onboarding-pet-id');
      if (petId) {
        wizardDraft.selectedPetId = String(petId);
        Sound.click();
        store.notify();
      }
    });
  });

  const toggleAllPetsBtn = document.getElementById('onboarding-toggle-all-pets-btn');
  if (toggleAllPetsBtn) {
    toggleAllPetsBtn.addEventListener('click', () => {
      wizardDraft.showAllPets = !wizardDraft.showAllPets;
      Sound.click();
      store.notify();
    });
  }

  const backBtn = document.getElementById('onboarding-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      const idx = steps.indexOf(wizardDraft.stepId);
      if (idx > 0) {
        wizardDraft.stepId = steps[idx - 1];
      }
      Sound.click();
      store.notify();
    });
  }

  const nextBtn = document.getElementById('onboarding-next-btn');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (nameInput) {
        wizardDraft.name = nameInput.value;
      }
      advanceStep();
      Sound.click();
      store.notify();
    });
  }

  const skipBtn = document.getElementById('onboarding-skip-btn');
  if (skipBtn) {
    skipBtn.addEventListener('click', () => {
      if (nameInput) {
        wizardDraft.name = nameInput.value;
      }
      const includeDifficulty =
        wizardDraft.stepId === 'tier' ||
        wizardDraft.stepId === 'companion' ||
        hero?.onboardingTierConfigured === true;
      Sound.click();
      store.skipOnboarding({
        name: wizardDraft.name,
        avatar: wizardDraft.avatar,
        gameDifficulty: includeDifficulty ? wizardDraft.gameDifficulty : undefined,
        readingLevel: includeDifficulty ? wizardDraft.readingLevel : undefined,
        focusHabits: wizardDraft.focusHabits.length ? [...wizardDraft.focusHabits] : undefined,
        interests: wizardDraft.interests.length ? [...wizardDraft.interests] : undefined
      });
      resetOnboardingWizardDraft();
    });
  }

  const completeBtn = document.getElementById('onboarding-complete-btn');
  if (completeBtn) {
    completeBtn.addEventListener('click', () => {
      const petId = String(wizardDraft.selectedPetId || PETS_DATABASE[0]?.id || '1');
      const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : PETS_DATABASE;
      const selectedPet = allPets.find((p) => String(p.id) === petId)
        || PETS_DATABASE.find((p) => String(p.id) === petId)
        || null;
      try {
        speakCompanion(getCompanionGreeting(selectedPet || petId), petId);
      } catch (err) {
        reportError(err, { service: 'OnboardingWizardModal', op: 'speakCompanionGreeting' });
      }
      store.completeOnboarding({
        name: wizardDraft.name,
        avatar: wizardDraft.avatar,
        gameDifficulty: wizardDraft.gameDifficulty,
        readingLevel: wizardDraft.readingLevel,
        focusHabits: [...wizardDraft.focusHabits],
        interests: [...wizardDraft.interests],
        petId
      });
      resetOnboardingWizardDraft();
    });
  }
}
