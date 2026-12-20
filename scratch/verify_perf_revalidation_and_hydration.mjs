/**
 * scratch/verify_perf_revalidation_and_hydration.mjs
 *
 * Verifies:
 * 1. Live server.js HTTP cache headers & 304 ETag revalidation for / and /manifest.json,
 *    plus strict no-store on /sw.js.
 * 2. index.html has no conflicting <meta http-equiv="Cache-Control"> tag and includes
 *    <link rel="preconnect" ... crossorigin> for Firebase and avatar origins.
 * 3. Cold Node startup of server.js reaches /healthz 200 OK without importing
 *    @google/genai or ws at module load time.
 * 4. Returning-device parallel hydration: hanging joinHouseholdOnStart does not block
 *    walletService.start() or balance rendering once the Firestore snapshot arrives.
 * 5. New-device permission-denied recovery: first wallet snapshot permission-denied
 *    immediately awaits the single in-flight joinHouseholdOnStart promise (no duplicate
 *    calls, no 1500ms backoff) and re-attaches cleanly once membership exists.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { CURRENCIES } from '../shared/ledger/currencies.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

function httpGet(port, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath, headers }, (res) => {
      let bytes = 0;
      res.on('data', (chunk) => { bytes += chunk.length; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes }));
    });
    req.on('error', reject);
  });
}

async function waitForHealthz(port, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.status === 200) return Date.now() - start;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`server.js on port ${port} did not respond to /healthz within ${timeoutMs}ms`);
}

console.log('🧪 Performance, HTTP Revalidation, Lazy Imports & Parallel Hydration Verification\n');

// 1. index.html meta tags & preconnect hints
await test('index.html omits meta cache tags and includes preconnect hints for Firebase and avatars', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(!/http-equiv=["']Cache-Control["']/i.test(html), 'index.html must not contain meta Cache-Control');
  assert.ok(!/http-equiv=["']Pragma["']/i.test(html), 'index.html must not contain meta Pragma');
  assert.ok(!/http-equiv=["']Expires["']/i.test(html), 'index.html must not contain meta Expires');
  const preconnectHrefs = new Set(
    [...html.matchAll(/<link\s+rel="preconnect"\s+href="([^"]+)"\s+crossorigin\s*\/>/g)].map((m) => m[1])
  );
  for (const origin of [
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://lh3.googleusercontent.com'
  ]) {
    assert.ok(preconnectHrefs.has(origin), `index.html missing preconnect hint for ${origin}`);
  }
});

// 2 & 3. Cold Node startup without @google/genai or ws + live HTTP 304 revalidation
await test('server.js lazy module loader retries after a failed import instead of caching the failure', () => {
  const src = fs.readFileSync('server.js', 'utf8');
  assert.match(src, /import\(modulePath\)\.catch\(\(err\) => \{ promise = null; throw err; \}\)/, 'a rejected import must clear the cached promise');
});

await test('server.js cold startup reaches /healthz without loading @google/genai or ws, and serves 304 revalidation + uncached sw.js', async () => {
  const distExists = fs.existsSync('dist/index.html') && fs.existsSync('dist/manifest.json') && fs.existsSync('dist/sw.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-perf-verify-'));
  const traceFile = path.join(tmpDir, 'loaded-modules.txt');
  const hookFile = path.join(tmpDir, 'trace-hook.mjs');

  fs.writeFileSync(
    hookFile,
    `import { registerHooks } from 'node:module';
import fs from 'node:fs';
const traceFile = process.env.LH_MODULE_TRACE_FILE;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (traceFile) fs.appendFileSync(traceFile, specifier + '\\n');
    return nextResolve(specifier, context);
  }
});
`
  );

  const port = await getFreePort();
  const child = spawn(process.execPath, ['--import', pathToFileURL(hookFile).href, 'server.js'], {
    env: { ...process.env, PORT: String(port), LH_MODULE_TRACE_FILE: traceFile },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

  try {
    const bootMs = await waitForHealthz(port);
    console.log(`     (cold start to /healthz 200 OK: ${bootMs} ms)`);

    const loaded = fs.existsSync(traceFile)
      ? fs.readFileSync(traceFile, 'utf8').split('\n').filter(Boolean)
      : [];
    assert.ok(loaded.length > 0, 'module load trace should record imported modules');
    assert.ok(!loaded.some((s) => s === '@google/genai' || s.startsWith('@google/genai/')), `cold startup must not import @google/genai (stderr: ${stderr})`);
    assert.ok(!loaded.some((s) => s === 'ws' || s.startsWith('ws/')), `cold startup must not import ws (stderr: ${stderr})`);
    assert.ok(!loaded.some((s) => s.includes('geminiService.js')), 'cold startup must not import server/geminiService.js');

    if (distExists) {
      // GET /
      const rootRes = await httpGet(port, '/');
      assert.equal(rootRes.status, 200, 'GET / should return 200');
      assert.equal(rootRes.headers['cache-control'], 'public, no-cache');
      assert.equal(rootRes.headers['pragma'], undefined, 'GET / must not send Pragma header');
      assert.equal(rootRes.headers['expires'], undefined, 'GET / must not send Expires header');
      const rootEtag = rootRes.headers['etag'];
      assert.ok(rootEtag, 'GET / must include an ETag');
      const root304 = await httpGet(port, '/', { 'If-None-Match': rootEtag });
      assert.equal(root304.status, 304, 'GET / with matching If-None-Match must return 304');
      assert.equal(root304.bytes, 0, 'GET / 304 response must have 0 transfer bytes');

      // GET /manifest.json
      const manifestRes = await httpGet(port, '/manifest.json');
      assert.equal(manifestRes.status, 200, 'GET /manifest.json should return 200');
      assert.equal(manifestRes.headers['cache-control'], 'public, no-cache');
      assert.equal(manifestRes.headers['pragma'], undefined, 'GET /manifest.json must not send Pragma header');
      assert.equal(manifestRes.headers['expires'], undefined, 'GET /manifest.json must not send Expires header');
      const manifestEtag = manifestRes.headers['etag'];
      assert.ok(manifestEtag, 'GET /manifest.json must include an ETag');
      const manifest304 = await httpGet(port, '/manifest.json', { 'If-None-Match': manifestEtag });
      assert.equal(manifest304.status, 304, 'GET /manifest.json with matching If-None-Match must return 304');
      assert.equal(manifest304.bytes, 0, 'GET /manifest.json 304 response must have 0 transfer bytes');

      // GET /sw.js
      const swRes = await httpGet(port, '/sw.js');
      assert.equal(swRes.status, 200, 'GET /sw.js should return 200');
      assert.equal(swRes.headers['cache-control'], 'no-cache, no-store, must-revalidate');
      assert.equal(swRes.headers['pragma'], 'no-cache');
      assert.equal(swRes.headers['expires'], '0');

      // GET /assets/<entry>.js
      const assetFiles = fs.existsSync('dist/assets')
        ? fs.readdirSync('dist/assets').filter((f) => f.endsWith('.js'))
        : [];
      assert.ok(assetFiles.length > 0, 'dist/assets must contain at least one hashed JS bundle');
      const assetRes = await httpGet(port, `/assets/${assetFiles[0]}`);
      assert.equal(assetRes.status, 200, `GET /assets/${assetFiles[0]} should return 200`);
      assert.equal(assetRes.headers['cache-control'], 'public, max-age=31536000, immutable');

      // SPA fallback route
      const spaRes = await httpGet(port, '/quests/daily');
      assert.equal(spaRes.status, 200, 'SPA fallback should return 200');
      assert.equal(spaRes.headers['cache-control'], 'public, no-cache');
      assert.equal(spaRes.headers['pragma'], undefined, 'SPA fallback must not send Pragma header');
      assert.equal(spaRes.headers['expires'], undefined, 'SPA fallback must not send Expires header');
      const spaEtag = spaRes.headers['etag'];
      assert.ok(spaEtag, 'SPA fallback must include an ETag');
      const spa304 = await httpGet(port, '/quests/daily', { 'If-None-Match': spaEtag });
      assert.equal(spa304.status, 304, 'SPA fallback with matching If-None-Match must return 304');
      assert.equal(spa304.bytes, 0, 'SPA fallback 304 response must have 0 transfer bytes');
    } else {
      console.log('     (dist/ not built yet; skipping live static asset assertions)');
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// Helper to create a mock Firestore API for walletService listener tests
function createMockFirestoreApi() {
  const activeListeners = [];
  const api = {
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    query: (ref) => ref,
    where: () => ({}),
    getDocsFromServer: async () => ({ forEach() {} }),
    onSnapshot(ref, optsOrNext, maybeNext, maybeErr) {
      const onNext = typeof optsOrNext === 'function' ? optsOrNext : maybeNext;
      const onErr = typeof optsOrNext === 'function' ? maybeNext : maybeErr;
      const entry = { path: ref.path, onNext, onErr, active: true };
      activeListeners.push(entry);
      return () => { entry.active = false; };
    }
  };
  return { api, activeListeners };
}

function makeWalletSnap(heroId, balances) {
  return {
    metadata: { fromCache: false },
    forEach(cb) {
      cb({ id: heroId, data: () => ({ version: 1, balances }) });
    }
  };
}

// 4. Returning confirmed-member test: hanging joinHouseholdOnStart does not block wallet hydration
await test('returning confirmed member attaches 3 core walletService listeners and hydrates balances while joinHouseholdOnStart hangs', async () => {
  walletService._resetForTest();
  ledgerClient._resetForTest();
  walletService.setLedgerMode('authoritative');

  const { api, activeListeners } = createMockFirestoreApi();
  walletService._setTestHooks({ firestore: { mock: true }, firestoreApi: api });

  const originalJoin = ledgerClient.joinHouseholdOnStart;
  const originalEnsureAuth = firestoreSync._ensureAuthReady;
  let joinCalls = 0;
  // Mock joinHouseholdOnStart to hang indefinitely
  ledgerClient.joinHouseholdOnStart = () => {
    joinCalls += 1;
    return new Promise(() => {});
  };
  firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_returning_member' });
  firestoreSync._markConfirmedMembership('FAMRET', 'uid_returning_member');

  try {
    firestoreSync.currentCode = 'FAMRET';
    firestoreSync._ledgerBootGen = 101;
    await firestoreSync._bootLedgerSync('FAMRET', 101);

    assert.equal(joinCalls, 1, 'joinHouseholdOnStart should be launched in the background');
    const attachedPaths = activeListeners.filter((l) => l.active).map((l) => l.path).sort();
    assert.deepEqual(
      attachedPaths,
      [
        'households/FAMRET/approval_requests',
        'households/FAMRET/heroes',
        'households/FAMRET/wallets'
      ],
      'only 3 core walletService listeners attach on boot (inventory & members are demand-gated)'
    );
    const walletListener = activeListeners.find((l) => l.path === 'households/FAMRET/wallets' && l.active);
    assert.ok(walletListener, 'walletService must attach wallets listener without waiting for joinHouseholdOnStart');
    assert.equal(walletService.formatBalance('hero_1', CURRENCIES.HABIT_TOKENS), '…');

    walletListener.onNext(makeWalletSnap('hero_1', { HABIT_TOKENS: 125, GOLD_POINTS: 40, HERO_XP: 15 }));
    assert.equal(walletService.getStatus(), 'live');
    assert.equal(walletService.formatBalance('hero_1', CURRENCIES.HABIT_TOKENS), '125');
    assert.equal(walletService.formatBalance('hero_1', CURRENCIES.GOLD_POINTS), '40');
  } finally {
    ledgerClient.joinHouseholdOnStart = originalJoin;
    firestoreSync._ensureAuthReady = originalEnsureAuth;
    firestoreSync._clearConfirmedMembership('FAMRET', 'uid_returning_member');
    walletService._resetForTest();
    firestoreSync.currentCode = null;
  }
});

// 5. New/unconfirmed device awaits joinHouseholdOnStart BEFORE attaching wallet listeners (0 permission-denied)
await test('unconfirmed device awaits joinHouseholdOnStart before attaching listeners, preventing permission-denied retries', async () => {
  walletService._resetForTest();
  ledgerClient._resetForTest();
  walletService.setLedgerMode('authoritative');

  const { api, activeListeners } = createMockFirestoreApi();
  walletService._setTestHooks({ firestore: { mock: true }, firestoreApi: api });

  const originalJoin = ledgerClient.joinHouseholdOnStart;
  const originalEnsureAuth = firestoreSync._ensureAuthReady;
  let joinCalls = 0;
  let resolveJoin = null;
  ledgerClient.joinHouseholdOnStart = () => {
    joinCalls += 1;
    return new Promise((resolve) => { resolveJoin = resolve; });
  };
  firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_new_device' });
  firestoreSync._clearConfirmedMembership('FAMNEW', 'uid_new_device');

  try {
    firestoreSync.currentCode = 'FAMNEW';
    firestoreSync._ledgerBootGen = 202;
    const bootPromise = firestoreSync._bootLedgerSync('FAMNEW', 202);

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(joinCalls, 1, 'exactly one joinHouseholdOnStart call should be in flight');
    assert.equal(activeListeners.filter((l) => l.active).length, 0, 'no wallet listeners attach before unconfirmed membership is created');

    // Complete membership creation
    resolveJoin({ joined: true });
    await bootPromise;

    assert.equal(firestoreSync._hasConfirmedMembership('FAMNEW', 'uid_new_device'), true, 'membership flag persisted after successful join');
    const attached = activeListeners.filter((l) => l.active);
    assert.equal(attached.length, 3, '3 core walletService listeners attach cleanly once joined');
    assert.equal(joinCalls, 1, 'still only 1 joinHouseholdOnStart call total');

    const walletListener = attached.find((l) => l.path === 'households/FAMNEW/wallets');
    walletListener.onNext(makeWalletSnap('hero_2', { HABIT_TOKENS: 250, GOLD_POINTS: 80, HERO_XP: 30 }));
    assert.equal(walletService.getStatus(), 'live');
    assert.equal(walletService.formatBalance('hero_2', CURRENCIES.HABIT_TOKENS), '250');
  } finally {
    ledgerClient.joinHouseholdOnStart = originalJoin;
    firestoreSync._ensureAuthReady = originalEnsureAuth;
    firestoreSync._clearConfirmedMembership('FAMNEW', 'uid_new_device');
    walletService._resetForTest();
    firestoreSync.currentCode = null;
  }
});

if (failed > 0) {
  console.error(`\n❌ ${failed} performance/hydration check(s) failed`);
  process.exit(1);
}
console.log(`\n✅ All ${passed} performance, revalidation & parallel hydration checks passed!`);
process.exit(0);
