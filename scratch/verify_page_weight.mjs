// Page weight: the app script is compressed by the server, pet pictures are small WebP files, and they are only
// downloaded when a screen shows pets (they used to be preloaded on every page: about 25 MB).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';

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

await test('the icon font is downloaded with only the icons the app uses, and the list is up to date', async () => {
  const { build, scanIconNames } = await import('../scripts/build-icon-subset.mjs');
  const { stale, names } = build({ check: true });
  assert.equal(stale, false, 'run `node scripts/build-icon-subset.mjs` after adding an icon');
  assert.ok(names.length > 100 && names.length < 1500, `${names.length} icons`);
  const html = readFileSync('index.html', 'utf8');
  const link = html.match(/href="(https:\/\/fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined[^"]*)"/)[1];
  assert.ok(link.includes('icon_names=') && link.includes('opsz,wght,FILL,GRAD@24,600,0..1,0'), link.slice(0, 120));
  const listed = link.split('icon_names=')[1].split('&')[0].split(',');
  assert.deepEqual(listed, [...listed].sort(), 'Google needs the names sorted');
  for (const must of ['home', 'pets', 'auto_stories', 'shield', 'stars', 'volume_up', 'rocket_launch']) assert.ok(listed.includes(must), must);
  assert.deepEqual(scanIconNames(), names);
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
  assert.equal((ai.match(/safeIconName\(parsed\.(icon|iconSymbol)/g) || []).length, 5);
});

if (failures) { console.error(`\n❌ ${failures} page weight check(s) failed`); process.exit(1); }
console.log('\n✅ Page weight checks passed');
process.exit(0);
