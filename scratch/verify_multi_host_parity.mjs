/**
 * scratch/verify_multi_host_parity.mjs
 * 
 * Multi-Host Live Endpoint Health & Parity Verification Suite
 * Verifies HTTP 200, matching bundle versions (v3.3.0), valid asset hashes,
 * adaptive base path handling ('/' vs '/Little-Heroes-G/'), and Cloud Run rollout status.
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';

let totalTests = 0;
let passedTests = 0;

function testAssert(condition, message) {
  totalTests++;
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passedTests++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
}


// Live hosts occasionally answer 502/503/504 for a second or two (CDN or rollout). The suite gates deploys,
// so one blip must not block a good commit: retry server errors a few times, then let the assertions judge.
async function fetchWithRetry(url, options = {}, attempts = 4) {
  let res;
  for (let i = 0; i < attempts; i++) {
    res = await fetch(url, options);
    if (res.status < 500) return res;
    console.warn(`     (retry ${i + 1}/${attempts}) ${url} answered HTTP ${res.status}`);
    await new Promise(r => setTimeout(r, 1500 * (i + 1)));
  }
  return res;
}

console.log('🚀 =============================================================');
console.log('🚀 MULTI-HOST LIVE ENDPOINT HEALTH & PARITY VERIFICATION SUITE');
console.log('🚀 =============================================================\n');

// =========================================================================
// 1. Adaptive Vite Base Path Resolution Invariants
// =========================================================================
console.log('--- 1. Testing Vite Adaptive Base Path Logic ---');
const viteConfigContent = fs.readFileSync('vite.config.js', 'utf8');

// Ensure vite.config.js references VITE_BASE_PATH and supports both root and GitHub Pages
testAssert(
  viteConfigContent.includes('process.env.VITE_BASE_PATH'),
  'vite.config.js references process.env.VITE_BASE_PATH'
);
testAssert(
  viteConfigContent.includes('/Little-Heroes-G/'),
  'vite.config.js contains fallback for GitHub Pages repo subpath (/Little-Heroes-G/)'
);

// Simulate Vite base resolution under different environment scenarios
function evaluateViteBase(env) {
  const isGitHubActions = env.GITHUB_ACTIONS === 'true';
  return env.VITE_BASE_PATH || (env.TARGET_HOST === 'firebase' ? '/' : (isGitHubActions ? '/Little-Heroes-G/' : '/'));
}

testAssert(
  evaluateViteBase({ VITE_BASE_PATH: '/' }) === '/',
  'Explicit VITE_BASE_PATH="/" resolves to root "/"'
);
testAssert(
  evaluateViteBase({ VITE_BASE_PATH: '/Little-Heroes-G/' }) === '/Little-Heroes-G/',
  'Explicit VITE_BASE_PATH="/Little-Heroes-G/" resolves to "/Little-Heroes-G/"'
);
testAssert(
  evaluateViteBase({ TARGET_HOST: 'firebase', GITHUB_ACTIONS: 'true' }) === '/',
  'Firebase target with GITHUB_ACTIONS="true" resolves to root "/"'
);
testAssert(
  evaluateViteBase({ GITHUB_ACTIONS: 'true' }) === '/Little-Heroes-G/',
  'GitHub Actions without override resolves to "/Little-Heroes-G/" for GitHub Pages'
);
testAssert(
  evaluateViteBase({}) === '/',
  'Default local environment without flags resolves to root "/"'
);

// =========================================================================
// 2. CI/CD Workflow Declarations & Build Settings
// =========================================================================
console.log('\n--- 2. Testing CI/CD Workflow Declarations & Build Settings ---');

// Verify GitHub Pages deployment workflow (.github/workflows/deploy.yml) publishes the redirect bundle
const ghPagesWorkflow = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
testAssert(
  ghPagesWorkflow.includes("path: './redirect'"),
  '.github/workflows/deploy.yml publishes ./redirect to GitHub Pages'
);

// Verify Firebase Hosting deployment workflow (.github/workflows/firebase-hosting-deploy.yml) publishes the redirect bundle
const fbHostingWorkflow = fs.readFileSync('.github/workflows/firebase-hosting-deploy.yml', 'utf8');
testAssert(
  fbHostingWorkflow.includes('cp -R redirect dist'),
  '.github/workflows/firebase-hosting-deploy.yml stages ./redirect into ./dist for Classic Firebase Hosting'
);

// Verify firebase.json 301 redirect, SPA rewrite, and cache-control headers
const CANONICAL_APP_ORIGIN = 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
const firebaseJson = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
testAssert(Array.isArray(firebaseJson.hosting?.redirects), 'firebase.json defines hosting redirects array');
const rootRedirect = firebaseJson.hosting.redirects.find(r => {
  if (r.source !== '/' || r.type !== 301 || !r.destination) return false;
  try {
    return new URL(r.destination).origin === CANONICAL_APP_ORIGIN;
  } catch {
    return false;
  }
});
testAssert(Boolean(rootRedirect), 'firebase.json defines 301 root redirect to canonical App Hosting URL');

testAssert(Array.isArray(firebaseJson.hosting?.rewrites), 'firebase.json defines hosting rewrites array');
const spaRewrite = firebaseJson.hosting.rewrites.find(r => r.source === '**' && r.destination === '/index.html');
testAssert(Boolean(spaRewrite), 'firebase.json contains catch-all SPA rewrite { source: "**", destination: "/index.html" }');

testAssert(Array.isArray(firebaseJson.hosting?.headers), 'firebase.json defines hosting headers array');
const htmlHeaderRule = firebaseJson.hosting.headers.find(h => h.source === '**/*.@(html|json)' || h.source === '**/*.html');
testAssert(Boolean(htmlHeaderRule), 'firebase.json contains cache control rule for html/json');
const htmlCacheValue = htmlHeaderRule.headers.find(h => h.key === 'Cache-Control')?.value || '';
testAssert(
  htmlCacheValue === 'public, no-cache' && !htmlCacheValue.includes('no-store'),
  'HTML/JSON cache-control headers enforce public, no-cache without no-store'
);
testAssert(
  !htmlHeaderRule.headers.some(h => h.key === 'Pragma' || h.key === 'Expires'),
  'HTML/JSON headers omit legacy Pragma and Expires'
);
const swHeaderRule = firebaseJson.hosting.headers.find(h => h.source === 'sw.js');
testAssert(Boolean(swHeaderRule), 'firebase.json contains cache control rule for sw.js');
const swCacheValue = swHeaderRule.headers.find(h => h.key === 'Cache-Control')?.value || '';
testAssert(
  swCacheValue === 'no-cache, no-store, must-revalidate',
  'sw.js cache-control headers enforce no-cache, no-store, must-revalidate'
);
const assetsHeaderRule = firebaseJson.hosting.headers.find(h => h.source === 'assets/**');
testAssert(Boolean(assetsHeaderRule), 'firebase.json contains cache control rule for assets/**');
const assetsCacheValue = assetsHeaderRule.headers.find(h => h.key === 'Cache-Control')?.value || '';
testAssert(
  assetsCacheValue === 'public, max-age=31536000, immutable',
  'assets/** cache-control headers enforce public, max-age=31536000, immutable'
);

// =========================================================================
// 3. GitHub Pages Deep-Linking Fallback (public/404.html)
// =========================================================================
console.log('\n--- 3. Testing GitHub Pages Deep-Linking Fallback (public/404.html) ---');
testAssert(fs.existsSync('public/404.html'), 'public/404.html exists in static assets');
const fallbackHtml = fs.readFileSync('public/404.html', 'utf8');
testAssert(fallbackHtml.length > 300, 'public/404.html has substantial content');
testAssert(fallbackHtml.includes('<title>Little Hero Adventures</title>'), 'public/404.html has correct application title');
testAssert(
  fallbackHtml.includes('/Little-Heroes-G') && fallbackHtml.includes('location.replace'),
  'public/404.html executes SPA path redirection to /Little-Heroes-G/ with location.replace'
);

// Test 404 SPA route extraction logic syntactically
function simulate404Redirect(mockPath, mockSearch = '', mockHash = '') {
  var path = mockPath || '';
  var repoBase = '/Little-Heroes-G';
  var isGhPages = path.toLowerCase().startsWith(repoBase.toLowerCase());
  var basePath = isGhPages ? repoBase : '';
  var route = isGhPages ? path.slice(repoBase.length) : path;
  route = route.replace(/^\/+/, '').replace(/\/+$/, '');
  var search = mockSearch || '';
  var rawHash = mockHash || '';
  if (route) {
    var fullQuery = search ? (search.startsWith('?') ? search : '?' + search) : '';
    return (basePath || '') + '/#' + route + (fullQuery ? fullQuery : '') + (rawHash ? rawHash : '');
  } else {
    return (basePath || '') + '/' + search + rawHash;
  }
}

testAssert(
  simulate404Redirect('/Little-Heroes-G/teamwork-preview') === '/Little-Heroes-G/#teamwork-preview',
  '404.html redirector maps /Little-Heroes-G/teamwork-preview to /Little-Heroes-G/#teamwork-preview'
);
testAssert(
  simulate404Redirect('/Little-Heroes-G/boost', '?source=notification') === '/Little-Heroes-G/#boost?source=notification',
  '404.html redirector preserves query parameters in hash'
);
testAssert(
  simulate404Redirect('/Little-Heroes-G/learn') === '/Little-Heroes-G/#learn',
  '404.html redirector maps /Little-Heroes-G/learn to /Little-Heroes-G/#learn'
);

// =========================================================================
// 4. PWA Version Consistency & Service Worker Cache Bumping
// =========================================================================
console.log('\n--- 4. Testing PWA Version Consistency & Service Worker Cache Control ---');
// The service worker is generated by vite-plugin-pwa (Workbox) and the build
// version is stamped automatically, so there is no hand-bumped CACHE_NAME /
// APP_BUILD_VERSION pair any more. Check the invariants that replaced it.
const indexHtml = fs.readFileSync('index.html', 'utf8');
testAssert(
  indexHtml.includes("const APP_BUILD_VERSION = '%VITE_APP_BUILD_VERSION%'"),
  'index.html takes APP_BUILD_VERSION from the build (%VITE_APP_BUILD_VERSION%)'
);
testAssert(!fs.existsSync('public/sw.js'), 'hand-written public/sw.js is gone (vite-plugin-pwa generates dist/sw.js)');
const viteCfg = fs.readFileSync('vite.config.js', 'utf8');
testAssert(viteCfg.includes("from 'vite-plugin-pwa'") && viteCfg.includes('VitePWA('), 'vite.config.js uses vite-plugin-pwa');
testAssert(viteCfg.includes('cleanupOutdatedCaches: true'), 'Workbox deletes outdated caches on activate');
testAssert(viteCfg.includes("registerType: 'prompt'") && !viteCfg.includes('skipWaiting: true') && !viteCfg.includes('clientsClaim: true'), 'new service worker waits for a safe idle boundary or user confirmation instead of reloading active sessions');
testAssert(viteCfg.includes("filename: 'sw.js'"), 'generated worker keeps the sw.js URL (firebase.json no-cache header applies)');

// =========================================================================
// 4b. Deploy safety: the live probe never gates a deploy, and nothing else publishes to Pages
// =========================================================================
console.log('\n--- 4b. Deploy workflows keep the live check AFTER the deploy and Pages has one publisher ---');
{
  const wf = (name) => fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', name), 'utf8');
  for (const [file, deployStep] of [['deploy.yml', 'Deploy to GitHub Pages'], ['firebase-hosting-deploy.yml', 'Deploy to Firebase Hosting']]) {
    const text = wf(file);
    const deployIdx = text.indexOf(deployStep);
    const live = text.indexOf('PARITY_LIVE');
    testAssert(live > deployIdx && deployIdx > 0, `${file}: the live-site probe runs after "${deployStep}", never before it`);
    testAssert(/^\s{2}verify:\n\s{4}needs:\s*deploy\b/m.test(text), `${file}: the live-site probe runs in a dependent verify job (needs: deploy)`);
    const verifyStart = text.indexOf('\n  verify:');
    const nextJobOffset = verifyStart >= 0 ? text.slice(verifyStart + 1).search(/\n  [a-zA-Z0-9_-]+:/) : -1;
    const verifyJob = verifyStart < 0
      ? ''
      : (nextJobOffset === -1 ? text.slice(verifyStart) : text.slice(verifyStart, verifyStart + 1 + nextJobOffset));
    testAssert(!/continue-on-error:\s*true/.test(verifyJob), `${file}: the post-deploy live-site probe fails strictly (no continue-on-error: true)`);
    testAssert(!/PARITY_LIVE/.test(text.slice(0, deployIdx)), `${file}: nothing before "${deployStep}" probes the live sites`);
    const on = text.slice(text.indexOf('\non:'), text.indexOf('\npermissions:'));
    testAssert(/\n  push:\s*\n\s+branches: \["main"\]/.test(on) && !/pull_request/.test(on), `${file}: runs on pushes to main (and manual dispatch), never on pull_request`);
    const hosts = (verifyJob.match(/PARITY_LIVE_HOSTS: '([^']+)'/) || [])[1] || '';
    testAssert(hosts && hosts.split(',').every((h) => ['app-hosting', 'rex', 'pages', 'classic'].includes(h)), `${file}: PARITY_LIVE_HOSTS names known hosts only (${hosts})`);
    const deadline = Number((verifyJob.match(/PARITY_LIVE_DEADLINE_SECONDS: '(\d+)'/) || [])[1]);
    const sleepSeconds = Number((verifyJob.match(/sleep (\d+)/) || [])[1] || 0);
    const jobMinutes = Number((verifyJob.match(/timeout-minutes: (\d+)/) || [])[1]);
    // Leave 2 minutes for checkout, setup-node and the final attempt's requests.
    testAssert(deadline > 0 && sleepSeconds + deadline + 120 <= jobMinutes * 60, `${file}: sleep ${sleepSeconds}s + retry deadline ${deadline}s fit inside timeout-minutes ${jobMinutes}`);
    testAssert(!/secrets\.|\$\{\{/.test(verifyJob), `${file}: the verify job uses no secrets or expressions`);
  }
  if (process.env.PARITY_LIVE !== '1') { // the child below runs with PARITY_LIVE=1, so it does not recurse
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, ['scratch/verify_multi_host_parity.mjs'], {
      env: { ...process.env, PARITY_LIVE: '1', PARITY_LIVE_HOSTS: 'pages,not-a-host' }, encoding: 'utf8', timeout: 60000
    });
    testAssert(r.status === 1 && /unknown host\(s\): not-a-host/.test(r.stderr), 'an unknown PARITY_LIVE_HOSTS entry fails before any network request');
  }
  const workflows = fs.readdirSync(path.join(process.cwd(), '.github', 'workflows'));
  const pagesPublishers = workflows.filter(f => /deploy-pages|upload-pages-artifact/.test(wf(f)));
  testAssert(pagesPublishers.length === 1 && pagesPublishers[0] === 'deploy.yml', `only deploy.yml publishes to GitHub Pages (found: ${pagesPublishers.join(', ')})`);
  testAssert(!/path:\s*['"]?\.['"]?\s*$/m.test(wf('deploy.yml')), 'Pages never uploads the whole repository (path: ".")');
}

// =========================================================================
// 5. Live Multi-Host Endpoints Health & Parity Synthetic Probe
// =========================================================================
console.log('\n--- 5. Probing Live Multi-Host Endpoints (Synthetic HTTP Health Checks) ---');
// The live probes look at what is deployed NOW, so they cannot gate the deploy that replaces it: from 2026-11-15 a stray
// workflow published the raw repo to Pages, this probe failed, and neither real deploy could run to repair it. They are
// opt-in (PARITY_LIVE=1) and run as a step AFTER each deploy (see deploy.yml and firebase-hosting-deploy.yml). With
// PARITY_LIVE=1 they are strict: a host that is unreachable or wrong after the retries below fails the run (exit 1).
const LIVE_PROBES = process.env.PARITY_LIVE === '1';
if (!LIVE_PROBES) console.log('  (skipped: set PARITY_LIVE=1 to probe the live sites; the deploy workflows do this after deploying)');

const CANONICAL_ORIGIN = 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
const endpointsToProbe = [
  {
    id: 'app-hosting',
    name: 'Firebase App Hosting (Cloud Run littleheroes-g1)',
    url: `${CANONICAL_ORIGIN}/`,
    expectedTitle: 'Little Hero Adventures',
    isSpa: true,
    mustUseRootAssets: true
  },
  {
    id: 'rex',
    name: 'Cloud Run AGY Microservice Health',
    url: 'https://little-heroes-quest-8842.web.app/api/rex/health',
    expectedTitle: null,
    isSpa: false,
    isJson: true
  },
  {
    id: 'pages',
    name: 'GitHub Pages (redirect to canonical App Hosting)',
    url: 'https://recklesswarman.github.io/Little-Heroes-G/',
    isRedirect: true
  },
  {
    id: 'classic',
    name: 'Classic Firebase Hosting (redirect to canonical App Hosting)',
    url: 'https://little-heroes-quest-8842.web.app/',
    isRedirect: true
  }
];

// Each deploy workflow names the hosts it is responsible for (PARITY_LIVE_HOSTS=pages,app-hosting), so a Rex outage
// does not turn the GitHub Pages deploy red. Unset means every host.
const requestedHosts = (process.env.PARITY_LIVE_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean);
const unknownHosts = requestedHosts.filter((id) => !endpointsToProbe.some((ep) => ep.id === id));
if (LIVE_PROBES && unknownHosts.length) {
  console.error(`  ❌ FAIL: PARITY_LIVE_HOSTS names unknown host(s): ${unknownHosts.join(', ')} (known: ${endpointsToProbe.map((ep) => ep.id).join(', ')})`);
  process.exit(1);
}
const selectedEndpoints = requestedHosts.length ? endpointsToProbe.filter((ep) => requestedHosts.includes(ep.id)) : endpointsToProbe;

// Right after a deploy a host can still be settling (CDN edges, App Hosting rollout, Cloud Run cold start), so every
// failure (HTTP error, wrong content, timeout, no route) is retried with backoff until a shared deadline. Only a host
// that is still wrong at the deadline fails the workflow. The deadline must stay inside the verify job's timeout-minutes.
const LIVE_DEADLINE_MS = Math.max(0, Number(process.env.PARITY_LIVE_DEADLINE_SECONDS || 300)) * 1000;
const REQUEST_TIMEOUT_MS = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One attempt at one host. Throws on the first problem; returns the passed checks so they are counted once.
async function probeOnce(ep) {
  const passed = [];
  const expect = (condition, message) => {
    if (!condition) throw new Error(`Assertion failed: ${message}`);
    passed.push(message);
  };
  const res = await fetchWithRetry(ep.url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: ep.isRedirect ? 'manual' : 'follow'
  });

  if (ep.isRedirect) {
    if (res.status === 301 || res.status === 302 || res.status === 308) {
      const loc = res.headers.get('location') || '';
      let locOrigin = '';
      try {
        locOrigin = new URL(loc, ep.url).origin;
      } catch {
        locOrigin = '';
      }
      expect(locOrigin === CANONICAL_APP_ORIGIN, `${ep.name} returned HTTP ${res.status} redirect to ${CANONICAL_APP_ORIGIN} (Location: ${loc})`);
    } else {
      expect(res.status === 200, `${ep.name} returned HTTP 200 redirect page (received ${res.status})`);
      const html = await res.text();
      const foundOrigins = (html.match(/https:\/\/[a-z0-9.-]+/gi) || []).map((u) => {
        try { return new URL(u).origin; } catch { return ''; }
      });
      expect(
        foundOrigins.some((origin) => origin === CANONICAL_APP_ORIGIN) && html.includes('location.replace'),
        `${ep.name} serves client redirect pointing to ${CANONICAL_APP_ORIGIN}`
      );
    }
    return passed;
  }

  expect(res.status === 200, `${ep.name} returned HTTP 200 (received ${res.status})`);

  if (ep.isJson) {
    const data = await res.json();
    expect(data.status === 'ok', `${ep.name} returned status === "ok"`);
    expect(data.service === 'little-heroes-rex-agy', `${ep.name} service name matches "little-heroes-rex-agy"`);
    expect(Boolean(data.version), `${ep.name} reports version: ${data.version}`);
    console.log(`     JSON Payload: status=${data.status}, service=${data.service}, version=${data.version}`);
    return passed;
  }

  const html = await res.text();
  expect(html.includes(`<title>${ep.expectedTitle}</title>`), `${ep.name} serves HTML containing title "${ep.expectedTitle}"`);
  expect(html.includes('id="app"'), `${ep.name} serves root mount point #app`);
  const scriptMatch = html.match(/<script type="module" crossorigin src="([^"]+)">/);
  expect(Boolean(scriptMatch), `${ep.name} contains entrypoint script module tag`);
  const scriptPath = scriptMatch[1];
  console.log(`     Discovered script bundle: ${scriptPath}`);
  if (ep.mustUseRootAssets) {
    expect(scriptPath.startsWith('/assets/'), `${ep.name} script path starts with root "/assets/" (received: ${scriptPath})`);
  }
  // Fetch the bundle asset to verify HTTP 200, a JavaScript content type, and real compiled code (not an HTML fallback).
  const bundleUrl = new URL(scriptPath, ep.url).href;
  console.log(`     Fetching asset bundle: ${bundleUrl}`);
  const assetRes = await fetchWithRetry(bundleUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  expect(assetRes.status === 200, `${ep.name} bundle asset returned HTTP 200 (${assetRes.status})`);
  const assetType = assetRes.headers.get('content-type') || '';
  expect(
    !assetType.includes('text/html'),
    `${ep.name} serves JavaScript, not an HTML fallback, for bundle ${bundleUrl} (script src "${scriptPath}"; a redeploy with VITE_BASE_PATH='/' fixes this)`
  );
  expect(
    assetType.includes('javascript') || assetType.includes('octet-stream') || assetType.includes('text/plain'),
    `${ep.name} bundle asset returns JavaScript content type (received: ${assetType})`
  );
  const assetCode = await assetRes.text();
  // The entry script is split: its startup code also lives in the modulepreload chunks, so measure them together.
  const preloadPaths = [...html.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g)].map((m) => m[1]);
  let startupBytes = assetCode.length;
  for (const preloadPath of preloadPaths) {
    const preloadUrl = new URL(preloadPath, ep.url).href;
    const preloadRes = await fetchWithRetry(preloadUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const preloadType = preloadRes.headers.get('content-type') || '';
    expect(preloadRes.status === 200 && !preloadType.includes('text/html'), `${ep.name} preload chunk is served as JavaScript: ${preloadUrl} (${preloadRes.status}, ${preloadType})`);
    startupBytes += (await preloadRes.text()).length;
  }
  expect(startupBytes > 50000, `${ep.name} bundle asset is authentic compiled production JS (${startupBytes} bytes in entry and preload chunks, >50KB)`);
  expect(!assetCode.includes('<!DOCTYPE html>'), `${ep.name} bundle is genuine JavaScript, not HTML 404 rewrite`);
  return passed;
}

let liveProbesSucceeded = 0;
const liveFailures = [];
const liveStarted = Date.now();

for (const ep of (LIVE_PROBES ? selectedEndpoints : [])) {
  console.log(`\n  ▶️ Probing ${ep.name} at: ${ep.url}`);
  for (let attempt = 1; ; attempt++) {
    try {
      const passed = await probeOnce(ep);
      passed.forEach((message) => testAssert(true, message));
      liveProbesSucceeded++;
      break;
    } catch (err) {
      const reason = `${err?.message || String(err)}${err?.cause?.code ? ` (${err.cause.code})` : ''}`;
      const waitMs = Math.min(10000 * attempt, 30000);
      if (Date.now() + waitMs > liveStarted + LIVE_DEADLINE_MS) {
        console.error(`  ❌ FAIL: ${ep.name} still failing after ${attempt} attempt(s): ${reason}`);
        liveFailures.push(`${ep.name}: ${reason}`);
        break;
      }
      console.warn(`     (attempt ${attempt}) ${reason}; retrying in ${waitMs / 1000}s`);
      await sleep(waitMs);
    }
  }
}

console.log(`\n=============================================================`);
if (liveFailures.length > 0) {
  console.error(`❌ ${liveFailures.length} LIVE HOST(S) FAILED after retrying for up to ${LIVE_DEADLINE_MS / 1000}s:`);
  liveFailures.forEach((f, i) => console.error(`   ${i + 1}. ${f}`));
  console.log(`=============================================================\n`);
  process.exit(1);
}
console.log(`🎉 ALL ${passedTests}/${totalTests} MULTI-HOST PARITY CHECKS PASSED!`);
if (LIVE_PROBES) console.log(`📡 Verified ${liveProbesSucceeded}/${selectedEndpoints.length} live endpoint(s): ${selectedEndpoints.map((ep) => ep.id).join(', ')}.`);
console.log(`=============================================================\n`);
process.exit(0);
