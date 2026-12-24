import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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

function extractJobBlock(wf, jobName) {
  const jobsSection = wf.slice(wf.indexOf('\njobs:'));
  const match = jobsSection.match(
    new RegExp(`\\n  ${jobName}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`)
  );
  return match ? match[1] : '';
}

function extractPermissions(block) {
  const match = block.match(/(?:^|\n)    permissions:\n((?: {6}(?:[\w-]+: \w+|#.*)\n?)+)/);
  if (!match) return null;
  return Object.fromEntries(
    [...match[1].matchAll(/ {6}([\w-]+): (\w+)/g)].map((m) => [m[1], m[2]])
  );
}

// 1. Static workflow & documentation guardrails
{
  const wf = readRepoFile('.github/workflows/verify-main-ruleset.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  assert.match(head, /^permissions:\n  contents: read\n/m, 'workflow-level permissions must be contents: read');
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

  const verifyJob = extractJobBlock(wf, 'verify');
  assert.ok(verifyJob, 'verify-main-ruleset.yml must define a verify job');
  assert.deepEqual(
    extractPermissions(verifyJob),
    { contents: 'read' },
    'verify job must only request contents: read'
  );
  assert.doesNotMatch(verifyJob, /:\s*write\b/, 'verify job must never request write permissions');
  assert.match(verifyJob, /timeout-minutes:\s*\d+/, 'verify job must declare timeout-minutes');
  assert.match(verifyJob, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/, 'verify job must use read-only github.token via env');
  assert.match(verifyJob, /node scripts\/verify-main-branch-ruleset\.mjs\b/, 'verify job must invoke scripts/verify-main-branch-ruleset.mjs');
  assert.match(verifyJob, /actions\/upload-artifact@[0-9a-f]{40}/, 'verify job must upload drift report artifact with pinned action');
  assert.match(verifyJob, /name:\s*main-ruleset-drift-report\b/, 'verify job must name the drift report artifact');

  const alertJob = extractJobBlock(wf, 'alert');
  assert.ok(alertJob, 'verify-main-ruleset.yml must define a dependent alert job');
  assert.match(alertJob, /(?:^|\n)    needs: verify\n/, 'alert job must depend on verify');
  assert.deepEqual(
    extractPermissions(alertJob),
    { contents: 'read', issues: 'write' },
    'alert job must only request contents: read and issues: write'
  );
  assert.match(alertJob, /timeout-minutes:\s*\d+/, 'alert job must declare timeout-minutes');
  assert.match(alertJob, /actions\/download-artifact@[0-9a-f]{40}/, 'alert job must download drift report artifact with pinned action');
  assert.match(alertJob, /name:\s*main-ruleset-drift-report\b/, 'alert job must reference the matching drift report artifact');
  assert.match(alertJob, /uses:\s*\.\/\.github\/actions\/notify-ntfy/, 'alert job must attempt notify-ntfy on failure');
  assert.match(alertJob, /ntfy_url:\s*\$\{\{\s*secrets\.NTFY_URL\s*\}\}/, 'alert job must pass NTFY_URL');
  assert.match(alertJob, /ntfy_topic:\s*\$\{\{\s*secrets\.NTFY_OPS_TOPIC\s*\}\}/, 'alert job must pass NTFY_OPS_TOPIC');
  assert.match(alertJob, /ntfy_token:\s*\$\{\{\s*secrets\.NTFY_OPS_TOKEN\s*\}\}/, 'alert job must pass NTFY_OPS_TOKEN');
  assert.match(alertJob, /ALERT_LABEL:\s*main-ruleset-drift\b/, 'alert job must use main-ruleset-drift label');
  assert.match(alertJob, /gh issue list --state open --label/, 'alert job must check for an existing open drift issue');
  assert.match(alertJob, /gh issue create\b/, 'alert job must create a drift issue when none is open');
  assert.match(alertJob, /gh issue edit\b/, 'alert job must update an existing open drift issue without duplicating');
  assert.match(alertJob, /gh issue close\b/, 'alert job must auto-close open drift issues when verify passes');

  const ciYml = readRepoFile('.github/workflows/ci.yml');
  assert.ok(
    !ciYml.includes('verify-main-branch-ruleset.mjs'),
    'drift check must stay separate from ci.yml so pending applies do not turn CI red'
  );

  // Static guardrails for reconciliation workflow (.github/workflows/apply-main-ruleset.yml)
  const applyWf = readRepoFile('.github/workflows/apply-main-ruleset.yml');
  const applyHead = applyWf.slice(0, applyWf.indexOf('\njobs:'));
  assert.match(applyHead, /^permissions:\n  contents: read\n/m, 'apply-main-ruleset.yml workflow-level permissions must be contents: read');
  assert.doesNotMatch(applyWf, /:\s*write\b/, 'apply-main-ruleset.yml must not request GITHUB_TOKEN write permissions (live mutation uses RULESET_ADMIN_TOKEN)');
  assert.doesNotMatch(applyHead, /\bpull_request(?:_target)?:/, 'apply-main-ruleset.yml must never run on pull requests');
  assert.match(applyHead, /push:\n\s+branches:\s*\["main"\]/, 'apply-main-ruleset.yml must trigger on push to main');
  assert.ok(applyHead.includes('.github/rulesets/main-merge-queue.json'), 'apply-main-ruleset.yml push.paths must include .github/rulesets/main-merge-queue.json');
  assert.match(
    applyHead,
    /workflow_dispatch:\n\s+inputs:\n\s+dry_run:\n[\s\S]*?\btype:\s*boolean\n[\s\S]*?\bdefault:\s*true\b/,
    'apply-main-ruleset.yml must expose workflow_dispatch boolean input dry_run defaulting to true'
  );
  assert.match(
    applyHead,
    /^concurrency:\n  group:\s*"?apply-main-ruleset"?\n  cancel-in-progress:\s*false\b/m,
    'apply-main-ruleset.yml must declare explicit concurrency with cancel-in-progress: false'
  );
  const reconcileJob = extractJobBlock(applyWf, 'reconcile');
  assert.ok(reconcileJob, 'apply-main-ruleset.yml must define a reconcile job');
  assert.deepEqual(extractPermissions(reconcileJob), { contents: 'read' }, 'reconcile job must keep contents: read');
  assert.match(reconcileJob, /timeout-minutes:\s*\d+/, 'reconcile job must declare timeout-minutes');
  assert.match(reconcileJob, /RULESET_ADMIN_TOKEN:\s*\$\{\{\s*secrets\.RULESET_ADMIN_TOKEN\s*\}\}/, 'reconcile job must gate live mutation on RULESET_ADMIN_TOKEN secret');
  assert.match(reconcileJob, /::warning::[^\n]*RULESET_ADMIN_TOKEN/, 'reconcile job must warn and skip cleanly when RULESET_ADMIN_TOKEN is unset');
  assert.match(reconcileJob, /\.\/scripts\/apply-main-merge-queue-ruleset\.sh --dry-run\b/, 'reconcile job must support --dry-run preview');

  const agentsMd = readRepoFile('AGENTS.md');
  assert.ok(agentsMd.includes('.github/workflows/apply-main-ruleset.yml'), 'AGENTS.md must document apply-main-ruleset.yml');
  assert.ok(agentsMd.includes('RULESET_ADMIN_TOKEN'), 'AGENTS.md must document RULESET_ADMIN_TOKEN');
  assert.ok(agentsMd.includes('main-ruleset-drift'), 'AGENTS.md must document main-ruleset-drift issue alerts');
  assert.ok(agentsMd.includes('--dry-run'), 'AGENTS.md must document --dry-run preview');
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

// 7. Apply script --dry-run preview makes zero write API calls and prints planned changes
{
  const applyScriptPath = path.join(repoRoot, 'scripts/apply-main-merge-queue-ruleset.sh');
  const applyScriptContent = readRepoFile('scripts/apply-main-merge-queue-ruleset.sh');
  assert.match(applyScriptContent, /verify-main-branch-ruleset\.mjs/, 'apply script must run verify-main-branch-ruleset.mjs after live apply');
  execFileSync('bash', ['-n', applyScriptPath], { cwd: repoRoot, stdio: 'pipe' });

  const runDryRunWithMockGh = (scenario) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruleset-dry-run-'));
    const logPath = path.join(tmpDir, 'gh-calls.log');
    const mockGhPath = path.join(tmpDir, 'gh');
    const mockGh = `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "${logPath}"
for arg in "$@"; do
  if [ "$arg" = "PUT" ] || [ "$arg" = "POST" ] || [ "$arg" = "DELETE" ]; then
    echo "UNEXPECTED WRITE CALL: $*" >&2
    exit 99
  fi
done
endpoint=""
jq_expr=""
while [ $# -gt 0 ]; do
  case "$1" in
    api) shift ;;
    --jq) jq_expr="$2"; shift 2 ;;
    --method|--input) shift 2 ;;
    *)
      if [ -z "$endpoint" ]; then
        endpoint="$1"
      fi
      shift
      ;;
  esac
done
case "$endpoint" in
  repos/recklesswarman/Little-Heroes-G/rulesets)
    if [ "${scenario}" = "create" ]; then
      payload='[{"id":29395804,"name":"lock","target":"branch","enforcement":"active"}]'
    else
      payload='[{"id":420001,"name":"Protect main","target":"branch","enforcement":"active"},{"id":999999,"name":"lock","target":"branch","enforcement":"active"}]'
    fi
    ;;
  repos/recklesswarman/Little-Heroes-G/rulesets/29395804)
    payload='{"id":29395804,"name":"lock","conditions":{"ref_name":{"include":[],"exclude":[]}}}'
    ;;
  repos/recklesswarman/Little-Heroes-G/rulesets/999999)
    payload='{"id":999999,"name":"lock","conditions":{"ref_name":{"include":["refs/heads/release/*"],"exclude":[]}}}'
    ;;
  repos/recklesswarman/Little-Heroes-G/rules/branches/main)
    if [ "${scenario}" = "create" ]; then
      payload='[]'
    else
      payload='[{"type":"deletion"},{"type":"non_fast_forward"},{"type":"pull_request"},{"type":"required_status_checks"}]'
    fi
    ;;
  *)
    echo "Unexpected mock gh endpoint: $endpoint" >&2
    exit 98
    ;;
esac
if [ -n "$jq_expr" ]; then
  printf '%s' "$payload" | jq -r "$jq_expr"
else
  printf '%s\n' "$payload"
fi
`;
    fs.writeFileSync(mockGhPath, mockGh, { mode: 0o755 });
    try {
      const stdout = execFileSync(
        'bash',
        [applyScriptPath, '--dry-run', 'recklesswarman/Little-Heroes-G'],
        {
          cwd: repoRoot,
          env: { ...process.env, PATH: `${tmpDir}:${process.env.PATH}` },
          encoding: 'utf8',
        }
      );
      const calls = fs.existsSync(logPath)
        ? fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean)
        : [];
      return { stdout, calls };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };

  // Case A: missing Protect main + zero-target lock #29395804
  const createRun = runDryRunWithMockGh('create');
  assert.match(createRun.stdout, /\[dry-run\] Would create ruleset \(Protect main\)/);
  assert.match(createRun.stdout, /\[dry-run\] Would remove unused zero-target 'lock' ruleset #29395804/);
  assert.match(createRun.stdout, /zero write API calls were made/);
  assert.ok(createRun.calls.length > 0, 'dry-run should query live ruleset state');
  assert.ok(
    createRun.calls.every((line) => !/--method\s+(PUT|POST|DELETE)\b/.test(line)),
    `dry-run must never issue write API calls, saw: ${createRun.calls.join(' | ')}`
  );

  // Case B: existing Protect main #420001 + targeted lock #999999
  const updateRun = runDryRunWithMockGh('update');
  assert.match(updateRun.stdout, /\[dry-run\] Would update existing ruleset #420001 \(Protect main\)/);
  assert.doesNotMatch(updateRun.stdout, /Would remove unused zero-target 'lock' ruleset #999999/);
  assert.ok(
    updateRun.calls.every((line) => !/--method\s+(PUT|POST|DELETE)\b/.test(line)),
    `dry-run update must never issue write API calls, saw: ${updateRun.calls.join(' | ')}`
  );
}

console.log('PASS: main branch ruleset drift verification script and workflow checks passed.');
