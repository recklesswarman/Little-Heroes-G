import { store } from '../state/store.js';
import { createAdjustableTimer } from './adjustableTimer.js';
import { announceStatus } from './liveAnnouncer.js';
import { COINS } from './userCopy.js';

export const SHOP_ARMED_CLASS =
  'bg-error-container! text-on-error-container! border-error/40! shadow-[0_4px_16px_rgba(239,68,68,0.35)]';

/**
 * Formats an inline two-tap confirmation label showing exact purchase cost.
 * Examples:
 * - "Confirm 50 Coins"
 * - "Confirm 50 Coins + 2 Sparks"
 * - "Confirm 2 Sparks"
 * - "Confirm 25 Points"
 */
export function formatPurchaseConfirmLabel({ coins = 0, sparks = 0, points = 0 } = {}) {
  const safeCoins = Math.max(0, Number(coins) || 0);
  const safeSparks = Math.max(0, Number(sparks) || 0);
  const safePoints = Math.max(0, Number(points) || 0);

  const parts = [];
  if (safeCoins > 0) {
    parts.push(`${safeCoins} ${safeCoins === 1 ? 'Coin' : COINS}`);
  }
  if (safeSparks > 0) {
    parts.push(`${safeSparks} ${safeSparks === 1 ? 'Spark' : 'Sparks'}`);
  }
  if (safePoints > 0) {
    parts.push(`${safePoints} ${safePoints === 1 ? 'Point' : 'Points'}`);
  }

  if (parts.length === 0) return 'Confirm Free';
  return `Confirm ${parts.join(' + ')}`;
}

/**
 * Two-tap confirmation for destructive or currency-spending buttons (no browser dialogs).
 * The first tap arms the button and changes its label; a second tap within the
 * household-scaled window runs the action. Supports inline Cancel (44x44px min),
 * Escape to disarm, Extended (10x), and Off (stays armed until confirmed/canceled).
 */
export function attachTwoTapConfirm(
  btn,
  action,
  {
    windowMs = 4000,
    armedLabel = 'Tap again to confirm',
    armedHtml = null,
    armedTitle = null,
    armedClass = null,
    stopPropagation = false,
    armAnnouncement = 'Action armed. Activate again to confirm, or press Cancel or Escape.',
    cancelAnnouncement = 'Confirmation canceled.'
  } = {}
) {
  if (!btn) return;
  // Icon-only buttons pass armedHtml (their whole content is swapped); multi-span
  // buttons can mark their text span with [data-confirm-label]; others swap the
  // text of their first non-icon label span or the button itself.
  const labelEl = armedHtml
    ? null
    : (btn.querySelector('[data-confirm-label]') || btn.querySelector('span:not(.material-symbols-outlined)') || btn);
  const originalLabel = labelEl ? labelEl.textContent : null;
  const originalHtml = armedHtml ? btn.innerHTML : null;
  const originalTitle = btn.getAttribute ? btn.getAttribute('title') : null;
  const armedClasses = armedClass ? String(armedClass).split(/\s+/).filter(Boolean) : [];
  let timer = null;
  let cancelBtn = null;
  let escapeHandler = null;

  const setArmedView = (armed) => {
    if (labelEl) labelEl.textContent = armed ? armedLabel : originalLabel;
    else btn.innerHTML = armed ? armedHtml : originalHtml;
    if (armedTitle && btn.setAttribute) btn.setAttribute('title', armed ? armedTitle : (originalTitle || ''));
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
    delete btn.dataset.confirmArmed;
    setArmedView(false);
    if (canceled) {
      announceStatus(cancelAnnouncement, { politeness: 'polite' });
      if (typeof btn.focus === 'function') btn.focus();
    }
  };

  const mountCancelControl = () => {
    removeCancelControl();
    escapeHandler = (e) => {
      if (btn.isConnected === false) {
        disarm();
        return;
      }
      if (e && e.key === 'Escape' && btn.dataset.confirmArmed === '1') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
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
      cancelBtn.className =
        'inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-xl bg-surface-container-highest hover:bg-surface-bright text-on-surface border border-outline-variant font-headline text-xs font-black focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer relative z-10';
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
    if (btn.disabled) return;
    if (btn.dataset.confirmArmed === '1') {
      disarm();
      action(e);
      return;
    }
    btn.dataset.confirmArmed = '1';
    setArmedView(true);
    mountCancelControl();
    announceStatus(armAnnouncement, { politeness: 'polite' });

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
