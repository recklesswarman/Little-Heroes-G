// The test suite must not reach the internet: run_all_tests.js loads scratch/_offline_guard.mjs
// into every test process (and the processes they start). This checks the guard itself and that
// the runner loads it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

await import('./_offline_guard.mjs');
const { get } = await import('node:https'); // a named import must be guarded too

// An outside host is refused before anything leaves (no name lookup either).
await assert.rejects(fetch('https://outside.invalid/x'), (err) => err.cause?.code === 'TESTS_OFFLINE');
await assert.rejects(fetch('http://192.0.2.1/x'), (err) => err.cause?.code === 'TESTS_OFFLINE');
const getError = await new Promise((resolve) => get('https://outside.invalid/x').on('error', resolve));
assert.equal(getError.code, 'TESTS_OFFLINE');

// A server on this computer still answers.
const server = http.createServer((req, res) => res.end('ok'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'ok');
assert.equal(await (await fetch(`http://localhost:${port}/`)).text(), 'ok');
server.closeAllConnections();
server.close();

// The runner passes the guard on to test processes, and so to their own child processes.
const runner = fs.readFileSync(new URL('./run_all_tests.js', import.meta.url), 'utf8');
assert.match(runner, /_offline_guard\.mjs/, 'run_all_tests.js loads the offline guard');
if (process.env.LITTLE_HEROES_OFFLINE_TESTS === '1') {
  const child = spawnSync(process.execPath, ['-e', "fetch('https://outside.invalid').catch((e) => console.log(e.cause?.code))"], { encoding: 'utf8' });
  assert.equal(child.stdout.trim(), 'TESTS_OFFLINE', 'a child of a test is guarded too');
}

console.log('✅ Tests stay on this computer');

// A test's browser is a program of its own, so each launch has to carry the same rule.
const launchers = fs.readdirSync(new URL('.', import.meta.url)).filter((n) => /^(verify_|test_|adversarial_).*\.(js|mjs|cjs)$/.test(n) && n !== 'verify_tests_stay_offline.mjs');
for (const name of [...launchers, '../scripts/verify_touch_targets.mjs']) {
  const source = fs.readFileSync(new URL(name, import.meta.url), 'utf8');
  if (/chromium\.launch\(/.test(source)) assert.match(source, /OFFLINE_BROWSER_ARGS\]|--host-resolver-rules=/, `${name} starts a browser that can reach the internet`);
}
