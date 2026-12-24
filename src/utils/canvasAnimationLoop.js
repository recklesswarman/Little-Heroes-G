// Composable requestAnimationFrame lifecycle controller for canvas views.
import { prefersReducedMotion, subscribeCalmMotion } from './reducedMotion.js';

function defaultNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Creates a composable animation loop controller encapsulating RAF scheduling,
 * cancellation, clamped frame delta calculation, automatic document visibility
 * pausing, and optional reduced-motion pausing.
 *
 * @param {object} options
 * @param {(dt: number, timestamp: number) => void} options.onFrame - Called each frame with clamped dt and timestamp.
 * @param {(timestamp: number) => void} [options.onStaticFrame] - Optional static resting frame renderer when paused for reduced motion.
 * @param {number} [options.maxDt=32] - Maximum clamped delta value in `unit` units.
 * @param {'ms'|'seconds'} [options.unit='ms'] - Delta time unit ('ms' or 'seconds').
 * @param {() => number} [options.now] - Optional timestamp provider (defaults to performance.now).
 * @param {boolean} [options.pauseOnReducedMotion=false] - Pause continuous RAF and render a single static frame when Calm Motion / reduced motion is active.
 * @param {boolean} [options.pauseOnHidden=true] - Automatically pause RAF when document.hidden is true and resume on visibilitychange.
 * @param {(hidden: boolean) => void} [options.onVisibilityChange] - Optional hook invoked when document visibility changes while the loop is started.
 * @param {() => void} [options.onResume] - Optional hook invoked when the document becomes visible again while the loop is started.
 */
export function createCanvasAnimationLoop({
  onFrame,
  onStaticFrame,
  maxDt = 32,
  unit = 'ms',
  now = defaultNow,
  pauseOnReducedMotion = false,
  pauseOnHidden = true,
  onVisibilityChange,
  onResume
} = {}) {
  let isRunning = false;
  let wantsRunning = false;
  let rafId = null;
  let lastTimestamp = now();
  let unsubscribeMotion = null;
  let visibilityListenerAttached = false;

  function isDocumentHidden() {
    return pauseOnHidden && typeof document !== 'undefined' && Boolean(document.hidden);
  }

  function drawStaticFrame() {
    const ts = now();
    lastTimestamp = ts;
    if (typeof onStaticFrame === 'function') {
      onStaticFrame(ts);
    } else if (typeof onFrame === 'function') {
      onFrame(0, ts);
    }
  }

  function cancelPendingFrame() {
    if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function scheduleNextFrame() {
    if (typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(tick);
    }
  }

  function handleVisibilityChange() {
    if (!wantsRunning || typeof document === 'undefined') return;
    if (document.hidden) {
      isRunning = false;
      cancelPendingFrame();
      if (typeof onVisibilityChange === 'function') {
        onVisibilityChange(true);
      }
      return;
    }

    if (pauseOnReducedMotion && prefersReducedMotion()) {
      isRunning = false;
      cancelPendingFrame();
      if (typeof onVisibilityChange === 'function') {
        onVisibilityChange(false);
      }
      if (typeof onResume === 'function') {
        onResume();
      }
      return;
    }

    lastTimestamp = now();
    if (!isRunning || rafId === null) {
      isRunning = true;
      scheduleNextFrame();
    }
    if (typeof onVisibilityChange === 'function') {
      onVisibilityChange(false);
    }
    if (typeof onResume === 'function') {
      onResume();
    }
  }

  function attachVisibilityListener() {
    if (!pauseOnHidden || visibilityListenerAttached) return;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = true;
    }
  }

  function detachVisibilityListener() {
    if (!visibilityListenerAttached) return;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    visibilityListenerAttached = false;
  }

  function handleMotionChange(reduced) {
    if (!wantsRunning) return;
    if (reduced) {
      isRunning = false;
      cancelPendingFrame();
      if (!isDocumentHidden()) {
        drawStaticFrame();
      }
    } else if (!isRunning && !isDocumentHidden()) {
      lastTimestamp = now();
      isRunning = true;
      scheduleNextFrame();
    }
  }

  function tick(timestamp) {
    if (!isRunning) return;
    rafId = null;

    if (isDocumentHidden()) {
      isRunning = false;
      return;
    }

    if (pauseOnReducedMotion && prefersReducedMotion()) {
      isRunning = false;
      drawStaticFrame();
      return;
    }

    const rawDelta = Math.max(0, timestamp - lastTimestamp);
    const scaledDelta = unit === 'seconds' ? rawDelta / 1000 : rawDelta;
    const dt = Math.min(maxDt, scaledDelta);
    lastTimestamp = timestamp;

    if (typeof onFrame === 'function') {
      onFrame(dt, timestamp);
    }

    if (isRunning && !isDocumentHidden() && typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(tick);
    }
  }

  function start() {
    wantsRunning = true;
    attachVisibilityListener();
    if (pauseOnReducedMotion && !unsubscribeMotion) {
      unsubscribeMotion = subscribeCalmMotion(handleMotionChange);
    }
    if (isDocumentHidden()) {
      isRunning = false;
      cancelPendingFrame();
      return;
    }
    if (pauseOnReducedMotion && prefersReducedMotion()) {
      isRunning = false;
      cancelPendingFrame();
      drawStaticFrame();
      return;
    }
    if (isRunning && rafId !== null) return;
    lastTimestamp = now();
    isRunning = true;
    scheduleNextFrame();
  }

  function stop() {
    wantsRunning = false;
    isRunning = false;
    cancelPendingFrame();
    detachVisibilityListener();
    if (unsubscribeMotion) {
      unsubscribeMotion();
      unsubscribeMotion = null;
    }
  }

  function renderFrame() {
    drawStaticFrame();
  }

  return {
    start,
    stop,
    tick,
    renderFrame,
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

