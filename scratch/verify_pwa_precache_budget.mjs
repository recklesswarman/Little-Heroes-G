// Verifies that the Workbox service worker precaches only the core entry app shell
// (within the file-count and byte budget) and runtime-caches lazy chunks & Lottie JSONs.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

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

function extractLocalIndexAssets(indexHtml) {
  const urls = new Set();
  const normalize = (raw) => {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || /^(?:https?:)?\/\//i.test(trimmed) || trimmed.startsWith('data:')) return null;
    let clean = trimmed.split(/[?#]/)[0];
    // Strip optional GitHub Pages base prefix if built with GITHUB_ACTIONS=true
    clean = clean.replace(/^\/Little-Heroes-G\//, '');
    return clean.replace(/^\.\//, '').replace(/^\/+/, '') || null;
  };

  for (const m of indexHtml.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    const u = normalize(m[1]);
    if (u) urls.add(u);
  }
  for (const m of indexHtml.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1]?.toLowerCase().split(/\s+/) || [];
    if (!rel.includes('modulepreload') && !rel.includes('stylesheet')) continue;
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const u = normalize(href);
    if (u) urls.add(u);
  }
  return urls;
}

function parsePrecacheEntries(swSource) {
  const match = swSource.match(/precacheAndRoute\(\s*(\[[\s\S]*?\])\s*,/);
  assert.ok(match, 'dist/sw.js contains a Workbox precacheAndRoute([...]) manifest');
  const entries = [];
  for (const m of match[1].matchAll(/url:\s*"([^"]+)"/g)) {
    entries.push(m[1]);
  }
  return entries;
}

console.log('\n--- PWA precache app-shell budget ---');

await test('vite.config.js configures app-shell manifestTransforms, 3 MiB limit, and lazy runtime caches', () => {
  const cfg = readFileSync('vite.config.js', 'utf8');
  assert.ok(cfg.includes('manifestTransforms:'), 'manifestTransforms configured');
  assert.ok(cfg.includes('maximumFileSizeToCacheInBytes: 3 * 1024 * 1024'), '3 MiB precache file limit');
  assert.ok(cfg.includes("cacheName: 'lh-lazy-chunks'"), 'lh-lazy-chunks runtime cache configured');
  assert.ok(cfg.includes("cacheName: 'lh-lottie'"), 'lh-lottie runtime cache configured');
  const globLine = cfg.match(/globPatterns:\s*\[[^\]]*\]/)?.[0] || '';
  assert.ok(!globLine.includes('lottie/*.json'), 'lottie/*.json removed from globPatterns');
  assert.ok(!globLine.includes('icon-*.png'), 'icon-*.png narrowed to icon-192.png');
});

await test('registerServiceWorker defers registration until after window load', () => {
  const reg = readFileSync('src/pwa/registerServiceWorker.js', 'utf8');
  assert.ok(reg.includes('immediate: false'), 'registerSW uses immediate: false');
  assert.ok(!reg.includes('immediate: true'), 'registerSW no longer uses immediate: true');
  assert.ok(reg.includes("addEventListener('load'"), 'defers registration until window load');
  assert.ok(reg.includes('deleteLegacyCaches()'), 'preserves legacy cache cleanup');
  assert.ok(reg.includes('registration.update()'), 'preserves hourly update check');
});

if (!existsSync('dist/sw.js') || !existsSync('dist/index.html')) {
  console.log('  ℹ️  dist/sw.js not found; running npm run build...');
  execSync('npm run build', { stdio: 'inherit' });
}

await test('dist/sw.js precaches only the core entry shell within file and byte budgets', () => {
  const sw = readFileSync('dist/sw.js', 'utf8');
  const indexHtml = readFileSync('dist/index.html', 'utf8');
  const entries = parsePrecacheEntries(sw);
  const entrySet = new Set(entries);

  assert.ok(entries.length >= 5 && entries.length <= 12, `expected <= 12 precached files, got ${entries.length}: ${entries.join(', ')}`);

  let totalBytes = 0;
  for (const url of entries) {
    const filePath = path.join('dist', url);
    assert.ok(existsSync(filePath), `precached file exists in dist/: ${url}`);
    totalBytes += statSync(filePath).size;
  }
  const totalKiB = totalBytes / 1024;
  assert.ok(totalKiB <= 2600, `expected precache <= 2600 KiB, got ${totalKiB.toFixed(2)} KiB`);

  // Every <script>, <link rel="modulepreload">, and <link rel="stylesheet"> in dist/index.html must be precached.
  const indexAssets = extractLocalIndexAssets(indexHtml);
  assert.ok(indexAssets.size >= 2, `expected entry assets in dist/index.html, found ${indexAssets.size}`);
  for (const asset of indexAssets) {
    assert.ok(entrySet.has(asset), `dist/index.html asset missing from precache: ${asset}`);
  }

  // Required core shell static files and Andika fonts.
  for (const required of ['index.html', 'manifest.json', 'icon-192.png']) {
    assert.ok(entrySet.has(required), `core shell file missing from precache: ${required}`);
  }
  assert.ok(entries.some((u) => /^assets\/andika-[^/]+\.woff2$/i.test(u)), 'Andika woff2 font(s) precached');

  // Disallowed lazy chunks, 3D runtimes, secondary HTML/media, and voice-lab assets.
  const forbiddenPatterns = [
    [/View-[A-Za-z0-9_-]+\.js$/, 'lazy view chunk'],
    [/model-viewer/i, 'model-viewer 3D runtime'],
    [/^assets\/runtime-/i, 'Spline 3D runtime chunk'],
    [/voice-?lab/i, 'voice-lab asset'],
    [/^lottie\/.+\.json$/i, 'Lottie JSON'],
    [/^icon-512\.png$/i, 'icon-512.png'],
    [/^404\.html$/i, '404.html']
  ];
  for (const url of entries) {
    for (const [pattern, label] of forbiddenPatterns) {
      assert.ok(!pattern.test(url), `disallowed ${label} found in precache: ${url}`);
    }
  }

  // Runtime caching routes and navigation fallback denylist preserved in generated sw.js.
  for (const cacheName of [
    'lh-lazy-chunks',
    'lh-lottie',
    'lh-media',
    'lh-spline',
    'lh-storyweaver-covers',
    'lh-storyweaver-api',
    'lh-google-fonts'
  ]) {
    assert.ok(sw.includes(`cacheName:"${cacheName}"`), `dist/sw.js includes runtime cache ${cacheName}`);
  }
  assert.ok(sw.includes('voice-lab\\.html'), 'dist/sw.js preserves /voice-lab.html navigateFallbackDenylist');

  console.log(`     (${entries.length} precached files, ${totalKiB.toFixed(2)} KiB)`);
});

if (failures) {
  console.error(`\n❌ ${failures} PWA precache budget check(s) failed`);
  process.exit(1);
}
console.log('\n✅ PWA precache budget checks passed');
process.exit(0);
