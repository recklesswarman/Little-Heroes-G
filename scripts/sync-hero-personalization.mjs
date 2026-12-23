// Copies shared/heroPersonalization*.js and shared/heroContext*.js
// into functions/src/ because Firebase Functions deploys functions/ independently.
// Run after editing any of these files:
//   node scripts/sync-hero-personalization.mjs
// scratch/verify_hero_personalization_sync.mjs fails if the copies drift.
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'heroPersonalization.js',
  'heroPersonalizationPresets.js',
  'heroContextPayload.js',
  'heroContextSanitizer.js'
];

for (const file of files) {
  const src = join(root, 'shared', file);
  const dest = join(root, 'functions', 'src', file);
  cpSync(src, dest);
  console.log(`Synced shared/${file} to functions/src/${file}`);
}
