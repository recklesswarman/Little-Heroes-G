// Pose check for story pictures, shared by the browser, the Express server and the Cloud Function.
//
// Even with the character sheet cropped, the picture model sometimes still draws the hero and companion
// standing in a row facing the viewer (or paints lettering). One quick look by a vision model decides whether
// a picture should be drawn once more with a stronger pose instruction. Pure ESM, no imports: it takes the
// Gemini client as an argument so it runs anywhere.

export const POSE_CHECK_PROMPT = `You are checking one children's storybook picture of a child and their companion animal. Answer with ONLY this JSON:
{"characters": <how many of the two main characters, the child and the animal, are visible: 0, 1 or 2>, "standingFacingViewer": <true or false>, "hasLettering": <true or false>}
standingFacingViewer is true when the characters stand upright side by side with their bodies and faces turned toward the viewer, like a posed group portrait or character line-up. It is false when they are caught mid-action or turned toward each other or toward something in the scene: walking, kneeling, reaching, pointing, looking up or sideways, sitting, curled up or asleep.
hasLettering is true when readable letters or words are painted into the picture. A clock face or plain symbols do not count.`;

/** Added in front of the long prompt for the one redraw. */
export const POSE_RETRY_LINE = 'Pose: show the characters in three-quarter or side view, caught mid-action and turned toward what they are doing, never standing in a row facing the viewer.';

// The same general-purpose model the story engine uses (verified live); override per deployment with GEMINI_PICTURE_MODEL.
export const DEFAULT_PICTURE_CHECK_MODEL = 'gemini-3.7-flash';
// A small JPEG is enough to judge a pose; this keeps a request body (and the Gemini call) small.
export const MAX_CHECK_IMAGE_CHARS = 400_000;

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

/** { mimeType, data } from a base64 picture data URI (jpeg, png or webp, within the size limit), else null. */
export function splitPictureDataUri(uri) {
  if (typeof uri !== 'string' || uri.length > MAX_CHECK_IMAGE_CHARS) return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(uri);
  return m ? { mimeType: m[1].toLowerCase(), data: m[2] } : null;
}

/**
 * Looks at one picture with a @google/genai client. Resolves to { verdict, reason }: `verdict` is null whenever there is
 * nothing to say, and `reason` is then a short code (never message text) so a failure can be diagnosed from outside:
 * 'no-client', 'bad-picture', 'model-error:<http status>' or 'unreadable[:<finish reason>]'. Never throws.
 */
export async function checkPictureWithGemini(ai, imageUrl, { model = DEFAULT_PICTURE_CHECK_MODEL } = {}) {
  const part = splitPictureDataUri(imageUrl);
  if (!part) return { verdict: null, reason: 'bad-picture' };
  if (!ai || !ai.models || typeof ai.models.generateContent !== 'function') return { verdict: null, reason: 'no-client' };
  try {
    const response = await ai.models.generateContent({
      model,
      contents: [{ parts: [{ text: POSE_CHECK_PROMPT }, { inlineData: part }] }],
      // The JSON answer is about 25 tokens, but newer models count hidden reasoning against this limit: a small cap cut the answer off.
      config: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } }
    });
    const verdict = parsePoseVerdict(response?.text || '');
    if (verdict) return { verdict, reason: '' };
    // finishReason is an enum (STOP, MAX_TOKENS, SAFETY...), never text from the model.
    const finish = String(response?.candidates?.[0]?.finishReason || '').replace(/[^A-Z_]/g, '').slice(0, 24);
    return { verdict: null, reason: finish ? `unreadable:${finish}` : 'unreadable' };
  } catch (err) {
    console.warn(`Picture check failed (${model}):`, err?.message || err);
    const status = Number(err?.status ?? err?.code);
    return { verdict: null, reason: `model-error:${Number.isInteger(status) ? status : 'unknown'}` };
  }
}
