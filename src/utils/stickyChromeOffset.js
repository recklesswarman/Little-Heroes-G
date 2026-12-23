/**
 * src/utils/stickyChromeOffset.js
 *
 * Measures the active sticky top header (#parent-mode-header, .app-top-header,
 * or #guest-preview-banner) with ResizeObserver and writes its rendered height
 * plus a 16px clearance buffer to `--lh-sticky-top-offset` on
 * `document.documentElement` (WCAG 2.2 SC 2.4.11, Technique C43).
 */

export const STICKY_TOP_OFFSET_VAR = '--lh-sticky-top-offset';
export const STICKY_TOP_CLEARANCE_PX = 16;

let activeObserver = null;
let observedHeader = null;

/**
 * Finds the active sticky top header inside the given root.
 * Uses single-selector queries for compatibility with lightweight DOM mocks.
 */
export function findStickyTopHeader(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') return null;
  return (
    root.querySelector('#parent-mode-header') ||
    root.querySelector('.app-top-header') ||
    root.querySelector('#guest-preview-banner') ||
    null
  );
}

/**
 * Returns the rendered border-box height of a header element in CSS pixels.
 */
export function measureStickyHeaderHeight(header) {
  if (!header) return 0;
  if (typeof header.getBoundingClientRect === 'function') {
    const rect = header.getBoundingClientRect();
    const rectHeight = Number(rect?.height);
    if (Number.isFinite(rectHeight) && rectHeight > 0) {
      return rectHeight;
    }
  }
  const offsetHeight = Number(header.offsetHeight);
  return Number.isFinite(offsetHeight) && offsetHeight > 0 ? offsetHeight : 0;
}

/**
 * Writes `--lh-sticky-top-offset` on `targetDoc.documentElement` (or removes it
 * when there is no measurable sticky header so the CSS `5rem` fallback applies).
 */
export function updateStickyTopOffset(header, targetDoc = typeof document !== 'undefined' ? document : null) {
  const style = targetDoc?.documentElement?.style;
  if (!style) return null;

  const measuredHeight = measureStickyHeaderHeight(header);
  if (measuredHeight > 0) {
    const offsetValue = `${Math.ceil(measuredHeight) + STICKY_TOP_CLEARANCE_PX}px`;
    if (typeof style.setProperty === 'function') {
      style.setProperty(STICKY_TOP_OFFSET_VAR, offsetValue);
    }
    return offsetValue;
  }

  if (typeof style.removeProperty === 'function') {
    style.removeProperty(STICKY_TOP_OFFSET_VAR);
  }
  return null;
}

/**
 * Disconnects any active ResizeObserver and releases references to detached headers.
 */
export function disconnectStickyTopOffsetObserver() {
  if (activeObserver && typeof activeObserver.disconnect === 'function') {
    activeObserver.disconnect();
  }
  activeObserver = null;
  observedHeader = null;
}

/**
 * Observes the active sticky header in `root` and keeps `--lh-sticky-top-offset`
 * synchronized as viewport width, zoom, or wrapped rows change.
 */
export function observeStickyTopChrome(
  root = typeof document !== 'undefined' ? document : null,
  { targetDoc = typeof document !== 'undefined' ? document : null } = {}
) {
  disconnectStickyTopOffsetObserver();

  const header = findStickyTopHeader(root);
  if (!header) {
    updateStickyTopOffset(null, targetDoc);
    return null;
  }

  updateStickyTopOffset(header, targetDoc);

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      if (header.isConnected === false) return;
      updateStickyTopOffset(header, targetDoc);
    });
    observer.observe(header);
    activeObserver = observer;
    observedHeader = header;
    return observer;
  }

  observedHeader = header;
  return null;
}

/**
 * Test helper for inspecting the currently observed header reference.
 */
export function getObservedStickyHeaderForTest() {
  return observedHeader;
}
