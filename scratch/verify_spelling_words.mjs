// Spelling Words: what a parent may type, and what each change to a kid's lists does (shared/spelling.js).
// All words here are made up for the test.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  MAX_PAST_WEEKS, MAX_TESTS, MAX_WEEK_WORDS, SPELLING_FIELDS, SPELLING_GAMES, SpellingError,
  changeSpelling, cleanSpellingHint, cleanSpellingWord, copySpelling, needsNewWords, needsPractice, parseSpellingWords,
  readSpelling, staleSpellingResults
} from '../shared/spelling.js';
import { playRewardFor, playRewardRule } from '../shared/ledger/playRewards.js';
import { profilePatchesFromState, runInShadow } from '../src/services/ledgerShadow.js';
import { walletService } from '../src/services/walletService.js';

let ids = 0;
let now = 1_000_000;
const at = () => ({ nowMs: (now += 1000), newId: () => `w${(ids += 1)}` });
const change = (profile, op, args = {}) => ({ ...profile, spelling: changeSpelling(profile, { op, ...args }, at()) });
const texts = (week) => week.words.map((word) => word.text);
const fails = (run, code) => assert.throws(run, (err) => err instanceof SpellingError && err.code === code);
const numbered = (from, count) => Array.from({ length: count }, (_, i) => `word${'abcdefghijklmnopqrstuvwxyz'[from + i]}`);

// --- Words, hints and pasted lists ---
for (const [raw, word] of [[' garden ', 'garden'], ['don\u2019t', "don't"], ['well-known', 'well-known'], ['cafe\u0301', 'caf\u00e9'], ['Monday', 'Monday'], ['a'.repeat(24), 'a'.repeat(24)]]) {
  assert.equal(cleanSpellingWord(raw), word);
}
for (const raw of ['', ' ', 'two words', 'a1', '<b>', "'", '-a', 'a--b', 'a'.repeat(25), 'x'.repeat(5000), null, 7, {}]) assert.equal(cleanSpellingWord(raw), null, String(raw));
assert.equal(cleanSpellingHint(' The house\nis  over there. '), 'The house is over there.');
assert.equal(cleanSpellingHint(undefined), '');
for (const raw of ['<b>there</b>', 'a'.repeat(81), 5]) assert.equal(cleanSpellingHint(raw), null);
assert.deepEqual(parseSpellingWords('1. garden\n2) bridge, planet;\n- winter\r\n\u2022 basket.\nGarden\nrainy day\n\n'), {
  words: ['garden', 'bridge', 'planet', 'winter', 'basket'], refused: ['rainy day']
});
assert.deepEqual(parseSpellingWords(undefined), { words: [], refused: [] });

// --- Nothing saved, or something broken ---
const empty = readSpelling(undefined);
assert.deepEqual(empty, { settings: { on: true, pastWeeks: true, newWordsReminder: true, roundWords: 5, games: { ...SPELLING_GAMES } }, week: null, past: [] });
for (const raw of ['x', [], { settings: 'x', week: [], past: {} }, { week: { id: '../x', words: [] } }]) assert.deepEqual(readSpelling(raw), empty);
assert.deepEqual(readSpelling({
  settings: { on: 'no', roundWords: 99, games: { hear: false, extra: true } },
  week: { id: 'a', words: [{ id: 'w1', text: 'garden', hint: '<i>' }, { id: 'w1', text: 'bridge' }, { id: 'w2', text: 'GARDEN' }, null, { id: 'w3', text: '<b>' }] },
  past: [{ id: 'a', words: [{ id: 'w9', text: 'planet' }] }, { id: 'b', words: [] }]
}), { ...empty, settings: { ...empty.settings, games: { ...SPELLING_GAMES, hear: false } }, week: { id: 'a', startedAt: 0, words: [{ id: 'w1', text: 'garden' }] } });

// --- Adding, correcting, removing ---
let kid = change({}, 'addWords', { words: ['garden', { text: 'their', hint: 'It is their house.' }, 'Garden'] });
assert.deepEqual(texts(kid.spelling.week), ['garden', 'their']);
assert.equal(kid.spelling.week.words[1].hint, 'It is their house.');
assert.deepEqual(change(kid, 'addWords', { words: ['GARDEN'] }).spelling, kid.spelling, 'the same words again change nothing');
const [garden, their] = kid.spelling.week.words;
const corrected = change(kid, 'changeWord', { wordId: garden.id, text: 'gardens' });
assert.notEqual(corrected.spelling.week.words[0].id, garden.id, 'a corrected word starts anew');
assert.deepEqual(change(corrected, 'changeWord', { wordId: garden.id, text: 'gardens' }).spelling, corrected.spelling, 'a second tap changes nothing');
const hinted = change(kid, 'changeWord', { wordId: their.id, text: 'Their', hint: '' }).spelling.week.words[1];
assert.deepEqual(hinted, { id: their.id, text: 'Their' }, 'only a new hint or case keeps the results');
fails(() => change(kid, 'changeWord', { wordId: garden.id, text: 'their' }), 'already-exists');
fails(() => change(kid, 'changeWord', { wordId: 'gone', text: 'planet' }), 'not-found');
const removed = change(kid, 'removeWord', { wordId: garden.id });
assert.deepEqual(texts(removed.spelling.week), ['their']);
assert.deepEqual(change(removed, 'removeWord', { wordId: garden.id }).spelling, removed.spelling);

// --- The same on a past week ---
const twoWeeks = change(change(kid, 'startNewWeek', { weekId: kid.spelling.week.id }), 'addWords', { words: ['planet'] });
const oldWeek = { weekId: kid.spelling.week.id };
const fixedOld = change(twoWeeks, 'changeWord', { ...oldWeek, wordId: garden.id, text: 'gardens' });
assert.deepEqual(texts(fixedOld.spelling.past[0]), ['gardens', 'their']);
assert.deepEqual(fixedOld.spelling.week, twoWeeks.spelling.week, 'this week stays as it is');
assert.deepEqual(change(fixedOld, 'changeWord', { ...oldWeek, wordId: garden.id, text: 'gardens' }).spelling, fixedOld.spelling);
fails(() => change(twoWeeks, 'changeWord', { ...oldWeek, wordId: garden.id, text: 'their' }), 'already-exists');
fails(() => change(twoWeeks, 'changeWord', { wordId: garden.id, text: 'gardens' }), 'not-found');
fails(() => change(twoWeeks, 'changeWord', { weekId: 'gone', wordId: garden.id, text: 'gardens' }), 'not-found');
fails(() => change(twoWeeks, 'removeWord', { weekId: '../x', wordId: garden.id }), 'invalid-argument');
assert.deepEqual(change(twoWeeks, 'removeWord', { weekId: 'gone', wordId: garden.id }).spelling, twoWeeks.spelling);
const oneLeft = change(twoWeeks, 'removeWord', { ...oldWeek, wordId: garden.id });
assert.deepEqual(texts(oneLeft.spelling.past[0]), ['their']);
assert.deepEqual(change(oneLeft, 'removeWord', { ...oldWeek, wordId: their.id }).spelling.past, [], 'a past week without words is gone');
assert.deepEqual(change(kid, 'removeWord', { ...oldWeek, wordId: garden.id }).spelling.week, removed.spelling.week, 'it may name this week too');
for (const words of [undefined, [], 'garden', ['two words'], [{}], [null], [{ text: 'a', hint: '<' }], Array(21).fill('a')]) fails(() => change(kid, 'addWords', { words }), 'invalid-argument');
fails(() => change(change({}, 'addWords', { words: numbered(0, 20) }), 'addWords', { words: ['extra'] }), 'failed-precondition');
assert.equal(MAX_WEEK_WORDS, 20);

// --- A new week, and the tricky words ---
const missed = { a: 2, m: 25, ms: 2, s: 0 };
const learned = { a: 4, m: 92, ms: 1, s: 3 };
assert.deepEqual([missed, learned, { a: 0, m: 0 }, undefined].map(needsPractice), [true, false, false, false]);
kid = { ...kid, spellingKnown: { [garden.id]: missed, [their.id]: learned }, spellingTests: {} };
const first = kid.spelling.week;
let next = change(kid, 'startNewWeek', { weekId: first.id });
assert.deepEqual(next.spelling.week.words, []);
assert.deepEqual(next.spelling.past.map(texts), [['garden', 'their']]);
assert.deepEqual(change(next, 'startNewWeek', { weekId: first.id, keepTricky: true }).spelling, next.spelling, 'a second tap closes nothing');
assert.deepEqual(change(next, 'startNewWeek', { weekId: next.spelling.week.id }).spelling, next.spelling, 'an empty week is not kept');
const firstWord = change(next, 'addWords', { words: ['planet'] }).spelling.week;
assert.equal(firstWord.startedAt, now, 'a week begins with its first word');
const tricky = change(kid, 'startNewWeek', { weekId: first.id, keepTricky: true });
assert.deepEqual(tricky.spelling.week.words, [garden], 'with its ID, so the results stay');

// Results go only when no week uses the word any more.
const stale = (profile) => staleSpellingResults(profile, profile.spelling);
assert.deepEqual(stale(tricky), { known: [], tests: [] });
assert.deepEqual(stale(change(tricky, 'removeWord', { wordId: garden.id })).known, [], 'the past week still has it');
assert.deepEqual(stale(change(tricky, 'deleteWeek', { weekId: first.id })).known, [their.id], 'this week still has garden');
assert.deepEqual(stale(change(removed, 'removeWord', { wordId: their.id })), { known: [], tests: [] });

// --- Bringing back and deleting a week ---
next = change(next, 'addWords', { words: ['planet'] });
const back = change(next, 'restoreWeek', { weekId: first.id });
assert.deepEqual([texts(back.spelling.week), back.spelling.past.map(texts)], [['garden', 'their'], [['planet']]]);
assert.deepEqual(change(back, 'restoreWeek', { weekId: first.id }).spelling, back.spelling);
fails(() => change(next, 'restoreWeek', { weekId: 'gone' }), 'not-found');
fails(() => change(back, 'deleteWeek', { weekId: first.id }), 'failed-precondition');
const deleted = change(next, 'deleteWeek', { weekId: first.id });
assert.deepEqual(deleted.spelling.past, []);
assert.deepEqual(change(deleted, 'deleteWeek', { weekId: first.id }).spelling, deleted.spelling);
let long = {};
for (let i = 0; i < MAX_PAST_WEEKS + 2; i += 1) {
  long = change(long, 'addWords', { words: ['garden'] });
  long = change(long, 'startNewWeek', { weekId: long.spelling.week.id });
}
assert.equal(long.spelling.past.length, MAX_PAST_WEEKS);
assert.ok(long.spelling.past[0].endedAt > long.spelling.past.at(-1).endedAt, 'the oldest went');

// --- Copying to another kid ---
const other = change({}, 'addWords', { words: ['garden', 'rocket'] });
const added = copySpelling(kid, other, at());
assert.deepEqual(texts(added.week), ['garden', 'rocket', 'their']);
assert.equal(added.week.words[2].hint, 'It is their house.');
assert.notEqual(added.week.words[2].id, their.id, 'each kid has results of their own');
const replaced = copySpelling(kid, other, { ...at(), replace: true });
assert.deepEqual([texts(replaced.week), replaced.past.map(texts)], [['garden', 'their'], [['garden', 'rocket']]], 'nothing typed is lost');
assert.deepEqual(copySpelling(kid, { spelling: replaced }, { ...at(), replace: true }), replaced, 'a second tap changes nothing');
fails(() => copySpelling({}, other, at()), 'failed-precondition');

// --- Settings ---
const set = (settings) => change(kid, 'settings', { settings }).spelling.settings;
assert.deepEqual(set({ on: false, roundWords: 10, pastWeeks: false, newWordsReminder: false, games: { pick: true, test: false } }),
  { on: false, pastWeeks: false, newWordsReminder: false, roundWords: 10, games: { ...SPELLING_GAMES, pick: true, test: false } });
for (const bad of [undefined, {}, { games: {} }, { on: 1 }, { roundWords: 2 }, { roundWords: 11 }, { roundWords: 4.5 }, { coins: true }, { toString: true }, { games: { other: true } }, { games: 1 }]) {
  fails(() => set(bad), 'invalid-argument');
}
for (const op of [undefined, 'constructor', 'copyTo']) fails(() => change(kid, op), 'invalid-argument');

// --- Practice tests: the newest stay ---
const spellingTests = Object.fromEntries(Array.from({ length: MAX_TESTS + 3 }, (_, i) => [`t${i}`, { at: 100 + i, weekId: first.id }]));
spellingTests.gone = { at: 999, weekId: 'gone' };
assert.deepEqual(stale({ ...kid, spellingTests }).tests.sort(), ['gone', 't0', 't1', 't2']);

// --- Pay: as every other learning game, whatever a round is called ---
for (const game of Object.keys(SPELLING_GAMES)) {
  const pay = playRewardFor('world_map', `world_quiz_spelling_${game}`);
  assert.deepEqual([pay.tokens, pay.xp, pay.dailyCap], [25, 20, 20]);
  assert.equal(playRewardRule(pay, { requestedTokens: 500 }).tokens, 25);
}

// --- An ordinary website sync leaves the three fields alone ---
const realProfile = walletService.getHeroProfile;
try {
  walletService.getHeroProfile = (id) => (id === 'k1' ? { id: 'k1', name: 'Old', spelling: kid.spelling } : null);
  const hero = { id: 'k1', name: 'New', ...Object.fromEntries(SPELLING_FIELDS.map((field) => [field, { stale: true }])) };
  const store = { state: { heroes: [hero], selectedHero: hero } };
  assert.deepEqual(profilePatchesFromState(store), { k1: { name: 'New' } });
  const shadow = runInShadow(store, () => {
    hero.name = 'Newer';
    for (const field of SPELLING_FIELDS) hero[field] = { changed: true };
  }, []);
  assert.deepEqual(shadow.heroes.k1.patch, { name: 'Newer' });
} finally {
  walletService.getHeroProfile = realProfile;
}

// --- The reminder of new words: from the first list on, when no words came in for three days ---
{
  const DAY = 86_400_000;
  const start = 1_800_000_000_000;
  let n = 0;
  const edit = (profile, day, op, args = {}) => ({
    ...profile, spelling: changeSpelling(profile, { op, ...args }, { nowMs: start + day * DAY, newId: () => `r${(n += 1)}` })
  });
  const due = (profile, day) => needsNewWords(profile.spelling, start + day * DAY);
  const kid = edit({}, 0, 'addWords', { words: ['garden'] });
  assert.equal(kid.spelling.settings.newWordsReminder, true, 'the first word saves the switch, so that the server finds it');
  assert.equal(due(edit(kid, 0, 'settings', { settings: { newWordsReminder: false } }), 30), false, 'a parent can switch it off');
  assert.deepEqual([2.9, 3].map((day) => due(kid, day)), [false, true]);
  // On Monday at 6 PM, words from last Monday at 8 PM were for the old week, words from today at 4 PM are for the new one.
  assert.deepEqual([6 + 22 / 24, 2 / 24].map((day) => due(kid, day)), [true, false]);
  const older = structuredClone(kid);
  delete older.spelling.week.addedAt;
  assert.deepEqual([2.9, 3].map((day) => due(older, day)), [false, true], 'a week from before counts from its start');
  // A second helping of words counts, a word that was there already does not.
  assert.deepEqual([4, 5.9, 6].map((day) => due(edit(kid, 3, 'addWords', { words: ['bridge'] }), day)), [false, false, true]);
  assert.equal(due(edit(kid, 3, 'addWords', { words: ['garden'] }), 6), true);
  // Words kept for a new week are not new.
  const tricky = { ...kid, spellingKnown: { [kid.spelling.week.words[0].id]: { a: 1, c: 0, w: 1, s: 0, m: 25 } } };
  const kept = edit(tricky, 6, 'startNewWeek', { weekId: kid.spelling.week.id, keepTricky: true });
  assert.deepEqual([kept.spelling.week.words.length, due(kept, 6)], [1, true]);
  assert.equal(due(edit(kept, 6, 'restoreWeek', { weekId: kid.spelling.week.id }), 7), false, 'a week brought back counts');
  assert.equal(due(edit(kid, 6, 'settings', { settings: { on: false } }), 6), false, 'not while Spelling Words is off');
  assert.equal(due(edit({}, 0, 'settings', { settings: { roundWords: 6 } }), 30), false, 'never had a list');
  assert.equal(needsNewWords({ past: [kid.spelling.week] }, start), true, 'only old lists are left');
  for (const odd of [{}, undefined, null, 5, [], { settings: 'x' }]) assert.equal(needsNewWords(odd, start), false);
}

console.log('Spelling Words: all checks passed.');
process.exit(0);
