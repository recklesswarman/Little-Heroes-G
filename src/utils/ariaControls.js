import { escapeHtml } from './escapeHtml.js';

function serializeDataAttrs(dataAttrs) {
  if (!dataAttrs || typeof dataAttrs !== 'object') return '';
  return Object.entries(dataAttrs)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => {
      const attrName = key.startsWith('data-') ? key : `data-${key}`;
      return ` ${attrName}="${escapeHtml(value)}"`;
    })
    .join('');
}

function serializeOptionalAttrs({ id, className, ariaLabel, title, disabled }) {
  let attrs = '';
  if (id) attrs += ` id="${escapeHtml(id)}"`;
  if (className) attrs += ` class="${escapeHtml(className)}"`;
  if (ariaLabel) attrs += ` aria-label="${escapeHtml(ariaLabel)}"`;
  if (title) attrs += ` title="${escapeHtml(title)}"`;
  if (disabled) attrs += ' disabled';
  return attrs;
}

/**
 * Renders a native <button type="button"> navigation item.
 * Sets aria-current="page" only when active is truthy.
 */
export function renderNavItem({
  id,
  active = false,
  className = '',
  dataAttrs,
  ariaLabel,
  title,
  disabled = false,
  content = ''
} = {}) {
  const currentAttr = active ? ' aria-current="page"' : '';
  return `<button type="button"${serializeOptionalAttrs({ id, className, ariaLabel, title, disabled })}${serializeDataAttrs(dataAttrs)}${currentAttr}>${content}</button>`;
}

/**
 * Renders a role="tablist" container with roving tabindex role="tab" buttons.
 * Uses aria-selected (never aria-pressed) and links each tab via id and aria-controls.
 */
export function renderTabList({
  id,
  className = '',
  ariaLabel,
  items = []
} = {}) {
  const hasSelected = items.some((item) => Boolean(item.selected));
  const fallbackIndex = hasSelected
    ? -1
    : items.findIndex((item) => !item.disabled);

  const buttonsHtml = items
    .map((item, idx) => {
      const isSelected = Boolean(item.selected);
      const tabIndex = isSelected || (!hasSelected && idx === fallbackIndex) ? '0' : '-1';
      const controlsAttr = item.controls ? ` aria-controls="${escapeHtml(item.controls)}"` : '';
      return `<button type="button" role="tab"${serializeOptionalAttrs({
        id: item.id,
        className: item.className,
        ariaLabel: item.ariaLabel,
        title: item.title,
        disabled: Boolean(item.disabled)
      })}${serializeDataAttrs(item.dataAttrs)} aria-selected="${isSelected ? 'true' : 'false'}" tabindex="${tabIndex}"${controlsAttr}>${item.content || ''}</button>`;
    })
    .join('');

  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
  const labelAttr = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  return `<div${idAttr} role="tablist"${labelAttr}${classAttr}>${buttonsHtml}</div>`;
}

/**
 * Renders a native <button type="button"> toggle button or switch.
 * Uses role="switch" + aria-checked when role === 'switch', otherwise aria-pressed.
 * Never sets aria-selected.
 */
export function renderToggleButton({
  id,
  className = '',
  pressed = false,
  checked,
  role,
  dataAttrs,
  ariaLabel,
  title,
  disabled = false,
  content = ''
} = {}) {
  const isSwitch = role === 'switch';
  const stateValue = isSwitch
    ? Boolean(checked !== undefined ? checked : pressed)
    : Boolean(pressed);
  const stateAttrs = isSwitch
    ? ` role="switch" aria-checked="${stateValue ? 'true' : 'false'}"`
    : ` aria-pressed="${stateValue ? 'true' : 'false'}"`;

  return `<button type="button"${serializeOptionalAttrs({ id, className, ariaLabel, title, disabled })}${serializeDataAttrs(dataAttrs)}${stateAttrs}>${content}</button>`;
}

/**
 * Renders a role="group" container with an aria-label and toggle buttons (aria-pressed).
 */
export function renderToggleGroup({
  id,
  className = '',
  ariaLabel,
  items = []
} = {}) {
  const buttonsHtml = items
    .map((item) => renderToggleButton({ ...item, role: undefined }))
    .join('');
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
  const labelAttr = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  return `<div${idAttr} role="group"${labelAttr}${classAttr}>${buttonsHtml}</div>`;
}

/**
 * Attaches roving tabindex keyboard navigation (ArrowLeft, ArrowRight, Home, End)
 * to a role="tablist" container by ID, aligning with scrollPreserve.js.
 *
 * Focuses the target tab before invoking onSelect so app-level focus preservation
 * captures the target tab across full innerHTML re-renders.
 */
export function attachTabListKeyboard(containerId, onSelect) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (container.dataset && container.dataset.ariaTabKeyboardBound === '1') return;
  if (container.dataset) container.dataset.ariaTabKeyboardBound = '1';

  container.addEventListener('keydown', (e) => {
    const key = e.key;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') {
      return;
    }

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).filter((t) => !t.disabled);
    if (tabs.length === 0) return;

    const currentTab = e.target?.closest ? e.target.closest('[role="tab"]') : e.target;
    const currentIndex = tabs.indexOf(currentTab);
    if (currentIndex === -1) return;

    let nextIndex = currentIndex;
    if (key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (key === 'Home') {
      nextIndex = 0;
    } else if (key === 'End') {
      nextIndex = tabs.length - 1;
    }

    e.preventDefault();
    const targetTab = tabs[nextIndex];
    if (!targetTab) return;

    tabs.forEach((tab, idx) => {
      tab.setAttribute('tabindex', idx === nextIndex ? '0' : '-1');
    });

    if (typeof targetTab.focus === 'function') {
      targetTab.focus();
    }

    if (typeof onSelect === 'function') {
      onSelect(targetTab, nextIndex);
    }
  });
}

export const LIVE_REGION_POLITE_ID = 'lh-live-region-polite';
export const LIVE_REGION_ASSERTIVE_ID = 'lh-live-region-assertive';

const pendingLiveFrames = {
  polite: null,
  assertive: null
};

function ensureLiveRegion(id, role, politeness) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
  }
  el.className = 'sr-only';
  el.setAttribute('role', role);
  el.setAttribute('aria-live', politeness);
  el.setAttribute('aria-atomic', 'true');
  if (el.parentElement !== document.body) {
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Mounts persistent visually-hidden polite and assertive ARIA live regions
 * directly on document.body (outside #app) so full app.innerHTML re-renders
 * never destroy them. Safe to call repeatedly or in non-DOM test environments.
 */
export function initLiveRegions() {
  if (typeof document === 'undefined' || !document.body) return null;
  const polite = ensureLiveRegion(LIVE_REGION_POLITE_ID, 'status', 'polite');
  const assertive = ensureLiveRegion(LIVE_REGION_ASSERTIVE_ID, 'alert', 'assertive');
  return { polite, assertive };
}

/**
 * Announces a status message to assistive technologies via the persistent
 * app-shell live regions without shifting keyboard focus.
 * Clears the target region before writing on the next animation frame so
 * repeated identical messages re-announce reliably.
 *
 * @param {string} message
 * @param {{ politeness?: 'polite' | 'assertive' }} [options]
 * @returns {boolean}
 */
export function announceStatus(message, { politeness = 'polite' } = {}) {
  if (typeof document === 'undefined' || !document.body) return false;
  const text = typeof message === 'string' ? message.trim() : String(message ?? '').trim();
  if (!text) return false;

  const regions = initLiveRegions();
  if (!regions) return false;

  const channel = politeness === 'assertive' ? 'assertive' : 'polite';
  const region = channel === 'assertive' ? regions.assertive : regions.polite;
  if (!region) return false;

  const pending = pendingLiveFrames[channel];
  if (pending) {
    if (pending.kind === 'raf' && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pending.id);
    } else if (pending.kind === 'timeout') {
      clearTimeout(pending.id);
    }
    pendingLiveFrames[channel] = null;
  }

  region.textContent = '';

  const commit = () => {
    pendingLiveFrames[channel] = null;
    region.textContent = text;
  };

  if (typeof requestAnimationFrame === 'function') {
    pendingLiveFrames[channel] = {
      kind: 'raf',
      id: requestAnimationFrame(commit)
    };
  } else {
    pendingLiveFrames[channel] = {
      kind: 'timeout',
      id: setTimeout(commit, 0)
    };
  }

  return true;
}

