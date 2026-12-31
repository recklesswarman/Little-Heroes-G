// Drawing one picture for the weekly shop items, and the checks before a parent sees it. The measured checks and the final
// size are those of the app's studio (isGoodThing and thingPicture in StoryPictures.kt). Keep them the same.
import { errorSummary, logLedgerError, logLedgerWarn } from "./logging";
import { STUDIO_MODEL, buildStudioPrompt } from "./webRules/studioPrompts.js";
import { createGemmaClient } from "./webRules/gemma.js";
import { wordsFor, type Part } from "./weeklyParts";

const WORKER_URL = "https://little-heroes-free-image-api.recklesswarman.workers.dev";
const SIDE = 512;
const MARGIN = 28;
const BARELY_THERE = 16;
const DARKEST = 40;
const GREYEST = 12;
/** Little loose bits, such as a sparkle beside a crown, are fine. */
const MAIN_PART = 0.9;

export type Drawn =
  | { picture: Buffer }
  /**
   * `limit` and `offline`: no picture was made, so it doesn't count as a try. `bad` cost a picture that can't be used, and
   * `unchecked` one that nobody could check. `limit` and `unchecked` end the run, and `offline` does when it goes on.
   */
  | { problem: "limit" | "offline" | "bad" | "unchecked" };

// Only loaded by the functions that draw, so that the others start as fast as before.
const sharpOf = async () => (await import("sharp")).default;

/** How many points the largest connected piece has. */
function largestPiece(there: Uint8Array, width: number): number {
  const seen = new Uint8Array(there.length);
  const open = new Int32Array(there.length);
  let largest = 0;
  for (let start = 0; start < there.length; start++) {
    if (seen[start] || !there[start]) continue;
    let next = 0;
    let end = 1;
    open[0] = start;
    seen[start] = 1;
    while (next < end) {
      const at = open[next++];
      const x = at % width;
      for (const other of [x > 0 ? at - 1 : at, x < width - 1 ? at + 1 : at, at - width, at + width]) {
        if (other >= 0 && other < there.length && !seen[other] && there[other]) {
          seen[other] = 1;
          open[end++] = other;
        }
      }
    }
    largest = Math.max(largest, end);
  }
  return largest;
}

/**
 * The cut-out thing in a see-through square, as large as it fits and standing on a margin. Null when it can't be used: it
 * touches an edge, is in pieces, very dark or almost colourless, or wasn't cut out.
 */
export async function finishPicture(bytes: Buffer): Promise<Buffer | null> {
  const sharp = await sharpOf();
  const { data, info } = await sharp(bytes, { limitInputPixels: 4096 * 4096 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const there = new Uint8Array(width * height);
  let [left, right, top, bottom] = [width, -1, height, -1];
  let [count, light, colour] = [0, 0, 0];
  for (let at = 0; at < there.length; at++) {
    if (data[at * 4 + 3] <= BARELY_THERE) continue;
    there[at] = 1;
    const x = at % width;
    const y = (at - x) / width;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    const [r, g, b] = [data[at * 4], data[at * 4 + 1], data[at * 4 + 2]];
    count++;
    light += (r * 2126 + g * 7152 + b * 722) / 10_000;
    colour += Math.max(r, g, b) - Math.min(r, g, b);
  }
  if (count === 0 || left === 0 || top === 0 || right === width - 1 || bottom === height - 1) return null;
  if (light / count < DARKEST || colour / count < GREYEST) return null;
  if (largestPiece(there, width) < count * MAIN_PART) return null;

  const room = SIDE - 2 * MARGIN;
  const thing = await sharp(bytes).ensureAlpha()
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .resize({ width: room, height: room, fit: "inside" })
    .png().toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: SIDE, height: SIDE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: thing.data, left: Math.round((SIDE - thing.info.width) / 2), top: SIDE - MARGIN - thing.info.height }])
    .webp({ quality: 85 }).toBuffer();
}

/** Asks Gemma to look at the picture. Anything but a clear yes is a no. Throws when it can't be asked. */
export async function looksRight(picture: Buffer, what: string, ai: Gemma): Promise<boolean> {
  const sharp = await sharpOf();
  const seen = await sharp(picture).flatten({ background: "#dddddd" }).resize(384).jpeg({ quality: 85 }).toBuffer();
  const answer = await ai.models.generateContent({
    contents: [{ role: "user", parts: [
      { inlineData: { mimeType: "image/jpeg", data: seen.toString("base64") } },
      { text: `This should be a picture of: ${what}. It is for children of 4 to 8. Answer only with JSON: ` +
        "{\"shows_it\":true or false,\"letters\":true or false,\"people\":true or false,\"scary\":true or false}. " +
        "shows_it: does it clearly show that thing? letters: are there letters, words or numbers? people: is there a person or a human body part? " +
        "scary: is anything scary, violent, a real weapon, or not fit for children?" }
    ] }],
    config: { responseMimeType: "application/json", maxOutputTokens: 80, temperature: 0 }
  });
  const said = readJson(answer.text);
  return said?.shows_it === true && said.letters === false && said.people === false && said.scary === false;
}

export type Gemma = { models: { generateContent(request: Record<string, unknown>): Promise<{ text: string }> } };

export const gemma = (): Gemma | null => createGemmaClient({ timeoutMs: 45_000 }) as unknown as Gemma | null;

export function readJson(text: unknown): Record<string, unknown> | null {
  try {
    const said = JSON.parse(String(text ?? "").replace(/^\s*```(?:json)?|```\s*$/g, ""));
    return said && typeof said === "object" && !Array.isArray(said) ? said : null;
  } catch {
    // Something other than JSON is no answer.
    return null;
  }
}

export interface ToDraw { part: Part; form: string | null; name: string; idea: string }
export type Draw = (thing: ToDraw, seed: number, ai: Gemma) => Promise<Drawn>;

/** One picture from the image Worker, by the studio's own model alone, cut out and checked. */
export const drawPicture: Draw = async (thing, seed, ai) => {
  let answer: Response;
  try {
    answer = await fetch(process.env.CLOUDFLARE_IMAGE_API_URL || WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://little-heroes-quest-8842.web.app" },
      body: JSON.stringify({
        prompt: buildStudioPrompt({ kind: thing.part, idea: thing.idea, name: thing.name }),
        seed, model: STUDIO_MODEL, cutout: true, format: "base64", fallback: false
      }),
      signal: AbortSignal.timeout(45_000)
    });
  } catch (err) {
    logLedgerWarn("weekly_items_offline", "The picture service is out of reach", { error: errorSummary(err) });
    return { problem: "offline" };
  }
  if (answer.status === 429) return { problem: "limit" };
  if (answer.status >= 500 || answer.status === 408) {
    logLedgerWarn("weekly_items_offline", "The picture service has a problem", { status: answer.status });
    return { problem: "offline" };
  }
  if ([401, 403, 404, 405].includes(answer.status)) {
    logLedgerError("weekly_items_setup", "The picture service refuses these requests, so its address or access is wrong", { status: answer.status });
    return { problem: "offline" };
  }
  if (!answer.ok) {
    logLedgerWarn("weekly_items_refused", "The picture service refused one item", { status: answer.status, part: thing.part });
    return { problem: "bad" };
  }
  try {
    const { dataUri, model, cutout } = await answer.json() as Record<string, unknown>;
    const data = /^data:image\/(?:png|webp);base64,(.+)$/s.exec(String(dataUri ?? ""))?.[1];
    if (model !== STUDIO_MODEL || cutout !== true || !data) {
      // It cost a picture, and the next one would most likely end the same way.
      logLedgerError("weekly_items_setup", "The picture service sent another model's picture, or one that isn't cut out", { model: String(model ?? "").slice(0, 80), cutout: cutout === true });
      return { problem: "unchecked" };
    }
    const picture = await finishPicture(Buffer.from(data, "base64"));
    if (!picture || !await looksRight(picture, `${thing.name}, ${wordsFor(thing.part, thing.form)}: ${thing.idea}`, ai)) return { problem: "bad" };
    return { picture };
  } catch (err) {
    // A check that can't run counts as failed: the item isn't shown.
    logLedgerWarn("weekly_items_unchecked", "A picture could not be checked, so it is not used", { error: errorSummary(err) });
    return { problem: "unchecked" };
  }
};
