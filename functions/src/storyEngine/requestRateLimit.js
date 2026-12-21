// Lightweight per-IP rate limiter and IP helper shared across Express and Cloud Functions
// without pulling in heavy AI or story-engine modules at cold startup.
const rateLimitHits = new Map();

export function isRateLimited(key, maxHits, windowMs) {
  const now = Date.now();
  const hits = (rateLimitHits.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    rateLimitHits.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

export function getSocketIp(req) {
  return req?.socket?.remoteAddress || req?.ip || 'unknown';
}

export function getVerifiedRateLimitKey(prefix, { uid = '', req = null } = {}) {
  const cleanUid = String(uid || '').trim();
  const identity = cleanUid ? `uid:${cleanUid}` : `ip:${getSocketIp(req)}`;
  return `${prefix}:${identity}`;
}

export function getRequestIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return getSocketIp(req);
}
