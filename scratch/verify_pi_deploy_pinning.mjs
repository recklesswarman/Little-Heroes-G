// Offline verification of Raspberry Pi commit-SHA deployment pinning,
// voice-extras dependency pinning, SHA-256 model checksum enforcement,
// and background setup failure status recording.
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

function runCmd(cmd, args, { env = process.env, cwd = process.cwd(), timeout = 20000 } = {}) {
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

console.log('🧪 Raspberry Pi deploy SHA pinning & voice-extras checksum verification');

await test('deploy-pi.yml passes DEPLOY_SHA, bootstraps safely, keeps read-only permissions, and runs install-extras.sh once', () => {
  const wf = fs.readFileSync('.github/workflows/deploy-pi.yml', 'utf8');
  assert.match(wf, /DEPLOY_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/, 'deploy job must set DEPLOY_SHA: ${{ github.sha }}');
  assert.match(wf, /^permissions:\s*\n  contents:\s*read\b/m, 'workflow must keep top-level permissions: contents: read');
  const jobsSection = wf.slice(wf.indexOf('\njobs:'));
  const nonGuardJobs = [...jobsSection.matchAll(/\n  ([A-Za-z][\w-]*):\n([\s\S]*?)(?=\n  [A-Za-z][\w-]*:\n|$)/g)]
    .filter(([, name]) => name !== 'queue-guard');
  for (const [, name, block] of nonGuardJobs) {
    assert.doesNotMatch(block, /:\s*write\b/, `job "${name}" must not elevate permissions to write`);
  }
  assert.doesNotMatch(wf, /\bpull_request\b/, 'workflow must never trigger on pull_request');
  assert.match(wf, /SKIP_INSTALL_EXTRAS:\s*["']?1["']?/, 'update step must skip duplicate install-extras.sh invocation');
  assert.match(wf, /git -C "\$(?:APP_DIR|GIT_SRC)" show "\$\{DEPLOY_SHA\}:scripts\/pi\/update-little-heroes\.sh"/, 'workflow must safely bootstrap update-little-heroes.sh from DEPLOY_SHA');
  const installCalls = wf.match(/install-extras\.sh/g) || [];
  assert.equal(installCalls.length, 1, 'deploy-pi.yml must invoke install-extras.sh exactly once');
  assert.doesNotMatch(wf, /install-extras\.sh[^\n]*\|\|\s*true/, 'deploy-pi.yml must not mask install-extras.sh exit codes');
});

await test('update-little-heroes.sh checks out exact 40-char commit SHA, sources little-heroes.env, and rejects malformed SHAs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-pi-sha-'));
  try {
    const bareRepo = path.join(tmp, 'origin.git');
    const seedRepo = path.join(tmp, 'seed');
    const homeDir = path.join(tmp, 'home');
    const appDir = path.join(homeDir, 'apps', 'little-heroes');
    const binDir = path.join(tmp, 'fake-bin');
    const buildEnvLog = path.join(tmp, 'build-env.log');
    const systemctlLog = path.join(tmp, 'systemctl.log');

    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(homeDir, 'apps'), { recursive: true });

    // Create a local bare repo with two commits on main so we can verify deploying commit 1 (not tip).
    assert.equal(spawnSync('git', ['init', '--bare', bareRepo], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', bareRepo, 'config', 'uploadpack.allowAnySHA1InWant', 'true'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['clone', bareRepo, seedRepo], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'config', 'user.email', 'test@example.com'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'config', 'user.name', 'Test'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'checkout', '-B', 'main'], { encoding: 'utf8' }).status, 0);

    // Populate required scripts/pi files in commit 1.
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
    writeExecutable(path.join(piDir, 'install-extras.sh'), '#!/usr/bin/env bash\necho "should not run when SKIP_INSTALL_EXTRAS=1" >&2\nexit 99\n');
    fs.writeFileSync(path.join(seedRepo, 'server.js'), 'console.log("ok");\n');
    fs.writeFileSync(path.join(seedRepo, 'version.txt'), 'release-1\n');
    assert.equal(spawnSync('git', ['-C', seedRepo, 'add', '.'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'commit', '-m', 'release 1'], { encoding: 'utf8' }).status, 0);
    const sha1 = spawnSync('git', ['-C', seedRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

    // Commit 2 moves tip of main ahead.
    fs.writeFileSync(path.join(seedRepo, 'version.txt'), 'release-2\n');
    assert.equal(spawnSync('git', ['-C', seedRepo, 'add', 'version.txt'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'commit', '-m', 'release 2'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync('git', ['-C', seedRepo, 'push', '-u', 'origin', 'main'], { encoding: 'utf8' }).status, 0);

    // Clone into $HOME/apps/little-heroes at tip of main (release-2).
    assert.equal(spawnSync('git', ['clone', bareRepo, appDir], { encoding: 'utf8' }).status, 0);
    fs.writeFileSync(path.join(homeDir, 'apps', 'little-heroes.env'), 'VITE_UMAMI_HOST=https://umami.local\nVITE_UMAMI_WEBSITE_ID=test-site-id\n');

    // Stub npm, systemctl, and curl so the script runs fully offline.
    writeExecutable(path.join(binDir, 'npm'), `#!/usr/bin/env bash
if [ "$1" = "run" ] && [ "$2" = "build" ]; then
  mkdir -p dist
  echo "<html>ok</html>" > dist/index.html
  printf 'UMAMI=%s/%s\\n' "\${VITE_UMAMI_HOST:-}" "\${VITE_UMAMI_WEBSITE_ID:-}" > "${buildEnvLog}"
fi
exit 0
`);
    writeExecutable(path.join(binDir, 'systemctl'), `#!/usr/bin/env bash
echo "$*" >> "${systemctlLog}"
exit 0
`);
    writeExecutable(path.join(binDir, 'curl'), '#!/usr/bin/env bash\nexit 0\n');

    const baseEnv = {
      ...process.env,
      HOME: homeDir,
      PATH: `${binDir}:${process.env.PATH}`,
      SKIP_INSTALL_EXTRAS: '1'
    };

    // 1) Reject malformed DEPLOY_SHA values.
    for (const badSha of ['not-a-sha', 'deadbeef', `${sha1}extra`, 'main; echo pwned']) {
      const bad = await runCmd('bash', ['scripts/pi/update-little-heroes.sh'], {
        env: { ...baseEnv, DEPLOY_SHA: badSha }
      });
      assert.notEqual(bad.status, 0, `must reject malformed DEPLOY_SHA: ${badSha}`);
      assert.match(bad.stderr, /Invalid DEPLOY_SHA/i);
    }

    // 2) Reject malformed positional arguments.
    for (const badArg of ['deadbeef', 'feature/test', '--detach']) {
      const bad = await runCmd('bash', ['scripts/pi/update-little-heroes.sh', badArg], {
        env: baseEnv
      });
      assert.notEqual(bad.status, 0, `must reject malformed positional arg: ${badArg}`);
      assert.match(bad.stderr, /Invalid target/i);
    }

    // 3) Deploy exact older commit SHA1 (uppercase to also test case normalization).
    const ok = await runCmd('bash', ['scripts/pi/update-little-heroes.sh'], {
      env: { ...baseEnv, DEPLOY_SHA: sha1.toUpperCase() }
    });
    assert.equal(ok.status, 0, `SHA deploy failed: ${ok.stderr}`);
    const currentDir = path.join(appDir, 'current');
    const releaseDir = path.join(appDir, 'releases', sha1);
    assert.equal(fs.realpathSync(currentDir), fs.realpathSync(releaseDir), 'current symlink must point to the deployed commit SHA release directory');
    const checkedOutSha = spawnSync('git', ['-C', currentDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(checkedOutSha, sha1, 'must check out exact requested commit SHA');
    const symRef = spawnSync('git', ['-C', currentDir, 'symbolic-ref', '-q', 'HEAD'], { encoding: 'utf8' });
    assert.notEqual(symRef.status, 0, 'SHA deploy must leave release in detached HEAD mode');
    assert.equal(fs.readFileSync(path.join(currentDir, 'version.txt'), 'utf8').trim(), 'release-1');
    assert.equal(fs.readFileSync(buildEnvLog, 'utf8').trim(), 'UMAMI=https://umami.local/test-site-id', 'must source little-heroes.env during npm run build');
    assert.match(fs.readFileSync(systemctlLog, 'utf8'), /--user restart little-heroes\.service/, 'must restart little-heroes.service');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('setup-voice-extras.sh pins useful-moonshine-onnx SHA, installs pinned requirements.txt, and rejects tampered model downloads via sha256sum -c', async () => {
  const reqs = fs.readFileSync('scripts/pi/voice-extras/requirements.txt', 'utf8');
  const reqLines = reqs.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(reqLines.some((l) => /^kokoro-onnx==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin kokoro-onnx==x.y.z');
  assert.ok(reqLines.some((l) => /^soundfile==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin soundfile==x.y.z');
  assert.ok(reqLines.some((l) => /^numpy==\d+\.\d+\.\d+$/.test(l)), 'requirements.txt must pin numpy==x.y.z');
  for (const line of reqLines) {
    assert.match(line, /^[A-Za-z0-9_.-]+==[A-Za-z0-9_.+-]+$/, `every requirement must be exact-version pinned: ${line}`);
  }

  const sums = fs.readFileSync('scripts/pi/voice-extras/SHA256SUMS', 'utf8');
  assert.match(sums, /^[0-9a-f]{64}  kokoro-v1\.0\.onnx$/m, 'SHA256SUMS must include kokoro-v1.0.onnx digest');
  assert.match(sums, /^[0-9a-f]{64}  voices-v1\.0\.bin$/m, 'SHA256SUMS must include voices-v1.0.bin digest');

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
  assert.match(setupSh, /scripts\/pi\/voice-extras\/requirements\.txt/, 'setup-voice-extras.sh must reference requirements.txt');
  assert.match(setupSh, /sha256sum -c/, 'setup-voice-extras.sh must verify downloads with sha256sum -c');

  // Dynamic test: serve tampered bytes from a local HTTP server and confirm sha256sum -c rejects & deletes .tmp.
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
        // The moonshine clone+patch+install step is network-dependent and irrelevant to what
        // this test checks (tampered-model-download rejection), so skip it the same way
        // install-extras.sh's SKIP_INSTALL_EXTRAS skips its own network-dependent section.
        SKIP_MOONSHINE_INSTALL: '1'
      }
    });
    assert.notEqual(res.status, 0, 'setup-voice-extras.sh must fail on SHA-256 mismatch');
    assert.match(res.stderr, /SHA-256 verification failed for kokoro-v1\.0\.onnx/);
    const modelsDir = path.join(homeDir, 'apps', 'voice-extras', 'models');
    assert.ok(!fs.existsSync(path.join(modelsDir, 'kokoro-v1.0.onnx.tmp')), 'must remove .tmp file after checksum mismatch');
    assert.ok(!fs.existsSync(path.join(modelsDir, 'kokoro-v1.0.onnx')), 'must not move tampered model into place');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('install-extras.sh records background voice setup failure status in setup.status without blocking', async () => {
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
    writeExecutable(path.join(binDir, 'curl'), '#!/usr/bin/env bash\nexit 0\n');
    // Stub python3 so background setup-voice-extras.sh fails fast when creating the venv.
    writeExecutable(path.join(binDir, 'python3'), '#!/usr/bin/env bash\necho "simulated venv failure" >&2\nexit 42\n');
    // Stub node so background phet-sims.mjs exits immediately without network access.
    writeExecutable(path.join(binDir, 'node'), '#!/usr/bin/env bash\nexit 0\n');

    const res = await runCmd('bash', ['scripts/pi/install-extras.sh'], {
      env: {
        ...process.env,
        HOME: homeDir,
        PATH: `${binDir}:${process.env.PATH}`
      }
    });
    assert.equal(res.status, 0, `install-extras.sh must not block on background voice setup: ${res.stderr}`);

    const statusFile = path.join(homeDir, 'apps', 'voice-extras', 'setup.status');
    let content = '';
    for (let i = 0; i < 40; i += 1) {
      if (fs.existsSync(statusFile)) {
        content = fs.readFileSync(statusFile, 'utf8');
        if (content.includes('status=failed')) break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(content, /^status=failed$/m, `setup.status must record failure, got:\n${content}`);
    assert.match(content, /^exit_code=42$/m, `setup.status must record exit code 42, got:\n${content}`);
    assert.match(content, /^finished_at=/m, 'setup.status must record finished_at timestamp');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

if (failures > 0) {
  console.error(`\n❌ ${failures} Pi deploy pinning check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Raspberry Pi deploy SHA pinning & checksum checks passed');
process.exit(0);
