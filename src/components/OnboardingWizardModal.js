import { store, KID_AVATARS } from '../state/store.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { speakRex } from '../services/voiceService.js';
import { reportError } from '../services/telemetryService.js';
import { isOnboardingWizardAllowedView } from './onboardingWizardViews.js';
import {
  HERO_INTEREST_QUICK_PICKS,
  HERO_FOCUS_HABIT_OPTIONS,
  MAX_HERO_INTERESTS,
  MAX_HERO_FOCUS_HABITS,
  sanitizeInterests,
  sanitizeFocusHabits
} from '../../shared/heroPersonalization.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';

export { isOnboardingWizardAllowedView };

const LEARNING_TIERS = [
  {
    id: 'easy',
    label: 'Easy (Toddler 3-4)',
    shortLabel: 'Easy',
    ageRange: '3-4',
    description: 'Turns on Rex Spoken Voice Guide and Letter Sounds.'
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
  name: '',
  avatar: KID_AVATARS[0].url,
  gameDifficulty: 'easy',
  interests: [],
  focusHabits: [],
  selectedPetId: String(PETS_DATABASE[0]?.id || '1')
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
    wizardDraft.name = hero.name && hero.name !== 'Little Hero' ? hero.name : '';
    wizardDraft.avatar = hero.avatar || KID_AVATARS[0].url;
    // Keep the hero's current tier (medium is the addHero/initNewHousehold default); only unknown values start at easy.
    wizardDraft.gameDifficulty = ['easy', 'medium', 'hard'].includes(hero.gameDifficulty)
      ? hero.gameDifficulty
      : 'easy';
    wizardDraft.interests = sanitizeInterests(hero.interests);
    wizardDraft.focusHabits = sanitizeFocusHabits(hero.focusHabits);
    wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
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
  wizardDraft.name = '';
  wizardDraft.avatar = KID_AVATARS[0].url;
  wizardDraft.gameDifficulty = 'easy';
  wizardDraft.interests = [];
  wizardDraft.focusHabits = [];
  wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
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
                : 'text-slate-400 font-medium';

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
        Personalize your child's profile to get started. You can change this anytime in Profile.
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
          placeholder="e.g. Maya or Leo (defaults to Little Hero)"
          autocomplete="off"
          class="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-800/80 border-2 border-slate-700 focus:border-emerald-400 text-base font-bold text-white placeholder:text-slate-500 transition-colors"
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
    ? `Choose ${escapeHtml(displayName)}'s Learning Tier`
    : 'Choose Your Learning Tier';
  const selectedTier = LEARNING_TIERS.find((t) => t.id === wizardDraft.gameDifficulty) || LEARNING_TIERS[0];
  const hasPreviousStep = steps.indexOf('tier') > 0;

  return `
    ${renderHeroSummaryStrip(steps)}

    <div class="text-center mb-3 sm:mb-5 shrink-0">
      <h2 id="onboarding-modal-headline" class="font-headline text-xl sm:text-3xl font-bold tracking-tight text-white leading-tight">
        ${headline}
      </h2>
      <p class="text-xs sm:text-sm text-slate-400 mt-1 sm:mt-1.5 leading-snug max-w-lg mx-auto">
        Pick a tier, plus optional interests and focus habits.
        <span class="hidden sm:inline"> You can change these anytime in Profile.</span>
      </p>
    </div>

    <div class="relative flex-1 min-h-0 flex flex-col mb-3 sm:mb-5">
      <div id="onboarding-step2-scroll" class="overflow-y-auto pr-1 flex-1 min-h-0 flex flex-col gap-3 sm:gap-5 pb-2">
        <div>
          <div class="grid grid-cols-3 gap-2 sm:gap-4" id="onboarding-tier-cards">
            ${LEARNING_TIERS.map((tier) => {
              const isSelected = wizardDraft.gameDifficulty === tier.id;
              return `
                <button
                  type="button"
                  data-onboarding-tier="${tier.id}"
                  aria-pressed="${isSelected}"
                  class="onboarding-tier-card relative flex flex-col items-center justify-center sm:items-start sm:justify-start text-center sm:text-left rounded-2xl py-2.5 px-2 sm:p-5 min-h-[64px] sm:min-h-[120px] transition-all duration-150 focus-visible:ring-2 focus-visible:ring-emerald-400/60 cursor-pointer ${
                    isSelected
                      ? 'border-2 border-emerald-400 bg-emerald-500/10 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
                      : 'border border-slate-700/80 bg-slate-800/70 hover:border-slate-500'
                  }"
                >
                  <span class="absolute top-1.5 right-1.5 sm:top-3.5 sm:right-3.5 w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-emerald-400 text-slate-950 items-center justify-center ${
                    isSelected ? 'flex' : 'hidden'
                  }">
                    ${renderCheckIcon('w-2.5 h-2.5 sm:w-3.5 sm:h-3.5')}
                  </span>
                  <div class="sm:hidden flex flex-col items-center">
                    <span class="text-sm font-bold ${isSelected ? 'text-white' : 'text-slate-200'}">${tier.shortLabel}</span>
                    <span class="text-[11px] mt-0.5 ${isSelected ? 'text-emerald-300 font-semibold' : 'text-slate-400'}">${tier.ageRange}</span>
                  </div>
                  <div class="hidden sm:block text-base font-bold text-white pr-6">${tier.label}</div>
                  <p class="hidden sm:block text-xs leading-relaxed ${isSelected ? 'text-slate-300' : 'text-slate-400'} mt-2">
                    ${tier.description}
                  </p>
                </button>
              `;
            }).join('')}
          </div>
          <p id="onboarding-tier-description" class="sm:hidden mt-1.5 text-center text-xs text-slate-400 leading-snug">
            ${escapeHtml(selectedTier.description)}
          </p>
        </div>

        <!-- Optional Adventure Interests Quick Picks -->
        <div class="rounded-2xl bg-slate-950/50 border border-slate-800 p-3 sm:p-4 flex flex-col gap-2 sm:gap-2.5" id="onboarding-interests-section">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-teal-300">
              Adventure Interests <span class="text-slate-400 font-normal normal-case">(optional)</span>
            </span>
            <span class="text-[11px] font-semibold text-slate-400">${wizardDraft.interests.length}/${MAX_HERO_INTERESTS}</span>
          </div>
          <div class="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="Optional adventure interests">
            ${HERO_INTEREST_QUICK_PICKS.map((interest) => {
              const isSelected = wizardDraft.interests.some((i) => i.toLowerCase() === interest.toLowerCase());
              return `
                <button
                  type="button"
                  data-onboarding-interest="${escapeHtml(interest)}"
                  aria-pressed="${isSelected}"
                  class="onboarding-interest-chip min-h-[44px] px-3 sm:px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-teal-500/20 border-teal-400 text-teal-200'
                      : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:border-teal-400/50 hover:text-white'
                  }"
                >
                  ${escapeHtml(interest)}${isSelected ? ' ✓' : ''}
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Optional Focus Habits Quick Picks -->
        <div class="rounded-2xl bg-slate-950/50 border border-slate-800 p-3 sm:p-4 flex flex-col gap-2 sm:gap-2.5" id="onboarding-habits-section">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-amber-300">
              Focus Habits <span class="text-slate-400 font-normal normal-case">(optional)</span>
            </span>
            <span class="text-[11px] font-semibold text-slate-400">${wizardDraft.focusHabits.length}/${MAX_HERO_FOCUS_HABITS}</span>
          </div>
          <div class="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="Optional focus habits">
            ${HERO_FOCUS_HABIT_OPTIONS.map((habit) => {
              const isSelected = wizardDraft.focusHabits.includes(habit.id);
              return `
                <button
                  type="button"
                  data-onboarding-habit="${escapeHtml(habit.id)}"
                  aria-pressed="${isSelected}"
                  class="onboarding-habit-chip min-h-[44px] px-3 sm:px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:border-emerald-400/50 hover:text-white'
                  }"
                >
                  <span aria-hidden="true">${habit.emoji}</span>
                  <span>${escapeHtml(habit.label)}</span>
                  ${isSelected ? '<span>✓</span>' : ''}
                </button>
              `;
            }).join('')}
          </div>
        </div>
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
        class="min-h-[44px] px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap shrink-0"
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

    <div id="onboarding-pets-scroll" class="overflow-y-auto pr-1 flex-1 min-h-0 max-h-[46vh] mb-5">
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pb-1">
        ${PETS_DATABASE.map((pet) => {
          const isSelected = String(pet.id) === String(wizardDraft.selectedPetId);
          return `
            <button
              type="button"
              data-onboarding-pet-id="${escapeHtml(String(pet.id))}"
              aria-pressed="${isSelected}"
              class="onboarding-pet-card relative text-left rounded-2xl p-3.5 min-h-[120px] flex flex-col gap-2 transition-all cursor-pointer ${
                isSelected
                  ? 'border-2 border-emerald-400 bg-emerald-500/12 ring-2 ring-emerald-400/30'
                  : 'border border-slate-700 bg-slate-800/60 hover:border-slate-500'
              }"
            >
              <div class="flex items-center justify-between gap-2 w-full">
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 whitespace-nowrap shrink-0">
                  Stage 1
                </span>
                ${
                  isSelected
                    ? `<span class="w-5 h-5 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0">${renderCheckIcon('w-3 h-3')}</span>`
                    : `<span class="text-[10px] font-semibold text-amber-300 truncate">${escapeHtml(pet.element)}</span>`
                }
              </div>
              <div class="flex items-center gap-3">
                <div class="w-14 h-14 rounded-xl bg-slate-900/90 border border-slate-700 flex items-center justify-center p-1.5 shrink-0">
                  <img src="${escapeHtml(pet.avatar)}" alt="${escapeHtml(pet.name)}" class="w-full h-full object-contain" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
                  <span class="hidden w-full h-full items-center justify-center text-2xl select-none">${escapeHtml(pet.emoji || '🦖')}</span>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-bold text-white truncate">${escapeHtml(pet.name)}</div>
                  <div class="text-[11px] font-semibold text-amber-300/90 truncate">${escapeHtml(pet.title)}</div>
                </div>
              </div>
            </button>
          `;
        }).join('')}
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
        class="w-full max-w-[740px] max-h-[94vh] sm:max-h-[92vh] bg-[#0e1726] border border-emerald-400/25 rounded-3xl shadow-2xl shadow-black/75 p-4 sm:p-10 text-slate-100 flex flex-col overflow-hidden"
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

  document.querySelectorAll('.onboarding-tier-card').forEach((card) => {
    card.addEventListener('click', () => {
      const tier = card.getAttribute('data-onboarding-tier');
      if (tier && ['easy', 'medium', 'hard'].includes(tier)) {
        wizardDraft.gameDifficulty = tier;
        Sound.click();
        store.notify();
      }
    });
  });

  document.querySelectorAll('.onboarding-interest-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const interest = chip.getAttribute('data-onboarding-interest');
      if (!interest) return;
      const exists = wizardDraft.interests.some((i) => i.toLowerCase() === interest.toLowerCase());
      if (exists) {
        wizardDraft.interests = wizardDraft.interests.filter((i) => i.toLowerCase() !== interest.toLowerCase());
      } else {
        wizardDraft.interests = sanitizeInterests([...wizardDraft.interests, interest]);
      }
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.onboarding-habit-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const slug = chip.getAttribute('data-onboarding-habit');
      if (!slug) return;
      if (wizardDraft.focusHabits.includes(slug)) {
        wizardDraft.focusHabits = wizardDraft.focusHabits.filter((h) => h !== slug);
      } else {
        wizardDraft.focusHabits = sanitizeFocusHabits([...wizardDraft.focusHabits, slug]);
      }
      Sound.click();
      store.notify();
    });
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
        interests: wizardDraft.interests.length ? [...wizardDraft.interests] : undefined,
        focusHabits: wizardDraft.focusHabits.length ? [...wizardDraft.focusHabits] : undefined
      });
      resetOnboardingWizardDraft();
    });
  }

  const completeBtn = document.getElementById('onboarding-complete-btn');
  if (completeBtn) {
    completeBtn.addEventListener('click', () => {
      const petId = String(wizardDraft.selectedPetId || PETS_DATABASE[0]?.id || '1');
      if (petId === '1' || petId === '2') {
        try {
          speakRex("Rawr! I am Rex the Dino! Let's go on an adventure!");
        } catch (err) {
          reportError(err, { service: 'OnboardingWizardModal', op: 'speakRexGreeting' });
        }
      }
      store.completeOnboarding({
        name: wizardDraft.name,
        avatar: wizardDraft.avatar,
        gameDifficulty: wizardDraft.gameDifficulty,
        interests: [...wizardDraft.interests],
        focusHabits: [...wizardDraft.focusHabits],
        petId
      });
      resetOnboardingWizardDraft();
    });
  }
}
