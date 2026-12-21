// Lightweight per-IP rate limiter and IP helper shared across Express and Cloud Functions
// without pulling in heavy AI or story-engine modules at cold startup.
export const RATE_LIMIT_MAX_KEYS = 5000;
const MAX_TRUST_PROXY_HOPS = 16;

const rateLimitHits = new Map();

export function resolveTrustProxyHops(env = process.env) {
  const raw = env?.TRUST_PROXY_HOPS;
  if (raw !== undefined && String(raw).trim() !== '') {
    const normalized = String(raw).trim().toLowerCase();
    if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'no') {
      return 0;
    }
    if (/^\d+$/.test(normalized)) {
      const parsed = Number.parseInt(normalized, 10);
      return parsed > 0 ? Math.min(parsed, MAX_TRUST_PROXY_HOPS) : 0;
    }
    return 0;
  }
  const legacyTrustProxy = String(env?.TRUST_PROXY || '').trim().toLowerCase();
  if (legacyTrustProxy === '1' || legacyTrustProxy === 'true') {
    return 1;
  }
  // Cloud Run / Firebase App Hosting / Cloud Functions sit behind a single managed reverse proxy.
  // Direct local execution (e.g. Raspberry Pi or local dev) defaults to 0 hops (trust proxy = false).
  if (env?.K_SERVICE || env?.FUNCTION_TARGET) {
    return 1;
  }
  return 0;
}

function evictRateLimitEntries(now) {
  for (const [oldKey, entry] of rateLimitHits) {
    if (entry.expiresAt <= now) {
      rateLimitHits.delete(oldKey);
    }
  }
  if (rateLimitHits.size >= RATE_LIMIT_MAX_KEYS) {
    for (const oldKey of rateLimitHits.keys()) {
      rateLimitHits.delete(oldKey);
      if (rateLimitHits.size < RATE_LIMIT_MAX_KEYS) break;
    }
  }
}

export function isRateLimited(key, maxHits, windowMs, now = Date.now()) {
  const existing = rateLimitHits.get(key);
  const hits = (existing ? existing.hits : []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    if (hits.length > 0) {
      rateLimitHits.set(key, { hits, expiresAt: hits[hits.length - 1] + windowMs });
    } else if (existing) {
      rateLimitHits.delete(key);
    }
    return true;
  }
  if (!existing && rateLimitHits.size >= RATE_LIMIT_MAX_KEYS) {
    evictRateLimitEntries(now);
  }
  hits.push(now);
  rateLimitHits.set(key, { hits, expiresAt: now + windowMs });
  return false;
}

export function getRateLimitStoreSize() {
  return rateLimitHits.size;
}

export function resetRateLimitStoreForTest() {
  rateLimitHits.clear();
}

export function getRequestIp(req, env = process.env) {
  if (typeof req?.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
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
  return req?.socket?.remoteAddress || 'unknown';
}

export function getUpgradeRequestIp(request, { trustProxyHops = resolveTrustProxyHops() } = {}) {
  const hops = Number.isInteger(trustProxyHops) && trustProxyHops > 0 ? trustProxyHops : 0;
  if (hops > 0) {
    const rawForwarded = request?.headers?.['x-forwarded-for'];
    const forwarded = Array.isArray(rawForwarded) ? rawForwarded.join(',') : rawForwarded;
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const addrs = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
      if (addrs.length > 0) {
        return addrs[Math.max(0, addrs.length - hops)];
      }
    }
  }
  return request?.socket?.remoteAddress || 'unknown';
}
