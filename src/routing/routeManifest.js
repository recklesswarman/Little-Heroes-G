/**
 * src/routing/routeManifest.js
 *
 * Single source of truth for all 17 canonical screens in Little Hero Adventures
 * (dashboard + all 16 lazy views in src/views/viewRegistry.js):
 * - Canonical URL path & legacy aliases / shortcuts
 * - Document title (<Screen Title> - Little Hero Adventures)
 * - BottomNav visibility (hideBottomNav)
 * - Active navigation target in BottomNav or TopHeader
 * - GitHub Pages base-path-aware URL building & parsing
 */

export const APP_TITLE_SUFFIX = 'Little Hero Adventures';

const GH_PAGES_BASE = '/Little-Heroes-G';
const GH_PAGES_BASE_LOWER = '/little-heroes-g';

export const ROUTE_MANIFEST = Object.freeze([
  Object.freeze({
    id: 'dashboard',
    path: '/',
    title: 'Daily Quests',
    aliases: Object.freeze(['dashboard']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'dashboard' })
  }),
  Object.freeze({
    id: 'world_map',
    path: '/map',
    title: 'World Adventure Map',
    aliases: Object.freeze(['world_map', 'world-map', 'quest_map', 'quest-map', 'adventures_map', 'adventure_map', 'learn', '/learn']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'quest_map' })
  }),
  Object.freeze({
    id: 'pet_sanctuary',
    path: '/sanctuary',
    title: 'Pet Sanctuary',
    aliases: Object.freeze(['pet_sanctuary', 'pet-sanctuary', 'pet_pen', 'pet-pen', 'pet_roster', 'pet_bath', 'pet_locker', 'evolution']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'pet_sanctuary' })
  }),
  Object.freeze({
    id: 'dino_workout',
    path: '/workout',
    title: 'Dino Workout',
    aliases: Object.freeze(['dino_workout', 'dino-workout']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'pet_sanctuary' })
  }),
  Object.freeze({
    id: 'pet_detail',
    path: '/pet',
    title: 'Pet Companion',
    aliases: Object.freeze(['pet_detail', 'pet-detail']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'pet_sanctuary' })
  }),
  Object.freeze({
    id: 'shop',
    path: '/shop',
    title: 'Hero Shop',
    aliases: Object.freeze(['shop']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'shop' })
  }),
  Object.freeze({
    id: 'battle',
    path: '/battle',
    title: 'Brushing Battle',
    aliases: Object.freeze(['battle', 'ar_battle', 'dental_battle', 'boost', '/boost']),
    hideBottomNav: true,
    activeNav: null
  }),
  Object.freeze({
    id: 'dance_party',
    path: '/arcade',
    title: 'Dance Party Arcade',
    aliases: Object.freeze(['dance_party', 'dance-party', 'teamwork_preview', 'teamwork-preview', '/teamwork-preview', '/teamwork_preview']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'dance_party' })
  }),
  Object.freeze({
    id: 'profile',
    path: '/profile',
    title: 'Hero Profile',
    aliases: Object.freeze(['profile']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'dashboard' })
  }),
  Object.freeze({
    id: 'hero_hq',
    path: '/hero-hq',
    title: 'Hero HQ',
    aliases: Object.freeze(['hero_hq', 'hero-hq', 'hero_forge', 'hero-forge']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'header', id: 'header-hero-hq-btn' })
  }),
  Object.freeze({
    id: 'parent_portal',
    path: '/parent-portal',
    title: 'Parent Portal',
    aliases: Object.freeze(['parent_portal', 'parent-portal', 'approvals', 'parent-approvals']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'header', id: 'header-lock-btn' })
  }),
  Object.freeze({
    id: 'parent_studio',
    path: '/parent-studio',
    title: '3D Studio',
    aliases: Object.freeze(['parent_studio', 'parent-studio']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'header', id: 'header-lock-btn' })
  }),
  Object.freeze({
    id: 'bedtime_story',
    path: '/bedtime',
    title: 'Bedtime Sanctuary',
    aliases: Object.freeze(['bedtime_story', 'bedtime-story', 'bedtime_sanctuary', 'bedtime-sanctuary', 'storybook']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'header', id: 'header-bedtime-btn' })
  }),
  Object.freeze({
    id: 'letter_sounds',
    path: '/letters',
    title: 'Letter Sounds',
    aliases: Object.freeze(['letter_sounds', 'letter-sounds', 'letters']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'dashboard' })
  }),
  Object.freeze({
    id: 'math_lab',
    path: '/math-lab',
    title: 'Math Lab',
    aliases: Object.freeze(['math_lab', 'math-lab']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'bottom', id: 'dashboard' })
  }),
  Object.freeze({
    id: 'story_library',
    path: '/story-library',
    title: 'Story Library',
    aliases: Object.freeze(['story_library', 'story-library', 'picture_books', 'picture-books']),
    hideBottomNav: false,
    activeNav: Object.freeze({ region: 'header', id: 'header-bedtime-btn' })
  }),
  Object.freeze({
    id: 'fridge',
    path: '/fridge',
    title: 'Fridge Display',
    aliases: Object.freeze(['fridge', 'fridge_display', 'fridge-display', 'kiosk']),
    hideBottomNav: true,
    activeNav: null
  })
]);

function trimSlashes(value) {
  let out = String(value || '');
  while (out.startsWith('/')) out = out.slice(1);
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

function normalizeToken(value) {
  if (typeof value !== 'string') return '';
  let text = value.trim().toLowerCase();
  while (text.startsWith('#')) text = text.slice(1);
  return trimSlashes(text);
}

const ROUTE_BY_ID = new Map();
const ROUTE_BY_TOKEN = new Map();

for (const entry of ROUTE_MANIFEST) {
  ROUTE_BY_ID.set(entry.id, entry);
  ROUTE_BY_TOKEN.set(normalizeToken(entry.id), entry);
  const pathToken = normalizeToken(entry.path);
  if (pathToken) {
    ROUTE_BY_TOKEN.set(pathToken, entry);
  }
  for (const alias of entry.aliases) {
    const aliasToken = normalizeToken(alias);
    if (aliasToken) {
      ROUTE_BY_TOKEN.set(aliasToken, entry);
    }
  }
}

export function resolveRouteEntry(viewOrAlias) {
  if (viewOrAlias === '/' || viewOrAlias === '') {
    return ROUTE_BY_ID.get('dashboard');
  }
  const token = normalizeToken(viewOrAlias);
  if (!token) return null;
  return ROUTE_BY_TOKEN.get(token) || null;
}

export function resolveCanonicalView(viewOrAlias) {
  const entry = resolveRouteEntry(viewOrAlias);
  return entry ? entry.id : 'dashboard';
}

export function formatDocumentTitle(viewOrAlias) {
  const entry = resolveRouteEntry(viewOrAlias) || ROUTE_BY_ID.get('dashboard');
  return `${entry.title} - ${APP_TITLE_SUFFIX}`;
}

export function shouldHideBottomNav(viewOrAlias) {
  const entry = resolveRouteEntry(viewOrAlias);
  return Boolean(entry?.hideBottomNav);
}

export function getActiveNavTarget(viewOrAlias) {
  const entry = resolveRouteEntry(viewOrAlias);
  return entry?.activeNav || null;
}

export function getBasePath(pathname = (typeof window !== 'undefined' ? window.location?.pathname : '')) {
  const raw = String(pathname || '');
  const lower = raw.toLowerCase();
  if (lower === GH_PAGES_BASE_LOWER || lower.startsWith(`${GH_PAGES_BASE_LOWER}/`)) {
    return GH_PAGES_BASE;
  }
  return '';
}

export function buildRouteUrl(viewOrAlias, locationLike = (typeof window !== 'undefined' ? window.location : null)) {
  const entry = resolveRouteEntry(viewOrAlias) || ROUTE_BY_ID.get('dashboard');
  const pathname = locationLike?.pathname || '/';
  const search = locationLike?.search || '';
  const basePath = getBasePath(pathname);
  const targetPath = entry.path === '/'
    ? (basePath ? `${basePath}/` : '/')
    : `${basePath}${entry.path}`;
  return `${targetPath}${search}`;
}

function ignoreExpectedError(reason, error) {
  void reason;
  void error;
}

export function resolveRouteFromLocation(pathname = '', hash = '') {
  // 1. Check hash route first (GitHub Pages 404.html redirects /Little-Heroes-G/<route> to /Little-Heroes-G/#<route>)
  let rawHash = String(hash || '').toLowerCase();
  try {
    rawHash = decodeURIComponent(rawHash);
  } catch (err) {
    ignoreExpectedError('malformed percent-encoding in URL hash falls back to raw hash', err);
  }
  while (rawHash.startsWith('#')) rawHash = rawHash.slice(1);
  const hashClean = trimSlashes(rawHash.split('?')[0].split('&')[0].split('#')[0]);
  if (hashClean) {
    const hashEntry = ROUTE_BY_TOKEN.get(hashClean);
    if (hashEntry) return hashEntry.id;
  }

  // 2. Normalize pathname: decode percent-encoding, strip GitHub Pages repo base, normalize slashes
  let rawPath = String(pathname || '').toLowerCase();
  try {
    rawPath = decodeURIComponent(rawPath);
  } catch (err) {
    ignoreExpectedError('malformed percent-encoding in URL pathname falls back to raw path', err);
  }

  if (rawPath === GH_PAGES_BASE_LOWER || rawPath.startsWith(`${GH_PAGES_BASE_LOWER}/`)) {
    rawPath = rawPath.slice(GH_PAGES_BASE_LOWER.length);
  }

  const pathClean = trimSlashes(rawPath);
  if (!pathClean || pathClean === 'index.html') {
    return 'dashboard';
  }

  const pathEntry = ROUTE_BY_TOKEN.get(pathClean);
  return pathEntry ? pathEntry.id : null;
}
