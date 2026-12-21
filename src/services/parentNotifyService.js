// Sends parent alerts (chore ready to approve, reward requested, boss beaten) to the
// family ntfy server on the Pi. Parents subscribe to the topic in the ntfy phone app.
//
// 1. First try the app server's /api/notify (server/ntfyService.js). That works on the
//    Pi (server.js) and on Firebase App Hosting, where the publish token stays server-side.
// 2. Static hosts (GitHub Pages, Firebase Hosting) have no /api/notify, so if it isn't
//    there and the build has VITE_NTFY_PUBLIC_URL + VITE_NTFY_PUBLISH_TOKEN, post straight
//    to the Pi's ntfy through Tailscale Funnel. That token ends up in the public bundle,
//    so it must be PUBLISH-ONLY and limited to the one alerts topic (ntfy `access` write-only).
//    The message text comes from the same whitelist as the server (ntfyEvents.js).
// Turn off on a build with VITE_PARENT_NOTIFY=false.
import { buildNtfyRequest, isOpsNtfyEvent, NTFY_EVENT_KINDS } from './ntfyEvents.js';
import { getHouseholdAuthHeaders, serverApiUrl, tracedFetch } from './serverApi.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';

function readEnv(name) {
  try {
    return String(import.meta.env?.[name] ?? '').trim();
  } catch {
    return '';
  }
}

export function getDirectNtfyConfig(env = null) {
  const get = (name) => (env ? String(env[name] ?? '').trim() : readEnv(name));
  const url = get('VITE_NTFY_PUBLIC_URL').replace(/\/+$/, '');
  const token = get('VITE_NTFY_PUBLISH_TOKEN');
  const topic = (get('VITE_NTFY_TOPIC') || 'little-heroes').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'little-heroes';
  if (!/^https:\/\//i.test(url) || !token) return null;
  const appUrl = env ? (env.VITE_APP_URL === undefined ? undefined : String(env.VITE_APP_URL).trim()) : (import.meta.env?.VITE_APP_URL === undefined ? undefined : String(import.meta.env.VITE_APP_URL).trim());
  return appUrl === undefined ? { url, token, topic } : { url, token, topic, appUrl };
}

async function postViaAppServer(payload, fetchImpl, authOptions = {}) {
  try {
    const authHeaders = await getHouseholdAuthHeaders(authOptions);
    const householdCode = authHeaders['X-Household-Code'] || '';
    const bodyPayload = householdCode ? { ...payload, householdCode } : payload;
    const res = await tracedFetch(serverApiUrl('/api/notify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(bodyPayload),
      keepalive: true
    }, fetchImpl);
    if (!res.ok) return false;
    const type = res.headers?.get?.('content-type') || '';
    if (!type.includes('json')) return false; // static host served index.html
    const data = await res.json().catch((err) => {
      reportError(err, { service: 'parentNotifyService', op: 'postViaAppServer.parseJson', severity: 'warning' });
      return null;
    });
    return data?.ok === true && (data?.sent === true || data?.deduplicated === true);
  } catch {
    return false;
  }
}

async function postDirectToNtfy(payload, config, fetchImpl) {
  const req = buildNtfyRequest(payload.kind, payload, config);
  if (!req) return false;
  try {
    const res = await fetchImpl(req.url, { ...req.init, keepalive: true });
    return res.ok;
  } catch {
    return false;
  }
}

const OPS_ALERT_MIN_COOLDOWN_MS = 15 * 60 * 1000;
const OPS_ALERT_STORAGE_PREFIX = 'lh_ops_alert_last_';
const opsAlertLastSent = new Map();

function readLastAlertTimestamp(key) {
  const mem = opsAlertLastSent.get(key) || 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = Number(localStorage.getItem(`${OPS_ALERT_STORAGE_PREFIX}${key}`) || 0);
      if (Number.isFinite(raw) && raw > mem) return raw;
    }
  } catch (err) {
    ignoreExpectedError('parent_notify_read_cooldown_storage', err);
  }
  return mem;
}

function writeLastAlertTimestamp(key, ts) {
  opsAlertLastSent.set(key, ts);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${OPS_ALERT_STORAGE_PREFIX}${key}`, String(ts));
    }
  } catch (err) {
    ignoreExpectedError('parent_notify_write_cooldown_storage', err);
  }
}

export function resetOpsAlertCooldowns() {
  opsAlertLastSent.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      for (const kind of NTFY_EVENT_KINDS) {
        localStorage.removeItem(`${OPS_ALERT_STORAGE_PREFIX}${kind}`);
      }
    }
  } catch (err) {
    ignoreExpectedError('parent_notify_reset_cooldown_storage', err);
  }
}

/** Sends one alert. Resolves 'server', 'direct' or false. Ops alerts never fall back to the direct family topic. */
export async function sendParentAlert(
  detail = {},
  {
    fetchImpl = globalThis.fetch,
    directConfig = getDirectNtfyConfig(),
    authImpl,
    householdCode,
    storage
  } = {}
) {
  if (typeof fetchImpl !== 'function') return false;
  if (!NTFY_EVENT_KINDS.includes(detail.kind)) return false;
  const payload = { kind: detail.kind, kidName: detail.kidName || '', title: detail.title || '' };
  if (await postViaAppServer(payload, fetchImpl, { authImpl, householdCode, storage })) return 'server';
  if (isOpsNtfyEvent(detail.kind)) return false;
  if (directConfig && await postDirectToNtfy(payload, directConfig, fetchImpl)) return 'direct';
  return false;
}

/**
 * Sends a whitelisted operational alert at most once per cooldown window (minimum 15 minutes)
 * per event kind on this device. Non-blocking and silent on network errors.
 * Never falls back to direct family VITE_NTFY_TOPIC publishing when /api/notify is unavailable.
 */
export async function sendThrottledOpsAlert(
  kind,
  detail = {},
  {
    cooldownMs = OPS_ALERT_MIN_COOLDOWN_MS,
    now = Date.now(),
    fetchImpl = globalThis.fetch,
    directConfig = null,
    sendImpl = sendParentAlert
  } = {}
) {
  try {
    if (!NTFY_EVENT_KINDS.includes(kind)) return { sent: false, reason: 'unknown-kind' };
    const effectiveCooldown = Math.max(OPS_ALERT_MIN_COOLDOWN_MS, Number(cooldownMs) || 0);
    const lastSent = readLastAlertTimestamp(kind);
    if (lastSent && now - lastSent < effectiveCooldown) {
      return { sent: false, reason: 'cooldown' };
    }
    // Stamp immediately so concurrent bursts within the same tick cannot race and double-send.
    writeLastAlertTimestamp(kind, now);
    const effectiveDirectConfig = isOpsNtfyEvent(kind) ? null : directConfig;
    const channel = await sendImpl({ ...detail, kind }, { fetchImpl, directConfig: effectiveDirectConfig });
    return { sent: Boolean(channel), channel: channel || null };
  } catch {
    return { sent: false, reason: 'error' };
  }
}

export function initParentNotifications() {
  if (typeof window === 'undefined' || window.__lhParentNotifyReady) return;
  if (String(import.meta.env?.VITE_PARENT_NOTIFY ?? 'true').toLowerCase() === 'false') return;
  window.__lhParentNotifyReady = true;
  window.addEventListener('lh:parent-notify', e => {
    const detail = e?.detail || {};
    if (!detail.kind) return;
    sendParentAlert(detail).catch((err) => reportError(err, { service: 'parentNotifyService', op: 'sendParentAlert' }));
  });
}
