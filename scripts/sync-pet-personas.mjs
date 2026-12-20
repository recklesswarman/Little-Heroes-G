// Copies shared/petPersonas.js into functions/src/petPersonas.js because Firebase Functions
// only deploys the functions/ directory. Run after editing shared/petPersonas.js:
//   node scripts/sync-pet-personas.mjs
// scratch/verify_pet_personas_and_chat_adapter.mjs fails if the two copies drift.
import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'shared', 'petPersonas.js');
const dest = join(root, 'functions', 'src', 'petPersonas.js');

copyFileSync(src, dest);
console.log('Synced shared/petPersonas.js to functions/src/petPersonas.js');
