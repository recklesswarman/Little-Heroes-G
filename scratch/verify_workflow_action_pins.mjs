// Verifies scripts/verify-workflow-action-pins.mjs scans both .github/workflows/*.{yml,yaml}
// and .github/actions/**/*.{yml,yaml} recursively and rejects unpinned remote uses:.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyActionPins } from '../scripts/verify-workflow-action-pins.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(repoRoot, 'scripts', 'verify-workflow-action-pins.mjs');

let failed = 0;
function check(desc, fn) {
  try {
    fn();
    console.log(`  ok - ${desc}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL - ${desc}: ${err?.message || err}`);
  }
}

console.log('verify-workflow-action-pins.mjs');

check('repository workflows and composite actions pass CLI verification', () => {
  const output = execFileSync(process.execPath, [scriptPath], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.match(output, /^OK:/, 'CLI output must start with OK:');
  assert.match(output, /composite action files scanned/, 'CLI output must report composite actions scanned');
});

check('repository scan includes .github/actions/notify-ntfy/action.yml', () => {
  const result = verifyActionPins();
  const relActions = result.actionFiles.map((f) =>
    path.relative(repoRoot, f).replace(/\\/g, '/')
  );
  assert.ok(
    relActions.includes('.github/actions/notify-ntfy/action.yml'),
    `expected .github/actions/notify-ntfy/action.yml in ${JSON.stringify(relActions)}`
  );
  assert.equal(result.failures.length, 0, 'repository must have 0 unpinned references');
});

check('accepts pinned remote uses: and local ./ uses: inside nested composite actions', () => {
  const tmpRepo = mkdtempSync(path.join(os.tmpdir(), 'lh-action-pins-ok-'));
  try {
    const workflowsDir = path.join(tmpRepo, '.github', 'workflows');
    const nestedActionDir = path.join(tmpRepo, '.github', 'actions', 'nested', 'helper');
    mkdirSync(workflowsDir, { recursive: true });
    mkdirSync(nestedActionDir, { recursive: true });

    writeFileSync(
      path.join(workflowsDir, 'ci.yml'),
      [
        'name: CI',
        'jobs:',
        '  test:',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
        '      - uses: ./.github/actions/nested/helper',
      ].join('\n'),
      'utf8'
    );
    writeFileSync(
      path.join(nestedActionDir, 'action.yaml'),
      [
        'name: Nested helper',
        'runs:',
        '  using: composite',
        '  steps:',
        '    - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
        '    - uses: ./local-sub-action',
      ].join('\n'),
      'utf8'
    );

    const result = verifyActionPins({ repoRoot: tmpRepo, workflowsDir, actionsDir: path.join(tmpRepo, '.github', 'actions') });
    assert.equal(result.workflowFiles.length, 1);
    assert.equal(result.actionFiles.length, 1);
    assert.equal(result.totalPinned, 2);
    assert.deepEqual(result.failures, []);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

check('rejects unpinned remote uses: inside composite actions under .github/actions/', () => {
  const tmpRepo = mkdtempSync(path.join(os.tmpdir(), 'lh-action-pins-fail-'));
  try {
    const workflowsDir = path.join(tmpRepo, '.github', 'workflows');
    const actionDir = path.join(tmpRepo, '.github', 'actions', 'notify-ntfy');
    mkdirSync(workflowsDir, { recursive: true });
    mkdirSync(actionDir, { recursive: true });

    writeFileSync(
      path.join(workflowsDir, 'ci.yml'),
      'name: CI\njobs:\n  test:\n    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n',
      'utf8'
    );
    writeFileSync(
      path.join(actionDir, 'action.yml'),
      [
        'name: Unpinned composite action',
        'runs:',
        '  using: composite',
        '  steps:',
        '    - uses: actions/checkout@v4',
      ].join('\n'),
      'utf8'
    );

    const result = verifyActionPins({ repoRoot: tmpRepo, workflowsDir, actionsDir: path.join(tmpRepo, '.github', 'actions') });
    assert.equal(result.failures.length, 1, 'expected exactly 1 unpinned reference');
    assert.equal(result.failures[0].relPath, '.github/actions/notify-ntfy/action.yml');
    assert.equal(result.failures[0].lineNumber, 5);
    assert.equal(result.failures[0].value, 'actions/checkout@v4');
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll workflow and composite action pin checks passed.');
