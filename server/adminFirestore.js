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

async function getAdminApp(env = process.env) {
  if (!adminReaderEnabled(env)) return null;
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
      logger.warn('[adminFirestore] Admin SDK unavailable, using the REST reader', { event: 'admin_firestore_fallback', error: String(err?.message || err).slice(0, 300) });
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
  const key = `${env.GOOGLE_APPLICATION_CREDENTIALS || ''}|${env.VITE_FIREBASE_PROJECT_ID || ''}`;
  if (_dbPromise && _envKey === key) return _dbPromise;
  const appPromise = getAdminApp(env);
  _dbPromise = (async () => {
    const app = await appPromise;
    if (!app) return null;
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
 * The Admin Auth instance for this process, or null when it has no credentials (or the package
 * cannot load). Created once and reused.
 */
export async function getAdminAuth(env = process.env) {
  if (!adminReaderEnabled(env)) return null;
  const key = `${env.GOOGLE_APPLICATION_CREDENTIALS || ''}|${env.VITE_FIREBASE_PROJECT_ID || ''}`;
  if (_authPromise && _envKey === key) return _authPromise;
  const appPromise = getAdminApp(env);
  _authPromise = (async () => {
    const app = await appPromise;
    if (!app) return null;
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

/** Test hook: forget the cached Admin Firestore/Auth instances. */
export function resetAdminDbForTests() {
  _appPromise = null;
  _dbPromise = null;
  _authPromise = null;
  _envKey = null;
}
