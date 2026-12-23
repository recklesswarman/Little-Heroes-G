// Parent alerts and operator alerts through the family Pi's ntfy server (https://ntfy.sh, self-hosted).
// The app calls POST /api/notify with a fixed event kind; the message text is
// built here from a whitelist, so the endpoint can't be used to send arbitrary
// notifications. Parents subscribe to NTFY_TOPIC in the ntfy phone app; operators
// subscribe to NTFY_OPS_TOPIC.
//   NTFY_URL        ntfy base URL           (default http://127.0.0.1:8090, the Pi)
//   NTFY_TOPIC      family topic            (default little-heroes; "pi-alerts" is the Pi's own)
//   NTFY_TOKEN      optional access token for the family topic
//   NTFY_OPS_TOPIC  operator alerts topic   (default little-heroes-ops; never falls back to NTFY_TOPIC)
//   NTFY_OPS_TOKEN  optional access token for the ops topic (falls back to NTFY_TOKEN if unset)
//   NTFY_ENABLED    set to "false" to turn alerts off
//   NTFY_OPS_INGEST_TOKEN  optional server-to-server Bearer token (>=16 chars) that may publish
//                   ops kinds only (e.g. the Cloudflare Worker's ALERT_API_URL quota alert).
// Every other caller needs a Firebase ID token for a verified household member.
import { timingSafeEqual } from 'node:crypto';
import { isRateLimited, getVerifiedRateLimitKey } from './requestRateLimit.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import {
  extractBearerToken,
  extractHouseholdCode,
  logMemberAuthRejection,
  verifyHouseholdMemberRequest
} from './householdMemberAuth.js';
import {
  DEFAULT_FAMILY_TOPIC,
  DEFAULT_OPS_TOPIC,
  NTFY_CHANNELS,
  NTFY_EVENT_KINDS,
  buildNtfyRequest as buildSharedNtfyRequest,
  getNtfyEventChannel,
  isOpsNtfyEvent,
  resolveNtfyTarget,
  sanitizeNtfyTopic
} from '../src/services/ntfyEvents.js';
import { tracedFetch } from './tracedFetch.js';
import { logger } from './logger.js';

export { NTFY_EVENT_KINDS };

export const OPS_ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_OPS_DEDUPE_ENTRIES = 100;
const serverOpsAlertLastSent = new Map();

function trimTrailingSlashes(raw) {
  let out = String(raw || '').trim();
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

export function getNtfyConfig(env = process.env) {
  const topic = sanitizeNtfyTopic(env.NTFY_TOPIC) || DEFAULT_FAMILY_TOPIC;
  const rawOpsTopic = sanitizeNtfyTopic(env.NTFY_OPS_TOPIC) || DEFAULT_OPS_TOPIC;
  // Guarantee ops alerts never share the family topic even if misconfigured.
  const opsTopic = rawOpsTopic === topic ? `${topic}-ops`.slice(0, 64) : rawOpsTopic;
  return {
    enabled: String(env.NTFY_ENABLED ?? 'true').toLowerCase() !== 'false',
    url: trimTrailingSlashes(env.NTFY_URL || 'http://127.0.0.1:8090'),
    topic,
    token: env.NTFY_TOKEN ? String(env.NTFY_TOKEN) : '',
    opsTopic,
    opsToken: env.NTFY_OPS_TOKEN ? String(env.NTFY_OPS_TOKEN) : '',
    // undefined = the default public site; '' = no link on alerts
    appUrl: env.NTFY_APP_URL === undefined ? undefined : String(env.NTFY_APP_URL).trim()
  };
}

function stripControlChars(value) {
  return Array.from(String(value), (ch) => {
    const code = ch.charCodeAt(0);
    return (code <= 0x1f || code === 0x7f) ? ' ' : ch;
  }).join('');
}

const SERVER_ONLY_NTFY_EVENTS = {
  stream_alert: {
    channel: NTFY_CHANNELS.OPS,
    title: 'Stream health alert',
    tags: 'warning',
    priority: '4',
    message: (d) => {
      const stream = stripControlChars(d.stream || 'unknown').trim().slice(0, 40);
      const alertType = stripControlChars(d.alertType || 'anomaly').trim().slice(0, 40);
      const detail = stripControlChars(d.detail || '').trim().slice(0, 120);
      return `Stream alert (${alertType}) on "${stream}"${detail ? `: ${detail}` : ''}.`;
    }
  }
};

export function getServerNtfyEventChannel(kind) {
  if (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(SERVER_ONLY_NTFY_EVENTS, kind)) {
    return SERVER_ONLY_NTFY_EVENTS[kind].channel;
  }
  return getNtfyEventChannel(kind);
}

export function resetServerOpsAlertCooldowns() {
  serverOpsAlertLastSent.clear();
}

function getOpsDedupeKey(kind, data = {}) {
  if (kind === 'stream_alert') {
    const alertType = String(data?.alertType || 'anomaly').trim().slice(0, 40);
    const stream = String(data?.stream || 'unknown').trim().slice(0, 40);
    return `stream_alert:${alertType}:${stream}`;
  }
  return kind;
}

function pruneOpsDedupeMap(currentNow, cooldownMs) {
  if (serverOpsAlertLastSent.size <= MAX_OPS_DEDUPE_ENTRIES) return;
  for (const [key, at] of serverOpsAlertLastSent) {
    if (currentNow - at >= cooldownMs) serverOpsAlertLastSent.delete(key);
  }
  while (serverOpsAlertLastSent.size > MAX_OPS_DEDUPE_ENTRIES) {
    const oldest = serverOpsAlertLastSent.keys().next().value;
    if (oldest === undefined) break;
    serverOpsAlertLastSent.delete(oldest);
  }
}

/** Build the ntfy request for an event, or null if the event is unknown or has no valid target topic. */
export function buildNtfyRequest(kind, data = {}, config = getNtfyConfig()) {
  if (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(SERVER_ONLY_NTFY_EVENTS, kind)) {
    const event = SERVER_ONLY_NTFY_EVENTS[kind];
    const target = resolveNtfyTarget(event.channel, config);
    if (!target) return null;
    const headers = {
      Title: event.title,
      Tags: event.tags,
      Priority: event.priority,
      'Content-Type': 'text/plain; charset=utf-8'
    };
    if (target.token) headers.Authorization = `Bearer ${target.token}`;
    const url = trimTrailingSlashes(config.url);
    return {
      url: `${url}/${target.topic}`,
      init: { method: 'POST', headers, body: event.message(data || {}) }
    };
  }
  return buildSharedNtfyRequest(kind, data, config);
}

export async function sendNtfy(
  kind,
  data,
  {
    config = getNtfyConfig(),
    fetchImpl = globalThis.fetch,
    now = Date.now(),
    opsCooldownMs = OPS_ALERT_COOLDOWN_MS,
    log = logger
  } = {}
) {
  if (!config.enabled) return { sent: false, reason: 'disabled' };
  const channel = getServerNtfyEventChannel(kind);
  if (!channel) return { sent: false, reason: 'unknown-kind' };
  const req = buildNtfyRequest(kind, data, config);
  if (!req) return { sent: false, reason: 'invalid-target', channel };

  let dedupeKey = null;
  if (channel === NTFY_CHANNELS.OPS) {
    const effectiveCooldown = Math.max(0, Number(opsCooldownMs) || 0);
    dedupeKey = getOpsDedupeKey(kind, data);
    const lastSent = serverOpsAlertLastSent.get(dedupeKey) || 0;
    if (effectiveCooldown > 0 && lastSent > 0 && now - lastSent < effectiveCooldown) {
      return { sent: false, deduplicated: true, reason: 'cooldown', channel };
    }
    pruneOpsDedupeMap(now, effectiveCooldown || OPS_ALERT_COOLDOWN_MS);
    // Stamp immediately so concurrent multi-device requests cannot race and double-publish.
    serverOpsAlertLastSent.set(dedupeKey, now);
  }

  try {
    const resp = await tracedFetch(req.url, req.init, {
      fetchImpl,
      timeoutMs: 5000,
      target: 'ntfy:publish'
    });
    if (!resp.ok) {
      if (dedupeKey) {
        serverOpsAlertLastSent.delete(dedupeKey);
      }
      log?.warn?.('ntfy publish returned non-2xx response', {
        event: 'ntfy_delivery_failed',
        kind,
        channel,
        status: resp.status
      });
    }
    return { sent: resp.ok, status: resp.status, channel };
  } catch (err) {
    if (dedupeKey) serverOpsAlertLastSent.delete(dedupeKey);
    log?.warn?.('ntfy publish failed with network error', {
      event: 'ntfy_delivery_error',
      kind,
      channel,
      errorName: err?.name || 'Error',
      errorMessage: String(err?.message || err).slice(0, 200)
    });
    throw err;
  }
}

const MIN_OPS_INGEST_TOKEN_LEN = 16;

function hasValidOpsIngestToken(token, env = process.env) {
  const expected = String(env?.NTFY_OPS_INGEST_TOKEN || '').trim();
  if (!token || expected.length < MIN_OPS_INGEST_TOKEN_LEN) return false;
  const a = Buffer.from(String(token));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createNotifyHandler({
  env = process.env,
  send = sendNtfy,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null,
  authorizeMember = null,
  rateLimitImpl = isRateLimited,
  log = logger
} = {}) {
  return async function handleNotifyRequest(req, res) {
    res.setHeader?.('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};

    let authResult;
    if (typeof authorizeMember === 'function') {
      authResult = await authorizeMember(req, extractHouseholdCode(req));
    } else {
      const token = extractBearerToken(req);
      if (!token) {
        logMemberAuthRejection(req, 401, 'missing_token', 'ntfy_auth');
        return res.status(401).json({ ok: false, error: 'Authentication required' });
      }
      if (hasValidOpsIngestToken(token, env)) {
        authResult = { ok: true, uid: 'operator:ingest', opsOnly: true };
      } else {
        authResult = await verifyHouseholdMemberRequest(req, extractHouseholdCode(req), {
          env,
          getAdminAuthImpl,
          getAdminDbImpl,
          verifyIdTokenImpl,
          eventPrefix: 'ntfy_auth',
          serviceName: 'Notifications'
        });
      }
    }

    if (!authResult?.ok) {
      return res.status(authResult?.status || 401).json({
        ok: false,
        error: authResult?.error || 'Authentication required'
      });
    }

    if (typeof body.kind !== 'string' || !NTFY_EVENT_KINDS.includes(body.kind)) {
      return res.status(400).json({ ok: false, error: 'Unknown notification kind.' });
    }

    // Ops kinds stay open to verified household members: devices raise the whitelisted
    // firestore_quota_cooldown / firestore_size_warning / firebase_storage_fallback alerts
    // (sendThrottledOpsAlert), the message text is built server-side, and sendNtfy
    // deduplicates ops alerts per kind. The server-side ingest token is ops-only.
    const isOps = isOpsNtfyEvent(body.kind);
    if (authResult.opsOnly && !isOps) {
      logMemberAuthRejection(req, 403, 'ops_token_family_kind_forbidden', 'ntfy_auth');
      return res.status(403).json({ ok: false, error: 'Operator ingest token may only publish operational alerts.' });
    }

    const rateKey = getVerifiedRateLimitKey('ntfy', { uid: authResult.uid, req });
    if (rateLimitImpl(rateKey, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Too many notifications.' });
    }

    try {
      const result = await send(body.kind, body);
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      log?.warn?.('ntfy notify handler failed', {
        event: 'ntfy_request_failed',
        kind: body.kind,
        channel: getServerNtfyEventChannel(body.kind),
        errorName: err?.name || 'Error',
        errorMessage: String(err?.message || err).slice(0, 200)
      });
      return res.status(502).json({ ok: false, error: 'ntfy is unreachable.' });
    }
  };
}

export const handleNotifyRequest = createNotifyHandler();
