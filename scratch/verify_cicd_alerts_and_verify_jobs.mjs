import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

function extractActionBash(actionYml) {
  const marker = '      run: |\n';
  const idx = actionYml.indexOf(marker);
  assert.ok(idx > 0, 'action.yml contains bash run block');
  return actionYml
    .slice(idx + marker.length)
    .split('\n')
    .map((line) => (line.startsWith('        ') ? line.slice(8) : line))
    .join('\n');
}

console.log('🔔 Verifying shared ntfy alert action, decoupled verify jobs, and AGY CI...\n');

await check('.github/actions/notify-ntfy/action.yml defaults to little-heroes-ops, rejects little-heroes unless opted in, and warns/exits 0 when NTFY_OPS_TOKEN is unset', () => {
  const yml = readFileSync('.github/actions/notify-ntfy/action.yml', 'utf8');
  assert.ok(yml.includes('using: composite'), 'composite action');
  const defaultUrlMatch = yml.match(/ntfy_url:[\s\S]*?default:\s*'([^']+)'/);
  assert.ok(defaultUrlMatch, 'ntfy_url default is defined');
  assert.equal(
    new URL(defaultUrlMatch[1]).origin,
    'https://meshlink.tail9d175a.ts.net',
    'defaults to apphosting.yaml Tailscale Funnel URL'
  );
  const defaultTopicMatch = yml.match(/ntfy_topic:[\s\S]*?default:\s*'([^']+)'/);
  assert.ok(defaultTopicMatch, 'ntfy_topic default is defined');
  assert.equal(defaultTopicMatch[1], 'little-heroes-ops', 'defaults to little-heroes-ops topic');

  const script = extractActionBash(yml);
  const res = spawnSync('bash', ['-c', script], {
    env: {
      PATH: process.env.PATH,
      NTFY_URL: 'https://meshlink.tail9d175a.ts.net',
      NTFY_TOPIC: '',
      NTFY_TOKEN: '',
      GITHUB_WORKFLOW: 'Deploy Redirect to GitHub Pages',
      GITHUB_JOB: 'verify',
      GITHUB_REF_NAME: 'main',
      GITHUB_SHA: 'abcdef1234567890',
      GITHUB_REPOSITORY: 'recklesswarman/Little-Heroes-G',
      GITHUB_RUN_ID: '123456789',
      GITHUB_SERVER_URL: 'https://github.com'
    },
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
  assert.match(res.stdout, /::warning::.*NTFY_OPS_TOKEN/, 'emits GitHub Actions warning when ops token is missing');

  // Must reject family topic little-heroes unless ALLOW_FAMILY_TOPIC=true
  const rejected = spawnSync('bash', ['-c', script], {
    env: {
      PATH: process.env.PATH,
      NTFY_URL: 'https://meshlink.tail9d175a.ts.net',
      NTFY_TOPIC: 'little-heroes',
      NTFY_TOKEN: 'tk_test_secret_123',
      GITHUB_WORKFLOW: 'Deploy Redirect to GitHub Pages',
      GITHUB_JOB: 'verify',
      GITHUB_REF_NAME: 'main',
      GITHUB_SHA: 'abcdef1234567890',
      GITHUB_REPOSITORY: 'recklesswarman/Little-Heroes-G',
      GITHUB_RUN_ID: '123456789',
      GITHUB_SERVER_URL: 'https://github.com'
    },
    encoding: 'utf8'
  });
  assert.equal(rejected.status, 1, 'rejects family little-heroes topic by default');
  assert.match(rejected.stdout, /::error::.*little-heroes/, 'emits error when family topic is targeted');
});

await check('.github/actions/notify-ntfy/action.yml posts formatted ntfy alert with run link to mock server on little-heroes-ops', async () => {
  const yml = readFileSync('.github/actions/notify-ntfy/action.yml', 'utf8');
  const script = extractActionBash(yml);

  let received = null;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received = { method: req.method, url: req.url, headers: req.headers, body };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"test"}');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await new Promise((resolve, reject) => {
      const child = spawn('bash', ['-c', script], {
        env: {
          PATH: process.env.PATH,
          NTFY_URL: `http://127.0.0.1:${port}`,
          NTFY_TOPIC: '',
          NTFY_TOKEN: 'tk_test_secret_123',
          ALERT_PRIORITY: 'high',
          ALERT_TAGS: 'rotating_light,warning',
          GITHUB_WORKFLOW: 'Deploy Firebase Functions',
          GITHUB_JOB: 'verify',
          GITHUB_REF_NAME: 'main',
          GITHUB_SHA: '9876543210fedcba',
          GITHUB_REPOSITORY: 'recklesswarman/Little-Heroes-G',
          GITHUB_RUN_ID: '555666777',
          GITHUB_SERVER_URL: 'https://github.com'
        }
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}: ${res.stderr}`);
    assert.ok(received, 'mock ntfy server received a request');
    assert.equal(received.method, 'POST');
    assert.equal(received.url, '/little-heroes-ops');
    assert.equal(received.headers.authorization, 'Bearer tk_test_secret_123');
    assert.equal(received.headers.title, 'CI/CD Failed: Deploy Firebase Functions');
    assert.equal(received.headers.priority, 'high');
    assert.equal(
      received.headers.click,
      'https://github.com/recklesswarman/Little-Heroes-G/actions/runs/555666777'
    );
    assert.ok(received.body.includes('Deploy Firebase Functions'), 'body includes workflow name');
    assert.ok(received.body.includes('9876543'), 'body includes short commit hash');
    const runLine = received.body.split('\n').find((line) => line.startsWith('Run: '));
    assert.ok(runLine, 'body includes Run: line');
    assert.equal(
      runLine.slice('Run: '.length).trim(),
      'https://github.com/recklesswarman/Little-Heroes-G/actions/runs/555666777',
      'body includes direct GitHub Actions run link'
    );
  } finally {
    server.close();
  }
});

await check('all deploy, eval, scheduled, security-fix, and verify workflows invoke ./.github/actions/notify-ntfy on failure() with ops secrets only', () => {
  const workflows = [
    'deploy.yml',
    'deploy-agy-service.yml',
    'firebase-hosting-deploy.yml',
    'firebase-functions-deploy.yml',
    'deploy-worker.yml',
    'deploy-pi.yml',
    'nightly-security-fix.yml',
    'story-eval.yml',
    'refresh-story-seeds.yml',
    'verify-apphosting.yml'
  ];
  for (const wf of workflows) {
    const text = readFileSync(`.github/workflows/${wf}`, 'utf8');
    assert.ok(text.includes('./.github/actions/notify-ntfy'), `${wf} uses ./.github/actions/notify-ntfy`);
    assert.match(text, /if:\s*failure\(\)/, `${wf} triggers alert on failure()`);
    assert.ok(text.includes('secrets.NTFY_OPS_TOPIC'), `${wf} passes secrets.NTFY_OPS_TOPIC`);
    assert.ok(text.includes('secrets.NTFY_OPS_TOKEN'), `${wf} passes secrets.NTFY_OPS_TOKEN`);
    assert.ok(!text.includes('secrets.NTFY_TOPIC'), `${wf} must not reference family secrets.NTFY_TOPIC`);
    assert.ok(!text.includes('secrets.NTFY_TOKEN'), `${wf} must not reference family secrets.NTFY_TOKEN`);
  }
});

await check('firebase-functions-deploy.yml verify job invokes ./.github/actions/notify-ntfy on failure() with ops secrets only', () => {
  const wf = readFileSync('.github/workflows/firebase-functions-deploy.yml', 'utf8');
  const verifyJobStart = wf.search(/^ {2}verify:\r?\n/m);
  assert.ok(verifyJobStart >= 0, 'firebase-functions-deploy.yml defines jobs.verify');
  const afterVerify = wf.slice(verifyJobStart).replace(/^ {2}verify:\r?\n/, '');
  const nextJobIdx = afterVerify.search(/^ {2}[A-Za-z0-9_-]+:/m);
  const verifyJobBlock = nextJobIdx >= 0 ? afterVerify.slice(0, nextJobIdx) : afterVerify;
  assert.ok(
    verifyJobBlock.includes('./.github/actions/notify-ntfy'),
    'firebase-functions-deploy.yml verify job uses ./.github/actions/notify-ntfy'
  );
  assert.match(
    verifyJobBlock,
    /if:\s*failure\(\)/,
    'firebase-functions-deploy.yml verify job triggers alert on failure()'
  );
  assert.ok(
    verifyJobBlock.includes('secrets.NTFY_URL'),
    'firebase-functions-deploy.yml verify job passes secrets.NTFY_URL'
  );
  assert.ok(
    verifyJobBlock.includes('secrets.NTFY_OPS_TOPIC'),
    'firebase-functions-deploy.yml verify job passes secrets.NTFY_OPS_TOPIC'
  );
  assert.ok(
    verifyJobBlock.includes('secrets.NTFY_OPS_TOKEN'),
    'firebase-functions-deploy.yml verify job passes secrets.NTFY_OPS_TOKEN'
  );
  assert.ok(
    !verifyJobBlock.includes('secrets.NTFY_TOPIC'),
    'firebase-functions-deploy.yml verify job must not reference family secrets.NTFY_TOPIC'
  );
  assert.ok(
    !verifyJobBlock.includes('secrets.NTFY_TOKEN'),
    'firebase-functions-deploy.yml verify job must not reference family secrets.NTFY_TOKEN'
  );
});

await check('deploy-pi.yml defines alert-deploy-failure with needs: deploy and if: failure()', () => {
  const wf = readFileSync('.github/workflows/deploy-pi.yml', 'utf8');
  assert.match(wf, /alert-deploy-failure:\n\s+needs:\s*deploy\n\s+if:\s*failure\(\)/);
  assert.doesNotMatch(wf, /pull_request/);
});

await check('deploy-worker.yml defines main-only alert-check-failure with needs: check and keeps check secret-free', () => {
  const wf = readFileSync('.github/workflows/deploy-worker.yml', 'utf8').replace(/\r\n/g, '\n');
  const jobsSection = wf.slice(wf.indexOf('\njobs:'));
  const jobBlock = (name) => {
    const m = jobsSection.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`));
    return m ? m[1] : '';
  };
  const checkJob = jobBlock('check');
  const alertJob = jobBlock('alert-check-failure');
  assert.ok(checkJob.length > 0, 'defines check job');
  assert.doesNotMatch(checkJob, /\bsecrets\./, 'check job references no secrets');
  assert.ok(!checkJob.includes('./.github/actions/notify-ntfy'), 'check job does not invoke notify-ntfy');
  assert.ok(alertJob.length > 0, 'defines alert-check-failure job');
  assert.match(alertJob, /(?:^|\n)    needs: check\n/, 'alert-check-failure depends on check');
  assert.match(
    alertJob,
    /(?:^|\n)    if: failure\(\) && github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)\n/,
    'alert-check-failure gates on failure() and main push/workflow_dispatch'
  );
  assert.ok(alertJob.includes('./.github/actions/notify-ntfy'), 'alert-check-failure invokes notify-ntfy');
  assert.ok(alertJob.includes('secrets.NTFY_OPS_TOKEN'), 'alert-check-failure uses secrets.NTFY_OPS_TOKEN');
});

await check('firebase-functions-deploy.yml has verify-live job probing /api/gemini/health and ledger callable, and voiceApi.ts exposes /health', () => {
  const voiceApi = readFileSync('functions/src/voiceApi.ts', 'utf8');
  assert.match(voiceApi, /app\.get\(\["\/health",\s*"\/api\/gemini\/health"\]/);
  const wf = readFileSync('.github/workflows/firebase-functions-deploy.yml', 'utf8');
  assert.match(wf, /^\s{2}verify(?:-live)?:\r?\n\s{4}needs:\s*deploy\b/m);
  assert.ok(wf.includes('/api/gemini/health'));
  assert.ok(wf.includes('cloudfunctions.net/ledger'));
  assert.ok(wf.includes('UNAUTHENTICATED'));
});

await check('verify-apphosting.yml triggers on push to main & workflow_dispatch, grants read-only checks: read, scopes concurrency to jobs.verify, polls firebase-app-hosting check runs, probes /api/health/live, and runs PARITY_LIVE=1', () => {
  const wf = readFileSync('.github/workflows/verify-apphosting.yml', 'utf8');
  assert.match(wf, /push:\r?\n\s+branches:\s*\[\s*["']?main["']?\s*\]/, 'triggers on push to main');
  assert.doesNotMatch(wf, /^\s*check_run:/m, 'does not subscribe to global check_run events');
  assert.ok(wf.includes('workflow_dispatch:'), 'preserves workflow_dispatch trigger');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  assert.match(head, /^permissions:\r?\n(?: {2}[\w-]+: read\r?\n)* {2}contents: read\b/m, 'grants contents: read at workflow level');
  assert.match(head, /^permissions:\r?\n(?: {2}[\w-]+: read\r?\n)* {2}checks: read\b/m, 'grants checks: read at workflow level');
  const verifyJobStart = wf.search(/^ {2}verify:\r?\n/m);
  assert.ok(verifyJobStart >= 0, 'defines jobs.verify');
  const afterVerify = wf.slice(verifyJobStart).replace(/^ {2}verify:\r?\n/, '');
  const nextJobIdx = afterVerify.search(/^ {2}[A-Za-z0-9_-]+:/m);
  const verifyJobBlock = nextJobIdx >= 0 ? afterVerify.slice(0, nextJobIdx) : afterVerify;
  assert.match(
    verifyJobBlock,
    /^ {4}concurrency:\r?\n(?: {6}.*\r?\n)*? {6}group:\s*["']?verify-apphosting["']?\s*$/m,
    'scopes concurrency group verify-apphosting to jobs.verify'
  );
  assert.match(
    verifyJobBlock,
    /^ {4}concurrency:\r?\n(?: {6}.*\r?\n)*? {6}cancel-in-progress:\s*true\s*$/m,
    'sets cancel-in-progress: true on jobs.verify concurrency'
  );
  const timeoutMatch = verifyJobBlock.match(/^ {4}timeout-minutes:\s*(\d+)\s*$/m);
  assert.ok(timeoutMatch && Number(timeoutMatch[1]) >= 45, 'timeout-minutes exceeds combined check-run polling, liveness, and parity windows');
  assert.match(verifyJobBlock, /\n {10}ref: \$\{\{ github\.sha \}\}\r?\n/, 'checks out pushed commit (github.sha)');
  assert.ok(verifyJobBlock.includes('GH_TOKEN: ${{ github.token }}'), 'passes github.token via GH_TOKEN env var');
  assert.ok(
    verifyJobBlock.includes('repos/${GITHUB_REPOSITORY}/commits/${GITHUB_SHA}/check-runs?per_page=100'),
    'polls commit check-runs API for GITHUB_SHA'
  );
  assert.ok(
    verifyJobBlock.includes('.app.slug == "firebase-app-hosting"'),
    'filters check-runs for firebase-app-hosting app'
  );
  assert.ok(verifyJobBlock.includes('"completed success") exit 0'), 'succeeds when check run finishes with success');
  assert.ok(verifyJobBlock.includes('completed*)'), 'fails when check run finishes with non-success conclusion');
  const healthzMatch = wf.match(/^\s*HEALTHZ_URL:\s*(\S+)\s*$/m);
  assert.ok(healthzMatch, 'HEALTHZ_URL env var is configured');
  assert.equal(
    new URL(healthzMatch[1]).href,
    'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/api/health/live'
  );
  assert.ok(wf.includes("PARITY_LIVE: '1'"));
  assert.ok(wf.includes('node scratch/verify_multi_host_parity.mjs'));

  const nightlyWf = readFileSync('.github/workflows/nightly-security-fix.yml', 'utf8');
  assert.ok(
    nightlyWf.includes('gh workflow run verify-apphosting.yml --ref main'),
    'nightly-security-fix.yml dispatches verify-apphosting.yml on main after GITHUB_TOKEN merges'
  );
});

await check('ci.yml defines isolated agy-service job running pytest and docker build', () => {
  const wf = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(wf, /^\s{2}agy-service:/m);
  assert.ok(wf.includes('little-heroes-agy-service/requirements.txt'));
  assert.ok(wf.includes('pytest'));
  assert.ok(
    wf.includes('docker/build-push-action') || wf.includes('docker build'),
    'agy-service builds Docker image'
  );
  assert.ok(wf.includes('little-heroes-agy-service'));
});

await check('injecting an HTML response for a JS bundle causes verify_multi_host_parity.mjs to exit with code 1', () => {
  const stubFile = join(tmpdir(), `parity-html-bundle-stub-${process.pid}.mjs`);
  const stubCode = `
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/api/rex/health')) {
        return new Response(JSON.stringify({ status: 'ok', service: 'little-heroes-rex-agy', version: '2.0.0' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      if (s.includes('github.io') || s.includes('little-heroes-quest-8842.web.app')) {
        return new Response('', {
          status: 301,
          headers: { location: 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/' }
        });
      }
      if (s.includes('/assets/')) {
        return new Response('<!DOCTYPE html><html><body>404 fallback</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
      return new Response(
        '<!DOCTYPE html><html><head><title>Little Hero Adventures</title></head><body><div id="app"></div><script type="module" crossorigin src="/assets/index-fake.js"></script></body></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    };
  `;
  writeFileSync(stubFile, stubCode, 'utf8');
  try {
    const res = spawnSync(
      'node',
      ['--import', stubFile, 'scratch/verify_multi_host_parity.mjs'],
      { env: { ...process.env, PARITY_LIVE: '1', PARITY_LIVE_DEADLINE_SECONDS: '0' }, encoding: 'utf8', timeout: 30000 }
    );
    assert.equal(res.status, 1, `expected exit code 1 on HTML-for-JS defect, got ${res.status}`);
    assert.match(res.stderr, /LIVE HOST\(S\) FAILED|LIVE HOST DEFECTS DETECTED|MULTI-HOST PARITY FAILED/);
  } finally {
    try { unlinkSync(stubFile); } catch { /* ignore */ }
  }
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
