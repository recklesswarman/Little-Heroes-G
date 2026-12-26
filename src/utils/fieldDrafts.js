// Fields marked data-keep-draft="<key>" keep an unsaved edit across a
// re-render even when they aren't focused (e.g. a parent fills in the Screen
// Time form while a kid's device syncs in the background). A draft is put
// back only when the new field has the same key and the same saved value as
// before, so a save, a value changed elsewhere, or switching kids shows the
// fresh value instead.
function fieldSavedValue(el) {
  if (el.type === 'checkbox' || el.type === 'radio') return el.defaultChecked;
  if (el.tagName === 'SELECT') {
    const opt = Array.from(el.options).find((o) => o.defaultSelected) || el.options[0];
    return opt ? opt.value : '';
  }
  return el.defaultValue;
}

function fieldCurrentValue(el) {
  return (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
}

export function captureFieldDrafts(root) {
  const drafts = [];
  if (!root?.querySelectorAll) return drafts;
  root.querySelectorAll('[data-keep-draft][id]').forEach((el) => {
    const saved = fieldSavedValue(el);
    const current = fieldCurrentValue(el);
    if (current !== saved) drafts.push({ id: el.id, key: el.getAttribute('data-keep-draft'), saved, current });
  });
  return drafts;
}

export function restoreFieldDrafts(drafts) {
  for (const d of drafts || []) {
    const el = document.getElementById(d.id);
    if (!el || el.getAttribute('data-keep-draft') !== d.key) continue;
    if (fieldSavedValue(el) !== d.saved) continue;
    if (el.type === 'checkbox' || el.type === 'radio') {
      el.checked = d.current;
      // Let the view update what depends on it (e.g. "No bedtime" disables the
      // time box). Only toggles do this: a text field's change listener may save.
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      el.value = d.current;
    }
  }
}
