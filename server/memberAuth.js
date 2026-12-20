// Reusable fail-closed Firebase ID token and household membership verification
// shared across Express routes (Gemini HTTP/WebSocket, Rex agent, Family Calendar).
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
 * (RETIRED_SHARED_HOUSEHOLD_CODES): a retired code is shared by unrelated families, so its membership proves nothing.
 */
export function normalizeHouseholdCode(code) {
  return usableHouseholdCode(typeof code === 'string' ? code : '');
}

/** Extract household code from request body or X-Household-Code header. */
export function extractHouseholdCode(req) {
  const fromBody = req?.body && typeof req.body === 'object' ? req.body.householdCode : '';
  if (typeof fromBody === 'string' && fromBody.trim()) return fromBody;
  const fromHeader = req?.headers?.['x-household-code'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader;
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
  const [householdSnap, memberSnap] = await Promise.all([
    householdRef.get(),
    householdRef.collection('members').doc(cleanUid).get()
  ]);
  if (!householdSnap?.exists || !memberSnap?.exists) return false;
  const revokedUids = householdSnap.data()?.revokedUids;
  return !(Array.isArray(revokedUids) && revokedUids.includes(cleanUid));
}

export function logMemberAuthRejection(req, statusCode, reason, { eventPrefix = 'member_auth', defaultRoute = '/api' } = {}) {
  const ip = getClientIp(req);
  if (!shouldLogSecurityEvent(`${eventPrefix}|${reason}|${ip}`)) return;
  logSecurityEvent({
    event: `${eventPrefix}_rejected`,
    route: req?.originalUrl || req?.url || defaultRoute,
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
  rawHouseholdCode = extractHouseholdCode(req),
  {
    env = process.env,
    getAdminAuthImpl = getMemberCheckAdminAuth,
    getAdminDbImpl = getMemberCheckAdminDb,
    verifyIdTokenImpl = null,
    eventPrefix = 'member_auth',
    defaultRoute = '/api',
    unavailableError = 'Authorization is unavailable'
  } = {}
) {
  const token = extractBearerToken(req);
  if (!token) {
    logMemberAuthRejection(req, 401, 'missing_token', { eventPrefix, defaultRoute });
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const householdCode = normalizeHouseholdCode(rawHouseholdCode);
  if (!householdCode) {
    logMemberAuthRejection(req, 403, 'unusable_household_code', { eventPrefix, defaultRoute });
    return { ok: false, status: 403, error: 'Unknown household' };
  }

  const db = await getAdminDbImpl(env);
  if (!db) {
    serviceLogger.warn('Member auth unavailable: Admin Firestore not configured', {
      event: `${eventPrefix}_unavailable`,
      status: 503
    });
    return { ok: false, status: 503, error: unavailableError };
  }

  let verifyFn = verifyIdTokenImpl;
  if (!verifyFn) {
    const adminAuth = await getAdminAuthImpl(env);
    if (!adminAuth || typeof adminAuth.verifyIdToken !== 'function') {
      serviceLogger.warn('Member auth unavailable: Admin Auth not configured', {
        event: `${eventPrefix}_unavailable`,
        status: 503
      });
      return { ok: false, status: 503, error: unavailableError };
    }
    verifyFn = (idToken) => adminAuth.verifyIdToken(idToken);
  }

  let decoded = null;
  try {
    decoded = await verifyFn(token);
  } catch (err) {
    logMemberAuthRejection(req, 401, String(err?.code || 'invalid_token').slice(0, 60), { eventPrefix, defaultRoute });
    return { ok: false, status: 401, error: 'Invalid or expired authentication token' };
  }

  const uid = String(decoded?.uid || '').trim();
  if (!uid) {
    logMemberAuthRejection(req, 401, 'empty_token_uid', { eventPrefix, defaultRoute });
    return { ok: false, status: 401, error: 'Invalid authentication token' };
  }

  try {
    const member = await isVerifiedHouseholdMember(db, householdCode, uid);
    if (!member) {
      // A missing household and a non-member get the same answer, so the response does not
      // reveal which household codes exist.
      logMemberAuthRejection(req, 403, 'not_household_member', { eventPrefix, defaultRoute });
      return { ok: false, status: 403, error: 'Not a member of this household' };
    }
    return { ok: true, uid, householdCode };
  } catch (err) {
    serviceLogger.warn('Household membership lookup failed', {
      event: `${eventPrefix}_membership_lookup_error`,
      status: 503,
      error: String(err?.message || err).slice(0, 200)
    });
    return { ok: false, status: 503, error: unavailableError };
  }
}
