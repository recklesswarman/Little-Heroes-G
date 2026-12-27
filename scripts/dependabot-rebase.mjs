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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEPENDABOT_LOGIN = 'dependabot[bot]';
export const GITHUB_ACTIONS_LOGIN = 'github-actions[bot]';
export const DEPENDABOT_PUSH_ACCESS_REJECTION =
  'Sorry, only users with push access can use that command.';
export const DEFAULT_MAX_BEHIND_COMMITS = 20;
export const DEFAULT_COOLDOWN_HOURS = 6;
export const DEFAULT_REJECTION_CHECK_DELAY_MS = 3000;
export const DEFAULT_REJECTION_CHECK_ATTEMPTS = 2;
export const REBASE_COMMAND = '@dependabot rebase';
export const MARKER_PREFIX = '<!-- dependabot-auto-rebase ';
export const MARKER_SUFFIX = ' -->';

/**
 * Job names defined in `.github/workflows/ci.yml`.
 */
export const CI_CHECK_NAMES = new Set([
  'android',
  'changes',
  'workflow-lint',
  'root-tests',
  'root-lint-build',
  'functions',
  'worker',
  'terraform-monitoring',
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
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function buildRebaseCommentBody(headSha, mainSha) {
  return `${REBASE_COMMAND}\n\n${MARKER_PREFIX}head=${headSha} main=${mainSha}${MARKER_SUFFIX}`;
}

export function isDependabotRejectionComment(comment) {
  if (!comment || typeof comment !== 'object') {
    return false;
  }
  const login = comment.user?.login;
  const body = typeof comment.body === 'string' ? comment.body : '';
  return (
    login === DEPENDABOT_LOGIN &&
    body.includes(DEPENDABOT_PUSH_ACCESS_REJECTION)
  );
}

function hasRejectionAfterIndex(comments, startIndex) {
  const startComment = comments[startIndex];
  const startMs =
    typeof startComment?.created_at === 'string'
      ? Date.parse(startComment.created_at)
      : Number.NaN;

  for (let j = startIndex + 1; j < comments.length; j += 1) {
    const candidate = comments[j];
    const candidateBody = typeof candidate?.body === 'string' ? candidate.body : '';

    // Stop scanning once another rebase command is posted; any subsequent
    // rejection belongs to that newer command instead.
    if (candidateBody.includes(REBASE_COMMAND)) {
      return false;
    }

    if (isDependabotRejectionComment(candidate)) {
      const candidateMs =
        typeof candidate?.created_at === 'string'
          ? Date.parse(candidate.created_at)
          : Number.NaN;
      if (Number.isFinite(startMs) && Number.isFinite(candidateMs) && candidateMs < startMs) {
        continue;
      }
      return true;
    }
  }

  return false;
}

export function findRejectionAfterComment(
  comments,
  postedComment,
  { priorCommentIds = new Set(), priorCommentCount = 0 } = {}
) {
  if (!Array.isArray(comments) || comments.length === 0) {
    return null;
  }

  const postedId = typeof postedComment?.id === 'number' ? postedComment.id : null;
  const postedMs =
    typeof postedComment?.created_at === 'string'
      ? Date.parse(postedComment.created_at)
      : Number.NaN;

  for (let i = 0; i < comments.length; i += 1) {
    const comment = comments[i];
    if (!isDependabotRejectionComment(comment)) {
      continue;
    }

    if (postedId !== null && typeof comment.id === 'number') {
      if (comment.id > postedId) {
        return comment;
      }
      continue;
    }

    if (typeof comment.id === 'number' && priorCommentIds.size > 0) {
      if (!priorCommentIds.has(comment.id)) {
        return comment;
      }
      continue;
    }

    const commentMs =
      typeof comment?.created_at === 'string'
        ? Date.parse(comment.created_at)
        : Number.NaN;
    if (Number.isFinite(postedMs) && Number.isFinite(commentMs)) {
      if (commentMs >= postedMs) {
        return comment;
      }
      continue;
    }

    if (i >= priorCommentCount) {
      return comment;
    }
  }

  return null;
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
 * Checks whether a PR already received an accepted (non-rejected) rebase
 * comment for the current head SHA, for the current `main` SHA, or within the
 * cooldown window.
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

  for (let i = 0; i < comments.length; i += 1) {
    const comment = comments[i];
    const body = typeof comment?.body === 'string' ? comment.body : '';
    if (!body.includes(REBASE_COMMAND)) {
      continue;
    }

    if (hasRejectionAfterIndex(comments, i)) {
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

  async function requestRaw(apiPath, options = {}) {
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
      return { ok: false, status: response.status, data: null, text };
    }
    const data = await response.json();
    return { ok: true, status: response.status, data, text: '' };
  }

  async function requestJson(apiPath, options = {}) {
    const result = await requestRaw(apiPath, options);
    if (!result.ok) {
      throw new Error(
        `GitHub API ${options.method || 'GET'} ${apiPath} failed (${result.status}): ${result.text.slice(0, 300)}`
      );
    }
    return result.data;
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

  return { requestRaw, requestJson, paginateArray, listLatestCheckRuns };
}

const ACCEPTED_SECRETS_LIST =
  'DEPENDABOT_REBASE_TOKEN, PR_AGENT_PUSH_TOKEN, or BOT_APP_CLIENT_ID and BOT_APP_PRIVATE_KEY';

export function buildMissingTokenStepSummary(candidates) {
  const lines = [
    '## Dependabot Auto-Rebase: Push-Capable Secret Not Configured',
    '',
    `Found ${candidates.length} Dependabot pull request(s) needing \`${REBASE_COMMAND}\`, but no push-capable token was configured.`,
    `\`GITHUB_TOKEN\` authenticates as \`${GITHUB_ACTIONS_LOGIN}\` and is rejected by Dependabot.`,
    '',
    `Configure one of the following repository secrets to enable automated rebasing: \`DEPENDABOT_REBASE_TOKEN\`, \`PR_AGENT_PUSH_TOKEN\`, or \`BOT_APP_CLIENT_ID\` and \`BOT_APP_PRIVATE_KEY\`.`,
    '',
    '### Affected Pull Requests',
    '',
    ...candidates.map(
      (c) => `- PR #${c.prNumber} (${c.reason}): \`gh pr comment ${c.prNumber} --body "${REBASE_COMMAND}"\``
    ),
    '',
  ];
  return lines.join('\n');
}

export async function verifyRebaseTokenAccess({
  client,
  owner,
  repo,
  isSameAsGithubToken = false,
}) {
  let actorLogin;
  const userResp = await client.requestRaw('/user');
  if (userResp.ok) {
    actorLogin = typeof userResp.data?.login === 'string' ? userResp.data.login : null;
    if (actorLogin && actorLogin.toLowerCase() === GITHUB_ACTIONS_LOGIN) {
      throw new Error(
        `DEPENDABOT_REBASE_TOKEN authenticates as ${GITHUB_ACTIONS_LOGIN}, which Dependabot rejects for "${REBASE_COMMAND}". Configure a push-capable user PAT or GitHub App token via ${ACCEPTED_SECRETS_LIST}.`
      );
    }
  } else if (userResp.status === 403) {
    if (isSameAsGithubToken) {
      throw new Error(
        `DEPENDABOT_REBASE_TOKEN matches GITHUB_TOKEN (${GITHUB_ACTIONS_LOGIN}), which Dependabot rejects for "${REBASE_COMMAND}". Configure a push-capable user PAT or GitHub App token via ${ACCEPTED_SECRETS_LIST}.`
      );
    }
    // GitHub App installation tokens return 403 on GET /user; verify push
    // access via GET /repos/{owner}/{repo} below.
    actorLogin = 'app-integration';
  } else {
    throw new Error(
      `Preflight token check failed: GitHub API GET /user returned HTTP ${userResp.status}. Verify ${ACCEPTED_SECRETS_LIST} is valid and not expired.`
    );
  }

  const repoResp = await client.requestRaw(`/repos/${owner}/${repo}`);
  if (!repoResp.ok) {
    throw new Error(
      `Preflight token check failed: unable to verify repository permissions on ${owner}/${repo} (HTTP ${repoResp.status}). Verify ${ACCEPTED_SECRETS_LIST} has repository access.`
    );
  }

  const hasPushAccess = repoResp.data?.permissions?.push === true;
  if (!hasPushAccess) {
    throw new Error(
      `DEPENDABOT_REBASE_TOKEN (authenticated as ${actorLogin || 'unknown'}) lacks push access to ${owner}/${repo}. Grant push access or update ${ACCEPTED_SECRETS_LIST}.`
    );
  }

  return { actorLogin: actorLogin || 'unknown', hasPushAccess: true };
}

export async function runDependabotRebase({
  repository,
  token = '',
  commentToken = '',
  mainSha = '',
  maxBehindCommits = DEFAULT_MAX_BEHIND_COMMITS,
  cooldownHours = DEFAULT_COOLDOWN_HOURS,
  dryRun = false,
  nowMs = Date.now(),
  apiBase = DEFAULT_API_BASE,
  fetchImpl = fetch,
  log = console.log,
  sleep = defaultSleep,
  rejectionCheckDelayMs = DEFAULT_REJECTION_CHECK_DELAY_MS,
  rejectionCheckAttempts = DEFAULT_REJECTION_CHECK_ATTEMPTS,
  stepSummaryPath = '',
  githubOutputPath = '',
}) {
  const writeGithubOutput = (entries) => {
    const trimmedOutputPath = typeof githubOutputPath === 'string' ? githubOutputPath.trim() : '';
    if (!trimmedOutputPath) {
      return;
    }
    try {
      const payload = Object.entries(entries)
        .map(([key, value]) => `${key}=${String(value ?? '').replace(/[\r\n]+/g, ' ')}`)
        .join('\n');
      fs.appendFileSync(trimmedOutputPath, `${payload}\n`, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`Unable to write GitHub step output: ${message}`);
    }
  };
  const trimmedReadToken = typeof token === 'string' ? token.trim() : '';
  const trimmedCommentToken = typeof commentToken === 'string' ? commentToken.trim() : '';
  const effectiveReadToken = trimmedReadToken || trimmedCommentToken;

  if (!effectiveReadToken) {
    throw new Error('GITHUB_TOKEN or DEPENDABOT_REBASE_TOKEN is required.');
  }

  const { owner, repo } = parseRepository(repository);
  const readClient = createGitHubClient({ token: effectiveReadToken, apiBase, fetchImpl });

  let resolvedMainSha = typeof mainSha === 'string' ? mainSha.trim() : '';
  if (!resolvedMainSha) {
    const refData = await readClient.requestJson(`/repos/${owner}/${repo}/git/ref/heads/main`);
    resolvedMainSha = refData?.object?.sha || '';
  }
  if (!resolvedMainSha) {
    throw new Error('Unable to resolve main branch SHA.');
  }

  const openPulls = await readClient.paginateArray(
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
    warnings: [],
    errors: [],
  };

  // Phase 1: Read-only discovery sweep using GITHUB_TOKEN (never requires a
  // write token to determine whether any Dependabot PRs qualify for rebasing).
  const candidates = [];

  for (const pr of dependabotPulls) {
    const prNumber = pr.number;
    const headSha = pr.head.sha;

    try {
      const [checkRuns, compare] = await Promise.all([
        readClient.listLatestCheckRuns(owner, repo, headSha),
        readClient.requestJson(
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

      const comments = await readClient.paginateArray(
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

      candidates.push({
        prNumber,
        headSha,
        behindBy,
        ciFailed,
        reason: triggerSummary,
        comments,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      summary.errors.push({ number: prNumber, error: message });
      log(`Error processing PR #${prNumber}: ${message}`);
    }
  }

  // Phase 2: Short-circuit cleanly when zero PRs qualify for rebasing.
  if (candidates.length === 0) {
    writeGithubOutput({
      missing_token_skipped: 'false',
      skipped_count: 0,
      skipped_prs: '',
    });
    log(
      `Dependabot rebase sweep complete (main=${resolvedMainSha.slice(0, 12)}, dryRun=${dryRun}): inspected=${summary.inspected}, rebased=0, skipped=${summary.skipped.length}, errors=${summary.errors.length}.`
    );
    return summary;
  }

  if (dryRun) {
    writeGithubOutput({
      missing_token_skipped: 'false',
      skipped_count: 0,
      skipped_prs: '',
    });
    for (const candidate of candidates) {
      summary.rebased.push({
        number: candidate.prNumber,
        headSha: candidate.headSha,
        behindBy: candidate.behindBy,
        ciFailed: candidate.ciFailed,
        reason: candidate.reason,
      });
      log(
        `[dry-run] Would comment "${REBASE_COMMAND}" on PR #${candidate.prNumber} (${candidate.reason}).`
      );
    }
    log(
      `Dependabot rebase sweep complete (main=${resolvedMainSha.slice(0, 12)}, dryRun=${dryRun}): inspected=${summary.inspected}, rebased=${summary.rebased.length}, skipped=${summary.skipped.length}, errors=${summary.errors.length}.`
    );
    return summary;
  }

  // Phase 3: Qualifying PRs found without a push-capable secret -> warn and
  // exit cleanly instead of failing every main CI completion.
  if (!trimmedCommentToken) {
    const prList = candidates.map((c) => `#${c.prNumber}`).join(', ');
    const warningMessage =
      `Skipping "${REBASE_COMMAND}" on ${candidates.length} Dependabot PR(s) (${prList}) because no push-capable token is configured. ` +
      `Configure ${ACCEPTED_SECRETS_LIST}.`;
    summary.warnings.push(warningMessage);
    for (const candidate of candidates) {
      summary.skipped.push({
        number: candidate.prNumber,
        reason: 'missing push-capable token',
      });
    }
    log(`::warning::${warningMessage}`);

    const trimmedSummaryPath = typeof stepSummaryPath === 'string' ? stepSummaryPath.trim() : '';
    if (trimmedSummaryPath) {
      try {
        fs.appendFileSync(
          trimmedSummaryPath,
          `${buildMissingTokenStepSummary(candidates)}\n`,
          'utf8'
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Unable to write GitHub step summary: ${message}`);
      }
    }

    writeGithubOutput({
      missing_token_skipped: 'true',
      skipped_count: candidates.length,
      skipped_prs: prList,
    });

    log(
      `Dependabot rebase sweep complete (main=${resolvedMainSha.slice(0, 12)}, dryRun=${dryRun}): inspected=${summary.inspected}, rebased=0, skipped=${summary.skipped.length}, warnings=${summary.warnings.length}, errors=${summary.errors.length}.`
    );
    return summary;
  }

  writeGithubOutput({
    missing_token_skipped: 'false',
    skipped_count: 0,
    skipped_prs: '',
  });

  // Phase 4: Validate the configured write token before posting any comments.
  const commentClient = createGitHubClient({ token: trimmedCommentToken, apiBase, fetchImpl });
  await verifyRebaseTokenAccess({
    client: commentClient,
    owner,
    repo,
    isSameAsGithubToken: Boolean(trimmedReadToken) && trimmedCommentToken === trimmedReadToken,
  });

  const checkAttempts = Math.max(
    1,
    Number.isFinite(rejectionCheckAttempts) ? rejectionCheckAttempts : 1
  );

  for (const candidate of candidates) {
    const { prNumber, headSha, behindBy, ciFailed, reason: triggerSummary, comments } = candidate;

    try {
      const priorCommentIds = new Set(
        comments.map((c) => c?.id).filter((id) => typeof id === 'number')
      );
      const postedComment = await commentClient.requestJson(
        `/repos/${owner}/${repo}/issues/${prNumber}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body: buildRebaseCommentBody(headSha, resolvedMainSha),
          }),
        }
      );

      let rejection = null;
      for (let attempt = 0; attempt < checkAttempts; attempt += 1) {
        if (rejectionCheckDelayMs > 0) {
          await sleep(rejectionCheckDelayMs);
        }
        const updatedComments = await readClient.paginateArray(
          `/repos/${owner}/${repo}/issues/${prNumber}/comments`
        );
        rejection = findRejectionAfterComment(updatedComments, postedComment, {
          priorCommentIds,
          priorCommentCount: comments.length,
        });
        if (rejection) {
          break;
        }
      }

      if (rejection) {
        const message = `Dependabot rejected "${REBASE_COMMAND}" on PR #${prNumber}: ${DEPENDABOT_PUSH_ACCESS_REJECTION}`;
        summary.errors.push({ number: prNumber, error: message });
        log(`Error processing PR #${prNumber}: ${message}`);
        continue;
      }

      summary.rebased.push({
        number: prNumber,
        headSha,
        behindBy,
        ciFailed,
        reason: triggerSummary,
      });
      log(`Commented "${REBASE_COMMAND}" on PR #${prNumber} (${triggerSummary}).`);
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
    token: process.env.GITHUB_TOKEN || '',
    commentToken:
      process.env.DEPENDABOT_REBASE_TOKEN || process.env.PR_AGENT_PUSH_TOKEN || '',
    mainSha: process.env.MAIN_SHA || '',
    maxBehindCommits: Number.isFinite(maxBehindRaw) ? maxBehindRaw : DEFAULT_MAX_BEHIND_COMMITS,
    cooldownHours: Number.isFinite(cooldownRaw) ? cooldownRaw : DEFAULT_COOLDOWN_HOURS,
    dryRun: process.env.DRY_RUN === 'true',
    stepSummaryPath: process.env.GITHUB_STEP_SUMMARY || '',
    githubOutputPath: process.env.GITHUB_OUTPUT || '',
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
