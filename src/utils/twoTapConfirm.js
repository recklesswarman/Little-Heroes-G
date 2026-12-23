import { store } from '../state/store.js';
import { createAdjustableTimer } from './adjustableTimer.js';
import { buildLabelInName, syncLabelInName } from './ariaControls.js';
import { announceStatus } from './liveAnnouncer.js';
import { COINS } from './userCopy.js';

/** Armed styling for currency-spending buttons in the kid shops. */
export const SHOP_ARMED_CLASS =
  'bg-error-container! text-on-error-container! border-error/40! shadow-[0_4px_16px_rgba(239,68,68,0.35)]';

/** Armed styling for icon-only delete buttons that expand into a "Confirm" pill. */
export const ARMED_DELETE_PILL_CLASS = 'min-h-[44px] px-3 py-1.5 rounded-full bg-error-container text-on-error-container border border-error/40 font-headline text-xs font-black hover:brightness-110 whitespace-nowrap';

/**
 * Formats an inline two-tap confirmation label showing exact purchase cost,
 * e.g. "Confirm 50 Coins + 2 Sparks" or "Confirm 25 Points".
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

function resolveDynamic(value) {
  return typeof value === 'function' ? value() : value;
}

const BASIC_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'"
};

function decodeBasicEntities(text) {
  return String(text || '').replace(
    /&(?:amp|lt|gt|quot|#39);/g,
    (entity) => BASIC_ENTITY_MAP[entity]
  );
}

/**
 * Extracts visible (non-aria-hidden) text from an HTML fragment so armed buttons
 * that swap innerHTML (for example, icon + "Confirm" span) keep visible text at
 * the start of their accessible name (WCAG 2.2 SC 2.5.3 Label in Name, G208).
 */
function extractVisibleTextFromHtml(html) {
  if (!html) return '';
  const withoutHidden = String(html).replace(
    /<([a-z0-9-]+)\b[^>]*\baria-hidden\s*=\s*["']true["'][^>]*>[\s\S]*?<\/\1>/gi,
    ' '
  );
  const plain = decodeBasicEntities(withoutHidden.replace(/<[^>]+>/g, ' '));
  return plain.replace(/\s+/g, ' ').trim();
}

/**
 * Shared accessible two-tap confirmation for destructive buttons (no browser dialogs).
 *
 * - First tap arms the button, updates its visible label/HTML and synchronized
 *   `aria-label` (WCAG 2.2 SC 2.5.3 G208 & SC 4.1.2 ARIA14/G108), mounts an
 *   inline Cancel button, and starts a household-scaled timer (`standard`,
 *   `extended` 10x, or `off`).
 * - Second tap disarms and executes `action()`.
 * - Inline Cancel or Escape disarms (`reason: 'canceled'`), restores the
 *   original `aria-label`, announces cancellation, and returns focus to `btn`.
 * - Timer expiration disarms (`reason: 'expired'`), restores the original
 *   `aria-label`, announces timeout politely via `announceStatus` (SC 4.1.3
 *   ARIA22), and returns focus to `btn` only if `cancelBtn` held focus (SC 2.4.3
 *   G59) and `btn` is still connected to the DOM.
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
    armedAriaLabel = null,
    armedAnnouncement = null,
    cancelAnnouncement = 'Confirmation canceled.',
    stopPropagation = false,
    timerMode = null
  } = {}
) {
  if (!btn) return;
  // Icon-only buttons pass armedHtml (their whole content is swapped); others
  // swap the text of their [data-confirm-label] or first non-icon label span.
  // armedLabel, armedHtml, armedTitle, armedAriaLabel and armedAnnouncement
  // may be strings or functions evaluated at arm time.
  const labelEl = armedHtml
    ? null
    : (btn.querySelector?.('[data-confirm-label]') || btn.querySelector?.('span:not(.material-symbols-outlined)') || btn);
  const originalLabel = labelEl ? labelEl.textContent : null;
  const originalHtml = armedHtml ? btn.innerHTML : null;
  const originalTitle = typeof btn.getAttribute === 'function' ? btn.getAttribute('title') : null;
  const hadOriginalAriaLabel = typeof btn.hasAttribute === 'function'
    ? btn.hasAttribute('aria-label')
    : (typeof btn.getAttribute === 'function' && btn.getAttribute('aria-label') !== null);
  const originalAriaLabel = typeof btn.getAttribute === 'function'
    ? btn.getAttribute('aria-label')
    : null;
  const armedClasses = armedClass ? String(armedClass).split(/\s+/).filter(Boolean) : [];
  let armed = {};

  let timer = null;
  let cancelBtn = null;
  let escapeHandler = null;

  const restoreAriaLabel = () => {
    if (hadOriginalAriaLabel) {
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-label', originalAriaLabel ?? '');
      }
    } else if (typeof btn.removeAttribute === 'function') {
      btn.removeAttribute('aria-label');
    }
  };

  const applyArmedAriaLabel = () => {
    if (typeof btn.setAttribute !== 'function') return;
    const visibleArmedHtmlText = extractVisibleTextFromHtml(armed.html);
    if (visibleArmedHtmlText) {
      const context = armed.ariaLabel || originalAriaLabel || armed.title || '';
      btn.setAttribute('aria-label', buildLabelInName(visibleArmedHtmlText, context));
      return;
    }
    const explicit = typeof armed.ariaLabel === 'string' ? armed.ariaLabel.trim() : '';
    if (explicit) {
      btn.setAttribute('aria-label', explicit);
      return;
    }
    const fallbackLabel = buildLabelInName(armed.title || armed.label, originalAriaLabel || '');
    if (fallbackLabel) {
      btn.setAttribute('aria-label', fallbackLabel);
    }
  };

  const setArmedView = (isArmed) => {
    if (labelEl) {
      if (isArmed) {
        const context = armed.ariaLabel || originalAriaLabel || originalLabel || '';
        syncLabelInName(btn, armed.label, context, { labelEl });
      } else {
        labelEl.textContent = originalLabel;
        restoreAriaLabel();
      }
    } else {
      btn.innerHTML = isArmed ? armed.html : originalHtml;
      if (isArmed) {
        applyArmedAriaLabel();
      } else {
        restoreAriaLabel();
      }
    }
    if (armed.title && typeof btn.setAttribute === 'function') {
      btn.setAttribute('title', isArmed ? armed.title : (originalTitle || ''));
    }
    if (armedClasses.length && btn.classList) {
      armedClasses.forEach((cls) => {
        if (isArmed) btn.classList.add(cls);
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

  const disarm = ({ reason = 'confirmed' } = {}) => {
    if (timer) {
      timer.cancel();
      timer = null;
    }
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const cancelHadFocus = Boolean(
      cancelBtn
      && activeEl
      && (activeEl === cancelBtn || (typeof cancelBtn.contains === 'function' && cancelBtn.contains(activeEl)))
    );
    removeCancelControl();
    if (btn.dataset) {
      delete btn.dataset.confirmArmed;
    }
    setArmedView(false);

    const isBtnConnected = btn.isConnected !== false;
    if (!isBtnConnected) {
      return;
    }

    if (reason === 'canceled') {
      announceStatus(cancelAnnouncement, { politeness: 'polite' });
      if (typeof btn.focus === 'function') btn.focus();
    } else if (reason === 'expired') {
      announceStatus('Confirmation timed out. Action canceled.', { politeness: 'polite' });
      if (cancelHadFocus && typeof btn.focus === 'function') btn.focus();
    }
  };

  const mountCancelControl = () => {
    removeCancelControl();
    escapeHandler = (e) => {
      // A re-render can drop an armed button: release the document listener and timer.
      if (btn.isConnected === false) {
        disarm();
        return;
      }
      if (e && e.key === 'Escape' && btn.dataset?.confirmArmed === '1') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        disarm({ reason: 'canceled' });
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
      cancelBtn.className = 'inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-xl bg-surface-container-highest hover:bg-surface-bright text-on-surface border border-outline-variant font-headline text-xs font-black focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer shrink-0 relative z-10';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', (e) => {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        disarm({ reason: 'canceled' });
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
    if (stopPropagation) e?.stopPropagation?.();
    if (btn.disabled) return;
    if (btn.dataset?.confirmArmed === '1') {
      disarm({ reason: 'confirmed' });
      action(e);
      return;
    }
    if (btn.dataset) {
      btn.dataset.confirmArmed = '1';
    }
    armed = {
      label: resolveDynamic(armedLabel),
      html: resolveDynamic(armedHtml),
      title: resolveDynamic(armedTitle),
      ariaLabel: resolveDynamic(armedAriaLabel)
    };
    setArmedView(true);
    mountCancelControl();
    announceStatus(
      resolveDynamic(armedAnnouncement) || 'Action armed. Activate again to confirm, or press Cancel or Escape.',
      { politeness: 'polite' }
    );

    const resolvedTimerMode = timerMode || store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
    timer = createAdjustableTimer({
      durationMs: windowMs,
      timerMode: resolvedTimerMode,
      warnAtMs: 0,
      onExpire: () => disarm({ reason: 'expired' })
    });
    timer.start();
  });
}
