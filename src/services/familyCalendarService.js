// Keeps tonight's calendar "get ready" chores in the app (store.applyCalendarPlan) and the
// upcoming events in memory for the Fridge Display.
//
// The calendar itself lives on the family Pi (GOOGLE_CALENDAR_ICS_URL, server/calendarService.js).
// Every host can ask: the Pi answers directly and App Hosting relays to it. The request carries
// the household code so only the family's own devices get answers.
import { store } from '../state/store.js';
import { getServerApiBase, serverApiUrl, tracedFetch } from './serverApi.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { createVisibilityInterval } from '../utils/visibilityInterval.js';

const REFRESH_MS = 30 * 60 * 1000;
const INITIAL_REFRESH_DELAY_MS = 4000;
let lastPlan = null;
let calendarScheduler = null;
let inFlight = null;

function isPrivateOrLocalHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) return true;
  if (host.startsWith('10.') || host.startsWith('192.168.')) return true;
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p))) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

export function isLocalCalendarOrigin({ apiBase = getServerApiBase(), locationObj = typeof window !== 'undefined' ? window.location : null } = {}) {
  if (apiBase) return false;
  return isPrivateOrLocalHostname(locationObj?.hostname);
}

async function getCalendarAuthToken(authImpl) {
  try {
    let resolvedAuth = authImpl;
    if (resolvedAuth === undefined) {
      ({ auth: resolvedAuth } = await import('../config/firebase.js'));
    }
    if (resolvedAuth && !resolvedAuth.currentUser && typeof resolvedAuth.authStateReady === 'function') {
      await resolvedAuth.authStateReady();
    }
    if (resolvedAuth?.currentUser && typeof resolvedAuth.currentUser.getIdToken === 'function') {
      return String(await resolvedAuth.currentUser.getIdToken() || '').trim();
    }
  } catch {
    return '';
  }
  return '';
}

function heroesForRequest(state) {
  return (state.heroes || [])
    .filter((h) => h && h.id && h.role !== 'parent' && !h.isParent)
    .map((h) => ({ id: h.id, name: h.name || '', gameDifficulty: h.gameDifficulty || h.difficulty || '', age: h.age ?? null, schoolGroup: h.schoolGroup || '' }));
}

export function getLastCalendarPlan() {
  return lastPlan;
}

/** Fetch the plan and apply it. Resolves to the plan, or null when there is no calendar. */
export async function refreshFamilyCalendar({
  fetchImpl = globalThis.fetch,
  authImpl,
  apiBase = getServerApiBase(),
  locationObj = typeof window !== 'undefined' ? window.location : null
} = {}) {
  if (inFlight) return inFlight;
  const state = store.getState();
  // No usable code (none, malformed or a retired shared code): no calendar request.
  const householdCode = usableHouseholdCode(state.household?.syncCode);
  if (!householdCode || typeof fetchImpl !== 'function') return null;
  inFlight = (async () => {
    try {
      const token = await getCalendarAuthToken(authImpl);
      if (!token && !isLocalCalendarOrigin({ apiBase, locationObj })) {
        return null;
      }
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await tracedFetch(serverApiUrl('/api/calendar/plan'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ householdCode, heroes: heroesForRequest(state), days: 7, month: true })
      }, fetchImpl);
      if (!res.ok) return null;
      const plan = await res.json();
      if (!plan || plan.configured !== true) return null;
      lastPlan = plan;
      if (plan.schoolCalendar && typeof store.setActiveSchoolCalendar === 'function') {
        store.setActiveSchoolCalendar(plan.schoolCalendar);
      }
      store.applyCalendarPlan(plan);
      return plan;
    } catch {
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Stop the half-hourly refresh and remove its visibility listener. */
export function stopFamilyCalendarSync() {
  if (calendarScheduler) {
    calendarScheduler.stop();
    calendarScheduler = null;
  }
}

/** Start the half-hourly refresh (safe to call more than once). */
export function startFamilyCalendarSync() {
  if (calendarScheduler || typeof window === 'undefined') return;
  const state = store.getState();
  // Same rule as refreshFamilyCalendar(): a device without a usable code (none, or the
  // retired shared one) stays local-only, so no calendar polling either.
  const householdCode = usableHouseholdCode(state.household?.syncCode);
  if (!state.isHouseholdConfigured || !householdCode) return;
  calendarScheduler = createVisibilityInterval({
    callback: () => {
      refreshFamilyCalendar();
    },
    intervalMs: REFRESH_MS,
    initialDelayMs: INITIAL_REFRESH_DELAY_MS,
    catchUpOnResume: true,
    staleThresholdMs: REFRESH_MS
  });
  calendarScheduler.start();
}
