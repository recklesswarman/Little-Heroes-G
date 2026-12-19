/**
 * canvasAccessibility.js
 *
 * Shared keyboard & ARIA scaffolding for interactive HTML5 Canvas surfaces
 * (WCAG 2.2 SC 2.1.1 Keyboard, Technique G202 & G90).
 *
 * Ensures every interactive canvas exposes tabindex="0", role="application",
 * and a descriptive aria-label while never trapping Tab focus or hijacking
 * keystrokes inside text inputs.
 */

export function applyCanvasAccessibility(
  canvas,
  { label = 'Interactive canvas', role = 'application', tabIndex = 0 } = {}
) {
  if (!canvas || typeof canvas.setAttribute !== 'function') return null;

  canvas.setAttribute('tabindex', String(tabIndex));
  if (role) {
    canvas.setAttribute('role', role);
  }
  if (typeof label === 'string' && label.trim().length > 0) {
    canvas.setAttribute('aria-label', label.trim());
  }
  return canvas;
}

export function isTextInputEventTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function focusCanvasSafely(canvas) {
  if (!canvas || typeof canvas.focus !== 'function') return false;
  try {
    canvas.focus({ preventScroll: true });
    return true;
  } catch {
    try {
      canvas.focus();
      return true;
    } catch {
      return false;
    }
  }
}

export function bindCanvasKeydown(canvas, handler, { target = null } = {}) {
  const listenerTarget = target || canvas;
  if (
    !listenerTarget ||
    typeof listenerTarget.addEventListener !== 'function' ||
    typeof handler !== 'function'
  ) {
    return () => {};
  }

  const wrappedHandler = (e) => {
    if (!e) return;
    // Always let Tab move focus freely out of role="application" canvases
    if (e.key === 'Tab' || e.code === 'Tab') return;
    if (isTextInputEventTarget(e.target)) return;
    handler(e);
  };

  listenerTarget.addEventListener('keydown', wrappedHandler);

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (typeof listenerTarget.removeEventListener === 'function') {
      listenerTarget.removeEventListener('keydown', wrappedHandler);
    }
  };
}
