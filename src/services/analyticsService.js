// Cookie-free page-view & startup RUM analytics with the family's self-hosted Umami on the Pi.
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

const MAX_QUEUED_EVENTS = 20;
const BLOCKED_PII_KEY_RE = /(?:name|hero|household|sync|code|email|phone|user|uid|pin|token|secret|address|child|kid)/i;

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
  spelling_words: { path: '/spelling', title: 'Spelling Words - Little Hero Adventures' },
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
const pendingPerfEvents = [];
let activeStartupTelemetry = null;

function containsPotentialPii(str) {
  if (typeof str !== 'string') return false;
  if (str.includes('@')) return true;
  if (/\bHERO-[A-Z0-9]{4,}\b/i.test(str)) return true;
  return false;
}

export function isDoNotTrackEnabled(
  win = (typeof window !== 'undefined' ? window : null),
  nav = (win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null))
) {
  try {
    const candidates = [nav?.doNotTrack, win?.doNotTrack, nav?.msDoNotTrack];
    return candidates.some((v) => {
      if (v === 1 || v === true) return true;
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

export function sanitizePerfPayload(payload) {
  const clean = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return clean;
  for (const [key, val] of Object.entries(payload)) {
    if (!/^[a-z0-9_]{1,40}$/i.test(key) || BLOCKED_PII_KEY_RE.test(key)) continue;
    if (typeof val === 'number' && Number.isFinite(val)) {
      clean[key] = val;
    } else if (typeof val === 'boolean') {
      clean[key] = val;
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) clean[key] = trimmed.slice(0, 64);
    }
  }
  return clean;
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

export function flushPerfEventQueue(
  win = (typeof window !== 'undefined' ? window : null),
  nav = (win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null))
) {
  if (isDoNotTrackEnabled(win, nav)) {
    pendingPerfEvents.length = 0;
    if (Array.isArray(win?.__LH_PERF_QUEUE__)) win.__LH_PERF_QUEUE__.length = 0;
    return 0;
  }
  const trackFn = win?.umami?.track;
  if (typeof trackFn !== 'function') return 0;

  let flushed = 0;
  const prebootQueue = Array.isArray(win?.__LH_PERF_QUEUE__) ? win.__LH_PERF_QUEUE__.splice(0) : [];
  for (const item of prebootQueue) {
    if (!item || typeof item.name !== 'string' || !/^[a-z0-9_.-]{1,64}$/i.test(item.name.trim())) continue;
    try {
      trackFn(item.name.trim(), sanitizePerfPayload(item.data));
      flushed++;
    } catch (err) {
      ignoreExpectedError('umami preboot queue track failed', err);
    }
  }

  while (pendingPerfEvents.length > 0) {
    const item = pendingPerfEvents.shift();
    try {
      trackFn(item.name, item.data);
      flushed++;
    } catch (err) {
      ignoreExpectedError('umami pending queue track failed', err);
    }
  }
  return flushed;
}

export function trackPerfEvent(eventName, payload = {}, runtime = {}) {
  const cleanName = typeof eventName === 'string' ? eventName.trim() : '';
  if (!cleanName || !/^[a-z0-9_.-]{1,64}$/i.test(cleanName)) return false;

  const win = runtime.win !== undefined ? runtime.win : (typeof window !== 'undefined' ? window : null);
  const nav = runtime.nav !== undefined ? runtime.nav : (win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null));
  if (isDoNotTrackEnabled(win, nav)) return false;

  const cleanData = sanitizePerfPayload(payload);
  if (typeof win?.umami?.track === 'function') {
    flushPerfEventQueue(win, nav);
    try {
      win.umami.track(cleanName, cleanData);
      return 'sent';
    } catch {
      return false;
    }
  }

  if (pendingPerfEvents.length < MAX_QUEUED_EVENTS) {
    pendingPerfEvents.push({ name: cleanName, data: cleanData });
  }
  return 'queued';
}

export function getPendingPerfEvents() {
  return pendingPerfEvents.map((e) => ({ name: e.name, data: { ...e.data } }));
}

export function resetPerfEventQueue() {
  pendingPerfEvents.length = 0;
}

export function initAnalytics(
  config = getUmamiConfig(),
  doc = (typeof document !== 'undefined' ? document : null),
  win = (typeof window !== 'undefined' ? window : null)
) {
  if (isDoNotTrackEnabled(win, win?.navigator) || !config || !doc?.head || doc.getElementById('lh-umami')) return false;
  const script = doc.createElement('script');
  script.id = 'lh-umami';
  script.defer = true;
  script.src = `${config.host}/script.js`;
  script.setAttribute('data-website-id', config.websiteId);
  script.setAttribute('data-host-url', config.host);
  script.setAttribute('data-domains', [...TRACKED_DOMAINS, ...(config.extraDomains || [])].join(','));
  script.setAttribute('data-do-not-track', 'true');
  const onLoad = () => {
    flushAnalyticsQueue(win);
    flushPerfEventQueue(win, win?.navigator);
  };
  if (typeof script.addEventListener === 'function') {
    script.addEventListener('load', onLoad);
    script.addEventListener('error', () => {});
  } else {
    script.onload = onLoad;
    script.onerror = () => {};
  }
  doc.head.appendChild(script);
  flushAnalyticsQueue(win);
  if (typeof win?.umami?.track === 'function') {
    flushPerfEventQueue(win, win?.navigator);
  }
  return true;
}

export function initStartupTelemetry({
  win = (typeof window !== 'undefined' ? window : null),
  doc = (typeof document !== 'undefined' ? document : null),
  nav = (win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null)),
  settleDelayMs = 2500,
  track = trackPerfEvent
} = {}) {
  if (activeStartupTelemetry) {
    activeStartupTelemetry.stop();
    activeStartupTelemetry = null;
  }

  let fcpMs = null;
  let lcpMs = null;
  let appMountMs = null;
  let emitted = false;
  let settleTimer = null;
  const observers = [];
  const cleanups = [];

  const readFcpFallback = () => {
    if (fcpMs !== null) return;
    try {
      const entries = win?.performance?.getEntriesByName?.('first-contentful-paint');
      if (entries && entries.length > 0 && Number.isFinite(entries[0].startTime)) {
        fcpMs = Math.round(entries[0].startTime);
      }
    } catch (err) {
      ignoreExpectedError('performance paint timing lookup unsupported', err);
    }
  };

  const stop = () => {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    while (observers.length > 0) {
      const obs = observers.pop();
      try {
        obs.disconnect();
      } catch (err) {
        ignoreExpectedError('PerformanceObserver disconnect failed during teardown', err);
      }
    }
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      try {
        fn();
      } catch (err) {
        ignoreExpectedError('startup telemetry listener cleanup failed', err);
      }
    }
  };

  const flush = () => {
    if (emitted || appMountMs === null) return false;
    readFcpFallback();
    emitted = true;
    stop();

    const payload = {
      app_mount_ms: appMountMs,
      build_version: String(win?.__LITTLE_HEROES_VERSION__ || 'unknown')
    };
    if (fcpMs !== null) payload.fcp_ms = fcpMs;
    if (lcpMs !== null) payload.lcp_ms = lcpMs;

    track('startup_timing', payload, { win, nav });
    return true;
  };

  const scheduleSettle = (delay) => {
    if (emitted || appMountMs === null) return;
    if (settleTimer) clearTimeout(settleTimer);
    if (delay <= 0) {
      flush();
      return;
    }
    settleTimer = setTimeout(flush, delay);
  };

  const PerfObserver = win?.PerformanceObserver;
  if (typeof PerfObserver === 'function') {
    try {
      const paintObs = new PerfObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint' && Number.isFinite(entry.startTime)) {
            fcpMs = Math.round(entry.startTime);
          }
        }
      });
      paintObs.observe({ type: 'paint', buffered: true });
      observers.push(paintObs);
    } catch (err) {
      ignoreExpectedError('PerformanceObserver paint entry type unsupported', err);
    }

    try {
      const lcpObs = new PerfObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last && Number.isFinite(last.startTime)) {
          lcpMs = Math.round(last.startTime);
          if (appMountMs !== null && fcpMs !== null) {
            scheduleSettle(Math.min(settleDelayMs, 500));
          }
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
      observers.push(lcpObs);
    } catch (err) {
      ignoreExpectedError('PerformanceObserver largest-contentful-paint entry type unsupported', err);
    }
  }

  readFcpFallback();

  if (doc && typeof doc.addEventListener === 'function') {
    const onVisibility = () => {
      if (doc.visibilityState === 'hidden') flush();
    };
    doc.addEventListener('visibilitychange', onVisibility);
    cleanups.push(() => doc.removeEventListener?.('visibilitychange', onVisibility));
  }
  if (win && typeof win.addEventListener === 'function') {
    const onFinalize = () => flush();
    for (const evt of ['pagehide', 'pointerdown', 'keydown']) {
      win.addEventListener(evt, onFinalize, { once: true, passive: true });
      cleanups.push(() => win.removeEventListener?.(evt, onFinalize));
    }
  }

  const markMounted = (overrideMountMs = null) => {
    if (win) {
      win.__LH_APP_MOUNTED__ = true;
      if (win.__LH_STALL_TIMER__) {
        clearTimeout(win.__LH_STALL_TIMER__);
        win.__LH_STALL_TIMER__ = null;
      }
    }
    if (appMountMs === null) {
      if (Number.isFinite(overrideMountMs)) {
        appMountMs = Math.round(overrideMountMs);
      } else {
        const now = win?.performance?.now?.();
        appMountMs = Number.isFinite(now) ? Math.round(now) : 0;
      }
    }
    readFcpFallback();
    const delay = (fcpMs !== null && lcpMs !== null) ? Math.min(settleDelayMs, 500) : settleDelayMs;
    scheduleSettle(delay);
    return appMountMs;
  };

  activeStartupTelemetry = { markMounted, flush, stop };
  return activeStartupTelemetry;
}

export function markAppMounted(runtime = {}) {
  if (!activeStartupTelemetry) {
    initStartupTelemetry(runtime);
  }
  return activeStartupTelemetry.markMounted(runtime.appMountMs);
}

export function resetStartupTelemetry() {
  if (activeStartupTelemetry) {
    activeStartupTelemetry.stop();
    activeStartupTelemetry = null;
  }
}
