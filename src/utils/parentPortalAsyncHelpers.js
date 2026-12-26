/**
 * Shared Parent Portal async-panel error banners and failure-aware cache/retry helpers.
 * Matches the Parent Portal inline alert and 44px Retry button pattern from commit 54931bec.
 */
import { escapeHtml } from './escapeHtml.js';
import { renderIcon } from './icon.js';
import { renderAsyncControlAttrs, ASYNC_CONTROL_BUSY_CLASSES } from './asyncControlA11y.js';
import { renderSupportDetailsDisclosure } from './userFacingCopy.js';

/**
 * Renders a consistent inline error banner with an optional 44px minimum-height Retry button.
 * Retry buttons use `aria-disabled="true"` and `aria-busy="true"` instead of native `disabled`
 * so keyboard focus stays anchored across async re-renders.
 * Callers that announce errors via `announceStatus()` should leave `liveAlert` false (default)
 * so full re-renders do not double-announce; pass `liveAlert: true` only when no live announcer is used.
 * All dynamic strings and attribute values are escaped with `escapeHtml`.
 *
 * @param {object} options
 * @param {string} [options.id=''] - Optional id attribute for the alert container.
 * @param {string} [options.className=''] - Optional extra Tailwind classes for the alert container.
 * @param {string} [options.title='Something went wrong'] - Alert heading text.
 * @param {string} [options.message=''] - Alert detail text.
 * @param {string} [options.supportDetails=''] - Optional technical diagnostic string placed inside a collapsed Support details disclosure.
 * @param {string} [options.supportDetailsSummary='Support details'] - Optional summary label for the collapsed disclosure.
 * @param {string} [options.retryButtonId=''] - Optional id attribute for the Retry button.
 * @param {string} [options.retryButtonClass=''] - Optional extra Tailwind classes for the Retry button.
 * @param {string} [options.retryLabel='Retry'] - Button label text.
 * @param {boolean} [options.retryDisabled=false] - Whether the Retry button is currently busy/disabled.
 * @param {boolean} [options.showRetry=true] - Whether to render the Retry button.
 * @param {Record<string, string>|null} [options.retryDataAttrs=null] - Optional data-* attributes for the Retry button.
 * @param {string} [options.retryFocusKey=''] - Optional data-async-focus-key value (defaults to retryButtonId).
 * @param {string} [options.retryFocusFallback=''] - Optional CSS selector(s) to focus when the banner unmounts on recovery.
 * @param {boolean} [options.liveAlert=false] - Opt-in `role="alert"` wrapper when caller does not use `announceStatus()`.
 * @returns {string}
 */
export function renderAsyncErrorBanner({
  id = '',
  className = '',
  title = 'Something went wrong',
  message = '',
  supportDetails = '',
  supportDetailsSummary = 'Support details',
  retryButtonId = '',
  retryButtonClass = '',
  retryLabel = 'Retry',
  retryDisabled = false,
  showRetry = true,
  retryDataAttrs = null,
  retryFocusKey = '',
  retryFocusFallback = '',
  liveAlert = false
} = {}) {
  const trimmedId = String(id || '').trim();
  const idAttr = trimmedId ? ` id="${escapeHtml(trimmedId)}"` : '';
  const extraClass = String(className || '').trim();
  const wrapperClass = [
    'rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3.5 flex flex-col gap-2',
    extraClass
  ].filter(Boolean).join(' ');

  const safeTitle = escapeHtml(String(title || 'Something went wrong'));
  const trimmedMessage = String(message || '').trim();
  const messageHtml = trimmedMessage
    ? `<p class="text-xs text-on-surface-variant font-semibold mt-0.5">${escapeHtml(trimmedMessage)}</p>`
    : '';
  const supportDetailsHtml = renderSupportDetailsDisclosure({
    summary: supportDetailsSummary,
    details: supportDetails,
    className: 'pt-1 border-t border-rose-500/20'
  });

  let retryBtnHtml = '';
  const trimmedRetryLabel = String(retryLabel || '').trim();
  if (showRetry && trimmedRetryLabel) {
    const trimmedBtnId = String(retryButtonId || '').trim();
    const btnIdAttr = trimmedBtnId ? ` id="${escapeHtml(trimmedBtnId)}"` : '';
    const extraBtnClass = String(retryButtonClass || '').trim();
    const btnClass = [
      'min-h-[44px] px-4 py-2 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black transition-all active:scale-95 shrink-0 self-start sm:self-center cursor-pointer',
      ASYNC_CONTROL_BUSY_CLASSES,
      extraBtnClass
    ].filter(Boolean).join(' ');

    let dataAttrStr = '';
    if (retryDataAttrs && typeof retryDataAttrs === 'object') {
      dataAttrStr = Object.entries(retryDataAttrs)
        .filter(([k]) => /^data-[a-z0-9-]+$/i.test(String(k)))
        .map(([k, v]) => ` ${escapeHtml(k)}="${escapeHtml(String(v ?? ''))}"`)
        .join('');
    }

    const asyncAttrs = renderAsyncControlAttrs({
      busy: Boolean(retryDisabled),
      focusKey: String(retryFocusKey || trimmedBtnId || '').trim(),
      focusFallback: String(retryFocusFallback || '').trim()
    });
    const asyncAttrStr = asyncAttrs ? ` ${asyncAttrs}` : '';

    retryBtnHtml = `<button${btnIdAttr} type="button"${dataAttrStr}${asyncAttrStr} class="${escapeHtml(btnClass)}">${escapeHtml(trimmedRetryLabel)}</button>`;
  }

  const roleAttr = liveAlert ? ' role="alert"' : '';

  return `
    <div${idAttr} class="${escapeHtml(wrapperClass)}"${roleAttr}>
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-start gap-3 min-w-0">
          <div class="w-8 h-8 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0 mt-0.5">
            ${renderIcon('warning', { className: 'text-base' })}
          </div>
          <div class="min-w-0">
            <h4 class="text-xs sm:text-sm font-black text-rose-200">${safeTitle}</h4>
            ${messageHtml}
          </div>
        </div>
        ${retryBtnHtml}
      </div>
      ${supportDetailsHtml}
    </div>`;
}

/**
 * Failure-aware cache-and-retry helper that tracks successful load timestamps (`loadedAt`)
 * separately from failed attempt timestamps (`failedAt`).
 *
 * - Passive re-renders (`force = false`) respect `staleMs` after success and `retryMs` after failure.
 * - Explicit manual retries (`force = true`) always bypass both timers (unless a request is already in flight).
 *
 * @param {object} [options]
 * @param {number} [options.staleMs=Infinity] - How long a successful entry stays fresh for passive renders.
 * @param {number} [options.retryMs=0] - Passive backoff duration after a failed attempt.
 * @param {() => number} [options.now] - Clock function returning current epoch ms.
 */
export function createRetryableCache({
  staleMs = Infinity,
  retryMs = 0,
  now = () => Date.now()
} = {}) {
  const entries = new Map();
  const inFlight = new Set();

  function get(key = 'default') {
    return entries.get(key) || null;
  }

  function isLoading(key = 'default') {
    return inFlight.has(key);
  }

  function shouldFetch(key = 'default', { force = false } = {}) {
    if (inFlight.has(key)) return false;
    if (force) return true;
    const entry = entries.get(key);
    if (!entry) return true;
    const currentNow = now();
    if (entry.failedAt > 0) {
      return retryMs <= 0 || (currentNow - entry.failedAt) >= retryMs;
    }
    if (entry.loadedAt > 0) {
      if (staleMs === Infinity) return false;
      return (currentNow - entry.loadedAt) >= staleMs;
    }
    return true;
  }

  function begin(key = 'default') {
    inFlight.add(key);
  }

  function end(key = 'default') {
    inFlight.delete(key);
  }

  function recordSuccess(key = 'default', value) {
    entries.set(key, {
      value,
      loadedAt: now(),
      failedAt: 0,
      error: null
    });
    return entries.get(key);
  }

  function recordFailure(key = 'default', error = 'Request failed') {
    const prev = entries.get(key);
    entries.set(key, {
      value: prev ? prev.value : null,
      loadedAt: prev ? prev.loadedAt : 0,
      failedAt: now(),
      error: String(error || 'Request failed')
    });
    return entries.get(key);
  }

  function clear(key = 'default') {
    entries.delete(key);
    inFlight.delete(key);
  }

  function clearAll() {
    entries.clear();
    inFlight.clear();
  }

  return {
    get,
    isLoading,
    shouldFetch,
    begin,
    end,
    recordSuccess,
    recordFailure,
    clear,
    clearAll
  };
}
