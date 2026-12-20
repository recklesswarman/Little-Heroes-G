#!/usr/bin/env node
/**
 * Inspects open pull requests targeting the mainline branch for commit lag and
 * merge conflicts, and applies/removes triage labels (`needs-rebase`,
 * `has-conflicts`) using only GitHub REST API read + label endpoints.
 *
 * Never pushes commits or modifies contributor/bot branches.
 */

import { fileURLToPath } from 'node:url';

export const DEFAULT_LAG_THRESHOLD = 20;
export const DEFAULT_BASE_BRANCH = 'main';
export const LABEL_NEEDS_REBASE = 'needs-rebase';
export const LABEL_HAS_CONFLICTS = 'has-conflicts';
export const DEFAULT_MERGEABLE_RETRIES = 2;
export const DEFAULT_RETRY_DELAY_MS = 3000;

const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const API_VERSION = '2022-11-28';

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Expected non-negative integer, got: ${value}`);
  }
  return parsed;
}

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

export function evaluatePullRequestFreshness({
  behindBy,
  mergeable,
  mergeableState,
  lagThreshold = DEFAULT_LAG_THRESHOLD,
}) {
  const needsRebase =
    typeof behindBy === 'number' && Number.isFinite(behindBy)
      ? behindBy > lagThreshold
      : null;

  let hasConflicts = null;
  if (mergeableState === 'dirty' || mergeable === false) {
    hasConflicts = true;
  } else if (
    mergeable === true ||
    (typeof mergeableState === 'string' &&
      mergeableState.length > 0 &&
      mergeableState !== 'unknown')
  ) {
    hasConflicts = false;
  }

  return { needsRebase, hasConflicts };
}

export function computeLabelMutations({ currentLabels = [], needsRebase, hasConflicts }) {
  const currentSet = new Set(
    currentLabels
      .map((label) => (typeof label === 'string' ? label : label?.name))
      .filter((name) => typeof name === 'string' && name.length > 0)
  );

  const toAdd = [];
  const toRemove = [];

  if (needsRebase === true && !currentSet.has(LABEL_NEEDS_REBASE)) {
    toAdd.push(LABEL_NEEDS_REBASE);
  } else if (needsRebase === false && currentSet.has(LABEL_NEEDS_REBASE)) {
    toRemove.push(LABEL_NEEDS_REBASE);
  }

  if (hasConflicts === true && !currentSet.has(LABEL_HAS_CONFLICTS)) {
    toAdd.push(LABEL_HAS_CONFLICTS);
  } else if (hasConflicts === false && currentSet.has(LABEL_HAS_CONFLICTS)) {
    toRemove.push(LABEL_HAS_CONFLICTS);
  }

  return { toAdd, toRemove };
}

async function githubRequest(fetchImpl, url, token, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': 'little-heroes-pr-freshness',
  };

  const init = { method, headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await fetchImpl(url, init);
  if (options.allowNotFound && response.status === 404) {
    return { status: 404, data: null, headers: response.headers };
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`GitHub API ${method} ${url} failed (${response.status}): ${text.slice(0, 300)}`);
  }

  if (response.status === 204) {
    return { status: 204, data: null, headers: response.headers };
  }

  const data = await response.json();
  return { status: response.status, data, headers: response.headers };
}

async function listOpenPullRequests(fetchImpl, apiBaseUrl, owner, repo, baseBranch, token) {
  const results = [];
  let nextUrl =
    `${apiBaseUrl}/repos/${owner}/${repo}/pulls` +
    `?state=open&base=${encodeURIComponent(baseBranch)}&per_page=100`;

  while (nextUrl) {
    const { data, headers } = await githubRequest(fetchImpl, nextUrl, token);
    if (Array.isArray(data)) {
      results.push(...data);
    }
    const linkHeader = headers && typeof headers.get === 'function' ? headers.get('link') : null;
    nextUrl = parseNextLink(linkHeader);
  }

  return results;
}

async function fetchPullRequestWithMergeability({
  fetchImpl,
  apiBaseUrl,
  owner,
  repo,
  prNumber,
  token,
  mergeableRetries,
  retryDelayMs,
  sleepImpl,
}) {
  const url = `${apiBaseUrl}/repos/${owner}/${repo}/pulls/${prNumber}`;
  let pr = null;

  for (let attempt = 0; attempt <= mergeableRetries; attempt++) {
    const { data } = await githubRequest(fetchImpl, url, token);
    pr = data;
    const isUnknown =
      pr &&
      pr.mergeable === null &&
      (!pr.mergeable_state || pr.mergeable_state === 'unknown');
    if (!isUnknown || attempt === mergeableRetries) {
      break;
    }
    await sleepImpl(retryDelayMs);
  }

  return pr;
}

export async function triageOpenPullRequests({
  owner,
  repo,
  token,
  baseBranch = DEFAULT_BASE_BRANCH,
  lagThreshold = DEFAULT_LAG_THRESHOLD,
  prNumber = null,
  dryRun = false,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  mergeableRetries = DEFAULT_MERGEABLE_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  apiBaseUrl = 'https://api.github.com',
  logger = console,
}) {
  if (!REPO_SEGMENT_RE.test(owner) || !REPO_SEGMENT_RE.test(repo)) {
    throw new Error(`Invalid repository identifier: ${owner}/${repo}`);
  }
  if (!token) {
    throw new Error('GITHUB_TOKEN is required to triage pull request freshness.');
  }
  if (!Number.isInteger(lagThreshold) || lagThreshold < 0) {
    throw new Error(`Invalid lagThreshold: ${lagThreshold}`);
  }

  let candidateNumbers = [];
  if (prNumber !== null && prNumber !== undefined) {
    const parsedPr = parsePositiveInt(prNumber, null);
    if (!parsedPr || parsedPr <= 0) {
      throw new Error(`Invalid PR number: ${prNumber}`);
    }
    candidateNumbers = [parsedPr];
  } else {
    const openPrs = await listOpenPullRequests(
      fetchImpl,
      apiBaseUrl,
      owner,
      repo,
      baseBranch,
      token
    );
    candidateNumbers = openPrs.map((pr) => pr.number);
  }

  const details = [];
  let updated = 0;
  let addedCount = 0;
  let removedCount = 0;

  for (const number of candidateNumbers) {
    const pr = await fetchPullRequestWithMergeability({
      fetchImpl,
      apiBaseUrl,
      owner,
      repo,
      prNumber: number,
      token,
      mergeableRetries,
      retryDelayMs,
      sleepImpl,
    });

    if (!pr || pr.state !== 'open' || pr.base?.ref !== baseBranch) {
      continue;
    }

    let behindBy = null;
    const headSha = pr.head?.sha;
    if (typeof headSha === 'string' && headSha.length > 0) {
      const compareUrl =
        `${apiBaseUrl}/repos/${owner}/${repo}/compare/` +
        `${encodeURIComponent(baseBranch)}...${encodeURIComponent(headSha)}`;
      try {
        const { data } = await githubRequest(fetchImpl, compareUrl, token, {
          allowNotFound: true,
        });
        if (data && typeof data.behind_by === 'number') {
          behindBy = data.behind_by;
        }
      } catch (error) {
        logger.warn(`Skipping lag comparison for PR #${number}: ${error.message}`);
      }
    }

    const { needsRebase, hasConflicts } = evaluatePullRequestFreshness({
      behindBy,
      mergeable: pr.mergeable,
      mergeableState: pr.mergeable_state,
      lagThreshold,
    });

    const { toAdd, toRemove } = computeLabelMutations({
      currentLabels: pr.labels || [],
      needsRebase,
      hasConflicts,
    });

    if (!dryRun) {
      if (toAdd.length > 0) {
        await githubRequest(
          fetchImpl,
          `${apiBaseUrl}/repos/${owner}/${repo}/issues/${number}/labels`,
          token,
          { method: 'POST', body: { labels: toAdd } }
        );
      }

      for (const label of toRemove) {
        await githubRequest(
          fetchImpl,
          `${apiBaseUrl}/repos/${owner}/${repo}/issues/${number}/labels/${encodeURIComponent(label)}`,
          token,
          { method: 'DELETE', allowNotFound: true }
        );
      }
    }

    if (toAdd.length > 0 || toRemove.length > 0) {
      updated += 1;
      addedCount += toAdd.length;
      removedCount += toRemove.length;
    }

    const entry = {
      number,
      behindBy,
      mergeable: pr.mergeable,
      mergeableState: pr.mergeable_state,
      needsRebase,
      hasConflicts,
      toAdd,
      toRemove,
    };
    details.push(entry);

    logger.log(
      `PR #${number}: behind_by=${behindBy ?? 'unknown'}, mergeable_state=${pr.mergeable_state ?? 'unknown'}, +[${toAdd.join(', ')}], -[${toRemove.join(', ')}]`
    );
  }

  return {
    inspected: details.length,
    updated,
    addedCount,
    removedCount,
    details,
  };
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const [owner, repo] = repository.split('/');
  if (!owner || !repo) {
    throw new Error('GITHUB_REPOSITORY (owner/repo) environment variable is required.');
  }

  const token = process.env.GITHUB_TOKEN || '';
  const baseBranch = (process.env.BASE_BRANCH || DEFAULT_BASE_BRANCH).trim();
  const lagThreshold = parsePositiveInt(process.env.PR_LAG_THRESHOLD, DEFAULT_LAG_THRESHOLD);
  const prNumberRaw = (process.env.PR_NUMBER || '').trim();
  const prNumber = prNumberRaw ? parsePositiveInt(prNumberRaw, null) : null;
  const dryRun = process.env.DRY_RUN === 'true';

  const summary = await triageOpenPullRequests({
    owner,
    repo,
    token,
    baseBranch,
    lagThreshold,
    prNumber,
    dryRun,
  });

  console.log(
    `PR freshness triage complete: inspected=${summary.inspected}, updated=${summary.updated}, added=${summary.addedCount}, removed=${summary.removedCount}, threshold=${lagThreshold}`
  );
}

const isDirectExecution =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
