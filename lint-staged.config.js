import { spawnSync } from 'node:child_process';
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

function requirePython3() {
  const probe = spawnSync('python3', ['--version'], { stdio: 'ignore' });
  if (probe.error || probe.status !== 0) {
    const message =
      'ERROR: python3 is not installed or not on PATH. ' +
      'Install Python 3.12 (see AGENTS.md) and ensure python3 is on PATH ' +
      'before committing Python files.';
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
  '.github/workflows/*.{yml,yaml}': () => [
    'node scripts/verify-workflow-action-pins.mjs',
  ],
  '*.py': (stagedFiles) => {
    const pyFiles = stagedFiles.filter((file) => {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      return !rel.startsWith('.agents/');
    });
    if (pyFiles.length === 0) return [];
    const missing = requirePython3();
    if (missing) return [missing];
    return pyFiles.map((file) => `python3 -m py_compile ${quoteArg(file)}`);
  },
  'functions/**/*.{js,ts}': () => {
    const missing = requireSubpackageModules('functions');
    if (missing) return [missing];
    return [
      'npm --prefix functions run lint',
      'npm --prefix functions run typecheck',
    ];
  },
  'functions-ledger/**/*.{js,ts}': () => {
    const missing = requireSubpackageModules('functions-ledger');
    if (missing) return [missing];
    return [
      'npm --prefix functions-ledger run lint',
      'npm --prefix functions-ledger run typecheck',
    ];
  },
  'cloudflare-worker/**/*': () => [
    'node scratch/verify_worker_hardening.mjs',
    'node scratch/verify_worker_contract.mjs',
    'node scratch/verify_cloudflare_worker_origin.mjs',
  ],
};
