// Unified structured JSON security logger for the Express server boundary.
// Never logs raw PINs, bearer tokens, secrets, or full request bodies.
import { createHash } from 'node:crypto';

const SENSITIVE_KEY_PATTERN = /(^|[_-])(pin|newpin|pinhash|pinsalt|token|secret|password|authorization|cookie|signature|apikey|api_key|hash|salt)($|[_-])/i;
const MAX_STRING_LEN = 160;

export function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req?.socket?.remoteAddress || req?.ip || 'unknown';
}

export function hashIp(ip) {
  const raw = String(ip || '').trim();
  if (!raw || raw.toLowerCase() === 'unknown') return 'unknown';
  return `ip_${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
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
    now = Date.now
  } = {},
  { writer = (line) => process.stderr.write(`${line}\n`) } = {}
) {
  const entry = {
    timestamp: new Date(typeof now === 'function' ? now() : now).toISOString(),
    severity,
    category: 'security',
    service: String(service || 'little-heroes-server').slice(0, 80),
    event: String(event || 'security_rejection').slice(0, 80),
    route: String(route || 'unknown').split('?')[0].slice(0, 160),
    ...(method ? { method: String(method).toUpperCase().slice(0, 16) } : {}),
    ...(Number.isFinite(Number(statusCode)) ? { statusCode: Number(statusCode) } : {}),
    callerIpHash: hashIp(ip),
    ...(reason ? { reason: String(reason).slice(0, 120) } : {})
  };
  const safeDetails = sanitizeDetails(details);
  if (safeDetails) entry.details = safeDetails;

  try {
    writer(JSON.stringify(entry));
  } catch {
    // Best-effort: logging must never disrupt request handling.
  }
  return entry;
}

export function createRateLimitHandler(
  limiterName,
  { service = 'little-heroes-server', getIp = getClientIp, writer } = {}
) {
  return (req, res, _next, options) => {
    const statusCode = options?.statusCode || 429;
    logSecurityEvent(
      {
        service,
        event: 'rate_limit_exceeded',
        severity: 'WARNING',
        route: req?.originalUrl || req?.url || req?.path || '/',
        method: req?.method,
        statusCode,
        ip: getIp(req),
        reason: limiterName,
        details: { limiter: limiterName }
      },
      writer ? { writer } : undefined
    );
    res.status(statusCode).send(options?.message ?? 'Too many requests, please try again later.');
  };
}
