// Firestore Admin SDK for the Pi and the app server (Phase 5).
//
// The Pi's fridge display, weekly report, calendar prep and meal planner read (and the meal
// planner writes) the household document. Over the public REST API that only works while the
// household is readable with just its code. A service account reads it however the rules are
// set, so `strictMemberReads` can be turned on without breaking the Pi.
//
// It is used when the server has Google credentials:
//   - GOOGLE_APPLICATION_CREDENTIALS points at a service account key file (the Pi), or
//   - HOUSEHOLD_READER=admin (a host with built-in credentials, such as App Hosting).
// HOUSEHOLD_READER=rest forces the old REST path. With neither, nothing changes.
//
// NETGUARD_ADMIN_AUTH=1 is a narrower opt-in for a host with built-in credentials (App Hosting):
// only the signed-in member checks and stream telemetry persistence use the Admin SDK -- the
// NetGuard parent-session check (getNetGuardAdminAuth / getNetGuardAdminDb), the family
// calendar's household-membership check (getMemberCheckAdminAuth / getMemberCheckAdminDb), and
// stream telemetry persistence (getTelemetryAdminDb). The household reads above keep their
// REST path.

import { logger } from './logger.js';

let _appPromise = null;
let _dbPromise = null;
let _authPromise = null;
let _envKey = null;

/** Whether this process should read the household with the Admin SDK. */
export function adminReaderEnabled(env = process.env) {
  const mode = String(env.HOUSEHOLD_READER || '').trim().toLowerCase();
  if (mode === 'rest') return false;
  if (mode === 'admin') return true;
  return Boolean(String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
}

/**
 * Whether the NetGuard parent-session check may use the Admin SDK: whenever the household
 * reader does, or when NETGUARD_ADMIN_AUTH opts in to Application Default Credentials.
 */
export function netGuardAdminEnabled(env = process.env) {
  const flag = String(env.NETGUARD_ADMIN_AUTH || '').trim().toLowerCase();
  if (flag === '1' || flag === 'true' || flag === 'yes') return true;
  return adminReaderEnabled(env);
}

/**
 * Whether stream telemetry persistence, cooldown leases, quota totals, and health snapshots may
 * use the Admin SDK: enabled whenever either the household Admin reader or NETGUARD_ADMIN_AUTH
 * is active, without changing household REST reads.
 */
export function telemetryAdminEnabled(env = process.env) {
  return adminReaderEnabled(env) || netGuardAdminEnabled(env);
}

async function getAdminApp(env = process.env) {
  const key = `${env.GOOGLE_APPLICATION_CREDENTIALS || ''}|${env.VITE_FIREBASE_PROJECT_ID || ''}`;
  if (_appPromise && _envKey === key) return _appPromise;
  _envKey = key;
  _dbPromise = null;
  _authPromise = null;
  _appPromise = (async () => {
    try {
      const { initializeApp, getApps, applicationDefault } = await import('firebase-admin/app');
      const name = 'little-heroes-server';
      const existing = getApps().find((a) => a.name === name);
      return existing || initializeApp({
        credential: applicationDefault(),
        projectId: env.VITE_FIREBASE_PROJECT_ID || 'little-heroes-quest-8842'
      }, name);
    } catch (err) {
      logger.warn('[adminFirestore] Admin SDK unavailable', { event: 'admin_sdk_unavailable', error: String(err?.message || err).slice(0, 300) });
      return null;
    }
  })();
  return _appPromise;
}

/**
 * The Admin Firestore for this process, or null when it has no credentials (or the package
 * cannot load). Created once and reused.
 */
export async function getAdminDb(env = process.env) {
  if (!adminReaderEnabled(env)) return null;
  return getAdminDbUnchecked(env);
}

async function getAdminDbUnchecked(env) {
  const app = await getAdminApp(env);
  if (!app) return null;
  if (_dbPromise) return _dbPromise;
  _dbPromise = (async () => {
    try {
      const { getFirestore } = await import('firebase-admin/firestore');
      return getFirestore(app);
    } catch (err) {
      logger.warn('[adminFirestore] Admin Firestore unavailable, using the REST reader', { event: 'admin_firestore_fallback', error: String(err?.message || err).slice(0, 300) });
      return null;
    }
  })();
  return _dbPromise;
}

/**
 * The Admin Auth for this process, or null when it has no credentials (or the package
 * cannot load). Created once and reused.
 */
export async function getAdminAuth(env = process.env) {
  if (!adminReaderEnabled(env)) return null;
  return getAdminAuthUnchecked(env);
}

async function getAdminAuthUnchecked(env) {
  const app = await getAdminApp(env);
  if (!app) return null;
  if (_authPromise) return _authPromise;
  _authPromise = (async () => {
    try {
      const { getAuth } = await import('firebase-admin/auth');
      return getAuth(app);
    } catch (err) {
      logger.warn('[adminFirestore] Admin Auth unavailable', { event: 'admin_auth_unavailable', error: String(err?.message || err).slice(0, 300) });
      return null;
    }
  })();
  return _authPromise;
}

/** Admin Auth for the NetGuard parent-session check only (see netGuardAdminEnabled). */
export async function getNetGuardAdminAuth(env = process.env) {
  if (!netGuardAdminEnabled(env)) return null;
  return getAdminAuthUnchecked(env);
}

/** Admin Firestore for the NetGuard parent-session check only (see netGuardAdminEnabled). */
export async function getNetGuardAdminDb(env = process.env) {
  if (!netGuardAdminEnabled(env)) return null;
  return getAdminDbUnchecked(env);
}

/**
 * Admin Auth / Firestore for verifying a signed-in caller's household membership
 * (server/calendarService.js). Same gate as the NetGuard check: available on the Pi (service
 * account) and on App Hosting (NETGUARD_ADMIN_AUTH=1); null elsewhere, and callers fail closed.
 */
export async function getMemberCheckAdminAuth(env = process.env) {
  if (!netGuardAdminEnabled(env)) return null;
  return getAdminAuthUnchecked(env);
}

export async function getMemberCheckAdminDb(env = process.env) {
  if (!netGuardAdminEnabled(env)) return null;
  return getAdminDbUnchecked(env);
}

/**
 * Admin Firestore for stream telemetry persistence, cooldown leases, quota totals, and health
 * snapshots (server/streamTelemetryService.js). Enabled whenever adminReaderEnabled or
 * netGuardAdminEnabled is true.
 */
export async function getTelemetryAdminDb(env = process.env) {
  if (!telemetryAdminEnabled(env)) return null;
  return getAdminDbUnchecked(env);
}

/** Test hook: forget the cached Admin SDK instances. */
export function resetAdminDbForTests() {
  _appPromise = null;
  _dbPromise = null;
  _authPromise = null;
  _envKey = null;
}

/**
 * The private bucket with the Android app's builds (server/androidRelease.js), or null when this
 * server has no Google credentials. The storage rules let no browser read that folder.
 */
export async function getAndroidReleaseBucket(env = process.env) {
  if (!netGuardAdminEnabled(env)) return null;
  const app = await getAdminApp(env);
  if (!app) return null;
  try {
    const { getStorage } = await import('firebase-admin/storage');
    return getStorage(app).bucket(env.VITE_FIREBASE_STORAGE_BUCKET || 'little-heroes-quest-8842.firebasestorage.app');
  } catch (err) {
    logger.warn('[adminFirestore] Admin Storage unavailable', { event: 'admin_storage_unavailable', error: String(err?.message || err).slice(0, 300) });
    return null;
  }
}
