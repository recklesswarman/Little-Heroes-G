// Checks how .github/scripts/security-remediate.mjs decides an alert is fixed, using fixture
// `npm audit --json` and `pip-audit --format json` output (neither tool is run live here).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  auditCountOf,
  dependentsOf,
  parseAudit,
  parsePipAudit,
  patchPipRequirement,
  patchPipRequirements,
  pipAuditAlertsFrom,
  remainingAdvisoriesOf,
  remainingPipAdvisoriesOf,
  remediatePipManifest,
  unhandledAlerts,
  verifyAttempts,
  verifyPipAttempts,
} from '../.github/scripts/security-remediate.mjs';

const SCRIPT = resolve('.github/scripts/security-remediate.mjs');

const alert = (number, name, ghsa, manifest = 'package-lock.json', ecosystem = 'npm', patched = '8.0.0') => ({
  number,
  state: 'open',
  dependency: { package: { name, ecosystem }, manifest_path: manifest },
  security_advisory: { ghsa_id: ghsa, severity: 'high' },
  security_vulnerability: { first_patched_version: patched ? { identifier: patched } : null },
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

check('parsePipAudit parses valid JSON reports and rejects invalid or error output', () => {
  const valid = JSON.stringify({
    dependencies: [
      {
        name: 'fastapi',
        version: '0.168.0',
        vulns: [{ id: 'PYSEC-2026-100', fix_versions: ['0.168.3'], aliases: ['GHSA-1111-2222-3333'] }],
      },
    ],
    fixes: [],
  });
  const parsed = parsePipAudit(valid);
  assert.ok(parsed);
  assert.equal(parsed.dependencies.length, 1);
  assert.equal(parsePipAudit(JSON.stringify({ error: 'network failure' })), null);
  assert.equal(parsePipAudit('ERROR: pip failed'), null);
  assert.equal(parsePipAudit(''), null);
  assert.equal(parsePipAudit(undefined), null);
});

check('pipAuditAlertsFrom converts pip-audit JSON and prefers same-major fix versions', () => {
  const report = parsePipAudit(JSON.stringify({
    dependencies: [
      {
        name: 'pydantic',
        version: '2.14.0',
        vulns: [
          {
            id: 'PYSEC-2026-200',
            fix_versions: ['3.0.0', '2.14.4'],
            aliases: ['CVE-2026-0001', 'GHSA-abcd-efgh-ijkl'],
          },
        ],
      },
      {
        name: 'httpx',
        version: '0.28.1',
        vulns: [{ id: 'PYSEC-2026-201', fix_versions: [], aliases: [] }],
      },
      { name: 'local-pkg', skip_reason: 'not on PyPI' },
    ],
  }));
  const alerts = pipAuditAlertsFrom(report, 'little-heroes-agy-service/requirements.txt');
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].dependency.package.ecosystem, 'pip');
  assert.equal(alerts[0].dependency.package.name, 'pydantic');
  assert.equal(alerts[0].security_advisory.ghsa_id, 'GHSA-abcd-efgh-ijkl');
  assert.equal(alerts[0].security_vulnerability.first_patched_version.identifier, '2.14.4');
  assert.equal(alerts[1].dependency.package.name, 'httpx');
  assert.equal(alerts[1].security_vulnerability.first_patched_version, null);
});

check('pipAuditAlertsFrom filters fix_versions strictly above dep.version and sorts ascending before selecting', () => {
  const report = parsePipAudit(JSON.stringify({
    dependencies: [
      {
        name: 'pydantic',
        version: '2.14.0',
        vulns: [
          {
            id: 'PYSEC-2026-210',
            fix_versions: ['2.12.9', '3.0.0', '2.15.0', '2.14.4'],
            aliases: [],
          },
        ],
      },
      {
        name: 'urllib3',
        version: '2.14.0',
        vulns: [
          {
            id: 'PYSEC-2026-211',
            fix_versions: ['2.12.9', '3.1.0', '3.0.2'],
            aliases: [],
          },
        ],
      },
      {
        name: 'starlette',
        version: '2.14.0',
        vulns: [
          {
            id: 'PYSEC-2026-212',
            fix_versions: ['2.12.9', '2.14.0'],
            aliases: [],
          },
        ],
      },
    ],
  }));
  const alerts = pipAuditAlertsFrom(report, 'little-heroes-agy-service/requirements.txt');
  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].security_vulnerability.first_patched_version.identifier, '2.14.4');
  assert.equal(alerts[1].security_vulnerability.first_patched_version.identifier, '3.0.2');
  assert.equal(alerts[2].security_vulnerability.first_patched_version, null);
});

check('patchPipRequirement updates exact == pins, >= bounds, unpinned lines, extras, and PEP 503 names while skipping majors', () => {
  const reqs = [
    'fastapi==0.168.0',
    'uvicorn[standard]==0.57.0',
    'firebase-admin==7.7.0',
    'pydantic>=2.14.0',
    'httpx',
    'scipy~=1.14.0',
  ].join('\n');

  // Exact == pin
  const r1 = patchPipRequirement(reqs, 'fastapi', '0.168.3');
  assert.equal(r1.status, 'patched');
  assert.equal(r1.changed, true);
  assert.match(r1.text, /^fastapi==0\.168\.3$/m);

  // Extras preservation
  const r2 = patchPipRequirement(r1.text, 'uvicorn', '0.58.0');
  assert.equal(r2.status, 'patched');
  assert.match(r2.text, /^uvicorn\[standard\]==0\.58\.0$/m);

  // PEP 503 name normalization (underscore vs hyphen)
  const r3 = patchPipRequirement(r2.text, 'firebase_admin', '7.8.0');
  assert.equal(r3.status, 'patched');
  assert.match(r3.text, /^firebase-admin==7\.8\.0$/m);

  // >= lower bound
  const r4 = patchPipRequirement(r3.text, 'pydantic', '2.14.4');
  assert.equal(r4.status, 'patched');
  assert.match(r4.text, /^pydantic>=2\.14\.4$/m);

  // No-downgrade protection
  const rDowngrade = patchPipRequirement(r4.text, 'pydantic', '2.14.2');
  assert.equal(rDowngrade.status, 'patched');
  assert.equal(rDowngrade.changed, false);
  assert.match(rDowngrade.text, /^pydantic>=2\.14\.4$/m);

  // Major-version skip
  const rMajor = patchPipRequirement(r4.text, 'pydantic', '3.0.0');
  assert.equal(rMajor.status, 'major-upgrade');
  assert.equal(rMajor.changed, false);
  assert.equal(rMajor.text, r4.text);

  // Unpinned line -> >=patched
  const rUnpinned = patchPipRequirement(r4.text, 'httpx', '0.28.2');
  assert.equal(rUnpinned.status, 'patched');
  assert.equal(rUnpinned.changed, true);
  assert.match(rUnpinned.text, /^httpx>=0\.28\.2$/m);

  // Unsupported specifier (~=)
  const rUnmatched = patchPipRequirement(r4.text, 'scipy', '1.14.1');
  assert.equal(rUnmatched.status, 'unmatched');

  // Missing patch version
  const rNoPatch = patchPipRequirement(r4.text, 'fastapi', null);
  assert.equal(rNoPatch.status, 'no-patch');

  // Dotted PEP 503 package names (e.g. zope.interface)
  const dottedReqs = [
    'zope.interface==6.0.0',
    'zope-event==5.0.0',
    'zopeXinterface==6.0.0',
  ].join('\n');
  const rDotExact = patchPipRequirement(dottedReqs, 'zope.interface', '6.1.0');
  assert.equal(rDotExact.status, 'patched');
  assert.equal(rDotExact.changed, true);
  assert.match(rDotExact.text, /^zope\.interface==6\.1\.0$/m);
  assert.match(rDotExact.text, /^zopeXinterface==6\.0\.0$/m);

  const rDotCross = patchPipRequirement(rDotExact.text, 'zope.event', '5.1.0');
  assert.equal(rDotCross.status, 'patched');
  assert.equal(rDotCross.changed, true);
  assert.match(rDotCross.text, /^zope-event==5\.1\.0$/m);
});

check('pip remediation updates ==, >=, and unpinned lines while preserving extras and inline comments', () => {
  const reqs = [
    'google-antigravity',
    'fastapi  # web framework',
    'uvicorn[standard]  # ASGI server',
    'pydantic>=2.14.4 # schema validation',
    'setuptools>=84.2.1',
    'numpy==2.5.5 # pinned test dep',
    '',
  ].join('\n');
  const file = 'little-heroes-agy-service/requirements.txt';
  const result = patchPipRequirements(reqs, [
    alert(101, 'numpy', 'GHSA-1111-2222-3333', file, 'pip', '2.5.6'),
    alert(102, 'pydantic', 'GHSA-2222-3333-4444', file, 'pip', '2.14.9'),
    alert(103, 'uvicorn', 'GHSA-3333-4444-5555', file, 'pip', '0.34.1'),
    alert(104, 'fastapi', 'GHSA-4444-5555-6666', file, 'pip', '0.115.8'),
    alert(105, 'google_antigravity', 'GHSA-5555-6666-7777', file, 'pip', '1.2.3'),
  ]);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.fixed.length, 5);
  assert.equal(
    result.text,
    [
      'google-antigravity>=1.2.3',
      'fastapi>=0.115.8  # web framework',
      'uvicorn[standard]>=0.34.1  # ASGI server',
      'pydantic>=2.14.9 # schema validation',
      'setuptools>=84.2.1',
      'numpy==2.5.6 # pinned test dep',
      '',
    ].join('\n'),
  );
});

check('pip remediation skips major-version upgrades and does not downgrade satisfied floors', () => {
  const reqs = [
    'pydantic>=2.14.4',
    'numpy==2.5.5',
    'httpx',
    'scipy~=1.14.0',
    '',
  ].join('\n');
  const file = 'little-heroes-agy-service/requirements.txt';
  const unpinnedMajor = alert(203, 'httpx', 'GHSA-cccc-dddd-eeee', file, 'pip', '2.0.0');
  unpinnedMajor.security_vulnerability.current_version = '1.5.0';
  const result = patchPipRequirements(reqs, [
    alert(201, 'pydantic', 'GHSA-aaaa-bbbb-cccc', file, 'pip', '3.0.0'),
    alert(202, 'numpy', 'GHSA-bbbb-cccc-dddd', file, 'pip', '3.0.0'),
    unpinnedMajor,
    alert(204, 'pydantic', 'GHSA-dddd-eeee-ffff', file, 'pip', '2.14.0'),
    alert(205, 'scipy', 'GHSA-eeee-ffff-0000', file, 'pip', '1.14.1'),
  ]);
  assert.equal(result.text, reqs);
  assert.deepEqual(result.fixed, []);
  assert.equal(result.skipped.length, 4);
  assert.match(result.skipped[0], /major upgrade from 2\.14\.4/);
  assert.match(result.skipped[1], /major upgrade from 2\.5\.5/);
  assert.match(result.skipped[2], /major upgrade from 1\.5\.0/);
  assert.match(result.skipped[3], /not a supported pin/);
});

check('verifyPipAttempts checks post-edit pip-audit reports by GHSA alias, PYSEC ID, and missing report', () => {
  const a1 = alert(11, 'fastapi', 'GHSA-1111-2222-3333', 'little-heroes-agy-service/requirements.txt', 'pip');
  const a2 = alert(12, 'setuptools', 'GHSA-5RJG-FVGR-3XXF', 'little-heroes-agy-service/requirements.txt', 'pip');
  const stillVulnReport = parsePipAudit(JSON.stringify({
    dependencies: [
      { name: 'fastapi', version: '0.168.3', vulns: [] },
      {
        name: 'setuptools',
        version: '84.2.0',
        vulns: [{ id: 'PYSEC-2025-49', fix_versions: ['84.2.1'], aliases: ['GHSA-5rjg-fvgr-3xxf'] }],
      },
    ],
  }));

  const res = verifyPipAttempts(
    [
      { a: a1, note: ' -> 0.168.3' },
      { a: a2, note: ' -> 84.2.0' },
    ],
    remainingPipAdvisoriesOf(stillVulnReport),
  );
  assert.equal(res.fixed.length, 1);
  assert.match(res.fixed[0], /^#11 fastapi .* -> 0\.168\.3$/);
  assert.equal(res.skipped.length, 1);
  assert.match(res.skipped[0], /^#12 setuptools .*still vulnerable/);

  const unverified = verifyPipAttempts([{ a: a1, note: ' -> 0.168.3' }], remainingPipAdvisoriesOf(null));
  assert.deepEqual(unverified.fixed, []);
  assert.equal(unverified.skipped.length, 1);
  assert.match(unverified.skipped[0], /`pip-audit` did not run, so it is unverified/);

  // Dependabot alert matched via security_advisory.cve_id or security_advisory.identifiers[].value
  const aCve = {
    number: 13,
    state: 'open',
    dependency: { package: { name: 'urllib3', ecosystem: 'pip' }, manifest_path: 'little-heroes-agy-service/requirements.txt' },
    security_advisory: { ghsa_id: 'GHSA-only-in-dependabot', cve_id: 'CVE-2026-3333', severity: 'high' },
    security_vulnerability: { first_patched_version: { identifier: '2.2.3' } },
  };
  const aIdentifier = {
    number: 14,
    state: 'open',
    dependency: { package: { name: 'starlette', ecosystem: 'pip' }, manifest_path: 'little-heroes-agy-service/requirements.txt' },
    security_advisory: {
      ghsa_id: 'GHSA-other-only-in-dependabot',
      cve_id: null,
      identifiers: [
        { type: 'GHSA', value: 'GHSA-other-only-in-dependabot' },
        { type: 'CVE', value: 'CVE-2026-4444' },
      ],
      severity: 'high',
    },
    security_vulnerability: { first_patched_version: { identifier: '0.41.0' } },
  };
  const cveReport = parsePipAudit(JSON.stringify({
    dependencies: [
      {
        name: 'urllib3',
        version: '2.2.3',
        vulns: [{ id: 'PYSEC-2026-333', fix_versions: ['2.2.4'], aliases: ['cve-2026-3333'] }],
      },
      {
        name: 'starlette',
        version: '0.41.0',
        vulns: [{ id: 'CVE-2026-4444', fix_versions: ['0.41.1'], aliases: [] }],
      },
    ],
  }));
  const cveRes = verifyPipAttempts(
    [
      { a: aCve, note: ' -> 2.2.3' },
      { a: aIdentifier, note: ' -> 0.41.0' },
    ],
    remainingPipAdvisoriesOf(cveReport),
  );
  assert.deepEqual(cveRes.fixed, []);
  assert.equal(cveRes.skipped.length, 2);
  assert.match(cveRes.skipped[0], /^#13 urllib3 .*still vulnerable/);
  assert.match(cveRes.skipped[1], /^#14 starlette .*still vulnerable/);
});

check('remediatePipManifest falls back to pip-audit when alerts are empty, patches non-breaking, and verifies', () => {
  const manifest = 'little-heroes-agy-service/requirements.txt';
  const initialText = [
    'uvicorn[standard]==0.57.0',
    'pydantic>=2.14.0',
    'firebase-admin==7.8.0',
  ].join('\n');

  let written = null;
  let calls = 0;
  const runPipAudit = () => {
    calls += 1;
    if (calls === 1) {
      return {
        dependencies: [
          {
            name: 'uvicorn',
            version: '0.57.0',
            vulns: [{ id: 'PYSEC-2026-300', fix_versions: ['0.58.0'], aliases: ['GHSA-uvic-0001-0001'] }],
          },
          {
            name: 'pydantic',
            version: '2.14.0',
            vulns: [{ id: 'PYSEC-2026-301', fix_versions: ['2.14.4'], aliases: [] }],
          },
          {
            name: 'firebase-admin',
            version: '7.8.0',
            vulns: [{ id: 'PYSEC-2026-302', fix_versions: ['8.0.0'], aliases: [] }],
          },
        ],
      };
    }
    // Second call (post-edit verification): uvicorn & pydantic are clean, firebase-admin still reported.
    return {
      dependencies: [
        { name: 'uvicorn', version: '0.58.0', vulns: [] },
        { name: 'pydantic', version: '2.14.4', vulns: [] },
        {
          name: 'firebase-admin',
          version: '7.8.0',
          vulns: [{ id: 'PYSEC-2026-302', fix_versions: ['8.0.0'], aliases: [] }],
        },
      ],
    };
  };

  const result = remediatePipManifest({
    file: manifest,
    text: initialText,
    alerts: [],
    runPipAudit,
    writeManifest: (_file, content) => { written = content; },
  });

  assert.equal(calls, 2);
  assert.equal(result.changed, true);
  assert.ok(written);
  assert.match(written, /^uvicorn\[standard\]==0\.58\.0$/m);
  assert.match(written, /^pydantic>=2\.14\.4$/m);
  assert.match(written, /^firebase-admin==7\.8\.0$/m);
  assert.equal(result.fixed.length, 2);
  assert.match(result.fixed[0], /uvicorn .*GHSA-uvic-0001-0001.* -> 0\.58\.0/);
  assert.match(result.fixed[1], /pydantic .*PYSEC-2026-301.* -> 2\.14\.4/);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0], /firebase-admin .*major upgrade from 7\.8\.0/);
});

check('remediatePipManifest reports when pip-audit fallback fails to run instead of silently dropping', () => {
  const result = remediatePipManifest({
    file: 'little-heroes-agy-service/requirements.txt',
    text: 'fastapi==0.168.3\n',
    alerts: [],
    runPipAudit: () => null,
    writeManifest: () => { throw new Error('should not write when pip-audit fails'); },
  });
  assert.equal(result.changed, false);
  assert.deepEqual(result.fixed, []);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0], /`pip-audit` did not run/);
});

check('pip-audit fallback JSON file (argv[4]) parses and patches requirements.txt when Dependabot alerts are empty', () => {
  const file = 'little-heroes-agy-service/requirements.txt';
  const pipAuditReport = {
    dependencies: [
      {
        name: 'pydantic',
        version: '2.14.4',
        vulns: [
          {
            id: 'PYSEC-2026-1001',
            fix_versions: ['2.14.6', '3.0.0'],
            aliases: ['GHSA-9999-8888-7777'],
          },
        ],
      },
      {
        name: 'uvicorn',
        version: '0.32.0',
        vulns: [
          {
            id: 'PYSEC-2026-1002',
            fix_versions: ['0.34.0'],
            aliases: [],
          },
        ],
      },
      {
        name: 'httpx',
        version: '1.0.0',
        vulns: [
          {
            id: 'PYSEC-2026-1003',
            fix_versions: ['2.0.0'],
            aliases: ['GHSA-7777-6666-5555'],
          },
        ],
      },
    ],
  };
  const parsed = pipAuditAlertsFrom(pipAuditReport, file);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].security_vulnerability.first_patched_version.identifier, '2.14.6');
  assert.equal(parsed[0].security_advisory.ghsa_id, 'GHSA-9999-8888-7777');

  const dir = mkdtempSync(join(tmpdir(), 'security-remediate-pip-'));
  try {
    mkdirSync(join(dir, 'little-heroes-agy-service'), { recursive: true });
    writeFileSync(
      join(dir, file),
      'pydantic>=2.14.4\nuvicorn[standard] # server\nhttpx\n',
    );
    writeFileSync(join(dir, 'empty.json'), '[]');
    writeFileSync(join(dir, 'pip-audit.json'), JSON.stringify({ [file]: pipAuditReport }));
    const r = spawnSync(process.execPath, [SCRIPT, 'empty.json', 'report.md', 'pip-audit.json'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const updated = readFileSync(join(dir, file), 'utf8');
    assert.equal(updated, 'pydantic>=2.14.6\nuvicorn[standard]>=0.34.0 # server\nhttpx\n');
    const report = readFileSync(join(dir, 'report.md'), 'utf8');
    assert.match(report, /Fallback pip-audit advisories read: \*\*3\*\*/);
    assert.match(report, /pydantic .* -> >=2\.14\.6/);
    assert.match(report, /uvicorn .* -> >=0\.34\.0/);
    assert.match(report, /httpx .* major upgrade from 1\.0\.0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check('little-heroes-agy-service/requirements.txt pins every package with exact == syntax', () => {
  const lines = readFileSync(resolve('little-heroes-agy-service/requirements.txt'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  assert.equal(lines.length, 8);
  for (const line of lines) {
    assert.match(line, /^[A-Za-z0-9_.-]+(?:\[[^\]]+\])?==[^\s;#]+$/, `Expected exact == pin: ${line}`);
  }
});

console.log(`\n${passed} checks passed`);
