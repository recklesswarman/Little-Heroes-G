// Verifies that the PWA service worker precaches only the initial app shell,
// runtime-caches lazy JS/CSS chunks and Lottie JSON animations, and defers
// registration until after window load + idle time.
// Run: node scratch/verify_pwa_shell_precache.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n--- PWA App-Shell Precaching & Runtime Chunk Caching ---');

await test('vite.config.js restricts precaching to the initial app shell and lowers max file size to 2.5 MiB', () => {
  const cfg = fs.readFileSync('vite.config.js', 'utf8');
  assert.ok(!cfg.includes("'**/*.{js,css,html,ico,woff2}'"), 'broad wildcard glob must be removed');
  assert.ok(!cfg.includes("'**/*.{js,css,html,ico}'"), 'broad wildcard glob must be removed');
  assert.ok(!cfg.includes("'lottie/*.json'"), 'lottie files must not be precached');
  assert.ok(!cfg.includes("'assets/andika-*.woff2'"), 'deferred reading fonts must not be precached');
  assert.ok(!cfg.includes("'icon-*.png'"), 'icon-512.png must not be precached via icon-*.png glob');
  for (const needle of [
    "'index.html'",
    "'manifest.json'",
    "'favicon-32.png'",
    "'icon-192.png'",
    "'assets/index-*.{js,css}'",
    "'assets/serverApi-*.js'",
    "'assets/workbox-window*.js'",
    "'voice-lab.html'",
    "'404.html'",
    'maximumFileSizeToCacheInBytes: bundleBudgets.maxPrecacheFileBytes',
    "registerType: 'prompt'",
    'cleanupOutdatedCaches: true',
    'navigateFallbackDenylist: [/^\\/api\\//, /\\/voice-lab\\.html$/]'
  ]) {
    assert.ok(cfg.includes(needle), `vite.config.js missing ${needle}`);
  }
  const budgets = JSON.parse(fs.readFileSync('bundle-budgets.json', 'utf8'));
  assert.ok(
    budgets.maxPrecacheFileBytes > 0 && budgets.maxPrecacheFileBytes <= 2.5 * 1024 * 1024,
    `bundle-budgets.json maxPrecacheFileBytes (${budgets.maxPrecacheFileBytes}) must be <= 2.5 MiB`
  );
  assert.ok(!cfg.includes('clientsClaim: true'), 'clientsClaim: true must be removed for prompted updates');
  assert.ok(!cfg.includes('skipWaiting: true'), 'skipWaiting: true must be removed for prompted updates');
});

await test('vite.config.js defines runtime caching rules for lazy JS/CSS chunks, Lottie JSON, and optional fonts', () => {
  const cfg = fs.readFileSync('vite.config.js', 'utf8');
  assert.ok(cfg.includes("cacheName: 'lh-app-chunks'"), 'missing lh-app-chunks runtime cache');
  assert.ok(cfg.includes("handler: 'CacheFirst'"), 'missing CacheFirst handler for chunks');
  assert.ok(cfg.includes('/\\/assets\\/[^/]+\\.(?:js|css)$/i.test(url.pathname)'), 'missing same-origin assets JS/CSS matcher');
  assert.ok(cfg.includes("cacheName: 'lh-lottie'"), 'missing lh-lottie runtime cache');
  assert.ok(cfg.includes("handler: 'StaleWhileRevalidate'"), 'missing StaleWhileRevalidate handler for Lottie');
  assert.ok(cfg.includes('/\\/lottie\\/[^/]+\\.json$/i.test(url.pathname)'), 'missing same-origin lottie JSON matcher');
  assert.ok(cfg.includes("cacheName: 'lh-fonts'"), 'missing lh-fonts runtime cache');
});

await test('registerServiceWorker.js defers registration until after load and browser idle', () => {
  const reg = fs.readFileSync('src/pwa/registerServiceWorker.js', 'utf8');
  assert.ok(reg.includes("document.readyState === 'complete'"), 'checks document.readyState === complete');
  assert.ok(reg.includes("window.addEventListener('load'"), 'waits for window load event');
  assert.ok(reg.includes('requestIdleCallback'), 'defers into requestIdleCallback when available');
  assert.ok(reg.includes('setTimeout'), 'falls back to setTimeout when requestIdleCallback is unavailable');
});

await test('CLAUDE.md documents app-shell precaching and runtime caching for lazy chunks and Lottie', () => {
  const doc = fs.readFileSync('CLAUDE.md', 'utf8').replace(/\s+/g, ' ');
  assert.ok(doc.includes('lazy JS/CSS chunks'), 'CLAUDE.md mentions lazy JS/CSS chunks');
  assert.ok(doc.includes('Lottie'), 'CLAUDE.md mentions Lottie animations');
  assert.ok(doc.includes('runtime-cached on first use'), 'CLAUDE.md documents runtime caching on first use');
});

await test('dist/sw.js (when built) precaches <= 10 shell entries with zero lazy/heavy/Lottie/font chunks', () => {
  if (!fs.existsSync('dist/sw.js')) {
    console.log('     (skipped: dist/sw.js not built yet)');
    return;
  }
  const sw = fs.readFileSync('dist/sw.js', 'utf8');
  const urls = [...sw.matchAll(/url:"([^"]+)"/g)].map(m => m[1]);
  assert.ok(urls.length > 0 && urls.length <= 10, `expected 1..10 precache entries, got ${urls.length}: ${urls.join(', ')}`);
  const forbidden = [
    /BattleView/i,
    /ParentPortalView/i,
    /WorldAdventureMapView/i,
    /BedtimeStoryView/i,
    /StoryLibraryView/i,
    /runtime-/i,
    /echarts/i,
    /charts-/i,
    /model-viewer/i,
    /heroAvatarMaker/i,
    /lottie/i,
    /\.woff2$/i,
    /icon-512\.png/i,
    /voice-lab\.html/i,
    /404\.html/i
  ];
  for (const url of urls) {
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(url), `forbidden entry precached: ${url}`);
    }
  }
  assert.ok(sw.includes('lh-app-chunks'), 'dist/sw.js missing lh-app-chunks runtime route');
  assert.ok(sw.includes('lh-lottie'), 'dist/sw.js missing lh-lottie runtime route');
  assert.ok(sw.includes('lh-fonts'), 'dist/sw.js missing lh-fonts runtime route');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
