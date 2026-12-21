// On-demand loaders for optional reading fonts:
// - Andika (self-hosted via @fontsource/andika): loaded only when a view renders
//   beginning-reader elements (.kid-read, .ra-word, .lh-tap-word, [data-word-phonics]).
// - Atkinson Hyperlegible (Google Fonts): injected once when a kid enables reading-font-mode.
import { ignoreExpectedError } from '../services/telemetryService.js';

export const ANDIKA_SELECTOR = '.kid-read, .ra-word, .lh-tap-word, [data-word-phonics]';
export const ATKINSON_FONT_LINK_ID = 'lh-atkinson-hyperlegible-font';
export const ATKINSON_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap';

let andikaPending = null;
let andikaLoaded = false;
let atkinsonInjected = false;

export function ensureAndikaFonts() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (andikaLoaded) return Promise.resolve(true);
  if (!andikaPending) {
    andikaPending = Promise.all([
      import('@fontsource/andika/latin-400.css'),
      import('@fontsource/andika/latin-700.css')
    ])
      .then(() => {
        andikaLoaded = true;
        return true;
      })
      .catch((err) => {
        andikaPending = null; // allow a retry on the next render
        console.warn('[reading-fonts] could not load Andika:', err?.message || err);
        return false;
      });
  }
  return andikaPending;
}

/** Call after a render: loads Andika only if the page contains reading-text elements. */
export function ensureAndikaIfUsed(root = document) {
  try {
    if (root && root.querySelector && root.querySelector(ANDIKA_SELECTOR)) {
      return ensureAndikaFonts();
    }
  } catch (err) {
    ignoreExpectedError('querySelector for reading font unavailable in mock root', err);
  }
  return Promise.resolve(false);
}

/** Injects the Atkinson Hyperlegible stylesheet once when reading-font-mode is enabled. */
export function ensureAtkinsonHyperlegible() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (atkinsonInjected || document.getElementById(ATKINSON_FONT_LINK_ID)) {
    atkinsonInjected = true;
    return true;
  }
  try {
    const link = document.createElement('link');
    link.id = ATKINSON_FONT_LINK_ID;
    link.rel = 'stylesheet';
    link.href = ATKINSON_FONT_HREF;
    document.head.appendChild(link);
    atkinsonInjected = true;
    return true;
  } catch (err) {
    console.warn('[reading-fonts] could not inject Atkinson Hyperlegible:', err?.message || err);
    return false;
  }
}
