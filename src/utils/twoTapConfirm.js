import { store } from '../state/store.js';
import { announceStatus } from './ariaControls.js';
import { createAdjustableTimer } from './adjustableTimer.js';

function resolveDynamic(value) {
  return typeof value === 'function' ? value() : value;
}

/**
 * Two-tap confirmation for destructive or bulk parent controls (no browser dialogs).
 * The first tap arms the button and updates its label/content; a second tap within
 * the household-scaled window runs the action. Supports inline Cancel, Escape to
 * disarm, focus restoration, Extended (10x), and Off (stays armed until confirmed/canceled).
 *
 * Options `armedLabel`, `armedHtml`, `armedTitle`, `armedAriaLabel`, and
 * `armedAnnouncement` may be either static strings or functions evaluated at arm time.
 */
export function attachTwoTapConfirm(
  btn,
  action,
  {
    windowMs = 4000,
    armedLabel = 'Tap again to confirm',
    armedHtml = null,
    armedTitle = null,
    armedAriaLabel = null,
    armedClass = null,
    armedAnnouncement = null,
    stopPropagation = false
  } = {}
) {
  if (!btn) return;
  // Icon-only buttons pass armedHtml (their whole content is swapped); others
  // swap the text of their label span.
  const usesHtml = armedHtml !== null && armedHtml !== undefined;
  const labelEl = usesHtml ? null : (btn.querySelector?.('span:not(.material-symbols-outlined)') || btn);
  const originalLabel = labelEl ? labelEl.textContent : null;
  const originalHtml = usesHtml ? btn.innerHTML : null;
  const originalTitle = btn.getAttribute ? btn.getAttribute('title') : null;
  const originalAriaLabel = btn.getAttribute ? btn.getAttribute('aria-label') : null;
  const armedClasses = armedClass ? String(armedClass).split(/\s+/).filter(Boolean) : [];
  let timer = null;
  let cancelBtn = null;
  let escapeHandler = null;

  const setArmedView = (armed, resolved = {}) => {
    if (labelEl) {
      labelEl.textContent = armed ? resolved.label : originalLabel;
    } else {
      btn.innerHTML = armed ? resolved.html : originalHtml;
    }
    if (resolved.title && btn.setAttribute) {
      btn.setAttribute('title', armed ? resolved.title : (originalTitle || ''));
    } else if (!armed && originalTitle !== null && btn.setAttribute) {
      btn.setAttribute('title', originalTitle);
    }
    if (armed && resolved.ariaLabel && btn.setAttribute) {
      btn.setAttribute('aria-label', resolved.ariaLabel);
    } else if (!armed) {
      if (originalAriaLabel !== null && btn.setAttribute) {
        btn.setAttribute('aria-label', originalAriaLabel);
      } else if (armedAriaLabel && btn.removeAttribute) {
        btn.removeAttribute('aria-label');
      }
    }
    if (armedClasses.length && btn.classList) {
      armedClasses.forEach((cls) => {
        if (armed) btn.classList.add(cls);
        else btn.classList.remove(cls);
      });
    }
  };

  const removeCancelControl = () => {
    if (cancelBtn) {
      const cancelParent = cancelBtn.parentNode || cancelBtn.parentElement;
      if (typeof cancelBtn.remove === 'function') {
        cancelBtn.remove();
      } else if (cancelParent && typeof cancelParent.removeChild === 'function') {
        cancelParent.removeChild(cancelBtn);
      }
      cancelBtn = null;
    }
    if (escapeHandler) {
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', escapeHandler);
      }
      if (typeof btn.removeEventListener === 'function') {
        btn.removeEventListener('keydown', escapeHandler);
      }
      escapeHandler = null;
    }
  };

  const disarm = ({ canceled = false } = {}) => {
    if (timer) {
      timer.cancel();
      timer = null;
    }
    removeCancelControl();
    if (btn.dataset) delete btn.dataset.confirmArmed;
    setArmedView(false);
    if (canceled) {
      announceStatus('Confirmation canceled.', { politeness: 'polite' });
      if (typeof btn.focus === 'function') btn.focus();
    }
  };

  const mountCancelControl = () => {
    removeCancelControl();
    escapeHandler = (e) => {
      if (e && e.key === 'Escape' && btn.dataset?.confirmArmed === '1') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        disarm({ canceled: true });
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', escapeHandler);
    }
    if (typeof btn.addEventListener === 'function') {
      btn.addEventListener('keydown', escapeHandler);
    }

    const parent = btn.parentNode || btn.parentElement;
    if (typeof document !== 'undefined' && typeof document.createElement === 'function' && parent) {
      cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('data-confirm-cancel', '1');
      cancelBtn.setAttribute('aria-label', 'Cancel confirmation');
      cancelBtn.className = 'inline-flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full bg-surface-container-highest hover:bg-surface-bright text-on-surface border border-outline-variant font-headline text-xs font-black focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', (e) => {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        disarm({ canceled: true });
      });
      if (typeof btn.insertAdjacentElement === 'function') {
        btn.insertAdjacentElement('afterend', cancelBtn);
      } else if (typeof parent.insertBefore === 'function') {
        parent.insertBefore(cancelBtn, btn.nextSibling || null);
      } else if (typeof parent.appendChild === 'function') {
        parent.appendChild(cancelBtn);
      }
    }
  };

  btn.addEventListener('click', (e) => {
    if (stopPropagation && e && typeof e.stopPropagation === 'function') {
      e.stopPropagation();
    }
    if (btn.dataset?.confirmArmed === '1') {
      disarm();
      action();
      return;
    }
    if (!btn.dataset) btn.dataset = {};
    btn.dataset.confirmArmed = '1';

    const resolved = {
      label: resolveDynamic(armedLabel),
      html: usesHtml ? resolveDynamic(armedHtml) : null,
      title: armedTitle ? resolveDynamic(armedTitle) : null,
      ariaLabel: armedAriaLabel ? resolveDynamic(armedAriaLabel) : null
    };
    setArmedView(true, resolved);
    mountCancelControl();

    const announcement = armedAnnouncement
      ? resolveDynamic(armedAnnouncement)
      : 'Action armed. Activate again to confirm, or press Cancel or Escape.';
    announceStatus(announcement, { politeness: 'polite' });

    const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
    timer = createAdjustableTimer({
      durationMs: windowMs,
      timerMode,
      warnAtMs: 0,
      onExpire: () => disarm()
    });
    timer.start();
  });
}

export const ARMED_DELETE_PILL_CLASS = 'min-h-[44px] px-3 py-1.5 rounded-full bg-error-container text-on-error-container border border-error/40 font-headline text-xs font-black hover:brightness-110 whitespace-nowrap';
