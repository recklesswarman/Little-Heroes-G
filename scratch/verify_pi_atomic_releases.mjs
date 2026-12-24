// Offline verification of Raspberry Pi atomic symlinked releases, legacy in-place
// checkout migration, pre-restart build verification, automatic /healthz rollback,
// 3-release retention, voice-extras SHA/version pinning, and background setup alerts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function writeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function runCmd(cmd, args, { env = process.env, cwd = process.cwd(), timeout = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out running ${cmd} ${args.join(' ')}`));
    }, timeout);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function startMockNtfy() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/pi-alerts`,
        requests,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

function seedPiRepo(tmp) {
  const bareRepo = path.join(tmp, 'origin.git');
  const seedRepo = path.join(tmp, 'seed');
  assert.equal(spawnSync('git', ['init', '--bare', bareRepo], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['-C', bareRepo, 'config', 'uploadpack.allowAnySHA1InWant', 'true'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['clone', bareRepo, seedRepo], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['-C', seedRepo, 'config', 'user.email', 'test@example.com'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['-C', seedRepo, 'config', 'user.name', 'Test'], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['-C', seedRepo, 'checkout', '-B', 'main'], { encoding: 'utf8' }).status, 0);

  const piDir = path.join(seedRepo, 'scripts', 'pi');
  fs.mkdirSync(path.join(piDir, 'little-heroes.service.d'), { recursive: true });
  fs.copyFileSync('scripts/pi/update-little-heroes.sh', path.join(piDir, 'update-little-heroes.sh'));
  fs.copyFileSync('scripts/pi/notify-pi-alert.sh', path.join(piDir, 'notify-pi-alert.sh'));
  fs.copyFileSync('scripts/pi/little-heroes.service', path.join(piDir, 'little-heroes.service'));
  fs.copyFileSync('scripts/pi/little-heroes.service.d/pi-alert.conf', path.join(piDir, 'little-heroes.service.d/pi-alert.conf'));
  fs.copyFileSync('scripts/pi/little-heroes.service.d/current-release.conf', path.join(piDir, 'little-heroes.service.d/current-release.conf'));
  for (const unit of [
    'pi-alert@.service',
    'little-heroes-weekly-report.service',
    'little-heroes-weekly-report.timer',
    'little-heroes-calendar-prep.service',
    'little-heroes-calendar-prep.timer',
    'little-heroes-school-calendar.service',
    'little-heroes-school-calendar.timer'
  ]) {
    fs.copyFileSync(path.join('scripts/pi', unit), path.join(piDir, unit));
  }
  writeExecutable(path.join(piDir, 'install-extras.sh'), '#!/usr/bin/env bash\nexit 0\n');
  fs.writeFileSync(path.join(seedRepo, 'server.js'), '// stub server\n');

  const commitRelease = (label) => {
    fs.writeFileSync(path.join(seedRepo, 'version.txt'), `${label}\n`);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'add', '.'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'commit', '-m', label], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'push', '-u', 'origin', 'main'], { encoding: 'utf8' }).status, 0);
    return spawnSync('git', ['-C', seedRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  };

  return { bareRepo, seedRepo, commitRelease };
}

console.log('🧪 Raspberry Pi atomic symlinked releases, rollback & voice pinning verification');

await test('deploy-pi.yml executes update-little-heroes.sh from DEPLOY_SHA via git show and points steps to current/', () => {
  const wf = fs.readFileSync('.github/workflows/deploy-pi.yml', 'utf8');
  assert.match(wf, /DEPLOY_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/, 'must pass DEPLOY_SHA: ${{ github.sha }}');
  assert.match(wf, /^permissions:\s*\n  contents:\s*read\b/m, 'must keep top-level read-only permissions');
  const jobsSection = wf.slice(wf.indexOf('\njobs:'));
  const nonGuardJobs = [...jobsSection.matchAll(/\n  ([A-Za-z][\w-]*):\n([\s\S]*?)(?=\n  [A-Za-z][\w-]*:\n|$)/g)]
    .filter(([, name]) => name !== 'queue-guard');
  for (const [, name, block] of nonGuardJobs) {
    assert.doesNotMatch(block, /:\s*write\b/, `job "${name}" must not request write permissions`);
  }
  assert.doesNotMatch(wf, /\bpull_request\b/, 'must never trigger on pull_request');
  assert.match(wf, /concurrency:\s*\n\s+group:\s*deploy-pi\s*\n\s+cancel-in-progress:\s*false/, 'must use cancel-in-progress: false');
  assert.match(wf, /git -C "\$GIT_SRC" show "\$\{DEPLOY_SHA\}:scripts\/pi\/update-little-heroes\.sh"/, 'must run update-little-heroes.sh from DEPLOY_SHA via git show');
  assert.doesNotMatch(wf, /~\/bin\/update-little-heroes\.sh/, 'must not rely on stale ~/bin/update-little-heroes.sh');
  assert.match(wf, /SKIP_INSTALL_EXTRAS:\s*["']?1["']?/, 'must pass SKIP_INSTALL_EXTRAS=1 in deploy step');
  assert.match(wf, /bash ~\/apps\/little-heroes\/current\/scripts\/pi\/install-extras\.sh/, 'install-extras step must point to current/');
  assert.match(wf, /bash ~\/apps\/little-heroes\/current\/scripts\/pi\/screens\/run-screens\.sh/, 'screens step must point to current/');
});

await test('all four systemd units, drop-in, run-screens.sh, and set-calendar.sh point to ~/apps/little-heroes/current', () => {
  for (const unit of [
    'scripts/pi/little-heroes.service',
    'scripts/pi/little-heroes-calendar-prep.service',
    'scripts/pi/little-heroes-school-calendar.service',
    'scripts/pi/little-heroes-weekly-report.service'
  ]) {
    const content = fs.readFileSync(unit, 'utf8');
    assert.match(content, /^WorkingDirectory=%h\/apps\/little-heroes\/current$/m, `${unit} must use WorkingDirectory=%h/apps/little-heroes/current`);
    assert.match(content, /^EnvironmentFile=%h\/apps\/little-heroes\.env$/m, `${unit} must keep EnvironmentFile outside releases`);
  }
  const dropIn = fs.readFileSync('scripts/pi/little-heroes.service.d/current-release.conf', 'utf8');
  assert.match(dropIn, /^WorkingDirectory=%h\/apps\/little-heroes\/current$/m, 'current-release.conf drop-in must set WorkingDirectory to current');

  const runScreens = fs.readFileSync('scripts/pi/screens/run-screens.sh', 'utf8');
  assert.match(runScreens, /APP_DIR="\$\{APP_DIR:-\$HOME\/apps\/little-heroes\/current\}"/, 'run-screens.sh must default APP_DIR to current');

  const setCal = fs.readFileSync('scripts/pi/set-calendar.sh', 'utf8');
  assert.match(setCal, /APP_DIR="\$\{APP_DIR:-\$HOME\/apps\/little-heroes\/current\}"/, 'set-calendar.sh must default APP_DIR to current');
});

await test('legacy migration, exact SHA release staging, build failure isolation, /healthz rollback, and 3-release retention', async () => {
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-pi-atomic-'));
  try {
    const { bareRepo, commitRelease } = seedPiRepo(tmp);
    const sha1 = commitRelease('release-1');
    const sha2 = commitRelease('release-2');
    const sha3 = commitRelease('release-3');
    const sha4 = commitRelease('release-4');

    const homeDir = path.join(tmp, 'home');
    const baseDir = path.join(homeDir, 'apps', 'little-heroes');
    const binDir = path.join(tmp, 'fake-bin');
    const buildEnvLog = path.join(tmp, 'build-env.log');
    const systemctlLog = path.join(tmp, 'systemctl.log');
    const failBuildFlag = path.join(tmp, 'fail-build');
    const activeVersionFile = path.join(tmp, 'active-version.txt');
    const badHealthzVersion = path.join(tmp, 'bad-healthz-version.txt');

    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(homeDir, 'apps'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, 'apps', 'little-heroes.env'), 'VITE_UMAMI_HOST=https://umami.local\nVITE_UMAMI_WEBSITE_ID=site-42\n');

    // Start with a legacy in-place checkout at ~/apps/little-heroes/.git (pre-migration).
    assert.equal(spawnSync('git', ['clone', bareRepo, baseDir], { encoding: 'utf8' }).status, 0);
    fs.mkdirSync(path.join(baseDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(baseDir, 'dist', 'index.html'), '<html>legacy</html>\n');

    // Stub npm: builds dist/index.html unless failBuildFlag is present.
    writeExecutable(path.join(binDir, 'npm'), `#!/usr/bin/env bash
if [ "$1" = "run" ] && [ "$2" = "build" ]; then
  if [ -f "${failBuildFlag}" ]; then
    echo "simulated vite build error" >&2
    exit 1
  fi
  printf 'UMAMI=%s/%s\\n' "\${VITE_UMAMI_HOST:-}" "\${VITE_UMAMI_WEBSITE_ID:-}" > "${buildEnvLog}"
  mkdir -p dist
  printf '<html>%s</html>\\n' "$(cat version.txt)" > dist/index.html
fi
exit 0
`);

    // Stub systemctl: on restart little-heroes.service, record which version current/ points to.
    writeExecutable(path.join(binDir, 'systemctl'), `#!/usr/bin/env bash
echo "$*" >> "${systemctlLog}"
if [ "$1" = "--user" ] && [ "$2" = "restart" ] && [ "$3" = "little-heroes.service" ]; then
  cat "${baseDir}/current/version.txt" > "${activeVersionFile}"
fi
exit 0
`);

    // Local /healthz HTTP server that returns 500 when activeVersionFile matches badHealthzVersion.
    const healthServer = http.createServer((req, res) => {
      const running = fs.existsSync(activeVersionFile) ? fs.readFileSync(activeVersionFile, 'utf8').trim() : '';
      const bad = fs.existsSync(badHealthzVersion) ? fs.readFileSync(badHealthzVersion, 'utf8').trim() : '';
      if (bad && running === bad) {
        res.writeHead(500);
        res.end('unhealthy');
        return;
      }
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise((resolve) => healthServer.listen(0, '127.0.0.1', resolve));
    const { port: healthPort } = healthServer.address();

    try {
      const baseEnv = {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`,
        SKIP_INSTALL_EXTRAS: '1',
        LITTLE_HEROES_REPO_URL: bareRepo,
        LITTLE_HEROES_HEALTHZ_URL: `http://127.0.0.1:${healthPort}/healthz`,
        LITTLE_HEROES_HEALTHZ_ATTEMPTS: '2',
        LITTLE_HEROES_HEALTHZ_INTERVAL: '0',
        PI_ALERTS_URL: ntfy.url
      };

      // 1) Reject malformed DEPLOY_SHA and arbitrary branch names.
      for (const badSha of ['not-a-sha', 'deadbeef', `${sha1}extra`]) {
        const res = await runCmd('bash', ['scripts/pi/update-little-heroes.sh'], {
          env: { ...baseEnv, DEPLOY_SHA: badSha }
        });
        assert.notEqual(res.status, 0, `must reject malformed DEPLOY_SHA: ${badSha}`);
        assert.match(res.stderr, /Invalid DEPLOY_SHA/i);
      }
      for (const badArg of ['deadbeef', 'feature/foo', '--detach']) {
        const res = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', badArg], { env: baseEnv });
        assert.notEqual(res.status, 0, `must reject arbitrary branch/arg: ${badArg}`);
        assert.match(res.stderr, /Invalid target/i);
      }

      // 2) First deploy migrates legacy ~/apps/little-heroes/.git -> repo/ + releases/<sha1> + current symlink.
      const d1 = await runCmd('bash', ['scripts/pi/update-little-heroes.sh'], {
        env: { ...baseEnv, DEPLOY_SHA: sha1.toUpperCase() }
      });
      assert.equal(d1.status, 0, `first migrated deploy failed: ${d1.stderr}`);
      assert.ok(fs.existsSync(path.join(baseDir, 'repo', '.git')), 'legacy checkout migrated to ~/apps/little-heroes/repo');
      assert.ok(!fs.existsSync(path.join(baseDir, '.git')), 'legacy .git no longer at top level');
      assert.ok(fs.lstatSync(path.join(baseDir, 'current')).isSymbolicLink(), 'current must be a symlink');
      assert.equal(fs.realpathSync(path.join(baseDir, 'current')), fs.realpathSync(path.join(baseDir, 'releases', sha1)));
      assert.equal(fs.readFileSync(buildEnvLog, 'utf8').trim(), 'UMAMI=https://umami.local/site-42');
      assert.equal(fs.readFileSync(activeVersionFile, 'utf8').trim(), 'release-1');
      assert.ok(fs.existsSync(path.join(homeDir, '.config/systemd/user/little-heroes.service.d/current-release.conf')));

      // 3) Simulated build failure for sha2 leaves current -> sha1 untouched, deletes releases/<sha2>, does not restart.
      const restartsBeforeFail = (fs.readFileSync(systemctlLog, 'utf8').match(/restart little-heroes\.service/g) || []).length;
      fs.writeFileSync(failBuildFlag, '1');
      const failBuild = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', sha2], { env: baseEnv });
      fs.unlinkSync(failBuildFlag);
      assert.notEqual(failBuild.status, 0, 'failed build must exit non-zero');
      assert.equal(fs.realpathSync(path.join(baseDir, 'current')), fs.realpathSync(path.join(baseDir, 'releases', sha1)), 'current must remain on sha1 after build failure');
      assert.ok(!fs.existsSync(path.join(baseDir, 'releases', sha2)), 'failed release directory must be removed');
      const restartsAfterFail = (fs.readFileSync(systemctlLog, 'utf8').match(/restart little-heroes\.service/g) || []).length;
      assert.equal(restartsAfterFail, restartsBeforeFail, 'service must not restart on build failure');

      // 4) Deploy sha2 cleanly so we can test /healthz rollback on sha3.
      const d2 = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', sha2], { env: baseEnv });
      assert.equal(d2.status, 0, `sha2 deploy failed: ${d2.stderr}`);
      assert.equal(fs.realpathSync(path.join(baseDir, 'current')), fs.realpathSync(path.join(baseDir, 'releases', sha2)));

      // 5) Simulated /healthz failure on sha3 automatically rolls back current -> sha2, restarts, passes /healthz, alerts ntfy, exits non-zero.
      const ntfyCountBeforeRollback = ntfy.requests.length;
      fs.writeFileSync(badHealthzVersion, 'release-3');
      const failHealth = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', sha3], { env: baseEnv });
      fs.unlinkSync(badHealthzVersion);
      assert.notEqual(failHealth.status, 0, 'failed /healthz deploy must exit non-zero even after rollback');
      assert.equal(fs.realpathSync(path.join(baseDir, 'current')), fs.realpathSync(path.join(baseDir, 'releases', sha2)), 'current must be rolled back to sha2');
      assert.equal(fs.readFileSync(activeVersionFile, 'utf8').trim(), 'release-2', 'service must be running previous release after rollback');
      assert.ok(!fs.existsSync(path.join(baseDir, 'releases', sha3)), 'unhealthy release directory must be cleaned up');
      const rollbackAlerts = ntfy.requests.slice(ntfyCountBeforeRollback);
      assert.ok(rollbackAlerts.some((r) => /rolled back/i.test(r.headers.title || '')), 'must send ntfy rollback alert');

      // 6) Deploy sha3 and sha4 (4 total deploys) and verify retention keeps only the 3 most recent releases (sha2, sha3, sha4).
      const d3 = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', sha3], { env: baseEnv });
      assert.equal(d3.status, 0, `sha3 deploy failed: ${d3.stderr}`);
      const d4 = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', sha4], { env: baseEnv });
      assert.equal(d4.status, 0, `sha4 deploy failed: ${d4.stderr}`);
      const keptReleases = fs.readdirSync(path.join(baseDir, 'releases')).sort();
      assert.equal(keptReleases.length, 3, `must keep at most 3 releases, got: ${keptReleases.join(', ')}`);
      assert.ok(keptReleases.includes(sha4), 'active release sha4 must be retained');
      assert.ok(!keptReleases.includes(sha1), 'oldest release sha1 must be pruned');
    } finally {
      await new Promise((r) => healthServer.close(r));
    }
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('setup-voice-extras.sh pins dependencies/SHA, rejects tampered models, and records setup.status', async () => {
  const reqs = fs.readFileSync('scripts/pi/voice-extras/requirements.txt', 'utf8');
  const reqLines = reqs.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(reqLines.some((l) => /^kokoro-onnx==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin kokoro-onnx');
  assert.ok(reqLines.some((l) => /^soundfile==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin soundfile');
  assert.ok(reqLines.some((l) => /^numpy==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin numpy');
  for (const line of reqLines) {
    assert.match(line, /^[A-Za-z0-9_.-]+==[A-Za-z0-9_.+-]+$/, `every requirement must be exact-version pinned: ${line}`);
  }

  const sums = fs.readFileSync('scripts/pi/voice-extras/SHA256SUMS', 'utf8');
  assert.match(sums, /^[0-9a-f]{64}  kokoro-v1\.0\.onnx$/m);
  assert.match(sums, /^[0-9a-f]{64}  voices-v1\.0\.bin$/m);

  const setupSh = fs.readFileSync('scripts/pi/setup-voice-extras.sh', 'utf8');
  // Installed either directly from a pip git URL ("useful-moonshine-onnx @ git+...@<sha>#...")
  // or, since the Python 3.13 version-reader patch, by cloning usefulsensors/moonshine.git and
  // checking out a pinned commit var before installing from that local clone -- either way the
  // commit must be pinned to a 40-char SHA, not a branch or tag.
  const pinnedViaPipUrl =
    /useful-moonshine-onnx @ git\+https:\/\/github\.com\/usefulsensors\/moonshine\.git@[0-9a-f]{40}#subdirectory=moonshine-onnx/.test(
      setupSh
    );
  const pinnedViaLocalClone =
    /usefulsensors\/moonshine\.git["'\s]/.test(setupSh) &&
    /MOONSHINE_COMMIT=["']?[0-9a-f]{40}["']?/.test(setupSh) &&
    /checkout\s.*MOONSHINE_COMMIT/.test(setupSh);
  assert.ok(
    pinnedViaPipUrl || pinnedViaLocalClone,
    'setup-voice-extras.sh must pin useful-moonshine-onnx to a 40-char commit SHA'
  );
  assert.match(setupSh, /scripts\/pi\/voice-extras\/requirements\.txt/);
  assert.match(setupSh, /sha256sum -c/);

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end('tampered-model-payload');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-voice-sum-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const binDir = path.join(tmp, 'bin');
    const venvBin = path.join(homeDir, 'apps', 'voice-extras', 'venv', 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(venvBin, { recursive: true });
    writeExecutable(path.join(binDir, 'ffmpeg'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(binDir, 'systemctl'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(venvBin, 'python'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(venvBin, 'pip'), '#!/usr/bin/env bash\nexit 0\n');

    const res = await runCmd('bash', ['scripts/pi/setup-voice-extras.sh'], {
      env: {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`,
        VOICE_EXTRAS_RELEASE_URL: `http://127.0.0.1:${port}`,
        SKIP_MOONSHINE_INSTALL: '1'
      }
    });
    assert.notEqual(res.status, 0, 'setup-voice-extras.sh must fail on SHA-256 mismatch');
    assert.match(res.stderr, /SHA-256 verification failed for kokoro-v1\.0\.onnx/);
    const modelsDir = path.join(homeDir, 'apps', 'voice-extras', 'models');
    assert.ok(!fs.existsSync(path.join(modelsDir, 'kokoro-v1.0.onnx.tmp')), 'must remove .tmp after mismatch');
    assert.ok(!fs.existsSync(path.join(modelsDir, 'kokoro-v1.0.onnx')), 'must not move tampered model into place');
    const statusText = fs.readFileSync(path.join(homeDir, 'apps', 'voice-extras', 'setup.status'), 'utf8');
    assert.match(statusText, /^status=failed$/m, 'setup.status must record failure on direct run');
    assert.match(statusText, /^exit_code=1$/m, 'setup.status must record non-zero exit_code');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('install-extras.sh records background voice setup failure in setup.status and sends ntfy alert', async () => {
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-voice-status-'));
  try {
    const homeDir = path.join(tmp, 'home');
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(path.join(homeDir, 'apps'), { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(homeDir, 'apps', 'little-heroes-school-calendar.json'), '{}');

    writeExecutable(path.join(binDir, 'systemctl'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(binDir, 'gio'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(binDir, 'ffmpeg'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(binDir, 'python3'), '#!/usr/bin/env bash\necho "simulated venv failure" >&2\nexit 42\n');
    writeExecutable(path.join(binDir, 'node'), '#!/usr/bin/env bash\nexit 0\n');

    const res = await runCmd('bash', ['scripts/pi/install-extras.sh'], {
      env: {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`,
        PI_ALERTS_URL: ntfy.url
      }
    });
    assert.equal(res.status, 0, `install-extras.sh must not block on background voice setup: ${res.stderr}`);

    const statusFile = path.join(homeDir, 'apps', 'voice-extras', 'setup.status');
    let content = '';
    for (let i = 0; i < 40; i += 1) {
      if (fs.existsSync(statusFile)) {
        content = fs.readFileSync(statusFile, 'utf8');
        if (content.includes('status=failed') && ntfy.requests.length > 0) break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(content, /^status=failed$/m, `setup.status must record failure, got:\n${content}`);
    assert.match(content, /^exit_code=42$/m, `setup.status must record exit code 42, got:\n${content}`);
    assert.match(content, /^finished_at=/m, 'setup.status must record finished_at timestamp');
    assert.ok(
      ntfy.requests.some((r) => /voice-extras setup FAILED/i.test(r.headers.title || '') && r.body.includes('exit 42')),
      'must send ntfy alert when background voice setup exits non-zero'
    );
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (failures > 0) {
  console.error(`\n❌ ${failures} Pi atomic release check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Raspberry Pi atomic symlinked releases & rollback checks passed');
process.exit(0);
