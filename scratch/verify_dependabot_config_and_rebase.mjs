#!/usr/bin/env node
/**
 * Verifies:
 * 1. `.github/dependabot.yml` defines `groups:` across all seven ecosystems and
 *    targeted `ignore:` rules for `@dicebear/core` and ESLint v10 major bumps
 *    without suppressing security updates.
 * 2. `.github/workflows/dependabot-rebase.yml` uses least-privilege permissions,
 *    runs on `workflow_run` (CI on main) and `workflow_dispatch`, never
 *    auto-merges, and passes `scripts/verify-workflow-action-pins.mjs`.
 * 3. `scripts/dependabot-rebase.mjs` accurately filters open `dependabot[bot]`
 *    PRs by failing CI checks or >20 commits behind `main`, deduplicates by
 *    head SHA and `main` SHA, enforces the cooldown window, and respects
 *    `dryRun`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  CI_CHECK_NAMES,
  DEPENDABOT_LOGIN,
  DEPENDABOT_PUSH_ACCESS_REJECTION,
  GITHUB_ACTIONS_LOGIN,
  buildRebaseCommentBody,
  findRejectionAfterComment,
  getRebaseSuppressionReason,
  hasFailingCiCheck,
  isDependabotRejectionComment,
  parseRepository,
  runDependabotRebase,
} from '../scripts/dependabot-rebase.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function testDependabotConfig() {
  const dependabotPath = path.join(repoRoot, '.github', 'dependabot.yml');
  const content = fs.readFileSync(dependabotPath, 'utf8');

  assert.match(content, /^version:\s*2$/m, 'dependabot.yml must use version 2');

  // Split into update entries (each starts with `  - package-ecosystem:`)
  const entries = content.split(/\n(?=  - package-ecosystem:)/).slice(1);
  assert.equal(entries.length, 7, `Expected 7 ecosystem entries, found ${entries.length}`);

  const byKey = new Map();
  for (const entry of entries) {
    const eco = entry.match(/package-ecosystem:\s*"([^"]+)"/)?.[1];
    const dir = entry.match(/directory:\s*"([^"]+)"/)?.[1];
    assert.ok(eco && dir, `Missing ecosystem or directory in entry:\n${entry}`);
    assert.match(entry, /\n    groups:\n/, `Missing groups: block for ${eco} ${dir}`);
    assert.doesNotMatch(
      entry,
      /applies-to:\s*["']?security-updates["']?/,
      `Must not suppress/group security updates in ${eco} ${dir}`
    );
    byKey.set(`${eco}:${dir}`, entry);
  }

  // 1. github-actions:/
  const gha = byKey.get('github-actions:/');
  assert.ok(gha, 'Missing github-actions:/ entry');
  assert.match(gha, /github-actions:/);

  // 2. npm:/
  const rootNpm = byKey.get('npm:/');
  assert.ok(rootNpm, 'Missing npm:/ entry');
  for (const pattern of [
    '"@dicebear/*"',
    '"firebase"',
    '"firebase-admin"',
    '"@firebase/*"',
    '"vite"',
    '"vite-plugin-*"',
    '"esbuild"',
    '"tailwindcss"',
    '"@tailwindcss/*"',
    '"postcss"',
  ]) {
    assert.ok(rootNpm.includes(pattern), `npm:/ missing group pattern ${pattern}`);
  }
  const buildToolingPatternsMatch = rootNpm.match(
    /\n      build-tooling:\n        patterns:\n((?:          - .+\n)+)/
  );
  assert.ok(buildToolingPatternsMatch, 'npm:/ missing build-tooling patterns block');
  assert.match(
    buildToolingPatternsMatch[1],
    /^\s*-\s*"esbuild"\s*$/m,
    'npm:/ build-tooling patterns must include "esbuild"'
  );
  const minorAndPatchExcludeMatch = rootNpm.match(
    /\n      minor-and-patch:\n[\s\S]*?\n        exclude-patterns:\n((?:          - .+\n)+)/
  );
  assert.ok(minorAndPatchExcludeMatch, 'npm:/ missing minor-and-patch exclude-patterns block');
  assert.match(
    minorAndPatchExcludeMatch[1],
    /^\s*-\s*"esbuild"\s*$/m,
    'npm:/ minor-and-patch exclude-patterns must include "esbuild"'
  );
  assert.match(rootNpm, /minor-and-patch:/);
  assert.match(rootNpm, /dependency-name:\s*"@dicebear\/core"/);
  assert.match(rootNpm, /version-update:semver-major/);

  // 3 & 4. npm:/functions and npm:/functions-ledger
  for (const dir of ['/functions', '/functions-ledger']) {
    const fnEntry = byKey.get(`npm:${dir}`);
    assert.ok(fnEntry, `Missing npm:${dir} entry`);
    for (const pattern of [
      '"eslint"',
      '"@eslint/*"',
      '"eslint-plugin-*"',
      '"typescript-eslint"',
      '"@typescript-eslint/*"',
      '"globals"',
      '"firebase-admin"',
      '"firebase-functions"',
    ]) {
      assert.ok(fnEntry.includes(pattern), `npm:${dir} missing group pattern ${pattern}`);
    }
    assert.match(fnEntry, /minor-and-patch:/);
    for (const dep of ['eslint', '@eslint/js', 'globals']) {
      assert.ok(
        fnEntry.includes(`dependency-name: "${dep}"`),
        `npm:${dir} missing ignore rule for ${dep}`
      );
    }
    assert.match(fnEntry, /eslint-plugin-import/, `npm:${dir} ignore rule should document eslint-plugin-import`);
  }

  // 5. npm:/cloudflare-worker
  const worker = byKey.get('npm:/cloudflare-worker');
  assert.ok(worker, 'Missing npm:/cloudflare-worker entry');
  assert.ok(worker.includes('"wrangler"'), 'cloudflare-worker missing wrangler group');
  assert.match(worker, /minor-and-patch:/);

  // 6 & 7. pip:/little-heroes-agy-service and pip:/scratch
  for (const dir of ['/little-heroes-agy-service', '/scratch']) {
    const pip = byKey.get(`pip:${dir}`);
    assert.ok(pip, `Missing pip:${dir} entry`);
    assert.match(pip, /python-dependencies:/);
    assert.ok(pip.includes('"*"'), `python-dependencies in pip:${dir} should match "*"`);
  }
}

function testRebaseWorkflowFile() {
  const workflowPath = path.join(repoRoot, '.github', 'workflows', 'dependabot-rebase.yml');
  const content = fs.readFileSync(workflowPath, 'utf8');

  assert.match(content, /workflow_run:/, 'Workflow must trigger on workflow_run');
  assert.match(content, /workflows:\s*\["CI"\]/, 'Workflow must watch CI workflow');
  assert.match(content, /branches:\s*\["main"\]/, 'Workflow must watch main branch');
  assert.match(content, /workflow_dispatch:/, 'Workflow must support workflow_dispatch');

  assert.match(content, /^\s*contents:\s*read$/m, 'Workflow must request contents: read');
  assert.match(content, /^\s*pull-requests:\s*write$/m, 'Workflow must request pull-requests: write');
  assert.match(content, /^\s*checks:\s*read$/m, 'Workflow must request checks: read');

  assert.doesNotMatch(content, /^\s*contents:\s*write$/m, 'Workflow must not request contents: write');
  assert.doesNotMatch(content, /gh\s+pr\s+merge|@dependabot\s+merge/i, 'Workflow must never auto-merge PRs');

  // Verify shared GitHub App token composite action wiring
  assert.match(content, /id:\s*app-token/, 'Workflow must define app-token step');
  assert.match(
    content,
    /uses:\s*\.\/\.github\/actions\/mint-bot-app-token/,
    'Workflow must invoke shared ./.github/actions/mint-bot-app-token composite action'
  );
  assert.match(
    content,
    /client_id:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\}\}/,
    'Workflow must pass secrets.BOT_APP_CLIENT_ID to shared action'
  );
  assert.match(
    content,
    /private_key:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/,
    'Workflow must pass secrets.BOT_APP_PRIVATE_KEY to shared action'
  );
  assert.match(
    content,
    /permission_contents:\s*write/,
    'App token must request permission_contents: write'
  );
  assert.match(
    content,
    /permission_pull_requests:\s*write/,
    'App token must request permission_pull_requests: write'
  );
  assert.match(
    content,
    /DEPENDABOT_REBASE_TOKEN:\s*\$\{\{\s*secrets\.DEPENDABOT_REBASE_TOKEN\s*\|\|\s*secrets\.PR_AGENT_PUSH_TOKEN\s*\|\|\s*steps\.app-token\.outputs\.token\s*\}\}/,
    'Workflow must wire DEPENDABOT_REBASE_TOKEN with PR_AGENT_PUSH_TOKEN and GitHub App token fallback'
  );
  assert.doesNotMatch(
    content,
    /DEPENDABOT_REBASE_TOKEN:\s*.*GITHUB_TOKEN/,
    'Workflow must never wire DEPENDABOT_REBASE_TOKEN to GITHUB_TOKEN'
  );
  assert.match(
    content,
    /if:\s*steps\.rebase\.outputs\.missing_token_skipped == 'true'/,
    'Workflow must alert ops when qualifying Dependabot PRs are skipped for missing token'
  );
  assert.match(
    content,
    /uses:\s*\.\/\.github\/actions\/notify-ntfy/,
    'Workflow must invoke ./.github/actions/notify-ntfy on missing-token skip'
  );
  assert.match(content, /ntfy_topic:\s*\$\{\{\s*secrets\.NTFY_OPS_TOPIC\s*\}\}/);
  assert.match(content, /ntfy_token:\s*\$\{\{\s*secrets\.NTFY_OPS_TOKEN\s*\}\}/);
  assert.doesNotMatch(content, /secrets\.NTFY_TOPIC\b/, 'Must not reference family NTFY_TOPIC secret');
  assert.doesNotMatch(content, /secrets\.NTFY_TOKEN\b/, 'Must not reference family NTFY_TOKEN secret');

  // Verify workflow action pins gate passes
  const pinOutput = execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'verify-workflow-action-pins.mjs')],
    { encoding: 'utf8' }
  );
  assert.match(pinOutput, /^OK:/, 'verify-workflow-action-pins.mjs must exit OK');
}

function testPureHelpers() {
  assert.deepEqual(parseRepository('recklesswarman/Little-Heroes-G'), {
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
  });
  assert.throws(() => parseRepository('invalid-repo'));

  // CI_CHECK_NAMES must exactly match every job name in .github/workflows/ci.yml
  const ciWorkflow = fs
    .readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8')
    .replace(/\r\n/g, '\n');
  const ciJobsSection = ciWorkflow.slice(ciWorkflow.indexOf('\njobs:'));
  const ciJobNames = [...ciJobsSection.matchAll(/\n  ([A-Za-z][\w-]*):\n/g)].map((m) => m[1]).sort();
  assert.deepEqual(
    [...CI_CHECK_NAMES].sort(),
    ciJobNames,
    'CI_CHECK_NAMES in scripts/dependabot-rebase.mjs must match all job names in .github/workflows/ci.yml'
  );
  assert.equal(CI_CHECK_NAMES.has('functions-ledger'), false, 'Obsolete functions-ledger job must be removed');

  assert.equal(
    hasFailingCiCheck([
      { name: 'test', status: 'completed', conclusion: 'success' },
      { name: 'root-tests', status: 'completed', conclusion: 'failure' },
    ]),
    true
  );
  for (const jobName of ['changes', 'workflow-lint', 'worker']) {
    assert.equal(
      hasFailingCiCheck([{ name: jobName, status: 'completed', conclusion: 'failure' }]),
      true,
      `hasFailingCiCheck must detect failing ${jobName} check`
    );
  }
  assert.equal(
    hasFailingCiCheck([{ name: 'functions-ledger', status: 'completed', conclusion: 'failure' }]),
    false,
    'hasFailingCiCheck must ignore obsolete functions-ledger check'
  );
  assert.equal(
    hasFailingCiCheck([
      { name: 'test', status: 'completed', conclusion: 'success' },
      { name: 'unrelated-check', status: 'completed', conclusion: 'failure' },
    ]),
    false
  );
  assert.equal(
    hasFailingCiCheck([{ name: 'root-tests', status: 'in_progress', conclusion: null }]),
    false
  );

  const nowMs = Date.parse('2026-12-12T20:00:00Z');
  const headSha = 'aaaa1111bbbb2222cccc3333dddd4444eeee5555';
  const mainSha = '9999888877776666555544443333222211110000';

  assert.equal(
    getRebaseSuppressionReason([], { headSha, mainSha, nowMs }),
    null
  );

  // Same head SHA -> suppressed
  assert.match(
    getRebaseSuppressionReason(
      [
        {
          body: buildRebaseCommentBody(headSha, 'oldmainsha000000000000000000000000000000'),
          created_at: '2026-12-10T00:00:00Z',
        },
      ],
      { headSha, mainSha, nowMs }
    ),
    /head SHA/
  );

  // Same main SHA -> suppressed
  assert.match(
    getRebaseSuppressionReason(
      [
        {
          body: buildRebaseCommentBody('oldheadsha000000000000000000000000000000', mainSha),
          created_at: '2026-12-10T00:00:00Z',
        },
      ],
      { headSha, mainSha, nowMs }
    ),
    /main SHA/
  );

  // Recent manual @dependabot rebase within 6h cooldown -> suppressed
  assert.match(
    getRebaseSuppressionReason(
      [{ body: '@dependabot rebase', created_at: '2026-12-12T18:00:00Z' }],
      { headSha, mainSha, nowMs, cooldownHours: 6 }
    ),
    /cooldown/
  );

  // Old manual @dependabot rebase outside cooldown -> allowed
  assert.equal(
    getRebaseSuppressionReason(
      [{ body: '@dependabot rebase', created_at: '2026-12-12T10:00:00Z' }],
      { headSha, mainSha, nowMs, cooldownHours: 6 }
    ),
    null
  );

  // Rejection comment detector
  assert.equal(
    isDependabotRejectionComment({
      user: { login: DEPENDABOT_LOGIN },
      body: DEPENDABOT_PUSH_ACCESS_REJECTION,
    }),
    true
  );
  assert.equal(
    isDependabotRejectionComment({
      user: { login: 'octocat' },
      body: DEPENDABOT_PUSH_ACCESS_REJECTION,
    }),
    false
  );
  assert.equal(
    isDependabotRejectionComment({
      user: { login: DEPENDABOT_LOGIN },
      body: 'OK, I will rebase this PR.',
    }),
    false
  );

  // Prior @dependabot rebase followed by dependabot[bot] push-access rejection
  // must NOT suppress retries (even for same head SHA, same main SHA, and within cooldown)
  assert.equal(
    getRebaseSuppressionReason(
      [
        {
          id: 100,
          user: { login: GITHUB_ACTIONS_LOGIN },
          body: buildRebaseCommentBody(headSha, mainSha),
          created_at: '2026-12-12T19:55:00Z',
        },
        {
          id: 101,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T19:55:02Z',
        },
      ],
      { headSha, mainSha, nowMs, cooldownHours: 6 }
    ),
    null,
    'Rejected rebase comment must not suppress retries'
  );

  // Rejected comment with an intervening unrelated comment -> still not suppressed
  assert.equal(
    getRebaseSuppressionReason(
      [
        {
          id: 100,
          user: { login: GITHUB_ACTIONS_LOGIN },
          body: buildRebaseCommentBody(headSha, mainSha),
          created_at: '2026-12-12T19:55:00Z',
        },
        {
          id: 101,
          user: { login: 'codecov[bot]' },
          body: 'Coverage report',
          created_at: '2026-12-12T19:55:01Z',
        },
        {
          id: 102,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T19:55:02Z',
        },
      ],
      { headSha, mainSha, nowMs, cooldownHours: 6 }
    ),
    null
  );

  // Rejected first comment followed by an unrejected second comment -> suppressed
  assert.match(
    getRebaseSuppressionReason(
      [
        {
          id: 100,
          user: { login: GITHUB_ACTIONS_LOGIN },
          body: buildRebaseCommentBody(headSha, mainSha),
          created_at: '2026-12-12T19:00:00Z',
        },
        {
          id: 101,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T19:00:02Z',
        },
        {
          id: 102,
          user: { login: 'recklesswarman' },
          body: buildRebaseCommentBody(headSha, mainSha),
          created_at: '2026-12-12T19:30:00Z',
        },
      ],
      { headSha, mainSha, nowMs, cooldownHours: 6 }
    ),
    /head SHA/
  );

  // findRejectionAfterComment ignores older rejections and matches newer ones
  assert.equal(
    findRejectionAfterComment(
      [
        {
          id: 50,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T18:00:00Z',
        },
      ],
      { id: 60, created_at: '2026-12-12T19:00:00Z' }
    ),
    null
  );
  assert.equal(
    findRejectionAfterComment(
      [
        {
          id: 50,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T18:00:00Z',
        },
        {
          id: 61,
          user: { login: DEPENDABOT_LOGIN },
          body: DEPENDABOT_PUSH_ACCESS_REJECTION,
          created_at: '2026-12-12T19:00:02Z',
        },
      ],
      { id: 60, created_at: '2026-12-12T19:00:00Z' }
    )?.id,
    61
  );
}

async function testPreflightTokenValidation() {
  const mainSha = '1111111111111111111111111111111111111111';
  const secretToken = 'ghp_super_secret_should_never_be_logged_12345';
  const ok = (data) => ({
    ok: true,
    status: 200,
    json: async () => data,
    text: async () => JSON.stringify(data),
  });
  const fail = (status, message) => ({
    ok: false,
    status,
    json: async () => ({ message }),
    text: async () => JSON.stringify({ message }),
  });

  // Helper mock serving a single qualifying Dependabot PR (#656: failing CI, 179 commits behind)
  const makeQualifyingFetch = ({ userHandler, repoHandler, postHandler } = {}) => {
    const commentsByPr = { 656: [] };
    return async (url, options = {}) => {
      const p = new URL(url).pathname;
      const method = options.method || 'GET';
      if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/pulls') {
        return ok([
          { number: 656, user: { login: DEPENDABOT_LOGIN }, draft: false, head: { sha: 'h656' } },
        ]);
      }
      if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/commits/h656/check-runs') {
        return ok({
          check_runs: [{ name: 'agy-service', status: 'completed', conclusion: 'failure' }],
        });
      }
      if (method === 'GET' && p === `/repos/recklesswarman/Little-Heroes-G/compare/${mainSha}...h656`) {
        return ok({ behind_by: 179 });
      }
      if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/issues/656/comments') {
        return ok(commentsByPr[656]);
      }
      if (method === 'GET' && p === '/user' && userHandler) {
        return userHandler();
      }
      if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G' && repoHandler) {
        return repoHandler();
      }
      if (method === 'POST' && p === '/repos/recklesswarman/Little-Heroes-G/issues/656/comments') {
        if (postHandler) {
          return postHandler(options, commentsByPr);
        }
        throw new Error('POST /comments should not be called');
      }
      throw new Error(`Unexpected fetch: ${method} ${p}`);
    };
  };

  // 1a. Zero open Dependabot PRs + empty commentToken -> exits cleanly without preflight or warnings
  let preflightCalled = false;
  const zeroPrLogs = [];
  const zeroPrSummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: 'ghs_read_only_token',
    commentToken: '',
    mainSha,
    dryRun: false,
    fetchImpl: async (url) => {
      const p = new URL(url).pathname;
      if (p === '/user') {
        preflightCalled = true;
        throw new Error('/user preflight must not be called when 0 PRs qualify');
      }
      if (p === '/repos/recklesswarman/Little-Heroes-G/pulls') return ok([]);
      throw new Error(`Unexpected fetch: ${p}`);
    },
    log: (msg) => zeroPrLogs.push(msg),
  });
  assert.equal(preflightCalled, false, 'Zero qualifying PRs must not invoke /user preflight');
  assert.equal(zeroPrSummary.inspected, 0);
  assert.equal(zeroPrSummary.rebased.length, 0);
  assert.equal(zeroPrSummary.warnings.length, 0);
  assert.equal(zeroPrSummary.errors.length, 0);
  assert.ok(
    zeroPrLogs.every((line) => !line.startsWith('::warning::')),
    'Zero qualifying PRs must not emit a warning annotation'
  );

  // 1b. Healthy Dependabot PRs only + empty commentToken -> exits cleanly without preflight or warnings
  const healthySummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: 'ghs_read_only_token',
    commentToken: '',
    mainSha,
    dryRun: false,
    fetchImpl: async (url) => {
      const p = new URL(url).pathname;
      if (p === '/repos/recklesswarman/Little-Heroes-G/pulls') {
        return ok([
          { number: 400, user: { login: DEPENDABOT_LOGIN }, draft: false, head: { sha: 'h400' } },
        ]);
      }
      if (p === '/repos/recklesswarman/Little-Heroes-G/commits/h400/check-runs') {
        return ok({ check_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] });
      }
      if (p === `/repos/recklesswarman/Little-Heroes-G/compare/${mainSha}...h400`) {
        return ok({ behind_by: 3 });
      }
      throw new Error(`Unexpected fetch: ${p}`);
    },
    log: () => {},
  });
  assert.equal(healthySummary.inspected, 1);
  assert.equal(healthySummary.rebased.length, 0);
  assert.equal(healthySummary.skipped.length, 1);
  assert.equal(healthySummary.warnings.length, 0);
  assert.equal(healthySummary.errors.length, 0);

  // 1c. Qualifying PR (#656) + empty commentToken -> emits ::warning::, writes step summary & GITHUB_OUTPUT, exits cleanly
  const warningLogs = [];
  const tmpSummaryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dependabot-rebase-summary-'));
  const tmpSummaryPath = path.join(tmpSummaryDir, 'summary.md');
  const tmpOutputPath = path.join(tmpSummaryDir, 'github_output');
  try {
    const missingTokenSummary = await runDependabotRebase({
      repository: 'recklesswarman/Little-Heroes-G',
      token: 'ghs_read_only_token',
      commentToken: '',
      mainSha,
      dryRun: false,
      stepSummaryPath: tmpSummaryPath,
      githubOutputPath: tmpOutputPath,
      fetchImpl: makeQualifyingFetch(),
      log: (msg) => warningLogs.push(msg),
    });

    assert.equal(missingTokenSummary.inspected, 1);
    assert.equal(missingTokenSummary.rebased.length, 0);
    assert.equal(missingTokenSummary.errors.length, 0, 'Missing write token must exit cleanly (0 errors)');
    assert.equal(missingTokenSummary.warnings.length, 1);
    const warningLine = warningLogs.find((line) => line.startsWith('::warning::'));
    assert.ok(warningLine, 'Must emit a GitHub Actions ::warning:: annotation');
    assert.match(warningLine, /#656/, 'Warning must list affected PR number');
    assert.match(warningLine, /DEPENDABOT_REBASE_TOKEN/);
    assert.match(warningLine, /PR_AGENT_PUSH_TOKEN/);
    assert.match(warningLine, /BOT_APP_CLIENT_ID/);
    assert.match(warningLine, /BOT_APP_PRIVATE_KEY/);

    const writtenSummary = fs.readFileSync(tmpSummaryPath, 'utf8');
    assert.match(writtenSummary, /PR #656/);
    assert.match(writtenSummary, /gh pr comment 656 --body "@dependabot rebase"/);
    assert.match(writtenSummary, /BOT_APP_CLIENT_ID/);
    assert.match(writtenSummary, /BOT_APP_PRIVATE_KEY/);

    const writtenOutput = fs.readFileSync(tmpOutputPath, 'utf8');
    assert.match(writtenOutput, /^missing_token_skipped=true$/m);
    assert.match(writtenOutput, /^skipped_count=1$/m);
    assert.match(writtenOutput, /^skipped_prs=#656$/m);
  } finally {
    fs.rmSync(tmpSummaryDir, { recursive: true, force: true });
  }

  // 2. Qualifying PR + token authenticating as github-actions[bot] -> fails fast without posting
  let postCalled = false;
  await assert.rejects(
    async () => {
      try {
        await runDependabotRebase({
          repository: 'recklesswarman/Little-Heroes-G',
          token: 'ghs_read_only_token',
          commentToken: secretToken,
          mainSha,
          dryRun: false,
          fetchImpl: makeQualifyingFetch({
            userHandler: () => ok({ login: GITHUB_ACTIONS_LOGIN }),
            postHandler: () => {
              postCalled = true;
              throw new Error('POST should not be called');
            },
          }),
          log: () => {},
        });
      } catch (err) {
        assert.ok(!err.message.includes(secretToken), 'Error message must never leak token value');
        throw err;
      }
    },
    /github-actions\[bot\]/
  );
  assert.equal(postCalled, false);

  // 3. Qualifying PR + token identical to GITHUB_TOKEN with 403 on /user -> fails fast
  await assert.rejects(
    async () => {
      try {
        await runDependabotRebase({
          repository: 'recklesswarman/Little-Heroes-G',
          token: secretToken,
          commentToken: secretToken,
          mainSha,
          dryRun: false,
          fetchImpl: makeQualifyingFetch({
            userHandler: () => fail(403, 'Resource not accessible by integration'),
          }),
          log: () => {},
        });
      } catch (err) {
        assert.ok(!err.message.includes(secretToken), 'Error message must never leak token value');
        throw err;
      }
    },
    /GITHUB_TOKEN/
  );

  // 4. Qualifying PR + expired/invalid token (401 on /user) -> fails fast
  await assert.rejects(
    async () => {
      try {
        await runDependabotRebase({
          repository: 'recklesswarman/Little-Heroes-G',
          token: 'ghs_read_only_token',
          commentToken: secretToken,
          mainSha,
          dryRun: false,
          fetchImpl: makeQualifyingFetch({
            userHandler: () => fail(401, 'Bad credentials'),
          }),
          log: () => {},
        });
      } catch (err) {
        assert.ok(!err.message.includes(secretToken), 'Error message must never leak token value');
        throw err;
      }
    },
    /HTTP 401/
  );

  // 5. Qualifying PR + user token lacking push access -> fails fast
  await assert.rejects(
    async () => {
      try {
        await runDependabotRebase({
          repository: 'recklesswarman/Little-Heroes-G',
          token: 'ghs_read_only_token',
          commentToken: secretToken,
          mainSha,
          dryRun: false,
          fetchImpl: makeQualifyingFetch({
            userHandler: () => ok({ login: 'read-only-user' }),
            repoHandler: () => ok({ permissions: { pull: true, push: false } }),
          }),
          log: () => {},
        });
      } catch (err) {
        assert.ok(!err.message.includes(secretToken), 'Error message must never leak token value');
        throw err;
      }
    },
    /lacks push access/
  );

  // 6. Qualifying PR + GitHub App installation token (403 on /user, distinct from GITHUB_TOKEN, push: true) -> passes preflight and posts
  const appPosted = [];
  const appSummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: 'ghs_read_only_token',
    commentToken: 'ghs_push_capable_app_token',
    mainSha,
    dryRun: false,
    rejectionCheckDelayMs: 0,
    rejectionCheckAttempts: 1,
    fetchImpl: makeQualifyingFetch({
      userHandler: () => fail(403, 'Resource not accessible by integration'),
      repoHandler: () => ok({ permissions: { pull: true, push: true } }),
      postHandler: (options, commentsByPr) => {
        const body = JSON.parse(options.body);
        const created = {
          id: 9001,
          user: { login: 'little-heroes-bot[bot]' },
          body: body.body,
          created_at: '2026-12-23T06:00:00Z',
        };
        appPosted.push(body.body);
        commentsByPr[656] = [created];
        return ok(created);
      },
    }),
    log: () => {},
  });
  assert.equal(appSummary.errors.length, 0);
  assert.equal(appSummary.inspected, 1);
  assert.deepEqual(appSummary.rebased.map((r) => r.number), [656]);
  assert.equal(appPosted.length, 1);
  assert.ok(appPosted[0].startsWith('@dependabot rebase'));
}

async function testRunDependabotRebaseEndToEnd() {
  const mainSha = '1111111111111111111111111111111111111111';
  const nowMs = Date.parse('2026-12-12T20:00:00Z');
  const readToken = 'ghs_read_only_github_token';
  const pushToken = 'ghp_push_capable_rebase_token';
  const postedComments = [];

  const mockPulls = [
    // Non-dependabot PR -> ignored
    { number: 100, user: { login: 'octocat' }, draft: false, head: { sha: 'h100' } },
    // Draft dependabot PR -> ignored
    { number: 101, user: { login: 'dependabot[bot]' }, draft: true, head: { sha: 'h101' } },
    // Healthy dependabot PR (CI passing, 5 commits behind) -> skipped
    { number: 340, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h340' } },
    // Failing CI dependabot PR (2 commits behind) -> rebased
    { number: 347, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h347' } },
    // Stale dependabot PR (CI passing, 25 commits behind > 20) -> rebased
    { number: 318, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h318' } },
    // Boundary: 20 commits behind (not > 20) and CI passing -> skipped
    { number: 348, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h348' } },
    // Failing CI, but already commented for current mainSha -> skipped
    { number: 351, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h351' } },
    // Failing CI, but already commented for current headSha -> skipped
    { number: 352, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h352' } },
    // Failing CI, previously commented for current headSha+mainSha within cooldown,
    // but rejected by dependabot[bot] -> must be retried!
    { number: 603, user: { login: 'dependabot[bot]' }, draft: false, head: { sha: 'h603' } },
  ];

  const checkRunsBySha = {
    h340: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h347: [{ name: 'root-tests', status: 'completed', conclusion: 'failure' }],
    h318: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h348: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h351: [{ name: 'test', status: 'completed', conclusion: 'failure' }],
    h352: [{ name: 'functions', status: 'completed', conclusion: 'timed_out' }],
    h603: [{ name: 'root-tests', status: 'completed', conclusion: 'failure' }],
  };

  const behindBySha = {
    h340: 5,
    h347: 2,
    h318: 25,
    h348: 20,
    h351: 3,
    h352: 3,
    h603: 1,
  };

  const commentsByPr = {
    347: [],
    318: [{ id: 10, body: 'Looks good', created_at: '2026-12-12T19:00:00Z' }],
    351: [
      {
        id: 20,
        body: buildRebaseCommentBody('older-head', mainSha),
        created_at: '2026-12-10T00:00:00Z',
      },
    ],
    352: [
      {
        id: 30,
        body: buildRebaseCommentBody('h352', 'older-main'),
        created_at: '2026-12-10T00:00:00Z',
      },
    ],
    603: [
      {
        id: 40,
        user: { login: GITHUB_ACTIONS_LOGIN },
        body: buildRebaseCommentBody('h603', mainSha),
        created_at: '2026-12-12T19:50:00Z',
      },
      {
        id: 41,
        user: { login: DEPENDABOT_LOGIN },
        body: DEPENDABOT_PUSH_ACCESS_REJECTION,
        created_at: '2026-12-12T19:50:02Z',
      },
    ],
  };

  let nextCommentId = 1000;
  const mockFetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const p = parsed.pathname;
    const method = options.method || 'GET';
    const authHeader = options.headers?.Authorization || '';

    const ok = (data) => ({
      ok: true,
      status: 200,
      json: async () => data,
      text: async () => JSON.stringify(data),
    });

    if (method === 'GET' && p === '/user') {
      assert.equal(authHeader, `Bearer ${pushToken}`, 'Preflight /user must use commentToken');
      return ok({ login: 'recklesswarman' });
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G') {
      assert.equal(authHeader, `Bearer ${pushToken}`, 'Preflight repo check must use commentToken');
      return ok({ permissions: { pull: true, push: true } });
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/git/ref/heads/main') {
      assert.equal(authHeader, `Bearer ${readToken}`, 'Read calls should use GITHUB_TOKEN');
      return ok({ object: { sha: mainSha } });
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/pulls') {
      return ok(mockPulls);
    }
    const checkMatch = p.match(/^\/repos\/recklesswarman\/Little-Heroes-G\/commits\/([^/]+)\/check-runs$/);
    if (method === 'GET' && checkMatch) {
      return ok({ check_runs: checkRunsBySha[checkMatch[1]] || [] });
    }
    const compareMatch = p.match(/^\/repos\/recklesswarman\/Little-Heroes-G\/compare\/([^.]+)\.\.\.([^/]+)$/);
    if (method === 'GET' && compareMatch) {
      assert.equal(compareMatch[1], mainSha, 'compare base must be mainSha');
      return ok({ behind_by: behindBySha[compareMatch[2]] ?? 0 });
    }
    const commentsMatch = p.match(/^\/repos\/recklesswarman\/Little-Heroes-G\/issues\/(\d+)\/comments$/);
    if (method === 'GET' && commentsMatch) {
      return ok(commentsByPr[Number(commentsMatch[1])] || []);
    }
    if (method === 'POST' && commentsMatch) {
      assert.equal(
        authHeader,
        `Bearer ${pushToken}`,
        'POST /comments must authenticate with commentToken, never GITHUB_TOKEN'
      );
      const prNum = Number(commentsMatch[1]);
      const body = JSON.parse(options.body);
      const created = {
        id: nextCommentId++,
        user: { login: 'recklesswarman' },
        body: body.body,
        created_at: new Date(nowMs).toISOString(),
      };
      postedComments.push({ pr: prNum, body: body.body });
      commentsByPr[prNum] = [...(commentsByPr[prNum] || []), created];
      return ok(created);
    }

    throw new Error(`Unexpected mock fetch: ${method} ${url}`);
  };

  // Run in workflow_dispatch mode (no mainSha provided -> resolves from git/ref/heads/main)
  const summary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: readToken,
    commentToken: pushToken,
    mainSha: '',
    nowMs,
    fetchImpl: mockFetch,
    log: () => {},
    rejectionCheckDelayMs: 0,
    rejectionCheckAttempts: 1,
  });

  assert.equal(summary.mainSha, mainSha);
  assert.equal(summary.inspected, 7, 'Should inspect 7 non-draft dependabot PRs');
  assert.equal(summary.errors.length, 0);
  assert.deepEqual(
    summary.rebased.map((r) => r.number),
    [347, 318, 603],
    'Failing (#347), stale (#318), and previously rejected (#603) PRs should be rebased'
  );
  assert.equal(postedComments.length, 3);
  assert.ok(postedComments[0].body.startsWith('@dependabot rebase'));
  assert.ok(postedComments[0].body.includes(`head=h347 main=${mainSha}`));
  assert.ok(postedComments[1].body.includes(`head=h318 main=${mainSha}`));
  assert.ok(postedComments[2].body.includes(`head=h603 main=${mainSha}`));

  // Dry run should work without commentToken and post zero comments
  postedComments.length = 0;
  // Reset comments on #347, #318, #603 to pre-run state for dry-run check
  commentsByPr[347] = [];
  commentsByPr[318] = [{ id: 10, body: 'Looks good', created_at: '2026-12-12T19:00:00Z' }];
  commentsByPr[603] = commentsByPr[603].slice(0, 2);

  const drySummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: readToken,
    commentToken: '',
    mainSha,
    dryRun: true,
    nowMs,
    fetchImpl: mockFetch,
    log: () => {},
  });
  assert.deepEqual(drySummary.rebased.map((r) => r.number), [347, 318, 603]);
  assert.equal(postedComments.length, 0, 'dryRun must not POST comments');

  // Post-comment rejection detection: if dependabot[bot] replies with a push-access
  // rejection after a comment is posted, record it in summary.errors (not summary.rebased)
  const rejectionCommentsByPr = { 700: [] };
  let rejectionCommentId = 2000;
  const rejectionFetch = async (url, options = {}) => {
    const p = new URL(url).pathname;
    const method = options.method || 'GET';
    const ok = (data) => ({
      ok: true,
      status: 200,
      json: async () => data,
      text: async () => JSON.stringify(data),
    });

    if (method === 'GET' && p === '/user') return ok({ login: 'recklesswarman' });
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G') {
      return ok({ permissions: { pull: true, push: true } });
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/pulls') {
      return ok([
        { number: 700, user: { login: DEPENDABOT_LOGIN }, draft: false, head: { sha: 'h700' } },
      ]);
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/commits/h700/check-runs') {
      return ok({
        check_runs: [{ name: 'root-tests', status: 'completed', conclusion: 'failure' }],
      });
    }
    if (method === 'GET' && p === `/repos/recklesswarman/Little-Heroes-G/compare/${mainSha}...h700`) {
      return ok({ behind_by: 1 });
    }
    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/issues/700/comments') {
      return ok(rejectionCommentsByPr[700]);
    }
    if (method === 'POST' && p === '/repos/recklesswarman/Little-Heroes-G/issues/700/comments') {
      const body = JSON.parse(options.body);
      const posted = {
        id: rejectionCommentId++,
        user: { login: 'recklesswarman' },
        body: body.body,
        created_at: '2026-12-12T20:00:00Z',
      };
      const rejectionReply = {
        id: rejectionCommentId++,
        user: { login: DEPENDABOT_LOGIN },
        body: DEPENDABOT_PUSH_ACCESS_REJECTION,
        created_at: '2026-12-12T20:00:02Z',
      };
      rejectionCommentsByPr[700] = [posted, rejectionReply];
      return ok(posted);
    }
    throw new Error(`Unexpected rejection mock fetch: ${method} ${url}`);
  };

  const rejectionSummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: readToken,
    commentToken: pushToken,
    mainSha,
    nowMs,
    fetchImpl: rejectionFetch,
    log: () => {},
    rejectionCheckDelayMs: 0,
    rejectionCheckAttempts: 1,
  });

  assert.equal(rejectionSummary.rebased.length, 0, 'Rejected PR must not be counted as rebased');
  assert.equal(rejectionSummary.errors.length, 1, 'Rejected PR must be recorded in summary.errors');
  assert.equal(rejectionSummary.errors[0].number, 700);
  assert.match(rejectionSummary.errors[0].error, /Sorry, only users with push access/);
}

async function main() {
  testDependabotConfig();
  testRebaseWorkflowFile();
  testPureHelpers();
  await testPreflightTokenValidation();
  await testRunDependabotRebaseEndToEnd();
  console.log('PASS: Dependabot groups, ignore rules, and auto-rebase workflow verified.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
