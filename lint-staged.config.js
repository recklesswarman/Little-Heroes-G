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

const ROOT_HTML_FILES = new Set(['index.html', 'voice-lab.html']);
const ROOT_ESLINT_PREFIXES = [
  'src/',
  'server/',
  'shared/',
  'redirect/',
  'scripts/',
  '.github/scripts/',
];
const AGY_SERVICE_PREFIX = 'little-heroes-agy-service/';
const AGY_PYPROJECT = 'little-heroes-agy-service/pyproject.toml';
const AGY_DEV_INSTALL_CMD =
  'python -m pip install -r little-heroes-agy-service/requirements-dev.txt';
const SHELLCHECK_INSTALL_HINT =
  'Install shellcheck v0.12.0 from https://github.com/koalaman/shellcheck/releases/tag/v0.12.0 (see AGENTS.md) and run npm run lint:shell.';

function quoteArg(arg) {
  return JSON.stringify(arg);
}

function toRepoRelative(file) {
  return path.relative(process.cwd(), file).replace(/\\/g, '/');
}

function isRootEslintFile(file) {
  const rel = toRepoRelative(file);
  if (rel === 'server.js') return true;
  return (
    (rel.endsWith('.js') || rel.endsWith('.mjs')) &&
    ROOT_ESLINT_PREFIXES.some((prefix) => rel.startsWith(prefix))
  );
}

function hasPrefix(stagedFiles, prefix) {
  return stagedFiles.some((file) => toRepoRelative(file).startsWith(prefix));
}

function hasBinary(command) {
  const probe = spawnSync(command, ['--version'], { stdio: 'ignore' });
  return !probe.error && probe.status === 0;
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
  if (!hasBinary('python3')) {
    const message =
      'ERROR: python3 is not installed or not on PATH. ' +
      'Install Python 3.12 (see AGENTS.md) and ensure python3 is on PATH ' +
      'before committing Python files.';
    return `node -e "console.error('${message}'); process.exit(1);"`;
  }
  return null;
}

function requireBash() {
  if (!hasBinary('bash')) {
    const message =
      'ERROR: bash is not installed or not on PATH. ' +
      'Install Bash and ensure bash is on PATH before committing shell scripts.';
    return `node -e "console.error('${message}'); process.exit(1);"`;
  }
  return null;
}

export default {
  '*.{js,mjs,cjs}': (stagedFiles) => {
    const rootFiles = stagedFiles.filter((file) => {
      const rel = toRepoRelative(file);
      return !SUBPACKAGE_PREFIXES.some((prefix) => rel.startsWith(prefix));
    });
    if (rootFiles.length === 0) return [];
    const eslintFiles = rootFiles.filter(isRootEslintFile);
    const cmds = rootFiles.map((file) => `node --check ${quoteArg(file)}`);
    if (eslintFiles.length > 0) {
      cmds.push(
        `npx --no -- eslint ${eslintFiles.map((file) => quoteArg(file)).join(' ')}`
      );
    }
    cmds.push(
      'node scripts/check_silent_catches.mjs',
      'node scripts/check_reduced_motion.mjs',
      'node scripts/check_tailwind_sources.mjs',
      'node scripts/check_file_inputs.mjs',
      'node scripts/check_aria_controls.mjs',
      'node scratch/verify_user_copy_hygiene.mjs'
    );
    return cmds;
  },
  'src/styles/**/*.css': () => ['node scripts/check_tailwind_sources.mjs'],
  '{index,voice-lab}.html': (stagedFiles) => {
    const rootHtml = stagedFiles.filter((file) =>
      ROOT_HTML_FILES.has(toRepoRelative(file))
    );
    if (rootHtml.length === 0) return [];
    return ['node scripts/check_file_inputs.mjs'];
  },
  '.github/workflows/*.{yml,yaml}': () => [
    'node scripts/verify-workflow-action-pins.mjs',
  ],
  '.github/actions/**/*.{yml,yaml}': () => [
    'node scripts/verify-workflow-action-pins.mjs',
  ],
  '*.py': (stagedFiles) => {
    const pyFiles = stagedFiles.filter((file) => {
      const rel = toRepoRelative(file);
      return !rel.startsWith('.agents/');
    });
    if (pyFiles.length === 0) return [];
    const missing = requirePython3();
    if (missing) return [missing];

    const cmds = pyFiles.map((file) => `python3 -m py_compile ${quoteArg(file)}`);

    const hasAgyFiles = hasPrefix(pyFiles, AGY_SERVICE_PREFIX);
    if (!hasAgyFiles) return cmds;

    const missingTools = [];
    if (hasBinary('ruff')) {
      cmds.push(
        `ruff check --config ${AGY_PYPROJECT} little-heroes-agy-service`,
        `ruff format --config ${AGY_PYPROJECT} --check little-heroes-agy-service`
      );
    } else {
      missingTools.push('ruff');
    }

    if (hasBinary('mypy')) {
      cmds.push(
        `mypy --config-file ${AGY_PYPROJECT} little-heroes-agy-service`
      );
    } else {
      missingTools.push('mypy');
    }

    if (missingTools.length > 0) {
      console.warn(
        `WARNING: ${missingTools.join(' and ')} not found on PATH; skipping AGY Python ${missingTools.join('/')} check(s) (py_compile still enforced). ` +
          `Install locally with: ${AGY_DEV_INSTALL_CMD}`
      );
    }

    return cmds;
  },
  '*.sh': (stagedFiles) => {
    const shFiles = stagedFiles.filter((file) => {
      const rel = toRepoRelative(file);
      return !rel.startsWith('.agents/');
    });
    if (shFiles.length === 0) return [];
    const missing = requireBash();
    if (missing) return [missing];

    const cmds = shFiles.map((file) => `bash -n ${quoteArg(file)}`);

    if (hasBinary('shellcheck')) {
      cmds.push(
        `shellcheck --severity=style ${shFiles.map((file) => quoteArg(file)).join(' ')}`
      );
    } else {
      console.warn(
        `WARNING: shellcheck not found on PATH; skipping local ShellCheck (bash -n still enforced). ${SHELLCHECK_INSTALL_HINT}`
      );
    }

    return cmds;
  },
  'functions/**/*.{js,mjs,ts}': (stagedFiles = []) => {
    const missing = requireSubpackageModules('functions');
    if (missing) return [missing];
    const cmds = [
      'npm --prefix functions run lint',
      'npm --prefix functions run typecheck',
    ];
    if (hasPrefix(stagedFiles, 'functions/src/')) {
      cmds.push('node scripts/check_silent_catches.mjs');
    }
    return cmds;
  },
  'functions-ledger/**/*.{js,ts}': (stagedFiles = []) => {
    const missing = requireSubpackageModules('functions-ledger');
    if (missing) return [missing];
    const cmds = [
      'npm --prefix functions-ledger run lint',
      'npm --prefix functions-ledger run typecheck',
    ];
    if (hasPrefix(stagedFiles, 'functions-ledger/src/')) {
      cmds.push('node scripts/check_silent_catches.mjs');
    }
    return cmds;
  },
  'cloudflare-worker/**/*': () => [
    'npm run lint:worker',
    'node scratch/verify_worker_hardening.mjs',
    'node scratch/verify_worker_contract.mjs',
    'node scratch/verify_cloudflare_worker_origin.mjs',
    'node scripts/check_silent_catches.mjs',
  ],
};
