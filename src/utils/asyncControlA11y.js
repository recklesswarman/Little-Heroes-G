/**
 * Shared accessibility helpers for async buttons and inputs.
 *
 * Keeps controls focusable while busy using `aria-disabled="true"` and
 * `aria-busy="true"` (plus `readonly` on inputs) instead of native `disabled`,
 * provides a uniform activation guard (`isControlBusy`), and moves focus to a
 * deterministic recovery target when an async error banner unmounts.
 */
import { escapeHtml } from './escapeHtml.js';

export const ASYNC_CONTROL_BUSY_CLASSES = 'aria-disabled:opacity-60 aria-disabled:cursor-not-allowed';

const NATIVELY_FOCUSABLE_TAGS = new Set(['A', 'AREA', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

/**
 * Renders HTML attributes for an async control without emitting native `disabled`.
 *
 * @param {object} [options]
 * @param {boolean} [options.busy=false]
 * @param {string} [options.focusKey='']
 * @param {string} [options.focusFallback='']
 * @param {boolean} [options.isInput=false]
 * @returns {string}
 */
export function renderAsyncControlAttrs({
  busy = false,
  focusKey = '',
  focusFallback = '',
  isInput = false
} = {}) {
  const attrs = [];
  if (busy) {
    attrs.push('aria-disabled="true"');
    attrs.push('aria-busy="true"');
    if (isInput) {
      attrs.push('readonly');
    }
  }
  const trimmedKey = String(focusKey || '').trim();
  if (trimmedKey) {
    attrs.push(`data-async-focus-key="${escapeHtml(trimmedKey)}"`);
  }
  const trimmedFallback = String(focusFallback || '').trim();
  if (trimmedFallback) {
    attrs.push(`data-async-focus-fallback="${escapeHtml(trimmedFallback)}"`);
  }
  return attrs.join(' ');
}

/**
 * Imperatively toggles `aria-disabled="true"`, `aria-busy="true"`, and
 * (for input/textarea controls) `readonly` without setting native `disabled`.
 *
 * @param {HTMLElement|null|undefined} el
 * @param {boolean} busy
 * @param {{ isInput?: boolean }} [options]
 */
export function setControlBusy(el, busy, { isInput } = {}) {
  if (!el) return;
  const tagName = String(el.tagName || '').toUpperCase();
  const treatAsInput = typeof isInput === 'boolean'
    ? isInput
    : (tagName === 'INPUT' || tagName === 'TEXTAREA');

  if (busy) {
    el.setAttribute?.('aria-disabled', 'true');
    el.setAttribute?.('aria-busy', 'true');
    if (treatAsInput) {
      el.setAttribute?.('readonly', '');
      el.readOnly = true;
    }
  } else {
    el.removeAttribute?.('aria-disabled');
    el.removeAttribute?.('aria-busy');
    if (treatAsInput) {
      el.removeAttribute?.('readonly');
      el.readOnly = false;
    }
  }
}

/**
 * Returns true if a control is currently busy/disabled and should ignore
 * duplicate click, keydown, or change activations.
 *
 * @param {HTMLElement|null|undefined} el
 * @returns {boolean}
 */
export function isControlBusy(el) {
  if (!el) return false;
  if (typeof el.getAttribute === 'function') {
    if (el.getAttribute('aria-disabled') === 'true') return true;
    if (el.getAttribute('aria-busy') === 'true') return true;
  }
  return Boolean(el.disabled);
}

/**
 * Resolves a recovery target (Element or comma-separated selector list),
 * applies `tabindex="-1"` when targeting a non-interactive element, and
 * focuses it safely.
 *
 * @param {HTMLElement|string|null|undefined} targetOrSelector
 * @param {{ root?: Document|HTMLElement|null, preventScroll?: boolean }} [options]
 * @returns {HTMLElement|null}
 */
export function focusRecoveryTarget(
  targetOrSelector,
  { root = typeof document !== 'undefined' ? document : null, preventScroll = false } = {}
) {
  let target = null;
  if (typeof targetOrSelector === 'string') {
    const selectors = targetOrSelector
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of selectors) {
      let candidate = null;
      if (root && typeof root.querySelector === 'function') {
        try {
          candidate = root.querySelector(sel);
        } catch {
          candidate = null;
        }
      }
      if (!candidate && typeof document !== 'undefined' && root !== document && typeof document.querySelector === 'function') {
        try {
          candidate = document.querySelector(sel);
        } catch {
          candidate = null;
        }
      }
      if (candidate) {
        target = candidate;
        break;
      }
    }
  } else if (targetOrSelector && typeof targetOrSelector === 'object') {
    target = targetOrSelector;
  }

  if (!target || typeof target.focus !== 'function') return null;

  const tagName = String(target.tagName || '').toUpperCase();
  const hasTabIndex = typeof target.hasAttribute === 'function'
    ? target.hasAttribute('tabindex')
    : target.getAttribute?.('tabindex') != null;
  if (!NATIVELY_FOCUSABLE_TAGS.has(tagName) && !hasTabIndex) {
    target.setAttribute?.('tabindex', '-1');
  }

  try {
    target.focus({ preventScroll });
  } catch {
    target.focus();
  }
  return target;
}
