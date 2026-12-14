import { existsSync } from 'node:fs';
import path from 'node:path';

const SUBPACKAGE_PREFIXES = [
  'functions/',
  'functions-ledger/',
  'cloudflare-worker/',
  'little-heroes-agy-service/',
  '.agents/',
];

function quoteArg(arg) {
  return JSON.stringify(arg);
}

function requireSubpackageModules(pkgDir) {
  const nodeModulesPath = path.resolve(process.cwd(), pkgDir, 'node_modules');
  if (!existsSync(nodeModulesPath)) {
    const message =
      `ERROR: ${pkgDir}/node_modules is not installed. ` +
      `Run npm --prefix ${pkgDir} ci (or npm --prefix ${pkgDir} install) ` +
      `before committing changes in ${pkgDir}/.`;
    return `node -e "console.error('${message}'); process.exit(1);"`;
  }
  return null;
}

export default {
  '*.{js,mjs,cjs}': (stagedFiles) => {
    const rootFiles = stagedFiles.filter((file) => {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      return !SUBPACKAGE_PREFIXES.some((prefix) => rel.startsWith(prefix));
    });
    return rootFiles.map((file) => `node --check ${quoteArg(file)}`);
  },
  'functions/**/*.{js,ts}': () => {
    const missing = requireSubpackageModules('functions');
    if (missing) return [missing];
    return ['npm --prefix functions run lint'];
  },
  'functions-ledger/**/*.{js,ts}': () => {
    const missing = requireSubpackageModules('functions-ledger');
    if (missing) return [missing];
    return ['npm --prefix functions-ledger run lint'];
  },
  'cloudflare-worker/**/*': () => [
    'node scratch/verify_worker_hardening.mjs',
    'node scratch/verify_worker_contract.mjs',
    'node scratch/verify_cloudflare_worker_origin.mjs',
  ],
};
