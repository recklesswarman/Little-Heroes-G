// Lightweight cold-start RUM queue & performance mark helper.
//
// Imported by Stage-1 startup modules (src/main.js, src/services/cloudBootstrap.js,
// src/pwa/registerServiceWorker.js) so they can record startup marks, timings, and
// lifecycle events without pulling src/services/rumService.js or src/utils/rumSchema.js
// into the cold-start entry chunk. Once rumService.js loads post-paint, it registers
// window.__lhRumSink and drains window.__lhRumQueue.

const MAX_EARLY_QUEUE = 50;

function getWindow() {
  return typeof window !== 'undefined' ? window : null;
}

export function markPerformance(name) {
  try {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark(name);
    }
  } catch {
    return;
  }
}

export function measurePerformance(name, startMark, endMark) {
  try {
    if (typeof performance === 'undefined') return null;
    if (typeof performance.measure === 'function') {
      const entry = endMark
        ? performance.measure(name, startMark, endMark)
        : performance.measure(name, startMark);
      if (entry && typeof entry.duration === 'number' && Number.isFinite(entry.duration)) {
        return Math.max(0, entry.duration);
      }
      if (typeof performance.getEntriesByName === 'function') {
        const entries = performance.getEntriesByName(name, 'measure');
        const last = entries[entries.length - 1];
        if (last && typeof last.duration === 'number' && Number.isFinite(last.duration)) {
          return Math.max(0, last.duration);
        }
      }
    }
  } catch {
    // Missing startMark or unsupported browser API: fall through to null.
    return null;
  }
  return null;
}

export function queueRumMetric(name, value, extra = {}) {
  const win = getWindow();
  if (!win || typeof value !== 'number' || !Number.isFinite(value)) return;
  const item = { kind: 'metric', name, value, ...extra };
  if (typeof win.__lhRumSink === 'function') {
    win.__lhRumSink(item);
    return;
  }
  win.__lhRumQueue = Array.isArray(win.__lhRumQueue) ? win.__lhRumQueue : [];
  if (win.__lhRumQueue.length < MAX_EARLY_QUEUE) {
    win.__lhRumQueue.push(item);
  }
}

export function queueRumEvent(name, extra = {}) {
  const win = getWindow();
  if (!win) return;
  const item = { kind: 'event', name, ...extra };
  if (typeof win.__lhRumSink === 'function') {
    win.__lhRumSink(item);
    return;
  }
  win.__lhRumQueue = Array.isArray(win.__lhRumQueue) ? win.__lhRumQueue : [];
  if (win.__lhRumQueue.length < MAX_EARLY_QUEUE) {
    win.__lhRumQueue.push(item);
  }
}
