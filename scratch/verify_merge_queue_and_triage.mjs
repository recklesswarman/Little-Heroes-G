import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_LAG_THRESHOLD,
  LABEL_HAS_CONFLICTS,
  LABEL_NEEDS_REBASE,
  computeLabelMutations,
  evaluatePullRequestFreshness,
  parseNextLink,
  triageOpenPullRequests,
} from '../scripts/triage-pr-freshness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function makeResponse({ status = 200, body = null, headers = {} }) {
  const lowerHeaders = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => lowerHeaders[name.toLowerCase()] ?? null,
    },
    async json() {
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body ?? '');
    },
  };
}

// 1. Verify workflow action pins pass across all workflows
execFileSync(process.execPath, [path.join(repoRoot, 'scripts/verify-workflow-action-pins.mjs')], {
  cwd: repoRoot,
  stdio: 'pipe',
});

// 2. Verify ci.yml merge_group trigger, concurrency guardrail, and ledger-emulator gate
{
  const ciYml = readRepoFile('.github/workflows/ci.yml');
  assert.match(ciYml, /^\s*merge_group:\s*$/m, 'ci.yml must trigger on merge_group');
  assert.match(
    ciYml,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/,
    'ci.yml must keep cancel-in-progress disabled for merge_group events'
  );
  const testJobMatch = ciYml.match(/\n  test:\n([\s\S]*?)\n  ledger-emulator:\n/);
  assert.ok(testJobMatch, 'ci.yml must define test job before ledger-emulator');
  assert.match(
    testJobMatch[1],
    /- ledger-emulator/,
    'ci.yml test gate must require ledger-emulator'
  );
  assert.match(
    testJobMatch[1],
    /LEDGER_EMULATOR_RESULT/,
    'ci.yml test gate must check LEDGER_EMULATOR_RESULT'
  );
}

// 3. Verify main branch ruleset JSON, apply script, and nightly-security-fix strict-check compatibility
{
  const ruleset = JSON.parse(readRepoFile('.github/rulesets/main-merge-queue.json'));
  assert.equal(ruleset.name, 'Protect main', 'ruleset must be named Protect main');
  assert.equal(ruleset.target, 'branch');
  assert.equal(ruleset.enforcement, 'active');
  assert.deepEqual(ruleset.bypass_actors, [], 'ruleset must block direct bypass merges');
  assert.deepEqual(
    ruleset.conditions?.ref_name?.include,
    ['refs/heads/main'],
    'ruleset must target refs/heads/main'
  );
  assert.ok(
    ruleset.rules.some((r) => r.type === 'deletion'),
    'ruleset must prevent branch deletion'
  );
  assert.ok(
    ruleset.rules.some((r) => r.type === 'non_fast_forward'),
    'ruleset must prevent force pushes'
  );
  const prRule = ruleset.rules.find((r) => r.type === 'pull_request');
  assert.ok(prRule, 'ruleset must require pull requests');
  assert.equal(
    prRule.parameters?.required_approving_review_count,
    0,
    'ruleset must keep required_approving_review_count at 0'
  );
  const mergeQueueRule = ruleset.rules.find((r) => r.type === 'merge_queue');
  assert.equal(mergeQueueRule, undefined, 'ruleset must not enable merge_queue');
  const checksRule = ruleset.rules.find((r) => r.type === 'required_status_checks');
  assert.ok(checksRule, 'ruleset must require status checks');
  assert.equal(
    checksRule.parameters?.strict_required_status_checks_policy,
    true,
    'ruleset must require branches to be up to date before merging'
  );
  const contexts = checksRule.parameters.required_status_checks.map((c) => c.context);
  assert.deepEqual(
    contexts,
    ['test'],
    'ruleset must require only the test aggregator check (not path-filtered ledger-emulator)'
  );

  const applyScript = readRepoFile('scripts/apply-main-merge-queue-ruleset.sh');
  assert.match(applyScript, /RULESET_NAME="Protect main"/, 'apply script must target Protect main ruleset');
  assert.match(applyScript, /select\(\.name == "lock"\)/, 'apply script must retire unused zero-target lock rulesets');

  const nightlyYml = readRepoFile('.github/workflows/nightly-security-fix.yml');
  assert.match(
    nightlyYml,
    /compare\/main\.\.\.\$\{HEAD_SHA\}/,
    'nightly-security-fix.yml must check whether the fix branch fell behind main before merging'
  );
  assert.match(
    nightlyYml,
    /pulls\/\$\{pr_number\}\/update-branch/,
    'nightly-security-fix.yml must update the fix branch onto main when behind'
  );
  assert.match(
    nightlyYml,
    /gh pr merge "\$pr_number" --squash --match-head-commit "\$HEAD_SHA"/,
    'nightly-security-fix.yml must squash-merge the tested head commit'
  );
}

// 4. Verify pr-freshness.yml triggers, strict permissions, and pr-preview non-interference
{
  const freshnessYml = readRepoFile('.github/workflows/pr-freshness.yml');
  const freshnessNoComments = freshnessYml
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');
  assert.match(freshnessNoComments, /push:\s*\n\s*branches:\s*\["main"\]/, 'pr-freshness.yml must run on push to main');
  assert.match(freshnessNoComments, /schedule:\s*\n\s*-\s*cron:/, 'pr-freshness.yml must run on a daily schedule');
  assert.match(
    freshnessNoComments,
    /pull_request:\s*\n\s*branches:\s*\["main"\]/,
    'pr-freshness.yml must trigger on pull_request targeting main'
  );
  assert.doesNotMatch(
    freshnessNoComments,
    /\bpull_request_target\b/,
    'pr-freshness.yml must not use pull_request_target'
  );
  assert.match(
    freshnessNoComments,
    /github\.event_name\s*==\s*'pull_request'/,
    'pr-freshness.yml concurrency group must key per-PR runs on pull_request'
  );
  assert.match(
    freshnessNoComments,
    /if:\s*github\.event_name\s*!=\s*'pull_request'\s*\|\|\s*\(github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository\s*&&\s*github\.actor\s*!=\s*'dependabot\[bot\]'\)/,
    'pr-freshness.yml must gate pull_request runs to same-repository, non-Dependabot PRs while allowing non-PR sweeps'
  );
  assert.match(
    freshnessNoComments,
    /actions\/checkout@[\s\S]*?with:\s*\n\s*ref:\s*main\b/,
    'pr-freshness.yml must pin actions/checkout to ref: main'
  );
  assert.match(freshnessNoComments, /contents:\s*read/, 'pr-freshness.yml must use read-only contents permission');
  assert.match(freshnessNoComments, /pull-requests:\s*write/, 'pr-freshness.yml must use pull-requests: write');
  assert.doesNotMatch(freshnessNoComments, /contents:\s*write/, 'pr-freshness.yml must never request contents: write');
  assert.doesNotMatch(freshnessNoComments, /git\s+push/, 'pr-freshness.yml must never push commits');

  const prPreviewYml = readRepoFile('.github/workflows/pr-preview.yml');
  const prPreviewHead = prPreviewYml.slice(0, prPreviewYml.indexOf('\njobs:'));
  assert.doesNotMatch(
    prPreviewHead,
    /^concurrency:/m,
    'pr-preview.yml must not set workflow-level concurrency (unrelated label changes must not cancel previews)'
  );
  assert.ok(
    prPreviewYml.includes("github.event.action != 'unlabeled'") &&
      prPreviewYml.includes("(github.event.action != 'labeled' || github.event.label.name == 'preview')"),
    'pr-preview.yml preview job must ignore non-preview label events (e.g. needs-rebase / has-conflicts)'
  );
  assert.ok(
    prPreviewYml.includes("github.event.action == 'unlabeled' && github.event.label.name == 'preview'"),
    'pr-preview.yml cleanup job must only react to removal of the preview label'
  );
}

// 5. Verify stale.yml removes placeholder text, uses 7d/7d PR schedule, and exempts keep-open
{
  const staleYml = readRepoFile('.github/workflows/stale.yml');
  assert.ok(!staleYml.includes('Stale issue message'), 'stale.yml must not contain placeholder issue message');
  assert.ok(!staleYml.includes('Stale pull request message'), 'stale.yml must not contain placeholder PR message');
  assert.match(staleYml, /days-before-pr-stale:\s*7\b/, 'stale.yml must set days-before-pr-stale: 7');
  assert.match(staleYml, /days-before-pr-close:\s*7\b/, 'stale.yml must set days-before-pr-close: 7');
  assert.match(staleYml, /exempt-pr-labels:\s*['"]?keep-open['"]?/, 'stale.yml must exempt keep-open PRs');
}

// 6. Verify dependabot.yml groups minor and patch updates across all ecosystems
{
  const dependabotYml = readRepoFile('.github/dependabot.yml');
  const ecosystemBlocks = dependabotYml.split(/\n  - package-ecosystem:/).slice(1);
  assert.equal(ecosystemBlocks.length, 8, 'dependabot.yml should have 8 ecosystem entries');
  for (const block of ecosystemBlocks) {
    assert.match(block, /groups:/, `Every dependabot ecosystem must define groups: ${block.slice(0, 60)}`);
    assert.match(block, /patterns:\s*\n\s*-\s*"\*"/, 'Every group must match all packages');
    if (!block.trim().startsWith('"github-actions"')) {
      assert.match(block, /update-types:[\s\S]*?"minor"[\s\S]*?"patch"/, 'npm/pip groups must group minor and patch updates');
    }
  }
}

// 7. Unit tests for pure freshness evaluation and label mutation logic
{
  assert.equal(DEFAULT_LAG_THRESHOLD, 20);
  assert.deepEqual(
    evaluatePullRequestFreshness({ behindBy: 21, mergeable: false, mergeableState: 'dirty' }),
    { needsRebase: true, hasConflicts: true }
  );
  assert.deepEqual(
    evaluatePullRequestFreshness({ behindBy: 20, mergeable: true, mergeableState: 'clean' }),
    { needsRebase: false, hasConflicts: false }
  );
  assert.deepEqual(
    evaluatePullRequestFreshness({ behindBy: 10, mergeable: null, mergeableState: 'unknown', lagThreshold: 5 }),
    { needsRebase: true, hasConflicts: null }
  );

  assert.deepEqual(
    computeLabelMutations({ currentLabels: [], needsRebase: true, hasConflicts: true }),
    { toAdd: [LABEL_NEEDS_REBASE, LABEL_HAS_CONFLICTS], toRemove: [] }
  );
  assert.deepEqual(
    computeLabelMutations({
      currentLabels: [{ name: LABEL_NEEDS_REBASE }, { name: LABEL_HAS_CONFLICTS }, { name: 'frontend' }],
      needsRebase: false,
      hasConflicts: false,
    }),
    { toAdd: [], toRemove: [LABEL_NEEDS_REBASE, LABEL_HAS_CONFLICTS] }
  );
  assert.deepEqual(
    computeLabelMutations({
      currentLabels: [{ name: LABEL_HAS_CONFLICTS }],
      needsRebase: null,
      hasConflicts: null,
    }),
    { toAdd: [], toRemove: [] }
  );

  assert.equal(
    parseNextLink('<https://api.github.com/repos/o/r/pulls?page=2>; rel="next", <https://api.github.com/repos/o/r/pulls?page=5>; rel="last"'),
    'https://api.github.com/repos/o/r/pulls?page=2'
  );
  assert.equal(
    parseNextLink('<https://api.github.com/repos/o/r/pulls?page=1>; rel="prev"'),
    null
  );
}

// 8. End-to-end mocked GitHub API sweep test
{
  const requests = [];
  let pr103FetchCount = 0;

  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method, url, body });

    // List open PRs (page 1 -> page 2)
    if (method === 'GET' && url.includes('/pulls?state=open&base=main&per_page=100') && !url.includes('page=2')) {
      return makeResponse({
        body: [{ number: 101 }, { number: 102 }],
        headers: {
          Link: '<https://api.github.com/repos/recklesswarman/Little-Heroes-G/pulls?state=open&base=main&per_page=100&page=2>; rel="next"',
        },
      });
    }
    if (method === 'GET' && url.includes('page=2')) {
      return makeResponse({ body: [{ number: 103 }] });
    }

    // PR #101: lagging (35 commits behind) and dirty -> add both labels
    if (method === 'GET' && url.endsWith('/pulls/101')) {
      return makeResponse({
        body: {
          number: 101,
          state: 'open',
          base: { ref: 'main' },
          head: { sha: 'aaa111' },
          mergeable: false,
          mergeable_state: 'dirty',
          labels: [],
        },
      });
    }
    if (method === 'GET' && url.endsWith('/compare/main...aaa111')) {
      return makeResponse({ body: { behind_by: 35, ahead_by: 2 } });
    }

    // PR #102: updated cleanly (2 commits behind, clean) -> remove both labels
    if (method === 'GET' && url.endsWith('/pulls/102')) {
      return makeResponse({
        body: {
          number: 102,
          state: 'open',
          base: { ref: 'main' },
          head: { sha: 'bbb222' },
          mergeable: true,
          mergeable_state: 'clean',
          labels: [{ name: LABEL_NEEDS_REBASE }, { name: LABEL_HAS_CONFLICTS }],
        },
      });
    }
    if (method === 'GET' && url.endsWith('/compare/main...bbb222')) {
      return makeResponse({ body: { behind_by: 2, ahead_by: 1 } });
    }

    // PR #103: first returns unknown mergeable, retry resolves to dirty; 5 commits behind -> add has-conflicts only
    if (method === 'GET' && url.endsWith('/pulls/103')) {
      pr103FetchCount += 1;
      return makeResponse({
        body: {
          number: 103,
          state: 'open',
          base: { ref: 'main' },
          head: { sha: 'ccc333' },
          mergeable: pr103FetchCount === 1 ? null : false,
          mergeable_state: pr103FetchCount === 1 ? 'unknown' : 'dirty',
          labels: [],
        },
      });
    }
    if (method === 'GET' && url.endsWith('/compare/main...ccc333')) {
      return makeResponse({ body: { behind_by: 5, ahead_by: 3 } });
    }

    // Label writes
    if (method === 'POST' && url.includes('/issues/') && url.endsWith('/labels')) {
      return makeResponse({ status: 200, body: [] });
    }
    if (method === 'DELETE' && url.includes('/issues/') && url.includes('/labels/')) {
      return makeResponse({ status: 200, body: [] });
    }

    throw new Error(`Unexpected mock request: ${method} ${url}`);
  };

  const silentLogger = { log() {}, warn() {} };
  const summary = await triageOpenPullRequests({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl: mockFetch,
    sleepImpl: async () => {},
    retryDelayMs: 0,
    logger: silentLogger,
  });

  assert.equal(summary.inspected, 3);
  assert.equal(summary.updated, 3);
  assert.equal(summary.addedCount, 3);
  assert.equal(summary.removedCount, 2);
  assert.equal(pr103FetchCount, 2, 'should retry once when mergeable_state is unknown');

  const writeRequests = requests.filter((r) => r.method !== 'GET');
  assert.deepEqual(
    writeRequests.map((r) => ({ method: r.method, path: new URL(r.url).pathname, body: r.body })),
    [
      {
        method: 'POST',
        path: '/repos/recklesswarman/Little-Heroes-G/issues/101/labels',
        body: { labels: [LABEL_NEEDS_REBASE, LABEL_HAS_CONFLICTS] },
      },
      {
        method: 'DELETE',
        path: '/repos/recklesswarman/Little-Heroes-G/issues/102/labels/needs-rebase',
        body: null,
      },
      {
        method: 'DELETE',
        path: '/repos/recklesswarman/Little-Heroes-G/issues/102/labels/has-conflicts',
        body: null,
      },
      {
        method: 'POST',
        path: '/repos/recklesswarman/Little-Heroes-G/issues/103/labels',
        body: { labels: [LABEL_HAS_CONFLICTS] },
      },
    ]
  );
}

console.log('PASS: merge queue, PR freshness triage, stale workflow, and Dependabot grouping verified.');
