// Contract tests for GitHub App token authentication in bot PR workflows:
// - SHA-pinned actions/create-github-app-token in nightly-security-fix.yml
// - Least-privilege repository-scoped permissions (no workflows: write)
// - Graceful fallback to github.token with warnings when App secrets are unset or invalid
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
const remediate = jobBlock(nightly, 'remediate');
const merge = jobBlock(nightly, 'merge');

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
  assert.match(remediate, /id:\s*app-secrets/);
  assert.match(remediate, /BOT_APP_CLIENT_ID:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\}\}/);
  assert.match(remediate, /BOT_APP_PRIVATE_KEY:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/);
  assert.match(remediate, /::warning::.*BOT_APP_CLIENT_ID/);
  assert.match(remediate, /continue-on-error:\s*true/);
  assert.doesNotMatch(remediate, /\bif:[^\n]*(?<![\w-])secrets\./, 'if: must never reference secrets context directly');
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
  assert.match(remediate, /used_app_token:\s*\$\{\{\s*steps\.app-token\.outputs\.token != ''\s*\}\}/);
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
