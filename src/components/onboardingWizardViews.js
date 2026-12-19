import { FRIDGE_VIEW_NAMES } from '../views/fridgeViewNames.js';

const NON_CHILD_WIZARD_VIEWS = new Set([
  'parent_portal',
  ...FRIDGE_VIEW_NAMES,
  'dance_party',
  'teamwork_preview',
  'teamwork-preview',
  '/teamwork-preview',
  '/teamwork_preview',
  'battle',
  'boost',
  '/boost',
  'adventures_map',
  'learn',
  '/learn'
]);

export function isOnboardingWizardAllowedView(activeView) {
  if (!activeView) return true;
  return !NON_CHILD_WIZARD_VIEWS.has(String(activeView));
}
