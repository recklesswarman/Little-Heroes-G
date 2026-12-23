import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';

/**
 * Reusable Permission Primer & Recovery Card
 *
 * Renders a kid-friendly, parent-readable pre-flight readiness card or
 * sensor-blocked recovery card matching the approved Stitch design system.
 *
 * @param {object} options
 * @param {'primer'|'denied'|'not_found'|'busy'|'unsupported'} [options.mode='primer']
 * @param {string} [options.id]
 * @param {string} options.title
 * @param {string} [options.description]
 * @param {string[]} [options.steps]
 * @param {string} [options.badgeEmoji]
 * @param {string} [options.badgeIcon]
 * @param {object} [options.primaryAction] - { id, label, icon, isFileInput, fileInputId, accept }
 * @param {object} [options.secondaryAction] - { id, label, icon, isFileInput, fileInputId, accept }
 * @param {object} [options.tertiaryAction] - { id, label }
 * @param {boolean} [options.compact=false]
 */
export function renderPermissionPrimerCard({
  mode = 'primer',
  id = '',
  titleId = '',
  title = '',
  description = '',
  steps = [],
  badgeEmoji = '',
  badgeIcon = '',
  primaryAction = null,
  secondaryAction = null,
  tertiaryAction = null,
  compact = false
} = {}) {
  const isRecovery = mode !== 'primer';
  const safeId = id ? `id="${escapeHtml(id)}"` : '';
  const safeTitleId = titleId ? `id="${escapeHtml(titleId)}"` : '';
  const safeTitle = escapeHtml(title);
  const safeDescription = description ? escapeHtml(description) : '';
  const safeSteps = Array.isArray(steps) ? steps.filter(Boolean).map((s) => escapeHtml(s)) : [];

  const renderBadge = () => {
    if (badgeEmoji) {
      return `
        <div class="${compact ? 'w-11 h-11 rounded-xl text-2xl mb-2' : 'w-14 h-14 rounded-2xl text-3xl mb-3'} bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center relative shrink-0">
          <span aria-hidden="true">${escapeHtml(badgeEmoji)}</span>
        </div>
      `;
    }
    const iconName = badgeIcon || (isRecovery ? 'shield' : 'photo_camera');
    return `
      <div class="${compact ? 'w-11 h-11 rounded-xl mb-2' : 'w-14 h-14 rounded-2xl mb-3'} bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center relative shrink-0">
        ${renderIcon(iconName, { className: `${compact ? 'text-2xl' : 'text-3xl'} text-emerald-400` })}
      </div>
    `;
  };

  const renderPrimaryButton = (action) => {
    if (!action || !action.label) return '';
    const iconHtml = action.icon
      ? renderIcon(action.icon, { className: 'text-lg' })
      : '';
    const baseClasses = `w-full bg-amber-400 hover:bg-amber-300 text-slate-900 font-headline font-extrabold ${compact ? 'text-xs py-2.5 px-3 min-h-[40px]' : 'text-sm py-3 px-4 min-h-[48px]'} rounded-xl shadow-[0_4px_0_0_#b45309] active:translate-y-0.5 active:shadow-[0_2px_0_0_#b45309] flex items-center justify-center gap-2 transition-all cursor-pointer`;

    if (action.isFileInput) {
      const inputId = escapeHtml(action.fileInputId || 'permission-card-file-input');
      const accept = escapeHtml(action.accept || 'image/*');
      const labelId = action.id ? `id="${escapeHtml(action.id)}"` : '';
      return `
        <label ${labelId} for="${inputId}" class="relative ${baseClasses} focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-slate-900">
          ${iconHtml}
          <span>${escapeHtml(action.label)}</span>
          <input type="file" id="${inputId}" accept="${accept}" class="sr-only" />
        </label>
      `;
    }

    const btnId = action.id ? `id="${escapeHtml(action.id)}"` : '';
    return `
      <button ${btnId} type="button" class="${baseClasses}">
        ${iconHtml}
        <span>${escapeHtml(action.label)}</span>
      </button>
    `;
  };

  const renderSecondaryButton = (action) => {
    if (!action || !action.label) return '';
    const iconHtml = action.icon
      ? renderIcon(action.icon, { className: 'text-base text-slate-300' })
      : '';
    const baseClasses = `w-full border border-slate-600 hover:border-slate-500 hover:bg-slate-700/40 text-slate-200 font-headline font-semibold ${compact ? 'text-[11px] py-2 px-3 min-h-[38px]' : 'text-xs py-2.5 px-4 min-h-[44px]'} rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer`;

    if (action.isFileInput) {
      const inputId = escapeHtml(action.fileInputId || 'permission-card-file-input');
      const accept = escapeHtml(action.accept || 'image/*');
      const labelId = action.id ? `id="${escapeHtml(action.id)}"` : '';
      return `
        <label ${labelId} for="${inputId}" class="relative ${baseClasses} focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-slate-900">
          ${iconHtml}
          <span>${escapeHtml(action.label)}</span>
          <input type="file" id="${inputId}" accept="${accept}" class="sr-only" />
        </label>
      `;
    }

    const btnId = action.id ? `id="${escapeHtml(action.id)}"` : '';
    return `
      <button ${btnId} type="button" class="${baseClasses}">
        ${iconHtml}
        <span>${escapeHtml(action.label)}</span>
      </button>
    `;
  };

  const renderTertiaryButton = (action) => {
    if (!action || !action.label) return '';
    const btnId = action.id ? `id="${escapeHtml(action.id)}"` : '';
    return `
      <button ${btnId} type="button" class="mt-2 min-h-[44px] min-w-[44px] px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white rounded-xl transition-colors cursor-pointer">
        ${escapeHtml(action.label)}
      </button>
    `;
  };

  return `
    <section ${safeId} data-permission-mode="${escapeHtml(mode)}" class="w-full rounded-2xl bg-slate-800/85 border border-emerald-500/35 ${compact ? 'p-3.5' : 'p-5'} flex flex-col items-center text-center shadow-lg">
      ${renderBadge()}
      <h2 ${safeTitleId} class="text-white font-headline font-bold ${compact ? 'text-sm mb-1.5' : 'text-base mb-2'} tracking-tight">
        ${safeTitle}
      </h2>
      ${safeDescription ? `
        <p class="text-slate-300 ${compact ? 'text-[11px] mb-2.5' : 'text-xs mb-3'} leading-relaxed max-w-[300px]">
          ${safeDescription}
        </p>
      ` : ''}
      ${safeSteps.length > 0 ? `
        <ol class="text-slate-300 ${compact ? 'text-[11px] p-2.5 mb-3' : 'text-xs p-3 mb-4'} leading-relaxed text-left space-y-1.5 w-full bg-slate-900/65 rounded-xl border border-slate-700/60">
          ${safeSteps.map((step, idx) => `<li>${idx + 1}. ${step}</li>`).join('')}
        </ol>
      ` : ''}
      <div class="w-full flex flex-col ${compact ? 'gap-2' : 'gap-2.5'}">
        ${renderPrimaryButton(primaryAction)}
        ${renderSecondaryButton(secondaryAction)}
      </div>
      ${renderTertiaryButton(tertiaryAction)}
    </section>
  `;
}
