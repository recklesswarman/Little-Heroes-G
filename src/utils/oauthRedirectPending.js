import { ignoreExpectedError } from '../services/telemetryService.js';

export const OAUTH_REDIRECT_PENDING_KEY = 'lh_oauth_redirect_pending';
const OAUTH_REDIRECT_TTL_MS = 5 * 60 * 1000;

export function isOAuthRedirectPending() {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(OAUTH_REDIRECT_PENDING_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || Date.now() - ts > OAUTH_REDIRECT_TTL_MS) {
      sessionStorage.removeItem(OAUTH_REDIRECT_PENDING_KEY);
      return false;
    }
    return true;
  } catch (err) {
    ignoreExpectedError('sessionStorage unavailable while checking OAuth redirect state', err);
    return false;
  }
}

export function setOAuthRedirectPending() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(OAUTH_REDIRECT_PENDING_KEY, String(Date.now()));
    }
  } catch (err) {
    ignoreExpectedError('sessionStorage unavailable while recording OAuth redirect state', err);
  }
}

export function clearOAuthRedirectPending() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(OAUTH_REDIRECT_PENDING_KEY);
    }
  } catch (err) {
    ignoreExpectedError('sessionStorage unavailable while clearing OAuth redirect state', err);
  }
}
