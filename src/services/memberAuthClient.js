// Shared browser helper for attaching Firebase ID tokens and household codes
// to authenticated server/Cloud Functions Gemini requests.
import { auth } from '../config/firebase.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { ignoreExpectedError } from './telemetryService.js';

const STATE_STORAGE_KEYS = ['little_heroes_state_v8', 'little_heroes_adventure_master_v7'];

function readStoredHouseholdCode() {
  if (typeof localStorage === 'undefined') return '';
  for (const key of STATE_STORAGE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const code = usableHouseholdCode(parsed?.household?.syncCode);
      if (code) return code;
    } catch (err) {
      ignoreExpectedError('localStorage state unreadable when checking household code', err);
    }
  }
  return '';
}

/**
 * Returns the current signed-in Firebase user's ID token, or '' when signed out/offline.
 */
export async function getMemberIdToken(authImpl = auth) {
  try {
    if (authImpl && !authImpl.currentUser && typeof authImpl.authStateReady === 'function') {
      await authImpl.authStateReady();
    }
    if (authImpl?.currentUser && typeof authImpl.currentUser.getIdToken === 'function') {
      return String((await authImpl.currentUser.getIdToken()) || '').trim();
    }
  } catch (err) {
    ignoreExpectedError('Firebase ID token unavailable while signed out or offline', err);
  }
  return '';
}

/**
 * Returns { token, householdCode, headers } for authenticated Gemini HTTP requests.
 */
export async function getMemberAuthHeaders(
  extraHeaders = {},
  { authImpl = auth, householdCode = '' } = {}
) {
  const headers = { ...extraHeaders };
  const token = await getMemberIdToken(authImpl);
  const cleanCode = usableHouseholdCode(householdCode) || readStoredHouseholdCode();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (cleanCode) {
    headers['X-Household-Code'] = cleanCode;
  }
  return { headers, token, householdCode: cleanCode };
}
