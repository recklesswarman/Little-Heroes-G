const ALLOWED_SPLINE_EMBED_HOST = 'my.spline.design';

/**
 * Validate a Spline iframe embed URL.
 * Accepts only HTTPS URLs on `my.spline.design` with no embedded credentials
 * and no non-default port. Returns an empty string for all other inputs
 * (including `data:`, `blob:`, `http:`, relative paths, `prod.spline.design`
 * binary `.splinecode` assets, and any non-allowlisted host).
 */
export function safeSplineEmbedUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  if (parsed.hostname.toLowerCase() !== ALLOWED_SPLINE_EMBED_HOST) return '';
  if (parsed.port) return '';

  return parsed.href;
}
