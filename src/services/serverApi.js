// Where the app's server routes (/api/...) live.
//
// The Pi (server.js) and Firebase App Hosting serve the app and its API from the same
// origin, so paths stay relative. GitHub Pages and classic Firebase Hosting are static,
// so their builds set VITE_SERVER_API_BASE to the App Hosting URL and call its API
// cross-origin (server.js only allows the family's own site origins via CORS).
// Secrets such as the Gemini key stay on that server; nothing secret is in this file.

function readBase() {
  try {
    return String(import.meta.env?.VITE_SERVER_API_BASE ?? '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getServerApiBase() {
  const base = readBase();
  return /^https:\/\//i.test(base) ? base : '';
}

/** Absolute or same-origin URL for a server route such as '/api/gemini/chat'. */
export function serverApiUrl(path) {
  const clean = String(path || '').startsWith('/') ? path : `/${path}`;
  return `${getServerApiBase()}${clean}`;
}

/**
 * URL for an AI hero agent route such as '/api/rex/chat'. VITE_AGY_REX_URL (local
 * uvicorn during development) wins; otherwise it is a normal server route, which
 * server.js relays to the AGY Cloud Run service (server/rexAgyRelay.js).
 */
export function rexUrl(path) {
  let agy = '';
  try {
    agy = String(import.meta.env?.VITE_AGY_REX_URL ?? '').trim().replace(/\/+$/, '');
  } catch {
    agy = '';
  }
  return /^https?:\/\//i.test(agy) ? `${agy}${path}` : serverApiUrl(path);
}

function randomHex(byteCount) {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(byteCount);
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }
  let hex = '';
  for (let i = 0; i < byteCount; i++) hex += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return hex;
}

/** Generates a fresh W3C traceparent header value (version 00, sampled). */
export function createTraceparent() {
  let traceId = randomHex(16);
  if (/^0+$/.test(traceId)) traceId = `${'0'.repeat(31)}1`;
  let spanId = randomHex(8);
  if (/^0+$/.test(spanId)) spanId = `${'0'.repeat(15)}1`;
  return `00-${traceId}-${spanId}-01`;
}

/** Generates a fresh X-Request-Id header value. */
export function createRequestId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return randomHex(16);
}

/**
 * Returns request headers augmented with a fresh X-Request-Id and W3C traceparent
 * (preserving any caller-provided headers).
 */
export function tracedHeaders(extra = {}) {
  const out = { ...(extra && typeof extra === 'object' ? extra : {}) };
  const keys = Object.keys(out).map((k) => k.toLowerCase());
  if (!keys.includes('x-request-id')) out['X-Request-Id'] = createRequestId();
  if (!keys.includes('traceparent')) out.traceparent = createTraceparent();
  return out;
}

/**
 * Fetch wrapper that attaches fresh W3C traceparent and X-Request-Id headers
 * (preserving any caller-supplied headers, including Headers instances).
 */
export function tracedFetch(url, init = {}, fetchImpl = globalThis.fetch) {
  const rawHeaders = init?.headers;
  let extra = {};
  if (rawHeaders && typeof rawHeaders.forEach === 'function') {
    rawHeaders.forEach((v, k) => { extra[k] = v; });
  } else if (rawHeaders && typeof rawHeaders === 'object') {
    extra = rawHeaders;
  }
  return fetchImpl(url, {
    ...init,
    headers: tracedHeaders(extra)
  });
}

/**
 * Generates a compact _trace metadata object for Firebase httpsCallable payloads.
 */
export function createCallableTracePayload() {
  return {
    requestId: createRequestId(),
    traceparent: createTraceparent()
  };
}
