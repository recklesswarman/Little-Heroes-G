// Page weight: the app script is compressed by the server, pet pictures are small WebP files, and they are only
// downloaded when a screen shows pets (they used to be preloaded on every page: about 25 MB).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

await test('the server compresses responses (gzip/brotli) before serving the app files', () => {
  const server = readFileSync('server.js', 'utf8');
  assert.match(server, /^import compression from 'compression';$/m);
  const use = server.indexOf('app.use(compression())');
  assert.ok(use > 0, 'compression middleware is mounted');
  assert.ok(use < server.indexOf('express.static(distPath'), 'before the static files');
  assert.ok(use < server.indexOf("app.use('/api'"), 'before the API routes');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(pkg.dependencies.compression, 'a runtime dependency (App Hosting installs dependencies only)');
});

await test('every pet picture is a small WebP, with a PNG fallback next to it', async () => {
  const { PETS_DATABASE } = await import('../src/data/petsData.js');
  assert.ok(PETS_DATABASE.length >= 20);
  let total = 0;
  for (const pet of PETS_DATABASE) {
    assert.match(pet.avatar, /^assets\/pets\/[a-z0-9_-]+\.webp$/, pet.avatar);
    const file = `public/${pet.avatar}`;
    assert.ok(existsSync(file), file);
    const size = statSync(file).size;
    assert.ok(size < 80 * 1024, `${file} is ${size} bytes`);
    total += size;
    assert.ok(existsSync(file.replace(/\.webp$/, '.png')), 'PNG fallback kept for saved paths and the error fallback');
  }
  assert.ok(total < 2 * 1024 * 1024, `all pets together ${total} bytes`);
  for (const f of readdirSync('public/assets/pets').filter(n => n.endsWith('.png'))) {
    assert.ok(statSync(`public/assets/pets/${f}`).size < 700 * 1024, `${f} was shrunk (the old ones were about 1.1 MB)`);
  }
});

await test('no code points at a pet PNG any more, except the picture error fallback', () => {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(`${dir}/${d.name}`) : (d.name.endsWith('.js') ? [`${dir}/${d.name}`] : []));
  const offenders = [];
  for (const f of walk('src')) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/assets\/pets\/(?:\$\{[^}]*\}|[A-Za-z0-9_-]+)\.png/.test(line) && !line.includes('onerror')) offenders.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

await test('the sanctuary preloads pet pictures when it is first drawn, not when the app loads', async () => {
  const src = readFileSync('src/components/PetSanctuaryCanvas.js', 'utf8');
  assert.ok(!/^preloadPetSprites\(\);/m.test(src), 'no top-level preload call');
  const RealImage = globalThis.Image;
  const made = [];
  globalThis.Image = class { constructor() { made.push(this); } set src(v) { this._src = v; } get src() { return this._src; } };
  try {
    const mod = await import('../src/components/PetSanctuaryCanvas.js');
    assert.equal(made.filter(i => /assets\/pets\//.test(i.src || '')).length, 0, 'importing it downloads nothing');
    mod.preloadPetSprites();
    const petImgs = made.filter(i => /assets\/pets\/.*\.webp$/.test(i.src || ''));
    assert.ok(petImgs.length >= 20, `preloads the pets when asked (${petImgs.length})`);
    const before = made.length;
    mod.preloadPetSprites();
    assert.equal(made.length, before, 'only once');
  } finally { globalThis.Image = RealImage; }
});

await test('the icon font is subsetted at build time with only the icons the app uses', async () => {
  const { scanIconNames, fontHref, ICON_FONT_HREF_PLACEHOLDER } = await import('../scripts/build-icon-subset.mjs');
  const { materialIconSubsetPlugin } = await import('../vite.config.js');
  const names = scanIconNames();
  assert.ok(names.length > 100 && names.length < 400, `${names.length} icons`);
  const rawHtml = readFileSync('index.html', 'utf8');
  assert.equal(rawHtml.split(ICON_FONT_HREF_PLACEHOLDER).length - 1, 1, 'index.html uses static placeholder in deferred Material Symbols meta tag');
  assert.ok(!rawHtml.includes('icon_names='), 'index.html does not commit a hardcoded icon_names list');
  const plugin = materialIconSubsetPlugin();
  const transformedHtml = plugin.transformIndexHtml(rawHtml);
  assert.ok(!transformedHtml.includes(ICON_FONT_HREF_PLACEHOLDER), 'Vite HTML transform replaces all icon font placeholders');
  const link = transformedHtml.match(/<meta\b[^>]*name="lh-google-fonts-icons"[^>]*content="(https:\/\/fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined[^"]*)"[^>]*>/)[1];
  assert.equal(link, fontHref(names), 'transformed HTML uses exact fontHref(scanIconNames())');
  assert.ok(link.includes('icon_names=') && link.includes('opsz,wght,FILL,GRAD@24,600,0..1,0'), link.slice(0, 120));
  assert.ok(link.includes('&display=swap'), 'icon font uses display=swap instead of display=block');
  assert.ok(!link.includes('&display=block'), 'icon font does not use display=block');
  const listed = link.split('icon_names=')[1].split('&')[0].split(',');
  assert.deepEqual(listed, [...listed].sort(), 'Google needs the names sorted');
  for (const must of ['home', 'pets', 'auto_stories', 'shield', 'stars', 'volume_up', 'rocket_launch']) assert.ok(listed.includes(must), must);
  for (const excluded of ['function', 'http', 'input', '2d']) assert.ok(!listed.includes(excluded), `non-icon token "${excluded}" should be excluded`);
  const injectedModule = plugin.load('src/data/materialIconSubset.js');
  assert.ok(typeof injectedModule === 'string' && injectedModule.includes('export const MATERIAL_ICON_NAMES'), 'Vite plugin injects browser-safe materialIconSubset module');
  assert.ok(!injectedModule.includes('build-icon-subset.mjs'), 'injected browser module has no Node script imports');
  if (existsSync('dist/index.html')) {
    const distHtml = readFileSync('dist/index.html', 'utf8');
    assert.ok(!distHtml.includes(ICON_FONT_HREF_PLACEHOLDER), 'dist/index.html has no unreplaced icon placeholder');
    assert.ok(distHtml.includes(fontHref(names)), 'dist/index.html contains the subsetted Material Symbols URL');
  }
});

await test('Google Fonts are deferred until after mount, splash uses system fonts, and optional reading fonts load on demand', async () => {
  const { materialIconSubsetPlugin } = await import('../vite.config.js');
  const html = materialIconSubsetPlugin().transformIndexHtml(readFileSync('index.html', 'utf8'));
  const htmlWithoutNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  const eagerFontLinks = [...htmlWithoutNoscript.matchAll(/<link\b[^>]*href="https:\/\/fonts\.googleapis\.com\/css2[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(eagerFontLinks.length, 0, 'zero eager Google Fonts stylesheet links outside <noscript>');
  const eagerFontPreconnects = [...htmlWithoutNoscript.matchAll(/<link\b[^>]*rel="preconnect"[^>]*href="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(eagerFontPreconnects.length, 0, 'zero eager Google Fonts preconnect links in <head>');
  const deferredTextMeta = htmlWithoutNoscript.match(/<meta\b[^>]*name="lh-google-fonts-text"[^>]*content="(https:\/\/fonts\.googleapis\.com\/css2[^"]*)"[^>]*>/);
  const deferredIconsMeta = htmlWithoutNoscript.match(/<meta\b[^>]*name="lh-google-fonts-icons"[^>]*content="(https:\/\/fonts\.googleapis\.com\/css2[^"]*)"[^>]*>/);
  assert.ok(deferredTextMeta, 'deferred text Google Fonts meta tag present');
  assert.ok(deferredIconsMeta, 'deferred Material Symbols meta tag present');
  assert.ok(deferredTextMeta[1].includes('display=swap'), 'deferred text Google Fonts URL uses display=swap');
  assert.ok(deferredIconsMeta[1].includes('display=swap'), 'deferred Material Symbols URL uses display=swap');
  const splashMatch = html.match(/<div id="app"[^>]*>\s*<div style="([^"]+)"/);
  assert.ok(splashMatch, 'inline splash container present in index.html');
  assert.ok(splashMatch[1].includes('font-family: system-ui, -apple-system, sans-serif'), 'inline splash uses system fonts');
  assert.ok(!splashMatch[1].includes('Plus Jakarta Sans'), 'inline splash does not request Plus Jakarta Sans');
  const noscriptMatch = html.match(/<noscript>[\s\S]*?<\/noscript>/);
  assert.ok(noscriptMatch, 'noscript fallback block present');
  assert.match(noscriptMatch[0], /fonts\.googleapis\.com\/css2\?family=Plus\+Jakarta\+Sans/, 'noscript keeps text font fallback');
  assert.ok(!noscriptMatch[0].includes('Material+Symbols+Outlined'), 'noscript does not duplicate Material Symbols Outlined URL');
  const iconFontUrls = [...html.matchAll(/fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined/g)];
  assert.equal(iconFontUrls.length, 1, 'index.html contains only one Material Symbols Outlined URL');
  assert.match(html, /<link\b[^>]*rel="icon"[^>]*href="favicon-32\.png"/, 'page favicon uses lightweight favicon-32.png');
  assert.match(html, /<link\b[^>]*rel="apple-touch-icon"[^>]*href="icon-192\.png"/, 'apple-touch-icon uses icon-192.png');
  assert.ok(!html.includes('Atkinson+Hyperlegible'), 'Atkinson Hyperlegible is deferred until reading-font-mode is enabled');
  const mainJs = readFileSync('src/main.js', 'utf8');
  assert.ok(mainJs.includes('function loadDeferredGoogleFonts()'), 'src/main.js defines loadDeferredGoogleFonts()');
  assert.ok(mainJs.includes('scheduleOnLoadOrIdle(() => loadDeferredGoogleFonts())'), 'src/main.js schedules deferred Google Fonts via scheduleOnLoadOrIdle');
  assert.ok(!/^import [^;]*@fontsource\/andika/m.test(mainJs), 'no static @fontsource/andika imports in src/main.js');
});

await test('PWA icons and favicon are valid compressed PNGs within size budgets', () => {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const specs = [
    { path: 'public/favicon-32.png', width: 32, height: 32, maxBytes: 4 * 1024 },
    { path: 'public/icon-192.png', width: 192, height: 192, maxBytes: 25 * 1024 },
    { path: 'public/icon-512.png', width: 512, height: 512, maxBytes: 80 * 1024 }
  ];
  for (const spec of specs) {
    assert.ok(existsSync(spec.path), `${spec.path} exists`);
    const buf = readFileSync(spec.path);
    assert.ok(buf.subarray(0, 8).equals(PNG_SIG), `${spec.path} has valid PNG signature`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, spec.width, `${spec.path} width is ${spec.width}`);
    assert.equal(height, spec.height, `${spec.path} height is ${spec.height}`);
    assert.ok(buf.length <= spec.maxBytes, `${spec.path} is ${buf.length} bytes (budget <= ${spec.maxBytes})`);
  }
});

await test('an icon name from the AI (or saved data) that is not in the font falls back to a real icon', async () => {
  const { safeIconName, MATERIAL_ICON_NAMES } = await import('../src/data/materialIconSubset.js');
  assert.equal(safeIconName('rocket_launch'), 'rocket_launch');
  assert.equal(safeIconName(' Shield '), 'shield');
  assert.equal(safeIconName('unicorn_glitter_party'), 'stars');
  assert.equal(safeIconName('unicorn_glitter_party', 'shield'), 'shield');
  assert.equal(safeIconName('unicorn_glitter_party', 'also_not_an_icon'), 'stars');
  assert.equal(safeIconName(null), 'stars');
  assert.ok(MATERIAL_ICON_NAMES.includes('stars'));
  const ai = readFileSync('src/services/firebaseAILogicService.js', 'utf8');
  assert.ok(!/if \(parsed\.icon\) icon = parsed\.icon;/.test(ai), 'no model icon is used unchecked');
  assert.ok(!/iconName = parsed\.iconSymbol;/.test(ai));
  assert.equal((ai.match(/safeIconName\(parsed\.(icon|iconSymbol)/g) || []).length, 4);
});

await test('the heavy libraries load on the screens that use them, not with the app script', async () => {
  const charts = readFileSync('src/components/ParentAnalyticsCharts.js', 'utf8');
  assert.ok(!/^import [^;]*from 'echarts/m.test(charts), 'no static ECharts import');
  assert.ok(!/^import [^;]*echartsSetup/m.test(charts), 'no static echartsSetup import');
  assert.ok(!/import\(\s*['"]echarts\//.test(charts), 'no dynamic ECharts barrel imports (use lazy echartsSetup wrapper for tree-shaking)');
  assert.ok(charts.includes("import('./echartsSetup.js')"), 'ParentAnalyticsCharts.js dynamically imports ./echartsSetup.js');
  const battle = readFileSync('src/services/hanaBattle3DService.js', 'utf8');
  assert.ok(!/^import [^;]*from '@splinetool\/runtime'/m.test(battle), 'no static Spline import');
  assert.ok(battle.includes("await import('@splinetool/runtime')"));
  const profile = readFileSync('src/views/ProfileView.js', 'utf8');
  assert.ok(!/^import [^;]*heroAvatarMaker/m.test(profile), 'the avatar maker is not imported up front');
  assert.ok(profile.includes("import('../services/heroAvatarMaker.js')"));
  const avatarMaker = readFileSync('src/services/heroAvatarMaker.js', 'utf8');
  assert.ok(!/^import [^;]*from '@dicebear\/(?!core')[^']*'/m.test(avatarMaker), 'heroAvatarMaker.js has no static @dicebear/* style imports');
  for (const pkg of ['adventurer', 'big-smile', 'fun-emoji', 'bottts', 'pixel-art']) {
    assert.ok(avatarMaker.includes(`import('@dicebear/${pkg}')`), `heroAvatarMaker.js dynamically imports @dicebear/${pkg}`);
  }
  // anything else that imports these up front would pull them back into the main script
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(`${dir}/${d.name}`) : (d.name.endsWith('.js') ? [`${dir}/${d.name}`] : []));
  for (const f of walk('src')) {
    const t = readFileSync(f, 'utf8');
    if (!f.endsWith('echartsSetup.js')) {
      assert.ok(!/^import [^;]*from 'echarts[^']*'/m.test(t), `${f} imports ECharts up front`);
    }
    if (!f.endsWith('heroAvatarMaker.js')) {
      assert.ok(!/^import [^;]*from '@dicebear\/[^']*'/m.test(t), `${f} imports DiceBear up front`);
    }
    assert.ok(!/^import [^;]*from '@splinetool\/runtime'/m.test(t), `${f} imports Spline up front`);
    assert.ok(!/^import [^;]*heroAvatarMaker/m.test(t), `${f} imports the avatar maker up front`);
    assert.ok(!/^import [^;]*echartsSetup/m.test(t), `${f} imports echartsSetup up front`);
  }
});

await test('chart options need no ECharts code (plain gradients), so they can be built before the library loads', async () => {
  const mod = await import('../src/components/ParentAnalyticsCharts.js');
  const opt = mod.getRoutineConsistencyOption({ dates: ['a', 'b'], completionRates: [50, 80], streaks: [1, 2], milestones: [], is30d: false });
  const bar = opt.series.find(x => x.type === 'bar');
  assert.deepEqual(bar.itemStyle.color, { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: '#54e98a' }, { offset: 1, color: '#16a34a' }] });
  assert.equal(typeof mod.loadEcharts, 'function');
  const echarts = await mod.loadEcharts();
  assert.equal(typeof echarts.init, 'function', 'the library still loads');
  assert.equal(await mod.loadEcharts(), echarts, 'once');
});

await test('entry CSS is scoped to startup files and loads without blocking render in dist/index.html', () => {
  const indexCss = readFileSync('src/styles/index.css', 'utf8');
  assert.ok(!/@source\s+['"]\.\.\/['"]\s*;/.test(indexCss), "src/styles/index.css must not scan all of src/ via @source '../'");
  assert.ok(!/will-change:\s*transform/.test(indexCss), 'src/styles/index.css must not set global will-change: transform');
  const viteCfg = readFileSync('vite.config.js', 'utf8');
  assert.ok(viteCfg.includes('transformIndexHtml') && viteCfg.includes("order: 'post'"), 'vite.config.js configures post transformIndexHtml for non-blocking entry CSS');

  if (existsSync('dist/index.html') && existsSync('dist/assets')) {
    const cssFiles = readdirSync('dist/assets').filter((f) => /^index-[A-Za-z0-9_-]+\.css$/.test(f));
    assert.ok(cssFiles.length >= 1, 'dist/assets/index-*.css exists');
    const cssBuf = readFileSync(`dist/assets/${cssFiles[0]}`);
    const gzKb = gzipSync(cssBuf).length / 1024;
    assert.ok(gzKb <= 20, `dist/assets/${cssFiles[0]} is ${gzKb.toFixed(2)} kB gzip (budget <= 20 kB)`);

    const distHtml = readFileSync('dist/index.html', 'utf8');
    const withoutNoscript = distHtml.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
    const entryLinks = [...withoutNoscript.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="[^"]*assets\/index-[^"]+\.css"[^>]*>/g)].map((m) => m[0]);
    assert.equal(entryLinks.length, 1, 'dist/index.html has one entry CSS link outside <noscript>');
    assert.ok(entryLinks[0].includes('media="print"'), 'entry CSS link uses media="print"');
    assert.ok(entryLinks[0].includes("onload=\"this.media='all'\""), 'entry CSS link swaps media on load');
    assert.match(withoutNoscript, /<link\b[^>]*rel="preload"[^>]*as="style"[^>]*href="[^"]*assets\/index-[^"]+\.css"[^>]*>/, 'entry CSS has preload hint');
    assert.match(distHtml, /<noscript>\s*<link\b[^>]*rel="stylesheet"[^>]*href="[^"]*assets\/index-[^"]+\.css"[^>]*>\s*<\/noscript>/, 'entry CSS has <noscript> fallback');
  }
});

if (failures) { console.error(`\n❌ ${failures} page weight check(s) failed`); process.exit(1); }
console.log('\n✅ Page weight checks passed');
process.exit(0);
