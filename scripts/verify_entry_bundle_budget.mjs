#!/usr/bin/env node
/**
 * scripts/verify_entry_bundle_budget.mjs
 *
 * Build verification gate (invoked via `npm run verify:bundle-budget` and `postbuild`):
 * 1. Verifies the combined dist/index.html critical path (entry JS + modulepreload JS +
 *    entry CSS) is at or below criticalPathMaxGzipBytes from bundle-budgets.json.
 * 2. Verifies none of the deferred cold-start subsystems (sfx.js, voiceService.js,
 *    petsData.js, digitalRewardsCatalog.js, shared/petPersonas.js,
 *    shared/heroContextPayload.js, or the five ledger sync modules) are
 *    bundled inside dist/assets/index-*.js or any dist/index.html modulepreload chunk.
 * 3. Verifies dist/assets/store-*.js stays below its raw/gzip budgets and does not
 *    re-inline extracted cloud hydration or single-view workflow modules.
 * 4. Verifies dist/assets/HeroHQView-*.js does not statically pull BattleView,
 *    heroAgentService, or firebase-firestore into its static import closure.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import {
  collectStaticImportClosure,
  formatBytes,
  inspectDist,
  loadBudgetConfig
} from './check-bundle-budgets.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_ASSETS = path.join(DIST_DIR, 'assets');
const MAX_STORE_RAW_BYTES = 370 * 1000; // 370 kB raw (down from 439.88 kB baseline)
const MAX_STORE_GZIP_BYTES = 96 * 1000; // 96 kB gzip (down from 111.90 kB baseline)

const FORBIDDEN_SUBSYSTEM_SIGNATURES = [
  ['src/audio/sfx.js', /turbo_groove_track|starlight_serenade_track|synthLightSwitch/],
  ['src/services/voiceService.js', /lh_kokoro_audio_cache_v1|lh_voice_audio_cache_v2/],
  ['src/data/petsData.js', /Titanium Dino Boots|Sunrise Speed Mask|Sunplate Solar Armor/],
  ['src/data/digitalRewardsCatalog.js', /Cosmic Starlight Blaster|Plasma Hydra Blade|Sonic Foam Cannon/],
  ['src/services/ledgerStoreBridge.js', /\[ledgerBridge\] ledger call refused/],
  ['src/services/walletService.js', /\[walletService\] Firestore lazy load notice/],
  ['src/services/ledgerShadow.js', /runInShadow|projectHeroFromServer/],
  ['src/services/streamLifecycleMonitor.js', /classifyWsCloseCode|WATCHED_CHURN_STREAMS/],
  ['src/services/ledgerClient.js', /ledger_outbox_v1/],
  ['shared/petPersonas.js', /volcanic sprint ridge|sunlit meadow hollow|Enthusiastic cartoon dinosaur superhero companion/],
  ['shared/heroContextPayload.js', /timezoneOffsetMinutes\s*:|sanitizeTimezoneOffsetMinutes/]
];

let budgets;
let metrics;
try {
  budgets = loadBudgetConfig(path.join(ROOT, 'bundle-budgets.json'));
  metrics = inspectDist(DIST_DIR);
} catch (err) {
  console.error(`❌ Entry bundle budget check failed: ${err.message}`);
  process.exit(1);
}

const FORBIDDEN_STORE_WORKFLOW_SIGNATURES = [
  ['src/state/workflows/cloudHydration.js', /has been logged out of household by parent|Synced Just Now/],
  ['src/state/workflows/battleWorkflow.js', /Toothbrush AR Battle: Defeated|Mint Knight Badge/],
  ['src/state/workflows/shopWorkflow.js', /Single-Use Treat Purchased|Battle Music Equipped|No servings remaining for this snack/],
  ['src/state/workflows/petSanctuaryWorkflow.js', /DISCOVERED ARTIFACT|New illustrated postcard added to your Journal/],
  ['src/state/workflows/bedtimeStoryWorkflow.js', /Bedtime story completion is already pending parent approval|Completed Bedtime Storybook Adventure/],
  ['src/state/workflows/movementWorkflow.js', /Movement Routine:|task_movement_/],
  ['src/state/workflows/adventureGameWorkflow.js', /task_adventure_|recordAdventureGameMastery\([^)]*\).*task_adventure_|adv_/],
  ['src/state/workflows/workoutWorkflow.js', /Min Dino Circuit|dino_log_/]
];

function findNewestChunk(pattern) {
  if (!existsSync(DIST_ASSETS)) return null;
  const files = readdirSync(DIST_ASSETS).filter((f) => pattern.test(f));
  if (!files.length) return null;
  files.sort((a, b) => statSync(path.join(DIST_ASSETS, b)).mtimeMs - statSync(path.join(DIST_ASSETS, a)).mtimeMs);
  return path.join(DIST_ASSETS, files[0]);
}

const storePath = findNewestChunk(/^store-[A-Za-z0-9_-]+\.js$/);
if (!storePath) {
  console.error('❌ Store bundle budget check failed: dist/assets/store-*.js not found. Run `npm run build` first.');
  process.exit(1);
}

const storeRaw = readFileSync(storePath);
const storeGz = gzipSync(storeRaw);
const storeRawKb = (storeRaw.length / 1000).toFixed(2);
const storeGzKb = (storeGz.length / 1000).toFixed(2);

const failures = [];
const maxCriticalPathGzipBytes = budgets.criticalPathMaxGzipBytes;

if (metrics.criticalPathGzipBytes > maxCriticalPathGzipBytes) {
  failures.push(
    `Combined critical path (${metrics.criticalPathAssets.length} assets) is ${formatBytes(metrics.criticalPathGzipBytes)} (${metrics.criticalPathGzipBytes} B) gzip, exceeding criticalPathMaxGzipBytes ${formatBytes(maxCriticalPathGzipBytes)} (${maxCriticalPathGzipBytes} B).`
  );
}

const criticalJsRelPaths = [
  metrics.criticalPath.entryScript,
  ...metrics.criticalPath.modulepreloadScripts
];

for (const relPath of criticalJsRelPaths) {
  const fullPath = path.join(DIST_DIR, relPath);
  const code = readFileSync(fullPath, 'utf8');
  for (const [label, pattern] of FORBIDDEN_SUBSYSTEM_SIGNATURES) {
    if (pattern.test(code)) {
      failures.push(`Deferred subsystem ${label} was found in critical-path chunk ${relPath}.`);
    }
  }
}

if (storeRaw.length > MAX_STORE_RAW_BYTES) {
  failures.push(
    `Store chunk ${path.basename(storePath)} is ${storeRawKb} kB (${storeRaw.length} B) raw, exceeding the ${(MAX_STORE_RAW_BYTES / 1000).toFixed(2)} kB (${MAX_STORE_RAW_BYTES} B) budget.`
  );
}

if (storeGz.length > MAX_STORE_GZIP_BYTES) {
  failures.push(
    `Store chunk ${path.basename(storePath)} is ${storeGzKb} kB (${storeGz.length} B) gzip, exceeding the ${(MAX_STORE_GZIP_BYTES / 1000).toFixed(2)} kB (${MAX_STORE_GZIP_BYTES} B) budget.`
  );
}

const storeCode = storeRaw.toString('utf8');
for (const [label, pattern] of FORBIDDEN_STORE_WORKFLOW_SIGNATURES) {
  if (pattern.test(storeCode)) {
    failures.push(`Deferred store workflow ${label} was found in store chunk ${path.basename(storePath)}.`);
  }
}

const FORBIDDEN_STORE_STATIC_IMPORTS = [
  'cloudHydration',
  'battleWorkflow',
  'shopWorkflow',
  'petSanctuaryWorkflow',
  'bedtimeStoryWorkflow',
  'movementWorkflow',
  'adventureGameWorkflow',
  'workoutWorkflow'
];
for (const chunkName of FORBIDDEN_STORE_STATIC_IMPORTS) {
  const staticImportRe = new RegExp(`from["']\\./${chunkName}-[A-Za-z0-9_-]+\\.js["']`);
  if (staticImportRe.test(storeCode)) {
    failures.push(`Store chunk ${path.basename(storePath)} statically imports deferred workflow chunk ${chunkName}.`);
  }
}

const FORBIDDEN_HERO_HQ_CLOSURE_PATTERNS = [
  ['BattleView-*.js', /^BattleView-[A-Za-z0-9_-]+\.js$/],
  ['heroAgentService-*.js', /^heroAgentService-[A-Za-z0-9_-]+\.js$/],
  ['firebase-firestore-*.js', /^firebase-firestore-[A-Za-z0-9_-]+\.js$/]
];

const heroHqPath = findNewestChunk(/^HeroHQView-[A-Za-z0-9_-]+\.js$/);
let heroHqClosure = null;
if (!heroHqPath) {
  failures.push('Hero HQ chunk dist/assets/HeroHQView-*.js not found. Run `npm run build` first.');
} else {
  try {
    heroHqClosure = collectStaticImportClosure(DIST_ASSETS, path.basename(heroHqPath));
    for (const chunk of heroHqClosure.chunks) {
      for (const [label, pattern] of FORBIDDEN_HERO_HQ_CLOSURE_PATTERNS) {
        if (pattern.test(chunk.name)) {
          failures.push(
            `Hero HQ chunk ${path.basename(heroHqPath)} statically pulls forbidden chunk ${chunk.name} (matches ${label}) into its static import closure.`
          );
        }
      }
    }
  } catch (err) {
    failures.push(`Failed to inspect Hero HQ static import closure for ${path.basename(heroHqPath)}: ${err.message}`);
  }
}

if (failures.length > 0) {
  console.error('❌ Entry & store bundle budget check failed:');
  for (const msg of failures) {
    console.error(`   - ${msg}`);
  }
  process.exit(1);
}

const heroHqRawBytes = heroHqClosure.chunks.reduce((sum, chunk) => sum + chunk.rawBytes, 0);
console.log(
  `✅ Entry & critical-path bundle budget OK: ${metrics.criticalPathAssets.length} critical-path assets = ${formatBytes(metrics.criticalPathGzipBytes)} (${metrics.criticalPathGzipBytes} B) gzip <= ${formatBytes(maxCriticalPathGzipBytes)} (${maxCriticalPathGzipBytes} B) budget (0 deferred subsystems across ${criticalJsRelPaths.length} entry/modulepreload JS chunks).`
);
console.log(
  `✅ Store bundle budget OK: ${path.basename(storePath)} = ${storeRawKb} kB raw (<= ${(MAX_STORE_RAW_BYTES / 1000).toFixed(2)} kB), ${storeGzKb} kB gzip (<= ${(MAX_STORE_GZIP_BYTES / 1000).toFixed(2)} kB) (0 extracted workflows in store).`
);
console.log(
  `✅ Hero HQ closure isolation OK: ${path.basename(heroHqPath)} static closure = ${heroHqClosure.chunks.length} chunks, ${(heroHqRawBytes / 1000).toFixed(1)} kB raw, ${(heroHqClosure.totalGzipBytes / 1000).toFixed(1)} kB gzip (0 BattleView/heroAgentService/firebase-firestore chunks).`
);
