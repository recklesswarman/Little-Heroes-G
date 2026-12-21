// Lightweight per-IP rate limiter and IP helper shared across server routes
// without pulling in heavy AI or story-engine modules at cold startup.
import {
  isRateLimited as sharedIsRateLimited,
  getRequestIp,
  getSocketIp,
  getVerifiedRateLimitKey
} from '../shared/storyEngine/requestRateLimit.js';
import { logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';

export { getRequestIp, getSocketIp, getVerifiedRateLimitKey };

export function isRateLimited(key, maxHits, windowMs) {
  const limited = sharedIsRateLimited(key, maxHits, windowMs);
  if (limited) {
    const now = Date.now();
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
  }
  return limited;
}
