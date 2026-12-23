// Contract tests verifying GitHub App token authentication, least-privilege
// scoping, graceful fallback to github.token, broadened pre-merge cancellation,
// redundant CI dispatch suppression, and preserved branch guards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (name) =>
  readFileSync(path.join(root, '.github/workflows', name), 'utf8').replace(/\r\n/g, '\n');

const stripComments = (text) =>
  text
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');

const jobBlock = (wf, name) => {
  const jobsSection = wf.slice(wf.indexOf('\njobs:'));
  const m = jobsSection.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`));
  return m ? m[1] : '';
};

const stepBlock = (job, stepId) => {
  const m = job.match(new RegExp(`- name: [^\\n]+\\n\\s+id: ${stepId}\\n([\\s\\S]*?)(?=\\n {6}- name:|$)`));
  return m ? m[1] : '';
};

let failed = 0;
function check(description, fn) {
  try {
    fn();
    console.log(`PASS ${description}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${description}: ${err.message}`);
  }
}

const SHA_PINNED_APP_TOKEN_RE = /uses:\s*actions\/create-github-app-token@[0-9a-f]{40}\b/;

// 1. nightly-security-fix.yml contracts
{
  const wf = readWorkflow('nightly-security-fix.yml');
  const remediate = jobBlock(wf, 'remediate');
  const merge = jobBlock(wf, 'merge');
  const appCredsStep = stepBlock(remediate, 'app_creds');
  const appTokenStep = stepBlock(remediate, 'app_token');
  const commitStep = stepBlock(remediate, 'commit');

  check('nightly-security-fix.yml: uses SHA-pinned actions/create-github-app-token in remediate', () => {
    assert.match(appTokenStep, SHA_PINNED_APP_TOKEN_RE);
  });

  check('nightly-security-fix.yml: checks App secrets via env step and guards mint step with continue-on-error', () => {
    assert.match(appCredsStep, /APP_CLIENT_ID:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\|\|\s*secrets\.BOT_APP_ID\s*\}\}/);
    assert.match(appCredsStep, /APP_PRIVATE_KEY:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/);
    assert.match(appCredsStep, /::warning::.*falling back to github\.token/);
    assert.match(appTokenStep, /if:\s*steps\.app_creds\.outputs\.configured == 'true'/);
    assert.match(appTokenStep, /continue-on-error:\s*true/);
  });

  check('nightly-security-fix.yml: scopes App token to current repo with least-privilege permissions (no workflows: write)', () => {
    assert.match(appTokenStep, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
    assert.match(appTokenStep, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
    assert.match(appTokenStep, /permission-contents:\s*write/);
    assert.match(appTokenStep, /permission-pull-requests:\s*write/);
    assert.doesNotMatch(appTokenStep, /permission-workflows:/);
  });

  check('nightly-security-fix.yml: mints App token before checkout and passes token with github.token fallback to checkout & commit/PR steps', () => {
    const mintIdx = remediate.indexOf('id: app_token');
    const checkoutIdx = remediate.indexOf('uses: actions/checkout@');
    assert.ok(mintIdx !== -1 && checkoutIdx !== -1 && mintIdx < checkoutIdx, 'app_token step must precede actions/checkout');
    assert.match(remediate, /uses:\s*actions\/checkout@[0-9a-f]{40}[\s\S]*?token:\s*\$\{\{\s*steps\.app_token\.outputs\.token\s*\|\|\s*github\.token\s*\}\}/);
    assert.match(commitStep, /GH_TOKEN:\s*\$\{\{\s*steps\.app_token\.outputs\.token\s*\|\|\s*github\.token\s*\}\}/);
    assert.match(commitStep, /::warning::.*falling back to github\.token/);
    assert.match(commitStep, /git push --force origin "\$FIX_BRANCH"/);
    assert.match(commitStep, /gh pr edit "\$FIX_BRANCH"/);
    assert.match(commitStep, /gh pr create --base main --head "\$FIX_BRANCH"/);
  });

  check('nightly-security-fix.yml: broadens pre-merge cancel loop to status != "completed" and uses force-cancel on github.token fallback', () => {
    assert.match(remediate, /used_app_token:\s*\$\{\{\s*steps\.commit\.outputs\.used_app_token\s*\}\}/);
    assert.match(merge, /USED_APP_TOKEN:\s*\$\{\{\s*needs\.remediate\.outputs\.used_app_token\s*\}\}/);
    assert.match(merge, /select\(\.status != "completed"\) \| \.id/);
    assert.doesNotMatch(merge, /select\(\.status == "queued" or \.status == "in_progress"/);
    assert.match(merge, /actions\/runs\/\$\{run_id\}\/force-cancel/);
    assert.match(merge, /gh pr merge "\$pr_number" --squash --match-head-commit "\$HEAD_SHA"/);
  });
}

// 2. pr-agent-update.yml contracts
{
  const wf = readWorkflow('pr-agent-update.yml');
  const update = jobBlock(wf, 'update');
  const appCredsStep = stepBlock(update, 'app_creds');
  const appTokenStep = stepBlock(update, 'app_token');
  const updateStep = stepBlock(update, 'update');

  check('pr-agent-update.yml: uses SHA-pinned actions/create-github-app-token in update job', () => {
    assert.match(appTokenStep, SHA_PINNED_APP_TOKEN_RE);
  });

  check('pr-agent-update.yml: rejects fork PRs before minting GitHub App token', () => {
    const forkGuardIdx = update.indexOf('Refusing to modify fork PR');
    const credsIdx = update.indexOf('id: app_creds');
    const mintIdx = update.indexOf('id: app_token');
    assert.ok(forkGuardIdx !== -1 && credsIdx > forkGuardIdx && mintIdx > forkGuardIdx,
      'fork PR rejection in meta step must execute before checking/minting App token');
  });

  check('pr-agent-update.yml: scopes App token to current repo with contents: write and workflows: write', () => {
    assert.match(appTokenStep, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
    assert.match(appTokenStep, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
    assert.match(appTokenStep, /permission-contents:\s*write/);
    assert.match(appTokenStep, /permission-workflows:\s*write/);
    assert.match(appTokenStep, /if:\s*steps\.app_creds\.outputs\.configured == 'true'/);
    assert.match(appTokenStep, /continue-on-error:\s*true/);
  });

  check('pr-agent-update.yml: falls back to PR_AGENT_PUSH_TOKEN or github.token with warning and persists checkout credentials', () => {
    assert.match(appCredsStep, /::warning::.*falling back to github\.token/);
    assert.match(updateStep, /::warning::.*falling back to github\.token/);
    assert.match(
      update,
      /uses:\s*actions\/checkout@[0-9a-f]{40}[\s\S]*?token:\s*\$\{\{\s*steps\.app_token\.outputs\.token\s*\|\|\s*secrets\.PR_AGENT_PUSH_TOKEN\s*\|\|\s*github\.token\s*\}\}[\s\S]*?persist-credentials:\s*true/
    );
  });

  check('pr-agent-update.yml: skips redundant workflow_dispatch CI trigger when App push triggers pull_request CI for HEAD_SHA', () => {
    const dispatchIdx = update.indexOf('- name: Dispatch CI on updated branch (optional)');
    const summaryIdx = update.indexOf('- name: Write summary');
    assert.ok(dispatchIdx !== -1 && summaryIdx > dispatchIdx);
    const dispatchStep = update.slice(dispatchIdx, summaryIdx);
    assert.match(dispatchStep, /USING_APP_TOKEN:\s*\$\{\{\s*steps\.app_token\.outputs\.token != ''\s*\}\}/);
    assert.match(dispatchStep, /PUSHED:\s*\$\{\{\s*steps\.update\.outputs\.pushed\s*\}\}/);
    assert.match(dispatchStep, /gh run list --workflow ci\.yml --branch "\$HEAD_REF"/);
    assert.match(dispatchStep, /Skipping redundant workflow_dispatch/);
    assert.match(dispatchStep, /ci_already_exists/);
    assert.match(dispatchStep, /ci_dispatched/);
  });
}

// 3. Preserve job-level branch guards and forbid pull_request_target
for (const [wfName, expectedGuard] of [
  ['ci.yml', "github.head_ref != 'bot/nightly-security-fix'"],
  ['label.yml', "github.head_ref != 'bot/nightly-security-fix'"],
  ['pr-preview.yml', "github.head_ref != 'bot/nightly-security-fix'"],
  ['deploy-worker.yml', "github.head_ref != 'bot/nightly-security-fix'"],
]) {
  check(`${wfName}: preserves job-level bot/nightly-security-fix branch guard`, () => {
    const wf = stripComments(readWorkflow(wfName));
    assert.ok(wf.includes(expectedGuard), `${wfName} missing guard: ${expectedGuard}`);
  });
}

for (const wfName of ['label.yml', 'pr-preview.yml', 'pr-freshness.yml']) {
  check(`${wfName}: never uses pull_request_target`, () => {
    const wf = stripComments(readWorkflow(wfName));
    assert.doesNotMatch(wf, /\bpull_request_target\b/);
  });
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll bot GitHub App token workflow contract checks passed.');
