// GET /api/fridge/snapshot: the Fridge Display's data, built on the Pi from the household's
// synced Firestore document (HOUSEHOLD_CODES) plus the family calendar.
//
// The Pi's own kiosk browser has no household joined, so this is how the fridge screen gets
// the kids' chores without anyone signing in on it. It only answers the family network
// (the Pi itself, the LAN and the tailnet), never a request that came through a proxy.
import { fetchHousehold, householdCodesFromEnv, startOfLocalDayMs } from './householdReader.js';
import { isFamilyNetworkRequest } from './localAiService.js';
import { calendarService as defaultCalendar } from './calendarService.js';
import { listHeroes, DEFAULT_TIME_ZONE, dayKey } from '../shared/familyInsights.js';
import { buildFridgeSnapshot } from '../shared/fridgeSnapshot.js';
import { logger } from './logger.js';
import { getCurrentWeeklyChallenge } from '../src/data/hygieneBossesData.js';
import { buildHouseholdMealDays, getSchoolMenu } from './mealsService.js';
import { weatherService as defaultWeather } from './weatherService.js';
import { fridgeExtrasService } from './fridgeExtrasService.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';

const CACHE_MS = 30 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function safeOptional(fn) {
  if (typeof fn !== 'function') return Promise.resolve(null);
  try {
    return Promise.resolve(fn()).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

export function createFridgeHandler({ env = process.env, fetchHouseholdImpl = fetchHousehold, calendar = defaultCalendar, schoolMenu = getSchoolMenu, weather = defaultWeather, extras = fridgeExtrasService, now = () => Date.now() } = {}) {
  let cache = { at: 0, body: null };
  let inFlight = null;
  let inFlightCode = '';

  async function loadSnapshot(code) {
    const currentNow = now();
    const timeZone = env.REPORT_TIME_ZONE || DEFAULT_TIME_ZONE;
    const taskLogsSince = new Date(startOfLocalDayMs(currentNow, timeZone) - DAY_MS).toISOString();
    const weatherPromise = weather?.get ? safeOptional(() => weather.get()) : Promise.resolve(null);
    const extrasPromise = extras?.get ? safeOptional(() => extras.get()) : Promise.resolve(null);
    const state = await fetchHouseholdImpl(code, {
      env,
      includeWalletSummary: true,
      subcollections: ['tasks', 'habits', 'task_logs'],
      taskLogsSince
    });
    const [plan, meals, weatherResult, daily] = await Promise.all([
      Promise.resolve()
        .then(() => calendar.plan(listHeroes(state), { days: 7, month: true }))
        .catch((err) => {
          logger.warn('Fridge: calendar unavailable', { event: 'fridge_calendar_unavailable', error: String(err?.message || err).slice(0, 300) });
          return null;
        }),
      Promise.resolve()
        // This week's school breakfast/lunch plus the family's planned meals (Mon-Fri + planned weekends).
        .then(() => buildHouseholdMealDays(state, { from: dayKey(now(), timeZone), days: 8, env, schoolMenu }))
        .catch((err) => {
          logger.warn('Fridge: meals unavailable', { event: 'fridge_meals_unavailable', error: String(err?.message || err).slice(0, 300) });
          return null;
        }),
      weatherPromise,
      extrasPromise
    ]);
    // The calendar plan carries the forecast; without a calendar, use the direct forecast.
    const forecast = plan?.weather ? null : weatherResult;
    const weekly = getCurrentWeeklyChallenge(new Date(now()));
    const body = buildFridgeSnapshot(state, { now: now(), timeZone, calendar: plan, challenge: weekly?.challenge || null, meals, weather: forecast, extras: daily });
    cache = { at: now(), body };
    return body;
  }

  return async function handleFridgeSnapshot(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (env.FRIDGE_ALLOW_ANY_NETWORK !== 'true' && !isFamilyNetworkRequest(req)) {
      const ip = getClientIp(req);
      if (shouldLogSecurityEvent(`fridge|off_family_network|${ip}`)) {
        logSecurityEvent({
          service: 'fridge-display',
          event: 'fridge_access_rejected',
          route: req?.originalUrl || req?.url || '/api/fridge/snapshot',
          method: req?.method || 'GET',
          statusCode: 403,
          ip,
          reason: 'off_family_network'
        });
      }
      return res.status(403).json({ error: 'The fridge display only works on the family network' });
    }
    const codes = householdCodesFromEnv(env);
    if (!codes.length) return res.status(404).json({ error: 'Set HOUSEHOLD_CODES on this server to use the fridge display', configured: false });
    if (cache.body && now() - cache.at < CACHE_MS) return res.json(cache.body);
    const code = codes[0];
    let p = inFlight && inFlightCode === code ? inFlight : null;
    if (!p) {
      inFlightCode = code;
      p = loadSnapshot(code).finally(() => {
        if (inFlight === p) {
          inFlight = null;
          inFlightCode = '';
        }
      });
      inFlight = p;
    }
    try {
      const body = await p;
      return res.json(body);
    } catch (err) {
      logger.warn('Fridge snapshot failed', { event: 'fridge_snapshot_error', status: cache.body ? 200 : 502, error: String(err?.message || err).slice(0, 300) });
      if (cache.body) return res.json({ ...cache.body, stale: true });
      return res.status(502).json({ error: 'Could not read the household right now' });
    }
  };
}

export const handleFridgeSnapshot = createFridgeHandler();
