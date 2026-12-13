// Zero-dependency, browser-safe structured warning helper for shared/storyEngine.
// Uses the caller-provided structured logger (Express or Firebase Functions) when present,
// falling back to single-line JSON on process.stderr in Node without raw console.* calls.
export function emitStoryWarning(logger, event, message, fields = {}) {
  if (logger && typeof logger.warn === 'function') {
    logger.warn(message, { event, ...fields });
    return;
  }
  if (typeof process !== 'undefined' && process.stderr && typeof process.stderr.write === 'function') {
    const entry = {
      severity: 'WARNING',
      message: String(message || event),
      service: 'story-engine',
      event,
      requestId: null,
      status: null,
      latencyMs: null,
      ...fields
    };
    process.stderr.write(`${JSON.stringify(entry)}\n`);
  }
}
