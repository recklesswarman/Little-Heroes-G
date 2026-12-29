/**
 * The kid's goals for days in a row: a small card on Quests, and "My goals" behind it.
 * Built after boards 405 to 409 in docs/sketches/habit-goals.
 */
import { Sound } from '../audio/soundFacade.js';
import { goalsForKid } from '../services/habitGoals.js';
import { speakCompanion } from '../services/voiceFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';

// The kid whose goals are open, so another kid never finds them open.
let openFor = null;

export function resetHabitGoals() {
  openFor = null;
}

const daysLabel = ({ count, targetDays }) => `${count} of ${targetDays} ${targetDays === 1 ? 'day' : 'days'}`;

/** What is left to do, in words a kid hears. Never a sad one. */
export function goalSentence({ prize, count, targetDays, isNewStart, crateId }) {
  const gift = /^(the|a|an|my|your)\s/i.test(prize) ? prize : `the ${prize}`;
  if (crateId) return `You did it! Open your gift to get ${gift}.`;
  const left = targetDays - count;
  const days = `${left} ${count > 0 ? 'more ' : ''}${left === 1 ? 'day' : 'days in a row'}`;
  return `${isNewStart ? 'A new start! ' : ''}Do it ${days} to get ${gift}.`;
}

const prizePicture = ({ image, icon }, size) => {
  const url = safeImageUrl(image, '');
  return `<span class="${size} rounded-xl bg-surface-container-lowest text-secondary flex items-center justify-center shrink-0 overflow-hidden" aria-hidden="true">${
    url
      ? `<img src="${escapeHtml(url)}" alt="" class="w-full h-full object-contain" decoding="async" />`
      : renderIcon(icon, { className: 'text-2xl', filled: true, fallback: 'redeem' })
  }</span>`;
};

const blocks = ({ count, targetDays }, block) => Array.from({ length: targetDays }, (_, i) => block(i < count)).join('');

/** The card beside the tabs, or nothing when the kid has no goal. */
export function renderHabitGoalCard(store, heroId) {
  const [goal] = goalsForKid(store, heroId);
  if (!goal) return '';
  const look = 'btn-reset w-full md:w-72 lg:w-88 shrink-0 min-h-[56px] rounded-2xl border-2 px-2.5 py-2 flex items-center gap-2.5 text-left cursor-pointer card-shadow active:scale-[0.99] transition-transform focus-ring';
  if (goal.crateId) {
    return `<button type="button" id="habit-goal-card" data-goal-crate-id="${escapeHtml(goal.crateId)}" class="${look} bg-amber-400 border-amber-300 text-slate-900">
      ${prizePicture(goal, 'w-10 h-10')}
      <span class="font-headline text-sm font-black flex-1 min-w-0">You did it! Open your gift</span>
      ${renderIcon('redeem', { className: 'text-2xl shrink-0' })}
    </button>`;
  }
  return `<button type="button" id="habit-goal-card" aria-haspopup="dialog" aria-label="${escapeHtml(`Goal: ${goal.habit}, ${daysLabel(goal)} in a row`)}" class="${look} bg-surface-container border-surface-container-highest">
      ${prizePicture(goal, 'w-10 h-10')}
      <span class="flex-1 min-w-0 flex flex-col gap-1.5">
        <span class="flex flex-wrap items-baseline justify-between gap-x-2 font-headline text-xs font-black">
          <span class="text-inverse-surface min-w-0 break-words">${escapeHtml(goal.habit)}</span>
          <span class="text-primary whitespace-nowrap">${daysLabel(goal)}</span>
        </span>
        ${goal.targetDays > 7 ? '' : `<span class="flex gap-1" aria-hidden="true">${blocks(goal, (isDone) => `<span class="h-1.5 flex-1 rounded-full ${isDone ? 'bg-primary' : 'bg-surface-container-highest'}"></span>`)}</span>`}
      </span>
      ${renderIcon('chevron_right', { className: 'text-xl shrink-0 text-on-surface-variant' })}
    </button>`;
}

function renderGoal(goal, index) {
  const round = 'btn-reset w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer focus-ring';
  return `<li class="rounded-2xl bg-surface-container-high p-3 flex items-start gap-3" data-habit-goal="${escapeHtml(goal.itemId)}">
      ${prizePicture(goal, 'w-14 h-14')}
      <div class="flex-1 min-w-0 flex flex-col gap-2">
        <div class="flex items-start gap-2">
          <div class="flex-1 min-w-0">
            <h3 class="font-headline text-base font-black text-inverse-surface">${escapeHtml(goal.habit)}</h3>
            <p class="text-sm font-medium text-on-surface-variant break-words">${escapeHtml(goalSentence(goal))}</p>
          </div>
          <button type="button" id="habit-goal-hear-${index}" data-goal-hear="${index}" class="${round} bg-surface-container text-inverse-surface" aria-label="${escapeHtml(`Hear about ${goal.habit}`)}">${renderIcon('volume_up', { className: 'text-xl', filled: true })}</button>
        </div>
        ${goal.crateId
          ? `<button type="button" id="habit-goal-open-${index}" data-goal-crate-id="${escapeHtml(goal.crateId)}" class="min-h-[44px] rounded-xl bg-amber-400 text-slate-900 font-headline text-sm font-black flex items-center justify-center gap-2 cursor-pointer focus-ring">${renderIcon('redeem', { className: 'text-xl' })}<span>Open your gift</span></button>`
          : `<div class="flex gap-1.5" role="img" aria-label="${daysLabel(goal)}">${blocks(goal, (isDone) => `<span class="h-7 flex-1 min-w-0 rounded-lg flex items-center justify-center ${isDone ? 'bg-primary text-on-primary' : 'bg-surface-container-highest'}">${isDone ? renderIcon('check', { className: 'text-base' }) : ''}</span>`)}</div>`}
      </div>
    </li>`;
}

export function renderHabitGoalsDialog(store, heroId) {
  if (!openFor || openFor !== heroId) return '';
  const goals = goalsForKid(store, heroId);
  if (!goals.length) return '';
  return `<div id="habit-goals-backdrop" class="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
    <div ${modalDialogAttrs('habit-goals', 'habit-goals-title')} class="bg-surface-container rounded-3xl p-4 sm:p-5 w-full max-w-lg max-h-[90vh] overflow-y-auto flex flex-col gap-3 card-shadow-lg">
      <div class="flex items-center justify-between gap-3">
        <h2 id="habit-goals-title" class="font-headline text-xl font-black text-inverse-surface">My goals</h2>
        <button type="button" id="habit-goals-close" class="btn-reset w-11 h-11 rounded-full bg-surface-container-high text-inverse-surface flex items-center justify-center cursor-pointer focus-ring" aria-label="Close My goals">${renderIcon('close', { className: 'text-xl' })}</button>
      </div>
      <ul class="flex flex-col gap-3">${goals.map(renderGoal).join('')}</ul>
    </div>
  </div>`;
}

export function attachHabitGoalListeners({ store } = {}) {
  const heroId = store?.state?.selectedHero?.id;
  const show = (kid) => {
    openFor = kid;
    store.notify();
  };
  const close = () => {
    if (!openFor) return false;
    show(null);
    return true;
  };
  registerModalDismissHandler('habit-goals', close);

  document.querySelectorAll('[data-goal-crate-id]').forEach((btn) => btn.addEventListener('click', () => {
    Sound.click();
    openFor = null;
    store.state.activeUnboxingCrateId = btn.getAttribute('data-goal-crate-id');
    store.notify();
  }));
  const card = document.getElementById('habit-goal-card');
  if (card && !card.getAttribute('data-goal-crate-id')) {
    card.addEventListener('click', () => {
      Sound.click();
      show(heroId);
    });
  }
  document.getElementById('habit-goals-close')?.addEventListener('click', close);
  document.getElementById('habit-goals-backdrop')?.addEventListener('click', (e) => {
    if (e.target?.id === 'habit-goals-backdrop') close();
  });
  document.querySelectorAll('[data-goal-hear]').forEach((btn) => btn.addEventListener('click', () => {
    const goal = goalsForKid(store, heroId)[Number(btn.getAttribute('data-goal-hear'))];
    if (goal) speakCompanion(`${goal.habit}. ${goalSentence(goal)}`, store.getActivePet?.()?.id || null);
  }));
}
