// Verifies that bot PR push workflows (nightly-security-fix.yml and pr-agent-update.yml)
// authenticate pushes and PR mutations with a SHA-pinned, repo-scoped, least-privilege
// GitHub App installation token, fall back safely to github.token with a warning when
// App secrets are absent, broaden the nightly pre-merge cancel loop to all non-completed
// pull_request runs with force-cancel, skip redundant workflow_dispatch CI triggers when
// an App-authenticated push already triggered pull_request CI, and preserve job-level
// branch guards and pull_request_target prohibitions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (name) =>
  readFileSync(path.join(root, '.github/workflows', name), 'utf8').replace(/\r\n/g, '\n');

const jobBlock = (wf, name) => {
  const jobs = wf.slice(wf.indexOf('\njobs:'));
  const m = jobs.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`));
  return m ? m[1] : '';
};

const stripComments = (text) =>
  text
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');

const SHA_PINNED_APP_TOKEN_RE = /uses:\s*actions\/create-github-app-token@[0-9a-f]{40}\b/;

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

// 1. nightly-security-fix.yml: SHA-pinned App token, least-privilege scope, fallback warning, broadened force-cancel
{
  const wf = readWorkflow('nightly-security-fix.yml');
  const remediate = jobBlock(wf, 'remediate');
  const merge = jobBlock(wf, 'merge');

  check('nightly-security-fix.yml: remediate mints a SHA-pinned GitHub App token with continue-on-error fallback', () => {
    assert.match(remediate, SHA_PINNED_APP_TOKEN_RE);
    assert.match(remediate, /id:\s*app-secrets/);
    assert.match(remediate, /id:\s*app-token/);
    assert.match(remediate, /if:\s*steps\.app-secrets\.outputs\.configured == 'true'/);
    assert.match(remediate, /continue-on-error:\s*true/);
  });

  check('nightly-security-fix.yml: App token is scoped to current repo with contents + pull-requests write only', () => {
    const tokenStep = remediate.slice(
      remediate.indexOf('id: app-token'),
      remediate.indexOf('- name: Checkout main')
    );
    assert.match(tokenStep, /client-id:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\}\}/);
    assert.match(tokenStep, /private-key:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/);
    assert.match(tokenStep, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
    assert.match(tokenStep, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
    assert.match(tokenStep, /permission-contents:\s*write/);
    assert.match(tokenStep, /permission-pull-requests:\s*write/);
    assert.doesNotMatch(tokenStep, /permission-workflows:/, 'nightly-security-fix must not request workflows permission');
  });

  check('nightly-security-fix.yml: checkout and PR commit steps use minted token with github.token fallback and warning', () => {
    const tokenPos = remediate.indexOf('actions/create-github-app-token@');
    const checkoutPos = remediate.indexOf('actions/checkout@');
    assert.ok(tokenPos !== -1 && checkoutPos > tokenPos, 'App token must be minted before checkout');
    assert.match(remediate, /token:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/);
    assert.match(remediate, /GH_TOKEN:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/);
    assert.match(remediate, /::warning::[^\n]*github\.token/);
  });

  check('nightly-security-fix.yml: merge job broadens cancel loop to all non-completed pull_request runs and uses force-cancel', () => {
    assert.match(
      merge,
      /actions\/runs\?head_sha=\$\{HEAD_SHA\}&event=pull_request&per_page=100/,
      'merge job must query pull_request runs for HEAD_SHA'
    );
    assert.match(
      merge,
      /select\(\.status != "completed"\)/,
      'merge job cancel loop must select all non-completed pull_request runs'
    );
    assert.doesNotMatch(
      merge,
      /select\(\.status == "queued" or \.status == "in_progress"/,
      'merge job must not use the narrow 4-status cancel filter'
    );
    assert.match(
      merge,
      /actions\/runs\/\$\{run_id\}\/force-cancel/,
      'merge job must invoke force-cancel when falling back to github.token'
    );
    assert.match(
      merge,
      /gh pr merge "\$pr_number" --squash --match-head-commit "\$HEAD_SHA"/,
      'nightly-security-fix must continue merging via PR'
    );
  });
}

// 2. pr-agent-update.yml: fork check before App token, SHA-pinned App token, fallback, skip redundant CI dispatch
{
  const wf = readWorkflow('pr-agent-update.yml');
  const update = jobBlock(wf, 'update');

  check('pr-agent-update.yml: rejects fork PRs before minting GitHub App token', () => {
    const forkGuardPos = update.indexOf('Refusing to modify fork PR');
    const tokenPos = update.indexOf('actions/create-github-app-token@');
    const checkoutPos = update.indexOf('actions/checkout@');
    assert.ok(forkGuardPos !== -1, 'meta step must reject fork PRs');
    assert.ok(tokenPos > forkGuardPos, 'GitHub App token must only be minted after fork check passes');
    assert.ok(checkoutPos > tokenPos, 'GitHub App token must be minted before checkout');
  });

  check('pr-agent-update.yml: mints SHA-pinned, repo-scoped App token with contents + workflows write and fallback', () => {
    assert.match(update, SHA_PINNED_APP_TOKEN_RE);
    const tokenStep = update.slice(
      update.indexOf('id: app-token'),
      update.indexOf('- name: Checkout repository')
    );
    assert.match(
      tokenStep,
      /if:\s*inputs\.mode != 'ci_only' && steps\.app-secrets\.outputs\.configured == 'true'/
    );
    assert.match(tokenStep, /continue-on-error:\s*true/);
    assert.match(tokenStep, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
    assert.match(tokenStep, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
    assert.match(tokenStep, /permission-contents:\s*write/);
    assert.match(tokenStep, /permission-workflows:\s*write/);
    assert.match(
      update,
      /token:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| secrets\.PR_AGENT_PUSH_TOKEN \|\| github\.token\s*\}\}/
    );
    assert.match(update, /::warning::[^\n]*github\.token/);
  });

  check('pr-agent-update.yml: skips redundant workflow_dispatch CI when App-authenticated push already triggered pull_request CI', () => {
    const dispatchStep = update.slice(update.indexOf('- name: Dispatch CI on updated branch'));
    assert.match(dispatchStep, /APP_TOKEN_USED:\s*\$\{\{\s*steps\.app-token\.outputs\.token != ''\s*\}\}/);
    assert.match(dispatchStep, /--workflow ci\.yml --branch "\$HEAD_REF" --event pull_request/);
    assert.match(dispatchStep, /skipping redundant workflow_dispatch/);
  });
}

// 3. Preserved job-level branch guards and no pull_request_target
{
  for (const [file, jobName] of [
    ['ci.yml', 'changes'],
    ['label.yml', 'label'],
    ['pr-preview.yml', 'preview'],
    ['pr-preview.yml', 'cleanup'],
    ['deploy-worker.yml', 'check'],
  ]) {
    check(`${file}: ${jobName} preserves bot/nightly-security-fix job-level guard`, () => {
      const block = jobBlock(readWorkflow(file), jobName);
      assert.ok(
        block.includes("github.head_ref != 'bot/nightly-security-fix'"),
        `${file} (${jobName}) must keep github.head_ref != 'bot/nightly-security-fix'`
      );
    });
  }

  for (const file of ['label.yml', 'pr-preview.yml', 'pr-freshness.yml']) {
    check(`${file}: does not use pull_request_target`, () => {
      assert.doesNotMatch(stripComments(readWorkflow(file)), /\bpull_request_target\b/);
    });
  }
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll bot PR GitHub App token checks passed.');
