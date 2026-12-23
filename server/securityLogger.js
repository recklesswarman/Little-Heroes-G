// Unified structured JSON security logger for the Express server boundary.
// Never logs raw PINs, bearer tokens, secrets, or full request bodies.
import { createHash } from 'node:crypto';
import { formatLogEntry, ignoreExpectedError } from './logger.js';

const SENSITIVE_KEY_PATTERN = /(^|[_-])(pin|newpin|pinhash|pinsalt|token|secret|password|authorization|cookie|signature|apikey|api_key|hash|salt)($|[_-])/i;
const MAX_STRING_LEN = 160;

export function getClientIp(req) {
  if (typeof req?.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

// The network (IPv4 /24, IPv6 /48) is hashed, not the address: a hash of a
// full IPv4 address can be reversed by trying all 2^32 of them.
export function hashIp(ip) {
  const raw = String(ip || '').trim();
  if (!raw || raw.toLowerCase() === 'unknown') return 'unknown';
  let network = raw.replace(/^::ffff:/i, '');
  const v4 = network.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (v4) {
    network = `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  } else if (network.includes(':')) {
    network = `${network.toLowerCase().split(':').slice(0, 3).join(':')}::/48`;
  }
  return `ip_${createHash('sha256').update(`little-heroes-log:${network}`).digest('hex').slice(0, 16)}`;
}

// A flood of rejected requests logs one line per caller and limiter each
// window instead of one per request.
const SECURITY_LOG_THROTTLE_MS = 60 * 1000;
const SECURITY_LOG_THROTTLE_MAX_KEYS = 5000;
const lastSecurityLogAt = new Map();

export function shouldLogSecurityEvent(key, now = Date.now(), windowMs = SECURITY_LOG_THROTTLE_MS) {
  const k = String(key || 'unknown');
  const last = lastSecurityLogAt.get(k);
  if (last !== undefined && now - last < windowMs) return false;
  if (lastSecurityLogAt.size >= SECURITY_LOG_THROTTLE_MAX_KEYS) {
    for (const [oldKey, at] of lastSecurityLogAt) {
      if (now - at >= windowMs) lastSecurityLogAt.delete(oldKey);
    }
    if (lastSecurityLogAt.size >= SECURITY_LOG_THROTTLE_MAX_KEYS) lastSecurityLogAt.clear();
  }
  lastSecurityLogAt.set(k, now);
  return true;
}

export function resetSecurityLogThrottleForTest() {
  lastSecurityLogAt.clear();
}

function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') {
    return (typeof value === 'boolean' || Number.isFinite(value)) ? value : null;
  }
  if (typeof value === 'string') return value.slice(0, MAX_STRING_LEN);
  if (depth >= 2) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeValue(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      if (v === undefined) continue;
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value).slice(0, MAX_STRING_LEN);
}

export function sanitizeDetails(details) {
  if (!details || typeof details !== 'object') return undefined;
  const cleaned = sanitizeValue(details, 0);
  if (!cleaned || typeof cleaned !== 'object' || Array.isArray(cleaned) || Object.keys(cleaned).length === 0) {
    return undefined;
  }
  return cleaned;
}

export function logSecurityEvent(
  {
    service = 'little-heroes-server',
    event = 'security_rejection',
    severity = 'WARNING',
    route = 'unknown',
    method,
    statusCode,
    ip,
    reason,
    details,
    requestId,
    now = Date.now
  } = {},
  { writer = (line) => process.stderr.write(`${line}\n`) } = {}
) {
  const safeService = String(service || 'little-heroes-server').slice(0, 80);
  const safeEvent = String(event || 'security_rejection').slice(0, 80);
  const safeStatusCode = Number.isFinite(Number(statusCode)) ? Number(statusCode) : null;
  const fields = {
    timestamp: new Date(typeof now === 'function' ? now() : now).toISOString(),
    category: 'security',
    service: safeService,
    event: safeEvent,
    route: String(route || 'unknown').split('?')[0].slice(0, 160),
    ...(method ? { method: String(method).toUpperCase().slice(0, 16) } : {}),
    ...(safeStatusCode !== null ? { statusCode: safeStatusCode, status: safeStatusCode } : {}),
    callerIpHash: hashIp(ip),
    ...(reason ? { reason: String(reason).slice(0, 120) } : {}),
    ...(requestId !== undefined ? { requestId } : {})
  };
  const safeDetails = sanitizeDetails(details);
  if (safeDetails) fields.details = safeDetails;

  let entry;
  try {
    entry = formatLogEntry(severity, safeEvent, fields);
  } catch (err) {
    ignoreExpectedError('best-effort security log formatting must never disrupt request handling', err);
    entry = { severity, ...fields };
  }

  try {
    writer(JSON.stringify(entry));
  } catch (err) {
    ignoreExpectedError('best-effort security log writer must never disrupt request handling', err);
  }
  return entry;
}

export function createRateLimitHandler(
  limiterName,
  { service = 'little-heroes-server', getIp = getClientIp, writer } = {}
) {
  return (req, res, _next, options) => {
    const statusCode = options?.statusCode || 429;
    const ip = getIp(req);
    if (shouldLogSecurityEvent(`${limiterName}|${ip}`)) logSecurityEvent(
      {
        service,
        event: 'rate_limit_exceeded',
        severity: 'WARNING',
        route: req?.originalUrl || req?.url || req?.path || '/',
        method: req?.method,
        statusCode,
        ip,
        reason: limiterName,
        details: { limiter: limiterName }
      },
      writer ? { writer } : undefined
    );
    res.status(statusCode).send(options?.message ?? 'Too many requests, please try again later.');
  };
}
