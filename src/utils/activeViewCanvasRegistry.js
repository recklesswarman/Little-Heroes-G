// Tracks the single canvas-backed view instance (PetSanctuaryCanvas,
// PetExpeditionCanvas, PetSkeletalBodyCanvas, Dance3DInteractiveCanvas, ...) that is
// currently alive. main.js replaces app.innerHTML wholesale on every view
// switch, which removes the canvas DOM node but does NOT stop the
// instance's internal requestAnimationFrame loop -- only calling its own
// destroy() does that. Each view already destroys its instance when it
// remounts onto itself; this registry lets main.js also destroy it when
// navigating away to a different view entirely.

let current = null;

function invokeCleanup(instance, errorMessage) {
  if (!instance) return;
  const cleanup =
    typeof instance === 'function'
      ? instance
      : typeof instance.destroy === 'function'
        ? () => instance.destroy()
        : null;
  if (!cleanup) return;
  try {
    cleanup();
  } catch (e) {
    console.warn(errorMessage, e);
  }
}

export function registerActiveCanvas(instance) {
  const prev = current;
  current = instance || null;
  if (prev && prev !== instance) {
    invokeCleanup(prev, 'Error destroying previous canvas view instance:');
  }
}

export function destroyActiveCanvas() {
  const prev = current;
  current = null;
  if (prev) {
    invokeCleanup(prev, 'Error destroying canvas view instance on navigation:');
  }
}
