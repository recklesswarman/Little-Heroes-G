// Cookie-free page-view analytics with the family's self-hosted Umami on the Pi.
// Only Umami's tracker script and its /api/send endpoint are reachable from the
// internet (Tailscale Funnel paths); the dashboard and login stay private.
//   VITE_UMAMI_HOST        e.g. https://meshlink.tail9d175a.ts.net/umami
//   VITE_UMAMI_WEBSITE_ID  the website's id from the Umami dashboard (not a secret)
// Nothing loads when either is missing, or when the browser sends Do Not Track.
import { ignoreExpectedError } from './telemetryService.js';

const TRACKED_DOMAINS = [
  'recklesswarman.github.io',
  'little-heroes-quest-8842.web.app',
  'little-heroes-quest-8842.firebaseapp.com',
  'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app'
];

const MAX_QUEUE_SIZE = 25;
const MAX_STRING_LENGTH = 64;
const ALLOWED_PAYLOAD_KEYS = new Set([
  'step',
  'previous_step',
  'method',
  'outcome',
  'error_code',
  'view',
  'is_revoked'
]);

const ONBOARDING_ROUTES = {
  auth: { path: '/onboarding/auth', title: 'Sign In - Little Hero Adventures' },
  choice: { path: '/onboarding/choice', title: 'Choose Setup - Little Hero Adventures' },
  create: { path: '/onboarding/create', title: 'Create Household - Little Hero Adventures' },
  join: { path: '/onboarding/join', title: 'Join Household - Little Hero Adventures' },
  handoff: { path: '/onboarding/handoff', title: 'Family Handoff - Little Hero Adventures' }
};

const CANONICAL_VIEW_ROUTES = {
  dashboard: { path: '/dashboard', title: 'Dashboard - Little Hero Adventures' },
  quest_map: { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  adventures_map: { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  world_map: { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  adventure_map: { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  learn: { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  '/learn': { path: '/learn', title: 'World Adventure Map - Little Hero Adventures' },
  battle: { path: '/boost', title: 'Toothbrush Battle - Little Hero Adventures' },
  ar_battle: { path: '/boost', title: 'Toothbrush Battle - Little Hero Adventures' },
  dental_battle: { path: '/boost', title: 'Toothbrush Battle - Little Hero Adventures' },
  boost: { path: '/boost', title: 'Toothbrush Battle - Little Hero Adventures' },
  '/boost': { path: '/boost', title: 'Toothbrush Battle - Little Hero Adventures' },
  parent_portal: { path: '/parent-portal', title: 'Parent Portal - Little Hero Adventures' },
  pet_sanctuary: { path: '/pet-sanctuary', title: 'Pet Sanctuary - Little Hero Adventures' },
  'pet-sanctuary': { path: '/pet-sanctuary', title: 'Pet Sanctuary - Little Hero Adventures' },
  pet_pen: { path: '/pet-sanctuary', title: 'Pet Sanctuary - Little Hero Adventures' },
  'pet-pen': { path: '/pet-sanctuary', title: 'Pet Sanctuary - Little Hero Adventures' },
  evolution: { path: '/pet-sanctuary', title: 'Pet Sanctuary - Little Hero Adventures' },
  dino_workout: { path: '/dino-workout', title: 'Dino Workout - Little Hero Adventures' },
  pet_roster: { path: '/pet-roster', title: 'Pet Roster - Little Hero Adventures' },
  pet_detail: { path: '/pet-detail', title: 'Pet Detail - Little Hero Adventures' },
  pet_bath: { path: '/pet-bath', title: 'Pet Bath - Little Hero Adventures' },
  pet_locker: { path: '/pet-locker', title: 'Pet Locker - Little Hero Adventures' },
  shop: { path: '/shop', title: 'Hero Shop - Little Hero Adventures' },
  dance_party: { path: '/teamwork-preview', title: 'Dance Party - Little Hero Adventures' },
  teamwork_preview: { path: '/teamwork-preview', title: 'Dance Party - Little Hero Adventures' },
  'teamwork-preview': { path: '/teamwork-preview', title: 'Dance Party - Little Hero Adventures' },
  '/teamwork-preview': { path: '/teamwork-preview', title: 'Dance Party - Little Hero Adventures' },
  '/teamwork_preview': { path: '/teamwork-preview', title: 'Dance Party - Little Hero Adventures' },
  profile: { path: '/profile', title: 'Hero Profile - Little Hero Adventures' },
  hero_hq: { path: '/hero-hq', title: 'Hero HQ - Little Hero Adventures' },
  hero_forge: { path: '/hero-hq', title: 'Hero HQ - Little Hero Adventures' },
  'hero-forge': { path: '/hero-hq', title: 'Hero HQ - Little Hero Adventures' },
  bedtime_sanctuary: { path: '/bedtime-story', title: 'Bedtime Story - Little Hero Adventures' },
  'bedtime-sanctuary': { path: '/bedtime-story', title: 'Bedtime Story - Little Hero Adventures' },
  bedtime_story: { path: '/bedtime-story', title: 'Bedtime Story - Little Hero Adventures' },
  'bedtime-story': { path: '/bedtime-story', title: 'Bedtime Story - Little Hero Adventures' },
  storybook: { path: '/bedtime-story', title: 'Bedtime Story - Little Hero Adventures' },
  letters: { path: '/letters', title: 'Letter Sounds - Little Hero Adventures' },
  letter_sounds: { path: '/letters', title: 'Letter Sounds - Little Hero Adventures' },
  math_lab: { path: '/math-lab', title: 'Math Lab - Little Hero Adventures' },
  story_library: { path: '/story-library', title: 'Story Library - Little Hero Adventures' },
  picture_books: { path: '/story-library', title: 'Story Library - Little Hero Adventures' },
  fridge: { path: '/fridge', title: 'Fridge Display - Little Hero Adventures' },
  fridge_display: { path: '/fridge', title: 'Fridge Display - Little Hero Adventures' },
  'fridge-display': { path: '/fridge', title: 'Fridge Display - Little Hero Adventures' },
  kiosk: { path: '/fridge', title: 'Fridge Display - Little Hero Adventures' }
};

let pendingQueue = [];
let lastTrackedPageView = null;
let hasSyncedHistoryRoute = false;

function containsPotentialPii(str) {
  if (typeof str !== 'string') return false;
  if (str.includes('@')) return true;
  if (/\bHERO-[A-Z0-9]{4,}\b/i.test(str)) return true;
  return false;
}

export function isDoNotTrackEnabled(
  win = (typeof window !== 'undefined' ? window : null),
  nav = (typeof navigator !== 'undefined' ? navigator : null)
) {
  try {
    const candidates = [nav?.doNotTrack, win?.doNotTrack, nav?.msDoNotTrack];
    return candidates.some((v) => {
      if (v === 1) return true;
      const norm = String(v ?? '').trim().toLowerCase();
      return norm === '1' || norm === 'yes';
    });
  } catch {
    return false;
  }
}

export function sanitizeAnalyticsPayload(payload) {
  const sanitized = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return sanitized;
  }
  for (const [key, value] of Object.entries(payload)) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) continue;
    if (typeof value === 'boolean') {
      sanitized[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      sanitized[key] = value;
    } else if (typeof value === 'string') {
      const trimmed = value.trim().slice(0, MAX_STRING_LENGTH);
      if (trimmed && !containsPotentialPii(trimmed)) {
        sanitized[key] = trimmed;
      }
    }
  }
  return sanitized;
}

function normalizeVirtualPath(virtualPath) {
  if (typeof virtualPath !== 'string') return '';
  let clean = virtualPath.trim().split('?')[0].split('#')[0];
  if (!clean || containsPotentialPii(clean)) return '';
  if (!clean.startsWith('/')) clean = '/' + clean;
  clean = clean.replace(/\/+/g, '/');
  if (clean.length > 1) clean = clean.replace(/\/+$/, '');
  return clean.slice(0, 128);
}

function normalizeEventName(eventName) {
  if (typeof eventName !== 'string') return '';
  const clean = eventName.trim().slice(0, MAX_STRING_LENGTH);
  if (!clean || containsPotentialPii(clean)) return '';
  return clean;
}

function getUmamiTracker(win = (typeof window !== 'undefined' ? window : null)) {
  try {
    const fn = win?.umami?.track;
    return typeof fn === 'function' ? fn.bind(win.umami) : null;
  } catch {
    return null;
  }
}

function dispatchEntry(entry, tracker) {
  try {
    if (entry.type === 'pageview') {
      tracker((props) => ({
        ...(props && typeof props === 'object' ? props : {}),
        url: entry.url,
        ...(entry.title ? { title: entry.title } : {})
      }));
    } else if (entry.type === 'event') {
      if (entry.payload && Object.keys(entry.payload).length > 0) {
        tracker(entry.name, entry.payload);
      } else {
        tracker(entry.name);
      }
    }
  } catch (err) {
    ignoreExpectedError('umami_tracker_invocation_failed', err);
  }
}

export function flushAnalyticsQueue(win = (typeof window !== 'undefined' ? window : null)) {
  if (isDoNotTrackEnabled(win)) {
    pendingQueue = [];
    return 0;
  }
  const tracker = getUmamiTracker(win);
  if (!tracker || pendingQueue.length === 0) return 0;
  const items = pendingQueue.splice(0, pendingQueue.length);
  for (const entry of items) {
    dispatchEntry(entry, tracker);
  }
  return items.length;
}

export function trackEvent(eventName, payload = {}) {
  try {
    if (isDoNotTrackEnabled()) return false;
    const safeName = normalizeEventName(eventName);
    if (!safeName) return false;
    const safePayload = sanitizeAnalyticsPayload(payload);
    const entry = { type: 'event', name: safeName, payload: safePayload };
    const tracker = getUmamiTracker();
    if (tracker) {
      flushAnalyticsQueue();
      dispatchEntry(entry, tracker);
      return true;
    }
    if (pendingQueue.length < MAX_QUEUE_SIZE) {
      pendingQueue.push(entry);
    }
    return true;
  } catch {
    return false;
  }
}

export function trackPageView(virtualPath, title = '') {
  try {
    if (isDoNotTrackEnabled()) return false;
    const normalizedPath = normalizeVirtualPath(virtualPath);
    if (!normalizedPath) return false;
    if (normalizedPath === lastTrackedPageView) return false;
    lastTrackedPageView = normalizedPath;
    const safeTitle = typeof title === 'string' && !containsPotentialPii(title)
      ? title.trim().slice(0, 128)
      : '';
    const entry = { type: 'pageview', url: normalizedPath, title: safeTitle };
    const tracker = getUmamiTracker();
    if (tracker) {
      flushAnalyticsQueue();
      dispatchEntry(entry, tracker);
      return true;
    }
    if (pendingQueue.length < MAX_QUEUE_SIZE) {
      pendingQueue.push(entry);
    }
    return true;
  } catch {
    return false;
  }
}

export function getOnboardingRoute(step) {
  const key = String(step || 'auth').trim().toLowerCase();
  return ONBOARDING_ROUTES[key] || ONBOARDING_ROUTES.auth;
}

export function getCanonicalViewRoute(activeView) {
  const key = String(activeView || 'dashboard').trim().toLowerCase();
  return CANONICAL_VIEW_ROUTES[key] || CANONICAL_VIEW_ROUTES.dashboard;
}

export function syncVirtualRoute(routeOrPath, options = {}) {
  try {
    const route = typeof routeOrPath === 'string'
      ? { path: routeOrPath, title: options.title || '' }
      : (routeOrPath || {});
    const normalizedPath = normalizeVirtualPath(route.path || '');
    if (!normalizedPath) return false;

    const win = options.win !== undefined ? options.win : (typeof window !== 'undefined' ? window : null);
    if (win && win.history && win.location) {
      const targetHash = `#${normalizedPath}`;
      const currentHash = String(win.location.hash || '');
      if (currentHash !== targetHash) {
        const pathname = String(win.location.pathname || '/');
        const search = String(win.location.search || '');
        const nextUrl = `${pathname}${search}${targetHash}`;
        const shouldReplace = Boolean(options.replace) || !hasSyncedHistoryRoute;
        const historyMethod = shouldReplace ? 'replaceState' : 'pushState';
        if (typeof win.history[historyMethod] === 'function') {
          try {
            win.history[historyMethod]({ virtualPath: normalizedPath }, '', nextUrl);
          } catch (err) {
            ignoreExpectedError('history_api_restricted_origin', err);
          }
        }
      }
      hasSyncedHistoryRoute = true;
    }

    return trackPageView(normalizedPath, route.title || options.title || '');
  } catch {
    return false;
  }
}

export function getAnalyticsQueueLength() {
  return pendingQueue.length;
}

export function resetAnalyticsStateForTests() {
  pendingQueue = [];
  lastTrackedPageView = null;
  hasSyncedHistoryRoute = false;
}

export function getUmamiConfig(env = null) {
  const read = (name) => {
    if (env) return String(env[name] ?? '').trim();
    try { return String(import.meta.env?.[name] ?? '').trim(); } catch { return ''; }
  };
  const host = read('VITE_UMAMI_HOST').replace(/\/+$/, '');
  const websiteId = read('VITE_UMAMI_WEBSITE_ID');
  if (!/^https:\/\//i.test(host) || !/^[0-9a-f-]{36}$/i.test(websiteId)) return null;
  // Extra hostnames (e.g. the Pi's own name) come from the Pi's build env, not the repo.
  const extraDomains = read('VITE_UMAMI_EXTRA_DOMAINS').split(',').map((d) => d.trim()).filter((d) => /^[a-z0-9.-]+$/i.test(d));
  return { host, websiteId, extraDomains };
}

export function initAnalytics(config = getUmamiConfig(), doc = (typeof document !== 'undefined' ? document : null)) {
  if (isDoNotTrackEnabled() || !config || !doc?.head || doc.getElementById('lh-umami')) return false;
  const script = doc.createElement('script');
  script.id = 'lh-umami';
  script.defer = true;
  script.src = `${config.host}/script.js`;
  script.setAttribute('data-website-id', config.websiteId);
  script.setAttribute('data-host-url', config.host);
  script.setAttribute('data-domains', [...TRACKED_DOMAINS, ...(config.extraDomains || [])].join(','));
  script.setAttribute('data-do-not-track', 'true');
  const onLoad = () => {
    flushAnalyticsQueue();
  };
  if (typeof script.addEventListener === 'function') {
    script.addEventListener('load', onLoad);
    script.addEventListener('error', () => {});
  } else {
    script.onload = onLoad;
    script.onerror = () => {};
  }
  doc.head.appendChild(script);
  flushAnalyticsQueue();
  return true;
}
