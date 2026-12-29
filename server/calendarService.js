// Family calendar -> tonight's "get ready" chores and the fridge display's "coming up" list.
//
// On the Pi:   GOOGLE_CALENDAR_ICS_URL is the calendar's *secret* iCal address (Google
//              Calendar > Settings > the calendar > "Secret address in iCal format"). It
//              stays in ~/apps/little-heroes.env and never reaches a browser.
//              GOOGLE_FAMILY_CALENDAR_ICS_URL is an optional second one, for a family whose
//              first is a parent's own calendar. Its events, and those of a calendar that is
//              called "Family", carry isFamily: they are for every kid when they name none.
// On App Hosting (and so GitHub Pages / Firebase Hosting, which call App Hosting): there is
//              no calendar URL, so the request is relayed to the Pi over the same Tailscale
//              Funnel path and token Rex's voice uses (PI_RELAY_URL / PI_RELAY_TOKEN).
//
// Calendar titles are private, so every request must carry one of the family's household
// codes (HOUSEHOLD_CODES on the Pi), the same code that already unlocks the household's
// synced data. The Pi also requires the family network or the relay token.
import { timingSafeTokenEqual } from './authTokenUtils.js';
import { parseIcs, mergeFamilyEvents, buildCalendarPlan, DEFAULT_CALENDAR_TIME_ZONE } from '../shared/calendarPrep.js';
import { householdCodesFromEnv } from './householdReader.js';
import { isFamilyNetworkRequest, hasValidRelayToken } from './localAiService.js';
import { getPiRelayConfig } from './piRelayService.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import {
  extractBearerToken,
  isVerifiedHouseholdMember,
  logMemberAuthRejection,
  normalizeHouseholdCode,
  verifyHouseholdMemberRequest
} from './householdMemberAuth.js';
import { logger as serviceLogger } from './logger.js';
import { weatherService as defaultWeather } from './weatherService.js';
import { loadSchoolCalendar as defaultSchoolCalendar } from './schoolCalendarService.js';
import { SCHOOL_GROUPS } from '../shared/schoolCalendar.js';
import { tracedFetch } from './tracedFetch.js';

export { extractBearerToken, isVerifiedHouseholdMember, normalizeHouseholdCode };

const CACHE_MS = 10 * 60 * 1000;
const MAX_ICS_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const RELAY_TIMEOUT_MS = 20000;

export function getCalendarConfig(env = process.env) {
  const address = (value) => {
    const url = String(value || '').trim();
    return /^https:\/\//i.test(url) ? url : '';
  };
  const own = address(env.GOOGLE_CALENDAR_ICS_URL);
  const family = address(env.GOOGLE_FAMILY_CALENDAR_ICS_URL);
  return {
    calendars: [
      ...(own ? [{ url: own, isFamily: own === family }] : []),
      ...(family && family !== own ? [{ url: family, isFamily: true }] : [])
    ],
    timeZone: String(env.CALENDAR_TIME_ZONE || env.REPORT_TIME_ZONE || DEFAULT_CALENDAR_TIME_ZONE).trim()
  };
}

/** True when `code` is one of HOUSEHOLD_CODES. */
export function isKnownHouseholdCode(code, env = process.env) {
  const clean = normalizeHouseholdCode(code);
  if (!clean) return false;
  return householdCodesFromEnv(env).some((c) => timingSafeTokenEqual(c, clean));
}

function logCalendarAuthRejection(req, statusCode, reason) {
  logMemberAuthRejection(req, statusCode, reason, 'calendar_auth');
}

/**
 * Verifies the caller's Firebase ID token and confirms membership in `rawHouseholdCode`.
 * Fails closed: 401 for missing/invalid/expired token, 503 when Admin SDK is unavailable,
 * and 403 when the household code is invalid or the user is not a member.
 */
export async function verifyCalendarMemberRequest(
  req,
  rawHouseholdCode,
  { env = process.env, getAdminAuthImpl = getMemberCheckAdminAuth, getAdminDbImpl = getMemberCheckAdminDb, verifyIdTokenImpl = null } = {}
) {
  return verifyHouseholdMemberRequest(req, rawHouseholdCode, {
    env,
    getAdminAuthImpl,
    getAdminDbImpl,
    verifyIdTokenImpl,
    eventPrefix: 'calendar_auth',
    serviceName: 'Calendar'
  });
}

/** Only id, name and learning level of each kid are used (for matching titles to kids). */
export function sanitizeHeroes(raw) {
  return (Array.isArray(raw) ? raw : []).slice(0, 12).map((h) => ({
    id: String(h?.id || '').slice(0, 60),
    name: String(h?.name || '').replace(/[^\p{L}\p{N} '-]/gu, '').trim().slice(0, 30),
    gameDifficulty: ['easy', 'medium', 'hard'].includes(h?.gameDifficulty) ? h.gameDifficulty : '',
    // Age / school group only pick the grade group for district no-school days (e.g. Pre-K/K only).
    age: Number.isFinite(Number(h?.age)) && Number(h.age) > 0 && Number(h.age) < 19 ? Math.round(Number(h.age)) : null,
    schoolGroup: SCHOOL_GROUPS.includes(h?.schoolGroup) ? h.schoolGroup : ''
  })).filter((h) => h.id);
}

export function createCalendarService({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  weather = defaultWeather,
  schoolCalendar = defaultSchoolCalendar,
  logger = null,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null,
  authorizeMember = null
} = {}) {
  const feeds = new Map(); // address -> { at, events, inFlight }

  /** One calendar's events. Throws without its address, which is a secret and could end up in a log. */
  function loadFeed({ url, isFamily }, timeZone) {
    if (!feeds.has(url)) feeds.set(url, { at: 0, events: null, inFlight: null });
    const feed = feeds.get(url);
    if (feed.events && now() - feed.at < CACHE_MS) return Promise.resolve(feed.events);
    if (feed.inFlight) return feed.inFlight;
    // Start the body after a tick, so even a fetch that throws at once finds `p` set when `finally` runs.
    const p = Promise.resolve().then(async () => {
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { Accept: 'text/calendar' } });
        if (!res.ok) throw new Error(`calendar returned ${res.status}`);
        const text = await res.text();
        if (text.length > MAX_ICS_BYTES) throw new Error('calendar is too big');
        feed.events = parseIcs(text, { timeZone, isFamily });
        feed.at = now();
        return feed.events;
      } catch (err) {
        // Keep the last good copy for a while rather than emptying the fridge on a blip.
        if (feed.events && now() - feed.at < 6 * CACHE_MS) return feed.events;
        // eslint-disable-next-line preserve-caught-error -- the caught error can hold the secret address
        throw new Error(String(err?.message || err).replace(/https?:\/\/\S+/gi, '(address)'));
      } finally {
        if (feed.inFlight === p) feed.inFlight = null;
      }
    });
    feed.inFlight = p;
    return p;
  }

  /**
   * The events of every calendar that is set up, or null without one. `isPartial` when one of them
   * couldn't be read. Throws only when none could.
   */
  async function loadCalendars() {
    const { calendars, timeZone } = getCalendarConfig(env);
    if (!calendars.length) return { events: null, isPartial: false };
    const results = await Promise.allSettled(calendars.map((c) => loadFeed(c, timeZone)));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length === results.length) throw failed[0].reason;
    if (failed.length) {
      serviceLogger.warn('One family calendar could not be read', { event: 'calendar_feed_error', error: String(failed[0].reason?.message || '').slice(0, 300) });
    }
    const [events, familyEvents] = results.map((r) => (r.status === 'fulfilled' ? r.value : []));
    return { events: familyEvents ? mergeFamilyEvents(events, familyEvents) : events, isPartial: failed.length > 0 };
  }

  const loadEvents = async () => (await loadCalendars()).events;

  /** The plan for these kids, or { configured:false } when no calendar is set up here. */
  async function plan(heroes, { days = 7, month = false } = {}) {
    const { calendars, timeZone } = getCalendarConfig(env);
    if (!calendars.length) return { configured: false, events: [], prepTasks: [] };
    let weatherPromise = Promise.resolve(null);
    if (weather?.get) {
      try {
        weatherPromise = Promise.resolve(weather.get()).catch(() => null);
      } catch {
        weatherPromise = Promise.resolve(null);
      }
    }
    const [{ events, isPartial }, forecast, schoolCal] = await Promise.all([
      loadCalendars(),
      weatherPromise,
      Promise.resolve().then(() => schoolCalendar())
    ]);
    if (!events) return { configured: false, events: [], prepTasks: [] };
    return {
      configured: true,
      ...(isPartial ? { isPartial } : {}),
      ...buildCalendarPlan(events, sanitizeHeroes(heroes), { now: now(), days, timeZone, month, weather: forecast, schoolCalendar: schoolCal })
    };
  }

  async function relayToPi(body) {
    const cfg = getPiRelayConfig(env);
    if (!cfg) return null;
    try {
      const res = await tracedFetch(
        `${cfg.url}/calendar`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
          body: JSON.stringify(body)
        },
        {
          fetchImpl,
          timeoutMs: RELAY_TIMEOUT_MS,
          target: 'pi-calendar-relay',
          env,
          logger
        }
      );
      if (!res.ok) return { status: res.status === 403 ? 403 : 502, data: { configured: false, events: [], prepTasks: [] } };
      return { status: 200, data: await res.json() };
    } catch {
      return { status: 502, data: { configured: false, events: [], prepTasks: [] } };
    }
  }

  async function checkMember(req, rawHouseholdCode) {
    if (typeof authorizeMember === 'function') {
      return authorizeMember(req, rawHouseholdCode);
    }
    return verifyCalendarMemberRequest(req, rawHouseholdCode, {
      env,
      getAdminAuthImpl,
      getAdminDbImpl,
      verifyIdTokenImpl
    });
  }

  async function serveLocalPlan(req, body, res) {
    const days = Math.max(1, Math.min(14, Number(body.days) || 7));
    const heroes = sanitizeHeroes(body.heroes);
    const month = body.month === true;
    if (!isKnownHouseholdCode(body.householdCode, env)) {
      logCalendarAuthRejection(req, 403, 'unknown_household');
      return res.status(403).json({ error: 'Unknown household', configured: false });
    }
    try {
      const { prepTasks, ...rest } = await plan(heroes, { days, month });
      // Devices drop the chores that a plan no longer has (store.applyCalendarPlan), and leave them alone
      // without a list. So a calendar that can't be read for a while doesn't take its chores away.
      return res.json(rest.isPartial ? rest : { ...rest, prepTasks });
    } catch (err) {
      serviceLogger.warn('Family calendar read failed', { event: 'calendar_read_error', status: 502, error: String(err?.message || err).slice(0, 300) });
      return res.status(502).json({ error: 'Could not read the family calendar', configured: true, events: [], prepTasks: [] });
    }
  }

  /**
   * POST /api/calendar/plan (public/client endpoint).
   * - On hosted servers (no calendar address): always verifies Firebase ID token and
   *   household membership before attaching PI_RELAY_TOKEN and relaying to the Pi.
   * - On the Pi (a calendar address is set): allows direct family-network LAN requests, and
   *   requires verified Firebase household membership for any non-LAN caller.
   */
  async function handlePlanRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const days = Math.max(1, Math.min(14, Number(body.days) || 7));
    const heroes = sanitizeHeroes(body.heroes);
    const month = body.month === true;
    const hasCalendar = getCalendarConfig(env).calendars.length > 0;

    if (!hasCalendar) {
      // No calendar on this server: only relay to the Pi when a relay is configured AND the caller
      // is a verified Firebase member of the requested household.
      if (!getPiRelayConfig(env)) {
        return res.json({ configured: false, events: [], prepTasks: [] });
      }
      const authResult = await checkMember(req, body.householdCode);
      if (!authResult?.ok) {
        return res.status(authResult?.status || 401).json({
          error: authResult?.error || 'Authentication required',
          configured: false
        });
      }
      const relayed = await relayToPi({ householdCode: authResult.householdCode || body.householdCode, heroes, days, month });
      if (relayed) return res.status(relayed.status).json(relayed.data);
      return res.json({ configured: false, events: [], prepTasks: [] });
    }

    if (!isFamilyNetworkRequest(req)) {
      const authResult = await checkMember(req, body.householdCode);
      if (!authResult?.ok) {
        return res.status(authResult?.status || 401).json({
          error: authResult?.error || 'Authentication required',
          configured: false
        });
      }
    }

    return serveLocalPlan(req, body, res);
  }

  /**
   * POST /api/local/calendar (Pi-side relay endpoint).
   * Strictly accepts direct family-network requests or authenticated App Hosting relay hops
   * carrying LOCAL_AI_RELAY_TOKEN. Never relays outward.
   */
  async function handleLocalRelayRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!(isFamilyNetworkRequest(req) || hasValidRelayToken(req, env))) {
      logCalendarAuthRejection(req, 403, 'off_family_network');
      return res.status(403).json({ error: 'The family calendar is only available on the family network', configured: false });
    }
    const hasCalendar = getCalendarConfig(env).calendars.length > 0;
    if (!hasCalendar) {
      return res.json({ configured: false, events: [], prepTasks: [] });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    return serveLocalPlan(req, body, res);
  }

  return { loadEvents, plan, handlePlanRequest, handleLocalRelayRequest };
}

export const calendarService = createCalendarService();
