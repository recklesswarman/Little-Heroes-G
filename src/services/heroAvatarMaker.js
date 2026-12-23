// "Design your hero": kid avatars drawn by DiceBear (MIT code) right in the browser, no server.
// Styles and their licenses (credited on the Profile screen):
//   adventurer  Lisa Wischofsky, CC BY 4.0      big-smile  Ashley Seo, CC BY 4.0
//   fun-emoji   Davis Uche, CC BY 4.0           bottts     Pablo Stanley, free for personal use
//   pixel-art   DiceBear, CC0
// The picture is saved as a small SVG data URL on the hero (hero.avatar), plus the style and
// seed (hero.avatarDesign) so the kid can come back and keep tweaking.
import { createAvatar } from '@dicebear/core';

export const AVATAR_STYLES = Object.freeze([
  { id: 'adventurer', label: 'Adventurer', emoji: '🧭', credit: '"Adventurer" by Lisa Wischofsky, CC BY 4.0' },
  { id: 'big-smile', label: 'Big Smile', emoji: '😁', credit: '"Big Smile" by Ashley Seo, CC BY 4.0' },
  { id: 'fun-emoji', label: 'Fun Emoji', emoji: '🤪', credit: '"Fun Emoji" by Davis Uche, CC BY 4.0' },
  { id: 'bottts', label: 'Robot', emoji: '🤖', credit: '"Bottts" by Pablo Stanley, free for personal use' },
  { id: 'pixel-art', label: 'Pixel', emoji: '👾', credit: '"Pixel Art" by DiceBear, CC0' }
]);

const STYLE_LOADERS = {
  adventurer: () => import('@dicebear/adventurer'),
  'big-smile': () => import('@dicebear/big-smile'),
  'fun-emoji': () => import('@dicebear/fun-emoji'),
  bottts: () => import('@dicebear/bottts'),
  'pixel-art': () => import('@dicebear/pixel-art')
};

const loadedStyles = new Map();
const pendingStyles = new Map();

function resolveStyleId(style) {
  return Object.prototype.hasOwnProperty.call(STYLE_LOADERS, style) ? style : AVATAR_STYLES[0].id;
}

export function isAvatarStyleLoaded(style) {
  return loadedStyles.has(resolveStyleId(style));
}

export function loadAvatarStyle(style) {
  const id = resolveStyleId(style);
  if (loadedStyles.has(id)) return Promise.resolve(loadedStyles.get(id));
  if (!pendingStyles.has(id)) {
    const promise = STYLE_LOADERS[id]()
      .then((mod) => {
        // main.js calls preventDefault() on vite:preloadError to reload into a new build, and the
        // import then resolves to undefined. Never cache that as a loaded style.
        if (!mod) throw new Error(`Avatar style "${id}" did not load`);
        loadedStyles.set(id, mod);
        pendingStyles.delete(id);
        return mod;
      })
      .catch((err) => {
        pendingStyles.delete(id);
        throw err;
      });
    pendingStyles.set(id, promise);
  }
  return pendingStyles.get(id);
}

export const AVATAR_BACKGROUNDS = Object.freeze(['b6e3f4', 'c0aede', 'd1d4f9', 'ffd5dc', 'ffdfbf', 'c1f4c5']);

const toBase64 = (text) => (typeof globalThis.Buffer !== 'undefined'
  ? globalThis.Buffer.from(text, 'utf8').toString('base64')
  : btoa(String.fromCharCode(...new TextEncoder().encode(text))));

/** One avatar as an SVG data URL (base64, so it passes safeImageUrl and the fridge filter). */
export function heroAvatarDataUrl({ style = 'adventurer', seed = 'hero', background = AVATAR_BACKGROUNDS[0] } = {}) {
  const id = resolveStyleId(style);
  const styleModule = loadedStyles.get(id);
  if (!styleModule) {
    throw new Error(`Avatar style "${id}" is not loaded yet. Call loadAvatarStyle("${id}") first.`);
  }
  const bg = AVATAR_BACKGROUNDS.includes(background) ? background : AVATAR_BACKGROUNDS[0];
  const svg = createAvatar(styleModule, { seed: String(seed).slice(0, 40), backgroundColor: [bg], radius: 50 }).toString();
  return `data:image/svg+xml;base64,${toBase64(svg)}`;
}

/** Six fresh choices for a style: seeds built from the kid's name and a roll number. */
export function avatarChoices(name = 'hero', style = 'adventurer', roll = 0, count = 6) {
  return Array.from({ length: count }, (_, i) => {
    const seed = `${String(name).slice(0, 20)}-${roll}-${i}`;
    const background = AVATAR_BACKGROUNDS[(roll + i) % AVATAR_BACKGROUNDS.length];
    return { style, seed, background, url: heroAvatarDataUrl({ style, seed, background }) };
  });
}
