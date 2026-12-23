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
 * Updates a button's visible label text and sets its `aria-label` via
 * `buildLabelInName` in one call so live DOM updates stay compliant with
 * WCAG 2.2 SC 2.5.3 (Label in Name) and Technique G208.
 */
export function syncLabelInName(buttonEl, visibleLabel, context = '', { labelEl = null } = {}) {
  const text = String(visibleLabel ?? '').replace(/\s+/g, ' ').trim();
  const targetEl = labelEl || buttonEl;
  if (targetEl) {
    targetEl.textContent = text;
  }
  const ariaLabel = buildLabelInName(text, context);
  if (buttonEl && typeof buttonEl.setAttribute === 'function') {
    buttonEl.setAttribute('aria-label', ariaLabel);
  }
  return ariaLabel;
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
 * Builds disclosure trigger attributes (`type="button"`, `aria-expanded`, and
 * conditional `aria-controls`) for buttons that toggle a drawer or panel.
 *
 * Emits `aria-controls` only when `controls` is non-empty and either `expanded`
 * is truthy or `alwaysMounted` is true, preventing dangling `aria-controls`
 * references when conditional panels are omitted from the DOM while closed.
 */
export function disclosureTriggerAttrs({
  expanded = false,
  controls = '',
  alwaysMounted = false
} = {}) {
  const isExpanded = Boolean(expanded);
  const controlsId = typeof controls === 'string' ? controls.trim() : '';
  const includeControls = Boolean(controlsId && (isExpanded || alwaysMounted));
  const controlsAttr = includeControls ? ` aria-controls="${escapeHtml(controlsId)}"` : '';
  return `type="button" aria-expanded="${isExpanded ? 'true' : 'false'}"${controlsAttr}`;
}

/**
 * Renders a native <button type="button"> disclosure trigger with
 * `aria-expanded` and safe conditional `aria-controls`.
 */
export function renderDisclosureButton({
  id,
  className = '',
  style,
  expanded = false,
  controls = '',
  alwaysMounted = false,
  dataAttrs,
  ariaLabel,
  title,
  disabled = false,
  content = ''
} = {}) {
  const triggerAttrs = disclosureTriggerAttrs({ expanded, controls, alwaysMounted });
  return `<button ${triggerAttrs}${serializeOptionalAttrs({ id, className, style, ariaLabel, title, disabled })}${serializeDataAttrs(dataAttrs)}>${content}</button>`;
}

/**
 * Atomically updates a live toggle <button> DOM element's aria-pressed state,
 * optional aria-label and title, decorative icon glyph text, and optional
 * inner label markup.
 */
export function syncToggleButton(
  buttonEl,
  {
    pressed,
    ariaLabel,
    title,
    icon,
    iconSelector = '.material-symbols-outlined',
    content
  } = {}
) {
  if (!buttonEl) return buttonEl;

  if (pressed !== undefined && typeof buttonEl.setAttribute === 'function') {
    buttonEl.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  }

  if (ariaLabel !== undefined && typeof buttonEl.setAttribute === 'function') {
    if (ariaLabel === null || ariaLabel === '') {
      buttonEl.removeAttribute?.('aria-label');
    } else {
      buttonEl.setAttribute('aria-label', String(ariaLabel));
    }
  }

  if (title !== undefined && typeof buttonEl.setAttribute === 'function') {
    if (title === null || title === '') {
      buttonEl.removeAttribute?.('title');
    } else {
      buttonEl.setAttribute('title', String(title));
    }
  }

  if (content !== undefined) {
    buttonEl.innerHTML = String(content);
  }

  if (icon !== undefined && typeof buttonEl.querySelector === 'function') {
    const iconEl = buttonEl.querySelector(iconSelector);
    if (iconEl) {
      iconEl.textContent = String(icon);
    }
  }

  return buttonEl;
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

/**
 * Renders shared accessible timing controls (WCAG 2.2 SC 2.2.1):
 * - Native <button type="button"> Pause/Resume button with aria-pressed
 * - Optional native <button type="button"> Extend (+30s) button
 * - Minimum 44x44px touch targets and visible focus rings
 * - Polite role="status" live region for state transitions (never 1s ticks)
 */
export function renderTimingControls({
  id = '',
  className = 'w-full grid grid-cols-2 gap-2.5',
  ariaLabel = 'Timer controls',
  paused = false,
  pauseId = '',
  pauseIconId = '',
  pauseLabelId = '',
  pauseLabel = 'Pause Timer',
  resumeLabel = 'Resume Timer',
  pauseAriaLabel = '',
  pauseClassName = '',
  pauseDataAttrs = null,
  showExtend = true,
  extendId = '',
  extendLabel = '+30s More Time',
  extendAriaLabel = '',
  extendDisabled = false,
  extendClassName = '',
  extendDataAttrs = null,
  statusId = '',
  statusText = '',
  statusClassName = 'sr-only',
  iconClassName = 'text-tertiary text-lg shrink-0'
} = {}) {
  const isPaused = Boolean(paused);
  const currentPauseText = isPaused ? resumeLabel : pauseLabel;
  const pauseBaseClass = pauseClassName
    || 'min-h-[44px] min-w-[44px] bg-surface-container-high hover:bg-surface-container-highest text-on-surface border-2 border-tertiary rounded-full px-3 py-2 font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-tertiary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container cursor-pointer';
  const extendBaseClass = extendClassName
    || 'min-h-[44px] min-w-[44px] bg-surface-container-high hover:bg-surface-container-highest text-on-surface border-2 border-tertiary rounded-full px-3 py-2 font-headline text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-tertiary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container cursor-pointer';

  const pauseIconHtml = isPaused
    ? renderIcon('play_arrow', { id: pauseIconId, className: iconClassName })
    : renderIcon('pause', { id: pauseIconId, className: iconClassName });
  const pauseLabelAttr = pauseLabelId ? ` id="${escapeHtml(pauseLabelId)}"` : '';
  const pauseBtnHtml = renderToggleButton({
    id: pauseId || undefined,
    pressed: isPaused,
    ariaLabel: pauseAriaLabel || undefined,
    dataAttrs: {
      'data-timing-action': 'pause',
      'data-pause-label': pauseLabel,
      'data-resume-label': resumeLabel,
      ...(pauseDataAttrs || {})
    },
    className: pauseBaseClass,
    content: `${pauseIconHtml}<span${pauseLabelAttr}>${escapeHtml(currentPauseText)}</span>`
  });

  const extendBtnHtml = showExtend
    ? `<button type="button"${serializeOptionalAttrs({
        id: extendId || undefined,
        className: extendBaseClass,
        ariaLabel: extendAriaLabel || undefined,
        disabled: Boolean(extendDisabled)
      })}${serializeDataAttrs({ 'data-timing-action': 'extend', ...(extendDataAttrs || {}) })}>${renderIcon('more_time', { className: iconClassName })}<span>${escapeHtml(extendLabel)}</span></button>`
    : '';

  const statusIdAttr = statusId ? ` id="${escapeHtml(statusId)}"` : '';
  const statusClassAttr = statusClassName ? ` class="${escapeHtml(statusClassName)}"` : '';
  const statusHtml = `<div${statusIdAttr} role="status" aria-live="polite" aria-atomic="true"${statusClassAttr}>${escapeHtml(statusText)}</div>`;

  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
  const labelAttr = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  return `<div${idAttr} role="group"${labelAttr}${classAttr}>${pauseBtnHtml}${extendBtnHtml}${statusHtml}</div>`;
}

/**
 * Updates DOM attributes and text for a rendered timing control pair after a state transition.
 */
export function syncTimingControls({
  pauseBtn = null,
  extendBtn = null,
  statusEl = null,
  paused = false,
  canExtend = true,
  pauseLabel = null,
  resumeLabel = null,
  statusMessage = null
} = {}) {
  const isPaused = Boolean(paused);
  if (pauseBtn) {
    if (typeof pauseBtn.setAttribute === 'function') {
      pauseBtn.setAttribute('aria-pressed', isPaused ? 'true' : 'false');
    }
    const resolvedPauseLabel = pauseLabel || pauseBtn.getAttribute?.('data-pause-label') || 'Pause Timer';
    const resolvedResumeLabel = resumeLabel || pauseBtn.getAttribute?.('data-resume-label') || 'Resume Timer';
    const iconEl = pauseBtn.querySelector?.('.material-symbols-outlined');
    if (iconEl) {
      iconEl.textContent = isPaused ? 'play_arrow' : 'pause';
    }
    const labelEl = pauseBtn.querySelector?.('span:not(.material-symbols-outlined)');
    if (labelEl) {
      labelEl.textContent = isPaused ? resolvedResumeLabel : resolvedPauseLabel;
    }
  }
  if (extendBtn) {
    extendBtn.disabled = !canExtend;
    if (typeof extendBtn.setAttribute === 'function') {
      if (canExtend) {
        extendBtn.removeAttribute?.('disabled');
        extendBtn.removeAttribute?.('aria-disabled');
      } else {
        extendBtn.setAttribute('disabled', '');
        extendBtn.setAttribute('aria-disabled', 'true');
      }
    }
  }
  if (statusEl && typeof statusMessage === 'string' && statusMessage.trim()) {
    statusEl.textContent = statusMessage.trim();
  }
}

/**
 * Normalizes and clamps numeric range values for ARIA progressbar/meter widgets
 * so invalid state values cannot produce out-of-range attributes or broken widths.
 */
function clampProgressNumbers({ value = 0, min = 0, max = 100 } = {}) {
  const safeMin = min !== null && min !== '' && Number.isFinite(Number(min)) ? Number(min) : 0;
  const parsedMax = max !== null && max !== '' && Number.isFinite(Number(max)) ? Number(max) : 100;
  const safeMax = parsedMax < safeMin ? safeMin : parsedMax;
  const parsedValue =
    value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : safeMin;
  const safeValue = Math.min(safeMax, Math.max(safeMin, parsedValue));
  const range = safeMax - safeMin;
  const percent =
    range > 0
      ? Math.max(0, Math.min(100, Math.floor(((safeValue - safeMin) / range) * 100)))
      : 0;
  return { min: safeMin, max: safeMax, value: safeValue, percent };
}

/**
 * Builds WCAG 2.2 SC 4.1.2 (Level A) ARIA attributes for a progress bar or bounded meter:
 * - role="progressbar" by default (broad AT support), with explicit opt-in role="meter"
 * - Clamped aria-valuemin, aria-valuemax, aria-valuenow
 * - Accessible name via aria-label (Technique ARIA14) or aria-labelledby (Technique ARIA16)
 * - Optional aria-valuetext for non-percentage units (e.g. "120 of 200 XP")
 * - Never attaches aria-live so passive meters do not interrupt screen reader navigation.
 */
export function progressBarAttrs({
  value = 0,
  min = 0,
  max = 100,
  ariaLabel,
  labelledBy,
  valueText,
  role = 'progressbar'
} = {}) {
  const { min: safeMin, max: safeMax, value: safeValue } = clampProgressNumbers({
    value,
    min,
    max
  });
  const safeRole = role === 'meter' ? 'meter' : 'progressbar';
  let attrs = `role="${safeRole}" aria-valuemin="${safeMin}" aria-valuemax="${safeMax}" aria-valuenow="${safeValue}"`;

  const trimmedLabel = ariaLabel !== undefined && ariaLabel !== null ? String(ariaLabel).trim() : '';
  if (trimmedLabel) {
    attrs += ` aria-label="${escapeHtml(trimmedLabel)}"`;
  }

  const trimmedLabelledBy =
    labelledBy !== undefined && labelledBy !== null ? String(labelledBy).trim() : '';
  if (trimmedLabelledBy) {
    attrs += ` aria-labelledby="${escapeHtml(trimmedLabelledBy)}"`;
  }

  const trimmedValueText =
    valueText !== undefined && valueText !== null ? String(valueText).trim() : '';
  if (trimmedValueText) {
    attrs += ` aria-valuetext="${escapeHtml(trimmedValueText)}"`;
  }

  return attrs;
}

/**
 * Renders a semantic ARIA progress bar (or opt-in meter) with a decorative
 * aria-hidden="true" inner fill bar whose width is derived from the clamped value.
 */
export function renderProgressBar({
  id,
  value = 0,
  min = 0,
  max = 100,
  ariaLabel,
  labelledBy,
  valueText,
  role = 'progressbar',
  trackClassName = '',
  fillClassName = '',
  dataAttrs
} = {}) {
  const { percent } = clampProgressNumbers({ value, min, max });
  const attrs = progressBarAttrs({
    value,
    min,
    max,
    ariaLabel,
    labelledBy,
    valueText,
    role
  });
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const trackClassAttr = trackClassName ? ` class="${escapeHtml(trackClassName)}"` : '';
  const fillClassAttr = fillClassName ? ` class="${escapeHtml(fillClassName)}"` : '';
  return `<div${idAttr} ${attrs}${trackClassAttr}${serializeDataAttrs(dataAttrs)}><div${fillClassAttr} style="width: ${percent}%" aria-hidden="true"></div></div>`;
}

// The shared live-region announcer lives in liveAnnouncer.js; re-exported here so views
// that already import their ARIA helpers from this module keep one import.
export {
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID,
  initLiveRegions,
  announceStatus,
  liveRegionAttrs,
  statusLiveRegionAttrs,
  alertLiveRegionAttrs,
  logLiveRegionAttrs
} from './liveAnnouncer.js';
