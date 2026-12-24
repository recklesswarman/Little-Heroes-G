// Verifies lint-staged.config.js rules, .agents/ exclusion, Functions typecheck scripts,
// and fail-closed behavior when python3 or subpackage node_modules are missing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import config from '../lint-staged.config.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configUrl = pathToFileURL(path.join(repoRoot, 'lint-staged.config.js')).href;

function makeStubBin(dir, name) {
  const binPath = path.join(dir, name);
  writeFileSync(binPath, '#!/bin/sh\nexit 0\n', 'utf8');
  chmodSync(binPath, 0o755);
  return binPath;
}

let failed = 0;
async function check(desc, fn) {
  try {
    await fn();
    console.log(`  ok - ${desc}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL - ${desc}: ${err?.message || err}`);
  }
}

console.log('lint-staged.config.js');

await check('defines all ten expected staged-file patterns', () => {
  const keys = Object.keys(config);
  for (const expected of [
    '*.{js,mjs,cjs}',
    'src/styles/**/*.css',
    '{index,voice-lab}.html',
    '.github/workflows/*.{yml,yaml}',
    '.github/actions/**/*.{yml,yaml}',
    '*.py',
    '*.sh',
    'functions/**/*.{js,mjs,ts}',
    'functions-ledger/**/*.{js,ts}',
    'cloudflare-worker/**/*',
  ]) {
    assert.ok(keys.includes(expected), `missing pattern ${expected}`);
  }
});

await check('root JS rule runs node --check, filtered root ESLint, and all root lint scripts while excluding subpackages and .agents/', () => {
  const rule = config['*.{js,mjs,cjs}'];
  const staged = [
    path.join(repoRoot, 'src/main.js'),
    path.join(repoRoot, 'server/api with spaces.js'),
    path.join(repoRoot, 'shared/util.js'),
    path.join(repoRoot, 'server.js'),
    path.join(repoRoot, 'redirect/sw.js'),
    path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs'),
    path.join(repoRoot, '.github/scripts/security-remediate.mjs'),
    path.join(repoRoot, 'scratch/verify_lint_staged_config.mjs'),
    path.join(repoRoot, 'vite.config.js'),
    path.join(repoRoot, 'functions/src/index.js'),
    path.join(repoRoot, 'functions-ledger/src/index.js'),
    path.join(repoRoot, 'cloudflare-worker/src/index.js'),
    path.join(repoRoot, 'little-heroes-agy-service/helper.js'),
    path.join(repoRoot, '.agents/skills/example.js'),
  ];
  const cmds = rule(staged);
  assert.deepEqual(cmds, [
    `node --check ${JSON.stringify(path.join(repoRoot, 'src/main.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'server/api with spaces.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'shared/util.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'server.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'redirect/sw.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, '.github/scripts/security-remediate.mjs'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'scratch/verify_lint_staged_config.mjs'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'vite.config.js'))}`,
    `npx --no -- eslint ${[
      path.join(repoRoot, 'src/main.js'),
      path.join(repoRoot, 'server/api with spaces.js'),
      path.join(repoRoot, 'shared/util.js'),
      path.join(repoRoot, 'server.js'),
      path.join(repoRoot, 'redirect/sw.js'),
      path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs'),
      path.join(repoRoot, '.github/scripts/security-remediate.mjs'),
    ]
      .map((file) => JSON.stringify(file))
      .join(' ')}`,
    'node scripts/check_silent_catches.mjs',
    'node scripts/check_reduced_motion.mjs',
    'node scripts/check_tailwind_sources.mjs',
    'node scripts/check_file_inputs.mjs',
    'node scripts/check_aria_controls.mjs',
    'node scratch/verify_user_copy_hygiene.mjs',
  ]);
});

await check('root JS rule omits root ESLint when only scratch/ or root config files are staged', () => {
  const rule = config['*.{js,mjs,cjs}'];
  const staged = [
    path.join(repoRoot, 'scratch/verify_lint_staged_config.mjs'),
    path.join(repoRoot, 'vite.config.js'),
  ];
  const cmds = rule(staged);
  assert.equal(
    cmds.some((cmd) => cmd.startsWith('npx --no -- eslint')),
    false,
    'non-ESLint root JS files must not invoke root ESLint'
  );
  assert.ok(
    cmds.includes('node scratch/verify_user_copy_hygiene.mjs'),
    'root JS rule must still run verify_user_copy_hygiene.mjs'
  );
});

await check('root JS rule dynamically stays in parity with every node <script> entry in package.json scripts.lint', () => {
  const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const lintScript = rootPkg.scripts?.lint || '';
  const nodeLintCmds = [...lintScript.matchAll(/\bnode\s+([^\s&|;]+)/g)].map(
    (match) => `node ${match[1]}`
  );
  assert.ok(nodeLintCmds.length >= 5, `expected at least 5 node lint scripts in package.json, found ${nodeLintCmds.length}`);

  const cmds = config['*.{js,mjs,cjs}']([path.join(repoRoot, 'src/main.js')]);
  for (const expectedCmd of nodeLintCmds) {
    assert.ok(
      cmds.includes(expectedCmd),
      `lint-staged.config.js '*.{js,mjs,cjs}' is missing "${expectedCmd}" from package.json scripts.lint`
    );
  }
});

await check('root JS rule returns empty list when only subpackage or .agents/ JS files are staged', () => {
  const rule = config['*.{js,mjs,cjs}'];
  const cmds = rule([
    path.join(repoRoot, 'functions/src/index.js'),
    path.join(repoRoot, '.agents/skills/example.js'),
  ]);
  assert.deepEqual(cmds, []);
});

await check('root CSS rule runs check_tailwind_sources.mjs', () => {
  const rule = config['src/styles/**/*.css'];
  const cmds = rule([path.join(repoRoot, 'src/styles/index.css')]);
  assert.deepEqual(cmds, ['node scripts/check_tailwind_sources.mjs']);
});

await check('root HTML rule runs check_file_inputs.mjs only for root index.html and voice-lab.html', () => {
  const rule = config['{index,voice-lab}.html'];
  assert.deepEqual(rule([path.join(repoRoot, 'index.html')]), [
    'node scripts/check_file_inputs.mjs',
  ]);
  assert.deepEqual(rule([path.join(repoRoot, 'voice-lab.html')]), [
    'node scripts/check_file_inputs.mjs',
  ]);
  assert.deepEqual(
    rule([
      path.join(repoRoot, 'redirect/index.html'),
      path.join(repoRoot, '.agents/skills/index.html'),
    ]),
    []
  );
});

await check('workflow and composite action rules run verify-workflow-action-pins.mjs', () => {
  const workflowCmds = config['.github/workflows/*.{yml,yaml}']([
    path.join(repoRoot, '.github/workflows/ci.yml'),
  ]);
  assert.deepEqual(workflowCmds, ['node scripts/verify-workflow-action-pins.mjs']);

  const actionCmds = config['.github/actions/**/*.{yml,yaml}']([
    path.join(repoRoot, '.github/actions/notify-ntfy/action.yml'),
  ]);
  assert.deepEqual(actionCmds, ['node scripts/verify-workflow-action-pins.mjs']);
});

await check('Python rule excludes .agents/ and compiles non-AGY first-party staged .py files', () => {
  const rule = config['*.py'];
  const staged = [
    path.join(repoRoot, 'scripts/pi/voice-extras/voice_extras.py'),
    path.join(repoRoot, 'scratch/fixtures/check_voice_extras.py'),
    path.join(repoRoot, '.agents/skills/helper.py'),
  ];
  const cmds = rule(staged);
  assert.deepEqual(cmds, [
    `python3 -m py_compile ${JSON.stringify(path.join(repoRoot, 'scripts/pi/voice-extras/voice_extras.py'))}`,
    `python3 -m py_compile ${JSON.stringify(path.join(repoRoot, 'scratch/fixtures/check_voice_extras.py'))}`,
  ]);
});

await check('Python rule returns empty list when only .agents/ Python files are staged', () => {
  const rule = config['*.py'];
  const cmds = rule([path.join(repoRoot, '.agents/skills/helper.py')]);
  assert.deepEqual(cmds, []);
});

await check('Python rule runs py_compile, ruff check, ruff format --check, and mypy for AGY files when tools are on PATH', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-agy-tools-present-'));
  try {
    symlinkSync(process.execPath, path.join(tmpBin, 'node'));
    makeStubBin(tmpBin, 'python3');
    makeStubBin(tmpBin, 'ruff');
    makeStubBin(tmpBin, 'mypy');

    const agyFile = path.join(repoRoot, 'little-heroes-agy-service/main.py');
    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const cmds = cfg['*.py']([${JSON.stringify(agyFile)}]);`,
      'console.log(JSON.stringify(cmds));',
    ].join('\n');

    const res = spawnSync(process.execPath, ['--input-type=module', '-e', evalScript], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    assert.equal(res.stderr.trim(), '', 'should not warn when ruff and mypy are present');
    const cmds = JSON.parse(res.stdout.trim());
    assert.deepEqual(cmds, [
      `python3 -m py_compile ${JSON.stringify(agyFile)}`,
      'ruff check --config little-heroes-agy-service/pyproject.toml little-heroes-agy-service',
      'ruff format --config little-heroes-agy-service/pyproject.toml --check little-heroes-agy-service',
      'mypy --config-file little-heroes-agy-service/pyproject.toml little-heroes-agy-service',
    ]);
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('Python rule warns with requirements-dev.txt install command and still runs py_compile when ruff/mypy are missing', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-agy-tools-missing-'));
  try {
    symlinkSync(process.execPath, path.join(tmpBin, 'node'));
    makeStubBin(tmpBin, 'python3');

    const agyFile = path.join(repoRoot, 'little-heroes-agy-service/main.py');
    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const cmds = cfg['*.py']([${JSON.stringify(agyFile)}]);`,
      'console.log(JSON.stringify(cmds));',
    ].join('\n');

    const res = spawnSync(process.execPath, ['--input-type=module', '-e', evalScript], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    const cmds = JSON.parse(res.stdout.trim());
    assert.deepEqual(cmds, [`python3 -m py_compile ${JSON.stringify(agyFile)}`]);
    assert.match(
      res.stderr,
      /python -m pip install -r little-heroes-agy-service\/requirements-dev\.txt/,
      'stderr must include requirements-dev.txt install command'
    );
    assert.match(res.stderr, /ruff/i, 'stderr must mention ruff');
    assert.match(res.stderr, /mypy/i, 'stderr must mention mypy');
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('Python rule fails closed when python3 is missing from PATH', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-no-python3-'));
  try {
    const nodeLink = path.join(tmpBin, process.platform === 'win32' ? 'node.exe' : 'node');
    symlinkSync(process.execPath, nodeLink);

    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const onlyAgents = cfg['*.py']([${JSON.stringify(path.join(repoRoot, '.agents/ignore.py'))}]);`,
      `const firstParty = cfg['*.py']([${JSON.stringify(path.join(repoRoot, 'little-heroes-agy-service/main.py'))}]);`,
      'console.log(JSON.stringify({ onlyAgents, firstParty }));',
    ].join('\n');

    const res = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', evalScript],
      {
        cwd: repoRoot,
        env: { ...process.env, PATH: tmpBin },
        encoding: 'utf8',
      }
    );
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.deepEqual(parsed.onlyAgents, [], 'only .agents/ files should not fail when python3 is missing');
    assert.equal(parsed.firstParty.length, 1, 'missing python3 should return a single fail-closed command');
    assert.match(parsed.firstParty[0], /python3/, 'error command should mention python3');

    const failRun = spawnSync(parsed.firstParty[0], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      shell: true,
      encoding: 'utf8',
    });
    assert.equal(failRun.status, 1, 'fail-closed command must exit with status 1');
    assert.match(failRun.stderr, /python3/i, 'stderr must explain missing python3');
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('Shell rule returns empty list when only .agents/ shell scripts are staged', () => {
  const rule = config['*.sh'];
  const cmds = rule([path.join(repoRoot, '.agents/skills/helper.sh')]);
  assert.deepEqual(cmds, []);
});

await check('Shell rule excludes .agents/ and runs bash -n and shellcheck when shellcheck is on PATH', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-sh-tools-present-'));
  try {
    symlinkSync(process.execPath, path.join(tmpBin, 'node'));
    makeStubBin(tmpBin, 'bash');
    makeStubBin(tmpBin, 'shellcheck');

    const shA = path.join(repoRoot, 'scripts/pi/update-little-heroes.sh');
    const shB = path.join(repoRoot, 'scripts/pi/setup with spaces.sh');
    const agentsSh = path.join(repoRoot, '.agents/skills/helper.sh');
    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const cmds = cfg['*.sh']([${JSON.stringify(shA)}, ${JSON.stringify(shB)}, ${JSON.stringify(agentsSh)}]);`,
      'console.log(JSON.stringify(cmds));',
    ].join('\n');

    const res = spawnSync(process.execPath, ['--input-type=module', '-e', evalScript], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    assert.equal(res.stderr.trim(), '', 'should not warn when shellcheck is present');
    const cmds = JSON.parse(res.stdout.trim());
    assert.deepEqual(cmds, [
      `bash -n ${JSON.stringify(shA)}`,
      `bash -n ${JSON.stringify(shB)}`,
      `shellcheck --severity=style ${JSON.stringify(shA)} ${JSON.stringify(shB)}`,
    ]);
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('Shell rule warns with ShellCheck 0.12.0 install instructions and still runs bash -n when shellcheck is missing', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-sh-no-shellcheck-'));
  try {
    symlinkSync(process.execPath, path.join(tmpBin, 'node'));
    makeStubBin(tmpBin, 'bash');

    const shFile = path.join(repoRoot, 'scripts/pi/setup-netguard.sh');
    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const cmds = cfg['*.sh']([${JSON.stringify(shFile)}]);`,
      'console.log(JSON.stringify(cmds));',
    ].join('\n');

    const res = spawnSync(process.execPath, ['--input-type=module', '-e', evalScript], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    const cmds = JSON.parse(res.stdout.trim());
    assert.deepEqual(cmds, [`bash -n ${JSON.stringify(shFile)}`]);
    assert.match(res.stderr, /shellcheck/i, 'stderr must mention shellcheck');
    assert.match(res.stderr, /0\.12\.0/, 'stderr must mention ShellCheck 0.12.0');
    assert.match(res.stderr, /AGENTS\.md/, 'stderr must reference AGENTS.md');
    assert.match(res.stderr, /npm run lint:shell/, 'stderr must mention npm run lint:shell');
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('Shell rule fails closed when bash is missing from PATH', () => {
  const tmpBin = mkdtempSync(path.join(os.tmpdir(), 'lh-no-bash-'));
  try {
    const nodeLink = path.join(tmpBin, process.platform === 'win32' ? 'node.exe' : 'node');
    symlinkSync(process.execPath, nodeLink);

    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `const onlyAgents = cfg['*.sh']([${JSON.stringify(path.join(repoRoot, '.agents/ignore.sh'))}]);`,
      `const firstParty = cfg['*.sh']([${JSON.stringify(path.join(repoRoot, 'scripts/pi/update-little-heroes.sh'))}]);`,
      'console.log(JSON.stringify({ onlyAgents, firstParty }));',
    ].join('\n');

    const res = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', evalScript],
      {
        cwd: repoRoot,
        env: { ...process.env, PATH: tmpBin },
        encoding: 'utf8',
      }
    );
    assert.equal(res.status, 0, `probe script failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.deepEqual(parsed.onlyAgents, [], 'only .agents/ files should not fail when bash is missing');
    assert.equal(parsed.firstParty.length, 1, 'missing bash should return a single fail-closed command');
    assert.match(parsed.firstParty[0], /bash/i, 'error command should mention bash');

    const failRun = spawnSync(parsed.firstParty[0], {
      cwd: repoRoot,
      env: { ...process.env, PATH: tmpBin },
      shell: true,
      encoding: 'utf8',
    });
    assert.equal(failRun.status, 1, 'fail-closed command must exit with status 1');
    assert.match(failRun.stderr, /bash/i, 'stderr must explain missing bash');
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
});

await check('root package.json defines lint:shell running bash -n and shellcheck outside .agents/', () => {
  const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const lintShell = rootPkg.scripts?.['lint:shell'] || '';
  assert.ok(lintShell.includes('git ls-files'), 'scripts["lint:shell"] must enumerate tracked files with git ls-files');
  assert.ok(lintShell.includes('*.sh'), 'scripts["lint:shell"] must target *.sh files');
  assert.ok(lintShell.includes('.agents/'), 'scripts["lint:shell"] must exclude .agents/');
  assert.ok(lintShell.includes('bash -n'), 'scripts["lint:shell"] must run bash -n');
  assert.ok(lintShell.includes('shellcheck'), 'scripts["lint:shell"] must run shellcheck');
});

await check('Functions rules run lint, typecheck, and check_silent_catches.mjs for src/ edits when node_modules exist', () => {
  const tmpRepo = mkdtempSync(path.join(os.tmpdir(), 'lh-funcs-present-'));
  try {
    mkdirSync(path.join(tmpRepo, 'functions', 'node_modules'), { recursive: true });
    mkdirSync(path.join(tmpRepo, 'functions-ledger', 'node_modules'), { recursive: true });

    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `console.log(JSON.stringify({`,
      `  functionsSrc: cfg['functions/**/*.{js,mjs,ts}'](['functions/src/index.ts']),`,
      `  functionsTest: cfg['functions/**/*.{js,mjs,ts}'](['functions/test/callableLifecycleLogging.test.mjs']),`,
      `  ledgerSrc: cfg['functions-ledger/**/*.{js,ts}'](['functions-ledger/src/index.ts']),`,
      `  ledgerTest: cfg['functions-ledger/**/*.{js,ts}'](['functions-ledger/test/sample.test.js']),`,
      `}));`,
    ].join('\n');

    const res = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', evalScript],
      { cwd: tmpRepo, encoding: 'utf8' }
    );
    assert.equal(res.status, 0, `eval failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.deepEqual(parsed.functionsSrc, [
      'npm --prefix functions run lint',
      'npm --prefix functions run typecheck',
      'node scripts/check_silent_catches.mjs',
    ]);
    assert.deepEqual(parsed.functionsTest, [
      'npm --prefix functions run lint',
      'npm --prefix functions run typecheck',
    ]);
    assert.deepEqual(parsed.ledgerSrc, [
      'npm --prefix functions-ledger run lint',
      'npm --prefix functions-ledger run typecheck',
      'node scripts/check_silent_catches.mjs',
    ]);
    assert.deepEqual(parsed.ledgerTest, [
      'npm --prefix functions-ledger run lint',
      'npm --prefix functions-ledger run typecheck',
    ]);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

await check('Functions rules fail closed when subpackage node_modules are missing', () => {
  const tmpRepo = mkdtempSync(path.join(os.tmpdir(), 'lh-funcs-missing-'));
  try {
    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `console.log(JSON.stringify({`,
      `  functions: cfg['functions/**/*.{js,mjs,ts}'](['functions/src/index.ts']),`,
      `  ledger: cfg['functions-ledger/**/*.{js,ts}'](['functions-ledger/src/index.ts']),`,
      `}));`,
    ].join('\n');

    const res = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', evalScript],
      { cwd: tmpRepo, encoding: 'utf8' }
    );
    assert.equal(res.status, 0, `eval failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());

    for (const [pkg, cmds] of [
      ['functions', parsed.functions],
      ['functions-ledger', parsed.ledger],
    ]) {
      assert.equal(cmds.length, 1, `${pkg} missing node_modules should return one fail-closed command`);
      const failRun = spawnSync(cmds[0], {
        cwd: tmpRepo,
        shell: true,
        encoding: 'utf8',
      });
      assert.equal(failRun.status, 1, `${pkg} fail-closed command must exit 1`);
      assert.match(failRun.stderr, new RegExp(`npm --prefix ${pkg} ci`), `${pkg} stderr must include install command`);
    }
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

await check('cloudflare-worker rule runs Worker ESLint plus all three verification scripts and check_silent_catches.mjs', () => {
  const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.ok(
    typeof rootPkg.scripts?.['lint:worker'] === 'string' && rootPkg.scripts['lint:worker'].includes('eslint'),
    'root package.json must define scripts["lint:worker"] using eslint'
  );
  const cmds = config['cloudflare-worker/**/*'](['cloudflare-worker/src/index.js']);
  assert.deepEqual(cmds, [
    'npm run lint:worker',
    'node scratch/verify_worker_hardening.mjs',
    'node scratch/verify_worker_contract.mjs',
    'node scratch/verify_cloudflare_worker_origin.mjs',
    'node scripts/check_silent_catches.mjs',
  ]);
});

await check('functions/package.json and functions-ledger/package.json define typecheck as tsc --noEmit', () => {
  for (const pkg of ['functions', 'functions-ledger']) {
    const pkgJson = JSON.parse(readFileSync(path.join(repoRoot, pkg, 'package.json'), 'utf8'));
    assert.equal(
      pkgJson.scripts?.typecheck,
      'tsc --noEmit',
      `${pkg}/package.json scripts.typecheck must be "tsc --noEmit"`
    );
  }
});

await check('AGENTS.md and CLAUDE.md document root ESLint, all root lint scripts, Worker ESLint, composite actions, Python, shell, and TypeScript pre-commit checks', () => {
  const agents = readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
  const claude = readFileSync(path.join(repoRoot, 'CLAUDE.md'), 'utf8');

  for (const doc of [agents, claude]) {
    assert.match(doc, /npx --no -- eslint/);
    assert.match(doc, /check_silent_catches\.mjs/);
    assert.match(doc, /check_reduced_motion\.mjs/);
    assert.match(doc, /check_tailwind_sources\.mjs/);
    assert.match(doc, /check_file_inputs\.mjs/);
    assert.match(doc, /check_aria_controls\.mjs/);
    assert.match(doc, /verify_user_copy_hygiene\.mjs/);
    assert.match(doc, /npm run lint:worker/);
    assert.match(doc, /verify-workflow-action-pins\.mjs/);
    assert.match(doc, /\.github\/actions\/\*\*\/\*\.\{yml,yaml\}/);
    assert.match(doc, /python3 -m py_compile/);
    assert.match(doc, /ruff check/);
    assert.match(doc, /ruff format --check/);
    assert.match(doc, /mypy/);
    assert.match(doc, /requirements-dev\.txt/);
    assert.match(doc, /bash -n/);
    assert.match(doc, /shellcheck/);
    assert.match(doc, /npm run lint:shell/);
  }

  assert.match(agents, /npm --prefix functions run typecheck/);
  assert.match(agents, /npm --prefix functions-ledger run typecheck/);
  assert.match(claude, /tsc --noEmit/);
});

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll lint-staged pre-commit config checks passed.');
