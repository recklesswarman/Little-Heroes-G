#!/usr/bin/env node
/**
 * Automatically triggers `@dependabot rebase` on open Dependabot PRs targeting
 * `main` when their latest `CI` check failed or their branch lags `main` by
 * more than MAX_BEHIND_COMMITS (default: 20).
 *
 * Guardrails:
 * - Never auto-merges PRs.
 * - Posts at most one `@dependabot rebase` comment per PR head SHA and per
 *   `main` SHA, plus enforces a time-based cooldown window to prevent loops.
 * - Zero external dependencies (uses Node 22 built-in `fetch`).
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEPENDABOT_LOGIN = 'dependabot[bot]';
export const DEFAULT_MAX_BEHIND_COMMITS = 20;
export const DEFAULT_COOLDOWN_HOURS = 6;
export const REBASE_COMMAND = '@dependabot rebase';
export const MARKER_PREFIX = '<!-- dependabot-auto-rebase ';
export const MARKER_SUFFIX = ' -->';

/**
 * Job names defined in `.github/workflows/ci.yml`.
 */
export const CI_CHECK_NAMES = new Set([
  'root-tests',
  'root-lint-build',
  'functions',
  'functions-ledger',
  'test',
  'ledger-emulator',
  'agy-service',
]);

export const FAILURE_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'action_required',
]);

const DEFAULT_API_BASE = 'https://api.github.com';
const MAX_PAGES = 10;

export function buildRebaseCommentBody(headSha, mainSha) {
  return `${REBASE_COMMAND}\n\n${MARKER_PREFIX}head=${headSha} main=${mainSha}${MARKER_SUFFIX}`;
}

export function hasFailingCiCheck(checkRuns) {
  if (!Array.isArray(checkRuns)) return false;
  return checkRuns.some(
    (run) =>
      run &&
      CI_CHECK_NAMES.has(run.name) &&
      run.status === 'completed' &&
      FAILURE_CONCLUSIONS.has(run.conclusion)
  );
}

/**
 * Checks whether a PR already received a rebase comment for the current head
 * SHA, for the current `main` SHA, or within the cooldown window.
 */
export function getRebaseSuppressionReason(
  comments,
  { headSha, mainSha, nowMs = Date.now(), cooldownHours = DEFAULT_COOLDOWN_HOURS }
) {
  if (!Array.isArray(comments) || comments.length === 0) {
    return null;
  }

  const headToken = `head=${headSha}`;
  const mainToken = `main=${mainSha}`;
  const cooldownMs = cooldownHours * 60 * 60 * 1000;

  for (const comment of comments) {
    const body = typeof comment?.body === 'string' ? comment.body : '';
    if (!body.includes(REBASE_COMMAND)) {
      continue;
    }

    if (body.includes(MARKER_PREFIX)) {
      if (body.includes(headToken)) {
        return `already commented for head SHA ${headSha.slice(0, 12)}`;
      }
      if (body.includes(mainToken)) {
        return `already commented for main SHA ${mainSha.slice(0, 12)}`;
      }
    }

    if (cooldownMs > 0 && typeof comment?.created_at === 'string') {
      const createdMs = Date.parse(comment.created_at);
      if (Number.isFinite(createdMs) && nowMs - createdMs < cooldownMs) {
        return `cooldown active (< ${cooldownHours}h since last rebase comment)`;
      }
    }
  }

  return null;
}

export function parseRepository(repo) {
  if (typeof repo !== 'string') {
    throw new Error('GITHUB_REPOSITORY must be set in "owner/repo" format.');
  }
  const parts = repo.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid GITHUB_REPOSITORY value: "${repo}"`);
  }
  const validSegment = /^[A-Za-z0-9_.-]+$/;
  if (!validSegment.test(parts[0]) || !validSegment.test(parts[1])) {
    throw new Error(`Invalid characters in GITHUB_REPOSITORY: "${repo}"`);
  }
  return { owner: parts[0], repo: parts[1] };
}

function createGitHubClient({ token, apiBase = DEFAULT_API_BASE, fetchImpl = fetch }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'little-heroes-dependabot-rebase',
  };

  async function requestJson(apiPath, options = {}) {
    const url = `${apiBase}${apiPath}`;
    const response = await fetchImpl(url, {
      ...options,
      headers: {
        ...headers,
        ...(options.headers || {}),
      },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(
        `GitHub API ${options.method || 'GET'} ${apiPath} failed (${response.status}): ${text.slice(0, 300)}`
      );
    }
    return response.json();
  }

  async function paginateArray(apiPathPrefix) {
    const results = [];
    const sep = apiPathPrefix.includes('?') ? '&' : '?';
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const items = await requestJson(`${apiPathPrefix}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(items) || items.length === 0) {
        break;
      }
      results.push(...items);
      if (items.length < 100) {
        break;
      }
    }
    return results;
  }

  async function listLatestCheckRuns(owner, repo, sha) {
    const allRuns = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const payload = await requestJson(
        `/repos/${owner}/${repo}/commits/${sha}/check-runs?filter=latest&per_page=100&page=${page}`
      );
      const runs = Array.isArray(payload?.check_runs) ? payload.check_runs : [];
      allRuns.push(...runs);
      if (runs.length < 100) {
        break;
      }
    }
    return allRuns;
  }

  return { requestJson, paginateArray, listLatestCheckRuns };
}

export async function runDependabotRebase({
  repository,
  token,
  mainSha = '',
  maxBehindCommits = DEFAULT_MAX_BEHIND_COMMITS,
  cooldownHours = DEFAULT_COOLDOWN_HOURS,
  dryRun = false,
  nowMs = Date.now(),
  apiBase = DEFAULT_API_BASE,
  fetchImpl = fetch,
  log = console.log,
}) {
  if (!token) {
    throw new Error('GITHUB_TOKEN is required.');
  }

  const { owner, repo } = parseRepository(repository);
  const client = createGitHubClient({ token, apiBase, fetchImpl });

  let resolvedMainSha = typeof mainSha === 'string' ? mainSha.trim() : '';
  if (!resolvedMainSha) {
    const refData = await client.requestJson(`/repos/${owner}/${repo}/git/ref/heads/main`);
    resolvedMainSha = refData?.object?.sha || '';
  }
  if (!resolvedMainSha) {
    throw new Error('Unable to resolve main branch SHA.');
  }

  const openPulls = await client.paginateArray(
    `/repos/${owner}/${repo}/pulls?state=open&base=main`
  );
  const dependabotPulls = openPulls.filter(
    (pr) => pr && pr.user?.login === DEPENDABOT_LOGIN && !pr.draft && pr.head?.sha
  );

  const summary = {
    mainSha: resolvedMainSha,
    dryRun,
    inspected: dependabotPulls.length,
    rebased: [],
    skipped: [],
    errors: [],
  };

  for (const pr of dependabotPulls) {
    const prNumber = pr.number;
    const headSha = pr.head.sha;

    try {
      const [checkRuns, compare] = await Promise.all([
        client.listLatestCheckRuns(owner, repo, headSha),
        client.requestJson(
          `/repos/${owner}/${repo}/compare/${resolvedMainSha}...${headSha}`
        ),
      ]);

      const ciFailed = hasFailingCiCheck(checkRuns);
      const behindBy = Number.isFinite(compare?.behind_by) ? compare.behind_by : 0;
      const isStale = behindBy > maxBehindCommits;

      if (!ciFailed && !isStale) {
        summary.skipped.push({
          number: prNumber,
          reason: `healthy (CI passing, ${behindBy} commits behind main)`,
        });
        continue;
      }

      const comments = await client.paginateArray(
        `/repos/${owner}/${repo}/issues/${prNumber}/comments`
      );
      const suppressionReason = getRebaseSuppressionReason(comments, {
        headSha,
        mainSha: resolvedMainSha,
        nowMs,
        cooldownHours,
      });

      if (suppressionReason) {
        summary.skipped.push({ number: prNumber, reason: suppressionReason });
        continue;
      }

      const triggers = [];
      if (ciFailed) triggers.push('failing CI check');
      if (isStale) triggers.push(`${behindBy} commits behind main (> ${maxBehindCommits})`);
      const triggerSummary = triggers.join(' and ');

      if (!dryRun) {
        await client.requestJson(`/repos/${owner}/${repo}/issues/${prNumber}/comments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: buildRebaseCommentBody(headSha, resolvedMainSha),
          }),
        });
      }

      summary.rebased.push({
        number: prNumber,
        headSha,
        behindBy,
        ciFailed,
        reason: triggerSummary,
      });
      log(
        `${dryRun ? '[dry-run] Would comment' : 'Commented'} "@dependabot rebase" on PR #${prNumber} (${triggerSummary}).`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      summary.errors.push({ number: prNumber, error: message });
      log(`Error processing PR #${prNumber}: ${message}`);
    }
  }

  log(
    `Dependabot rebase sweep complete (main=${resolvedMainSha.slice(0, 12)}, dryRun=${dryRun}): inspected=${summary.inspected}, rebased=${summary.rebased.length}, skipped=${summary.skipped.length}, errors=${summary.errors.length}.`
  );

  return summary;
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const maxBehindRaw = Number.parseInt(
    process.env.MAX_BEHIND_COMMITS || String(DEFAULT_MAX_BEHIND_COMMITS),
    10
  );
  const cooldownRaw = Number.parseFloat(
    process.env.REBASE_COOLDOWN_HOURS || String(DEFAULT_COOLDOWN_HOURS)
  );

  runDependabotRebase({
    repository: process.env.GITHUB_REPOSITORY,
    token: process.env.GITHUB_TOKEN,
    mainSha: process.env.MAIN_SHA || '',
    maxBehindCommits: Number.isFinite(maxBehindRaw) ? maxBehindRaw : DEFAULT_MAX_BEHIND_COMMITS,
    cooldownHours: Number.isFinite(cooldownRaw) ? cooldownRaw : DEFAULT_COOLDOWN_HOURS,
    dryRun: process.env.DRY_RUN === 'true',
  })
    .then((summary) => {
      if (summary.errors.length > 0) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
