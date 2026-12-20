#!/usr/bin/env node
// Nightly security remediation (run by .github/workflows/nightly-security-fix.yml).
//
// Reads the repository's open Dependabot alerts (JSON from the REST API, path in argv[2])
// and fixes what can be fixed without a breaking (semver-major) change:
//   * direct npm dependencies are raised to ^<first patched version> when that stays in
//     the same major as the declared range;
//   * transitive npm dependencies are refreshed with `npm update <pkg>` inside the
//     existing ranges, then `npm audit fix` (never --force) picks up anything else;
//   * pip requirements (`name==x.y.z`, `name>=x.y.z`, or unpinned `name`) move to the
//     first patched version (preserving extras and inline comments) when the major
//     version is unchanged, falling back to `pip-audit --format json` when Dependabot
//     alerts are unavailable or empty and verifying edits with `pip-audit`.
// Everything runs with --package-lock-only --ignore-scripts, so no install scripts run.
// Anything it cannot fix safely is listed in the summary for a human.
//
// Writes a Markdown report to $GITHUB_STEP_SUMMARY (when set) and to argv[3]
// (default: security-fix-report.md), used as the pull request body. Optional argv[4]
// accepts a JSON map of `pip-audit --format json` reports (`{ "<file>": <report> }`)
// used as a fallback when Dependabot alerts are unavailable.
//
// Run locally:  gh api --paginate "repos/OWNER/REPO/dependabot/alerts?state=open&per_page=100" > alerts.json
//               node .github/scripts/security-remediate.mjs alerts.json

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NPM_DIRS = ['.', 'functions', 'functions-ledger', 'cloudflare-worker'];
export const PIP_FILES = ['little-heroes-agy-service/requirements.txt', 'scratch/requirements-test.txt'];
const NPM_FLAGS = ['--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'];

export function loadAlerts(path) {
  if (!path || !existsSync(path)) return [];
  const text = readFileSync(path, 'utf8').trim();
  if (!text) return [];
  // `gh api --paginate` concatenates one JSON array per page: "[...][...]".
  const parsed = JSON.parse(`[${text.replace(/\]\s*\[/g, '],[')}]`).flat();
  return parsed.filter((a) => a && a.state === 'open');
}

function run(cwd, args) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  console.log(`$ (${cwd}) npm ${args.join(' ')}`);
  execFileSync(npmCmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
}

// An `npm audit --json` report, or null when npm audit did not produce one. A registry or
// network failure still prints JSON (`{"error": ...}`) and exits non-zero, so a report only
// counts when it carries the `vulnerabilities` map npm writes after a successful audit.
export function parseAudit(out) {
  try {
    const report = JSON.parse(out);
    return report && typeof report === 'object' && report.vulnerabilities && typeof report.vulnerabilities === 'object'
      ? report
      : null;
  } catch {
    return null;
  }
}

function audit(cwd) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let out;
  try {
    out = execFileSync(npmCmd, ['audit', '--json', '--package-lock-only'], { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  } catch (err) {
    out = err.stdout; // npm audit exits 1 when it finds vulnerabilities
  }
  return parseAudit(out);
}

// Number of vulnerabilities in a report; -1 when unknown (then `npm audit fix` is left to try).
export function auditCountOf(report) {
  const v = report?.metadata?.vulnerabilities;
  if (!v || typeof v !== 'object') return -1;
  return Object.values(v).reduce((n, c) => n + (Number(c) || 0), 0) - (Number(v.total) || 0);
}

// GHSA ids a report still lists, each with the vulnerable package and the lockfile paths of its
// vulnerable copies (null when there is no report, so nothing is claimed as verified).
export function remainingAdvisoriesOf(report) {
  if (!report?.vulnerabilities) return null;
  const left = new Map();
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    for (const via of vuln.via || []) {
      const id = via && typeof via === 'object' && String(via.url || '').match(/GHSA-[\w-]+/i)?.[0];
      if (id) left.set(id.toUpperCase(), { name, nodes: vuln.nodes || [], effects: vuln.effects || [] });
    }
  }
  return left;
}

// Lockfile path that `require(name)` from the package at `from` resolves to (Node's lookup:
// its own node_modules first, then each parent's), or null.
function resolveIn(pkgs, from, name) {
  let base = from;
  for (;;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (pkgs[candidate]) return candidate;
    if (!base) return null;
    const i = base.lastIndexOf('/node_modules/');
    base = i >= 0 ? base.slice(0, i) : '';
  }
}

// Packages in a parsed package-lock.json that pull in one of the vulnerable copies of `name`
// (`nodes`, as npm audit lists them). npm audit leaves `effects` empty when no dependent is
// itself flagged, so the report would otherwise not say where the copy comes from. Without
// `nodes`, every package that declares `name` counts.
export function dependentsOf(lock, name, nodes = []) {
  const pkgs = lock?.packages || {};
  const targets = new Set(nodes);
  const out = new Set();
  for (const [path, meta] of Object.entries(pkgs)) {
    if (!path || !meta) continue;
    const declared = { ...meta.dependencies, ...meta.optionalDependencies, ...meta.peerDependencies };
    if (!(name in declared)) continue;
    if (targets.size && !targets.has(resolveIn(pkgs, path, name))) continue;
    out.add(path.replace(/^.*node_modules\//, ''));
  }
  return [...out];
}

function describe(a) {
  const adv = a.security_advisory || {};
  const ref = typeof a.number === 'number' ? `#${a.number}` : (a.number ? `[${a.number}]` : 'pip-audit');
  return `${ref} ${a.dependency.package.name} (${adv.severity || '?'}) ${adv.ghsa_id || ''} in \`${a.dependency.manifest_path}\``;
}

// Sorts attempted fixes into fixed / left for a human by what npm audit reports after them.
// `left` is remainingAdvisoriesOf(report) (null: npm audit did not run, so nothing is verified).
export function verifyAttempts(attempted, left, lock) {
  const fixed = [];
  const skipped = [];
  for (const { a, note } of attempted) {
    const ghsa = String(a.security_advisory?.ghsa_id || '').toUpperCase();
    const name = a.dependency.package.name;
    if (!left) {
      skipped.push(`${describe(a)}: tried a non-breaking fix${note}, but \`npm audit\` did not run, so it is unverified; check by hand`);
      continue;
    }
    // No GHSA id to match on: treat any remaining advisory for the same package as this one.
    const hit = ghsa ? left.get(ghsa) : [...left.values()].find((v) => v.name === name);
    if (!hit) {
      fixed.push(`${describe(a)}${note}`);
      continue;
    }
    const effects = hit.effects.length ? hit.effects : dependentsOf(lock, hit.name, hit.nodes);
    const via = effects.length ? `; pulled in by ${effects.map((e) => `\`${e}\``).join(', ')}` : '';
    skipped.push(`${describe(a)}: still vulnerable after a non-breaking refresh${via}; waits for an upstream release or a breaking upgrade`);
  }
  return { fixed, skipped };
}

function readLock(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  } catch {
    return null;
  }
}

function major(version) {
  const m = String(version).match(/(\d+)/);
  return m ? Number(m[1]) : NaN;
}

function normalizePipName(name) {
  return String(name || '').toLowerCase().replace(/[-_.]+/g, '-');
}

function parseVersionParts(version) {
  const m = String(version || '').match(/\d+(?:\.\d+)*/);
  return m ? m[0].split('.').map(Number) : [];
}

export function compareVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

// A `pip-audit --format json` report, or null when pip-audit did not produce one.
export function parsePipAudit(out) {
  const report = typeof out === 'string'
    ? (() => { try { return JSON.parse(out); } catch { return null; } })()
    : out;
  return report && typeof report === 'object' && Array.isArray(report.dependencies)
    ? report
    : null;
}

function pipAudit(file) {
  const cmd = process.env.PIP_AUDIT_BIN || 'pip-audit';
  let out;
  try {
    out = execFileSync(cmd, ['-r', file, '--format', 'json', '--progress-spinner', 'off', '--desc', 'off'], {
      encoding: 'utf8',
    });
  } catch (err) {
    out = err.stdout; // pip-audit exits 1 when it finds vulnerabilities
  }
  return parsePipAudit(out);
}

// Converts a parsed `pip-audit --format json` report into Dependabot-alert-shaped objects
// for `manifestPath`. Filters fix_versions to versions strictly greater than `dep.version`,
// sorts ascending, and prefers the lowest same-major fix version when multiple exist.
export function pipAuditAlertsFrom(report, manifestPath) {
  const parsed = parsePipAudit(report);
  if (!parsed) return [];
  const alerts = [];
  for (const dep of parsed.dependencies) {
    if (!dep?.name || !Array.isArray(dep.vulns) || !dep.vulns.length) continue;
    for (const vuln of dep.vulns) {
      if (!vuln) continue;
      const rawFixes = Array.isArray(vuln.fix_versions) ? vuln.fix_versions.filter(Boolean) : [];
      const fixes = (dep.version != null
        ? rawFixes.filter((v) => compareVersions(v, dep.version) > 0)
        : [...rawFixes]
      ).sort(compareVersions);
      const sameMajor = dep.version != null
        ? fixes.find((v) => major(v) === major(dep.version))
        : null;
      const firstPatched = sameMajor || fixes[0] || null;
      const aliases = Array.isArray(vuln.aliases) ? vuln.aliases.filter(Boolean) : [];
      const ghsa = [vuln.id, ...aliases].find((id) => /^GHSA-/i.test(String(id || ''))) || '';
      alerts.push({
        number: null,
        state: 'open',
        source: 'pip-audit',
        dependency: {
          package: { name: dep.name, ecosystem: 'pip' },
          manifest_path: manifestPath,
        },
        security_advisory: {
          ghsa_id: ghsa || vuln.id || '',
          pip_audit_id: vuln.id || '',
          aliases,
          severity: vuln.severity || 'pip-audit',
        },
        security_vulnerability: {
          current_version: dep.version || undefined,
          first_patched_version: firstPatched ? { identifier: String(firstPatched) } : null,
        },
      });
    }
  }
  return alerts;
}

export function loadPipAuditAlerts(path) {
  if (!path || !existsSync(path)) return [];
  const text = readFileSync(path, 'utf8').trim();
  if (!text) return [];
  try {
    const reports = JSON.parse(text);
    if (!reports || typeof reports !== 'object') return [];
    const alerts = [];
    for (const [manifestPath, report] of Object.entries(reports)) {
      alerts.push(...pipAuditAlertsFrom(report, manifestPath));
    }
    return alerts;
  } catch {
    return [];
  }
}

// Remaining advisories from a `pip-audit --format json` report keyed by uppercase advisory ID
// and aliases (null when pip-audit did not run, so nothing is claimed as verified).
export function remainingPipAdvisoriesOf(report) {
  if (!report || !Array.isArray(report.dependencies)) return null;
  const left = new Map();
  for (const dep of report.dependencies) {
    if (!dep || !Array.isArray(dep.vulns)) continue;
    for (const vuln of dep.vulns) {
      const entry = {
        name: dep.name,
        normalizedName: normalizePipName(dep.name),
        version: dep.version,
        id: vuln.id || '',
      };
      const ids = [vuln.id, ...(Array.isArray(vuln.aliases) ? vuln.aliases : [])].filter(Boolean);
      for (const id of ids) {
        left.set(String(id).toUpperCase(), entry);
      }
      if (!ids.length) {
        left.set(`PKG:${entry.normalizedName}`, entry);
      }
    }
  }
  return left;
}

// Patches a single exact `==` pin, `>=` lower bound, or unpinned package line in a requirements
// file, preserving extras (e.g. `uvicorn[standard]`), inline comments, and PEP 503 name
// normalization, while skipping major upgrades and avoiding downgrades.
export function patchPipRequirement(text, name, patched, options = {}) {
  if (!patched || Number.isNaN(major(patched))) return { status: 'no-patch', text, changed: false };
  const escaped = String(name)
    .split(/[-_.]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[-_.]+');
  const re = new RegExp(
    `^([ \\t]*${escaped}(?:\\[[^\\]]*\\])?)(?:[ \\t]*(==|>=)[ \\t]*([^\\s,;#]+)([^\\r\\n]*)|([ \\t]*(?:;[^#\\r\\n]*)?(?:#[^\\r\\n]*)?))(\\r?)$`,
    'im',
  );
  const m = text.match(re);
  if (!m) return { status: 'unmatched', text, changed: false };
  const [, prefix, op, currentVer, pinnedRest, unpinnedRest, cr] = m;
  const baselineVer = currentVer || options.currentVersion;
  if (baselineVer && major(baselineVer) !== major(patched)) {
    return { status: 'major-upgrade', currentVersion: baselineVer, op: op || '>=', patched, text, changed: false };
  }
  if (currentVer && compareVersions(currentVer, patched) >= 0) {
    return { status: 'patched', currentVersion: currentVer, op, patched: currentVer, text, changed: false };
  }
  if (op === '==' || op === '>=') {
    const updated = text.replace(re, `${prefix}${op}${patched}${pinnedRest}${cr}`);
    return { status: 'patched', currentVersion: currentVer, op, patched, text: updated, changed: updated !== text };
  }
  const suffix = unpinnedRest && unpinnedRest.trim() ? unpinnedRest : '';
  const updated = text.replace(re, `${prefix}>=${patched}${suffix}${cr}`);
  return { status: 'patched', currentVersion: baselineVer, op: '>=', patched, text: updated, changed: updated !== text };
}

// Applies non-breaking pip fixes to a requirements.txt string without running live pip-audit.
export function patchPipRequirements(initialText, pipAlerts) {
  let text = initialText;
  const fixed = [];
  const skipped = [];
  for (const a of pipAlerts) {
    const name = a.dependency.package.name;
    const patched = a.security_vulnerability?.first_patched_version?.identifier || null;
    const res = patchPipRequirement(text, name, patched, {
      currentVersion: a.security_vulnerability?.current_version,
    });
    if (res.status === 'no-patch') {
      skipped.push(`${describe(a)}: no patched version published yet`);
      continue;
    }
    if (res.status === 'unmatched') {
      skipped.push(`${describe(a)}: not a supported pin (\`==\`, \`>=\`, or unpinned) in manifest; needs a human`);
      continue;
    }
    if (res.status === 'major-upgrade') {
      skipped.push(`${describe(a)}: fix ${patched} is a major upgrade from ${res.currentVersion}; needs a human`);
      continue;
    }
    if (!res.changed) continue;
    text = res.text;
    fixed.push(`${describe(a)} -> ${res.op}${res.patched}`);
  }
  return { text, fixed, skipped };
}

// Sorts attempted Python fixes into fixed / left for a human by what pip-audit reports after them.
export function verifyPipAttempts(attempted, left) {
  const fixed = [];
  const skipped = [];
  for (const { a, note } of attempted) {
    const adv = a.security_advisory || {};
    const ghsa = String(adv.ghsa_id || '').toUpperCase();
    const cve = String(adv.cve_id || '').toUpperCase();
    const pipId = String(adv.pip_audit_id || '').toUpperCase();
    const aliases = Array.isArray(adv.aliases) ? adv.aliases.map((id) => String(id || '').toUpperCase()) : [];
    const identifiers = Array.isArray(adv.identifiers)
      ? adv.identifiers.map((entry) => String(entry?.value || '').toUpperCase())
      : [];
    const normName = normalizePipName(a.dependency.package.name);
    if (!left) {
      skipped.push(`${describe(a)}: tried a non-breaking fix${note}, but \`pip-audit\` did not run, so it is unverified; check by hand`);
      continue;
    }
    const ids = [ghsa, cve, pipId, ...aliases, ...identifiers].filter(Boolean);
    const hit = ids.length
      ? ids.map((id) => left.get(id)).find(Boolean)
      : [...left.values()].find((v) => v.normalizedName === normName);
    if (!hit) {
      fixed.push(`${describe(a)}${note}`);
    } else {
      skipped.push(`${describe(a)}: still vulnerable after a non-breaking bump; waits for an upstream release or a breaking upgrade`);
    }
  }
  return { fixed, skipped };
}

// Patches a Python requirements manifest from Dependabot alerts, or falls back to `pip-audit`
// JSON output when no Dependabot alerts exist for the manifest, then reruns `pip-audit` to
// verify any applied edits.
export function remediatePipManifest({
  file,
  text,
  alerts = [],
  runPipAudit = pipAudit,
  writeManifest = writeFileSync,
}) {
  const fixed = [];
  const skipped = [];
  let currentText = text;
  let mine = alerts.filter((x) => x.dependency?.package?.ecosystem === 'pip' && x.dependency?.manifest_path === file);

  if (!mine.length) {
    const fallbackReport = runPipAudit(file);
    if (!fallbackReport) {
      skipped.push(`\`${file}\`: \`pip-audit\` did not run, so Python dependencies could not be audited; check by hand`);
      return { text: currentText, changed: false, fixed, skipped };
    }
    mine = pipAuditAlertsFrom(fallbackReport, file);
  }

  const attempted = [];
  for (const a of mine) {
    const name = a.dependency.package.name;
    const patched = a.security_vulnerability?.first_patched_version?.identifier || null;
    const res = patchPipRequirement(currentText, name, patched, {
      currentVersion: a.security_vulnerability?.current_version,
    });
    if (res.status === 'no-patch') {
      skipped.push(`${describe(a)}: no patched version published yet`);
      continue;
    }
    if (res.status === 'unmatched') {
      skipped.push(`${describe(a)}: not a supported pin (\`==\`, \`>=\`, or unpinned) in manifest; needs a human`);
      continue;
    }
    if (res.status === 'major-upgrade') {
      skipped.push(`${describe(a)}: fix ${patched} is a major upgrade from ${res.currentVersion}; needs a human`);
      continue;
    }
    currentText = res.text;
    attempted.push({ a, note: ` -> ${res.patched}` });
  }

  const changed = currentText !== text;
  if (changed) {
    writeManifest(file, currentText);
  }

  if (attempted.length) {
    const verifyReport = runPipAudit(file);
    const result = verifyPipAttempts(attempted, remainingPipAdvisoriesOf(verifyReport));
    fixed.push(...result.fixed);
    skipped.push(...result.skipped);
  }

  return { text: currentText, changed, fixed, skipped };
}

function lockPath(dir) {
  return dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`;
}

function manifestPaths(dir) {
  return [lockPath(dir), dir === '.' ? 'package.json' : `${dir}/package.json`];
}

// Alerts no step below looks at (a manifest outside NPM_DIRS / PIP_FILES, or a package root
// without a lockfile), so the report never silently drops one.
export function unhandledAlerts(alerts, handledManifests) {
  return alerts.filter((a) => !handledManifests.has(a.dependency?.manifest_path));
}

export function main(alertsPath, reportPath, pipAuditPath) {
  const dependabotAlerts = loadAlerts(alertsPath);
  const pipAuditAlerts = loadPipAuditAlerts(pipAuditPath);
  const alerts = [...dependabotAlerts, ...pipAuditAlerts];
  const fixed = [];
  const skipped = [];
  const commandErrors = [];
  const handled = new Set();

  for (const dir of NPM_DIRS) {
    if (!existsSync(join(dir, 'package-lock.json')) || !existsSync(join(dir, 'package.json'))) continue;
    for (const m of manifestPaths(dir)) handled.add(m);
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const deps = manifest.dependencies || {};
    const devDeps = manifest.devDependencies || {};
    const mine = alerts.filter((a) => a.dependency.package.ecosystem === 'npm' && manifestPaths(dir).includes(a.dependency.manifest_path));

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
    if (auditCountOf(audit(dir)) !== 0) {
      try {
        run(dir, ['audit', 'fix', '--package-lock-only', '--ignore-scripts', '--no-fund']);
      } catch {
        skipped.push(`\`${dir}\`: \`npm audit\` still reports issues that need a breaking upgrade (see the job log)`);
      }
    }

    // Only claim a fix once npm audit no longer reports the alert's advisory for this lockfile.
    if (attempted.length) {
      const result = verifyAttempts(attempted, remainingAdvisoriesOf(audit(dir)), readLock(dir));
      fixed.push(...result.fixed);
      skipped.push(...result.skipped);
    }
  }

  for (const file of PIP_FILES) {
    if (!existsSync(file)) continue;
    handled.add(file);
    const original = readFileSync(file, 'utf8');
    if (pipAuditPath) {
      const pipAlerts = alerts.filter((x) => x.dependency?.package?.ecosystem === 'pip' && x.dependency?.manifest_path === file);
      const result = patchPipRequirements(original, pipAlerts);
      fixed.push(...result.fixed);
      skipped.push(...result.skipped);
      if (result.text !== original) writeFileSync(file, result.text);
    } else {
      const result = remediatePipManifest({ file, text: original, alerts });
      fixed.push(...result.fixed);
      skipped.push(...result.skipped);
    }
  }

  for (const a of unhandledAlerts(alerts, handled)) {
    skipped.push(`${describe(a)}: not in a package root this script fixes (or the root has no lockfile); needs a human`);
  }

  const list = (items) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- none');
  const reportLines = [
    '## Nightly security fix',
    '',
    `Open Dependabot alerts read: **${dependabotAlerts.length}**`,
  ];
  if (pipAuditAlerts.length) {
    reportLines.push(`Fallback pip-audit advisories read: **${pipAuditAlerts.length}**`);
  }
  const report = [
    ...reportLines,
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
  return { fixed, skipped, commandErrors };
}

// Run only when executed directly, so tests can import the decision helpers.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv[3] || 'security-fix-report.md', process.argv[4]);
}
