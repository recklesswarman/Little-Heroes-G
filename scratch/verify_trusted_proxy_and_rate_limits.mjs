/**
 * scratch/verify_trusted_proxy_and_rate_limits.mjs
 *
 * Verifies:
 *  1. Trusted proxy hop resolution (explicit TRUST_PROXY_HOPS, Cloud Run/App Hosting default, local false default).
 *  2. Client IP derivation in requestRateLimit.js, securityLogger.js, and WebSocket upgrades (never trusts XFF index 0).
 *  3. Bounded in-memory rateLimitHits store (TTL eviction + hard max entry cap).
 *  4. server.js configures app.set('trust proxy', ...) and removes validate: { xForwardedForHeader: false }.
 *  5. Live server.js resists rotating leftmost X-Forwarded-For bypass on /api/report/weekly in both direct and 1-hop modes.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RATE_LIMIT_MAX_KEYS,
  getRateLimitStoreSize,
  getRequestIp,
  getUpgradeRequestIp,
  isRateLimited,
  resetRateLimitStoreForTest,
  resolveTrustProxyHops
} from '../server/requestRateLimit.js';
import { getClientIp, hashIp } from '../server/securityLogger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err?.stack || err}`);
  }
}

function rawRequest(port, { method = 'GET', path: reqPath = '/healthz', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/** A port that nothing holds. A random number can hit one that another test or connection is using. */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(extraEnv = {}) {
  const port = await getFreePort();
  const env = { ...process.env, PORT: String(port), GEMINI_API_KEY: '', NTFY_ENABLED: 'false', ...extraEnv };
  delete env.K_SERVICE;
  delete env.FUNCTION_TARGET;
  if (!Object.prototype.hasOwnProperty.call(extraEnv, 'TRUST_PROXY_HOPS')) {
    delete env.TRUST_PROXY_HOPS;
  }
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
  child.stdout.resume();
  for (let i = 0; i < 60 && child.exitCode === null; i += 1) {
    try {
      const res = await rawRequest(port, { path: '/healthz' });
      if (res.status === 200) return { child, port };
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`server.js did not start in time (exit code ${child.exitCode}): ${errors}`);
}

console.log('🧪 Running trusted proxy & bounded rate-limit verification...');

await check('resolveTrustProxyHops defaults to 0 locally, 1 on Cloud Run/Functions, and respects TRUST_PROXY_HOPS', () => {
  assert.equal(resolveTrustProxyHops({}), 0);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: 'little-heroes' }), 1);
  assert.equal(resolveTrustProxyHops({ FUNCTION_TARGET: 'api' }), 1);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: 'little-heroes', TRUST_PROXY_HOPS: '0' }), 0);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: 'little-heroes', TRUST_PROXY_HOPS: 'false' }), 0);
  assert.equal(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '1' }), 1);
  assert.equal(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '2' }), 2);
  assert.equal(resolveTrustProxyHops({ TRUST_PROXY_HOPS: 'bogus' }), 0);
});

await check('getRequestIp and getClientIp ignore spoofed X-Forwarded-For and use req.ip or socket.remoteAddress', () => {
  const reqWithIp = {
    ip: '203.0.113.10',
    headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.10' },
    socket: { remoteAddress: '10.0.0.1' }
  };
  assert.equal(getRequestIp(reqWithIp), '203.0.113.10');
  assert.equal(getClientIp(reqWithIp), '203.0.113.10');

  const reqNoIp = {
    headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.10' },
    socket: { remoteAddress: '192.168.1.44' }
  };
  assert.equal(getRequestIp(reqNoIp), '192.168.1.44');
  assert.equal(getClientIp(reqNoIp), '192.168.1.44');

  assert.equal(getRequestIp({ headers: { 'x-forwarded-for': '198.51.100.99' } }), 'unknown');
  assert.equal(getClientIp({ headers: { 'x-forwarded-for': '198.51.100.99' } }), 'unknown');

  // Privacy guarantee unchanged: /24 prefix hashing still groups same subnet and never exposes raw IP.
  assert.equal(hashIp('203.0.113.10'), hashIp('203.0.113.250'));
  assert.ok(!hashIp('203.0.113.10').includes('203.0.113.10'));
});

await check('getUpgradeRequestIp ignores X-Forwarded-For at 0 hops and uses rightmost trusted hop when configured', () => {
  const upgradeReq = {
    headers: { 'x-forwarded-for': '198.51.100.1, 198.51.100.2, 203.0.113.10' },
    socket: { remoteAddress: '127.0.0.1' }
  };
  assert.equal(getUpgradeRequestIp(upgradeReq, { trustProxyHops: 0 }), '127.0.0.1');
  assert.equal(getUpgradeRequestIp(upgradeReq, { trustProxyHops: 1 }), '203.0.113.10');
  assert.equal(getUpgradeRequestIp(upgradeReq, { trustProxyHops: 2 }), '198.51.100.2');
  assert.equal(getUpgradeRequestIp({ headers: {}, socket: { remoteAddress: '10.1.2.3' } }, { trustProxyHops: 1 }), '10.1.2.3');
  // App Hosting: Google's load balancer appends "<client-ip>,<load-balancer-ip>", so 2 hops
  // pick the real client and ignore anything the client put in front of it.
  const appHostingReq = {
    headers: { 'x-forwarded-for': '198.51.100.77, 203.0.113.10, 34.120.0.1' },
    socket: { remoteAddress: '169.254.1.1' }
  };
  assert.equal(getUpgradeRequestIp(appHostingReq, { trustProxyHops: 2 }), '203.0.113.10');
});

await check('apphosting.yaml trusts exactly the 2 Google load balancer hops in front of App Hosting', () => {
  const yaml = fs.readFileSync(path.join(ROOT, 'apphosting.yaml'), 'utf8');
  assert.match(yaml, /variable: TRUST_PROXY_HOPS\s+value: "2"/);
  assert.equal(resolveTrustProxyHops({ K_SERVICE: 'littleheroes-g1', TRUST_PROXY_HOPS: '2' }), 2);
});

await check('rateLimitHits sweeps expired entries and enforces hard max key cap under high-cardinality traffic', () => {
  resetRateLimitStoreForTest();
  const baseNow = 1_700_000_000_000;

  // Fill to cap with keys that expire after 1000ms
  for (let i = 0; i < RATE_LIMIT_MAX_KEYS; i += 1) {
    assert.equal(isRateLimited(`expired:${i}`, 5, 1000, baseNow), false);
  }
  assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_KEYS);

  // After TTL expires, inserting one new key sweeps all expired keys
  assert.equal(isRateLimited('fresh:1', 5, 60_000, baseNow + 2000), false);
  assert.equal(getRateLimitStoreSize(), 1);

  // Under active flood of unexpired keys, store never exceeds RATE_LIMIT_MAX_KEYS
  resetRateLimitStoreForTest();
  for (let i = 0; i < RATE_LIMIT_MAX_KEYS + 500; i += 1) {
    isRateLimited(`flood:${i}`, 5, 60_000, baseNow);
    assert.ok(getRateLimitStoreSize() <= RATE_LIMIT_MAX_KEYS, `store size ${getRateLimitStoreSize()} exceeded cap ${RATE_LIMIT_MAX_KEYS}`);
  }
  assert.equal(getRateLimitStoreSize(), RATE_LIMIT_MAX_KEYS);
  resetRateLimitStoreForTest();
});

await check('server.js configures trust proxy explicitly and removes xForwardedForHeader validation bypasses', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(src, /app\.set\('trust proxy'/);
  assert.ok(!src.includes('xForwardedForHeader: false'), 'server.js must not disable xForwardedForHeader validation');

  const rateLimitSrc = fs.readFileSync(path.join(ROOT, 'server/requestRateLimit.js'), 'utf8');
  const secLogSrc = fs.readFileSync(path.join(ROOT, 'server/securityLogger.js'), 'utf8');
  const voiceApiSrc = fs.readFileSync(path.join(ROOT, 'functions/src/voiceApi.ts'), 'utf8');
  for (const [name, content] of [
    ['server/requestRateLimit.js', rateLimitSrc],
    ['server/securityLogger.js', secLogSrc],
    ['functions/src/voiceApi.ts', voiceApiSrc]
  ]) {
    assert.ok(!content.includes("split(',')[0]") && !content.includes('split(",")[0]'), `${name} must never parse X-Forwarded-For index 0`);
  }
});

await check('live server.js blocks rotating leftmost X-Forwarded-For headers on /api/report/weekly (direct local mode)', async () => {
  const { child, port } = await startServer();
  try {
    const payload = JSON.stringify({ heroes: [], preview: true });
    const statuses = [];
    for (let i = 1; i <= 6; i += 1) {
      const res = await rawRequest(port, {
        method: 'POST',
        path: '/api/report/weekly',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'X-Forwarded-For': `198.51.100.${i}, 203.0.113.10`
        },
        body: payload
      });
      statuses.push(res.status);
    }
    const blocked = statuses.filter((s) => s === 429).length;
    assert.ok(blocked >= 3, `expected at least 3 HTTP 429 responses in direct mode, got ${statuses.join(', ')}`);
  } finally {
    child.kill();
  }
});

await check('live server.js blocks rotating leftmost X-Forwarded-For headers on /api/report/weekly (TRUST_PROXY_HOPS=1)', async () => {
  const { child, port } = await startServer({ TRUST_PROXY_HOPS: '1' });
  try {
    const payload = JSON.stringify({ heroes: [], preview: true });
    const statuses = [];
    for (let i = 1; i <= 6; i += 1) {
      const res = await rawRequest(port, {
        method: 'POST',
        path: '/api/report/weekly',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'X-Forwarded-For': `198.51.100.${i}, 203.0.113.10`
        },
        body: payload
      });
      statuses.push(res.status);
    }
    const blocked = statuses.filter((s) => s === 429).length;
    assert.ok(blocked >= 3, `expected at least 3 HTTP 429 responses with TRUST_PROXY_HOPS=1, got ${statuses.join(', ')}`);
  } finally {
    child.kill();
  }
});

if (failed) {
  console.error(`\n❌ ${failed} trusted proxy / rate-limit check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All trusted proxy & bounded rate-limit checks passed!');
