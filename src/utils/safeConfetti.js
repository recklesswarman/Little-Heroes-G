let confettiPromise = null;

function loadConfetti() {
  if (!confettiPromise) {
    confettiPromise = import('canvas-confetti')
      .then((mod) => mod?.default || mod)
      .catch(() => {
        confettiPromise = null;
        return null;
      });
  }
  return confettiPromise;
}

// canvas-confetti needs a live `document` (it manages its own internal
// <canvas>), so any call site that might run before the DOM is ready, or in
// a non-browser context, used to repeat the same guard plus a try/catch
// around it. This loads canvas-confetti lazily on first burst and keeps
// callers synchronous.
export function safeConfetti(options) {
  try {
    if (typeof document === 'undefined' || !document.body) return;
    loadConfetti().then((confettiFn) => {
      try {
        if (typeof confettiFn === 'function' && typeof document !== 'undefined' && document.body) {
          confettiFn(options);
        }
      } catch (e) {}
    });
  } catch (e) {}
}
