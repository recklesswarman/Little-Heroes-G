/**
 * Bedtime Storybook Illustration Service
 * Handles requesting and caching 3D Pixar / Claymation bedtime illustrations
 * from the Cloudflare Workers AI free image generation API.
 */

import { store } from '../state/store.js';
import { computeMd5 } from '../utils/md5.js';
import {
  extractSceneFocalNarrative as sharedExtract,
  extractSceneMoment,
  buildDetailedPrompt
} from '../../shared/storyEngine/scenes.js';
import { DEFAULT_HERO_LOOK_DETAILED } from '../../shared/storyEngine/avatarLook.js';
import { checkPicturePose, shouldRedrawForPose, redrawLine, petColourMismatch, poseCheckEnabled } from './picturePoseCheck.js';
import { tracedFetch } from './serverApi.js';
import { ignoreExpectedError } from './telemetryService.js';

const clientIllustrationCache = new Map();

// The pose redraw is skipped when the first drawing was already slow, so a page never waits much longer than it does today.
const POSE_REDRAW_BUDGET_MS = 20000;
const POSE_CHECK_GUARD_MS = 12000;
const retrySeed = (seed) => ((Number(seed) || 1) + 7919) % 2147483646 || 1;

/** The picture check through the app's server (a vision model there): a verdict, or null (off, no route, error, slow). */
async function defaultPoseChecker(imageUrl) {
  if (!poseCheckEnabled()) return null;
  try {
    // A small JPEG is enough to see a pose and is quicker to send than the full picture.
    const small = (await prepareReferenceImage(imageUrl)) || imageUrl;
    return await checkPicturePose(small);
  } catch {
    return null;
  }
}

const inFlightRequests = new Map();

// Main model of the image Worker: FLUX.1 schnell understands detailed, paragraph-length prompts.
/** A random picture seed (1..2^31-1). Uses crypto so code scanning doesn't flag it. */
export function randomPictureSeed() {
  const n = globalThis.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? Date.now();
  return (n & 0x7fffffff) || 1;
}

export const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

// Same characters on every page: from chapter 2 on, the story's first picture goes to the image
// Worker as a reference (FLUX.2 klein on Cloudflare Workers AI). The model needs references
// under 512 px, so the picture is shrunk in the browser first.
const REFERENCE_MAX_SIDE = 480;
const referenceCache = new Map();

/** Is this a real generated picture (not the SVG placeholder) that can be a reference? */
export function isReferenceCandidate(url) {
  return typeof url === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(url) && url.length > 2000;
}

/** Shrinks a picture to a small JPEG data URI for the Worker; '' when that is not possible. */
export async function prepareReferenceImage(url) {
  if (!isReferenceCandidate(url)) return '';
  const key = computeMd5(url.slice(0, 4096) + url.length);
  if (referenceCache.has(key)) return referenceCache.get(key);
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  const small = await new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, REFERENCE_MAX_SIDE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
          canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve('');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = url;
    } catch {
      resolve('');
    }
  });
  const value = isReferenceCandidate(small) ? small : '';
  if (referenceCache.size > 20) referenceCache.delete(referenceCache.keys().next().value);
  referenceCache.set(key, value);
  return value;
}

/** Story pictures larger than this (data URI characters) are re-saved as a JPEG. */
export const STORY_PICTURE_COMPRESS_MIN_CHARS = 150_000;
/** Longest side of a saved story picture, in pixels. */
export const STORY_PICTURE_MAX_SIDE = 1024;
const STORY_PICTURE_QUALITY = 0.82;

/**
 * A story picture re-saved as a JPEG of at most 1024 px a side. Pictures arrive as PNG data URIs
 * of about 700 KB; as JPEG they are a fraction of that, which keeps the device's saved state and
 * the household sync small. Anything that can't be compressed (no canvas, not an inline picture,
 * a load error, a result that isn't smaller) comes back unchanged.
 */
export async function compressStoryPicture(url, { maxSide = STORY_PICTURE_MAX_SIDE, quality = STORY_PICTURE_QUALITY } = {}) {
  if (!isReferenceCandidate(url) || url.length < STORY_PICTURE_COMPRESS_MIN_CHARS) return url;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return url;
  const out = await new Promise((resolve) => {
    // A picture that never loads must not hold the story back.
    const giveUp = setTimeout(() => resolve(''), 5000);
    const done = (value) => { clearTimeout(giveUp); resolve(value); };
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
          canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return done('');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          done(canvas.toDataURL('image/jpeg', quality));
        } catch {
          done('');
        }
      };
      img.onerror = () => done('');
      img.src = url;
    } catch {
      done('');
    }
  });
  return isReferenceCandidate(out) && out.length < url.length ? out : url;
}

/** How much of the top of a character sheet is kept as the story reference: head, jacket and hands, no legs or stance. */
export const SHEET_CROP_FRACTION = 0.72;

/** The source rectangle { sx, sy, sw, sh } of the top `fraction` of a picture. Pure, so it can be tested without a canvas. */
export function referenceCropBox(width, height, fraction = SHEET_CROP_FRACTION) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const f = Math.min(1, Math.max(0.2, Number(fraction) || SHEET_CROP_FRACTION));
  return { sx: 0, sy: 0, sw: w, sh: Math.max(1, Math.round(h * f)) };
}

/**
 * The upper part of a character sheet as a small JPEG data URI. A picture model copies the full-body, front-on
 * standing pose of the whole sheet into every picture; the top of it still carries the faces, hair, skin colours and
 * outfit but leaves the pose open. '' when that is not possible (no canvas, not a real picture).
 */
export async function cropReferenceImage(url, fraction = SHEET_CROP_FRACTION) {
  if (!isReferenceCandidate(url)) return '';
  if (typeof document === 'undefined' || typeof Image === 'undefined') return '';
  const out = await new Promise((resolve) => {
    // A picture that never loads must not hold the story back.
    const giveUp = setTimeout(() => resolve(''), 5000);
    const done = resolve;
    resolve = (value) => { clearTimeout(giveUp); done(value); };
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const { sx, sy, sw, sh } = referenceCropBox(img.naturalWidth, img.naturalHeight, fraction);
          const scale = Math.min(1, REFERENCE_MAX_SIDE / Math.max(sw, sh));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(sw * scale));
          canvas.height = Math.max(1, Math.round(sh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve('');
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = url;
    } catch {
      resolve('');
    }
  });
  return isReferenceCandidate(out) ? out : '';
}

/** Up to 2 distinct, shrunk reference pictures for the Worker; undefined when there are none. */
export async function prepareReferenceList(urls = [], prepareFn = prepareReferenceImage) {
  const candidates = [];
  for (const url of Array.isArray(urls) ? urls : []) {
    if (url && !candidates.includes(url)) candidates.push(url);
  }
  if (!candidates.length) return undefined;
  const prepared = await Promise.all(candidates.map((url) => prepareFn(url)));
  const out = [];
  for (const small of prepared) {
    if (out.length >= 2) break;
    if (small && !out.includes(small)) out.push(small);
  }
  return out.length ? out : undefined;
}

export class BedtimeIllustrationService {
  constructor() {
    this.apiUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_IMAGE_GEN_API_URL) ||
                  'https://little-heroes-free-image-api.recklesswarman.workers.dev';
    // No API key: anything shipped to the browser is public. The Worker authorizes by Origin + rate limit.
    this.illustrationCache = clientIllustrationCache;
    // Looks at a drawn picture: resolves to a verdict or null. Replaceable (tests, or a different checker).
    this.poseChecker = defaultPoseChecker;
    // Counts since the page loaded, for checking how often the pose check redraws (read them in the console).
    this.poseStats = { checked: 0, skipped: 0, redrawn: 0, redrawFailed: 0, colourRedrawn: 0 };
  }

  getCacheKey(params = {}) {
    const {
      sessionId = '',
      chapterIndex,
      chapterNumber = 1,
      chapterText = '',
      sceneType = 'scene_a'
    } = params;
    return `${sessionId || 'story'}_ch${chapterIndex ?? (chapterNumber - 1)}_${sceneType}_${computeMd5(chapterText || '')}`;
  }

  /**
   * Summarizes one half of the chapter into a short, visual scene description.
   * scene_a = the most visual sentence of the first half, scene_b = of the second half.
   *
   * Picking by position alone (first / last sentence) gave near-identical prompts for
   * every story: chapters open with a place-name intro and end with generic goodnight
   * filler, while the concrete imagery sits in the middle.
   */
  extractSceneFocalNarrative(chapterText = '', sceneType = 'scene_a') {
    return sharedExtract(chapterText, sceneType);
  }

  generateFallbackIllustration(params = {}) {
    const {
      chapterNumber = 1,
      chapterTitle = '',
      realmName = 'Starlight Realm',
      heroName = 'Hero',
      petName = 'Companion'
    } = params;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="100%" height="100%">
      <defs>
        <linearGradient id="skyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#050f18" />
          <stop offset="100%" stop-color="#0a2236" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#skyGrad)" />
      <circle cx="400" cy="180" r="45" fill="#ffb961" opacity="0.8" />
      <circle cx="385" cy="170" r="40" fill="#050f18" />
      <g fill="#00d2d3" opacity="0.8">
        <circle cx="150" cy="90" r="2.5" />
        <circle cx="280" cy="70" r="3" />
        <circle cx="520" cy="60" r="2.5" />
        <circle cx="680" cy="100" r="2" />
      </g>
      <path d="M 0 380 Q 200 320 400 360 T 800 380 L 800 500 L 0 500 Z" fill="#09141e" />
      <text x="400" y="440" font-family="system-ui, sans-serif" font-weight="900" font-size="14" fill="#ffffff" text-anchor="middle">
        ${heroName} &amp; ${petName} • Chapter ${chapterNumber}
      </text>
      <text x="400" y="460" font-family="system-ui, sans-serif" font-weight="700" font-size="11" fill="#00d2d3" text-anchor="middle">
        ${realmName}
      </text>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  /**
   * Generates or retrieves a cached 3D Pixar / Claymation chapter illustration
   */
  async generateChapterIllustration(params = {}) {
    const {
      sessionId = '',
      chapterIndex,
      chapterNumber = 1,
      chapterTitle = '',
      chapterText = '',
      realmId = 'space',
      realmName = 'Fantasy Realm',
      heroName = 'Little Hero',
      petName = 'Rex',
      petArchetype = 'dino',
      magicItem = 'Starlight Lantern',
      sceneType = 'scene_a',
      prompt: customPrompt,
      seed: paramSeed,
      referenceImageUrl = '',
      referenceImageUrls,
      petSkin = '',
      petNoun = ''
    } = params;

    const cacheKey = this.getCacheKey(params);

    if (clientIllustrationCache.has(cacheKey)) {
      return {
        imageUrl: clientIllustrationCache.get(cacheKey),
        cached: true,
        cacheKey
      };
    }

    if (inFlightRequests.has(cacheKey)) {
      return inFlightRequests.get(cacheKey);
    }

    const requestPromise = (async () => {
      try {
        const chIdx = chapterIndex ?? (chapterNumber - 1);
        const seed = paramSeed !== undefined && paramSeed !== null
          ? Number(paramSeed)
          : randomPictureSeed();
        const negative_prompt = "pink, purple, magenta, violet, neon pink, scary, dark, deformed, blurry";

        // Built once so the direct call and the backup route send the same scene summary.
        const promptParams = {
          heroName,
          petName,
          petArchetype,
          realmName,
          chapterNumber,
          chapterText,
          magicItem,
          sceneType
        };
        const cfPrompt = customPrompt || this.buildDetailedPrompt(promptParams);
        // The kid's character sheet and/or the story's first picture, so this page keeps the same hero and
        // companion. The Worker takes at most 2.
        const referenceImages = await prepareReferenceList(Array.isArray(referenceImageUrls) ? referenceImageUrls : [referenceImageUrl]);

        const payload = {
          sessionId,
          chapterIndex: chIdx,
          chapterNumber,
          chapterTitle,
          chapterText,
          realmId,
          realmName,
          heroName,
          petName,
          petArchetype,
          magicItem,
          sceneType,
          prompt: cfPrompt,
          seed,
          negative_prompt,
          referenceImages,
          format: 'base64'
        };

        // One drawing: the direct Worker call, then the server route as the backup. '' when neither answers.
        const render = async (promptText, seedValue) => {
          let imageUrl = '';

          // 1. Client-Direct Cloudflare Workers AI call (Primary Path across all 3 hosts: GitHub Pages, Firebase Hosting, App Hosting)
          if (this.apiUrl) {
            try {
              const cleanUrl = this.apiUrl.endsWith('/') ? this.apiUrl : `${this.apiUrl}/`;

              const directRes = await tracedFetch(cleanUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  prompt: promptText,
                  model: IMAGE_MODEL,
                  seed: seedValue,
                  negative_prompt,
                  referenceImages,
                  format: 'base64'
                }),
                // Reference pictures take FLUX.2 klein a little longer.
                signal: AbortSignal.timeout(referenceImages ? 35000 : 22000)
              });

              if (directRes.ok) {
                const contentType = directRes.headers.get('content-type') || '';
                if (contentType.includes('application/json')) {
                  const cfData = await directRes.json();
                  imageUrl = cfData.dataUri || cfData.imageUrl || '';
                } else {
                  // Raw binary image (JPEG/PNG) from Cloudflare Workers AI
                  const arrayBuffer = await directRes.arrayBuffer();
                  if (typeof btoa !== 'undefined') {
                    let binary = '';
                    const bytes = new Uint8Array(arrayBuffer);
                    const len = bytes.byteLength;
                    for (let i = 0; i < len; i += 8192) {
                      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, len)));
                    }
                    imageUrl = `data:${contentType || 'image/jpeg'};base64,${btoa(binary)}`;
                  } else if (typeof Buffer !== 'undefined') {
                    imageUrl = `data:${contentType || 'image/jpeg'};base64,${Buffer.from(arrayBuffer).toString('base64')}`;
                  }
                }
              }
            } catch (cfErr) {
              console.warn('Direct Cloudflare Workers AI call note:', cfErr.message);
            }
          }

          // 2. Secondary fallback: backend proxy route if direct call failed
          if (!imageUrl) {
            try {
              const baseUrl = typeof window !== 'undefined' && window.location?.origin ? '' : '';
              const proxyRes = await tracedFetch(`${baseUrl}/api/story/illustration`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...payload, prompt: promptText, seed: seedValue }),
                signal: AbortSignal.timeout(referenceImages ? 38000 : 18000)
              });

              if (proxyRes.ok) {
                const data = await proxyRes.json();
                if (data && data.imageUrl && !data.imageUrl.includes('<svg') && !data.imageUrl.includes('image/svg+xml')) {
                  imageUrl = data.imageUrl;
                }
              }
            } catch (proxyErr) { ignoreExpectedError('illustration proxy unavailable; keep the built-in picture', proxyErr); }
          }
          return imageUrl;
        };

        const drawStart = Date.now();
        let imageUrl = await render(cfPrompt, seed);
        const drawMs = Date.now() - drawStart;

        // Pose check: a vision model looks at the picture; if the characters stand in a row facing the viewer (or lettering was
        // painted in) it is drawn once more, with a stronger pose line and another seed. Any trouble keeps the first picture.
        if (imageUrl && params.poseCheck !== false) {
          // Whatever the checker does (throws, hangs), the picture that is already drawn is kept.
          let verdict = null;
          let guard;
          try {
            verdict = await Promise.race([
              Promise.resolve(this.poseChecker(imageUrl)),
              new Promise((resolve) => { guard = setTimeout(() => resolve(null), POSE_CHECK_GUARD_MS); })
            ]);
          } catch { verdict = null; } finally { clearTimeout(guard); }
          this.poseStats.checked += verdict ? 1 : 0;
          if (!verdict) this.poseStats.skipped += 1;
          if (shouldRedrawForPose(verdict, { petSkin }) && drawMs < POSE_REDRAW_BUDGET_MS) {
            this.poseStats.redrawn += 1;
            if (petColourMismatch(verdict, petSkin)) this.poseStats.colourRedrawn += 1;
            const second = await render(`${redrawLine(verdict, { petSkin, petNoun })} ${cfPrompt}`, retrySeed(seed));
            if (second) imageUrl = second;
            else this.poseStats.redrawFailed += 1;
          }
        }

        if (imageUrl) {
          try {
            imageUrl = await compressStoryPicture(imageUrl);
          } catch (compressErr) {
            ignoreExpectedError('bedtimeIllustrationService_compress_fallback', compressErr);
          }
          clientIllustrationCache.set(cacheKey, imageUrl);

          // Preload into browser image cache
          if (typeof Image !== 'undefined') {
            const preloadImg = new Image();
            preloadImg.src = imageUrl;
          }

          return { imageUrl, success: true, cacheKey, seed, sceneType };
        }

        return { imageUrl: null, success: false, cacheKey, sceneType };

      } catch (err) {
        console.warn('Illustration generation error:', err.message);
        return { imageUrl: null, success: false, error: err.message, cacheKey, sceneType };
      } finally {
        inFlightRequests.delete(cacheKey);
      }
    })();

    inFlightRequests.set(cacheKey, requestPromise);
    return requestPromise;
  }

  /**
   * The long prompt used when the server did not plan the pictures: what happens in this half of the chapter,
   * the hero and pet, the realm, the chapter's light and a camera shot that differs between the two pictures.
   */
  buildDetailedPrompt(params = {}) {
    const {
      petArchetype = 'dino',
      realmName = 'Starlight Woods',
      chapterNumber = 1,
      magicItem = 'Starlight Lantern',
      chapterText = '',
      sceneType = 'scene_a'
    } = params;
    const moment = extractSceneMoment(chapterText, sceneType)
      || (sceneType === 'scene_b'
        ? 'the hero and the companion share a quiet magical moment together'
        : 'the hero and the companion set out together on a cozy evening journey');
    return buildDetailedPrompt({
      moment,
      heroDesc: `a cheerful toddler with a big happy smile, ${DEFAULT_HERO_LOOK_DETAILED}`,
      petDesc: `a cute baby ${petArchetype}`,
      setting: `a magical bedtime realm called ${realmName}`.replace(/\s+called\s+/, ' of '),
      centralObject: `a softly glowing ${magicItem}`,
      chapterIndex: Math.max(0, Math.min(3, (Number(chapterNumber) || 1) - 1)),
      sceneType
    });
  }
}

export const bedtimeIllustrationService = new BedtimeIllustrationService();
