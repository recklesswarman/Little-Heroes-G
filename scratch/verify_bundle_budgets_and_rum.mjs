// CI bundle budget checks, Workbox precache enforcement, and Umami startup RUM / stall telemetry.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  evaluateBudgets,
  formatSummaryTable,
  inspectDist,
  loadBudgetConfig,
  parseEntryAssetsFromHtml,
  parsePrecacheUrls
} from '../scripts/check-bundle-budgets.mjs';
import {
  createEntryPrecacheTransform,
  extractEntryAssetsFromHtml
} from '../vite.config.js';
import {
  flushPerfEventQueue,
  getPendingPerfEvents,
  getUmamiConfig,
  initAnalytics,
  initStartupTelemetry,
  isDoNotTrackEnabled,
  markAppMounted,
  resetPerfEventQueue,
  resetStartupTelemetry,
  sanitizePerfPayload,
  trackPerfEvent
} from '../src/services/analyticsService.js';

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

console.log('🧪 Bundle budget config & CLI checks');

await test('bundle-budgets.json parses with positive thresholds and vite.config.js wires them', () => {
  const budgets = loadBudgetConfig();
  assert.ok(budgets.entryJsMaxBytes > 0);
  assert.ok(budgets.entryJsMaxGzipBytes > 0);
  assert.ok(budgets.maxChunkBytes > 0);
  assert.ok(budgets.maxPrecacheFileBytes > 0 && budgets.maxPrecacheFileBytes < 6 * 1024 * 1024);
  assert.ok(budgets.precacheTotalMaxBytes > 0);
  assert.ok(budgets.criticalPathMaxGzipBytes > 0);
  assert.ok(budgets.authModalClosureMaxGzipBytes > 0);

  const viteConfig = readFileSync('vite.config.js', 'utf8');
  assert.ok(viteConfig.includes('bundle-budgets.json'), 'vite.config.js reads bundle-budgets.json');
  assert.ok(viteConfig.includes('maximumFileSizeToCacheInBytes: bundleBudgets.maxPrecacheFileBytes'));
  assert.ok(!viteConfig.includes('6 * 1024 * 1024'), '6 MiB cap was lowered');
  assert.ok(viteConfig.includes('chunkSizeWarningLimit:'));
});

await test('loadBudgetConfig rejects missing or invalid threshold values', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lh-budget-cfg-'));
  try {
    const badPath = path.join(dir, 'bad.json');
    writeFileSync(badPath, JSON.stringify({ entryJsMaxBytes: -10 }));
    assert.throws(() => loadBudgetConfig(badPath), /entryJsMaxBytes/);
    assert.throws(() => loadBudgetConfig(path.join(dir, 'missing.json')), /not found/);

    const missingNewKeyPath = path.join(dir, 'missing-closure.json');
    writeFileSync(missingNewKeyPath, JSON.stringify({
      entryJsMaxBytes: 172000,
      entryJsMaxGzipBytes: 48500,
      maxChunkBytes: 1090000,
      maxPrecacheFileBytes: 172000,
      precacheTotalMaxBytes: 358000,
      criticalPathMaxGzipBytes: 218000
    }));
    assert.throws(() => loadBudgetConfig(missingNewKeyPath), /authModalClosureMaxGzipBytes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('parsePrecacheUrls extracts unique relative asset paths from Workbox precacheAndRoute', () => {
  const sw = `self.__WB=1;precacheAndRoute([{url:"index.html",revision:"abc"},{url:"assets/index-123.js",revision:null},{url:"/assets/app-456.css?v=1",revision:null},{url:"index.html",revision:"dup"}],{});`;
  const urls = parsePrecacheUrls(sw);
  assert.deepEqual(urls, ['index.html', 'assets/index-123.js', 'assets/app-456.css']);
  assert.throws(() => parsePrecacheUrls('console.log("no manifest")'), /precacheAndRoute/);
});

await test('CLI exits 0 when within budget and non-zero when any threshold (including critical path or auth modal closure) is exceeded', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lh-budget-cli-'));
  try {
    const distDir = path.join(dir, 'dist');
    const assetsDir = path.join(distDir, 'assets');
    mkdirSync(assetsDir, { recursive: true });
    const entryContent = 'export const hero = "' + 'abc123xyz_'.repeat(400) + '";\n';
    const preloadContent = 'export const pre = "' + 'pre789qrs_'.repeat(300) + '";\n';
    const cssContent = '.hero { color: #fff; background: #111; }\n'.repeat(80);
    const extraChunk = 'export const extra = "' + 'def456uvw_'.repeat(500) + '";\n';
    // LandingAuthModal statically imports a critical-path chunk (must be excluded),
    // a helper chunk with a circular static import back to LandingAuthModal (must not infinite-loop),
    // and dynamically imports extraChunk (must NOT be included in static closure).
    const modalContent =
      'import{pre}from"./preload-PRE111.js";import{helper}from"./authHelper-HLP111.js";' +
      'export const loadLazy = () => import("./vendor-DEF456.js");' +
      'export const modal = pre + helper + "' + 'mod999zzz_'.repeat(250) + '";\n';
    const authHelperContent =
      'import"./LandingAuthModal-MOD111.js";' +
      'export const helper = "' + 'hlp321aaa_'.repeat(250) + '";\n';

    writeFileSync(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><head>' +
        '<script type="module" crossorigin src="/assets/index-ABC123.js"></script>' +
        '<link rel="modulepreload" crossorigin href="/assets/preload-PRE111.js">' +
        '<link rel="stylesheet" crossorigin href="/assets/index-CSS111.css" media="print" onload="this.media=\'all\'">' +
        '<noscript><link rel="stylesheet" crossorigin href="/assets/index-CSS111.css"></noscript>' +
        '</head><body></body></html>'
    );
    writeFileSync(path.join(assetsDir, 'index-ABC123.js'), entryContent);
    writeFileSync(path.join(assetsDir, 'preload-PRE111.js'), preloadContent);
    writeFileSync(path.join(assetsDir, 'index-CSS111.css'), cssContent);
    writeFileSync(path.join(assetsDir, 'vendor-DEF456.js'), extraChunk);
    writeFileSync(path.join(assetsDir, 'LandingAuthModal-MOD111.js'), modalContent);
    writeFileSync(path.join(assetsDir, 'authHelper-HLP111.js'), authHelperContent);
    writeFileSync(
      path.join(distDir, 'sw.js'),
      `precacheAndRoute([{url:"index.html",revision:"1"},{url:"assets/index-ABC123.js",revision:null},{url:"assets/vendor-DEF456.js",revision:null},{url:"assets/preload-PRE111.js",revision:null},{url:"assets/index-CSS111.css",revision:null}],{});`
    );

    const metrics = inspectDist(distDir);
    assert.equal(metrics.entryChunk.name, 'index-ABC123.js');
    assert.equal(metrics.largestChunk.name, 'vendor-DEF456.js');
    assert.equal(metrics.precacheEntryCount, 5);
    assert.equal(metrics.criticalPathAssets.length, 3, 'entry JS + modulepreload JS + deduplicated entry CSS');
    assert.deepEqual(
      metrics.authModalClosureChunks.map((c) => c.name).sort(),
      ['LandingAuthModal-MOD111.js', 'authHelper-HLP111.js'],
      'auth modal static closure excludes critical-path preload and dynamic imports, and handles circular imports'
    );

    const passConfig = path.join(dir, 'pass.json');
    writeFileSync(passConfig, JSON.stringify({
      entryJsMaxBytes: metrics.entryChunk.rawBytes + 100,
      entryJsMaxGzipBytes: metrics.entryChunk.gzipBytes + 100,
      maxChunkBytes: metrics.largestChunk.rawBytes + 100,
      maxPrecacheFileBytes: metrics.largestPrecacheFile.bytes + 100,
      precacheTotalMaxBytes: metrics.precacheTotalBytes + 100,
      criticalPathMaxGzipBytes: metrics.criticalPathGzipBytes + 100,
      authModalClosureMaxGzipBytes: metrics.authModalClosureGzipBytes + 100
    }));

    const passEval = evaluateBudgets(metrics, loadBudgetConfig(passConfig));
    assert.equal(passEval.ok, true);
    assert.ok(formatSummaryTable(passEval).includes('PASS'));

    const passRun = spawnSync('node', ['scripts/check-bundle-budgets.mjs', '--dist', distDir, '--config', passConfig], { encoding: 'utf8' });
    assert.equal(passRun.status, 0, passRun.stderr || passRun.stdout);
    assert.ok(passRun.stdout.includes('Bundle & Precache Budget Report'));

    const failConfig = path.join(dir, 'fail.json');
    writeFileSync(failConfig, JSON.stringify({
      entryJsMaxBytes: metrics.entryChunk.rawBytes - 1,
      entryJsMaxGzipBytes: metrics.entryChunk.gzipBytes + 100,
      maxChunkBytes: metrics.largestChunk.rawBytes + 100,
      maxPrecacheFileBytes: metrics.largestPrecacheFile.bytes + 100,
      precacheTotalMaxBytes: metrics.precacheTotalBytes - 1,
      criticalPathMaxGzipBytes: metrics.criticalPathGzipBytes - 1,
      authModalClosureMaxGzipBytes: metrics.authModalClosureGzipBytes - 1
    }));

    const failRun = spawnSync('node', ['scripts/check-bundle-budgets.mjs', '--dist', distDir, '--config', failConfig], { encoding: 'utf8' });
    assert.notEqual(failRun.status, 0, 'lowered budget must fail with non-zero exit');
    assert.ok(failRun.stderr.includes('FAILED (4 violation(s))'), failRun.stderr);

    // Entry asset coverage check: removing a referenced entry asset from sw.js must fail
    writeFileSync(
      path.join(distDir, 'index.html'),
      [
        '<!doctype html><html><head>',
        '<script type="module" crossorigin src="/Little-Heroes-G/assets/index-ABC123.js"></script>',
        '<link rel="modulepreload" crossorigin href="/Little-Heroes-G/assets/app-shared-XYZ789.js">',
        '<link rel="preload" as="style" crossorigin href="/Little-Heroes-G/assets/index-CSS111.css" />',
        '<link rel="stylesheet" crossorigin href="/Little-Heroes-G/assets/index-CSS111.css" media="print" onload="this.media=\'all\'" />',
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka" />',
        '</head></html>'
      ].join('\n')
    );
    writeFileSync(path.join(assetsDir, 'app-shared-XYZ789.js'), preloadContent);
    const parsedEntries = parseEntryAssetsFromHtml(readFileSync(path.join(distDir, 'index.html'), 'utf8'));
    assert.deepEqual(parsedEntries, [
      'assets/index-ABC123.js',
      'assets/app-shared-XYZ789.js',
      'assets/index-CSS111.css'
    ]);
    writeFileSync(
      path.join(distDir, 'sw.js'),
      `precacheAndRoute([{url:"index.html",revision:"1"},{url:"assets/index-ABC123.js",revision:null},{url:"assets/vendor-DEF456.js",revision:null}],{});`
    );
    const missingEntryRun = spawnSync('node', ['scripts/check-bundle-budgets.mjs', '--dist', distDir, '--config', passConfig], { encoding: 'utf8' });
    assert.notEqual(missingEntryRun.status, 0, 'missing entry asset in dist/sw.js must fail');
    assert.ok(missingEntryRun.stderr.includes('assets/app-shared-XYZ789.js'), missingEntryRun.stderr);
    assert.ok(missingEntryRun.stderr.includes('assets/index-CSS111.css'), missingEntryRun.stderr);

    // Missing entry module script tag in dist/index.html must fail cleanly
    writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>no module script</body></html>');
    assert.throws(() => inspectDist(distDir), /script type="module"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('vite.config.js createEntryPrecacheTransform filters Workbox manifest to index.html entry assets for / and /Little-Heroes-G/', () => {
  for (const basePath of ['/', '/Little-Heroes-G/']) {
    const dir = mkdtempSync(path.join(tmpdir(), 'lh-precache-xform-'));
    try {
      const prefix = basePath === '/' ? '/' : basePath;
      const html = [
        '<!doctype html><html><head>',
        `<script type="module" crossorigin src="${prefix}assets/index-aaa.js"></script>`,
        `<link rel="modulepreload" crossorigin href="${prefix}assets/app-shared-bbb.js">`,
        `<link rel="modulepreload" crossorigin href="${prefix}assets/serverApi-ccc.js">`,
        `<link rel="preload" as="style" crossorigin href="${prefix}assets/index-ddd.css" />`,
        `<link rel="stylesheet" crossorigin href="${prefix}assets/index-ddd.css" media="print" onload="this.media='all'" />`,
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito" />',
        '</head></html>'
      ].join('\n');
      writeFileSync(path.join(dir, 'index.html'), html);

      assert.deepEqual(extractEntryAssetsFromHtml(html, basePath), [
        'assets/index-aaa.js',
        'assets/app-shared-bbb.js',
        'assets/serverApi-ccc.js',
        'assets/index-ddd.css'
      ]);

      const transform = createEntryPrecacheTransform({ distDir: dir, base: basePath });
      const { manifest } = transform([
        { url: 'index.html', revision: '1', size: 100 },
        { url: 'manifest.json', revision: '2', size: 50 },
        { url: 'favicon-32.png', revision: '3', size: 20 },
        { url: 'icon-192.png', revision: '4', size: 200 },
        { url: 'assets/workbox-window.prod.es5-zzz.js', revision: null, size: 500 },
        { url: 'assets/index-aaa.js', revision: null, size: 1000 },
        { url: 'assets/app-shared-bbb.js', revision: null, size: 2000 },
        { url: 'assets/serverApi-ccc.js', revision: null, size: 300 },
        { url: 'assets/index-ddd.css', revision: null, size: 400 },
        { url: 'assets/BattleView-lazy.js', revision: null, size: 5000 },
        { url: 'assets/firebase-firestore-lazy.js', revision: null, size: 9000 },
        { url: 'assets/voiceLab-only.js', revision: null, size: 800 }
      ]);
      assert.deepEqual(
        manifest.map((e) => e.url),
        [
          'index.html',
          'manifest.json',
          'favicon-32.png',
          'icon-192.png',
          'assets/workbox-window.prod.es5-zzz.js',
          'assets/index-aaa.js',
          'assets/app-shared-bbb.js',
          'assets/serverApi-ccc.js',
          'assets/index-ddd.css'
        ]
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

await test('CI workflow runs npm run build and package.json hooks postbuild to check-bundle-budgets.mjs and verify_entry_bundle_budget.mjs', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.ok(ci.includes('run: npm run build'), 'ci.yml runs npm run build');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(pkg.scripts['check:budgets'], 'node scripts/check-bundle-budgets.mjs');
  assert.equal(
    pkg.scripts['postbuild'],
    'node scripts/check-bundle-budgets.mjs && node scripts/verify_entry_bundle_budget.mjs'
  );
});

console.log('🧪 Umami trackPerfEvent queuing, DNT, PII & startup RUM');

await test('trackPerfEvent queues events until window.umami.track is ready and flushes on script load', () => {
  resetPerfEventQueue();
  const sent = [];
  const win = {
    navigator: { doNotTrack: '0' },
    __LH_PERF_QUEUE__: [{ name: 'startup_stall', data: { category: 'chunk_load_error', build_version: 'v1.0.0-abc' } }]
  };
  let loadHandler = null;
  const appended = [];
  const doc = {
    head: { appendChild: (el) => appended.push(el) },
    getElementById: () => (appended.length ? appended[0] : null),
    createElement: () => ({
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(ev, fn) { if (ev === 'load') loadHandler = fn; }
    })
  };

  assert.equal(trackPerfEvent('startup_timing', { fcp_ms: 410, lcp_ms: 720, app_mount_ms: 530, build_version: 'v1.0.0-abc' }, { win }), 'queued');
  assert.equal(getPendingPerfEvents().length, 1);

  const cfg = getUmamiConfig({ VITE_UMAMI_HOST: 'https://x.ts.net/umami', VITE_UMAMI_WEBSITE_ID: '0f8a7c2e-1b2c-4d5e-8f90-123456789abc' });
  assert.equal(initAnalytics(cfg, doc, win), true);
  assert.equal(typeof loadHandler, 'function');

  // Simulate Umami script finishing load
  win.umami = { track: (name, data) => sent.push({ name, data }) };
  loadHandler();

  assert.equal(getPendingPerfEvents().length, 0);
  assert.equal(win.__LH_PERF_QUEUE__.length, 0);
  assert.deepEqual(sent, [
    { name: 'startup_stall', data: { category: 'chunk_load_error', build_version: 'v1.0.0-abc' } },
    { name: 'startup_timing', data: { fcp_ms: 410, lcp_ms: 720, app_mount_ms: 530, build_version: 'v1.0.0-abc' } }
  ]);

  // Subsequent events dispatch immediately
  assert.equal(trackPerfEvent('startup_timing', { app_mount_ms: 100 }, { win }), 'sent');
  assert.equal(sent.length, 3);
});

await test('trackPerfEvent and flushPerfEventQueue strictly respect Do Not Track', () => {
  resetPerfEventQueue();
  const sent = [];
  for (const [win, nav] of [
    [{ umami: { track: (n, d) => sent.push({ n, d }) } }, { doNotTrack: '1' }],
    [{ umami: { track: (n, d) => sent.push({ n, d }) } }, { doNotTrack: 'yes' }],
    [{ doNotTrack: '1', umami: { track: (n, d) => sent.push({ n, d }) } }, {}],
    [{ umami: { track: (n, d) => sent.push({ n, d }) } }, { msDoNotTrack: '1' }]
  ]) {
    assert.equal(isDoNotTrackEnabled(win, nav), true);
    assert.equal(trackPerfEvent('startup_timing', { app_mount_ms: 250 }, { win, nav }), false);
  }
  assert.equal(sent.length, 0);
  assert.equal(getPendingPerfEvents().length, 0);
  assert.equal(flushPerfEventQueue({ umami: { track: () => sent.push('bad') } }, { doNotTrack: '1' }), 0);
  assert.equal(sent.length, 0);
});

await test('sanitizePerfPayload strips PII, hero names, household IDs, and non-primitive fields', () => {
  const clean = sanitizePerfPayload({
    fcp_ms: 320,
    lcp_ms: 610,
    app_mount_ms: 440,
    build_version: 'v1.0.0-test',
    heroName: 'Leo',
    householdId: 'hh-1234',
    syncCode: 'SECRET-99',
    kid_name: 'Maya',
    email: 'parent@example.com',
    nested: { a: 1 },
    badNum: NaN
  });
  assert.deepEqual(clean, {
    fcp_ms: 320,
    lcp_ms: 610,
    app_mount_ms: 440,
    build_version: 'v1.0.0-test'
  });
});

await test('initStartupTelemetry observes paint + LCP and emits structured startup_timing on mount', () => {
  resetPerfEventQueue();
  resetStartupTelemetry();
  const sent = [];
  const observers = {};

  class MockPerformanceObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; }
    observe(opts) { observers[opts.type] = this; }
    disconnect() { this.disconnected = true; }
  }

  const win = {
    __LITTLE_HEROES_VERSION__: 'v1.0.0-abc123',
    __LH_STALL_TIMER__: null,
    navigator: { doNotTrack: '0' },
    performance: { now: () => 482.4 },
    PerformanceObserver: MockPerformanceObserver,
    umami: { track: (name, data) => sent.push({ name, data }) },
    addEventListener() {},
    removeEventListener() {}
  };
  const doc = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };

  initStartupTelemetry({ win, doc, settleDelayMs: 0 });
  observers['paint'].cb({ getEntries: () => [{ name: 'first-contentful-paint', startTime: 215.7 }] });
  observers['largest-contentful-paint'].cb({ getEntries: () => [{ startTime: 640.2 }] });

  const mountMs = markAppMounted({ win, doc });
  assert.equal(mountMs, 482);
  assert.equal(win.__LH_APP_MOUNTED__, true);
  assert.deepEqual(sent, [
    {
      name: 'startup_timing',
      data: {
        app_mount_ms: 482,
        build_version: 'v1.0.0-abc123',
        fcp_ms: 216,
        lcp_ms: 640
      }
    }
  ]);
  assert.equal(observers['paint'].disconnected, true);
  assert.equal(observers['largest-contentful-paint'].disconnected, true);
  resetStartupTelemetry();
});

await test('index.html splash fallback and stall detector record startup_stall with category and build_version', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.ok(html.includes('window.__LH_RECORD_STALL__'), 'defines stall telemetry helper');
  assert.ok(html.includes("window.umami.track('startup_stall'"), 'emits startup_stall to Umami when ready');
  assert.ok(html.includes('window.__LH_PERF_QUEUE__.push'), 'queues startup_stall when Umami is not ready');
  assert.ok(html.includes('navigator.doNotTrack'), 'respects Do Not Track in inline stall helper');
  assert.ok(html.includes('window.__LH_RECORD_STALL__(errorCategory)'), 'records error category in 3.5s splash fallback');
  assert.ok(html.includes("window.__LH_RECORD_STALL__('splash_timeout')"), 'records standalone splash timeout');
});

if (failures) {
  console.error(`\n❌ ${failures} bundle budget / RUM check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Bundle budget and Umami startup RUM checks passed');
process.exit(0);
