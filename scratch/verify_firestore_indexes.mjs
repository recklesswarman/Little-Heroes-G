/**
 * The live database is Firestore Enterprise edition, which refuses index settings on single
 * fields and then stops the whole Functions deploy. Those indexes belong in "indexes".
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { indexes, fieldOverrides } = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));
for (const field of fieldOverrides) {
  const name = `${field.collectionGroup}.${field.fieldPath}`;
  assert.equal(field.ttl, true, `${name}: field overrides are only for automatic deletion`);
  assert.deepEqual(field.indexes, [], `${name}: move its index to "indexes"`);
}
assert.ok(
  indexes.some((i) => i.collectionGroup === 'push_queue' && i.queryScope === 'COLLECTION_GROUP' && i.fields[0].fieldPath === 'dueAt'),
  'the alert sweep reads push_queue across households'
);
console.log('✅ Firestore indexes fit the live database');
