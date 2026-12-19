// Shared pet canvas rendering helpers: lazy sprite caching and cartoon eye drawing.

import { safeImageUrl } from './safeImageUrl.js';

/**
 * Normalizes a pet identifier into a sprite asset key, falling back to the
 * resolved profile id when the raw id is numeric (e.g. '1').
 *
 * @param {string|number|null|undefined} petId
 * @param {string} [fallbackProfileId='rex']
 * @returns {string}
 */
export function resolvePetSpriteKey(petId, fallbackProfileId = 'rex') {
  const rawPetKey = String(petId || 'rex').toLowerCase();
  return (rawPetKey === '1' || /^\d+$/.test(rawPetKey))
    ? (fallbackProfileId || 'rex')
    : rawPetKey;
}

/**
 * Creates a lazy single-slot sprite cache for pet canvas renderers.
 * Loads sanitized custom pet avatars directly when provided, or resolves
 * `assets/pets/${safePetKey}.webp` for built-in pets, and tracks load readiness.
 *
 * @param {object} [options]
 * @param {() => HTMLImageElement | null} [options.createImage] - Optional Image factory for testing.
 */
export function createPetSpriteCache({
  createImage = () => (typeof Image !== 'undefined' ? new Image() : null)
} = {}) {
  let cachedImg = null;
  let cachedSrc = null;
  let cachedLoaded = false;
  let cachedFailed = false;

  return {
    getReadySprite(petId, fallbackProfileId = 'rex', customAvatarSrc = undefined) {
      let spriteSrc = null;
      if (customAvatarSrc !== undefined) {
        spriteSrc = safeImageUrl(customAvatarSrc, '');
        if (!spriteSrc) {
          return null;
        }
      } else {
        const safePetKey = resolvePetSpriteKey(petId, fallbackProfileId);
        // The same address as every other pet picture, so the browser fetches and caches it once.
        const petImgSrc = `assets/pets/${safePetKey}.webp`;
        spriteSrc = petImgSrc;
      }

      if (!cachedImg || cachedSrc !== spriteSrc) {
        cachedSrc = spriteSrc;
        cachedLoaded = false;
        cachedFailed = false;
        const img = createImage();
        cachedImg = img;
        if (img) {
          img.onload = () => {
            if (cachedImg === img) {
              cachedLoaded = true;
              cachedFailed = false;
            }
          };
          img.onerror = () => {
            if (cachedImg === img) {
              cachedLoaded = false;
              cachedFailed = true;
            }
          };
          img.src = spriteSrc;
        }
      }

      if (!cachedFailed && cachedLoaded && cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
        return cachedImg;
      }
      return null;
    },
    get currentSrc() {
      return cachedSrc;
    },
    get isLoaded() {
      return cachedLoaded;
    }
  };
}

/**
 * Draws either a closed blink arc or a four-layer open cartoon eye
 * (sclera, iris, pupil, gleam highlight).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} options
 * @param {number} [options.x=0]
 * @param {number} [options.y=0]
 * @param {number} options.radius
 * @param {string} options.eyeColor
 * @param {boolean} [options.isClosed=false]
 * @param {number} [options.blinkLineWidth=3]
 * @param {number} [options.blinkStartAngle=0.15 * Math.PI]
 * @param {number} [options.blinkEndAngle=0.85 * Math.PI]
 * @param {number} [options.gleamRatio=0.22]
 */
export function drawCartoonEye(ctx, {
  x = 0,
  y = 0,
  radius,
  eyeColor,
  isClosed = false,
  blinkLineWidth = 3,
  blinkStartAngle = 0.15 * Math.PI,
  blinkEndAngle = 0.85 * Math.PI,
  gleamRatio = 0.22
}) {
  ctx.save();
  ctx.translate(x, y);

  if (isClosed) {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = blinkLineWidth;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.8, blinkStartAngle, blinkEndAngle);
    ctx.stroke();
  } else {
    // Sclera
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    // Iris
    ctx.fillStyle = eyeColor;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.65, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.35, 0, Math.PI * 2);
    ctx.fill();

    // Gleam Highlight
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-radius * 0.25, -radius * 0.25, radius * gleamRatio, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
