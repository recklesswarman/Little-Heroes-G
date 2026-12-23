import {
  MAX_HERO_INTERESTS,
  MAX_HERO_INTEREST_LENGTH,
  MAX_HERO_FOCUS_HABITS,
  mapDifficultyToReadingLevel,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  sanitizeInterests,
  sanitizeInterestTag
} from '../../shared/heroPersonalization.js';
import {
  HERO_FOCUS_HABIT_OPTIONS,
  READING_LEVEL_OPTIONS,
  HERO_LEARNING_TIERS,
  STARTER_INTEREST_SUGGESTIONS,
  buildStarterHabitIslands
} from '../../shared/heroPersonalizationPresets.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderFormField } from '../utils/formFieldHelpers.js';
import { renderIcon } from '../utils/icon.js';
import { Sound } from '../audio/sfx.js';

/**
 * Reusable Hero Personalization Panel
 * Used in:
 *  - LandingAuthModal Step 2 (unified household creation)
 *  - ParentPortalView Add Kid modal
 *  - OnboardingWizardModal Step 2 (legacy fallback)
 *
 * Explorer Color Palette only: Deep Oceanic Cobalt surfaces, Quantum Mint
 * primary actions, Aero Cyan and Solar Amber highlights (zero pink/purple).
 */
export function renderHeroPersonalizationPanel({
  idPrefix = 'hero-personalize',
  gameDifficulty = 'medium',
  readingLevel,
  readingLevelCustomized = false,
  focusHabits = [],
  interests = [],
  showCustomInterestInput = false,
  customInterestDraft = '',
  showStarterQuestsPreview = true,
  layout = 'two-column',
  compactMobileTiers = false,
  tierDescriptionId = ''
} = {}) {
  const safeDifficulty = ['easy', 'medium', 'hard'].includes(gameDifficulty) ? gameDifficulty : 'medium';
  const expectedReading = mapDifficultyToReadingLevel(safeDifficulty);
  const safeReading = readingLevel
    ? sanitizeReadingLevel(readingLevel, expectedReading)
    : expectedReading;
  const isAutoMatched = !readingLevelCustomized && safeReading === expectedReading;
  const safeHabits = sanitizeFocusHabits(focusHabits);
  const safeInterests = sanitizeInterests(interests);
  const interestLowerSet = new Set(safeInterests.map((t) => t.toLowerCase()));
  const suggestionLowerSet = new Set(STARTER_INTEREST_SUGGESTIONS.map((s) => s.label.toLowerCase()));
  const customTags = safeInterests.filter((t) => !suggestionLowerSet.has(t.toLowerCase()));
  const starterQuests = showStarterQuestsPreview ? buildStarterHabitIslands(safeHabits) : [];
  const selectedTierObj = HERO_LEARNING_TIERS.find((t) => t.id === safeDifficulty) || HERO_LEARNING_TIERS[0];

  const gridClass = layout === 'stacked'
    ? 'flex flex-col gap-5'
    : 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start';
  const leftColClass = layout === 'stacked'
    ? 'flex flex-col gap-3'
    : 'lg:col-span-6 flex flex-col gap-3.5';
  const rightColClass = layout === 'stacked'
    ? 'flex flex-col gap-4'
    : 'lg:col-span-6 flex flex-col gap-4';

  const getTierAccentClasses = (tier, isSelected) => {
    if (isSelected) {
      return 'bg-primary-container/20 text-primary';
    }
    if (tier.accent === 'secondary') return 'bg-surface-container-high text-secondary';
    if (tier.accent === 'tertiary') return 'bg-surface-container-high text-tertiary';
    return 'bg-surface-container-high text-primary';
  };

  const tierListClass = compactMobileTiers
    ? 'grid grid-cols-3 sm:flex sm:flex-col gap-2 sm:gap-2.5'
    : 'flex flex-col gap-2.5';

  const getCompactTierMeta = (tier) => {
    if (tier.id === 'easy') return { shortLabel: 'Easy', ageRange: '3-4' };
    if (tier.id === 'hard') return { shortLabel: 'Hard', ageRange: '7-9' };
    return { shortLabel: 'Medium', ageRange: '5-6' };
  };

  return `
    <div id="${escapeHtml(idPrefix)}-panel" class="${gridClass} text-left">
      <!-- Left Column: Learning & Reading Level -->
      <section class="${leftColClass}">
        <div class="flex items-center justify-between">
          <h3 class="font-headline text-sm sm:text-base font-black text-on-surface">
            Learning &amp; Reading Level
          </h3>
          <span class="text-[11px] font-bold text-on-surface-variant">Select 1 tier</span>
        </div>

        <div class="${tierListClass}" role="group" aria-label="Learning tier">
          ${HERO_LEARNING_TIERS.map((tier) => {
            const isSelected = safeDifficulty === tier.id;
            const compactMeta = compactMobileTiers ? getCompactTierMeta(tier) : null;
            return `
              <button
                type="button"
                data-hp-prefix="${escapeHtml(idPrefix)}"
                data-hp-tier="${escapeHtml(tier.id)}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
                class="hp-tier-card w-full ${compactMobileTiers ? 'flex-col items-center justify-center text-center py-2.5 px-2 min-h-[64px] sm:min-h-0 sm:flex-row sm:items-start sm:justify-between sm:text-left sm:p-3.5' : 'text-left p-3.5 items-start justify-between'} rounded-xl transition-all flex gap-2 sm:gap-3 cursor-pointer ${
                  isSelected
                    ? 'bg-surface-container-high/90 border-2 border-primary shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                    : 'bg-surface-container-low border border-outline-variant/70 hover:border-primary/40'
                }"
              >
                ${compactMobileTiers ? `
                  <div class="sm:hidden flex flex-col items-center">
                    <span class="font-headline text-sm font-black ${isSelected ? 'text-on-surface' : 'text-on-surface/90'}">${escapeHtml(compactMeta.shortLabel)}</span>
                    <span class="text-[11px] mt-0.5 ${isSelected ? 'text-primary font-bold' : 'text-on-surface-variant'}">${escapeHtml(compactMeta.ageRange)}</span>
                  </div>
                ` : ''}
                <div class="${compactMobileTiers ? 'hidden sm:flex' : 'flex'} items-start gap-3 min-w-0">
                  <div class="w-9 h-9 rounded-lg ${getTierAccentClasses(tier, isSelected)} flex items-center justify-center shrink-0 mt-0.5">
                    ${renderIcon(tier.icon, { className: 'text-[20px]', safe: true })}
                  </div>
                  <div class="min-w-0">
                    <div class="font-headline text-sm font-black text-on-surface leading-snug">${escapeHtml(tier.label)}</div>
                    <div class="text-xs font-medium text-on-surface-variant mt-0.5 leading-snug">${escapeHtml(tier.description)}</div>
                  </div>
                </div>
                <span class="${compactMobileTiers ? 'hidden sm:flex' : 'flex'} w-6 h-6 rounded-full shrink-0 mt-0.5 items-center justify-center ${
                  isSelected
                    ? 'bg-primary-container text-on-primary-container'
                    : 'border-2 border-outline-variant'
                }">
                  ${isSelected ? renderIcon('check', { className: 'text-[15px]' }) : ''}
                </span>
              </button>
            `;
          }).join('')}
        </div>
        ${compactMobileTiers ? `
          <p ${tierDescriptionId ? `id="${escapeHtml(tierDescriptionId)}"` : ''} class="sm:hidden mt-1 text-center text-xs text-on-surface-variant leading-snug">
            ${escapeHtml(selectedTierObj.description)}
          </p>
        ` : ''}

        <!-- Inline Reading Level Segmented Toggle -->
        <div class="p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex items-center gap-2 min-w-0">
            ${renderIcon('menu_book', { className: 'text-[18px] text-secondary shrink-0' })}
            <span class="text-xs font-bold text-on-surface-variant">
              Reading Level <span class="text-on-surface-variant/80">(${isAutoMatched ? 'auto-matched' : 'custom'})</span>
            </span>
          </div>
          <div class="inline-flex p-1 rounded-lg bg-surface-container-lowest border border-outline-variant/50 shrink-0" role="group" aria-label="Reading level">
            ${READING_LEVEL_OPTIONS.map((lvl) => {
              const isSelected = safeReading === lvl.id;
              return `
                <button
                  type="button"
                  data-hp-prefix="${escapeHtml(idPrefix)}"
                  data-hp-reading="${escapeHtml(lvl.id)}"
                  aria-pressed="${isSelected ? 'true' : 'false'}"
                  class="hp-reading-btn inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-secondary-container/25 text-secondary border border-secondary/40'
                      : 'text-on-surface-variant hover:text-on-surface border border-transparent'
                  }"
                >
                  ${escapeHtml(lvl.label)}
                </button>
              `;
            }).join('')}
          </div>
        </div>
      </section>

      <!-- Right Column: Focus Habits & Interests -->
      <section class="${rightColClass}">
        <div class="flex items-center justify-between">
          <h3 class="font-headline text-sm sm:text-base font-black text-on-surface">
            Focus Habits &amp; Interests
          </h3>
          <span class="text-[11px] font-bold text-primary">
            ${safeHabits.length} ${safeHabits.length === 1 ? 'habit' : 'habits'} active
          </span>
        </div>

        <!-- 2-Column Grid of 6 Focus Habit Toggle Chips -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label="Optional focus habits">
          ${HERO_FOCUS_HABIT_OPTIONS.map((habit) => {
            const isSelected = safeHabits.includes(habit.id);
            return `
              <button
                type="button"
                data-hp-prefix="${escapeHtml(idPrefix)}"
                data-hp-habit="${escapeHtml(habit.id)}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
                class="hp-habit-chip onboarding-habit-chip flex items-center justify-between gap-2 min-h-[44px] min-w-[44px] px-3 py-2.5 rounded-xl transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-primary-container/15 border border-primary/50 text-on-surface'
                    : 'bg-surface-container-low border border-outline-variant/60 text-on-surface-variant hover:text-on-surface hover:border-outline'
                }"
              >
                <span class="flex items-center gap-2 text-xs font-bold min-w-0">
                  ${renderIcon(habit.icon || 'stars', { className: `text-[18px] shrink-0 ${isSelected ? 'text-primary' : 'text-on-surface-variant'}`, safe: true, fallback: 'stars' })}
                  <span class="truncate">${escapeHtml(habit.label)}</span>
                </span>
                <span class="w-5 h-5 rounded-full shrink-0 flex items-center justify-center ${
                  isSelected
                    ? 'bg-primary-container text-on-primary-container'
                    : 'border-2 border-outline-variant'
                }">
                  ${isSelected ? renderIcon('check', { className: 'text-[13px]' }) : ''}
                </span>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Adventure Interest Chips -->
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-on-surface-variant">Adventure Interests <span class="font-normal opacity-75">(optional)</span></span>
            <span class="text-[10px] font-bold text-on-surface-variant">${safeInterests.length}/${MAX_HERO_INTERESTS}</span>
          </div>

          <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Optional adventure interests">
            ${STARTER_INTEREST_SUGGESTIONS.map((item) => {
              const isSelected = interestLowerSet.has(item.label.toLowerCase());
              return `
                <button
                  type="button"
                  data-hp-prefix="${escapeHtml(idPrefix)}"
                  data-hp-interest="${escapeHtml(item.label)}"
                  aria-pressed="${isSelected ? 'true' : 'false'}"
                  class="hp-interest-chip onboarding-interest-chip inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-secondary-container/20 border border-secondary/50 text-secondary'
                      : 'bg-surface-container-low border border-outline-variant/70 text-on-surface-variant hover:text-on-surface'
                  }"
                >
                  ${isSelected && item.icon ? renderIcon(item.icon, { className: 'text-[15px]', safe: true }) : ''}
                  <span>${escapeHtml(item.label)}</span>
                </button>
              `;
            }).join('')}

            ${customTags.map((tag) => `
              <button
                type="button"
                data-hp-prefix="${escapeHtml(idPrefix)}"
                data-hp-remove-interest="${escapeHtml(tag)}"
                aria-label="Remove interest ${escapeHtml(tag)}"
                class="hp-remove-interest-chip inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg bg-secondary-container/20 border border-secondary/50 text-secondary text-xs font-bold transition-all cursor-pointer hover:bg-secondary-container/30"
              >
                <span>${escapeHtml(tag)}</span>
                ${renderIcon('close', { className: 'text-[14px]' })}
              </button>
            `).join('')}

            ${safeInterests.length < MAX_HERO_INTERESTS && !showCustomInterestInput ? `
              <button
                type="button"
                id="${escapeHtml(idPrefix)}-add-interest-toggle"
                data-hp-prefix="${escapeHtml(idPrefix)}"
                class="hp-add-interest-toggle inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg border border-dashed border-outline text-on-surface-variant hover:text-secondary hover:border-secondary text-xs font-bold transition-colors cursor-pointer"
              >
                <span>+ Add interest</span>
              </button>
            ` : ''}
          </div>

          ${showCustomInterestInput && safeInterests.length < MAX_HERO_INTERESTS ? `
            <div class="flex items-end gap-2 mt-1">
              ${renderFormField({
                id: `${idPrefix}-custom-interest-input`,
                label: 'Custom adventure interest',
                wrapperClass: 'flex-1',
                controlHtml: `
                  <input
                    id="${escapeHtml(idPrefix)}-custom-interest-input"
                    type="text"
                    maxlength="${MAX_HERO_INTEREST_LENGTH}"
                    value="${escapeHtml(customInterestDraft)}"
                    placeholder="e.g. Trains, Painting, LEGOs"
                    autocomplete="off"
                    class="w-full min-h-[44px] bg-surface-container-low border border-outline-variant focus:border-secondary rounded-lg px-3 py-2 text-xs font-bold text-on-surface placeholder:text-on-surface-variant/60"
                  />
                `
              })}
              <button
                type="button"
                id="${escapeHtml(idPrefix)}-custom-interest-submit"
                class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg bg-secondary-container/25 border border-secondary/50 text-secondary text-xs font-bold hover:bg-secondary-container/35 transition-colors cursor-pointer shrink-0"
              >
                Add
              </button>
            </div>
          ` : ''}
        </div>

        ${showStarterQuestsPreview ? `
          <!-- Solar Amber Accented Box: Starter Quests Ready -->
          <div class="p-3.5 rounded-xl bg-tertiary/10 border border-tertiary/35 flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 text-tertiary font-headline text-xs sm:text-sm font-black">
                ${renderIcon('stars', { className: 'text-[18px]' })}
                <span>Starter Quests Ready</span>
              </div>
              <span class="text-[11px] font-bold text-tertiary/90">${starterQuests.length} matched</span>
            </div>
            <ul class="flex flex-col gap-1.5 text-xs font-medium text-on-surface">
              ${starterQuests.slice(0, 4).map((q) => `
                <li class="flex items-center gap-2">
                  <span class="w-1.5 h-1.5 rounded-full bg-tertiary shrink-0"></span>
                  <span class="truncate"><strong class="font-bold">${escapeHtml(q.title)}</strong>: ${escapeHtml(q.subtitle)}</span>
                </li>
              `).join('')}
              ${starterQuests.length > 4 ? `
                <li class="text-[11px] font-bold text-tertiary/85 pl-3.5">+ ${starterQuests.length - 4} more daily quests ready</li>
              ` : ''}
            </ul>
          </div>
        ` : ''}
      </section>
    </div>
  `;
}

/**
 * Attaches interactive listeners for a mounted HeroPersonalizationPanel.
 * Mutates `draft` in place and invokes `onChange(draft)` whenever a value changes.
 */
export function attachHeroPersonalizationPanelListeners({
  idPrefix = 'hero-personalize',
  draft,
  onChange
} = {}) {
  if (!draft) return;
  const triggerChange = () => {
    if (typeof onChange === 'function') onChange(draft);
  };

  const byPrefix = (selector) =>
    Array.from(document.querySelectorAll(selector)).filter(
      (el) => el.getAttribute('data-hp-prefix') === idPrefix
    );

  // 1. Learning Tier cards
  byPrefix('.hp-tier-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tier = btn.getAttribute('data-hp-tier');
      if (!tier || !['easy', 'medium', 'hard'].includes(tier)) return;
      draft.gameDifficulty = tier;
      if (!draft.readingLevelCustomized) {
        draft.readingLevel = mapDifficultyToReadingLevel(tier);
      }
      Sound.click();
      triggerChange();
    });
  });

  // 2. Reading Level segmented toggle
  byPrefix('.hp-reading-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const level = btn.getAttribute('data-hp-reading');
      if (!level) return;
      const cleanLevel = sanitizeReadingLevel(level, mapDifficultyToReadingLevel(draft.gameDifficulty));
      draft.readingLevel = cleanLevel;
      draft.readingLevelCustomized = cleanLevel !== mapDifficultyToReadingLevel(draft.gameDifficulty);
      Sound.click();
      triggerChange();
    });
  });

  // 3. Focus Habit chips
  byPrefix('.hp-habit-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.getAttribute('data-hp-habit');
      if (!slug) return;
      const current = sanitizeFocusHabits(draft.focusHabits);
      if (current.includes(slug)) {
        draft.focusHabits = current.filter((h) => h !== slug);
      } else if (current.length < MAX_HERO_FOCUS_HABITS) {
        draft.focusHabits = sanitizeFocusHabits([...current, slug]);
      }
      Sound.click();
      triggerChange();
    });
  });

  // 4. Suggested Adventure Interest chips
  byPrefix('.hp-interest-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const label = btn.getAttribute('data-hp-interest');
      if (!label) return;
      const current = sanitizeInterests(draft.interests);
      const exists = current.some((t) => t.toLowerCase() === label.toLowerCase());
      if (exists) {
        draft.interests = current.filter((t) => t.toLowerCase() !== label.toLowerCase());
      } else if (current.length < MAX_HERO_INTERESTS) {
        draft.interests = sanitizeInterests([...current, label]);
      }
      Sound.click();
      triggerChange();
    });
  });

  // 5. Remove custom interest chips
  byPrefix('.hp-remove-interest-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.getAttribute('data-hp-remove-interest');
      if (!tag) return;
      draft.interests = sanitizeInterests(draft.interests).filter(
        (t) => t.toLowerCase() !== tag.toLowerCase()
      );
      Sound.click();
      triggerChange();
    });
  });

  // 6. Custom interest toggle & input
  const addToggleBtn = document.getElementById(`${idPrefix}-add-interest-toggle`);
  if (addToggleBtn) {
    addToggleBtn.addEventListener('click', () => {
      draft.showCustomInterestInput = true;
      Sound.click();
      triggerChange();
    });
  }

  const customInput = document.getElementById(`${idPrefix}-custom-interest-input`);
  const commitCustomInterest = () => {
    const raw = customInput ? customInput.value : draft.customInterestDraft;
    const clean = sanitizeInterestTag(raw);
    if (clean) {
      draft.interests = sanitizeInterests([...(draft.interests || []), clean]);
    }
    draft.customInterestDraft = '';
    draft.showCustomInterestInput = false;
    Sound.click();
    triggerChange();
  };

  if (customInput) {
    customInput.addEventListener('input', (e) => {
      draft.customInterestDraft = e.target.value;
    });
    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitCustomInterest();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        draft.customInterestDraft = '';
        draft.showCustomInterestInput = false;
        triggerChange();
      }
    });
  }

  const customSubmitBtn = document.getElementById(`${idPrefix}-custom-interest-submit`);
  if (customSubmitBtn) {
    customSubmitBtn.addEventListener('click', commitCustomInterest);
  }
}
