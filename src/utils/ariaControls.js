import { escapeHtml } from './escapeHtml.js';
import { renderIcon } from './icon.js';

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

function serializeOptionalAttrs({ id, className, style, ariaLabel, title, disabled }) {
  let attrs = '';
  if (id) attrs += ` id="${escapeHtml(id)}"`;
  if (className) attrs += ` class="${escapeHtml(className)}"`;
  if (style) attrs += ` style="${escapeHtml(style)}"`;
  if (ariaLabel) attrs += ` aria-label="${escapeHtml(ariaLabel)}"`;
  if (title) attrs += ` title="${escapeHtml(title)}"`;
  if (disabled) attrs += ' disabled';
  return attrs;
}

/**
 * Renders a decorative icon (Material Symbols ligature or emoji/symbol)
 * hidden from assistive technology via aria-hidden="true".
 *
 * Accepts either `(icon, { className, style, material })` or
 * `({ icon, className, style, material })`.
 */
export function renderDecorativeIcon(iconOrOptions, maybeOptions = {}) {
  const opts =
    iconOrOptions && typeof iconOrOptions === 'object'
      ? iconOrOptions
      : { ...maybeOptions, icon: iconOrOptions };
  const { icon = '', className = '', style = '', material = false } = opts;
  const trimmedClass = String(className || '').trim();
  if (material) {
    return renderIcon(icon, { className: trimmedClass, style });
  }
  const classAttr = trimmedClass ? ` class="${escapeHtml(trimmedClass)}"` : '';
  const styleAttr = style ? ` style="${escapeHtml(style)}"` : '';
  return `<span${classAttr}${styleAttr} aria-hidden="true">${escapeHtml(icon)}</span>`;
}

/**
 * Builds an accessible name that satisfies WCAG 2.2 SC 2.5.3 (Label in Name)
 * via Technique G208 by placing the exact visible label at the start of the
 * computed `aria-label` string, followed by concise additional context.
 */
export function buildLabelInName(visibleLabel, context = '') {
  const visible = String(visibleLabel ?? '').replace(/\s+/g, ' ').trim();
  const extra = String(context ?? '').replace(/\s+/g, ' ').trim();
  if (!visible) return extra;
  if (!extra) return visible;
  if (extra.toLowerCase().startsWith(visible.toLowerCase())) {
    return extra;
  }
  const sep = /[.!?:,\-—]$/.test(visible) ? ' ' : ', ';
  return `${visible}${sep}${extra}`;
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

export function renderTabPanel({
  id,
  labelledBy,
  className = '',
  dataAttrs,
  content = ''
} = {}) {
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const labelledByAttr = labelledBy ? ` aria-labelledby="${escapeHtml(labelledBy)}"` : '';
  const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
  return `<div${idAttr} role="tabpanel"${labelledByAttr}${classAttr}${serializeDataAttrs(dataAttrs)}>${content}</div>`;
}

/**
 * Renders a native <button type="button"> toggle button or switch.
 * Uses role="switch" + aria-checked when role === 'switch', otherwise aria-pressed.
 * Never sets aria-selected.
 */
export function renderToggleButton({
  id,
  className = '',
  style,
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

  return `<button type="button"${serializeOptionalAttrs({ id, className, style, ariaLabel, title, disabled })}${serializeDataAttrs(dataAttrs)}${stateAttrs}>${content}</button>`;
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

/**
 * Binds both click selection and roving-tabindex keyboard navigation
 * (ArrowLeft, ArrowRight, Home, End) to a role="tablist" container by ID.
 */
export function bindTabList(containerId, { tabSelector = '[role="tab"]', onSelect } = {}) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (!container.dataset || container.dataset.ariaTabClickBound !== '1') {
    if (container.dataset) container.dataset.ariaTabClickBound = '1';
    const tabs = Array.from(container.querySelectorAll(tabSelector));
    tabs.forEach((tabEl, idx) => {
      tabEl.addEventListener('click', () => {
        if (tabEl.disabled) return;
        if (typeof onSelect === 'function') {
          onSelect(tabEl, idx);
        }
      });
    });
  }

  attachTabListKeyboard(containerId, onSelect);
}

// The shared live-region announcer lives in liveAnnouncer.js; re-exported here so views
// that already import their ARIA helpers from this module keep one import.
export {
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID,
  initLiveRegions,
  announceStatus
} from './liveAnnouncer.js';
