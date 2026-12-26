// Composable visibility-aware interval scheduler for background polling timers.

const defaultNow = () => Date.now();

/**
 * Creates a composable interval scheduler that pauses timers when
 * `document.hidden` is true (or `document.visibilityState !== 'visible'`)
 * and resumes when visible again, with optional stale catch-up on resume.
 *
 * @param {object} options
 * @param {() => void} options.callback - Periodic task to execute while visible.
 * @param {number} options.intervalMs - Recurring interval in milliseconds.
 * @param {number|null} [options.initialDelayMs=null] - Optional one-shot startup delay (ms) while visible.
 * @param {boolean} [options.catchUpOnResume=false] - Run one immediate callback on resume when elapsed >= staleThresholdMs.
 * @param {number} [options.staleThresholdMs] - Minimum elapsed ms before resume catch-up fires (defaults to intervalMs).
 * @param {() => number} [options.now] - Clock provider (defaults to Date.now).
 * @param {(hidden: boolean) => void} [options.onVisibilityChange] - Optional visibility transition hook while started.
 */
export function createVisibilityInterval({
  callback,
  intervalMs,
  initialDelayMs = null,
  catchUpOnResume = false,
  staleThresholdMs,
  now = defaultNow,
  onVisibilityChange
} = {}) {
  const interval = Number(intervalMs);
  if (!Number.isFinite(interval) || interval <= 0) {
    throw new RangeError('intervalMs must be > 0');
  }

  const initDelay = initialDelayMs != null && Number.isFinite(Number(initialDelayMs)) && Number(initialDelayMs) >= 0
    ? Number(initialDelayMs)
    : null;
  const staleMs = staleThresholdMs != null && Number.isFinite(Number(staleThresholdMs))
    ? Math.max(0, Number(staleThresholdMs))
    : interval;

  let started = false;
  let running = false;
  let intervalId = null;
  let timeoutId = null;
  let initialPending = initDelay !== null;
  let lastAt = null;
  let listening = false;

  const isHidden = () =>
    typeof document !== 'undefined' &&
    (document.hidden === true || (typeof document.visibilityState === 'string' && document.visibilityState !== 'visible'));

  function clearTimers() {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    running = false;
  }

  function invoke() {
    lastAt = now();
    if (typeof callback === 'function') callback();
  }

  function arm(withInitial) {
    if (!started || isHidden()) {
      clearTimers();
      return;
    }
    if (running && intervalId !== null) return;
    running = true;
    if (withInitial && initialPending && initDelay !== null && timeoutId === null) {
      timeoutId = setTimeout(() => {
        timeoutId = null;
        if (!started || isHidden()) return;
        initialPending = false;
        invoke();
      }, initDelay);
    }
    intervalId = setInterval(() => {
      if (!started || isHidden()) {
        clearTimers();
        return;
      }
      initialPending = false;
      invoke();
    }, interval);
  }

  function onVis() {
    if (!started || typeof document === 'undefined') return;
    if (isHidden()) {
      clearTimers();
      onVisibilityChange?.(true);
      return;
    }
    const elapsed = lastAt === null ? staleMs : now() - lastAt;
    if (catchUpOnResume && elapsed >= staleMs) {
      initialPending = false;
      try {
        invoke();
      } finally {
        if (started && !isHidden()) arm(false);
      }
    } else {
      arm(true);
    }
    onVisibilityChange?.(false);
  }

  function setListener(attach) {
    if (listening === attach || typeof document === 'undefined') return;
    const method = attach ? document.addEventListener : document.removeEventListener;
    if (typeof method === 'function') {
      method.call(document, 'visibilitychange', onVis);
      listening = attach;
    }
  }

  return {
    start() {
      if (started) {
        if (!running && !isHidden()) arm(true);
        return;
      }
      started = true;
      initialPending = initDelay !== null;
      if (lastAt === null) lastAt = now();
      setListener(true);
      if (isHidden()) {
        clearTimers();
        return;
      }
      arm(true);
    },
    stop() {
      started = false;
      clearTimers();
      setListener(false);
    },
    isRunning: () => running,
    isStarted: () => started,
    markExecuted() {
      lastAt = now();
    }
  };
}
