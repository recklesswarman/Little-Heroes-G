// Verifies lint-staged.config.js rules, .agents/ exclusion, Functions typecheck scripts,
// and fail-closed behavior when python3 or subpackage node_modules are missing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import config from '../lint-staged.config.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configUrl = pathToFileURL(path.join(repoRoot, 'lint-staged.config.js')).href;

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

await check('defines all six expected staged-file patterns', () => {
  const keys = Object.keys(config);
  for (const expected of [
    '*.{js,mjs,cjs}',
    '.github/workflows/*.{yml,yaml}',
    '*.py',
    'functions/**/*.{js,ts}',
    'functions-ledger/**/*.{js,ts}',
    'cloudflare-worker/**/*',
  ]) {
    assert.ok(keys.includes(expected), `missing pattern ${expected}`);
  }
});

await check('root JS rule checks root files and excludes subpackages and .agents/', () => {
  const rule = config['*.{js,mjs,cjs}'];
  const staged = [
    path.join(repoRoot, 'src/main.js'),
    path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs'),
    path.join(repoRoot, 'functions/src/index.js'),
    path.join(repoRoot, 'functions-ledger/src/index.js'),
    path.join(repoRoot, 'cloudflare-worker/src/index.js'),
    path.join(repoRoot, 'little-heroes-agy-service/helper.js'),
    path.join(repoRoot, '.agents/skills/example.js'),
  ];
  const cmds = rule(staged);
  assert.deepEqual(cmds, [
    `node --check ${JSON.stringify(path.join(repoRoot, 'src/main.js'))}`,
    `node --check ${JSON.stringify(path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs'))}`,
  ]);
});

await check('workflow rule runs verify-workflow-action-pins.mjs', () => {
  const rule = config['.github/workflows/*.{yml,yaml}'];
  const cmds = rule([path.join(repoRoot, '.github/workflows/ci.yml')]);
  assert.deepEqual(cmds, ['node scripts/verify-workflow-action-pins.mjs']);
});

await check('Python rule excludes .agents/ and compiles each first-party staged .py file', () => {
  const rule = config['*.py'];
  const staged = [
    path.join(repoRoot, 'little-heroes-agy-service/main.py'),
    path.join(repoRoot, 'scripts/pi/voice-extras/voice_extras.py'),
    path.join(repoRoot, 'scratch/fixtures/check_voice_extras.py'),
    path.join(repoRoot, '.agents/skills/helper.py'),
  ];
  const cmds = rule(staged);
  assert.deepEqual(cmds, [
    `python3 -m py_compile ${JSON.stringify(path.join(repoRoot, 'little-heroes-agy-service/main.py'))}`,
    `python3 -m py_compile ${JSON.stringify(path.join(repoRoot, 'scripts/pi/voice-extras/voice_extras.py'))}`,
    `python3 -m py_compile ${JSON.stringify(path.join(repoRoot, 'scratch/fixtures/check_voice_extras.py'))}`,
  ]);
});

await check('Python rule returns empty list when only .agents/ Python files are staged', () => {
  const rule = config['*.py'];
  const cmds = rule([path.join(repoRoot, '.agents/skills/helper.py')]);
  assert.deepEqual(cmds, []);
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

await check('Functions rules run lint and typecheck when node_modules exist', () => {
  const tmpRepo = mkdtempSync(path.join(os.tmpdir(), 'lh-funcs-present-'));
  try {
    mkdirSync(path.join(tmpRepo, 'functions', 'node_modules'), { recursive: true });
    mkdirSync(path.join(tmpRepo, 'functions-ledger', 'node_modules'), { recursive: true });

    const evalScript = [
      `const { default: cfg } = await import(${JSON.stringify(configUrl)});`,
      `console.log(JSON.stringify({`,
      `  functions: cfg['functions/**/*.{js,ts}'](['functions/src/index.ts']),`,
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
    assert.deepEqual(parsed.functions, [
      'npm --prefix functions run lint',
      'npm --prefix functions run typecheck',
    ]);
    assert.deepEqual(parsed.ledger, [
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
      `  functions: cfg['functions/**/*.{js,ts}'](['functions/src/index.ts']),`,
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

await check('cloudflare-worker rule retains all three verification scripts', () => {
  const cmds = config['cloudflare-worker/**/*'](['cloudflare-worker/src/index.js']);
  assert.deepEqual(cmds, [
    'node scratch/verify_worker_hardening.mjs',
    'node scratch/verify_worker_contract.mjs',
    'node scratch/verify_cloudflare_worker_origin.mjs',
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

await check('AGENTS.md and CLAUDE.md document workflow, Python, and TypeScript pre-commit checks', () => {
  const agents = readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
  const claude = readFileSync(path.join(repoRoot, 'CLAUDE.md'), 'utf8');

  assert.match(agents, /verify-workflow-action-pins\.mjs/);
  assert.match(agents, /python3 -m py_compile/);
  assert.match(agents, /npm --prefix functions run typecheck/);
  assert.match(agents, /npm --prefix functions-ledger run typecheck/);

  assert.match(claude, /verify-workflow-action-pins\.mjs/);
  assert.match(claude, /python3 -m py_compile/);
  assert.match(claude, /tsc --noEmit/);
});

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll lint-staged pre-commit config checks passed.');
