import { ignoreExpectedError } from '../services/telemetryService.js';
import { prefersReducedMotion } from './reducedMotion.js';

let _confettiFn = null;
let _confettiPromise = null;

export function _setConfettiFnForTest(fn) {
  _confettiFn = fn;
  _confettiPromise = null;
}

// canvas-confetti needs a live `document` (it manages its own internal
// <canvas>), so any call site that might run before the DOM is ready, or in
// a non-browser context, used to repeat the same
// `typeof confetti === 'function' && typeof document !== 'undefined' &&
// document.body` guard plus a try/catch around it. This is that check, once.
// Loaded lazily on first celebration so cold-start entry JS stays lean.
export function safeConfetti(options) {
  if (typeof document === 'undefined' || !document.body || prefersReducedMotion()) return;
  const mergedOptions = {
    ...(options && typeof options === 'object' ? options : {}),
    disableForReducedMotion: true
  };
  if (typeof _confettiFn === 'function') {
    try {
      _confettiFn(mergedOptions);
    } catch (err) {
      ignoreExpectedError('confetti canvas animation unavailable in restricted browser context', err);
    }
    return;
  }
  if (!_confettiPromise) {
    _confettiPromise = import('canvas-confetti')
      .then((mod) => {
        _confettiFn = mod.default || mod;
        return _confettiFn;
      })
      .catch(() => null);
  }
  _confettiPromise.then((fn) => {
    try {
      if (typeof fn === 'function' && typeof document !== 'undefined' && document.body && !prefersReducedMotion()) {
        fn(mergedOptions);
      }
    } catch (err) {
      ignoreExpectedError('async confetti canvas animation unavailable in restricted browser context', err);
    }
  });
}
