/**
 * Pose check for story pictures. Even with the character sheet cropped, the picture model sometimes still draws the hero
 * and companion standing in a row facing the viewer (or paints lettering). One quick look by a vision model decides whether
 * a picture should be drawn once more with a stronger pose instruction.
 *
 * Fails open everywhere: no vision model, an error, a slow answer or an unreadable reply all mean "keep the picture".
 */

export const POSE_CHECK_PROMPT = `You are checking one children's storybook picture of a child and their companion animal. Answer with ONLY this JSON:
{"characters": <how many of the two main characters, the child and the animal, are visible: 0, 1 or 2>, "standingFacingViewer": <true or false>, "hasLettering": <true or false>}
standingFacingViewer is true when the characters stand upright side by side with their bodies and faces turned toward the viewer, like a posed group portrait or character line-up. It is false when they are caught mid-action or turned toward each other or toward something in the scene: walking, kneeling, reaching, pointing, looking up or sideways, sitting, curled up or asleep.
hasLettering is true when readable letters or words are painted into the picture. A clock face or plain symbols do not count.`;

/** Added in front of the long prompt for the one redraw. */
export const POSE_RETRY_LINE = 'Pose: show the characters in three-quarter or side view, caught mid-action and turned toward what they are doing, never standing in a row facing the viewer.';

const CHECK_TIMEOUT_MS = 9000;

/** { characters, standingFacingViewer, hasLettering } from the model's reply, or null when it cannot be read. */
export function parsePoseVerdict(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw;
  try { raw = JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.standingFacingViewer !== 'boolean' && typeof raw.hasLettering !== 'boolean') return null;
  const n = Number(raw.characters);
  return {
    characters: Number.isFinite(n) ? Math.max(0, Math.min(2, Math.round(n))) : null,
    standingFacingViewer: raw.standingFacingViewer === true,
    hasLettering: raw.hasLettering === true
  };
}

/** Draw it once more when the characters stand facing the viewer or lettering was painted in. */
export function shouldRedrawForPose(verdict) {
  return !!verdict && (verdict.standingFacingViewer === true || verdict.hasLettering === true);
}

function splitDataUri(uri) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i.exec(String(uri || ''));
  return m ? { mimeType: m[1].toLowerCase(), data: m[2] } : null;
}

/**
 * Looks at a picture (a data URI, ideally already a small JPEG) with `model` (anything with generateContent([parts]) that
 * resolves to { response: { text() } }). Resolves to a verdict, or null when there is nothing to say. Never throws.
 */
export async function checkPicturePose(imageUrl, { model, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const part = splitDataUri(imageUrl);
  if (!part || !model || typeof model.generateContent !== 'function') return null;
  let timer;
  try {
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    const ask = (async () => {
      const result = await model.generateContent([{ text: POSE_CHECK_PROMPT }, { inlineData: part }]);
      return parsePoseVerdict(result?.response?.text?.());
    })();
    return await Promise.race([ask, timeout]);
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
