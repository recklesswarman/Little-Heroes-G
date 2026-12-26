/**
 * scratch/verify_bundle_budget.mjs
 *
 * Verifies the two-stage bootstrap bundle budget and code-splitting invariants:
 * 1. Production Vite build emits a main entry chunk (dist/assets/index-*.js) <= 200 kB gzip.
 * 2. Static bundle analysis confirms firebase/firestore, re2js, firebase/storage,
 *    firebase/functions, geminiLiveService, rexCompanionEngine, firebaseAILogicService,
 *    and closed modal chunks do NOT appear in the main entry chunk.
 * 3. Deferred Firebase SDKs are split into independently cacheable chunks via manualChunks.
 * 4. Lazy getters (getFirebaseStorage, getFirebaseFunctions), cloudBootstrap, modalRegistry,
 *    OAuth redirect pending check, vite:preloadError recovery, and window proxies remain intact.
 */

import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { formatBytes, inspectDist, loadBudgetConfig } from '../scripts/check-bundle-budgets.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_ASSETS = path.join(DIST_DIR, 'assets');
const BUDGETS = loadBudgetConfig(path.join(ROOT, 'bundle-budgets.json'));
// Before scoping @source to startup files, index-*.css was 321.9 KiB raw (~42 KiB gzip).
// Scoped to index.html + shell + DashboardView it is ~15 KiB gzip; 20 KiB leaves headroom
// while catching any regression back to broad @source '../' scanning.
const MAX_ENTRY_CSS_GZIP_KB = 20;

let passed = 0;
let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function findEntryChunk() {
  if (!existsSync(DIST_ASSETS)) return null;
  const files = readdirSync(DIST_ASSETS).filter((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
  if (!files.length) return null;
  // Pick the newest index-*.js chunk
  files.sort((a, b) => statSync(path.join(DIST_ASSETS, b)).mtimeMs - statSync(path.join(DIST_ASSETS, a)).mtimeMs);
  return path.join(DIST_ASSETS, files[0]);
}

function findEntryCss() {
  if (!existsSync(DIST_ASSETS)) return null;
  const files = readdirSync(DIST_ASSETS).filter((f) => /^index-[A-Za-z0-9_-]+\.css$/.test(f));
  if (!files.length) return null;
  files.sort((a, b) => statSync(path.join(DIST_ASSETS, b)).mtimeMs - statSync(path.join(DIST_ASSETS, a)).mtimeMs);
  return path.join(DIST_ASSETS, files[0]);
}

function isDistFresh(entryPath) {
  if (!entryPath || !existsSync(entryPath) || !existsSync(path.join(ROOT, 'dist', 'index.html'))) return false;
  const builtAt = statSync(entryPath).mtimeMs;
  const watchFiles = [
    'src/main.js',
    'src/state/store.js',
    'src/state/storeCatalogs.js',
    'src/state/petFallbacks.js',
    'src/data/petsCore.js',
    'src/state/customPets.js',
    'src/state/petProfileResolver.js',
    'src/state/catalogSerialization.js',
    'src/audio/soundFacade.js',
    'src/services/voiceFacade.js',
    'src/services/ledgerFacade.js',
    'src/config/firebase.js',
    'src/services/cloudBootstrap.js',
    'src/services/familyCalendarService.js',
    'src/components/modalRegistry.js',
    'src/components/TopHeader.js',
    'src/styles/index.css',
    'src/styles/theme.css',
    'src/views/DancePartyView.js',
    'src/arcade/arcadeManager.js',
    'src/arcade/arcadeMetadata.js',
    'src/arcade/ArcadeModal.js',
    'src/components/Dance3DViewer.js',
    'src/services/dance3DService.js',
    'vite.config.js',
    'bundle-budgets.json'
  ];
  return watchFiles.every((rel) => {
    const full = path.join(ROOT, rel);
    return !existsSync(full) || statSync(full).mtimeMs <= builtAt;
  });
}

let entryPath = findEntryChunk();
if (!isDistFresh(entryPath)) {
  console.log('🔨 Building production bundle to verify entry chunk budget...');
  execSync('npm run build', { cwd: ROOT, stdio: 'pipe' });
  entryPath = findEntryChunk();
}

const distMetrics = inspectDist(DIST_DIR);

await test(`main entry chunk is at or below entryJsMaxGzipBytes (${formatBytes(BUDGETS.entryJsMaxGzipBytes)})`, () => {
  assert.ok(entryPath && existsSync(entryPath), 'dist/assets/index-*.js must exist');
  const raw = readFileSync(entryPath);
  const gz = gzipSync(raw);
  console.log(`     Entry chunk: ${path.basename(entryPath)} (${formatBytes(raw.length)} raw, ${formatBytes(gz.length)} gzip)`);
  assert.ok(
    gz.length <= BUDGETS.entryJsMaxGzipBytes,
    `Main entry chunk ${formatBytes(gz.length)} (${gz.length} B) gzip exceeds entryJsMaxGzipBytes ${formatBytes(BUDGETS.entryJsMaxGzipBytes)} (${BUDGETS.entryJsMaxGzipBytes} B)`
  );
});

await test(`combined dist/index.html critical path is at or below criticalPathMaxGzipBytes (${formatBytes(BUDGETS.criticalPathMaxGzipBytes)})`, () => {
  console.log(`     Critical path (${distMetrics.criticalPathAssets.length} assets): ${formatBytes(distMetrics.criticalPathGzipBytes)} (${distMetrics.criticalPathGzipBytes} B) gzip`);
  assert.ok(
    distMetrics.criticalPathGzipBytes <= BUDGETS.criticalPathMaxGzipBytes,
    `Combined critical path ${formatBytes(distMetrics.criticalPathGzipBytes)} (${distMetrics.criticalPathGzipBytes} B) gzip exceeds criticalPathMaxGzipBytes ${formatBytes(BUDGETS.criticalPathMaxGzipBytes)} (${BUDGETS.criticalPathMaxGzipBytes} B)`
  );
});

await test(`LandingAuthModal static closure is at or below authModalClosureMaxGzipBytes (${formatBytes(BUDGETS.authModalClosureMaxGzipBytes)})`, () => {
  console.log(`     LandingAuthModal closure (${distMetrics.authModalClosureChunks.length} non-critical-path chunks): ${formatBytes(distMetrics.authModalClosureGzipBytes)} (${distMetrics.authModalClosureGzipBytes} B) gzip`);
  assert.ok(
    distMetrics.authModalClosureGzipBytes <= BUDGETS.authModalClosureMaxGzipBytes,
    `LandingAuthModal static closure ${formatBytes(distMetrics.authModalClosureGzipBytes)} (${distMetrics.authModalClosureGzipBytes} B) gzip exceeds authModalClosureMaxGzipBytes ${formatBytes(BUDGETS.authModalClosureMaxGzipBytes)} (${BUDGETS.authModalClosureMaxGzipBytes} B)`
  );
});

await test('deferred SDKs, AI services, five deferred subsystems, and closed modals are excluded from entry and modulepreload chunks', () => {
  const criticalJsRelPaths = [
    distMetrics.criticalPath.entryScript,
    ...distMetrics.criticalPath.modulepreloadScripts
  ];
  const bodySignatures = [
    ['firebase/firestore', /firestore\.googleapis\.com|@firebase\/firestore/],
    ['re2js', /\bRE2JS\b/],
    ['firebase/storage', /@firebase\/storage|firebasestorage\.googleapis\.com/],
    ['firebase/functions', /@firebase\/functions|cloudfunctions\.net|httpsCallableFromURL/],
    ['firebaseAILogicService', /Firebase AI Logic running in intelligent local offline mode/],
    ['ParentLockModal', /Oops! That button is just for grown-ups!/],
    ['HouseholdLinkModal', /household-modal-close/],
    ['ChorePhotoProofModal', /chore-photo-modal-root/],
    ['LandingAuthModal', /landing-google-signin-btn|landing-join-code-input/],
    ['GiftCrateModal', /floating-gift-crate-banner/],
    ['src/audio/sfx.js', /turbo_groove_track|starlight_serenade_track|synthLightSwitch/],
    ['src/services/voiceService.js', /lh_kokoro_audio_cache_v1|lh_voice_audio_cache_v2/],
    ['src/data/petsData.js', /Titanium Dino Boots|Sunrise Speed Mask|Sunplate Solar Armor/],
    ['src/data/digitalRewardsCatalog.js', /Cosmic Starlight Blaster|Plasma Hydra Blade|Sonic Foam Cannon/],
    ['src/services/ledgerStoreBridge.js', /\[ledgerBridge\] ledger call refused/],
    ['src/services/walletService.js', /\[walletService\] Firestore lazy load notice/],
    ['src/services/ledgerShadow.js', /projectHeroFromServer/],
    ['src/services/streamLifecycleMonitor.js', /classifyWsCloseCode|WATCHED_CHURN_STREAMS/],
    ['src/services/ledgerClient.js', /ledger_outbox_v1/],
    ['shared/petPersonas.js', /volcanic sprint ridge|sunlit meadow hollow|Enthusiastic cartoon dinosaur superhero companion/],
    ['shared/heroContextPayload.js', /timezoneOffsetMinutes\s*:|sanitizeTimezoneOffsetMinutes/]
  ];

  for (const relPath of criticalJsRelPaths) {
    const code = readFileSync(path.join(DIST_DIR, relPath), 'utf8');
    for (const [label, pattern] of bodySignatures) {
      assert.ok(!pattern.test(code), `${label} must not be bundled inside critical-path chunk ${relPath}`);
    }
  }
});

await test('deferred Firebase SDKs are not eagerly preloaded or statically imported by the entry chunk', () => {
  const indexHtmlPath = path.join(ROOT, 'dist', 'index.html');
  assert.ok(existsSync(indexHtmlPath), 'dist/index.html must exist');
  const html = readFileSync(indexHtmlPath, 'utf8');
  const eagerFirebasePreloads = [];
  for (const tagMatch of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    if (!/\brel=["']modulepreload["']/i.test(tag)) continue;
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (hrefMatch && /(?:^|\/)firebase-[^/"']+\.js(?:\?|$)/i.test(hrefMatch[1])) {
      eagerFirebasePreloads.push(hrefMatch[1]);
    }
  }
  assert.deepEqual(
    eagerFirebasePreloads,
    [],
    `dist/index.html must not modulepreload Firebase SDK chunks before paint: ${eagerFirebasePreloads.join(', ')}`
  );

  const entryCode = readFileSync(entryPath, 'utf8');
  const staticFirebaseImports = [
    ...entryCode.matchAll(/\bimport(?:\s*[\w*{][^;\n()]*?\s*from\s*|\s*)["'][^"']*firebase-[^"']+\.js["']/g)
  ].map((m) => m[0]);
  assert.deepEqual(
    staticFirebaseImports,
    [],
    `dist/assets/index-*.js must not statically import Firebase SDK chunks: ${staticFirebaseImports.join('; ')}`
  );

  const calendarSrc = readFileSync(path.join(ROOT, 'src/services/familyCalendarService.js'), 'utf8');
  assert.ok(
    !/^import [^;]*from ['"]\.\.\/config\/firebase\.js['"]/m.test(calendarSrc),
    'familyCalendarService.js must lazy-load ../config/firebase.js instead of statically importing it'
  );
});

await test('deferred Firebase SDKs are emitted as separate cacheable chunks', () => {
  const files = readdirSync(DIST_ASSETS);
  for (const prefix of ['firebase-firestore-', 'firebase-auth-', 'firebase-storage-', 'firebase-functions-', 'firebase-core-']) {
    assert.ok(
      files.some((f) => f.startsWith(prefix) && f.endsWith('.js')),
      `Expected independently cacheable chunk matching ${prefix}*.js`
    );
  }
});

await test('src/config/firebase.js loads storage and functions lazily via async getters', async () => {
  const src = readFileSync(path.join(ROOT, 'src/config/firebase.js'), 'utf8');
  assert.ok(!/^import [^;]*from ["']firebase\/storage["']/m.test(src), 'no static firebase/storage import');
  assert.ok(!/^import [^;]*from ["']firebase\/functions["']/m.test(src), 'no static firebase/functions import');
  assert.ok(src.includes('async function getFirebaseStorage('), 'exports getFirebaseStorage');
  assert.ok(src.includes('async function getFirebaseFunctions('), 'exports getFirebaseFunctions');
});

await test('src/main.js preserves two-stage bootstrap, OAuth redirect check, preload recovery, and lazy window proxies', () => {
  const main = readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!/^import [^;]*from '\.\/config\/firebase\.js'/m.test(main), 'no static config/firebase import in main.js');
  assert.ok(!/^import [^;]*from '\.\/services\/firestoreSyncService\.js'/m.test(main), 'no static firestoreSyncService import');
  assert.ok(!/^import [^;]*from '\.\/services\/firebaseAuthService\.js'/m.test(main), 'no static firebaseAuthService import');
  assert.ok(!/^import [^;]*from '\.\/services\/firebaseStorageService\.js'/m.test(main), 'no static firebaseStorageService import');
  assert.ok(main.includes('bootstrapCloudServices()'), 'invokes Stage-2 cloud bootstrap');
  assert.ok(main.includes('isOAuthRedirectPending()'), 'gates sign-in progress strictly on active OAuth redirect');
  assert.ok(main.includes('window.firebaseStorage = new Proxy('), 'exposes lazy window.firebaseStorage proxy');
  assert.ok(main.includes('window.talkToRex = async'), 'exposes lazy window.talkToRex helper');
  assert.ok(main.includes("'vite:preloadError'"), 'preserves Vite preload recovery');
});

await test('lazy chunks that fail to load (offline, never cached) degrade gracefully and retry', () => {
  const bootstrap = readFileSync(path.join(ROOT, 'src/services/cloudBootstrap.js'), 'utf8');
  assert.ok(/bootstrapPromise = null;/.test(bootstrap), 'a failed cloud bootstrap is not remembered');
  assert.ok(/addEventListener\('online'/.test(bootstrap), 'a failed cloud bootstrap retries when the device comes back online');
  const parallelBatchMatch = bootstrap.match(/Promise\.all\(\[([\s\S]*?)\]\)/);
  assert.ok(parallelBatchMatch, 'cloudBootstrap.js must batch helper and Firebase imports in Promise.all');
  const parallelBatchBody = parallelBatchMatch[1];
  assert.ok(parallelBatchBody.includes('preloadStoryEngineHelpers()'), 'cloudBootstrap.js starts preloadStoryEngineHelpers() inside Promise.all');
  assert.ok(parallelBatchBody.includes("import('../config/firebase.js')"), 'cloudBootstrap.js starts firebase.js import in the same Promise.all');
  assert.ok(parallelBatchBody.includes("import('./firestoreSyncService.js')"), 'cloudBootstrap.js starts firestoreSyncService.js import in the same Promise.all');
  assert.ok(parallelBatchBody.includes("import('./firebaseAuthService.js')"), 'cloudBootstrap.js starts firebaseAuthService.js import in the same Promise.all');

  const bootstrapCode = bootstrap.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const helpersReadyIdx = bootstrapCode.indexOf('storyEngineHelpersReady()');
  const authInitIdx = bootstrapCode.indexOf('firebaseAuth.init()');
  const setSyncIdx = bootstrapCode.indexOf('store.setSyncService(firestoreSync)');
  assert.ok(
    helpersReadyIdx !== -1 && authInitIdx !== -1 && helpersReadyIdx < authInitIdx,
    'firebaseAuth.init() must wait until storyEngineHelpersReady() is confirmed'
  );
  assert.ok(
    setSyncIdx !== -1 && helpersReadyIdx < setSyncIdx,
    'store.setSyncService(firestoreSync) must wait until storyEngineHelpersReady() is confirmed'
  );

  const authService = readFileSync(path.join(ROOT, 'src/services/firebaseAuthService.js'), 'utf8');
  const ctorMatch = authService.match(/constructor\s*\(\)\s*\{([\s\S]*?)\n  \}/);
  assert.ok(ctorMatch && !ctorMatch[1].includes('this.init('), 'FirebaseAuthService constructor must not call this.init() at module evaluation time');

  const registry = readFileSync(path.join(ROOT, 'src/components/modalRegistry.js'), 'utf8');
  assert.ok(registry.includes('RETRY_AFTER_FAILURE_MS'), 'a modal that failed to load is not re-requested on every render');
  assert.ok(registry.includes('export function modalLoadFailed('), 'main.js can tell a failed sign-in load from a slow one');

  const catalogs = readFileSync(path.join(ROOT, 'src/state/storeCatalogs.js'), 'utf8');
  assert.ok(catalogs.includes('export function preloadDeferredCatalogs('), 'preloadDeferredCatalogs remains exported for tests and explicit warmups');
  const main = readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(!main.includes('preloadDeferredCatalogs('), 'main.js must not eagerly schedule preloadDeferredCatalogs() on boot');

  const ledger = readFileSync(path.join(ROOT, 'src/services/ledgerClient.js'), 'utf8');
  assert.ok(ledger.includes('_asUnavailable(err)'), 'a Firebase chunk load failure keeps ledger writes in the outbox');
});

await test(`entry CSS is at or below ${MAX_ENTRY_CSS_GZIP_KB} kB gzip and loads non-blocking in dist/index.html`, () => {
  const cssPath = findEntryCss();
  assert.ok(cssPath && existsSync(cssPath), 'dist/assets/index-*.css must exist');
  const raw = readFileSync(cssPath);
  const gz = gzipSync(raw);
  const rawKb = raw.length / 1024;
  const gzKb = gz.length / 1024;
  console.log(`     Entry CSS: ${path.basename(cssPath)} (${rawKb.toFixed(2)} kB raw, ${gzKb.toFixed(2)} kB gzip)`);
  assert.ok(
    gzKb <= MAX_ENTRY_CSS_GZIP_KB,
    `Entry CSS ${gzKb.toFixed(2)} kB gzip exceeds budget of ${MAX_ENTRY_CSS_GZIP_KB} kB gzip`
  );

  const distHtml = readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  const htmlWithoutNoscript = distHtml.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  const entryCssName = path.basename(cssPath);
  const escaped = entryCssName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const styleLinks = [...htmlWithoutNoscript.matchAll(new RegExp(`<link\\b[^>]*rel="stylesheet"[^>]*href="[^"]*assets/${escaped}"[^>]*>`, 'g'))].map((m) => m[0]);
  assert.equal(styleLinks.length, 1, 'dist/index.html must contain one non-blocking entry stylesheet link outside <noscript>');
  assert.ok(styleLinks[0].includes('media="print"'), 'entry stylesheet link must use media="print"');
  assert.ok(styleLinks[0].includes("onload=\"this.media='all'\""), 'entry stylesheet link must swap media to all on load');
  assert.match(
    htmlWithoutNoscript,
    new RegExp(`<link\\b[^>]*rel="preload"[^>]*as="style"[^>]*href="[^"]*assets/${escaped}"[^>]*>`),
    'dist/index.html must preload the entry stylesheet'
  );
  assert.match(
    distHtml,
    new RegExp(`<noscript>\\s*<link\\b[^>]*rel="stylesheet"[^>]*href="[^"]*assets/${escaped}"[^>]*>\\s*</noscript>`),
    'dist/index.html must include a <noscript> stylesheet fallback'
  );
});

await test('DancePartyView lazy-loads ArcadeModal, canvas game engines, and dance3DService into separate chunks', () => {
  const files = readdirSync(DIST_ASSETS);
  const dpvChunkName = files.find((f) => /^DancePartyView-[A-Za-z0-9_-]+\.js$/.test(f));
  assert.ok(dpvChunkName, 'dist/assets/DancePartyView-*.js must exist');
  const dpvCode = readFileSync(path.join(DIST_ASSETS, dpvChunkName), 'utf8');

  // Must emit separate chunks for ArcadeModal, all four canvas engines, and dance3DService
  for (const prefix of [
    'ArcadeModal-',
    'StarlightRunnerGame-',
    'GermBustersGame-',
    'BubbleCannonGame-',
    'MazeExplorerGame-',
    'dance3DService-'
  ]) {
    assert.ok(
      files.some((f) => f.startsWith(prefix) && f.endsWith('.js')),
      `Expected separate lazy chunk matching ${prefix}*.js`
    );
  }

  // DancePartyView must use dynamic import() for ArcadeModal and dance3DService
  assert.match(dpvCode, /import\([^)]*ArcadeModal-[^)]+\.js/, 'DancePartyView must dynamically import ArcadeModal');
  assert.match(dpvCode, /import\([^)]*dance3DService-[^)]+\.js/, 'DancePartyView must dynamically import dance3DService');

  // DancePartyView must not statically import or inline the deferred subsystems
  const forbiddenInDpv = [
    ['ArcadeModal DOM root', /arcade-modal-root/],
    ['StarlightRunnerGame engine', /StarlightRunnerGame/],
    ['GermBustersGame engine', /GermBustersGame|whackBurrowByIndex/],
    ['BubbleCannonGame engine', /BubbleCannonGame|fireOrb/],
    ['MazeExplorerGame engine', /MazeExplorerGame|tryMove/],
    ['dance3DService engine', /turntableAngle|stompRipples|frostCrystals/],
    ['pet3DService catalog', /Tyrannosaurus Spark|PETS_3D_CATALOG/]
  ];
  for (const [label, pattern] of forbiddenInDpv) {
    assert.ok(!pattern.test(dpvCode), `${label} must not be inlined in ${dpvChunkName}`);
  }

  // ArcadeModal must dynamically import each of the 4 canvas game engines
  const modalChunkName = files.find((f) => /^ArcadeModal-[A-Za-z0-9_-]+\.js$/.test(f));
  assert.ok(modalChunkName, 'dist/assets/ArcadeModal-*.js must exist');
  const modalCode = readFileSync(path.join(DIST_ASSETS, modalChunkName), 'utf8');
  for (const enginePrefix of ['StarlightRunnerGame-', 'GermBustersGame-', 'BubbleCannonGame-', 'MazeExplorerGame-']) {
    assert.match(
      modalCode,
      new RegExp(`import\\([^)]*${enginePrefix}[^)]+\\.js`),
      `ArcadeModal must dynamically import ${enginePrefix}*.js`
    );
  }
});

console.log(`\nBUNDLE BUDGET RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
