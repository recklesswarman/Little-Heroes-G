// Pure, linear-time authentication token helpers shared across server/ modules.
import { timingSafeEqual } from 'node:crypto';

/**
 * Extract a Bearer token from a request's Authorization header in linear time
 * without polynomial regex backtracking.
 *
 * @param {object} req
 * @param {object} [options]
 * @param {boolean} [options.caseInsensitiveHeader=false] Check both `authorization` and `Authorization`.
 * @param {boolean} [options.allowArrayHeader=false] Unwrap the first element if the header is an array.
 * @param {boolean} [options.trimLeading=false] Trim leading/trailing whitespace before checking the `Bearer` prefix.
 * @param {boolean} [options.caseSensitivePrefix=false] Require exact `'Bearer'` casing instead of case-insensitive matching.
 * @param {boolean} [options.allowTabSeparator=false] Allow a horizontal tab (`\t`) as the separator after `Bearer`.
 * @param {boolean} [options.trimToken=true] Trim whitespace around the extracted token value.
 * @param {boolean} [options.rejectInternalWhitespace=false] Return `''` if the extracted token contains whitespace.
 * @returns {string}
 */
export function extractBearerToken(
  req,
  {
    caseInsensitiveHeader = false,
    allowArrayHeader = false,
    trimLeading = false,
    caseSensitivePrefix = false,
    allowTabSeparator = false,
    trimToken = true,
    rejectInternalWhitespace = false
  } = {}
) {
  const headers = req?.headers;
  let raw = headers?.authorization;
  if (caseInsensitiveHeader && (raw === undefined || raw === null || raw === '')) {
    raw = headers?.Authorization;
  }
  if (allowArrayHeader && Array.isArray(raw)) {
    raw = raw[0];
  }
  if (typeof raw !== 'string') return '';

  const header = trimLeading ? raw.trim() : raw;
  if (header.length <= 7) return '';

  const prefix = header.slice(0, 6);
  if (caseSensitivePrefix ? prefix !== 'Bearer' : prefix.toLowerCase() !== 'bearer') {
    return '';
  }

  const sep = header[6];
  if (sep !== ' ' && !(allowTabSeparator && sep === '\t')) {
    return '';
  }

  const token = trimToken ? header.slice(7).trim() : header.slice(7);
  if (!token) return '';
  if (rejectInternalWhitespace && /\s/.test(token)) return '';
  return token;
}

/**
 * Constant-time UTF-8 token comparison using `crypto.timingSafeEqual`.
 * Rejects non-strings and (by default) empty strings.
 *
 * @param {string} given
 * @param {string} expected
 * @param {object} [options]
 * @param {boolean} [options.allowEmpty=false] Allow matching two empty strings when true.
 * @returns {boolean}
 */
export function timingSafeTokenEqual(given, expected, { allowEmpty = false } = {}) {
  if (typeof given !== 'string' || typeof expected !== 'string') return false;
  if (!allowEmpty && (!given || !expected)) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Parse a Firestore Timestamp, epoch millisecond number, or ISO date string into ms since epoch.
 * Returns `NaN` if the value cannot be parsed.
 *
 * @param {unknown} expiresAt
 * @returns {number}
 */
export function parseExpiresAtMs(expiresAt) {
  if (typeof expiresAt?.toMillis === 'function') return expiresAt.toMillis();
  if (typeof expiresAt === 'number') return expiresAt;
  if (typeof expiresAt === 'string' && expiresAt.trim()) return Date.parse(expiresAt);
  return NaN;
}
