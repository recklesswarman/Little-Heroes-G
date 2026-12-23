import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadExpectedRuleset,
  verifyMainBranchRuleset,
} from '../scripts/verify-main-branch-ruleset.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8').replace(/\r\n/g, '\n');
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

function createSilentLogger() {
  const logs = [];
  const errors = [];
  return {
    logs,
    errors,
    log(msg) {
      logs.push(String(msg));
    },
    error(msg) {
      errors.push(String(msg));
    },
  };
}

function buildMatchingFixtures(expectedRuleset) {
  const fullProtectMain = {
    id: 420001,
    name: expectedRuleset.name,
    target: expectedRuleset.target,
    enforcement: expectedRuleset.enforcement,
    bypass_actors: [],
    conditions: {
      ref_name: {
        include: ['refs/heads/main'],
        exclude: [],
      },
    },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'pull_request',
        parameters: {
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_approving_review_count: 0,
          required_review_thread_resolution: false,
          allowed_merge_methods: ['merge', 'squash', 'rebase'],
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          do_not_enforce_on_create: false,
          required_status_checks: [{ context: 'test', integration_id: 15368 }],
        },
      },
    ],
  };

  const summaryProtectMain = {
    id: fullProtectMain.id,
    name: fullProtectMain.name,
    target: fullProtectMain.target,
    enforcement: fullProtectMain.enforcement,
  };

  const branchRules = fullProtectMain.rules.map((rule) => ({
    ...rule,
    ruleset_source_type: 'Repository',
    ruleset_source: 'recklesswarman/Little-Heroes-G',
    ruleset_id: fullProtectMain.id,
  }));

  return { fullProtectMain, summaryProtectMain, branchRules };
}

function createMockFetch({ branchRules, rulesets, detailsById = {}, failPath = null }) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const parsedUrl = new URL(url);
    requests.push({ method, pathname: parsedUrl.pathname, search: parsedUrl.search });

    assert.equal(method, 'GET', `verify-main-branch-ruleset.mjs must only send GET requests (got ${method} ${parsedUrl.pathname})`);

    if (failPath && parsedUrl.pathname === failPath) {
      return makeResponse({ status: 403, body: { message: 'Resource not accessible by integration' } });
    }

    if (parsedUrl.pathname === '/repos/recklesswarman/Little-Heroes-G/rules/branches/main') {
      return makeResponse({ body: branchRules });
    }

    if (parsedUrl.pathname === '/repos/recklesswarman/Little-Heroes-G/rulesets') {
      return makeResponse({ body: rulesets });
    }

    const detailMatch = parsedUrl.pathname.match(/^\/repos\/recklesswarman\/Little-Heroes-G\/rulesets\/(\d+)$/);
    if (detailMatch) {
      const id = Number(detailMatch[1]);
      if (detailsById[id]) {
        return makeResponse({ body: detailsById[id] });
      }
      return makeResponse({ status: 404, body: { message: 'Not Found' } });
    }

    throw new Error(`Unexpected mock GitHub API request: ${method} ${url}`);
  };

  return { fetchImpl, requests };
}

const expectedRuleset = loadExpectedRuleset();

// 1. Static workflow & documentation guardrails
{
  const wf = readRepoFile('.github/workflows/verify-main-ruleset.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  assert.match(head, /^permissions:\n  contents: read\n/m, 'workflow-level permissions must be contents: read');
  assert.doesNotMatch(wf, /:\s*write\b/, 'verify-main-ruleset.yml must never request write permissions');
  assert.match(head, /schedule:\n(?:\s*#.*\n)*\s*-\s*cron:\s*["'][^"']+["']/, 'workflow must run on a daily schedule');
  assert.match(head, /push:\n\s+branches:\s*\["main"\]/, 'workflow must trigger on push to main');
  for (const requiredPath of [
    '.github/rulesets/main-merge-queue.json',
    'scripts/verify-main-branch-ruleset.mjs',
    '.github/workflows/verify-main-ruleset.yml',
  ]) {
    assert.ok(head.includes(requiredPath), `workflow push.paths must include ${requiredPath}`);
  }
  assert.match(head, /\bworkflow_dispatch:/, 'workflow must support workflow_dispatch');
  assert.match(wf, /timeout-minutes:\s*\d+/, 'workflow job must declare timeout-minutes');
  assert.match(wf, /uses:\s*\.\/\.github\/actions\/notify-ntfy/, 'workflow must alert via notify-ntfy on failure');
  assert.match(wf, /ntfy_url:\s*\$\{\{\s*secrets\.NTFY_URL\s*\}\}/, 'workflow must pass NTFY_URL');
  assert.match(wf, /ntfy_topic:\s*\$\{\{\s*secrets\.NTFY_OPS_TOPIC\s*\}\}/, 'workflow must pass NTFY_OPS_TOPIC');
  assert.match(wf, /ntfy_token:\s*\$\{\{\s*secrets\.NTFY_OPS_TOKEN\s*\}\}/, 'workflow must pass NTFY_OPS_TOKEN');
  assert.match(wf, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/, 'workflow must use read-only github.token via env');
  assert.match(wf, /run:\s*node scripts\/verify-main-branch-ruleset\.mjs\b/, 'workflow must invoke scripts/verify-main-branch-ruleset.mjs');

  const ciYml = readRepoFile('.github/workflows/ci.yml');
  assert.ok(
    !ciYml.includes('verify-main-branch-ruleset.mjs'),
    'drift check must stay separate from ci.yml so pending applies do not turn CI red'
  );
}

// 2. Matching ruleset (summary list + detail fetch) passes with GET-only calls
{
  const { fullProtectMain, summaryProtectMain, branchRules } = buildMatchingFixtures(expectedRuleset);
  const { fetchImpl, requests } = createMockFetch({
    branchRules,
    rulesets: [summaryProtectMain],
    detailsById: { [fullProtectMain.id]: fullProtectMain },
  });
  const logger = createSilentLogger();

  const result = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl,
    logger,
  });

  assert.equal(result.ok, true, `expected matching ruleset to pass, got mismatches: ${result.mismatches.join('; ')}`);
  assert.deepEqual(result.mismatches, []);
  assert.equal(logger.errors.length, 0);
  assert.equal(requests.length, 3, 'should fetch rules/branches/main, rulesets, and Protect main detail');
}

// 3. Missing "Protect main" ruleset and empty rules/branches/main (current live drift state) fails loudly
{
  const zeroTargetLock = {
    id: 29395804,
    name: 'lock',
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: [], exclude: [] } },
    rules: [],
  };
  const { fetchImpl } = createMockFetch({
    branchRules: [],
    rulesets: [{ id: 29395804, name: 'lock', target: 'branch', enforcement: 'active' }],
    detailsById: { 29395804: zeroTargetLock },
  });
  const logger = createSilentLogger();

  const result = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl,
    logger,
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.mismatches.some((m) => m.includes('missing ruleset "Protect main"')),
    'should report missing Protect main ruleset'
  );
  assert.ok(
    result.mismatches.some((m) => m.includes('rules/branches/main: missing required rule "deletion"')),
    'should report missing deletion rule'
  );
  assert.ok(
    result.mismatches.some((m) => m.includes('rules/branches/main: missing required rule "required_status_checks"')),
    'should report missing required_status_checks rule'
  );
  assert.ok(
    result.mismatches.some((m) => m.includes('zero-target "lock" ruleset #29395804')),
    'should report stale zero-target lock ruleset #29395804'
  );
  assert.ok(
    logger.errors.some((line) =>
      line.includes('./scripts/apply-main-merge-queue-ruleset.sh recklesswarman/Little-Heroes-G')
    ),
    'should print exact apply command on drift'
  );
}

// 4. Weakened ruleset (disabled enforcement, bypass actor, wrong PR count, non-strict status check, missing test context)
{
  const { fullProtectMain, summaryProtectMain, branchRules } = buildMatchingFixtures(expectedRuleset);
  const weakened = structuredClone(fullProtectMain);
  weakened.enforcement = 'evaluate';
  weakened.bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
  weakened.conditions.ref_name.include = ['refs/heads/develop'];
  weakened.rules = weakened.rules.filter((r) => r.type !== 'non_fast_forward');
  weakened.rules.find((r) => r.type === 'pull_request').parameters.required_approving_review_count = 1;
  const checksRule = weakened.rules.find((r) => r.type === 'required_status_checks');
  checksRule.parameters.strict_required_status_checks_policy = false;
  checksRule.parameters.required_status_checks = [{ context: 'lint' }];

  const weakenedBranchRules = branchRules.filter((r) => r.type !== 'non_fast_forward').map((r) => {
    if (r.type === 'required_status_checks') {
      return {
        ...r,
        parameters: {
          ...r.parameters,
          strict_required_status_checks_policy: false,
          required_status_checks: [{ context: 'lint' }],
        },
      };
    }
    return r;
  });

  const { fetchImpl } = createMockFetch({
    branchRules: weakenedBranchRules,
    rulesets: [{ ...summaryProtectMain, enforcement: 'evaluate' }],
    detailsById: { [weakened.id]: weakened },
  });
  const logger = createSilentLogger();

  const result = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl,
    logger,
  });

  assert.equal(result.ok, false);
  assert.ok(result.mismatches.some((m) => m.includes('enforcement mismatch')), 'should detect non-active enforcement');
  assert.ok(result.mismatches.some((m) => m.includes('bypass_actors mismatch')), 'should detect non-empty bypass_actors');
  assert.ok(result.mismatches.some((m) => m.includes('conditions.ref_name.include mismatch')), 'should detect wrong branch target');
  assert.ok(result.mismatches.some((m) => m.includes('missing required rule "non_fast_forward"')), 'should detect missing non_fast_forward');
  assert.ok(result.mismatches.some((m) => m.includes('pull_request rule parameters mismatch')), 'should detect weakened pull_request parameters');
  assert.ok(result.mismatches.some((m) => m.includes('required_status_checks rule mismatch')), 'should detect weakened required_status_checks');
}

// 5. Active "Protect main" + lingering zero-target "lock" ruleset fails; targeted "lock" ruleset does not fail
{
  const { fullProtectMain, summaryProtectMain, branchRules } = buildMatchingFixtures(expectedRuleset);
  const zeroTargetLock = {
    id: 29395804,
    name: 'lock',
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: [], exclude: [] } },
    rules: [],
  };

  const { fetchImpl: fetchWithZeroLock } = createMockFetch({
    branchRules,
    rulesets: [
      summaryProtectMain,
      { id: 29395804, name: 'lock', target: 'branch', enforcement: 'active' },
    ],
    detailsById: {
      [fullProtectMain.id]: fullProtectMain,
      29395804: zeroTargetLock,
    },
  });

  const zeroLockResult = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl: fetchWithZeroLock,
    logger: createSilentLogger(),
  });
  assert.equal(zeroLockResult.ok, false);
  assert.equal(zeroLockResult.mismatches.length, 1);
  assert.match(zeroLockResult.mismatches[0], /zero-target "lock" ruleset #29395804/);

  const targetedLock = {
    ...zeroTargetLock,
    id: 999999,
    conditions: { ref_name: { include: ['refs/heads/release/*'], exclude: [] } },
  };
  const { fetchImpl: fetchWithTargetedLock } = createMockFetch({
    branchRules,
    rulesets: [
      summaryProtectMain,
      { id: 999999, name: 'lock', target: 'branch', enforcement: 'active' },
    ],
    detailsById: {
      [fullProtectMain.id]: fullProtectMain,
      999999: targetedLock,
    },
  });

  const targetedLockResult = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl: fetchWithTargetedLock,
    logger: createSilentLogger(),
  });
  assert.equal(targetedLockResult.ok, true, 'a lock ruleset targeting real branches should not trigger zero-target drift');
}

// 5b. A read-only token gets no bypass_actors field: that must not be reported as drift
{
  const { fullProtectMain, summaryProtectMain, branchRules } = buildMatchingFixtures(expectedRuleset);
  const { bypass_actors: _hidden, ...readOnlyDetail } = fullProtectMain;
  const { fetchImpl } = createMockFetch({
    branchRules,
    rulesets: [summaryProtectMain],
    detailsById: { [fullProtectMain.id]: readOnlyDetail },
  });
  const logger = createSilentLogger();

  const result = await verifyMainBranchRuleset({
    owner: 'recklesswarman',
    repo: 'Little-Heroes-G',
    token: 'test-token',
    fetchImpl,
    logger,
  });
  assert.deepEqual(result.mismatches, []);
  assert.equal(result.ok, true);
  assert.ok(logger.logs.some((m) => m.includes('bypass_actors not visible')), 'should warn that bypass_actors were not checked');
}

// 6. GitHub API HTTP failure surfaces an explicit error
{
  const { fetchImpl } = createMockFetch({
    branchRules: [],
    rulesets: [],
    failPath: '/repos/recklesswarman/Little-Heroes-G/rulesets',
  });
  await assert.rejects(
    () =>
      verifyMainBranchRuleset({
        owner: 'recklesswarman',
        repo: 'Little-Heroes-G',
        token: 'test-token',
        fetchImpl,
        logger: createSilentLogger(),
      }),
    /GitHub API GET .*\/rulesets.*failed \(403\)/
  );
}

console.log('PASS: main branch ruleset drift verification script and workflow checks passed.');
