// Screen-by-screen loading: main.js imports only the Dashboard directly; every other screen is its own file,
// fetched the first time it opens (src/views/viewRegistry.js). Also: the Live Rex face uses the same pet picture
// address as the rest of the app, so Rex isn't downloaded twice.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const main = readFileSync('src/main.js', 'utf8');
const lazyCalls = [...main.matchAll(/lazyView\('([a-z_]+)', '([A-Za-z]+)', '([A-Za-z]+)'\)/g)].map((m) => m.slice(1));

await test('main.js imports the Dashboard directly and no other screen', () => {
  const viewImports = [...main.matchAll(/^import [^;]* from '\.\/views\/([A-Za-z]+)\.js';$/gm)].map((m) => m[1]);
  assert.deepEqual(viewImports.sort(), ['DashboardView', 'fridgeViewNames', 'viewRegistry']);
  assert.ok(!/import\s*\{[^}]*\b(abandonBattleIfRunning|stopFridgeDisplay)\b/.test(main), 'screen helpers come from the loaded module');
});

await test('every lazily loaded screen in the switch is in the registry and exports what main.js calls', async () => {
  const { LAZY_VIEW_KEYS, loadView, loadedView } = await import('../src/views/viewRegistry.js');
  assert.ok(lazyCalls.length >= 17, `found ${lazyCalls.length} lazyView calls`);
  for (const [key, renderName, attachName] of lazyCalls) {
    assert.ok(LAZY_VIEW_KEYS.includes(key), `${key} is registered`);
    const mod = await loadView(key);
    assert.equal(typeof mod[renderName], 'function', `${key}.${renderName}`);
    assert.equal(typeof mod[attachName], 'function', `${key}.${attachName}`);
    assert.equal(loadedView(key), mod);
  }
  const fridge = await loadView('fridge');
  for (const fn of ['renderFridgeDisplayView', 'attachFridgeDisplayListeners', 'stopFridgeDisplay']) assert.equal(typeof fridge[fn], 'function', fn);
  assert.ok(main.includes('abandonViewSession('), 'main.js delegates leave-view cleanup to abandonViewSession()');
  for (const [key, fn] of [
    ['battle', 'abandonBattleIfRunning'],
    ['dance_party', 'abandonDancePartyIfRunning'],
    ['dino_workout', 'abandonDinoWorkoutIfRunning'],
    ['pet_sanctuary', 'abandonPetSanctuaryExpeditionIfRunning'],
    ['world_map', 'abandonSession'],
    ['math_lab', 'abandonSession'],
    ['letter_sounds', 'abandonSession']
  ]) {
    assert.equal(typeof (await loadView(key))[fn], 'function', `${key}.${fn}`);
  }
});

await test('every registered screen is used, and every screen file is reachable', async () => {
  const { LAZY_VIEW_KEYS } = await import('../src/views/viewRegistry.js');
  const used = new Set([...lazyCalls.map((c) => c[0]), 'fridge']);
  for (const key of LAZY_VIEW_KEYS) assert.ok(used.has(key), `${key} is opened somewhere in main.js`);
  const registry = readFileSync('src/views/viewRegistry.js', 'utf8');
  const helpers = new Set(['AndroidAppCard', 'DashboardView', 'viewRegistry', 'fridgeViewNames', 'MealPlannerPanel', 'SettingsTabPanel', 'SpellingWordsPanel', 'StoryControlsPanel', 'TabletInternetCard', 'WeeklyReportCard', 'readAlongPanel']);
  for (const file of readdirSync('src/views')) {
    const name = file.replace(/\.js$/, '');
    if (helpers.has(name)) continue;
    assert.ok(registry.includes(`import('./${file}')`), `${file} is loaded through the registry`);
  }
});

await test('old Pet Pen and Quest Map links open the live Pet Sanctuary and World Map screens', async () => {
  const { resolveRouteFromLocation, resolveCanonicalView } = await import('../src/routing/routeManifest.js');
  const { store } = await import('../src/state/store.js');
  const cases = [['pet_pen', 'pet_sanctuary'], ['pet-pen', 'pet_sanctuary'], ['quest_map', 'world_map'], ['quest-map', 'world_map']];
  for (const [old, live] of cases) {
    assert.equal(resolveCanonicalView(old), live, `navigate('${old}')`);
    assert.equal(resolveRouteFromLocation(`/${old}`, ''), live, `/${old}`);
    assert.equal(resolveRouteFromLocation('/Little-Heroes-G/', `#${old}`), live, `#${old}`);
    // In the app: navigate to the old name, then main.js's switch must render the live screen for it.
    store.navigate(old);
    const view = store.state.activeView;
    assert.ok(main.includes(`case '${view}':`), `main.js renders '${view}' (from ${old})`);
    const afterCase = main.slice(main.indexOf(`case '${view}':`));
    const firstRender = afterCase.match(/lazyView\('([a-z_]+)'/);
    assert.equal(firstRender?.[1], live, `navigate('${old}') shows the ${live} screen`);
  }
  store.navigate('dashboard');
  const { LAZY_VIEW_KEYS } = await import('../src/views/viewRegistry.js');
  assert.ok(!LAZY_VIEW_KEYS.includes('pet_pen') && !LAZY_VIEW_KEYS.includes('quest_map'), 'no loader for the deleted screens');
  assert.ok(!readdirSync('src/views').some((f) => /^(PetPenView|QuestMapView)\.js$/.test(f)), 'the deleted screen files are gone');
});

await test('an unknown screen or a failed fetch reports clearly; the loading card offers a retry', async () => {
  const { loadView, viewLoadFailed, renderViewLoading } = await import('../src/views/viewRegistry.js');
  await assert.rejects(loadView('nope'), /Unknown view/);
  assert.match(renderViewLoading('shop'), /Opening the Shop/);
  assert.match(renderViewLoading('shop'), /aria-busy="true"/);
  assert.equal(viewLoadFailed('shop'), false);
  assert.ok(main.includes("'[data-view-retry]'"), 'retry button is wired');
  assert.ok(main.includes("'vite:preloadError'") && main.includes("sessionStorage.setItem('lh_preload_reload', String(Date.now()))"), 'a stale build reloads, at most once a minute');
  // Cancelling vite:preloadError makes the import resolve to undefined: that must count as a failure, or main.js
  // re-renders forever waiting for a screen that never arrives (seen in the browser before this guard).
  const registry = readFileSync('src/views/viewRegistry.js', 'utf8');
  assert.ok(registry.includes("if (!mod || typeof mod !== 'object') throw new Error("), 'an empty module is a failed load');
});

await test('screen-only CSS loads with its screen chunk (styled on first render), not from the app shell', () => {
  const registry = readFileSync('src/views/viewRegistry.js', 'utf8');
  const shellCss = readFileSync('src/styles/index.css', 'utf8');
  for (const [key, view, css, selector] of [
    ['bedtime_story', 'BedtimeStoryView', 'bedtimeStory', '.lh-reading-now'],
    ['fridge', 'FridgeDisplayView', 'fridgeDisplay', '#fridge-display-root[data-evening="true"]']
  ]) {
    assert.ok(
      registry.includes(`${key}: () => withViewStyles(() => import('./${view}.js'), () => import('../styles/${css}.css'))`),
      `${key} loader waits for ${css}.css together with ${view}.js`
    );
    assert.ok(readFileSync(`src/styles/${css}.css`, 'utf8').includes(selector), `${selector} lives in ${css}.css`);
    assert.ok(!shellCss.includes(selector), `${selector} is no longer in the app shell CSS`);
  }
  assert.match(registry, /loadStyles\(\)\.catch\(/, 'a stylesheet that fails to load never blocks the screen');
});

await test('the fridge route names live outside the fridge screen (still re-exported for old imports)', async () => {
  const { FRIDGE_VIEW_NAMES } = await import('../src/views/fridgeViewNames.js');
  const fridge = await import('../src/views/FridgeDisplayView.js');
  assert.deepEqual(fridge.FRIDGE_VIEW_NAMES, FRIDGE_VIEW_NAMES);
  assert.ok(FRIDGE_VIEW_NAMES.includes('fridge') && FRIDGE_VIEW_NAMES.includes('kiosk'));
});

await test('Rex is fetched from one address: the face and body canvases match the rest of the app', () => {
  const helperSrc = readFileSync('src/utils/petCanvasRendering.js', 'utf8');
  assert.ok(helperSrc.includes('const petImgSrc = `assets/pets/${safePetKey}.webp`;'), 'src/utils/petCanvasRendering.js');
  assert.ok(!helperSrc.includes('resolvePublicAssetUrl('), 'src/utils/petCanvasRendering.js adds no ?v= version tag');
  for (const file of ['src/services/petSkeletalFaceService.js', 'src/services/petSkeletalBodyService.js']) {
    const src = readFileSync(file, 'utf8');
    assert.ok(src.includes('createPetSpriteCache('), `${file} uses shared pet sprite cache`);
    assert.ok(!src.includes('resolvePublicAssetUrl('), `${file} adds no ?v= version tag`);
  }
});

console.log(`\nTEST RESULTS: ${6 - failures} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0); // screen modules leave Firebase handles open
