#!/usr/bin/env node
/**
 * scratch/verify_pi_deploy_preflight_and_lock.mjs
 *
 * Verifies:
 * 1. deploy-pi.yml uses cancel-in-progress: true and a hosted preflight job (timeout 5m)
 *    that checks [self-hosted, pi] runner status when PI_RUNNER_STATUS_TOKEN is set.
 * 2. deploy-pi-watchdog.yml runs on a schedule on ubuntu-latest, cancels deploy-pi.yml runs
 *    stuck in queued status >20 minutes, and deduplicates its alert issue.
 * 3. pr-agent-verify-deploy.yml and nightly-security-fix.yml distinguish cancelled or
 *    runner-offline deploy-pi.yml runs as degraded without masking hard failures, and
 *    pr-agent-verify-deploy.yml records pi_status in deploy-result.json.
 * 4. scripts/pi/update-little-heroes.sh acquires flock before git fetch / npm ci, serializes
 *    overlapping runs, and exits cleanly on SIGTERM without leaving a partial dist/ build or
 *    sending a false failure alert.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function writeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function startMockNtfy() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ headers: req.headers, body });
      res.writeHead(200);
      res.end('ok');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/pi-alerts`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code, signal) => resolve({ status: code, signal, stdout, stderr }));
  });
}

console.log('Checking Pi deploy preflight, watchdog, downstream handling, and update lock...');

await test('deploy-pi.yml enables cancel-in-progress and gates self-hosted jobs behind hosted preflight', async () => {
  const wf = read('.github/workflows/deploy-pi.yml');
  assert.match(wf, /concurrency:\n\s+group: deploy-pi\n\s+cancel-in-progress: true/);
  assert.match(wf, /preflight:\n[\s\S]*?runs-on: ubuntu-latest[\s\S]*?timeout-minutes: 5/);
  assert.match(wf, /secrets\.PI_RUNNER_STATUS_TOKEN/);
  assert.match(wf, /actions\/runners\?per_page=100/);
  assert.match(wf, /deploy:\n\s+needs: preflight\n\s+if: github\.repository == 'recklesswarman\/Little-Heroes-G' && needs\.preflight\.outputs\.runner_online == 'true'/);
  assert.match(wf, /screens:\n\s+needs: deploy/);
  assert.doesNotMatch(wf, /pull_request/, 'deploy-pi.yml must never trigger on pull requests');
});

await test('deploy-pi-watchdog.yml cancels stale queued deploy-pi.yml runs (>20m) and deduplicates alerts', async () => {
  const wf = read('.github/workflows/deploy-pi-watchdog.yml');
  assert.match(wf, /schedule:\n\s+- cron:/);
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.match(wf, /STALE_THRESHOLD_SECONDS:\s*"1200"/);
  assert.match(wf, /actions\/workflows\/deploy-pi\.yml\/runs\?status=queued/);
  assert.match(wf, /actions\/runs\/\$\{run_id\}\/cancel/);
  assert.match(wf, /gh issue list --state open --label "\$ALERT_LABEL"/);
  assert.match(wf, /gh issue create/);
});

await test('pr-agent-verify-deploy.yml and nightly-security-fix.yml treat offline/cancelled Pi deploys as degraded', async () => {
  const prAgent = read('.github/workflows/pr-agent-verify-deploy.yml');
  assert.match(prAgent, /deploy-pi\.yml/);
  assert.match(prAgent, /gh run view "\$id" --json conclusion,jobs/);
  assert.match(prAgent, /pi_status="degraded"/);
  assert.match(prAgent, /pi_reason="runner-offline"/);
  assert.match(prAgent, /pi_reason="cancelled"/);
  assert.match(prAgent, /--arg pi_status "\$PI_STATUS"/);
  assert.match(prAgent, /pi_status: \$pi_status/);

  const nightly = read('.github/workflows/nightly-security-fix.yml');
  assert.match(nightly, /gh run view "\$id" --json conclusion,jobs/);
  assert.match(nightly, /pi_status="degraded"/);
  assert.match(nightly, /pi_reason="runner-offline"/);
  assert.match(nightly, /pi_reason="cancelled"/);
});

await test('update-little-heroes.sh acquires flock before git fetch and npm ci', async () => {
  const sh = read('scripts/pi/update-little-heroes.sh');
  const flockIdx = sh.indexOf('flock -w');
  const fetchIdx = sh.search(/git (?:-C "\$REPO_DIR" )?fetch/);
  const npmCiIdx = sh.indexOf('npm ci');
  assert.ok(flockIdx > 0, 'update-little-heroes.sh invokes flock');
  assert.ok(fetchIdx > 0 && flockIdx < fetchIdx, 'flock is acquired before git fetch');
  assert.ok(flockIdx < npmCiIdx, 'flock is acquired before npm ci');

  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-lock-test-'));
  try {
    const fakeHome = path.join(tmp, 'home');
    const appDir = path.join(fakeHome, 'apps', 'little-heroes');
    const fakeBin = path.join(tmp, 'bin');
    const logFile = path.join(tmp, 'calls.log');
    const lockFile = path.join(tmp, 'update.lock');
    fs.mkdirSync(path.join(appDir, 'repo', '.git'), { recursive: true });
    fs.mkdirSync(fakeBin, { recursive: true });

    writeExecutable(path.join(fakeBin, 'git'), `#!/usr/bin/env bash
echo "git $*" >> "${logFile}"
exit 0
`);
    writeExecutable(path.join(fakeBin, 'npm'), `#!/usr/bin/env bash
echo "npm $*" >> "${logFile}"
exit 0
`);

    // Hold the lock in a background flock process so update-little-heroes.sh must time out
    // without touching git or npm.
    const holder = spawn('flock', [lockFile, 'sleep', '5'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 250));
    try {
      const res = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', 'main'], {
        env: {
          ...process.env,
          HOME: fakeHome,
          PATH: `${fakeBin}:${process.env.PATH}`,
          PI_ALERTS_URL: ntfy.url,
          PI_UPDATE_LOCK_FILE: lockFile,
          PI_UPDATE_LOCK_WAIT_SECONDS: '1',
        },
      });
      assert.notEqual(res.status, 0, 'must exit non-zero when lock wait times out');
      assert.match(res.stderr, /Timed out waiting for Little Heroes update lock/);
      assert.equal(fs.existsSync(logFile), false, 'git and npm must not run while lock is held');
    } finally {
      holder.kill('SIGTERM');
    }
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('update-little-heroes.sh cleans up staging build and avoids false failure alert on SIGTERM', async () => {
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-interrupt-test-'));
  try {
    const fakeHome = path.join(tmp, 'home');
    const baseDir = path.join(fakeHome, 'apps', 'little-heroes');
    const repoDir = path.join(baseDir, 'repo');
    const releasesDir = path.join(baseDir, 'releases');
    const prevSha = '1111111111111111111111111111111111111111';
    const nextSha = '2222222222222222222222222222222222222222';
    const prevReleaseDir = path.join(releasesDir, prevSha);
    const fakeBin = path.join(tmp, 'bin');
    const lockFile = path.join(tmp, 'update.lock');
    const markerFile = path.join(tmp, 'build-started');

    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(prevReleaseDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(prevReleaseDir, 'dist', 'index.html'), 'known-good-build');
    fs.symlinkSync(prevReleaseDir, path.join(baseDir, 'current'));
    fs.mkdirSync(fakeBin, { recursive: true });

    writeExecutable(path.join(fakeBin, 'git'), `#!/usr/bin/env bash
if [ "$1" = "clone" ]; then
  dest="\${@: -1}"
  mkdir -p "$dest/.git"
  exit 0
fi
if [ "$1" = "-C" ] && [ "$3" = "rev-parse" ]; then
  echo "${nextSha}"
  exit 0
fi
exit 0
`);
    writeExecutable(path.join(fakeBin, 'npm'), `#!/usr/bin/env bash
if [ "$1" = "ci" ]; then
  exit 0
fi
mkdir -p dist
echo "partial-build" > dist/index.html
touch "${markerFile}"
sleep 30
`);

    const child = spawn('bash', ['scripts/pi/update-little-heroes.sh', 'main'], {
      env: {
        ...process.env,
        HOME: fakeHome,
        PATH: `${fakeBin}:${process.env.PATH}`,
        PI_ALERTS_URL: ntfy.url,
        PI_UPDATE_LOCK_FILE: lockFile,
        PI_UPDATE_LOCK_WAIT_SECONDS: '5',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });

    // Wait for mock npm run build to start writing to the isolated release dir.
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(markerFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(fs.existsSync(markerFile), 'mock npm run build started');

    child.kill('SIGTERM');
    const exitCode = await new Promise((resolve) => child.on('close', (code) => resolve(code)));
    assert.equal(exitCode, 130, `expected clean interrupt exit 130, got ${exitCode} (stderr: ${stderr})`);
    assert.equal(fs.realpathSync(path.join(baseDir, 'current')), fs.realpathSync(prevReleaseDir), 'current symlink must remain on previous release');
    assert.equal(fs.readFileSync(path.join(baseDir, 'current', 'dist', 'index.html'), 'utf8'), 'known-good-build', 'existing active release dist/ must remain intact');

    const leftovers = fs.readdirSync(releasesDir).filter((name) => name === nextSha || name.startsWith('.staging-'));
    assert.deepEqual(leftovers, [], 'no interrupted release or staging directories left behind');
    assert.equal(ntfy.requests.length, 0, 'interrupt must not trigger a false update FAILED alert');
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Pi deploy preflight, watchdog, and update lock checks passed');
