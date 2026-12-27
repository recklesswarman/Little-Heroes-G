/**
 * firestore.rules refuses a whole household save when it changes a field that is not in
 * householdAllowedFields(). One unlisted field (`onboardingStage`) stopped every save.
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const sync = readFileSync(new URL('../src/services/firestoreSyncService.js', import.meta.url), 'utf8');

const listStart = rules.indexOf('function householdAllowedFields');
const list = rules.slice(listStart, rules.indexOf('];', listStart));
const allowed = new Set([...list.matchAll(/'(\w+)'/g)].map((m) => m[1]));
assert.ok(allowed.size > 50, 'read the allowed-field list from firestore.rules');

const start = sync.indexOf('const candidateTopLevel = {');
const end = sync.indexOf('// 1. Diff top-level data fields', start);
assert.ok(start > 0 && end > start, 'found the household save payload');
const payload = sync.slice(start, end);
const literal = payload.slice(0, payload.indexOf('\n      };'));
const sent = [
  ...[...literal.matchAll(/^ {8}(\w+):/gm)].map((m) => m[1]),
  ...[...payload.matchAll(/candidateTopLevel\.(\w+) =/g)].map((m) => m[1])
];
assert.ok(sent.length > 30, 'read the fields the save sends');

assert.deepStrictEqual(sent.filter((key) => !allowed.has(key)), [], 'fields sent that firestore.rules refuses');
console.log('✅ every household save field is allowed by firestore.rules');
