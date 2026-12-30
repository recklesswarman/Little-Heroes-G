import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { basename } from 'node:path';
import { WEB_RULES } from '../scripts/sync-ledger-core.mjs';

const src = 'shared/ledger';
const dest = 'functions-ledger/src/core';

const srcFiles = readdirSync(src).sort();
const destFiles = readdirSync(dest).sort();

assert.deepStrictEqual(
  destFiles,
  srcFiles,
  'functions-ledger/src/core has different files; run: node scripts/sync-ledger-core.mjs'
);
for (const f of srcFiles) {
  assert.strictEqual(
    readFileSync(`${dest}/${f}`, 'utf8'),
    readFileSync(`${src}/${f}`, 'utf8'),
    `${f} drifted; run: node scripts/sync-ledger-core.mjs`
  );
}

assert.deepStrictEqual(readdirSync('functions-ledger/src/webRules').sort(), WEB_RULES.map((f) => basename(f)).sort());
for (const f of WEB_RULES) {
  assert.strictEqual(
    readFileSync(`functions-ledger/src/webRules/${basename(f)}`, 'utf8'),
    readFileSync(f, 'utf8'),
    `${f} drifted; run: node scripts/sync-ledger-core.mjs`
  );
}
console.log(`✅ ledger core copies in sync (${srcFiles.length} file(s))`);
