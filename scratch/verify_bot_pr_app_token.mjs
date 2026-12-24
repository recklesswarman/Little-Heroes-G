// Verifies that the bot PR push workflow (nightly-security-fix.yml)
// authenticates pushes and PR mutations with a SHA-pinned, repo-scoped, least-privilege
// GitHub App installation token, watches the triggered pull_request CI run when the App
// token is used, falls back safely to github.token + workflow_dispatch with a warning
// when App secrets are absent, broadens the nightly pre-merge cancel loop to all
// non-completed pull_request runs with force-cancel, ensures ci.yml never skips jobs on
// github.head_ref, and preserves auxiliary workflow guards and pull_request_target
// prohibitions.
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
  const ciJob = jobBlock(wf, 'ci');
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

  check('nightly-security-fix.yml: ci job watches pull_request CI when App token is used and falls back to workflow_dispatch', () => {
    assert.match(
      ciJob,
      /USED_APP_TOKEN:\s*\$\{\{\s*needs\.remediate\.outputs\.used_app_token\s*\}\}/,
      'ci job must receive USED_APP_TOKEN from remediate'
    );
    assert.match(
      ciJob,
      /if \[ "\$USED_APP_TOKEN" = "true" \]; then[\s\S]*?ci_event="pull_request"[\s\S]*?else[\s\S]*?ci_event="workflow_dispatch"[\s\S]*?gh workflow run ci\.yml --ref "\$FIX_BRANCH"/,
      'ci job must watch pull_request when USED_APP_TOKEN is true and dispatch workflow_dispatch otherwise'
    );
    assert.match(
      ciJob,
      /gh run list --workflow ci\.yml --branch "\$FIX_BRANCH" --event "\$ci_event"/,
      'ci job must poll ci.yml runs for the selected event'
    );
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

// 2. ci.yml must never skip jobs on github.head_ref; auxiliary workflows preserve branch guards; no pull_request_target
{
  check('ci.yml: no job skips on github.head_ref or bot/nightly-security-fix and test uses if: always()', () => {
    const ci = readWorkflow('ci.yml');
    const ciNoComments = stripComments(ci);
    assert.doesNotMatch(
      ciNoComments,
      /\bgithub\.head_ref\b/,
      'ci.yml must not reference github.head_ref in any job condition'
    );
    assert.doesNotMatch(
      ciNoComments,
      /bot\/nightly-security-fix/,
      'ci.yml must not exclude bot/nightly-security-fix'
    );
    const testJob = jobBlock(ci, 'test');
    assert.match(
      testJob,
      /(?:^|\n)    if: always\(\)\n/,
      'ci.yml test aggregator must use unconditional if: always()'
    );
  });

  for (const [file, jobName] of [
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
