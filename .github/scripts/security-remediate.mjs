#!/usr/bin/env node
// Nightly security remediation (run by .github/workflows/nightly-security-fix.yml).
//
// Reads the repository's open Dependabot alerts (JSON from the REST API, path in argv[2])
// and fixes what can be fixed without a breaking (semver-major) change:
//   * direct npm dependencies are raised to ^<first patched version> when that stays in
//     the same major as the declared range;
//   * transitive npm dependencies are refreshed with `npm update <pkg>` inside the
//     existing ranges, then `npm audit fix` (never --force) picks up anything else;
//   * pinned pip requirements (`name==x.y.z`) move to the first patched version when the
//     major version is unchanged.
// Everything runs with --package-lock-only --ignore-scripts, so no install scripts run.
// Anything it cannot fix safely is listed in the summary for a human.
//
// Writes a Markdown report to $GITHUB_STEP_SUMMARY (when set) and to argv[3]
// (default: security-fix-report.md), used as the pull request body.
//
// Run locally:  gh api --paginate "repos/OWNER/REPO/dependabot/alerts?state=open&per_page=100" > alerts.json
//               node .github/scripts/security-remediate.mjs alerts.json

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NPM_DIRS = ['.', 'functions', 'functions-ledger', 'cloudflare-worker'];
const PIP_FILES = ['little-heroes-agy-service/requirements.txt'];
const NPM_FLAGS = ['--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'];

const alertsPath = process.argv[2];
const reportPath = process.argv[3] || 'security-fix-report.md';

function loadAlerts(path) {
  if (!path || !existsSync(path)) return [];
  const text = readFileSync(path, 'utf8').trim();
  if (!text) return [];
  // `gh api --paginate` concatenates one JSON array per page: "[...][...]".
  const parsed = JSON.parse(`[${text.replace(/\]\s*\[/g, '],[')}]`).flat();
  return parsed.filter((a) => a && a.state === 'open');
}

const alerts = loadAlerts(alertsPath);
const fixed = [];
const skipped = [];
const commandErrors = [];

function run(cwd, args) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  console.log(`$ (${cwd}) npm ${args.join(' ')}`);
  execFileSync(npmCmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
}

function audit(cwd) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let out;
  try {
    out = execFileSync(npmCmd, ['audit', '--json', '--package-lock-only'], { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  } catch (err) {
    out = err.stdout; // npm audit exits 1 when it finds vulnerabilities
  }
  try {
    return JSON.parse(out);
  } catch {
    return null; // unknown
  }
}

function auditCount(cwd) {
  const report = audit(cwd);
  if (!report) return -1; // unknown: let audit fix try
  const v = report.metadata?.vulnerabilities || {};
  return Object.values(v).reduce((n, c) => n + (Number(c) || 0), 0) - (Number(v.total) || 0);
}

// GHSA ids npm audit still reports for this lockfile, each with the packages that pull the
// vulnerable version in (null when npm audit could not run, so nothing is claimed as verified).
function remainingAdvisories(cwd) {
  const report = audit(cwd);
  if (!report?.vulnerabilities) return null;
  const left = new Map();
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    for (const via of vuln.via || []) {
      const id = typeof via === 'object' && String(via.url || '').match(/GHSA-[\w-]+/i)?.[0];
      if (id) left.set(id.toUpperCase(), { name, effects: vuln.effects || [] });
    }
  }
  return left;
}

// Packages in the lockfile that declare `name` as a dependency (npm audit leaves `effects` empty
// when the vulnerable package is not itself flagged in its dependents).
function dependentsOf(dir, name) {
  try {
    const pkgs = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages || {};
    const out = new Set();
    for (const [path, meta] of Object.entries(pkgs)) {
      if (!path) continue;
      const declared = { ...meta.dependencies, ...meta.optionalDependencies, ...meta.peerDependencies };
      if (name in declared) out.add(path.replace(/^.*node_modules\//, ''));
    }
    return [...out];
  } catch {
    return [];
  }
}

function major(version) {
  const m = String(version).match(/(\d+)/);
  return m ? Number(m[1]) : NaN;
}

function lockPath(dir) {
  return dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`;
}

function describe(a) {
  const adv = a.security_advisory || {};
  return `#${a.number} ${a.dependency.package.name} (${adv.severity || '?'}) ${adv.ghsa_id || ''} in \`${a.dependency.manifest_path}\``;
}

for (const dir of NPM_DIRS) {
  if (!existsSync(join(dir, 'package-lock.json'))) continue;
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const deps = manifest.dependencies || {};
  const devDeps = manifest.devDependencies || {};
  const mine = alerts.filter(
    (a) =>
      a.dependency.package.ecosystem === 'npm' &&
      [lockPath(dir), dir === '.' ? 'package.json' : `${dir}/package.json`].includes(a.dependency.manifest_path),
  );

  const transitive = new Set();
  const attempted = [];
  for (const a of mine) {
    const name = a.dependency.package.name;
    const patched = a.security_vulnerability?.first_patched_version?.identifier;
    if (!patched) {
      skipped.push(`${describe(a)}: no patched version published yet`);
      continue;
    }
    const declared = deps[name] ?? devDeps[name];
    if (declared === undefined) {
      transitive.add(name);
      continue;
    }
    if (major(declared) !== major(patched)) {
      skipped.push(`${describe(a)}: fix ${patched} is a major upgrade from \`${declared}\`; needs a human`);
      continue;
    }
    try {
      run(dir, ['install', `${name}@^${patched}`, devDeps[name] !== undefined ? '--save-dev' : '--save', ...NPM_FLAGS]);
      attempted.push({ a, note: ` -> ^${patched}` });
    } catch (err) {
      commandErrors.push(`${dir}: npm install ${name}@^${patched} failed (${err.status})`);
    }
  }

  if (transitive.size) {
    try {
      run(dir, ['update', ...transitive, ...NPM_FLAGS]);
      for (const a of mine.filter((x) => transitive.has(x.dependency.package.name))) attempted.push({ a, note: ' (lockfile refresh)' });
    } catch (err) {
      commandErrors.push(`${dir}: npm update ${[...transitive].join(' ')} failed (${err.status})`);
    }
  }

  // Non-breaking audit fixes for anything else (npm advisories Dependabot may not have raised yet).
  // Skipped when npm audit is clean, so a clean lockfile is never rewritten just to normalise it.
  // `npm audit fix` exits non-zero when some issues remain unfixable without --force; that is expected.
  if (auditCount(dir) !== 0) {
    try {
      run(dir, ['audit', 'fix', '--package-lock-only', '--ignore-scripts', '--no-fund']);
    } catch {
      skipped.push(`\`${dir}\`: \`npm audit\` still reports issues that need a breaking upgrade (see the job log)`);
    }
  }

  // Only claim a fix once npm audit no longer reports the alert's advisory for this lockfile.
  const left = remainingAdvisories(dir);
  for (const { a, note } of attempted) {
    const ghsa = String(a.security_advisory?.ghsa_id || '').toUpperCase();
    if (!left) {
      fixed.push(`${describe(a)}${note} (unverified: npm audit did not run)`);
    } else if (ghsa && left.has(ghsa)) {
      const { name, effects: auditEffects } = left.get(ghsa);
      const effects = auditEffects.length ? auditEffects : dependentsOf(dir, name);
      const via = effects.length ? `; pulled in by ${effects.map((e) => `\`${e}\``).join(', ')}` : '';
      skipped.push(`${describe(a)}: still vulnerable after a non-breaking refresh${via}; waits for an upstream release or a breaking upgrade`);
    } else {
      fixed.push(`${describe(a)}${note}`);
    }
  }
}

for (const file of PIP_FILES) {
  if (!existsSync(file)) continue;
  let text = readFileSync(file, 'utf8');
  for (const a of alerts.filter((x) => x.dependency.package.ecosystem === 'pip' && x.dependency.manifest_path === file)) {
    const name = a.dependency.package.name;
    const patched = a.security_vulnerability?.first_patched_version?.identifier;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-_.]/g, '[-_.]');
    const re = new RegExp(`^(${escaped}(?:\\[[^\\]]*\\])?)==([^\\s;#]+)`, 'im');
    const m = text.match(re);
    if (!patched || !m) {
      skipped.push(`${describe(a)}: not a simple \`==\` pin or no patched version; needs a human`);
      continue;
    }
    if (major(m[2]) !== major(patched)) {
      skipped.push(`${describe(a)}: fix ${patched} is a major upgrade from ${m[2]}; needs a human`);
      continue;
    }
    text = text.replace(re, `$1==${patched}`);
    fixed.push(`${describe(a)} -> ${patched} (deploy of the Cloud Run service is manual)`);
  }
  writeFileSync(file, text);
}

const list = (items) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- none');
const report = [
  '## Nightly security fix',
  '',
  `Open Dependabot alerts read: **${alerts.length}**`,
  '',
  '### Fixed (non-breaking)',
  list(fixed),
  '',
  '### Left for a human',
  list(skipped),
  '',
  '### Command errors',
  list(commandErrors),
  '',
  '_Generated by `.github/workflows/nightly-security-fix.yml`. CI (lint, tests, build, Functions, ledger emulator) runs before this is merged._',
  '',
].join('\n');

writeFileSync(reportPath, report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
console.log(report);
if (commandErrors.length) process.exitCode = 1;
