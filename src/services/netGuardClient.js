// Browser side of the kids' tablet internet guard (server/netGuardService.js, shared/netGuard.js).
// Every call carries the household sync code; the Pi checks it against HOUSEHOLD_CODES.
import { serverApiUrl, tracedFetch } from './serverApi.js';
import { store } from '../state/store.js';
import { auth, ensureAuthReady } from '../config/firebase.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';

function householdCode(state) {
  return String(state?.household?.syncCode || '').trim().toUpperCase();
}

async function resolveParentIdToken({ authImpl = auth, getIdToken = null } = {}) {
  try {
    if (typeof getIdToken === 'function') {
      const token = await getIdToken();
      return typeof token === 'string' ? token.trim() : '';
    }
    let user = authImpl?.currentUser || null;
    if (!user && authImpl === auth && typeof ensureAuthReady === 'function') {
      user = await ensureAuthReady();
    }
    if (typeof user?.getIdToken === 'function') {
      const token = await user.getIdToken();
      return typeof token === 'string' ? token.trim() : '';
    }
  } catch (err) {
    // Fall through; the server will reject privileged actions if a token is required.
    ignoreExpectedError('netguard_parent_id_token', err);
  }
  return '';
}

export async function netGuardRequest(action, payload = {}, {
  fetchImpl = globalThis.fetch,
  state = store.getState?.() || {},
  authImpl = auth,
  getIdToken = null
} = {}) {
  const code = householdCode(state);
  if (!code) return { configured: false, error: 'Link this device to your household first (Settings > Household sync).' };
  if (typeof fetchImpl !== 'function') return { configured: false, error: 'No network' };
  const headers = { 'Content-Type': 'application/json' };
  if (action !== 'bedtime') {
    const token = await resolveParentIdToken({ authImpl, getIdToken });
    if (token) headers['X-Parent-Id-Token'] = token;
  }
  try {
    const res = await tracedFetch(serverApiUrl('/api/netguard'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, action, householdCode: code })
    }, fetchImpl);
    const type = res.headers?.get?.('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => null) : null;
    const isAuthError = res.status === 401 || res.status === 403;
    if (data) {
      if (isAuthError) {
        return {
          ...data,
          status: res.status,
          authRequired: data.authRequired !== undefined ? Boolean(data.authRequired) : true
        };
      }
      return data;
    }
    return {
      configured: false,
      status: res.status,
      authRequired: isAuthError,
      error: isAuthError ? 'Parent session expired. Please re-enter your PIN.' : 'The family Pi did not answer'
    };
  } catch {
    return { configured: false, error: 'The family Pi did not answer' };
  }
}

function todayKey(nowMs) {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * The kid opened the Bedtime Sanctuary: ask the Pi to start bedtime for that kid's tablet(s).
 * Sent at most once per kid per evening (after 3 PM); the Pi decides whether it is late enough.
 */
export function noteBedtimeStarted(heroId, { nowMs = Date.now(), storage = globalThis.localStorage, request = netGuardRequest } = {}) {
  if (!heroId) return false;
  const now = new Date(nowMs);
  if (now.getHours() < 15) return false;
  const key = `lh-netguard-bedtime-${heroId}`;
  try {
    if (storage?.getItem(key) === todayKey(nowMs)) return false;
    storage?.setItem(key, todayKey(nowMs));
  } catch (err) {
    // Private mode: just send it.
    ignoreExpectedError('netguard_private_storage', err);
  }
  Promise.resolve(request('bedtime', { heroId: String(heroId) })).catch((err) => reportError(err, { service: 'netGuardClient', op: 'noteBedtimeStarted', severity: 'warning' }));
  return true;
}
