// Material Symbols icons the app uses.
// During Vite dev/build, materialIconSubsetPlugin() in vite.config.js replaces this module with
// the build-time scanned icon list (zero Node built-ins in browser bundles).
// Under plain Node (e.g. scratch/ verification tests), it scans icon names dynamically on import.
import { scanIconNames } from '../../scripts/build-icon-subset.mjs';

export const MATERIAL_ICON_NAMES = Object.freeze(scanIconNames());

const NAMES = new Set(MATERIAL_ICON_NAMES);

/** The icon name when it is in the downloaded font, else `fallback` (a name the AI or saved data made up would show as text). */
export function safeIconName(name, fallback = 'stars') {
  const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
  return NAMES.has(n) ? n : (NAMES.has(fallback) ? fallback : 'stars');
}
