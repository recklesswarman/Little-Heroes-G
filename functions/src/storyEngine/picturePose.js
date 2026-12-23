// Pose check for story pictures, shared by the browser, the Express server and the Cloud Function.
//
// Even with the character sheet cropped, the picture model sometimes still draws the hero and companion
// standing in a row facing the viewer (or paints lettering). One quick look by a vision model decides whether
// a picture should be drawn once more with a stronger pose instruction. Pure ESM, no imports: it takes the
// Gemini client as an argument so it runs anywhere.
import { emitStoryWarning } from './log.js';
import { logGeminiUsage, startGeminiTimer } from './geminiUsage.js';

export const POSE_CHECK_PROMPT = `You are checking one children's storybook picture of a child and their companion animal. Answer with ONLY this JSON:
{"characters": <how many of the two main characters, the child and the animal, are visible: 0, 1 or 2>, "standingFacingViewer": <true or false>, "hasLettering": <true or false>, "hasPinkOrPurple": <true or false>, "petColour": <the main colour of the animal's own skin or fur, not its belly, one word from: yellow, orange, green, teal, blue, red, brown, grey, white, black, other; or "none" if the animal is not visible>, "hasAnimal": <true or false>}
standingFacingViewer is true when the characters stand upright side by side with their bodies and faces turned toward the viewer, like a posed group portrait or character line-up. It is false when they are caught mid-action or turned toward each other or toward something in the scene: walking, kneeling, reaching, pointing, looking up or sideways, sitting, curled up or asleep.
hasLettering is true when readable letters or words are painted into the picture. A clock face or plain symbols do not count.
hasPinkOrPurple is true when pink, magenta, lavender or purple is a prominent colour anywhere in the picture (a band, background, clothes or the animal); small sparkles do not count.
petColour is about the animal only: ignore the child's clothes, the lighting and the background.
hasAnimal is true when the companion is clearly drawn as an animal or creature. It is false when there is no animal, for example when both figures are children or the "animal" is only a costume, hat or toy.`;

/** Added in front of the long prompt for the one redraw. */
export const POSE_RETRY_LINE = 'Pose: show the characters in three-quarter or side view, caught mid-action and turned toward what they are doing, never standing in a row facing the viewer.';

// The same general-purpose model the story engine uses (verified live); override per deployment with GEMINI_PICTURE_MODEL.
export const DEFAULT_PICTURE_CHECK_MODEL = 'gemini-3.7-flash';
// A small JPEG is enough to judge a pose; this keeps a request body (and the Gemini call) small.
export const MAX_CHECK_IMAGE_CHARS = 400_000;

export const PET_COLOURS = ['yellow', 'orange', 'green', 'teal', 'blue', 'red', 'brown', 'grey', 'white', 'black', 'other', 'none'];

/**
 * { characters, standingFacingViewer, hasLettering, hasPinkOrPurple, petColour, hasAnimal } from the model's reply, or null
 * when it cannot be read. `hasAnimal` is null when the answer did not say (older replies).
 */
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
  const colour = String(raw.petColour || '').trim().toLowerCase();
  return {
    characters: Number.isFinite(n) ? Math.max(0, Math.min(2, Math.round(n))) : null,
    standingFacingViewer: raw.standingFacingViewer === true,
    hasLettering: raw.hasLettering === true,
    hasPinkOrPurple: raw.hasPinkOrPurple === true,
    // Only a word from the fixed list; anything else (or no answer) is "not known".
    petColour: PET_COLOURS.includes(colour) ? colour : null,
    hasAnimal: typeof raw.hasAnimal === 'boolean' ? raw.hasAnimal : null
  };
}

// The pet colours a kid can have (characterSheet.js PET_SKINS) and the colour words a vision model may answer.
// Neighbouring colours count as the same: a golden-yellow pet often renders amber, a teal one green, and that is not drift.
const SKIN_FAMILY = { 'soft emerald green': 'green', 'warm amber orange': 'orange', 'gentle teal': 'teal', 'sunny golden yellow': 'yellow', 'warm honey brown': 'brown' };
const COMPATIBLE = {
  yellow: ['yellow', 'orange', 'brown'],
  orange: ['orange', 'yellow', 'brown', 'red'],
  green: ['green', 'teal'],
  teal: ['teal', 'green', 'blue'],
  brown: ['brown', 'orange', 'yellow', 'red']
};

/** 'yellow' for 'sunny golden yellow', ... ('' for anything that is not one of the kid's pet colours). */
export function skinFamily(skin) {
  return SKIN_FAMILY[String(skin || '')] || '';
}

/**
 * The colour the picture shows when it is clearly NOT the pet's colour, else ''. 'other', 'none' and unknown answers never count.
 */
export function petColourMismatch(verdict, expectedSkin) {
  const family = skinFamily(expectedSkin);
  const seen = verdict && verdict.petColour;
  if (!family || !seen || seen === 'other' || seen === 'none') return '';
  return COMPATIBLE[family].includes(seen) ? '' : seen;
}

/** A short "keep its colour" phrase for the picture prompt: the pet stays its colour, never the usual bleed (green next to a green hood). */
export function petColourLock(skin) {
  const family = skinFamily(skin);
  if (!family) return '';
  return `always ${skin}, never ${family === 'green' || family === 'teal' ? 'orange' : 'green'}`;
}

/**
 * Draw it once more when the characters stand facing the viewer, lettering was painted in, or (when the kid's pet colour is
 * known) the animal came out clearly the wrong colour.
 */
export function shouldRedrawForPose(verdict, { petSkin = '' } = {}) {
  return !!verdict && (verdict.standingFacingViewer === true || verdict.hasLettering === true || verdict.hasPinkOrPurple === true || !!petColourMismatch(verdict, petSkin));
}

/**
 * The companion is missing from a character sheet: no animal in it (the 24-story evaluation found a unicorn sheet that
 * showed two children), or fewer than both characters. Only for sheets: a story picture may rightly show the child alone.
 */
export function sheetMissingPet(verdict) {
  return !!verdict && (verdict.hasAnimal === false || (Number.isFinite(verdict.characters) && verdict.characters < 2));
}

/** A drawn character sheet is unusable as a reference when its pet is missing or the wrong colour, or it has painted text or pink/purple. */
export function sheetRejected(verdict, { petSkin = '' } = {}) {
  return !!verdict && (verdict.hasLettering === true || verdict.hasPinkOrPurple === true || !!petColourMismatch(verdict, petSkin) || sheetMissingPet(verdict));
}

/** The line put in front of the long prompt for the one redraw; says what to fix. */
export function redrawLine(verdict, { petSkin = '', petNoun = 'dinosaur' } = {}) {
  const wrong = petColourMismatch(verdict, petSkin);
  const noun = String(petNoun || 'dinosaur').replace(/[^A-Za-z -]/g, '').slice(0, 30) || 'dinosaur';
  // No green in the palette for a pet that is not green: the word alone pulls a dinosaur green.
  const tones = petSkin && !['green', 'teal'].includes(skinFamily(petSkin)) ? 'blue, teal, amber and gold' : 'blue, teal, green, amber and gold';
  const palette = verdict && verdict.hasPinkOrPurple ? ` Use only ${tones} tones; no pink or purple anywhere.` : '';
  // A wrong colour is nearly always the scene's coloured glow tinting the pet: say where the light goes.
  return (wrong
    ? `${POSE_RETRY_LINE} The baby ${noun} is ${petSkin}, exactly like the reference picture, never ${wrong}: the coloured glow of the place does not touch the ${noun}, a soft warm light falls on it.`
    : petSkin
    // A redraw for the pose alone also repeats the colour: on 2026-12-10 a right-coloured yellow unicorn that faced the
    // viewer came back blue from its pose redraw.
    ? `${POSE_RETRY_LINE} The baby ${noun} stays ${petSkin}, exactly like the reference picture.`
    : POSE_RETRY_LINE) + palette;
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
 * @param {any} ai
 * @param {any} imageUrl
 * @param {{ model?: string, logger?: any }} [opts]
 */
export async function checkPictureWithGemini(ai, imageUrl, { model = DEFAULT_PICTURE_CHECK_MODEL, logger } = {}) {
  const part = splitPictureDataUri(imageUrl);
  if (!part) return { verdict: null, reason: 'bad-picture' };
  if (!ai || !ai.models || typeof ai.models.generateContent !== 'function') return { verdict: null, reason: 'no-client' };
  const logFn = typeof logger?.info === 'function'
    ? (payload) => logger[payload.severity === 'WARNING' && typeof logger.warn === 'function' ? 'warn' : 'info']('Gemini API usage', payload)
    : null;
  const elapsed = startGeminiTimer();
  try {
    const response = await ai.models.generateContent({
      model,
      contents: [{ parts: [{ text: POSE_CHECK_PROMPT }, { inlineData: part }] }],
      // The JSON answer is about 25 tokens, but newer models count hidden reasoning against this limit: a small cap cut the answer off.
      config: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } }
    });
    const verdict = parsePoseVerdict(response?.text || '');
    if (verdict) {
      logGeminiUsage({
        feature: 'picture_pose_check',
        model,
        response,
        latencyMs: elapsed(),
        outcome: 'ok',
        fallbackUsed: false,
        logFn
      });
      return { verdict, reason: '' };
    }
    // finishReason is an enum (STOP, MAX_TOKENS, SAFETY...), never text from the model.
    const finish = String(response?.candidates?.[0]?.finishReason || '').replace(/[^A-Z_]/g, '').slice(0, 24);
    const reason = finish ? `unreadable:${finish}` : 'unreadable';
    logGeminiUsage({
      feature: 'picture_pose_check',
      model,
      response,
      latencyMs: elapsed(),
      outcome: 'unreadable',
      fallbackUsed: true,
      errorCode: reason,
      logFn
    });
    return { verdict: null, reason };
  } catch (err) {
    const status = Number(err?.status ?? err?.code);
    const reason = `model-error:${Number.isInteger(status) ? status : 'unknown'}`;
    logGeminiUsage({
      feature: 'picture_pose_check',
      model,
      response: null,
      latencyMs: elapsed(),
      outcome: 'error',
      fallbackUsed: true,
      errorCode: reason,
      logFn
    });
    emitStoryWarning(logger, 'picture_check_model_error', `Picture check failed (${model})`, {
      model,
      error: String(err?.message || err).slice(0, 300)
    });
    return { verdict: null, reason };
  }
}
