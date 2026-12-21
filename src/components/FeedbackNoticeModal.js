import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';

const TONE_STYLES = {
  warning: {
    defaultIcon: 'warning',
    cardBorder: 'border-[#ffb147]/40',
    emblemBorder: 'border-[#ffb147]/50',
    accentText: 'text-[#ffb147]',
    pillBorder: 'border-[#ffb147]/40',
    pillText: 'text-[#ffd6a7]',
    bannerBg: 'bg-surface-container/95 border-[#ffb147]/50',
    bannerBadgeBg: 'bg-[#ffb147]/15 text-[#ffb147]',
    role: 'alert',
    ariaLive: 'assertive'
  },
  error: {
    defaultIcon: 'error',
    cardBorder: 'border-[#ffb4ab]/45',
    emblemBorder: 'border-[#ffb4ab]/55',
    accentText: 'text-[#ffb4ab]',
    pillBorder: 'border-[#ffb4ab]/45',
    pillText: 'text-[#ffdad6]',
    bannerBg: 'bg-surface-container/95 border-[#ffb4ab]/55',
    bannerBadgeBg: 'bg-[#ffb4ab]/15 text-[#ffb4ab]',
    role: 'alert',
    ariaLive: 'assertive'
  },
  success: {
    defaultIcon: 'check_circle',
    cardBorder: 'border-primary/40',
    emblemBorder: 'border-primary/50',
    accentText: 'text-primary',
    pillBorder: 'border-primary/40',
    pillText: 'text-primary-fixed',
    bannerBg: 'bg-surface-container/95 border-primary/50',
    bannerBadgeBg: 'bg-primary/15 text-primary',
    role: 'status',
    ariaLive: 'polite'
  },
  info: {
    defaultIcon: 'info',
    cardBorder: 'border-[#22d3ee]/40',
    emblemBorder: 'border-[#22d3ee]/50',
    accentText: 'text-[#22d3ee]',
    pillBorder: 'border-[#22d3ee]/40',
    pillText: 'text-[#8aebff]',
    bannerBg: 'bg-surface-container/95 border-[#22d3ee]/50',
    bannerBadgeBg: 'bg-[#22d3ee]/15 text-[#22d3ee]',
    role: 'status',
    ariaLive: 'polite'
  }
};

function getToneConfig(tone) {
  return TONE_STYLES[tone] || TONE_STYLES.info;
}

function renderNoticeEmblem(notice, toneConfig) {
  const rawImageSrc = notice.assetUrl || notice.image;
  const validatedRawImageSrc =
    rawImageSrc && rawImageSrc !== 'undefined' && rawImageSrc !== 'null'
      ? safeImageUrl(rawImageSrc, '')
      : '';
  const imageSrc = validatedRawImageSrc ? safeImageUrl(resolvePublicAssetUrl(validatedRawImageSrc), '') : '';

  const fallbackIcon = toneConfig.defaultIcon;
  const iconHtml = renderIcon(notice.icon || fallbackIcon, {
    className: `text-[32px] ${toneConfig.accentText}`,
    filled: true,
    safe: true,
    fallback: fallbackIcon
  });

  if (imageSrc) {
    return `
      <div class="w-16 h-16 rounded-full bg-surface-container-high border ${toneConfig.emblemBorder} flex items-center justify-center overflow-hidden shrink-0">
        <img
          src="${escapeHtml(imageSrc)}"
          alt="${escapeHtml(notice.title || 'Notice')}"
          class="w-12 h-12 object-contain"
          onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';"
        />
        <span class="hidden items-center justify-center">${iconHtml}</span>
      </div>
    `;
  }

  return `
    <div class="w-16 h-16 rounded-full bg-surface-container-high border ${toneConfig.emblemBorder} flex items-center justify-center shrink-0">
      ${iconHtml}
    </div>
  `;
}

export function renderFeedbackNoticeModal() {
  const state = store.getState();
  const notice = state.feedbackNotice;
  if (!notice) return '';

  const isParentView = (view) => view === 'parent_portal' || view === 'parent_studio';
  const isParentPortal = isParentView(state.activeView);

  // Notices created inside Parent Portal / Parent Studio must never leak into kid views.
  if (!isParentPortal && isParentView(notice.originView)) {
    return '';
  }

  const toneConfig = getToneConfig(notice.tone);
  const titleText = escapeHtml(notice.title || 'Notice');
  const messageText = escapeHtml(notice.message || '');
  const pillText = notice.pill ? escapeHtml(notice.pill) : '';
  const hasAction = Boolean(notice.actionLabel && typeof notice.onAction === 'function');
  const actionText = hasAction ? escapeHtml(notice.actionLabel) : '';

  // Non-blocking top status banner in Parent Portal
  if (isParentPortal) {
    const iconHtml = renderIcon(notice.icon || toneConfig.defaultIcon, {
      className: 'text-xl',
      filled: true,
      safe: true,
      fallback: toneConfig.defaultIcon
    });

    return `
      <div id="feedback-notice-banner" role="${toneConfig.role}" aria-live="${toneConfig.ariaLive}" class="fixed top-16 sm:top-18 md:top-20 left-0 right-0 z-[55] px-3 sm:px-6 pt-3 pointer-events-none">
        <div class="pointer-events-auto max-w-3xl mx-auto ${toneConfig.bannerBg} backdrop-blur-md border rounded-2xl shadow-xl px-4 py-3 flex items-start sm:items-center gap-3">
          <div class="w-10 h-10 rounded-xl ${toneConfig.bannerBadgeBg} flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
            ${iconHtml}
          </div>
          <div class="min-w-0 flex-1 text-left">
            <p id="feedback-notice-title" class="font-headline text-sm sm:text-base font-bold ${toneConfig.accentText} leading-snug">
              ${titleText}
            </p>
            ${messageText ? `<p class="font-body text-xs sm:text-sm text-on-surface leading-relaxed mt-0.5 whitespace-pre-line">${messageText}</p>` : ''}
            ${pillText ? `<span class="inline-flex items-center mt-1.5 bg-surface-container-low border ${toneConfig.pillBorder} rounded-full px-3 py-0.5 font-body text-xs font-semibold ${toneConfig.pillText}">${pillText}</span>` : ''}
          </div>
          ${hasAction ? `
            <button id="feedback-notice-action-btn" type="button" class="shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black uppercase tracking-wide active:scale-95 transition-all">
              ${actionText}
            </button>
          ` : ''}
          ${renderIconButton({
            icon: 'close',
            label: 'Dismiss notice',
            id: 'feedback-notice-dismiss-btn',
            className: 'shrink-0 w-10 h-10 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface flex items-center justify-center transition-colors',
            iconClass: 'text-lg'
          })}
        </div>
      </div>
    `;
  }

  // Calm centered modal card in kid views (no WebGL shader, no stars, no confetti, no countdown)
  const buttonText = escapeHtml(notice.buttonLabel || (hasAction ? 'Not Now' : 'OK, Got It'));

  return `
    <div id="feedback-notice-backdrop" class="fixed inset-0 z-[65] bg-surface-container-lowest/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 select-none">
      <div ${modalDialogAttrs('feedback-notice', 'feedback-notice-title')} class="w-full max-w-sm bg-surface-container rounded-2xl border ${toneConfig.cardBorder} shadow-2xl p-6 flex flex-col items-center text-center gap-4">
        ${renderNoticeEmblem(notice, toneConfig)}

        <h2 id="feedback-notice-title" class="font-headline text-xl sm:text-2xl font-bold ${toneConfig.accentText} tracking-tight uppercase leading-snug">
          ${titleText}
        </h2>

        ${messageText ? `<p class="font-body text-sm sm:text-base text-on-surface leading-relaxed whitespace-pre-line">${messageText}</p>` : ''}

        ${
          pillText
            ? `
          <div class="bg-surface-container-low border ${toneConfig.pillBorder} rounded-full px-4 py-2 inline-flex items-center justify-center">
            <span class="font-body text-sm font-semibold ${toneConfig.pillText}">
              ${pillText}
            </span>
          </div>
        `
            : ''
        }

        ${hasAction ? `
          <div class="w-full flex flex-col gap-2.5 mt-1">
            <button id="feedback-notice-action-btn" type="button" class="w-full min-h-[48px] bg-[#22d3ee] hover:bg-[#8aebff] text-[#00363e] rounded-xl font-headline text-base font-bold uppercase tracking-wide flex items-center justify-center active:scale-95 transition-all duration-150">
              ${actionText}
            </button>
            <button id="feedback-notice-dismiss-btn" type="button" class="w-full min-h-[48px] bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant rounded-xl font-headline text-sm font-bold uppercase tracking-wide flex items-center justify-center active:scale-95 transition-all duration-150">
              ${buttonText}
            </button>
          </div>
        ` : `
          <button id="feedback-notice-dismiss-btn" type="button" class="w-full min-h-[48px] bg-[#22d3ee] hover:bg-[#8aebff] text-[#00363e] rounded-xl font-headline text-base font-bold uppercase tracking-wide flex items-center justify-center active:scale-95 transition-all duration-150 mt-1">
            ${buttonText}
          </button>
        `}
      </div>
    </div>
  `;
}

export function dismissFeedbackNoticeModal() {
  if (!store.getState().feedbackNotice) return false;
  store.closeNotice();
  return true;
}

export function attachFeedbackNoticeModalListeners() {
  const actionBtn = document.getElementById('feedback-notice-action-btn');
  if (actionBtn) {
    actionBtn.addEventListener('click', () => {
      const notice = store.getState().feedbackNotice;
      const onAction = notice?.onAction;
      if (typeof Sound?.click === 'function') Sound.click();
      dismissFeedbackNoticeModal();
      if (typeof onAction === 'function') {
        onAction();
      }
    });
  }

  const dismissBtn = document.getElementById('feedback-notice-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (typeof Sound?.click === 'function') Sound.click();
      dismissFeedbackNoticeModal();
    });
  }

  const backdrop = document.getElementById('feedback-notice-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        if (typeof Sound?.click === 'function') Sound.click();
        dismissFeedbackNoticeModal();
      }
    });
  }
}
