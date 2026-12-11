// Parent alerts through the family Pi's ntfy server (https://ntfy.sh, self-hosted).
// The app calls POST /api/notify with a fixed event kind; the message text is
// built here from a whitelist, so the endpoint can't be used to send arbitrary
// notifications. Parents subscribe to NTFY_TOPIC in the ntfy phone app.
//   NTFY_URL    ntfy base URL       (default http://127.0.0.1:8090, the Pi)
//   NTFY_TOPIC  topic to publish to (default little-heroes; "pi-alerts" is the Pi's own)
//   NTFY_TOKEN  optional access token if the topic is protected
//   NTFY_ENABLED set to "false" to turn alerts off
import { isRateLimited, getRequestIp } from './requestRateLimit.js';
import { NTFY_EVENT_KINDS, buildNtfyRequest as buildSharedNtfyRequest } from '../src/services/ntfyEvents.js';

export { NTFY_EVENT_KINDS };

export function getNtfyConfig(env = process.env) {
  const topic = String(env.NTFY_TOPIC || 'little-heroes').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'little-heroes';
  return {
    enabled: String(env.NTFY_ENABLED ?? 'true').toLowerCase() !== 'false',
    url: String(env.NTFY_URL || 'http://127.0.0.1:8090').replace(/\/+$/, ''),
    topic,
    token: env.NTFY_TOKEN ? String(env.NTFY_TOKEN) : '',
    // undefined = the default public site; '' = no link on alerts
    appUrl: env.NTFY_APP_URL === undefined ? undefined : String(env.NTFY_APP_URL).trim()
  };
}

const SERVER_ONLY_NTFY_EVENTS = {
  stream_alert: {
    title: 'Stream health alert',
    tags: 'warning',
    priority: '4',
    message: (d) => {
      const stream = String(d.stream || 'unknown').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
      const alertType = String(d.alertType || 'anomaly').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
      const detail = String(d.detail || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
      return `Stream alert (${alertType}) on "${stream}"${detail ? `: ${detail}` : ''}.`;
    }
  }
};

/** Build the ntfy request for an event, or null if the event is unknown. */
export function buildNtfyRequest(kind, data = {}, config = getNtfyConfig()) {
  if (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(SERVER_ONLY_NTFY_EVENTS, kind)) {
    const event = SERVER_ONLY_NTFY_EVENTS[kind];
    const headers = {
      Title: event.title,
      Tags: event.tags,
      Priority: event.priority,
      'Content-Type': 'text/plain; charset=utf-8'
    };
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    const url = String(config.url || '').replace(/\/+$/, '');
    return {
      url: `${url}/${config.topic}`,
      init: { method: 'POST', headers, body: event.message(data || {}) }
    };
  }
  return buildSharedNtfyRequest(kind, data, config);
}

export async function sendNtfy(kind, data, { config = getNtfyConfig(), fetchImpl = globalThis.fetch } = {}) {
  if (!config.enabled) return { sent: false, reason: 'disabled' };
  const req = buildNtfyRequest(kind, data, config);
  if (!req) return { sent: false, reason: 'unknown-kind' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetchImpl(req.url, { ...req.init, signal: controller.signal });
    return { sent: resp.ok, status: resp.status };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Server-internal ops alert helper (e.g., fatal client crashes and ledger failures from
 * server/telemetryService.js). Not exposed to POST /api/notify so the browser whitelist
 * in NTFY_EVENT_KINDS remains unchanged.
 */
export async function sendOpsAlert(
  { title = 'Little Heroes Ops Alert', message = '', priority = '4', tags = 'rotating_light' } = {},
  { config = getNtfyConfig(), fetchImpl = globalThis.fetch } = {}
) {
  if (!config.enabled) return { sent: false, reason: 'disabled' };
  if (typeof fetchImpl !== 'function') return { sent: false, reason: 'no-fetch' };
  const cleanTitle = String(title || 'Little Heroes Ops Alert').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  const cleanMsg = String(message || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, 500);
  if (!cleanMsg) return { sent: false, reason: 'empty-message' };
  const headers = {
    Title: cleanTitle,
    Tags: String(tags || 'rotating_light').replace(/[^A-Za-z0-9_,+-]/g, '').slice(0, 64) || 'rotating_light',
    Priority: ['1', '2', '3', '4', '5'].includes(String(priority)) ? String(priority) : '4',
    'Content-Type': 'text/plain; charset=utf-8'
  };
  if (config.token) headers.Authorization = `Bearer ${config.token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetchImpl(`${config.url}/${config.topic}`, {
      method: 'POST',
      headers,
      body: cleanMsg,
      signal: controller.signal
    });
    return { sent: resp.ok, status: resp.status };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleNotifyRequest(req, res) {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (typeof body.kind !== 'string' || !NTFY_EVENT_KINDS.includes(body.kind)) {
    return res.status(400).json({ ok: false, error: 'Unknown notification kind.' });
  }
  if (isRateLimited(`ntfy:${getRequestIp(req)}`, 20, 60_000)) {
    return res.status(429).json({ ok: false, error: 'Too many notifications.' });
  }
  try {
    const result = await sendNtfy(body.kind, body);
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'ntfy is unreachable.' });
  }
}
