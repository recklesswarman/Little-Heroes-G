// Checks how .github/scripts/security-remediate.mjs decides an alert is fixed, using fixture
// `npm audit --json` output (npm itself is never run here).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  auditCountOf,
  dependentsOf,
  parseAudit,
  remainingAdvisoriesOf,
  unhandledAlerts,
  verifyAttempts,
} from '../.github/scripts/security-remediate.mjs';

const SCRIPT = resolve('.github/scripts/security-remediate.mjs');

const alert = (number, name, ghsa, manifest = 'package-lock.json', ecosystem = 'npm') => ({
  number,
  state: 'open',
  dependency: { package: { name, ecosystem }, manifest_path: manifest },
  security_advisory: { ghsa_id: ghsa, severity: 'high' },
  security_vulnerability: { first_patched_version: { identifier: '8.0.0' } },
});

// Shape of a real npm 10 audit report (trimmed): tar 7 stays vulnerable, its only dependent
// firebase-tools is not itself flagged, and node-gyp has its own safe tar 8 copy.
const auditOut = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    tar: {
      name: 'tar',
      nodes: ['node_modules/tar'],
      effects: [],
      via: [{ source: 1, name: 'tar', url: 'https://github.com/advisories/GHSA-5qxq-cgm8-6j7r', range: '<8.0.0' }],
    },
    minimatch: {
      name: 'minimatch',
      nodes: ['node_modules/exegesis/node_modules/minimatch'],
      effects: ['glob'],
      via: [{ source: 2, name: 'minimatch', url: 'https://github.com/advisories/ghsa-g3hv-75wg-m249', range: '>=7.0.0 <11.0.1' }],
    },
    glob: { name: 'glob', nodes: [], effects: [], via: ['minimatch'] },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 1, critical: 0, total: 2 } },
});
const lock = {
  packages: {
    '': { dependencies: {}, devDependencies: { 'firebase-tools': '^15.0.0' } },
    'node_modules/firebase-tools': { version: '15.39.0', dependencies: { tar: '^7.5.21' } },
    'node_modules/tar': { version: '7.5.24' },
    'node_modules/node-gyp': { version: '11.0.0', dependencies: { tar: '^8.0.0' } },
    'node_modules/node-gyp/node_modules/tar': { version: '8.1.8' },
  },
};

let passed = 0;
const check = (label, fn) => {
  fn();
  passed += 1;
  console.log(`  ok - ${label}`);
};

console.log('security-remediate: verifying fixes against npm audit');

check('a successful report parses and counts', () => {
  const report = parseAudit(auditOut);
  assert.ok(report);
  assert.equal(auditCountOf(report), 2);
});

check('npm audit errors and non-JSON output count as "no report"', () => {
  assert.equal(parseAudit(JSON.stringify({ message: 'request to registry failed', error: { code: 'ENOTFOUND' } })), null);
  assert.equal(parseAudit('npm ERR! network'), null);
  assert.equal(parseAudit(undefined), null);
  assert.equal(parseAudit(''), null);
  // An error report has no counts: unknown (-1), not clean (0), so `npm audit fix` is not skipped.
  assert.equal(auditCountOf({ error: { code: 'ENOTFOUND' } }), -1);
  assert.equal(auditCountOf(null), -1);
});

check('an alert whose advisory npm audit still lists is left for a human', () => {
  const left = remainingAdvisoriesOf(parseAudit(auditOut));
  const { fixed, skipped } = verifyAttempts(
    [
      { a: alert(88, 'tar', 'GHSA-5qxq-cgm8-6j7r'), note: ' (lockfile refresh)' },
      { a: alert(25, 'minimatch', 'GHSA-G3HV-75WG-M249'), note: ' (lockfile refresh)' },
      { a: alert(90, 'lodash', 'GHSA-aaaa-bbbb-cccc'), note: ' -> ^4.17.21' },
    ],
    left,
    lock,
  );
  assert.deepEqual(fixed, ['#90 lodash (high) GHSA-aaaa-bbbb-cccc in `package-lock.json` -> ^4.17.21']);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /^#88 tar .*still vulnerable/);
  assert.match(skipped[1], /^#25 minimatch .*pulled in by `glob`/);
});

check('"pulled in by" names only packages that reach the vulnerable copy', () => {
  const left = remainingAdvisoriesOf(parseAudit(auditOut));
  const { skipped } = verifyAttempts([{ a: alert(88, 'tar', 'GHSA-5qxq-cgm8-6j7r'), note: '' }], left, lock);
  assert.match(skipped[0], /pulled in by `firebase-tools`;/);
  assert.doesNotMatch(skipped[0], /node-gyp/);
  assert.deepEqual(dependentsOf(lock, 'tar', ['node_modules/node-gyp/node_modules/tar']), ['node-gyp']);
});

check('when npm audit did not run, nothing is reported as fixed', () => {
  const { fixed, skipped } = verifyAttempts([{ a: alert(88, 'tar', 'GHSA-5qxq-cgm8-6j7r'), note: '' }], remainingAdvisoriesOf(null), lock);
  assert.deepEqual(fixed, []);
  assert.match(skipped[0], /unverified/);
});

check('an alert without a GHSA id is matched by package name', () => {
  const left = remainingAdvisoriesOf(parseAudit(auditOut));
  const { fixed, skipped } = verifyAttempts([{ a: alert(5, 'tar', ''), note: '' }], left, lock);
  assert.deepEqual(fixed, []);
  assert.equal(skipped.length, 1);
});

check('alerts outside the managed package roots are reported, not dropped', () => {
  const alerts = [alert(1, 'tar', 'GHSA-x'), alert(2, 'tar', 'GHSA-y', 'tools/package-lock.json')];
  assert.deepEqual(unhandledAlerts(alerts, new Set(['package-lock.json'])).map((a) => a.number), [2]);
});

check('the script lists unmanaged alerts and exits 0 when there is nothing to fix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'security-remediate-'));
  try {
    // No package roots here at all, so npm is never invoked.
    writeFileSync(join(dir, 'empty.json'), '[]');
    let r = spawnSync(process.execPath, [SCRIPT, 'empty.json', 'report.md'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(dir, 'report.md'), 'utf8'), /Open Dependabot alerts read: \*\*0\*\*/);

    writeFileSync(join(dir, 'alerts.json'), `${JSON.stringify([alert(7, 'tar', 'GHSA-x', 'functions/package-lock.json')])}[]`);
    r = spawnSync(process.execPath, [SCRIPT, 'alerts.json', 'report.md'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const report = readFileSync(join(dir, 'report.md'), 'utf8');
    assert.match(report, /### Fixed \(non-breaking\)\n- none/);
    assert.match(report, /#7 tar .*not in a package root this script fixes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${passed} checks passed`);
