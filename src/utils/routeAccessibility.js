export const APP_TITLE = 'Little Hero Adventures';
export const ROUTE_ANNOUNCER_ID = 'route-announcer';

/**
 * Canonical view keys mapped to human-readable screen titles.
 * Covers dashboard, all lazy views in viewRegistry.js, auth gates, and fatal error state.
 */
export const VIEW_TITLES = Object.freeze({
  dashboard: 'Daily Quests',
  world_map: 'Adventure Map',
  pet_sanctuary: 'Pet Sanctuary',
  dino_workout: 'Dino Workout',
  pet_detail: 'Pet Details',
  shop: 'Hero Shop',
  battle: 'Brushing Battle',
  dance_party: 'Dance Party',
  profile: 'Hero Profile',
  hero_hq: 'Hero HQ',
  parent_portal: 'Parent Portal',
  bedtime_story: 'Bedtime Story',
  letter_sounds: 'Letter Sounds',
  math_lab: 'Math Lab',
  story_library: 'Story Library',
  fridge: 'Fridge Display',
  auth_loading: 'Connecting',
  auth_landing: 'Sign In',
  fatal_error: 'Screen Error'
});

/**
 * Route aliases used in src/main.js and src/views/fridgeViewNames.js mapped to canonical keys.
 */
export const ROUTE_ALIASES = Object.freeze({
  quest_map: 'world_map',
  adventures_map: 'world_map',
  adventure_map: 'world_map',
  learn: 'world_map',
  '/learn': 'world_map',
  'pet-sanctuary': 'pet_sanctuary',
  pet_pen: 'pet_sanctuary',
  'pet-pen': 'pet_sanctuary',
  pet_roster: 'pet_sanctuary',
  pet_bath: 'pet_sanctuary',
  pet_locker: 'pet_sanctuary',
  evolution: 'pet_sanctuary',
  ar_battle: 'battle',
  dental_battle: 'battle',
  boost: 'battle',
  '/boost': 'battle',
  teamwork_preview: 'dance_party',
  'teamwork-preview': 'dance_party',
  '/teamwork-preview': 'dance_party',
  '/teamwork_preview': 'dance_party',
  hero_forge: 'hero_hq',
  'hero-forge': 'hero_hq',
  bedtime_sanctuary: 'bedtime_story',
  'bedtime-sanctuary': 'bedtime_story',
  'bedtime-story': 'bedtime_story',
  storybook: 'bedtime_story',
  letters: 'letter_sounds',
  picture_books: 'story_library',
  fridge_display: 'fridge',
  'fridge-display': 'fridge',
  kiosk: 'fridge'
});

export const STABLE_IDENTITY_ATTRIBUTES = Object.freeze([
  'data-nav-id',
  'data-habit-id',
  'data-habit-proof-id',
  'data-habit-ar-id',
  'data-task-id',
  'data-view-retry'
]);

const FOCUSABLE_TAGS = new Set(['BUTTON', 'A', 'SELECT', 'INPUT', 'TEXTAREA']);
const LANDMARK_TAGS = new Set(['header', 'main', 'nav']);
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'hidden']);

export function resolveCanonicalView(viewKey) {
  if (typeof viewKey !== 'string') return 'dashboard';
  const normalized = viewKey.trim();
  if (!normalized) return 'dashboard';
  if (Object.prototype.hasOwnProperty.call(VIEW_TITLES, normalized)) {
    return normalized;
  }
  if (Object.prototype.hasOwnProperty.call(ROUTE_ALIASES, normalized)) {
    return ROUTE_ALIASES[normalized];
  }
  return 'dashboard';
}

export function getViewTitle(viewKey) {
  const canonical = resolveCanonicalView(viewKey);
  return VIEW_TITLES[canonical] || VIEW_TITLES.dashboard;
}

export function formatDocumentTitle(viewKey) {
  return `${getViewTitle(viewKey)} | ${APP_TITLE}`;
}

export function updateDocumentTitle(viewKey, doc = typeof document !== 'undefined' ? document : null) {
  const nextTitle = formatDocumentTitle(viewKey);
  if (doc) {
    doc.title = nextTitle;
  }
  return nextTitle;
}

export function announceRouteChange(viewKey, doc = typeof document !== 'undefined' ? document : null) {
  const title = getViewTitle(viewKey);
  if (!doc || typeof doc.getElementById !== 'function') return title;
  const announcer = doc.getElementById(ROUTE_ANNOUNCER_ID);
  if (announcer) {
    announcer.textContent = '';
    announcer.textContent = title;
  }
  return title;
}

function focusElement(el) {
  if (!el || typeof el.focus !== 'function') return false;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
  return true;
}

function isTextEditableControl(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = String(el.type || 'text').toLowerCase();
  return !NON_TEXT_INPUT_TYPES.has(type);
}

function isSupportedFocusable(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toUpperCase();
  if (FOCUSABLE_TAGS.has(tag)) return true;
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('tabindex')) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') !== null) return true;
  return false;
}

function findEnclosingLandmark(el, root) {
  if (!el) return null;
  if (typeof el.closest === 'function') {
    const landmark = el.closest('header, main, nav');
    if (landmark && (!root || !root.contains || root.contains(landmark))) {
      return landmark;
    }
  }
  let curr = el.parentElement;
  while (curr && curr !== root) {
    const tag = (curr.tagName || '').toLowerCase();
    if (LANDMARK_TAGS.has(tag)) return curr;
    curr = curr.parentElement;
  }
  return null;
}

/**
 * Captures a generalized focus snapshot for interactive controls inside `root`
 * before `app.innerHTML` is replaced.
 */
export function captureFocusSnapshot(root, doc = typeof document !== 'undefined' ? document : null) {
  if (!root || !doc) return null;
  const el = doc.activeElement;
  if (!el || (typeof root.contains === 'function' && !root.contains(el))) return null;
  if (!isSupportedFocusable(el)) return null;

  const tag = (el.tagName || '').toUpperCase();
  const id = typeof el.id === 'string' && el.id ? el.id : null;

  let identityAttr = null;
  if (typeof el.getAttribute === 'function') {
    for (const attr of STABLE_IDENTITY_ATTRIBUTES) {
      const val = el.getAttribute(attr);
      if (val !== null && val !== '') {
        identityAttr = { attr, value: val };
        break;
      }
    }
  }

  let dataAttrs = null;
  if (el.attributes) {
    const pairs = Array.from(el.attributes)
      .filter((a) => a && typeof a.name === 'string' && a.name.startsWith('data-') && a.name !== 'data-aria-tab-keyboard-bound')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => [a.name, String(a.value)]);
    if (pairs.length > 0) {
      dataAttrs = pairs;
    }
  }

  let landmark = null;
  const landmarkEl = findEnclosingLandmark(el, root);
  if (landmarkEl && typeof landmarkEl.querySelectorAll === 'function') {
    const landmarkTag = (landmarkEl.tagName || '').toLowerCase();
    const selectorTag = tag.toLowerCase();
    if (LANDMARK_TAGS.has(landmarkTag) && selectorTag) {
      const siblings = Array.from(landmarkEl.querySelectorAll(selectorTag));
      const index = siblings.indexOf(el);
      if (index >= 0) {
        landmark = { landmarkTag, tag: selectorTag, index };
      }
    }
  }

  const snapshot = {
    tag,
    id,
    identityAttr,
    dataAttrs,
    landmark,
    isTextField: isTextEditableControl(el),
    isSelect: tag === 'SELECT',
    value: undefined,
    selectionStart: null,
    selectionEnd: null
  };

  if (snapshot.isTextField) {
    snapshot.value = el.value;
    try {
      snapshot.selectionStart = el.selectionStart;
      snapshot.selectionEnd = el.selectionEnd;
    } catch {
      snapshot.selectionStart = null;
      snapshot.selectionEnd = null;
    }
  } else if (snapshot.isSelect) {
    snapshot.value = el.value;
  }

  return snapshot;
}

function findByStableAttribute(root, identityAttr, expectedTag) {
  if (!root || !identityAttr || typeof root.querySelectorAll !== 'function') return null;
  if (!STABLE_IDENTITY_ATTRIBUTES.includes(identityAttr.attr)) return null;
  const candidates = Array.from(root.querySelectorAll(`[${identityAttr.attr}]`));
  let fallback = null;
  for (const candidate of candidates) {
    if (typeof candidate.getAttribute !== 'function') continue;
    if (candidate.getAttribute(identityAttr.attr) !== identityAttr.value) continue;
    if ((candidate.tagName || '').toUpperCase() === expectedTag) {
      return candidate;
    }
    if (!fallback) fallback = candidate;
  }
  return fallback;
}

function findByDataAttributes(root, dataAttrs, expectedTag) {
  if (!root || !Array.isArray(dataAttrs) || dataAttrs.length === 0 || typeof root.querySelectorAll !== 'function') {
    return null;
  }
  const tagLower = String(expectedTag || '').toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(tagLower)) return null;
  const candidates = Array.from(root.querySelectorAll(tagLower));
  for (const candidate of candidates) {
    if (typeof candidate.getAttribute !== 'function') continue;
    const allMatch = dataAttrs.every(([name, value]) => candidate.getAttribute(name) === value);
    if (allMatch) return candidate;
  }
  return null;
}

function findByLandmark(root, landmark) {
  if (!root || !landmark || typeof root.querySelector !== 'function') return null;
  if (!LANDMARK_TAGS.has(landmark.landmarkTag)) return null;
  if (!/^[a-z][a-z0-9-]*$/.test(landmark.tag)) return null;
  const landmarkEl = root.querySelector(landmark.landmarkTag);
  if (!landmarkEl || typeof landmarkEl.querySelectorAll !== 'function') return null;
  const candidates = landmarkEl.querySelectorAll(landmark.tag);
  return candidates[landmark.index] || null;
}

/**
 * Resolves and focuses the element captured by `captureFocusSnapshot` in deterministic order:
 * 1. Element `id`
 * 2. Stable `data-*` identity attribute
 * 3. Deterministic `data-*` attribute set (e.g. ARIA tabs/toggles)
 * 4. Structural landmark (`header` | `main` | `nav`) + tag + index
 */
export function restoreFocusSnapshot(root, snapshot, doc = typeof document !== 'undefined' ? document : null) {
  if (!root || !snapshot) return null;

  let target = null;
  if (snapshot.id && doc && typeof doc.getElementById === 'function') {
    const byId = doc.getElementById(snapshot.id);
    if (byId && (typeof root.contains !== 'function' || root.contains(byId))) {
      target = byId;
    }
  }

  if (!target && snapshot.identityAttr) {
    target = findByStableAttribute(root, snapshot.identityAttr, snapshot.tag);
  }

  if (!target && snapshot.dataAttrs) {
    target = findByDataAttributes(root, snapshot.dataAttrs, snapshot.tag);
  }

  if (!target && snapshot.landmark) {
    target = findByLandmark(root, snapshot.landmark);
  }

  if (!target || target.disabled) return null;

  if (snapshot.isTextField && isTextEditableControl(target) && typeof snapshot.value === 'string') {
    target.value = snapshot.value;
    if (typeof target.setSelectionRange === 'function' && snapshot.selectionStart !== null && snapshot.selectionEnd !== null) {
      try {
        target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
      } catch {
        // Input types such as number/email may not support selection ranges
      }
    }
  } else if (snapshot.isSelect && (target.tagName || '').toUpperCase() === 'SELECT' && typeof snapshot.value === 'string') {
    const hasOption = Array.from(target.options || []).some((opt) => opt.value === snapshot.value);
    if (hasOption) {
      target.value = snapshot.value;
    }
  }

  focusElement(target);
  return target;
}

/**
 * Moves focus on view transitions or lazy-view load completion to the first `h1` inside `<main>`,
 * falling back to the first `h2` or `<main id="main-content" tabindex="-1">` (or root headings
 * when no `<main>` landmark is present, e.g. auth gates, fridge display, or fatal error).
 */
export function focusViewHeading(root) {
  if (!root || typeof root.querySelector !== 'function') return null;

  const mainEl = root.querySelector('main#main-content') || root.querySelector('main');
  const scope = mainEl || root;

  let target = scope.querySelector('h1') || scope.querySelector('h2') || mainEl || null;
  if (!target) return null;

  const hasTabIndex =
    (typeof target.hasAttribute === 'function' && target.hasAttribute('tabindex')) ||
    (typeof target.getAttribute === 'function' && target.getAttribute('tabindex') !== null);

  if (!hasTabIndex && typeof target.setAttribute === 'function') {
    target.setAttribute('tabindex', '-1');
  }

  focusElement(target);
  return target;
}
