#!/usr/bin/env node
/**
 * scripts/verify_entry_bundle_budget.mjs
 *
 * Build verification gate (invoked via `npm run verify:bundle-budget` and `postbuild`):
 * 1. Verifies dist/assets/index-*.js is at or below 200 kB gzip (200,000 bytes).
 * 2. Verifies none of the deferred cold-start subsystems (sfx.js, voiceService.js,
 *    petsData.js, digitalRewardsCatalog.js, or the five ledger sync modules) are
 *    bundled inside dist/assets/index-*.js.
 * 3. Verifies dist/assets/store-*.js stays below its raw/gzip budgets and does not
 *    re-inline extracted cloud hydration or single-view workflow modules.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = process.cwd();
const DIST_ASSETS = path.join(ROOT, 'dist', 'assets');
const MAX_ENTRY_GZIP_BYTES = 200 * 1000; // 200 kB (Vite decimal kB)
const MAX_STORE_RAW_BYTES = 370 * 1000; // 370 kB raw (down from 439.88 kB baseline)
const MAX_STORE_GZIP_BYTES = 96 * 1000; // 96 kB gzip (down from 111.90 kB baseline)

const FORBIDDEN_SUBSYSTEM_SIGNATURES = [
  ['src/audio/sfx.js', /turbo_groove_track|starlight_serenade_track|synthLightSwitch/],
  ['src/services/voiceService.js', /lh_kokoro_audio_cache_v1|lh_voice_audio_cache_v2/],
  ['src/data/petsData.js', /Raptor the Velociraptor|Stego the Stegosaurus|The Lightning Sprinter/],
  ['src/data/digitalRewardsCatalog.js', /Cosmic Starlight Blaster|Plasma Hydra Blade|Sonic Foam Cannon/],
  ['src/services/ledgerStoreBridge.js', /\[ledgerBridge\] ledger call refused/],
  ['src/services/walletService.js', /\[walletService\] Firestore lazy load notice/],
  ['src/services/ledgerShadow.js', /runInShadow|projectHeroFromServer/],
  ['src/services/streamLifecycleMonitor.js', /classifyWsCloseCode|WATCHED_CHURN_STREAMS/],
  ['src/services/ledgerClient.js', /ledger_outbox_v1/]
];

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

const entryPath = findNewestChunk(/^index-[A-Za-z0-9_-]+\.js$/);
if (!entryPath) {
  console.error('❌ Entry bundle budget check failed: dist/assets/index-*.js not found. Run `npm run build` first.');
  process.exit(1);
}

const storePath = findNewestChunk(/^store-[A-Za-z0-9_-]+\.js$/);
if (!storePath) {
  console.error('❌ Store bundle budget check failed: dist/assets/store-*.js not found. Run `npm run build` first.');
  process.exit(1);
}

const raw = readFileSync(entryPath);
const gz = gzipSync(raw);
const rawKb = (raw.length / 1000).toFixed(2);
const gzKb = (gz.length / 1000).toFixed(2);
const gzKiB = (gz.length / 1024).toFixed(2);

const storeRaw = readFileSync(storePath);
const storeGz = gzipSync(storeRaw);
const storeRawKb = (storeRaw.length / 1000).toFixed(2);
const storeGzKb = (storeGz.length / 1000).toFixed(2);

const failures = [];

if (gz.length > MAX_ENTRY_GZIP_BYTES) {
  failures.push(
    `Main entry chunk ${path.basename(entryPath)} is ${gzKb} kB (${gzKiB} KiB, ${gz.length} B) gzip, exceeding the 200.00 kB (${MAX_ENTRY_GZIP_BYTES} B) budget.`
  );
}

const code = raw.toString('utf8');
for (const [label, pattern] of FORBIDDEN_SUBSYSTEM_SIGNATURES) {
  if (pattern.test(code)) {
    failures.push(`Deferred subsystem ${label} was found in main entry chunk ${path.basename(entryPath)}.`);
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

if (failures.length > 0) {
  console.error('❌ Entry & store bundle budget check failed:');
  for (const msg of failures) {
    console.error(`   - ${msg}`);
  }
  process.exit(1);
}

console.log(
  `✅ Entry bundle budget OK: ${path.basename(entryPath)} = ${rawKb} kB raw, ${gzKb} kB (${gzKiB} KiB) gzip <= 200.00 kB budget (0 deferred subsystems in entry).`
);
console.log(
  `✅ Store bundle budget OK: ${path.basename(storePath)} = ${storeRawKb} kB raw (<= ${(MAX_STORE_RAW_BYTES / 1000).toFixed(2)} kB), ${storeGzKb} kB gzip (<= ${(MAX_STORE_GZIP_BYTES / 1000).toFixed(2)} kB) (0 extracted workflows in store).`
);
