// Screen checks (scripts/pi/screens): report sorting and wiring. The pictures themselves
// run on the Pi after each deploy (they need a browser); this checks the parts CI can.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize } from '../scripts/pi/screens/summarize.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ✅ ${name}`); } catch (err) { failed += 1; console.error(`  ❌ ${name}\n     ${err.message}`); }
};

const result = (status, ...messages) => ({ status, errors: messages.map((message) => ({ message })) });
const report = {
  suites: [{
    specs: [
      { title: 'fridge', tests: [{ projectName: 'tablet', results: [result('passed')] }] },
      { title: 'profile', tests: [{ projectName: 'phone', results: [result('failed', '\u001b[2mexpect(\u001b[22mpage).toHaveScreenshot(expected) failed\n\n  10 pixels\n\n> 76 | expect(errors, `x script errors`)')] }] },
      { title: 'math-lab', tests: [{ projectName: 'tablet', results: [result('failed', "Error: A snapshot doesn't exist at /x.png, writing actual.")] }] }
    ],
    suites: [{
      specs: [
        { title: 'dashboard', tests: [{ projectName: 'phone', results: [result('failed', 'Error: dashboard script errors\n\nexpect(received).toEqual(expected)')] }] },
        { title: 'bedtime', tests: [{ projectName: 'tablet', results: [result('timedOut', 'page.waitForSelector: Timeout 20000ms exceeded.')] }] },
        { title: 'learn-map', tests: [{ projectName: 'tablet', results: [result('failed', 'expect(page).toHaveScreenshot(expected) failed', 'Error: learn-map drew no words')] }] }
      ]
    }]
  }]
};

check('a changed or new picture is "changed"; a crash, blank screen or timeout is "broken"', () => {
  const s = summarize(report);
  assert.equal(s.total, 6);
  assert.deepEqual(s.changed, ['profile (phone)', 'math-lab (tablet)']);
  assert.deepEqual(s.broken, ['dashboard (phone)', 'bedtime (tablet)', 'learn-map (tablet)']);
  assert.deepEqual(summarize(null), { broken: [], changed: [], total: 0 });
});

check('the Fridge Display and kid screens are pictured on a tablet and a phone, with fixed data', () => {
  const spec = read('scripts/pi/screens/screens.spec.mjs');
  for (const name of ['fridge', 'dashboard', 'learn-map', 'math-lab', 'bedtime', 'profile']) assert.match(spec, new RegExp(`name: '${name}'`));
  assert.match(spec, /page\.clock\.setFixedTime/);
  assert.match(spec, /route\.abort\(\)/);
  assert.match(spec, /toHaveScreenshot/);
  // Real names are kept out of every file by scratch/verify_audit_hardening.mjs (hashed check).
  assert.match(spec, /name: '/);
  const config = read('scripts/pi/screens/playwright.config.mjs');
  assert.match(config, /name: 'tablet'/);
  assert.match(config, /name: 'phone'/);
  assert.match(config, /SCREENS_DIR/);
  assert.match(config, /\/usr\/bin\/chromium/);
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.devDependencies?.['@playwright/test'], '@playwright/test is a dev dependency');
});

check('runs on GitHub after each push to main, keeps the good pictures, and still works on the Pi by hand', () => {
  const sh = read('scripts/pi/screens/run-screens.sh');
  assert.match(sh, /pi-alerts/);
  assert.match(sh, /--accept/);
  assert.match(sh, /--update-snapshots=changed/);
  assert.match(sh, /exit 1/);
  assert.ok(fs.statSync(path.join(root, 'scripts/pi/screens/run-screens.sh')).mode & 0o111, 'run-screens.sh is executable');
  const wf = read('.github/workflows/screen-checks.yml');
  assert.match(wf, /push:\n\s+branches: \[main\]/);
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.match(wf, /run-screens\.sh/);
  assert.match(wf, /name: screens-baseline/);
  assert.match(wf, /head_branch == "main"/, 'only pictures saved from main are compared against');
  assert.match(wf, /actions\/upload-artifact@[0-9a-f]{40} # v\d+(?:\.\d+)*/, 'upload-artifact is pinned to a commit SHA with its version');
  assert.doesNotMatch(wf, /pull_request|self-hosted/);
});

check('the Pi is updated nightly or by hand, not on every push, and does no screen checks', () => {
  const wf = read('.github/workflows/deploy-pi.yml');
  assert.match(wf, /schedule:\n\s+- cron:/);
  assert.match(wf, /workflow_dispatch:/);
  assert.doesNotMatch(wf, /\n  push:|run-screens|pull_request/);
});

if (failed) { console.error(`\n❌ ${failed} screen check test(s) failed`); process.exit(1); }
console.log('\n✅ Screen checks passed');
