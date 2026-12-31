#!/usr/bin/env node
/**
 * Writes shared/newFamily.js: the shop list and the pay rules that createHousehold gives a new
 * family, worked out by seed_ledger.mjs, which gave them to the families from before the ledger.
 * The server gets its copy from sync-ledger-core.mjs. Run after changing an item, a price or a pay:
 *   node scripts/ledger/write_new_family.mjs && node scripts/sync-ledger-core.mjs
 * scratch/verify_new_family_shop.mjs fails when it wasn't run.
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_REAL_LIFE_REWARDS } from '../../src/state/catalogSerialization.js';
import { buildCatalog, buildRewardRules } from './seed_ledger.mjs';

const FILE = new URL('../../shared/newFamily.js', import.meta.url);

/** Chores and habits get their rules with the family's own lists, and arcade games have their pay in playRewards.js. */
const OWN_RULES = ['task', 'habit', 'arcade'];

export function newFamilySource() {
  const catalog = buildCatalog({ realLifeRewards: DEFAULT_REAL_LIFE_REWARDS });
  const rules = buildRewardRules({}).filter((rule) => !OWN_RULES.includes(rule.activityType));
  const list = (entries) => `[\n${entries.map((entry) => `  ${JSON.stringify(entry)}`).join(',\n')}\n]`;
  return `// Made by scripts/ledger/write_new_family.mjs. Don't edit it by hand.
/** @type {Array<{ docId: string } & Record<string, unknown>>} */
export const FIRST_CATALOG = ${list(catalog)};

/** @type {Array<{ ruleId: string } & Record<string, unknown>>} */
export const FIRST_RULES = ${list(rules)};
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(FILE, newFamilySource());
  console.log('Wrote shared/newFamily.js');
}
