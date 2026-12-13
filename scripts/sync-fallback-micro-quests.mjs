// Copies shared/fallbackMicroQuests.js into functions/src/fallbackMicroQuests.js
// because Firebase Functions deploys functions/ independently. Run after editing
// shared/fallbackMicroQuests.js:
//   node scripts/sync-fallback-micro-quests.mjs
// scratch/verify_fallback_micro_quests_sync.mjs fails if the two copies drift.
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'shared', 'fallbackMicroQuests.js');
const dest = join(root, 'functions', 'src', 'fallbackMicroQuests.js');

cpSync(src, dest);
console.log('Synced shared/fallbackMicroQuests.js to functions/src/fallbackMicroQuests.js');
