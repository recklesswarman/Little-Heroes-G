import { ignoreExpectedError } from '../services/telemetryService.js';

/**
 * Shared ARIA Dialog Controller and Focus Manager
 *
 * Centralizes WCAG 2.2 Level A dialog accessibility across all modals in
 * Little Hero Adventures (both #app innerHTML-rendered modals and imperative
 * document.body-mounted modals like ChorePhotoProofModal):
 * - ARIA dialog semantics (role="dialog", aria-modal="true", aria-labelledby)
 * - Ordered modal stack tracking for single and stacked modals
 * - Background isolation via `inert` + `aria-hidden="true"`
 * - Tab / Shift+Tab focus trapping inside the top-most modal
 * - Unified Escape dismissal respecting mandatory gates
 * - Opener capture & focus restoration surviving full app.innerHTML replacements
 * - Intra-modal focus preservation across state-driven re-renders
 */

import { LIVE_REGION_POLITE_ID, LIVE_REGION_ASSERTIVE_ID } from './liveAnnouncer.js';

// The shared announcer's live regions sit on <body> (#417). They must never be
// hidden or made inert, or status messages from inside a dialog are not read.
const LIVE_REGION_IDS = new Set([LIVE_REGION_POLITE_ID, LIVE_REGION_ASSERTIVE_ID]);

const FOCUSABLE_SELECTOR =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const INERT_MARKER_ATTR = 'data-modal-a11y-inert';
const STACK_Z_MARKER_ATTR = 'data-modal-a11y-z';
const SKIP_INERT_TAGS = /^(SCRIPT|STYLE|LINK|NOSCRIPT)$/;

// Ordered stack of currently open modals: [{ modalId, opener }]
let modalStack = [];

// Dismiss handlers registered per modalId: () => boolean (true = dismissed/handled, false = mandatory gate)
const dismissHandlers = new Map();

// Optional fallback Escape handler when no modal dialog is open (e.g. LiveRexWidget)
let fallbackEscapeHandler = null;

// Last focused non-modal page element descriptor, used as a fallback opener when
// an intermediate renderApp() runs before an async modal opens (e.g. ParentLockModal).
let lastKnownPageFocus = null;

// Pending opener captured right before an imperative body-mounted modal opens.
let pendingExternalOpener = null;

let isInitialized = false;

/**
 * Escapes a CSS attribute value safely even in non-browser Node environments.
 */
function escapeAttrValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeCssIdent(value) {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(value)) : String(value).replace(/([^\w-])/g, '\\$1');
}

/**
 * Returns standard ARIA dialog shell attributes for modal dialog containers.
 * Follow G108 and ARIA16: role="dialog", aria-modal="true", aria-labelledby.
 */
export function modalDialogAttrs(modalId, titleId) {
  return `role="dialog" aria-modal="true" aria-labelledby="${titleId}" data-modal-id="${modalId}" tabindex="-1"`;
}

export const getModalDialogAttrs = modalDialogAttrs;

/**
 * Registers an Escape dismiss handler for a modalId.
 * Handler should return `true` if it dismissed or stepped back, or `false` if
 * the modal is a mandatory gate that must stay open.
 */
export function registerModalDismissHandler(modalId, handler) {
  if (!modalId || typeof handler !== 'function') return;
  dismissHandlers.set(modalId, handler);
}

/**
 * Sets a fallback Escape handler when no dialog is currently open.
 */
export function setFallbackEscapeHandler(handler) {
  fallbackEscapeHandler = typeof handler === 'function' ? handler : null;
}

/**
 * Builds a stable selector for an element so it can be re-located after an
 * app.innerHTML replacement.
 */
export function buildStableSelector(el) {
  if (!el || el.nodeType !== 1) return null;
  if (el.id) {
    return `#${escapeCssIdent(el.id)}`;
  }

  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (!tag) return null;

  // Prefer distinguishing data-* attributes commonly used across views & modals
  if (el.attributes) {
    const dataAttrs = Array.from(el.attributes)
      .filter(
        (attr) =>
          attr.name.startsWith('data-') &&
          attr.name !== INERT_MARKER_ATTR &&
          attr.name !== STACK_Z_MARKER_ATTR &&
          attr.name !== 'data-aria-tab-keyboard-bound' &&
          attr.value !== ''
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((attr) => `[${attr.name}="${escapeAttrValue(attr.value)}"]`)
      .join('');
    if (dataAttrs) return `${tag}${dataAttrs}`;
  }

  const ariaLabel = el.getAttribute?.('aria-label');
  if (ariaLabel) {
    return `${tag}[aria-label="${escapeAttrValue(ariaLabel)}"]`;
  }

  const name = el.getAttribute?.('name');
  if (name) {
    const type = el.getAttribute?.('type')?.toLowerCase();
    if (tag === 'input' && (type === 'radio' || type === 'checkbox')) {
      const value = el.getAttribute?.('value');
      if (value != null && value !== '') {
        return `${tag}[type="${escapeAttrValue(type)}"][name="${escapeAttrValue(name)}"][value="${escapeAttrValue(value)}"]`;
      }
    }
    return `${tag}[name="${escapeAttrValue(name)}"]`;
  }

  return null;
}

/**
 * Captures a descriptor of a focused element (live ref + stable selector + text field state).
 */
function describeFocusTarget(el) {
  if (!el || el.nodeType !== 1) return null;
  if (typeof document !== 'undefined' && (el === document.body || el === document.documentElement)) {
    return null;
  }

  const modalEl = el.closest?.('[role="dialog"][data-modal-id]') || null;
  const tag = el.tagName;
  const inputType = tag === 'INPUT' ? (el.getAttribute?.('type') || 'text').toLowerCase() : '';
  const isTextInput =
    tag === 'TEXTAREA' ||
    (tag === 'INPUT' && !/^(radio|checkbox|button|submit|reset|file|range|color|image|hidden)$/.test(inputType));
  const role = el.getAttribute?.('role');
  const isAriaControl = Boolean(
    typeof el.getAttribute === 'function' &&
      (role === 'tab' ||
        role === 'switch' ||
        el.hasAttribute('aria-pressed') ||
        el.hasAttribute('aria-current') ||
        el.hasAttribute('data-nav-id') ||
        el.hasAttribute('data-async-focus-key') ||
        inputType === 'radio' ||
        inputType === 'checkbox')
  );

  const descriptor = {
    element: el,
    selector: buildStableSelector(el),
    modalId: modalEl ? modalEl.getAttribute('data-modal-id') : null,
    isTextInput,
    isAriaControl,
    asyncFocusFallback: el.getAttribute?.('data-async-focus-fallback') || null
  };

  if (isTextInput) {
    descriptor.fieldState = {
      value: el.value,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd
    };
  }

  return descriptor;
}

function nodeContains(container, target) {
  return Boolean(container && typeof container.contains === 'function' && target && container.contains(target));
}

/**
 * Captures focus state BEFORE app.innerHTML is replaced in renderApp().
 */
export function captureFocusBeforeRender(appRoot) {
  if (typeof document === 'undefined') return null;
  const el = document.activeElement;
  if (!el || (appRoot && !nodeContains(appRoot, el))) return null;

  const desc = describeFocusTarget(el);
  if (desc && !desc.modalId) {
    lastKnownPageFocus = desc;
  }
  return desc;
}

/**
 * Captures the opener element immediately before an imperative body-mounted
 * modal (such as ChorePhotoProofModal) mounts to document.body.
 */
export function captureOpenerForExternalModal() {
  if (typeof document === 'undefined') return null;
  const desc = describeFocusTarget(document.activeElement);
  pendingExternalOpener = desc || lastKnownPageFocus;
  return pendingExternalOpener;
}

const getStyle = (el) => (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null);
const isHiddenStyle = (s) => Boolean(s && (s.display === 'none' || s.visibility === 'hidden'));

function safeQuerySelector(root, selector) {
  if (!root || typeof root.querySelector !== 'function') return null;
  try {
    return root.querySelector(selector);
  } catch (err) {
    ignoreExpectedError('invalid focus selector', err);
    return null;
  }
}

/**
 * Returns true if the element is visible and keyboard-focusable (including
 * visually hidden `sr-only` native inputs, while excluding `display: none`,
 * `visibility: hidden`, `disabled`, and `inert` subtrees).
 */
export function isElementFocusable(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.disabled) return false;
  if (el.hasAttribute?.('hidden') || el.closest?.('[hidden], [inert]')) return false;

  if (isHiddenStyle(getStyle(el))) return false;

  if (typeof el.getClientRects === 'function') {
    if (el.getClientRects().length === 0) return false;
  }

  return true;
}

/**
 * Queries all visible focusable elements inside a dialog container.
 */
export function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isElementFocusable);
}

/**
 * Safely focuses an element and restores text field value/selection if provided.
 */
function focusElement(el, fieldState = null, { preventScroll = false } = {}) {
  if (!el || typeof el.focus !== 'function') return false;

  if (fieldState && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
    el.value = fieldState.value;
    try {
      el.setSelectionRange(fieldState.selectionStart, fieldState.selectionEnd);
    } catch {
      // Some input types (e.g. number, email, file) don't support selection ranges
    }
  }

  try {
    el.focus({ preventScroll });
  } catch {
    el.focus();
  }
  return true;
}

/**
 * Moves focus into a dialog container, preferring [autofocus], then the first
 * visible focusable control, then the dialog container itself.
 */
function focusInsideDialog(dialogEl) {
  if (!dialogEl) return;
  // Dialogs whose content is driven by the keyboard (arcade games use Space to
  // jump) take focus on the dialog itself so a key press can't trigger a button.
  if (dialogEl.getAttribute?.('data-modal-initial-focus') === 'dialog') {
    focusElement(dialogEl);
    return;
  }
  const focusables = getFocusableElements(dialogEl);
  const autoFocused = focusables.find((el) => el.hasAttribute('autofocus'));
  const target = autoFocused || focusables[0] || dialogEl;
  focusElement(target);
}

/**
 * Resolves a captured focus descriptor back into a live DOM element.
 */
function resolveFocusDescriptor(descriptor, scope = document) {
  if (!descriptor || typeof document === 'undefined') return null;

  if (
    descriptor.element &&
    nodeContains(document, descriptor.element) &&
    (!scope || scope === document || nodeContains(scope, descriptor.element)) &&
    isElementFocusable(descriptor.element)
  ) {
    return descriptor.element;
  }

  if (descriptor.selector) {
    const found = safeQuerySelector(scope, descriptor.selector);
    if (found && isElementFocusable(found)) return found;
  }

  return null;
}

const NATIVELY_FOCUSABLE_FALLBACK_RE = /^(A|AREA|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/i;

/**
 * Resolves a comma-separated list of fallback selectors for an unmounted async
 * retry control, setting `tabindex="-1"` when targeting a non-interactive element.
 */
function resolveAsyncFocusFallback(selectorList, scope = document) {
  if (!selectorList || typeof document === 'undefined') return null;

  for (const rawSel of String(selectorList).split(',')) {
    const sel = rawSel.trim();
    if (!sel) continue;
    const found = safeQuerySelector(scope, sel) || (scope !== document ? safeQuerySelector(document, sel) : null);
    if (found && isElementFocusable(found)) {
      if (!NATIVELY_FOCUSABLE_FALLBACK_RE.test(found.tagName || '') && !found.hasAttribute?.('tabindex')) {
        found.setAttribute?.('tabindex', '-1');
      }
      return found;
    }
  }
  return null;
}

/**
 * Restores focus to the opener descriptor, falling back to <main> so focus
 * never drops to document.body.
 */
function restoreFocusToOpener(opener) {
  if (typeof document === 'undefined') return;
  const resolved = resolveFocusDescriptor(opener, document);
  if (resolved) {
    focusElement(resolved);
    return;
  }

  const mainEl = document.querySelector('main');
  if (mainEl) {
    if (!mainEl.hasAttribute('tabindex')) {
      mainEl.setAttribute('tabindex', '-1');
    }
    focusElement(mainEl, null, { preventScroll: true });
  }
}

/**
 * Clears all inert / aria-hidden / stacked z-index markers previously applied
 * by this controller.
 */
function clearBackgroundInertAndZIndex() {
  if (typeof document === 'undefined') return;

  document.querySelectorAll(`[${INERT_MARKER_ATTR}="true"]`).forEach((el) => {
    el.inert = false;
    el.removeAttribute('inert');
    el.removeAttribute('aria-hidden');
    el.removeAttribute(INERT_MARKER_ATTR);
  });

  document.querySelectorAll(`[${STACK_Z_MARKER_ATTR}="true"]`).forEach((el) => {
    el.style.zIndex = '';
    el.removeAttribute(STACK_Z_MARKER_ATTR);
  });
}

/**
 * Returns true if a dialog element and all of its ancestors are visible
 * (not hidden via the `hidden` attribute, `.hidden` class, `display: none`,
 * or `visibility: hidden`).
 */
function isDialogVisible(dialogEl) {
  if (!dialogEl || dialogEl.nodeType !== 1) return false;
  let current = dialogEl;
  while (current && current.nodeType === 1) {
    if (current.hasAttribute?.('hidden') || current.classList?.contains?.('hidden')) return false;
    if (isHiddenStyle(current.style) || isHiddenStyle(getStyle(current))) return false;
    current = current.parentElement;
  }
  return true;
}

/**
 * Applies `inert` and `aria-hidden="true"` to all non-ancestor siblings along
 * the ancestor chain from the active modal container up to `#app > div` or
 * `document.body`, isolating both global shell siblings and in-view `<main>`
 * siblings while keeping live announcer regions and backdrops operational.
 */
function applyBackgroundInert(topDialogEl, appRoot, mountedDialogs = []) {
  clearBackgroundInertAndZIndex();
  if (!topDialogEl || typeof document === 'undefined') return;

  const resolvedAppRoot = appRoot || document.getElementById('app');
  const appShell = resolvedAppRoot?.firstElementChild || null;

  // If the dialog card sits inside a backdrop wrapper (marked with
  // `data-modal-backdrop`), start walking from the backdrop wrapper so
  // clicking the backdrop is never blocked by `inert`.
  const modalRoot = topDialogEl.closest?.('[data-modal-backdrop]') || topDialogEl;

  let current = modalRoot;
  let shellContainer = null;
  let isBodyMounted = false;

  const markInert = (el) => {
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute(INERT_MARKER_ATTR, 'true');
  };

  while (current && current.parentElement) {
    const parent = current.parentElement;
    Array.from(parent.children).forEach((child) => {
      if (child === current || SKIP_INERT_TAGS.test(child.tagName) || LIVE_REGION_IDS.has(child.id)) return;
      markInert(child);
    });

    if (appShell && parent === appShell) {
      shellContainer = current;
      break;
    }
    if (parent === document.body) {
      shellContainer = current;
      isBodyMounted = true;
      break;
    }
    current = parent;
  }

  if (isBodyMounted && resolvedAppRoot && resolvedAppRoot !== shellContainer && !resolvedAppRoot.hasAttribute(INERT_MARKER_ATTR)) {
    markInert(resolvedAppRoot);
  }

  if (modalStack.length > 1 || (isBodyMounted && mountedDialogs.some((el) => nodeContains(resolvedAppRoot, el)))) {
    const zTarget = shellContainer && (isBodyMounted || shellContainer.tagName !== 'MAIN') ? shellContainer : modalRoot;
    if (zTarget?.style) {
      let maxZ = 100;
      for (const el of mountedDialogs) {
        for (let cur = el; cur?.nodeType === 1 && cur !== document.body && cur !== resolvedAppRoot; cur = cur.parentElement) {
          maxZ = Math.max(maxZ, +cur.style?.zIndex || 0, +getStyle(cur)?.zIndex || 0);
          (cur.getAttribute?.('class') || '').replace(/\bz-\[?(\d+)/g, (_, d) => (maxZ = Math.max(maxZ, +d)));
        }
      }
      zTarget.style.zIndex = String(maxZ + modalStack.length * 10);
      zTarget.setAttribute(STACK_Z_MARKER_ATTR, 'true');
    }
  }
}

/**
 * Synchronizes modal stack state, background `inert`/`aria-hidden`, and focus
 * after every renderApp() or imperative modal open/close transition.
 */
export function syncModalDialogA11y({ appRoot = null, beforeRenderFocus = null, externalOpener = null } = {}) {
  if (typeof document === 'undefined') return;

  const resolvedAppRoot = appRoot || document.getElementById('app');
  const mountedDialogs = Array.from(document.querySelectorAll('[role="dialog"][data-modal-id]')).filter(isDialogVisible);
  const mountedById = new Map();
  mountedDialogs.forEach((el) => {
    const id = el.getAttribute('data-modal-id');
    if (id) mountedById.set(id, el);
  });

  const prevTop = modalStack.length > 0 ? modalStack[modalStack.length - 1] : null;
  let closedTopOpener = null;
  let topWasClosed = false;

  // 1. Remove modals that are no longer in the DOM
  const nextStack = [];
  for (const entry of modalStack) {
    if (mountedById.has(entry.modalId)) {
      nextStack.push(entry);
    } else if (prevTop && entry.modalId === prevTop.modalId) {
      topWasClosed = true;
      closedTopOpener = entry.opener;
    }
  }

  // 2. Push any newly mounted modals onto the top of the stack
  const inheritedFallbackOpener =
    topWasClosed && prevTop?.modalId === 'lazy-modal-fallback' ? closedTopOpener : null;
  let newlyOpenedTop = false;
  for (const modalId of mountedById.keys()) {
    if (!nextStack.some((e) => e.modalId === modalId)) {
      const opener =
        inheritedFallbackOpener ||
        externalOpener ||
        pendingExternalOpener ||
        (beforeRenderFocus?.modalId === 'lazy-modal-fallback' ? null : beforeRenderFocus) ||
        lastKnownPageFocus ||
        null;
      pendingExternalOpener = null;
      nextStack.push({ modalId, opener });
      newlyOpenedTop = true;
    }
  }

  modalStack = nextStack;
  const currentTop = modalStack.length > 0 ? modalStack[modalStack.length - 1] : null;
  const topDialogEl = currentTop ? mountedById.get(currentTop.modalId) : null;

  // 3. Apply or clear background inert + aria-hidden
  if (topDialogEl) {
    applyBackgroundInert(topDialogEl, resolvedAppRoot, mountedDialogs);
  } else {
    clearBackgroundInertAndZIndex();
  }

  // 4. Manage focus transitions
  if (topDialogEl) {
    if (newlyOpenedTop || !prevTop || prevTop.modalId !== currentTop.modalId) {
      // A new modal opened (or became top-most after a stacked modal above it closed)
      const prevModalControl = topWasClosed && closedTopOpener ? resolveFocusDescriptor(closedTopOpener, topDialogEl) : null;
      if (prevModalControl) focusElement(prevModalControl);
      else focusInsideDialog(topDialogEl);
    } else if (beforeRenderFocus?.modalId === currentTop.modalId) {
      // Same top-most modal re-rendered (e.g. tab switch, filter click, egg tap)
      const preserved = resolveFocusDescriptor(beforeRenderFocus, topDialogEl);
      if (preserved) focusElement(preserved, beforeRenderFocus.fieldState || null);
      else focusInsideDialog(topDialogEl);
    } else if (!nodeContains(topDialogEl, document.activeElement)) {
      focusInsideDialog(topDialogEl);
    }
  } else if (topWasClosed) {
    // Last open modal just closed -> restore focus to opener (or <main>)
    restoreFocusToOpener(closedTopOpener);
  } else if (beforeRenderFocus && (beforeRenderFocus.isTextInput || beforeRenderFocus.isAriaControl)) {
    // No modal open: preserve text field editing and ARIA control focus across non-modal re-renders
    const scope = resolvedAppRoot || document;
    const restoredTarget = resolveFocusDescriptor(beforeRenderFocus, scope);
    if (restoredTarget) {
      focusElement(restoredTarget, beforeRenderFocus.fieldState || null, {
        preventScroll: !beforeRenderFocus.isTextInput
      });
    } else if (beforeRenderFocus.asyncFocusFallback) {
      const fallbackTarget = resolveAsyncFocusFallback(beforeRenderFocus.asyncFocusFallback, scope);
      if (fallbackTarget) {
        focusElement(fallbackTarget, null, { preventScroll: true });
      }
    }
  }
}

/**
 * Handles Tab / Shift+Tab focus trapping and Escape dismissal for the top-most modal.
 */
function handleGlobalKeydown(e) {
  if (typeof document === 'undefined') return;
  const topEntry = modalStack[modalStack.length - 1];

  if (e.key === 'Tab' && topEntry) {
    const topDialogEl = document.querySelector(`[role="dialog"][data-modal-id="${escapeAttrValue(topEntry.modalId)}"]`);
    if (!topDialogEl || !isDialogVisible(topDialogEl)) return;

    const focusables = getFocusableElements(topDialogEl);
    if (focusables.length === 0) {
      e.preventDefault();
      focusElement(topDialogEl);
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (!nodeContains(topDialogEl, active)) {
      e.preventDefault();
      focusElement(e.shiftKey ? last : first);
      return;
    }

    if (e.shiftKey) {
      if (active === first || active === topDialogEl) {
        e.preventDefault();
        focusElement(last);
      }
    } else if (active === last) {
      e.preventDefault();
      focusElement(first);
    }
    return;
  }

  if (e.key === 'Escape') {
    if (topEntry) {
      const handler = dismissHandlers.get(topEntry.modalId);
      if (handler && handler() !== false) e.preventDefault();
      return;
    }

    if (fallbackEscapeHandler) {
      fallbackEscapeHandler(e);
    }
  }
}

/**
 * Tracks the last focused non-modal page element so async modal openers
 * (e.g. ParentLockModal awaiting passkey availability) still know their opener.
 */
function handleGlobalFocusIn(e) {
  if (modalStack.length > 0) return;
  const target = e.target;
  if (!target || target.nodeType !== 1) return;
  if (target.closest?.('[role="dialog"][data-modal-id]')) return;
  const desc = describeFocusTarget(target);
  if (desc) {
    lastKnownPageFocus = desc;
  }
}

/**
 * Installs global keyboard and focus tracking listeners (idempotent).
 */
export function initModalDialogA11y() {
  if (isInitialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  isInitialized = true;
  window.addEventListener('keydown', handleGlobalKeydown, true);
  document.addEventListener('focusin', handleGlobalFocusIn, true);
}

/**
 * Returns a copy of the current open modal ID stack (for diagnostics & tests).
 */
export function getActiveModalStack() {
  return modalStack.map((entry) => entry.modalId);
}

/**
 * Resets internal controller state for isolated tests.
 */
export function resetModalDialogA11yForTests() {
  clearBackgroundInertAndZIndex();
  modalStack = [];
  lastKnownPageFocus = null;
  pendingExternalOpener = null;
}
