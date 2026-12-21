// Lightweight per-IP rate limiter and IP helper shared across server routes
// without pulling in heavy AI or story-engine modules at cold startup.
import {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  isRateLimited as sharedIsRateLimited,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
  getRequestIp,
  getUpgradeRequestIp,
  getVerifiedRateLimitKey
} from '../shared/storyEngine/requestRateLimit.js';
import { logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';

export {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
  getRequestIp,
  getUpgradeRequestIp,
  getVerifiedRateLimitKey
};

export function isRateLimited(key, maxHits, windowMs, now = Date.now()) {
  const limited = sharedIsRateLimited(key, maxHits, windowMs, now);
  if (limited) {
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
