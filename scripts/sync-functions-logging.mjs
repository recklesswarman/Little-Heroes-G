// Copies shared/functionsLogging.ts into both functions/src/ and functions-ledger/src/
// because Firebase Functions deploys each codebase directory independently.
// Run after editing shared/functionsLogging.ts:
//   node scripts/sync-functions-logging.mjs
// scratch/verify_functions_logging_sync.mjs fails if either copy drifts.
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'shared', 'functionsLogging.ts');
const targets = [
  join('functions', 'src', 'functionsLogging.ts'),
  join('functions-ledger', 'src', 'functionsLogging.ts'),
];

for (const relTarget of targets) {
  const dest = join(root, relTarget);
  cpSync(src, dest);
  console.log(`Synced shared/functionsLogging.ts to ${relTarget}`);
}
