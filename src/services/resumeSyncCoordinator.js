/**
 * src/services/resumeSyncCoordinator.js
 *
 * Coalesces browser resume lifecycle events (visibilitychange -> visible,
 * window focus, window online) into a single automatic sync recovery call
 * within a short deduplication window.
 */

export const RESUME_COALESCE_WINDOW_MS = 1000;

export function createResumeSyncHandler({
  getState,
  syncNow,
  windowMs = RESUME_COALESCE_WINDOW_MS,
  now = () => Date.now()
} = {}) {
  let lastResumeAt = 0;
  let inFlightPromise = null;

  const handleResume = (trigger = 'resume') => {
    const state = typeof getState === 'function' ? getState() : null;
    if (!state?.isHouseholdConfigured || state?.isPreviewMode) {
      return Promise.resolve(null);
    }

    if (inFlightPromise) {
      return inFlightPromise;
    }

    const currentNow = now();
    if (lastResumeAt > 0 && currentNow - lastResumeAt < windowMs) {
      return Promise.resolve(null);
    }

    lastResumeAt = currentNow;
    const promise = Promise.resolve()
      .then(() => syncNow({ reason: 'resume', trigger }))
      .catch(() => null)
      .finally(() => {
        if (inFlightPromise === promise) {
          inFlightPromise = null;
        }
      });

    inFlightPromise = promise;
    return promise;
  };

  handleResume.reset = () => {
    lastResumeAt = 0;
    inFlightPromise = null;
  };

  return handleResume;
}
