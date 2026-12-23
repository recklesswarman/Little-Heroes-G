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
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildRebaseCommentBody,
  getRebaseSuppressionReason,
  hasFailingCiCheck,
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

  assert.match(content, /contents:\s*read/, 'Workflow must request contents: read');
  assert.match(content, /pull-requests:\s*write/, 'Workflow must request pull-requests: write');
  assert.match(content, /checks:\s*read/, 'Workflow must request checks: read');

  assert.doesNotMatch(content, /contents:\s*write/, 'Workflow must not request contents: write');
  assert.doesNotMatch(content, /gh\s+pr\s+merge|@dependabot\s+merge/i, 'Workflow must never auto-merge PRs');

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

  assert.equal(
    hasFailingCiCheck([
      { name: 'test', status: 'completed', conclusion: 'success' },
      { name: 'root-tests', status: 'completed', conclusion: 'failure' },
    ]),
    true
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
}

async function testRunDependabotRebaseEndToEnd() {
  const mainSha = '1111111111111111111111111111111111111111';
  const nowMs = Date.parse('2026-12-12T20:00:00Z');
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
  ];

  const checkRunsBySha = {
    h340: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h347: [{ name: 'root-tests', status: 'completed', conclusion: 'failure' }],
    h318: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h348: [{ name: 'test', status: 'completed', conclusion: 'success' }],
    h351: [{ name: 'test', status: 'completed', conclusion: 'failure' }],
    h352: [{ name: 'functions', status: 'completed', conclusion: 'timed_out' }],
  };

  const behindBySha = {
    h340: 5,
    h347: 2,
    h318: 25,
    h348: 20,
    h351: 3,
    h352: 3,
  };

  const commentsByPr = {
    347: [],
    318: [{ body: 'Looks good', created_at: '2026-12-12T19:00:00Z' }],
    351: [
      {
        body: buildRebaseCommentBody('older-head', mainSha),
        created_at: '2026-12-10T00:00:00Z',
      },
    ],
    352: [
      {
        body: buildRebaseCommentBody('h352', 'older-main'),
        created_at: '2026-12-10T00:00:00Z',
      },
    ],
  };

  const mockFetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const p = parsed.pathname;
    const method = options.method || 'GET';

    const ok = (data) => ({
      ok: true,
      status: 200,
      json: async () => data,
      text: async () => JSON.stringify(data),
    });

    if (method === 'GET' && p === '/repos/recklesswarman/Little-Heroes-G/git/ref/heads/main') {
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
      const body = JSON.parse(options.body);
      postedComments.push({ pr: Number(commentsMatch[1]), body: body.body });
      return ok({ id: postedComments.length, body: body.body });
    }

    throw new Error(`Unexpected mock fetch: ${method} ${url}`);
  };

  // Run in workflow_dispatch mode (no mainSha provided -> resolves from git/ref/heads/main)
  const summary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: 'test-token',
    mainSha: '',
    nowMs,
    fetchImpl: mockFetch,
    log: () => {},
  });

  assert.equal(summary.mainSha, mainSha);
  assert.equal(summary.inspected, 6, 'Should inspect 6 non-draft dependabot PRs');
  assert.equal(summary.errors.length, 0);
  assert.deepEqual(
    summary.rebased.map((r) => r.number),
    [347, 318],
    'Only failing (#347) and stale (#318) PRs without prior markers should be rebased'
  );
  assert.equal(postedComments.length, 2);
  assert.ok(postedComments[0].body.startsWith('@dependabot rebase'));
  assert.ok(postedComments[0].body.includes(`head=h347 main=${mainSha}`));
  assert.ok(postedComments[1].body.includes(`head=h318 main=${mainSha}`));

  // Dry run should post zero comments
  postedComments.length = 0;
  const drySummary = await runDependabotRebase({
    repository: 'recklesswarman/Little-Heroes-G',
    token: 'test-token',
    mainSha,
    dryRun: true,
    nowMs,
    fetchImpl: mockFetch,
    log: () => {},
  });
  assert.deepEqual(drySummary.rebased.map((r) => r.number), [347, 318]);
  assert.equal(postedComments.length, 0, 'dryRun must not POST comments');
}

async function main() {
  testDependabotConfig();
  testRebaseWorkflowFile();
  testPureHelpers();
  await testRunDependabotRebaseEndToEnd();
  console.log('PASS: Dependabot groups, ignore rules, and auto-rebase workflow verified.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
