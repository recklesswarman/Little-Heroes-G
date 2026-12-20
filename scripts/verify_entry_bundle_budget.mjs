#!/usr/bin/env node
/**
 * scripts/verify_entry_bundle_budget.mjs
 *
 * Build verification gate (invoked via `npm run verify:bundle-budget` and `postbuild`):
 * 1. Verifies dist/assets/index-*.js is at or below 200 kB gzip (200,000 bytes).
 * 2. Verifies none of the five deferred cold-start subsystems (sfx.js, voiceService.js,
 *    petsData.js, digitalRewardsCatalog.js, or the five ledger sync modules) are
 *    bundled inside dist/assets/index-*.js.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = process.cwd();
const DIST_ASSETS = path.join(ROOT, 'dist', 'assets');
const MAX_ENTRY_GZIP_BYTES = 200 * 1000; // 200 kB (Vite decimal kB)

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

function findEntryChunk() {
  if (!existsSync(DIST_ASSETS)) return null;
  const files = readdirSync(DIST_ASSETS).filter((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
  if (!files.length) return null;
  files.sort((a, b) => statSync(path.join(DIST_ASSETS, b)).mtimeMs - statSync(path.join(DIST_ASSETS, a)).mtimeMs);
  return path.join(DIST_ASSETS, files[0]);
}

const entryPath = findEntryChunk();
if (!entryPath) {
  console.error('❌ Entry bundle budget check failed: dist/assets/index-*.js not found. Run `npm run build` first.');
  process.exit(1);
}

const raw = readFileSync(entryPath);
const gz = gzipSync(raw);
const rawKb = (raw.length / 1000).toFixed(2);
const gzKb = (gz.length / 1000).toFixed(2);
const gzKiB = (gz.length / 1024).toFixed(2);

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

if (failures.length > 0) {
  console.error('❌ Entry bundle budget check failed:');
  for (const msg of failures) {
    console.error(`   - ${msg}`);
  }
  process.exit(1);
}

console.log(
  `✅ Entry bundle budget OK: ${path.basename(entryPath)} = ${rawKb} kB raw, ${gzKb} kB (${gzKiB} KiB) gzip <= 200.00 kB budget (0 deferred subsystems in entry).`
);
