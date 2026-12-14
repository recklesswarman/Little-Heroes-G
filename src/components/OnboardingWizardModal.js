import { store, KID_AVATARS } from '../state/store.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { speakRex } from '../services/voiceService.js';
import {
  READING_LEVEL_OPTIONS,
  HERO_FOCUS_HABIT_OPTIONS,
  HERO_INTEREST_PRESETS,
  MAX_HERO_FOCUS_HABITS,
  MAX_HERO_INTERESTS,
  MAX_HERO_INTEREST_LENGTH,
  mapDifficultyToReadingLevel,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  sanitizeInterests,
  sanitizeInterestTag
} from '../../shared/heroPersonalization.js';

const LEARNING_TIERS = [
  {
    id: 'easy',
    label: 'Easy (Toddler 3-4)',
    description: 'Turns on Rex Spoken Voice Guide and Letter Sounds.'
  },
  {
    id: 'medium',
    label: 'Medium (5-6)',
    description: 'Balanced daily quests and phonics practice.'
  },
  {
    id: 'hard',
    label: 'Hard (7-9)',
    description: 'Independent reading and advanced math challenges.'
  }
];

const TOTAL_WIZARD_STEPS = 4;

const wizardDraft = {
  heroId: null,
  step: 1,
  name: '',
  avatar: KID_AVATARS[0].url,
  gameDifficulty: 'easy',
  readingLevel: 'pre_reader',
  readingLevelCustomized: false,
  showReadingOverride: false,
  focusHabits: [],
  interests: [],
  selectedPetId: String(PETS_DATABASE[0]?.id || '1')
};

function syncDraftWithHero(hero) {
  if (!hero) return;
  if (wizardDraft.heroId !== hero.id) {
    wizardDraft.heroId = hero.id;
    wizardDraft.step = 1;
    wizardDraft.name = hero.name && hero.name !== 'Little Hero' ? hero.name : '';
    wizardDraft.avatar = hero.avatar || KID_AVATARS[0].url;
    // Keep the hero's current tier (medium is the addHero default); only unknown values start at easy.
    wizardDraft.gameDifficulty = ['easy', 'medium', 'hard'].includes(hero.gameDifficulty)
      ? hero.gameDifficulty
      : 'easy';
    const mappedReading = mapDifficultyToReadingLevel(wizardDraft.gameDifficulty);
    wizardDraft.readingLevelCustomized = Boolean(hero.readingLevelCustomized);
    wizardDraft.readingLevel = wizardDraft.readingLevelCustomized
      ? sanitizeReadingLevel(hero.readingLevel, mappedReading)
      : mappedReading;
    wizardDraft.showReadingOverride = false;
    wizardDraft.focusHabits = sanitizeFocusHabits(hero.focusHabits);
    wizardDraft.interests = sanitizeInterests(hero.interests);
    wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
  }
}

export function resetOnboardingWizardDraft() {
  wizardDraft.heroId = null;
  wizardDraft.step = 1;
  wizardDraft.name = '';
  wizardDraft.avatar = KID_AVATARS[0].url;
  wizardDraft.gameDifficulty = 'easy';
  wizardDraft.readingLevel = 'pre_reader';
  wizardDraft.readingLevelCustomized = false;
  wizardDraft.showReadingOverride = false;
  wizardDraft.focusHabits = [];
  wizardDraft.interests = [];
  wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
}

export function setOnboardingWizardStepForTest(step) {
  wizardDraft.step = Math.max(1, Math.min(TOTAL_WIZARD_STEPS, Number(step) || 1));
}

export function getOnboardingWizardDraftSnapshot() {
  return {
    ...wizardDraft,
    focusHabits: [...wizardDraft.focusHabits],
    interests: [...wizardDraft.interests]
  };
}

function renderCheckIcon(sizeClass = 'w-4 h-4') {
  return `
    <svg aria-hidden="true" class="${sizeClass}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"></path>
    </svg>
  `;
}

function renderProgressBar(currentStep) {
  const steps = [
    { num: 1, label: 'Hero Name' },
    { num: 2, label: 'Learning Tier' },
    { num: 3, label: 'Habits & Interests' },
    { num: 4, label: 'First Companion' }
  ];

  return `
    <nav aria-label="Setup Progress" class="mb-6 shrink-0">
      <ol class="grid grid-cols-4 gap-2 items-start">
        ${steps
          .map((s, idx) => {
            const isCompleted = s.num < currentStep;
            const isCurrent = s.num === currentStep;
            const isLast = idx === steps.length - 1;

            const circleClass = isCompleted
              ? 'bg-emerald-500 text-slate-950'
              : isCurrent
                ? 'bg-slate-800 border-2 border-emerald-400 text-emerald-300 text-xs font-bold'
                : 'bg-slate-800/80 border border-slate-700 text-slate-400 text-xs font-semibold';

            const labelClass = isCompleted
              ? 'text-emerald-400 font-semibold'
              : isCurrent
                ? 'text-white font-bold'
                : 'text-slate-400 font-medium';

            const lineClass = isCompleted ? 'bg-emerald-500' : 'bg-slate-700';

            return `
              <li ${isCurrent ? 'aria-current="step"' : ''} class="flex flex-col items-center text-center gap-1.5 relative">
                <span class="w-8 h-8 rounded-full ${circleClass} flex items-center justify-center shrink-0 z-10">
                  ${isCompleted ? renderCheckIcon('w-4 h-4') : s.num}
                </span>
                <span class="text-[11px] sm:text-xs ${labelClass} leading-tight">${s.label}</span>
                ${
                  isLast
                    ? ''
                    : `<div aria-hidden="true" class="hidden sm:block absolute top-4 left-[calc(50%+16px)] w-[calc(100%-32px)] h-[2px] ${lineClass}"></div>`
                }
              </li>
            `;
          })
          .join('')}
      </ol>
    </nav>
  `;
}

function renderStep1HeroName() {
  return `
    <div class="text-center mb-6 shrink-0">
      <h1 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        Welcome! Let's Name Your Hero
      </h1>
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
        <div class="grid grid-cols-3 sm:grid-cols-6 gap-2.5" role="group" aria-label="Preset hero avatars">
          ${KID_AVATARS.slice(0, 6)
            .map((av) => {
              const isSelected = wizardDraft.avatar === av.url;
              return `
                <button
                  type="button"
                  data-onboarding-avatar="${escapeHtml(av.url)}"
                  aria-label="${escapeHtml(av.label)}"
                  aria-pressed="${isSelected}"
                  class="onboarding-avatar-btn relative min-h-[56px] p-2 rounded-2xl border-2 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/15 ring-2 ring-emerald-400/40'
                      : 'border-slate-700 bg-slate-800/60 hover:border-slate-500'
                  }"
                >
                  <img src="${escapeHtml(safeImageUrl(av.url, KID_AVATARS[0].url))}" alt="${escapeHtml(av.label)}" class="w-11 h-11 rounded-full object-cover" />
                  ${
                    isSelected
                      ? `<span class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center">${renderCheckIcon('w-3 h-3')}</span>`
                      : ''
                  }
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3 pt-4 border-t border-slate-800 shrink-0">
      <button
        id="onboarding-skip-btn"
        type="button"
        class="min-h-[44px] px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer"
      >
        Skip for now
      </button>
      <button
        id="onboarding-next-btn"
        type="button"
        class="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer"
      >
        Next: Learning Tier
      </button>
    </div>
  `;
}

function renderStep2LearningTier() {
  const displayName = wizardDraft.name.trim() || 'Your Hero';
  const headline = wizardDraft.name.trim()
    ? `Choose ${escapeHtml(displayName)}'s Learning Tier`
    : 'Choose Your Learning Tier';

  const mappedLevel = mapDifficultyToReadingLevel(wizardDraft.gameDifficulty);
  const activeReadingLevel = sanitizeReadingLevel(wizardDraft.readingLevel, mappedLevel);
  const activeReadingMeta =
    READING_LEVEL_OPTIONS.find((opt) => opt.id === activeReadingLevel) || READING_LEVEL_OPTIONS[1];
  const isCustomReading = wizardDraft.readingLevelCustomized && activeReadingLevel !== mappedLevel;

  return `
    <div class="text-center mb-6 shrink-0">
      <h1 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h1>
      <p class="text-sm text-slate-400 mt-2">
        Pick the best fit for your child. Reading level matches automatically, and you can adjust it anytime.
      </p>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5" id="onboarding-tier-cards">
      ${LEARNING_TIERS.map((tier) => {
        const isSelected = wizardDraft.gameDifficulty === tier.id;
        return `
          <button
            type="button"
            data-onboarding-tier="${tier.id}"
            aria-pressed="${isSelected}"
            class="onboarding-tier-card relative text-left rounded-2xl p-5 min-h-[112px] transition-all duration-150 focus-visible:ring-2 focus-visible:ring-emerald-400/60 cursor-pointer ${
              isSelected
                ? 'border-2 border-emerald-500 bg-emerald-500/10'
                : 'border border-slate-700 bg-slate-800/60 hover:border-slate-600'
            }"
          >
            <span class="absolute top-3.5 right-3.5 w-6 h-6 rounded-full bg-emerald-500 text-slate-950 items-center justify-center ${
              isSelected ? 'flex' : 'hidden'
            }">
              ${renderCheckIcon('w-3.5 h-3.5')}
            </span>
            <div class="text-base font-bold text-white pr-7">${tier.label}</div>
            <p class="text-xs sm:text-sm ${isSelected ? 'text-slate-300' : 'text-slate-400'} mt-2 leading-relaxed">
              ${tier.description}
            </p>
          </button>
        `;
      }).join('')}
    </div>

    <!-- Auto-Mapped Reading Level Strip with Inline Override Toggle -->
    <div id="onboarding-reading-level-bar" class="rounded-xl bg-slate-800/70 border border-cyan-400/30 p-3.5 sm:p-4 mb-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="material-symbols-outlined text-cyan-400 text-[20px] shrink-0" aria-hidden="true">menu_book</span>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs sm:text-sm font-bold text-white">
                Reading Level: <span id="onboarding-reading-level-label" class="text-cyan-300">${escapeHtml(activeReadingMeta.label)}</span>
              </span>
              <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${
                isCustomReading
                  ? 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              }">
                ${isCustomReading ? 'Custom' : 'Auto-matched'}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">${escapeHtml(activeReadingMeta.shortDesc)} — tunes Rex's voice and story prompts.</p>
          </div>
        </div>
        <button
          id="onboarding-reading-override-toggle"
          type="button"
          aria-expanded="${wizardDraft.showReadingOverride}"
          class="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold text-cyan-300 bg-cyan-400/10 hover:bg-cyan-400/20 border border-cyan-400/30 transition-colors cursor-pointer shrink-0"
        >
          ${wizardDraft.showReadingOverride ? 'Hide options' : 'Change reading level'}
        </button>
      </div>

      ${
        wizardDraft.showReadingOverride
          ? `
        <div id="onboarding-reading-override-panel" class="mt-3 pt-3 border-t border-slate-700/80">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2" role="group" aria-label="Reading Level Options">
            ${READING_LEVEL_OPTIONS.map((lvl) => {
              const isSelected = activeReadingLevel === lvl.id;
              return `
                <button
                  type="button"
                  data-onboarding-reading-level="${lvl.id}"
                  aria-pressed="${isSelected}"
                  class="onboarding-reading-level-btn text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-400/15 border-cyan-400 text-white'
                      : 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-cyan-400/50'
                  }"
                >
                  <div class="flex items-center justify-between gap-1">
                    <span class="text-xs font-bold ${isSelected ? 'text-cyan-300' : 'text-white'}">${escapeHtml(lvl.label)}</span>
                    ${isSelected ? `<span class="text-cyan-300 text-xs font-bold">✓</span>` : ''}
                  </div>
                  <div class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(lvl.shortDesc)}</div>
                </button>
              `;
            }).join('')}
          </div>
          ${
            wizardDraft.readingLevelCustomized
              ? `
            <div class="mt-2 flex justify-end">
              <button
                id="onboarding-reading-reset-btn"
                type="button"
                class="text-[11px] font-semibold text-slate-400 hover:text-emerald-300 underline underline-offset-2 cursor-pointer"
              >
                Reset to tier auto-match
              </button>
            </div>
          `
              : ''
          }
        </div>
      `
          : ''
      }
    </div>

    <div class="flex items-center justify-between gap-2 pt-4 border-t border-slate-800 shrink-0">
      <button
        id="onboarding-back-btn"
        type="button"
        class="min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium text-slate-400 bg-slate-800/80 hover:bg-slate-800 hover:text-slate-200 border border-slate-700/80 transition-colors cursor-pointer"
      >
        Back
      </button>
      <button
        id="onboarding-skip-btn"
        type="button"
        class="min-h-[44px] px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer"
      >
        Skip for now
      </button>
      <button
        id="onboarding-next-btn"
        type="button"
        class="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer"
      >
        Next: Habits & Interests
      </button>
    </div>
  `;
}

function renderStep3HabitsAndInterests() {
  const rawName = wizardDraft.name.trim();
  const displayName = rawName || 'Your Hero';
  const headline = rawName
    ? `Personalize ${escapeHtml(rawName)}'s Adventure`
    : 'Personalize Your Adventure';
  const subtitleTarget = rawName ? escapeHtml(rawName) : 'your hero';
  const questTarget = rawName ? `${escapeHtml(rawName)}'s` : 'your hero\'s';

  const selectedHabits = sanitizeFocusHabits(wizardDraft.focusHabits);
  const selectedInterests = sanitizeInterests(wizardDraft.interests);
  const selectedInterestKeys = new Set(selectedInterests.map((item) => item.toLowerCase()));
  const presetKeys = new Set(HERO_INTEREST_PRESETS.map((p) => p.label.toLowerCase()));
  const customInterests = selectedInterests.filter((item) => !presetKeys.has(item.toLowerCase()));
  const atInterestCap = selectedInterests.length >= MAX_HERO_INTERESTS;

  return `
    <div class="text-center mb-5 shrink-0">
      <h1 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h1>
      <p class="text-sm text-slate-400 mt-1.5">
        Pick daily focus habits and favorite themes so Rex coaches ${subtitleTarget} at the right pace.
      </p>
    </div>

    <div class="overflow-y-auto pr-1 flex-1 min-h-0 space-y-5 mb-5">
      <!-- Section 1: Daily Focus Habits -->
      <section aria-labelledby="onboarding-habits-heading">
        <div class="flex items-center justify-between mb-2.5">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-amber-400 text-[20px]" aria-hidden="true">star</span>
            <h2 id="onboarding-habits-heading" class="text-base font-bold text-white">Daily Focus Habits</h2>
          </div>
          <span
            id="onboarding-habits-counter"
            class="text-xs font-bold text-emerald-300 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/25"
          >
            ${selectedHabits.length}/${MAX_HERO_FOCUS_HABITS} selected
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5" id="onboarding-habits-grid">
          ${HERO_FOCUS_HABIT_OPTIONS.map((opt) => {
            const isSelected = selectedHabits.includes(opt.id);
            return `
              <button
                type="button"
                data-onboarding-habit="${opt.id}"
                aria-pressed="${isSelected}"
                class="onboarding-habit-btn flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl transition-all duration-150 active:scale-95 cursor-pointer ${
                  isSelected
                    ? 'bg-slate-800/90 border-2 border-emerald-400 text-white shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                    : 'bg-slate-900/70 border border-slate-700/90 text-slate-300 hover:border-slate-500 hover:text-white'
                }"
              >
                <span class="flex items-center gap-2 min-w-0">
                  <span aria-hidden="true" class="text-lg shrink-0">${opt.emoji}</span>
                  <span class="text-sm font-bold truncate">${escapeHtml(opt.label)}</span>
                </span>
                <span class="w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                  isSelected
                    ? 'bg-emerald-500 text-slate-950'
                    : 'border-2 border-slate-600'
                }">
                  ${isSelected ? renderCheckIcon('w-3.5 h-3.5') : ''}
                </span>
              </button>
            `;
          }).join('')}
        </div>

        <p class="text-xs sm:text-sm text-slate-400 mt-2 flex items-center gap-1.5">
          <span class="material-symbols-outlined text-amber-400 text-[16px]" aria-hidden="true">bolt</span>
          <span>Creates ${questTarget} starter daily quests.</span>
        </p>
      </section>

      <!-- Section 2: Adventure Interests -->
      <section aria-labelledby="onboarding-interests-heading">
        <div class="flex items-center justify-between mb-2.5">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-cyan-400 text-[20px]" aria-hidden="true">explore</span>
            <h2 id="onboarding-interests-heading" class="text-base font-bold text-white">Adventure Interests</h2>
          </div>
          <span
            id="onboarding-interests-counter"
            class="text-xs font-bold text-cyan-300 bg-cyan-400/10 px-2.5 py-1 rounded-full border border-cyan-400/30"
          >
            ${selectedInterests.length}/${MAX_HERO_INTERESTS}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 mb-3" id="onboarding-interests-list">
          ${HERO_INTEREST_PRESETS.map((preset) => {
            const isSelected = selectedInterestKeys.has(preset.label.toLowerCase());
            return `
              <button
                type="button"
                data-onboarding-interest="${escapeHtml(preset.label)}"
                aria-pressed="${isSelected}"
                class="onboarding-interest-chip px-3.5 py-2 rounded-full text-sm font-bold flex items-center gap-1.5 transition-all duration-150 active:scale-95 cursor-pointer ${
                  isSelected
                    ? 'bg-cyan-400/15 border border-cyan-400 text-cyan-300'
                    : 'bg-slate-900/70 border border-slate-700/90 text-slate-300 hover:border-cyan-400/50 hover:text-white'
                }"
              >
                <span aria-hidden="true">${preset.emoji}</span>
                <span>${escapeHtml(preset.label)}</span>
              </button>
            `;
          }).join('')}
          ${customInterests
            .map(
              (customTag) => `
              <button
                type="button"
                data-onboarding-interest="${escapeHtml(customTag)}"
                aria-pressed="true"
                class="onboarding-interest-chip px-3.5 py-2 rounded-full text-sm font-bold flex items-center gap-1.5 transition-all duration-150 active:scale-95 cursor-pointer bg-cyan-400/15 border border-cyan-400 text-cyan-300"
              >
                <span aria-hidden="true">✨</span>
                <span>${escapeHtml(customTag)}</span>
                <span aria-hidden="true" class="text-xs opacity-80 ml-0.5">×</span>
              </button>
            `
            )
            .join('')}
        </div>

        <form id="onboarding-custom-interest-form" class="flex items-center gap-2 max-w-sm">
          <label for="onboarding-custom-interest-input" class="sr-only">Add custom adventure interest</label>
          <input
            id="onboarding-custom-interest-input"
            type="text"
            aria-label="Add custom adventure interest"
            maxlength="${MAX_HERO_INTEREST_LENGTH}"
            placeholder="${atInterestCap ? 'Maximum 8 interests reached' : '+ Add custom interest'}"
            ${atInterestCap ? 'disabled' : ''}
            autocomplete="off"
            class="flex-1 bg-slate-950/80 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400 disabled:opacity-50"
          />
          <button
            id="onboarding-add-interest-btn"
            type="submit"
            ${atInterestCap ? 'disabled' : ''}
            class="min-h-[38px] px-4 py-2 rounded-lg bg-slate-800 border border-cyan-400 text-sm font-bold text-white hover:bg-cyan-400/15 transition-colors active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Add
          </button>
        </form>
      </section>
    </div>

    <div class="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-4 border-t border-slate-800 shrink-0">
      <button
        id="onboarding-back-btn"
        type="button"
        class="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-300 bg-slate-800/80 hover:bg-slate-800 hover:text-white border border-slate-700/80 transition-colors cursor-pointer"
      >
        Back
      </button>
      <button
        id="onboarding-skip-btn"
        type="button"
        class="min-h-[44px] px-3 py-2 text-xs sm:text-sm text-slate-400 hover:text-slate-200 underline underline-offset-4 transition-colors cursor-pointer"
      >
        Skip for now
      </button>
      <button
        id="onboarding-next-btn"
        type="button"
        class="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
      >
        <span>Next: Choose Companion</span>
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
      </button>
    </div>
  `;
}

function renderStep4StarterCompanion() {
  const displayName = wizardDraft.name.trim() || 'Your Hero';
  const headline = wizardDraft.name.trim()
    ? `Choose ${escapeHtml(displayName)}'s First Companion`
    : 'Choose Your First Companion';
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(wizardDraft.selectedPetId)) || PETS_DATABASE[0];

  return `
    <div class="text-center mb-4 shrink-0">
      <h1 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h1>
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
                  ? 'border-2 border-emerald-500 bg-emerald-500/12 ring-2 ring-emerald-400/30'
                  : 'border border-slate-700 bg-slate-800/60 hover:border-slate-500'
              }"
            >
              <div class="flex items-center justify-between gap-2 w-full">
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 whitespace-nowrap shrink-0">
                  Stage 1
                </span>
                ${
                  isSelected
                    ? `<span class="w-5 h-5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">${renderCheckIcon('w-3 h-3')}</span>`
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

    <div class="flex items-center justify-between gap-3 pt-4 border-t border-slate-800 shrink-0">
      <button
        id="onboarding-back-btn"
        type="button"
        class="min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium text-slate-400 bg-slate-800/80 hover:bg-slate-800 hover:text-slate-200 border border-slate-700/80 transition-colors cursor-pointer"
      >
        Back
      </button>
      <button
        id="onboarding-complete-btn"
        type="button"
        class="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 shadow-lg shadow-emerald-500/20 transition-colors cursor-pointer"
      >
        Adopt ${escapeHtml(selectedPet?.shortName || selectedPet?.name || 'Companion')} & Start!
      </button>
    </div>
  `;
}

export function renderOnboardingWizardModal() {
  const state = store.getState();
  const hero = state.selectedHero;
  if (!hero || hero.hasCompletedOnboarding === true) return '';

  syncDraftWithHero(hero);

  return `
    <div id="onboarding-wizard-backdrop" class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-fade-in">
      <div
        id="onboarding-wizard-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-modal-headline"
        class="w-full max-w-[820px] max-h-[92vh] bg-slate-900 border border-emerald-500/30 rounded-2xl shadow-2xl shadow-black/60 p-6 sm:p-8 text-slate-100 flex flex-col overflow-hidden"
      >
        ${renderProgressBar(wizardDraft.step)}
        ${wizardDraft.step === 1 ? renderStep1HeroName() : ''}
        ${wizardDraft.step === 2 ? renderStep2LearningTier() : ''}
        ${wizardDraft.step === 3 ? renderStep3HabitsAndInterests() : ''}
        ${wizardDraft.step === 4 ? renderStep4StarterCompanion() : ''}
      </div>
    </div>
  `;
}

export function attachOnboardingWizardModalListeners() {
  const modal = document.getElementById('onboarding-wizard-modal');
  if (!modal) return;

  const nameInput = document.getElementById('onboarding-hero-name-input');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      wizardDraft.name = e.target.value;
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        wizardDraft.name = nameInput.value;
        wizardDraft.step = 2;
        Sound.click();
        store.notify();
      }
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
        if (!wizardDraft.readingLevelCustomized) {
          wizardDraft.readingLevel = mapDifficultyToReadingLevel(tier);
        }
        Sound.click();
        store.notify();
      }
    });
  });

  const readingOverrideToggle = document.getElementById('onboarding-reading-override-toggle');
  if (readingOverrideToggle) {
    readingOverrideToggle.addEventListener('click', () => {
      wizardDraft.showReadingOverride = !wizardDraft.showReadingOverride;
      Sound.click();
      store.notify();
    });
  }

  document.querySelectorAll('.onboarding-reading-level-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const level = btn.getAttribute('data-onboarding-reading-level');
      if (level) {
        const mapped = mapDifficultyToReadingLevel(wizardDraft.gameDifficulty);
        const cleanLevel = sanitizeReadingLevel(level, mapped);
        wizardDraft.readingLevel = cleanLevel;
        wizardDraft.readingLevelCustomized = cleanLevel !== mapped;
        Sound.click();
        store.notify();
      }
    });
  });

  const readingResetBtn = document.getElementById('onboarding-reading-reset-btn');
  if (readingResetBtn) {
    readingResetBtn.addEventListener('click', () => {
      wizardDraft.readingLevelCustomized = false;
      wizardDraft.readingLevel = mapDifficultyToReadingLevel(wizardDraft.gameDifficulty);
      Sound.click();
      store.notify();
    });
  }

  document.querySelectorAll('.onboarding-habit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.getAttribute('data-onboarding-habit');
      if (!slug) return;
      const current = sanitizeFocusHabits(wizardDraft.focusHabits);
      if (current.includes(slug)) {
        wizardDraft.focusHabits = current.filter((h) => h !== slug);
      } else if (current.length < MAX_HERO_FOCUS_HABITS) {
        wizardDraft.focusHabits = sanitizeFocusHabits([...current, slug]);
      }
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.onboarding-interest-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const label = chip.getAttribute('data-onboarding-interest');
      if (!label) return;
      const current = sanitizeInterests(wizardDraft.interests);
      const lower = label.toLowerCase();
      if (current.some((item) => item.toLowerCase() === lower)) {
        wizardDraft.interests = current.filter((item) => item.toLowerCase() !== lower);
      } else if (current.length < MAX_HERO_INTERESTS) {
        wizardDraft.interests = sanitizeInterests([...current, label]);
      }
      Sound.click();
      store.notify();
    });
  });

  const customInterestForm = document.getElementById('onboarding-custom-interest-form');
  const customInterestInput = document.getElementById('onboarding-custom-interest-input');
  if (customInterestForm && customInterestInput) {
    customInterestForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const cleaned = sanitizeInterestTag(customInterestInput.value);
      if (!cleaned) {
        customInterestInput.value = '';
        return;
      }
      const current = sanitizeInterests(wizardDraft.interests);
      if (current.length >= MAX_HERO_INTERESTS) return;
      // Match preset casing if the parent typed a preset name
      const presetMatch = HERO_INTEREST_PRESETS.find(
        (p) => p.label.toLowerCase() === cleaned.toLowerCase()
      );
      const finalTag = presetMatch ? presetMatch.label : cleaned;
      if (!current.some((item) => item.toLowerCase() === finalTag.toLowerCase())) {
        wizardDraft.interests = sanitizeInterests([...current, finalTag]);
      }
      customInterestInput.value = '';
      Sound.click();
      store.notify();
    });
  }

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
      wizardDraft.step = Math.max(1, wizardDraft.step - 1);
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
      wizardDraft.step = Math.min(TOTAL_WIZARD_STEPS, wizardDraft.step + 1);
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
      Sound.click();
      store.skipOnboarding({
        name: wizardDraft.name,
        avatar: wizardDraft.avatar,
        gameDifficulty: wizardDraft.step >= 2 ? wizardDraft.gameDifficulty : undefined,
        readingLevel: wizardDraft.step >= 2 ? wizardDraft.readingLevel : undefined,
        readingLevelCustomized: wizardDraft.step >= 2 ? wizardDraft.readingLevelCustomized : undefined,
        focusHabits: wizardDraft.step >= 3 ? wizardDraft.focusHabits : undefined,
        interests: wizardDraft.step >= 3 ? wizardDraft.interests : undefined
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
        } catch {}
      }
      store.completeOnboarding({
        name: wizardDraft.name,
        avatar: wizardDraft.avatar,
        gameDifficulty: wizardDraft.gameDifficulty,
        readingLevel: wizardDraft.readingLevel,
        readingLevelCustomized: wizardDraft.readingLevelCustomized,
        focusHabits: wizardDraft.focusHabits,
        interests: wizardDraft.interests,
        petId
      });
      resetOnboardingWizardDraft();
    });
  }
}
