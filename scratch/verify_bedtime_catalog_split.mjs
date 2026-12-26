/**
 * Regression test: Split Bedtime Catalog into Lean Realms & Lazy Procedural Fallback
 *
 * Verifies:
 * 1. Client views, services, storeCatalogs, CSS @source, and icon scanner reference
 *    the lean bedtimeUiCatalog / bedtimeRealms modules instead of the full barrel.
 * 2. Compatibility barrels (shared/storyEngine/bedtimeCatalog.js and src/data/bedtimeStoryData.js)
 *    preserve all legacy exports and parity contracts.
 * 3. Built dist/assets/ emits a lean eager bedtimeUiCatalog-*.js chunk strictly below
 *    byte/gzip budgets with zero offline prose bank markers, and a separate lazy
 *    bedtimeProceduralFallback-*.js chunk never statically imported by any chunk.
 * 4. Synchronous realm lookups (canonical, extended, aliased) and offline fallback paths
 *    (runEngineInBrowser, generateAct, generateBedtimeStory, createOfflineAct) work end-to-end.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

const MAX_EAGER_CATALOG_RAW_BYTES = 48_000;
const MAX_EAGER_CATALOG_GZIP_BYTES = 14_500;

const FORBIDDEN_OFFLINE_PROSE_MARKERS = [
  'PLOT_ARCHETYPES',
  'BEDTIME_OPENING_BANKS',
  'BEDTIME_WHISPER_BANKS',
  'BANNED_BEDTIME_STOCK_PHRASES',
  'generateProceduralBedtimeStory',
  'generateFullBedtimeStory',
  'The Lost Baby Constellation',
  'Deep dusk settled softly over the horizon',
  'Every brave explorer knows that true comfort begins'
];

console.log('🧪 Running Bedtime Catalog Split & Lazy Fallback Verification...');

// 1. Static import hygiene
const viewSrc = readRepoFile('src/views/BedtimeStoryView.js');
assert.ok(
  viewSrc.includes("from '../data/bedtimeUiCatalog.js'"),
  'BedtimeStoryView.js must import from ../data/bedtimeUiCatalog.js'
);
assert.ok(
  !viewSrc.includes('bedtimeStoryData.js'),
  'BedtimeStoryView.js must not import bedtimeStoryData.js'
);

const serviceSrc = readRepoFile('src/services/bedtimeStoryService.js');
assert.ok(
  serviceSrc.includes("from '../data/bedtimeUiCatalog.js'"),
  'bedtimeStoryService.js must import from ../data/bedtimeUiCatalog.js'
);
assert.ok(
  !serviceSrc.includes('bedtimeStoryData.js'),
  'bedtimeStoryService.js must not import bedtimeStoryData.js'
);
assert.ok(
  serviceSrc.includes("import('../../shared/storyEngine/bedtimeProceduralFallback.js')"),
  'bedtimeStoryService.js must dynamically import bedtimeProceduralFallback.js'
);
assert.ok(
  !/^import\s+[^;]*bedtimeProceduralFallback\.js/m.test(serviceSrc),
  'bedtimeStoryService.js must not statically import bedtimeProceduralFallback.js'
);

const storeCatalogsSrc = readRepoFile('src/state/storeCatalogs.js');
assert.ok(
  storeCatalogsSrc.includes("bedtimeStory: () => import('../data/bedtimeUiCatalog.js')"),
  'storeCatalogs.js LOADERS.bedtimeStory must point to ../data/bedtimeUiCatalog.js'
);
assert.ok(
  storeCatalogsSrc.includes("bedtimeStory: '../data/bedtimeUiCatalog.js'"),
  'storeCatalogs.js NODE_PATHS.bedtimeStory must point to ../data/bedtimeUiCatalog.js'
);

const cssSrc = readRepoFile('src/styles/bedtimeStory.css');
assert.ok(
  cssSrc.includes("@source '../data/bedtimeUiCatalog.js';"),
  'bedtimeStory.css must include @source for bedtimeUiCatalog.js'
);

const iconScriptSrc = readRepoFile('scripts/build-icon-subset.mjs');
assert.ok(
  iconScriptSrc.includes("shared/storyEngine/bedtimeRealms.js"),
  'scripts/build-icon-subset.mjs must scan shared/storyEngine/bedtimeRealms.js'
);

console.log('  ✅ 1. Static imports, CSS @source, and icon scanner point to lean bedtime catalog modules');

// 2. Compatibility barrels & synchronous realm lookups
const uiCatalog = await import('../src/data/bedtimeUiCatalog.js');
const compatData = await import('../src/data/bedtimeStoryData.js');
const sharedCatalog = await import('../shared/storyEngine/bedtimeCatalog.js');

assert.equal(uiCatalog.BEDTIME_REALMS.length, 4, 'BEDTIME_REALMS keeps 4 canonical realms');
assert.equal(uiCatalog.getBedtimeRealm('space').id, 'space');
assert.equal(uiCatalog.getBedtimeRealm('whispering_woods').id, 'whispering_woods');
assert.equal(uiCatalog.getBedtimeRealm('crystal_caverns').id, 'crystal_caverns');
assert.equal(uiCatalog.getBedtimeRealm('crystal_cavern').id, 'crystal_caverns');
assert.equal(uiCatalog.getBedtimeRealm('coral_garden').id, 'coral_garden');
assert.equal(uiCatalog.getBedtimeRealm('coral_sanctuary').id, 'coral_garden');
assert.equal(uiCatalog.BEDTIME_REALMS.find((r) => r.id === 'whispering_woods')?.id, 'whispering_woods');
assert.equal(uiCatalog.BEDTIME_REALMS.find((r) => r.id === 'crystal_caverns')?.id, 'crystal_caverns');
assert.equal(uiCatalog.BEDTIME_REALMS, compatData.BEDTIME_REALMS, 'barrel re-exports identical BEDTIME_REALMS reference');
assert.equal(uiCatalog.CONSTELLATION_STICKERS, compatData.CONSTELLATION_STICKERS, 'barrel re-exports identical CONSTELLATION_STICKERS');
assert.equal(typeof compatData.generateProceduralBedtimeStory, 'function');
assert.equal(typeof compatData.generateFullBedtimeStory, 'function');
assert.equal(typeof sharedCatalog.generateProceduralBedtimeStory, 'function');
assert.equal(typeof sharedCatalog.generateFullBedtimeStory, 'function');
assert.ok(
  readRepoFile('src/data/bedtimeStoryData.js').includes('../../shared/storyEngine/bedtimeCatalog.js'),
  'src/data/bedtimeStoryData.js must continue referencing ../../shared/storyEngine/bedtimeCatalog.js'
);

console.log('  ✅ 2. Compatibility barrels and synchronous canonical/extended/alias realm lookups work');

// 3. Built dist/ bundle regression checks
const distAssetsDir = path.join(rootDir, 'dist', 'assets');
if (fs.existsSync(distAssetsDir)) {
  const jsFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));

  const legacyChunks = jsFiles.filter((f) => /^bedtimeStoryData-.*\.js$/.test(f));
  assert.equal(
    legacyChunks.length,
    0,
    `Built dist/assets/ must not emit legacy bedtimeStoryData chunk (found: ${legacyChunks.join(', ')})`
  );

  const uiChunks = jsFiles.filter((f) => /^bedtimeUiCatalog-.*\.js$/.test(f));
  assert.equal(
    uiChunks.length,
    1,
    `Expected exactly 1 bedtimeUiCatalog-*.js chunk in dist/assets/, found: ${uiChunks.join(', ') || 'none'}`
  );
  const uiChunkFile = uiChunks[0];
  const uiChunkBuf = fs.readFileSync(path.join(distAssetsDir, uiChunkFile));
  const uiChunkSrc = uiChunkBuf.toString('utf8');
  const uiChunkGzip = gzipSync(uiChunkBuf, { level: 9 }).length;

  assert.ok(
    uiChunkBuf.length <= MAX_EAGER_CATALOG_RAW_BYTES,
    `${uiChunkFile} raw size ${uiChunkBuf.length} B exceeds budget ${MAX_EAGER_CATALOG_RAW_BYTES} B`
  );
  assert.ok(
    uiChunkGzip <= MAX_EAGER_CATALOG_GZIP_BYTES,
    `${uiChunkFile} gzip size ${uiChunkGzip} B exceeds budget ${MAX_EAGER_CATALOG_GZIP_BYTES} B`
  );

  for (const marker of FORBIDDEN_OFFLINE_PROSE_MARKERS) {
    assert.ok(
      !uiChunkSrc.includes(marker),
      `${uiChunkFile} must not contain offline procedural marker "${marker}"`
    );
  }

  const fallbackChunks = jsFiles.filter((f) => /^bedtimeProceduralFallback-.*\.js$/.test(f));
  assert.equal(
    fallbackChunks.length,
    1,
    `Expected exactly 1 lazy bedtimeProceduralFallback-*.js chunk in dist/assets/, found: ${fallbackChunks.join(', ') || 'none'}`
  );
  const fallbackChunkFile = fallbackChunks[0];
  const fallbackChunkSrc = fs.readFileSync(path.join(distAssetsDir, fallbackChunkFile), 'utf8');
  assert.ok(
    fallbackChunkSrc.includes('The Lost Baby Constellation'),
    `${fallbackChunkFile} must contain the offline procedural plot archetypes`
  );

  const staticImportFallbackRe = new RegExp(
    `\\b(?:import|export)\\s*(?:[^;"'\\n]*?\\bfrom\\s*)?["']\\.\\/${fallbackChunkFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`
  );
  let dynamicImporterCount = 0;
  for (const file of jsFiles) {
    if (file === fallbackChunkFile) continue;
    const content = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
    assert.ok(
      !staticImportFallbackRe.test(content),
      `Chunk ${file} must not statically import lazy ${fallbackChunkFile}`
    );
    if (content.includes(fallbackChunkFile)) {
      dynamicImporterCount += 1;
    }
  }
  assert.ok(
    dynamicImporterCount >= 1,
    `Expected at least one chunk to dynamically import ${fallbackChunkFile}`
  );

  console.log(
    `  ✅ 3. Built dist/ verified: ${uiChunkFile} is ${(uiChunkBuf.length / 1024).toFixed(2)} KiB raw / ${(uiChunkGzip / 1024).toFixed(2)} KiB gzip (<= ${(MAX_EAGER_CATALOG_RAW_BYTES / 1024).toFixed(2)} / ${(MAX_EAGER_CATALOG_GZIP_BYTES / 1024).toFixed(2)} KiB) and ${fallbackChunkFile} is strictly lazy`
  );
} else {
  console.log('  ⏭️  3. dist/assets not found; skipping built bundle assertions (run npm run build first)');
}

// 4. Runtime fallback verification
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const realm = uiCatalog.getBedtimeRealm('whispering_woods');
const moral = uiCatalog.BEDTIME_MORALS[0];

// 4a. Synchronous createOfflineAct (Node test contract)
const syncAct = bedtimeStoryService.createOfflineAct(1, realm, moral, 'Maya', 'Rex', '', '', { deterministicSeed: 1234 });
assert.equal(syncAct.chapterNumber, 1);
assert.ok(syncAct.chapterText.includes('Maya'), 'createOfflineAct includes heroName');
assert.ok(syncAct.svgArt.includes('<svg'), 'createOfflineAct includes fallback SVG');

// 4b. Async generateBedtimeStory offline fallback returns valid 4-chapter story
const fullStory = await bedtimeStoryService.generateBedtimeStory({
  realmId: 'whispering_woods',
  moralId: moral.id,
  heroName: 'Maya',
  userChoices: ['Glow-Moss Lantern']
});
assert.equal(fullStory.success, true);
assert.equal(fullStory.realmId, 'whispering_woods');
assert.equal(fullStory.chapters.length, 4, 'generateBedtimeStory offline fallback returns 4 chapters');
assert.equal(fullStory.chapters[3].isSleepingEnd, true, 'chapter 4 marks isSleepingEnd');

// 4c. Async generateAct fallback path (when both server route and runEngineInBrowser fail)
const prevRunEngine = bedtimeStoryService.runEngineInBrowser;
const prevWaitSheet = bedtimeStoryService.waitForCharacterSheet;
const prevHydrate = bedtimeStoryService.hydrateChapterVisuals;
try {
  bedtimeStoryService.activeSession = {
    id: 'test_fallback_session',
    heroId: 'hero_1',
    heroName: 'Maya',
    petId: '1',
    petName: 'Rex',
    realmId: 'crystal_caverns',
    moralId: moral.id,
    customWish: '',
    userChoices: [],
    chapterSummaries: [],
    childContext: { antiRepetition: { deterministicSeed: 4321 } }
  };
  bedtimeStoryService.runEngineInBrowser = async () => {
    throw new Error('simulated in-browser engine failure');
  };
  bedtimeStoryService.waitForCharacterSheet = async () => '';
  bedtimeStoryService.hydrateChapterVisuals = () => {};

  const fallbackAct = await bedtimeStoryService.generateAct(2, 'Amber Crystal Lantern');
  assert.equal(fallbackAct.chapterNumber, 2);
  assert.ok(fallbackAct.chapterText.includes('Maya'), 'generateAct last-resort fallback includes heroName');
  assert.ok(fallbackAct.svgArt.includes('<svg'), 'generateAct last-resort fallback includes SVG');
} finally {
  bedtimeStoryService.runEngineInBrowser = prevRunEngine;
  bedtimeStoryService.waitForCharacterSheet = prevWaitSheet;
  bedtimeStoryService.hydrateChapterVisuals = prevHydrate;
  bedtimeStoryService.clearSession();
}

console.log('  ✅ 4. Runtime offline fallback paths (createOfflineAct, generateBedtimeStory, generateAct) passed');
console.log('\n✅ All Bedtime Catalog Split & Lazy Fallback checks passed');
process.exit(0);
