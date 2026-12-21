import { escapeHtml } from '../utils/escapeHtml.js';
import { COINS, DEFAULT_COMPANION_NAME } from '../utils/userCopy.js';
import { renderIcon } from '../utils/icon.js';
import { buildLabelInName } from '../utils/ariaControls.js';

/**
 * Computes button classes, titles, badges, and card border styles for a
 * dashboard quest card across Habit Islands, Task Forest, and AI Spark Quests.
 */
export function resolveQuestCardStatus({
  isPending = false,
  isNeedsRedo = false,
  isCompleted = false,
  completedTodayCount = 0,
  defaultBtnTitle = 'Complete Quest',
  defaultBorderClass = 'border-surface-container-highest bg-surface-container',
  completedBtnTitle = null,
  completedBadgeText = null,
  useCompletedBorder = true
} = {}) {
  let btnClass = 'tactile-check-ready';
  let statusBadge = '';
  let btnTitle = defaultBtnTitle;
  let pendingBadgeHtml = '';
  let cardBorderClass = defaultBorderClass;

  if (isPending) {
    btnClass = 'tactile-check-pending animate-pulse';
    btnTitle = 'Waiting for Parent Approval';
    pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-400 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Pending Parent Approval">⏳</span>`;
    statusBadge = `
      <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
        ${renderIcon('hourglass_empty', { className: 'text-[11px] animate-spin' })} Pending Parent ⭐
      </span>
    `;
    cardBorderClass = 'border-amber-500/50 bg-surface-container';
  } else if (isNeedsRedo) {
    btnClass = 'tactile-check-ready animate-pulse border-amber-400 bg-amber-500/30';
    btnTitle = 'Needs Redo: Tap to retry today!';
    pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Needs Redo">🔄</span>`;
    statusBadge = `
      <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
        ${renderIcon('restart_alt', { className: 'text-[11px]' })} Needs Redo: Try again!
      </span>
    `;
    cardBorderClass = 'border-amber-400/80 bg-amber-500/5';
  } else if (isCompleted) {
    btnClass = 'tactile-check-ready';
    btnTitle = completedBtnTitle || `Completed ${completedTodayCount}x today • Tap to complete again`;
    pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
    const badgeLabel = completedBadgeText || `Done ${completedTodayCount}x today`;
    statusBadge = `
      <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
        ${renderIcon('verified', { className: 'text-[11px]' })} ${badgeLabel} ⭐
      </span>
    `;
    if (useCompletedBorder) {
      cardBorderClass = 'border-primary/40 bg-surface-container';
    }
  }

  return {
    btnClass,
    btnTitle,
    pendingBadgeHtml,
    statusBadge,
    cardBorderClass
  };
}

/**
 * Renders the shared tactile quest card shell used across Habit Islands,
 * Task Forest, and AI Spark Quests.
 */
export function renderDashboardQuestCard({
  id,
  title,
  icon = 'star',
  iconColorClass = 'text-amber-400',
  cardClass,
  cardIdAttr,
  primaryBtnClass,
  includeIsArAttr = true,
  isAR = false,
  arBtnClass = '',
  arAttrName = '',
  checkBtnClass,
  checkAttrName,
  headerPillsHtml = '',
  titleInlineBadgeHtml = '',
  description,
  coins = 0,
  points = 0,
  showPhotoProof = false,
  proofBtnClass = '',
  proofAttrName = '',
  isPending = false,
  hasPendingPhoto = false,
  isNeedsRedo = false,
  companionNameHtml = DEFAULT_COMPANION_NAME,
  status
}) {
  const escapedId = escapeHtml(id);
  const escapedTitle = escapeHtml(title);
  const safeCompanionNameHtml = companionNameHtml || escapeHtml(DEFAULT_COMPANION_NAME);
  const safeCoins = Number.isFinite(Number(coins)) ? Number(coins) : 0;
  const safePoints = Number.isFinite(Number(points)) ? Number(points) : 0;
  const isArAttrHtml = includeIsArAttr ? ` data-is-ar="${isAR ? 'true' : 'false'}"` : '';
  const titleRowSpacing = headerPillsHtml ? ' mt-0.5' : '';

  const photoProofHtml = showPhotoProof
    ? `
      <button type="button" ${proofAttrName}="${escapedId}"${isPending ? ' disabled aria-disabled="true"' : ''} aria-label="${escapeHtml(buildLabelInName(isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5', isPending ? (hasPendingPhoto ? `Photo proof sent for ${title}` : `${title} is pending parent review`) : `Add photo proof for ${title}`))}" class="${proofBtnClass} relative z-10 inline-flex items-center gap-1 ${isPending ? (hasPendingPhoto ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 cursor-default opacity-90' : 'bg-surface-container-high border-slate-600/60 text-on-surface-variant cursor-default opacity-80') : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 active:scale-95'} border font-headline text-[10px] sm:text-xs font-bold px-3 py-1.5 rounded-xl min-w-[44px] min-h-[44px] shadow-xs transition-all shrink-0" title="${isPending ? (hasPendingPhoto ? 'Photo proof sent — waiting for parent review' : 'Waiting for parent review') : 'Snap photo proof for +5 bonus coins!'}">
        ${isPending ? (hasPendingPhoto ? `${renderIcon('photo_camera', { className: 'text-sm' })}${renderIcon('check_circle', { className: 'text-xs -ml-0.5', filled: true })}` : renderIcon('schedule', { className: 'text-sm' })) : renderIcon('photo_camera', { className: 'text-sm' })}
        <span>${isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5'}</span>
      </button>
    `
    : '';

  const actionButtonHtml = isAR
    ? `
      <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
        <button type="button" ${arAttrName}="${escapedId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Battle', isPending ? `${title} submitted, pending parent approval` : `Start ${title} AR Battle`))}" class="${arBtnClass} relative z-10 ${isPending ? 'bg-amber-400 border-amber-700 text-slate-950' : 'bg-error-container border-red-950 text-on-error-container'} font-headline text-xs font-black min-w-[56px] min-h-[56px] px-4 py-2.5 rounded-2xl chunky-btn shadow-chunky-sm flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shrink-0" title="${isPending ? 'Toothbrush Battle Submitted (Pending Parent)' : 'Launch Toothbrush AR Battle'}">
          ${renderIcon(isPending ? 'hourglass_top' : 'play_arrow', { className: 'text-base' })}
          <span>${isPending ? 'Pending' : 'Battle'}</span>
        </button>
      </div>
    `
    : `
      <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
        <button type="button" ${checkAttrName}="${escapedId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Done', isPending ? `Waiting for parent approval on ${title}` : `Mark ${title} as Done`))}" class="${checkBtnClass} tactile-check-btn ${status.btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex flex-col items-center justify-center gap-0.5 shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${status.btnTitle}">
          ${renderIcon(isPending ? 'hourglass_top' : 'check', { className: `text-xl sm:text-2xl font-black leading-none ${isPending ? 'text-slate-950' : 'text-white'}`, filled: true })}
          <span class="font-headline font-black uppercase leading-none ${isPending ? 'text-[8px] sm:text-[9px] tracking-tight text-slate-950' : 'text-[9px] sm:text-[10px] tracking-wider text-white'}">${isPending ? 'Pending' : 'Done'}</span>
          ${status.pendingBadgeHtml}
        </button>
      </div>
    `;

  return `
    <div ${cardIdAttr}="${escapedId}" class="${cardClass} interactive-card tactile-card bg-surface-container rounded-2xl sm:rounded-3xl p-3 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${status.cardBorderClass} w-full max-w-full min-w-0 transition-all cursor-pointer">
      <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
        <!-- Dedicated Material Symbol Container with Speaker Badge -->
        <div class="relative shrink-0">
          <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 ${iconColorClass} border border-slate-700/50 shadow-inner">
            ${renderIcon(icon, { className: 'text-2xl select-none', filled: true })}
          </div>
          <span class="quest-speaker-badge absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-surface-container flex items-center justify-center text-[#062419] shadow-xs overflow-hidden" aria-hidden="true" title="Tap card to hear ${safeCompanionNameHtml}">
            ${renderIcon('volume_up', { className: 'font-black leading-none select-none', style: 'font-size: 12px; line-height: 1;', filled: true })}
          </span>
        </div>
        <div class="flex flex-col min-w-0 flex-1">
          ${headerPillsHtml}
          <div class="flex items-center gap-2 min-w-0${titleRowSpacing}">
            <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate min-w-0">
              <button type="button" ${cardIdAttr}="${escapedId}"${isArAttrHtml} aria-label="${escapedTitle}, hear ${safeCompanionNameHtml} explain" title="Tap card to hear ${safeCompanionNameHtml}" class="stretched-action btn-reset ${primaryBtnClass} w-full truncate text-left">${escapedTitle}</button>
            </h3>
            ${titleInlineBadgeHtml}
            <span class="quest-speaking-pill hidden items-center gap-1 bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap" aria-hidden="true">
              <span aria-hidden="true" class="flex items-end gap-0.5 h-2.5">
                <span class="w-0.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                <span class="w-0.5 h-2.5 bg-emerald-400 rounded-full animate-pulse"></span>
                <span class="w-0.5 h-1 bg-emerald-400 rounded-full animate-pulse"></span>
              </span>
              <span>${safeCompanionNameHtml} is speaking...</span>
            </span>
          </div>
          ${description !== undefined ? `<p class="text-xs text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(description)}</p>` : ''}
          ${isNeedsRedo ? `
            <p class="text-[11px] text-amber-300 font-bold mt-1 flex items-center gap-1">
              ${renderIcon('restart_alt', { className: 'text-xs' })} ${safeCompanionNameHtml} says: Let's do a quick redo and earn those rewards!
            </p>
          ` : ''}

          <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
            <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
              ${renderIcon('monetization_on', { className: 'text-sm' })} +${safeCoins} ${COINS}
            </span>
            <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
              ${renderIcon('star', { className: 'text-sm' })} +${safePoints} Points
            </span>
            ${photoProofHtml}
            ${status.statusBadge}
          </div>
        </div>
      </div>

      ${actionButtonHtml}
    </div>
  `;
}
