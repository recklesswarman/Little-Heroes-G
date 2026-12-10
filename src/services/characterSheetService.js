/**
 * Story character sheets (shared/storyEngine/characterSheet.js): one picture per kid of their hero
 * and companion, drawn once on the free image Worker and kept on this device. Every story picture
 * sends it as a reference, so the kid's hero looks the same in every story.
 *
 * Stored per hero in localStorage as a small (480 px) JPEG, about 40-60 KB. It is drawn again when
 * the kid's avatar or companion changes, or when a parent taps "Draw it again" on the Profile.
 *
 * Each sheet also keeps what the vision check found in it (`check`). Sheets drawn before that check existed are
 * checked once, in the background, when Story Time or the Parent Portal opens (or when a parent taps "Check this
 * look" on the Profile). A sheet that fails (wrong pet colour, painted words, pink or purple) gets a redraw offer.
 */
import {
  characterSheetSignature,
  characterSheetPrompt,
  characterSheetShortPrompt,
  characterSheetSeed,
  heroHairFor,
  petSkinFor
} from '../../shared/storyEngine/characterSheet.js';
import { bedtimeIllustrationService, prepareReferenceImage, cropReferenceImage, isReferenceCandidate, IMAGE_MODEL } from './bedtimeIllustrationService.js';
import { checkPicturePose, sheetRejected, poseCheckEnabled, petColourMismatch } from './picturePoseCheck.js';
import { skinFamily, sheetMissingPet } from '../../shared/storyEngine/picturePose.js';
import { ignoreExpectedError } from './telemetryService.js';

const KEY_PREFIX = 'lh_story_sheet_';
// A new sheet whose pet is missing or came out clearly the wrong colour, or that has painted text or pink/purple, is drawn again (new seed), at most this many times in all.
const MAX_SHEET_DRAWS = 3;
const inFlight = new Map();
// Background checks tried this session (signature), so a check that could not run is not retried on every render.
const autoChecked = new Set();

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function readSaved(heroId) {
  try {
    const raw = storage()?.getItem(KEY_PREFIX + heroId);
    const saved = raw ? JSON.parse(raw) : null;
    return saved && typeof saved === 'object' && isReferenceCandidate(saved.image) ? saved : null;
  } catch {
    return null;
  }
}

function save(heroId, value) {
  try { storage()?.setItem(KEY_PREFIX + heroId, JSON.stringify(value)); } catch (err) { ignoreExpectedError('characterSheetService_fallback', err); }
}

/** The look inputs for a kid: { heroId, heroLook, petId, petSpecies }. */
export function sheetLook({ heroId = '', heroLook = '', petId = '', petSpecies = '' } = {}) {
  return { heroId: String(heroId || ''), heroLook: String(heroLook || ''), petId: String(petId || ''), petSpecies: String(petSpecies || '') };
}

/** Hair and pet colour the story prompts should use for this kid (fixed, matches the sheet). */
export function sheetPromptFields(look) {
  const l = sheetLook(look);
  return { heroHair: heroHairFor(l.heroId), petSkin: petSkinFor(l.heroId, l.petId, l.petSpecies) };
}

/** The saved sheet picture for this kid and look, or '' (none yet, or the look changed). */
export function getCharacterSheet(look) {
  const l = sheetLook(look);
  if (!l.heroId) return '';
  const saved = readSaved(l.heroId);
  return saved && saved.signature === characterSheetSignature(l) ? saved.image : '';
}

/**
 * The picture story pictures are drawn with: the upper body of the sheet (faces, hair, colours, outfit, no legs), so the
 * model is not handed a full-body, front-on pose to copy. The whole sheet when no crop was made yet; '' when there is none.
 */
export function getCharacterReference(look) {
  const l = sheetLook(look);
  if (!l.heroId) return '';
  const saved = readSaved(l.heroId);
  if (!saved || saved.signature !== characterSheetSignature(l)) return '';
  return isReferenceCandidate(saved.crop) ? saved.crop : saved.image;
}

/** Any saved sheet for this kid (even for an older look), with when it was drawn. */
export function getSavedSheetInfo(heroId) {
  const saved = heroId ? readSaved(String(heroId)) : null;
  return saved ? { image: saved.image, createdAt: saved.createdAt || 0 } : null;
}

/** The vision check of a drawn sheet (the same server route as the story pictures): a verdict or null. Never throws. */
async function inspectSheet(imageUrl) {
  if (!poseCheckEnabled()) return null;
  try { return await checkPicturePose(imageUrl); } catch { return null; }
}

async function drawSheet(look, attempt, fetchImpl) {
  const apiUrl = bedtimeIllustrationService.apiUrl;
  if (!apiUrl || typeof fetchImpl !== 'function') return '';
  const res = await fetchImpl(apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: characterSheetPrompt(look),
      shortPrompt: characterSheetShortPrompt(look),
      model: IMAGE_MODEL,
      seed: characterSheetSeed(characterSheetSignature(look), attempt),
      negative_prompt: 'pink, purple, magenta, scary, dark, deformed, blurry, text, letters, extra limbs',
      format: 'base64'
    }),
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) return '';
  const type = res.headers?.get?.('content-type') || '';
  if (!type.includes('application/json')) return '';
  const data = await res.json();
  return data?.dataUri || data?.imageUrl || '';
}

/**
 * The sheet for this kid, drawing it when there is none for the current look (or `redraw` is set).
 * Resolves to a small JPEG data URI, or '' if the Worker could not draw it. Never throws.
 */
export function ensureCharacterSheet(look, { redraw = false, fetchImpl = globalThis.fetch, shrink = prepareReferenceImage, crop = cropReferenceImage, inspect = inspectSheet, now = Date.now } = {}) {
  const l = sheetLook(look);
  if (!l.heroId) return Promise.resolve('');
  // Shrinking needs a browser canvas; without one (tests, the Pi scripts) there is nothing to draw.
  if (shrink === prepareReferenceImage && (typeof Image === 'undefined' || typeof document === 'undefined')) return Promise.resolve('');
  if (!redraw) {
    const existing = getCharacterSheet(l);
    if (existing) {
      // A sheet saved before crops existed gets its crop once, now.
      const saved = readSaved(l.heroId);
      if (saved && !isReferenceCandidate(saved.crop)) {
        return (async () => {
          try {
            const c = await crop(saved.image);
            if (isReferenceCandidate(c)) save(l.heroId, { ...saved, crop: c });
          } catch (err) { ignoreExpectedError('characterSheetService_fallback', err); }
          return existing;
        })();
      }
      return Promise.resolve(existing);
    }
  }
  const signature = characterSheetSignature(l);
  const key = `${signature}|${redraw ? 'redraw' : ''}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    try {
      const previous = readSaved(l.heroId);
      const firstAttempt = redraw ? (Number(previous?.attempt) || 0) + 1 : 0;
      // Draw, look at the pet's colour, and draw again (another seed) while it is clearly not the kid's pet colour. The
      // first good sheet wins; if none is, the first sheet is kept. Any trouble with the check keeps the sheet it looked at.
      const expectedSkin = petSkinFor(l.heroId, l.petId, l.petSpecies);
      let small = '';
      let smallVerdict = null;
      let attempt = firstAttempt;
      for (let draw = 0; draw < MAX_SHEET_DRAWS; draw++) {
        const tryAttempt = firstAttempt + draw;
        const full = await drawSheet(l, tryAttempt, fetchImpl);
        const candidate = full ? await shrink(full) : '';
        if (!isReferenceCandidate(candidate)) { if (!small) return ''; break; }
        let verdict = null;
        try { verdict = await inspect(candidate); } catch { verdict = null; }
        if (!small) { small = candidate; smallVerdict = verdict; attempt = tryAttempt; }
        if (!sheetRejected(verdict, { petSkin: expectedSkin })) { small = candidate; smallVerdict = verdict; attempt = tryAttempt; break; }
      }
      let cropped = '';
      try { cropped = await crop(small); } catch { cropped = ''; }
      const check = smallVerdict ? summarizeSheetCheck(smallVerdict, expectedSkin, now()) : null;
      save(l.heroId, { signature, image: small, ...(isReferenceCandidate(cropped) ? { crop: cropped } : {}), attempt, createdAt: now(), ...(check ? { check } : {}) });
      return small;
    } catch (err) {
      console.warn('Character sheet not drawn:', err?.message || err);
      return '';
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, job);
  return job;
}

/** Waits up to `ms` for a sheet that is being drawn; '' if it is not ready by then. */
export async function waitForCharacterSheet(look, ms = 20000) {
  const job = ensureCharacterSheet(look);
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(''), ms); });
  try {
    return await Promise.race([job, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the vision check found in a sheet, saved with it: { at, ok, wrongColour, lettering, pinkPurple, missingPet }.
 * `wrongColour` is the colour the pet came out when that is clearly not the kid's pet colour, else ''.
 */
export function summarizeSheetCheck(verdict, petSkin, at = Date.now()) {
  if (!verdict || typeof verdict !== 'object') return null;
  return {
    at: Number(at) || 0,
    ok: !sheetRejected(verdict, { petSkin }),
    wrongColour: petColourMismatch(verdict, petSkin) || '',
    lettering: verdict.hasLettering === true,
    pinkPurple: verdict.hasPinkOrPurple === true,
    missingPet: sheetMissingPet(verdict)
  };
}

/** The saved check of this kid's current sheet, or null (no sheet for this look, or never checked). */
export function getSheetCheck(look) {
  const l = sheetLook(look);
  const saved = l.heroId ? readSaved(l.heroId) : null;
  if (!saved || saved.signature !== characterSheetSignature(l)) return null;
  return saved.check && typeof saved.check === 'object' ? saved.check : null;
}

/**
 * Runs the vision check on this kid's saved sheet and keeps the result. Without `force` it uses the saved result, and a
 * sheet is looked at no more than once a session (a check that could not run is tried again next session). `force`
 * (the Profile's "Check this look") always looks again. Resolves to the check, or null. Never throws.
 */
export function checkCharacterSheet(look, { force = false, inspect = inspectSheet, now = Date.now } = {}) {
  const l = sheetLook(look);
  if (!l.heroId) return Promise.resolve(null);
  const saved = readSaved(l.heroId);
  const signature = characterSheetSignature(l);
  if (!saved || saved.signature !== signature) return Promise.resolve(null);
  if (!force) {
    if (saved.check && typeof saved.check === 'object') return Promise.resolve(saved.check);
    if (autoChecked.has(signature)) return Promise.resolve(null);
    autoChecked.add(signature);
  }
  const key = `check|${signature}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    try {
      let verdict = null;
      try { verdict = await inspect(saved.image); } catch { verdict = null; }
      const check = summarizeSheetCheck(verdict, petSkinFor(l.heroId, l.petId, l.petSpecies), now());
      if (!check) return null;
      // Keep it only if the sheet it looked at is still the saved one (a redraw may have finished meanwhile).
      const current = readSaved(l.heroId);
      if (!current || current.image !== saved.image) return null;
      save(l.heroId, { ...current, check });
      return check;
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, job);
  return job;
}

/**
 * Why this kid's current sheet should be drawn again, in words a parent reads, or null when it passed (or was never
 * checked). { reasons: string[], dismissed: boolean }; `dismissed` is set by dismissSheetAdvice() (Story Time's "Not now").
 */
export function sheetRefreshAdvice(look, { petName = 'The companion' } = {}) {
  const check = getSheetCheck(look);
  if (!check || check.ok) return null;
  const l = sheetLook(look);
  const reasons = [];
  if (check.missingPet) reasons.push(`${petName} is missing from it`);
  if (check.wrongColour) {
    const should = skinFamily(petSkinFor(l.heroId, l.petId, l.petSpecies));
    reasons.push(`${petName} came out ${check.wrongColour}${should ? ` instead of ${should}` : ''}`);
  }
  if (check.lettering) reasons.push('it has painted words in it');
  if (check.pinkPurple) reasons.push('it has a lot of pink or purple');
  if (!reasons.length) return null;
  return { reasons, dismissed: check.dismissed === true };
}

/** Hides Story Time's redraw offer for this sheet (the Parent Portal still lists it). A new sheet brings it back. */
export function dismissSheetAdvice(look) {
  const l = sheetLook(look);
  const saved = l.heroId ? readSaved(l.heroId) : null;
  if (!saved || saved.signature !== characterSheetSignature(l) || !saved.check) return;
  save(l.heroId, { ...saved, check: { ...saved.check, dismissed: true } });
}
