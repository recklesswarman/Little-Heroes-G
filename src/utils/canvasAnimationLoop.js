// Composable requestAnimationFrame lifecycle controller for canvas views.

function defaultNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Creates a composable animation loop controller encapsulating RAF scheduling,
 * cancellation, and clamped frame delta calculation.
 *
 * @param {object} options
 * @param {(dt: number, timestamp: number) => void} options.onFrame - Called each frame with clamped dt and timestamp.
 * @param {number} [options.maxDt=32] - Maximum clamped delta value in `unit` units.
 * @param {'ms'|'seconds'} [options.unit='ms'] - Delta time unit ('ms' or 'seconds').
 * @param {() => number} [options.now] - Optional timestamp provider (defaults to performance.now).
 */
export function createCanvasAnimationLoop({
  onFrame,
  maxDt = 32,
  unit = 'ms',
  now = defaultNow
} = {}) {
  let isRunning = false;
  let rafId = null;
  let lastTimestamp = now();

  function tick(timestamp) {
    if (!isRunning) return;
    rafId = null;

    const rawDelta = timestamp - lastTimestamp;
    const scaledDelta = unit === 'seconds' ? rawDelta / 1000 : rawDelta;
    const dt = Math.min(maxDt, scaledDelta);
    lastTimestamp = timestamp;

    if (typeof onFrame === 'function') {
      onFrame(dt, timestamp);
    }

    if (isRunning && typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(tick);
    }
  }

  function start() {
    if (isRunning && rafId !== null) return;
    isRunning = true;
    if (typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(tick);
    }
  }

  function stop() {
    isRunning = false;
    if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  return {
    start,
    stop,
    tick,
    get isRunning() {
      return isRunning;
    },
    get rafId() {
      return rafId;
    },
    get lastTimestamp() {
      return lastTimestamp;
    }
  };
}

/**
 * Base class for canvas controllers backed by createCanvasAnimationLoop.
 * Provides null-safe forwarding getters and lifecycle methods so subclasses
 * only supply loop options and class-specific destroy() cleanup.
 */
export class AnimatedCanvasBase {
  constructor() {
    this.animationLoop = null;
  }

  initAnimationLoop(options) {
    if (this.animationLoop) {
      this.animationLoop.stop();
    }
    this.animationLoop = createCanvasAnimationLoop(options);
    return this.animationLoop;
  }

  get isRunning() {
    return this.animationLoop ? this.animationLoop.isRunning : false;
  }

  get rafId() {
    return this.animationLoop ? this.animationLoop.rafId : null;
  }

  get lastTimestamp() {
    return this.animationLoop ? this.animationLoop.lastTimestamp : null;
  }

  start() {
    if (this.animationLoop) {
      this.animationLoop.start();
    }
  }

  stop() {
    if (this.animationLoop) {
      this.animationLoop.stop();
    }
  }

  loop(timestamp) {
    if (this.animationLoop) {
      this.animationLoop.tick(timestamp);
    }
  }
}

