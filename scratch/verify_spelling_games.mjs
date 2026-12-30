// Spelling Words on the website: the games' rules (src/spelling/), as in the Android app. Made-up lists only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  extraKeys, lettersOf, makePuzzles, makeRound, missingLetters, rightFromStart, starsFor, wordState, written, wrongSpellings
} from '../src/spelling/spellingGames.js';
import { startSession } from '../src/spelling/spellingSession.js';

const english = new Set(fs.readFileSync(new URL('../android/core/contract/src/main/resources/words/english.txt', import.meta.url), 'utf8').split(/\r?\n/));
const isReal = (spelling) => english.has(spelling);
const word = (text) => ({ id: `w_${text}`, text });
const words = (...texts) => texts.map(word);
function seeded(seed) {
  let s = seed + 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

// Kids never type marks, accents or capitals.
assert.equal(lettersOf("don't").map(({ key }) => key).join(''), 'dont');
assert.equal(written("don't", [...'dont']), "don't");
assert.equal(written('Anaïs', [...'anais']), 'Anaïs');
assert.equal(written("don't", [...'dond']), "don'd");
assert.equal(written('mother-in-law', [...'motherinlaw']), 'mother-in-law');
assert.equal(rightFromStart('friend', [...'frei']), 2);
assert.equal(rightFromStart('friend', [...'friends']), 6);
assert.deepEqual(extraKeys(['smørrebrød', 'café', "don't"]), ['ø']);

// A missing letter is the tricky one.
assert.deepEqual(missingLetters('little').slice(0, 2).map(({ at }) => at).sort(), [2, 3]);
assert.equal(missingLetters('friend').at(-1).at, 0);
assert.ok(missingLetters('Otis').at(-1).wrong.every((letter) => letter === letter.toUpperCase()));
assert.deepEqual(missingLetters('a'), []);
assert.ok(wrongSpellings('friend').includes('freind'));

// No wrong answer is a real word, or another word of the list.
const list = words('because', 'friend', 'they', 'could', 'night', 'said', 'their', 'school', 'happy', 'cat', "don't");
const puzzles = makePuzzles(list, isReal);
const plain = (text) => lettersOf(text).map(({ key }) => key).join('');
for (const each of list) {
  for (let seed = 0; seed < 20; seed += 1) {
    if (puzzles.canPlay('pick', each)) {
      const wrong = puzzles.wrong(each, seeded(seed));
      assert.equal(new Set(wrong).size, 2);
      assert.ok(wrong.every((text) => !isReal(plain(text)) && text !== each.text && text[0] === each.text[0]), `${wrong} for ${each.text}`);
    }
    if (puzzles.canPlay('missing', each)) {
      const { at, wrong } = puzzles.missing(each, seeded(seed));
      assert.equal(new Set(wrong).size, 2);
      const made = wrong.map((letter) => lettersOf(each.text).map(({ key }, i) => (i === at ? letter : key)).join(''));
      assert.ok(made.every((text) => !isReal(text)), `${made} for ${each.text}`);
    }
  }
}
assert.ok(puzzles.canPlay('pick', list[0]) && puzzles.canPlay('missing', list[0]));
const twins = words('juniper', 'juinper');
for (let seed = 0; seed < 20; seed += 1) assert.ok(!makePuzzles(twins, isReal).wrong(twins[0], seeded(seed)).includes('juinper'));

// Without the list of real words no wrong answer is safe, so those games are left out.
const offline = makePuzzles(list, null);
assert.deepEqual(['hear', 'missing', 'mix', 'cover', 'pick', 'test'].filter((game) => offline.canPlay(game, list[0])), ['hear', 'mix', 'cover', 'test']);
assert.ok(!puzzles.canPlay('mix', word('aa')));

// The words that need it most come first, and a short list goes around.
const known = { w_night: { m: 90, a: 3, c: 3, s: 3 }, w_because: { m: 25, a: 1, ms: 1 } };
assert.deepEqual([wordState(known.w_night), wordState(known.w_because), wordState(undefined), wordState({ m: 75, a: 1, c: 1, s: 1 })], ['knows', 'practice', 'new', 'getting']);
const seen = [];
const round = makeRound({ game: 'hear', words: words('night', 'again', 'because'), known, size: 5, random: seeded(1) });
for (;;) {
  seen.push([round.now.word.text, round.now.isNew]);
  if (!round.next()) break;
}
assert.deepEqual(seen, [['because', true], ['again', true], ['night', true], ['because', false], ['again', false]]);
assert.equal(makeRound({ game: 'hear', words: [], size: 5 }).total, 0);

// A missed word comes back once, and two at most.
const back = makeRound({ game: 'hear', words: words('one', 'two', 'three', 'four'), size: 4, random: seeded(1) });
for (let i = 0; i < 3; i += 1) {
  back.finished(false);
  back.next();
}
back.finished(true);
assert.equal(back.total, 6);
assert.ok(back.next() && back.now.isBack);
back.finished(false);
assert.ok(back.next());
assert.ok(!back.next());
assert.deepEqual([back.right, back.questions, back.toPractice.length], [1, 4, 3]);
assert.deepEqual([starsFor(9, 10), starsFor(3, 5), starsFor(2, 5)], [3, 2, 1]);

// One kid playing.
const settings = { roundWords: 3, games: { hear: true, missing: true, mix: true, cover: true, pick: false, test: true } };
function play(game, texts, options = {}) {
  const log = { answers: [], tests: [], paid: [] };
  let id = 0;
  const waiting = [];
  const session = startSession({
    game, spelling: { settings, known: {} }, week: { id: 'week', words: words(...texts) }, isRealWord: isReal, random: seeded(3),
    later: (then) => waiting.push(then), newId: () => `id${(id += 1)}`,
    onAnswer: (...answer) => log.answers.push(answer), onTest: (...test) => log.tests.push(test),
    pay: async (...paid) => {
      log.paid.push(paid);
      if (options.refuse?.()) throw new Error('refused');
      return { coins: 25, xp: 20 };
    }
  });
  return { session, log, cheer: () => waiting.shift()?.() };
}
const typeIn = (session, text) => {
  for (const key of text) session.type(key);
  session.check();
};

{
  let refusals = 1;
  const { session, log, cheer } = play('hear', ['friend'], { refuse: () => (refusals -= 1) >= 0 });
  typeIn(session, 'freind');
  assert.equal(session.state.rightLetters, 2);
  assert.ok(!session.canCheck(), 'the same answer is not checked twice');
  session.type('i');
  assert.equal(session.state.typed.join(''), 'fri', 'the next letter takes the place of the wrong ones');
  typeIn(session, 'end');
  assert.ok(session.state.isRight);
  session.type('x');
  assert.equal(session.state.typed.length, 6, 'nothing changes after the right answer');
  assert.deepEqual(log.answers, [['w_friend', false]]);
  cheer();
  for (let turn = 0; turn < 3; turn += 1) {
    typeIn(session, 'friend');
    cheer();
  }
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(session.state.step, 'unpaid');
  await session.pay();
  assert.deepEqual([session.state.step, session.state.right, session.state.questions, session.state.stars], ['done', 2, 3, 2]);
  assert.deepEqual(log.paid[0], log.paid[1], 'a second try is the same round');
  assert.deepEqual(log.answers.length, 1, 'only the first time a word comes counts for it');
}
{
  const { session, log } = play('test', ['friend', "don't"]);
  assert.equal(session.state.total, 2);
  while (session.state.step === 'playing') typeIn(session, session.state.word.text === 'friend' ? 'frend' : 'dont');
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(log.tests[0][1].map(({ word: { text }, wrote }) => [text, wrote]).sort(), [["don't", "don't"], ['friend', 'frend']]);
  assert.deepEqual([session.state.right, session.state.wrote.get('w_friend'), session.state.practiceIn], [1, 'frend', 'hear']);
  assert.deepEqual(log.answers, [], 'the test saves its words itself');
  session.practice();
  assert.deepEqual([session.game, session.state.word.text], ['hear', 'friend']);
}
{
  const { session, log, cheer } = play('mix', ['night']);
  const place = (key) => session.place(session.state.mixed.findIndex((letter, i) => letter.key === key && !session.state.used.slice(0, session.state.rightLetters ?? undefined).includes(i)));
  assert.notEqual(session.state.mixed.map(({ key }) => key).join(''), 'night');
  [...'nihgt'].forEach(place);
  assert.deepEqual([session.state.misses, session.state.rightLetters], [1, 2]);
  [...'ght'].forEach(place);
  assert.ok(session.state.isRight);
  cheer();
  place('n');
  place('i');
  session.takeBack(1);
  assert.deepEqual(session.state.typed, ['n']);
  assert.equal(log.answers.length, 1);
}
{
  const { session } = play('cover', ['night']);
  session.type('n');
  assert.deepEqual([session.state.isLooking, session.state.typed.length], [true, 0]);
  session.cover();
  session.type('n');
  session.lookAgain();
  assert.deepEqual([session.state.isLooking, session.state.typed.length], [true, 0]);
}
{
  const { session, cheer } = play('missing', ['because']);
  const { wrong } = { wrong: session.state.answers.find((answer) => answer !== session.state.right) };
  session.pick(wrong);
  session.pick(wrong);
  assert.equal(session.state.misses, 1);
  session.pick(session.state.right);
  assert.ok(session.state.isRight);
  session.stop();
  cheer();
  assert.ok(session.state.isRight, 'nothing goes on after the kid left');
}
assert.equal(play('mix', ['a']).session.state.step, 'none');

console.log('Spelling games: all checks passed.');
