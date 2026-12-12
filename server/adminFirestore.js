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

import { logger } from './logger.js';

let _dbPromise = null;
let _dbEnvKey = null;

/** Whether this process should read the household with the Admin SDK. */
export function adminReaderEnabled(env = process.env) {
  const mode = String(env.HOUSEHOLD_READER || '').trim().toLowerCase();
  if (mode === 'rest') return false;
  if (mode === 'admin') return true;
  return Boolean(String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim());
}

/**
 * The Admin Firestore for this process, or null when it has no credentials (or the package
 * cannot load). Created once and reused.
 */
export async function getAdminDb(env = process.env) {
  if (!adminReaderEnabled(env)) return null;
  const key = `${env.GOOGLE_APPLICATION_CREDENTIALS || ''}|${env.VITE_FIREBASE_PROJECT_ID || ''}`;
  if (_dbPromise && _dbEnvKey === key) return _dbPromise;
  _dbEnvKey = key;
  _dbPromise = (async () => {
    try {
      const { initializeApp, getApps, applicationDefault } = await import('firebase-admin/app');
      const { getFirestore } = await import('firebase-admin/firestore');
      const name = 'little-heroes-server';
      const existing = getApps().find((a) => a.name === name);
      const app = existing || initializeApp({
        credential: applicationDefault(),
        projectId: env.VITE_FIREBASE_PROJECT_ID || 'little-heroes-quest-8842'
      }, name);
      return getFirestore(app);
    } catch (err) {
      logger.warn('[adminFirestore] Admin SDK unavailable, using the REST reader', { event: 'admin_firestore_fallback', error: String(err?.message || err).slice(0, 300) });
      return null;
    }
  })();
  return _dbPromise;
}

/** Test hook: forget the cached Admin Firestore. */
export function resetAdminDbForTests() {
  _dbPromise = null;
  _dbEnvKey = null;
}
