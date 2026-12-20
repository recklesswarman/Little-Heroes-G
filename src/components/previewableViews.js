import { store } from '../state/store.js';

export const PREVIEWABLE_VIEWS = [
  'adventures_map',
  'quest_map',
  'world_map',
  'adventure_map',
  'learn',
  '/learn',
  'battle',
  'ar_battle',
  'dental_battle',
  'boost',
  '/boost',
  'dance_party',
  'teamwork-preview',
  'teamwork_preview',
  '/teamwork-preview',
  '/teamwork_preview'
];

export function isPreviewableView(viewName) {
  return PREVIEWABLE_VIEWS.includes(viewName);
}

export function isGuestPreviewSession(state = store.getState()) {
  if (!state) return false;
  if (state.isAuthenticated && state.isHouseholdConfigured) return false;
  return Boolean(state.isPreviewMode || isPreviewableView(state.activeView));
}
