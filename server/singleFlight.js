/**
 * Zero-dependency single-flight promise coalescer for cached backend services.
 * Deduplicates concurrent in-flight work by key without caching results or errors.
 */
export function createSingleFlight() {
  const inFlight = new Map();

  function run(key, fn) {
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }
    // Defer execution by a microtask so synchronous throws still run `finally` cleanup
    // after `inFlight.set(key, promise)` has registered this promise instance.
    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      });
    inFlight.set(key, promise);
    return promise;
  }

  function clear() {
    inFlight.clear();
  }

  function size() {
    return inFlight.size;
  }

  return { run, clear, size };
}
