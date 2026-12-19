import { store, KID_AVATARS } from '../state/store.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { speakRex } from '../services/voiceService.js';
import { reportError } from '../services/telemetryService.js';
import {
  HERO_INTEREST_QUICK_PICKS,
  HERO_FOCUS_HABIT_OPTIONS,
  MAX_HERO_INTERESTS,
  MAX_HERO_FOCUS_HABITS,
  sanitizeInterests,
  sanitizeFocusHabits
} from '../../shared/heroPersonalization.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';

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

const wizardDraft = {
  heroId: null,
  step: 1,
  name: '',
  avatar: KID_AVATARS[0].url,
  gameDifficulty: 'easy',
  interests: [],
  focusHabits: [],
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
    wizardDraft.interests = sanitizeInterests(hero.interests);
    wizardDraft.focusHabits = sanitizeFocusHabits(hero.focusHabits);
    wizardDraft.selectedPetId = String(PETS_DATABASE[0]?.id || '1');
  }
}

export function resetOnboardingWizardDraft() {
  wizardDraft.heroId = null;
  wizardDraft.step = 1;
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
  wizardDraft.step = Number(step) || 1;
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
    { num: 3, label: 'First Companion' }
  ];

  return `
    <nav aria-label="Setup Progress" class="mb-6 shrink-0">
      <ol class="flex items-center justify-between gap-2 sm:gap-4">
        ${steps
          .map((s, idx) => {
            const isCompleted = s.num < currentStep;
            const isCurrent = s.num === currentStep;
            const isLast = idx === steps.length - 1;

            const circleClass = isCompleted
              ? 'bg-emerald-500 text-slate-950'
              : isCurrent
                ? 'bg-emerald-500/20 border-2 border-emerald-400 text-emerald-300 text-xs font-bold'
                : 'bg-slate-800 border border-slate-700 text-slate-400 text-xs font-semibold';

            const labelClass = isCompleted
              ? 'text-emerald-400 font-medium'
              : isCurrent
                ? 'text-emerald-300 font-semibold'
                : 'text-slate-500 font-medium';

            const lineClass = isCompleted ? 'bg-emerald-500/60' : 'bg-slate-700';

            return `
              <li ${isCurrent ? 'aria-current="step"' : ''} class="flex items-center gap-2 sm:gap-2.5 ${isLast ? '' : 'flex-1'}">
                <span class="w-7 h-7 rounded-full ${circleClass} flex items-center justify-center shrink-0">
                  ${isCompleted ? renderCheckIcon('w-4 h-4') : s.num}
                </span>
                <span class="text-xs sm:text-sm ${labelClass} whitespace-nowrap">${s.label}</span>
                ${isLast ? '' : `<div class="h-0.5 flex-1 ${lineClass} rounded-full"></div>`}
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
      <h2 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        Welcome! Let's Name Your Hero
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

  return `
    <div class="text-center mb-5 shrink-0">
      <h2 id="onboarding-modal-headline" class="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-white">
        ${headline}
      </h2>
      <p class="text-sm text-slate-400 mt-1.5">
        Pick the best fit for your child, plus optional interests and focus habits. You can change these anytime in Profile.
      </p>
    </div>

    <div class="overflow-y-auto pr-1 flex-1 min-h-0 max-h-[54vh] mb-5 flex flex-col gap-5">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4" id="onboarding-tier-cards">
        ${LEARNING_TIERS.map((tier) => {
          const isSelected = wizardDraft.gameDifficulty === tier.id;
          return `
            <button
              type="button"
              data-onboarding-tier="${tier.id}"
              aria-pressed="${isSelected}"
              class="onboarding-tier-card relative text-left rounded-2xl p-4 sm:p-5 min-h-[104px] transition-all duration-150 focus-visible:ring-2 focus-visible:ring-emerald-400/60 cursor-pointer ${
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

      <!-- Optional Adventure Interests Quick Picks -->
      <div class="rounded-2xl bg-slate-950/50 border border-slate-800 p-4 flex flex-col gap-2.5" id="onboarding-interests-section">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold uppercase tracking-wider text-teal-300">
            Adventure Interests <span class="text-slate-400 font-normal normal-case">(optional)</span>
          </span>
          <span class="text-[11px] font-semibold text-slate-400">${wizardDraft.interests.length}/${MAX_HERO_INTERESTS}</span>
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Optional adventure interests">
          ${HERO_INTEREST_QUICK_PICKS.map((interest) => {
            const isSelected = wizardDraft.interests.some((i) => i.toLowerCase() === interest.toLowerCase());
            return `
              <button
                type="button"
                data-onboarding-interest="${escapeHtml(interest)}"
                aria-pressed="${isSelected}"
                class="onboarding-interest-chip min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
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
      <div class="rounded-2xl bg-slate-950/50 border border-slate-800 p-4 flex flex-col gap-2.5" id="onboarding-habits-section">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold uppercase tracking-wider text-amber-300">
            Focus Habits <span class="text-slate-400 font-normal normal-case">(optional)</span>
          </span>
          <span class="text-[11px] font-semibold text-slate-400">${wizardDraft.focusHabits.length}/${MAX_HERO_FOCUS_HABITS}</span>
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Optional focus habits">
          ${HERO_FOCUS_HABIT_OPTIONS.map((habit) => {
            const isSelected = wizardDraft.focusHabits.includes(habit.id);
            return `
              <button
                type="button"
                data-onboarding-habit="${escapeHtml(habit.id)}"
                aria-pressed="${isSelected}"
                class="onboarding-habit-chip min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all inline-flex items-center gap-1.5 cursor-pointer ${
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
        Next: Choose Companion
      </button>
    </div>
  `;
}

function renderStep3StarterCompanion() {
  const displayName = wizardDraft.name.trim() || 'Your Hero';
  const headline = wizardDraft.name.trim()
    ? `Choose ${escapeHtml(displayName)}'s First Companion`
    : 'Choose Your First Companion';
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(wizardDraft.selectedPetId)) || PETS_DATABASE[0];

  return `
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
    <div id="onboarding-wizard-backdrop" class="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-fade-in">
      <div
        id="onboarding-wizard-modal"
        ${modalDialogAttrs('onboarding-wizard', 'onboarding-modal-headline')}
        class="w-full max-w-3xl max-h-[92vh] bg-slate-900 border border-emerald-500/30 rounded-2xl shadow-2xl shadow-black/60 p-6 sm:p-8 text-slate-100 flex flex-col overflow-hidden"
      >
        ${renderProgressBar(wizardDraft.step)}
        ${wizardDraft.step === 1 ? renderStep1HeroName() : ''}
        ${wizardDraft.step === 2 ? renderStep2LearningTier() : ''}
        ${wizardDraft.step === 3 ? renderStep3StarterCompanion() : ''}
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
      wizardDraft.step = Math.min(3, wizardDraft.step + 1);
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
