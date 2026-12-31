// Copies shared/ledger into functions-ledger/src/core, and the web's own rules for parent
// settings into functions-ledger/src/webRules, because Firebase Functions deploys each
// codebase directory independently. Run after editing shared/ledger or a file below:
//   node scripts/sync-ledger-core.mjs
// scratch/verify_ledger_core_sync.mjs fails if the two copies drift.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The website's rules that saveParentSettings, saveKidLearning and saveSpelling also follow. */
export const WEB_RULES = [
  'src/data/battleVideos.js',
  'src/data/kidAvatars.js',
  'src/data/parentSettingsSchema.js',
  'src/data/rexVoicePersonas.js',
  'src/data/companionPhrasesData.js',
  // The built-in villains, whose pay follows the brushing habit, and the file it re-exports.
  'src/data/hygieneBossesData.js',
  'src/data/weeklyChallengesData.js',
  'shared/heroPersonalization.js',
  'shared/heroPersonalizationPresets.js',
  'shared/spelling.js',
  // The chores and habits a new family starts with.
  'src/constants/routines.js',
  // Everything a new family's shop sells and every other pay, from scripts/ledger/write_new_family.mjs.
  'shared/newFamily.js',
  // Which build latest.json offers, for the alert about a new version of the Android app.
  'shared/androidRelease.js',
  // The weekly new shop items: the studio's prompts, Gemma, and the check of every text a kid may read.
  'shared/studioPrompts.js',
  'shared/ai/gemma.js',
  ...['companionGuard', 'controls', 'memory', 'bible', 'seeds', 'seedPool', 'seedPoolReviewed', 'safety', 'json', 'ledger', 'friendNames']
    .map((name) => `shared/storyEngine/${name}.js`)
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function copyInto(folder, files) {
  const dest = join(root, 'functions-ledger', 'src', folder);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const file of files) cpSync(join(root, file), join(dest, basename(file)));
  console.log(`Synced ${files.length} file(s) to functions-ledger/src/${folder}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  copyInto('core', readdirSync(join(root, 'shared', 'ledger')).sort().map((file) => `shared/ledger/${file}`));
  copyInto('webRules', WEB_RULES);
}
