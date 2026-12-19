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

const MAX_QUEUED_EVENTS = 20;
const BLOCKED_PII_KEY_RE = /(?:name|hero|household|sync|code|email|phone|user|uid|pin|token|secret|address|child|kid)/i;

const pendingPerfEvents = [];
let activeStartupTelemetry = null;

export function isDoNotTrackEnabled(
  win = (typeof window !== 'undefined' ? window : null),
  nav = (win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null))
) {
  const values = [nav?.doNotTrack, win?.doNotTrack, nav?.msDoNotTrack];
  return values.some((v) => v === '1' || v === 1 || v === true || String(v || '').toLowerCase() === 'yes');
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
  if (!config || !doc?.head || doc.getElementById('lh-umami')) return false;
  const script = doc.createElement('script');
  script.id = 'lh-umami';
  script.defer = true;
  script.src = `${config.host}/script.js`;
  script.setAttribute('data-website-id', config.websiteId);
  script.setAttribute('data-host-url', config.host);
  script.setAttribute('data-domains', [...TRACKED_DOMAINS, ...(config.extraDomains || [])].join(','));
  script.setAttribute('data-do-not-track', 'true');
  const onLoad = () => flushPerfEventQueue(win, win?.navigator);
  if (typeof script.addEventListener === 'function') {
    script.addEventListener('load', onLoad);
  } else {
    script.onload = onLoad;
  }
  doc.head.appendChild(script);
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
