// Shared Calm Motion helpers for <model-viewer> elements across Shop, Hero HQ, Gift Crates, and Parent Studio.
import { escapeHtml } from './escapeHtml.js';
import { prefersReducedMotion } from './reducedMotion.js';
import { ignoreExpectedError } from '../services/telemetryService.js';

const SAFE_IDLE_ANIMATION_RE = /^[A-Za-z0-9_ -]{1,40}$/;

/**
 * Returns motion-related HTML attributes for a <model-viewer> element.
 * Omits `auto-rotate` and `autoplay` whenever Calm Motion or OS reduced motion is active,
 * while preserving `animation-name` so toggling motion back on can play the idle clip.
 */
export function modelViewerMotionAttrs(idleAnimationName) {
  const validIdle = typeof idleAnimationName === 'string' && SAFE_IDLE_ANIMATION_RE.test(idleAnimationName)
    ? idleAnimationName
    : '';
  const reduced = prefersReducedMotion();
  const attrs = [];

  if (!reduced) {
    attrs.push('auto-rotate');
    if (validIdle) {
      attrs.push('autoplay');
    }
  }

  if (validIdle) {
    attrs.push(`animation-name="${escapeHtml(validIdle)}"`);
  }

  return attrs.join(' ');
}

/**
 * Synchronizes live <model-viewer> elements under `root` when Calm Motion changes.
 * Guards custom element methods (`pause`, `play`) because they may not exist before upgrade,
 * and mirrors the state onto DOM attributes so late-upgrading elements respect it too.
 */
export function syncModelViewerMotion(
  root = typeof document !== 'undefined' ? document : null,
  reduced = prefersReducedMotion()
) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const isReduced = Boolean(reduced);

  try {
    root.querySelectorAll('model-viewer').forEach((mv) => {
      const hasIdleAnim = Boolean(mv.getAttribute?.('animation-name') || mv.animationName);

      if (isReduced) {
        mv.removeAttribute?.('auto-rotate');
        mv.removeAttribute?.('autoplay');
        mv.autoRotate = false;
        if (typeof mv.pause === 'function') {
          try {
            mv.pause();
          } catch (err) {
            ignoreExpectedError('model-viewer pause unavailable before upgrade', err);
          }
        }
      } else {
        mv.setAttribute?.('auto-rotate', '');
        mv.autoRotate = true;
        if (hasIdleAnim) {
          mv.setAttribute?.('autoplay', '');
          if (typeof mv.play === 'function') {
            try {
              mv.play();
            } catch (err) {
              ignoreExpectedError('model-viewer play unavailable before upgrade', err);
            }
          }
        }
      }
    });
  } catch (err) {
    ignoreExpectedError('model-viewer motion querySelector unavailable in mock root', err);
  }
}
