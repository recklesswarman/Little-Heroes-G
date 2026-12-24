import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const canonicalPath = 'shared/functionsLogging.ts';
const canonical = readFileSync(canonicalPath, 'utf8');

const syncedTargets = [
  'functions/src/functionsLogging.ts',
  'functions-ledger/src/functionsLogging.ts',
];

// 1. Verify byte-for-byte parity between shared/functionsLogging.ts and both synced copies
for (const target of syncedTargets) {
  assert.strictEqual(
    readFileSync(target, 'utf8'),
    canonical,
    `${target} drifted from ${canonicalPath}; edit ${canonicalPath} and run: node scripts/sync-functions-logging.mjs`
  );
}

// 2. Verify neither service logging adapter defines local copies of shared helpers
const adapters = [
  'functions/src/logging.ts',
  'functions-ledger/src/logging.ts',
];

for (const adapterPath of adapters) {
  const src = readFileSync(adapterPath, 'utf8');
  assert.ok(
    src.includes('from "./functionsLogging"'),
    `${adapterPath} must import shared helpers from "./functionsLogging"`
  );
  assert.strictEqual(
    /\b(?:const|let|var)\s+REDACTED_KEY_RE\b/.test(src),
    false,
    `${adapterPath} must not define a local REDACTED_KEY_RE; edit ${canonicalPath} and run: node scripts/sync-functions-logging.mjs`
  );
  assert.strictEqual(
    /\bfunction\s+parseTraceContext\b/.test(src),
    false,
    `${adapterPath} must not define a local parseTraceContext; edit ${canonicalPath} and run: node scripts/sync-functions-logging.mjs`
  );
  assert.strictEqual(
    /\bfunction\s+redactFields\b/.test(src),
    false,
    `${adapterPath} must not define a local redactFields; edit ${canonicalPath} and run: node scripts/sync-functions-logging.mjs`
  );
}

console.log(`✅ functions logging copies in sync (${syncedTargets.length} targets verified)`);
