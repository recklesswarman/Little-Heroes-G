/**
 * Pose check for story pictures (the prompt, parser and rules live in shared/storyEngine/picturePose.js).
 * The browser asks the app's own server route, which holds the Gemini key; nothing depends on App Check.
 *
 * Fails open everywhere: no route (static host, 404, HTML page), an error, a slow answer or an unreadable reply all
 * mean "keep the picture".
 */
import { serverApiUrl, tracedFetch } from './serverApi.js';
import { getMemberAuthHeaders } from './memberAuthClient.js';
import { parsePoseVerdict, shouldRedrawForPose, redrawLine, petColourMismatch, sheetRejected, POSE_RETRY_LINE, POSE_CHECK_PROMPT, splitPictureDataUri } from '../../shared/storyEngine/picturePose.js';

export { parsePoseVerdict, shouldRedrawForPose, redrawLine, petColourMismatch, sheetRejected, POSE_RETRY_LINE, POSE_CHECK_PROMPT };

const CHECK_TIMEOUT_MS = 9000;

/**
 * Asks the server to look at a picture (a data URI, ideally a small JPEG). Resolves to a verdict
 * { characters, standingFacingViewer, hasLettering } or null. Never throws.
 */
export async function checkPicturePose(imageUrl, { fetchImpl = globalThis.fetch, url = serverApiUrl('/api/gemini/picture-check'), timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  if (!splitPictureDataUri(imageUrl) || typeof fetchImpl !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { headers, householdCode } = await getMemberAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await tracedFetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ image: imageUrl, ...(householdCode ? { householdCode } : {}) }),
      signal: controller.signal
    }, fetchImpl);
    if (!res || !res.ok) return null;
    const type = res.headers?.get?.('content-type') || '';
    if (type && !type.includes('json')) return null;
    const data = await res.json();
    // The server already parsed the reply; it is parsed again here because the answer crosses a network.
    return parsePoseVerdict(JSON.stringify(data?.verdict ?? null));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Is the check on? A device can turn it off with localStorage lh_pose_check = "off". */
export function poseCheckEnabled() {
  try {
    return !(typeof localStorage !== 'undefined' && localStorage.getItem('lh_pose_check') === 'off');
  } catch {
    return true;
  }
}
