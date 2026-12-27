/**
 * The app uses the database "(default)", a Standard edition one. It takes one-field indexes only
 * as field overrides. The unused second database, "default", is Enterprise edition and refuses
 * those, and either refusal stops the whole Functions deploy. So the index file goes to
 * "(default)" alone.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
const { firestore } = read('firebase.json');
const { indexes, fieldOverrides } = read('firestore.indexes.json');

assert.deepEqual(firestore.filter((db) => db.indexes).map((db) => db.database), ['(default)']);
assert.ok(firestore.every((db) => db.rules === 'firestore.rules'), 'both databases stay protected by the rules');
for (const index of indexes) {
  assert.ok(index.fields.length > 1, `${index.collectionGroup}: move its one-field index to "fieldOverrides"`);
}
const dueAt = fieldOverrides.find((f) => f.collectionGroup === 'push_queue' && f.fieldPath === 'dueAt');
assert.ok(dueAt?.indexes.some((i) => i.queryScope === 'COLLECTION_GROUP'), 'the alert sweep reads push_queue across households');
console.log('✅ Firestore indexes fit the live database');
