import 'dotenv/config';
import { execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { scanIconNames, moduleText, transformIconSubsetHtml } from './scripts/build-icon-subset.mjs';

const MATERIAL_ICON_SUBSET_FILE = path.resolve(fileURLToPath(new URL('./src/data/materialIconSubset.js', import.meta.url)));
const SRC_DIR = path.resolve(fileURLToPath(new URL('./src', import.meta.url)));

// Generates the Material Symbols icon subset at dev/build time so contributors never
// hand-regenerate index.html or src/data/materialIconSubset.js.
export function materialIconSubsetPlugin() {
  return {
    name: 'material-icon-subset-plugin',
    transformIndexHtml(html) {
      return transformIconSubsetHtml(html, scanIconNames());
    },
    load(id) {
      const cleanId = id.split('?')[0];
      if (path.resolve(cleanId) === MATERIAL_ICON_SUBSET_FILE) {
        return moduleText(scanIconNames());
      }
      return null;
    },
    handleHotUpdate({ file, server }) {
      const resolved = path.resolve(file);
      if (resolved.startsWith(SRC_DIR + path.sep) && resolved !== MATERIAL_ICON_SUBSET_FILE) {
        const mod = server.moduleGraph.getModuleById(MATERIAL_ICON_SUBSET_FILE);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
        }
      }
    }
  };
}

// Build version is now generated automatically (package version + git commit),
// replacing the hand-bumped APP_BUILD_VERSION / CACHE_NAME pair. index.html reads
// it through Vite's %VITE_APP_BUILD_VERSION% HTML env replacement, and
// vite-plugin-pwa's precache manifest hashes every file, so the service worker
// updates itself whenever anything in the build changes.
function computeBuildVersion() {
  if (process.env.VITE_APP_BUILD_VERSION) return process.env.VITE_APP_BUILD_VERSION;
  let pkgVersion = '0.0.0';
  try {
    pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || pkgVersion;
  } catch { /* keep default */ }
  let sha = '';
  try {
    sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch { /* not a git checkout */ }
  return `v${pkgVersion}-${sha || Date.now().toString(36)}`;
}
process.env.VITE_APP_BUILD_VERSION = computeBuildVersion();

const bundleBudgets = JSON.parse(
  readFileSync(new URL('./bundle-budgets.json', import.meta.url), 'utf8')
);

async function setupGeminiMiddleware(server) {
  let geminiService = null;
  let imageGenService = null;
  try {
    geminiService = await import('./server/geminiService.js');
  } catch (err) {
    console.warn('Gemini server middleware notice:', err.message);
  }
  try {
    imageGenService = await import('./server/imageGenService.js');
  } catch (err) {
    console.warn('ImageGen server middleware notice:', err.message);
  }
  if (!geminiService && !imageGenService) return;

  const { handleChatRequest, handleBedtimeStoryRequest } = geminiService || {};
  const { handleStoryIllustrationRequest } = imageGenService || {};

  const parseJsonBody = (req) => new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });

  server.middlewares.use(async (req, res, next) => {
    const url = req.url ? req.url.split('?')[0] : '';
    // Voice narration is handled on the client via the Web Speech API in src/services/voiceService.js.

    if (url === '/api/gemini/chat' && req.method === 'POST') {
      try {
        req.body = await parseJsonBody(req);
        res.json = (data) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        };
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        if (typeof handleChatRequest === 'function') {
          return await handleChatRequest(req, res);
        } else {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: 'Gemini Chat handler not available' }));
        }
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ error: err.message }));
      }
    }

    if (url === '/api/gemini/bedtime-story' && req.method === 'POST') {
      try {
        req.body = await parseJsonBody(req);
        res.json = (data) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        };
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        if (typeof handleBedtimeStoryRequest === 'function') {
          return await handleBedtimeStoryRequest(req, res);
        } else {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: 'Bedtime story handler not available' }));
        }
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ error: err.message }));
      }
    }

    if ((url === '/api/story/illustration' || url === '/api/ai/image') && req.method === 'POST') {
      try {
        req.body = await parseJsonBody(req);
        res.json = (data) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        };
        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        if (typeof handleStoryIllustrationRequest === 'function') {
          return await handleStoryIllustrationRequest(req, res);
        } else {
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: 'Story illustration handler not available' }));
        }
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ error: err.message }));
      }
    }

    next();
  });
}

// Same /api/storyweaver, /api/notify, /api/rex/agent, /api/report/weekly, /api/calendar, /api/netguard, /api/fridge and /api/voice routes server.js exposes, for `npm run dev` / `vite preview`.
async function setupFamilyApiMiddleware(server) {
  let storyweaver = null;
  let dictionary = null;
  let voiceLab = null;
  let ntfy = null;
  let rexAgent = null;
  let weeklyReport = null;
  let calendar = null;
  let fridge = null;
  let netGuard = null;
  let telemetry = null;
  let rumTelemetry = null;
  try {
    telemetry = await import('./server/telemetryService.js');
  } catch (err) {
    console.warn('Telemetry middleware notice:', err.message);
  }
  try {
    rumTelemetry = await import('./server/rumTelemetryService.js');
  } catch (err) {
    console.warn('RUM telemetry middleware notice:', err.message);
  }
  try {
    netGuard = await import('./server/netGuardService.js');
  } catch (err) {
    console.warn('Tablet internet middleware notice:', err.message);
  }
  try {
    calendar = await import('./server/calendarService.js');
    fridge = await import('./server/fridgeService.js');
  } catch (err) {
    console.warn('Calendar / fridge middleware notice:', err.message);
  }
  try {
    rexAgent = await import('./server/rexAgentService.js');
    weeklyReport = await import('./server/weeklyReportService.js');
  } catch (err) {
    console.warn('Rex agent / weekly report middleware notice:', err.message);
  }
  try {
    ntfy = await import('./server/ntfyService.js');
  } catch (err) {
    console.warn('ntfy middleware notice:', err.message);
  }
  try {
    storyweaver = await import('./server/storyweaverService.js');
  } catch (err) {
    console.warn('StoryWeaver middleware notice:', err.message);
  }
  try {
    dictionary = await import('./server/dictionaryService.js');
  } catch (err) {
    console.warn('Dictionary middleware notice:', err.message);
  }
  try {
    voiceLab = await import('./server/voiceLabService.js');
  } catch (err) {
    console.warn('Voice lab middleware notice:', err.message);
  }

  const readRawBody = (req, limit) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

  const shim = (res) => {
    res.json = (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
  };

  server.middlewares.use(async (req, res, next) => {
    const [url, qs = ''] = (req.url || '').split('?');
    try {
      if (storyweaver && url === '/api/storyweaver/books' && req.method === 'GET') {
        shim(res);
        req.query = Object.fromEntries(new URLSearchParams(qs));
        return await storyweaver.handleStoryWeaverBooksRequest(req, res);
      }
      if (dictionary && url === '/api/dictionary/define' && req.method === 'GET') {
        shim(res);
        req.query = Object.fromEntries(new URLSearchParams(qs));
        return await dictionary.handleDictionaryRequest(req, res);
      }
      if (ntfy && url === '/api/notify' && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 8 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return await ntfy.handleNotifyRequest(req, res);
      }
      if (telemetry && url === '/api/telemetry/errors' && req.method === 'POST') {
        shim(res);
        req.body = await readRawBody(req, telemetry.MAX_TELEMETRY_BYTES);
        return telemetry.handleTelemetryErrorRequest(req, res);
      }
      if (rumTelemetry && url === '/api/telemetry/rum' && req.method === 'POST') {
        shim(res);
        req.body = await readRawBody(req, rumTelemetry.MAX_RUM_BYTES);
        return rumTelemetry.handleRumTelemetryRequest(req, res);
      }
      if (rumTelemetry && url === '/api/health/rum' && req.method === 'GET') {
        shim(res);
        return rumTelemetry.handleRumHealthRequest(req, res);
      }
      if (rexAgent && url === '/api/rex/agent' && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 256 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return await rexAgent.handleRexAgentRequest(req, res);
      }
      if (weeklyReport && url === '/api/report/weekly' && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 64 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return await weeklyReport.handleWeeklyReportRequest(req, res);
      }
      if (calendar && (url === '/api/calendar/plan' || url === '/api/local/calendar') && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 32 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return url === '/api/local/calendar'
          ? await calendar.calendarService.handleLocalRelayRequest(req, res)
          : await calendar.calendarService.handlePlanRequest(req, res);
      }
      if (netGuard && (url === '/api/netguard' || url === '/api/local/netguard') && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 32 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return await netGuard.netGuardService.handleRequest(req, res);
      }
      if (fridge && url === '/api/fridge/snapshot' && req.method === 'GET') {
        shim(res);
        return await fridge.handleFridgeSnapshot(req, res);
      }
      if (voiceLab && url === '/api/voice/status' && req.method === 'GET') {
        shim(res);
        return await voiceLab.handleVoiceStatusRequest(req, res);
      }
      if (voiceLab && url === '/api/voice/stt' && req.method === 'POST') {
        shim(res);
        req.body = await readRawBody(req, voiceLab.MAX_AUDIO_BYTES);
        return await voiceLab.handleVoiceSttRequest(req, res);
      }
      if (voiceLab && url === '/api/voice/tts' && req.method === 'POST') {
        shim(res);
        const raw = await readRawBody(req, 64 * 1024);
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
        return await voiceLab.handleVoiceTtsRequest(req, res);
      }
    } catch (err) {
      res.statusCode = err.status || 500;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    next();
  });
}

function geminiServerPlugin() {
  return {
    name: 'gemini-server-plugin',
    async configureServer(server) {
      await setupFamilyApiMiddleware(server);
      await setupGeminiMiddleware(server);
    },
    async configurePreviewServer(server) {
      await setupFamilyApiMiddleware(server);
      await setupGeminiMiddleware(server);
    }
  };
}

const STATIC_PRECACHE_ALLOWLIST = new Set([
  'index.html',
  'manifest.json',
  'favicon-32.png',
  'icon-192.png'
]);

const WORKBOX_WINDOW_RE = /^assets\/workbox-window[^/]*\.js$/;

function normalizeBasePrefix(rawBase = '/') {
  const trimmed = String(rawBase || '/').trim();
  if (!trimmed || trimmed === '/' || trimmed === './') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function normalizeAssetUrl(rawUrl, rawBase = '/') {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || /^(?:https?:)?\/\//i.test(trimmed) || trimmed.startsWith('data:')) {
    return '';
  }
  const withoutQuery = trimmed.split('?')[0].split('#')[0];
  const basePrefix = normalizeBasePrefix(rawBase);
  let normalized = withoutQuery;
  if (basePrefix !== '/' && normalized.startsWith(basePrefix)) {
    normalized = normalized.slice(basePrefix.length);
  } else if (basePrefix !== '/' && normalized.startsWith(basePrefix.slice(1))) {
    normalized = normalized.slice(basePrefix.length - 1);
  }
  return normalized.replace(/^(?:\.\/|\/)+/, '');
}

/**
 * Extracts all local entry JS (<script type="module" src>, <link rel="modulepreload" href>)
 * and entry CSS (<link rel="stylesheet" href>, <link rel="preload" as="style" href>)
 * asset paths from built dist/index.html, normalized relative to dist/.
 */
export function extractEntryAssetsFromHtml(html, rawBase = '/') {
  if (typeof html !== 'string' || !html.length) return [];
  const assets = [];
  const seen = new Set();
  const addAsset = (rawUrl) => {
    const normalized = normalizeAssetUrl(rawUrl, rawBase);
    if (normalized && normalized.startsWith('assets/') && !seen.has(normalized)) {
      seen.add(normalized);
      assets.push(normalized);
    }
  };

  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = match[1];
    if (!/\btype=["']module["']/i.test(attrs)) continue;
    const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
    if (srcMatch) addAsset(srcMatch[1]);
  }

  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = match[1];
    const relMatch = attrs.match(/\brel=["']([^"']+)["']/i);
    if (!relMatch) continue;
    const rel = relMatch[1].trim().toLowerCase();
    const isEntryLink =
      rel === 'modulepreload' ||
      rel === 'stylesheet' ||
      (rel === 'preload' && /\bas=["']style["']/i.test(attrs));
    if (!isEntryLink) continue;
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (hrefMatch) addAsset(hrefMatch[1]);
  }

  return assets;
}

/**
 * Workbox manifestTransform that runs during vite-plugin-pwa's closeBundle after
 * dist/index.html is emitted, keeping only the initial app shell (static shell
 * files, workbox-window, and every entry JS/CSS asset referenced by dist/index.html).
 */
export function createEntryPrecacheTransform({ distDir, base: rawBase = '/' }) {
  return (manifestEntries) => {
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!existsSync(indexHtmlPath)) {
      throw new Error(`PWA precache transform could not find built index.html at ${indexHtmlPath}`);
    }
    const html = readFileSync(indexHtmlPath, 'utf8');
    const entryAssets = extractEntryAssetsFromHtml(html, rawBase);
    if (!entryAssets.some((asset) => asset.endsWith('.js'))) {
      throw new Error(`PWA precache transform found 0 entry JS assets in ${indexHtmlPath}`);
    }
    const entryAssetSet = new Set(entryAssets);
    const matchedEntryAssets = new Set();

    const manifest = manifestEntries.filter((entry) => {
      const normalized = normalizeAssetUrl(entry.url, rawBase);
      if (STATIC_PRECACHE_ALLOWLIST.has(normalized) || WORKBOX_WINDOW_RE.test(normalized)) {
        return true;
      }
      if (entryAssetSet.has(normalized)) {
        matchedEntryAssets.add(normalized);
        return true;
      }
      return false;
    });

    const missingEntryAssets = entryAssets.filter((asset) => !matchedEntryAssets.has(asset));
    if (missingEntryAssets.length > 0) {
      throw new Error(
        `PWA precache transform could not match entry asset(s) from index.html in Workbox manifest: ${missingEntryAssets.join(', ')}`
      );
    }

    return { manifest, warnings: [] };
  };
}

// Offline support via vite-plugin-pwa (Workbox generateSW). Only the initial
// app shell (index.html, manifest, icons, entry JS/CSS derived from dist/index.html,
// and workbox-window) is precached with content hashes; lazy view chunks, optional
// self-hosted fonts, Lottie animations, and large public/ media (3D models, audio,
// images, ~45 MB) are runtime-cached on first use so the first install stays small.
// Old precaches are removed on activate (cleanupOutdatedCaches), and new builds
// activate at once and reload open tabs. Don't switch back to a confirmation
// prompt: each release removes the previous build's lazy chunks, so a tab left
// waiting on the old build cannot open its screens.
function pwaPlugin(basePath) {
  const distDir = path.resolve(fileURLToPath(new URL('./dist', import.meta.url)));
  return VitePWA({
    registerType: 'autoUpdate',
    injectRegister: false, // registered from src/pwa/registerServiceWorker.js
    filename: 'sw.js',
    manifest: false, // keep the hand-written public/manifest.json
    workbox: {
      globPatterns: [
        'index.html',
        'manifest.json',
        'favicon-32.png',
        'icon-192.png',
        'assets/*.{js,css}'
      ],
      // The vendor patterns below are large lazy chunks: never boot assets, and over the
      // per-file precache limit, which Workbox would otherwise report as a build error.
      globIgnores: [
        '**/node_modules/**', 'assets/3d/**', 'voice-lab.html', '404.html',
        'assets/model-viewer-*.js', 'assets/runtime-classicRuntime-*.js', 'assets/runtime-chunk-*.js',
          'assets/firebase-firestore-*.js', 'assets/echartsSetup-*.js'
      ],
      manifestTransforms: [createEntryPrecacheTransform({ distDir, base: basePath })],
      maximumFileSizeToCacheInBytes: bundleBudgets.maxPrecacheFileBytes,
      navigateFallback: 'index.html',
      navigateFallbackDenylist: [/^\/api\//, /\/voice-lab\.html$/],
      cleanupOutdatedCaches: true,
      // Set explicitly: with injectRegister false, registerType alone does not add these, and
      // a new worker would wait behind tabs that can no longer load their screens.
      skipWaiting: true,
      clientsClaim: true,
      runtimeCaching: [
        {
          // Content-hashed lazy JS/CSS chunks emitted by Vite under assets/ --
          // cache on first visit so visited screens reopen offline without
          // precaching every lazy view upfront. The .txt file is the list of
          // real words for Spelling Words.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && (/\/assets\/[^/]+\.(?:js|css)$/i.test(url.pathname) || /\/assets\/english-[^/]+\.txt$/i.test(url.pathname)),
          handler: 'CacheFirst',
          options: {
            cacheName: 'lh-app-chunks',
            expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 30 },
            cacheableResponse: { statuses: [200] }
          }
        },
        {
          // Reward Lottie JSON animations under public/lottie/ -- cached on
          // first play so subsequent celebrations work offline.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/lottie\/[^/]+\.json$/i.test(url.pathname),
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'lh-lottie',
            expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 },
            cacheableResponse: { statuses: [0, 200] }
          }
        },
        {
          // Self-hosted optional fonts (e.g. Andika .woff2) -- cached on first use so
          // reading views work offline without precaching them on every startup.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /\.woff2$/i.test(url.pathname),
          handler: 'CacheFirst',
          options: {
            cacheName: 'lh-fonts',
            expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
            cacheableResponse: { statuses: [0, 200] }
          }
        },
        {
          // 3D models, sounds and images under public/ -- cache-first so the
          // bathroom / bedtime screens work offline after one online visit.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /\.(?:splinecode|glb|gltf|hdr|mp3|webm|wav|ogg|png|jpg|jpeg|webp|svg|gif)$/i.test(url.pathname),
          handler: 'CacheFirst',
          options: {
            cacheName: 'lh-media',
            expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 60 },
            cacheableResponse: { statuses: [0, 200] }
          }
        },
        {
          urlPattern: ({ url }) => url.hostname.endsWith('spline.design'),
          handler: 'CacheFirst',
          options: {
            cacheName: 'lh-spline',
            expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 },
            cacheableResponse: { statuses: [0, 200] }
          }
        },
        {
          // StoryWeaver book covers (CC BY 4.0) so the picture-book shelf shows offline.
          urlPattern: ({ url }) => url.hostname === 'storage.googleapis.com' && url.pathname.startsWith('/static.storyweaver.org.in/'),
          handler: 'CacheFirst',
          options: {
            cacheName: 'lh-storyweaver-covers',
            expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 90 },
            cacheableResponse: { statuses: [0, 200] }
          }
        },
        {
          urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('/api/storyweaver/books') && !url.searchParams.has('avoidTopics') && !url.searchParams.has('avoid'),
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'lh-storyweaver-api',
            expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 7 }
          }
        },
        {
          urlPattern: ({ url }) => url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com',
          handler: 'StaleWhileRevalidate',
          options: {
            cacheName: 'lh-google-fonts',
            expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
            cacheableResponse: { statuses: [0, 200] }
          }
        }
      ]
    },
    devOptions: { enabled: false }
  });
}

/**
 * Validates and normalizes VITE_SERVER_API_BASE using the same https:// check
 * and trailing-slash trimming as getServerApiBase() in src/services/serverApi.js,
 * while rejecting characters that could break a JS string literal in index.html.
 */
export function normalizeServerApiBase(raw) {
  const base = String(raw ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s'"`<>\\]+$/i.test(base) ? base : '';
}

export function transformTelemetryBeaconHtml(html, rawBase = process.env.VITE_SERVER_API_BASE) {
  const base = normalizeServerApiBase(rawBase);
  return html.replace(
    /\/\*__LH_SERVER_API_BASE__\*\/'(\/api\/telemetry\/(?:errors|rum))'/g,
    (_, route) => `'${base}${route}'`
  );
}

// Injects a validated VITE_SERVER_API_BASE into inline pre-hydration beacon URLs in
// index.html so static builds (GitHub Pages, classic Firebase Hosting) reach App Hosting
// cross-origin while same-origin builds keep relative /api/telemetry/... paths.
export function telemetryBeaconBasePlugin(explicitBase) {
  let resolvedEnvBase = '';
  return {
    name: 'telemetry-beacon-base-plugin',
    configResolved(config) {
      resolvedEnvBase = config?.env?.VITE_SERVER_API_BASE ?? '';
    },
    transformIndexHtml(html) {
      const rawBase = explicitBase !== undefined
        ? explicitBase
        : (process.env.VITE_SERVER_API_BASE ?? resolvedEnvBase);
      return transformTelemetryBeaconHtml(html, rawBase);
    }
  };
}

function nonBlockingEntryCssPlugin() {
  return {
    name: 'non-blocking-entry-css',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(
          /<link\b([^>]*)\brel="stylesheet"([^>]*)\bhref="([^"]*assets\/index-[^"]+\.css)"([^>]*)>/gi,
          (match, pre, mid, href, post) => {
            if (/\bmedia="print"/i.test(match)) return match;
            const hasCrossorigin = /\bcrossorigin\b/i.test(`${pre}${mid}${post}`);
            const co = hasCrossorigin ? ' crossorigin' : '';
            return [
              `<link rel="preload" as="style"${co} href="${href}" />`,
              `<link rel="stylesheet"${co} href="${href}" media="print" onload="this.media='all'" data-lh-entry-css="1" />`,
              `<noscript><link rel="stylesheet"${co} href="${href}" /></noscript>`
            ].join('\n  ');
          }
        );
      }
    }
  };
}

const isGitHubActions = process.env.GITHUB_ACTIONS === 'true';
const base = process.env.VITE_BASE_PATH || (process.env.TARGET_HOST === 'firebase' ? '/' : (isGitHubActions ? '/Little-Heroes-G/' : '/'));

export default defineConfig({
  plugins: [materialIconSubsetPlugin(), telemetryBeaconBasePlugin(), geminiServerPlugin(), pwaPlugin(base), nonBlockingEntryCssPlugin()],
  base,
  build: {
    chunkSizeWarningLimit: Math.ceil(bundleBudgets.maxChunkBytes / 1000),
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        const message = String(warning?.message || '');
        if (warning?.code === 'INEFFECTIVE_CHUNK_OPTIMIZATION' || message.includes('[INEFFECTIVE_CHUNK_OPTIMIZATION]')) {
          throw new Error(`Build failed due to cross-chunk import cycle (${warning?.code || 'INEFFECTIVE_CHUNK_OPTIMIZATION'}): ${message || String(warning)}`);
        }
        if (typeof defaultHandler === 'function') {
          defaultHandler(warning);
        }
      },
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        voiceLab: fileURLToPath(new URL('./voice-lab.html', import.meta.url))
      },
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          // Lets the store group take store.js alone.
          includeDependenciesRecursively: false,
          groups: [
            {
              name: 'firebase-firestore',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]firestore|[\\/]firebase[\\/]firestore[\\/]|@firebase[\\/]webchannel-wrapper|[\\/]re2js[\\/])/
            },
            {
              name: 'firebase-auth',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]auth|[\\/]firebase[\\/]auth[\\/])/
            },
            {
              name: 'firebase-storage',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]storage|[\\/]firebase[\\/]storage[\\/])/
            },
            {
              name: 'firebase-functions',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]functions|[\\/]firebase[\\/]functions[\\/])/
            },
            {
              name: 'firebase-ai',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]ai|[\\/]firebase[\\/]ai[\\/])/
            },
            {
              name: 'firebase-core',
              priority: 30,
              test: /node_modules.*(?:@firebase[\\/]app|[\\/]firebase[\\/]app[\\/]|@firebase[\\/]util|@firebase[\\/]component|@firebase[\\/]logger)/
            },
            // Separate chunk: scripts/verify_entry_bundle_budget.mjs holds it to its own budget.
            { name: 'store', priority: 22, test: /[\\/]src[\\/]state[\\/]store\.js$/ },
            {
              name: 'app-shared',
              priority: 20,
              tags: ['$initial'],
              // Keep non-entry initial modules in app-shared so avoidRedundantChunkLoads
              // does not fold lazy-imported modules into the entry chunk (which with
              // strictExecutionOrder would split index into a tiny facade + dir-named CSS/JS).
              minShareCount: 1,
              test: (id) => {
                if (/[\\/]index\.html$/.test(id)) {
                  return false;
                }
                if (/[\\/]src[\\/](?:main\.js$|styles[\\/]index\.css$|voiceLab[\\/]|config[\\/]firebase\.js$|services[\\/](?:memberAuthClient|familyCalendarService)\.js$|utils[\\/]visibilityInterval\.js$|data[\\/]petsData\.js$)/.test(id)) {
                  return false;
                }
                if (/[\\/]shared[\\/](?:petPersonas\.js|heroContextPayload\.js)$/.test(id)) {
                  return false;
                }
                return /[\\/](?:src|shared)[\\/]/.test(id) || /modulepreload-polyfill|preload-helper/.test(id);
              }
            },
            {
              name: 'stream-telemetry',
              priority: 10,
              test: /[\\/]src[\\/]services[\\/]streamLifecycleMonitor\.js$/
            }
          ]
        }
      }
    }
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    open: false
  }
});
