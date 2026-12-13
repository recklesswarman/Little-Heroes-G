// Build-time generated in Vite dev/build (see materialIconSubsetPlugin in vite.config.js).
// Under plain Node (e.g. `npm test`), scans the source tree dynamically via scripts/build-icon-subset.mjs
// so neither this file nor index.html needs to be regenerated or committed when icons change.
import { scanIconNames } from '../../scripts/build-icon-subset.mjs';

export const MATERIAL_ICON_NAMES = Object.freeze(scanIconNames());

const NAMES = new Set(MATERIAL_ICON_NAMES);

/** The icon name when it is in the downloaded font, else `fallback` (a name the AI or saved data made up would show as text). */
export function safeIconName(name, fallback = 'stars') {
  const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return NAMES.has(n) ? n : (NAMES.has(fallback) ? fallback : 'stars');
}
