// Verifies that the shared GitHub App token composite action
// (.github/actions/mint-bot-app-token/action.yml) and bot PR workflow
// (nightly-security-fix.yml) authenticate pushes and PR mutations with a
// SHA-pinned, repo-scoped, least-privilege GitHub App installation token,
// fall back safely to github.token with a warning, step summary, and ntfy ops
// alert when App secrets are absent, track every head SHA produced during a
// nightly run for multi-SHA force-cancel cleanup, and preserve job-level branch
// guards and pull_request_target prohibitions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (name) =>
  readFileSync(path.join(root, '.github/workflows', name), 'utf8').replace(/\r\n/g, '\n');
const readAction = (name) =>
  readFileSync(path.join(root, '.github/actions', name, 'action.yml'), 'utf8').replace(/\r\n/g, '\n');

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

// 1. Shared composite action: .github/actions/mint-bot-app-token/action.yml
{
  const action = readAction('mint-bot-app-token');

  check('mint-bot-app-token/action.yml: is a SHA-pinned, least-privilege composite action with required inputs/outputs', () => {
    assert.match(action, /using:\s*composite/);
    assert.match(action, SHA_PINNED_APP_TOKEN_RE);
    assert.match(action, /id:\s*app-secrets/);
    assert.match(action, /id:\s*app-token/);
    assert.match(action, /if:\s*steps\.app-secrets\.outputs\.configured == 'true'/);
    assert.match(action, /continue-on-error:\s*true/);
    assert.match(action, /owner:\s*\$\{\{\s*github\.repository_owner\s*\}\}/);
    assert.match(action, /repositories:\s*\$\{\{\s*github\.event\.repository\.name\s*\}\}/);
    assert.match(action, /permission-contents:\s*\$\{\{\s*inputs\.permission_contents\s*\}\}/);
    assert.match(action, /permission-pull-requests:\s*\$\{\{\s*inputs\.permission_pull_requests\s*\}\}/);
    assert.doesNotMatch(action, /permission-workflows:/, 'shared action must never request workflows permission');
    for (const inputName of [
      'client_id',
      'private_key',
      'permission_contents',
      'permission_pull_requests',
      'require_token',
      'notify_on_missing',
      'ntfy_url',
      'ntfy_topic',
      'ntfy_token',
    ]) {
      assert.match(action, new RegExp(`\\n  ${inputName}:\\n`), `missing input: ${inputName}`);
    }
    assert.match(action, /\noutputs:\n(?:[\s\S]*?\n)?  token:\n/);
    assert.match(action, /\noutputs:\n(?:[\s\S]*?\n)?  used_app_token:\n/);
    assert.match(action, /uses:\s*\.\/\.github\/actions\/notify-ntfy/);
    assert.match(action, /GITHUB_STEP_SUMMARY/);
  });

  check('mint-bot-app-token/action.yml: missing secrets emit warning, set used_app_token=false, and write step summary when notify_on_missing=true', () => {
    const marker = '    - name: Record token status and write missing-token summary\n';
    const stepStart = action.indexOf(marker);
    assert.ok(stepStart !== -1, 'missing result step');
    const runMarker = '      run: |\n';
    const runStart = action.indexOf(runMarker, stepStart);
    assert.ok(runStart !== -1, 'missing bash run block');
    const nextStep = action.indexOf('\n    - name:', runStart);
    const rawBlock = action.slice(runStart + runMarker.length, nextStep === -1 ? undefined : nextStep);
    const script = rawBlock
      .split('\n')
      .map((line) => (line.startsWith('        ') ? line.slice(8) : line))
      .join('\n');

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'mint-bot-app-token-'));
    const outputFile = path.join(tmpDir, 'github_output');
    const summaryFile = path.join(tmpDir, 'github_summary.md');
    try {
      const stdout = execFileSync('bash', ['-c', script], {
        env: {
          PATH: process.env.PATH,
          MINTED_TOKEN: '',
          SECRETS_CONFIGURED: 'false',
          NOTIFY_ON_MISSING: 'true',
          GITHUB_OUTPUT: outputFile,
          GITHUB_STEP_SUMMARY: summaryFile,
        },
        encoding: 'utf8',
      });
      assert.match(stdout, /::warning::[^\n]*BOT_APP_CLIENT_ID/);
      assert.match(readFileSync(outputFile, 'utf8'), /^used_app_token=false$/m);
      const summary = readFileSync(summaryFile, 'utf8');
      assert.match(summary, /GitHub App Token Unavailable/);
      assert.match(summary, /BOT_APP_CLIENT_ID/);
      assert.match(summary, /BOT_APP_PRIVATE_KEY/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}

// 2. nightly-security-fix.yml: shared action in remediate & merge, App token for update-branch & merge, multi-SHA force-cancel
{
  const wf = readWorkflow('nightly-security-fix.yml');
  const remediate = jobBlock(wf, 'remediate');
  const merge = jobBlock(wf, 'merge');

  check('nightly-security-fix.yml: remediate invokes shared mint-bot-app-token action with ops alerting and least-privilege scopes', () => {
    assert.match(remediate, /id:\s*app-token/);
    assert.match(remediate, /uses:\s*\.\/\.github\/actions\/mint-bot-app-token/);
    assert.match(remediate, /client_id:\s*\$\{\{\s*secrets\.BOT_APP_CLIENT_ID\s*\}\}/);
    assert.match(remediate, /private_key:\s*\$\{\{\s*secrets\.BOT_APP_PRIVATE_KEY\s*\}\}/);
    assert.match(remediate, /permission_contents:\s*write/);
    assert.match(remediate, /permission_pull_requests:\s*write/);
    assert.match(remediate, /notify_on_missing:\s*'true'/);
    assert.match(remediate, /ntfy_topic:\s*\$\{\{\s*secrets\.NTFY_OPS_TOPIC\s*\}\}/);
    assert.match(remediate, /ntfy_token:\s*\$\{\{\s*secrets\.NTFY_OPS_TOKEN\s*\}\}/);
    assert.match(remediate, /used_app_token:\s*\$\{\{\s*steps\.app-token\.outputs\.used_app_token\s*\}\}/);
    assert.doesNotMatch(remediate, /permission-workflows:/, 'nightly-security-fix must not request workflows permission');
  });

  check('nightly-security-fix.yml: remediate checkout and PR commit steps use minted token with github.token fallback', () => {
    const tokenPos = remediate.indexOf('./.github/actions/mint-bot-app-token');
    const checkoutMainPos = remediate.indexOf('- name: Checkout main');
    assert.ok(tokenPos !== -1 && checkoutMainPos > tokenPos, 'App token must be minted before Checkout main');
    assert.match(remediate, /token:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/);
    assert.match(remediate, /GH_TOKEN:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/);
  });

  check('nightly-security-fix.yml: merge job mints App token via shared action and uses it for update-branch and gh pr merge', () => {
    assert.match(merge, /uses:\s*\.\/\.github\/actions\/mint-bot-app-token/);
    assert.match(merge, /notify_on_missing:\s*'true'/);
    assert.match(merge, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
    assert.match(merge, /APP_GH_TOKEN:\s*\$\{\{\s*steps\.app-token\.outputs\.token \|\| github\.token\s*\}\}/);
    assert.match(
      merge,
      /GH_TOKEN="\$APP_GH_TOKEN" gh api --method PUT "repos\/\$\{GITHUB_REPOSITORY\}\/pulls\/\$\{pr_number\}\/update-branch"/,
      'merge job must call update-branch with APP_GH_TOKEN'
    );
    assert.match(
      merge,
      /\n {10}gh pr merge "\$pr_number" --squash --match-head-commit "\$HEAD_SHA"/,
      'merge job must merge with github.token so push deploys do not duplicate the dispatched ones'
    );
  });

  check('nightly-security-fix.yml: merge job tracks all head SHAs and force-cancels all non-completed pull_request runs across them', () => {
    assert.match(merge, /tracked_shas=\("\$HEAD_SHA"\)/, 'merge job must initialize tracked_shas with initial HEAD_SHA');
    assert.match(merge, /tracked_shas\+=\("\$HEAD_SHA"\)/, 'merge job must append post-update-branch HEAD_SHA to tracked_shas');
    assert.match(merge, /for sha in "\$\{tracked_shas\[@\]\}"; do/, 'merge job must iterate over all tracked_shas');
    assert.match(
      merge,
      /actions\/runs\?head_sha=\$\{sha\}&event=pull_request&per_page=100/,
      'merge job must query pull_request runs for each tracked sha'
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
