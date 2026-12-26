// Verifies repo-wide silent catch lint enforcement and runtime telemetry/logging
// for high-impact catch blocks across client, server, and Cloudflare Worker layers.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  DEFAULT_SCAN_TARGETS,
  scanSilentCatches,
  checkIgnoreReason
} from '../scripts/check_silent_catches.mjs';
import { resetTelemetryState } from '../src/services/telemetryService.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}:`, err?.stack || err);
  }
}

console.log('🧪 Repo-Wide Silent Catch Enforcement & Reporting Suite');

// ---------------------------------------------------------------------------
// 1. Linter: scans .js, .mjs, and .ts across multiple target paths + single files
// ---------------------------------------------------------------------------
await test('DEFAULT_SCAN_TARGETS covers all 7 production paths and passes with zero violations', () => {
  const relTargets = DEFAULT_SCAN_TARGETS.map((t) => path.relative(process.cwd(), t).replace(/\\/g, '/'));
  for (const expected of ['src', 'server', 'server.js', 'redirect', 'cloudflare-worker', 'functions-ledger/src', 'functions/src']) {
    assert.ok(relTargets.includes(expected), `DEFAULT_SCAN_TARGETS must include ${expected}, got ${JSON.stringify(relTargets)}`);
  }
  const violations = scanSilentCatches();
  assert.equal(violations.length, 0, `Expected 0 repo-wide violations, found: ${JSON.stringify(violations)}`);

  const cli = spawnSync(process.execPath, ['scripts/check_silent_catches.mjs'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, `CLI should pass on default targets: ${cli.stderr || cli.stdout}`);
});

await test('check_silent_catches scans .js, .mjs, and .ts across multiple paths and enforces checkIgnoreReason', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-repo-silent-catch-'));
  try {
    const dirA = path.join(tmpRoot, 'dirA');
    const dirB = path.join(tmpRoot, 'dirB');
    const ignored = path.join(dirA, 'node_modules');
    fs.mkdirSync(ignored, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });

    const singleFile = path.join(tmpRoot, 'entry.mjs');
    fs.writeFileSync(singleFile, 'Promise.resolve().catch(() => {});\n', 'utf8');
    fs.writeFileSync(path.join(dirA, 'bad.js'), 'try { work(); } catch {}\n', 'utf8');
    fs.writeFileSync(path.join(dirA, 'ignored.js'), 'try { work(); } catch {}\n', 'utf8');
    fs.writeFileSync(path.join(ignored, 'vendor.js'), 'try { work(); } catch {}\n', 'utf8');
    fs.writeFileSync(path.join(dirB, 'bad.ts'), 'export function f(): void { try { work(); } catch { /* silent */ } }\n', 'utf8');
    fs.writeFileSync(path.join(dirB, 'vague.ts'), "export function g(e: unknown): void { ignoreExpectedError('x', e); }\n", 'utf8');
    fs.writeFileSync(path.join(dirB, 'good.ts'), [
      'function ignoreExpectedError(reason: string, err?: unknown): void { void reason; void err; }',
      'export function h(): void { try { work(); } catch (err) { ignoreExpectedError("best-effort logger must never throw", err); } }',
      ''
    ].join('\n'), 'utf8');

    const violations = scanSilentCatches([dirA, dirB, singleFile]);
    const files = new Set(violations.map((v) => path.basename(v.file)));
    assert.ok(files.has('entry.mjs'), 'single .mjs file must be scanned');
    assert.ok(files.has('bad.js'), '.js file in dirA must be scanned');
    assert.ok(files.has('bad.ts'), '.ts file in dirB must be scanned');
    assert.ok(files.has('vague.ts'), 'vague ignoreExpectedError in .ts must be flagged');
    assert.ok(!files.has('vendor.js'), 'node_modules must be skipped');
    assert.ok(!files.has('good.ts'), 'valid .ts ignoreExpectedError declaration + call must pass');

    const cli = spawnSync(process.execPath, ['scripts/check_silent_catches.mjs', dirA, dirB, singleFile], { encoding: 'utf8' });
    assert.notEqual(cli.status, 0, 'CLI must exit non-zero when any target has a silent catch');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  assert.equal(checkIgnoreReason("'storage blocked in private browsing mode'"), '');
  assert.notEqual(checkIgnoreReason("'short'"), '');
  assert.notEqual(checkIgnoreReason("'store_fallback'"), '');
  assert.notEqual(checkIgnoreReason('dynamicReason'), '');
});

// ---------------------------------------------------------------------------
// 2. Client high-impact catches emit telemetry via reportError()
// ---------------------------------------------------------------------------
await test('src/state/store.js reports authService.signOut() rejection via reportError', async () => {
  const reported = [];
  resetTelemetryState({ transport: (_url, payload) => reported.push(payload) });
  const { store } = await import('../src/state/store.js');
  const prevAuth = store.authService;
  const prevSync = store.syncService;
  const prevListeners = store.listeners;
  const prevState = JSON.parse(JSON.stringify(store.state));
  try {
    store.listeners = new Set();
    store.syncService = { stopListening() {} };
    store.authService = {
      signOut: () => Promise.reject(new Error('network request failed during signOut'))
    };
    store.handleDeviceRevoked();
    await new Promise((r) => setTimeout(r, 20));
    const hit = reported.find((p) => p.component === 'store' && p.op === 'authSignOut');
    assert.ok(hit, `Expected store.authSignOut telemetry event, got: ${JSON.stringify(reported)}`);
    assert.equal(hit.kind, 'network');
  } finally {
    store.authService = prevAuth;
    store.syncService = prevSync;
    store.listeners = prevListeners;
    store.state = prevState;
    resetTelemetryState();
  }
});

await test('src/views/FridgeDisplayView.js reports Open-Meteo weather fetch failure via reportError', async () => {
  const reported = [];
  resetTelemetryState({ transport: (_url, payload) => reported.push(payload) });
  try {
    const { loadDeviceWeather } = await import('../src/views/FridgeDisplayView.js');
    const result = await loadDeviceWeather({
      fetchImpl: async () => { throw new Error('Failed to fetch Open-Meteo'); },
      now: Date.now() + 2 * 60 * 60 * 1000
    });
    assert.equal(result, null);
    const hit = reported.find((p) => p.component === 'FridgeDisplayView' && p.op === 'fetchOpenMeteoWeather');
    assert.ok(hit, `Expected FridgeDisplayView.fetchOpenMeteoWeather telemetry, got: ${JSON.stringify(reported)}`);
    assert.equal(hit.kind, 'network');
  } finally {
    resetTelemetryState();
  }
});

await test('src/components/HouseholdLinkModal.js reports clipboard failure and does not show Copied!', async () => {
  const reported = [];
  resetTelemetryState({ transport: (_url, payload) => reported.push(payload) });
  const { store } = await import('../src/state/store.js');
  const { attachHouseholdLinkModalListeners } = await import('../src/components/HouseholdLinkModal.js');
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevSyncCode = store.state.household?.syncCode;
  try {
    store.state.household = { ...(store.state.household || {}), syncCode: 'HERO-TESTCODE1' };
    const listeners = {};
    const copyBtn = {
      textContent: 'Copy Code',
      addEventListener(type, fn) { listeners[type] = fn; }
    };
    const prevGetById = document.getElementById;
    document.getElementById = (id) => (id === 'household-copy-btn' ? copyBtn : null);
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        onLine: true,
        clipboard: {
          writeText: () => Promise.reject(new DOMException('Clipboard permission denied', 'NotAllowedError'))
        }
      }
    });
    try {
      attachHouseholdLinkModalListeners();
      assert.equal(typeof listeners.click, 'function', 'copyBtn click listener must be attached');
      listeners.click();
      await new Promise((r) => setTimeout(r, 20));
      assert.notEqual(copyBtn.textContent, 'Copied!', 'Must not show false Copied! confirmation when clipboard fails');
      const hit = reported.find((p) => p.component === 'HouseholdLinkModal' && p.op === 'copyHouseholdCode');
      assert.ok(hit, `Expected HouseholdLinkModal.copyHouseholdCode telemetry, got: ${JSON.stringify(reported)}`);
      assert.equal(hit.kind, 'permission');
    } finally {
      document.getElementById = prevGetById;
    }
  } finally {
    if (store.state.household) store.state.household.syncCode = prevSyncCode;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    resetTelemetryState();
  }
});

await test('src/views/ParentPortalView.js and ParentStudioView.js instrument checkStoryLooks, previewRexPersona, and getImageFeatures with reportError', () => {
  const portalSrc = fs.readFileSync(path.resolve('src/views/ParentPortalView.js'), 'utf8');
  for (const op of ['checkStoryLooks', 'previewRexPersona']) {
    assert.ok(
      portalSrc.includes(`service: 'ParentPortalView', op: '${op}'`),
      `ParentPortalView.js must report ${op} via reportError`
    );
  }
  const studioSrc = fs.readFileSync(path.resolve('src/views/ParentStudioView.js'), 'utf8');
  assert.ok(
    studioSrc.includes(`service: 'ParentStudioView', op: 'getImageFeatures'`),
    `ParentStudioView.js must report getImageFeatures via reportError`
  );
});

// ---------------------------------------------------------------------------
// 3. Backend high-impact catches emit structured warning logs
// ---------------------------------------------------------------------------
function captureStderr(fn) {
  const lines = [];
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...args) => {
    lines.push(String(chunk));
    return true;
  };
  return Promise.resolve()
    .then(fn)
    .then((res) => {
      process.stderr.write = origWrite;
      return { res, lines };
    })
    .catch((err) => {
      process.stderr.write = origWrite;
      throw err;
    });
}

await test('server/netGuardService.js emits structured warning logs on persist() and deleteGroup() failures', async () => {
  const { createNetGuardService } = await import('../server/netGuardService.js');
  const tmpFile = path.join(os.tmpdir(), `lh-netguard-test-${Date.now()}.json`);
  const fakeApi = {
    groups: async () => [{ id: 1, name: 'lh-kids' }, { id: 2, name: 'lh-bedtime' }],
    addGroup: async () => {},
    deleteGroup: async (name) => { throw new Error(`delete failed for ${name}`); },
    domains: async () => [],
    addDomain: async () => {},
    updateDomain: async () => {},
    deleteDomain: async () => {},
    clients: async () => [],
    addClient: async () => {},
    updateClient: async () => {},
    deleteClient: async () => {},
    logout: async () => {}
  };
  let failWrite = true;
  const fakeFileIo = {
    readFile: async () => JSON.stringify({
      tablets: [{ id: 'tab1', name: 'Kid Tablet', client: 'AA:BB:CC:DD:EE:FF', enabled: true }],
      managed: {},
      applied: {},
      settings: { youtubeRestricted: true, safeSearch: true }
    }),
    mkdir: async () => {},
    writeFile: async () => { if (failWrite) throw new Error('disk full'); },
    rename: async () => {}
  };

  const svc = createNetGuardService({
    config: { file: tmpFile, piholeUrl: 'http://127.0.0.1', timeZone: 'America/New_York', local: true, off: false },
    pihole: fakeApi,
    fileIo: fakeFileIo,
    resolver: { resolve4: async () => ['127.0.0.1'], resolve6: async () => [] },
    notify: async () => {}
  });

  const { lines: persistLines } = await captureStderr(() => svc.reconcile({ forceRules: false, notifyChanges: false }));
  const persistLogs = persistLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.ok(
    persistLogs.some((e) => e.severity === 'WARNING' && e.event === 'netguard_persist_failed' && e.service === 'netGuardService' && e.op === 'persist'),
    `Expected netguard_persist_failed warning log, got: ${JSON.stringify(persistLogs)}`
  );

  failWrite = false;
  const { lines: deleteLines } = await captureStderr(() => svc.act({ action: 'remove-all' }));
  const deleteLogs = deleteLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.ok(
    deleteLogs.some((e) => e.severity === 'WARNING' && e.event === 'netguard_delete_group_failed' && e.service === 'netGuardService' && e.op === 'deleteGroup'),
    `Expected netguard_delete_group_failed warning log, got: ${JSON.stringify(deleteLogs)}`
  );
});

await test('server/householdReader.js emits structured warning log when walletSummary fetch fails', async () => {
  const { fetchHousehold } = await import('../server/householdReader.js');
  const fakeFetch = async (url) => {
    if (String(url).includes('/public/walletSummary')) {
      throw new Error('Firestore walletSummary timeout');
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        fields: {
          ledgerMode: { stringValue: 'authoritative' },
          heroes: { arrayValue: { values: [] } }
        }
      })
    };
  };

  const { res: state, lines } = await captureStderr(() =>
    fetchHousehold('HERO-TEST1', {
      adminDb: null,
      fetchImpl: fakeFetch,
      config: { projectId: 'test-proj', apiKey: '', databaseId: '(default)' }
    })
  );
  assert.equal(state.ledgerMode, 'authoritative');
  const logs = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.ok(
    logs.some((e) => e.severity === 'WARNING' && e.event === 'household_reader_wallet_summary_failed' && e.service === 'householdReader' && e.op === 'fetchWalletSummary'),
    `Expected household_reader_wallet_summary_failed warning log, got: ${JSON.stringify(logs)}`
  );
});

// ---------------------------------------------------------------------------
// 4. Cloudflare Worker high-impact catch emits structured logEvent("warn", ...)
// ---------------------------------------------------------------------------
await test('cloudflare-worker/worker.js emits quota_alert_failed warning log when alert dispatch fails without ctx.waitUntil', async () => {
  const workerMod = await import('../cloudflare-worker/worker.js');
  const worker = workerMod.default;
  const origWarn = console.warn;
  const origLog = console.log;
  const origFetch = globalThis.fetch;
  const warnLines = [];
  console.warn = (...args) => warnLines.push(args.join(' '));
  console.log = () => {};
  globalThis.fetch = async (url) => {
    if (String(url).includes('ntfy.sh')) {
      throw new Error('ntfy webhook unreachable');
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    // 1x1 PNG padded > 1000 bytes so resultToBytes passes size check
    const fakePng = new Uint8Array(1200);
    fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const kvStore = new Map();
    const env = {
      IMAGE_API_TOKEN: 'test-secret-token',
      DAILY_IMAGE_LIMIT: '10',
      NTFY_URL: 'https://ntfy.sh',
      NTFY_TOPIC: 'lh-test-alerts',
      DAILY_IMAGE_COUNTER: {
        get: async (k) => kvStore.get(k) ?? null,
        put: async (k, v) => { kvStore.set(k, v); }
      },
      AI: {
        run: async () => fakePng
      }
    };
    // Seed daily usage at 6 so next image hits 7/10 (70% threshold -> shouldAlert: true)
    const today = new Date().toISOString().slice(0, 10);
    kvStore.set(`daily-images:${today}`, '6');

    const req = new Request('https://worker.example.com/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Token': 'test-secret-token',
        'Origin': 'https://little-heroes-quest-8842.web.app'
      },
      body: JSON.stringify({ prompt: 'a friendly green dinosaur reading a book' })
    });

    const res = await worker.fetch(req, env, null);
    assert.equal(res.status, 200, `Expected 200 image response, got ${res.status}`);
    await new Promise((r) => setTimeout(r, 20));
    const parsedWarns = warnLines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    assert.ok(
      parsedWarns.some((e) => e.severity === 'WARNING' && e.event === 'quota_alert_failed'),
      `Expected quota_alert_failed warning log from worker, got: ${JSON.stringify(parsedWarns)}`
    );
  } finally {
    console.warn = origWarn;
    console.log = origLog;
    globalThis.fetch = origFetch;
  }
});

if (failures) {
  console.error(`\n❌ ${failures} repo-wide silent catch check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All repo-wide silent catch enforcement & reporting checks passed');
process.exit(0);
