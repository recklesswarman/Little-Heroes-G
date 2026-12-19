// Lightweight per-IP rate limiter and IP helper shared across server routes
// without pulling in heavy AI or story-engine modules at cold startup.
import { logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';

const rateLimitHits = new Map();

export function isRateLimited(key, maxHits, windowMs) {
  const now = Date.now();
  const hits = (rateLimitHits.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    rateLimitHits.set(key, hits);
    const keyStr = String(key || 'unknown');
    const sep = keyStr.indexOf(':');
    const route = sep > 0 ? keyStr.slice(0, sep) : keyStr;
    const ip = sep > 0 ? keyStr.slice(sep + 1) : 'unknown';
    if (shouldLogSecurityEvent(`mem|${keyStr}`, now, windowMs)) logSecurityEvent({
      service: 'little-heroes-server',
      event: 'rate_limit_exceeded',
      severity: 'WARNING',
      route,
      statusCode: 429,
      ip,
      reason: 'in_memory_rate_limit',
      details: { maxHits, windowMs }
    });
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

export function getRequestIp(req, env = process.env) {
  const trustProxy = String(env?.TRUST_PROXY || '').trim().toLowerCase();
  if (trustProxy === '1' || trustProxy === 'true') {
    const forwarded = req?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const hops = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
      if (hops.length > 0) {
        // Rightmost hop is appended by the trusted reverse proxy; never trust the spoofable leftmost entry.
        return hops[hops.length - 1];
      }
    }
  }
  return req?.socket?.remoteAddress || req?.ip || 'unknown';
}
