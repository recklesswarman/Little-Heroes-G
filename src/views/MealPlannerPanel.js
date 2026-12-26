// Parent Admin Portal > Meal Planner tab.
//
// A week at a time: the school's breakfast and lunch (Canterbury Street Magnet by default, from
// MealViewer) plus the family's own meals (dinners, packed lunches, weekend breakfasts).
// Settings: show the school menu, show all school items (not just main dishes) on the fridge
// and here, the "Tomorrow's lunch" line in the 6:30 PM alert, and which school.
// Other apps (a recipe vault) can read and change the same planner through /api/meals/v1
// (docs/meal-planner-api.md). Everything from storage or the network is escaped.
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { buildMealDays, MEAL_TYPES, MEAL_LABELS, MEAL_EMOJI } from '../../shared/mealPlan.js';
import { addDays, schoolSlugFrom, EXTRA_GROUP_LABELS } from '../../shared/schoolMenu.js';
import { loadSchoolMenu, localDayKey, weekStart } from '../services/schoolMenuService.js';
import { renderIcon } from '../utils/icon.js';
import { renderFormField } from '../utils/formFieldHelpers.js';
import { renderAsyncErrorBanner, createRetryableCache } from '../utils/parentPortalAsyncHelpers.js';
import { isControlBusy } from '../utils/asyncControlA11y.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../utils/twoTapConfirm.js';
import {
  bindDirtyFormFields,
  clearParentPortalFormDirty,
  markParentPortalFormDirty
} from '../utils/parentPortalDirtyState.js';
import { MEAL_PLANNER_COPY } from '../utils/userFacingCopy.js';

let weekOffset = 0;
const RETRY_MS = 5 * 60 * 1000;
const schoolCache = createRetryableCache({ staleMs: Infinity, retryMs: RETRY_MS });

function currentWeek() {
  return addDays(weekStart(localDayKey()), weekOffset * 7);
}

function dayTitle(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const toggle = (id, checked, title, hint) => `
  <label class="flex items-start gap-3 cursor-pointer">
    <input id="${id}" type="checkbox" class="mt-1 w-5 h-5" ${checked ? 'checked' : ''} />
    <span class="text-sm"><strong>${title}</strong><br/><span class="text-xs text-on-surface-variant">${hint}</span></span>
  </label>`;

function renderExtras(extras) {
  if (!extras?.length) return '';
  const groups = new Map();
  for (const e of extras) {
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group).push(e.name);
  }
  return `<div class="text-[11px] text-on-surface-variant">${[...groups].map(([g, n]) => `<strong>${escapeHtml(EXTRA_GROUP_LABELS[g] || 'More')}:</strong> ${escapeHtml(n.join(', '))}`).join(' · ')}</div>`;
}

function renderMeal(type, meal) {
  const fam = meal.family.map((e) => `
    <div class="flex flex-wrap items-center gap-2 bg-secondary/10 border border-secondary/30 rounded-xl px-2 py-1" data-meal-entry="${escapeHtml(e.id)}">
      <span>${escapeHtml(e.emoji)}</span>
      <span class="flex-1 min-w-0 text-sm font-bold">${escapeHtml(e.title)}${e.replacesSchool ? ' <span class="text-[10px] font-black uppercase text-secondary">instead of school</span>' : ''}${e.source && e.source !== 'app' ? ` <span class="text-[10px] text-on-surface-variant">from ${escapeHtml(e.source)}</span>` : ''}
        ${e.notes ? `<span class="block text-[11px] font-medium text-on-surface-variant">${escapeHtml(e.notes)}</span>` : ''}
        ${e.recipeUrl ? `<a class="block text-[11px] text-secondary underline" href="${escapeHtml(e.recipeUrl)}" target="_blank" rel="noopener noreferrer">Recipe</a>` : ''}</span>
      <div class="flex flex-wrap items-center gap-1.5 shrink-0">
        <button type="button" data-meal-delete="${escapeHtml(e.id)}" class="min-w-[44px] min-h-[44px] px-2 rounded-full hover:bg-error/15 text-error flex items-center justify-center" aria-label="Remove ${escapeHtml(e.title)}">
          ${renderIcon('delete', { className: 'text-base' })}</button>
      </div>
    </div>`).join('');
  const school = meal.school?.main?.length
    ? `<div class="text-sm"><span class="text-[10px] font-black uppercase text-on-surface-variant">School:</span> ${meal.school.main.map((m) => `${escapeHtml(m.emoji)} ${escapeHtml(m.name)}`).join(' <span class="text-on-surface-variant">or</span> ')}</div>${renderExtras(meal.school.extras)}`
    : '';
  return `
    <div class="flex gap-2 items-start" data-meal-type="${type}">
      <span class="text-lg" aria-hidden="true">${MEAL_EMOJI[type]}</span>
      <div class="flex-1 min-w-0 flex flex-col gap-1">
        <div class="text-[11px] font-black uppercase text-secondary">${MEAL_LABELS[type]}</div>
        ${fam}${school}
      </div>
    </div>`;
}

export function renderMealPlannerTab() {
  const plan = store.getMealPlan();
  const s = plan.settings;
  const from = currentWeek();
  const cacheKey = `${s.schoolSlug}|${from}`;
  const cached = schoolCache.get(cacheKey);
  const school = cached?.value || null;
  const isSchoolMenuLoading = schoolCache.isLoading(cacheKey);
  const schoolMenuFailed = Boolean(s.showSchoolMenu && cached && !school && cached.failedAt > 0);
  const days = buildMealDays({ plan, school, from, days: 7 });
  const dayOptions = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(from, i));
  const status = !s.showSchoolMenu
    ? 'School menu is turned off.'
    : school
      ? `School menu from ${escapeHtml(school.school || s.schoolName)}.`
      : schoolMenuFailed
        ? 'Could not load the school menu. Showing your own meals only.'
        : 'Loading the school menu…';

  return `
  <section id="meal-planner-tab" class="flex flex-col gap-6 animate-fade-in">
    <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-headline text-xl font-black text-secondary">Meal Planner</h2>
          <p class="text-xs text-on-surface-variant font-medium" id="meal-school-status">${status}</p>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" data-meal-week="-1" class="bg-surface rounded-xl border-2 border-secondary-container w-11 h-11 flex items-center justify-center" aria-label="Previous week">${renderIcon('chevron_left')}</button>
          <span class="text-sm font-black min-w-[9rem] text-center">Week of ${escapeHtml(new Date(`${from}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }))}</span>
          <button type="button" data-meal-week="1" class="bg-surface rounded-xl border-2 border-secondary-container w-11 h-11 flex items-center justify-center" aria-label="Next week">${renderIcon('chevron_right')}</button>
          ${weekOffset ? '<button type="button" data-meal-week="0" class="text-xs font-black text-secondary px-3 min-h-[44px]">This week</button>' : ''}
        </div>
      </div>

      ${
        schoolMenuFailed
          ? renderAsyncErrorBanner({
              id: 'meal-school-error',
              title: 'Could not load the school menu',
              message: 'Showing your own meals only. Check your connection and try again.',
              retryButtonId: 'meal-school-retry-btn',
              retryLabel: isSchoolMenuLoading ? 'Retrying...' : 'Retry School Menu',
              retryDisabled: isSchoolMenuLoading,
              retryFocusKey: 'meal-school-retry-btn',
              retryFocusFallback: '#meal-school-status, #meal-planner-tab h2'
            })
          : ''
      }

      <form id="meal-add-form" class="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end bg-surface rounded-2xl border-2 border-secondary-container/60 p-3">
        ${renderFormField({
          id: 'meal-add-date',
          label: 'Day',
          wrapperClass: 'sm:col-span-2',
          controlHtml: `<select id="meal-add-date" class="w-full bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm font-bold min-h-[44px]">
          ${dayOptions.map((d) => `<option value="${d}">${escapeHtml(dayTitle(d))}</option>`).join('')}
        </select>`
        })}
        ${renderFormField({
          id: 'meal-add-type',
          label: 'Meal',
          wrapperClass: 'sm:col-span-1',
          controlHtml: `<select id="meal-add-type" class="w-full bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm font-bold min-h-[44px]">
          ${MEAL_TYPES.map((t) => `<option value="${t}" ${t === 'dinner' ? 'selected' : ''}>${MEAL_LABELS[t]}</option>`).join('')}
        </select>`
        })}
        ${renderFormField({
          id: 'meal-add-title',
          label: "What's for this meal",
          wrapperClass: 'sm:col-span-3',
          required: true,
          controlHtml: `<input id="meal-add-title" type="text" maxlength="80" required placeholder="e.g. Tacos" class="w-full bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm min-h-[44px]" />`
        })}
        ${renderFormField({
          id: 'meal-add-notes',
          label: 'Notes (optional)',
          wrapperClass: 'sm:col-span-4',
          controlHtml: `<input id="meal-add-notes" type="text" maxlength="300" placeholder="e.g. Extra guacamole, nut-free" class="w-full bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm min-h-[44px]" />`
        })}
        <label class="sm:col-span-1 flex items-center gap-2 text-xs font-bold min-h-[44px]"><input id="meal-add-replaces" type="checkbox" class="w-5 h-5" /> Instead of school</label>
        <button type="submit" class="sm:col-span-1 bg-secondary text-on-secondary font-headline font-black text-xs px-4 rounded-xl min-h-[44px]">Add meal</button>
        <p id="meal-add-msg" class="sm:col-span-6 text-xs font-bold text-error" role="status" aria-live="polite"></p>
      </form>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${days.map((d) => `
          <div class="bg-surface rounded-2xl border-2 ${d.date === localDayKey() ? 'border-secondary' : 'border-secondary-container/60'} p-3 flex flex-col gap-2" data-meal-day="${d.date}">
            <div class="font-headline font-black text-sm">${escapeHtml(dayTitle(d.date))}</div>
            ${Object.keys(d.meals).length
              ? Object.entries(d.meals).map(([t, m]) => renderMeal(t, m)).join('')
              : `<p class="text-xs text-on-surface-variant">${d.noSchool ? '🏠 No school. ' : ''}Nothing planned.</p>`}
          </div>`).join('')}
      </div>
    </div>

    <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
      <h2 class="font-headline text-lg font-black text-secondary">Meal settings</h2>
      ${toggle('meal-show-school', s.showSchoolMenu, 'Show the school menu', 'School breakfast and lunch on the fridge, here and in the evening alert.')}
      ${toggle('meal-show-all', s.showAllSchoolItems, 'Show all school items', 'Off: only the main dishes. On: also sides, veggies, fruit, milk and sauces, on the fridge card and here.')}
      ${toggle('meal-lunch-alert', s.tomorrowLunchAlert, "Tomorrow's lunch in the 6:30 PM alert", `Adds tomorrow's school lunch (or your packed lunch) to the "Get ready for tomorrow" notification.`)}
      <div class="flex flex-col gap-2">
        <label for="meal-school-input" class="font-headline font-black text-sm">School</label>
        <p class="text-xs text-on-surface-variant">Paste the school's MealViewer link (schools.mealviewer.com/school/…). Now: <strong>${escapeHtml(s.schoolName)}</strong></p>
        <div class="flex gap-2">
          <input id="meal-school-input" type="text" maxlength="200" placeholder="https://schools.mealviewer.com/school/CanterburyStreetMagnet" class="flex-1 bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm min-h-[44px]" />
          <button id="meal-school-save" type="button" class="bg-secondary text-on-secondary font-headline font-black text-xs px-4 rounded-xl min-h-[44px]">Save</button>
        </div>
        <p id="meal-school-msg" class="text-xs font-bold text-error" role="status" aria-live="polite"></p>
      </div>
    </div>

    <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-2">
      <h2 class="font-headline text-lg font-black text-secondary">Connect a recipe or meal app</h2>
      <p class="text-xs text-on-surface-variant">Connect another recipe or meal app to view and update this family planner. Meals added by a connected app show up here and on the Fridge Display, labeled with the app's name.</p>
      <details class="group text-xs text-on-surface-variant mt-1">
        <summary class="list-none [&::-webkit-details-marker]:hidden inline-flex items-center gap-1.5 min-h-[44px] py-2 cursor-pointer font-bold text-inverse-surface select-none">
          ${renderIcon('chevron_right', { className: 'text-base text-on-surface-variant transition-transform duration-200 group-open:rotate-90' })}
          <span>${MEAL_PLANNER_COPY.ADVANCED_SETUP_SUMMARY}</span>
        </summary>
        <p class="mt-1 pl-5">${MEAL_PLANNER_COPY.ADVANCED_SETUP_BODY}</p>
      </details>
    </div>
  </section>`;
}

async function fetchWeek(slug, from, { force = false } = {}) {
  const key = `${slug}|${from}`;
  if (!schoolCache.shouldFetch(key, { force })) return;
  schoolCache.begin(key);
  if (force) {
    announceStatus('Retrying school menu...', { politeness: 'polite' });
    if (document.getElementById('meal-planner-tab')) store.notify(['parent_portal']);
  }
  const failMessage = 'Could not load the school menu. Showing your own meals only.';
  try {
    const menu = await loadSchoolMenu({ slug, from, days: 7, force });
    if (menu) {
      schoolCache.recordSuccess(key, menu);
      if (force) {
        const schoolName = menu.school || store.getMealPlan().settings.schoolName || 'your school';
        announceStatus(`School menu loaded from ${schoolName}.`, { politeness: 'polite' });
      }
    } else {
      schoolCache.recordFailure(key, failMessage);
      announceStatus(failMessage, { politeness: 'assertive' });
    }
  } catch (err) {
    const errMsg = err?.message || failMessage;
    schoolCache.recordFailure(key, errMsg);
    announceStatus(errMsg, { politeness: 'assertive' });
  } finally {
    schoolCache.end(key);
  }
  if (document.getElementById('meal-planner-tab')) {
    store.notify(force ? ['parent_portal'] : ['meals']);
  }
}

/** Wire the tab. Safe to call when the tab is not on screen (it finds nothing). */
export function bindMealPlannerTab(root = document) {
  const tab = root.querySelector('#meal-planner-tab');
  if (!tab) return;
  const q = (sel) => root.querySelector(sel);
  const refresh = () => store.notify(['parent_portal']);
  const s = store.getMealPlan().settings;
  if (s.showSchoolMenu) fetchWeek(s.schoolSlug, currentWeek());

  const retryBtn = q('#meal-school-retry-btn');
  retryBtn?.addEventListener('click', () => {
    if (isControlBusy(retryBtn)) return;
    Sound.click();
    fetchWeek(s.schoolSlug, currentWeek(), { force: true });
  });

  root.querySelectorAll('[data-meal-week]').forEach((btn) => btn.addEventListener('click', () => {
    const v = Number(btn.getAttribute('data-meal-week'));
    weekOffset = v === 0 ? 0 : Math.max(-8, Math.min(8, weekOffset + v));
    refresh();
  }));

  const mealAddForm = q('#meal-add-form');
  bindDirtyFormFields('meal-add', [
    q('#meal-add-date'),
    q('#meal-add-type'),
    q('#meal-add-title'),
    q('#meal-add-notes'),
    q('#meal-add-replaces')
  ]);
  mealAddForm?.addEventListener('reset', () => {
    clearParentPortalFormDirty('meal-add');
  });

  mealAddForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = q('#meal-add-msg');
    try {
      store.saveMealEntry({
        date: q('#meal-add-date')?.value,
        mealType: q('#meal-add-type')?.value,
        title: q('#meal-add-title')?.value || '',
        notes: q('#meal-add-notes')?.value || '',
        replacesSchool: Boolean(q('#meal-add-replaces')?.checked)
      });
      clearParentPortalFormDirty('meal-add');
      Sound.click();
      refresh();
    } catch (err) {
      if (msg) msg.textContent = err.message === 'title is required' ? 'Type what the meal is first.' : err.message;
    }
  });

  root.querySelectorAll('[data-meal-delete]').forEach((btn) => {
    const id = btn.getAttribute('data-meal-delete');
    attachTwoTapConfirm(btn, () => {
      store.deleteMealEntry(id);
      refresh();
    }, {
      armedHtml: '<span>Confirm</span>',
      armedTitle: 'Tap again to remove meal',
      armedAriaLabel: 'Confirm remove meal',
      armedClass: ARMED_DELETE_PILL_CLASS
    });
  });

  const bindToggle = (id, key) => q(id)?.addEventListener('change', (e) => {
    store.updateMealSettings({ [key]: Boolean(e.target.checked) });
    Sound.click();
    refresh();
  });
  bindToggle('#meal-show-school', 'showSchoolMenu');
  bindToggle('#meal-show-all', 'showAllSchoolItems');
  bindToggle('#meal-lunch-alert', 'tomorrowLunchAlert');

  const mealSchoolInput = q('#meal-school-input');
  const syncMealSchoolDirty = () => {
    markParentPortalFormDirty('meal-school', Boolean(mealSchoolInput?.value?.trim()));
  };
  mealSchoolInput?.addEventListener('input', syncMealSchoolDirty);
  mealSchoolInput?.addEventListener('change', syncMealSchoolDirty);

  q('#meal-school-save')?.addEventListener('click', () => {
    const slug = schoolSlugFrom(q('#meal-school-input')?.value);
    const msg = q('#meal-school-msg');
    if (!slug) {
      if (msg) msg.textContent = 'Paste a link like https://schools.mealviewer.com/school/CanterburyStreetMagnet';
      return;
    }
    clearParentPortalFormDirty('meal-school');
    store.updateMealSettings({ schoolSlug: slug });
    Sound.click();
    refresh();
  });
}

/** Test hook */
export function _setSchoolMenuForTest(slug, from, menu) {
  const key = `${slug}|${from}`;
  if (menu) {
    schoolCache.recordSuccess(key, menu);
  } else {
    schoolCache.recordFailure(key, 'Could not load the school menu. Showing your own meals only.');
  }
}
export function _resetMealPlannerCacheForTest() {
  schoolCache.clearAll();
  weekOffset = 0;
}
export function _currentWeekForTest() {
  return currentWeek();
}
