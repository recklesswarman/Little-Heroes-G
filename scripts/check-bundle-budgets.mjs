#!/usr/bin/env node
// Zero-dependency post-build bundle & Workbox precache budget checker.
// Inspects dist/ after `npm run build` against committed limits in bundle-budgets.json
// and exits non-zero on any violation.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const REQUIRED_BUDGET_KEYS = [
  'entryJsMaxBytes',
  'entryJsMaxGzipBytes',
  'maxChunkBytes',
  'maxPrecacheFileBytes',
  'precacheTotalMaxBytes',
  'criticalPathMaxGzipBytes',
  'authModalClosureMaxGzipBytes'
];

const STATIC_IMPORT_RE = /\b(?:import|export)\s*(?:(?:\*[^;"'\n]*?|\{[^;"'\n]*?\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\*[^;"'\n]*?|\{[^;"'\n]*?\}))?)\s*from\s*)?["']\.\/([^"']+\.js)["']/g;

function normalizeDistAssetPath(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const stripped = rawUrl.split('?')[0].split('#')[0].trim();
  if (!stripped) return '';
  const assetsIdx = stripped.indexOf('assets/');
  if (assetsIdx >= 0) return stripped.slice(assetsIdx);
  return stripped.replace(/^\.?\//, '').replace(/^\/+/, '');
}

export function parseCriticalPathAssets(indexHtml) {
  if (typeof indexHtml !== 'string' || !indexHtml.length) {
    throw new Error('dist/index.html is empty');
  }
  const html = indexHtml.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');

  let entryScript = '';
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\btype=["']module["']/i.test(tag)) continue;
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    if (!srcMatch) continue;
    const rel = normalizeDistAssetPath(srcMatch[1]);
    if (rel) {
      entryScript = rel;
      break;
    }
  }
  if (!entryScript) {
    throw new Error('Could not locate entry <script type="module" src="..."> tag in dist/index.html');
  }

  const seen = new Set([entryScript]);
  const modulepreloadScripts = [];
  const stylesheets = [];
  const allAssets = [entryScript];

  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const relMatch = tag.match(/\brel=["']([^"']+)["']/i);
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (!relMatch || !hrefMatch) continue;
    const relAttr = relMatch[1].toLowerCase().trim();
    const assetPath = normalizeDistAssetPath(hrefMatch[1]);
    if (!assetPath || !assetPath.startsWith('assets/')) continue;

    if (relAttr === 'modulepreload') {
      if (!seen.has(assetPath)) {
        seen.add(assetPath);
        modulepreloadScripts.push(assetPath);
        allAssets.push(assetPath);
      }
    } else if (relAttr === 'stylesheet') {
      if (!seen.has(assetPath)) {
        seen.add(assetPath);
        stylesheets.push(assetPath);
        allAssets.push(assetPath);
      }
    }
  }

  return {
    entryScript,
    modulepreloadScripts,
    stylesheets,
    allAssets
  };
}

export function collectStaticImportClosure(assetsDir, entryFileName, excludeBasenames = new Set()) {
  const visited = new Set();
  const queue = [entryFileName];
  const chunks = [];
  let totalGzipBytes = 0;

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);

    const fullPath = path.join(assetsDir, current);
    if (!existsSync(fullPath)) {
      throw new Error(`Static import "${current}" referenced from ${entryFileName} closure not found in ${assetsDir}`);
    }
    const buf = readFileSync(fullPath);
    const code = buf.toString('utf8');

    if (!excludeBasenames.has(current)) {
      const gzipBytes = gzipSync(buf).length;
      totalGzipBytes += gzipBytes;
      chunks.push({
        name: current,
        rawBytes: buf.length,
        gzipBytes
      });
    }

    for (const match of code.matchAll(STATIC_IMPORT_RE)) {
      const dep = match[1];
      if (dep && !visited.has(dep)) {
        queue.push(dep);
      }
    }
  }

  return {
    entryFileName,
    chunks,
    totalGzipBytes
  };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'n/a';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function loadBudgetConfig(configPath = path.join(DEFAULT_ROOT, 'bundle-budgets.json')) {
  if (!existsSync(configPath)) {
    throw new Error(`Bundle budget config not found: ${configPath}`);
  }
  const raw = readFileSync(configPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${configPath}: ${err.message}`, { cause: err });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Budget config in ${configPath} must be a JSON object`);
  }
  const budgets = {};
  for (const key of REQUIRED_BUDGET_KEYS) {
    const val = parsed[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
      throw new Error(`Budget config field "${key}" must be a positive finite number (got ${JSON.stringify(val)})`);
    }
    budgets[key] = val;
  }
  return budgets;
}

export function parsePrecacheUrls(swSource) {
  if (typeof swSource !== 'string' || !swSource.length) {
    throw new Error('Service worker source is empty');
  }
  const match = swSource.match(/precacheAndRoute\(\s*(\[[\s\S]*?\])\s*[,)]/);
  if (!match) {
    throw new Error('Could not locate precacheAndRoute([...]) manifest in dist/sw.js');
  }
  const urls = [];
  const seen = new Set();
  for (const m of match[1].matchAll(/url\s*:\s*["']([^"']+)["']/g)) {
    const clean = m[1].split('?')[0].split('#')[0].replace(/^\/+/, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      urls.push(clean);
    }
  }
  if (urls.length === 0) {
    throw new Error('Parsed 0 precache entries from dist/sw.js');
  }
  return urls;
}

export function parseEntryAssetsFromHtml(html) {
  if (typeof html !== 'string' || !html.length) return [];
  const assets = [];
  const seen = new Set();
  const addAsset = (rawUrl) => {
    if (typeof rawUrl !== 'string') return;
    const trimmed = rawUrl.trim();
    if (!trimmed || /^(?:https?:)?\/\//i.test(trimmed) || trimmed.startsWith('data:')) return;
    const clean = trimmed.split('?')[0].split('#')[0];
    const assetMatch = clean.match(/(?:^|\/)(assets\/[^/]+)$/);
    if (assetMatch && !seen.has(assetMatch[1])) {
      seen.add(assetMatch[1]);
      assets.push(assetMatch[1]);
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

export function inspectDist(distDir = path.join(DEFAULT_ROOT, 'dist')) {
  if (!existsSync(distDir)) {
    throw new Error(`Build output directory not found: ${distDir} (run "npm run build" first)`);
  }
  const assetsDir = path.join(distDir, 'assets');
  if (!existsSync(assetsDir)) {
    throw new Error(`Build assets directory not found: ${assetsDir}`);
  }

  const jsFiles = readdirSync(assetsDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => {
      const fullPath = path.join(assetsDir, name);
      const buf = readFileSync(fullPath);
      return {
        name,
        rawBytes: buf.length,
        gzipBytes: gzipSync(buf).length
      };
    })
    .sort((a, b) => b.rawBytes - a.rawBytes);

  if (jsFiles.length === 0) {
    throw new Error(`No JS chunks found in ${assetsDir}`);
  }

  const entryChunks = jsFiles.filter((f) => /^index-[^/]+\.js$/.test(f.name));
  if (entryChunks.length === 0) {
    throw new Error(`No entry JS chunk matching "index-*.js" found in ${assetsDir}`);
  }
  const entryChunk = entryChunks[0];
  const largestChunk = jsFiles[0];

  const swPath = path.join(distDir, 'sw.js');
  if (!existsSync(swPath)) {
    throw new Error(`Service worker not found: ${swPath}`);
  }
  const swSource = readFileSync(swPath, 'utf8');
  const precacheUrls = parsePrecacheUrls(swSource);

  let precacheTotalBytes = 0;
  let largestPrecacheFile = { url: '', bytes: 0 };
  const missingPrecacheFiles = [];

  for (const relUrl of precacheUrls) {
    const filePath = path.join(distDir, relUrl);
    if (!existsSync(filePath)) {
      missingPrecacheFiles.push(relUrl);
      continue;
    }
    const size = statSync(filePath).size;
    precacheTotalBytes += size;
    if (size > largestPrecacheFile.bytes) {
      largestPrecacheFile = { url: relUrl, bytes: size };
    }
  }

  if (missingPrecacheFiles.length > 0) {
    throw new Error(`Precache manifest references missing file(s) in dist/: ${missingPrecacheFiles.join(', ')}`);
  }

  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!existsSync(indexHtmlPath)) {
    throw new Error(`Entry HTML not found: ${indexHtmlPath}`);
  }
  const indexHtml = readFileSync(indexHtmlPath, 'utf8');
  const criticalPath = parseCriticalPathAssets(indexHtml);

  const missingCriticalAssets = [];
  const criticalPathAssets = [];
  let criticalPathGzipBytes = 0;

  for (const relPath of criticalPath.allAssets) {
    const filePath = path.join(distDir, relPath);
    if (!existsSync(filePath)) {
      missingCriticalAssets.push(relPath);
      continue;
    }
    const buf = readFileSync(filePath);
    const gzipBytes = gzipSync(buf).length;
    criticalPathGzipBytes += gzipBytes;
    criticalPathAssets.push({
      name: path.basename(relPath),
      relPath,
      rawBytes: buf.length,
      gzipBytes
    });
  }

  if (missingCriticalAssets.length > 0) {
    throw new Error(`dist/index.html references missing critical-path asset(s): ${missingCriticalAssets.join(', ')}`);
  }

  const authModalChunks = jsFiles.filter((f) => /^LandingAuthModal-[^/]+\.js$/.test(f.name));
  if (authModalChunks.length === 0) {
    throw new Error(`No LandingAuthModal chunk matching "LandingAuthModal-*.js" found in ${assetsDir}`);
  }
  const criticalPathBasenames = new Set(criticalPathAssets.map((a) => a.name));
  const authModalClosure = collectStaticImportClosure(
    assetsDir,
    authModalChunks[0].name,
    criticalPathBasenames
  );
  const entryAssets = existsSync(indexHtmlPath)
    ? parseEntryAssetsFromHtml(readFileSync(indexHtmlPath, 'utf8'))
    : [];
  const precacheUrlSet = new Set(precacheUrls);
  const missingEntryPrecacheAssets = entryAssets.filter((asset) => !precacheUrlSet.has(asset));

  return {
    entryChunk,
    largestChunk,
    topChunks: jsFiles.slice(0, 5),
    precacheEntryCount: precacheUrls.length,
    precacheTotalBytes,
    largestPrecacheFile,
    criticalPath,
    criticalPathAssets,
    criticalPathGzipBytes,
    authModalEntryName: authModalClosure.entryFileName,
    authModalClosureChunks: authModalClosure.chunks,
    authModalClosureGzipBytes: authModalClosure.totalGzipBytes,
    entryAssets,
    missingEntryPrecacheAssets
  };
}

export function evaluateBudgets(metrics, budgets) {
  const checks = [
    {
      id: 'entry_js_raw',
      label: `Entry JS raw (${metrics.entryChunk.name})`,
      actualBytes: metrics.entryChunk.rawBytes,
      budgetBytes: budgets.entryJsMaxBytes
    },
    {
      id: 'entry_js_gzip',
      label: `Entry JS gzip (${metrics.entryChunk.name})`,
      actualBytes: metrics.entryChunk.gzipBytes,
      budgetBytes: budgets.entryJsMaxGzipBytes
    },
    {
      id: 'max_js_chunk',
      label: `Max JS chunk (${metrics.largestChunk.name})`,
      actualBytes: metrics.largestChunk.rawBytes,
      budgetBytes: budgets.maxChunkBytes
    },
    {
      id: 'max_precache_file',
      label: `Max precache file (${metrics.largestPrecacheFile.url})`,
      actualBytes: metrics.largestPrecacheFile.bytes,
      budgetBytes: budgets.maxPrecacheFileBytes
    },
    {
      id: 'precache_total',
      label: `Workbox precache total (${metrics.precacheEntryCount} entries)`,
      actualBytes: metrics.precacheTotalBytes,
      budgetBytes: budgets.precacheTotalMaxBytes
    },
    {
      id: 'critical_path_gzip',
      label: `Critical path gzip (${metrics.criticalPathAssets.length} assets)`,
      actualBytes: metrics.criticalPathGzipBytes,
      budgetBytes: budgets.criticalPathMaxGzipBytes
    },
    {
      id: 'auth_modal_closure_gzip',
      label: `Auth modal closure gzip (${metrics.authModalClosureChunks.length} chunks)`,
      actualBytes: metrics.authModalClosureGzipBytes,
      budgetBytes: budgets.authModalClosureMaxGzipBytes
    }
  ].map((c) => {
    const deltaBytes = c.budgetBytes - c.actualBytes;
    const ok = c.actualBytes <= c.budgetBytes;
    return { ...c, deltaBytes, ok };
  });

  const violations = checks.filter((c) => !c.ok);
  const missingEntryPrecacheAssets = Array.isArray(metrics.missingEntryPrecacheAssets)
    ? metrics.missingEntryPrecacheAssets
    : [];
  return {
    ok: violations.length === 0 && missingEntryPrecacheAssets.length === 0,
    checks,
    violations,
    missingEntryPrecacheAssets
  };
}

export function formatSummaryTable(evaluation) {
  const rows = evaluation.checks.map((c) => [
    c.label,
    formatBytes(c.actualBytes),
    formatBytes(c.budgetBytes),
    c.ok ? `+${formatBytes(c.deltaBytes)} left` : `-${formatBytes(Math.abs(c.deltaBytes))} over`,
    c.ok ? 'PASS' : 'FAIL'
  ]);
  const headers = ['Metric', 'Actual', 'Budget', 'Headroom', 'Status'];
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmtRow = (cols) => `| ${cols.map((val, i) => val.padEnd(widths[i])).join(' | ')} |`;
  const sep = `|-${widths.map((w) => '-'.repeat(w)).join('-|-')}-|`;
  return [fmtRow(headers), sep, ...rows.map(fmtRow)].join('\n');
}

export function runBudgetCheck({
  distDir = path.join(DEFAULT_ROOT, 'dist'),
  configPath = path.join(DEFAULT_ROOT, 'bundle-budgets.json'),
  log = console.log,
  errorLog = console.error
} = {}) {
  const budgets = loadBudgetConfig(configPath);
  const metrics = inspectDist(distDir);
  const evaluation = evaluateBudgets(metrics, budgets);
  const table = formatSummaryTable(evaluation);

  log('\nBundle & Precache Budget Report\n');
  log(table);
  log('');

  if (!evaluation.ok) {
    const totalFailures = evaluation.violations.length + evaluation.missingEntryPrecacheAssets.length;
    errorLog(`Bundle budget check FAILED (${totalFailures} violation(s)):`);
    for (const v of evaluation.violations) {
      errorLog(`  - ${v.label}: ${formatBytes(v.actualBytes)} exceeds budget ${formatBytes(v.budgetBytes)} by ${formatBytes(v.actualBytes - v.budgetBytes)}`);
    }
    for (const missingAsset of evaluation.missingEntryPrecacheAssets) {
      errorLog(`  - Missing entry asset in dist/sw.js precacheAndRoute: ${missingAsset}`);
    }
  } else {
    log('All bundle and Workbox precache budgets passed.');
  }

  return { budgets, metrics, evaluation, table };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dist' && argv[i + 1]) opts.distDir = path.resolve(argv[++i]);
    else if (argv[i] === '--config' && argv[i + 1]) opts.configPath = path.resolve(argv[++i]);
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const { evaluation } = runBudgetCheck(parseCliArgs(process.argv.slice(2)));
    process.exit(evaluation.ok ? 0 : 1);
  } catch (err) {
    console.error(`Bundle budget check error: ${err.message}`);
    process.exit(1);
  }
}
