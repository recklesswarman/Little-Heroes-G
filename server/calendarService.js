// Family calendar -> tonight's "get ready" chores and the fridge display's "coming up" list.
//
// On the Pi:   GOOGLE_CALENDAR_ICS_URL is the calendar's *secret* iCal address (Google
//              Calendar > Settings > the calendar > "Secret address in iCal format"). It
//              stays in ~/apps/little-heroes.env and never reaches a browser.
// On App Hosting (and so GitHub Pages / Firebase Hosting, which call App Hosting): there is
//              no calendar URL, so the request is relayed to the Pi over the same Tailscale
//              Funnel path and token Rex's voice uses (PI_RELAY_URL / PI_RELAY_TOKEN).
//
// Calendar titles are private, so every request must carry one of the family's household
// codes (HOUSEHOLD_CODES on the Pi), the same code that already unlocks the household's
// synced data. The Pi also requires the family network or the relay token.
import { timingSafeEqual } from 'node:crypto';
import { parseIcs, buildCalendarPlan, DEFAULT_CALENDAR_TIME_ZONE } from '../shared/calendarPrep.js';
import { householdCodesFromEnv } from './householdReader.js';
import { isFamilyNetworkRequest, hasValidRelayToken } from './localAiService.js';
import { getPiRelayConfig } from './piRelayService.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import { logger as serviceLogger } from './logger.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';
import { usableHouseholdCode } from '../src/utils/householdHeuristics.js';
import { weatherService as defaultWeather } from './weatherService.js';
import { loadSchoolCalendar as defaultSchoolCalendar } from './schoolCalendarService.js';
import { SCHOOL_GROUPS } from '../shared/schoolCalendar.js';
import { tracedFetch } from './tracedFetch.js';

const CACHE_MS = 10 * 60 * 1000;
const MAX_ICS_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const RELAY_TIMEOUT_MS = 20000;

export function getCalendarConfig(env = process.env) {
  const url = String(env.GOOGLE_CALENDAR_ICS_URL || '').trim();
  return {
    icsUrl: /^https:\/\//i.test(url) ? url : '',
    timeZone: String(env.CALENDAR_TIME_ZONE || env.REPORT_TIME_ZONE || DEFAULT_CALENDAR_TIME_ZONE).trim()
  };
}

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Extract a Bearer token from the Authorization header without polynomial regexes. */
export function extractBearerToken(req) {
  const header = req?.headers?.authorization;
  if (typeof header !== 'string' || header.length <= 7) return '';
  if (header.slice(0, 7).toLowerCase() !== 'bearer ') return '';
  return header.slice(7).trim();
}

/**
 * The household code, normalized, or '' when it is malformed or a retired shared code
 * (RETIRED_SHARED_HOUSEHOLD_CODES): a retired code is shared by unrelated families, so its membership proves nothing.
 */
export function normalizeHouseholdCode(code) {
  return usableHouseholdCode(typeof code === 'string' ? code : '');
}

/** True when `code` is one of HOUSEHOLD_CODES. */
export function isKnownHouseholdCode(code, env = process.env) {
  const clean = normalizeHouseholdCode(code);
  if (!clean) return false;
  return householdCodesFromEnv(env).some((c) => sameText(c, clean));
}

/**
 * True when `uid` is a member of `householdCode`, using the same source as firestore.rules
 * (isHouseholdMember) and the NetGuard parent check: the household exists, the uid is not in
 * its `revokedUids`, and `households/{code}/members/{uid}` exists. Those member docs are only
 * written by the ledger Function. `parentUids` and `user_households/{uid}` are NOT proof:
 * a client can write its own `user_households` link to any code, and an unclaimed household's
 * `parentUids` can be claimed by any signed-in user.
 */
export async function isVerifiedHouseholdMember(db, householdCode, uid) {
  const cleanCode = normalizeHouseholdCode(householdCode);
  const cleanUid = String(uid || '').trim();
  if (!db || !cleanCode || !cleanUid) return false;

  const householdRef = db.collection('households').doc(cleanCode);
  const memberRef = householdRef.collection('members').doc(cleanUid);
  const [householdSnap, memberSnap] = typeof db.getAll === 'function'
    ? await db.getAll(householdRef, memberRef, { fieldMask: ['revokedUids'] })
    : await Promise.all([householdRef.get(), memberRef.get()]);
  if (!householdSnap?.exists || !memberSnap?.exists) return false;
  const revokedUids = householdSnap.data()?.revokedUids;
  return !(Array.isArray(revokedUids) && revokedUids.includes(cleanUid));
}

// Rejections go to the structured security log with a hashed caller network, throttled to one
// line per caller and reason each minute, so a flood of bad tokens cannot flood the logs.
function logCalendarAuthRejection(req, statusCode, reason) {
  const ip = getClientIp(req);
  if (!shouldLogSecurityEvent(`calendar_auth|${reason}|${ip}`)) return;
  logSecurityEvent({
    event: 'calendar_auth_rejected',
    route: req?.originalUrl || req?.url || '/api/calendar/plan',
    method: req?.method || 'POST',
    statusCode,
    ip,
    reason
  });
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
  const token = extractBearerToken(req);
  if (!token) {
    logCalendarAuthRejection(req, 401, 'missing_token');
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const householdCode = normalizeHouseholdCode(rawHouseholdCode);
  if (!householdCode) {
    logCalendarAuthRejection(req, 403, 'unusable_household_code');
    return { ok: false, status: 403, error: 'Unknown household' };
  }

  const db = await getAdminDbImpl(env);
  if (!db) {
    serviceLogger.warn('Calendar auth unavailable: Admin Firestore not configured', {
      event: 'calendar_auth_unavailable',
      status: 503
    });
    return { ok: false, status: 503, error: 'Calendar authorization is unavailable' };
  }

  let verifyFn = verifyIdTokenImpl;
  if (!verifyFn) {
    const adminAuth = await getAdminAuthImpl(env);
    if (!adminAuth || typeof adminAuth.verifyIdToken !== 'function') {
      serviceLogger.warn('Calendar auth unavailable: Admin Auth not configured', {
        event: 'calendar_auth_unavailable',
        status: 503
      });
      return { ok: false, status: 503, error: 'Calendar authorization is unavailable' };
    }
    verifyFn = (idToken) => adminAuth.verifyIdToken(idToken);
  }

  let decoded = null;
  try {
    decoded = await verifyFn(token);
  } catch (err) {
    logCalendarAuthRejection(req, 401, String(err?.code || 'invalid_token').slice(0, 60));
    return { ok: false, status: 401, error: 'Invalid or expired authentication token' };
  }

  const uid = String(decoded?.uid || '').trim();
  if (!uid) {
    logCalendarAuthRejection(req, 401, 'empty_token_uid');
    return { ok: false, status: 401, error: 'Invalid authentication token' };
  }

  try {
    const member = await isVerifiedHouseholdMember(db, householdCode, uid);
    if (!member) {
      // A missing household and a non-member get the same answer, so the response does not
      // reveal which household codes exist.
      logCalendarAuthRejection(req, 403, 'not_household_member');
      return { ok: false, status: 403, error: 'Not a member of this household' };
    }
    return { ok: true, uid, householdCode };
  } catch (err) {
    serviceLogger.warn('Calendar household membership lookup failed', {
      event: 'calendar_membership_lookup_error',
      status: 503,
      error: String(err?.message || err).slice(0, 200)
    });
    return { ok: false, status: 503, error: 'Calendar authorization is unavailable' };
  }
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
  let cache = { at: 0, url: '', events: null };
  let inFlight = null;
  let inFlightUrl = '';

  async function loadEvents() {
    const { icsUrl, timeZone } = getCalendarConfig(env);
    if (!icsUrl) return null;
    if (cache.events && cache.url === icsUrl && now() - cache.at < CACHE_MS) return cache.events;
    if (inFlight && inFlightUrl === icsUrl) return inFlight;
    inFlightUrl = icsUrl;
    // Start the body after a tick, so even a fetch that throws at once finds `p` set when `finally` runs.
    const p = Promise.resolve().then(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetchImpl(icsUrl, { signal: controller.signal, headers: { Accept: 'text/calendar' } });
        if (!res.ok) throw new Error(`calendar returned ${res.status}`);
        const text = await res.text();
        if (text.length > MAX_ICS_BYTES) throw new Error('calendar is too big');
        const events = parseIcs(text, { timeZone });
        cache = { at: now(), url: icsUrl, events };
        return events;
      } catch (err) {
        // Keep the last good copy for a while rather than emptying the fridge on a blip.
        if (cache.events && now() - cache.at < 6 * CACHE_MS) return cache.events;
        throw err;
      } finally {
        clearTimeout(timer);
        if (inFlight === p) {
          inFlight = null;
          inFlightUrl = '';
        }
      }
    });
    inFlight = p;
    return p;
  }

  /** The plan for these kids, or { configured:false } when no calendar is set up here. */
  async function plan(heroes, { days = 7, month = false } = {}) {
    const { icsUrl, timeZone } = getCalendarConfig(env);
    if (!icsUrl) return { configured: false, events: [], prepTasks: [] };
    let weatherPromise = Promise.resolve(null);
    if (weather?.get) {
      try {
        weatherPromise = Promise.resolve(weather.get()).catch(() => null);
      } catch {
        weatherPromise = Promise.resolve(null);
      }
    }
    const [events, forecast, schoolCal] = await Promise.all([
      loadEvents(),
      weatherPromise,
      Promise.resolve().then(() => schoolCalendar())
    ]);
    if (!events) return { configured: false, events: [], prepTasks: [] };
    return {
      configured: true,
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
      return res.json(await plan(heroes, { days, month }));
    } catch (err) {
      serviceLogger.warn('Family calendar read failed', { event: 'calendar_read_error', status: 502, error: String(err?.message || err).slice(0, 300) });
      return res.status(502).json({ error: 'Could not read the family calendar', configured: true, events: [], prepTasks: [] });
    }
  }

  /**
   * POST /api/calendar/plan (public/client endpoint).
   * - On hosted servers (no GOOGLE_CALENDAR_ICS_URL): always verifies Firebase ID token and
   *   household membership before attaching PI_RELAY_TOKEN and relaying to the Pi.
   * - On the Pi (GOOGLE_CALENDAR_ICS_URL set): allows direct family-network LAN requests, and
   *   requires verified Firebase household membership for any non-LAN caller.
   */
  async function handlePlanRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const days = Math.max(1, Math.min(14, Number(body.days) || 7));
    const heroes = sanitizeHeroes(body.heroes);
    const month = body.month === true;
    const { icsUrl } = getCalendarConfig(env);

    if (!icsUrl) {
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
    const { icsUrl } = getCalendarConfig(env);
    if (!icsUrl) {
      return res.json({ configured: false, events: [], prepTasks: [] });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    return serveLocalPlan(req, body, res);
  }

  return { loadEvents, plan, handlePlanRequest, handleLocalRelayRequest };
}

export const calendarService = createCalendarService();
