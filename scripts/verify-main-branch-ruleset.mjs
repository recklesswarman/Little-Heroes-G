#!/usr/bin/env node
/**
 * Read-only drift check comparing the checked-in main branch ruleset
 * (`.github/rulesets/main-merge-queue.json`) against live GitHub repository
 * rulesets (`GET /repos/{owner}/{repo}/rulesets`) and effective branch rules
 * (`GET /repos/{owner}/{repo}/rules/branches/main`).
 *
 * Uses only read-only GET requests and never mutates repository settings.
 *
 * Usage:
 *   GITHUB_TOKEN="$(gh auth token)" node scripts/verify-main-branch-ruleset.mjs [owner/repo]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO = 'recklesswarman/Little-Heroes-G';
const DEFAULT_BRANCH = 'main';
const DEFAULT_RULESET_PATH = path.resolve(__dirname, '..', '.github', 'rulesets', 'main-merge-queue.json');
const API_VERSION = '2022-11-28';
const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

export function parseNextLink(linkHeader) {
  if (!linkHeader || typeof linkHeader !== 'string') return null;
  for (const part of linkHeader.split(',')) {
    const sections = part.split(';');
    if (sections.length < 2) continue;
    const isNext = sections.slice(1).some((section) => section.trim() === 'rel="next"');
    if (!isNext) continue;
    const urlPart = sections[0].trim();
    if (urlPart.startsWith('<') && urlPart.endsWith('>')) {
      return urlPart.slice(1, -1);
    }
  }
  return null;
}

export function loadExpectedRuleset(rulesetPath = DEFAULT_RULESET_PATH) {
  const raw = fs.readFileSync(rulesetPath, 'utf8');
  return JSON.parse(raw);
}

async function githubGet(fetchImpl, url, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': 'little-heroes-verify-main-ruleset',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetchImpl(url, { method: 'GET', headers });
  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    throw new Error(
      `GitHub API GET ${url} failed (${response.status}): ${bodyText.slice(0, 300)}`
    );
  }

  const data = await response.json();
  return { status: response.status, data, headers: response.headers };
}

async function fetchPaginatedList(fetchImpl, initialUrl, token) {
  const items = [];
  let nextUrl = initialUrl;
  while (nextUrl) {
    const { data, headers } = await githubGet(fetchImpl, nextUrl, token);
    if (Array.isArray(data)) {
      items.push(...data);
    }
    const linkHeader = headers && typeof headers.get === 'function' ? headers.get('link') : null;
    nextUrl = parseNextLink(linkHeader);
  }
  return items;
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return [...value].filter((item) => typeof item === 'string').sort();
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function extractCheckContexts(rule) {
  const list = rule?.parameters?.required_status_checks;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => entry?.context)
    .filter((ctx) => typeof ctx === 'string' && ctx.length > 0)
    .sort();
}

function validateRulesList(rules, expectedRuleset, sourceLabel, mismatches) {
  const list = Array.isArray(rules) ? rules : [];
  const expectedRules = Array.isArray(expectedRuleset.rules) ? expectedRuleset.rules : [];

  for (const expectedRule of expectedRules) {
    const matchingRules = list.filter((rule) => rule?.type === expectedRule.type);
    if (matchingRules.length === 0) {
      mismatches.push(
        `${sourceLabel}: missing required rule "${expectedRule.type}"`
      );
      continue;
    }

    if (expectedRule.type === 'pull_request') {
      const expectedParams = expectedRule.parameters || {};
      const exactMatch = matchingRules.some((actualRule) => {
        const actualParams = actualRule?.parameters || {};
        return Object.entries(expectedParams).every(
          ([key, expectedVal]) => actualParams[key] === expectedVal
        );
      });
      if (!exactMatch) {
        const actualSummary = matchingRules.map((r) => r.parameters || {});
        mismatches.push(
          `${sourceLabel}: pull_request rule parameters mismatch (expected ${JSON.stringify(expectedParams)}, got ${JSON.stringify(actualSummary)})`
        );
      }
      continue;
    }

    if (expectedRule.type === 'required_status_checks') {
      const expectedParams = expectedRule.parameters || {};
      const expectedStrict = expectedParams.strict_required_status_checks_policy;
      const expectedDoNotEnforceOnCreate = expectedParams.do_not_enforce_on_create;
      const expectedContexts = extractCheckContexts(expectedRule);

      const exactMatch = matchingRules.some((actualRule) => {
        const actualParams = actualRule?.parameters || {};
        if (
          expectedStrict !== undefined &&
          actualParams.strict_required_status_checks_policy !== expectedStrict
        ) {
          return false;
        }
        if (
          expectedDoNotEnforceOnCreate !== undefined &&
          actualParams.do_not_enforce_on_create !== undefined &&
          actualParams.do_not_enforce_on_create !== expectedDoNotEnforceOnCreate
        ) {
          return false;
        }
        const actualContexts = extractCheckContexts(actualRule);
        return arraysEqual(actualContexts, expectedContexts);
      });

      if (!exactMatch) {
        const actualSummary = matchingRules.map((r) => ({
          strict_required_status_checks_policy: r?.parameters?.strict_required_status_checks_policy,
          do_not_enforce_on_create: r?.parameters?.do_not_enforce_on_create,
          contexts: extractCheckContexts(r),
        }));
        mismatches.push(
          `${sourceLabel}: required_status_checks rule mismatch (expected strict=${expectedStrict}, do_not_enforce_on_create=${expectedDoNotEnforceOnCreate}, contexts=${JSON.stringify(expectedContexts)}; got ${JSON.stringify(actualSummary)})`
        );
      }
    }
  }
}

export function evaluateMainBranchRuleset({
  expectedRuleset,
  branchRules = [],
  rulesets = [],
  rulesetDetailsById = {},
}) {
  const mismatches = [];
  const warnings = [];
  const expectedName = expectedRuleset.name;
  const expectedTarget = expectedRuleset.target;
  const expectedEnforcement = expectedRuleset.enforcement;
  const expectedInclude = normalizeStringArray(expectedRuleset.conditions?.ref_name?.include);
  const expectedExclude = normalizeStringArray(expectedRuleset.conditions?.ref_name?.exclude);
  const expectedBypassActors = Array.isArray(expectedRuleset.bypass_actors)
    ? expectedRuleset.bypass_actors
    : [];

  const getFullRuleset = (summary) => {
    if (!summary) return null;
    const detail = summary.id !== undefined ? rulesetDetailsById[summary.id] : null;
    return detail ? { ...summary, ...detail } : summary;
  };

  // 1. Validate effective branch rules from GET /repos/{owner}/{repo}/rules/branches/main
  validateRulesList(branchRules, expectedRuleset, 'rules/branches/main', mismatches);

  // 2. Validate the "Protect main" ruleset from GET /repos/{owner}/{repo}/rulesets
  const matchingSummaries = (Array.isArray(rulesets) ? rulesets : []).filter(
    (rs) => rs?.name === expectedName
  );

  if (matchingSummaries.length === 0) {
    mismatches.push(
      `rulesets: missing ruleset "${expectedName}" (found: ${JSON.stringify((rulesets || []).map((rs) => ({ id: rs.id, name: rs.name, enforcement: rs.enforcement })))})`
    );
  } else {
    if (matchingSummaries.length > 1) {
      mismatches.push(
        `rulesets: expected a single "${expectedName}" ruleset, found ${matchingSummaries.length} (ids: ${matchingSummaries.map((rs) => rs.id).join(', ')})`
      );
    }

    const primary = getFullRuleset(matchingSummaries[0]);
    const label = `ruleset "${expectedName}"${primary.id !== undefined ? ` (#${primary.id})` : ''}`;

    if (primary.target !== expectedTarget) {
      mismatches.push(
        `${label}: target mismatch (expected "${expectedTarget}", got ${JSON.stringify(primary.target)})`
      );
    }
    if (primary.enforcement !== expectedEnforcement) {
      mismatches.push(
        `${label}: enforcement mismatch (expected "${expectedEnforcement}", got ${JSON.stringify(primary.enforcement)})`
      );
    }

    const actualBypassActors = Array.isArray(primary.bypass_actors) ? primary.bypass_actors : null;
    if (actualBypassActors === null) {
      // GitHub only returns bypass_actors to callers with write access to the
      // ruleset, which the read-only CI GITHUB_TOKEN never has.
      warnings.push(
        `${label}: bypass_actors not visible to this token; run locally with an admin token to verify them`
      );
    } else if (actualBypassActors.length !== expectedBypassActors.length) {
      mismatches.push(
        `${label}: bypass_actors mismatch (expected ${JSON.stringify(expectedBypassActors)}, got ${JSON.stringify(actualBypassActors)})`
      );
    }

    const actualRefName = primary.conditions?.ref_name;
    if (!actualRefName) {
      mismatches.push(`${label}: conditions.ref_name missing from GitHub ruleset response`);
    } else {
      const actualInclude = normalizeStringArray(actualRefName.include);
      const actualExclude = normalizeStringArray(actualRefName.exclude);
      if (!arraysEqual(actualInclude, expectedInclude)) {
        mismatches.push(
          `${label}: conditions.ref_name.include mismatch (expected ${JSON.stringify(expectedInclude)}, got ${JSON.stringify(actualInclude)})`
        );
      }
      if (!arraysEqual(actualExclude, expectedExclude)) {
        mismatches.push(
          `${label}: conditions.ref_name.exclude mismatch (expected ${JSON.stringify(expectedExclude)}, got ${JSON.stringify(actualExclude)})`
        );
      }
    }

    validateRulesList(primary.rules, expectedRuleset, label, mismatches);
  }

  // 3. Ensure no unused zero-target "lock" ruleset remains
  const lockSummaries = (Array.isArray(rulesets) ? rulesets : []).filter(
    (rs) => rs?.name === 'lock'
  );
  for (const lockSummary of lockSummaries) {
    const fullLock = getFullRuleset(lockSummary);
    const includeList = fullLock?.conditions?.ref_name?.include;
    if (!Array.isArray(includeList) || includeList.length === 0) {
      mismatches.push(
        `rulesets: unused zero-target "lock" ruleset #${lockSummary.id ?? 'unknown'} still exists (conditions.ref_name.include is empty)`
      );
    }
  }

  const activeBranchRuleTypes = (Array.isArray(branchRules) ? branchRules : [])
    .map((r) => r?.type)
    .filter(Boolean);

  return {
    ok: mismatches.length === 0,
    mismatches,
    warnings,
    summary: {
      expectedName,
      activeBranchRuleTypes,
      rulesetCount: Array.isArray(rulesets) ? rulesets.length : 0,
      lockRulesetIds: lockSummaries.map((rs) => rs.id),
    },
  };
}

function needsRulesetDetail(ruleset) {
  return (
    !ruleset ||
    ruleset.conditions === undefined ||
    ruleset.bypass_actors === undefined ||
    ruleset.rules === undefined
  );
}

export async function verifyMainBranchRuleset({
  owner,
  repo,
  token = '',
  branch = DEFAULT_BRANCH,
  rulesetPath = DEFAULT_RULESET_PATH,
  apiBaseUrl = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  if (!REPO_SEGMENT_RE.test(owner) || !REPO_SEGMENT_RE.test(repo)) {
    throw new Error(`Invalid repository identifier: ${owner}/${repo}`);
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is required.');
  }

  const expectedRuleset = loadExpectedRuleset(rulesetPath);
  const baseUrl = apiBaseUrl.replace(/\/+$/, '');

  const branchRulesUrl = `${baseUrl}/repos/${owner}/${repo}/rules/branches/${encodeURIComponent(branch)}`;
  const rulesetsUrl = `${baseUrl}/repos/${owner}/${repo}/rulesets?per_page=100`;

  const [{ data: branchRules }, rulesets] = await Promise.all([
    githubGet(fetchImpl, branchRulesUrl, token),
    fetchPaginatedList(fetchImpl, rulesetsUrl, token),
  ]);

  const rulesetDetailsById = {};
  const rulesetsToInspect = (Array.isArray(rulesets) ? rulesets : []).filter(
    (rs) => (rs?.name === expectedRuleset.name || rs?.name === 'lock') && rs?.id !== undefined
  );

  for (const rs of rulesetsToInspect) {
    if (needsRulesetDetail(rs)) {
      const detailUrl = `${baseUrl}/repos/${owner}/${repo}/rulesets/${encodeURIComponent(String(rs.id))}`;
      const { data: detail } = await githubGet(fetchImpl, detailUrl, token);
      rulesetDetailsById[rs.id] = detail;
    }
  }

  const evaluation = evaluateMainBranchRuleset({
    expectedRuleset,
    branchRules,
    rulesets,
    rulesetDetailsById,
  });

  for (const warning of evaluation.warnings) {
    logger.log(`::warning::${warning}`);
  }

  if (evaluation.ok) {
    logger.log(
      `OK: ${owner}/${repo} branch "${branch}" matches ${path.relative(process.cwd(), rulesetPath) || rulesetPath} ("${expectedRuleset.name}" active; rules: ${evaluation.summary.activeBranchRuleTypes.join(', ')}).`
    );
  } else {
    logger.error(
      `DRIFT DETECTED: live GitHub ruleset state on ${owner}/${repo} (${branch}) does not match .github/rulesets/main-merge-queue.json:`
    );
    for (const mismatch of evaluation.mismatches) {
      logger.error(`  - ${mismatch}`);
    }
    logger.error(
      `To remediate with repository admin credentials, run:\n  ./scripts/apply-main-merge-queue-ruleset.sh ${owner}/${repo}`
    );
  }

  return {
    ...evaluation,
    expectedRuleset,
    branchRules,
    rulesets,
  };
}

async function main() {
  const repoArg = (process.argv[2] || process.env.GITHUB_REPOSITORY || DEFAULT_REPO).trim();
  const [owner, repo, ...extra] = repoArg.split('/');
  if (!owner || !repo || extra.length > 0) {
    throw new Error(
      `Invalid repository "${repoArg}". Expected "owner/repo" (for example: ${DEFAULT_REPO}).`
    );
  }

  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (!token) {
    throw new Error(
      'GITHUB_TOKEN (or GH_TOKEN) is required to query GitHub rulesets. Run with GITHUB_TOKEN="$(gh auth token)" node scripts/verify-main-branch-ruleset.mjs'
    );
  }

  const branch = (process.env.RULESET_BRANCH || DEFAULT_BRANCH).trim();
  const result = await verifyMainBranchRuleset({
    owner,
    repo,
    token,
    branch,
  });

  if (!result.ok) {
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
