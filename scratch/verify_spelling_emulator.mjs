/**
 * Spelling words (saveSpelling), against the real ledger handler on the Firestore emulator.
 * All words here are made up for the test.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readSpelling } from '../shared/spelling.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const CODE = 'SPELLING1';
const PARENT = { uid: 'sp_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID = { uid: 'sp_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const STRANGER = { uid: 'sp_other', email: 'other@example.com', emailVerified: true, signInProvider: 'google.com' };
const NOW = Date.parse('2026-12-25T12:00:00.000Z');

const db = getFirestore(getApps()[0] || initializeApp({ projectId: 'little-heroes-quest-8842' }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = NOW) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const spell = (op, args = {}, nowMs = NOW) => call(PARENT, 'saveSpelling', { heroId: 'sp_a', op, deviceId: 'phone', ...args }, nowMs);
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const profile = async (id = 'sp_a') => (await hRef.collection('heroes').doc(id).get()).data();
const texts = (week) => week.words.map((word) => word.text);

await db.recursiveDelete(hRef);
await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'sp_a', name: 'Kid A' } });
await call(PARENT, 'openWallet', { heroId: 'sp_b', profile: { name: 'Kid B' } });
const { inviteToken } = await call(PARENT, 'createInviteToken');
await call(KID, 'joinHousehold', { deviceId: 'tablet', inviteToken });

// --- Only a parent of this household ---
for (const [op, args] of [['addWords', { words: ['garden'] }], ['settings', { settings: { on: false } }], ['deleteWeek', { weekId: 'x' }]]) {
  for (const who of [KID, STRANGER]) await rejects(call(who, 'saveSpelling', { heroId: 'sp_a', op, ...args }), 'permission-denied');
}
await rejects(call(PARENT, 'saveSpelling', { heroId: 'sp_a', op: 'addWords', words: ['garden'] }, NOW + 86_400_000 * 365), 'permission-denied');
for (const args of [
  { op: undefined }, { op: 'constructor' }, { op: 'addWords' }, { op: 'addWords', words: ['<b>'] }, { op: 'addWords', words: ['garden'], coins: 5 },
  { op: 'removeWord', wordId: 'a.b' }, { op: 'addWords', words: ['garden'], heroId: '../x' }, { op: 'addWords', words: ['garden'], heroIds: [] },
  { op: 'removeWord', wordId: 'w1', heroIds: ['sp_a'] }, { op: 'copyTo', toHeroId: 'sp_a' }, { op: 'copyTo' }
]) await rejects(call(PARENT, 'saveSpelling', { heroId: 'sp_a', ...args }), 'invalid-argument');
await rejects(spell('addWords', { heroId: 'nobody', words: ['garden'] }), 'not-found');
assert.equal((await profile()).spelling, undefined, 'a refused change saves nothing');

// --- Several kids at once, and two parents' phones at once ---
const { spelling: both } = await spell('addWords', { heroId: undefined, heroIds: ['sp_a', 'sp_b'], words: ['garden', { text: 'their', hint: 'It is their house.' }] })
  .catch((err) => assert.fail(err.message));
assert.deepEqual(Object.keys(both).sort(), ['sp_a', 'sp_b']);
assert.deepEqual((await profile('sp_b')).spelling, both.sp_b, 'the answer is what is saved');
assert.deepEqual(readSpelling(both.sp_a), both.sp_a, 'and what the apps read');
await Promise.all([spell('addWords', { words: ['bridge'] }), spell('addWords', { words: ['planet'] })]);
assert.deepEqual(texts((await profile()).spelling.week).sort(), ['bridge', 'garden', 'planet', 'their'], 'neither phone undoes the other');
await rejects(spell('addWords', { heroIds: ['sp_a', 'nobody'], words: ['rocket'] }), 'not-found');
await rejects(spell('addWords', { heroIds: ['sp_b', 'sp_a'], words: Array.from('abcdefghijklmnopqr', (c) => `word${c}`) }), 'failed-precondition');
assert.equal((await profile('sp_b')).spelling.week.words.length, 2, 'all kids get the words, or none does');

// --- A second tap on "New week", and from a second phone, keeping the tricky ones ---
let kid = await profile();
const [garden, their] = kid.spelling.week.words;
const missed = { m: 25, a: 1, c: 0, ms: 1, s: 0, iv: 0.25, nr: 5, lp: 5 };
await hRef.collection('heroes').doc('sp_a').update({
  coinsNote: 'kept',
  spellingKnown: { [garden.id]: missed, [their.id]: { ...missed, m: 90, s: 2 } },
  spellingTests: { t1: { at: NOW, weekId: kid.spelling.week.id, answers: [{ id: garden.id, text: 'garden', wrote: 'gardin' }] } }
});
const week = kid.spelling.week.id;
await Promise.all([1, 2, 3].map(() => spell('startNewWeek', { weekId: week, keepTricky: true })));
kid = await profile();
assert.equal(kid.spelling.past.length, 1);
assert.deepEqual(kid.spelling.week.words, [garden]);
assert.deepEqual(Object.keys(kid.spellingKnown).sort(), [garden.id, their.id].sort());

// --- Results go with the last week that uses them; the rest of the profile stays ---
await spell('removeWord', { weekId: (await profile()).spelling.week.id, wordId: garden.id });
assert.ok((await profile()).spellingKnown[garden.id], 'the past week still has it');
await spell('deleteWeek', { weekId: week });
kid = await profile();
assert.deepEqual([kid.spellingKnown, kid.spellingTests, kid.coinsNote, kid.name], [{}, {}, 'kept', 'Kid A']);

// --- Copy, bring back, settings ---
await rejects(spell('copyTo', { toHeroId: 'sp_b' }), 'failed-precondition');
await spell('addWords', { words: ['rocket'] });
await spell('copyTo', { toHeroId: 'sp_b', replace: true });
let sibling = (await profile('sp_b')).spelling;
assert.deepEqual([texts(sibling.week), sibling.past.map(texts)], [['rocket'], [['garden', 'their']]]);
await spell('restoreWeek', { heroId: 'sp_b', weekId: sibling.past[0].id });
sibling = (await profile('sp_b')).spelling;
assert.deepEqual([texts(sibling.week), sibling.past.map(texts)], [['garden', 'their'], [['rocket']]]);
await spell('settings', { settings: { roundWords: 8, games: { test: false } } });
kid = (await profile()).spelling;
assert.deepEqual([kid.settings.roundWords, kid.settings.games.test, texts(kid.week)], [8, false, ['rocket']]);

// --- A round pays once, like the other learning games ---
const wallet = async () => (await hRef.collection('wallets').doc('sp_a').get()).data();
const before = JSON.stringify(await wallet());
const round = { heroId: 'sp_a', activityType: 'world_map', activityId: 'world_quiz_spelling_hear', requestedTokens: 25, requestedXp: 20, cycleId: 'quiz_spell_round_1' };
const paid = await call(KID, 'recordActivity', round);
assert.notEqual(JSON.stringify(await wallet()), before, 'a round pays');
const after = JSON.stringify(await wallet());
await call(KID, 'recordActivity', round);
assert.equal(JSON.stringify(await wallet()), after, 'the same round does not pay twice');
assert.ok(paid);

console.log('Spelling words: all checks passed.');
process.exit(0);
