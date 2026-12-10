// Shared reduced-motion helper used across view transitions, Lottie overlays,
// canvas confetti, and UI controls. Respects both the in-app Calm Motion class
// (html.reduced-motion-mode) and the OS prefers-reduced-motion media query.

export function osPrefersReducedMotion() {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
    );
  } catch {
    return false;
  }
}

export function prefersReducedMotion() {
  try {
    if (
      typeof document !== 'undefined' &&
      document.documentElement?.classList?.contains('reduced-motion-mode') === true
    ) {
      return true;
    }
  } catch {
    // Ignore DOM access errors in non-browser environments
  }
  return osPrefersReducedMotion();
}
