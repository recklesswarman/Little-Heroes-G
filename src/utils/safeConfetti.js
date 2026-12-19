import { ignoreExpectedError } from '../services/telemetryService.js';

let _confettiFn = null;
let _confettiPromise = null;

// canvas-confetti needs a live `document` (it manages its own internal
// <canvas>), so any call site that might run before the DOM is ready, or in
// a non-browser context, used to repeat the same
// `typeof confetti === 'function' && typeof document !== 'undefined' &&
// document.body` guard plus a try/catch around it. This is that check, once.
// Loaded lazily on first celebration so cold-start entry JS stays lean.
export function safeConfetti(options) {
  if (typeof document === 'undefined' || !document.body) return;
  if (typeof _confettiFn === 'function') {
    try {
      _confettiFn(options);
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
      if (typeof fn === 'function' && typeof document !== 'undefined' && document.body) {
        fn(options);
      }
    } catch (err) {
      ignoreExpectedError('async confetti canvas animation unavailable in restricted browser context', err);
    }
  });
}
