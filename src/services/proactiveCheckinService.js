import { store } from '../state/store.js';
import { rexUrl, tracedFetch, getBearerAuthHeaders } from './serverApi.js';

const AGY_REX_URL = import.meta.env?.VITE_AGY_REX_URL || '';

/**
 * Resolves the active household identifier for proactive check-in requests,
 * preferring an explicit `params.householdId` and falling back to store state.
 */
export function getProactiveHouseholdId(params = null, state = store.getState?.() || {}) {
  const paramId = String(params?.householdId || '').trim();
  if (paramId) return paramId;
  const id = String(state?.household?.id || '').trim();
  if (id) return id;
  const syncCode = String(state?.household?.syncCode || '').trim().toUpperCase();
  return syncCode || null;
}

/**
 * Returns true on local static preview ports where no AGY relay server is running.
 */
export function isLocalStaticPreviewHost(win = typeof window !== 'undefined' ? window : null) {
  if (!win || AGY_REX_URL) return false;
  const hostname = win.location?.hostname;
  const port = win.location?.port;
  return (
    (hostname === '127.0.0.1' || hostname === 'localhost') &&
    port !== '8000' &&
    port !== '5173'
  );
}

/**
 * Lightweight eligibility check so callers can skip proactive check-in work
 * on unlinked households or local static preview hosts.
 */
export function canRunProactiveCheckin(state = store.getState?.() || {}, { params = null, win } = {}) {
  if (isLocalStaticPreviewHost(win)) return false;
  return Boolean(getProactiveHouseholdId(params, state));
}

/**
 * Invokes the Proactive Trigger AGY agent via POST /api/rex/proactive.
 * Depends only on entry-bundle modules (store + serverApi) so DashboardView
 * never pulls in companion voice, map, pet, or static Firebase chunks.
 */
export async function checkProactiveTriggerAGY(params) {
  const householdId = getProactiveHouseholdId(params);
  if (isLocalStaticPreviewHost() || !householdId) {
    return null;
  }
  const endpoint = rexUrl('/api/rex/proactive');
  try {
    const authHeaders = await getBearerAuthHeaders({ ensureAuth: false });
    const headers = { 'Content-Type': 'application/json', ...authHeaders };
    const res = await tracedFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...(params || {}), householdId }),
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn('[proactiveCheckinService] AGY Proactive check unavailable:', err?.message || err);
  }
  return null;
}
