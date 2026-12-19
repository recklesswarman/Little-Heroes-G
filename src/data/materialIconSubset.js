// Material Symbols icons the app uses.
// During Vite dev/build, materialIconSubsetPlugin() in vite.config.js replaces this module with
// the build-time scanned icon list (zero Node built-ins in browser bundles).
// Under plain Node (e.g. scratch/ verification tests), it loads scanIconNames() dynamically via
// process.getBuiltinModule without static Node imports so esbuild browser-platform tests also bundle cleanly.
function loadNodeIconNames() {
  const nodeProcess = globalThis.process;
  if (!nodeProcess || typeof nodeProcess.getBuiltinModule !== 'function') {
    return [];
  }
  const fs = nodeProcess.getBuiltinModule('node:fs');
  const mod = nodeProcess.getBuiltinModule('node:module');
  const path = nodeProcess.getBuiltinModule('node:path');
  if (!fs || !mod || !path) return [];
  let dir = nodeProcess.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'scripts', 'build-icon-subset.mjs');
    if (fs.existsSync(candidate)) {
      const req = mod.createRequire(candidate);
      const { scanIconNames } = req(candidate);
      return scanIconNames();
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return [];
}

export const MATERIAL_ICON_NAMES = Object.freeze(loadNodeIconNames());

const NAMES = new Set(MATERIAL_ICON_NAMES);

/** The icon name when it is in the downloaded font, else `fallback` (a name the AI or saved data made up would show as text). */
export function safeIconName(name, fallback = 'stars') {
  const n = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (NAMES.size === 0) {
    return /^[a-z0-9_]+$/.test(n) ? n : fallback;
  }
  return NAMES.has(n) ? n : (NAMES.has(fallback) ? fallback : 'stars');
}
