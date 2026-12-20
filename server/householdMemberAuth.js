// Shared Firebase ID token and household membership verification for hosted Express routes.
//
// Used by:
//   - server/calendarService.js (POST /api/calendar/plan)
//   - server.js Pi voice relay routes (/api/voice/* and /api/local/* when PI_RELAY_URL is set)
//
// Always fails closed:
//   - 401 when the Authorization Bearer token is missing, invalid, expired, or has no uid
//   - 403 when the household code is missing/unusable/retired or the uid is not a verified member
//     in households/{code}/members/{uid} (or is listed in revokedUids)
//   - 503 when Firebase Admin Auth or Admin Firestore is unavailable or throws during lookup
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import { logger as serviceLogger } from './logger.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';
import { usableHouseholdCode } from '../src/utils/householdHeuristics.js';

/** Extract a Bearer token from the Authorization header without polynomial regexes. */
export function extractBearerToken(req) {
  const header = req?.headers?.authorization;
  if (typeof header !== 'string' || header.length <= 7) return '';
  if (header.slice(0, 7).toLowerCase() !== 'bearer ') return '';
  return header.slice(7).trim();
}

/**
 * The household code, normalized, or '' when it is malformed or a retired shared code
 * (RETIRED_SHARED_HOUSEHOLD_CODES): a retired code is shared by unrelated families, so its
 * membership proves nothing.
 */
export function normalizeHouseholdCode(code) {
  return usableHouseholdCode(typeof code === 'string' ? code : '');
}

/**
 * Reads the household code from `X-Household-Code` (preferred for GET/POST/binary routes),
 * falling back to `req.body.householdCode` when `req.body` is a plain JSON object.
 */
export function extractHouseholdCode(req) {
  const rawHeader = req?.headers?.['x-household-code'];
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof headerValue === 'string' && headerValue.trim()) {
    return headerValue.trim();
  }
  const body = req?.body;
  if (body && typeof body === 'object' && !Buffer.isBuffer(body) && !Array.isArray(body) && typeof body.householdCode === 'string') {
    return body.householdCode.trim();
  }
  return '';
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
export function logMemberAuthRejection(req, statusCode, reason, eventPrefix = 'household_auth') {
  const ip = getClientIp(req);
  if (!shouldLogSecurityEvent(`${eventPrefix}|${reason}|${ip}`)) return;
  logSecurityEvent({
    event: `${eventPrefix}_rejected`,
    route: req?.originalUrl || req?.url || req?.path || '/',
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
export async function verifyHouseholdMemberRequest(
  req,
  rawHouseholdCode,
  {
    env = process.env,
    getAdminAuthImpl = getMemberCheckAdminAuth,
    getAdminDbImpl = getMemberCheckAdminDb,
    verifyIdTokenImpl = null,
    eventPrefix = 'household_auth',
    serviceName = 'Household'
  } = {}
) {
  const token = extractBearerToken(req);
  if (!token) {
    logMemberAuthRejection(req, 401, 'missing_token', eventPrefix);
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const householdCode = normalizeHouseholdCode(rawHouseholdCode);
  if (!householdCode) {
    logMemberAuthRejection(req, 403, 'unusable_household_code', eventPrefix);
    return { ok: false, status: 403, error: 'Unknown household' };
  }

  const db = await getAdminDbImpl(env);
  if (!db) {
    serviceLogger.warn(`${serviceName} auth unavailable: Admin Firestore not configured`, {
      event: `${eventPrefix}_unavailable`,
      status: 503
    });
    return { ok: false, status: 503, error: `${serviceName} authorization is unavailable` };
  }

  let verifyFn = verifyIdTokenImpl;
  if (!verifyFn) {
    const adminAuth = await getAdminAuthImpl(env);
    if (!adminAuth || typeof adminAuth.verifyIdToken !== 'function') {
      serviceLogger.warn(`${serviceName} auth unavailable: Admin Auth not configured`, {
        event: `${eventPrefix}_unavailable`,
        status: 503
      });
      return { ok: false, status: 503, error: `${serviceName} authorization is unavailable` };
    }
    verifyFn = (idToken) => adminAuth.verifyIdToken(idToken);
  }

  let decoded = null;
  try {
    decoded = await verifyFn(token);
  } catch (err) {
    logMemberAuthRejection(req, 401, String(err?.code || 'invalid_token').slice(0, 60), eventPrefix);
    return { ok: false, status: 401, error: 'Invalid or expired authentication token' };
  }

  const uid = String(decoded?.uid || '').trim();
  if (!uid) {
    logMemberAuthRejection(req, 401, 'empty_token_uid', eventPrefix);
    return { ok: false, status: 401, error: 'Invalid authentication token' };
  }

  try {
    const member = await isVerifiedHouseholdMember(db, householdCode, uid);
    if (!member) {
      // A missing household and a non-member get the same answer, so the response does not
      // reveal which household codes exist.
      logMemberAuthRejection(req, 403, 'not_household_member', eventPrefix);
      return { ok: false, status: 403, error: 'Not a member of this household' };
    }
    return { ok: true, uid, householdCode };
  } catch (err) {
    serviceLogger.warn(`${serviceName} household membership lookup failed`, {
      event: `${eventPrefix}_membership_lookup_error`,
      status: 503,
      error: String(err?.message || err).slice(0, 200)
    });
    return { ok: false, status: 503, error: `${serviceName} authorization is unavailable` };
  }
}

/**
 * Express middleware that requires a verified Firebase ID token and active household membership
 * before allowing the request to proceed. Attaches `req.householdAuth = { uid, householdCode }`.
 */
export function createRequireHouseholdMemberMiddleware({
  env = process.env,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null,
  eventPrefix = 'pi_relay_auth',
  serviceName = 'Pi voice relay'
} = {}) {
  return async function requireHouseholdMember(req, res, next) {
    const rawCode = extractHouseholdCode(req);
    const result = await verifyHouseholdMemberRequest(req, rawCode, {
      env,
      getAdminAuthImpl,
      getAdminDbImpl,
      verifyIdTokenImpl,
      eventPrefix,
      serviceName
    });
    if (!result.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(result.status).json({
        ok: false,
        error: result.error,
        fallback: 'web-speech'
      });
    }
    req.householdAuth = { uid: result.uid, householdCode: result.householdCode };
    return next();
  };
}
