// Cloudflare Worker hardening: request bodies are read with a size cap, logs are structured JSON, errors do not leak
// internal messages, logs and traces are on, and the entry module only exports what the Workers runtime accepts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as worker from '../cloudflare-worker/worker.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const req = (body, headers = {}) => new Request('https://w.test/', { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...headers }, duplex: 'half' });
const stream = (totalBytes, chunk = 64 * 1024) => {
  let sent = 0;
  return new ReadableStream({
    pull(c) {
      if (sent >= totalBytes) return c.close();
      const n = Math.min(chunk, totalBytes - sent);
      sent += n;
      c.enqueue(new Uint8Array(n).fill(97));
    }
  });
};

await test('the body is read with a size cap, declared or not', async () => {
  const { readJsonBody } = worker;
  assert.deepEqual(await readJsonBody(req('{"prompt":"a cat"}')), { body: { prompt: 'a cat' } });
  assert.deepEqual(await readJsonBody(req('not json')), { body: {} }, 'not JSON reads as {} as before');
  assert.deepEqual(await readJsonBody(req('[1,2]')), { body: [1, 2] }, 'arrays are objects; the handler then finds no prompt');
  assert.deepEqual(await readJsonBody(new Request('https://w.test/', { method: 'POST' })), { body: {} }, 'no body');
  const declared = req('{}', { 'Content-Length': String(5 * 1024 * 1024) });
  assert.deepEqual(await readJsonBody(declared), { tooLarge: true }, 'a declared size over the cap is refused unread');
  assert.deepEqual(await readJsonBody(req(stream(4 * 1024 * 1024))), { tooLarge: true }, 'a streamed body is stopped once it passes the cap');
  assert.deepEqual(await readJsonBody(req(stream(2000)), 1000), { tooLarge: true }, 'the cap can be lowered');
  const edit = JSON.stringify({ prompt: 'x', image: 'data:image/png;base64,' + 'A'.repeat(2.7 * 1024 * 1024) });
  assert.ok((await readJsonBody(req(edit))).body.image, 'a 2 MB picture to edit (about 2.7 MB as base64) still fits');
});

await test('logs are one JSON line per event, at the right level', () => {
  const seen = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  console.log = (l) => seen.push(['log', l]); console.warn = (l) => seen.push(['warn', l]); console.error = (l) => seen.push(['error', l]);
  try {
    worker.logEvent('warn', 'model_failed', { model: 'm', message: 'boom' });
    worker.logEvent('error', 'request_failed', { message: 'x' });
    worker.logEvent('log', 'image_generated', { model: 'm', bytes: 10 });
  } finally { Object.assign(console, orig); }
  assert.deepEqual(seen.map(s => s[0]), ['warn', 'error', 'log']);
  assert.deepEqual(JSON.parse(seen[0][1]), {
    severity: 'WARNING',
    message: 'boom',
    service: 'little-heroes-image-worker',
    event: 'model_failed',
    requestId: null,
    status: null,
    latencyMs: null,
    model: 'm'
  });
  assert.equal(JSON.parse(seen[1][1]).severity, 'ERROR');
  assert.equal(JSON.parse(seen[2][1]).severity, 'INFO');
});

await test('the source logs structured events only and keeps internal error text out of responses', () => {
  const src = readFileSync('cloudflare-worker/worker.js', 'utf8').replace(/\r\n/g, '\n');
  const raw = src.split('\n').filter(l => /console\.(log|warn|error)\(/.test(l) && !/console\.(log|warn|error)\(line\)/.test(l));
  assert.deepEqual(raw, [], 'every log goes through logEvent');
  assert.ok(!/details: err\.message/.test(src), 'the 500 response does not return the exception text');
  assert.ok(!/request\.json\(\)/.test(src), 'no uncapped request.json()');
  assert.ok((src.match(/readJsonBody\(request\)/g) || []).length >= 2, 'both POST paths use the capped reader');
});

await test('every named export of the entry module is something the Workers runtime accepts', () => {
  // workerd refused to start with `export const MAX_BODY_BYTES = <number>`: named exports of the main module are
  // treated as entrypoints, so plain numbers and strings are not allowed there.
  for (const [name, value] of Object.entries(worker)) {
    if (name === 'default') continue;
    assert.ok(typeof value === 'function' || (value && typeof value === 'object'), `export ${name} is a ${typeof value}`);
  }
});

await test('wrangler.toml: a reviewed compatibility date, logs and traces on', () => {
  const toml = readFileSync('cloudflare-worker/wrangler.toml', 'utf8').replace(/\r\n/g, '\n');
  const date = toml.match(/^compatibility_date = "(\d{4}-\d{2}-\d{2})"/m)[1];
  assert.ok(date >= '2026-01-01', `compatibility_date ${date}`);
  assert.match(toml, /\[observability\]\nenabled = true/);
  assert.match(toml, /\[observability\.logs\]\nenabled = true/);
  assert.match(toml, /\[observability\.traces\]\nenabled = true/);
  for (const binding of ['[ai]', '[images]', 'name = "RATE_LIMITER"']) assert.ok(toml.includes(binding), binding);
});

await test('the Worker deploys from GitHub Actions on main, after a build, unit checks and a token check', () => {
  const wf = readFileSync('.github/workflows/deploy-worker.yml', 'utf8').replace(/\r\n/g, '\n');
  assert.match(wf, /push:\n    branches: \["main"\]\n    paths:\n      - "cloudflare-worker\/\*\*"/);
  assert.ok(wf.includes('pull_request:'), 'pull requests run the checks');
  assert.ok(wf.includes("if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')"), 'only main deploys');
  assert.ok(wf.includes('needs: check'));
  assert.ok(wf.includes('npx wrangler deploy --dry-run'));
  assert.ok(wf.includes('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}'));
  assert.ok(wf.includes('tokens/verify'), 'the token secret is checked');
  const tokenStep = wf.match(/- name: Check the Cloudflare token secret\n\s+if: ([^\n]+)/);
  assert.ok(tokenStep, 'Check the Cloudflare token secret step has an if condition');
  const tokenIf = tokenStep[1].trim();
  assert.ok(tokenIf.includes("github.event_name != 'pull_request'"), 'token check still runs on push and workflow_dispatch');
  assert.ok(
    tokenIf.includes("(github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]')"),
    'token check runs on same-repo pull requests but excludes dependabot[bot]'
  );
  const buildStep = wf.match(/- name: Build without deploying\n([\s\S]*?)(?=\n      - name: )/);
  const unitStep = wf.match(/- name: Worker unit checks\n([\s\S]*?)(?=\n      #|\n      - name: )/);
  assert.ok(buildStep && !/^\s+if:/m.test(buildStep[1]), 'Build without deploying stays active for all pull requests');
  assert.ok(unitStep && !/^\s+if:/m.test(unitStep[1]), 'Worker unit checks stay active for all pull requests');
  assert.ok(!/\$\{\{\s*github\.event\.(pull_request\.(title|body|head\.ref)|head_commit|comment)/.test(wf), 'no untrusted text in run steps');
  assert.ok(wf.includes('permissions:\n  contents: read'));
  const lock = JSON.parse(readFileSync('cloudflare-worker/package-lock.json', 'utf8'));
  assert.ok(lock.packages['node_modules/wrangler'].version.startsWith('4.'), 'Wrangler is pinned by the lockfile');
});

if (failures) { console.error(`\n❌ ${failures} worker hardening check(s) failed`); process.exit(1); }
console.log('\n✅ Worker hardening checks passed');
process.exit(0);
