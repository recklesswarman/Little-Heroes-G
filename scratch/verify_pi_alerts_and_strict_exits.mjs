// Raspberry Pi systemd OnFailure alerts, strict exits, fridge kiosk supervision,
// and deployment script error propagation.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { runSchoolCalendar } from '../scripts/pi/school-calendar.mjs';
import { runWeeklyReport } from '../scripts/pi/weekly-report.mjs';
import { runCalendarPrep } from '../scripts/pi/calendar-prep.mjs';
import { encodeValue } from '../server/householdReader.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function startMockNtfy() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body
      });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/pi-alerts`,
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

function writeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function runCmd(cmd, args, { env = process.env, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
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

console.log('🧪 Raspberry Pi OnFailure alerts & strict exits');

await test('all 5 systemd service units configure OnFailure=pi-alert@%n.service and long-running units keep restarting', () => {
  const allUnits = [
    'scripts/pi/little-heroes.service',
    'scripts/pi/little-heroes-voice-extras.service',
    'scripts/pi/little-heroes-weekly-report.service',
    'scripts/pi/little-heroes-calendar-prep.service',
    'scripts/pi/little-heroes-school-calendar.service'
  ];
  for (const unitPath of allUnits) {
    const content = fs.readFileSync(unitPath, 'utf8');
    assert.match(content, /^OnFailure=pi-alert@%n\.service$/m, `${unitPath} must set OnFailure=pi-alert@%n.service`);
  }
  // An unattended Pi must never give up on the app or voice service for good: a start limit
  // (StartLimitBurst=5 in 300s) would leave them failed after a few quick crashes, e.g. right
  // after a power cut. OnFailure= still fires on each failed run (rate-limited by the cooldown).
  for (const longRunning of ['scripts/pi/little-heroes.service', 'scripts/pi/little-heroes-voice-extras.service']) {
    const content = fs.readFileSync(longRunning, 'utf8');
    assert.match(content, /^Restart=(always|on-failure)$/m, `${longRunning} must restart on failure`);
    assert.doesNotMatch(content, /^StartLimit(IntervalSec|Burst)=/m, `${longRunning} must not stop restarting after a burst of crashes`);
  }
  // The app's unit on the Pi is not replaced on deploy; a drop-in adds the alert hook.
  const dropIn = fs.readFileSync('scripts/pi/little-heroes.service.d/pi-alert.conf', 'utf8');
  assert.match(dropIn, /^\[Unit\]$/m);
  assert.match(dropIn, /^OnFailure=pi-alert@%n\.service$/m);
  const tpl = fs.readFileSync('scripts/pi/pi-alert@.service', 'utf8');
  assert.match(tpl, /^Type=oneshot$/m);
  assert.match(tpl, /^ExecStart=%h\/bin\/notify-pi-alert\.sh %i$/m);
  assert.doesNotMatch(tpl, /^OnFailure=/m, 'the alert unit must not alert on itself (no loops)');
  // Check the mode git records (the file system on Windows has no executable bit).
  const gitMode = spawnSync('git', ['ls-files', '-s', 'scripts/pi/notify-pi-alert.sh'], { encoding: 'utf8' }).stdout || '';
  const executable = gitMode ? gitMode.startsWith('100755') : Boolean(fs.statSync('scripts/pi/notify-pi-alert.sh').mode & 0o111);
  assert.ok(executable, 'notify-pi-alert.sh must be executable');
});

await test('notify-pi-alert.sh posts unit name, host, result, and 15 journal lines to pi-alerts with 10m cooldown', async () => {
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-pi-alert-'));
  try {
    const binDir = path.join(tmp, 'bin');
    const cooldownDir = path.join(tmp, 'cooldowns');
    const tokenFile = path.join(tmp, 'pi-scripts-token');
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(tokenFile, 'secret-pi-token-xyz\n', { mode: 0o600 });

    writeExecutable(path.join(binDir, 'systemctl'), `#!/usr/bin/env bash
if [[ "$*" == *"Result"* ]]; then echo "exit-code"; exit 0; fi
if [[ "$*" == *"ExecMainStatus"* ]]; then echo "1"; exit 0; fi
exit 0
`);
    writeExecutable(path.join(binDir, 'journalctl'), `#!/usr/bin/env bash
for i in $(seq 1 15); do echo "2026-12-09T10:00:00Z pi line-$i error for $3"; done
`);

    const env = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      PI_ALERTS_URL: ntfy.url,
      PI_ALERTS_TOKEN_FILE: tokenFile,
      PI_ALERTS_COOLDOWN_DIR: cooldownDir,
      PI_ALERTS_COOLDOWN_SEC: '600'
    };

    const units = [
      'little-heroes.service',
      'little-heroes-voice-extras.service',
      'little-heroes-weekly-report.service',
      'little-heroes-calendar-prep.service',
      'little-heroes-school-calendar.service'
    ];
    for (const unit of units) {
      const r = await runCmd('bash', ['scripts/pi/notify-pi-alert.sh', unit], { env });
      assert.equal(r.status, 0, `notify-pi-alert.sh failed for ${unit}: ${r.stderr}`);
    }
    assert.equal(ntfy.requests.length, 5);
    for (let i = 0; i < units.length; i++) {
      const req = ntfy.requests[i];
      assert.equal(req.headers.authorization, 'Bearer secret-pi-token-xyz');
      assert.match(req.headers.title, new RegExp(units[i].replace('.', '\\.')));
      assert.ok(req.body.includes(`Unit: ${units[i]}`), 'body includes unit name');
      assert.ok(req.body.includes('Result: exit-code (exit 1)'), 'body includes exit result');
      assert.ok(req.body.includes('line-15'), 'body includes journal tail');
      assert.ok(!req.body.includes('secret-pi-token-xyz'), 'token must never appear in payload body');
    }

    // Immediate duplicate for the same unit is suppressed by the 10-minute cooldown.
    const dup = await runCmd('bash', ['scripts/pi/notify-pi-alert.sh', units[0]], { env });
    assert.equal(dup.status, 0);
    assert.match(dup.stderr, /suppressed/);
    assert.equal(ntfy.requests.length, 5, 'duplicate alert within cooldown must not send');
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('school-calendar.mjs exits 1 when all candidate URLs fail, and exits 0 on valid calendar save or --dry-run', async () => {
  const failResult = await runSchoolCalendar({
    yearArg: '2027-2028',
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' })
  });
  assert.equal(failResult.ok, false);
  assert.equal(failResult.errors.length, 1);

  const validHtml = `
    <h2>August 2027</h2><table><tr><td>31 - First Day of School</td></tr></table>
    <h2>September 2027</h2><table><tr><td>6 - No School - Labor Day</td></tr></table>
    <h2>November 2027</h2><table><tr><td>11 - No School - Veterans Day</td><td>24 - No School - Thanksgiving</td><td>25 - No School - Thanksgiving</td><td>26 - No School - Thanksgiving</td></tr></table>
    <h2>June 2028</h2><table><tr><td>16 - Last day of School</td><td>19 - No School - Juneteenth</td></tr></table>
  `;
  const dry = await runSchoolCalendar({
    dryRun: true,
    yearArg: '2027-2028',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => validHtml })
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-sc-'));
  try {
    const outFile = path.join(tmp, 'school-cal.json');
    const saved = await runSchoolCalendar({
      yearArg: '2027-2028',
      env: { SCHOOL_CALENDAR_FILE: outFile },
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => validHtml })
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.saved, true);
    assert.ok(fs.existsSync(outFile), 'calendar file saved atomically');

    // CLI exit code 1 when all candidate fetches fail (offline stub via --import).
    const stub = `data:text/javascript,globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => '' });`;
    const cliFail = spawnSync(process.execPath, ['--import', stub, 'scripts/pi/school-calendar.mjs', '--year', '2027-2028'], { encoding: 'utf8' });
    assert.equal(cliFail.status, 1, 'CLI must exit 1 when all candidate URLs fail');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('weekly-report.mjs isolates per-household errors, sends valid households, and exits 1', async () => {
  const NOW = Date.parse('2026-11-22T23:00:00Z');
  const validDoc = {
    fields: {
      householdName: { stringValue: 'Good Family' },
      heroes: { arrayValue: { values: [{ mapValue: { fields: { id: { stringValue: 'k1' }, name: { stringValue: 'Mia' }, points: { integerValue: '50' } } } }] } },
      taskCompletionLogs: { arrayValue: { values: [] } }
    }
  };
  const posted = [];
  const fetchImpl = async (url, init) => {
    const s = String(url);
    if (s.includes('/households/BADCODE')) return { ok: false, status: 404, json: async () => ({}) };
    if (s.includes('/households/GOODCODE')) return { ok: true, status: 200, json: async () => validDoc };
    posted.push({ url: s, body: init.body });
    return { ok: true, status: 200 };
  };
  const results = await runWeeklyReport({
    env: { HOUSEHOLD_CODES: 'BADCODE,GOODCODE', NTFY_URL: 'http://127.0.0.1:8090' },
    fetchImpl,
    now: NOW
  });
  assert.equal(results.length, 2);
  assert.equal(results[0].code, 'BADCODE');
  assert.equal(results[0].sent, false);
  assert.ok(results[0].error, 'bad household records error');
  assert.equal(results[1].code, 'GOODCODE');
  assert.equal(results[1].sent, true, 'valid household still sent');
  assert.equal(posted.length, 1);

  // Verify CLI exits 1 when one household fails and one succeeds.
  const ntfy = await startMockNtfy();
  try {
    const stubCode = `
      const origFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        const s = String(url);
        if (s.includes('/households/BADCODE')) return { ok: false, status: 404, json: async () => ({}) };
        if (s.includes('/households/GOODCODE')) return { ok: true, status: 200, json: async () => (${JSON.stringify(validDoc)}) };
        return origFetch(url, init);
      };
    `;
    const stubUrl = `data:text/javascript;base64,${Buffer.from(stubCode).toString('base64')}`;
    const cli = await runCmd(process.execPath, ['--import', stubUrl, 'scripts/pi/weekly-report.mjs'], {
      env: { ...process.env, HOUSEHOLD_CODES: 'BADCODE,GOODCODE', NTFY_URL: ntfy.baseUrl, NTFY_TOPIC: 'little-heroes' }
    });
    assert.equal(cli.status, 1, 'CLI must exit 1 when any household fails');
    assert.equal(ntfy.requests.length, 1, 'valid household report must still be posted');
  } finally {
    await ntfy.close();
  }
});

await test('calendar-prep.mjs records partial warnings and exits 1 on household, calendar, or lunch failure', async () => {
  const NOW = Date.parse('2026-11-24T00:00:00Z');
  const ICS = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:lib@x', 'DTSTART;VALUE=DATE:20261124', 'SUMMARY:Nova Library Day', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  // 1) Lunch fails, calendar still sends, warnings recorded.
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    const s = String(url);
    const { hostname } = new URL(s);
    if (hostname === 'firestore.googleapis.com') return { ok: true, json: async () => ({ fields: { heroes: encodeValue([{ id: 'kay', name: 'Nova' }]) } }) };
    if (hostname === 'calendar.google.com') return { ok: true, text: async () => ICS };
    sent.push({ url: s, body: init.body });
    return { ok: true, status: 200 };
  };
  const lunchFail = await runCalendarPrep({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/x/basic.ics', HOUSEHOLD_CODES: 'ABCD1234', NTFY_URL: 'http://127.0.0.1:8090' },
    fetchImpl,
    now: () => NOW,
    schoolMenu: async () => { throw new Error('mealviewer down'); }
  });
  assert.equal(lunchFail.sent, true, 'calendar part still sent when lunch fails');
  assert.equal(lunchFail.warnings.length, 1);
  assert.match(lunchFail.warnings[0], /mealviewer down/);
  assert.equal(sent.length, 1);

  // 2) Calendar fails -> warnings recorded; CLI exits 1.
  const calFail = await runCalendarPrep({
    env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/x/basic.ics', NTFY_URL: 'http://127.0.0.1:8090' },
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => 'bad gateway' }),
    now: () => NOW
  });
  assert.equal(calFail.warnings.length, 1);
  assert.match(calFail.warnings[0], /Calendar load failed/);

  // 3) CLI exits 1 when household lookup fails.
  const stubCode = `
    globalThis.fetch = async (url) => {
      if (String(url).includes('firestore')) throw new Error('firestore unreachable');
      return { ok: true, status: 200, text: async () => 'BEGIN:VCALENDAR\\r\\nEND:VCALENDAR' };
    };
  `;
  const stubUrl = `data:text/javascript;base64,${Buffer.from(stubCode).toString('base64')}`;
  const cli = spawnSync(process.execPath, ['--import', stubUrl, 'scripts/pi/calendar-prep.mjs', '--dry-run'], {
    env: { ...process.env, HOUSEHOLD_CODES: 'ABCD1234', GOOGLE_CALENDAR_ICS_URL: 'https://calendar.google.com/x/basic.ics' },
    encoding: 'utf8'
  });
  assert.equal(cli.status, 1, 'calendar-prep CLI must exit 1 when household lookup fails');
});

await test('fridge-display.sh alerts on /healthz timeout, restarts & alerts on crash, and honors clean exit 0', async () => {
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-fridge-'));
  try {
    const cooldownDir = path.join(tmp, 'cooldowns');
    const countFile = path.join(tmp, 'runs.txt');
    const mockBrowser = path.join(tmp, 'mock-chromium');
    // First launch exits 137 (killed/crashed); second launch exits 0 (clean user Alt+F4).
    writeExecutable(mockBrowser, `#!/usr/bin/env bash
n=0
[ -f "${countFile}" ] && n="$(cat "${countFile}")"
n=$((n + 1))
echo "$n" > "${countFile}"
if [ "$n" -eq 1 ]; then
  exit 137
fi
exit 0
`);

    const env = {
      ...process.env,
      HOME: tmp,
      FRIDGE_HEALTHZ_URL: 'http://127.0.0.1:1/healthz',
      FRIDGE_HEALTHZ_ATTEMPTS: '1',
      FRIDGE_HEALTHZ_INTERVAL: '0',
      FRIDGE_RESTART_DELAY: '0',
      FRIDGE_BROWSER: mockBrowser,
      PI_ALERTS_URL: ntfy.url,
      PI_ALERTS_COOLDOWN_DIR: cooldownDir,
      PI_ALERTS_COOLDOWN_SEC: '600',
      PI_ALERT_HELPER: path.resolve('scripts/pi/notify-pi-alert.sh')
    };

    const res = await runCmd('bash', ['scripts/pi/fridge-display.sh'], { env, timeout: 15000 });
    assert.equal(res.status, 0, `expected clean exit 0 after restart + Alt+F4, got ${res.status}: ${res.stderr}`);
    assert.equal(fs.readFileSync(countFile, 'utf8').trim(), '2', 'browser should be restarted once after crash then exit cleanly');
    assert.equal(ntfy.requests.length, 2, 'should send 1 healthz warning and 1 crash alert');
    assert.match(ntfy.requests[0].headers.title, /backend unreachable/i);
    assert.match(ntfy.requests[1].headers.title, /Chromium crashed \(exit 137\)/i);
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('update-little-heroes.sh and install-extras.sh propagate systemd errors and warn on optional desktop steps', async () => {
  const updateSh = fs.readFileSync('scripts/pi/update-little-heroes.sh', 'utf8');
  assert.ok(updateSh.includes('little-heroes.service.d/pi-alert.conf'), 'update-little-heroes.sh installs the little-heroes.service alert drop-in');
  assert.doesNotMatch(updateSh, /for unit in[^;]*\slittle-heroes\.service[\s\\]/, 'update-little-heroes.sh must not overwrite the Pi\'s little-heroes.service unit');
  // A failing Pi extra must not stop the app restart after a new build (that would leave the old
  // server running against the new dist/), but it must still alert.
  const extrasCall = updateSh.indexOf('bash scripts/pi/install-extras.sh');
  const restartCall = updateSh.indexOf('systemctl --user restart little-heroes.service');
  assert.ok(extrasCall > 0 && restartCall > extrasCall, 'install-extras.sh runs before the app restart');
  assert.match(updateSh, /if ! PI_DEPLOY_ALERT_HANDLED=1 bash scripts\/pi\/install-extras\.sh; then\s+[^\n]*\n\s+notify "[^"]*FAILED"/, 'an install-extras.sh failure is alerted and the update carries on to the restart');
  assert.ok(updateSh.includes('pi-alert@.service'), 'update-little-heroes.sh installs pi-alert@.service');
  assert.ok(updateSh.includes('notify-pi-alert.sh'), 'update-little-heroes.sh installs notify-pi-alert.sh');
  assert.doesNotMatch(updateSh, /systemctl --user enable[^\n]*\|\|\s*true/, 'must not mask systemctl enable failures');
  assert.doesNotMatch(updateSh, /install-extras\.sh[^\n]*\|\|\s*true/, 'must not mask install-extras.sh failures');

  const extrasSh = fs.readFileSync('scripts/pi/install-extras.sh', 'utf8');
  assert.doesNotMatch(extrasSh, /systemctl --user[^\n]*\|\|\s*true/, 'install-extras.sh must not mask systemctl failures');
  assert.doesNotMatch(extrasSh, /setup-netguard\.sh[^\n]*\|\|\s*true/, 'install-extras.sh must not mask setup-netguard.sh failures');

  // Dynamic test 1: systemctl failure fails install-extras.sh and triggers pi-alerts ERR trap.
  const ntfy = await startMockNtfy();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-deploy-'));
  try {
    const failBin = path.join(tmp, 'bin-fail');
    fs.mkdirSync(failBin, { recursive: true });
    writeExecutable(path.join(failBin, 'systemctl'), `#!/usr/bin/env bash
echo "Failed to enable unit: simulated error" >&2
exit 1
`);
    const homeFail = path.join(tmp, 'home-fail');
    fs.mkdirSync(homeFail, { recursive: true });
    const failRun = await runCmd('bash', ['scripts/pi/install-extras.sh'], {
      env: {
        ...process.env,
        HOME: homeFail,
        PATH: `${failBin}:${process.env.PATH}`,
        PI_ALERTS_URL: ntfy.url
      },
      timeout: 15000
    });
    assert.notEqual(failRun.status, 0, 'install-extras.sh must exit non-zero when systemctl fails');
    assert.equal(ntfy.requests.length, 1, 'install-extras.sh ERR trap must notify pi-alerts');
    assert.match(ntfy.requests[0].headers.title, /install-extras FAILED/);

    // Dynamic test 2: systemctl succeeds, gio fails -> non-fatal warning logged to stderr, exit 0.
    const okBin = path.join(tmp, 'bin-ok');
    fs.mkdirSync(okBin, { recursive: true });
    writeExecutable(path.join(okBin, 'systemctl'), '#!/usr/bin/env bash\nexit 0\n');
    writeExecutable(path.join(okBin, 'gio'), '#!/usr/bin/env bash\necho "gio dbus unavailable" >&2\nexit 1\n');
    const homeOk = path.join(tmp, 'home-ok');
    fs.mkdirSync(path.join(homeOk, 'apps/voice-extras/venv/bin'), { recursive: true });
    writeExecutable(path.join(homeOk, 'apps/voice-extras/venv/bin/python'), '#!/usr/bin/env bash\nexit 0\n');
    fs.writeFileSync(path.join(homeOk, 'apps/little-heroes-school-calendar.json'), '{}');

    const okRun = await runCmd('bash', ['scripts/pi/install-extras.sh'], {
      env: {
        ...process.env,
        HOME: homeOk,
        PATH: `${okBin}:${process.env.PATH}`,
        PI_ALERTS_URL: ntfy.url
      },
      timeout: 15000
    });
    assert.equal(okRun.status, 0, `install-extras.sh should succeed when only gio fails: ${okRun.stderr}`);
    assert.match(okRun.stderr, /Warning: gio set metadata::trusted failed/, 'gio failure must log warning to stderr');
    assert.ok(fs.existsSync(path.join(homeOk, '.config/systemd/user/pi-alert@.service')));
    assert.ok(fs.existsSync(path.join(homeOk, '.config/systemd/user/little-heroes-voice-extras.service')));
    assert.ok(fs.existsSync(path.join(homeOk, 'bin/notify-pi-alert.sh')));
    assert.ok(!fs.existsSync(path.join(homeOk, 'apps/phet/download.log')), 'the PhET download log must not be written inside ~/apps/phet (served publicly at /phet/)');
  } finally {
    await ntfy.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (failures) {
  console.error(`\n❌ ${failures} Pi alerts / strict exits check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Raspberry Pi OnFailure alerts & strict exits checks passed');
process.exit(0);
