#!/usr/bin/env node
/**
 * scripts/verify_entry_bundle_budget.mjs
 *
 * Build verification gate (invoked via `npm run verify:bundle-budget` and `postbuild`):
 * 1. Verifies the combined dist/index.html critical path (entry JS + modulepreload JS +
 *    entry CSS) is at or below criticalPathMaxGzipBytes from bundle-budgets.json.
 * 2. Verifies none of the deferred cold-start subsystems (sfx.js, voiceService.js,
 *    petsData.js, digitalRewardsCatalog.js, or the five ledger sync modules) are
 *    bundled inside dist/assets/index-*.js or any dist/index.html modulepreload chunk.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { formatBytes, inspectDist, loadBudgetConfig } from './check-bundle-budgets.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');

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

let budgets;
let metrics;
try {
  budgets = loadBudgetConfig(path.join(ROOT, 'bundle-budgets.json'));
  metrics = inspectDist(DIST_DIR);
} catch (err) {
  console.error(`❌ Entry bundle budget check failed: ${err.message}`);
  process.exit(1);
}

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

if (failures.length > 0) {
  console.error('❌ Entry bundle budget check failed:');
  for (const msg of failures) {
    console.error(`   - ${msg}`);
  }
  process.exit(1);
}

console.log(
  `✅ Entry & critical-path bundle budget OK: ${metrics.criticalPathAssets.length} critical-path assets = ${formatBytes(metrics.criticalPathGzipBytes)} (${metrics.criticalPathGzipBytes} B) gzip <= ${formatBytes(maxCriticalPathGzipBytes)} (${maxCriticalPathGzipBytes} B) budget (0 deferred subsystems across ${criticalJsRelPaths.length} entry/modulepreload JS chunks).`
);
