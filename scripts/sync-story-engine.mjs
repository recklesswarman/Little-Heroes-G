// Copies shared/storyEngine into functions/src/storyEngine because Firebase Functions
// only deploys the functions/ directory. Run after editing shared/storyEngine:
//   node scripts/sync-story-engine.mjs
// scratch/verify_story_engine_sync.mjs fails if the two copies drift.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCLUDED_FILES = new Set(['seedRefresh.js', 'memory.js']);

const scriptPath = fileURLToPath(import.meta.url);
const root = join(dirname(scriptPath), '..');
const src = join(root, 'shared', 'storyEngine');
const dest = join(root, 'functions', 'src', 'storyEngine');
// The Gemma adapter, the one file the functions need from shared/ai.
export const GEMMA_SOURCE = join(root, 'shared', 'ai', 'gemma.js');
export const GEMMA_COPY = join(root, 'functions', 'src', 'ai', 'gemma.js');

export function syncStoryEngine() {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const files = readdirSync(src).filter((file) => !EXCLUDED_FILES.has(file));
  for (const file of files) {
    cpSync(join(src, file), join(dest, file));
  }
  console.log(`Synced ${files.length} file(s) to functions/src/storyEngine`);
  mkdirSync(dirname(GEMMA_COPY), { recursive: true });
  cpSync(GEMMA_SOURCE, GEMMA_COPY);
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  syncStoryEngine();
}
