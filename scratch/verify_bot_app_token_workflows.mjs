// Contract tests for GitHub App token authentication in bot PR workflows:
// - SHA-pinned actions/create-github-app-token in nightly-security-fix.yml and pr-agent-update.yml
// - Least-privilege repository-scoped permissions (workflows: write only in pr-agent-update.yml)
// - Fork-safe ordering in pr-agent-update.yml (same-repo guard before App token minting)
// - Graceful fallback to github.token with warnings when App secrets are unset or invalid
// - Redundant workflow_dispatch CI skip in pr-agent-update.yml when App push triggers pull_request CI
// - Broadened non-completed pre-merge cancel filter with force-cancel fallback in nightly-security-fix.yml
// - Preserved job-level branch guards across ci.yml, label.yml, pr-preview.yml, and deploy-worker.yml
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = path.join(root, '.github', 'workflows');
const readWf = (name) => readFileSync(path.join(workflowsDir, name), 'utf8').replace(/\r\n/g, '\n');

const jobBlock = (wf, name) => {
  const jobs = wf.slice(wf.indexOf('\njobs:'));
  const m = jobs.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`));
  return m ? m[1] : '';
};

const stripComments = (text) =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*#.*$/, ''))
    .join('\n');

let failed = 0;
function check(desc, fn) {
  try {
    fn();
    console.log(`  ok - ${desc}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL - ${desc}: ${err?.message || err}`);
  }
}

console.log('verify_bot_app_token_workflows.mjs');

const nightly = readWf('nightly-security-fix.yml');
const prAgent = readWf('pr-agent-update.yml');
const remediate = jobBlock(nightly, 'remediate');
const merge = jobBlock(nightly, 'merge');
const update = jobBlock(prAgent, 'update');

check('nightly-security-fix.yml: remediate mints a SHA-pinned GitHub App token scoped to this repo', () => {
  assert.match(
    remediate,
    /uses:\s*actions\/create-github-app-token@[0-9a-f]{40}\b/,
    'remediate must pin actions/create-github-app-token to a 40-char commit SHA'
  );
  assert.match(remediate, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
  assert.match(remediate, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
  assert.match(remediate, /permission-contents:\s*write/);
  assert.match(remediate, /permission-pull-requests:\s*write/);
  assert.doesNotMatch(
    remediate,
    /permission-workflows:\s*write/,
    'nightly-security-fix.yml must not request workflows: write'
  );
});

check('nightly-security-fix.yml: remediate falls back safely to github.token with warning when secrets are unset or rotated', () => {
  assert.match(remediate, /id:\s*app-auth/);
  assert.match(remediate, /APP_CLIENT_ID:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\}\}/);
  assert.match(remediate, /APP_PRIVATE_KEY:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/);
  assert.match(remediate, /::warning::.*BOT_APP_CLIENT_ID/);
  assert.match(remediate, /continue-on-error:\s*true/);
  assert.doesNotMatch(remediate, /\bif:[^\n]*\bsecrets\./, 'if: must never reference secrets context directly');
  assert.match(
    remediate,
    /actions\/checkout@[0-9a-f]{40}[\s\S]*?token:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/,
    'checkout must use minted App token with github.token fallback so git push authenticates with it'
  );
  assert.match(
    remediate,
    /id:\s*commit[\s\S]*?GH_TOKEN:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/,
    'commit/PR step must pass minted App token with github.token fallback via GH_TOKEN'
  );
  assert.match(remediate, /used_app_token:\s*\$\{\{\s*steps\.commit\.outputs\.used_app_token\s*\}\}/);
});

check('nightly-security-fix.yml: merge broadens pre-merge cancel filter to status != completed and uses force-cancel on fallback', () => {
  assert.match(
    merge,
    /actions\/runs\?head_sha=\$\{HEAD_SHA\}&event=pull_request/,
    'merge must query pull_request runs for HEAD_SHA'
  );
  assert.match(
    merge,
    /select\(\.status != "completed"\)/,
    'cancel loop must select all runs where status != "completed"'
  );
  assert.doesNotMatch(
    merge,
    /\.status == "queued" or \.status == "in_progress"/,
    'cancel loop must not restrict to the old four-status subset'
  );
  assert.match(
    merge,
    /USED_APP_TOKEN:\s*\$\{\{\s*needs\.remediate\.outputs\.used_app_token\s*\}\}/,
    'merge must receive used_app_token from remediate'
  );
  assert.match(
    merge,
    /actions\/runs\/\$\{run_id\}\/force-cancel/,
    'merge must invoke the force-cancel endpoint when falling back to github.token'
  );
});

check('pr-agent-update.yml: update mints a SHA-pinned GitHub App token with workflows: write only after same-repo fork check', () => {
  const forkCheckIdx = update.indexOf('Refusing to modify fork PR');
  const appAuthIdx = update.indexOf('id: app-auth');
  const appTokenIdx = update.indexOf('actions/create-github-app-token@');
  assert.ok(forkCheckIdx > 0, 'update must verify non-fork PR');
  assert.ok(appAuthIdx > forkCheckIdx, 'App credential check must run after same-repo fork verification');
  assert.ok(appTokenIdx > appAuthIdx, 'App token minting must run after credential check');

  assert.match(
    update,
    /uses:\s*actions\/create-github-app-token@[0-9a-f]{40}\b/,
    'update must pin actions/create-github-app-token to a 40-char commit SHA'
  );
  assert.match(update, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
  assert.match(update, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
  assert.match(update, /permission-contents:\s*write/);
  assert.match(update, /permission-pull-requests:\s*write/);
  assert.match(update, /permission-workflows:\s*write/);
  assert.match(update, /continue-on-error:\s*true/);
  assert.match(update, /::warning::.*BOT_APP_CLIENT_ID/);
  assert.doesNotMatch(update, /\bif:[^\n]*\bsecrets\./, 'if: must never reference secrets context directly');
  assert.match(
    update,
    /actions\/checkout@[0-9a-f]{40}[\s\S]*?token:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| secrets\.PR_AGENT_PUSH_TOKEN \|\| github\.token\s*\}\}/,
    'checkout must use minted App token with PR_AGENT_PUSH_TOKEN and github.token fallback'
  );
  assert.match(update, /persist-credentials:\s*true/);
});

check('pr-agent-update.yml: skips redundant workflow_dispatch CI when App-authenticated push triggers pull_request CI', () => {
  const dispatchIdx = update.indexOf('name: Dispatch CI on updated branch (optional)');
  assert.ok(dispatchIdx > 0, 'Dispatch CI step must exist');
  const dispatchBlock = update.slice(dispatchIdx);
  assert.match(dispatchBlock, /USED_APP_TOKEN:\s*\$\{\{\s*steps\.app-token\.outputs\.token != ''\s*\}\}/);
  assert.match(dispatchBlock, /PUSHED:\s*\$\{\{\s*steps\.update\.outputs\.pushed\s*\}\}/);
  assert.match(dispatchBlock, /actions\/workflows\/ci\.yml\/runs\?head_sha=\$\{HEAD_SHA\}/);
  assert.match(dispatchBlock, /\.event == "pull_request"/);
  assert.match(dispatchBlock, /skipping redundant workflow_dispatch/);
});

check('job-level branch guards for bot/nightly-security-fix are preserved across PR workflows', () => {
  for (const wfName of ['ci.yml', 'label.yml', 'pr-preview.yml', 'deploy-worker.yml']) {
    const content = readWf(wfName);
    assert.ok(
      content.includes("github.head_ref != 'bot/nightly-security-fix'"),
      `${wfName} must preserve github.head_ref != 'bot/nightly-security-fix' guard`
    );
  }
});

check('label.yml, pr-preview.yml, and pr-freshness.yml never use pull_request_target', () => {
  for (const wfName of ['label.yml', 'pr-preview.yml', 'pr-freshness.yml']) {
    const noComments = stripComments(readWf(wfName));
    assert.doesNotMatch(noComments, /\bpull_request_target\b/, `${wfName} must not use pull_request_target`);
  }
});

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll bot App token workflow contract checks passed.');
