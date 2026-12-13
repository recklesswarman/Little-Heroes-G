// Copies shared/heroPersonalization.js into functions/src/heroPersonalization.js
// because Firebase Functions deploys functions/ independently. Run after editing
// shared/heroPersonalization.js:
//   node scripts/sync-hero-personalization.mjs
// scratch/verify_hero_personalization_sync.mjs fails if the two copies drift.
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'shared', 'heroPersonalization.js');
const dest = join(root, 'functions', 'src', 'heroPersonalization.js');

cpSync(src, dest);
console.log('Synced shared/heroPersonalization.js to functions/src/heroPersonalization.js');
