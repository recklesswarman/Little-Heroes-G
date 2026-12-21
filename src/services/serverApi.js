// Where the app's server routes (/api/...) live.
//
// The Pi (server.js) and Firebase App Hosting serve the app and its API from the same
// origin, so paths stay relative. GitHub Pages and classic Firebase Hosting are static,
// so their builds set VITE_SERVER_API_BASE to the App Hosting URL and call its API
// cross-origin (server.js only allows the family's own site origins via CORS).
// Secrets such as the Gemini key stay on that server; nothing secret is in this file.

import { usableHouseholdCode } from '../utils/householdHeuristics.js';

function readBase() {
  try {
    return String(import.meta.env?.VITE_SERVER_API_BASE ?? '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getServerApiBase() {
  const base = readBase();
  return /^https:\/\//i.test(base) ? base : '';
}

/** Absolute or same-origin URL for a server route such as '/api/gemini/chat'. */
export function serverApiUrl(path) {
  const clean = String(path || '').startsWith('/') ? path : `/${path}`;
  return `${getServerApiBase()}${clean}`;
}

/**
 * URL for an AI hero agent route such as '/api/rex/chat'. VITE_AGY_REX_URL (local
 * uvicorn during development) wins; otherwise it is a normal server route, which
 * server.js relays to the AGY Cloud Run service (server/rexAgyRelay.js).
 */
export function rexUrl(path) {
  let agy;
  try {
    agy = String(import.meta.env?.VITE_AGY_REX_URL ?? '').trim().replace(/\/+$/, '');
  } catch {
    agy = '';
  }
  return /^https?:\/\//i.test(agy) ? `${agy}${path}` : serverApiUrl(path);
}

function randomHex(byteCount) {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(byteCount);
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }
  let hex = '';
  for (let i = 0; i < byteCount; i++) hex += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return hex;
}

/** Generates a fresh W3C traceparent header value (version 00, sampled). */
export function createTraceparent() {
  let traceId = randomHex(16);
  if (/^0+$/.test(traceId)) traceId = `${'0'.repeat(31)}1`;
  let spanId = randomHex(8);
  if (/^0+$/.test(spanId)) spanId = `${'0'.repeat(15)}1`;
  return `00-${traceId}-${spanId}-01`;
}

/** Generates a fresh X-Request-Id header value. */
export function createRequestId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return randomHex(16);
}

/**
 * Returns request headers augmented with a fresh X-Request-Id and W3C traceparent
 * (preserving any caller-provided headers).
 */
export function tracedHeaders(extra = {}) {
  const out = { ...(extra && typeof extra === 'object' ? extra : {}) };
  const keys = Object.keys(out).map((k) => k.toLowerCase());
  if (!keys.includes('x-request-id')) out['X-Request-Id'] = createRequestId();
  if (!keys.includes('traceparent')) out.traceparent = createTraceparent();
  return out;
}

/**
 * Fetch wrapper that attaches fresh W3C traceparent and X-Request-Id headers
 * (preserving any caller-supplied headers, including Headers instances).
 */
export function tracedFetch(url, init = {}, fetchImpl = globalThis.fetch) {
  const rawHeaders = init?.headers;
  let extra = {};
  if (rawHeaders && typeof rawHeaders.forEach === 'function') {
    rawHeaders.forEach((v, k) => { extra[k] = v; });
  } else if (rawHeaders && typeof rawHeaders === 'object') {
    extra = rawHeaders;
  }
  return fetchImpl(url, {
    ...init,
    headers: tracedHeaders(extra)
  });
}

/**
 * Generates a compact _trace metadata object for Firebase httpsCallable payloads.
 */
export function createCallableTracePayload() {
  return {
    requestId: createRequestId(),
    traceparent: createTraceparent()
  };
}

const STATE_STORAGE_KEY = 'little_heroes_adventure_master_v10';
const LINK_SESSION_STORAGE_KEY = 'stitch_persistent_link_session';

/**
 * Reads the active usable household code from localStorage without pulling store.js
 * into standalone entry points (such as voice-lab.html) or creating import cycles.
 */
export function readStoredHouseholdCode(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return '';
  try {
    const rawState = storage.getItem(STATE_STORAGE_KEY);
    if (rawState) {
      const parsed = JSON.parse(rawState);
      const code = usableHouseholdCode(parsed?.household?.syncCode);
      if (code) return code;
    }
  } catch {
    // Ignore unreadable or malformed state JSON and try the persistent link session next.
    return readPersistentLinkHouseholdCode(storage);
  }
  return readPersistentLinkHouseholdCode(storage);
}

function readPersistentLinkHouseholdCode(storage) {
  try {
    const rawSession = storage.getItem(LINK_SESSION_STORAGE_KEY);
    if (!rawSession) return '';
    const parsed = JSON.parse(rawSession);
    return usableHouseholdCode(parsed?.householdCode);
  } catch {
    return '';
  }
}

async function resolveAuthToken(authImpl, { ensureAuth = false, ensureAuthImpl } = {}) {
  try {
    let authObj = authImpl;
    let ensureFn = ensureAuthImpl;
    if (authObj === undefined) {
      const mod = await import('../config/firebase.js');
      authObj = mod?.auth || null;
      if (ensureAuth && ensureFn === undefined) {
        ensureFn = mod?.ensureAuthReady || null;
      }
    }
    if (!authObj) return '';
    if (!authObj.currentUser && typeof authObj.authStateReady === 'function') {
      await authObj.authStateReady();
    }
    let user = authObj.currentUser || null;
    if (!user && typeof ensureFn === 'function') {
      user = (await ensureFn()) || authObj.currentUser || null;
    }
    if (user && typeof user.getIdToken === 'function') {
      return String((await user.getIdToken()) || '').trim();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Returns `{ Authorization: 'Bearer <idToken>' }` for the active Firebase session,
 * lazily establishing an anonymous session via `ensureAuthReady()` when no user is
 * signed in yet (e.g. kids' devices before Firestore sync runs), or `{}` when offline.
 */
export async function getBearerAuthHeaders({ authImpl, ensureAuth = true, ensureAuthImpl } = {}) {
  const token = await resolveAuthToken(authImpl, { ensureAuth, ensureAuthImpl });
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Returns Authorization and X-Household-Code headers for authenticated household server routes
 * (/api/notify, /api/report/weekly, /api/local/*, /api/voice/*). Returns an empty object when
 * signed out or unlinked so direct LAN Pi requests keep working and hosted callers fall back
 * to Web Speech.
 */
export async function getHouseholdAuthHeaders({ authImpl, householdCode, storage = globalThis.localStorage } = {}) {
  const headers = {};
  const token = await resolveAuthToken(authImpl);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const code = usableHouseholdCode(householdCode !== undefined ? householdCode : readStoredHouseholdCode(storage));
  if (code) {
    headers['X-Household-Code'] = code;
  }
  return headers;
}

/** Alias retained for hosted Pi voice relay callers. */
export const getVoiceAuthHeaders = getHouseholdAuthHeaders;
