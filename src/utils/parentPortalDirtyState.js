// Lightweight dirty-form registry shared by ParentPortalView and lazy-loaded tab panels
// (MealPlannerPanel, StoryControlsPanel) without introducing circular imports.

const dirtyFormIds = new Set();

export function markParentPortalFormDirty(formId, isDirty = true) {
  if (!formId) return;
  if (isDirty) {
    dirtyFormIds.add(formId);
  } else {
    dirtyFormIds.delete(formId);
  }
}

export function clearParentPortalFormDirty(formId) {
  if (!formId) return;
  dirtyFormIds.delete(formId);
}

export function clearAllParentPortalDirtyForms() {
  dirtyFormIds.clear();
}

export function hasDirtyParentPortalForms() {
  return dirtyFormIds.size > 0;
}

export function getDirtyParentPortalForms() {
  return Array.from(dirtyFormIds);
}

export function bindDirtyFormFields(formId, elements = []) {
  if (!formId || !Array.isArray(elements)) return;
  const markDirty = () => markParentPortalFormDirty(formId, true);
  for (const el of elements) {
    if (!el || typeof el.addEventListener !== 'function') continue;
    el.addEventListener('input', markDirty);
    el.addEventListener('change', markDirty);
  }
}
