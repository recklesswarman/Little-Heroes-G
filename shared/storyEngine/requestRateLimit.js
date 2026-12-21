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

export function getVerifiedRateLimitKey(prefix, { uid = '', req = null, env = process.env } = {}) {
  const cleanUid = String(uid || '').trim();
  const identity = cleanUid ? `uid:${cleanUid}` : `ip:${getRequestIp(req, env)}`;
  return `${prefix}:${identity}`;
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
  return getSocketIp(req);
}
